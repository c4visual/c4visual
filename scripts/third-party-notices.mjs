// Third-party notices for what C4visual ships (ADR-0014): the production dependencies of the
// server and the web app, which the Docker image bundles, each with the license texts it contains.
//
//   pnpm third-party-notices [--out <file>] [--sbom <file>] [--project <name>]... [--from <licenses.json>]
//                            [--modules <modules.json>]...
//
// Lists the installed packages with `pnpm licenses list --json --prod --filter <project>...`
// (default projects: @c4visual/server and @c4visual/web, with their workspace dependencies) and
// writes one text file with scripts/license-notices.mjs (`renderNotices`): an index, then per
// package its license and notice files and the attribution of every file under another license
// inside it (ADR-0027). `--from` reads a JSON file in that command's format instead. `--modules`
// adds the npm packages of a bundle built from dev dependencies, from its module list (repository
// relative paths, as the docs build writes apps/docs/dist/modules.json for the help it ships).
// The Dockerfile runs it; tests: scripts/third-party-notices.test.mjs.

import { execFileSync, execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  bundledPackages,
  collectPackages,
  renderNotices,
  sortPackages,
} from "./license-notices.mjs";
import { renderSbom } from "./sbom.mjs";

/** The shipped apps: the server bundle (with the MCP endpoint) and the SPA it serves. */
const DEFAULT_PROJECTS = ["@c4visual/server", "@c4visual/web"];

/** The repository root, against which a `--modules` list's paths resolve. */
const ROOT = path.resolve(import.meta.dirname, "..");

function parseArgs(argv) {
  const options = { out: null, from: null, sbom: null, projects: [], modules: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    if (arg === "--out") options.out = value();
    else if (arg === "--sbom") options.sbom = value();
    else if (arg === "--from") options.from = value();
    else if (arg === "--project") options.projects.push(value());
    else if (arg === "--modules") options.modules.push(value());
    else throw new Error(`unknown argument ${arg}`);
  }
  if (options.projects.length === 0) options.projects = DEFAULT_PROJECTS;
  return options;
}

function readLicenseList(projects) {
  const args = ["licenses", "list", "--json", "--prod"];
  for (const project of projects) args.push("--filter", `${project}...`);
  const options = { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 };
  // Inside `pnpm run`, npm_execpath is the pnpm binary (or its JS entry point); under npm or npx
  // it is npm's, which has no `licenses` command.
  // biome-ignore lint/suspicious/noUndeclaredEnvVars: a root script, not a turbo task
  const pnpm = process.env.npm_execpath;
  if (pnpm && /pnpm/i.test(path.basename(pnpm))) {
    return /\.[cm]?js$/.test(pnpm)
      ? execFileSync(process.execPath, [pnpm, ...args], options)
      : execFileSync(pnpm, args, options);
  }
  // Started directly with node: resolve pnpm through the shell (pnpm.cmd on Windows).
  return execSync(`pnpm ${args.map((arg) => JSON.stringify(arg)).join(" ")}`, options);
}

/** What the Docker image contains: the intro of its notices. */
function imageIntro(projects, bundles) {
  return [
    "C4visual is licensed under the MIT License (LICENSE). The Docker image contains the C4visual",
    "server bundle and web app, which include the following npm packages: the production",
    `dependencies of ${projects.join(" and ")}. Each entry below reproduces the license and`,
    "notice files the package ships, and the attribution of each file in it that is under another",
    "license than the package (shown after a semicolon in the index).",
    ...(bundles
      ? [
          "The image also contains the help (the documentation site under /help): the packages of",
          "its bundle are listed here too.",
        ]
      : []),
    "",
    "The image is based on the official Node.js image (Debian). Node.js, git and the Debian",
    "packages it contains are separate programs under their own licenses: see",
    "/usr/share/doc/*/copyright in the image and https://github.com/nodejs/node/blob/main/LICENSE.",
    "",
  ];
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const json = options.from
    ? readFileSync(options.from, "utf8")
    : readLicenseList(options.projects);
  const listed = collectPackages(JSON.parse(json));
  const keys = new Set(listed.map((pkg) => `${pkg.name}@${pkg.version}`));
  const bundled = options.modules.flatMap((file) =>
    bundledPackages(
      JSON.parse(readFileSync(file, "utf8")).map((id) => path.resolve(ROOT, String(id))),
    ),
  );
  const packages = sortPackages([
    ...listed,
    ...bundled.filter((pkg, index, all) => {
      const key = `${pkg.name}@${pkg.version}`;
      return (
        !keys.has(key) &&
        all.findIndex((other) => `${other.name}@${other.version}` === key) === index
      );
    }),
  ]);
  const text = renderNotices(packages, imageIntro(options.projects, options.modules.length > 0));
  if (options.sbom) {
    const { version } = JSON.parse(
      readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    );
    writeFileSync(
      options.sbom,
      renderSbom(packages, { name: "C4visual image npm inventory", version }),
    );
  }
  if (options.out) {
    writeFileSync(options.out, text);
    console.error(`Wrote ${options.out}: ${packages.length} packages.`);
  } else {
    process.stdout.write(text);
  }
}

main();
