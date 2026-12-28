// The third-party notices of what C4visual ships (ADR-0014), shared by every artifact that
// bundles npm packages: the Docker image (scripts/third-party-notices.mjs, from
// `pnpm licenses list`), the VS Code extension's .vsix (apps/vscode/packaging, from the modules
// its bundles contain) and the CLI bundle (apps/cli/vite.config.ts, the same way).
//
// A notices document is an index, then per package its name, version, license, homepage and the
// text of every license or notice file in the package folder, plus the attribution of every file
// under another license inside it (scripts/embedded-licenses.mjs, ADR-0027; files that share one
// license and one attribution, such as the formats of a font, under one heading). Deterministic:
// sorted, no dates, no local paths, LF line endings.
// Tests: scripts/third-party-notices.test.mjs, scripts/license-notices.test.mjs.

import { execFileSync, execSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { embeddedFilesOf } from "./embedded-licenses.mjs";

/**
 * The JSON of `pnpm licenses list --json` with `args` (scripts/check-licenses.mjs,
 * scripts/third-party-notices.mjs). Inside `pnpm run`, npm_execpath is the pnpm binary (or its JS
 * entry point); under npm or npx it is npm's, which has no `licenses` command, so only a pnpm
 * path is taken. Started otherwise, the shell resolves pnpm (pnpm.cmd on Windows).
 */
export function pnpmLicensesList(args, env = process.env) {
  const all = ["licenses", "list", "--json", ...args];
  const options = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 };
  const pnpm = env.npm_execpath;
  if (pnpm && /pnpm/i.test(path.basename(pnpm))) {
    return /\.[cm]?js$/.test(pnpm)
      ? execFileSync(process.execPath, [pnpm, ...all], options)
      : execFileSync(pnpm, all, options);
  }
  return execSync(`pnpm ${all.map((arg) => JSON.stringify(arg)).join(" ")}`, options);
}

/**
 * License and notice files at the top of a package folder, in any letter case: LICENSE,
 * LICENSE-MIT, NOTICE.md, ThirdPartyNotices.txt (monaco-editor, vscode-jsonrpc), …
 */
const NOTICE_FILE =
  /^(licen[cs]e|copying|notice|copyrightnotice|third[-_]?party[-_]?notices?)(?:$|[.\-_])/i;

const RULE = "=".repeat(80);
const THIN_RULE = "-".repeat(80);

/**
 * @typedef {{ file: string, license: string, attribution: readonly string[] }} EmbeddedFile
 * @typedef {{ name: string, text: string }} NoticeFile
 * @typedef {{
 *   name: string,
 *   version: string,
 *   license: string | undefined,
 *   homepage: string | null,
 *   files: NoticeFile[],
 *   embedded: readonly EmbeddedFile[],
 * }} PackageNotice
 */

/** Code point order, independent of the locale. */
function compareStrings(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Numeric parts compare as numbers (1.10.0 after 1.9.0), the rest as strings. */
function compareVersions(a, b) {
  const left = a.split(/[.+-]/);
  const right = b.split(/[.+-]/);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i] ?? "";
    const y = right[i] ?? "";
    const order = /^\d+$/.test(x) && /^\d+$/.test(y) ? Number(x) - Number(y) : compareStrings(x, y);
    if (order !== 0) return Math.sign(order);
  }
  return 0;
}

function readText(file) {
  return readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .trimEnd();
}

function readManifest(dir) {
  try {
    return JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    return {};
  }
}

/** Where a package puts the licenses of the code it has bundled itself, as unpdf those of pdf.js and its decoders. */
const LICENSE_FOLDERS = ["licenses", "dist/licenses"];

const isFile = (file) => statSync(file).isFile();

