import { applyOperations, compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import type { CompanyModel, EditOperation } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  detectKind,
  type ImportRows,
  type ImportWorkbook,
  importRows,
  importTemplate,
  planImport,
  readImportFile,
  starterCapabilities,
  writeXlsx,
} from "../src/index";

// An inventory from zero (ADR-0032 update 2026-11-14): the systems sheet creates the
// departments and sites it names and reads "Genutzt von"; a capabilities sheet declares the
// capability map with its supporting systems; the template writes both, round-trips with zero
// operations and offers a starter capability map.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/organization.c4v",
    ['company acme "Acme" {', '  site werk_a "Werk A"', "}", ""].join("\n"),
  ],
  [
    "catalog/systems.c4v",
    [
      'system erp "ERP" {',
      "  category erp",
      "  owner vertrieb",
      "  supports auftragsabwicklung",
      '  module pps "Produktionsplanung" {',
      "    supports produktionsplanung",
      "  }",
      "}",
      "",
      'system crm "CRM" {',
      "  category crm",
      "}",
      "",
    ].join("\n"),
  ],
  [
    "catalog/capabilities.c4v",
    [
      'capability vertrieb_service "Vertrieb & Service" {',
      '  capability auftragsabwicklung "Auftragsabwicklung" {',
      '    description "Vom Auftrag bis zur Rechnung"',
      '    properties { criticality "hoch" }',
      "  }",
      "}",
      "",
      'capability fertigung "Produktion" {',
      '  capability produktionsplanung "Produktionsplanung"',
      "}",
      "",
    ].join("\n"),
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    [
      'department vertrieb "Vertrieb" {',
      "  uses erp",
      '  role innendienst "Innendienst" {',
      "    uses crm",
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

/** A workspace with nothing but its manifest and its company: what an empty install starts as. */
const EMPTY = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
]);

