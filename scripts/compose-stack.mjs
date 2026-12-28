// The compose stack of scripts/docker-smoke.mjs (`pnpm docker-smoke`), scripts/e2e.mjs (`pnpm e2e`)
// and scripts/demo.mjs (`pnpm demo`): compose.yaml started as its own compose project, from an
// image built from this checkout (compose.build.yaml, for the build alone: every other command
// runs the stack's tag from the env file and never pulls compose.yaml's released image), with a
// throwaway configuration (random secrets, the local admin with a hash from the image's
// hash-password.mjs) in a temporary env file; the demo keeps its secrets and env file in a lasting
// directory instead (`work`, `secrets`). A change to how the deployment is started is made here,
// once for all three.
//
//   const stack = createStack({ project, image, port, version, publicUrl });
//   await stack.build(); await stack.hashAdmin(); await stack.up(); ...
//   await stack.remove({ image: true }); stack.dispose();
//
// Both scripts take --project and --image next to --port (parseStackArgs), so parallel sessions on
// one machine run their own stack without tearing down or rebuilding another session's. A run
// leaves nothing in Docker: `remove` takes the containers, the volumes and the images the
// run built, passed or failed; `--keep-image` leaves the image for a later run with `--no-build`.
// No shell: runs on Windows too.

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The compose file that builds the image from this checkout, layered over compose.yaml. */
export const BUILD_FILE = "compose.build.yaml";
/** The same for the image of the optional knowledge container (ADR-0053). */
export const KNOWLEDGE_BUILD_FILE = "compose.build.knowledge.yaml";

/**
 * The environment of the compose commands, without the deployment's variables (and the E2E's mock
 * IdP's) and Compose's own choice of profiles: they would win over the env file.
 */
export function composeEnv(env = process.env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) =>
        !/^(C4V_|POSTGRES_|MOCK_OIDC_|ANTHROPIC_)/.test(name) &&
        !["DATABASE_URL", "COMPOSE_PROFILES"].includes(name),
    ),
  );
}

/**
 * Runs a command without a shell; resolves with its output, rejects on a non-zero exit (with the
 * last `detailLines` lines of stderr). `inherit` passes stdout and stderr through; `echo` writes
 * stderr through while still collecting it. A child that exits before it has read all of `input`
 * makes its stdin fail (EPIPE, or EOF on Windows): that is kept, never thrown, and the run rejects
 * also when the child exits with 0, because the command never saw its whole input.
 */
export function run(
  command,
  args,
  { input, env = composeEnv(), cwd = ROOT, inherit = false, echo = false, detailLines = 10 } = {},
) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env,
      stdio: inherit ? ["ignore", "inherit", "inherit"] : "pipe",
    });
    const stdout = [];
    const stderr = [];
    let stdinError;
    child.stdin?.on("error", (error) => {
      stdinError = error;
    });
    child.stdout?.on("data", (chunk) => stdout.push(chunk));
    child.stderr?.on("data", (chunk) => {
      stderr.push(chunk);
      if (echo) process.stderr.write(chunk);
    });
    child.on("error", reject);
    child.on("close", (code, signal) => {
      const result = { code, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
      // The input counts as read only when stdin took all of it without an error.
      const unwritten =
        stdinError !== undefined ||
        (input !== undefined && child.stdin !== null && !child.stdin.writableFinished);
      if (code === 0 && !unwritten) resolve(result);
      else {
        const detail = result.stderr
          .toString("utf8")
          .trim()
          .split("\n")
          .slice(-detailLines)
          .join("\n");
        const unread = unwritten
          ? ` (its input not read: ${stdinError?.code ?? stdinError?.message ?? "not all written"})`
          : "";
        reject(
          new Error(
            `${command} ${args.join(" ")} exited with ${code ?? signal}${unread}\n${detail}`,
          ),
        );
      }
    });
    child.stdin?.end(input);
  });
}

