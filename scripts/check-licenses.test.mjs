// Runs check-licenses.mjs against throwaway pnpm workspaces. Dependencies are local `file:`
// packages, so the install needs no network.

import { execFileSync, execSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";

const script = fileURLToPath(new URL("./check-licenses.mjs", import.meta.url));
const workspaces = [];

afterEach(() => {
  for (const dir of workspaces.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function writeJson(dir, file, value) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, file), `${JSON.stringify(value, null, 2)}\n`);
}

/** Runs pnpm the same way check-licenses.mjs does. */
function pnpm(args, cwd) {
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: a root script, not a turbo task
  const pnpmPath = process.env.npm_execpath;
  const options = { cwd, stdio: "pipe" };
  if (pnpmPath) {
    return /\.[cm]?js$/.test(pnpmPath)
      ? execFileSync(process.execPath, [pnpmPath, ...args], options)
      : execFileSync(pnpmPath, args, options);
  }
  const quoted = args.map((arg) => JSON.stringify(arg));
  return execSync(`pnpm ${quoted.join(" ")}`, options);
}

/**
 * Creates a workspace whose root has no dependencies and whose project `packages/app` depends on
 * one local package per entry of `licenses` (package name -> license).
 */
function createWorkspace(licenses) {
  const root = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(root);
  writeJson(root, "package.json", { name: "fixture-root", private: true });
  writeFileSync(path.join(root, "pnpm-workspace.yaml"), "packages:\n  - packages/*\n");
  const dependencies = {};
  for (const [name, license] of Object.entries(licenses)) {
    writeJson(path.join(root, "vendor", name), "package.json", { name, version: "1.0.0", license });
    dependencies[name] = `file:../../vendor/${name}`;
  }
  writeJson(path.join(root, "packages", "app"), "package.json", {
    name: "app",
    version: "1.0.0",
    private: true,
    dependencies,
  });
  const store = path.join(root, ".store");
  pnpm(["install", "--offline", "--no-frozen-lockfile", "--store-dir", store], root);
  return root;
}

function checkLicenses(cwd, args = []) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
}

// The one test that asks pnpm itself: an install and a list take seconds on Windows. The others hand the list in.
test("fails on a disallowed license in a workspace package", { timeout: 60_000 }, () => {
  const root = createWorkspace({ "gpl-dep": "GPL-3.0-only", "mit-dep": "MIT" });

  const result = checkLicenses(root);

  expect(result.status).toBe(1);
  expect(result.stderr).toMatch(/gpl-dep@\S+ \(GPL-3\.0-only\)/);
  expect(result.stderr).not.toContain("mit-dep");
});

test("passes when every dependency is allowed", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  const list = writeList(dir, [
    ["elkjs", "1.0.0", "EPL-2.0 OR GPL-3.0-or-later"],
    ["mit-dep", "1.0.0", "MIT"],
  ]);

  const result = checkLicenses(dir, [list]);

  expect(result.status).toBe(0);
  expect(result.stdout).toMatch(
    /allowed by exception: elkjs@\S+ \(EPL-2\.0 OR GPL-3\.0-or-later\)/,
  );
  expect(result.stdout).toContain("License check passed: 2 packages.");
});

