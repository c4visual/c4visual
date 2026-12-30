// The weekly coverage run's comparison with its baseline (scripts/coverage-baseline.mjs).

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";
import {
  baselineOf,
  coverageDrops,
  raisedBaseline,
  withoutBaseline,
} from "./coverage-baseline.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

const row = (workspace, lines, branches) => ({
  workspace,
  lines: { covered: lines[0], total: lines[1] },
  branches: { covered: branches[0], total: branches[1] },
});
const summary = (...workspaces) => ({ workspaces });
const baseline = baselineOf(summary(row("packages/model", [990, 1000], [900, 1000])));

test("the baseline holds each workspace's percentages of lines and branches", () => {
  expect(baseline).toEqual({ "packages/model": { lines: 99, branches: 90 } });
  expect(baselineOf(summary(row("packages/x", [2, 3], [0, 0])))).toEqual({
    "packages/x": { lines: 66.67, branches: 100 },
  });
});

test("only a clear drop fails: more than a point, and more than a handful of lines or branches", () => {
  const drops = (...rows) => coverageDrops(summary(...rows), baseline);
  expect(drops(row("packages/model", [990, 1000], [900, 1000]))).toEqual([]);
  expect(drops(row("packages/model", [1000, 1000], [1000, 1000]))).toEqual([]);
  // A point is the week's noise: moved code, a new file.
  expect(drops(row("packages/model", [980, 1000], [890, 1000]))).toEqual([]);
  expect(drops(row("packages/model", [979, 1000], [880, 1000]))).toEqual([
    "packages/model: lines 97.90 %, baseline 99.00 %",
    "packages/model: branches 88.00 %, baseline 90.00 %",
  ]);
  // One line of a package of 50 is two points, not a drop to stop for.
  expect(drops(row("packages/model", [48, 50], [45, 50]))).toEqual([]);
});

test("a workspace without a baseline is a finding, and so is one whose tests are gone (#819)", () => {
  const model = row("packages/model", [990, 1000], [900, 1000]);
  const added = summary(model, row("packages/new", [0, 100], [0, 100]));
  expect(withoutBaseline(added, baseline)).toEqual([
    expect.stringMatching(/^packages\/new: no baseline yet/),
  ]);
  expect(coverageDrops(added, baseline)).toEqual([]);
  expect(withoutBaseline(summary(model), baseline)).toEqual([]);
  expect(coverageDrops(summary(), baseline)).toEqual([expect.stringMatching(/^packages\/model: /)]);
});

test("the comparison itself fails without a baseline, not only its parts (#819)", () => {
  const committed = JSON.parse(read("scripts/coverage-baseline.json"));
  const compare = (workspaces) => {
    const root = mkdtempSync(join(tmpdir(), "c4visual-coverage-"));
    onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, "coverage/workspaces"), { recursive: true });
    for (const file of ["coverage-baseline.mjs", "coverage-baseline.json"])
      copyFileSync(new URL(file, import.meta.url), join(root, "scripts", file));
    writeFileSync(join(root, "coverage/workspaces/summary.json"), JSON.stringify({ workspaces }));
    return spawnSync(process.execPath, [join(root, "scripts/coverage-baseline.mjs")], {
      encoding: "utf8",
    });
  };
  const full = Object.keys(committed).map((name) => row(name, [100, 100], [100, 100]));
  expect(compare(full).status).toBe(0);
  const more = compare([...full, row("packages/new", [100, 100], [100, 100])]);
  expect(more.status).toBe(1);
  expect(more.stderr).toContain("packages/new: no baseline yet");
});

test("raising takes higher numbers and new workspaces, and lowers none", () => {
  const before = {
    "packages/b": { lines: 90, branches: 80 },
    "packages/z": { lines: 1, branches: 1 },
  };
  const measured = summary(
    row("packages/b", [95, 100], [70, 100]),
    row("packages/a", [60, 100], [50, 100]),
  );
  expect(Object.entries(raisedBaseline(measured, before))).toEqual([
    ["packages/a", { lines: 60, branches: 50 }],
    ["packages/b", { lines: 95, branches: 80 }],
    ["packages/z", { lines: 1, branches: 1 }],
  ]);
});

test("the committed baseline names workspaces with a test suite", () => {
  const committed = JSON.parse(read("scripts/coverage-baseline.json"));
  expect(Object.keys(committed).length).toBeGreaterThan(10);
  for (const [workspace, percentages] of Object.entries(committed)) {
    expect(existsSync(new URL(`../${workspace}/package.json`, import.meta.url)), workspace).toBe(
      true,
    );
    expect(JSON.parse(read(`${workspace}/package.json`)).scripts.test, workspace).toBeDefined();
    for (const value of Object.values(percentages)) expect(value, workspace).toBeGreaterThan(50);
  }
});

test("the workflow keeps the report, then compares it with the baseline", () => {
  const workflow = read(".github/workflows/coverage.yml");
  const places = [
    "- run: node scripts/workspace-coverage.mjs join\n",
    "- uses: actions/upload-artifact@",
    "run: node scripts/coverage-baseline.mjs\n",
  ].map((text) => workflow.lastIndexOf(text));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(workflow).not.toContain("continue-on-error");
});
