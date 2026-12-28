// The shared compose stack of `pnpm docker-smoke` and `pnpm e2e` (scripts/compose-stack.mjs):
// argument parsing, the env file and the environment of the compose commands. Starting the stack
// needs Docker: CI jobs `docker` and `e2e` do it.

import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  BUILD_FILE,
  composeEnv,
  createStack,
  envFileContents,
  KNOWLEDGE_BUILD_FILE,
  parseStackArgs,
  removeImage,
  run,
} from "./compose-stack.mjs";

const defaults = { port: 3990, project: "c4visual-test", image: "c4visual:test" };

const flags = { build: true, keep: false, keepImage: false };

test("parseStackArgs: defaults, then --port, --project, --image, --no-build, --keep, --keep-image", () => {
  expect(parseStackArgs([], defaults)).toEqual({ ...defaults, ...flags });
  expect(parseStackArgs(["--keep-image"], defaults)).toEqual({
    ...defaults,
    ...flags,
    keepImage: true,
  });
  expect(
    parseStackArgs(
      ["--project", "c4v-151_e2e", "--image", "c4visual:story-151", "--port", "3151", "--keep"],
      defaults,
    ),
  ).toEqual({
    port: 3151,
    project: "c4v-151_e2e",
    image: "c4visual:story-151",
    ...flags,
    keep: true,
  });
  // A registry with a port and a nested name are image references too; Docker checks the rest.
  expect(
    parseStackArgs(["--image", "localhost:5000/team/c4visual:1.2.3", "--no-build"], defaults),
  ).toMatchObject({ image: "localhost:5000/team/c4visual:1.2.3", build: false });
});

test("parseStackArgs: `--` only where the script passes arguments on", () => {
  expect(() => parseStackArgs(["--", "-g", "x"], defaults)).toThrow(/unknown argument --$/);
  expect(parseStackArgs(["--keep", "--", "-g", "x"], defaults, { rest: true })).toEqual({
    ...defaults,
    ...flags,
    keep: true,
    rest: ["-g", "x"],
  });
  expect(() => parseStackArgs(["--headed"], defaults, { hint: "after --" })).toThrow(
    "unknown argument --headed (after --)",
  );
});

test("parseStackArgs: refuses project names and image tags compose or the env file cannot take", () => {
  for (const project of [undefined, "", "C4visual", "-p", "my stack", "_x", "a.b"]) {
    const argv = project === undefined ? ["--project"] : ["--project", project];
    expect(() => parseStackArgs(argv, defaults), String(project)).toThrow(/--project needs/);
  }
  for (const image of [undefined, "", "-x", "c4visual: e2e", "c4visual:e2e\nC4V_X=1"]) {
    const argv = image === undefined ? ["--image"] : ["--image", image];
    expect(() => parseStackArgs(argv, defaults), String(image)).toThrow(/--image needs/);
  }
  expect(() => parseStackArgs(["--port", "x"], defaults)).toThrow(/--port needs/);
});

const settings = {
  image: "c4visual:e2e",
  version: "e2e",
  port: 3998,
  publicUrl: "http://127.0.0.1:3998",
  postgresPassword: "pg-secret",
  sessionSecret: "session-secret",
  adminUsername: "admin",
};

test("the env file: compose.yaml's variables, one line each, the admin's hash last", () => {
  expect(envFileContents(settings)).toBe(
    [
      "C4V_IMAGE=c4visual:e2e",
      "C4V_VERSION=e2e",
      "C4V_HTTP_PORT=3998",
      "C4V_PUBLIC_URL=http://127.0.0.1:3998",
      "POSTGRES_PASSWORD=pg-secret",
      "C4V_SESSION_SECRET=session-secret",
      "C4V_ADMIN_USERNAME=admin",
      "",
    ].join("\n"),
  );
  const hashed = envFileContents({ ...settings, adminPasswordHash: "scrypt$abc" });
  expect(hashed).toBe(`${envFileContents(settings)}C4V_ADMIN_PASSWORD_HASH=scrypt$abc\n`);
  expect(() => envFileContents({ ...settings, sessionSecret: "a\nC4V_X=1" })).toThrow(
    /C4V_SESSION_SECRET needs a value on one line/,
  );
  expect(() => envFileContents({ ...settings, publicUrl: "" })).toThrow(/C4V_PUBLIC_URL/);
});

