import {
  IMPORT_TEMPLATE_CONTENT_TYPES,
  type ImportSheetKind,
  MEASURE_DISPLAY_ONLY_COLUMNS,
} from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import {
  cellValue,
  columnName,
  guardFormula,
  type ImportWorkbook,
  importRows,
  importTemplate,
  readImportFile,
  SHEET_COLUMNS,
  unguardFormula,
  writeCsv,
  writeXlsx,
} from "@c4visual/import";
import type { CompanyModel } from "@c4visual/model";
import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, test } from "vitest";
import { importFixture } from "../../../packages/import/test/import-fixtures.ts";
import type { UploadConfig } from "../src/config.ts";
import { useSeededRepository } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { TEMPLATE_WORKSPACE } from "./import-template-model.ts";
import { EXAMPLE_DIR, readTree, UPLOAD_TIMEOUT } from "./model-fixtures.ts";

// The import template (ADR-0032): the open ref's catalog as an `.xlsx` with its
// content sheets and "Anleitung", or a `.csv` per content kind, headers in the UI locale. Written
// so that importing it again plans zero operations; the `.csv` guards cells Excel would run as a
// formula with an apostrophe, which the import drops again. Excel and LibreOffice open the
// workbook (the fixtures they saved, packages/import/test/fixtures/README.md).

const LIMITS: UploadConfig = { maxBytes: 10 * 1024 * 1024, maxFiles: 1000 };
const KINDS: readonly ImportSheetKind[] = ["systems", "interfaces", "masterData"];

type Query = Parameters<typeof importTemplate>[2];

/** Reads a template file as the import does. */
function read(file: { readonly fileName: string; readonly data: Uint8Array }): ImportWorkbook {
  return readImportFile({ name: file.fileName, data: file.data }, LIMITS);
}

/** The rows of a workbook on the model, as the preview plans them. */
function rowsOf(model: CompanyModel, workbook: ImportWorkbook, content?: ImportSheetKind) {
  return importRows({ model, workbook, content, excluded: new Set(), failed: new Map() });
}

