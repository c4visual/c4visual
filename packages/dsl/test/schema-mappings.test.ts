import { merge, runRules } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  ast,
  buildPartialModels,
  isRenameFailure,
  type LinkedWorkspace,
  renameDeclaration,
} from "../src/index.js";
import { type Built, build, elementOf } from "./build-helpers.js";
import { roundTrip } from "./edit-helpers.js";
import { fileOf, link, summary } from "./link-helpers.js";

// What a table holds and what its columns store (spec 1.2, ADR-0042 §2, §5): `holds` on a table
// (masterData, a group, transactionData, or the keyword `site` or `legalEntity`), and `key`,
// `datatype` and `maps` (a field path, spec 1.1) on a column. The model rules over them
// (C4V-SRC-002, -013, -015) are `@c4visual/model`'s.

const DATA = "catalog/data.c4v";
const SCHEMAS = "catalog/schemas/erp.c4v";

const DATA_TEXT = `system erp "ERP" {}
masterData kundengruppe "Kundengruppe" {
  leading erp
  field code "Kundengruppe" { key }
}
masterData kunde "Kundenstamm" {
  group kontakt "Kontakt" {
    leading erp
    field nummer "Kundennummer" { key }
    field gruppe "Kundengruppe" { references kundengruppe }
  }
}
transactionData rechnung "Ausgangsrechnung" {
  field nummer "Rechnungsnummer" { key }
  field datum "Rechnungsdatum" { type date }
  field kunde "Rechnungsempfänger" { references kunde }
}
transactionData rechnungsposition "Rechnungsposition" {
  partOf rechnung
  field position "Position" { key }
  field nettowert "Nettowert" { type amount }
}
`;

const SCHEMAS_TEXT = `schema erp_dbo "dbo" {
  table kopf "RECHNUNGSKOPF" {
    holds rechnung
    column nummer "RECHNUNG_NR" { key  datatype "NVARCHAR(10)"  maps rechnung.nummer }
    column gruppe "KUNDENGRUPPE" { maps rechnung.kunde -> gruppe -> code }
  }
  table pos "RECHNUNGSPOS" {
    holds rechnungsposition
    holds kunde.kontakt
    column rechnung "RECHNUNG_NR" { key  maps rechnungsposition.rechnung -> nummer }
    column position "POS_NR" { key  maps rechnungsposition.position }
    column kunde "KUNDEN_NR" { maps rechnung.kunde -> nummer }
  }
  table werk "WERK" {
    holds site
    holds legalEntity
    column werk "WERK_NR" { key }
  }
}
`;

// One build for the file; the scoping cases share its linked workspace.
let built: Built;
beforeAll(async () => {
  built = await build({ [DATA]: DATA_TEXT, [SCHEMAS]: SCHEMAS_TEXT });
});

describe("holds, key, datatype and maps (spec 1.2)", () => {
  test("link without diagnostics, every statement its own node", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    const [schema] = fileOf(built.workspace, SCHEMAS).ast.declarations.filter(ast.isSchema);
    const pos = schema?.tables.find((table) => table.name === "pos");
    expect(pos?.statements.map((statement) => statement.$type)).toEqual([
      "HoldsStatement",
      "HoldsStatement",
    ]);
    expect(pos?.columns[0]?.statements.map((statement) => statement.$type)).toEqual([
      "ColumnKeyStatement",
      "MapsStatement",
    ]);
  });

  test("a table holds data by key and the org dimensions by keyword", () => {
    expect(elementOf(built, "schema:erp_dbo.pos", "table")).toMatchObject({
      holds: ["data:rechnungsposition", "data:kunde.kontakt"],
      holdsOrg: [],
    });
    expect(elementOf(built, "schema:erp_dbo.werk", "table")).toMatchObject({
      holds: [],
      holdsOrg: ["site", "legalEntity"],
    });
  });

  test("a column: its key flag, its datatype and its mapping, hop by hop", () => {
    expect(elementOf(built, "schema:erp_dbo.kopf.nummer", "column")).toEqual({
      kind: "column",
      key: "schema:erp_dbo.kopf.nummer",
      id: "nummer",
      name: "RECHNUNG_NR",
      tags: [],
      properties: {},
      parent: "schema:erp_dbo.kopf",
      keyColumn: true,
      datatype: "NVARCHAR(10)",
      maps: ["field:rechnung.nummer"],
      surrogate: false,
      caveats: [],
      provenance: expect.objectContaining({ file: SCHEMAS }),
    });
    expect(elementOf(built, "schema:erp_dbo.kopf.gruppe", "column")).toMatchObject({
      keyColumn: false,
      maps: ["field:rechnung.kunde", "field:kunde.gruppe", "field:kundengruppe.code"],
    });
    expect(elementOf(built, "schema:erp_dbo.werk.werk", "column")).not.toHaveProperty("maps");
  });

  test("a path through a line's header leaves the header out and keeps the line", () => {
    expect(elementOf(built, "schema:erp_dbo.pos.rechnung", "column")).toMatchObject({
      maps: ["field:rechnung.nummer"],
      mapsLine: "data:rechnungsposition",
    });
    expect(elementOf(built, "schema:erp_dbo.pos.position", "column")).not.toHaveProperty(
      "mapsLine",
    );
  });

  test("the model rules see the mappings: non-canonical forms are C4V-SRC-015", () => {
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics).toEqual([]);
    expect(
      runRules(model)
        .filter((d) => d.code.startsWith("C4V-SRC-"))
        .map((d) => [d.code, d.target, d.params.canonical]),
    ).toEqual([
      // No dialect: the schema has no system (spec 1.2).
      ["C4V-SRC-020", "schema:erp_dbo", undefined],
      // A trailing hop to the single key field of kundengruppe, a header hop, and a trailing hop
      // to kunde's single key field.
      ["C4V-SRC-015", "schema:erp_dbo.kopf.gruppe", "rechnung.kunde -> gruppe"],
      ["C4V-SRC-015", "schema:erp_dbo.pos.rechnung", "rechnung.nummer"],
      ["C4V-SRC-015", "schema:erp_dbo.pos.kunde", "rechnung.kunde"],
    ]);
  });
});