// A compose project name (lowercase letters, digits, dashes, underscores; starts with a letter or
// digit) and an image reference (`name[:tag]`, optionally with a registry; Docker checks the
// rest). Both end up in the command line and the env file, so neither may carry whitespace or
// start with a dash.
const PROJECT_NAME = /^[a-z0-9][a-z0-9_-]*$/;
const IMAGE_REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._/:@-]*$/;

/**
 * The stack options both scripts take: `--port <n>`, `--project <name>`, `--image <tag>`,
 * `--no-build`, `--keep`, `--keep-image`, and `--knowledge-image <tag>` where the defaults have one. With `rest`, everything after `--` is returned as `rest` (for another
 * tool); without it `--` is an unknown argument. `hint` is appended to the unknown-argument error.
 */
export function parseStackArgs(argv, defaults, { rest: takesRest = false, hint = "" } = {}) {
  const options = {
    ...defaults,
    build: true,
    keep: false,
    keepImage: false,
    ...(takesRest ? { rest: [] } : {}),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (takesRest && arg === "--") {
      options.rest = argv.slice(i + 1);
      break;
    }
    if (arg === "--port") options.port = Number(argv[++i]);
    else if (arg === "--project") options.project = argv[++i];
    else if (arg === "--image") options.image = argv[++i];
    else if (arg === "--knowledge-image" && "knowledgeImage" in defaults)
      options.knowledgeImage = argv[++i];
    else if (arg === "--no-build") options.build = false;
    else if (arg === "--keep") options.keep = true;
    else if (arg === "--keep-image") options.keepImage = true;
    else throw new Error(`unknown argument ${arg}${hint ? ` (${hint})` : ""}`);
  }
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) {
    throw new Error("--port needs a port number");
  }
  if (typeof options.project !== "string" || !PROJECT_NAME.test(options.project)) {
    throw new Error(
      "--project needs a compose project name (lowercase letters, digits, - and _; starts with a letter or digit)",
    );
  }
  if (typeof options.image !== "string" || !IMAGE_REFERENCE.test(options.image)) {
    throw new Error("--image needs an image tag such as c4visual:mine");
  }
  if (
    "knowledgeImage" in defaults &&
    (typeof options.knowledgeImage !== "string" || !IMAGE_REFERENCE.test(options.knowledgeImage))
  ) {
    throw new Error("--knowledge-image needs an image tag such as c4visual-knowledge:mine");
  }
  return options;
}

/**
 * Removes images; one that is not there (its build failed) or that a container still uses stays
 * without an error. `runner` as for `createStack`.
 */
export async function removeImage(images, runner = run) {
  const names = [images].flat();
  if (names.length > 0) await runner("docker", ["image", "rm", ...names]).catch(() => undefined);
}

/** What switches the knowledge container on in an env file: the profile, its image and a random credential. */
export const knowledgeSettings = (image) => ({
  COMPOSE_PROFILES: "knowledge",
  C4V_KNOWLEDGE_IMAGE: image,
  C4V_KNOWLEDGE_TOKEN: randomBytes(32).toString("base64url"),
});

/**
 * `node -e` with host and port behind it prints `open` when a TCP connection succeeds within 4 seconds, else the
 * error's code or `timeout`: what a container reaches, asked from its inside.
 */
export const CONNECT = `
  const [host, port] = process.argv.slice(1);
  const socket = require("node:net").connect({ host, port: Number(port) });
  const done = (text) => { console.log(text); process.exit(0); };
  socket.on("connect", () => done("open"));
  socket.on("error", (error) => done(error.code));
  setTimeout(() => done("timeout"), 4000);`;

/** A variable name an env file can carry. */
const ENV_NAME = /^[A-Z][A-Z0-9_]*$/;

/**
 * The env file of a stack: compose.yaml's variables, one `NAME=value` line each, in this order,
 * then `extra` (variables of the stack's additional compose files, in their order). The admin's
 * password hash comes last once the image has computed it.
 */
