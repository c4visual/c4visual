import type { ImportRowPreview } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { type ImportSheet, type ImportWorkbook, importRows } from "@c4visual/import";
import type { CompanyModel } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// A department's import of local tools (ADR-0032 update 2026-11-14), without git: the rows
// of a systems and an interfaces sheet become the department's `local` elements, matched by ID
// under the department, then by name among its own local tools; nothing of the catalog or another
// department is matched, written or changed.

const DEPARTMENT = "departments/einkauf/einkauf.c4v";

const FILES = new Map([
  ["c4visual.json", WORKSPACE_CONFIG],
  ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n  site werk_a "Werk A" {}\n}\n'],
  [
    "catalog/systems.c4v",
    'system erp "ERP" {\n  category erp\n  owner it\n}\nsystem dms "Ablage" {\n  category dms\n  owner it\n}\n',
  ],
  ["catalog/masterdata.c4v", 'masterData lieferant "Lieferantenstamm" {\n  leading erp\n}\n'],
  ["departments/it/it.c4v", 'department it "IT" {}\n'],
  [
    "departments/vertrieb/vertrieb.c4v",
    'department vertrieb "Vertrieb" {\n  local system preise "Preisliste" {\n    category spreadsheet\n  }\n}\n',
  ],
  [
    DEPARTMENT,
    [
      'department einkauf "Einkauf" {',
      '  role einkaeufer "Einkäufer/in" {}',
      "",
      "  // Schatten-IT",
      '  local system bewertung "Lieferantenbewertung.xlsx" {',
      '    description "Jährliche Bewertung"',
      "    category spreadsheet",
      "  }",
      "",
      '  local interface erp_bewertung erp -> bewertung "Umsätze je Lieferant" {',
      "    protocol manual",
      "    carries lieferant",
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

let model: CompanyModel;
beforeAll(async () => {
  model = (await compile(FILES)).model;
});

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

function read(book: ImportWorkbook, department: `org:${string}` = "org:einkauf") {
  return importRows({ model, workbook: book, excluded: new Set(), failed: new Map(), department });
}

function actions(rows: readonly ImportRowPreview[]) {
  return rows.map((row) => [row.sheet, row.row, row.action, row.element]);
}

function issuesOf(rows: readonly ImportRowPreview[]) {
  return rows.flatMap((row) => row.issues.map((issue) => [issue.row, issue.column, issue.code]));
}

describe("a department's import of local tools", () => {
  test("new rows become local systems and interfaces in the department, existing ones stay", async () => {
    const result = read(
      workbook(
        sheet("Schnittstellen", [
          ["Name", "Quelle", "Ziel", "Protokoll", "Daten"],
          ["Bestellungen an Access", "ERP", "Bestellliste", "manual", "lieferant"],
          ["Umsätze je Lieferant", "erp", "bewertung", "manual", ""],
        ]),
        sheet("Systeme", [
          ["Name", "ID", "Kategorie", "Beschreibung", "Extern", "Hersteller"],
          ["Bestellliste", "", "database", "Access-Datenbank", "", "Microsoft"],
          ["Lieferantenbewertung.xlsx", "", "spreadsheet", "", "", ""],
          ["Lieferantenportal", "portal", "", "", "ja", ""],
          ["Ablage", "", "", "", "", ""],
        ]),
        sheet("Stammdaten", [
          ["Stammdaten", "ERP"],
          ["Lieferantenstamm", "L"],
        ]),
      ),
    );
    expect(result.sheets.map((item) => item.kind)).toEqual(["systems", "interfaces"]);
    expect(result.infos).toEqual([
      { code: "ignored_sheet", sheet: "Stammdaten", params: { reason: "catalog_only" } },
      { code: "catalog_column", sheet: "Systeme", column: "Hersteller", params: {} },
    ]);
    expect(actions(result.rows)).toEqual([
      ["Systeme", 2, "new", "element:einkauf.bestellliste"],
      ["Systeme", 3, "unchanged", "element:einkauf.bewertung"],
      ["Systeme", 4, "new", "element:einkauf.portal"],
      // A name of a catalog system is a new local tool, with a note for the review.
      ["Systeme", 5, "new", "element:einkauf.ablage"],
      ["Schnittstellen", 2, "new", "interface:einkauf.bestellungen_an_access"],
      ["Schnittstellen", 3, "unchanged", "interface:einkauf.erp_bewertung"],
    ]);
    expect(result.rows[3]?.infos).toEqual([
      {
        code: "same_name",
        sheet: "Systeme",
        row: 5,
        column: "Name",
        params: { element: "element:dms" },
      },
    ]);
    expect(result.operations).toEqual([
      {
        op: "addLocalSystem",
        department: "org:einkauf",
        name: "Bestellliste",
        id: "bestellliste",
        category: "database",
        description: "Access-Datenbank",
        usedBy: ["org:einkauf"],
      },
      {
        op: "addLocalSystem",
        department: "org:einkauf",
        name: "Lieferantenportal",
        id: "portal",
        external: true,
        usedBy: ["org:einkauf"],
      },
      {
        op: "addLocalSystem",
        department: "org:einkauf",
        name: "Ablage",
        id: "ablage",
        usedBy: ["org:einkauf"],
      },
      {
        op: "addLocalInterface",
        department: "org:einkauf",
        name: "Bestellungen an Access",
        id: "bestellungen_an_access",
        source: "element:erp",
        target: "element:einkauf.bestellliste",
        protocol: "manual",
        carries: ["data:lieferant"],
      },
    ]);

    const applied = await applyOperations(FILES, result.operations);
    if (!applied.ok) throw new Error(`refused: ${JSON.stringify(applied)}`);
    expect(
      [...applied.files.keys()].filter((path) => applied.files.get(path) !== FILES.get(path)),
    ).toEqual([DEPARTMENT]);
    const text = applied.files.get(DEPARTMENT) ?? "";
    expect(text).toContain("  // Schatten-IT");
    expect(text).toContain('local system bestellliste "Bestellliste" {');
    expect(text).toContain('local system portal "Lieferantenportal" {\n    external\n  }');
    expect(text).toContain(
      'local interface bestellungen_an_access erp -> bestellliste "Bestellungen an Access"',
    );
    expect(applied.introduced.filter((finding) => finding.severity === "error")).toEqual([]);
  });

  test("an existing local tool is never changed; another department's is not matched", () => {
    const result = read(
      workbook(
        sheet("Systeme", [
          ["ID", "Name", "Kategorie", "Beschreibung"],
          ["bewertung", "Bewertung", "spreadsheet", ""],
          ["", "Lieferantenbewertung.xlsx", "database", "Neu"],
          ["", "Preisliste", "spreadsheet", ""],
          ["", "Preisliste", "", ""],
        ]),
        sheet("Schnittstellen", [
          ["ID", "Name", "Quelle", "Ziel", "Protokoll", "Daten", "Middleware"],
          ["erp_bewertung", "Umsätze je Lieferant", "dms", "bewertung", "file", "lieferant", ""],
        ]),
      ),
    );
    expect(actions(result.rows)).toEqual([
      ["Systeme", 2, "skipped", undefined],
      ["Systeme", 3, "skipped", undefined],
      // Vertrieb's "Preisliste" is Vertrieb's: Einkauf gets its own.
      ["Systeme", 4, "new", "element:einkauf.preisliste"],
      ["Systeme", 5, "skipped", undefined],
      ["Schnittstellen", 2, "skipped", undefined],
    ]);
    expect(issuesOf(result.rows)).toEqual([
      [2, "Name", "local_changed"],
      [3, "Kategorie", "local_changed"],
      [3, "Beschreibung", "local_changed"],
      [5, "Name", "duplicate_row"],
      [2, "Quelle", "endpoint_changed"],
      [2, "Protokoll", "local_changed"],
    ]);
    expect(result.rows[0]?.issues[0]?.params).toEqual({
      element: "element:einkauf.bewertung",
      value: "Bewertung",
    });
    expect(result.infos).toEqual([
      { code: "catalog_column", sheet: "Schnittstellen", column: "Middleware", params: {} },
    ]);
    expect(result.operations.map((operation) => operation.op)).toEqual(["addLocalSystem"]);
  });

  test("a CSV file of Stammdaten is no content of a department's import", () => {
    const csv: ImportWorkbook = {
      format: "csv",
      delimiter: ";",
      encoding: "utf-8",
      sheets: [
        sheet("stammdaten", [
          ["Stammdaten", "ERP"],
          ["Lieferantenstamm", "L"],
        ]),
      ],
    };
    expect(() => read(csv)).toThrow(/names no known column/);
  });
});
