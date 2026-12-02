import { MEASURE_DISPLAY_ONLY_COLUMNS, MEASURE_SHEET_COLUMNS } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import type { CompanyModel, EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  columnOf,
  DEFAULT_IMPORT_READ_LIMITS,
  detectKind,
  directionValue,
  type ImportRows,
  type ImportWorkbook,
  importRows,
  importTemplate,
  planImport,
  readImportFile,
  writeXlsx,
} from "../src/index";

// The Kennzahlenhandbuch (ADR-0032 update 2026-11-28): the `measures` sheet adds KPIs
// into the departments its rows name and fills their business fields, additively; its data-link
// columns are display-only; the template writes every KPI and re-imports with zero operations.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  category erp\n}\n'],
  [
    "departments/controlling/controlling.c4v",
    [
      'department controlling "Controlling" {',
      '  measure nettoumsatz "Nettoumsatz" {',
      '    description """',
      "      Fakturierter Nettowert",
      "      nach Gutschriften.",
      '      """',
      '    aliases "Umsatz", "Net sales"',
      '    unit "EUR"',
      "    direction up",
      '    target "+5 %"',
      '    caveat "Gutschriften mindern den Monat, in dem sie gebucht werden."',
      '    question "Wie hoch war der Nettoumsatz; und warum?"',
      "  }",
      "",
      '  measure liefertreue "Liefertreue"',
      "",
      '  report monatsbericht "Monatsbericht" {',
      "    system erp",
      "    measures nettoumsatz, liefertreue",
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    ['department vertrieb "Vertrieb" {', '  measure umsatz "Umsatz"', "}", ""].join("\n"),
  ],
]);

