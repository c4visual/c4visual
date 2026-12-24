import { readdirSync, readFileSync } from "node:fs";
import {
  type Diagnostic,
  diagnosticsDelta,
  type ElementKey,
  merge,
  type RenamedKeys,
  runRules,
  SOFT_KEYWORDS,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  applyTextEdits,
  buildPartialModels,
  isRenameFailure,
  type LinkedWorkspace,
  linkWorkspace,
  RENAME_FAILURE_REASONS,
  type RenameFailure,
  renameDeclaration,
  renameTargetAt,
  reservedWords,
  type WorkspaceEdit,
} from "../src/index.js";
import { type RoundTrip, roundTrip } from "./edit-helpers.js";

// The id rename (root invariant 3, spec §4) on the golden fixture: one case per kind of
// declaration, each round-tripped through applyTextEdits, and the findings of the renamed
// workspace equal the old ones once mapped through renamedKeys. Linking, the merge and the model
// rules (no BPMN: a rename never touches a BPMN id) stand in for the engine's compile. The example
// is linked once per file and each case's rename is round-tripped once, in `beforeAll`, on that
// link: the cold start and the links are paid there, and each case checks one thing.
const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
const example: Record<string, string> = Object.fromEntries(
  readdirSync(workspace, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => name.endsWith(".c4v"))
    .sort()
    .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
);
let exampleLinked: LinkedWorkspace;
let exampleFindings: Diagnostic[];

/** Linking findings, the merge's and every model rule's: the compile without BPMN. */
function findings(linked: LinkedWorkspace): Diagnostic[] {
  const { model, diagnostics } = merge(buildPartialModels(linked));
  return [...linked.diagnostics, ...diagnostics, ...runRules(model)];
}

async function rename(
  linked: Pick<LinkedWorkspace, "files">,
  key: ElementKey,
  newId: string,
): Promise<WorkspaceEdit> {
  const result = await renameDeclaration(linked, key, newId);
  if (isRenameFailure(result)) throw new Error(`refused: ${JSON.stringify(result)}`);
  return result;
}

async function refusal(
  files: Readonly<Record<string, string>>,
  key: ElementKey,
  newId: string,
): Promise<RenameFailure | WorkspaceEdit> {
  return renameDeclaration(await linkWorkspace(Object.entries(files)), key, newId);
}

/** The text every edit replaces, per file: a rename replaces only identifiers. */
function replacedTexts(files: Readonly<Record<string, string>>, edit: WorkspaceEdit): string[] {
  return edit.files.flatMap(({ file, edits }) => {
    const lines = (files[file] ?? "").split(/\r\n|\n|\r/);
    return edits.map(({ range }) => {
      expect(range.start.line, `${file}: one line`).toBe(range.end.line);
      return (lines[range.start.line] ?? "").slice(range.start.character, range.end.character);
    });
  });
}

interface ExampleCase {
  readonly kind: string;
  readonly key: ElementKey;
  readonly newId: string;
  readonly renamedKeys: RenamedKeys;
  /** A line of a file after the rename: the dot path with only the renamed segment changed. */
  readonly line?: readonly [file: string, text: string];
}

