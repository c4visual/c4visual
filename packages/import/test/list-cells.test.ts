import type { ImportSheetKind } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  type ImportWorkbook,
  importRows,
  importTemplate,
  listCell,
  listItems,
  planImport,
  readImportFile,
} from "../src/index";

// List cells (ADR-0032 "a filled list cell only adds", update 2026-11-14 "quoted list items"):
// items split at `,`, `;` and line breaks; an item that holds one of them is written and read in
// double quotes, so a tag or an attribute such as "Länge, Breite" survives the template's round
// trip.

describe("listItems", () => {
  test("splits at commas, semicolons and line breaks; trimmed, no empty item, each once", () => {
    expect(listItems("werk_a, werk_b")).toEqual(["werk_a", "werk_b"]);
    expect(listItems(" a ;b\nc\r\nd,, ;a ")).toEqual(["a", "b", "c", "d"]);
    expect(listItems(" , ;\n")).toEqual([]);
  });

  test("an item in double quotes is one item, as written", () => {
    expect(listItems('"Länge, Breite", Gewicht')).toEqual(["Länge, Breite", "Gewicht"]);
    expect(listItems('kern; "a; b" , "x\ny"\n"z"')).toEqual(["kern", "a; b", "x\ny", "z"]);
    // `""` inside is one quote; outer spaces stay; a quoted item counts once like any other.
    expect(listItems('"sagt ""ja"", dann", " außen ","kern", kern')).toEqual([
      'sagt "ja", dann',
      " außen ",
      "kern",
    ]);
    expect(listItems('"a"\r\n"b"')).toEqual(["a", "b"]);
    expect(listItems('"", " ", x')).toEqual([" ", "x"]);
  });

  test("a quote that does not enclose the whole item is plain text", () => {
    expect(listItems('19" Rack, 21" Rack')).toEqual(['19" Rack', '21" Rack']);
    expect(listItems('"offen, x')).toEqual(['"offen', "x"]);
    expect(listItems('"a" b, c')).toEqual(['"a" b', "c"]);
    expect(listItems('"a"" , b')).toEqual(['"a""', "b"]);
    expect(listItems('x "a, b"')).toEqual(['x "a', 'b"']);
  });

  test("a long cell of quotes that never close is read in one pass", () => {
    const items = listItems(`"${'"",'.repeat(50_000)}`);
    expect(items.length).toBeLessThanOrEqual(2);
  });
});

describe("listCell", () => {
  test("joins plain items as they are", () => {
    expect(listCell(["kern", "-kritisch", '19" Rack', "a b"])).toBe(
      'kern, -kritisch, 19" Rack, a b',
    );
    expect(listCell([])).toBe("");
  });

  test("quotes an item listItems would not read back, a quote inside doubled", () => {
    expect(listCell(["Länge, Breite", "Gewicht"])).toBe('"Länge, Breite", Gewicht');
    expect(listCell(["a; b", "x\ny", '"vorn" zitiert', " außen ", 'sagt "ja", dann'])).toBe(
      '"a; b", "x\ny", """vorn"" zitiert", " außen ", "sagt ""ja"", dann"',
    );
  });

  test("listItems reads every list back", () => {
    const lists = [
      ["Länge, Breite", "Gewicht"],
      ["a; b", "x\ny", '"vorn" zitiert', " außen ", 'sagt "ja", dann', '19" Rack'],
      ['"', '""', '",', ',"', '" , "', "'=x", "=a, b"],
      ["werk_a", "werk_b"],
    ];
    for (const items of lists) expect(listItems(listCell(items)), listCell(items)).toEqual(items);
  });
});

const TAGS = ["Länge, Breite", "a; b", '"vorn" zitiert', " außen ", '19" Rack', "kern"];
const GROUP_ATTRIBUTES = ["Länge, Breite", "Gewicht"];
const OBJECT_ATTRIBUTES = ["Werkstoff; Güte"];

/** A DSL string list: `"a", "b"`, quotes and backslashes escaped. */
function strings(items: readonly string[]): string {
  return items.map((item) => JSON.stringify(item)).join(", ");
}

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", `system erp "ERP" {\n  tags ${strings(TAGS)}\n}\n`],
  [
    "catalog/masterdata.c4v",
    [
      'masterData material "Materialstamm" {',
      '  group basis "Grunddaten" {',
      "    leading erp",
      `    attributes ${strings(GROUP_ATTRIBUTES)}`,
      "  }",
      `  attributes ${strings(OBJECT_ATTRIBUTES)}`,
      "}",
      "",
    ].join("\n"),
  ],
]);

/** The content kinds the catalog fills (it has no interface). */
const KINDS: readonly ImportSheetKind[] = ["systems", "masterData"];

type Query = Parameters<typeof importTemplate>[2];

function read(file: { readonly fileName: string; readonly data: Uint8Array }): ImportWorkbook {
  return readImportFile({ name: file.fileName, data: file.data }, DEFAULT_IMPORT_READ_LIMITS);
}

