import { TABLE_SHEET_COLUMNS } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import type { CompanyModel, EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  columnOf,
  DEFAULT_IMPORT_READ_LIMITS,
  detectKind,
  type ImportRows,
  type ImportWorkbook,
  INFORMATION_SCHEMA_ALIASES,
  importRows,
  importTemplate,
  planImport,
  readImportFile,
  writeXlsx,
} from "../src/index";

// The tables sheet (ADR-0032 update 2026-11-29): a filtered schema list, one row per
// physical column, becomes schemas, tables and columns. One `addTable` carries a new table's
// columns; a row with neither "Bildet ab" nor a key is skipped and counted; ids come from
// `suggestId` in the order of the physical names; a catalog column is only filled, never un-keyed
// or re-pointed; the template re-imports with zero operations.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  [
    "catalog/systems.c4v",
    [
      'system erp "ERP" {',
      "  category erp",
      '  container db "ERP-Datenbank" {',
      '    technology "Microsoft SQL Server"',
      "  }",
      "}",
      "",
      'system shop "Webshop" {',
      "  category other",
      '  container db "Shop-Datenbank" {',
      '    technology "PostgreSQL 16"',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "catalog/masterdata.c4v",
    [
      'masterData kunde "Kundenstamm" {',
      '  key "Kundennummer"',
      '  group kontakt "Kontaktdaten" {',
      "    leading erp",
      '    field nummer "Kundennummer" { key }',
      '    field branche "Branche" { type code }',
      "  }",
      "}",
      "",
      'transactionData rechnung "Ausgangsrechnung" {',
      "  origin erp",
      '  field nummer "Rechnungsnummer" { key }',
      '  field datum "Rechnungsdatum" { type date }',
      '  field kunde "Rechnungsempfänger" { references kunde }',
      "}",
      "",
      'transactionData rechnungsposition "Rechnungsposition" {',
      "  partOf rechnung",
      '  field position "Position" { key }',
      '  field nettowert "Nettowert" { type amount }',
      "}",
      "",
    ].join("\n"),
  ],
  [
    "catalog/schemas/erp.c4v",
    [
      'schema erp_dbo "dbo" {',
      "  system erp.db",
      '  database "ERPDB"',
      '  table rechnungskopf "RECHNUNGSKOPF" {',
      "    holds rechnung",
      '    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }',
      '    column datum "RECHNUNGSDATUM" { datatype "DATE" }',
      '    column kunde "KUNDEN_NR" { maps rechnung.kunde }',
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  ["departments/vertrieb/vertrieb.c4v", 'department vertrieb "Vertrieb" {\n}\n'],
]);