const CASES: readonly ExampleCase[] = [
  {
    kind: "a catalog system with its parts",
    key: "element:erp",
    newId: "sap",
    renamedKeys: {
      "element:erp": "element:sap",
      "element:erp.app": "element:sap.app",
      "element:erp.app.api": "element:sap.app.api",
      "element:erp.db": "element:sap.db",
      "element:erp.einkauf": "element:sap.einkauf",
      "element:erp.fibu": "element:sap.fibu",
      "element:erp.pps": "element:sap.pps",
      "element:erp.vertrieb": "element:sap.vertrieb",
    },
    line: ["departments/einkauf/einkauf.c4v", "    uses sap.einkauf, dms, lieferantenbewertung"],
  },
  {
    kind: "a module",
    key: "element:erp.einkauf",
    newId: "materialwirtschaft",
    renamedKeys: { "element:erp.einkauf": "element:erp.materialwirtschaft" },
    line: [
      "departments/einkauf/einkauf.c4v",
      "    uses erp.materialwirtschaft, dms, lieferantenbewertung",
    ],
  },
  {
    kind: "a masterData group",
    key: "data:material.dispo",
    newId: "disposition",
    renamedKeys: { "data:material.dispo": "data:material.disposition" },
  },
  {
    // Fields are keyed per object (spec 1.1, ADR-0040): renaming the object renames its fields'
    // keys too, renaming a group renames none of them.
    kind: "a masterData with groups and fields",
    key: "data:kunde",
    newId: "kundenstamm",
    renamedKeys: {
      "data:kunde": "data:kundenstamm",
      "data:kunde.kaufmaennisch": "data:kundenstamm.kaufmaennisch",
      "data:kunde.kontakt": "data:kundenstamm.kontakt",
      "field:kunde.branche": "field:kundenstamm.branche",
      "field:kunde.nummer": "field:kundenstamm.nummer",
    },
    line: ["catalog/masterdata.c4v", 'masterData kundenstamm "Kundenstamm" {'],
  },
  {
    kind: "a field in a group",
    key: "field:kunde.nummer",
    newId: "kundennummer",
    renamedKeys: { "field:kunde.nummer": "field:kunde.kundennummer" },
    line: ["catalog/masterdata.c4v", '    field kundennummer "Kundennummer" {'],
  },
  {
    // A table of a physical schema (spec 1.2): keys are id paths, so its columns' keys follow;
    // the physical name stays.
    kind: "a table of a physical schema",
    key: "schema:erp_dbo.rechnungskopf",
    newId: "kopf",
    renamedKeys: {
      "schema:erp_dbo.rechnungskopf": "schema:erp_dbo.kopf",
      "schema:erp_dbo.rechnungskopf.datum": "schema:erp_dbo.kopf.datum",
      "schema:erp_dbo.rechnungskopf.kunde": "schema:erp_dbo.kopf.kunde",
      "schema:erp_dbo.rechnungskopf.nummer": "schema:erp_dbo.kopf.nummer",
    },
    line: ["catalog/schemas/erp.c4v", '  table kopf "RECHNUNGSKOPF" {'],
  },
  {
    kind: "a column of a physical schema",
    key: "schema:erp_dbo.rechnungsposition.nettowert",
    newId: "netto",
    renamedKeys: {
      "schema:erp_dbo.rechnungsposition.nettowert": "schema:erp_dbo.rechnungsposition.netto",
    },
    line: [
      "catalog/schemas/erp.c4v",
      '    column netto "NETTO" { datatype "DECIMAL(15,2)"  maps rechnungsposition.nettowert }',
    ],
  },
  {
    // A field a column maps (spec 1.2): its `maps` follows, the column keeps its key.
    kind: "a field a column maps",
    key: "field:rechnung.datum",
    newId: "rechnungsdatum",
    renamedKeys: { "field:rechnung.datum": "field:rechnung.rechnungsdatum" },
    line: [
      "catalog/schemas/erp.c4v",
      '    column datum "RECHNUNGSDATUM" { datatype "DATE"  maps rechnung.rechnungsdatum }',
    ],
  },
  {
    kind: "a role",
    key: "role:einkauf.einkaeufer",
    newId: "sachbearbeiter_einkauf",
    renamedKeys: { "role:einkauf.einkaeufer": "role:einkauf.sachbearbeiter_einkauf" },
    line: ["departments/einkauf/einkauf.c4v", "      role sachbearbeiter_einkauf"],
  },
  {
    kind: "a local system",
    key: "element:einkauf.lieferantenbewertung",
    newId: "lieferantenrating",
    renamedKeys: {
      "element:einkauf.lieferantenbewertung": "element:einkauf.lieferantenrating",
    },
    line: ["departments/einkauf/einkauf.c4v", "    uses erp.einkauf, dms, lieferantenrating"],
  },
  {
    kind: "a capability",
    key: "capability:beschaffung",
    newId: "strategischer_einkauf",
    renamedKeys: { "capability:beschaffung": "capability:strategischer_einkauf" },
    line: ["departments/einkauf/einkauf.c4v", "    capabilities strategischer_einkauf"],
  },
  {
    // A global id declared in a department block (spec 1.1): its findings (C4V-KPI-001 and the
    // C4V-KPI-008 pair, which names it as `otherMeasure`) follow the new key, and so does the
    // `measures` of Geschäftsführung's report in another department's file.
    kind: "a measure",
    key: "measure:umsatz",
    newId: "vertriebsumsatz",
    renamedKeys: { "measure:umsatz": "measure:vertriebsumsatz" },
    line: [
      "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
      "    measures nettoumsatz, vertriebsumsatz",
    ],
  },
  {
    // A report's own key; its C4V-KPI-010 finding names it as `report`.
    kind: "a report",
    key: "report:schichtbericht",
    newId: "schichtreport",
    renamedKeys: { "report:schichtbericht": "report:schichtreport" },
    line: ["departments/produktion/produktion.c4v", '  report schichtreport "Schichtbericht" {'],
  },
  {
    // The report's `system` names it; the finding's `system` param follows.
    kind: "a local system a report runs on",
    key: "element:produktion.schichtplan",
    newId: "schichtplanung",
    renamedKeys: { "element:produktion.schichtplan": "element:produktion.schichtplanung" },
    line: ["departments/produktion/produktion.c4v", "    system schichtplanung"],
  },
  {
    // A role named in a report's `recipients`.
    kind: "a role a report's recipients name",
    key: "role:geschaeftsfuehrung.gf",
    newId: "geschaeftsleiter",
    renamedKeys: { "role:geschaeftsfuehrung.gf": "role:geschaeftsfuehrung.geschaeftsleiter" },
    line: [
      "departments/geschaeftsfuehrung/geschaeftsfuehrung.c4v",
      "    recipients geschaeftsleiter, vertrieb",
    ],
  },
];

