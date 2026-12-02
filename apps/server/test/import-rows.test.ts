import {
  IGNORED_SHEET_REASONS,
  IMPORT_INFO_CODES,
  IMPORT_ISSUE_CODES,
  IMPORT_SHEET_KINDS,
  type ImportRowPreview,
} from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { getResources, locales } from "@c4visual/i18n";
import {
  columnOf,
  detectKind,
  type FailedRow,
  type ImportSheet,
  type ImportWorkbook,
  importRows,
  readColumns,
  rowId,
} from "@c4visual/import";
import { type CompanyModel, clearsCatalogValue } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Rows → operations (ADR-0032) on a small catalog, without git: header aliases, matching by
// ID then normalized name, the additive semantics, the row issues and the Stammdaten matrix.

const FILES = new Map([
  ["c4visual.json", WORKSPACE_CONFIG],
  [
    "catalog/organization.c4v",
    'company muster "Muster GmbH" {\n  site werk_a "Werk A" {}\n  site werk_b "Werk B" {}\n}\nactor kunde "Kunde" {}\n',
  ],
  [
    "catalog/systems.c4v",
    [
      'system erp "ERP" {',
      "  category erp",
      '  vendor "Alt AG"',
      "  owner it",
      "  sites werk_a",
      '  tags "kern"',
      "  properties {",
      '    lifecycle "active"',
      "  }",
      "}",
      'system mes "MES" {',
      "  category mes",
      "}",
      'system dms "Ablage" {',
      "  category dms",
      "}",
      'system dms2 "Ablage" {',
      "  category dms",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "catalog/masterdata.c4v",
    [
      'masterData material "Materialstamm" {',
      "  owner it",
      '  group dispo "Dispositionsdaten" {',
      "    leading erp",
      "    maintainedBy it",
      "    consumers mes",
      '    attributes "Losgröße"',
      "  }",
      "}",
      'masterData kunde "Kundenstamm" {',
      "  leading erp",
      "}",
      'transactionData auftrag "Kundenauftrag" {',
      "  origin erp",
      "}",
      'transactionData lieferung "Lieferung" {}',
      "",
    ].join("\n"),
  ],
  [
    "catalog/interfaces.c4v",
    'interface erp_mes erp -> mes "Fertigungsaufträge" {\n  protocol rest\n  carries material\n}\n',
  ],
  ["departments/it/it.c4v", 'department it "IT" {}\n'],
  [
    "departments/einkauf/einkauf.c4v",
    'department einkauf "Einkauf" {\n  local system tabelle "Lieferantenliste" {\n    category spreadsheet\n  }\n}\n',
  ],
]);

let model: CompanyModel;
beforeAll(async () => {
  model = (await compile(FILES)).model;
});

/** A sheet from rows of cell texts, numbered from 1 (the header). */
function sheet(name: string, rows: readonly (readonly string[])[]): ImportSheet {
  return {
    name,
    rows: rows.map((cells, index) => ({ number: index + 1, cells: [...cells] })),
    overLimit: false,
  };
}

function workbook(...sheets: ImportSheet[]): ImportWorkbook {
  return { format: "xlsx", sheets, hiddenSheets: [] };
}

function read(
  book: ImportWorkbook,
  options: { excluded?: string[]; failed?: Map<string, FailedRow> } = {},
) {
  return importRows({
    model,
    workbook: book,
    excluded: new Set(options.excluded ?? []),
    failed: options.failed ?? new Map(),
  });
}

/** The rows as [row, action, element] for readable expectations. */
function actions(rows: readonly ImportRowPreview[]) {
  return rows.map((row) => [row.row, row.action, row.element]);
}

function issuesOf(rows: readonly ImportRowPreview[]) {
  return rows.flatMap((row) =>
    row.issues.map((issue) => [issue.sheet, issue.row, issue.column, issue.code, issue.params]),
  );
}

describe("headers", () => {
  test("de and en labels and DSL keywords name a column, case- and space-insensitive", () => {
    expect(columnOf("systems", " HERSTELLER ")).toEqual({ type: "field", column: "vendor" });
    expect(columnOf("systems", "vendor")).toEqual({ type: "field", column: "vendor" });
    expect(columnOf("systems", "Vendor")).toEqual({ type: "field", column: "vendor" });
    expect(columnOf("interfaces", "Auslöser")).toEqual({ type: "field", column: "trigger" });
    expect(columnOf("masterData", "Maintained by")).toEqual({
      type: "field",
      column: "maintainedBy",
    });
    expect(columnOf("masterData", "maintainedby")).toEqual({
      type: "field",
      column: "maintainedBy",
    });
    expect(columnOf("systems", "Eigenschaft: lifecycle")).toEqual({
      type: "property",
      key: "lifecycle",
    });
    expect(columnOf("systems", "Property:contract_end")).toEqual({
      type: "property",
      key: "contract_end",
    });
    expect(columnOf("systems", "Bemerkung")).toEqual({ type: "unknown" });
  });

  test("a sheet's kind comes from its headers, not its name", () => {
    expect(detectKind(["ID", "Name", "Kategorie", "Hersteller"])).toBe("systems");
    expect(detectKind(["Name", "Quelle", "Ziel", "Protokoll"])).toBe("interfaces");
    expect(detectKind(["Stammdaten", "Gruppe", "ERP", "MES", "Pflege"])).toBe("masterData");
    expect(detectKind(["Stammdaten", "Führendes System", "Konsumenten"])).toBe("masterData");
    expect(detectKind(["Master data", "Leading system", "Consumers"])).toBe("masterData");
    expect(detectKind(["Schritt", "Hinweis"])).toBeUndefined();
  });

  test("every column, issue and note has its text in de and en", () => {
    for (const locale of locales) {
      const texts = getResources(locale, "ui").import;
      for (const kind of IMPORT_SHEET_KINDS) {
        const labels = texts.column[kind] as Record<string, string>;
        expect(Object.keys(labels).sort(), `${locale}:${kind}`).toEqual(
          [...readColumns(kind)].sort(),
        );
        expect(texts.sheet[kind], `${locale}:${kind}`).toBeTruthy();
      }
      const issues = texts.issue as Record<string, string>;
      // Each code, and the variants a param picks (a capability at the top level; an
      // unknown department or site, which the systems sheet would create).
      expect(Object.keys(issues).sort(), locale).toEqual(
        [
          ...IMPORT_ISSUE_CODES,
          "parent_changed_top",
          "unknown_reference_department",
          "unknown_reference_noCompany",
          "unknown_reference_site",
        ].sort(),
      );
      const infos = texts.info as Record<string, string>;
      for (const code of IMPORT_INFO_CODES) expect(infos[code], `${locale}:${code}`).toBeTruthy();
      for (const reason of IGNORED_SHEET_REASONS) {
        expect(infos[`ignored_sheet_${reason}`], `${locale}:${reason}`).toBeTruthy();
      }
    }
  });

  test("other sheets are listed as ignored; a file without content is no_known_headers", () => {
    const anleitung = sheet("Anleitung", [
      ["Schritt", "Hinweis"],
      ["1", "Ausfüllen"],
    ]);
    const systems = sheet("Systeme", [["Name"], ["PLM"]]);
    const second = sheet("Systeme (2)", [["Name"], ["CAD"]]);
    const result = read({
      format: "xlsx",
      sheets: [anleitung, systems, second],
      hiddenSheets: ["Listen"],
    });
    expect(result.sheets).toEqual([{ name: "Systeme", kind: "systems", rows: 1 }]);
    expect(result.infos).toEqual([
      { code: "ignored_sheet", sheet: "Anleitung", params: { reason: "no_known_headers" } },
      {
        code: "ignored_sheet",
        sheet: "Systeme (2)",
        params: { reason: "duplicate_kind", kind: "systems" },
      },
      { code: "ignored_sheet", sheet: "Listen", params: { reason: "hidden" } },
    ]);
    expect(() => read(workbook(anleitung))).toThrow(
      expect.objectContaining({ code: "invalid_import", details: { reason: "no_known_headers" } }),
    );
  });

  test("a content sheet over the row limit is refused, another one is ignored", () => {
    const big = { ...sheet("Systeme", [["Name"], ["PLM"]]), overLimit: true };
    expect(() => read(workbook(big))).toThrow(
      expect.objectContaining({
        details: { reason: "too_many_rows", sheet: "Systeme", maxRows: 1000 },
      }),
    );
    const notes = { ...sheet("Notizen", [["Text"], ["…"]]), overLimit: true };
    expect(read(workbook(notes, sheet("Systeme", [["Name"], ["PLM"]]))).infos).toEqual([
      { code: "ignored_sheet", sheet: "Notizen", params: { reason: "no_known_headers" } },
    ]);
  });

  test("a CSV's chosen content needs one of its columns", () => {
    const csv = (cells: string[]): ImportWorkbook => ({
      format: "csv",
      sheets: [sheet("liste", [cells, ["x"]])],
      delimiter: ";",
      encoding: "utf-8",
    });
    expect(
      importRows({
        model,
        workbook: csv(["Name"]),
        content: "interfaces",
        excluded: new Set(),
        failed: new Map(),
      }).sheets,
    ).toEqual([{ name: "liste", kind: "interfaces", rows: 1 }]);
    expect(() =>
      importRows({
        model,
        workbook: csv(["Spalte"]),
        content: "systems",
        excluded: new Set(),
        failed: new Map(),
      }),
    ).toThrow(expect.objectContaining({ details: { reason: "no_known_headers", sheet: "liste" } }));
  });

  test("unknown columns are a note; property columns set properties", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name", "Bemerkung", "Eigenschaft: lifecycle"],
          ["erp", "", "x", "phase_out"],
        ]),
      ),
    );
    expect(result.infos).toEqual([
      { code: "unknown_column", sheet: "Systeme", column: "Bemerkung", params: {} },
    ]);
    expect(result.operations).toEqual([
      { op: "setProperty", element: "element:erp", key: "lifecycle", value: "phase_out" },
    ]);
    expect(result.rows[0]?.changes).toEqual([
      {
        field: "property:lifecycle",
        column: "Eigenschaft: lifecycle",
        old: "active",
        new: "phase_out",
      },
    ]);
  });
});