describe("what holds and maps may name (spec §16)", () => {
  test("`holds` names data; another kind is C4V-REF-002", async () => {
    const workspace = await link({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {\n  table t "T" {\n    holds erp\n    holds kunde.kontakt\n  }\n}\n`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-002",
        params: {
          reference: "erp",
          kind: "system",
          keyword: "holds",
          expected: ["masterData", "group", "transactionData"],
          named: "element:erp",
        },
        at: `${SCHEMAS}:2:10`,
        target: "schema:s.t",
      },
    ]);
  });

  test("a line's header alone is C4V-REF-002 at `maps`: a path ends at a field", async () => {
    const built = await build({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {\n  table t "T" {\n    column c "C" { maps rechnungsposition.rechnung }\n  }\n}\n`,
    });
    expect(summary(built.workspace.diagnostics)).toMatchObject([
      {
        code: "C4V-REF-002",
        params: { reference: "rechnungsposition.rechnung", keyword: "maps", expected: ["field"] },
        at: `${SCHEMAS}:2:24`,
      },
    ]);
    expect(elementOf(built, "schema:s.t.c", "column")).not.toHaveProperty("maps");
  });

  test("a hop names a field of the object the segment before references (C4V-REF-001)", async () => {
    const workspace = await link({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {\n  table t "T" {\n    column c "C" { maps rechnung.kunde -> datum }\n  }\n}\n`,
    });
    expect(summary(workspace.diagnostics).map((d) => (d as { code: string }).code)).toEqual([
      "C4V-REF-001",
    ]);
  });

  test("an unfinished table or column is a syntax error, never a throw", async () => {
    const built = await build({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {\n  table t "T" {\n    holds\n    column c "C" { maps rechnung. -> \n`,
    });
    expect(built.workspace.diagnostics.map((d) => d.code)).toContain("C4V-SYN-001");
    expect(() => merge(buildPartialModels(built.workspace))).not.toThrow();
  });
});

describe("rename per hop of a `maps` path (invariant 3)", () => {
  const files = { [DATA]: DATA_TEXT, [SCHEMAS]: SCHEMAS_TEXT };
  let linked: LinkedWorkspace;
  beforeAll(async () => {
    linked = await link(files);
  });

  const rename = (key: Parameters<typeof renameDeclaration>[1], id: string) =>
    roundTrip(
      files,
      async (before) => {
        const edit = await renameDeclaration(before, key, id);
        if (isRenameFailure(edit)) throw new Error(edit.reason);
        return edit;
      },
      { idempotent: false, linked },
    );

  test("a field in the middle of a path: the hop that names it", async () => {
    const { files: after, edit } = await rename("field:kunde.gruppe", "kundengruppe");
    expect(after[SCHEMAS]).toContain("maps rechnung.kunde -> kundengruppe -> code }");
    expect(edit.renamedKeys).toEqual({ "field:kunde.gruppe": "field:kunde.kundengruppe" });
  });

  test("a mapped field: the start and the end of every path that names it", async () => {
    const start = await rename("field:rechnung.kunde", "empfaenger");
    expect(start.files[SCHEMAS]).toContain("maps rechnung.empfaenger -> gruppe -> code }");
    expect(start.files[SCHEMAS]).toContain("maps rechnung.empfaenger -> nummer }");
    const end = await rename("field:kunde.nummer", "kundennummer");
    expect(end.files[SCHEMAS]).toContain("maps rechnung.kunde -> kundennummer }");
  });

  test("the objects: a line's header segment, the line before it and a held object", async () => {
    const header = await rename("data:rechnung", "faktura");
    expect(header.files[SCHEMAS]).toContain("    holds faktura\n");
    expect(header.files[SCHEMAS]).toContain("maps rechnungsposition.faktura -> nummer }");
    expect(header.files[SCHEMAS]).toContain("maps faktura.nummer }");
    const line = await rename("data:rechnungsposition", "position");
    expect(line.files[SCHEMAS]).toContain("    holds position\n");
    expect(line.files[SCHEMAS]).toContain("maps position.rechnung -> nummer }");
    expect(line.files[SCHEMAS]).toContain("maps position.position }");
  });
});