/** The workbook with one cell of a sheet's row replaced: the row whose first cell is `id`. */
function withCell(
  workbook: ImportWorkbook,
  sheet: number,
  id: string,
  cell: number,
  text: (old: string) => string,
): ImportWorkbook {
  const sheets = workbook.sheets.map((each, index) =>
    index !== sheet
      ? each
      : {
          ...each,
          rows: each.rows.map((row) =>
            row.cells[0] !== id
              ? row
              : { ...row, cells: row.cells.map((old, at) => (at === cell ? text(old) : old)) },
          ),
        },
  );
  return { ...workbook, sheets } as ImportWorkbook;
}

describe("the template of a catalog whose tags and attributes hold separators", () => {
  test("the model holds the items as the DSL declares them", async () => {
    const { model, diagnostics } = await compile(FILES);
    expect(diagnostics.filter((diagnostic) => diagnostic.severity === "error")).toEqual([]);
    expect(model.elements["element:erp"]).toMatchObject({ tags: TAGS });
    expect(model.elements["data:material.basis"]).toMatchObject({ attributes: GROUP_ATTRIBUTES });
    expect(model.elements["data:material"]).toMatchObject({ attributes: OBJECT_ATTRIBUTES });
  });

  test("the .xlsx and each .csv re-import with zero operations, in both languages", async () => {
    const { model } = await compile(FILES);
    const queries: Query[] = locales.flatMap((locale) => [
      { format: "xlsx", locale } as const,
      ...KINDS.map((content) => ({ format: "csv", content, locale }) as const),
    ]);
    for (const query of queries) {
      const rows = importRows({
        model,
        workbook: read(importTemplate(model, "main", query)),
        content: query.format === "csv" ? query.content : undefined,
        excluded: new Set(),
        failed: new Map(),
      });
      expect(rows.operations, JSON.stringify(query)).toEqual([]);
      expect(rows.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
      expect(rows.rows.length).toBeGreaterThan(0);
    }
  });

  test("the cells quote just the items that need it", async () => {
    const { model } = await compile(FILES);
    const [systems, , masterData] = read(
      importTemplate(model, "main", { format: "xlsx", locale: "en" }),
    ).sheets.map((sheet) => sheet.rows.map((row) => row.cells));
    expect(systems?.[1]?.[10]).toBe(
      '"Länge, Breite", "a; b", """vorn"" zitiert", " außen ", 19" Rack, kern',
    );
    expect(masterData?.slice(1).map((cells) => [cells[3], cells[8]])).toEqual([
      ["basis", '"Länge, Breite", Gewicht'],
      ["", '"Werkstoff; Güte"'],
    ]);
  });

  test("items added to the cells plan the union with just them, and the DSL gets them whole", async () => {
    const base = await compile(FILES);
    const template = read(importTemplate(base.model, "main", { format: "xlsx", locale: "en" }));
    const edited = withCell(
      withCell(template, 0, "erp", 10, (old) => `${old}; "Höhe, Tiefe", neu`),
      2,
      "material",
      8,
      (old) => (old.includes("Gewicht") ? `${old}\n"Maße (L; B; H)"` : old),
    );
    const { rows, applied } = await planImport({
      model: base.model,
      workbook: edited,
      apply: (operations) => applyOperations(FILES, operations, { base }),
    });
    expect(rows.operations).toEqual([
      { op: "setElementField", element: "element:erp", tags: [...TAGS, "Höhe, Tiefe", "neu"] },
      {
        op: "setElementField",
        element: "data:material.basis",
        attributes: [...GROUP_ATTRIBUTES, "Maße (L; B; H)"],
      },
    ]);
    expect(rows.rows.filter((row) => row.issues.length > 0)).toEqual([]);
    const files = applied?.files ?? new Map<string, string>();
    const after = await compile(new Map([...FILES, ...files]));
    expect(after.model.elements["element:erp"]).toMatchObject({
      tags: [...TAGS, "Höhe, Tiefe", "neu"],
    });
    expect(after.model.elements["data:material.basis"]).toMatchObject({
      attributes: [...GROUP_ATTRIBUTES, "Maße (L; B; H)"],
    });
  });

  test("an item with a line break is written in quotes, and its row stays invalid_value", async () => {
    // A DSL string takes `\n`, so such a tag compiles. Quoted, it is one item and not two wrong
    // ones, but the control character check still refuses it: the unchanged template shows the
    // row as skipped, and the row imports once the list cell is emptied.
    const files = new Map([
      ...FILES,
      ["catalog/systems.c4v", `system erp "ERP" {\n  tags ${strings(["a\nb", "kern"])}\n}\n`],
    ]);
    const { model } = await compile(files);
    expect(model.elements["element:erp"]).toMatchObject({ tags: ["a\nb", "kern"] });
    const template = read(importTemplate(model, "main", { format: "xlsx", locale: "en" }));
    expect(template.sheets[0]?.rows[1]?.cells[10]).toBe('"a\nb", kern');
    const plan = (workbook: ImportWorkbook) =>
      importRows({ model, workbook, content: undefined, excluded: new Set(), failed: new Map() });

    const unchanged = plan(template);
    expect(unchanged.operations).toEqual([]);
    const flagged = unchanged.rows.filter((row) => row.issues.length > 0);
    expect(flagged.map((row) => [row.action, row.issues.map((issue) => issue.code)])).toEqual([
      ["skipped", ["invalid_value"]],
    ]);

    const emptied = plan(withCell(template, 0, "erp", 10, () => ""));
    expect(emptied.operations).toEqual([]);
    expect(emptied.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
  });
});
