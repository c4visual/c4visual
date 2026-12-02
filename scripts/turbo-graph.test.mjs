// Checks turbo's task graph (a dry run of `test`, `typecheck` and `build`, nothing executes):
// - every task waits for the `generate` of its own package and of each internal package it
//   reaches, directly or transitively (package.json dependencies), so nothing reads
//   packages/dsl/src/generated while dsl#generate rewrites it;
// - a task hash includes the hashes of the tasks it depends on, and the no-op `transit` chain
//   hashes each package's files, so an edit in any of those packages changes the hash and a cached
//   pass is not replayed;
// - inputs read from outside the dependency graph are declared (diagram-ui reads the web tokens,
//   the cli bundle inlines the example).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const turbo = path.join(repoRoot, "node_modules", "turbo", "bin", "turbo");
const TASKS = ["test", "typecheck", "build"];

const dry = JSON.parse(
  execFileSync(process.execPath, [turbo, "run", ...TASKS, "--dry=json"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  }),
);
const tasks = new Map(dry.tasks.map((task) => [task.taskId, task]));
const runs = (task) => task.command !== "<NONEXISTENT>";

/** Internal dependencies per package name, from each package's package.json. */
const internalDeps = (() => {
  const directories = new Map(dry.tasks.map((task) => [task.package, task.directory]));
  const manifests = new Map(
    [...directories].map(([name, dir]) => [
      name,
      JSON.parse(readFileSync(path.join(repoRoot, dir, "package.json"), "utf8")),
    ]),
  );
  return new Map(
    [...manifests].map(([name, manifest]) => [
      name,
      Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
        .filter((dep) => manifests.has(dep))
        .sort(),
    ]),
  );
})();

/** Every internal package `name` reaches through its dependencies. */
function reachedPackages(name, seen = new Set()) {
  for (const dep of internalDeps.get(name) ?? []) {
    if (seen.has(dep)) continue;
    seen.add(dep);
    reachedPackages(dep, seen);
  }
  return seen;
}

/** Every task `taskId` waits for, directly or through other tasks. */
function awaitedTasks(taskId) {
  const seen = new Set();
  const stack = [taskId];
  while (stack.length > 0) {
    for (const dep of tasks.get(stack.pop())?.dependencies ?? []) {
      if (seen.has(dep)) continue;
      seen.add(dep);
      stack.push(dep);
    }
  }
  return seen;
}

const packagesWith = (taskName) =>
  [...internalDeps.keys()].filter((name) => {
    const task = tasks.get(`${name}#${taskName}`);
    return task !== undefined && runs(task);
  });

test("the dry run covers the workspace, with a no-op transit node in every package", () => {
  expect(internalDeps.size).toBeGreaterThanOrEqual(14);
  expect(runs(tasks.get("@c4visual/dsl#generate"))).toBe(true);
  for (const name of internalDeps.keys()) {
    expect(runs(tasks.get(`${name}#transit`)), `${name}#transit`).toBe(false);
  }
  // engine and mcp have no generate script: their transit nodes still pass the chain on.
  expect(tasks.get("@c4visual/dsl#transit").dependencies).toContain("@c4visual/dsl#generate");
  expect(tasks.get("@c4visual/engine#transit").dependencies).toContain("@c4visual/dsl#transit");
  expect(tasks.get("@c4visual/mcp#transit").dependencies).toContain("@c4visual/engine#transit");
});

describe.each(TASKS)("%s", (taskName) => {
  test("waits for the generate of every package it reaches, transitively", () => {
    const missing = packagesWith(taskName).flatMap((name) => {
      const awaited = awaitedTasks(`${name}#${taskName}`);
      return [...reachedPackages(name), name]
        .filter((dep) => !awaited.has(`${dep}#generate`))
        .map((dep) => `${name}#${taskName} -> ${dep}#generate`);
    });
    expect(missing).toEqual([]);
  });
});

test("test and typecheck of every package that reaches dsl wait for @c4visual/dsl#generate", () => {
  const reachDsl = [...internalDeps.keys()].filter((name) =>
    reachedPackages(name).has("@c4visual/dsl"),
  );
  // The ones #116-#118 saw racing: cli and mcp (through engine), server (through engine and mcp).
  expect(reachDsl).toEqual(
    expect.arrayContaining(["@c4visual/cli", "@c4visual/mcp", "@c4visual/server"]),
  );
  for (const name of reachDsl) {
    for (const taskName of ["test", "typecheck"]) {
      expect(awaitedTasks(`${name}#${taskName}`), `${name}#${taskName}`).toContain(
        "@c4visual/dsl#generate",
      );
    }
  }
});

test("transit hashes its package's sources, so dependents' hashes follow every edit", () => {
  const dependedOn = new Set([...internalDeps.values()].flat());
  for (const name of dependedOn) {
    const inputs = Object.keys(tasks.get(`${name}#transit`).inputs);
    expect(inputs, `${name}#transit`).toEqual(
      expect.arrayContaining(["package.json", "src/index.ts"]),
    );
  }
});

test("diagram-ui's test hashes its own files, the tokens among them, and the example, no app's", () => {
  const inputs = Object.keys(tasks.get("@c4visual/diagram-ui#test").inputs);
  expect(inputs).toEqual(
    expect.arrayContaining([
      "../../examples/muster-fertigung/c4visual.json",
      "package.json",
      "src/index.ts",
      "src/theme/tokens.css",
      "test/canvas-heatmap.test.tsx",
    ]),
  );
  expect(inputs.filter((input) => input.startsWith("../../apps/"))).toEqual([]);
});

test("cli's build hashes the example it bundles for init --example", () => {
  const inputs = Object.keys(tasks.get("@c4visual/cli#build").inputs);
  expect(inputs).toEqual(
    expect.arrayContaining([
      "../../examples/muster-fertigung/README.md",
      "../../examples/muster-fertigung/c4visual.json",
      "../../examples/muster-fertigung/departments/vertrieb/processes/order-to-cash.bpmn",
      "src/example.ts",
    ]),
  );
});