let base: Awaited<ReturnType<typeof compile>>;
let empty: Awaited<ReturnType<typeof compile>>;
beforeAll(async () => {
  base = await compile(FILES);
  empty = await compile(EMPTY);
  expect(base.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  expect(empty.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
});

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
  return readImportFile({ name: "inventar.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS);
}

function rowsOf(model: CompanyModel, book: ImportWorkbook): ImportRows {
  return importRows({ model, workbook: book, excluded: new Set(), failed: new Map() });
}

/** Plans the workbook on the files and returns the rows and the applied batch. */
async function plan(files: ReadonlyMap<string, string>, book: ImportWorkbook) {
  const compiled = files === FILES ? base : empty;
  const planned = await planImport({
    model: compiled.model,
    workbook: book,
    apply: (operations) => applyOperations(files, operations, { base: compiled }),
  });
  if (planned.applied === undefined) throw new Error("the import planned nothing");
  return { rows: planned.rows, applied: planned.applied };
}

function errors(diagnostics: readonly { severity: string; code: string }[]): string[] {
  return diagnostics.filter(({ severity }) => severity === "error").map(({ code }) => code);
}

describe("the systems sheet creates the departments and sites it names", () => {
  const INVENTORY = {
    Systeme: [
      ["Name", "Kategorie", "Verantwortlich", "Werke", "Genutzt von"],
      ["DATEV", "other", "Finanzen", "Werk B", "Finanzen, Einkauf"],
      ["Zeiterfassung", "hr", "Finanzen", "Werk B; werk_a", "Vertrieb"],
    ],
  };

  test("each new department and site once, before the system that references it", async () => {
    const { rows, applied } = await plan(FILES, workbook(INVENTORY));
    expect(rows.operations).toEqual([
      { op: "ensureDepartment", department: "org:finanzen", name: "Finanzen" },
      { op: "ensureDepartment", department: "org:einkauf", name: "Einkauf" },
      { op: "addSite", name: "Werk B", id: "werk_b" },
      {
        op: "addSystem",
        name: "DATEV",
        id: "datev",
        category: "other",
        owner: "org:finanzen",
        sites: ["org:werk_b"],
      },
      { op: "addUsage", by: "org:finanzen", target: "element:datev" },
      { op: "addUsage", by: "org:einkauf", target: "element:datev" },
      {
        op: "addSystem",
        name: "Zeiterfassung",
        id: "zeiterfassung",
        category: "hr",
        owner: "org:finanzen",
        sites: ["org:werk_b", "org:werk_a"],
      },
      { op: "addUsage", by: "org:vertrieb", target: "element:zeiterfassung" },
    ] satisfies EditOperation[]);
    // The preview names each creation on the row that makes it, so a typo shows.
    expect(rows.rows.map((row) => row.infos.map(({ code, params }) => [code, params]))).toEqual([
      [
        ["new_department", { value: "Finanzen", element: "org:finanzen" }],
        ["new_department", { value: "Einkauf", element: "org:einkauf" }],
        ["new_site", { value: "Werk B", element: "org:werk_b" }],
      ],
      [],
    ]);
    expect(rows.rows.map((row) => [row.action, row.operations])).toEqual([
      ["new", 6],
      ["new", 2],
    ]);
    expect([...applied.files.keys()].sort()).toEqual([
      "catalog/organization.c4v",
      "catalog/systems.c4v",
      "departments/einkauf/einkauf.c4v",
      "departments/finanzen/finanzen.c4v",
      "departments/vertrieb/vertrieb.c4v",
    ]);
    expect(errors(applied.result.diagnostics)).toEqual([]);
    const { elements } = applied.result.model;
    expect(elements["org:werk_b"]).toMatchObject({ kind: "site", name: "Werk B" });
    expect(elements["org:finanzen"]).toMatchObject({
      kind: "department",
      name: "Finanzen",
      uses: [{ target: "element:datev" }],
    });
    expect(elements["element:datev"]).toMatchObject({ owner: "org:finanzen" });
  });

  test("an unticked row leaves the creation to the next row that names the department", () => {
    const book = workbook(INVENTORY);
    const rows = importRows({
      model: base.model,
      workbook: book,
      excluded: new Set(["Systeme\u00002"]),
      failed: new Map(),
    });
    expect(rows.rows.map((row) => row.action)).toEqual(["skipped", "new"]);
    expect(rows.operations.slice(0, 2)).toEqual([
      { op: "ensureDepartment", department: "org:finanzen", name: "Finanzen" },
      { op: "addSite", name: "Werk B", id: "werk_b" },
    ]);
  });

  test("a new department's id avoids the ids of elements and of the org namespace", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["Name", "Verantwortlich", "Werke"],
          ["BI", "CRM-Team", "Werk-A"],
        ],
      }),
    );
    // `org:werk_a` is "Werk A": another site named "Werk-A" gets the next free id.
    expect(rows.operations.slice(0, 2)).toEqual([
      { op: "ensureDepartment", department: "org:crm_team", name: "CRM-Team" },
      { op: "addSite", name: "Werk-A", id: "werk_a_2" },
    ]);
    const clash = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["Name", "Verantwortlich"],
          ["BI", "Erp"],
        ],
      }),
    );
    // A department cannot have a top-level element's id (C4V-ID-003).
    expect(clash.operations[0]).toEqual({
      op: "ensureDepartment",
      department: "org:erp_2",
      name: "Erp",
    });
  });

  test("a new department's id avoids the id of a data object (C4V-ID-003)", async () => {
    const data = 'masterData kunde "Kunde" {}\ntransactionData auftrag "Auftrag"\n';
    const withData = await compile(new Map([...FILES, ["catalog/data.c4v", data]]));
    const rows = rowsOf(
      withData.model,
      workbook({
        Systeme: [
          ["Name", "Verantwortlich", "Genutzt von"],
          ["BI", "Kunde", "Auftrag"],
        ],
      }),
    );
    expect(rows.operations.slice(0, 2)).toEqual([
      { op: "ensureDepartment", department: "org:kunde_2", name: "Kunde" },
      { op: "ensureDepartment", department: "org:auftrag_2", name: "Auftrag" },
    ]);
  });

  test("a department name in compatibility forms gets the id the scaffold gives it", () => {
    // Raw cell text: the ligature ﬁ and fullwidth ＡＧ, as typed or pasted, not normalized.
    const name = "ﬁnanz ＡＧ";
    const rows = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["Name", "Verantwortlich"],
          ["BI", name],
        ],
      }),
    );
    expect(rows.operations[0]).toMatchObject({
      op: "ensureDepartment",
      department: "org:finanz_ag",
    });
  });

  test("a system named like the new department of its own row imports in either row order", async () => {
    const header = ["Name", "Verantwortlich", "Genutzt von"];
    const same = ["Instandhaltung", "Instandhaltung", "Instandhaltung"];
    const erp = ["ERP", "IT", "Instandhaltung"];
    // The row's new system keeps its id; its new department gets the next free one, as it does
    // when an earlier row created the system.
    const first = await plan(EMPTY, workbook({ Systeme: [header, same, erp] }));
    expect(first.rows.rows.map((row) => [row.action, row.issues])).toEqual([
      ["new", []],
      ["new", []],
    ]);
    expect(errors(first.applied.result.diagnostics)).toEqual([]);
    const elements = first.applied.result.model.elements;
    expect(elements["element:instandhaltung"]).toMatchObject({
      kind: "system",
      owner: "org:instandhaltung_2",
    });
    expect(elements["org:instandhaltung_2"]).toMatchObject({ name: "Instandhaltung" });
    expect(elements["element:erp"]).toMatchObject({ kind: "system", owner: "org:it" });
    // The other order: the department comes first and keeps the id, the system takes the next.
    const swapped = await plan(EMPTY, workbook({ Systeme: [header, erp, same] }));
    expect(swapped.rows.rows.map((row) => [row.action, row.issues])).toEqual([
      ["new", []],
      ["new", []],
    ]);
    expect(errors(swapped.applied.result.diagnostics)).toEqual([]);
    expect(swapped.applied.result.model.elements["element:instandhaltung_2"]).toMatchObject({
      kind: "system",
      owner: "org:instandhaltung",
    });
  });

  test("a name of another kind, a dotted path and a site without a company are issues", async () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["Name", "Verantwortlich", "Werke", "Genutzt von"],
          ["A", "Werk A", "", ""],
          ["B", "", "Vertrieb", ""],
          ["C", "", "", "vertrieb.aussendienst"],
        ],
      }),
    );
    expect(rows.operations).toEqual([]);
    expect(rows.rows.map((row) => row.issues.map(({ code, column }) => [code, column]))).toEqual([
      [["wrong_kind", "Verantwortlich"]],
      [["wrong_kind", "Werke"]],
      [["unknown_reference", "Genutzt von"]],
    ]);
    const none = await compile(new Map([["c4visual.json", '{ "dslVersion": "0" }\n']]));
    const site = rowsOf(
      none.model,
      workbook({
        Systeme: [
          ["Name", "Werke", "Verantwortlich"],
          ["A", "Nord", "IT"],
        ],
      }),
    );
    expect(site.rows[0]?.issues).toMatchObject([
      { code: "unknown_reference", column: "Werke", params: { value: "Nord", kind: "noCompany" } },
    ]);
  });

  test("a text in ID form is a reference: an unknown ID is never created", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["Name", "Verantwortlich", "Werke", "Genutzt von"],
          ["A", "versand", "", ""],
          ["B", "", "werk_b", ""],
          ["C", "", "", "lager"],
        ],
      }),
    );
    expect(rows.operations).toEqual([]);
    expect(rows.rows.map((row) => row.issues.map(({ code, params }) => [code, params]))).toEqual([
      [["unknown_reference", { value: "versand", kind: "department" }]],
      [["unknown_reference", { value: "werk_b", kind: "site" }]],
      [["unknown_reference", { value: "lager", kind: "department" }]],
    ]);
  });

  test("the other sheets do not create: an unknown department there says how it comes to be", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Schnittstellen: [
          ["Name", "Quelle", "Ziel", "Verantwortlich"],
          ["Aufträge", "erp", "crm", "Finanzen"],
        ],
      }),
    );
    expect(rows.operations).toEqual([]);
    expect(rows.rows[0]?.issues).toMatchObject([
      {
        code: "unknown_reference",
        column: "Verantwortlich",
        params: { value: "Finanzen", kind: "department" },
      },
    ]);
  });
});

