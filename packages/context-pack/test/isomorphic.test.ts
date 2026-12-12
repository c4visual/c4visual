import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The context pack is built in the server, the CLI and the browser (root CLAUDE.md, ADR-0013
// update 2026-11-28): `src` does no IO, imports no Node built-ins and only `@c4visual/model`,
// `@c4visual/i18n` and `@c4visual/diagnostic-text` (the value stream review's findings, ADR-0044)
// of the workspace. `tsconfig.json` also leaves out the Node types.
const src = new URL("../src/", import.meta.url);

test("src imports no Node built-ins and uses no clock or randomness", () => {
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((name) =>
    name.endsWith(".ts"),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const name of files) {
    const text = readFileSync(new URL(name.replaceAll("\\", "/"), src), "utf8");
    expect(text, name).not.toMatch(
      /from\s+["']node:|\brequire\(|\bprocess\.(env|cwd)\b|Date\.now|new Date\(|Math\.random|\bfetch\(/,
    );
    for (const [, specifier] of text.matchAll(/from\s+["']([^"'.][^"']*)["']/g)) {
      expect(
        ["@c4visual/model", "@c4visual/i18n", "@c4visual/diagnostic-text"],
        `${name}: ${specifier}`,
      ).toContain(specifier);
    }
  }
});

test("the package depends on model, i18n and diagnostic-text only", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(manifest.dependencies).toEqual({
    "@c4visual/diagnostic-text": "workspace:*",
    "@c4visual/i18n": "workspace:*",
    "@c4visual/model": "workspace:*",
  });
});
