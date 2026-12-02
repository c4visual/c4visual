import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, test } from "vitest";
import { sourceDirty } from "../src/ai/eval/persona-cli.ts";

// The live evaluation's clean-source gate covers what the fixture reader reads: the working
// tree of the fixture folder, tracked or not.
const run = promisify(execFile);
const FIXTURE = "examples/fixture";
let root: string;
const git = (...args: string[]) =>
  run(
    "git",
    [
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd: root },
  );
const write = async (path: string, text: string) => {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), text);
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "c4visual-persona-source-"));
  await git("init", "--quiet");
  await write(`${FIXTURE}/catalog/core.c4v`, 'company demo "Demo" {}\n');
  await write(".gitignore", "*.local.c4v\n");
  await git("add", ".");
  await git("commit", "--quiet", "-m", "fixture");
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

test("a committed fixture is clean source", async () => {
  expect(await sourceDirty(root, FIXTURE)).toBe(false);
  // An untracked file outside the fixture is not read by the evaluation.
  await write("notes.txt", "scratch");
  expect(await sourceDirty(root, FIXTURE)).toBe(false);
});

test("a changed tracked file is no clean source", async () => {
  await write(`${FIXTURE}/catalog/core.c4v`, 'company demo "Changed" {}\n');
  expect(await sourceDirty(root, FIXTURE)).toBe(true);
});

test("an untracked fixture file is no clean source", async () => {
  await write(`${FIXTURE}/departments/sales/sales.c4v`, 'department sales "Sales" {}\n');
  expect(await sourceDirty(root, FIXTURE)).toBe(true);
});

test("an ignored fixture file is no clean source", async () => {
  await write(`${FIXTURE}/departments/sales/sales.local.c4v`, 'department sales "Sales" {}\n');
  expect((await git("status", "--porcelain")).stdout).toBe("");
  expect(await sourceDirty(root, FIXTURE)).toBe(true);
});