describe('"Genutzt von" only adds usage', () => {
  test("a department or role that uses the system already plans nothing", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["ID", "Name", "Genutzt von"],
          // The department uses the ERP itself; the CRM through its role.
          ["erp", "", "vertrieb"],
          ["crm", "", "Vertrieb, vertrieb.innendienst, Innendienst"],
        ],
      }),
    );
    expect(rows.operations).toEqual([]);
    expect(rows.rows.map((row) => row.action)).toEqual(["unchanged", "unchanged"]);
  });

  test("a role is named by its path or its name; the change lists the users after it", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Systeme: [
          ["ID", "Name", "Genutzt von"],
          ["erp", "", "Innendienst; Lager"],
        ],
      }),
    );
    expect(rows.operations).toEqual([
      { op: "ensureDepartment", department: "org:lager", name: "Lager" },
      { op: "addUsage", by: "role:vertrieb.innendienst", target: "element:erp" },
      { op: "addUsage", by: "org:lager", target: "element:erp" },
    ]);
    expect(rows.rows[0]).toMatchObject({
      action: "changed",
      changes: [
        {
          field: "usedBy",
          column: "Genutzt von",
          old: ["org:vertrieb"],
          new: ["org:vertrieb", "role:vertrieb.innendienst", "org:lager"],
        },
      ],
    });
  });

  test('a department\'s import of local tools notes "Genutzt von" and adds no usage', () => {
    const rows = importRows({
      model: base.model,
      workbook: workbook({
        Systeme: [
          ["Name", "Genutzt von"],
          ["Tabelle", "Vertrieb; Finanzen"],
        ],
      }),
      excluded: new Set(),
      failed: new Map(),
      department: "org:vertrieb",
    });
    // The catalog template carries the column on every systems sheet; a department's import
    // lists it like the other catalog-only columns instead of dropping it without a word.
    expect(rows.infos).toEqual([
      { code: "catalog_column", sheet: "Systeme", column: "Genutzt von", params: {} },
    ]);
    expect(rows.rows.map((row) => [row.action, row.issues, row.infos])).toEqual([["new", [], []]]);
    expect(rows.operations.map(({ op }) => op)).toEqual(["addLocalSystem"]);
  });
});

