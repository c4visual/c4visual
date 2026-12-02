// The self-hosted GitHub Actions runners of CI (ADR-0020, docs/process/ci-runner.md): the stack of
// .github/runner/compose.yaml, compose project `c4visual-ci`.
//
//   pnpm ci-runner up       build the runner image, start the runners, register the new ones and
//                           wait until GitHub shows all of them online (also after an upgrade)
//   pnpm ci-runner status   the containers, each Docker daemon's disk usage (with a warning when
//                           its build cache is over twice its limit) and the runners as GitHub
//                           sees them
//   pnpm ci-runner prune    trim each daemon's build cache to its limit now and drop untagged
//                           images; safe while jobs run
//   pnpm ci-runner down     stop the runners; they stay registered and show as offline
//   pnpm ci-runner remove   deregister the runners and delete their containers and volumes
//
// Needs Docker with Compose v2 and the GitHub CLI (`gh`, logged in with admin rights on the
// repository that `gh repo view` finds here). Runners are named `<host name>-<n>`. No shell, so it
// runs on Windows too. Every command but `prune` refuses unless that repository is private
// (ADR-0020: a public repository runs on GitHub-hosted runners only).

import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const COMPOSE_FILE = fileURLToPath(new URL("../.github/runner/compose.yaml", import.meta.url));
const PROJECT = "c4visual-ci";
const IMAGE = "c4visual-ci-runner:local";
/** What .github/runner/entrypoint.sh keeps in the volume state-N. */
const STATE_FILES = [".runner", ".credentials", ".credentials_rsaparams"];
const ONLINE_TIMEOUT_MS = 180_000;
/** Where each daemon listens, inside its own container too (compose.yaml's `command`). */
const DAEMON_HOST = "tcp://127.0.0.1:2375";

const composeFile = readFileSync(COMPOSE_FILE, "utf8");
/** The runner numbers of compose.yaml (services runner-1, runner-2, …). */
const numbers = [...composeFile.matchAll(/^ {2}runner-(\d+):$/gm)].map(([, n]) => Number(n));

/**
 * The build cache each daemon keeps: `defaultReservedSpace` of compose.yaml's daemon.json,
 * e.g. "15GB", also the keep size of `prune`. Docker reads it as GiB.
 */
export function cacheLimit(compose = composeFile) {
  const limit = /"defaultReservedSpace": "(\d+)GB"/.exec(compose)?.[1];
  if (!limit) throw new Error("no builder.gc.defaultReservedSpace (in GB) in compose.yaml");
  return { text: `${limit}GB`, bytes: Number(limit) * 2 ** 30 };
}

const UNITS = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15 };

/** The bytes of a size as `docker system df` prints it ("12.33GB", "0B"), or undefined. */
export function parseSize(text) {
  const match = /^(\d+(?:\.\d+)?)\s*([kMGTP]?B)$/.exec(String(text).trim());
  return match ? Number(match[1]) * UNITS[match[2]] : undefined;
}

/**
 * What `status` prints for one daemon from its `docker system df --format json` (one JSON object
 * per line, per type): the build cache, the images and the volumes, and a warning when the cache
 * is over twice the limit, which the daemon's garbage collection never allows. Without output
 * (the daemon is stopped), it says so.
 */
export function usageLines(n, df, limit = cacheLimit()) {
  const name = `docker-${n}`;
  const rows = new Map();
  for (const line of (df ?? "").split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    const row = JSON.parse(line);
    rows.set(row.Type, row);
  }
  const cache = rows.get("Build Cache");
  if (!cache) return [`  ${name}  no answer (not running?)`];
  const size = (type) => rows.get(type)?.Size ?? "?";
  const lines = [
    `  ${name}  build cache ${cache.Size} (${cache.TotalCount} entries), images ${size("Images")}, volumes ${size("Local Volumes")}`,
  ];
  if ((parseSize(cache.Size) ?? 0) > 2 * limit.bytes) {
    lines.push(
      `  ! ${name}: the build cache is over twice its limit of ${limit.text}: the daemon does not collect it. Free it with pnpm ci-runner prune; pnpm ci-runner up gives the daemon its limit (docs/process/ci-runner.md, "Disk space").`,
    );
  }
  return lines;
}

