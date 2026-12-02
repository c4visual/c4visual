import { readdirSync, readFileSync } from "node:fs";
import type {
  AddColumn,
  AddSchema,
  AddTable,
  EditOperation,
  SetColumnField,
  SetSchemaField,
  SetTableField,
} from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { type LinkedWorkspace, linkWorkspace, planOperation } from "../src/index.js";
import { roundTrip } from "./edit-helpers.js";
import { findings, modelOf, planned } from "./field-edit-helpers.js";
import { link } from "./link-helpers.js";

// The schema operations (ADR-0022 update 2026-11-29, ADR-0042): physical schemas,
// tables and columns through the round-trip harness (targeted edits, formatting and comments
// kept, no new SYN or REF finding, the setters idempotent), then on the golden example with no
// new finding at all.

const SYSTEMS = "catalog/systems.c4v";
const DATA = "catalog/data.c4v";
const SCHEMAS = "catalog/schemas/erp.c4v";
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";

const FILES: Readonly<Record<string, string>> = {
  [SYSTEMS]: [
    'system erp "ERP" {',
    '  module fi "Finanzen"',
    '  container db "ERP-Datenbank" { technology "Microsoft SQL Server" }',
    "}",
    'system crm "CRM" {}',
    "",
  ].join("\n"),
  [DATA]: [
    'masterData kunde "Kunde" {',
    "  leading erp",
    '  field nummer "Kundennummer" { key }',
    '  field branche "Branche" { type code }',
    "}",
    "",
    'transactionData rechnung "Rechnung" {',
    "  origin erp",
    '  field nummer "Rechnungsnummer" { key }',
    '  field datum "Rechnungsdatum" { type date }',
    '  field kunde "Kunde" { references kunde }',
    "}",
    "",
  ].join("\n"),
  [SCHEMAS]: [
    "// Physical schemas of the ERP.",
    "",
    'schema erp_dbo "dbo" {',
    "  system erp.db // SQL Server",
    '  database "ERPDB"',
    "",
    "  // The invoice header.",
    '  table kopf "RECHNUNGSKOPF" {',
    "    holds rechnung",
    '    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }',
    '    column datum "RECHNUNGSDATUM" { datatype "DATE" }',
    "  }",
    '  table werk "WERK"',
    "}",
    "",
  ].join("\n"),
  [VERTRIEB]: [
    'department vertrieb "Vertrieb" {',
    '  local system liste "Kundenliste.xlsx" {}',
    '  local masterData notiz "Notiz" {',
    "    leading liste",
    '    field text "Text"',
    "  }",
    "}",
    "",
  ].join("\n"),
};

/** The plan's refusal (`{ reason, params }`), or `undefined` for a plan. */
function refusal(linked: LinkedWorkspace, operation: EditOperation): unknown {
  const result = planOperation(linked, operation);
  return "reason" in result ? result : undefined;
}

const addSchema = (fields: Omit<AddSchema, "op">): AddSchema => ({ op: "addSchema", ...fields });
const addTable = (fields: Omit<AddTable, "op" | "schema">): AddTable => ({
  op: "addTable",
  schema: "schema:erp_dbo",
  ...fields,
});
const addColumn = (fields: Omit<AddColumn, "op" | "table">): AddColumn => ({
  op: "addColumn",
  table: "schema:erp_dbo.kopf",
  ...fields,
});
const setSchema = (fields: Omit<SetSchemaField, "op" | "schema">): SetSchemaField => ({
  op: "setSchemaField",
  schema: "schema:erp_dbo",
  ...fields,
});
const setTable = (
  fields: Omit<SetTableField, "op" | "table">,
  table: SetTableField["table"] = "schema:erp_dbo.kopf",
): SetTableField => ({ op: "setTableField", table, ...fields });
const setColumn = (
  fields: Omit<SetColumnField, "op" | "column">,
  column: SetColumnField["column"] = "schema:erp_dbo.kopf.datum",
): SetColumnField => ({ op: "setColumnField", column, ...fields });

