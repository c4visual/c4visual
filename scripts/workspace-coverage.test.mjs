// The parts of the coverage run (scripts/workspace-coverage.mjs, #839): together they measure every test suite
// exactly once, the workflow starts each of them, and one job joins them before the one comparison.

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { partsOf, workspaces } from "./workspace-coverage.mjs";

const workflow = readFileSync(
  new URL("../.github/workflows/coverage.yml", import.meta.url),
  "utf8",
);
const { suites, noSuite } = workspaces();

test("the parts measure every suite exactly once, a split one in all its shares", () => {
  const tasks = Object.values(partsOf(suites)).flat();
  const whole = tasks.filter(({ shard }) => !shard).map(({ workspace }) => workspace);
  const shared = Map.groupBy(
    tasks.filter(({ shard }) => shard),
    ({ workspace }) => workspace,
  );
  expect([...whole, ...shared.keys()].sort()).toEqual([...suites].sort());
  for (const [workspace, shares] of shared)
    expect(
      shares.map(({ shard }) => shard),
      workspace,
    ).toEqual(shares.map((_, index) => `${index + 1}/${shares.length}`));
  expect(suites).toEqual(expect.arrayContaining(["apps/server", "apps/web", "packages/model"]));
  expect(noSuite).toEqual(["apps/docs"]);
});

test("a new workspace is measured without a change here", () => {
  expect(partsOf([...suites, "packages/new"]).rest).toContainEqual({ workspace: "packages/new" });
});

test("the workflow starts each part and joins them only when all are there", () => {
  const [measure, join] = workflow.split("\n  coverage:\n");
  const matrix = /^ {8}part: \[(.+)\]$/m.exec(measure)?.[1].split(", ");
  expect(matrix?.sort()).toEqual(Object.keys(partsOf(suites)).sort());
  expect(measure).toMatch(
    /run: node scripts\/workspace-coverage\.mjs part \$\{\{ matrix\.part \}\}\n/,
  );
  expect(join).toMatch(/^ {4}needs: measure$/m);
  expect(join).not.toMatch(/^ {4}if:/m);
  const places = [
    "pattern: coverage-part-*",
    "workspace-coverage.mjs join\n",
    "coverage-baseline.mjs\n",
  ];
  const at = places.map((text) => join.indexOf(text));
  expect(at).not.toContain(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  // The shares are of no use once they are joined.
  expect(measure).toMatch(/^ {10}retention-days: 1$/m);
});