describe("the capabilities sheet", () => {
  test("the headers of a capability map are told from a systems sheet", () => {
    expect(detectKind(["ID", "Fähigkeit", "Übergeordnet", "Unterstützt durch"])).toBe(
      "capabilities",
    );
    expect(detectKind(["Capability", "Parent"])).toBe("capabilities");
    // ID, name and description alone stay a systems sheet (the earlier kind on a tie).
    expect(detectKind(["ID", "Name", "Beschreibung"])).toBe("systems");
    expect(detectKind(["ID", "Name", "Parent", "Supported by"])).toBe("capabilities");
  });

  test("declares the tree, parents from rows further up, and its supporting systems", async () => {
    const { rows, applied } = await plan(
      FILES,
      workbook({
        Fähigkeiten: [
          ["ID", "Fähigkeit", "Übergeordnet", "Unterstützt durch", "Eigenschaft: criticality"],
          ["supply_chain", "Supply Chain", "", "", ""],
          ["", "Beschaffung", "Supply Chain", "erp, CRM", "mittel"],
          ["", "Kundenbetreuung", "vertrieb_service", "erp.pps", ""],
        ],
      }),
    );
    expect(rows.sheets).toEqual([{ name: "Fähigkeiten", kind: "capabilities", rows: 3 }]);
    expect(rows.operations).toEqual([
      { op: "addCapability", name: "Supply Chain", id: "supply_chain" },
      {
        op: "addCapability",
        name: "Beschaffung",
        id: "beschaffung",
        parent: "capability:supply_chain",
      },
      { op: "supportCapability", element: "element:erp", capability: "capability:beschaffung" },
      { op: "supportCapability", element: "element:crm", capability: "capability:beschaffung" },
      {
        op: "setProperty",
        element: "capability:beschaffung",
        key: "criticality",
        value: "mittel",
      },
      {
        op: "addCapability",
        name: "Kundenbetreuung",
        id: "kundenbetreuung",
        parent: "capability:vertrieb_service",
      },
      {
        op: "supportCapability",
        element: "element:erp.pps",
        capability: "capability:kundenbetreuung",
      },
    ] satisfies EditOperation[]);
    expect(errors(applied.result.diagnostics)).toEqual([]);
    const { elements } = applied.result.model;
    expect(elements["capability:beschaffung"]).toMatchObject({
      parent: "capability:supply_chain",
      properties: { criticality: "mittel" },
    });
    expect(elements["element:crm"]).toMatchObject({ supports: ["capability:beschaffung"] });
    expect(elements["element:erp.pps"]).toMatchObject({
      supports: ["capability:produktionsplanung", "capability:kundenbetreuung"],
    });
  });

  test("an existing capability gains supporters and a description and is renamed by its ID; it is never moved", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Capabilities: [
          ["ID", "Capability", "Parent", "Supported by", "Description"],
          ["auftragsabwicklung", "Order to cash", "", "erp, crm", "Neu beschrieben"],
          ["produktionsplanung", "", "vertrieb_service", "", ""],
          ["fertigung", "", "", "", ""],
        ],
      }),
    );
    expect(rows.operations).toEqual([
      {
        op: "setElementField",
        element: "capability:auftragsabwicklung",
        name: "Order to cash",
      },
      {
        op: "setDescription",
        element: "capability:auftragsabwicklung",
        description: "Neu beschrieben",
      },
      {
        op: "supportCapability",
        element: "element:crm",
        capability: "capability:auftragsabwicklung",
      },
    ]);
    const [changed, moved, same] = rows.rows;
    expect(changed).toMatchObject({ action: "changed", infos: [] });
    expect(changed?.changes).toContainEqual({
      field: "name",
      column: "Capability",
      old: "Auftragsabwicklung",
      new: "Order to cash",
    });
    expect(changed?.changes).toContainEqual({
      field: "supportedBy",
      column: "Supported by",
      old: ["element:erp"],
      new: ["element:erp", "element:crm"],
    });
    expect(moved).toMatchObject({
      action: "skipped",
      issues: [
        {
          code: "parent_changed",
          column: "Parent",
          params: {
            element: "capability:produktionsplanung",
            current: "capability:fertigung",
            value: "capability:vertrieb_service",
          },
        },
      ],
    });
    expect(same).toMatchObject({ action: "unchanged" });
  });

  test("the rename by ID applies: the display name changes, the ID and the tree stay", async () => {
    const { rows, applied } = await plan(
      FILES,
      workbook({
        Capabilities: [
          ["ID", "Capability", "Parent"],
          ["auftragsabwicklung", "Order to cash", ""],
        ],
      }),
    );
    expect(rows.rows[0]).toMatchObject({ action: "changed", issues: [], infos: [] });
    expect(errors(applied.result.diagnostics)).toEqual([]);
    expect(applied.result.model.elements["capability:auftragsabwicklung"]).toMatchObject({
      name: "Order to cash",
      parent: base.model.elements["capability:auftragsabwicklung"]?.parent,
    });
  });

  test("flags the parent cell for a self-parent and plans the neighboring child", async () => {
    const { rows, applied } = await plan(
      FILES,
      workbook({
        Capabilities: [
          ["ID", "Capability", "Parent"],
          ["fertigung", "Renamed production", "fertigung"],
          ["assembly", "Assembly", "fertigung"],
        ],
      }),
    );
    expect(rows.rows).toMatchObject([
      {
        action: "skipped",
        operations: 0,
        issues: [{ code: "invalid_value", row: 2, column: "Parent" }],
      },
      { action: "new", operations: 1, issues: [] },
    ]);
    expect(rows.operations).toEqual([
      { op: "addCapability", id: "assembly", name: "Assembly", parent: "capability:fertigung" },
    ]);
    const parent = applied.result.model.elements["capability:fertigung"];
    expect(parent?.name).toBe("Produktion");
    expect(parent?.parent).toBeUndefined();
    expect(applied.result.model.elements["capability:assembly"]?.parent).toBe(
      "capability:fertigung",
    );
  });

  test("a parent from a row further down, a supporter that is no system and a second row are issues", () => {
    const rows = rowsOf(
      base.model,
      workbook({
        Fähigkeiten: [
          ["Fähigkeit", "Übergeordnet", "Unterstützt durch"],
          ["Einkauf", "Supply Chain", ""],
          ["Supply Chain", "", "vertrieb"],
          ["Produktion", "", ""],
          ["Lager", "", ""],
          ["Lager", "", ""],
        ],
      }),
    );
    expect(rows.rows.map((row) => row.issues.map(({ code }) => code))).toEqual([
      ["unknown_reference"],
      ["unknown_reference"],
      [],
      [],
      ["duplicate_row"],
    ]);
    // "Produktion" matches the existing capability `fertigung` by its name.
    expect(rows.rows[2]).toMatchObject({ element: "capability:fertigung", action: "unchanged" });
  });

  test("a department's import of local tools does not read it", () => {
    const rows = importRows({
      model: base.model,
      workbook: workbook({
        Systeme: [["Name"], ["Tabelle"]],
        Fähigkeiten: [
          ["Fähigkeit", "Übergeordnet"],
          ["Lager", ""],
        ],
      }),
      excluded: new Set(),
      failed: new Map(),
      department: "org:vertrieb",
    });
    expect(rows.sheets.map(({ kind }) => kind)).toEqual(["systems"]);
    expect(rows.infos).toContainEqual({
      code: "ignored_sheet",
      sheet: "Fähigkeiten",
      params: { reason: "catalog_only" },
    });
  });
});