test("the env file: extra variables after compose.yaml's, before the admin's hash", () => {
  const extra = { C4V_OIDC_PROVIDER: "generic", MOCK_OIDC_PORT: "3997" };
  const contents = envFileContents({ ...settings, extra, adminPasswordHash: "scrypt$abc" });
  expect(contents.trimEnd().split("\n").slice(-3)).toEqual([
    "C4V_OIDC_PROVIDER=generic",
    "MOCK_OIDC_PORT=3997",
    "C4V_ADMIN_PASSWORD_HASH=scrypt$abc",
  ]);
  expect(() => envFileContents({ ...settings, extra: { "bad name": "x" } })).toThrow(
    /bad name is not a variable name/,
  );
  expect(() => envFileContents({ ...settings, extra: { MOCK_OIDC_PORT: "" } })).toThrow(
    /MOCK_OIDC_PORT needs a value/,
  );
});

test("createStack layers extra compose files over compose.yaml", () => {
  const stack = createStack({
    project: "c4visual-test",
    image: "c4visual:test",
    port: 3990,
    files: ["apps/web/e2e/compose.oidc.yaml"],
    env: { MOCK_OIDC_PORT: "3989" },
  });
  try {
    expect(stack.downCommand).toBe(
      `docker compose -p c4visual-test -f compose.yaml -f apps/web/e2e/compose.oidc.yaml --env-file "${stack.envFile}" down -v`,
    );
    expect(readFileSync(stack.envFile, "utf8")).toContain("\nMOCK_OIDC_PORT=3989\n");
  } finally {
    stack.dispose();
  }
});

test("createStack starts another release from its own compose file", async () => {
  const calls = [];
  const stack = createStack({
    project: "c4visual-test",
    image: "c4visual:test",
    port: 3990,
    composeFile: "/release/compose.yaml",
    runner: async (command, args) => calls.push([command, ...args].join(" ")),
  });
  try {
    await stack.up();
    expect(calls).toEqual([
      `docker compose -p c4visual-test -f /release/compose.yaml --env-file ${stack.envFile} up -d --wait`,
    ]);
    expect(stack.downCommand).toContain(" -f /release/compose.yaml ");
  } finally {
    stack.dispose();
  }
});

test("createStack writes a fresh env file with random secrets and removes it on dispose", () => {
  const stacks = [1, 2].map(() =>
    createStack({ project: "c4visual-test", image: "c4visual:test", port: 3990, version: "t" }),
  );
  try {
    const files = stacks.map((stack) => readFileSync(stack.envFile, "utf8"));
    const [first] = stacks;
    expect(first.baseUrl).toBe("http://127.0.0.1:3990");
    expect(first.publicUrl).toBe("http://127.0.0.1:3990");
    expect(first.downCommand).toBe(
      `docker compose -p c4visual-test --env-file "${first.envFile}" down -v`,
    );
    const lines = files[0].trimEnd().split("\n");
    expect(lines.map((line) => line.slice(0, line.indexOf("=")))).toEqual([
      "C4V_IMAGE",
      "C4V_VERSION",
      "C4V_HTTP_PORT",
      "C4V_PUBLIC_URL",
      "POSTGRES_PASSWORD",
      "C4V_SESSION_SECRET",
      "C4V_ADMIN_USERNAME",
    ]);
    expect(lines.slice(0, 4)).toEqual([
      "C4V_IMAGE=c4visual:test",
      "C4V_VERSION=t",
      "C4V_HTTP_PORT=3990",
      "C4V_PUBLIC_URL=http://127.0.0.1:3990",
    ]);
    expect(lines[4]).toMatch(/^POSTGRES_PASSWORD=[0-9a-f]{36}$/);
    expect(lines[5]).toMatch(/^C4V_SESSION_SECRET=[\w-]{43}$/);
    expect(lines[6]).toBe(`C4V_ADMIN_USERNAME=${first.admin.username}`);
    // Every stack has its own secrets and admin password.
    expect(files[0]).not.toBe(files[1]);
    expect(stacks[0].admin.password).not.toBe(stacks[1].admin.password);
    expect(stacks[0].envFile).not.toBe(stacks[1].envFile);
  } finally {
    for (const stack of stacks) stack.dispose();
  }
  for (const stack of stacks) expect(existsSync(stack.work)).toBe(false);
});