/** The license and notice files of a package folder and all files of its {@link LICENSE_FOLDERS}, in a stable order. */
function noticeFiles(dir) {
  const inFolders = LICENSE_FOLDERS.filter(
    (folder) => statSync(path.join(dir, folder), { throwIfNoEntry: false })?.isDirectory() === true,
  ).flatMap((folder) => readdirSync(path.join(dir, folder)).map((name) => `${folder}/${name}`));
  return [...readdirSync(dir).filter((name) => NOTICE_FILE.test(name)), ...inFolders]
    .filter((name) => isFile(path.join(dir, name)))
    .sort((a, b) => compareStrings(a.toLowerCase(), b.toLowerCase()) || compareStrings(a, b))
    .map((name) => ({ name, text: readText(path.join(dir, name)) }));
}

function homepageOf(manifest, homepage) {
  if (typeof homepage === "string") return homepage;
  if (typeof manifest.homepage === "string") return manifest.homepage;
  const repository = manifest.repository;
  const url = typeof repository === "string" ? repository : repository?.url;
  return typeof url === "string" ? url : null;
}

/** The license a manifest declares: `license`, or the old `licenses: [{ type }]` form. */
function manifestLicense(manifest) {
  if (typeof manifest.license === "string") return manifest.license;
  if (typeof manifest.license?.type === "string") return manifest.license.type;
  if (Array.isArray(manifest.licenses)) {
    const types = manifest.licenses.map((entry) => entry?.type).filter((type) => type);
    if (types.length > 0) return types.length === 1 ? types[0] : `(${types.join(" OR ")})`;
  }
  return undefined;
}

/** Sorted by name, then version. */
export function sortPackages(packages) {
  return packages.sort(
    (a, b) => compareStrings(a.name, b.name) || compareVersions(a.version, b.version),
  );
}

/**
 * The packages of a `pnpm licenses list --json` result: one record per name and version (pnpm may
 * install a version several times, e.g. for different peer dependencies; the copies are
 * identical), sorted by name, then version.
 *
 * @param {Record<string, { name: string, versions: string[], paths: string[], license?: string, homepage?: string }[]>} list
 * @returns {PackageNotice[]}
 */
export function collectPackages(list) {
  const packages = new Map();
  for (const entry of Object.values(list).flat()) {
    for (const [index, dir] of entry.paths.entries()) {
      const manifest = readManifest(dir);
      const version = manifest.version ?? entry.versions[index];
      const key = `${entry.name}@${version}`;
      if (packages.has(key)) continue;
      packages.set(key, {
        name: entry.name,
        version,
        license: entry.license && entry.license !== "Unknown" ? entry.license : manifest.license,
        homepage: homepageOf(manifest, entry.homepage),
        files: noticeFiles(dir),
        embedded: embeddedFilesOf(entry.name),
      });
    }
  }
  return sortPackages([...packages.values()]);
}

/**
 * The folder of the npm package a bundled module comes from: the part of its path up to the
 * package name after the last `node_modules` (`@scope/name` for a scoped package), or `null` for
 * a module outside `node_modules` (a workspace package's source, C4visual's own code) and a
 * virtual module (`\0…`). A query (`?commonjs-proxy`) is dropped.
 *
 * @param {string} moduleId a path as a bundler reports it, with `/` or `\`
 * @returns {string | null}
 */
