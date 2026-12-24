// The weekly coverage run's comparison with its baseline (scripts/coverage-baseline.mjs).

import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { baselineOf, coverageDrops } from "./coverage-baseline.mjs";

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

test("a new workspace needs no baseline, and one whose tests are gone is a finding", () => {
  const model = row("packages/model", [990, 1000], [900, 1000]);
  expect(coverageDrops(summary(model, row("packages/new", [0, 100], [0, 100])), baseline)).toEqual(
    [],
  );
  expect(coverageDrops(summary(), baseline)).toEqual([expect.stringMatching(/^packages\/model: /)]);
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
    "- run: node scripts/workspace-coverage.mjs\n",
    "- uses: actions/upload-artifact@",
    "run: node scripts/coverage-baseline.mjs\n",
  ].map((text) => workflow.indexOf(text));
  expect(places).not.toContain(-1);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(workflow).not.toContain("continue-on-error");
});