export function envFileContents({
  image,
  version,
  port,
  publicUrl,
  postgresPassword,
  sessionSecret,
  adminUsername,
  adminPasswordHash,
  extra = {},
}) {
  for (const name of Object.keys(extra)) {
    if (!ENV_NAME.test(name)) throw new Error(`${name} is not a variable name`);
  }
  const env = {
    C4V_IMAGE: image,
    C4V_VERSION: version,
    C4V_HTTP_PORT: String(port),
    C4V_PUBLIC_URL: publicUrl,
    POSTGRES_PASSWORD: postgresPassword,
    C4V_SESSION_SECRET: sessionSecret,
    C4V_ADMIN_USERNAME: adminUsername,
    ...extra,
    ...(adminPasswordHash === undefined ? {} : { C4V_ADMIN_PASSWORD_HASH: adminPasswordHash }),
  };
  for (const [name, value] of Object.entries(env)) {
    if (typeof value !== "string" || value === "" || /[\r\n]/.test(value)) {
      throw new Error(`${name} needs a value on one line`);
    }
  }
  return `${Object.entries(env)
    .map(([name, value]) => `${name}=${value}`)
    .join("\n")}\n`;
}

/**
 * A stack: compose project `project` with image `image`, published on 127.0.0.1:`port`, with a
 * fresh env file in a temporary directory (`work`, removed by `dispose`). `publicUrl` is the
 * server's C4V_PUBLIC_URL (default: the published address), `version` its C4V_VERSION.
 * `files` are compose files (relative to the repository) layered over compose.yaml, e.g. the
 * mock OIDC provider of the E2E; `env` are the extra variables they and the server read.
 * `composeFile` is the base file instead of this checkout's compose.yaml: a release's own one, for
 * the upgrade test.
 * `work` is a lasting directory for the env file instead of a temporary one, and `secrets` the
 * stack's earlier `postgresPassword`, `sessionSecret`, `adminPassword` and `adminPasswordHash`
 * (each random, the hash absent, when left out): a stack whose volumes outlive it, the demo, starts
 * again with the password its database was created with. `adminUsername` is the local admin's
 * user name (default `admin`; the demo gives that name to a local account, ADR-0038). `runner`
 * runs the compose commands (as `run`; tests pass one that records them). With `knowledgeImage` the optional
 * knowledge container runs as well, from that image; without it the stack is that of an install that never
 * switched it on.
 */
