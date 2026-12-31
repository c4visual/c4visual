import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./demo-texts.mjs";

// What the command prints and writes, with a small company: that the real one is read in English is held by apps/server/test/demo-texts.test.ts, and takes a while.
const commit = (ref, name) => ({
  ...{ kind: "commit", ref },
  files: new Map([["departments/einkauf/einkauf.c4v", `department einkauf "${name}" {}\n`]]),
});
const demo = async () => ({
  german: [commit("main", "Einkauf")],
  steps: [commit("main", "Buying"), commit("main", "Purchasing"), commit("scenario/x", "Later")],
  missing: [
    { text: "Lager", file: "catalog/a.c4v", piece: "catalog" },
    { text: "x.md", file: "x.md", piece: "documents", changed: true },
  ],
  unused: [{ text: "Alt", list: "names.json" }],
});

let said;
beforeEach(() => {
  said = [];
  vi.spyOn(console, "log").mockImplementation((line) => said.push(line));
});
afterEach(() => {
  vi.restoreAllMocks();
  process.exitCode = undefined;
});

test("names what has no text yet and what nobody needs, and fails then", async () => {
  await run([], demo);
  expect(said).toEqual([
    'catalog/a.c4v: no text for "Lager"',
    "x.md has changed since it was translated: bring the other one up to date, then --seen x.md",
    'names.json: not used: "Alt"',
  ]);
  expect(process.exitCode).toBe(1);
  process.exitCode = undefined;
  await run([], async () => ({ ...(await demo()), missing: [], unused: [] }));
  expect(process.exitCode).toBeUndefined();
});

test("lists the texts of a piece to fill in", async () => {
  await run(["--list", "catalog"], demo);
  expect(said.map((line) => JSON.parse(line))).toEqual([{ Lager: "" }]);
});

test("writes main as it is loaded, for an editor", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "c4v-demo-texts-"));
  try {
    await run(["--out", out], demo);
    expect(readFileSync(path.join(out, "departments/einkauf/einkauf.c4v"), "utf8")).toBe(
      'department einkauf "Purchasing" {}\n',
    );
    expect(said[0]).toBe(`1 files in ${out}`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
  expect(existsSync(out)).toBe(false);
});