describe("matching and the additive semantics", () => {
  test("by ID, then by normalized name among catalog elements; unknown ones are new", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name", "Hersteller"],
          ["erp", "", "Neu AG"],
          ["", "  mes ", "Beispiel GmbH"],
          ["plm", "PLM", ""],
          ["", "CAD-System (3D)", ""],
        ]),
      ),
    );
    expect(actions(result.rows)).toEqual([
      [2, "changed", "element:erp"],
      [3, "changed", "element:mes"],
      [4, "new", "element:plm"],
      [5, "new", "element:cad_system_3d"],
    ]);
    expect(result.operations).toEqual([
      { op: "setElementField", element: "element:erp", vendor: "Neu AG" },
      { op: "setElementField", element: "element:mes", vendor: "Beispiel GmbH" },
      { op: "addSystem", name: "PLM", id: "plm" },
      { op: "addSystem", name: "CAD-System (3D)", id: "cad_system_3d" },
    ]);
    expect(result.rows[0]?.changes).toEqual([
      { field: "vendor", column: "Hersteller", old: "Alt AG", new: "Neu AG" },
    ]);
  });

  test("an empty cell leaves a value, a list cell only adds, a row equal to the model plans nothing", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name", "Kategorie", "Hersteller", "Werke", "Tags"],
          ["erp", "ERP", "ERP", "", "Werk B", "kern; cloud"],
          ["mes", "MES", "mes", "", "", ""],
        ]),
      ),
    );
    expect(actions(result.rows)).toEqual([
      [2, "changed", "element:erp"],
      [3, "unchanged", "element:mes"],
    ]);
    expect(result.operations).toEqual([
      { op: "setElementField", element: "element:erp", sites: ["org:werk_a", "org:werk_b"] },
      { op: "setElementField", element: "element:erp", tags: ["kern", "cloud"] },
    ]);
    // ADR-0032: the import never clears a value, though setElementField and setProperty can;
    // its safety net refuses an operation that would.
    expect(result.operations.filter(clearsCatalogValue)).toEqual([]);
  });

  test("a name changes the display name only with an ID; the key never changes", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name"],
          ["erp", "SAP S/4"],
        ]),
      ),
    );
    expect(result.operations).toEqual([
      { op: "setElementField", element: "element:erp", name: "SAP S/4" },
    ]);
  });

  test("wrong_kind, ambiguous_name, duplicate_row and the notes on local and same names", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name"],
          ["kunde", "Kunde"],
          ["", "Kunde"],
          ["", "Ablage"],
          ["", "ERP"],
          ["erp", ""],
          ["", "Lieferantenliste"],
          ["mes2", "MES"],
        ]),
      ),
    );
    expect(actions(result.rows)).toEqual([
      [2, "skipped", undefined],
      [3, "skipped", undefined],
      [4, "skipped", undefined],
      [5, "unchanged", "element:erp"],
      [6, "skipped", undefined],
      [7, "new", "element:lieferantenliste"],
      [8, "new", "element:mes2"],
    ]);
    expect(issuesOf(result.rows)).toEqual([
      ["Systeme", 2, "ID", "wrong_kind", { value: "kunde", element: "element:kunde" }],
      ["Systeme", 3, "Name", "wrong_kind", { value: "Kunde", element: "element:kunde" }],
      [
        "Systeme",
        4,
        "Name",
        "ambiguous_name",
        { value: "Ablage", elements: ["element:dms", "element:dms2"] },
      ],
      ["Systeme", 6, "ID", "duplicate_row", { other: 5, element: "element:erp" }],
    ]);
    expect(result.rows[5]?.infos).toEqual([
      {
        code: "local_name",
        sheet: "Systeme",
        row: 7,
        column: "Name",
        params: { element: "element:einkauf.tabelle" },
      },
    ]);
    expect(result.rows[6]?.infos).toEqual([
      {
        code: "same_name",
        sheet: "Systeme",
        row: 8,
        column: "Name",
        params: { element: "element:mes" },
      },
    ]);
  });

  test("each row issue names sheet, row and column", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name", "Ebene", "Extern", "Verantwortlich"],
          ["", ""],
          ["9erp", "X"],
          ["", "Y", "7"],
          ["", "Z", "", "vielleicht"],
          // An unknown ID names no department, and none is created from it.
          ["", "W", "", "", "vertrieb"],
          ["", "x".repeat(201)],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      ["Systeme", 2, "Name", "missing_required", {}],
      ["Systeme", 3, "ID", "invalid_id", { value: "9erp" }],
      ["Systeme", 4, "Ebene", "invalid_value", { value: "7" }],
      ["Systeme", 5, "Extern", "invalid_value", { value: "vielleicht" }],
      [
        "Systeme",
        6,
        "Verantwortlich",
        "unknown_reference",
        { value: "vertrieb", kind: "department" },
      ],
      ["Systeme", 7, "Name", "too_long", { max: 200 }],
    ]);
    expect(result.operations).toEqual([]);
  });

  test("a missing required column is missing_required on every row, named by its label", () => {
    const result = read(
      workbook(
        sheet("Schnittstellen", [
          ["Name", "Quelle", "Ziel"],
          ["A", "ERP", "MES"],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([]);
    const english = read(
      workbook(
        sheet("Interfaces", [
          ["Name", "Source", "Target", "Protocol"],
          ["A", "ERP", ""],
        ]),
      ),
    );
    expect(issuesOf(english.rows)).toEqual([["Interfaces", 2, "Target", "missing_required", {}]]);
  });
});

describe("references across the file's sheets", () => {
  test("interfaces resolve systems and Stammdaten of earlier sheets; a skipped row is unknown", () => {
    const result = read(
      workbook(
        sheet("Schnittstellen", [
          ["Name", "Quelle", "Ziel", "Protokoll", "Daten", "Auslöser"],
          ["PLM an ERP", "PLM", "erp", "REST", "Stückliste", "schedule: alle 15 Minuten"],
          ["CAD an PLM", "CAD", "PLM", "", "", "Bei Bedarf"],
        ]),
        sheet("Systeme", [
          ["ID", "Name"],
          ["plm", "PLM"],
          ["", "CAD"],
        ]),
        sheet("Stammdaten", [
          ["Stammdaten", "ID", "PLM", "ERP"],
          ["Stückliste", "stueckliste", "L", "C"],
        ]),
      ),
      { excluded: [rowId("Systeme", 3)] },
    );
    expect(result.sheets.map((entry) => entry.kind)).toEqual([
      "systems",
      "masterData",
      "interfaces",
    ]);
    expect(actions(result.rows)).toEqual([
      [2, "new", "element:plm"],
      [3, "skipped", "element:cad"],
      [2, "new", "data:stueckliste"],
      [2, "new", "interface:plm_an_erp"],
      [3, "skipped", undefined],
    ]);
    expect(result.rows[1]?.excluded).toBe(true);
    expect(issuesOf(result.rows)).toEqual([
      ["Schnittstellen", 3, "Quelle", "unknown_reference", { value: "CAD" }],
    ]);
    expect(result.operations).toEqual([
      { op: "addSystem", name: "PLM", id: "plm" },
      { op: "addMasterData", name: "Stückliste", id: "stueckliste" },
      {
        op: "addMasterDataGroup",
        object: "data:stueckliste",
        leading: "element:plm",
        consumers: ["element:erp"],
      },
      {
        op: "addInterface",
        name: "PLM an ERP",
        id: "plm_an_erp",
        source: "element:plm",
        target: "element:erp",
        protocol: "rest",
        trigger: { kind: "schedule", schedule: "alle 15 Minuten" },
        carries: ["data:stueckliste"],
      },
    ]);
    expect(result.rowOfOperation).toEqual([
      rowId("Systeme", 2),
      rowId("Stammdaten", 2),
      rowId("Stammdaten", 2),
      rowId("Schnittstellen", 2),
    ]);
  });

  test("an existing interface keeps its endpoints; carries only adds", () => {
    const result = read(
      workbook(
        sheet("Schnittstellen", [
          ["ID", "Name", "Quelle", "Ziel", "Daten"],
          ["erp_mes", "", "ERP", "MES", "Kundenstamm"],
          ["erp_mes", "", "MES", "ERP", ""],
        ]),
      ),
    );
    expect(result.operations).toEqual([
      {
        op: "setElementField",
        element: "interface:erp_mes",
        carries: ["data:material", "data:kunde"],
      },
    ]);
    const moved = read(
      workbook(
        sheet("Schnittstellen", [
          ["ID", "Name", "Quelle", "Ziel"],
          ["erp_mes", "", "MES", "ERP"],
        ]),
      ),
    );
    expect(issuesOf(moved.rows)).toEqual([
      [
        "Schnittstellen",
        2,
        "Quelle",
        "endpoint_changed",
        { element: "interface:erp_mes", current: "element:erp", value: "element:mes" },
      ],
      [
        "Schnittstellen",
        2,
        "Ziel",
        "endpoint_changed",
        { element: "interface:erp_mes", current: "element:mes", value: "element:erp" },
      ],
    ]);
  });
});

describe("the Stammdaten matrix", () => {
  test("an existing group gains its new consumers and departments; its leader stays", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "ERP", "MES", "Ablage", "Pflege"],
          ["Materialstamm", "Dispositionsdaten", "L", "C", "", "IT, Einkauf"],
          ["Kundenstamm", "", "führend", "K", "", ""],
          // Next to named groups: the object's own consumers (spec §8).
          ["Materialstamm", "", "", "C", "", ""],
        ]),
      ),
    );
    // "Ablage" names two systems, but its column is empty: an unknown column only.
    expect(actions(result.rows)).toEqual([
      [2, "changed", "data:material.dispo"],
      [3, "changed", "data:kunde"],
      [4, "changed", "data:material"],
    ]);
    expect(result.operations).toEqual([
      {
        op: "setMaintainedBy",
        group: "data:material.dispo",
        department: "org:einkauf",
        maintains: true,
      },
      { op: "setElementField", element: "data:kunde", consumers: ["element:mes"] },
      { op: "setElementField", element: "data:material", consumers: ["element:mes"] },
    ]);
  });

  test("leading_changed, leading_count, mixed_groups and bad markers skip the row", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "ERP", "MES", "Kasse"],
          ["Materialstamm", "Dispositionsdaten", "C", "L"],
          ["Materialstamm", "Konstruktion", "L", "L"],
          ["Materialstamm", "Lager", "", "C"],
          ["Materialstamm", "", "L"],
          ["Kundenstamm", "Kontakt", "L"],
          ["Lieferant", "", "L", "X"],
          ["Lieferant", "", "", "", "C"],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      [
        "Stammdaten",
        2,
        "MES",
        "leading_changed",
        { element: "data:material.dispo", current: "element:erp", value: "element:mes" },
      ],
      ["Stammdaten", 3, "MES", "leading_count", { count: 2 }],
      ["Stammdaten", 4, "MES", "leading_count", { count: 0 }],
      ["Stammdaten", 5, "Stammdaten", "mixed_groups", { element: "data:material" }],
      ["Stammdaten", 6, "Gruppe", "mixed_groups", { element: "data:kunde" }],
      ["Stammdaten", 7, "MES", "invalid_value", { value: "X" }],
      ["Stammdaten", 8, "Kasse", "unknown_reference", { value: "Kasse" }],
    ]);
  });

  test("a new object with named groups: one addMasterData, then each group", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "Schlüssel", "ERP", "MES", "Pflege"],
          ["Arbeitsplan", "Kopf", "Plannummer", "L", "C", "IT"],
          ["Arbeitsplan", "Vorgänge", "Plannummer", "C", "L", ""],
          ["Arbeitsplan", "Kopf", "", "L", "", ""],
          ["Arbeitsplan", "Prüfung", "Andere", "L", "", ""],
        ]),
      ),
    );
    expect(actions(result.rows)).toEqual([
      [2, "new", "data:arbeitsplan.kopf"],
      [3, "new", "data:arbeitsplan.vorgaenge"],
      [4, "skipped", undefined],
      [5, "skipped", undefined],
    ]);
    expect(issuesOf(result.rows)).toEqual([
      [
        "Stammdaten",
        4,
        "Stammdaten",
        "duplicate_row",
        { other: 2, element: "data:arbeitsplan.kopf" },
      ],
      ["Stammdaten", 5, "Schlüssel", "invalid_value", { value: "Andere", other: 2 }],
    ]);
    expect(result.operations).toEqual([
      { op: "addMasterData", name: "Arbeitsplan", id: "arbeitsplan", key: "Plannummer" },
      {
        op: "addMasterDataGroup",
        object: "data:arbeitsplan",
        id: "kopf",
        name: "Kopf",
        leading: "element:erp",
        consumers: ["element:mes"],
        maintainedBy: ["org:it"],
      },
      {
        op: "addMasterDataGroup",
        object: "data:arbeitsplan",
        id: "vorgaenge",
        name: "Vorgänge",
        leading: "element:mes",
        consumers: ["element:erp"],
      },
    ]);
  });

  test("attributes: a new group gets its list, an existing group and object the ones they lack", async () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "ERP", "MES", "Attribute"],
          ["Materialstamm", "Dispositionsdaten", "", "", "Losgröße, Dispositionsverfahren"],
          ["Materialstamm", "Einkaufsdaten", "L", "", "Einkaufsgruppe; Bestellmenge"],
          // Next to named groups: the object's own list (spec §8).
          ["Materialstamm", "", "", "", "Benennung"],
          // The implicit group of an existing object.
          ["Kundenstamm", "", "", "", "Kundennummer"],
          // Transaction data has no attributes.
          ["Kundenauftrag", "", "", "", "Auftragsart"],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      ["Stammdaten", 6, "Attribute", "invalid_value", { value: "Auftragsart" }],
    ]);
    expect(actions(result.rows)).toEqual([
      [2, "changed", "data:material.dispo"],
      [3, "new", "data:material.einkaufsdaten"],
      [4, "changed", "data:material"],
      [5, "changed", "data:kunde"],
      [6, "skipped", undefined],
    ]);
    expect(result.rows[0]?.changes).toEqual([
      {
        field: "attributes",
        column: "Attribute",
        old: ["Losgröße"],
        new: ["Losgröße", "Dispositionsverfahren"],
      },
    ]);
    expect(result.operations).toEqual([
      {
        op: "setElementField",
        element: "data:material.dispo",
        attributes: ["Losgröße", "Dispositionsverfahren"],
      },
      {
        op: "addMasterDataGroup",
        object: "data:material",
        id: "einkaufsdaten",
        name: "Einkaufsdaten",
        leading: "element:erp",
        attributes: ["Einkaufsgruppe", "Bestellmenge"],
      },
      { op: "setElementField", element: "data:material", attributes: ["Benennung"] },
      { op: "setElementField", element: "data:kunde", attributes: ["Kundennummer"] },
    ]);
    // An attribute the group has plans nothing; an empty cell removes none.
    const same = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "Attributes"],
          ["Materialstamm", "Dispositionsdaten", "Losgröße"],
          ["Kundenstamm", "", ""],
        ]),
      ),
    );
    expect(same.operations).toEqual([]);
    expect(same.rows.map((row) => row.action)).toEqual(["unchanged", "unchanged"]);
    // The planners write them as targeted text edits.
    const applied = await applyOperations(FILES, result.operations);
    if (!applied.ok) throw new Error(`refused: ${JSON.stringify(applied)}`);
    const data = applied.files.get("catalog/masterdata.c4v") ?? "";
    expect(data).toContain('    attributes "Losgröße", "Dispositionsverfahren"');
    expect(data).toContain('    attributes "Einkaufsgruppe", "Bestellmenge"');
    expect(data).toContain('  attributes "Benennung"');
    expect(data).toContain('  attributes "Kundennummer"');
    expect(applied.introduced.filter((finding) => finding.severity === "error")).toEqual([]);
  });

  test("transaction data rows set the origin through edit operations", async () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["ID", "Stammdaten", "Art", "ERP", "MES", "Eigenschaft: volumen"],
          // An existing object without an origin: its kind follows the element.
          ["", "Lieferung", "", "", "L", ""],
          // An ID row renames; the same origin plans nothing; a property cell sets the property.
          ["auftrag", "Auftrag", "Bewegungsdaten", "L", "", "hoch"],
          ["", "Rechnung", "Bewegungsdaten", "L", "", "mittel"],
          ["", "Notiz", "transaction data", "", "", ""],
        ]),
        sheet("Schnittstellen", [
          ["Name", "Quelle", "Ziel", "Daten"],
          ["Rechnungen", "ERP", "MES", "Rechnung"],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([]);
    expect(actions(result.rows)).toEqual([
      [2, "changed", "data:lieferung"],
      [3, "changed", "data:auftrag"],
      [4, "new", "data:rechnung"],
      [5, "new", "data:notiz"],
      [2, "new", "interface:rechnungen"],
    ]);
    expect(result.rows[0]?.changes).toEqual([
      { field: "origin", column: "MES", new: "element:mes" },
    ]);
    expect(result.operations).toEqual([
      { op: "setOrigin", data: "data:lieferung", origin: "element:mes" },
      { op: "setElementField", element: "data:auftrag", name: "Auftrag" },
      { op: "setProperty", element: "data:auftrag", key: "volumen", value: "hoch" },
      { op: "addTransactionData", name: "Rechnung", id: "rechnung", origin: "element:erp" },
      { op: "setProperty", element: "data:rechnung", key: "volumen", value: "mittel" },
      { op: "addTransactionData", name: "Notiz", id: "notiz" },
      {
        op: "addInterface",
        name: "Rechnungen",
        id: "rechnungen",
        source: "element:erp",
        target: "element:mes",
        carries: ["data:rechnung"],
      },
    ]);
    // The planners write them as targeted text edits.
    const applied = await applyOperations(FILES, result.operations);
    if (!applied.ok) throw new Error(`refused: ${JSON.stringify(applied)}`);
    const data = applied.files.get("catalog/masterdata.c4v") ?? "";
    expect(data).toContain(
      'transactionData auftrag "Auftrag" {\n  origin erp\n  properties {\n    volumen "hoch"\n  }\n}',
    );
    expect(data).toContain('transactionData lieferung "Lieferung" { origin mes }');
    expect(data).toContain(
      'transactionData rechnung "Rechnung" {\n  origin erp\n  properties {\n    volumen "mittel"\n  }\n}',
    );
    expect(data).toContain('transactionData notiz "Notiz" {}');
    expect(applied.introduced.filter((finding) => finding.severity === "error")).toEqual([]);
  });

  test("origin_changed, more than one L, Stammdaten cells and a wrong Art skip the row", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["ID", "Stammdaten", "Gruppe", "Art", "ERP", "MES", "Pflege"],
          ["auftrag", "Kundenauftrag", "", "", "", "L", ""],
          ["", "Lieferung", "", "", "L", "L", ""],
          ["", "Lieferung", "Kopf", "", "L", "", ""],
          ["", "Lieferung", "", "", "C", "", ""],
          ["", "Lieferung", "", "", "", "", "IT"],
          ["", "Materialstamm", "", "Bewegungsdaten", "L", "", ""],
          ["", "Kundenauftrag", "", "Stammdaten", "", "", ""],
          ["", "Neu", "", "Sonstiges", "", "", ""],
          ["", "Lieferung", "", "", "", "L", ""],
          ["lieferung", "Lieferung", "", "", "", "", ""],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      [
        "Stammdaten",
        2,
        "MES",
        "origin_changed",
        { element: "data:auftrag", current: "element:erp", value: "element:mes" },
      ],
      ["Stammdaten", 3, "MES", "leading_count", { count: 2 }],
      ["Stammdaten", 4, "Gruppe", "invalid_value", { value: "Kopf" }],
      ["Stammdaten", 5, "ERP", "invalid_value", { value: "C" }],
      ["Stammdaten", 6, "Pflege", "invalid_value", { value: "IT" }],
      ["Stammdaten", 7, "Art", "wrong_kind", { value: "Materialstamm", element: "data:material" }],
      ["Stammdaten", 8, "Art", "wrong_kind", { value: "Kundenauftrag", element: "data:auftrag" }],
      ["Stammdaten", 9, "Art", "invalid_value", { value: "Sonstiges" }],
      ["Stammdaten", 11, "ID", "duplicate_row", { other: 10, element: "data:lieferung" }],
    ]);
    expect(result.operations).toEqual([
      { op: "setOrigin", data: "data:lieferung", origin: "element:mes" },
    ]);
  });

  test("the planned rows re-read without unticked and refused rows", () => {
    const book = workbook(
      sheet("Systeme", [["Name"], ["PLM"], ["CAD"]]),
      sheet("Schnittstellen", [
        ["Name", "Quelle", "Ziel"],
        ["CAD an PLM", "CAD", "PLM"],
      ]),
    );
    const failed = new Map<string, FailedRow>([
      [
        rowId("Systeme", 3),
        { op: "addSystem", failure: { reason: "id_taken", params: { id: "cad" } } },
      ],
    ]);
    const result = read(book, { failed });
    expect(issuesOf(result.rows)).toEqual([
      ["Systeme", 3, "Name", "planner_failed", { op: "addSystem", reason: "id_taken", id: "cad" }],
      ["Schnittstellen", 2, "Quelle", "unknown_reference", { value: "CAD" }],
    ]);
    expect(result.operations).toEqual([{ op: "addSystem", name: "PLM", id: "plm" }]);
  });
});