describe("renameDeclaration on examples/muster-fertigung", () => {
  beforeAll(async () => {
    exampleLinked = await linkWorkspace(Object.entries(example));
    exampleFindings = findings(exampleLinked);
  });

  /** The rename of `key` to `newId`, round-tripped on the example's link. */
  function renamed(key: ElementKey, newId: string): Promise<RoundTrip> {
    return roundTrip(example, (before) => rename(before, key, newId), {
      // Renaming again finds no declaration with the old key.
      idempotent: false,
      linked: exampleLinked,
    });
  }

  describe.each(CASES)("$kind ($key → $newId)", ({ key, newId, renamedKeys, line }) => {
    const oldId = key.slice(key.lastIndexOf(".") + 1).replace(/^[a-z]+:/, "");
    let result: RoundTrip;
    beforeAll(async () => {
      result = await renamed(key, newId);
    });

    test("renamedKeys names the declaration and its parts", () => {
      expect(result.edit.renamedKeys).toEqual(renamedKeys);
    });

    test("no file is created or deleted", () => {
      expect(result.edit.creates).toEqual([]);
      expect(result.edit.deletes).toEqual([]);
    });

    test("every edit replaces exactly the old id with the new one", () => {
      const { edit } = result;
      expect(new Set(replacedTexts(example, edit))).toEqual(new Set([oldId]));
      expect(edit.files.flatMap(({ edits }) => edits.map(({ newText }) => newText))).toSatisfy(
        (texts: string[]) => texts.length > 0 && texts.every((text) => text === newId),
      );
    });

    test("applyTextEdits gives the files of the round trip", () => {
      for (const { file, edits } of result.edit.files) {
        expect(applyTextEdits(example[file] ?? "", edits)).toBe(result.files[file]);
      }
    });

    if (line !== undefined) {
      test("the dot path changes only the renamed segment", () => {
        expect(result.files[line[0]]?.split("\n")).toContain(line[1]);
      });
    }

    test("the findings are the old ones, mapped through renamedKeys", () => {
      const delta = diagnosticsDelta(exampleFindings, findings(result.linked), { renamedKeys });
      expect(delta.introduced).toEqual([]);
      expect(delta.resolved).toEqual([]);
    });
  });

  test("without renamedKeys the delta sees a local's review finding go and come", async () => {
    const { linked } = await renamed("element:einkauf.lieferantenbewertung", "rating");
    const delta = diagnosticsDelta(exampleFindings, findings(linked));
    expect(delta.introduced.map(({ code, target }) => `${code} ${target}`)).toEqual([
      "C4V-LOC-001 element:einkauf.rating",
    ]);
  });
});