/** Imports the file on the model: no operation, and every row of the content sheets unchanged. */
function expectZeroOperations(model: CompanyModel, workbook: ImportWorkbook, query?: Query) {
  const rows = rowsOf(model, workbook, query?.format === "csv" ? query.content : undefined);
  expect(rows.operations).toEqual([]);
  expect(rows.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
  return rows;
}

/** The labels of a content kind's columns in a locale, in the template's order. */
function labels(locale: "de" | "en", kind: ImportSheetKind): string[] {
  const column = getResources(locale, "ui").import.column[kind] as Record<string, string>;
  return SHEET_COLUMNS[kind].map((name) => column[name] as string);
}

const queries = (locale: "de" | "en"): Query[] => [
  { format: "xlsx", locale },
  ...KINDS.map((content) => ({ format: "csv", content, locale }) as const),
];

describe("the template of the golden example", () => {
  let model: CompanyModel;
  beforeAll(async () => {
    model = (await compile(await readTree(EXAMPLE_DIR))).model;
  });

  test.each(locales)(
    "%s: the .xlsx re-imports with zero changes; headers follow the locale",
    (locale) => {
      const ui = getResources(locale, "ui");
      const file = importTemplate(model, "main", { format: "xlsx", locale });
      expect(file.contentType).toBe(IMPORT_TEMPLATE_CONTENT_TYPES.xlsx);
      const workbook = read(file);
      expect(workbook.sheets.map((sheet) => sheet.name)).toEqual([
        ui.import.sheet.systems,
        ui.import.sheet.interfaces,
        ui.import.sheet.masterData,
        ui.import.sheet.capabilities,
        ui.import.sheet.measures,
        ui.import.sheet.fields,
        ui.import.sheet.tables,
        ui.import.template.guideSheet,
      ]);
      for (const [index, kind] of KINDS.entries()) {
        const header = workbook.sheets[index]?.rows[0]?.cells ?? [];
        expect(header.slice(0, SHEET_COLUMNS[kind].length)).toEqual(labels(locale, kind));
      }
      const rows = expectZeroOperations(model, workbook);
      expect(rows.infos).toEqual([
        {
          code: "ignored_sheet",
          sheet: ui.import.template.guideSheet,
          params: { reason: "no_known_headers" },
        },
        // The Kennzahlenhandbuch's data links and reports are display-only.
        ...MEASURE_DISPLAY_ONLY_COLUMNS.map((column) => ({
          code: "display_only_column",
          sheet: ui.import.sheet.measures,
          column: (ui.import.column.measures as Record<string, string>)[column],
          params: {},
        })),
        // The physical columns that neither map a field nor are a key are counted.
        { code: "unmapped_rows", sheet: ui.import.sheet.tables, params: { count: 5 } },
      ]);
      // Every catalog system, interface, group and transaction data is a row (10, 19 and 13 + 12
      // in the example).
      expect(rows.sheets.map((sheet) => [sheet.kind, sheet.rows])).toEqual([
        ["systems", 10],
        ["masterData", 25],
        ["interfaces", 19],
        // The capability map: five areas and their fifteen capabilities.
        ["capabilities", 20],
        // The Kennzahlenhandbuch: Geschäftsführung's, Logistik's and Vertrieb's KPIs.
        ["measures", 4],
        // The fields: Kundenstamm's two, the Ausgangsrechnung's eight, its lines' five and
        // the Lagerbestand's three.
        ["fields", 18],
        // The physical columns: the ERP's dbo schema's ten, its report schema's
        // twenty-one and the warehouse system's two.
        ["tables", 33],
      ]);
      // Transaction data after the master data: "Art" Bewegungsdaten, its origin as L.
      const masterData = workbook.sheets[2]?.rows.map((row) => row.cells) ?? [];
      const header = masterData[0] ?? [];
      const auftrag = masterData.find((cells) => cells[0] === "kundenauftrag") ?? [];
      expect(auftrag.slice(0, 8)).toEqual([
        "kundenauftrag",
        "Kundenauftrag",
        "",
        "",
        "",
        "",
        "",
        ui.import.template.dataKind.transactionData,
      ]);
      expect(auftrag.flatMap((cell, index) => (cell === "L" ? [header[index]] : []))).toEqual([
        "erp",
      ]);
      const maschinendaten = masterData.find((cells) => cells[0] === "maschinendaten") ?? [];
      expect(maschinendaten.slice(7)).toEqual([ui.import.template.dataKind.transactionData]);
      // A group's attributes as a list cell, which the import reads back unchanged.
      const attributes = header.indexOf(labels(locale, "masterData")[8] as string);
      const konstruktion = masterData.find((cells) => cells[3] === "konstruktion") ?? [];
      expect(konstruktion[attributes]).toBe("Benennung, Zeichnungsnummer, Werkstoff, Gewicht");
    },
  );

  test.each(locales)(
    "%s: the Kennzahlenhandbuch holds the example's KPIs; its .xlsx sheet and .csv re-import with zero operations",
    (locale) => {
      const ui = getResources(locale, "ui");
      const workbook = read(importTemplate(model, "main", { format: "xlsx", locale }));
      const sheet = workbook.sheets.find((entry) => entry.name === ui.import.sheet.measures);
      const cells = sheet?.rows.map((row) => row.cells) ?? [];
      expect(cells[0]).toEqual(labels(locale, "measures"));
      // ID, name, department, definition, unit, direction, target, aliases, caveat, question;
      // then the display-only data links (`from`, `aggregation`, `time`, `overTime`, `by` and
      // `where` as field paths, `formula` as the DSL writes it), the reports and the data
      // status.
      expect(cells[1]).toEqual([
        "nettoumsatz",
        "Nettoumsatz",
        "geschaeftsfuehrung",
        "Fakturierter Nettowert nach Gutschriften.",
        "EUR",
        getResources(locale, "enums").measureDirection.up,
        "+5 % gegenüber dem Vorjahr",
        "Umsatz, Net sales",
        // A list item that holds a comma, in double quotes.
        '"Gutschriften mindern den Monat, in dem sie gebucht werden."',
        "Wie hoch war der Nettoumsatz im letzten Quartal?",
        "rechnungsposition.nettowert",
        "sum",
        "rechnung.datum",
        "",
        "rechnung.kunde -> branche, rechnungsposition.material, rechnung.waehrung",
        'rechnung.kunde -> branche not in "SO"',
        "",
        "monatsbericht",
        ui.views.table.measures.data.linked,
      ]);
      // A formula over other KPIs (spec 1.1): linked to data through its operands.
      expect(cells[2]?.slice(0, 3)).toEqual([
        "gutschriftenquote",
        "Gutschriftenquote",
        "geschaeftsfuehrung",
      ]);
      expect(cells[2]?.slice(10)).toEqual([
        "",
        "",
        "",
        "",
        "",
        "",
        "(umsatz - nettoumsatz) / umsatz * 100",
        "",
        ui.views.table.measures.data.linked,
      ]);
      // Logistik's stock: its `time` is the compiled default, the snapshot's only date field.
      expect(cells[3]?.slice(0, 3)).toEqual(["bestandsmenge", "Lagerbestand", "logistik"]);
      expect(cells[3]?.slice(10)).toEqual([
        "lagerbestand.menge",
        "sum",
        "lagerbestand.stichtag",
        "last",
        "",
        "",
        "",
        "",
        ui.views.table.measures.data.linked,
      ]);
      expect(cells[4]?.slice(0, 3)).toEqual(["umsatz", "Umsatz", "vertrieb"]);
      expect(cells[4]?.slice(-2)).toEqual(["monatsbericht", ui.views.table.measures.data.missing]);
      const rows = expectZeroOperations(model, workbook);
      expect(rows.rows.filter((row) => row.kind === "measures").map((row) => row.element)).toEqual([
        "measure:nettoumsatz",
        "measure:gutschriftenquote",
        "measure:bestandsmenge",
        "measure:umsatz",
      ]);
      const csv = { format: "csv", content: "measures", locale } as const;
      expectZeroOperations(model, read(importTemplate(model, "main", csv)), csv);
    },
  );

  test.each(locales)(
    "%s: the fields sheet holds the example's fields; its .xlsx sheet and .csv re-import with zero operations",
    (locale) => {
      const ui = getResources(locale, "ui");
      const types = getResources(locale, "enums").fieldType;
      const workbook = read(importTemplate(model, "main", { format: "xlsx", locale }));
      const sheet = workbook.sheets.find((entry) => entry.name === ui.import.sheet.fields);
      const cells = sheet?.rows.map((row) => row.cells) ?? [];
      expect(cells[0]).toEqual(labels(locale, "fields"));
      // Object, group, ID, name, type, key, references, unit, code list, meaning, aliases, caveat.
      expect(cells[1]).toEqual([
        "kunde",
        "kontakt",
        "nummer",
        "Kundennummer",
        types.text,
        ui.import.template.yes,
        "",
        "",
        "",
        "Eindeutige Nummer des Kunden, vom CRM vergeben.",
        "Debitorennummer",
      ]);
      expect(cells[2]).toEqual([
        "kunde",
        "kontakt",
        "branche",
        "Branche",
        types.code,
        "",
        "",
        "",
        "MB = Maschinenbau, AU = Automotive, SO",
      ]);
      const of = (object: string, id: string) =>
        cells.find((row) => row[0] === object && row[2] === id) ?? [];
      // A reference, a unit field of the record and of the header, a literal unit.
      expect(of("rechnung", "kunde").slice(4)).toEqual(["", "", "kunde"]);
      expect(of("rechnung", "nettowert").slice(4, 8)).toEqual([types.amount, "", "", "waehrung"]);
      expect(of("rechnungsposition", "nettowert")[7]).toBe("waehrung");
      expect(of("lagerbestand", "menge").slice(4, 8)).toEqual([types.quantity, "", "", "Stück"]);
      const rows = expectZeroOperations(model, workbook);
      const fields = rows.rows.filter((row) => row.kind === "fields");
      expect(fields).toHaveLength(18);
      expect(fields.slice(0, 3).map((row) => row.element)).toEqual([
        "field:kunde.nummer",
        "field:kunde.branche",
        "field:rechnung.nummer",
      ]);
      const csv = { format: "csv", content: "fields", locale } as const;
      expectZeroOperations(model, read(importTemplate(model, "main", csv)), csv);
    },
  );

  test.each(locales)(
    "%s: the tables sheet holds the example's physical columns; its .xlsx sheet and .csv re-import with zero operations",
    (locale) => {
      const ui = getResources(locale, "ui");
      const workbook = read(importTemplate(model, "main", { format: "xlsx", locale }));
      const sheet = workbook.sheets.find((entry) => entry.name === ui.import.sheet.tables);
      const cells = sheet?.rows.map((row) => row.cells) ?? [];
      expect(cells[0]).toEqual(labels(locale, "tables"));
      // Schema ID, system, database, schema, table, table ID, column, column ID, datatype, key,
      // the mapping, the description.
      expect(cells[1]).toEqual([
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
      ]);
      const of = (table: string, column: string) =>
        cells.find((row) => row[5] === table && row[7] === column) ?? [];
      // A surrogate key, a role a foreign key stands for, a validity column that maps nothing.
      expect(of("dim_kunde", "kunde_key").slice(0, 10)).toEqual([
        "erp_report",
        "erp.db",
        "ERPDB",
        "report",
        "DIM_KUNDE",
        "dim_kunde",
        "KUNDE_KEY",
        "kunde_key",
        "INT",
        ui.import.template.yes,
      ]);
      expect(of("umsatz", "kunde_key").slice(9)).toEqual(["", "rechnung.kunde"]);
      expect(of("dim_kunde", "gueltig_ab").slice(8)).toEqual(["DATE"]);
      const rows = expectZeroOperations(model, workbook);
      const tables = rows.rows.filter((row) => row.kind === "tables");
      expect(tables).toHaveLength(28);
      expect(tables.slice(0, 3).map((row) => row.element)).toEqual([
        "schema:erp_dbo.rechnungskopf.nummer",
        "schema:erp_dbo.rechnungskopf.datum",
        "schema:erp_dbo.rechnungskopf.kunde",
      ]);
      const csv = { format: "csv", content: "tables", locale } as const;
      expectZeroOperations(model, read(importTemplate(model, "main", csv)), csv);
    },
  );

  test.each(locales)("%s: each .csv re-imports with zero changes", (locale) => {
    for (const query of queries(locale).filter((entry) => entry.format === "csv")) {
      const file = importTemplate(model, "main", query);
      expect(file.contentType).toBe(IMPORT_TEMPLATE_CONTENT_TYPES.csv);
      const workbook = read(file);
      expect(workbook).toMatchObject({ format: "csv", delimiter: ";", encoding: "utf-8" });
      expect(workbook.sheets[0].rows[0]?.cells).toEqual(
        expect.arrayContaining(labels(locale, query.content)),
      );
      expectZeroOperations(model, workbook, query);
    }
  });
});

describe("a catalog that fills every column", () => {
  let model: CompanyModel;
  beforeAll(async () => {
    model = (await compile(TEMPLATE_WORKSPACE)).model;
  });

  test("the .xlsx and each .csv re-import with zero changes, in both languages", () => {
    for (const locale of locales) {
      for (const query of queries(locale)) {
        expectZeroOperations(model, read(importTemplate(model, "main", query)), query);
      }
    }
  });

  test("cells as the import reads them: IDs, references by ID path, derived defaults empty", () => {
    const [systems, interfaces, masterData] = read(
      importTemplate(model, "main", { format: "xlsx", locale: "de" }),
    ).sheets.map((sheet) => sheet.rows.map((row) => row.cells));
    // After the field columns: one column per well-known property (spec §5), then the
    // free properties. A value's cell holds its word (lifecycle active → Aktiv).
    expect(systems?.[0]).toEqual([
      ...labels("de", "systems"),
      "Lebenszyklus",
      "Phase endet am",
      "Kritikalität",
      "Hosting",
      "Fachlich verantwortlich",
      "IT-verantwortlich",
      "Herstellersupport bis",
      "Vertragsende",
      "Kündigungsfrist (Monate)",
      "Kosten pro Jahr",
      "Nutzerzahl",
      "Strategie",
      "Eigenschaft: hotline",
    ]);
    // Source order; erp's level 3 differs from its category's 4, mes's 3 is the default; a yes/no
    // field is written only when yes.
    expect(systems?.slice(1)).toEqual([
      [
        "erp",
        "ERP",
        "erp",
        "+49 Beispiel AG",
        "it",
        "",
        "3",
        "werk_a, werk_b",
        "",
        "https://erp.example",
        "kern, -kritisch",
        "=SUMME(A1:A3) ist keine Formel",
        "Aktiv",
        "",
        "",
        "",
        "",
        "",
        "",
        "2028-12-31",
        "",
        "",
        "",
        "",
        "@erp-support",
      ],
      [
        "mes",
        "MES",
        "mes",
        "",
        "it",
        "",
        "",
        "werk_b",
        "",
        "",
        "",
        'Fertigungssteuerung: Aufträge & Rückmeldungen\nZeile zwei mit <Klammern>, "Anführungszeichen" und _x0041_',
      ],
      // No lifecycle value: the text is written as it is and re-imports unchanged.
      ["dms", "Ablage", "dms", "", "", "", "", "", "", "", "", "", "''=quoted"],
      ["portal", "Partnerportal", "ecommerce", "", "", "", "", "", "ja"],
      ["pflege", "Pflegeportal", "other"],
    ]);
    expect(interfaces?.slice(1, 3)).toEqual([
      [
        "erp_mes",
        "Fertigungsaufträge",
        "erp",
        "mes",
        "",
        "rest",
        "json",
        "schedule: täglich: 06:00",
        "",
        "material.dispo, kunde",
        "it",
        "-> MES",
        "-24h",
      ],
      ["erp_dms", "Ablage", "erp", "dms", "ja", "file", "", "event", "", "kunde"],
    ]);
    // A module that leads is a column by its ID path; `pflege` would read as the "Pflege" column,
    // so its column is headed by its name. The object row after the groups holds only the
    // object's own consumers, attributes and properties; "-Sperrkennzeichen" starts like a formula,
    // so the .csv guards it and the import drops the guard again.
    expect(masterData).toEqual([
      [
        ...labels("de", "masterData"),
        "erp",
        "mes",
        "dms",
        "portal",
        "Pflegeportal",
        "erp.pps",
        "Eigenschaft: klasse",
        "Eigenschaft: quelle",
      ],
      [
        "material",
        "Materialstamm",
        "Dispositionsdaten",
        "dispo",
        "Materialnummer",
        "it",
        "it, einkauf",
        "",
        "Dispositionsverfahren, Losgröße",
        "",
        "C",
        "",
        "",
        "C",
        "L",
        "",
        "=Import",
      ],
      [
        "material",
        "Materialstamm",
        "Einkaufsdaten",
        "einkauf",
        "Materialnummer",
        "it",
        "einkauf",
        "",
        "",
        "L",
      ],
      [
        "material",
        "Materialstamm",
        "",
        "",
        "Materialnummer",
        "it",
        "",
        "",
        "-Sperrkennzeichen, Werkstoff",
        "",
        "",
        "C",
        "",
        "",
        "",
        "A",
      ],
      ["kunde", "Kundenstamm", "", "", "Kundennummer", "", "einkauf", "", "", "L", "C", "", "C"],
    ]);
  });

  test("an edited cell plans just that change, matched by the ID", () => {
    const workbook = read(importTemplate(model, "main", { format: "xlsx", locale: "en" }));
    const [systems, ...others] = workbook.sheets;
    if (workbook.format !== "xlsx" || systems === undefined) throw new Error("no systems sheet");
    const edited = systems.rows.map((row) =>
      row.cells[0] === "erp" ? { ...row, cells: ["erp", "ERP Cloud", ...row.cells.slice(2)] } : row,
    );
    const rows = rowsOf(model, { ...workbook, sheets: [{ ...systems, rows: edited }, ...others] });
    expect(rows.operations).toEqual([
      { op: "setElementField", element: "element:erp", name: "ERP Cloud" },
    ]);
  });

  test("a new object copied in the template's row order plans without a skipped row", () => {
    // The object row comes after the group rows: read first, a groupless row of a new object
    // would be its implicit group (leading_count), and the named rows after it mixed_groups. Last,
    // it adds the object's own consumers to the object its group rows created.
    const workbook = read(importTemplate(model, "main", { format: "xlsx", locale: "en" }));
    if (workbook.format !== "xlsx") throw new Error("not a workbook");
    const sheets = workbook.sheets.map((sheet) => {
      if (sheet.name !== "Master data") return sheet;
      const copies = sheet.rows
        .filter((row) => row.cells[0] === "material")
        .map((row, index) => ({
          ...row,
          number: Math.max(...sheet.rows.map((each) => each.number)) + 1 + index,
          cells: ["artikel", "Artikelstamm", ...row.cells.slice(2)],
        }));
      return { ...sheet, rows: [...sheet.rows, ...copies] };
    });
    const rows = rowsOf(model, { ...workbook, sheets });
    const copied = rows.rows.filter((row) => row.element?.startsWith("data:artikel") === true);
    expect(copied.map((row) => [row.action, row.issues])).toEqual([
      ["new", []],
      ["new", []],
      ["changed", []],
    ]);
    expect(rows.operations[0]).toMatchObject({ op: "addMasterData", id: "artikel" });
  });

  test("the guide lists the allowed values and is ignored by the import", () => {
    const guide = read(importTemplate(model, "main", { format: "xlsx", locale: "en" })).sheets[7];
    expect(guide?.name).toBe("Guide");
    const text = guide?.rows.map((row) => row.cells.join(" | ")) ?? [];
    expect(text[0]).toBe("Sheet | Column | Content and allowed values");
    expect(text).toContain(
      "Systems | Owner | The accountable department: einkauf (Einkauf), it (IT). The import creates a department that does not exist yet when you write its name (such as “Finance”).",
    );
    expect(text).toContain(
      "Systems | Sites | A list of sites: werk_a (Werk A), werk_b (Werk B). The import adds a site that does not exist yet to the company when you write its name (such as “North plant”).",
    );
    // The capability map's columns.
    expect(text.find((line) => line.startsWith("Capabilities | Parent"))).toBe(
      "Capabilities | Parent | The ID or name of the parent capability, from a row further up or from the catalog. Empty: top level. The import never moves an existing capability.",
    );
    expect(text.find((line) => line.startsWith("Interfaces | Trigger"))).toBe(
      "Interfaces | Trigger | event (Event-driven), manual (Manual), ondemand (On demand), schedule: … (Scheduled). Write a schedule as “schedule: <text>”, such as “schedule: nightly”.",
    );
    expect(text).toContain(
      "Master data | <system ID> | One column per system with L (leading, exactly one per row) or C (consumer). A row without a group after an object's named groups holds only the object's own consumers, attributes and properties. For transaction data, L marks the origin system. The import never changes an existing group's leading system or existing transaction data's origin.",
    );
    expect(text).toContain(
      "Master data | Leading system, Consumers | Instead of the system columns, the list form works too: “Leading system” names the leading system (for transaction data, the origin system), “Consumers” the consumers as a list, each by ID or name. Both forms make the same changes and can be mixed in one sheet.",
    );
    expect(text.find((line) => line.startsWith("Master data | Type"))).toBe(
      "Master data | Type | Empty or “master data”: the row describes master data. “transaction data”: the row describes transaction data (orders, deliveries, invoices); its L is the origin system where the records are created, and group, key, owner, maintained by, attributes and C stay empty. An existing row is matched by its ID or name, and the type then follows the element.",
    );
  });
});

describe("the CSV formula guard", () => {
  let model: CompanyModel;
  beforeAll(async () => {
    model = (await compile(TEMPLATE_WORKSPACE)).model;
  });

  test("an apostrophe before =, +, - and @ in the .csv; the import drops it, zero changes", () => {
    const texts = KINDS.map((content) => {
      const query = { format: "csv", content, locale: "de" } as const;
      const file = importTemplate(model, "main", query);
      expectZeroOperations(model, read(file), query);
      return strFromU8(file.data);
    });
    const [systems, interfaces, masterData] = texts;
    expect(systems).toContain(";'+49 Beispiel AG;");
    expect(systems).toContain(";'=SUMME(A1:A3) ist keine Formel;");
    expect(systems).toContain(";'@erp-support\r\n");
    expect(systems).toContain(";''=quoted;");
    // An Excel whose list separator is `,` starts a cell after a comma too: a later item of a
    // list is guarded as well, and a cell that holds a comma is quoted (update of 2026-12-08).
    expect(systems).toContain(';"kern, \'-kritisch";');
    expect(systems).toContain(';"werk_a, werk_b";');
    expect(interfaces).toContain(";'-> MES;'-24h\r\n");
    expect(masterData).toContain(";'=Import\r\n");
  });

  test("guardFormula and unguardFormula undo each other; cellValue drops the guard", () => {
    for (const text of [
      ...["=1+1", "+49", "-x", "@a", "'=x", "''+x", "'plain", "a=b", "", "-"],
      // Inside a cell: after a comma, a tab and a line break, past spaces and quotes.
      ...["kern, -kritisch", "a,'=b", "x\t+y", "one\n@two", 'a, "=b"', " =x", "a, 'b"],
    ]) {
      expect(unguardFormula(guardFormula(text, "csv")), text).toBe(text);
      expect(unguardFormula(guardFormula(text, "xlsx")), text).toBe(text);
    }
    expect(guardFormula("kern, -kritisch", "csv")).toBe("kern, '-kritisch");
    expect(guardFormula("kern, -kritisch", "xlsx")).toBe("kern, -kritisch");
    expect(cellValue("kern, '-kritisch")).toBe("kern, -kritisch");
    expect(guardFormula("=1+1", "csv")).toBe("'=1+1");
    expect(guardFormula("=1+1", "xlsx")).toBe("=1+1");
    expect(guardFormula("'=1", "xlsx")).toBe("''=1");
    expect(guardFormula("'plain", "csv")).toBe("'plain");
    expect(cellValue(" '=SUMME(A1) ")).toBe("=SUMME(A1)");
    expect(cellValue("'plain")).toBe("'plain");
  });

  test("Excel keeps the apostrophe of an opened .csv; the guarded cells of a workbook saved from it re-import unchanged", () => {
    const workbook = readImportFile(
      { name: "template-excel-from-csv.xlsx", data: importFixture("template-excel-from-csv.xlsx") },
      LIMITS,
    );
    const cells = workbook.sheets[0]?.rows[1]?.cells ?? [];
    expect([cells[3], cells[10], cells[12]]).toEqual([
      "'+49 Beispiel AG",
      "'=SUMME(A1:A3) ist keine Formel",
      "'@erp-support",
    ]);
    // Excel also turned the text 2028-12-31 into a date when it opened the CSV, which a workbook
    // stores as its serial number (the reader ignores styles, ADR-0032). `contract_end` is a
    // well-known date (spec §5), so the import reads the serial 47118 as that date; the
    // guarded cells change nothing either.
    expect(cells[11]).toBe("47118");
    expect(rowsOf(model, workbook).operations).toEqual([]);
  });
});

describe("Excel and LibreOffice open the .xlsx", () => {
  let model: CompanyModel;
  beforeAll(async () => {
    model = (await compile(TEMPLATE_WORKSPACE)).model;
  });

  test.each(["template-excel.xlsx", "template-libreoffice.xlsx"])(
    "%s: the template as the application saved it re-imports with zero changes",
    (name) => {
      // An older template: no "Genutzt von" column and no "Fähigkeiten" sheet, which an import
      // does not need.
      const workbook = readImportFile({ name, data: importFixture(name) }, LIMITS);
      expect(workbook.sheets.map((sheet) => sheet.name)).toEqual([
        "Systeme",
        "Schnittstellen",
        "Stammdaten",
        "Anleitung",
      ]);
      const rows = expectZeroOperations(model, workbook);
      expect(rows.rows.length).toBe(13);
    },
  );
});

describe("the .xlsx writer", () => {
  test("cell texts round-trip through the reader", () => {
    const texts = [
      "Ä & <b> \"x\" 'y'",
      "_x0041_ and _x005F_ stay literal",
      "line one\nline two",
      "carriage\rreturn",
      `bell${String.fromCharCode(7)}`,
      "  leading and trailing  ",
      "🧭 Kompass",
      `lone ${String.fromCharCode(0xd800)} surrogate`,
    ];
    const data = writeXlsx([
      { name: "Texte", rows: [["Kopf"], ...texts.map((t) => [t])], header: true },
    ]);
    const workbook = readImportFile({ name: "t.xlsx", data }, LIMITS);
    expect(workbook.sheets[0]?.rows.map((row) => row.cells[0])).toEqual(["Kopf", ...texts]);
  });

  test("inline strings, a bold and frozen header, no other styles, the same bytes each time", () => {
    const sheets = [
      { name: "Eins", rows: [["A", "", "C"], ["1"]], header: true },
      { name: "Zwei", rows: [["x"]], header: false },
    ];
    const data = writeXlsx(sheets);
    expect(writeXlsx(sheets)).toEqual(data);
    const parts = unzipSync(data);
    expect(Object.keys(parts).sort()).toEqual([
      "[Content_Types].xml",
      "_rels/.rels",
      "xl/_rels/workbook.xml.rels",
      "xl/styles.xml",
      "xl/workbook.xml",
      "xl/worksheets/sheet1.xml",
      "xl/worksheets/sheet2.xml",
    ]);
    const first = strFromU8(parts["xl/worksheets/sheet1.xml"] as Uint8Array);
    expect(first).toContain(
      '<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>',
    );
    expect(first).toContain(
      '<c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">A</t></is></c>',
    );
    expect(first).toContain('<c r="C1" s="1" t="inlineStr">');
    expect(first).not.toContain('r="B1"');
    expect(first).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">1</t></is></c>');
    expect(strFromU8(parts["xl/worksheets/sheet2.xml"] as Uint8Array)).not.toContain("pane");
    expect(strFromU8(parts["xl/styles.xml"] as Uint8Array)).toContain('<cellXfs count="2">');
  });

  test("refuses sheet names Excel refuses", () => {
    expect(() => writeXlsx([])).toThrow();
    for (const name of ["", "a".repeat(32), "a/b", "a[1]", "x:y"]) {
      expect(() => writeXlsx([{ name, rows: [], header: false }]), name).toThrow();
    }
    expect(() =>
      writeXlsx([
        { name: "Blatt", rows: [], header: false },
        { name: "BLATT", rows: [], header: false },
      ]),
    ).toThrow();
  });

  test("column names", () => {
    expect([0, 25, 26, 51, 701, 702, 16383].map(columnName)).toEqual([
      "A",
      "Z",
      "AA",
      "AZ",
      "ZZ",
      "AAA",
      "XFD",
    ]);
  });
});

describe("the .csv writer", () => {
  test("UTF-8 with a BOM, ;, CRLF, quotes where needed; the reader reads it back", () => {
    const rows = [
      ["ID", "Text"],
      ["a", 'mit ; und "Zitat"'],
      ["b", "zwei\nZeilen"],
      ["c", "Grüße"],
    ];
    const data = writeCsv(rows);
    expect([...data.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(strFromU8(data.slice(3))).toBe(
      'ID;Text\r\na;"mit ; und ""Zitat"""\r\nb;"zwei\nZeilen"\r\nc;Grüße\r\n',
    );
    const workbook = readImportFile({ name: "t.csv", data }, LIMITS);
    expect(workbook.sheets[0]?.rows.map((row) => row.cells)).toEqual(rows);
  });
});

describe("the template route", () => {
  const seeded = useSeededRepository([
    { ref: "main", parent: null, files: Object.fromEntries(TEMPLATE_WORKSPACE) },
  ]);
  const startServer = useTestServer({ warm: true, compiles: true });

  test(
    "Experts download the .xlsx and a .csv as attachments; other reading roles share the writer",
    async () => {
      const { repoPath, workspace } = seeded().shared;
      const server = await startServer({ config: { repoPath }, deps: { workspace } });
      const expert = await sessionFor(server, [{ role: "expert" }]);
      const get = (url: string, cookie = expert.cookie) =>
        server.app.inject({ method: "GET", url, headers: { cookie } });

      const xlsx = await get("/api/v1/refs/main/import/template?format=xlsx&locale=de");
      expect(xlsx.statusCode).toBe(200);
      expect(xlsx.headers["content-type"]).toBe(IMPORT_TEMPLATE_CONTENT_TYPES.xlsx);
      expect(xlsx.headers["content-disposition"]).toBe(
        'attachment; filename="c4visual-vorlage-main.xlsx"',
      );
      expect(xlsx.headers["cache-control"]).toBe("private, no-store");
      const workbook = readImportFile(
        { name: "vorlage.xlsx", data: new Uint8Array(xlsx.rawPayload) },
        LIMITS,
      );
      expect(workbook.sheets.map((sheet) => sheet.name)).toEqual([
        "Systeme",
        "Schnittstellen",
        "Stammdaten",
        "Fähigkeiten",
        "Kennzahlen",
        "Felder",
        "Tabellen",
        "Anleitung",
      ]);

      const csv = await get(
        "/api/v1/refs/main/import/template?format=csv&content=masterData&locale=en",
      );
      expect(csv.statusCode).toBe(200);
      expect(csv.headers["content-type"]).toBe(IMPORT_TEMPLATE_CONTENT_TYPES.csv);
      expect(csv.headers["content-disposition"]).toBe(
        'attachment; filename="c4visual-template-master-data-main.csv"',
      );
      const bytes = new Uint8Array(csv.rawPayload);
      expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
      expect(strFromU8(bytes.slice(3))).toMatch(/^ID;Master data;Group;Group ID;Key;Owner;/u);

      const noContent = await get("/api/v1/refs/main/import/template?format=csv&locale=de");
      expect([noContent.statusCode, noContent.json().code]).toEqual([400, "bad_request"]);
      const missing = await get(
        "/api/v1/refs/scenario%2Fnone/import/template?format=xlsx&locale=de",
      );
      expect([missing.statusCode, missing.json().code]).toEqual([404, "ref_not_found"]);
      for (const role of ["keyuser", "viewer"] as const) {
        const { cookie } = await sessionFor(server, [
          role === "keyuser" ? { role, department: "it" } : { role },
        ]);
        const exported = await get(
          "/api/v1/refs/main/import/template?format=xlsx&locale=de",
          cookie,
        );
        expect(exported.statusCode, role).toBe(200);
        expect(exported.rawPayload, role).toEqual(xlsx.rawPayload);
      }
    },
    UPLOAD_TIMEOUT,
  );
});
