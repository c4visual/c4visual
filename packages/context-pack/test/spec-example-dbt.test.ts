import { readFileSync } from "node:fs";
import { exportDbt } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";
import { expect, test } from "vitest";
import { parseDocument } from "yaml";

// The dbt sentence of the spec's closing paragraph (spec §18): the dbt export for the
// system `bi` of the spec's example reads the ERP's and the CRM's tables as sources in their
// landings and writes the semantic model with the metric, and skips nothing. The engine's
// `spec-example-1-2.test.ts` compiles the same section and checks the rest of the paragraph.

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The code blocks of the spec's section 18 as a workspace. */
function exampleFiles(): FileSet {
  const spec = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n");
  const section = spec.split(/^## 18\. /m)[1]?.split(/^## /m)[0];
  if (section === undefined) throw new Error("language-specification.md has no section 18");
  const files = new Map<string, string>();
  for (const [, language, body = ""] of section.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
    if (language === "json") {
      files.set("c4visual.json", body);
      continue;
    }
    const path = /^\/\/ (\S+\.c4v)\n/.exec(body)?.[1];
    if (path === undefined) throw new Error(`a c4v block names no file:\n${body}`);
    files.set(path, body);
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

test("the dbt export of the spec 1.2 example says what its closing paragraph says", async () => {
  const { model, diagnostics } = await compile(exampleFiles());
  expect(diagnostics).toEqual([]);
  const text = exportDbt(model, { system: "element:bi", locale: "en" });
  const document = parseDocument(text, { version: "1.1" });
  expect(document.errors, text).toEqual([]);
  const yaml = document.toJS() as {
    sources: { name: string; database?: string; schema?: string }[];
    semantic_models: { name: string }[];
    metrics: { name: string }[];
  };
  expect(yaml.sources.map(({ name, database, schema }) => ({ name, database, schema }))).toEqual([
    { name: "c4v_crm_public", database: "BIDW", schema: "raw_crm" },
    { name: "c4v_erp_dbo", database: "BIDW", schema: "raw_erp" },
  ]);
  expect(yaml.semantic_models.map((model) => model.name)).toContain("c4v_fct_sales");
  expect(yaml.metrics.map((metric) => metric.name)).toEqual(["nettoumsatz"]);
  expect(text).toMatch(/Skipped: none/);
});