describe("renameDeclaration: dot paths and scopes", () => {
  const files = {
    "catalog/systems.c4v": [
      'system erp "ERP" {',
      '  container app "App" {',
      '    component api "API"',
      "  }",
      '  container db "DB"',
      "  app -> db",
      "  app.api -> db // inside the system: relative path",
      "}",
      'actor kunde "Kunde" { uses erp.app, erp }',
      "",
    ].join("\n"),
  };

  test("a container renames only its own segment, in relative and full paths", async () => {
    const { files: after, edit } = await roundTrip(
      files,
      (linked) => rename(linked, "element:erp.app", "server"),
      { idempotent: false },
    );
    expect(after["catalog/systems.c4v"]).toBe(
      [
        'system erp "ERP" {',
        '  container server "App" {',
        '    component api "API"',
        "  }",
        '  container db "DB"',
        "  server -> db",
        "  server.api -> db // inside the system: relative path",
        "}",
        'actor kunde "Kunde" { uses erp.server, erp }',
        "",
      ].join("\n"),
    );
    expect(edit.renamedKeys).toEqual({
      "element:erp.app": "element:erp.server",
      "element:erp.app.api": "element:erp.server.api",
    });
  });

  test("a soft keyword is a valid new id, and the rename goes back (spec §2)", async () => {
    const { files: after, edit } = await roundTrip(
      files,
      (linked) => rename(linked, "element:erp.app", "field"),
      { idempotent: false },
    );
    expect(after["catalog/systems.c4v"]).toContain('  container field "App" {');
    expect(after["catalog/systems.c4v"]).toContain("  field.api -> db");
    expect(after["catalog/systems.c4v"]).toContain("uses erp.field, erp");
    expect(edit.renamedKeys).toMatchObject({ "element:erp.app": "element:erp.field" });
    const { files: back } = await roundTrip(
      after,
      (linked) => rename(linked, "element:erp.field", "app"),
      { idempotent: false },
    );
    expect(back).toEqual(files);
  });

  test("a word spec 1.2 adds is a valid new id too (spec §2)", async () => {
    const { files: after, edit } = await roundTrip(
      files,
      (linked) => rename(linked, "element:erp.app", "schema"),
      { idempotent: false },
    );
    expect(after["catalog/systems.c4v"]).toContain('  container schema "App" {');
    expect(after["catalog/systems.c4v"]).toContain("  schema.api -> db");
    expect(after["catalog/systems.c4v"]).toContain("uses erp.schema, erp");
    expect(edit.renamedKeys).toMatchObject({ "element:erp.app": "element:erp.schema" });
  });

  test("a component renames only the last segment", async () => {
    const { files: after } = await roundTrip(
      files,
      (linked) => rename(linked, "element:erp.app.api", "rest"),
      { idempotent: false },
    );
    expect(after["catalog/systems.c4v"]).toContain("  app.rest -> db");
  });

  describe("the prefix of an unresolved dot path", () => {
    const unresolved = {
      "catalog/systems.c4v": [
        'system erp "ERP" {',
        '  container app "App"',
        "  app.fehlt -> app",
        "}",
        'masterData erp "ERP-Stamm" {}',
        'actor kunde "Kunde" { uses erp.fehlt, erp.app.fehlt, crm.fehlt }',
        'interface erp_crm erp -> erp.app "Export" { carries erp.fehlt }',
        "",
      ].join("\n"),
      "departments/einkauf/einkauf.c4v": [
        'department einkauf "Einkauf" {',
        '  local system liste "Liste" {}',
        "  uses liste.fehlt, erp.fehlt",
        "}",
        'department vertrieb "Vertrieb" { uses einkauf.liste.fehlt }',
        "",
      ].join("\n"),
    };

    async function renamedUnresolved(key: ElementKey, newId: string) {
      const before = await linkWorkspace(Object.entries(unresolved));
      const round = await roundTrip(unresolved, (linked) => rename(linked, key, newId), {
        idempotent: false,
        linked: before,
      });
      return { ...round, before };
    }

    test("renaming erp to sap rewrites erp.foo to sap.foo; the reference stays unresolved", async () => {
      const { files: after, edit, linked, before } = await renamedUnresolved("element:erp", "sap");
      expect(after["catalog/systems.c4v"]).toBe(
        [
          'system sap "ERP" {',
          '  container app "App"',
          "  app.fehlt -> app",
          "}",
          'masterData erp "ERP-Stamm" {}',
          'actor kunde "Kunde" { uses sap.fehlt, sap.app.fehlt, crm.fehlt }',
          'interface erp_crm sap -> sap.app "Export" { carries erp.fehlt }',
          "",
        ].join("\n"),
      );
      expect(after["departments/einkauf/einkauf.c4v"]).toContain("uses liste.fehlt, sap.fehlt");
      const unresolvedCount = (workspace: LinkedWorkspace) =>
        workspace.diagnostics.filter(({ code }) => code === "C4V-REF-001").length;
      expect(unresolvedCount(linked)).toBe(unresolvedCount(before));
      const delta = diagnosticsDelta(findings(before), findings(linked), {
        renamedKeys: edit.renamedKeys,
      });
      expect(delta.introduced).toEqual([]);
    });

    test("a part's segment, relative paths inside the system included", async () => {
      const { files: after } = await renamedUnresolved("element:erp.app", "server");
      expect(after["catalog/systems.c4v"]).toContain("  server.fehlt -> server\n");
      expect(after["catalog/systems.c4v"]).toContain(
        "uses erp.fehlt, erp.server.fehlt, crm.fehlt }",
      );
    });

    test("a local's segment, by the department-relative and the full path", async () => {
      const { files: after } = await renamedUnresolved("element:einkauf.liste", "tabelle");
      expect(after["departments/einkauf/einkauf.c4v"]).toBe(
        [
          'department einkauf "Einkauf" {',
          '  local system tabelle "Liste" {}',
          "  uses tabelle.fehlt, erp.fehlt",
          "}",
          'department vertrieb "Vertrieb" { uses einkauf.tabelle.fehlt }',
          "",
        ].join("\n"),
      );
    });

    test("a prefix of another namespace stays (carries erp.fehlt names the masterData)", async () => {
      const { files: after } = await renamedUnresolved("data:erp", "erp_stamm");
      expect(after["catalog/systems.c4v"]).toContain("{ carries erp_stamm.fehlt }");
      expect(after["catalog/systems.c4v"]).toContain("uses erp.fehlt, erp.app.fehlt, crm.fehlt }");
    });
  });

  test("a reference of the wrong kind (C4V-REF-002) is no unresolved prefix", async () => {
    const files = {
      "catalog/systems.c4v": [
        'system erp "ERP" {}',
        'masterData erp "ERP-Stamm" { group kopf "Kopf" }',
        'actor kunde "Kunde" { uses erp.kopf }',
        "",
      ].join("\n"),
    };
    const { files: after } = await roundTrip(
      files,
      (linked) => rename(linked, "element:erp", "sap"),
      {
        idempotent: false,
      },
    );
    expect(after["catalog/systems.c4v"]).toContain("{ uses erp.kopf }");
  });

  describe("a reference of a kind its position rejects (C4V-REF-002)", () => {
    const wrongKind = {
      "catalog/data.c4v": [
        'system crm "CRM" {}',
        'system erp "ERP" {',
        '  container app "App"',
        "  app -> crm",
        "}",
        'masterData erp "ERP-Stamm" { group kopf "Kopf" }',
        'actor kunde "Kunde" { uses erp.kopf, erp.app }',
        "",
      ].join("\n"),
      "departments/einkauf/einkauf.c4v": [
        'department einkauf "Einkauf" {',
        '  local masterData liste "Liste" { group blatt "Blatt" }',
        "  uses liste.blatt, erp.kopf",
        "}",
        'department vertrieb "Vertrieb" { uses einkauf.liste.blatt }',
        "",
      ].join("\n"),
    };

    /** The C4V-REF-002 findings as `reference → named`. */
    const wrongKinds = (workspace: LinkedWorkspace) =>
      workspace.diagnostics
        .filter(({ code }) => code === "C4V-REF-002")
        .map(({ params }) => `${String(params.reference)} → ${String(params.named)}`)
        .sort();

    async function renamedWrongKind(key: ElementKey, newId: string) {
      const before = await linkWorkspace(Object.entries(wrongKind));
      const round = await roundTrip(wrongKind, (linked) => rename(linked, key, newId), {
        idempotent: false,
        linked: before,
      });
      // The gate's comparison (linking, merge, rules): the rename alone changes nothing.
      const delta = diagnosticsDelta(findings(before), findings(round.linked), {
        renamedKeys: round.edit.renamedKeys,
      });
      expect(delta).toEqual({ introduced: [], resolved: [] });
      expect(before.diagnostics.map(({ code }) => code).sort()).toEqual(
        round.linked.diagnostics.map(({ code }) => code).sort(),
      );
      return { ...round, before };
    }

    test("the fixture: five wrong kinds, each naming its declaration", async () => {
      expect(wrongKinds(await linkWorkspace(Object.entries(wrongKind)))).toEqual([
        "crm → element:crm",
        "einkauf.liste.blatt → data:einkauf.liste.blatt",
        "erp.kopf → data:erp.kopf",
        "erp.kopf → data:erp.kopf",
        "liste.blatt → data:einkauf.liste.blatt",
      ]);
    });

    test("renaming the masterData rewrites the text of another namespace; it stays C4V-REF-002", async () => {
      const { files: after, linked } = await renamedWrongKind("data:erp", "erp_stamm");
      expect(after["catalog/data.c4v"]).toBe(
        [
          'system crm "CRM" {}',
          'system erp "ERP" {',
          '  container app "App"',
          "  app -> crm",
          "}",
          'masterData erp_stamm "ERP-Stamm" { group kopf "Kopf" }',
          'actor kunde "Kunde" { uses erp_stamm.kopf, erp.app }',
          "",
        ].join("\n"),
      );
      expect(after["departments/einkauf/einkauf.c4v"]).toContain(
        "  uses liste.blatt, erp_stamm.kopf\n",
      );
      expect(wrongKinds(linked)).toContain("erp_stamm.kopf → data:erp_stamm.kopf");
    });

    test("the last segment: renaming the group", async () => {
      const { files: after } = await renamedWrongKind("data:erp.kopf", "head");
      expect(after["catalog/data.c4v"]).toContain('{ group head "Kopf" }');
      expect(after["catalog/data.c4v"]).toContain("{ uses erp.head, erp.app }");
      expect(after["departments/einkauf/einkauf.c4v"]).toContain("  uses liste.blatt, erp.head\n");
    });

    test("a local's segment, by the department-relative and the full path", async () => {
      const { files: after } = await renamedWrongKind("data:einkauf.liste", "tabelle");
      expect(after["departments/einkauf/einkauf.c4v"]).toBe(
        [
          'department einkauf "Einkauf" {',
          '  local masterData tabelle "Liste" { group blatt "Blatt" }',
          "  uses tabelle.blatt, erp.kopf",
          "}",
          'department vertrieb "Vertrieb" { uses einkauf.tabelle.blatt }',
          "",
        ].join("\n"),
      );
    });

    test("a namesake of the position's namespace keeps the text (uses erp.kopf names the masterData)", async () => {
      const { files: after } = await renamedWrongKind("element:erp", "sap");
      expect(after["catalog/data.c4v"]).toContain("{ uses erp.kopf, sap.app }");
      expect(after["departments/einkauf/einkauf.c4v"]).toBe(
        wrongKind["departments/einkauf/einkauf.c4v"],
      );
    });

    test("a report's measures position: the wrong kind is rewritten with its declaration and stays C4V-REF-002", async () => {
      const files = {
        "departments/controlling/controlling.c4v": [
          'department controlling "Controlling" {',
          '  role controller "Controller"',
          '  report r "R" { measures controller }',
          "}",
          "",
        ].join("\n"),
      };
      const before = await linkWorkspace(Object.entries(files));
      const round = await roundTrip(
        files,
        (linked) => rename(linked, "role:controlling.controller", "controllerin"),
        { idempotent: false, linked: before },
      );
      expect(round.files["departments/controlling/controlling.c4v"]).toContain(
        "measures controllerin }",
      );
      expect(wrongKinds(round.linked)).toHaveLength(1);
    });

    test("a field in a data position (spec 1.1): its object's and its own rename rewrite it; it stays C4V-REF-002", async () => {
      const files = {
        "catalog/data.c4v": [
          'system erp "ERP" {}',
          'system crm "CRM" {}',
          'masterData kunde "Kunde" {',
          '  group kontakt "Kontakt" {',
          "    leading crm",
          '    field nummer "Nummer"',
          "  }",
          "}",
          'transactionData rechnung "Rechnung" { field datum "Datum" }',
          'interface crm_erp crm -> erp "Kunden" { carries kunde, kunde.nummer, rechnung.datum }',
          "",
        ].join("\n"),
      };
      const before = await linkWorkspace(Object.entries(files));
      expect(wrongKinds(before)).toEqual([
        "kunde.nummer → field:kunde.nummer",
        "rechnung.datum → field:rechnung.datum",
      ]);
      const object = await roundTrip(files, (linked) => rename(linked, "data:kunde", "debitor"), {
        idempotent: false,
        linked: before,
      });
      expect(object.edit.renamedKeys).toEqual({
        "data:kunde": "data:debitor",
        "data:kunde.kontakt": "data:debitor.kontakt",
        "field:kunde.nummer": "field:debitor.nummer",
      });
      expect(object.files["catalog/data.c4v"]).toContain(
        "carries debitor, debitor.nummer, rechnung.datum }",
      );
      expect(wrongKinds(object.linked)).toContain("debitor.nummer → field:debitor.nummer");
      const field = await roundTrip(
        files,
        (linked) => rename(linked, "field:rechnung.datum", "rechnungsdatum"),
        { idempotent: false, linked: before },
      );
      expect(field.edit.renamedKeys).toEqual({
        "field:rechnung.datum": "field:rechnung.rechnungsdatum",
      });
      expect(field.files["catalog/data.c4v"]).toContain('{ field rechnungsdatum "Datum" }');
      expect(field.files["catalog/data.c4v"]).toContain(
        "carries kunde, kunde.nummer, rechnung.rechnungsdatum }",
      );
      // A group's rename leaves the fields' keys and their references alone.
      const group = await roundTrip(
        files,
        (linked) => rename(linked, "data:kunde.kontakt", "stamm"),
        { idempotent: false, linked: before },
      );
      expect(group.edit.renamedKeys).toEqual({ "data:kunde.kontakt": "data:kunde.stamm" });
      expect(group.files["catalog/data.c4v"]).toContain("carries kunde, kunde.nummer,");
      expect(wrongKinds(group.linked)).toHaveLength(2);
    });

    test("a resolved target of the wrong kind follows as before; its finding is no new one", async () => {
      const { files: after, linked } = await renamedWrongKind("element:crm", "salesforce");
      expect(after["catalog/data.c4v"]).toContain("  app -> salesforce\n");
      expect(wrongKinds(linked)).toContain("salesforce → element:salesforce");
    });
  });

  test("every copy of a duplicated id is renamed (C4V-ID-001 stays, under the new key)", async () => {
    const duplicated = {
      "catalog/a.c4v": 'system crm "CRM A" {}\n',
      "catalog/b.c4v": 'system crm "CRM B" {}\nactor kunde "Kunde" { uses crm }\n',
    };
    const { files: after, edit } = await roundTrip(
      duplicated,
      (linked) => rename(linked, "element:crm", "salesforce"),
      { idempotent: false },
    );
    expect(after).toEqual({
      "catalog/a.c4v": 'system salesforce "CRM A" {}\n',
      "catalog/b.c4v": 'system salesforce "CRM B" {}\nactor kunde "Kunde" { uses salesforce }\n',
    });
    expect(edit.renamedKeys).toEqual({ "element:crm": "element:salesforce" });
  });

  test("the same id is an empty plan", async () => {
    const edit = await rename(await linkWorkspace(Object.entries(files)), "element:erp", "erp");
    expect(edit).toEqual({ files: [], creates: [], deletes: [], renamedKeys: {} });
  });
});