test("the compose commands do not see the deployment's variables of the caller's environment", () => {
  expect(
    composeEnv({
      PATH: "/bin",
      C4V_IMAGE: "other:tag",
      POSTGRES_PASSWORD: "x",
      DATABASE_URL: "postgres://",
      COMPOSE_PROFILES: "knowledge",
      MOCK_OIDC_PORT: "3997",
      ANTHROPIC_API_KEY: "test-key-must-not-enter-disposable-stack",
      ANTHROPIC_API_KEY_FILE: "/private/key-path",
      DOCKER_HOST: "tcp://127.0.0.1:2375",
    }),
  ).toEqual({ PATH: "/bin", DOCKER_HOST: "tcp://127.0.0.1:2375" });
});

test("logs: the last 50 lines of every service by default, or all lines of the services named", async () => {
  const calls = [];
  const stack = createStack({
    project: "c4visual-test",
    image: "c4visual:test",
    port: 3990,
    runner: async (command, args) => {
      calls.push([command, ...args].join(" "));
      return { stdout: Buffer.from(`log ${calls.length}`) };
    },
  });
  try {
    expect(await stack.logs()).toBe("log 1");
    expect(await stack.logs({ tail: "all", services: ["c4visual"] })).toBe("log 2");
    expect(calls).toEqual([
      `docker compose -p c4visual-test --env-file ${stack.envFile} logs --no-color --tail 50`,
      `docker compose -p c4visual-test --env-file ${stack.envFile} logs --no-color --tail all c4visual`,
    ]);
  } finally {
    stack.dispose();
  }
});

test("remove: down with the volumes, then the project's own images and the image the run built", async () => {
  const calls = [];
  // `docker compose config --images` of the E2E stack: a pulled image, the two that compose named
  // after the project, the stack's image, and one of another project.
  let listed = [
    "postgres:17@sha256:846a7ddaa67a4b354ae1d21087b683901aa6113a4ed626d3787cfbf6c85e3e07",
    "c4visual-test-mock-oidc",
    "c4visual-test-mock-anthropic",
    "c4visual:test",
    "c4visual-test-2-mock-oidc:kept",
  ];
  const stack = createStack({
    project: "c4visual-test",
    image: "c4visual:test",
    port: 3990,
    runner: async (command, args) => {
      calls.push([command, ...args].join(" "));
      // Not there (the build failed) or still in use: no reason to fail the teardown.
      if (args[0] === "image") throw new Error("No such image: c4visual:test");
      return { stdout: Buffer.from(args.includes("config") ? `${listed.join("\r\n")}\n` : "") };
    },
  });
  try {
    const compose = `docker compose -p c4visual-test --env-file ${stack.envFile}`;
    const down = `${compose} down -v --remove-orphans`;
    const own = "docker image rm c4visual-test-mock-oidc c4visual-test-mock-anthropic";
    // Without `image`, the stack's image stays: the run did not build it (--no-build), or a later
    // run starts from it (--keep-image). Never `--rmi`: Compose would take that image too.
    await stack.remove();
    expect(calls).toEqual([down, `${compose} config --images`, own]);
    calls.length = 0;
    await stack.remove({ image: true });
    expect(calls).toEqual([down, `${compose} config --images`, `${own} c4visual:test`]);
    // A stack without images of its own (the smoke test's): only the image it built, if any.
    listed = ["postgres:17", "c4visual:test"];
    calls.length = 0;
    await stack.remove();
    expect(calls).toEqual([down, `${compose} config --images`]);
    await stack.remove({ image: true });
    expect(calls.at(-1)).toBe("docker image rm c4visual:test");
    // `down` before a restart keeps every image: the stack starts again from them.
    calls.length = 0;
    await stack.down();
    expect(calls).toEqual([down]);
  } finally {
    stack.dispose();
  }
});

test("remove: an --image named like the project's own images stays unless the run built it", async () => {
  const calls = [];
  const stack = createStack({
    project: "c4v",
    image: "c4v-app",
    port: 3990,
    runner: async (command, args) => {
      calls.push([command, ...args].join(" "));
      return { stdout: Buffer.from(args.includes("config") ? "c4v-app\nc4v-mock-oidc\n" : "") };
    },
  });
  try {
    await stack.remove();
    expect(calls.at(-1)).toBe("docker image rm c4v-mock-oidc");
    await stack.remove({ image: true });
    expect(calls.at(-1)).toBe("docker image rm c4v-mock-oidc c4v-app");
  } finally {
    stack.dispose();
  }
});