describe("the template", () => {
  test("writes who uses each system and the capability map with its supporters", () => {
    const sheets = readImportFile(
      {
        name: "t.xlsx",
        data: importTemplate(base.model, "main", { format: "xlsx", locale: "de" }).data,
      },
      DEFAULT_IMPORT_READ_LIMITS,
    ).sheets;
    expect(sheets.map(({ name }) => name)).toEqual([
      "Systeme",
      "Schnittstellen",
      "Stammdaten",
      "Fähigkeiten",
      // The Kennzahlenhandbuch, the fields and the tables.
      "Kennzahlen",
      "Felder",
      "Tabellen",
      "Anleitung",
    ]);
    const [systems, , , capabilities] = sheets.map((sheet) => sheet.rows.map((row) => row.cells));
    expect(systems?.[0]?.slice(0, 6)).toEqual([
      "ID",
      "Name",
      "Kategorie",
      "Hersteller",
      "Verantwortlich",
      "Genutzt von",
    ]);
    expect(systems?.slice(1).map((cells) => [cells[0], cells[5]])).toEqual([
      ["erp", "vertrieb"],
      ["crm", "vertrieb.innendienst"],
    ]);
    expect(capabilities).toEqual([
      [
        "ID",
        "Fähigkeit",
        "Übergeordnet",
        "Unterstützt durch",
        "Beschreibung",
        "Eigenschaft: criticality",
      ],
      ["vertrieb_service", "Vertrieb & Service"],
      [
        "auftragsabwicklung",
        "Auftragsabwicklung",
        "vertrieb_service",
        "erp",
        "Vom Auftrag bis zur Rechnung",
        "hoch",
      ],
      ["fertigung", "Produktion"],
      ["produktionsplanung", "Produktionsplanung", "fertigung", "erp.pps"],
    ]);
  });

  test("the .xlsx and the capabilities .csv re-import with zero operations, in both languages", () => {
    for (const locale of locales) {
      for (const query of [
        { format: "xlsx", locale } as const,
        { format: "csv", content: "capabilities", locale } as const,
        { format: "csv", content: "systems", locale } as const,
      ]) {
        const file = importTemplate(base.model, "main", query);
        const rows = importRows({
          model: base.model,
          workbook: readImportFile(
            { name: file.fileName, data: file.data },
            DEFAULT_IMPORT_READ_LIMITS,
          ),
          content: query.format === "csv" ? query.content : undefined,
          excluded: new Set(),
          failed: new Map(),
        });
        expect(rows.operations, JSON.stringify(query)).toEqual([]);
        expect(rows.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
        expect(rows.rows.length).toBeGreaterThan(0);
      }
    }
  });

  test("a model without a catalog gives the headers alone, and the guide", () => {
    const file = importTemplate({ elements: {} }, "main", { format: "xlsx", locale: "en" });
    expect(file.fileName).toBe("c4visual-template-main.xlsx");
    const sheets = readImportFile(
      { name: file.fileName, data: file.data },
      DEFAULT_IMPORT_READ_LIMITS,
    ).sheets;
    expect(sheets.slice(0, 7).map((sheet) => [sheet.name, sheet.rows.length])).toEqual([
      ["Systems", 1],
      ["Interfaces", 1],
      ["Master data", 1],
      ["Capabilities", 1],
      ["KPIs", 1],
      ["Fields", 1],
      ["Tables", 1],
    ]);
    const guide = sheets[7]?.rows.map((row) => row.cells.join(" | ")).join("\n") ?? "";
    expect(guide).toContain("Used by");
    expect(guide).toContain("Supported by");
    expect(guide).toContain("that do not exist yet are created by the import");
  });

  test("the starter capability map: five areas, fifteen capabilities, ids from the names", () => {
    const de = starterCapabilities("de");
    expect(de).toHaveLength(20);
    expect(de.filter(({ parent }) => parent === undefined).map(({ id }) => id)).toEqual([
      "vertrieb_service",
      "entwicklung_konstruktion",
      "supply_chain",
      "produktion",
      "finanzen_verwaltung",
    ]);
    const en = starterCapabilities("en");
    expect(en.slice(0, 3)).toEqual([
      { id: "sales_service", name: "Sales & service" },
      { id: "customer_care", name: "Customer care", parent: "sales_service" },
      { id: "quotation", name: "Quotation", parent: "sales_service" },
    ]);
    for (const map of [de, en]) {
      expect(new Set(map.map(({ id }) => id)).size).toBe(20);
    }
  });

  test("the starter map imports into an empty workspace as twenty gaps to fill", async () => {
    for (const locale of locales) {
      const file = importTemplate(empty.model, "main", {
        format: "xlsx",
        locale,
        starter: "capabilities",
      });
      expect(file.fileName).toBe(
        locale === "de"
          ? "c4visual-faehigkeiten-maschinenbau.xlsx"
          : "c4visual-capabilities-machine-builder.xlsx",
      );
      const book = readImportFile(
        { name: file.fileName, data: file.data },
        DEFAULT_IMPORT_READ_LIMITS,
      );
      expect(book.sheets).toHaveLength(1);
      const { rows, applied } = await plan(EMPTY, book);
      expect(rows.operations.map(({ op }) => op)).toEqual(Array(20).fill("addCapability"));
      expect(rows.rows.every((row) => row.action === "new")).toBe(true);
      expect(errors(applied.result.diagnostics)).toEqual([]);
      expect([...applied.files.keys()]).toEqual(["catalog/capabilities.c4v"]);
      // Importing it again changes nothing: the rows match by their ids.
      const again = rowsOf(applied.result.model, book);
      expect(again.operations).toEqual([]);
    }
  });
});
