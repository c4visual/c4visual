// Runs normalize-eol.mjs against throwaway directories, and checks that the generated sources in
// this repo are LF (`pnpm test` regenerates them first, so on Windows this covers the generator).

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";

const script = fileURLToPath(new URL("./normalize-eol.mjs", import.meta.url));
const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-eol-"));
  dirs.push(dir);
  return dir;
}

function write(file, content) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
}

function run(...args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

test("rewrites CRLF to LF in files and directories, recursively", () => {
  const dir = tempDir();
  write(path.join(dir, "gen", "ast.ts"), "export const a = 1;\r\n\r\nexport const ü = 'ä';\r\n");
  write(path.join(dir, "gen", "nested", "module.ts"), "line 1\r\nline 2\nline 3\r\n");
  write(path.join(dir, "single.ts"), "x\r\ny\r\n");

  const result = run(path.join(dir, "gen"), path.join(dir, "single.ts"));

  expect(result.status).toBe(0);
  expect(result.stdout).toContain("rewrote 3 file(s)");
  expect(readFileSync(path.join(dir, "gen", "ast.ts"), "utf8")).toBe(
    "export const a = 1;\n\nexport const ü = 'ä';\n",
  );
  expect(readFileSync(path.join(dir, "gen", "nested", "module.ts"), "utf8")).toBe(
    "line 1\nline 2\nline 3\n",
  );
  expect(readFileSync(path.join(dir, "single.ts"), "utf8")).toBe("x\ny\n");
});

test("leaves LF files untouched", () => {
  const dir = tempDir();
  const file = path.join(dir, "grammar.ts");
  write(file, "already\nlf\n");
  const past = new Date("2020-01-01T00:00:00Z");
  utimesSync(file, past, past);

  const result = run(dir);

  expect(result.status).toBe(0);
  expect(result.stdout).toBe("");
  expect(readFileSync(file, "utf8")).toBe("already\nlf\n");
  expect(statSync(file).mtime.getTime()).toBe(past.getTime());
});

// Two tests: each start of Node can take seconds on a busy Windows runner.
test("fails without arguments", () => {
  expect(run().status).toBe(2);
});

test("fails for a missing path", () => {
  expect(run(path.join(tempDir(), "missing")).status).not.toBe(0);
});

test("generated sources in the repo are LF", () => {
  const generated = [];
  for (const group of ["apps", "packages"]) {
    for (const name of readdirSync(path.join(repoRoot, group)).sort()) {
      const dir = path.join(repoRoot, group, name, "src", "generated");
      if (existsSync(dir)) generated.push(dir);
    }
  }
  expect(generated.length).toBeGreaterThan(0);

  const withCrlf = [];
  for (const dir of generated) {
    for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = path.join(entry.parentPath, entry.name);
      if (!readFileSync(file, "utf8").includes("\r\n")) continue;
      withCrlf.push(path.relative(repoRoot, file).replaceAll(path.sep, "/"));
    }
  }
  expect(withCrlf).toEqual([]);
});