describe("the Stammdaten list form", () => {
  /** The rows of both shapes: the name columns, then the matrix's or the list's system cells. */
  const ROWS = [
    // An existing group gains a consumer and a department; its leader stays.
    ["", "Materialstamm", "Dispositionsdaten", "", "IT, Einkauf", ["ERP"], ["MES", "Ablage 2"]],
    // Skipped: a new leader of an existing group.
    ["", "Kundenstamm", "", "", "", ["MES"], []],
    // An implicit group gains a consumer.
    ["", "Kundenstamm", "", "", "", ["ERP"], ["MES"]],
    // Next to named groups: the object's own consumers.
    ["", "Materialstamm", "", "", "", [], ["MES"]],
    // A new object with two named groups.
    ["", "Arbeitsplan", "Kopf", "", "IT", ["ERP"], ["MES"]],
    ["", "Arbeitsplan", "Vorgänge", "", "", ["MES"], ["ERP", "Ablage 2"]],
    // A new object without groups.
    ["", "Lieferant", "", "", "Einkauf", ["MES"], []],
    // Transaction data: the leading system is its origin.
    ["", "Lieferung", "", "", "", ["MES"], []],
    ["", "Rechnung", "", "Bewegungsdaten", "", ["ERP"], []],
    // Skipped: two leaders, a new group without a leader.
    ["", "Teil", "", "", "", ["ERP", "MES"], []],
    ["", "Prüfplan", "Kopf", "", "", [], ["ERP"]],
  ] as const;
  /** The matrix's system columns, by header; "Ablage 2" names `dms2` by its ID. */
  const SYSTEMS = { ERP: "ERP", MES: "MES", "Ablage 2": "dms2" } as const;
  const HEAD = ["ID", "Stammdaten", "Gruppe", "Art", "Pflege"];

  function matrix(): ImportSheet {
    return sheet("Stammdaten", [
      [...HEAD, ...Object.values(SYSTEMS)],
      ...ROWS.map(([id, name, group, type, maintainedBy, leading, consumers]) => [
        id,
        name,
        group,
        type,
        maintainedBy,
        ...Object.keys(SYSTEMS).map((system) =>
          (leading as readonly string[]).includes(system)
            ? "L"
            : (consumers as readonly string[]).includes(system)
              ? "C"
              : "",
        ),
      ]),
    ]);
  }

  function list(headers = ["Führendes System", "Konsumenten"]): ImportSheet {
    const ids = (systems: readonly string[]) =>
      systems.map((system) => SYSTEMS[system as keyof typeof SYSTEMS]).join(", ");
    return sheet("Stammdaten", [
      [...HEAD, ...headers],
      ...ROWS.map(([id, name, group, type, maintainedBy, leading, consumers]) => [
        id,
        name,
        group,
        type,
        maintainedBy,
        ids(leading),
        ids(consumers),
      ]),
    ]);
  }

  test("a list-form sheet imports to the same operations as the equivalent matrix", async () => {
    const fromMatrix = read(workbook(matrix()));
    const fromList = read(workbook(list()));
    expect(fromMatrix.operations.length).toBeGreaterThan(0);
    expect(fromList.operations).toEqual(fromMatrix.operations);
    expect(actions(fromList.rows)).toEqual(actions(fromMatrix.rows));
    expect(issuesOf(fromList.rows).map(([, row, , code]) => [row, code])).toEqual([
      [3, "leading_changed"],
      [11, "leading_count"],
      [12, "leading_count"],
    ]);
    expect(issuesOf(fromMatrix.rows).map(([, row, , code]) => [row, code])).toEqual(
      issuesOf(fromList.rows).map(([, row, , code]) => [row, code]),
    );
    // The changes name the list's columns.
    expect(fromList.rows[0]?.changes).toEqual([
      { field: "consumers", column: "Konsumenten", new: "element:dms2" },
      { field: "maintainedBy", column: "Pflege", new: "org:einkauf" },
    ]);
    expect(issuesOf(fromList.rows)[0]).toEqual([
      "Stammdaten",
      3,
      "Führendes System",
      "leading_changed",
      { element: "data:kunde", current: "element:erp", value: "element:mes" },
    ]);
    const applied = await applyOperations(FILES, fromList.operations);
    if (!applied.ok) throw new Error(`refused: ${JSON.stringify(applied)}`);
    expect(applied.introduced.filter((finding) => finding.severity === "error")).toEqual([]);
  });

  test("English headers and the field names read the same", () => {
    const fromList = read(workbook(list()));
    for (const headers of [
      ["Leading system", "Consumers"],
      ["leading", "consumers"],
    ]) {
      expect(read(workbook(list(headers))).operations).toEqual(fromList.operations);
    }
  });

  test("matrix and list columns mix; a system both mark counts once", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "ERP", "MES", "Führendes System", "Konsumenten"],
          ["Arbeitsplan", "Kopf", "L", "", "erp", "MES; dms2"],
          ["Arbeitsplan", "Vorgänge", "", "C", "dms2", "mes"],
          ["Arbeitsplan", "Prüfung", "L", "", "MES", ""],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      ["Stammdaten", 4, "Führendes System", "leading_count", { count: 2 }],
    ]);
    expect(result.operations).toEqual([
      { op: "addMasterData", name: "Arbeitsplan", id: "arbeitsplan" },
      {
        op: "addMasterDataGroup",
        object: "data:arbeitsplan",
        id: "kopf",
        name: "Kopf",
        leading: "element:erp",
        consumers: ["element:mes", "element:dms2"],
      },
      {
        op: "addMasterDataGroup",
        object: "data:arbeitsplan",
        id: "vorgaenge",
        name: "Vorgänge",
        leading: "element:dms2",
        consumers: ["element:mes"],
      },
    ]);
  });

  test("unknown and ambiguous systems, and consumers of transaction data, skip the row", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Art", "Führendes System", "Konsumenten"],
          ["Teil", "", "ERP", "Kasse"],
          ["Teil", "", "Ablage", ""],
          ["Rechnung", "Bewegungsdaten", "ERP", "MES, dms2"],
          ["Notiz", "Bewegungsdaten", "Kunde", ""],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      ["Stammdaten", 2, "Konsumenten", "unknown_reference", { value: "Kasse" }],
      [
        "Stammdaten",
        3,
        "Führendes System",
        "ambiguous_name",
        { value: "Ablage", elements: ["element:dms", "element:dms2"] },
      ],
      ["Stammdaten", 4, "Konsumenten", "invalid_value", { value: "MES, dms2" }],
      [
        "Stammdaten",
        5,
        "Führendes System",
        "wrong_kind",
        { value: "Kunde", element: "element:kunde" },
      ],
    ]);
    expect(result.operations).toEqual([]);
  });

  test("an origin of another kind names the item as typed, as the matrix names its header", async () => {
    const files = new Map(FILES);
    files.set("catalog/ot.c4v", 'asset fraese "Fräse" {\n  kind machine\n}\n');
    const withAsset = (await compile(files)).model;
    const readWith = (rows: readonly (readonly string[])[]) =>
      importRows({
        model: withAsset,
        workbook: workbook(sheet("Stammdaten", rows)),
        excluded: new Set(),
        failed: new Map(),
      });
    const fromList = readWith([
      ["Stammdaten", "Art", "Führendes System"],
      ["Notiz", "Bewegungsdaten", "fraese"],
    ]);
    const fromMatrix = readWith([
      ["Stammdaten", "Art", "Fräse"],
      ["Notiz", "Bewegungsdaten", "L"],
    ]);
    expect(issuesOf(fromList.rows)).toEqual([
      [
        "Stammdaten",
        2,
        "Führendes System",
        "wrong_kind",
        { value: "fraese", element: "element:fraese" },
      ],
    ]);
    expect(issuesOf(fromMatrix.rows)).toEqual([
      ["Stammdaten", 2, "Fräse", "wrong_kind", { value: "Fräse", element: "element:fraese" }],
    ]);
  });

  test("a system cannot be both the leading system and a consumer of a row", () => {
    const result = read(
      workbook(
        sheet("Stammdaten", [
          ["Stammdaten", "Gruppe", "ERP", "Führendes System", "Konsumenten"],
          ["Arbeitsplan", "Kopf", "", "ERP", "erp, MES"],
          ["Arbeitsplan", "Vorgänge", "L", "", "MES, ERP"],
          ["Arbeitsplan", "Prüfung", "C", "erp", ""],
          ["Arbeitsplan", "Montage", "", "MES", "ERP"],
        ]),
      ),
    );
    expect(issuesOf(result.rows)).toEqual([
      ["Stammdaten", 2, "Konsumenten", "invalid_value", { value: "erp" }],
      ["Stammdaten", 3, "Konsumenten", "invalid_value", { value: "ERP" }],
      ["Stammdaten", 4, "Führendes System", "invalid_value", { value: "erp" }],
    ]);
    expect(result.operations).toEqual([
      { op: "addMasterData", name: "Arbeitsplan", id: "arbeitsplan" },
      {
        op: "addMasterDataGroup",
        object: "data:arbeitsplan",
        id: "montage",
        name: "Montage",
        leading: "element:mes",
        consumers: ["element:erp"],
      },
    ]);
  });
});