test("evaluates SPDX expressions and exceptions", () => {
  const entries = [
    ["ok-or", "(MIT OR CC0-1.0)"],
    ["ok-cc0", "CC0-1.0"],
    ["ok-mit0", "MIT-0"],
    ["ok-unlicense", "Unlicense"],
    ["ok-blueoak", "BlueOak-1.0.0"],
    ["caniuse-lite", "CC-BY-4.0"],
    ["ok-with", "Apache-2.0 WITH LLVM-exception"],
    ["bpmn-js", "SEE LICENSE IN LICENSE"],
    ["lightningcss-linux-x64-gnu", "MPL-2.0"],
    ["@ibm/plex-sans", "OFL-1.1"],
    ["@ibm/plex-mono", "OFL-1.1"],
    ["bad-and", "MIT AND CC-BY-4.0"],
    ["bad-gpl", "GPL-3.0"],
    ["bad-unknown", "Unknown"],
    ["bad-custom", "SEE LICENSE IN LICENSE"],
    ["bad-epl", "EPL-2.0"],
    ["bad-cc-by", "CC-BY-4.0"],
    ["bad-ofl", "OFL-1.1"],
    ["bad-syntax", "(MIT"],
  ];
  // The font exception names IBM's own two packages (ADR-0019), not other Plex packages.
  const otherFonts = [
    ["@fontsource/ibm-plex-sans", "OFL-1.1"],
    ["@ibm/plex-serif", "OFL-1.1"],
  ];
  entries.push(...otherFonts);
  // The bpmn.io exception names bpmn-js alone (with its bpmn.io LICENSE), not every package whose
  // name starts like it: the rest of the family is MIT and goes through the allowlist.
  const otherBpmn = [
    ["bpmn-js-fixture-plugin", "GPL-3.0"],
    ["@bpmn-io/fixture", "AGPL-3.0"],
    ["@bpmn-io/fixture-unknown", "Unknown"],
  ];
  entries.push(...otherBpmn);
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  // bpmn-js's BPMN icon font is a named file exception, found in the package folder.
  const folders = { "bpmn-js": bpmnJsFolder(dir, "1.0.0", { withFont: true }) };
  const list = {};
  for (const [name, license] of entries) {
    list[license] ??= [];
    const folder = folders[name];
    list[license].push({
      name,
      versions: ["1.0.0"],
      license,
      ...(folder ? { paths: [folder] } : {}),
    });
  }
  writeJson(dir, "licenses.json", list);

  const result = checkLicenses(dir, [path.join(dir, "licenses.json")]);

  expect(result.status).toBe(1);
  const failed = [...result.stderr.matchAll(/^ {2}(\S+)@/gm)].map((match) => match[1]);
  expect(failed.sort()).toEqual(
    [
      ...entries.map(([name]) => name).filter((n) => n.startsWith("bad-")),
      ...otherFonts.map(([name]) => name),
      ...otherBpmn.map(([name]) => name),
    ].sort(),
  );
});

/** A licenses.json with `entries` (name, version, license, folder or undefined) in `dir`. */
function writeList(dir, entries) {
  const list = {};
  for (const [name, version, license, folder] of entries) {
    list[license] ??= [];
    list[license].push({
      name,
      versions: [version],
      license,
      ...(folder === undefined ? {} : { paths: [folder] }),
    });
  }
  const file = path.join(dir, "licenses.json");
  writeJson(dir, "licenses.json", list);
  return file;
}

const CODICON = "esm/vs/base/browser/ui/codicons/codicon/codicon.ttf";

/** A monaco-editor package folder, with the codicon font where ADR-0027 names it or without. */
function monacoFolder(dir, version, { withFont }) {
  const folder = path.join(dir, `monaco-editor-${version}`);
  writeJson(folder, "package.json", { name: "monaco-editor", version, license: "MIT" });
  if (withFont) {
    const font = path.join(folder, ...CODICON.split("/"));
    mkdirSync(path.dirname(font), { recursive: true });
    writeFileSync(font, "font");
  }
  return folder;
}

const BPMN_IO_LICENSE =
  "The source code responsible for displaying the bpmn.io project watermark that\nlinks back to https://bpmn.io as part of rendered diagrams MUST NOT be\nremoved or changed.\n";

const BPMN_FONT = ["eot", "svg", "ttf", "woff", "woff2"].map(
  (format) => `dist/assets/bpmn-font/font/bpmn.${format}`,
);

/**
 * A bpmn-js package folder, with the BPMN icon font where its entries name it or without, and
 * its LICENSE: the bpmn.io license (watermark clause) unless `license` gives another text.
 */
function bpmnJsFolder(dir, version, { withFont, license = BPMN_IO_LICENSE }) {
  const folder = path.join(dir, `bpmn-js-${version}`);
  writeJson(folder, "package.json", {
    name: "bpmn-js",
    version,
    license: "SEE LICENSE IN LICENSE",
  });
  writeFileSync(path.join(folder, "LICENSE"), license);
  if (withFont) {
    for (const file of BPMN_FONT) {
      const font = path.join(folder, ...file.split("/"));
      mkdirSync(path.dirname(font), { recursive: true });
      writeFileSync(font, "font");
    }
  }
  return folder;
}

