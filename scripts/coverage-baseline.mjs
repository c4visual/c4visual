// The weekly coverage report against a committed baseline (.github/workflows/coverage.yml): fails
// when a workspace's own tests cover clearly less than when the baseline was taken, or when one has no
// baseline, so a drop is noticed without reading the report every week. No gate on pull requests: the measurement takes
// about 40 minutes.
//
//   node scripts/workspace-coverage.mjs       measures and writes coverage/workspaces/summary.json
//   node scripts/coverage-baseline.mjs        compares it with scripts/coverage-baseline.json
//   node scripts/coverage-baseline.mjs --raise    takes the measured numbers that are higher, and new workspaces
//   node scripts/coverage-baseline.mjs --update   takes all measured numbers, the lower ones too
//
// The baseline holds percentages of lines and branches per workspace. It is raised with --raise and lowered
// with --update, by hand, from the artifact `workspace-coverage` of a run on `main` or a local one,
// and a lower number is a decision its pull request explains.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SUMMARY = new URL("../coverage/workspaces/summary.json", import.meta.url);
const BASELINE = new URL("./coverage-baseline.json", import.meta.url);

/** A drop counts above this many percentage points ... */
export const POINTS = 1;
/** ... and only when it is more than this many lines or branches: one is 2 % of a tiny package. */
export const COUNT = 5;

const percent = ({ covered, total }) => (total === 0 ? 100 : (100 * covered) / total);

/** The baseline of a measured summary: percentages with two decimals, per workspace. */
export function baselineOf(summary) {
  return Object.fromEntries(
    summary.workspaces.map(({ workspace, lines, branches }) => [
      workspace,
      { lines: Number(percent(lines).toFixed(2)), branches: Number(percent(branches).toFixed(2)) },
    ]),
  );
}

/** `baseline` with every number of `summary` that is higher, and with its new workspaces. None gets lower. */
export function raisedBaseline(summary, baseline) {
  const raised = Object.entries(baselineOf(summary)).map(([workspace, now]) => {
    const before = baseline[workspace] ?? now;
    return [
      workspace,
      {
        lines: Math.max(before.lines, now.lines),
        branches: Math.max(before.branches, now.branches),
      },
    ];
  });
  return Object.fromEntries(
    Object.entries({ ...baseline, ...Object.fromEntries(raised) }).sort(([a], [b]) =>
      a < b ? -1 : 1,
    ),
  );
}

/** The measured workspaces that `baseline` does not name, as messages: a drop there would go unnoticed. */
export function withoutBaseline(summary, baseline) {
  return summary.workspaces
    .filter(({ workspace }) => !Object.hasOwn(baseline, workspace))
    .map(
      ({ workspace }) =>
        `${workspace}: no baseline yet (add it with node scripts/coverage-baseline.mjs --raise)`,
    );
}

/**
 * The clear drops of `summary` below `baseline`, as messages. A workspace the baseline names and the run
 * did not measure is one, because its tests are gone; one without a baseline: {@link withoutBaseline}.
 */
export function coverageDrops(summary, baseline) {
  const measured = new Map(summary.workspaces.map((row) => [row.workspace, row]));
  return Object.entries(baseline).flatMap(([workspace, expected]) => {
    const row = measured.get(workspace);
    if (!row) return [`${workspace}: not measured (remove it from the baseline if it is gone)`];
    return ["lines", "branches"].flatMap((metric) => {
      const now = percent(row[metric]);
      const points = expected[metric] - now;
      if (points <= POINTS || (points / 100) * row[metric].total <= COUNT) return [];
      return [
        `${workspace}: ${metric} ${now.toFixed(2)} %, baseline ${expected[metric].toFixed(2)} %`,
      ];
    });
  });
}

function main(args) {
  if (args.length > 1 || (args.length === 1 && !["--raise", "--update"].includes(args[0])))
    throw new Error("Usage: node scripts/coverage-baseline.mjs [--raise|--update]");
  const summary = JSON.parse(readFileSync(SUMMARY, "utf8"));
  const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
  if (args.length === 1) {
    const next = args[0] === "--update" ? baselineOf(summary) : raisedBaseline(summary, baseline);
    writeFileSync(BASELINE, `${JSON.stringify(next, null, 2)}\n`);
    return;
  }
  const problems = [...withoutBaseline(summary, baseline), ...coverageDrops(summary, baseline)];
  if (problems.length === 0) {
    console.log("Every workspace has a coverage baseline, and none is clearly below it.");
    return;
  }
  throw new Error(`Against scripts/coverage-baseline.json:\n${problems.join("\n")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