test("remove: a stack that cannot be taken down is reported, and its image stays", async () => {
  const calls = [];
  const stack = createStack({
    project: "c4visual-test",
    image: "c4visual:test",
    port: 3990,
    runner: async (command, args) => {
      calls.push([command, ...args].join(" "));
      throw new Error("the daemon is gone");
    },
  });
  try {
    await expect(stack.remove({ image: true })).rejects.toThrow("the daemon is gone");
    expect(calls).toHaveLength(1);
  } finally {
    stack.dispose();
  }
});

test("both scripts end with remove, passed or failed, and take the image only when they built it", () => {
  const teardown = (script) => {
    const source = readFileSync(new URL(`./${script}`, import.meta.url), "utf8");
    const text = source.slice(source.lastIndexOf("} finally {"), source.lastIndexOf("\nif ("));
    // --keep leaves the stack and everything it needs.
    expect(text, script).toMatch(
      /if \(options\.keep\) \{[\s\S]*downCommand[\s\S]*\} else \{[\s\S]*\.remove\(/,
    );
    return text;
  };
  expect(teardown("e2e.mjs")).toContain(".remove({ image: options.build && !options.keepImage })");
  // The smoke test's image still serves the quick start after the stack is gone: it goes last,
  // also when a check failed.
  const smoke = teardown("docker-smoke.mjs");
  expect(smoke).toContain("await stack.remove().catch(");
  const last =
    "if (!options.keep && options.build && !options.keepImage)\n    await removeImage([options.image, options.knowledgeImage]);";
  expect(smoke).toContain(last);
  expect(smoke.indexOf("quickStartSmoke(")).toBeGreaterThan(smoke.indexOf("stack.remove()"));
  expect(smoke.indexOf(last)).toBeGreaterThan(smoke.indexOf("quickStartSmoke("));
});

test("removeImage: one image or several, none is no command, a failure is no error", async () => {
  const calls = [];
  const runner = async (command, args) => {
    calls.push([command, ...args].join(" "));
    throw new Error("No such image");
  };
  await removeImage("c4visual:test", runner);
  await removeImage(["a", "b:1"], runner);
  await removeImage([], runner);
  expect(calls).toEqual(["docker image rm c4visual:test", "docker image rm a b:1"]);
});

test("logs: undefined when compose cannot tell", async () => {
  const stack = createStack({
    project: "c4visual-test",
    image: "c4visual:test",
    port: 3990,
    runner: async () => {
      throw new Error("no such project");
    },
  });
  try {
    expect(await stack.logs({ tail: "all", services: ["c4visual"] })).toBeUndefined();
  } finally {
    stack.dispose();
  }
});

test("source image builds stamp the exact commit excluded from Docker's context", async () => {
  const calls = [];
  const commit = "1234567890abcdef1234567890abcdef12345678";
  const stack = createStack({
    ...defaults,
    runner: async (command, args) => {
      calls.push([command, args]);
      return { stdout: Buffer.from(`${commit}\n`) };
    },
  });
  try {
    await stack.build();
    expect(calls[0]).toEqual(["git", ["rev-parse", "HEAD"]]);
    expect(calls[1][1].slice(-4)).toEqual([
      "build",
      "--build-arg",
      `C4V_COMMIT=${commit}`,
      "c4visual",
    ]);
    // The build from this checkout: compose.build.yaml over compose.yaml, which pulls the release.
    expect(calls[1][1].slice(0, 7)).toEqual([
      "compose",
      "-p",
      defaults.project,
      "-f",
      "compose.yaml",
      "-f",
      BUILD_FILE,
    ]);
    // Every other command runs the built tag of the env file, without the build file.
    await stack.up();
    expect(calls[2][1]).not.toContain(BUILD_FILE);
    expect(readFileSync(stack.envFile, "utf8")).toMatch(/^C4V_IMAGE=c4visual:test$/m);
  } finally {
    stack.dispose();
  }
});

test("the build layers the stack's own compose files after the build file", async () => {
  const calls = [];
  const stack = createStack({
    ...defaults,
    files: ["apps/web/e2e/compose.oidc.yaml"],
    runner: async (command, args) => {
      calls.push([command, args]);
      return { stdout: Buffer.from("1234567890abcdef1234567890abcdef12345678\n") };
    },
  });
  try {
    await stack.build();
    const files = calls[1][1].filter((_, i) => calls[1][1][i - 1] === "-f");
    expect(files).toEqual(["compose.yaml", BUILD_FILE, "apps/web/e2e/compose.oidc.yaml"]);
  } finally {
    stack.dispose();
  }
});

test("with a knowledge image the stack switches the container on, builds both images and removes both", async () => {
  const calls = [];
  const commit = "1234567890abcdef1234567890abcdef12345678";
  const options = {
    ...defaults,
    runner: async (command, args) => {
      calls.push([command, args]);
      return { stdout: Buffer.from(`${commit}\n`) };
    },
  };
  const stack = createStack({ ...options, knowledgeImage: "c4visual-knowledge:test" });
  const without = createStack(options);
  try {
    const env = readFileSync(stack.envFile, "utf8");
    expect(env).toMatch(
      /^COMPOSE_PROFILES=knowledge\nC4V_KNOWLEDGE_IMAGE=c4visual-knowledge:test\nC4V_KNOWLEDGE_TOKEN=[\w-]{32,}$/m,
    );
    expect(readFileSync(without.envFile, "utf8")).not.toMatch(/KNOWLEDGE|COMPOSE_PROFILES/);
    await stack.build();
    const [, build] = calls.at(-1);
    expect(build.filter((_, i) => build[i - 1] === "-f")).toEqual([
      ...["compose.yaml", BUILD_FILE, KNOWLEDGE_BUILD_FILE],
    ]);
    expect(build.slice(-2)).toEqual(["c4visual", "knowledge"]);
    await stack.remove({ image: true });
    expect(calls.at(-1)).toEqual([
      "docker",
      ["image", "rm", "c4visual:test", "c4visual-knowledge:test"],
    ]);
  } finally {
    stack.dispose();
    without.dispose();
  }
  // Only the scripts that start the container know the option.
  expect(() => parseStackArgs(["--knowledge-image", "x"], defaults)).toThrow(/unknown argument/);
});

test("compose.build.yaml builds the c4visual service from this checkout and names the local tag", () => {
  const build = readFileSync(new URL(`../${BUILD_FILE}`, import.meta.url), "utf8");
  // Its image name, c4visual:local by default, is held by scripts/quick-start.test.mjs.
  expect(build).toMatch(/^ {2}c4visual:\n {4}image: .+\n {4}build:\n {6}context: \.\n/m);
  // The commit only from the build command, never from .env (scripts/deployment.test.mjs).
  expect(build).not.toContain("${C4V_COMMIT");
});

test("an invalid source stamp refuses before the image build", async () => {
  const calls = [];
  const stack = createStack({
    ...defaults,
    runner: async (command) => {
      calls.push(command);
      return { stdout: Buffer.from("not-a-commit\n") };
    },
  });
  try {
    await expect(stack.build()).rejects.toThrow("git did not return a source commit");
    expect(calls).toEqual(["git"]);
  } finally {
    stack.dispose();
  }
});

test("run: a child that exits before reading its input rejects with its exit, never throws", async () => {
  // More than any pipe buffer holds, so writing it fails once the child is gone.
  const input = Buffer.alloc(16 * 1024 * 1024, 120);
  await expect(
    run(process.execPath, ["-e", "process.stderr.write('gone early'); process.exit(3)"], {
      input,
      env: process.env,
    }),
  ).rejects.toThrow(/exited with 3[\s\S]*gone early/);
});

test("run: a child that exits 0 without reading its input still rejects", async () => {
  const input = Buffer.alloc(16 * 1024 * 1024, 120);
  await expect(
    run(process.execPath, ["-e", "process.stdin.destroy(); process.exit(0)"], {
      input,
      env: process.env,
    }),
  ).rejects.toThrow(/exited with 0 \(its input not read/);
  // A child that reads all of its input and exits 0 succeeds.
  const read = await run(
    process.execPath,
    [
      "-e",
      "let n = 0; process.stdin.on('data', (c) => { n += c.length; }); process.stdin.on('end', () => process.stdout.write(String(n)));",
    ],
    { input, env: process.env },
  );
  expect(read.stdout.toString()).toBe(String(input.length));
});