test("allows bpmn-js's BPMN icon font as named file exceptions, and fails when it moved", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  const file = writeList(dir, [
    [
      "bpmn-js",
      "18.31.1",
      "SEE LICENSE IN LICENSE",
      bpmnJsFolder(dir, "18.31.1", { withFont: true }),
    ],
    // An upgrade moved the font: the entries and their attribution need a review.
    [
      "bpmn-js",
      "19.0.0",
      "SEE LICENSE IN LICENSE",
      bpmnJsFolder(dir, "19.0.0", { withFont: false }),
    ],
  ]);

  const result = checkLicenses(dir, [file]);

  expect(result.status).toBe(1);
  for (const font of BPMN_FONT) {
    expect(result.stdout).toContain(
      `allowed by exception: bpmn-js@18.31.1 file ${font} (OFL-1.1): ADR-0019`,
    );
    expect(result.stderr).toContain(`bpmn-js@19.0.0 file ${font} (OFL-1.1): file not found`);
  }
  expect(result.stderr).not.toContain("bpmn-js@18.31.1");
});

test("allows Monaco's codicon font as a named file exception (ADR-0027)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  const file = writeList(dir, [
    ["monaco-editor", "0.57.0", "MIT", monacoFolder(dir, "0.57.0", { withFont: true })],
    ["mit-dep", "1.0.0", "MIT", undefined],
  ]);

  const result = checkLicenses(dir, [file]);

  expect(result.status).toBe(0);
  expect(result.stdout).toContain(
    `allowed by exception: monaco-editor@0.57.0 file ${CODICON} (CC-BY-4.0): ADR-0027`,
  );
  expect(result.stdout).toContain("License check passed: 2 packages.");
});

test("fails when the named codicon font is missing, and covers no other CC-BY package", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  const file = writeList(dir, [
    // An upgrade moved the font: the entry and its attribution need a review.
    ["monaco-editor", "0.58.0", "MIT", monacoFolder(dir, "0.58.0", { withFont: false })],
    // Without a package folder the file cannot be found either.
    ["monaco-editor", "0.59.0", "MIT", undefined],
    // The exception names the file inside monaco-editor, not the codicons package itself.
    ["@vscode/codicons", "0.0.40", "CC-BY-4.0", undefined],
  ]);

  const result = checkLicenses(dir, [file]);

  expect(result.status).toBe(1);
  const failed = [...result.stderr.matchAll(/^ {2}(\S+@\S+)/gm)].map((match) => match[1]);
  expect(failed).toEqual([
    "@vscode/codicons@0.0.40",
    "monaco-editor@0.58.0",
    "monaco-editor@0.59.0",
  ]);
  expect(result.stderr).toContain(
    `monaco-editor@0.58.0 file ${CODICON} (CC-BY-4.0): file not found`,
  );
  expect(result.stderr).toContain("monaco-editor@0.59.0 file");
  expect(result.stderr).toContain("package folder unknown");
  expect(result.stdout).not.toContain("allowed by exception: monaco-editor");
});

test("fails when the library with Eigen in it is another file than the one looked at (ADR-0054)", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  const folder = path.join(dir, "onnxruntime-node");
  for (const arch of ["x64", "arm64"]) {
    const native = path.join(folder, "bin", "napi-v6", "linux", arch);
    mkdirSync(native, { recursive: true });
    writeFileSync(path.join(native, "libonnxruntime.so.1"), "a new version");
  }
  const file = writeList(dir, [["onnxruntime-node", "1.99.0", "MIT", folder]]);

  const result = checkLicenses(dir, [file]);

  expect(result.status).toBe(1);
  expect(result.stderr.match(/\(MPL-2\.0\): another file than the one looked at/g)).toHaveLength(2);
});

test("bpmn-js passes only with the bpmn.io license text in its LICENSE", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-licenses-"));
  workspaces.push(dir);
  const file = writeList(dir, [
    ["bpmn-js", "18.31.1", "Unknown", bpmnJsFolder(dir, "18.31.1", { withFont: true })],
    [
      "bpmn-js",
      "20.0.0",
      "GPL-3.0",
      bpmnJsFolder(dir, "20.0.0", { withFont: true, license: "GNU GENERAL PUBLIC LICENSE\n" }),
    ],
    // Without a package folder the license text cannot be read either.
    ["bpmn-js", "21.0.0", "Unknown", undefined],
  ]);

  const result = checkLicenses(dir, [file]);

  expect(result.status).toBe(1);
  expect(result.stdout).toContain("allowed by exception: bpmn-js@18.31.1 (Unknown): ADR-0014");
  expect(result.stderr).toContain(
    "bpmn-js@20.0.0 (GPL-3.0): LICENSE is not the license its exception names",
  );
  expect(result.stderr).toContain("bpmn-js@21.0.0 (Unknown)");
});