const prefix = hostname()
  .toLowerCase()
  .replace(/[^a-z0-9-]+/g, "-");
const nameOf = (n) => `${prefix}-${n}`;

/** apps/web's Playwright version (the lower bound of its range), for the image's Chromium packages. */
function playwrightVersion() {
  const web = JSON.parse(
    readFileSync(new URL("../apps/web/package.json", import.meta.url), "utf8"),
  );
  const range = web.devDependencies?.["@playwright/test"] ?? "";
  const version = /\d+\.\d+\.\d+/.exec(range)?.[0];
  if (!version) throw new Error(`no @playwright/test version in apps/web/package.json (${range})`);
  return version;
}

/**
 * Runs a command without a shell. With `capture`, returns its trimmed stdout; else stdout is
 * inherited and the exit status returned. Throws on a non-zero exit unless `check` is false.
 */
function run(command, args, { capture = false, input, env, check = true } = {}) {
  const result = spawnSync(command, args, {
    cwd: ROOT,
    env: { ...process.env, ...env },
    input,
    encoding: "utf8",
    stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", "inherit"],
  });
  if (result.error) throw new Error(`${command}: ${result.error.message}`);
  if (check && result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited with ${result.status}`);
  }
  return capture ? result.stdout.trim() : result.status;
}

const gh = (args) => run("gh", args, { capture: true });

/** The variables compose.yaml interpolates. Stable values, so `up` recreates nothing needlessly. */
const composeEnv = (repository) => ({
  RUNNER_URL: repository ? `https://github.com/${repository}` : "",
  RUNNER_NAME_PREFIX: prefix,
  PLAYWRIGHT_VERSION: playwrightVersion(),
});

const compose = (args, env, options) =>
  run("docker", ["compose", "--file", COMPOSE_FILE, ...args], { env, ...options });

/** A docker command against runner n's daemon, run in the daemon's own container. */
const inDaemon = (n, args, env, options) =>
  compose(
    ["exec", "--no-TTY", `docker-${n}`, "docker", "--host", DAEMON_HOST, ...args],
    env,
    options,
  );

/**
 * The repository of `gh repo view --json nameWithOwner,visibility`, only when it is private: the
 * runners run every pull request's code on this machine, which ADR-0020 allows for the private
 * repository alone. The compose project is the same in every checkout, so a command against
 * another repository would also act on this machine's runners.
 */
export function privateRepository(view) {
  let parsed;
  try {
    parsed = JSON.parse(view);
  } catch {
    throw new Error("gh repo view gave no repository");
  }
  const { nameWithOwner, visibility } = parsed ?? {};
  if (
    typeof nameWithOwner !== "string" ||
    !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(nameWithOwner)
  )
    throw new Error("gh repo view gave no repository");
  if (visibility !== "PRIVATE") {
    throw new Error(
      `${nameWithOwner} is not private (${String(visibility).toLowerCase()}): the self-hosted runners serve a private repository only, a public one runs on GitHub-hosted runners (ADR-0020, docs/process/ci-runner.md)`,
    );
  }
  return nameWithOwner;
}

const repo = () => privateRepository(gh(["repo", "view", "--json", "nameWithOwner,visibility"]));

/** This machine's runners as GitHub knows them. */
function githubRunners(repository) {
  const names = new Set(numbers.map(nameOf));
  const { runners } = JSON.parse(gh(["api", `repos/${repository}/actions/runners?per_page=100`]));
  return runners.filter((runner) => names.has(runner.name));
}

/** Runs `sh -c script` in a throwaway container of the runner image with runner n's state volume. */
const inState = (n, script, options) =>
  run(
    "docker",
    [
      "run",
      "--rm",
      ...(options?.input === undefined ? [] : ["--interactive"]),
      "--volume",
      `${PROJECT}_state-${n}:/runner-state`,
      "--entrypoint",
      "sh",
      IMAGE,
      "-c",
      script,
    ],
    options,
  );

/**
 * (Re-)registers runner n: drops a registration GitHub no longer knows, and leaves the token where
 * the entrypoint picks it up on start.
 */
