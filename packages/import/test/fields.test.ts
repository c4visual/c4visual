import { FIELD_SHEET_COLUMNS } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import type { CompanyModel, EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  columnOf,
  DEFAULT_IMPORT_READ_LIMITS,
  detectKind,
  fieldTypeValue,
  fieldValueItem,
  fieldValueText,
  type ImportRows,
  type ImportWorkbook,
  importRows,
  importTemplate,
  planImport,
  readImportFile,
  writeXlsx,
} from "../src/index";

// The fields sheet (ADR-0032 update 2026-11-28): one row per field of a catalog
// Stammdaten object or transaction data. A filled sheet adds fields with types, keys, references,
// units and code lists, additively; an existing field's group, type, key flag and references are
// only filled, never changed (`field_changed`); the template writes every field and re-imports
// with zero operations.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  [
    "catalog/systems.c4v",
    'system erp "ERP" {\n  category erp\n}\n\nsystem crm "CRM" {\n  category crm\n}\n',
  ],
  [
    "catalog/masterdata.c4v",
    [
      'masterData kunde "Kundenstamm" {',
      '  key "Kundennummer"',
      '  group kontakt "Kontaktdaten" {',
      "    leading crm",
      '    field nummer "Kundennummer" {',
      "      key",
      "      type text",
      '      description "Vom CRM vergeben."',
      '      aliases "Debitorennummer"',
      "    }",
      '    field branche "Branche" {',
      "      type code",
      '      value "MB" "Maschinenbau"',
      '      value "SO"',
      "    }",
      "  }",
      '  group kaufmaennisch "Kaufmännische Daten" {',
      "    leading erp",
      "  }",
      "}",
      "",
      'masterData material "Materialstamm" {',
      "  leading erp",
      "}",
      "",
      'transactionData rechnung "Ausgangsrechnung" {',
      "  origin erp",
      '  field nummer "Rechnungsnummer" { key }',
      '  field kunde "Rechnungsempfänger" { references kunde }',
      '  field nettowert "Nettowert" {',
      "    type amount",
      "    unit waehrung",
      "  }",
      '  field waehrung "Währung" { type code }',
      '  field gewicht "Bruttogewicht" {',
      "    type quantity",
      '    unit "kg"',
      '    caveat "Ohne Verpackung, netto gewogen."',
      "  }",
      "}",
      "",
      'transactionData rechnungsposition "Rechnungsposition" {',
      "  partOf rechnung",
      '  field position "Position" { key }',
      '  field nettowert "Nettowert" {',
      "    type amount",
      "    unit waehrung",
      "  }",
      '  field stueck "Stückzahl"',
      // A literal unit that is also a field's ID: the template writes it in double quotes.
      '  field menge "Menge" {',
      "    type quantity",
      '    unit "stueck"',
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

const SHEET = "Felder";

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
  return readImportFile({ name: "felder.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS);
}

function rowsOf(model: CompanyModel, book: ImportWorkbook, department?: `org:${string}`) {
  return importRows({ model, workbook: book, excluded: new Set(), failed: new Map(), department });
}

/** Plans the workbook on the files and returns the rows and the applied batch. */
async function plan(book: ImportWorkbook) {
  const planned = await planImport({
    model: base.model,
    workbook: book,
    apply: (operations) => applyOperations(FILES, operations, { base }),
  });
  if (planned.applied === undefined) throw new Error("the import planned nothing");
  return { rows: planned.rows, applied: planned.applied };
}

/** The labels of the `fields` columns in a locale, by column id. */
function label(locale: (typeof locales)[number], column: string): string {
  return (getResources(locale, "ui").import.column.fields as Record<string, string>)[
    column
  ] as string;
}

/** The German header of every column, in the template's order. */
const HEADER = FIELD_SHEET_COLUMNS.map((column) => label("de", column));

/** A row of the German sheet: the given cells by column id, the others empty. */
function row(cells: Partial<Record<(typeof FIELD_SHEET_COLUMNS)[number], string>>): string[] {
  return FIELD_SHEET_COLUMNS.map((column) => cells[column] ?? "");
}

/** Cells as the reader keeps them: without the trailing empty ones. */
function cut(cells: readonly string[]): string[] {
  const end = cells.findLastIndex((cell) => cell !== "");
  return cells.slice(0, end + 1);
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
  test.each(locales)("%s: every header names its column; the row is the fields sheet", (locale) => {
    const headers = FIELD_SHEET_COLUMNS.map((column) => label(locale, column));
    for (const [index, column] of FIELD_SHEET_COLUMNS.entries()) {
      expect(columnOf("fields", headers[index] as string)).toEqual({ type: "field", column });
    }
    expect(detectKind(headers)).toBe("fields");
  });

  test("the DSL keywords name their columns; no property columns; a bare Name is no field", () => {
    expect(columnOf("fields", "field")).toEqual({ type: "field", column: "name" });
    expect(columnOf("fields", "value")).toEqual({ type: "field", column: "values" });
    expect(columnOf("fields", "caveat")).toEqual({ type: "field", column: "caveats" });
    expect(columnOf("fields", "keyField")).toEqual({ type: "field", column: "key" });
    expect(columnOf("fields", "Eigenschaft: lifecycle")).toEqual({ type: "unknown" });
    expect(detectKind(["Datenobjekt", "Feld", "Typ"])).toBe("fields");
    expect(detectKind(["Data object", "Field"])).toBe("fields");
    // Without "Feld" ("Field") it is no fields sheet; the Stammdaten matrix stays one.
    expect(detectKind(["Datenobjekt", "Name"])).toBe("systems");
    expect(detectKind(["Stammdaten", "Gruppe", "Schlüssel", "Attribute"])).toBe("masterData");
  });

  test("a type is a value or its de or en word; a code list item is `<code> = <label>`", () => {
    expect(fieldTypeValue("amount")).toBe("amount");
    expect(fieldTypeValue("Betrag")).toBe("amount");
    expect(fieldTypeValue("date and TIME")).toBe("datetime");
    expect(fieldTypeValue("Gesellschaft")).toBe("legalEntity");
    expect(fieldTypeValue("Währung")).toBeUndefined();
    expect(fieldValueItem("MB = Maschinenbau")).toEqual({ code: "MB", label: "Maschinenbau" });
    expect(fieldValueItem("AU=Automotive = KFZ")).toEqual({
      code: "AU",
      label: "Automotive = KFZ",
    });
    expect(fieldValueItem("SO")).toEqual({ code: "SO" });
    expect(fieldValueItem("SO =")).toEqual({ code: "SO" });
    expect(fieldValueItem("= Maschinenbau")).toBeUndefined();
    expect(fieldValueText({ code: "MB", label: "Maschinenbau" })).toBe("MB = Maschinenbau");
    expect(fieldValueText({ code: "SO" })).toBe("SO");
  });
});

describe("the template", () => {
  test.each(locales)("%s: the .xlsx and the .csv re-import with zero operations", (locale) => {
    for (const query of [
      { format: "xlsx", locale },
      { format: "csv", content: "fields", locale },
    ] as const) {
      const file = importTemplate(base.model, "main", query);
      const book = readImportFile(
        { name: file.fileName, data: file.data },
        DEFAULT_IMPORT_READ_LIMITS,
      );
      const rows = importRows({
        model: base.model,
        workbook: book,
        content: query.format === "csv" ? "fields" : undefined,
        excluded: new Set(),
        failed: new Map(),
      });
      expect(rows.operations).toEqual([]);
      const fields = rows.rows.filter((entry) => entry.kind === "fields");
      expect(
        fields.every((entry) => entry.action === "unchanged" && entry.infos.length === 0),
      ).toBe(true);
      expect(fields.map((entry) => entry.element)).toEqual([
        "field:kunde.nummer",
        "field:kunde.branche",
        "field:rechnung.nummer",
        "field:rechnung.kunde",
        "field:rechnung.nettowert",
        "field:rechnung.waehrung",
        "field:rechnung.gewicht",
        "field:rechnungsposition.position",
        "field:rechnungsposition.nettowert",
        "field:rechnungsposition.stueck",
        "field:rechnungsposition.menge",
      ]);
    }
  });

  test("the cells: object and group IDs, the type's word, yes, units, the code list", () => {
    const file = importTemplate(base.model, "main", { format: "xlsx", locale: "de" });
    const book = readImportFile(
      { name: file.fileName, data: file.data },
      DEFAULT_IMPORT_READ_LIMITS,
    );
    const sheet = book.sheets.find((entry) => entry.name === SHEET);
    expect(sheet?.rows.map((entry) => entry.cells)).toEqual(
      [
        HEADER,
        row({
          object: "kunde",
          group: "kontakt",
          id: "nummer",
          name: "Kundennummer",
          type: "Text",
          key: "ja",
          description: "Vom CRM vergeben.",
          aliases: "Debitorennummer",
        }),
        row({
          object: "kunde",
          group: "kontakt",
          id: "branche",
          name: "Branche",
          type: "Code",
          values: "MB = Maschinenbau, SO",
        }),
        row({ object: "rechnung", id: "nummer", name: "Rechnungsnummer", key: "ja" }),
        row({ object: "rechnung", id: "kunde", name: "Rechnungsempfänger", references: "kunde" }),
        // A unit from a field of the record: its ID.
        row({
          object: "rechnung",
          id: "nettowert",
          name: "Nettowert",
          type: "Betrag",
          unit: "waehrung",
        }),
        row({ object: "rechnung", id: "waehrung", name: "Währung", type: "Code" }),
        row({
          object: "rechnung",
          id: "gewicht",
          name: "Bruttogewicht",
          type: "Menge",
          unit: "kg",
          // A list item that holds a comma, in double quotes.
          caveats: '"Ohne Verpackung, netto gewogen."',
        }),
        row({ object: "rechnungsposition", id: "position", name: "Position", key: "ja" }),
        // The header's field: the ID, as `unit waehrung` names it.
        row({
          object: "rechnungsposition",
          id: "nettowert",
          name: "Nettowert",
          type: "Betrag",
          unit: "waehrung",
        }),
        row({ object: "rechnungsposition", id: "stueck", name: "Stückzahl" }),
        // A literal unit that is also a field's ID, in double quotes.
        row({
          object: "rechnungsposition",
          id: "menge",
          name: "Menge",
          type: "Menge",
          unit: '"stueck"',
        }),
      ].map(cut),
    );
    // The guide lists each column and the types; the sheet has no property row.
    const guide = book.sheets.at(-1)?.rows.map((entry) => entry.cells) ?? [];
    const fields = guide.filter((cells) => cells[0] === SHEET);
    expect(fields.map((cells) => cells[1])).toEqual(HEADER);
    expect(fields.find((cells) => cells[1] === "Typ")?.[2]).toContain(
      "text (Text), number (Zahl), amount (Betrag)",
    );
    expect(fields.find((cells) => cells[1] === "Schlüsselfeld")?.[2]).toMatch(/^ja: /u);
  });
});

describe("a filled sheet", () => {
  test("adds fields with types, keys, references, units and code lists; fills an existing one", async () => {
    const book = workbook({
      [SHEET]: [
        HEADER,
        // New in a named group (by its name), with a code list.
        row({
          object: "Kundenstamm",
          group: "Kaufmännische Daten",
          name: "Zahlungsbedingung",
          type: "Code",
          values: "Z30 = 30 Tage netto; Z14 = 14 Tage 2 %, SOFORT",
          description: "Die vereinbarte Zahlungsbedingung.",
        }),
        // New in an object without groups, with its ID, a key and an alias.
        row({
          object: "material",
          id: "nummer",
          name: "Materialnummer",
          type: "text",
          key: "ja",
          aliases: "Artikelnummer",
        }),
        // New in transaction data: a reference, and a unit from a field of its header.
        row({
          object: "rechnungsposition",
          name: "Artikel",
          references: "Materialstamm",
          caveats: "Ohne Dienstleistungen",
        }),
        row({ object: "rechnungsposition", name: "Rabatt", type: "Betrag", unit: "waehrung" }),
        // Existing by ID: empty cells leave, a missing type is filled, codes and an alias added,
        // equal cells plan nothing.
        row({
          object: "kunde",
          group: "kontakt",
          id: "branche",
          name: "Branche",
          values: "MB = Maschinenbau, AU = Automotive",
          aliases: "Sektor",
        }),
        row({ object: "rechnung", id: "waehrung", name: "Währung", key: "nein" }),
        row({ object: "rechnungsposition", id: "stueck", name: "Stückzahl", type: "Zahl" }),
        // Existing by name: a new meaning, a literal unit instead of the field.
        row({ object: "rechnung", name: "nettowert", description: "Ohne Steuern.", unit: "EUR" }),
        // An ID-matched row with another name renames the field; the ID stays.
        row({ object: "rechnung", id: "kunde", name: "Kunde" }),
      ],
    });
    const { rows, applied } = await plan(book);
    expect(issues(rows)).toEqual([]);
    expect(rows.operations).toEqual([
      {
        op: "addField",
        data: "data:kunde.kaufmaennisch",
        name: "Zahlungsbedingung",
        id: "zahlungsbedingung",
        description: "Die vereinbarte Zahlungsbedingung.",
        type: "code",
        values: [
          { code: "Z30", label: "30 Tage netto" },
          { code: "Z14", label: "14 Tage 2 %" },
          { code: "SOFORT" },
        ],
      },
      {
        op: "addField",
        data: "data:material",
        name: "Materialnummer",
        id: "nummer",
        type: "text",
        keyField: true,
        aliases: ["Artikelnummer"],
      },
      {
        op: "addField",
        data: "data:rechnungsposition",
        name: "Artikel",
        id: "artikel",
        references: "data:material",
        caveats: ["Ohne Dienstleistungen"],
      },
      {
        op: "addField",
        data: "data:rechnungsposition",
        name: "Rabatt",
        id: "rabatt",
        type: "amount",
        unitField: "field:rechnung.waehrung",
      },
      {
        op: "setElementField",
        element: "field:kunde.branche",
        values: [
          { code: "MB", label: "Maschinenbau" },
          { code: "SO" },
          { code: "AU", label: "Automotive" },
        ],
      },
      { op: "setElementField", element: "field:kunde.branche", aliases: ["Sektor"] },
      { op: "setElementField", element: "field:rechnungsposition.stueck", type: "number" },
      { op: "setElementField", element: "field:rechnung.nettowert", description: "Ohne Steuern." },
      { op: "setElementField", element: "field:rechnung.nettowert", unit: "EUR" },
      { op: "setElementField", element: "field:rechnung.kunde", name: "Kunde" },
    ] satisfies EditOperation[]);
    expect(rows.rows.map((entry) => [entry.element, entry.action])).toEqual([
      ["field:kunde.zahlungsbedingung", "new"],
      ["field:material.nummer", "new"],
      ["field:rechnungsposition.artikel", "new"],
      ["field:rechnungsposition.rabatt", "new"],
      ["field:kunde.branche", "changed"],
      ["field:rechnung.waehrung", "unchanged"],
      ["field:rechnungsposition.stueck", "changed"],
      ["field:rechnung.nettowert", "changed"],
      ["field:rechnung.kunde", "changed"],
    ]);
    // One file: the catalog's Stammdaten.
    expect([...applied.files.keys()]).toEqual(["catalog/masterdata.c4v"]);
    const { elements } = applied.result.model;
    expect(elements["field:kunde.zahlungsbedingung"]).toMatchObject({
      group: "data:kunde.kaufmaennisch",
      type: "code",
      values: [
        { code: "Z30", label: "30 Tage netto" },
        { code: "Z14", label: "14 Tage 2 %" },
        { code: "SOFORT" },
      ],
    });
    expect(elements["field:material.nummer"]).toMatchObject({ keyField: true, type: "text" });
    expect(elements["field:rechnungsposition.artikel"]).toMatchObject({
      references: "data:material",
    });
    expect(elements["field:rechnungsposition.rabatt"]).toMatchObject({
      unitField: "field:rechnung.waehrung",
    });
    expect(elements["field:rechnung.nettowert"]).toMatchObject({
      unit: "EUR",
      description: "Ohne Steuern.",
    });
    expect(elements["field:rechnung.nettowert"]).not.toHaveProperty("unitField");
    expect(elements["field:rechnung.kunde"]).toMatchObject({ name: "Kunde" });
    expect(applied.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);

    // Re-planned on its own result, the same file plans nothing.
    const again = rowsOf(applied.result.model, book);
    expect(again.operations).toEqual([]);
    expect(issues(again)).toEqual([]);
  });

  test("an object the Stammdaten sheet of the same file declares takes its fields", async () => {
    const book = workbook({
      Stammdaten: [
        ["Stammdaten", "ERP"],
        ["Lieferantenstamm", "L"],
      ],
      [SHEET]: [HEADER, row({ object: "Lieferantenstamm", name: "Lieferantennummer", key: "x" })],
    });
    const { rows, applied } = await plan(book);
    expect(issues(rows)).toEqual([]);
    expect(rows.operations.at(-1)).toEqual({
      op: "addField",
      data: "data:lieferantenstamm",
      name: "Lieferantennummer",
      id: "lieferantennummer",
      keyField: true,
    });
    expect(applied.result.model.elements["field:lieferantenstamm.lieferantennummer"]).toMatchObject(
      { parent: "data:lieferantenstamm", keyField: true },
    );
    expect(applied.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  test("identifies invalid type and unit cells and plans the valid field between them", async () => {
    const { rows, applied } = await plan(
      workbook({
        [SHEET]: [
          HEADER,
          row({
            object: "rechnung",
            id: "invalid_type",
            name: "Invalid type",
            type: "unknown type",
          }),
          row({ object: "rechnung", id: "mass", name: "Mass", type: "quantity", unit: '"kg"' }),
          row({
            object: "rechnung",
            id: "invalid_unit",
            name: "Invalid unit",
            type: "quantity",
            unit: '"  "',
          }),
        ],
      }),
    );
    expect(rows.rows).toMatchObject([
      {
        action: "skipped",
        operations: 0,
        issues: [{ code: "invalid_value", row: 2, column: "Typ" }],
      },
      { action: "new", operations: 1, issues: [] },
      {
        action: "skipped",
        operations: 0,
        issues: [{ code: "invalid_value", row: 4, column: "Einheit" }],
      },
    ]);
    expect(rows.operations).toEqual([
      {
        op: "addField",
        data: "data:rechnung",
        id: "mass",
        name: "Mass",
        type: "quantity",
        unit: "kg",
      },
    ]);
    const { elements } = applied.result.model;
    expect(elements["field:rechnung.invalid_type"]).toBeUndefined();
    expect(elements["field:rechnung.invalid_unit"]).toBeUndefined();
    expect(elements["field:rechnung.mass"]).toMatchObject({ type: "quantity", unit: "kg" });
  });

  test("never changes a field's group, type, key flag or references; row issues name the column", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        [SHEET]: [
          HEADER,
          row({ object: "kunde", group: "kaufmaennisch", id: "nummer", name: "Kundennummer" }),
          row({ object: "kunde", id: "branche", name: "Branche", type: "Text" }),
          row({ object: "rechnung", id: "nummer", name: "Rechnungsnummer", key: "nein" }),
          row({
            object: "rechnung",
            id: "kunde",
            name: "Rechnungsempfänger",
            references: "material",
          }),
          // A new field of an object with named groups needs its group.
          row({ object: "kunde", name: "Telefon" }),
          // An unknown object and an unknown group, a code without code, a second row of a field.
          row({ object: "Lieferant", name: "Nummer" }),
          row({ object: "kunde", group: "Versand", name: "Versandart" }),
          row({ object: "material", name: "Warengruppe", values: "= Rohstoff" }),
          row({ object: "rechnung", name: "Währung" }),
          row({ object: "rechnung", id: "waehrung", name: "Währung" }),
        ],
      }),
    );
    expect(issues(rows)).toEqual([
      {
        code: "field_changed",
        row: 2,
        column: "Gruppe",
        params: {
          element: "field:kunde.nummer",
          current: "data:kunde.kontakt",
          value: "data:kunde.kaufmaennisch",
        },
      },
      {
        code: "field_changed",
        row: 3,
        column: "Typ",
        params: { element: "field:kunde.branche", current: "code", value: "text" },
      },
      {
        code: "field_changed",
        row: 4,
        column: "Schlüsselfeld",
        params: { element: "field:rechnung.nummer", current: "key", value: "nein" },
      },
      {
        code: "field_changed",
        row: 5,
        column: "Verweist auf",
        params: { element: "field:rechnung.kunde", current: "data:kunde", value: "data:material" },
      },
      { code: "missing_required", row: 6, column: "Gruppe", params: {} },
      { code: "unknown_reference", row: 7, column: "Datenobjekt", params: { value: "Lieferant" } },
      { code: "unknown_reference", row: 8, column: "Gruppe", params: { value: "Versand" } },
      { code: "invalid_value", row: 9, column: "Codeliste", params: { value: "= Rohstoff" } },
      {
        code: "duplicate_row",
        row: 11,
        column: "ID",
        params: { other: 10, element: "field:rechnung.waehrung" },
      },
    ]);
    expect(rows.operations).toEqual([]);
  });

  test("a department's import of local tools ignores the fields sheet: the catalog's", () => {
    const book = workbook({
      Systeme: [["Name"], ["Schichtplan"]],
      [SHEET]: [HEADER, row({ object: "material", name: "Warengruppe" })],
    });
    const rows = rowsOf(base.model, book, "org:vertrieb");
    expect(rows.sheets.map((sheet) => sheet.kind)).toEqual(["systems"]);
    expect(rows.infos).toContainEqual({
      code: "ignored_sheet",
      sheet: SHEET,
      params: { reason: "catalog_only" },
    });
  });
});