let base: Awaited<ReturnType<typeof compile>>;
beforeAll(async () => {
  base = await compile(FILES);
  expect(base.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
});

const SHEET = "Tabellen";

type Column = (typeof TABLE_SHEET_COLUMNS)[number];

/** A workbook of the sheets, each given as its rows (the header first). */
function workbook(
  sheets: Readonly<Record<string, readonly (readonly string[])[]>>,
): ImportWorkbook {
  const data = writeXlsx(
    Object.entries(sheets).map(([name, rows]) => ({
      name,
      rows: rows.map((cells) => [...cells]),
      header: true,
    })),
  );
  return readImportFile({ name: "tabellen.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS);
}

/** A CSV file of the rows (`;`, the header first). */
function csv(rows: readonly (readonly string[])[]): ImportWorkbook {
  const data = new TextEncoder().encode(`${rows.map((cells) => cells.join(";")).join("\r\n")}\r\n`);
  return readImportFile({ name: "columns.csv", data }, DEFAULT_IMPORT_READ_LIMITS);
}

function rowsOf(
  model: CompanyModel,
  book: ImportWorkbook,
  options: { readonly system?: `element:${string}`; readonly department?: `org:${string}` } = {},
) {
  return importRows({ model, workbook: book, excluded: new Set(), failed: new Map(), ...options });
}

/** The labels of the `tables` columns in a locale, by column id. */
function label(locale: (typeof locales)[number], column: string): string {
  return (getResources(locale, "ui").import.column.tables as Record<string, string>)[
    column
  ] as string;
}

/** The German header of every column, in the template's order. */
const HEADER = TABLE_SHEET_COLUMNS.map((column) => label("de", column));

/** A row of the German sheet: the given cells by column id, the others empty. */
function row(cells: Partial<Record<Column, string>>): string[] {
  return TABLE_SHEET_COLUMNS.map((column) => cells[column] ?? "");
}

/** A row of the ERP's dbo schema by system, database and schema name. */
function dbo(cells: Partial<Record<Column, string>>): string[] {
  return row({ system: "erp.db", database: "ERPDB", schema: "dbo", ...cells });
}

function issues(rows: ImportRows) {
  return rows.rows.flatMap((entry) =>
    entry.issues.map(({ code, row: number, column, params }) => ({
      code,
      row: number,
      column,
      params,
    })),
  );
}

describe("the columns", () => {
  test.each(locales)("%s: every header names its column; the row is the tables sheet", (locale) => {
    const headers = TABLE_SHEET_COLUMNS.map((column) => label(locale, column));
    for (const [index, column] of TABLE_SHEET_COLUMNS.entries()) {
      expect(columnOf("tables", headers[index] as string)).toEqual({ type: "field", column });
    }
    expect(detectKind(headers)).toBe("tables");
  });

  test("a database's INFORMATION_SCHEMA columns name the sheet's; no property columns", () => {
    for (const [column, aliases] of Object.entries(INFORMATION_SCHEMA_ALIASES)) {
      for (const alias of aliases) {
        expect(columnOf("tables", alias), alias).toEqual({ type: "field", column });
      }
    }
    expect(detectKind(["TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "COLUMN_NAME"])).toBe(
      "tables",
    );
    expect(detectKind(["OWNER", "TABLE_NAME", "COLUMN_NAME", "DATA_TYPE"])).toBe("tables");
    expect(detectKind(["Table", "Column"])).toBe("tables");
    expect(columnOf("tables", "Eigenschaft: lifecycle")).toEqual({ type: "unknown" });
    // Without a table and a column it is no tables sheet; the guide's header is none either.
    expect(detectKind(["Tabelle", "Datentyp"])).toBeUndefined();
    expect(detectKind(["Blatt", "Spalte", "Inhalt und erlaubte Werte"])).toBeUndefined();
  });
});

describe("the template", () => {
  test.each(locales)(
    "%s: the .xlsx and the .csv re-import with zero operations; unmapped columns are counted",
    (locale) => {
      const ui = getResources(locale, "ui");
      for (const query of [
        { format: "xlsx", locale },
        { format: "csv", content: "tables", locale },
      ] as const) {
        const file = importTemplate(base.model, "main", query);
        const book = readImportFile(
          { name: file.fileName, data: file.data },
          DEFAULT_IMPORT_READ_LIMITS,
        );
        if (query.format === "xlsx") {
          const sheet = book.sheets.find((entry) => entry.name === ui.import.sheet.tables);
          expect(sheet?.rows.map((entry) => entry.cells)).toEqual([
            TABLE_SHEET_COLUMNS.map((column) => label(locale, column)),
            [
              "erp_dbo",
              "erp.db",
              "ERPDB",
              "dbo",
              "RECHNUNGSKOPF",
              "rechnungskopf",
              "RECHNUNG_NR",
              "nummer",
              "NVARCHAR(10)",
              ui.import.template.yes,
              "rechnung.nummer",
            ],
            ["erp_dbo", "erp.db", "ERPDB", "dbo", "RECHNUNGSKOPF", "rechnungskopf"].concat([
              "RECHNUNGSDATUM",
              "datum",
              "DATE",
            ]),
            ["erp_dbo", "erp.db", "ERPDB", "dbo", "RECHNUNGSKOPF", "rechnungskopf"].concat([
              "KUNDEN_NR",
              "kunde",
              "",
              "",
              "rechnung.kunde",
            ]),
          ]);
        }
        const rows = importRows({
          model: base.model,
          workbook: book,
          content: query.format === "csv" ? "tables" : undefined,
          excluded: new Set(),
          failed: new Map(),
        });
        expect(rows.operations).toEqual([]);
        const tables = rows.rows.filter((entry) => entry.kind === "tables");
        expect(tables.map((entry) => [entry.element, entry.action, entry.name])).toEqual([
          ["schema:erp_dbo.rechnungskopf.nummer", "unchanged", "RECHNUNGSKOPF.RECHNUNG_NR"],
          ["schema:erp_dbo.rechnungskopf.kunde", "unchanged", "RECHNUNGSKOPF.KUNDEN_NR"],
        ]);
        expect(tables.every((entry) => entry.infos.length === 0)).toBe(true);
        // RECHNUNGSDATUM maps nothing and is no key: counted, not listed.
        expect(rows.infos.filter((info) => info.code === "unmapped_rows")).toEqual([
          {
            code: "unmapped_rows",
            sheet: query.format === "xlsx" ? ui.import.sheet.tables : expect.any(String),
            params: { count: 1 },
          },
        ]);
      }
    },
  );
});

describe("a filled sheet", () => {
  test("adds schemas, tables with their columns in one addTable each and columns; fills a catalog column", async () => {
    const book = workbook({
      [SHEET]: [
        HEADER,
        // A new table of the catalog schema, by system, database and schema name.
        dbo({ table: "RECHNUNGSPOS", column: "RECHNUNG_NR", key: "ja", maps: "rechnung.nummer" }),
        dbo({
          table: "RECHNUNGSPOS",
          column: "POS_NR",
          key: "ja",
          datatype: "INT",
          maps: "rechnungsposition.position",
        }),
        // Mapped nowhere, no key: skipped and counted.
        dbo({ table: "RECHNUNGSPOS", column: "BEMERKUNG", datatype: "NVARCHAR(200)" }),
        dbo({
          table: "RECHNUNGSPOS",
          column: "NETTO",
          datatype: "DECIMAL(15,2)",
          maps: "rechnungsposition.nettowert",
          description: "Nettowert der Position in Belegwährung.",
        }),
        // A new column of a catalog table, mapped through a reference.
        dbo({ table: "rechnungskopf", column: "BRANCHE", maps: "rechnung.kunde -> branche" }),
        // Catalog columns: a mapping it lacks, a new datatype and a description.
        dbo({ table: "RECHNUNGSKOPF", column: "RECHNUNGSDATUM", maps: "rechnung.datum" }),
        row({
          id: "erp_dbo",
          tableId: "rechnungskopf",
          columnId: "nummer",
          table: "RECHNUNGSKOPF",
          column: "RECHNUNG_NR",
          key: "x",
          datatype: "NVARCHAR(12)",
          description: "Die Rechnungsnummer.",
        }),
        // A new schema of another system: a line through its header, the header form of the path.
        row({
          system: "Shop-Datenbank",
          database: "shop",
          schema: "public",
          table: "order_lines",
          column: "order_id",
          key: "1",
          maps: "rechnungsposition.rechnung -> nummer",
        }),
      ],
    });
    const rows = rowsOf(base.model, book);
    expect(issues(rows)).toEqual([]);
    expect(rows.infos).toContainEqual({
      code: "unmapped_rows",
      sheet: SHEET,
      params: { count: 1 },
    });
    expect(
      rows.rows.map((entry) => [entry.row, entry.action, entry.element, entry.operations]),
    ).toEqual([
      [2, "new", "schema:erp_dbo.rechnungspos.rechnung_nr", 1],
      [3, "new", "schema:erp_dbo.rechnungspos.pos_nr", 0],
      [5, "new", "schema:erp_dbo.rechnungspos.netto", 0],
      [6, "new", "schema:erp_dbo.rechnungskopf.branche", 1],
      [7, "changed", "schema:erp_dbo.rechnungskopf.datum", 1],
      [8, "changed", "schema:erp_dbo.rechnungskopf.nummer", 2],
      [9, "new", "schema:shop_public.order_lines.order_id", 2],
    ]);
    expect(rows.operations).toEqual([
      {
        op: "addTable",
        schema: "schema:erp_dbo",
        name: "RECHNUNGSPOS",
        id: "rechnungspos",
        columns: [
          { name: "RECHNUNG_NR", id: "rechnung_nr", key: true, maps: ["field:rechnung.nummer"] },
          {
            name: "POS_NR",
            id: "pos_nr",
            key: true,
            datatype: "INT",
            maps: ["field:rechnungsposition.position"],
          },
          {
            name: "NETTO",
            id: "netto",
            datatype: "DECIMAL(15,2)",
            maps: ["field:rechnungsposition.nettowert"],
            description: "Nettowert der Position in Belegwährung.",
          },
        ],
      },
      {
        op: "addColumn",
        table: "schema:erp_dbo.rechnungskopf",
        name: "BRANCHE",
        id: "branche",
        maps: ["field:rechnung.kunde", "field:kunde.branche"],
      },
      {
        op: "setColumnField",
        column: "schema:erp_dbo.rechnungskopf.datum",
        maps: ["field:rechnung.datum"],
      },
      {
        op: "setColumnField",
        column: "schema:erp_dbo.rechnungskopf.nummer",
        datatype: "NVARCHAR(12)",
      },
      {
        op: "setDescription",
        element: "schema:erp_dbo.rechnungskopf.nummer",
        description: "Die Rechnungsnummer.",
      },
      {
        op: "addSchema",
        name: "public",
        system: "element:shop.db",
        id: "shop_public",
        database: "shop",
      },
      {
        op: "addTable",
        schema: "schema:shop_public",
        name: "order_lines",
        id: "order_lines",
        columns: [{ name: "order_id", id: "order_id", key: true, maps: ["field:rechnung.nummer"] }],
      },
    ] satisfies EditOperation[]);

    const planned = await planImport({
      model: base.model,
      workbook: book,
      apply: (operations) => applyOperations(FILES, operations, { base }),
    });
    if (planned.applied === undefined) throw new Error("the import planned nothing");
    const after = await compile(new Map([...FILES, ...planned.applied.files]));
    expect(after.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(after.model.elements["schema:erp_dbo.rechnungspos.pos_nr"]).toMatchObject({
      name: "POS_NR",
      keyColumn: true,
      datatype: "INT",
      maps: ["field:rechnungsposition.position"],
    });
    expect(after.model.elements["schema:erp_dbo.rechnungskopf.nummer"]).toMatchObject({
      datatype: "NVARCHAR(12)",
      description: "Die Rechnungsnummer.",
      keyColumn: true,
    });
    expect(after.model.elements["schema:shop_public"]).toMatchObject({
      system: "element:shop.db",
      database: "shop",
    });
    expect(planned.applied.files.get("catalog/schemas/shop.c4v")).toContain(
      'schema shop_public "public" {',
    );
    // Imported again on the result: every row is unchanged.
    const again = rowsOf(after.model, book);
    expect(again.operations).toEqual([]);
    expect(again.rows.every((entry) => entry.action === "unchanged")).toBe(true);
  });

  test("ids follow the physical names, whatever the row order; names compare in the dialect", () => {
    const shop = (table: string, column: string) =>
      row({
        system: "shop.db",
        database: "shop",
        schema: "public",
        table,
        column,
        key: "ja",
      });
    const lines = [
      shop("order-item", "id"),
      shop("ORDER_ITEM", "ID"),
      shop("ORDER_ITEM", "id"),
      shop("order_item", "Id"),
    ];
    const ids = (data: readonly string[][]) =>
      rowsOf(base.model, workbook({ [SHEET]: [HEADER, ...data] }))
        .rows.map((entry) => [entry.name, entry.element])
        .sort();
    const forward = ids(lines);
    expect(forward).toEqual(ids([...lines].reverse()));
    // PostgreSQL keeps the case: four tables and columns, the ids in the order of the names.
    expect(forward).toEqual([
      ["ORDER_ITEM.ID", "schema:shop_public.order_item.id"],
      ["ORDER_ITEM.id", "schema:shop_public.order_item.id_2"],
      ["order-item.id", "schema:shop_public.order_item_2.id"],
      ["order_item.Id", "schema:shop_public.order_item_3.id"],
    ]);
    // SQL Server compares without case: the same table, and RECHNUNGSKOPF's own column.
    const erp = rowsOf(
      base.model,
      workbook({
        [SHEET]: [
          HEADER,
          dbo({ table: "Rechnungskopf", column: "rechnung_nr", key: "ja" }),
          dbo({ table: "neu", column: "A", key: "ja" }),
          dbo({ table: "NEU", column: "b", key: "ja" }),
        ],
      }),
    );
    expect(erp.rows.map((entry) => [entry.action, entry.element])).toEqual([
      ["unchanged", "schema:erp_dbo.rechnungskopf.nummer"],
      ["new", "schema:erp_dbo.neu.a"],
      ["new", "schema:erp_dbo.neu.b"],
    ]);
    expect(erp.operations.map(({ op }) => op)).toEqual(["addTable"]);
  });

  describe("a row that names a schema without its database", () => {
    const stage = (cells: Partial<Record<Column, string>>) =>
      row({ system: "erp.db", schema: "stage", key: "ja", ...cells });

    test("joins the one database the sheet gives the schema", () => {
      const rows = rowsOf(
        base.model,
        workbook({
          [SHEET]: [
            HEADER,
            stage({ table: "A", column: "ID" }),
            stage({ database: "DWH", table: "B", column: "ID" }),
          ],
        }),
      );
      expect(issues(rows)).toEqual([]);
      expect(rows.rows.map((entry) => entry.element)).toEqual([
        "schema:erp_stage.a.id",
        "schema:erp_stage.b.id",
      ]);
      expect(rows.operations.filter(({ op }) => op === "addSchema")).toEqual([
        expect.objectContaining({ id: "erp_stage", name: "stage", database: "DWH" }),
      ]);
    });

    test("joins neither of two databases that hold the schema", () => {
      const rows = rowsOf(
        base.model,
        workbook({
          [SHEET]: [
            HEADER,
            stage({ database: "ALPHA", table: "A", column: "ID" }),
            stage({ database: "BETA", table: "B", column: "ID" }),
            stage({ table: "C", column: "ID" }),
          ],
        }),
      );
      expect(issues(rows)).toEqual([]);
      const schemas = rows.operations.flatMap((operation) =>
        operation.op === "addSchema" ? [operation] : [],
      );
      expect(schemas.map(({ name, database }) => [name, database])).toEqual([
        ["stage", "ALPHA"],
        ["stage", "BETA"],
        ["stage", undefined],
      ]);
      // Each table stands in the schema of the database its row names, C in the one without.
      const databaseOf = new Map(schemas.map(({ id, database }) => [`schema:${id}`, database]));
      expect(
        rows.operations.flatMap((operation) =>
          operation.op === "addTable"
            ? [[operation.name, databaseOf.get(operation.schema) ?? null]]
            : [],
        ),
      ).toEqual([
        ["A", "ALPHA"],
        ["B", "BETA"],
        ["C", null],
      ]);
    });

    test("is ambiguous_name with both keys when two catalog schemas have the name", async () => {
      const twice = await compile(
        new Map([
          ...FILES,
          [
            "catalog/schemas/archiv.c4v",
            'schema erp_archiv "dbo" {\n  system erp.db\n  database "ARCHIV"\n}\n',
          ],
        ]),
      );
      expect(twice.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
      const rows = rowsOf(
        twice.model,
        workbook({
          [SHEET]: [
            HEADER,
            dbo({ database: "", table: "NEU", column: "ID", key: "ja" }),
            dbo({ database: "ARCHIV", table: "NEU", column: "ID", key: "ja" }),
          ],
        }),
      );
      expect(issues(rows)).toEqual([
        {
          code: "ambiguous_name",
          row: 2,
          column: "Schema",
          params: { value: "dbo", elements: ["schema:erp_archiv", "schema:erp_dbo"] },
        },
      ]);
      // The row that names the database has one match; only it is planned.
      expect(rows.operations).toEqual([
        expect.objectContaining({ op: "addTable", schema: "schema:erp_archiv", name: "NEU" }),
      ]);
      // With one catalog schema of the name the row without a database is that schema's.
      const once = rowsOf(
        base.model,
        workbook({
          [SHEET]: [HEADER, dbo({ database: "", table: "NEU", column: "ID", key: "ja" })],
        }),
      );
      expect(issues(once)).toEqual([]);
      expect(once.rows.map((entry) => entry.element)).toEqual(["schema:erp_dbo.neu.id"]);
    });
  });

  test("a raw INFORMATION_SCHEMA export reads with the request's system; without one it names none", () => {
    const export_ = csv([
      ["TABLE_CATALOG", "TABLE_SCHEMA", "TABLE_NAME", "COLUMN_NAME", "DATA_TYPE", "IS_KEY"],
      ["ERPDB", "dbo", "RECHNUNGSKOPF", "RECHNUNG_NR", "NVARCHAR(10)", "YES"],
      ["ERPDB", "dbo", "RECHNUNGSKOPF", "RECHNUNGSDATUM", "DATE", "NO"],
      ["ERPDB", "dbo", "LIEFERSCHEIN", "LIEFERSCHEIN_NR", "NVARCHAR(10)", "YES"],
    ]);
    const rows = rowsOf(base.model, export_, { system: "element:erp.db" });
    expect(issues(rows)).toEqual([]);
    expect(rows.sheets.map(({ kind, rows: count }) => [kind, count])).toEqual([["tables", 3]]);
    expect(rows.rows.map((entry) => [entry.action, entry.element])).toEqual([
      ["unchanged", "schema:erp_dbo.rechnungskopf.nummer"],
      ["new", "schema:erp_dbo.lieferschein.lieferschein_nr"],
    ]);
    expect(rows.operations).toEqual([
      {
        op: "addTable",
        schema: "schema:erp_dbo",
        name: "LIEFERSCHEIN",
        id: "lieferschein",
        columns: [
          { name: "LIEFERSCHEIN_NR", id: "lieferschein_nr", key: true, datatype: "NVARCHAR(10)" },
        ],
      },
    ]);
    // The System cell wins over the request's system; without both a row names no schema.
    const none = rowsOf(base.model, export_);
    expect(issues(none).map(({ code, column }) => [code, column])).toEqual([
      ["missing_required", "System"],
      ["missing_required", "System"],
    ]);
    const unknown = rowsOf(base.model, export_, { system: "element:crm" });
    expect(issues(unknown)[0]).toMatchObject({
      code: "unknown_reference",
      column: "System",
      params: { value: "crm" },
    });
  });

  test("never moves a schema, un-keys or re-points a column; names the column of each issue", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        [SHEET]: [
          HEADER,
          row({
            id: "erp_dbo",
            system: "shop.db",
            table: "RECHNUNGSKOPF",
            column: "RECHNUNG_NR",
            key: "ja",
          }),
          row({
            id: "erp_dbo",
            database: "ANDERE",
            table: "RECHNUNGSKOPF",
            column: "KUNDEN_NR",
            key: "ja",
          }),
          dbo({
            table: "RECHNUNGSKOPF",
            column: "RECHNUNG_NR",
            key: "nein",
            maps: "rechnung.nummer",
          }),
          dbo({ table: "RECHNUNGSKOPF", column: "KUNDEN_NR", maps: "rechnung.datum" }),
          dbo({ table: "RECHNUNGSKOPF", column: "NEU", maps: "rechnung.betrag" }),
          dbo({ column: "OHNE_TABELLE", key: "ja" }),
          dbo({ table: "RECHNUNGSKOPF", column: "RECHNUNGSDATUM", key: "vielleicht" }),
          // By its ID and another physical name: the name stays, the other cells are planned.
          row({
            id: "erp_dbo",
            tableId: "rechnungskopf",
            table: "INVOICE_HEADER",
            columnId: "datum",
            column: "INVOICE_DATE",
            maps: "rechnung.datum",
          }),
        ],
      }),
    );
    expect(issues(rows)).toEqual([
      {
        code: "schema_changed",
        row: 2,
        column: "System",
        params: { element: "schema:erp_dbo", current: "element:erp.db", value: "element:shop.db" },
      },
      {
        code: "schema_changed",
        row: 3,
        column: "Datenbank",
        params: { element: "schema:erp_dbo", current: "ERPDB", value: "ANDERE" },
      },
      {
        code: "column_changed",
        row: 4,
        column: "Schlüssel",
        params: { element: "schema:erp_dbo.rechnungskopf.nummer", current: "key", value: "nein" },
      },
      {
        code: "column_changed",
        row: 5,
        column: "Bildet ab",
        params: {
          element: "schema:erp_dbo.rechnungskopf.kunde",
          current: "rechnung.kunde",
          value: "rechnung.datum",
        },
      },
      {
        code: "unknown_reference",
        row: 6,
        column: "Bildet ab",
        params: { value: "rechnung.betrag" },
      },
      { code: "missing_required", row: 7, column: "Tabelle", params: {} },
      { code: "invalid_value", row: 8, column: "Schlüssel", params: { value: "vielleicht" } },
    ]);
    const kept = rows.rows.find((entry) => entry.row === 9);
    expect(kept).toMatchObject({
      action: "changed",
      element: "schema:erp_dbo.rechnungskopf.datum",
    });
    expect(kept?.infos.map(({ code, column, params }) => [code, column, params])).toEqual([
      [
        "physical_name_kept",
        "Tabelle",
        { element: "schema:erp_dbo.rechnungskopf", current: "RECHNUNGSKOPF" },
      ],
      [
        "physical_name_kept",
        "Spalte",
        { element: "schema:erp_dbo.rechnungskopf.datum", current: "RECHNUNGSDATUM" },
      ],
    ]);
    // A second row of a column is a duplicate.
    const twice = rowsOf(
      base.model,
      workbook({
        [SHEET]: [
          HEADER,
          dbo({ table: "NEU", column: "A", key: "ja" }),
          dbo({ table: "neu", column: "a", key: "ja" }),
        ],
      }),
    );
    expect(issues(twice)).toEqual([
      {
        code: "duplicate_row",
        row: 3,
        column: "Spalte",
        params: { other: 2, element: "schema:erp_dbo.neu.a" },
      },
    ]);
  });

  test("a 1,000-row list plans its mapped and key rows within 500 operations and counts the rest", async () => {
    const data: string[][] = [];
    for (let table = 1; table <= 40; table++) {
      for (let column = 1; column <= 25; column++) {
        const name = `T${String(table).padStart(2, "0")}`;
        data.push(
          row({
            system: "shop.db",
            database: "shop",
            schema: "staging",
            table: name,
            column: `C${String(column).padStart(2, "0")}`,
            datatype: "integer",
            ...(column === 1 ? { key: "ja" } : {}),
            ...(column > 1 && column <= 5 ? { maps: "rechnungsposition.nettowert" } : {}),
          }),
        );
      }
    }
    expect(data).toHaveLength(1000);
    const book = workbook({ [SHEET]: [HEADER, ...data] });
    const planned = await planImport({
      model: base.model,
      workbook: book,
      apply: (operations) => applyOperations(FILES, operations, { base }),
    });
    const { rows } = planned;
    expect(rows.rows).toHaveLength(200);
    expect(rows.rows.every((entry) => entry.action === "new")).toBe(true);
    expect(rows.infos).toContainEqual({
      code: "unmapped_rows",
      sheet: SHEET,
      params: { count: 800 },
    });
    // One addSchema and one addTable per table, each carrying its five columns.
    expect(rows.operations).toHaveLength(41);
    expect(rows.operations.map(({ op }) => op)).toEqual([
      "addSchema",
      ...Array.from({ length: 40 }, () => "addTable"),
    ]);
    expect(rows.operations[1]).toMatchObject({ id: "t01", columns: { length: 5 } });
    expect(planned.applied?.ok).toBe(true);
  });

  test("a refused addTable skips every row of its table; the others are planned", async () => {
    const book = workbook({
      [SHEET]: [
        HEADER,
        dbo({ table: "EINS", column: "A", key: "ja" }),
        dbo({ table: "ZWEI", column: "A", key: "ja" }),
        dbo({ table: "EINS", column: "B", key: "ja" }),
      ],
    });
    const batches: (readonly EditOperation[])[] = [];
    const planned = await planImport({
      model: base.model,
      workbook: book,
      apply: async (operations) => {
        batches.push(operations);
        const index = operations.findIndex(
          (operation) => operation.op === "addTable" && operation.id === "eins",
        );
        return index < 0
          ? { ok: true as const }
          : { ok: false, index, failure: { reason: "id_taken", params: { id: "eins" } } };
      },
    });
    expect(batches.map((batch) => batch.length)).toEqual([2, 1]);
    expect(
      planned.rows.rows.map((entry) => [entry.row, entry.action, entry.issues[0]?.code]),
    ).toEqual([
      [2, "skipped", "planner_failed"],
      [3, "new", undefined],
      [4, "skipped", "planner_failed"],
    ]);
    expect(planned.rows.rows[2]?.issues[0]).toMatchObject({
      column: "Spalte",
      params: { op: "addTable", reason: "id_taken", id: "eins" },
    });
  });

  test("a department's import of local tools ignores the tables sheet; a CSV of it is refused", () => {
    const sheets = workbook({
      Systeme: [["Name"], ["Angebotsrechner"]],
      [SHEET]: [HEADER, dbo({ table: "NEU", column: "A", key: "ja" })],
    });
    const local = rowsOf(base.model, sheets, { department: "org:vertrieb" });
    expect(local.sheets.map(({ kind }) => kind)).toEqual(["systems"]);
    expect(local.infos).toContainEqual({
      code: "ignored_sheet",
      sheet: SHEET,
      params: { reason: "catalog_only" },
    });
    expect(() =>
      rowsOf(
        base.model,
        csv([
          ["Tabelle", "Spalte"],
          ["NEU", "A"],
        ]),
        {
          department: "org:vertrieb",
        },
      ),
    ).toThrow(expect.objectContaining({ code: "invalid_import" }));
  });

  test("a datatype that differs only in letter case or spacing plans nothing", () => {
    const book = workbook({
      [SHEET]: [
        HEADER,
        dbo({
          table: "RECHNUNGSKOPF",
          column: "RECHNUNG_NR",
          key: "ja",
          datatype: "nvarchar( 10 )",
        }),
        dbo({ table: "RECHNUNGSKOPF", column: "RECHNUNGSDATUM", datatype: "date" }),
      ],
    });
    const rows = rowsOf(base.model, book);
    expect(issues(rows)).toEqual([]);
    expect(rows.operations).toEqual([]);
  });

  test.each(locales)("%s: the unmapped-rows note has a singular form", (locale) => {
    const info = getResources(locale, "ui").import.info as Record<string, string>;
    expect(info.unmapped_rows_one).toContain("{{count}}");
    expect(info.unmapped_rows).toContain("{{count}}");
    expect(info.unmapped_rows_one).not.toEqual(info.unmapped_rows);
  });
});
