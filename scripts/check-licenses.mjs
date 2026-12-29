// Dependency license check (ADR-0014, amended by ADR-0016, ADR-0018, ADR-0019 and ADR-0027). Run
// with `pnpm check-licenses`.
//
// Lists the installed packages of every workspace project (`pnpm licenses list --json --recursive`)
// and fails if a license is not on the allowlist and the package has no explicit exception below.
// Files under another license inside a package are named exceptions too (EMBEDDED_FILES in
// scripts/embedded-licenses.mjs): the check fails when such a file is not where its entry says.
// Pass a JSON file produced by that command as the first argument to check that instead.
// Tests: scripts/check-licenses.test.mjs.

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { embeddedFilesOf } from "./embedded-licenses.mjs";
import { pnpmLicensesList } from "./license-notices.mjs";

/**
 * Licenses allowed for any dependency (ADR-0014; CC0-1.0 per ADR-0016; MIT-0, Unlicense and
 * BlueOak-1.0.0 per ADR-0018).
 */
const ALLOWED = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "CC0-1.0",
  "MIT-0",
  "Unlicense",
  "BlueOak-1.0.0",
]);

/**
 * Packages allowed despite their license. `licenses: null` accepts any license string (the
 * bpmn.io license is a custom text, not an SPDX id) when the package's own `licenseText` file
 * matches: only bpmn-js itself carries the bpmn.io license; the rest of the bpmn.io family
 * (`@bpmn-io/*`, diagram-js, bpmn-moddle) is MIT and goes through the allowlist like any package.
 */
const EXCEPTIONS = [
  {
    name: /^elkjs$/,
    licenses: ["EPL-2.0"],
    reason: "ADR-0014: elkjs is used unmodified",
  },
  {
    name: /^bpmn-js$/,
    licenses: null,
    licenseText: { file: "LICENSE", pattern: /the bpmn\.io project watermark/ },
    reason: "ADR-0014: bpmn.io license, the watermark stays visible",
  },
  {
    name: /^lightningcss(-.+)?$/,
    licenses: ["MPL-2.0"],
    reason: "ADR-0016: unmodified build/test-time tool (via Vite)",
  },
  {
    name: /^caniuse-lite$/,
    licenses: ["CC-BY-4.0"],
    reason: "ADR-0018: build-time browser data (via browserslist), not bundled",
  },
  {
    name: /^@ibm\/plex-(sans|mono)$/,
    licenses: ["OFL-1.1"],
    reason:
      "ADR-0019: unmodified IBM Plex font files from IBM, bundled with the SPA and the VS Code extension",
  },
];

function readLicenseList() {
  const file = process.argv[2];
  if (file) return readFileSync(file, "utf8");
  return pnpmLicensesList(["--recursive"]);
}

/** Whether the package's own license file carries the text an exception expects. */
function hasLicenseText(pkg, { file, pattern }) {
  if (typeof pkg.path !== "string") return false;
  try {
    return pattern.test(readFileSync(path.join(pkg.path, file), "utf8"));
  } catch {
    return false;
  }
}

/** Splits an SPDX expression into ids, operators and parentheses. */
function tokenize(expression) {
  return expression
    .replace(/[()]/g, " $& ")
    .split(/\s+/)
    .filter((token) => token !== "");
}

/**
 * Evaluates an SPDX license expression: `OR` needs one allowed side, `AND` needs both. `WITH`
 * exceptions only add permissions, so they are ignored. Throws on anything unparsable.
 */
function isExpressionAllowed(expression, isIdAllowed) {
  const tokens = tokenize(expression);
  let position = 0;
  const peek = () => tokens[position];
  const next = () => tokens[position++];

  const parseAtom = () => {
    const token = next();
    if (token === "(") {
      const value = parseOr();
      if (next() !== ")") throw new Error("missing ')'");
      return value;
    }
    if (token === undefined || ["AND", "OR", "WITH", ")"].includes(token)) {
      throw new Error(`unexpected ${token ?? "end"}`);
    }
    if (peek() === "WITH") {
      next();
      if (next() === undefined) throw new Error("missing exception after WITH");
    }
    return isIdAllowed(token.replace(/\+$/, ""));
  };
  const parseAnd = () => {
    let value = parseAtom();
    while (peek() === "AND") {
      next();
      value = parseAtom() && value;
    }
    return value;
  };
  const parseOr = () => {
    let value = parseAnd();
    while (peek() === "OR") {
      next();
      value = parseAnd() || value;
    }
    return value;
  };

  const value = parseOr();
  if (position !== tokens.length) throw new Error(`unexpected ${peek()}`);
  return value;
}

function check(pkg) {
  let problem;
  const allows = (extra) => {
    try {
      return isExpressionAllowed(pkg.license, (id) => ALLOWED.has(id) || extra.includes(id));
    } catch (error) {
      problem = `unparsable license expression (${error.message})`;
      return false;
    }
  };
  if (allows([])) return { ok: true };
  const exception = EXCEPTIONS.find((candidate) => candidate.name.test(pkg.name));
  if (exception && (exception.licenses === null || allows(exception.licenses))) {
    if (!exception.licenseText || hasLicenseText(pkg, exception.licenseText))
      return { ok: true, exception };
    problem = `${exception.licenseText.file} is not the license its exception names`;
  }
  return { ok: false, problem };
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

/**
 * The named files under another license inside `pkg` (ADR-0027), each with the problem that keeps
 * it from being allowed: the package folder is unknown, or the file is not in it or another one.
 */
function checkEmbedded(pkg) {
  return embeddedFilesOf(pkg.name).map((entry) => {
    let problem;
    const file = typeof pkg.path === "string" && path.join(pkg.path, ...entry.file.split("/"));
    if (file === false) problem = "package folder unknown, cannot find the file";
    else if (!existsSync(file)) {
      problem =
        "file not found: update its entry in scripts/embedded-licenses.mjs and the decision";
    } else if (entry.sha256 !== undefined && sha256(file) !== entry.sha256) {
      problem =
        "another file than the one looked at: look at its parts and notices again (docs/process/dependencies.md)";
    }
    return { entry, problem };
  });
}

const list = JSON.parse(readLicenseList());
const packages = Object.values(list)
  .flat()
  .flatMap((pkg) =>
    pkg.versions.map((version, index) => ({ ...pkg, version, path: pkg.paths?.[index] })),
  )
  .sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`));

const failures = [];
const excepted = [];
for (const pkg of packages) {
  const result = check(pkg);
  const label = `${pkg.name}@${pkg.version} (${pkg.license})`;
  if (!result.ok) failures.push(result.problem ? `${label}: ${result.problem}` : label);
  else if (result.exception) excepted.push(`${label}: ${result.exception.reason}`);
  for (const { entry, problem } of checkEmbedded(pkg)) {
    const fileLabel = `${pkg.name}@${pkg.version} file ${entry.file} (${entry.license})`;
    if (problem) failures.push(`${fileLabel}: ${problem}`);
    else excepted.push(`${fileLabel}: ${entry.reason}`);
  }
}

for (const line of excepted) console.log(`allowed by exception: ${line}`);
if (failures.length > 0) {
  console.error(`\nLicense check failed: ${failures.length} package(s) or file(s) not allowed:`);
  for (const line of failures) console.error(`  ${line}`);
  console.error("\nReplace the dependency, or record a decision (ADR) and add an exception in");
  console.error(
    "scripts/check-licenses.mjs (for a file inside a package: scripts/embedded-licenses.mjs).",
  );
  process.exit(1);
}
console.log(`License check passed: ${packages.length} packages.`);