export function packageDirOf(moduleId) {
  if (moduleId.startsWith("\0")) return null;
  const segments = moduleId.replace(/[?#].*$/, "").split(/[\\/]/);
  const index = segments.lastIndexOf("node_modules");
  if (index === -1) return null;
  const nameLength = segments[index + 1]?.startsWith("@") ? 2 : 1;
  const end = index + 1 + nameLength;
  // The module must lie inside the package folder, not be the folder itself.
  if (end >= segments.length) return null;
  return segments.slice(0, end).join("/");
}

/**
 * The npm packages whose modules a bundle contains: one record per name and version, from the
 * `package.json` and the license and notice files of each package folder, sorted by name, then
 * version. Modules outside `node_modules` (C4visual's own packages, covered by its LICENSE) and
 * virtual modules count for nothing.
 *
 * @param {Iterable<string>} moduleIds the absolute paths of the bundled modules (Rolldown's
 *   `chunk.moduleIds`)
 * @returns {PackageNotice[]}
 */
export function bundledPackages(moduleIds) {
  const dirs = new Set();
  for (const id of moduleIds) {
    const dir = packageDirOf(id);
    if (dir !== null) dirs.add(dir);
  }
  const packages = new Map();
  for (const dir of [...dirs].sort(compareStrings)) {
    const manifest = readManifest(dir);
    if (typeof manifest.name !== "string" || typeof manifest.version !== "string") {
      throw new Error(`${dir}: no package.json with a name and a version`);
    }
    const key = `${manifest.name}@${manifest.version}`;
    if (packages.has(key)) continue;
    packages.set(key, {
      name: manifest.name,
      version: manifest.version,
      license: manifestLicense(manifest),
      homepage: homepageOf(manifest, undefined),
      files: noticeFiles(dir),
      embedded: embeddedFilesOf(manifest.name),
    });
  }
  return sortPackages([...packages.values()]);
}

function missingText(license) {
  const spdx = typeof license === "string" && /^[A-Za-z0-9.+-]+$/.test(license);
  return [
    "The package contains no license file.",
    spdx
      ? `License text of ${license}: https://spdx.org/licenses/${license.replace(/\+$/, "")}.html`
      : "See the package's homepage for its license terms.",
  ].join("\n");
}

/**
 * The files under another license inside a package, in their order, with the entries that share
 * one license and one attribution (the formats of one font) together.
 *
 * @param {readonly EmbeddedFile[]} embedded
 * @returns {{ license: string, attribution: readonly string[], files: string[] }[]}
 */
function embeddedGroups(embedded) {
  const groups = [];
  for (const entry of embedded) {
    const group = groups.find(
      (candidate) =>
        candidate.license === entry.license &&
        candidate.attribution.join("\n") === entry.attribution.join("\n"),
    );
    if (group) group.files.push(entry.file);
    else
      groups.push({ license: entry.license, attribution: entry.attribution, files: [entry.file] });
  }
  return groups;
}

/** The index line's license: the package's, then that of the files under another license. */
function licenseSummary(pkg) {
  const files = embeddedGroups(pkg.embedded).map(
    (group) =>
      `${group.files.map((file) => path.posix.basename(file)).join(", ")}: ${group.license}`,
  );
  return [pkg.license ?? "unknown license", ...files].join("; ");
}

/**
 * The notices document for `packages`: the title, the `intro` lines (what the artifact contains;
 * end them with a blank line), the index and one section per package.
 *
 * @param {readonly PackageNotice[]} packages from {@link collectPackages} or {@link bundledPackages}
 * @param {readonly string[]} intro
 * @returns {string}
 */
export function renderNotices(packages, intro) {
  const lines = [
    "C4visual third-party notices",
    RULE,
    "",
    ...intro,
    `Packages (${packages.length}):`,
    "",
    ...packages.map((pkg) => `  ${pkg.name} ${pkg.version} (${licenseSummary(pkg)})`),
  ];
  for (const pkg of packages) {
    lines.push("", "", RULE, `${pkg.name} ${pkg.version}`, `License: ${pkg.license ?? "unknown"}`);
    if (pkg.homepage) lines.push(`Homepage: ${pkg.homepage}`);
    if (pkg.files.length === 0) lines.push(THIN_RULE, missingText(pkg.license));
    for (const file of pkg.files) lines.push(THIN_RULE, `${file.name}:`, "", file.text);
    for (const group of embeddedGroups(pkg.embedded)) {
      const heading = group.files.map((file, index, files) =>
        index < files.length - 1 ? `${file},` : `${file} (${group.license}):`,
      );
      lines.push(THIN_RULE, ...heading, "", ...group.attribution);
    }
  }
  return `${lines.join("\n")}\n`;
}

/**
 * The notices of a bundled artifact: {@link renderNotices} of the {@link bundledPackages} of its
 * modules.
 *
 * @param {Iterable<string>} moduleIds
 * @param {readonly string[]} intro
 * @returns {string}
 */
export function bundleNotices(moduleIds, intro) {
  return renderNotices(bundledPackages(moduleIds), intro);
}
