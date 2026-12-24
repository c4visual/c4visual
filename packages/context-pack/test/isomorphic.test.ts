import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// The context pack is built in the server, the CLI and the browser (root CLAUDE.md, ADR-0013
// update 2026-11-28): of the workspace it uses only `@c4visual/model`, `@c4visual/i18n` and
// `@c4visual/diagnostic-text` (the value stream review's findings, ADR-0045), and no external
// package. `scripts/architecture.test.mjs` holds the imports of `src` to this manifest and checks
// that it uses no Node, DOM or network API, no clock, no randomness and no locale.
test("the package depends on model, i18n and diagnostic-text only", () => {
  const manifest = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  expect(manifest.dependencies).toEqual({
    "@c4visual/diagnostic-text": "workspace:*",
    "@c4visual/i18n": "workspace:*",
    "@c4visual/model": "workspace:*",
  });
});
