// The weekly coverage report against a committed baseline (.github/workflows/coverage.yml): fails
// when a workspace's own tests cover clearly less than when the baseline was taken, so a drop is
// noticed without reading the report every week. No gate on pull requests: the measurement takes
// 15 to 25 minutes.
//
//   node scripts/workspace-coverage.mjs       measures and writes coverage/workspaces/summary.json
//   node scripts/coverage-baseline.mjs        compares it with scripts/coverage-baseline.json
//   node scripts/coverage-baseline.mjs --update   takes the measured numbers as the new baseline
//
// The baseline holds percentages of lines and branches per workspace. It is raised or lowered by
// hand with --update, from the artifact `workspace-coverage` of a run on `main` or a local one,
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

/**
 * The clear drops of `summary` below `baseline`, as messages. A workspace without a baseline (a new
 * one) is no drop; one the baseline names and the run did not measure is, because its tests are gone.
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
  if (args.length > 1 || (args.length === 1 && args[0] !== "--update"))
    throw new Error("Usage: node scripts/coverage-baseline.mjs [--update]");
  const summary = JSON.parse(readFileSync(SUMMARY, "utf8"));
  if (args[0] === "--update") {
    writeFileSync(BASELINE, `${JSON.stringify(baselineOf(summary), null, 2)}\n`);
    return;
  }
  const baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
  const drops = coverageDrops(summary, baseline);
  for (const { workspace } of summary.workspaces)
    if (!baseline[workspace]) console.log(`${workspace} has no baseline yet`);
  if (drops.length === 0) {
    console.log("No workspace is clearly below its coverage baseline.");
    return;
  }
  throw new Error(`Test coverage fell below scripts/coverage-baseline.json:\n${drops.join("\n")}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
