import { readFileSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import {
  type FileSet,
  findSource,
  joinPaths,
  SOFT_KEYWORDS,
  SOFT_KEYWORDS_1_1,
  semanticModel,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { summary } from "./helpers";

// The spec's example of spec 1.2 (spec §18): the blocks of that section are one
// workspace, each `c4v` block in the file its first line names (`// catalog/schemas/erp.c4v`) and
// the `json` block as `c4visual.json`. It uses every word spec 1.2 adds and compiles with zero
// diagnostics, so the reference never shows an example that the compiler reports. The spec is a
// test input of this package (packages/engine/turbo.json). The §17 example keeps its own test,
// frozen to the words of spec 1.1 (`spec-example.test.ts`).

const SPEC = new URL("../../../docs/reference/language-specification.md", import.meta.url);

/** The words spec 1.3 and 1.4 add (value streams and their targets, ADR-0043): not this example's. */
const SOFT_KEYWORDS_LATER: readonly string[] = [
  "notTriggers",
  "stage",
  "triggers",
  "valueStream",
  "avoids",
  "expects",
  "guideline",
  "calls",
];

/** The words spec 1.2 adds: the soft keywords that neither spec 1.1 nor a later spec has. */
const SOFT_KEYWORDS_1_2 = SOFT_KEYWORDS.filter(
  (word) =>
    !(SOFT_KEYWORDS_1_1 as readonly string[]).includes(word) && !SOFT_KEYWORDS_LATER.includes(word),
);

/** The section `## 18. …` of the spec, up to the next `## ` heading. */
function exampleSection(): string {
  const spec = readFileSync(SPEC, "utf8").replaceAll("\r\n", "\n");
  const section = spec.split(/^## 18\. /m)[1]?.split(/^## /m)[0];
  if (section === undefined) throw new Error("language-specification.md has no section 18");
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

describe("the spec's example of spec 1.2 (spec §18)", () => {
  test("is one workspace: the settings, catalog files, schema files and department files", () => {
    expect([...files.keys()]).toEqual([
      "c4visual.json",
      "catalog/interfaces.c4v",
      "catalog/masterdata.c4v",
      "catalog/organization.c4v",
      "catalog/schemas/bi.c4v",
      "catalog/schemas/crm.c4v",
      "catalog/schemas/erp.c4v",
      "catalog/systems.c4v",
      "catalog/transactions.c4v",
      "departments/controlling/controlling.c4v",
      "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
      "departments/it/it.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
  });

  test("compiles with zero diagnostics", () => {
    expect(summary(result.diagnostics)).toEqual([]);
  });

  test("uses every word spec 1.2 adds", () => {
    const text = [...files.values()].join("\n");
    expect(SOFT_KEYWORDS_1_2).toEqual([
      "column",
      "database",
      "datatype",
      "dbt",
      "dialect",
      "history",
      "holds",
      "landing",
      "loadsFrom",
      "maps",
      "schema",
      "surrogate",
      "table",
    ]);
    expect(SOFT_KEYWORDS_1_2.filter((word) => !new RegExp(`\\b${word}\\b`).test(text))).toEqual([]);
    // And the values and forms the words take: every `history` value, the date dimension, an org
    // dimension, a physical foreign key and the org element's `code`.
    const forms = [
      /\bhistory from\b/,
      /\bhistory to\b/,
      /\bhistory current\b/,
      /\bkind date\b/,
      /\bholds legalEntity\b/,
      /\breferences \w+\.\w+(\.\w+)?\b/,
      /\bcode "\d+"/,
    ];
    expect(forms.filter((form) => !form.test(text)).map(String)).toEqual([]);
  });

  test("derives what its closing paragraph says", () => {
    const { physical } = semanticModel(result.model);
    const roles = Object.fromEntries(physical.tables.map((table) => [table.table, table.role]));
    expect(roles).toEqual({
      "schema:bi_mart.dim_datum": "dimension",
      "schema:bi_mart.dim_kunde": "dimension",
      "schema:bi_mart.dim_material": "dimension",
      "schema:bi_mart.fakt_umsatz": "fact",
      "schema:bi_mart.gesellschaft": "dimension",
      "schema:crm_public.kunde": "source",
      "schema:erp_dbo.material": "source",
      "schema:erp_dbo.rechnungskopf": "source",
      "schema:erp_dbo.rechnungsposition": "source",
    });

    // Nettoumsatz: RECHNUNGSPOS.NETTO in the ERP, FACT_SALES.NET_AMOUNT in the DWH, loaded from it.
    const nettoumsatz = physical.measures.find((m) => m.measure === "measure:nettoumsatz");
    expect(nettoumsatz?.sourceColumns.map((c) => c.column)).toEqual([
      "schema:erp_dbo.rechnungsposition.nettowert",
    ]);
    expect(nettoumsatz?.dwhColumns.map((c) => c.column)).toEqual([
      "schema:bi_mart.fakt_umsatz.nettowert",
    ]);
    expect(findSource(result.model, "field:rechnungsposition.nettowert").lineage).toMatchObject([
      {
        column: "schema:bi_mart.fakt_umsatz.nettowert",
        origins: ["schema:erp_dbo.rechnungsposition.nettowert"],
        ambiguous: false,
      },
    ]);

    // The fact's joins in the DWH, one per kind of dimension.
    const { joins, headerJoins } = joinPaths(result.model);
    const dwh = joins.filter((j) => j.factTable === "schema:bi_mart.fakt_umsatz");
    const fragment = (table: string) =>
      dwh
        .filter((j) => j.table === `schema:bi_mart.${table}` && j.derivable)
        .map((j) => j.steps.map((s) => s.fragment).join(" "));
    expect(fragment("dim_kunde")).toEqual(["ON f.CUSTOMER_KEY = d.CUSTOMER_KEY"]);
    expect(fragment("dim_material")).toEqual([
      "ON f.MATERIAL_NO = d.MATERIAL_NO AND f.INVOICE_DATE >= d.VALID_FROM AND (d.VALID_TO IS NULL OR f.INVOICE_DATE < d.VALID_TO)",
    ]);
    expect(fragment("gesellschaft")).toEqual(["ON f.COMPANY_CODE = d.COMPANY_CODE"]);
    expect(fragment("dim_datum")).toContain("ON f.DATE_KEY = d.DATE_KEY");
    expect(dwh.every((j) => j.dialect === "tsql")).toBe(true);

    // In the ERP the line table joins its header on the invoice number.
    expect(
      headerJoins
        .filter((j) => j.layer === "source")
        .map((j) => [j.factTable, j.headerTable, j.step.fragment]),
    ).toEqual([
      [
        "schema:erp_dbo.rechnungsposition",
        "schema:erp_dbo.rechnungskopf",
        "ON f.RECHNUNG_NR = h.RECHNUNG_NR",
      ],
    ]);
  });
});
