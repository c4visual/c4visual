// One renderer of diagnostic text (ADR-0029): only `packages/diagnostic-text` reads the
// `diagnostics` namespace and the hint texts (`didYouMean`, `manualHandover`) of `packages/i18n`.
// mcp, cli, web and server call its `renderDiagnostic` and only say how element keys read.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

/** Where a second renderer would show: reading message templates or the hint texts. */
const RENDERING = [
  /getResources\([^)]*["']diagnostics["']\)/,
  /\bns:\s*["']diagnostics["']/,
  /\bdidYouMean\b/,
  /\bmanualHandover\b/,
];

/** The renderer itself and the resources it renders. */
const OWNERS = new Set(["packages/diagnostic-text", "packages/i18n"]);

function sourceFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(?:ts|tsx|mts|js|mjs)$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

test("only packages/diagnostic-text renders diagnostic messages", () => {
  const offenders = [];
  for (const group of ["apps", "packages"]) {
    for (const name of readdirSync(path.join(repoRoot, group))) {
      const pkg = `${group}/${name}`;
      if (OWNERS.has(pkg)) continue;
      let files;
      try {
        files = sourceFiles(path.join(repoRoot, pkg, "src"));
      } catch {
        continue; // no src/ (yet)
      }
      for (const file of files) {
        const text = readFileSync(file, "utf8");
        for (const pattern of RENDERING) {
          if (pattern.test(text)) {
            offenders.push(`${path.relative(repoRoot, file).replaceAll("\\", "/")}: ${pattern}`);
          }
        }
      }
    }
  }
  expect(offenders).toEqual([]);
});

test("the renderer still reads what the patterns look for", () => {
  const render = readFileSync(
    path.join(repoRoot, "packages/diagnostic-text/src/render.ts"),
    "utf8",
  );
  expect(RENDERING.filter((pattern) => pattern.test(render)).length).toBeGreaterThanOrEqual(3);
});
