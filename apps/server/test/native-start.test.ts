import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { engineVersion } from "../src/model/engine-version.ts";

const run = promisify(execFile);
const SERVER_DIR = fileURLToPath(new URL("..", import.meta.url));

// Vitest resolves the workspace packages' extensionless imports itself; plain Node (pnpm dev and
// start) needs src/resolve-hooks.ts, also in the compile worker. This loads the whole server the
// way the scripts do and compiles in a compile worker too. The child
// process loads the server and Langium from source, which takes far longer than vitest's default
// 5 s while the other packages' tests run in parallel, so the test sets its own timeout.
test("plain Node loads the server and the compiler with the resolve hooks, also in a worker", {
  timeout: 60_000,
}, async () => {
  const { stdout } = await run(
    process.execPath,
    ["--import", "./src/resolve-hooks.ts", "test/native/load-server.ts"],
    { cwd: SERVER_DIR, timeout: 55_000 },
  );
  const output = JSON.parse(stdout);
  expect(output).toEqual({
    buildApp: "function",
    elements: ["element:erp"],
    workerElements: ["element:erp"],
    engineVersion: await engineVersion(),
  });
});

test("the engine version hashes the compiler sources and is stable", async () => {
  const version = await engineVersion();
  expect(version).toMatch(/^src-[0-9a-f]{20}$/);
  expect(await engineVersion()).toBe(version);
});

// The engine reads the sources all at once; the hash still takes them in this order:
// package by package, package.json first, then the sorted paths. So the version a server stored
// in the compile cache before stays the same.
test("the engine version hashes package by package, package.json first, then sorted paths", async () => {
  const packages = new URL("../../../packages/", import.meta.url);
  const keys: string[] = [];
  for (const name of ["bpmn", "dsl", "engine", "model"]) {
    const src = fileURLToPath(new URL(`${name}/src/`, packages));
    const entries = await readdir(src, { recursive: true, withFileTypes: true });
    const paths = entries
      .filter((entry) => entry.isFile())
      .map((entry) => relative(src, join(entry.parentPath, entry.name)).replaceAll(sep, "/"))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    keys.push(`${name}/package.json`, ...paths.map((path) => `${name}/src/${path}`));
  }
  const contents = await Promise.all(keys.map((key) => readFile(new URL(key, packages))));
  const hash = createHash("sha256");
  keys.forEach((key, index) => {
    hash.update(`${key}\0`);
    hash.update(contents[index] ?? "");
    hash.update("\0");
  });
  expect(await engineVersion()).toBe(`src-${hash.digest("hex").slice(0, 20)}`);
});