let base: Awaited<ReturnType<typeof compile>>;
beforeAll(async () => {
  base = await compile(FILES);
  expect(base.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
});

const SHEET = "Kennzahlen";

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
  return readImportFile({ name: "kennzahlen.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS);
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

/** The labels of the `measures` columns in a locale, by column id. */
function label(locale: (typeof locales)[number], column: string): string {
  return (getResources(locale, "ui").import.column.measures as Record<string, string>)[
    column
  ] as string;
}

const HEADER = ["ID", "Kennzahl", "Abteilung", "Definition", "Einheit", "Richtung", "Andere Namen"];

function issues(rows: ImportRows) {
  return rows.rows.flatMap((row) =>
    row.issues.map(({ code, sheet, row: number, column, params }) => ({
      code,
      sheet,
      row: number,
      column,
      params,
    })),
  );
}

describe("the columns", () => {
  test.each(locales)("%s: every header names its column; the row is the handbook", (locale) => {
    const headers = MEASURE_SHEET_COLUMNS.map((column) => label(locale, column));
    for (const [index, column] of MEASURE_SHEET_COLUMNS.entries()) {
      expect(columnOf("measures", headers[index] as string)).toEqual({ type: "field", column });
    }
    expect(detectKind(headers)).toBe("measures");
  });

  test("the DSL keywords name their columns; a property column is unknown on the handbook", () => {
    expect(columnOf("measures", "measure")).toEqual({ type: "field", column: "name" });
    expect(columnOf("measures", "caveat")).toEqual({ type: "field", column: "caveats" });
    expect(columnOf("measures", "question")).toEqual({ type: "field", column: "questions" });
    expect(columnOf("measures", "Eigenschaft: lifecycle")).toEqual({ type: "unknown" });
    // Without "Abteilung" a sheet of IDs, names and definitions stays a systems sheet.
    expect(detectKind(["ID", "Name", "Beschreibung"])).toBe("systems");
    expect(detectKind(["KPI", "Department", "Unit"])).toBe("measures");
    // A bare "Name" with a department column is no handbook: it needs "KPI" or "Kennzahl".
    expect(detectKind(["ID", "Name", "Department", "Description"])).toBe("systems");
    expect(detectKind(["Name", "Abteilung"])).toBe("systems");
  });

  test("a direction is up or down, or the value's de or en word", () => {
    expect(directionValue("up")).toBe("up");
    expect(directionValue("Höher ist besser")).toBe("up");
    expect(directionValue("lower is BETTER")).toBe("down");
    expect(directionValue("besser")).toBeUndefined();
  });
});

describe("the template", () => {
  test.each(locales)("%s: the .xlsx and the .csv re-import with zero operations", (locale) => {
    for (const query of [
      { format: "xlsx", locale },
      { format: "csv", content: "measures", locale },
    ] as const) {
      const file = importTemplate(base.model, "main", query);
      const book = readImportFile(
        { name: file.fileName, data: file.data },
        DEFAULT_IMPORT_READ_LIMITS,
      );
      const rows = importRows({
        model: base.model,
        workbook: book,
        content: query.format === "csv" ? "measures" : undefined,
        excluded: new Set(),
        failed: new Map(),
      });
      expect(rows.operations).toEqual([]);
      const measures = rows.rows.filter((row) => row.kind === "measures");
      expect(measures.map((row) => [row.element, row.action, row.infos])).toEqual([
        ["measure:nettoumsatz", "unchanged", []],
        ["measure:liefertreue", "unchanged", []],
        ["measure:umsatz", "unchanged", []],
      ]);
      // Each data-link column once, as display-only.
      const sheet = rows.sheets.find((entry) => entry.kind === "measures")?.name;
      expect(sheet).toBe(
        query.format === "csv"
          ? book.sheets[0]?.name
          : getResources(locale, "ui").import.sheet.measures,
      );
      expect(
        rows.infos.filter((info) => info.code === "display_only_column").map((info) => info),
      ).toEqual(
        MEASURE_DISPLAY_ONLY_COLUMNS.map((column) => ({
          code: "display_only_column",
          sheet,
          column: label(locale, column),
          params: {},
        })),
      );
    }
  });

  test("the cells: department ID, the direction's word, list cells, the reports, no data yet", () => {
    const file = importTemplate(base.model, "main", { format: "xlsx", locale: "de" });
    const book = readImportFile(
      { name: file.fileName, data: file.data },
      DEFAULT_IMPORT_READ_LIMITS,
    );
    const sheet = book.sheets.find((entry) => entry.name === SHEET);
    expect(sheet?.rows.map((row) => row.cells)).toEqual([
      MEASURE_SHEET_COLUMNS.map((column) => label("de", column)),
      [
        "nettoumsatz",
        "Nettoumsatz",
        "controlling",
        "Fakturierter Nettowert\nnach Gutschriften.",
        "EUR",
        "Höher ist besser",
        "+5 %",
        "Umsatz, Net sales",
        '"Gutschriften mindern den Monat, in dem sie gebucht werden."',
        '"Wie hoch war der Nettoumsatz; und warum?"',
        "",
        "",
        "",
        "",
        "",
        "",
        "",
        "monatsbericht",
        "ohne Daten",
      ],
      [
        "liefertreue",
        "Liefertreue",
        "controlling",
        ...Array(14).fill(""),
        "monatsbericht",
        "ohne Daten",
      ],
      ["umsatz", "Umsatz", "vertrieb", ...Array(15).fill(""), "ohne Daten"],
    ]);
    // The guide lists each column; the data links say they are display-only.
    const guide = book.sheets.at(-1)?.rows.map((row) => row.cells) ?? [];
    const ui = getResources("de", "ui");
    const handbook = guide.filter((cells) => cells[0] === SHEET);
    expect(handbook.map((cells) => cells[1])).toEqual(
      MEASURE_SHEET_COLUMNS.map((column) => label("de", column)),
    );
    expect(handbook.find((cells) => cells[1] === "Richtung")?.[2]).toContain(
      "up (Höher ist besser), down (Niedriger ist besser)",
    );
    expect(handbook.find((cells) => cells[1] === "Formel")?.[2]).toContain(
      ui.import.template.guide.displayOnly,
    );
    expect(handbook.find((cells) => cells[1] === "Einheit")?.[2]).not.toContain(
      ui.import.template.guide.displayOnly,
    );
  });

  test("a KPI on data shows its data links and „verknüpft“; it re-imports with nothing to do", async () => {
    const linked = await compile(
      new Map([
        ...FILES,
        [
          "catalog/data.c4v",
          [
            'transactionData lagerbestand "Lagerbestand" {',
            "  snapshot periodic",
            '  field stichtag "Stichtag" { key  type date }',
            '  field wert "Bestandswert" { type amount }',
            "}",
            "",
          ].join("\n"),
        ],
        [
          "departments/vertrieb/vertrieb.c4v",
          [
            'department vertrieb "Vertrieb" {',
            '  measure umsatz "Umsatz"',
            '  measure bestand "Bestand" {',
            "    from lagerbestand.wert",
            "    aggregation sum",
            "    overTime last",
            "  }",
            "}",
            "",
          ].join("\n"),
        ],
      ]),
    );
    const file = importTemplate(linked.model, "main", { format: "xlsx", locale: "de" });
    const book = readImportFile(
      { name: file.fileName, data: file.data },
      DEFAULT_IMPORT_READ_LIMITS,
    );
    const sheet = book.sheets.find((entry) => entry.name === SHEET);
    const bestand = sheet?.rows.map((row) => row.cells).find((cells) => cells[0] === "bestand");
    // from, aggregation, time (the compiled default: the snapshot's only date field), overTime;
    // by, where and formula are not in the language yet; no report; linked.
    expect(bestand?.slice(10)).toEqual([
      "lagerbestand.wert",
      "sum",
      "lagerbestand.stichtag",
      "last",
      "",
      "",
      "",
      "",
      "verknüpft",
    ]);
    expect(rowsOf(linked.model, book).operations).toEqual([]);
  });
});

describe("a filled sheet", () => {
  test("adds KPIs into the departments it names and fills an existing KPI's cells", async () => {
    const book = workbook({
      [SHEET]: [
        [...HEADER, "Hinweise", "Formel", "Berichte", "Daten"],
        // New, its department by ID; the data-link cells hold anything and are never read.
        [
          "",
          "Auftragseingang",
          "vertrieb",
          "Wert der neuen Aufträge.",
          "EUR",
          "höher ist besser",
          "Order intake",
          "",
          "umsatz / 2",
          "irgendwas",
          "verknüpft",
        ],
        // New with its ID, the department by its name.
        ["deckungsbeitrag", "Deckungsbeitrag", "Controlling", "", "%", "", "", "", "", "", ""],
        // Existing by name within its department: a new unit, an alias added to the list.
        ["", "Umsatz", "Vertrieb", "", "EUR", "Lower is better", "Erlöse", "", "", "", ""],
        // Existing by ID: equal cells plan nothing, a new caveat joins the list.
        [
          "nettoumsatz",
          "Nettoumsatz",
          "controlling",
          "",
          "EUR",
          "up",
          "Net sales; Umsatz",
          "Ohne Intercompany",
          "",
          "",
          "",
        ],
      ],
    });
    const { rows, applied } = await plan(book);
    expect(issues(rows)).toEqual([]);
    expect(rows.operations).toEqual([
      {
        op: "addMeasure",
        department: "org:vertrieb",
        name: "Auftragseingang",
        id: "auftragseingang",
        description: "Wert der neuen Aufträge.",
        unit: "EUR",
        direction: "up",
        aliases: ["Order intake"],
      },
      {
        op: "addMeasure",
        department: "org:controlling",
        name: "Deckungsbeitrag",
        id: "deckungsbeitrag",
        unit: "%",
      },
      { op: "setMeasureField", measure: "measure:umsatz", unit: "EUR" },
      { op: "setMeasureField", measure: "measure:umsatz", direction: "down" },
      { op: "setMeasureField", measure: "measure:umsatz", aliases: ["Erlöse"] },
      {
        op: "setMeasureField",
        measure: "measure:nettoumsatz",
        caveats: [
          "Gutschriften mindern den Monat, in dem sie gebucht werden.",
          "Ohne Intercompany",
        ],
      },
    ] satisfies EditOperation[]);
    expect(rows.rows.map((row) => [row.element, row.action])).toEqual([
      ["measure:auftragseingang", "new"],
      ["measure:deckungsbeitrag", "new"],
      ["measure:umsatz", "changed"],
      ["measure:nettoumsatz", "changed"],
    ]);
    // The data-link columns are listed as display-only, once each.
    expect(
      rows.infos.filter((info) => info.code === "display_only_column").map((info) => info.column),
    ).toEqual(["Formel", "Berichte", "Daten"]);
    // Into the departments' own files, nowhere else.
    expect([...applied.files.keys()].sort()).toEqual([
      "departments/controlling/controlling.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
    const { elements } = applied.result.model;
    expect(elements["measure:auftragseingang"]).toMatchObject({
      department: "org:vertrieb",
      unit: "EUR",
      direction: "up",
      aliases: ["Order intake"],
    });
    expect(elements["measure:umsatz"]).toMatchObject({ unit: "EUR", direction: "down" });
    expect(applied.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  test("the import re-planned on its own result plans nothing", async () => {
    const book = workbook({
      [SHEET]: [
        HEADER,
        ["", "Auftragseingang", "vertrieb", "Wert der neuen Aufträge.", "EUR", "up", "AE"],
      ],
    });
    const { applied } = await plan(book);
    const again = rowsOf(applied.result.model, book);
    expect(again.operations).toEqual([]);
    expect(again.rows.map((row) => row.action)).toEqual(["unchanged"]);
  });

  test("a department the systems sheet of the same file creates takes its KPIs", async () => {
    const book = workbook({
      Systeme: [
        ["Name", "Kategorie", "Verantwortlich"],
        ["DATEV", "other", "Finanzen"],
      ],
      [SHEET]: [HEADER, ["", "Liquidität", "Finanzen", "", "EUR", "", ""]],
    });
    const { rows, applied } = await plan(book);
    expect(issues(rows)).toEqual([]);
    expect(rows.operations.at(-1)).toEqual({
      op: "addMeasure",
      department: "org:finanzen",
      name: "Liquidität",
      id: "liquiditaet",
      unit: "EUR",
    });
    expect(applied.result.model.elements["measure:liquiditaet"]).toMatchObject({
      department: "org:finanzen",
    });
    expect(applied.result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });

  test("an unknown department is a row issue naming sheet, row and column; nothing is created", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        [SHEET]: [
          ["KPI", "Department", "Unit"],
          ["Order intake", "Sales Ops", "EUR"],
          ["Backlog", "", "EUR"],
        ],
      }),
    );
    expect(issues(rows)).toEqual([
      {
        code: "unknown_reference",
        sheet: SHEET,
        row: 2,
        column: "Department",
        params: { value: "Sales Ops", kind: "department" },
      },
      { code: "missing_required", sheet: SHEET, row: 3, column: "Department", params: {} },
    ]);
    expect(rows.operations).toEqual([]);
  });

  test("never moves a KPI, never renames one, matches names within the department only", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        [SHEET]: [
          HEADER,
          // nettoumsatz belongs to Controlling.
          ["nettoumsatz", "Nettoumsatz", "vertrieb", "", "", "", ""],
          // Another name for an existing ID: the name stays, the other cells plan.
          ["liefertreue", "Termintreue", "controlling", "", "%", "", ""],
          // "Umsatz" is Vertrieb's; in Controlling it is a new KPI (C4V-KPI-008's case).
          ["", "Umsatz", "controlling", "", "", "", ""],
          // A second row of a KPI, and a direction that is no direction.
          ["", "Liefertreue", "controlling", "", "", "", ""],
          ["", "Marge", "controlling", "", "", "seitwärts", ""],
        ],
      }),
    );
    expect(issues(rows)).toEqual([
      {
        code: "department_changed",
        sheet: SHEET,
        row: 2,
        column: "Abteilung",
        params: {
          element: "measure:nettoumsatz",
          current: "org:controlling",
          value: "org:vertrieb",
        },
      },
      {
        code: "duplicate_row",
        sheet: SHEET,
        row: 5,
        column: "Kennzahl",
        params: { other: 3, element: "measure:liefertreue" },
      },
      {
        code: "invalid_value",
        sheet: SHEET,
        row: 6,
        column: "Richtung",
        params: { value: "seitwärts" },
      },
    ]);
    expect(rows.rows[1]?.infos).toEqual([
      {
        code: "name_kept",
        sheet: SHEET,
        row: 3,
        column: "Kennzahl",
        params: { element: "measure:liefertreue", current: "Liefertreue" },
      },
    ]);
    expect(rows.operations).toEqual([
      { op: "setMeasureField", measure: "measure:liefertreue", unit: "%" },
      // A new id beside the other department's `umsatz`: ids are global.
      { op: "addMeasure", department: "org:controlling", name: "Umsatz", id: "umsatz_2" },
    ] satisfies EditOperation[]);
  });

  test("a new ID with a name of the department's KPI is new, with a same_name note", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        [SHEET]: [HEADER, ["nettoumsatz_neu", "Nettoumsatz", "controlling", "", "", "", ""]],
      }),
    );
    expect(issues(rows)).toEqual([]);
    expect(rows.rows[0]?.infos).toContainEqual({
      code: "same_name",
      sheet: SHEET,
      row: 2,
      column: "Kennzahl",
      params: { element: "measure:nettoumsatz" },
    });
    expect(rows.operations).toEqual([
      {
        op: "addMeasure",
        department: "org:controlling",
        name: "Nettoumsatz",
        id: "nettoumsatz_neu",
      },
    ] satisfies EditOperation[]);
  });

  test("a department's import of local tools ignores the handbook: an Expert imports it", () => {
    const book = workbook({
      Systeme: [["Name"], ["Schichtplan"]],
      [SHEET]: [HEADER, ["", "Auftragseingang", "vertrieb", "", "", "", ""]],
    });
    const rows = rowsOf(base.model, book, "org:vertrieb");
    expect(rows.sheets.map((sheet) => sheet.kind)).toEqual(["systems"]);
    expect(rows.infos).toContainEqual({
      code: "ignored_sheet",
      sheet: SHEET,
      params: { reason: "experts_only" },
    });
  });
});