describe("renameDeclaration refuses", () => {
  const department = {
    "departments/einkauf/einkauf.c4v": [
      'department einkauf "Einkauf" {',
      '  role einkaeufer "Einkäufer" {}',
      '  local system liste "Liste.xlsx" {}',
      '  local system tool "Tool" {}',
      '  role planer "Planer" { uses liste, erp }',
      "}",
      "",
    ].join("\n"),
    "catalog/systems.c4v": 'system erp "ERP" {}\nsystem crm "CRM" {}\n',
  };

  test("an unknown key", async () => {
    expect(await refusal(department, "element:nope", "x")).toEqual({
      reason: "not_found",
      params: { key: "element:nope" },
    });
  });

  test("a department", async () => {
    expect(await refusal(department, "org:einkauf", "beschaffung")).toEqual({
      reason: "department_id",
      params: { key: "org:einkauf" },
    });
  });

  test.each([
    ["1erp", undefined],
    ["mein-erp", "mein_erp"],
    ["Mein ERP", "mein_erp"],
    ["system", undefined],
    ["", undefined],
  ])("the invalid id %j", async (newId, suggestion) => {
    expect(await refusal(department, "element:erp", newId)).toEqual({
      reason: "invalid_id",
      params: { id: newId, ...(suggestion === undefined ? {} : { suggestion }) },
    });
  });

  test("a key that is declared already, parts and department-scoped ids included", async () => {
    expect(await refusal(department, "element:erp", "crm")).toEqual({
      reason: "id_taken",
      params: { id: "crm", key: "element:crm" },
    });
    expect(await refusal(department, "element:einkauf.liste", "tool")).toEqual({
      reason: "id_taken",
      params: { id: "tool", key: "element:einkauf.tool" },
    });
    expect(await refusal(department, "role:einkauf.einkaeufer", "planer")).toEqual({
      reason: "id_taken",
      params: { id: "planer", key: "role:einkauf.planer" },
    });
  });

  test("a top-level element named like a department (C4V-ID-003)", async () => {
    expect(await refusal(department, "element:crm", "einkauf")).toEqual({
      reason: "id_taken",
      params: { id: "einkauf", key: "org:einkauf" },
    });
  });

  test("a top-level data object named like a department (C4V-ID-003)", async () => {
    const files = {
      ...department,
      "catalog/data.c4v": 'masterData kunde "Kunde" {\n  group basis "Basis" {}\n}\n',
    };
    expect(await refusal(files, "data:kunde", "einkauf")).toEqual({
      reason: "id_taken",
      params: { id: "einkauf", key: "org:einkauf" },
    });
    // A group's id is no top-level id: `kunde.einkauf` shares no path with the department.
    expect(await refusal(files, "data:kunde.basis", "einkauf")).not.toHaveProperty("reason");
  });

  test("a catalog id that a department-local id would shadow", async () => {
    // `uses erp` inside einkauf would resolve to the local `liste`'s new namesake.
    expect(await refusal(department, "element:erp", "liste")).toEqual({
      reason: "reference_conflict",
      params: { file: "departments/einkauf/einkauf.c4v", reference: "liste" },
    });
  });

  test("a local id that would capture a reference to a catalog element", async () => {
    // `uses erp` inside einkauf would now resolve to the renamed local.
    expect(await refusal(department, "element:einkauf.tool", "erp")).toEqual({
      reason: "reference_conflict",
      params: { file: "departments/einkauf/einkauf.c4v", reference: "erp" },
    });
  });

  test("a part that would capture a reference inside its system", async () => {
    const files = {
      "catalog/systems.c4v": [
        'system crm "CRM" {}',
        'system erp "ERP" {',
        '  container app "App"',
        '  container db "DB"',
        "  app -> db",
        "  app -> crm // C4V-REF-002, but it names the system crm",
        "}",
        "",
      ].join("\n"),
    };
    expect(await refusal(files, "element:erp.db", "crm")).toEqual({
      reason: "reference_conflict",
      params: { file: "catalog/systems.c4v", reference: "crm" },
    });
    expect(await refusal(files, "element:erp.app", "db")).toEqual({
      reason: "id_taken",
      params: { id: "db", key: "element:erp.db" },
    });
  });

  test("an unresolved reference that the new id would resolve", async () => {
    const files = {
      "catalog/systems.c4v": 'system erp "ERP" {}\nactor kunde "Kunde" { uses sap }\n',
    };
    expect(await refusal(files, "element:erp", "sap")).toEqual({
      reason: "reference_conflict",
      params: { file: "catalog/systems.c4v", reference: "sap" },
    });
  });

  test("a reference that the new id would turn into another finding", async () => {
    const files = {
      "model/all.c4v": [
        'department sap "SAP" { role kopf "Kopf" }',
        'system crm "CRM" { module kopf "Kopf" }',
        'masterData erp "ERP-Stamm" { group kopf "Kopf" }',
        'actor kunde "Kunde" { uses erp.kopf }',
        'actor lieferant "Lieferant" { uses stamm }',
        "",
      ].join("\n"),
    };
    // `uses stamm` names nothing (C4V-REF-001) and would name the masterData (C4V-REF-002).
    expect(await refusal(files, "data:erp", "stamm")).toEqual({
      reason: "reference_conflict",
      params: { file: "model/all.c4v", reference: "stamm" },
    });
    // `uses erp.kopf` names the group and would name the module crm.kopf, declared first.
    expect(await refusal(files, "data:erp", "crm")).toEqual({
      reason: "reference_conflict",
      params: { file: "model/all.c4v", reference: "crm.kopf" },
    });
    // A department's id is refused before that: `sap.kopf` would be the role and the group.
    expect(await refusal(files, "data:erp", "sap")).toEqual({
      reason: "id_taken",
      params: { id: "sap", key: "org:sap" },
    });
    expect(isRenameFailure(await refusal(files, "data:erp", "erp_stamm"))).toBe(false);
  });

  test("a file to edit with a syntax error", async () => {
    const files = {
      "catalog/systems.c4v": 'system erp "ERP" {}\n',
      "catalog/actors.c4v": 'actor kunde "Kunde" { uses erp }\nactor {\n',
    };
    expect(await refusal(files, "element:erp", "sap")).toEqual({
      reason: "file_has_errors",
      params: { file: "catalog/actors.c4v" },
    });
  });

  test("the reasons are a closed list", () => {
    expect(RENAME_FAILURE_REASONS).toEqual([
      "not_found",
      "bpmn_id",
      "department_id",
      "invalid_id",
      "id_taken",
      "reference_conflict",
      "file_has_errors",
      "file_unreadable",
    ]);
  });

  test("the reserved words are the grammar's 57 identifier-like keywords", () => {
    expect(reservedWords().size).toBe(57);
    for (const word of ["system", "manual", "masterData", "maintainedBy", "zone"]) {
      expect(reservedWords().has(word), word).toBe(true);
    }
    expect(reservedWords().has("systems")).toBe(false);
    // The soft keywords of spec 1.1 are keywords of the grammar, but no reserved words.
    for (const word of SOFT_KEYWORDS) expect(reservedWords().has(word), word).toBe(false);
  });
});

