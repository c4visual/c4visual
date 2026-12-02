// Runs third-party-notices.mjs on fixture package folders (--from) and once on this repository.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, test } from "vitest";

const script = fileURLToPath(new URL("./third-party-notices.mjs", import.meta.url));
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const dirs = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "c4v-notices-"));
  dirs.push(dir);
  return dir;
}

/** A package folder with a package.json and the given files. */
function writePackage(root, folder, manifest, files = {}) {
  const dir = path.join(root, folder);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, "package.json"), JSON.stringify(manifest));
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return dir;
}

function runScript(args) {
  return execFileSync(process.execPath, [script, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

test("lists each package once, sorted, with its license and notice files", () => {
  const root = tempDir();
  const zeta = writePackage(
    root,
    "zeta",
    { name: "zeta", version: "1.10.0", license: "MIT" },
    {
      "LICENSE.md": "﻿MIT License\r\n\r\nCopyright (c) Zeta\r\n\r\n",
      NOTICE: "Zeta notice\n",
      "README.md": "not a license",
    },
  );
  const zetaOld = writePackage(
    root,
    "zeta-old",
    { name: "zeta", version: "1.9.0" },
    {
      LICENSE: "Old zeta license\n",
    },
  );
  const twin = writePackage(
    root,
    "zeta-twin",
    { name: "zeta", version: "1.10.0" },
    {
      LICENSE: "a second copy of the same version\n",
    },
  );
  const custom = writePackage(
    root,
    "custom",
    { name: "@scope/custom", version: "2.0.0", license: "SEE LICENSE IN LICENSE" },
    { LICENSE: "Custom terms\n" },
  );
  const bare = writePackage(root, "bare", {
    name: "bare",
    version: "0.1.0",
    repository: { type: "git", url: "https://example.com/bare.git" },
  });
  const list = {
    MIT: [
      {
        name: "zeta",
        versions: ["1.10.0", "1.9.0", "1.10.0"],
        paths: [zeta, zetaOld, twin],
        license: "MIT",
      },
    ],
    Unknown: [{ name: "@scope/custom", versions: ["2.0.0"], paths: [custom], license: "Unknown" }],
    "Apache-2.0": [{ name: "bare", versions: ["0.1.0"], paths: [bare], license: "Apache-2.0" }],
  };
  const from = path.join(root, "licenses.json");
  writeFileSync(from, JSON.stringify(list));
  const out = path.join(root, "NOTICES.txt");
  const sbomFile = path.join(root, "c4visual.cdx.json");
  runScript(["--from", from, "--out", out, "--sbom", sbomFile, "--project", "@fixture/app"]);
  const sbom = JSON.parse(readFileSync(sbomFile, "utf8"));
  expect(sbom.components.map((component) => `${component.name}@${component.version}`)).toEqual([
    "@scope/custom@2.0.0",
    "bare@0.1.0",
    "zeta@1.10.0",
    "zeta@1.9.0",
  ]);
  expect(sbom.components[0].purl).toBe("pkg:npm/%40scope/custom@2.0.0");
  expect(readFileSync(sbomFile, "utf8")).not.toContain(root);
  const text = readFileSync(out, "utf8");

  expect(text).not.toContain("\r");
  expect(text).toContain("production\ndependencies of @fixture/app.");
  const index = text.slice(text.indexOf("Packages ("), text.indexOf("\n\n\n"));
  expect(index).toBe(
    [
      "Packages (4):",
      "",
      "  @scope/custom 2.0.0 (SEE LICENSE IN LICENSE)",
      "  bare 0.1.0 (Apache-2.0)",
      "  zeta 1.9.0 (MIT)",
      "  zeta 1.10.0 (MIT)",
    ].join("\n"),
  );
  const sections = text.split(`\n\n\n${"=".repeat(80)}\n`).slice(1);
  expect(sections).toEqual([
    `@scope/custom 2.0.0\nLicense: SEE LICENSE IN LICENSE\n${"-".repeat(80)}\nLICENSE:\n\nCustom terms`,
    [
      "bare 0.1.0",
      "License: Apache-2.0",
      "Homepage: https://example.com/bare.git",
      "-".repeat(80),
      "The package contains no license file.",
      "License text of Apache-2.0: https://spdx.org/licenses/Apache-2.0.html",
    ].join("\n"),
    `zeta 1.9.0\nLicense: MIT\n${"-".repeat(80)}\nLICENSE:\n\nOld zeta license`,
    [
      "zeta 1.10.0",
      "License: MIT",
      "-".repeat(80),
      "LICENSE.md:",
      "",
      "MIT License\n\nCopyright (c) Zeta",
      "-".repeat(80),
      "NOTICE:",
      "",
      "Zeta notice\n",
    ].join("\n"),
  ]);
});

test("includes third-party notice files in any letter case", () => {
  const root = tempDir();
  const bundler = writePackage(
    root,
    "bundler",
    { name: "bundler", version: "1.0.0", license: "MIT" },
    {
      LICENSE: "Bundler license\n",
      "ThirdPartyNotices.txt": "THIRD-PARTY SOFTWARE NOTICES\r\n\r\n%% left-pad\r\n",
      "README.md": "not a license",
      "third-party.js": "not a notice",
    },
  );
  const other = writePackage(
    root,
    "other",
    { name: "other", version: "2.0.0", license: "MIT" },
    {
      "thirdpartynotices.txt": "lower-case notices\n",
      "THIRD-PARTY-NOTICES.md": "kebab notices\n",
    },
  );
  const from = path.join(root, "licenses.json");
  writeFileSync(
    from,
    JSON.stringify({
      MIT: [
        { name: "bundler", versions: ["1.0.0"], paths: [bundler], license: "MIT" },
        { name: "other", versions: ["2.0.0"], paths: [other], license: "MIT" },
      ],
    }),
  );

  const text = runScript(["--from", from]);
  const sections = text.split(`\n\n\n${"=".repeat(80)}\n`).slice(1);

  expect(sections).toEqual([
    [
      "bundler 1.0.0",
      "License: MIT",
      "-".repeat(80),
      "LICENSE:",
      "",
      "Bundler license",
      "-".repeat(80),
      "ThirdPartyNotices.txt:",
      "",
      "THIRD-PARTY SOFTWARE NOTICES\n\n%% left-pad",
    ].join("\n"),
    [
      "other 2.0.0",
      "License: MIT",
      "-".repeat(80),
      "THIRD-PARTY-NOTICES.md:",
      "",
      "kebab notices",
      "-".repeat(80),
      "thirdpartynotices.txt:",
      "",
      "lower-case notices\n",
    ].join("\n"),
  ]);
});

test("attributes Monaco's codicon font under monaco-editor (ADR-0027)", () => {
  const root = tempDir();
  const monaco = writePackage(
    root,
    "monaco-editor",
    { name: "monaco-editor", version: "0.57.0", license: "MIT" },
    { LICENSE: "The MIT License (MIT)\n\nCopyright (c) Microsoft Corporation\n" },
  );
  const from = path.join(root, "licenses.json");
  writeFileSync(
    from,
    JSON.stringify({
      MIT: [{ name: "monaco-editor", versions: ["0.57.0"], paths: [monaco], license: "MIT" }],
    }),
  );

  const text = runScript(["--from", from]);

  expect(text).toContain("\n  monaco-editor 0.57.0 (MIT; codicon.ttf: CC-BY-4.0)\n");
  const section = text.slice(text.indexOf("\nmonaco-editor 0.57.0\n"));
  expect(section).toContain("LICENSE:\n\nThe MIT License (MIT)");
  const heading = `${"-".repeat(80)}\nesm/vs/base/browser/ui/codicons/codicon/codicon.ttf (CC-BY-4.0):\n`;
  expect(section).toContain(heading);
  const attribution = section.slice(section.indexOf(heading));
  // CC-BY-4.0 Section 3(a)(1): creator and copyright notice, the license and a link to it, the
  // warranty disclaimer, a link to the material, and whether it was modified.
  for (const part of [
    "Copyright (c) Microsoft Corporation and contributors",
    "Creative Commons Attribution 4.0 International Public License",
    "https://creativecommons.org/licenses/by/4.0/legalcode",
    "no representations or warranties",
    "https://github.com/microsoft/vscode-codicons",
    "unmodified",
  ]) {
    expect(attribution).toContain(part);
  }
});

test("covers the production dependencies of the server and the web app", () => {
  const text = runScript([]);
  const index = text.slice(text.indexOf("Packages ("), text.indexOf("\n\n\n"));
  const names = index
    .split("\n")
    .slice(2)
    .map((line) => line.trim().split(" ")[0]);
  // Runtime dependencies of apps/server and apps/web, direct and transitive (via the packages).
  for (const name of [
    "fastify",
    "pg",
    "drizzle-orm",
    "openid-client",
    "react",
    "langium",
    "elkjs",
  ]) {
    expect(names).toContain(name);
  }
  // Development tools and the workspace's own packages are not shipped.
  for (const name of ["vitest", "vite", "typescript", "@biomejs/biome", "@electric-sql/pglite"]) {
    expect(names).not.toContain(name);
  }
  expect(names.some((name) => name.startsWith("@c4visual/"))).toBe(false);
  expect(text).toMatch(/\nfastify \d+\.\d+\.\d+\nLicense: MIT\n/);
  expect(text).toContain("Camunda Services GmbH");
  // monaco-editor (apps/web) ships the notices of the code it bundles in ThirdPartyNotices.txt.
  const start = text.indexOf("\nmonaco-editor ");
  const end = text.indexOf(`\n\n\n${"=".repeat(80)}\n`, start);
  const monaco = text.slice(start, end === -1 ? undefined : end);
  expect(monaco).toContain("\nLICENSE:\n");
  expect(monaco).toContain(
    "\nThirdPartyNotices.txt:\n\nTHIRD-PARTY SOFTWARE NOTICES AND INFORMATION\n",
  );
  expect(monaco).toContain("codicon.ttf (CC-BY-4.0):");
  // bpmn-js (diagram-ui) brings the BPMN icon font under OFL-1.1.
  expect(text).toMatch(
    /\n {2}bpmn-js \S+ \(SEE LICENSE IN LICENSE; bpmn\.eot, bpmn\.svg, bpmn\.ttf, bpmn\.woff, bpmn\.woff2: OFL-1\.1\)\n/,
  );
});

test("attributes the BPMN icon font under bpmn-js once for its five formats (ADR-0019)", () => {
  const root = tempDir();
  const bpmnJs = writePackage(
    root,
    "bpmn-js",
    { name: "bpmn-js", version: "18.31.1", license: "SEE LICENSE IN LICENSE" },
    { LICENSE: "Copyright (c) 2014-present Camunda Services GmbH\n\nThe bpmn.io license" },
  );
  const from = path.join(root, "licenses.json");
  writeFileSync(
    from,
    JSON.stringify({
      "SEE LICENSE IN LICENSE": [
        {
          name: "bpmn-js",
          versions: ["18.31.1"],
          paths: [bpmnJs],
          license: "SEE LICENSE IN LICENSE",
        },
      ],
    }),
  );

  const text = runScript(["--from", from]);

  expect(text).toContain(
    "\n  bpmn-js 18.31.1 (SEE LICENSE IN LICENSE; bpmn.eot, bpmn.svg, bpmn.ttf, bpmn.woff, bpmn.woff2: OFL-1.1)\n",
  );
  const section = text.slice(text.indexOf("\nbpmn-js 18.31.1\n"));
  expect(section).toContain("LICENSE:\n\nCopyright (c) 2014-present Camunda Services GmbH");
  const heading = [
    "-".repeat(80),
    "dist/assets/bpmn-font/font/bpmn.eot,",
    "dist/assets/bpmn-font/font/bpmn.svg,",
    "dist/assets/bpmn-font/font/bpmn.ttf,",
    "dist/assets/bpmn-font/font/bpmn.woff,",
    "dist/assets/bpmn-font/font/bpmn.woff2 (OFL-1.1):",
    "",
  ].join("\n");
  expect(section).toContain(heading);
  const attribution = section.slice(section.indexOf(heading));
  // OFL-1.1 condition 2: each copy contains the copyright notice and the license.
  for (const part of [
    "https://github.com/bpmn-io/bpmn-font",
    "unmodified",
    "dist/assets/bpmn-font/css/bpmn.css",
    "Copyright (c) 2014-present, Camunda Services GmbH",
    "This Font Software is licensed under the SIL Open Font License, Version 1.1.",
    "SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007",
    "OTHER DEALINGS IN THE FONT SOFTWARE.",
  ]) {
    expect(attribution).toContain(part);
  }
  // One attribution for the five formats, not one per file.
  expect(text.split("SIL OPEN FONT LICENSE Version 1.1").length - 1).toBe(1);
});

test("adds the packages of a bundle's module list, each once, beside the listed ones", () => {
  const root = tempDir();
  const listed = writePackage(
    root,
    "node_modules/listed",
    { name: "listed", version: "1.0.0", license: "MIT" },
    { LICENSE: "Listed license\n" },
  );
  writePackage(
    root,
    "node_modules/runtime",
    { name: "runtime", version: "3.0.0", license: "MIT" },
    { LICENSE: "Runtime license\n" },
  );
  const from = path.join(root, "licenses.json");
  writeFileSync(
    from,
    JSON.stringify({
      MIT: [{ name: "listed", versions: ["1.0.0"], paths: [listed], license: "MIT" }],
    }),
  );
  const modules = path.join(root, "modules.json");
  writeFileSync(
    modules,
    JSON.stringify([
      path.join(root, "node_modules/runtime/index.js"),
      path.join(root, "node_modules/runtime/other.js"),
      path.join(root, "node_modules/listed/index.js"),
      "apps/docs/.vitepress/theme/index.ts",
    ]),
  );

  const text = runScript(["--from", from, "--modules", modules]);
  expect(text).toContain("The image also contains the help (the documentation site under /help)");
  expect(text.match(/^ {2}listed 1\.0\.0 \(MIT\)$/gm)).toHaveLength(1);
  expect(text.match(/^ {2}runtime 3\.0\.0 \(MIT\)$/gm)).toHaveLength(1);
  expect(text).toContain("Runtime license");
  expect(runScript(["--from", from])).not.toContain("documentation site");
});
