import { merge, runRules } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  buildPartialModels,
  isRenameFailure,
  type LinkedWorkspace,
  referenceText,
  renameDeclaration,
  resolveReferenceText,
} from "../src/index.js";
import { type Built, build, elementOf, elementsOf } from "./build-helpers.js";
import { fileOf, link, summary } from "./link-helpers.js";

// Physical schemas (spec §8, spec 1.2, ADR-0042): `schema <id> "<physical schema>"` in a catalog
// file, with `system`, `database`, `landing`, `dialect` and its tables and columns, each under its
// physical name. Keys are id paths in the namespace `schema`.

const SYSTEMS = "catalog/systems.c4v";
const SCHEMAS = "catalog/schemas/erp.c4v";

const SYSTEMS_TEXT = `system erp "ERP" {
  module fibu "Finanzbuchhaltung"
  container db "ERP-Datenbank" { technology "Microsoft SQL Server" }
}
system crm "CRM" {}
`;

const SCHEMAS_TEXT = `schema erp_dbo "dbo" {
  description "Tabellen der Ausgangsrechnung"
  system erp.db
  database "ERPDB"
  landing "BIDW" "raw_erp"
  table rechnungskopf "RECHNUNGSKOPF" {
    tags "Kopf"
    column nummer "RECHNUNG_NR"
    column datum "RECHNUNGSDATUM" { description "Das Datum der Rechnung." }
  }
  table leer "LEER"
}

schema crm_dbo "dbo" {
  system crm
  dialect snowflake
  table schema "SCHEMA" {
    column table "TABLE"
  }
}
`;

// One build for the whole file; the scoping and renaming cases share its linked workspace.
let built: Built;
let linked: LinkedWorkspace;
beforeAll(async () => {
  built = await build({ [SYSTEMS]: SYSTEMS_TEXT, [SCHEMAS]: SCHEMAS_TEXT });
  linked = built.workspace;
});

describe("schema, table and column (spec 1.2)", () => {
  test("link without diagnostics, every statement its own node", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    const [schema] = fileOf(built.workspace, SCHEMAS).ast.declarations.filter(ast.isSchema);
    expect(schema?.statements.map((statement) => statement.$type)).toEqual([
      "DescriptionStatement",
      "SystemStatement",
      "DatabaseStatement",
      "LandingStatement",
    ]);
    expect(schema?.tables.map((table) => [table.name, table.columns.length])).toEqual([
      ["rechnungskopf", 2],
      ["leer", 0],
    ]);
  });

  test("a schema compiles with its system, database, landing and physical name", () => {
    expect(elementOf(built, "schema:erp_dbo", "schema")).toEqual({
      kind: "schema",
      key: "schema:erp_dbo",
      id: "erp_dbo",
      name: "dbo",
      description: "Tabellen der Ausgangsrechnung",
      tags: [],
      properties: {},
      system: "element:erp.db",
      database: "ERPDB",
      landing: { database: "BIDW", schema: "raw_erp" },
      caveats: [],
      provenance: expect.objectContaining({ file: SCHEMAS, local: false }),
    });
    expect(elementOf(built, "schema:crm_dbo", "schema")).toMatchObject({
      system: "element:crm",
      dialect: "snowflake",
    });
    expect(elementOf(built, "schema:crm_dbo", "schema")).not.toHaveProperty("database");
  });

  test("tables and columns are keyed by id path, named by their physical names", () => {
    expect(elementOf(built, "schema:erp_dbo.rechnungskopf", "table")).toMatchObject({
      id: "rechnungskopf",
      name: "RECHNUNGSKOPF",
      parent: "schema:erp_dbo",
      tags: ["Kopf"],
    });
    expect(elementOf(built, "schema:erp_dbo.rechnungskopf.datum", "column")).toMatchObject({
      id: "datum",
      name: "RECHNUNGSDATUM",
      parent: "schema:erp_dbo.rechnungskopf",
      description: "Das Datum der Rechnung.",
    });
    // The soft keywords are ids too: a table `schema` with a column `table`.
    expect(elementOf(built, "schema:crm_dbo.schema.table", "column").name).toBe("TABLE");
    expect(
      elementsOf(built)
        .filter((element) => element.key.startsWith("schema:"))
        .map((element) => element.key),
    ).toEqual([
      "schema:erp_dbo",
      "schema:erp_dbo.rechnungskopf",
      "schema:erp_dbo.rechnungskopf.nummer",
      "schema:erp_dbo.rechnungskopf.datum",
      "schema:erp_dbo.leer",
      "schema:crm_dbo",
      "schema:crm_dbo.schema",
      "schema:crm_dbo.schema.table",
    ]);
  });

  test("the rules see the merged model: the dialect comes from the container", () => {
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics).toEqual([]);
    expect(runRules(model).filter((d) => d.code.startsWith("C4V-SRC-"))).toEqual([]);
  });
});