describe("renameTargetAt (prepareRename)", () => {
  const files = {
    "catalog/systems.c4v": 'system erp "ERP" {\n  module pps "PPS"\n}\n',
    "departments/vertrieb/vertrieb.c4v": [
      'department vertrieb "Vertrieb" {',
      '  role innendienst "Innendienst" { uses erp.pps }',
      '  process o2c "Order to Cash" {',
      '    bpmn "o2c.bpmn"',
      '    lane "Lane_1" { role innendienst }',
      '    step "Task_1" { system erp }',
      "  }",
      "}",
      "",
    ].join("\n"),
  };
  const linked = linkWorkspace(Object.entries(files));
  const at = async (file: keyof typeof files, line: number, character: number) =>
    renameTargetAt(await linked, file, { line, character });

  test("a declared id", async () => {
    expect(await at("catalog/systems.c4v", 0, 8)).toEqual({
      key: "element:erp",
      id: "erp",
      range: { start: { line: 0, character: 7 }, end: { line: 0, character: 10 } },
    });
    // At the end of the identifier, as editors send it after a double click.
    expect(await at("catalog/systems.c4v", 1, 12)).toMatchObject({ key: "element:erp.pps" });
  });

  test("each segment of a dot path names its own declaration", async () => {
    const file = "departments/vertrieb/vertrieb.c4v";
    expect(await at(file, 1, 41)).toEqual({
      key: "element:erp",
      id: "erp",
      range: { start: { line: 1, character: 40 }, end: { line: 1, character: 43 } },
    });
    expect(await at(file, 1, 45)).toEqual({
      key: "element:erp.pps",
      id: "pps",
      range: { start: { line: 1, character: 44 }, end: { line: 1, character: 47 } },
    });
    expect(await at(file, 4, 28)).toMatchObject({ key: "role:vertrieb.innendienst" });
    expect(await at(file, 2, 12)).toMatchObject({ key: "process:o2c" });
  });

  test("refuses BPMN ids, departments, keywords and strings", async () => {
    const file = "departments/vertrieb/vertrieb.c4v";
    expect(await at(file, 4, 11)).toEqual({ reason: "bpmn_id", params: { id: "Lane_1" } });
    expect(await at(file, 5, 11)).toEqual({ reason: "bpmn_id", params: { id: "Task_1" } });
    expect(await at(file, 0, 13)).toEqual({
      reason: "department_id",
      params: { key: "org:vertrieb" },
    });
    expect(await at(file, 0, 3)).toEqual({ reason: "not_found", params: { file } });
    expect(await at(file, 0, 25)).toEqual({ reason: "not_found", params: { file } });
    expect(await at(file, 40, 0)).toEqual({ reason: "not_found", params: { file } });
    expect(await at(file, 0, 400)).toEqual({ reason: "not_found", params: { file } });
  });
});