function register(n, token, env) {
  const files = STATE_FILES.map((file) => `/runner-state/${file}`).join(" ");
  compose(["stop", `runner-${n}`], env);
  inState(
    n,
    `rm -f ${files} && cat > /runner-state/token.new && mv /runner-state/token.new /runner-state/token`,
    {
      input: token,
    },
  );
  compose(["start", `runner-${n}`], env);
}

async function waitOnline(repository) {
  const deadline = Date.now() + ONLINE_TIMEOUT_MS;
  for (;;) {
    const online = githubRunners(repository).filter((runner) => runner.status === "online");
    if (online.length === numbers.length) return;
    if (Date.now() > deadline) {
      throw new Error(
        `only ${online.length} of ${numbers.length} runners are online after ${ONLINE_TIMEOUT_MS / 1000} s; see docker compose -p ${PROJECT} logs`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }
}

function printGithub(repository) {
  const runners = new Map(githubRunners(repository).map((runner) => [runner.name, runner]));
  console.log(`\nRunners of ${repository}:`);
  for (const n of numbers) {
    const runner = runners.get(nameOf(n));
    const state = runner ? `${runner.status}${runner.busy ? ", busy" : ""}` : "not registered";
    console.log(`  ${nameOf(n)}  ${state}`);
  }
}

const commands = {
  async up() {
    const repository = repo();
    const env = composeEnv(repository);
    compose(["up", "--detach", "--build", "--remove-orphans"], env);
    const registered = new Set(githubRunners(repository).map((runner) => runner.name));
    const hasState = (n) => inState(n, "test -f /runner-state/.runner", { check: false }) === 0;
    const unregistered = numbers.filter((n) => !registered.has(nameOf(n)) || !hasState(n));
    if (unregistered.length > 0) {
      const { token } = JSON.parse(
        gh(["api", "--method", "POST", `repos/${repository}/actions/runners/registration-token`]),
      );
      for (const n of unregistered) {
        console.log(`Registering ${nameOf(n)} ...`);
        register(n, token, env);
      }
    }
    await waitOnline(repository);
    printGithub(repository);
  },

  status() {
    const repository = repo();
    const env = composeEnv(repository);
    compose(["ps", "--all"], env);
    const limit = cacheLimit();
    console.log(`\nDocker daemons (each keeps up to ${limit.text} of build cache):`);
    for (const n of numbers) {
      const df = inDaemon(n, ["system", "df", "--format", "json"], env, {
        capture: true,
        check: false,
      });
      for (const line of usageLines(n, df, limit)) console.log(line);
    }
    printGithub(repository);
  },

  /**
   * By hand, what the daemons' garbage collection and CI do by themselves: each daemon's
   * build cache down to its limit, least recently used entries first, and the untagged images.
   * Docker skips what a running build or container uses.
   */
  prune() {
    const env = composeEnv();
    const limit = cacheLimit();
    for (const n of numbers) {
      console.log(`docker-${n}: build cache down to ${limit.text}, untagged images ...`);
      const failed = [
        ["builder", "prune", "--force", "--reserved-space", limit.text],
        ["image", "prune", "--force"],
      ].some((args) => inDaemon(n, args, env, { check: false }) !== 0);
      if (failed) console.log(`docker-${n}: not pruned (not running?)`);
    }
  },

  down() {
    repo();
    compose(["down"], composeEnv());
  },

  remove() {
    const repository = repo();
    for (const runner of githubRunners(repository)) {
      console.log(`Deregistering ${runner.name} ...`);
      gh(["api", "--method", "DELETE", `repos/${repository}/actions/runners/${runner.id}`]);
    }
    compose(["down", "--volumes"], composeEnv(repository));
  },
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  if (!Object.hasOwn(commands, command) || rest.length > 0) {
    console.error("usage: pnpm ci-runner up|status|prune|down|remove");
    process.exitCode = 2;
  } else {
    try {
      await commands[command]();
    } catch (error) {
      console.error(`ci-runner ${command}: ${error.message}`);
      process.exitCode = 1;
    }
  }
}