describe("scoping of tables and columns (spec 1.2, spec §4)", () => {
  function schemaNode(id: string): ast.Schema {
    const found = fileOf(linked, SCHEMAS)
      .ast.declarations.filter(ast.isSchema)
      .find((schema) => schema.name === id);
    if (found === undefined) throw new Error(`no schema ${id}`);
    return found;
  }

  test("by their full path anywhere, and relative to their schema inside its block", () => {
    const erp = schemaNode("erp_dbo");
    const crm = schemaNode("crm_dbo");
    const site = (node: ast.Schema) => ({ node, type: "PhysicalElement" as const });
    const column = (text: string, node: ast.Schema) =>
      resolveReferenceText(linked, site(node), text)?.$type;
    expect(column("erp_dbo.rechnungskopf.nummer", crm)).toBe("Column");
    expect(column("rechnungskopf.nummer", erp)).toBe("Column");
    expect(column("rechnungskopf", erp)).toBe("Table");
    expect(column("rechnungskopf.nummer", crm)).toBeUndefined();
    expect(column("erp_dbo", crm)).toBe("Schema");
  });

  test("a reference text is the shortest path that resolves at the site", () => {
    const at = (node: ast.Schema) => ({ node, type: "PhysicalElement" as const });
    expect(
      referenceText(linked, at(schemaNode("erp_dbo")), "schema:erp_dbo.rechnungskopf.nummer"),
    ).toBe("rechnungskopf.nummer");
    expect(
      referenceText(linked, at(schemaNode("crm_dbo")), "schema:erp_dbo.rechnungskopf.nummer"),
    ).toBe("erp_dbo.rechnungskopf.nummer");
  });
});

describe("what a schema may say (spec 1.2)", () => {
  test("`system` accepts a system or a container, never a module (C4V-REF-002)", async () => {
    const workspace = await link({
      [SYSTEMS]: SYSTEMS_TEXT,
      [SCHEMAS]: `schema a "dbo" { system erp }
schema b "dbo" { system erp.db }
schema c "dbo" { system erp.fibu }
`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-002",
        params: {
          reference: "erp.fibu",
          kind: "module",
          keyword: "system",
          expected: ["system", "container"],
          named: "element:erp.fibu",
          suggestion: "erp.db",
        },
        at: `${SCHEMAS}:2:24`,
        target: "schema:c",
      },
    ]);
  });

  test("a `dialect` outside the closed set is C4V-VAL-001 and is dropped", async () => {
    const built = await build({
      [SYSTEMS]: SYSTEMS_TEXT,
      [SCHEMAS]: `schema a "dbo" {\n  system crm\n  dialect postgress\n}\n`,
    });
    expect(summary(built.workspace.diagnostics)).toEqual([
      {
        code: "C4V-VAL-001",
        params: {
          value: "postgress",
          keyword: "dialect",
          expected: [
            "tsql",
            "postgres",
            "oracle",
            "hana",
            "db2",
            "snowflake",
            "databricks",
            "bigquery",
            "duckdb",
          ],
          suggestion: "postgres",
        },
        at: `${SCHEMAS}:2:10`,
        target: "schema:a",
      },
    ]);
    expect(elementOf(built, "schema:a", "schema")).not.toHaveProperty("dialect");
  });

  test("a schema in a department file is C4V-FILE-002 and declares nothing there", async () => {
    const built = await build({
      [SYSTEMS]: SYSTEMS_TEXT,
      "departments/it/it.c4v": `department it "IT" {}\nschema s "dbo" { system crm }\n`,
    });
    expect(summary(built.workspace.diagnostics)).toEqual([
      {
        code: "C4V-FILE-002",
        params: { kind: "schema", id: "s" },
        at: "departments/it/it.c4v:1:7",
        target: "schema:s",
      },
    ]);
  });

  test("an unfinished schema is a syntax error, never a throw", async () => {
    const built = await build({
      [SCHEMAS]: `schema s "dbo" {\n  landing "BIDW"\n  table t "T" {\n    column\n`,
    });
    expect(built.workspace.diagnostics.map((d) => d.code)).toContain("C4V-SYN-001");
    expect(() => merge(buildPartialModels(built.workspace))).not.toThrow();
  });
});

describe("renaming a schema, a table or a column (spec §4, invariant 3)", () => {
  async function renamedKeys(key: `schema:${string}`, newId: string) {
    const result = await renameDeclaration(linked, key, newId);
    if (isRenameFailure(result)) throw new Error(`refused: ${JSON.stringify(result)}`);
    return {
      keys: result.renamedKeys,
      texts: result.files.flatMap((f) => f.edits.map((e) => e.newText)),
    };
  }

  test("a table renames its own key and its columns' keys", async () => {
    expect(await renamedKeys("schema:erp_dbo.rechnungskopf", "kopf")).toEqual({
      keys: {
        "schema:erp_dbo.rechnungskopf": "schema:erp_dbo.kopf",
        "schema:erp_dbo.rechnungskopf.datum": "schema:erp_dbo.kopf.datum",
        "schema:erp_dbo.rechnungskopf.nummer": "schema:erp_dbo.kopf.nummer",
      },
      texts: ["kopf"],
    });
  });

  test("a column renames its key only; a schema all keys below it", async () => {
    expect(await renamedKeys("schema:erp_dbo.rechnungskopf.nummer", "rechnungsnummer")).toEqual({
      keys: {
        "schema:erp_dbo.rechnungskopf.nummer": "schema:erp_dbo.rechnungskopf.rechnungsnummer",
      },
      texts: ["rechnungsnummer"],
    });
    expect(Object.keys((await renamedKeys("schema:crm_dbo", "crm")).keys)).toEqual([
      "schema:crm_dbo",
      "schema:crm_dbo.schema",
      "schema:crm_dbo.schema.table",
    ]);
  });
});