describe("the schema operations on a small catalog", () => {
  // The fixture is linked once for these cases.
  let before: LinkedWorkspace;
  beforeAll(async () => {
    before = await link(FILES);
  });
  const add = (operation: EditOperation) =>
    roundTrip(FILES, planned(operation), { linked: before, idempotent: false });
  const set = (operation: EditOperation) =>
    roundTrip(FILES, planned(operation), { linked: before });

  test("addSchema creates catalog/schemas/<system>.c4v with its statements in the example's order", async () => {
    const result = await add(
      addSchema({
        name: "sales",
        system: "element:crm",
        description: "Vertriebsdaten",
        database: "CRMDB",
        landing: { database: "BIDW", schema: "raw_crm" },
        dialect: "postgres",
        caveats: ["Nur aktive Kunden.", "Nur aktive Kunden."],
      }),
    );
    expect(result.edit.creates).toEqual([
      {
        file: "catalog/schemas/crm.c4v",
        text: [
          'schema crm_sales "sales" {',
          '  description "Vertriebsdaten"',
          "  system crm",
          '  database "CRMDB"',
          '  landing "BIDW" "raw_crm"',
          "  dialect postgres",
          '  caveat "Nur aktive Kunden."',
          "}",
          "",
        ].join("\n"),
      },
    ]);
    const schema = modelOf(result.linked).elements["schema:crm_sales"];
    expect(schema).toMatchObject({ kind: "schema", name: "sales", system: "element:crm" });
  });

  test("addSchema goes beside its id neighbour in the system's file, or into the file it names", async () => {
    const result = await add(
      addSchema({ id: "erp_archiv", name: "archiv", system: "element:erp.db" }),
    );
    expect(result.files[SCHEMAS]).toBe(
      FILES[SCHEMAS]?.replace(
        "// Physical schemas of the ERP.\n\n",
        '// Physical schemas of the ERP.\n\nschema erp_archiv "archiv" {\n  system erp.db\n}\n\n',
      ),
    );
    const named = await add(
      addSchema({ name: "report", system: "element:erp.db", file: "catalog/dwh.c4v" }),
    );
    expect(named.edit.creates.map(({ file, text }) => [file, text])).toEqual([
      ["catalog/dwh.c4v", 'schema erp_report "report" {\n  system erp.db\n}\n'],
    ]);
  });

  test("addSchema refuses a file outside the catalog, a taken id, a module, a local system and an unknown dialect", () => {
    expect(
      refusal(before, addSchema({ name: "x", system: "element:erp", file: VERTRIEB })),
    ).toEqual({ reason: "not_found", params: { file: VERTRIEB } });
    // Without an id the next free one is suggested; a given one that is taken refuses.
    expect(
      planOperation(before, addSchema({ name: "dbo", system: "element:erp.db" })),
    ).toMatchObject({ files: [{ file: SCHEMAS }] });
    expect(
      refusal(before, addSchema({ id: "erp_dbo", name: "dbo", system: "element:erp.db" })),
    ).toEqual({
      reason: "id_taken",
      params: { id: "erp_dbo", element: "schema:erp_dbo", suggestion: "erp_dbo_2" },
    });
    expect(refusal(before, addSchema({ name: "fi", system: "element:erp.fi" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "element:erp.fi" },
    });
    expect(refusal(before, addSchema({ name: "x", system: "element:vertrieb.liste" }))).toEqual({
      reason: "depends_on_local",
      params: { element: "schema:vertrieb_x", local: "element:vertrieb.liste" },
    });
    expect(
      refusal(before, addSchema({ name: "x", system: "element:erp", dialect: "mysql" as never })),
    ).toEqual({ reason: "wrong_kind", params: { dialect: "mysql" } });
  });

  test("addTable carries its columns: one line each, a block for a caveat, in id order among the tables", async () => {
    const result = await add(
      addTable({
        name: "RECHNUNGSPOS",
        holds: ["data:rechnung"],
        loadsFrom: ["schema:erp_dbo.kopf"],
        dbt: "stg_position",
        caveats: ["Ohne Storno."],
        columns: [
          { name: "RECHNUNG_NR", key: true, maps: ["field:rechnung.nummer"] },
          {
            name: "KUNDE",
            datatype: "INT",
            references: "schema:erp_dbo.kopf.nummer",
            caveats: ["Alt."],
          },
          { name: "POS" },
        ],
      }),
    );
    // `rechnungspos` follows `kopf`, the greatest smaller id, before `werk`.
    expect(result.files[SCHEMAS]).toBe(
      FILES[SCHEMAS]?.replace(
        "  }\n  table werk",
        [
          "  }",
          '  table rechnungspos "RECHNUNGSPOS" {',
          "    holds rechnung",
          "    loadsFrom kopf",
          '    dbt "stg_position"',
          '    caveat "Ohne Storno."',
          '    column rechnung_nr "RECHNUNG_NR" { key  maps rechnung.nummer }',
          '    column kunde "KUNDE" {',
          "      references kopf.nummer",
          '      datatype "INT"',
          '      caveat "Alt."',
          "    }",
          '    column pos "POS"',
          "  }",
          "  table werk",
        ].join("\n"),
      ),
    );
    const model = modelOf(result.linked);
    expect(model.elements["schema:erp_dbo.rechnungspos"]).toMatchObject({
      holds: ["data:rechnung"],
      loadsFrom: ["schema:erp_dbo.kopf"],
      dbt: "stg_position",
    });
    expect(model.elements["schema:erp_dbo.rechnungspos.kunde"]).toMatchObject({
      references: "schema:erp_dbo.kopf.nummer",
      datatype: "INT",
      caveats: ["Alt."],
    });
    // A table without statements and columns is brace-less; the smallest id goes first.
    const bare = await add(addTable({ name: "ARTIKEL", holds: ["site"] }));
    expect(bare.files[SCHEMAS]).toContain(
      '  database "ERPDB"\n\n  table artikel "ARTIKEL" {\n    holds site\n  }\n  // The invoice header.',
    );
  });

  test("addTable and addColumn suggest free ids and refuse taken, reserved and local ones", async () => {
    const result = await add(
      addTable({ name: "Kopf", columns: [{ name: "A-1" }, { name: "A 1" }] }),
    );
    expect(result.files[SCHEMAS]).toContain(
      '  table kopf_2 "Kopf" {\n    column a_1 "A-1"\n    column a_1_2 "A 1"\n  }\n',
    );
    expect(refusal(before, addTable({ id: "kopf", name: "K" }))).toEqual({
      reason: "id_taken",
      params: { id: "kopf", element: "schema:erp_dbo.kopf", suggestion: "kopf_2" },
    });
    expect(refusal(before, addColumn({ id: "system", name: "S" }))).toEqual({
      reason: "invalid_id",
      params: { id: "system", suggestion: "system_2" },
    });
    expect(refusal(before, addColumn({ id: "nummer", name: "N" }))).toMatchObject({
      reason: "id_taken",
      params: { element: "schema:erp_dbo.kopf.nummer" },
    });
    expect(refusal(before, addTable({ name: "N", holds: ["data:vertrieb.notiz"] }))).toEqual({
      reason: "depends_on_local",
      params: { element: "schema:erp_dbo.n", local: "data:vertrieb.notiz" },
    });
    expect(refusal(before, addColumn({ name: "T", maps: ["field:vertrieb.notiz.text"] }))).toEqual({
      reason: "depends_on_local",
      params: { element: "schema:erp_dbo.kopf.t", local: "field:vertrieb.notiz.text" },
    });
    expect(
      refusal(before, addTable({ name: "X", loadsFrom: ["schema:erp_dbo.kopf.nummer"] })),
    ).toEqual({ reason: "wrong_kind", params: { element: "schema:erp_dbo.kopf.nummer" } });
    expect(refusal(before, addTable({ name: "X", kind: "fact" as never }))).toEqual({
      reason: "wrong_kind",
      params: { kind: "fact" },
    });
    expect(refusal(before, addColumn({ name: "X", history: "valid" as never }))).toEqual({
      reason: "wrong_kind",
      params: { history: "valid" },
    });
    expect(refusal(before, { ...addTable({ name: "X" }), schema: "schema:fehlt" })).toEqual({
      reason: "not_found",
      params: { element: "schema:fehlt" },
    });
  });

  test("addColumn goes after the table's last column; a brace-less table gets a block", async () => {
    const result = await add(
      addColumn({ name: "KUNDEN_NR", datatype: "NVARCHAR(10)", maps: ["field:rechnung.kunde"] }),
    );
    expect(result.files[SCHEMAS]).toBe(
      FILES[SCHEMAS]?.replace(
        '{ datatype "DATE" }\n',
        '{ datatype "DATE" }\n    column kunden_nr "KUNDEN_NR" { datatype "NVARCHAR(10)"  maps rechnung.kunde }\n',
      ),
    );
    const werk = await add({
      op: "addColumn",
      table: "schema:erp_dbo.werk",
      name: "WERK_NR",
      key: true,
      surrogate: true,
      history: "current",
      description: "Das Werk",
    });
    expect(werk.files[SCHEMAS]).toContain(
      [
        '  table werk "WERK" {',
        '    column werk_nr "WERK_NR" {',
        '      description "Das Werk"',
        "      key",
        "      surrogate",
        "      history current",
        "    }",
        "  }",
        "}",
      ].join("\n"),
    );
  });

  test("setSchemaField sets, replaces and removes each field before the tables, comments kept", async () => {
    const dialect = await set(setSchema({ dialect: "tsql" }));
    expect(dialect.files[SCHEMAS]).toContain('  database "ERPDB"\n  dialect tsql\n\n  // The');
    const landing = await set(setSchema({ landing: { database: "BIDW", schema: "raw_erp" } }));
    expect(landing.files[SCHEMAS]).toContain('  database "ERPDB"\n  landing "BIDW" "raw_erp"\n');
    const replaced = await roundTrip(
      landing.files,
      planned(setSchema({ landing: { database: "BIDW", schema: "erp_raw" } })),
    );
    expect(replaced.files[SCHEMAS]).toContain('  landing "BIDW" "erp_raw"\n');
    const database = await set(setSchema({ database: "ERP" }));
    expect(database.files[SCHEMAS]).toBe(FILES[SCHEMAS]?.replace('"ERPDB"', '"ERP"'));
    const removed = await set(setSchema({ database: null }));
    expect(removed.files[SCHEMAS]).toBe(FILES[SCHEMAS]?.replace('  database "ERPDB"\n', ""));
    const caveats = await set(setSchema({ caveats: ["Nachts geladen.", "Ohne Storno."] }));
    expect(caveats.files[SCHEMAS]).toContain(
      '  database "ERPDB"\n  caveat "Nachts geladen."\n  caveat "Ohne Storno."\n',
    );
    const cleared = await roundTrip(caveats.files, planned(setSchema({ caveats: [] })));
    expect(cleared.files[SCHEMAS]).toBe(FILES[SCHEMAS]);
    expect(planOperation(before, setSchema({ database: "ERPDB" }))).toMatchObject({ files: [] });
  });

  test("setTableField: holds one line per item, loadsFrom a list, dbt, kind and caveats", async () => {
    const holds = await set(setTable({ holds: ["data:rechnung", "data:kunde", "legalEntity"] }));
    expect(holds.files[SCHEMAS]).toContain(
      "    holds rechnung\n    holds kunde\n    holds legalEntity\n    column nummer",
    );
    const dropped = await roundTrip(holds.files, planned(setTable({ holds: ["legalEntity"] })));
    expect(dropped.files[SCHEMAS]).toContain("{\n    holds legalEntity\n    column nummer");
    expect(modelOf(dropped.linked).elements["schema:erp_dbo.kopf"]).toMatchObject({
      holds: [],
      holdsOrg: ["legalEntity"],
    });
    const loads = await set(
      setTable({ loadsFrom: ["schema:erp_dbo.werk", "schema:erp_dbo.kopf"] }),
    );
    expect(loads.files[SCHEMAS]).toContain("    holds rechnung\n    loadsFrom werk, kopf\n");
    const kept = await roundTrip(
      loads.files,
      planned(setTable({ loadsFrom: ["schema:erp_dbo.werk"] })),
    );
    expect(kept.files[SCHEMAS]).toContain("    holds rechnung\n    loadsFrom werk\n");
    const dbt = await set(setTable({ dbt: "fct_rechnung" }));
    expect(dbt.files[SCHEMAS]).toContain('    holds rechnung\n    dbt "fct_rechnung"\n');
    // A brace-less table gets a block.
    const kind = await set(setTable({ kind: "date" }, "schema:erp_dbo.werk"));
    expect(kind.files[SCHEMAS]).toContain('  table werk "WERK" {\n    kind date\n  }\n}');
    const caveat = await set(setTable({ caveats: ["Alt."] }));
    expect(caveat.files[SCHEMAS]).toContain('    holds rechnung\n    caveat "Alt."\n    column');
    const unheld = await set(setTable({ holds: [] }));
    expect(unheld.files[SCHEMAS]).toBe(FILES[SCHEMAS]?.replace("    holds rechnung\n", ""));
  });

  test("setColumnField edits a one-line column on its line, in the example's order", async () => {
    const key = await set(setColumn({ key: true }));
    expect(key.files[SCHEMAS]).toContain('column datum "RECHNUNGSDATUM" { key  datatype "DATE" }');
    const unkeyed = await set(setColumn({ key: false }, "schema:erp_dbo.kopf.nummer"));
    // On a shared line only the statement and the spaces before it go.
    expect(unkeyed.files[SCHEMAS]).toContain(
      'column nummer "RECHNUNG_NR" { datatype "NVARCHAR(10)"  maps rechnung.nummer }',
    );
    expect(modelOf(unkeyed.linked).elements["schema:erp_dbo.kopf.nummer"]).toMatchObject({
      keyColumn: false,
    });
    const maps = await set(setColumn({ maps: ["field:rechnung.datum"] }));
    expect(maps.files[SCHEMAS]).toContain('{ datatype "DATE"  maps rechnung.datum }');
    // The same keys are no edit; another path replaces the written one.
    expect(
      planOperation(
        before,
        setColumn({ maps: ["field:rechnung.nummer"] }, "schema:erp_dbo.kopf.nummer"),
      ),
    ).toMatchObject({ files: [] });
    const via = await set(
      setColumn(
        { maps: ["field:rechnung.kunde", "field:kunde.branche"] },
        "schema:erp_dbo.kopf.nummer",
      ),
    );
    expect(via.files[SCHEMAS]).toContain("maps rechnung.kunde -> branche }");
    const references = await set(setColumn({ references: "schema:erp_dbo.kopf.nummer" }));
    expect(references.files[SCHEMAS]).toContain('{ references kopf.nummer  datatype "DATE" }');
    const datatype = await set(setColumn({ datatype: "DATETIME2" }));
    expect(datatype.files[SCHEMAS]).toContain('{ datatype "DATETIME2" }');
    const history = await set(setColumn({ history: "from" }));
    expect(history.files[SCHEMAS]).toContain('{ datatype "DATE"  history from }');
    const surrogate = await set(setColumn({ surrogate: true }, "schema:erp_dbo.kopf.nummer"));
    expect(surrogate.files[SCHEMAS]).toContain('{ key  surrogate  datatype "NVARCHAR(10)"');
    const untyped = await set(setColumn({ datatype: null }));
    // The emptied one-line block goes with its braces.
    expect(untyped.files[SCHEMAS]).toContain('    column datum "RECHNUNGSDATUM"\n');
  });

  test("setColumnField opens a block for several caveats and clears them again", async () => {
    const caveats = await set(setColumn({ caveats: ["Lokale Zeit.", "Ohne Uhrzeit."] }));
    expect(caveats.files[SCHEMAS]).toContain(
      [
        '    column datum "RECHNUNGSDATUM" {',
        '      datatype "DATE"',
        '      caveat "Lokale Zeit."',
        '      caveat "Ohne Uhrzeit."',
        "    }",
      ].join("\n"),
    );
    const cleared = await roundTrip(caveats.files, planned(setColumn({ caveats: [] })));
    expect(modelOf(cleared.linked).elements["schema:erp_dbo.kopf.datum"]).toMatchObject({
      caveats: [],
    });
  });

  test("the setters refuse none or several fields, other kinds and keys outside the catalog", () => {
    expect(refusal(before, setColumn({ key: true, surrogate: true }))).toEqual({
      reason: "wrong_kind",
      params: { element: "schema:erp_dbo.kopf.datum", fields: ["key", "surrogate"] },
    });
    expect(refusal(before, setSchema({}))).toEqual({
      reason: "wrong_kind",
      params: { element: "schema:erp_dbo", fields: [] },
    });
    expect(refusal(before, setTable({ dbt: "x" }, "schema:erp_dbo.fehlt"))).toEqual({
      reason: "not_found",
      params: { element: "schema:erp_dbo.fehlt" },
    });
    expect(refusal(before, setColumn({ references: "schema:erp_dbo.kopf" }))).toEqual({
      reason: "wrong_kind",
      params: { element: "schema:erp_dbo.kopf" },
    });
    expect(refusal(before, setSchema({ dialect: "mysql" as never }))).toEqual({
      reason: "wrong_kind",
      params: { dialect: "mysql" },
    });
  });

  test("a schema declared outside the catalog is no target (ADR-0042 §1)", async () => {
    const misplaced = await link({
      ...FILES,
      [VERTRIEB]: `${FILES[VERTRIEB]}\nschema vertrieb_s "s" {\n  system erp\n  table t "T"\n}\n`,
    });
    expect(
      refusal(misplaced, { op: "setSchemaField", schema: "schema:vertrieb_s", database: "X" }),
    ).toEqual({
      reason: "not_found",
      params: { element: "schema:vertrieb_s" },
    });
    expect(
      refusal(misplaced, { op: "addColumn", table: "schema:vertrieb_s.t", name: "X" }),
    ).toEqual({
      reason: "not_found",
      params: { element: "schema:vertrieb_s.t" },
    });
  });
});

describe("examples/muster-fertigung: the schema operations add no finding", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((path) => path.replaceAll("\\", "/"))
      .filter((path) => path.endsWith(".c4v"))
      .sort()
      .map((path) => [path, readFileSync(new URL(path, workspace), "utf8")]),
  );
  const ERP = "catalog/schemas/erp.c4v";

  // The example is linked once and its findings read once; each operation is planned on it.
  let before: LinkedWorkspace;
  let expected: string[];
  beforeAll(async () => {
    before = await linkWorkspace(Object.entries(sources));
    expected = findings(before);
  });

  const cases: readonly (readonly [string, EditOperation, boolean])[] = [
    [
      "addSchema",
      {
        op: "addSchema",
        name: "sales",
        system: "element:crm",
        database: "CRMDB",
        dialect: "postgres",
        caveats: ["Nur aktive Kunden."],
      },
      false,
    ],
    [
      "addTable",
      {
        op: "addTable",
        schema: "schema:erp_dbo",
        name: "LIEFERSCHEIN",
        holds: ["data:lieferschein"],
        columns: [{ name: "LIEFERSCHEIN_NR", key: true, datatype: "NVARCHAR(10)" }],
      },
      false,
    ],
    [
      "addColumn",
      {
        op: "addColumn",
        table: "schema:erp_dbo.rechnungskopf",
        name: "WAEHRUNG",
        datatype: "NCHAR(3)",
        maps: ["field:rechnung.waehrung"],
      },
      false,
    ],
    ["setSchemaField", { op: "setSchemaField", schema: "schema:erp_dbo", dialect: "tsql" }, true],
    [
      "setTableField",
      { op: "setTableField", table: "schema:erp_report.dim_kunde", dbt: "dim_customer" },
      true,
    ],
    [
      "setColumnField",
      { op: "setColumnField", column: "schema:erp_report.umsatz.nettowert", caveats: [] },
      true,
    ],
    [
      "setColumnField (into a one-line column)",
      {
        op: "setColumnField",
        column: "schema:erp_dbo.rechnungskopf.datum",
        key: true,
      },
      true,
    ],
  ];

  test.each(cases)(
    "%s: a targeted edit that re-parses with the example's findings",
    async (_, operation, idempotent) => {
      const result = await roundTrip(sources, planned(operation), { linked: before, idempotent });
      // The currency column resolves Nettoumsatz's C4V-SRC-009 at the invoice.
      const resolved = operation.op === "addColumn" ? ["C4V-SRC-009 data:rechnung"] : [];
      expect(expected).toEqual(expect.arrayContaining(resolved));
      expect(findings(result.linked)).toEqual(expected.filter((f) => !resolved.includes(f)));
      // Every other line of the file stays as written: comments and the authors' layout.
      for (const { file } of result.edit.files) {
        const lines = new Set(result.files[file]?.split("\n"));
        const kept = (sources[file] ?? "").split("\n").filter((line) => lines.has(line));
        expect(kept.length, file).toBeGreaterThan((sources[file] ?? "").split("\n").length - 3);
      }
      if (operation.op === "setColumnField" && operation.key === true) {
        expect(result.files[ERP]).toContain(
          'column datum "RECHNUNGSDATUM" { key  datatype "DATE"  maps rechnung.datum }',
        );
      }
      if (operation.op === "addSchema") {
        expect(result.edit.creates.map(({ file }) => file)).toEqual(["catalog/schemas/crm.c4v"]);
      } else {
        expect(result.edit.files.map(({ file }) => file)).toEqual([ERP]);
      }
    },
  );
});