export function createStack({
  project,
  image,
  knowledgeImage,
  port,
  version = project,
  publicUrl = `http://127.0.0.1:${port}`,
  composeFile = "compose.yaml",
  files = [],
  env = {},
  work: lasting,
  secrets = {},
  adminUsername = "admin",
  runner = run,
}) {
  if (lasting !== undefined) mkdirSync(lasting, { recursive: true });
  const work = lasting ?? mkdtempSync(path.join(tmpdir(), `${project}-`));
  const envFile = path.join(work, "stack.env");
  const admin = {
    username: adminUsername,
    password: secrets.adminPassword ?? randomBytes(12).toString("base64url"),
  };
  const settings = {
    image,
    version,
    port,
    publicUrl,
    postgresPassword: secrets.postgresPassword ?? randomBytes(18).toString("hex"),
    sessionSecret: secrets.sessionSecret ?? randomBytes(32).toString("base64url"),
    adminUsername: admin.username,
    adminPasswordHash: secrets.adminPasswordHash,
    extra: { ...env, ...(knowledgeImage ? knowledgeSettings(knowledgeImage) : {}) },
  };
  writeFileSync(envFile, envFileContents(settings));

  // Without additional files, compose finds compose.yaml in the repository by itself.
  const fileArgs =
    files.length === 0 && composeFile === "compose.yaml"
      ? []
      : [composeFile, ...files].flatMap((f) => ["-f", f]);
  // The build adds compose.build.yaml, the build from this checkout (compose.yaml pulls the
  // released image), after compose.yaml and before the stack's own files.
  const buildFileArgs = [
    ...["compose.yaml", BUILD_FILE, ...(knowledgeImage ? [KNOWLEDGE_BUILD_FILE] : [])],
    ...files,
  ].flatMap((f) => ["-f", f]);
  /** `docker compose -p <project> [-f …] --env-file <envFile> …args` (options as for `run`). */
  const compose = (args, extra) =>
    runner(
      "docker",
      ["compose", "-p", project, ...fileArgs, "--env-file", envFile, ...args],
      extra,
    );

  return {
    project,
    image,
    port,
    publicUrl,
    /** Where requests go: the published port on 127.0.0.1, compose.yaml's default bind address. */
    baseUrl: `http://127.0.0.1:${port}`,
    admin,
    work,
    envFile,
    compose,
    /** Builds `image`, and `knowledgeImage` when there is one, from the Dockerfile of this checkout. */
    async build(extra) {
      // .git is deliberately outside Docker's context; stamp the exact checked-out source here.
      const source = await runner("git", ["rev-parse", "HEAD"]);
      const commit = source.stdout.toString("utf8").trim();
      if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("git did not return a source commit");
      return runner(
        "docker",
        [
          "compose",
          "-p",
          project,
          ...buildFileArgs,
          "--env-file",
          envFile,
          "build",
          "--build-arg",
          `C4V_COMMIT=${commit}`,
          "c4visual",
          ...(knowledgeImage ? ["knowledge"] : []),
        ],
        extra,
      );
    },
    /** Hashes the admin's password with the image's hash-password.mjs, into the env file. */
    async hashAdmin(extra) {
      const result = await compose(
        ["run", "--rm", "--no-deps", "-T", "c4visual", "node", "hash-password.mjs"],
        { ...extra, input: `${admin.password}\n` },
      );
      const adminPasswordHash = result.stdout.toString("utf8").trim();
      writeFileSync(envFile, envFileContents({ ...settings, adminPasswordHash }));
      return adminPasswordHash;
    },
    /** Starts the services (all without `services`) and waits until they are healthy. */
    up: ({ services = [], timeout } = {}, extra) =>
      compose(
        [
          "up",
          "-d",
          "--wait",
          ...(timeout ? ["--wait-timeout", String(timeout)] : []),
          ...services,
        ],
        extra,
      ),
    /** stdout of a command in a running service container. */
    async exec(service, command, extra) {
      return (await compose(["exec", "-T", service, ...command], extra)).stdout;
    },
    /**
     * The last `tail` lines (or "all") of the log of `services` (default: every service), or
     * undefined when compose cannot tell.
     */
    async logs({ tail = 50, services = [] } = {}) {
      const result = await compose([
        "logs",
        "--no-color",
        "--tail",
        String(tail),
        ...services,
      ]).catch(() => undefined);
      return result?.stdout.toString("utf8");
    },
    /** Stops the stack and removes its containers and volumes. */
    down: (extra) => compose(["down", "-v", "--remove-orphans"], extra),
    /**
     * The teardown at the end of a run: `down`, then the images compose built for this
     * project alone, the ones it named `<project>-<service>` itself (the E2E's mock IdP and mock
     * provider). With `image`, the stack's images go too: a run that built it passes true, so no
     * run leaves an image behind (a session's own tag would stay for good). An image that is not
     * there, or that another stack still runs, stays without an error. Not `down --rmi local`:
     * Compose 5 takes every image the project can build with it, the stack's own tag included.
     */
    async remove({ image: withImage = false } = {}, extra) {
      await compose(["down", "-v", "--remove-orphans"], extra);
      const listed = await compose(["config", "--images"]).catch(() => undefined);
      const own = (listed?.stdout.toString("utf8") ?? "")
        .split(/\r?\n/)
        .filter((name) => name !== image && name.startsWith(`${project}-`) && !/[:/@]/.test(name));
      const built = [image, ...(knowledgeImage ? [knowledgeImage] : [])];
      await removeImage([...own, ...(withImage ? built : [])], runner);
    },
    /** Stops the stack and removes its containers; the volumes and their data stay. */
    stop: (extra) => compose(["down", "--remove-orphans"], extra),
    /** How to remove a kept stack by hand. */
    downCommand: `docker compose -p ${project}${fileArgs.map((arg) => ` ${arg}`).join("")} --env-file "${envFile}" down -v`,
    /** Removes the env file and everything else in `work`. */
    dispose: () => rmSync(work, { recursive: true, force: true }),
  };
}
