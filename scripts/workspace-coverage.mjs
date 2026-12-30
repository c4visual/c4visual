// Measures each workspace's own tests with V8 coverage (docs/process/workflow.md, "Measuring workspace test
// coverage"; .github/workflows/coverage.yml):
//
//   node scripts/workspace-coverage.mjs                 everything, one after the other, then the report
//   node scripts/workspace-coverage.mjs part <name>     one part of PARTS, as the workflow does side by side
//   node scripts/workspace-coverage.mjs join            the report from the parts below coverage/parts/
//
// The report is coverage/workspaces/summary.json and summary.md. A part leaves the finished numbers of its
// workspaces, or, of a workspace that is split, Vitest's own report of its share; joining has Vitest merge the
// shares, so the numbers are those of one run.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = join(root, "coverage", "workspaces");
const parts = join(root, "coverage", "parts");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));

/** The workspaces whose tests are shared among several parts, each share a part of its own. */
const SHARES = { "apps/server": 3 };
/** The workspaces with a part of their own; `rest` measures every other one, a new one too. */
const ALONE = ["apps/web"];

/** Every workspace with a test suite, and those without, by name. */
export function workspaces(cwd = root) {
  const suites = [];
  const noSuite = [];
  for (const group of ["apps", "packages"])
    for (const entry of readdirSync(join(cwd, group), { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const manifest = join(cwd, group, entry.name, "package.json");
      if (!entry.isDirectory() || !existsSync(manifest)) continue;
      (read(manifest).scripts?.test ? suites : noSuite).push(`${group}/${entry.name}`);
    }
  return { suites, noSuite };
}

/** The parts by name, each with what it measures: `{ workspace, shard? }`. Together: every suite once. */
export function partsOf(suites) {
  const named = {};
  const rest = [];
  for (const workspace of suites) {
    const name = workspace.split("/")[1];
    const shares = SHARES[workspace];
    if (shares)
      for (let share = 1; share <= shares; share++)
        named[`${name}-${share}`] = [{ workspace, shard: `${share}/${shares}` }];
    else if (ALONE.includes(workspace)) named[name] = [{ workspace }];
    else rest.push({ workspace });
  }
  return { ...named, rest };
}

const COVERAGE = [
  "--coverage.enabled",
  "--coverage.include=src/**/*.{ts,tsx,mjs}",
  "--coverage.exclude=**/generated/**",
  "--coverage.exclude=**/*.d.ts",
  "--coverage.reporter=json-summary",
  "--coverage.reporter=json",
];

function vitest(workspace, args) {
  const cli = join(
    dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
    "vitest.mjs",
  );
  execFileSync(process.execPath, [cli, "run", ...args], {
    cwd: join(root, workspace),
    stdio: "inherit",
    env: { ...process.env, C4V_MEASURE_COVERAGE: "1" },
  });
}

/** Measures a workspace, or one share of it, into `dir`. */
function measure({ workspace, shard }, dir) {
  console.log(`Measuring ${workspace}${shard ? `, share ${shard}` : ""}`);
  vitest(workspace, [
    // Coverage adds work to fixture setup and worker reloads. Ordinary CI keeps its deadlines.
    "--hookTimeout=60000",
    "--testTimeout=30000",
    "--maxWorkers=4",
    // They check nothing but a time, which the measuring makes several times longer. Ordinary CI runs them.
    "--exclude=**/*-speed.test.ts",
    ...COVERAGE,
    `--coverage.reportsDirectory=${join(dir, workspace)}`,
    ...(shard
      ? [
          `--shard=${shard}`,
          "--reporter=default",
          "--reporter=blob",
          `--outputFile.blob=${join(dir, "shares", workspace, `${shard.replace("/", "-of-")}.json`)}`,
        ]
      : []),
  ]);
}

/** Lines, branches and the missed branches of one measured workspace, from Vitest's reports in `dir`. */
function numbersOf(workspace, dir) {
  const { lines, branches } = read(join(dir, "coverage-summary.json")).total;
  const uncovered = [];
  let missedOutcomes = 0;
  for (const file of Object.values(read(join(dir, "coverage-final.json")))) {
    const missed = [];
    for (const [id, counts] of Object.entries(file.b)) {
      const branch = file.branchMap[id];
      counts.forEach((hits, index) => {
        // An implicit else has no statement of its own. Point to its condition.
        if (hits <= 0) missed.push(branch.locations[index].start.line ?? branch.loc.start.line);
      });
    }
    missedOutcomes += missed.length;
    if (missed.length)
      uncovered.push({
        // Another machine's path, when a part was measured there: from the workspace's folder on.
        file: `${workspace}/${file.path.replaceAll("\\", "/").split(`/${workspace}/`).at(-1)}`,
        missed: missed.length,
        lines: [...new Set(missed)].sort((a, b) => a - b),
      });
  }
  if (missedOutcomes !== branches.total - branches.covered)
    throw new Error(`Missed branch outcomes do not reconcile with the summary for ${workspace}`);
  return { row: { workspace, lines, branches }, uncovered };
}

function writeReport(measured, noSuite) {
  const rows = measured.map(({ row }) => row);
  const uncovered = measured
    .flatMap((one) => one.uncovered)
    .sort((a, b) => b.missed - a.missed || a.file.localeCompare(b.file));
  const totals = Object.fromEntries(
    ["lines", "branches"].map((metric) => [
      metric,
      rows.reduce(
        (sum, row) => ({
          covered: sum.covered + row[metric].covered,
          total: sum.total + row[metric].total,
        }),
        { covered: 0, total: 0 },
      ),
    ]),
  );
  const display = ({ covered, total }) =>
    total ? `${covered}/${total} (${((100 * covered) / total).toFixed(2)}%)` : "0/0";
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, "summary.json"),
    `${JSON.stringify({ workspaces: rows, totals, noSuite, uncovered }, null, 2)}\n`,
  );
  const report = [
    "# Workspace test coverage",
    "",
    "| Workspace | Lines | Branches |",
    "|---|---:|---:|",
    ...rows.map(
      ({ workspace, lines, branches }) =>
        `| ${workspace} | ${display(lines)} | ${display(branches)} |`,
    ),
    `| **All measured sources** | ${display(totals.lines)} | ${display(totals.branches)} |`,
    "",
    `Workspaces without a test suite: ${noSuite.join(", ")}.`,
    "",
    "## Uncovered branches",
    "",
    "Files are ordered by missed branch outcomes. Line numbers locate them in the measured revision.",
    "",
    "| Source | Missed outcomes | Lines |",
    "|---|---:|---|",
    ...uncovered.map(({ file, missed, lines }) => `| ${file} | ${missed} | ${lines.join(", ")} |`),
  ];
  writeFileSync(join(out, "summary.md"), `${report.join("\n")}\n`);
  console.log(`Lines ${display(totals.lines)}, branches ${display(totals.branches)}`);
}

