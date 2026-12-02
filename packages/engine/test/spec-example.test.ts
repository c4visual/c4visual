import { readFileSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import { type FileSet, fieldPathText, SOFT_KEYWORDS_1_1, semanticModel } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { summary } from "./helpers";

// The spec's example (spec §17): the blocks of that section are one workspace, each
// `c4v` block in the file its first line names (`// catalog/masterdata.c4v`) and the `json` block
// as `c4visual.json`. It uses every statement spec 1.1 adds and compiles with zero diagnostics,
// so the reference never shows an example that the compiler reports. The spec is a test input of
// this package (packages/engine/turbo.json). Frozen to the words of spec 1.1 (`SOFT_KEYWORDS_1_1`):
// the words spec 1.2 adds are the §18 example's, with its own test.

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The section `## 17. …` of the spec, up to the next `## ` heading. */
function exampleSection(): string {
  const spec = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n");
  const section = spec.split(/^## 17\. /m)[1]?.split(/^## /m)[0];
  if (section === undefined) throw new Error("language-specification.md has no section 17");
  return section;
}

/** The section's code blocks as a workspace. */
function exampleFiles(section: string): FileSet {
  const files = new Map<string, string>();
  for (const [, language, body = ""] of section.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)) {
    if (language === "json") {
      files.set("c4visual.json", body);
      continue;
    }
    expect(language, "a block is c4v or json").toBe("c4v");
    const path = /^\/\/ (\S+\.c4v)\n/.exec(body)?.[1];
    if (path === undefined) throw new Error(`a c4v block names no file:\n${body}`);
    expect(files.has(path), path).toBe(false);
    files.set(path, body);
  }
  return new Map([...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

let files: FileSet;
let result: CompileResult;

beforeAll(async () => {
  files = exampleFiles(exampleSection());
  result = await compile(files);
});

describe("the spec's example (spec §17)", () => {
  test("is one workspace: the settings, catalog files and department files", () => {
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      "catalog/organization.c4v",
      "catalog/systems.c4v",
      "catalog/transactions.c4v",
      "departments/controlling/controlling.c4v",
      "departments/controlling/kennzahlen.c4v",
      "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
      "departments/it/it.c4v",
      "departments/logistik/logistik.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
  });

  test("compiles with zero diagnostics", () => {
    expect(summary(result.diagnostics)).toEqual([]);
  });

  test("uses every word spec 1.1 adds, and the fiscal year setting", () => {
    const text = [...files.values()].join("\n");
    expect(SOFT_KEYWORDS_1_1.filter((word) => !new RegExp(`\\b${word}\\b`).test(text))).toEqual([]);
    expect(result.model.fiscalYearStart).toBe(4);
  });

  test("derives what its closing paragraph says", () => {
    const semantic = semanticModel(result.model);
    const additivity = Object.fromEntries(
      semantic.measures.map((measure) => [measure.measure, measure.additivity]),
    );
    expect(additivity).toEqual({
      "measure:absatzmenge": "additive",
      "measure:bestandswert": "semiAdditive",
      "measure:dso": "nonAdditive",
      "measure:lieferpositionen": "additive",
      "measure:liefertreue": "nonAdditive",
      "measure:nettoumsatz": "additive",
      "measure:offene_posten": "semiAdditive",
      "measure:termingerecht": "additive",
    });
    const cell = semantic.busMatrix.cells.find(
      (c) => c.fact === "data:rechnungsposition" && c.dimension === "data:kunde",
    );
    expect(cell?.roles.map(fieldPathText)).toContain("rechnung.auftraggeber");
    const nettoumsatz = semantic.measures.find((m) => m.measure === "measure:nettoumsatz");
    expect(nettoumsatz?.origin).toMatchObject({
      field: "field:rechnungsposition.nettowert",
      origin: "element:erp",
      reports: ["report:monatsbericht"],
    });
  });
});
