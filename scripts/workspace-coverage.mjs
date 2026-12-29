import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = join(root, "coverage", "workspaces");
const vitest = join(
  dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
  "vitest.mjs",
);
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const rows = [];
const uncovered = [];
const missing = [];
const totals = { lines: { covered: 0, total: 0 }, branches: { covered: 0, total: 0 } };

for (const group of ["apps", "packages"]) {
  for (const entry of readdirSync(join(root, group), { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    if (!entry.isDirectory()) continue;
    const workspace = group + "/" + entry.name;
    const cwd = join(root, workspace);
    const manifest = join(cwd, "package.json");
    if (!existsSync(manifest)) continue;
    if (!read(manifest).scripts?.test) {
      missing.push(workspace);
      continue;
    }
    const dir = join(out, workspace);
    console.log("Measuring " + workspace);
    execFileSync(
      process.execPath,
      [
        vitest,
        "run",
        // Coverage adds work to fixture setup and worker reloads. Ordinary CI keeps its deadlines.
        "--hookTimeout=60000",
        "--testTimeout=30000",
        "--maxWorkers=4",
        // They check nothing but a time, which the measuring makes several times longer. Ordinary CI runs them.
        "--exclude=**/*-speed.test.ts",
        "--coverage.enabled",
        "--coverage.include=src/**/*.{ts,tsx,mjs}",
        "--coverage.exclude=**/generated/**",
        "--coverage.exclude=**/*.d.ts",
        "--coverage.reporter=json-summary",
        "--coverage.reporter=json",
        "--coverage.reportsDirectory=" + dir,
      ],
      { cwd, stdio: "inherit", env: { ...process.env, C4V_MEASURE_COVERAGE: "1" } },
    );
    const { lines, branches } = read(join(dir, "coverage-summary.json")).total;
    rows.push({ workspace, lines, branches });
    for (const [metric, value] of Object.entries({ lines, branches })) {
      totals[metric].covered += value.covered;
      totals[metric].total += value.total;
    }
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
          file: relative(root, file.path).replaceAll("\\", "/"),
          missed: missed.length,
          lines: [...new Set(missed)].sort((a, b) => a - b),
        });
    }
    if (missedOutcomes !== branches.total - branches.covered) {
      throw new Error(`Missed branch outcomes do not reconcile with the summary for ${workspace}`);
    }
  }
}

function display({ covered, total }) {
  return total ? `${covered}/${total} (${((100 * covered) / total).toFixed(2)}%)` : "0/0";
}
uncovered.sort((a, b) => b.missed - a.missed || a.file.localeCompare(b.file));
mkdirSync(out, { recursive: true });
writeFileSync(
  join(out, "summary.json"),
  JSON.stringify({ workspaces: rows, totals, noSuite: missing, uncovered }, null, 2) + "\n",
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
  "Workspaces without a test suite: " + missing.join(", ") + ".",
  "",
  "## Uncovered branches",
  "",
  "Files are ordered by missed branch outcomes. Line numbers locate them in the measured revision.",
  "",
  "| Source | Missed outcomes | Lines |",
  "|---|---:|---|",
  ...uncovered.map(({ file, missed, lines }) => `| ${file} | ${missed} | ${lines.join(", ")} |`),
];
writeFileSync(join(out, "summary.md"), report.join("\n") + "\n");
console.log("Lines " + display(totals.lines) + ", branches " + display(totals.branches));