/** Has Vitest merge the shares of `workspace` that the parts left, all of them or none. */
function mergeShares(workspace, dir) {
  const shares = join(dir, "shares", workspace);
  const [found, wanted] = [existsSync(shares) ? readdirSync(shares).length : 0, SHARES[workspace]];
  if (found !== wanted) throw new Error(`${workspace}: ${found} of ${wanted} shares were measured`);
  vitest(workspace, [
    `--merge-reports=${shares}`,
    ...COVERAGE,
    `--coverage.reportsDirectory=${join(dir, workspace)}`,
  ]);
}

function main([command, name, ...more]) {
  const { suites, noSuite } = workspaces();
  if (command === undefined) {
    for (const workspace of suites) measure({ workspace }, out);
    writeReport(
      suites.map((workspace) => numbersOf(workspace, join(out, workspace))),
      noSuite,
    );
  } else if (
    command === "part" &&
    more.length === 0 &&
    Object.hasOwn(partsOf(suites), name ?? "")
  ) {
    rmSync(parts, { recursive: true, force: true });
    for (const task of partsOf(suites)[name]) measure(task, parts);
    // A share's own numbers are not the workspace's: only its report for the merge is kept.
    for (const { workspace, shard } of partsOf(suites)[name])
      if (shard) rmSync(join(parts, workspace), { recursive: true, force: true });
  } else if (command === "join" && name === undefined) {
    for (const workspace of suites) if (SHARES[workspace]) mergeShares(workspace, parts);
    const measured = suites.map((workspace) => numbersOf(workspace, join(parts, workspace)));
    writeReport(measured, noSuite);
  } else
    throw new Error(
      `Usage: node scripts/workspace-coverage.mjs [part <${Object.keys(partsOf(suites)).join("|")}> | join]`,
    );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
