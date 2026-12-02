import { merge, runRules, tableRole } from "@c4visual/model";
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

// What a DWH table loads from and which dbt model it is (spec 1.2, ADR-0042 §7, §9): `loadsFrom`
// and `dbt` on a table, `caveat` on a schema, a table and a column. The roles derived from the
// loads and the rules over them (C4V-SRC-006, -017, -018) are `@c4visual/model`'s.

const DATA = "catalog/data.c4v";
const SCHEMAS = "catalog/schemas/bi.c4v";

const DATA_TEXT = `system erp "ERP" {
  container db "DB" { technology "Microsoft SQL Server" }
}
system bi "BI" {
  container dwh "DWH" { technology "Microsoft SQL Server" }
}
masterData kunde "Kundenstamm" {
  leading erp
  field nummer "Kundennummer" { key }
}
transactionData rechnung "Ausgangsrechnung" {
  origin erp
  field nummer "Rechnungsnummer" { key }
  field kunde "Rechnungsempfänger" { references kunde }
}
// The loads into the DWH cross systems: an interface carries their data (no C4V-SRC-005).
interface erp_bi erp -> bi "Ladung" {
  carries rechnung, kunde
}
`;

const SCHEMAS_TEXT = `schema erp_dbo "dbo" {
  system erp.db
  landing "BIDW" "raw_erp"
  caveat "Buchungen des laufenden Tages fehlen bis zum Abend."
  table kopf "RECHNUNGSKOPF" {
    holds rechnung
    column nummer "RECHNUNG_NR" { key  maps rechnung.nummer }
  }
  table kunde "KUNDE" {
    holds kunde
    column nummer "KUNDEN_NR" { key  maps kunde.nummer }
  }
}
schema bi_mart "mart" {
  system bi.dwh
  table stage "STG_SALES" {
    holds rechnung
    column nummer "INVOICE_NO" { key  maps rechnung.nummer }
    column kunde "CUSTOMER_NO" { maps rechnung.kunde }
    loadsFrom erp_dbo.kopf
  }
  table fakt "FACT_SALES" {
    dbt "fct_sales"
    holds rechnung
    loadsFrom stage, fakt
    loadsFrom erp_dbo.kopf
    caveat "Gutschriften sind negative Zeilen."
    caveat "Storni stehen als eigene Zeilen."
    column rechnung "INVOICE_NO" { key  maps rechnung.nummer }
    column kunde_key "CUSTOMER_KEY" {
      references bi_mart.dim_kunde.kunde_key
      maps rechnung.kunde
      caveat "Vor 2020 ohne Kundenbezug."
    }
  }
  table dim_kunde "DIM_CUSTOMER" {
    dbt "dim_customer"
    holds kunde
    loadsFrom erp_dbo.kunde
    column kunde_key "CUSTOMER_KEY" { key  surrogate }
    column nummer "CUSTOMER_NO" { maps kunde.nummer }
  }
}
`;

// One build for the file; the cases share its linked workspace.
let built: Built;
beforeAll(async () => {
  built = await build({ [DATA]: DATA_TEXT, [SCHEMAS]: SCHEMAS_TEXT });
});

describe("loadsFrom, dbt and caveat (spec 1.2)", () => {
  test("link without diagnostics, every statement its own node", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    const schemas = fileOf(built.workspace, SCHEMAS).ast.declarations.filter(ast.isSchema);
    const fact = schemas[1]?.tables.find((table) => table.name === "fakt");
    expect(fact?.statements.map((statement) => statement.$type)).toEqual([
      "DbtStatement",
      "HoldsStatement",
      "LoadsFromStatement",
      "LoadsFromStatement",
      "CaveatStatement",
      "CaveatStatement",
    ]);
    expect(schemas[0]?.statements.map((statement) => statement.$type)).toContain("CaveatStatement");
    expect(fact?.columns[1]?.statements.map((statement) => statement.$type)).toContain(
      "CaveatStatement",
    );
  });

  test("`loadsFrom` resolves to tables, by full path or inside its schema; repeated ones add", () => {
    expect(elementOf(built, "schema:bi_mart.fakt", "table")).toMatchObject({
      loadsFrom: ["schema:bi_mart.stage", "schema:bi_mart.fakt", "schema:erp_dbo.kopf"],
      dbt: "fct_sales",
      caveats: ["Gutschriften sind negative Zeilen.", "Storni stehen als eigene Zeilen."],
    });
    expect(elementOf(built, "schema:bi_mart.stage", "table")).toMatchObject({
      loadsFrom: ["schema:erp_dbo.kopf"],
      caveats: [],
    });
    expect(elementOf(built, "schema:bi_mart.stage", "table")).not.toHaveProperty("dbt");
  });

  test("caveats on a schema and a column, in source order; lists are always present", () => {
    expect(elementOf(built, "schema:erp_dbo", "schema").caveats).toEqual([
      "Buchungen des laufenden Tages fehlen bis zum Abend.",
    ]);
    expect(elementOf(built, "schema:bi_mart", "schema").caveats).toEqual([]);
    expect(elementOf(built, "schema:bi_mart.fakt.kunde_key", "column").caveats).toEqual([
      "Vor 2020 ohne Kundenbezug.",
    ]);
    expect(elementOf(built, "schema:erp_dbo.kopf", "table")).toMatchObject({
      loadsFrom: [],
      caveats: [],
    });
  });

  test("the roles derive from the loads; the model rules find nothing", () => {
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics).toEqual([]);
    const roles = Object.fromEntries(
      Object.values(model.elements)
        .filter((element) => element.kind === "table")
        .map((element) => [element.key, tableRole(model, element)]),
    );
    expect(roles).toEqual({
      "schema:bi_mart.dim_kunde": "dimension",
      "schema:bi_mart.fakt": "fact",
      "schema:bi_mart.stage": "fact",
      "schema:erp_dbo.kopf": "source",
      "schema:erp_dbo.kunde": "source",
    });
    expect(runRules(model).filter((d) => d.code.startsWith("C4V-SRC-"))).toEqual([]);
  });
});

describe("what the new statements accept", () => {
  test("`loadsFrom` names a table; a column is C4V-REF-002, an unknown path C4V-REF-001", async () => {
    const workspace = await link({
      [SCHEMAS]: `schema s "dbo" {
  table a "A" {
    column k "K" { key }
  }
  table t "T" {
    loadsFrom s.a.k, s.fehlt
  }
}
`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-002",
        params: {
          reference: "s.a.k",
          kind: "column",
          keyword: "loadsFrom",
          expected: ["table"],
          named: "schema:s.a.k",
          suggestion: "s.a",
        },
        at: `${SCHEMAS}:5:14`,
        target: "schema:s.t",
      },
      {
        code: "C4V-REF-001",
        params: expect.objectContaining({ reference: "s.fehlt" }),
        at: `${SCHEMAS}:5:21`,
        target: "schema:s.t",
      },
    ]);
  });

  test("`landing` on a schema whose tables load is C4V-SRC-017", async () => {
    const meaningless = await build({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema bi_mart "mart" {
  system bi.dwh
  landing "BIDW" "raw"
  table t "T" {
    loadsFrom t
  }
}
`,
    });
    const { model } = merge(meaningless.partials);
    expect(runRules(model).filter((d) => d.code === "C4V-SRC-017")).toMatchObject([
      {
        params: { element: "schema:bi_mart", keyword: "landing", tableRole: "dwh" },
        target: "schema:bi_mart",
      },
    ]);
  });

  test("a loadsFrom cycle is C4V-SRC-006; a dbt name with a dash is C4V-SRC-018", async () => {
    const broken = await build({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema bi_mart "mart" {
  system bi.dwh
  table a "A" {
    dbt "fct-a"
    loadsFrom b
  }
  table b "B" {
    loadsFrom a
  }
}
`,
    });
    const { model } = merge(broken.partials);
    expect(
      runRules(model)
        .filter((d) => d.code.startsWith("C4V-SRC-"))
        .map((d) => [d.code, d.target]),
    ).toEqual([
      ["C4V-SRC-006", "schema:bi_mart.a"],
      ["C4V-SRC-018", "schema:bi_mart.a"],
      ["C4V-SRC-006", "schema:bi_mart.b"],
    ]);
  });

  test("an unfinished statement is a syntax error, never a throw", async () => {
    const unfinished = await build({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {\n  caveat\n  table t "T" {\n    loadsFrom s.,\n    dbt\n    column c "C" { caveat \n`,
    });
    expect(unfinished.workspace.diagnostics.map((d) => d.code)).toContain("C4V-SYN-001");
    expect(() => merge(buildPartialModels(unfinished.workspace))).not.toThrow();
  });
});

describe("rename of a loaded table (invariant 3)", () => {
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

  test("a table rewrites every `loadsFrom` that names it, full or relative", async () => {
    const kopf = await rename("schema:erp_dbo.kopf", "rechnungskopf");
    expect(kopf.files[SCHEMAS]).toContain("loadsFrom erp_dbo.rechnungskopf\n  }");
    expect(kopf.files[SCHEMAS]).toContain("    loadsFrom erp_dbo.rechnungskopf\n    caveat");
    expect(kopf.files[SCHEMAS]).toContain('table rechnungskopf "RECHNUNGSKOPF" {');
    const stage = await rename("schema:bi_mart.stage", "staging");
    expect(stage.files[SCHEMAS]).toContain("loadsFrom staging, fakt");
    // A self-load follows its own table.
    const fakt = await rename("schema:bi_mart.fakt", "fakt_umsatz");
    expect(fakt.files[SCHEMAS]).toContain("loadsFrom stage, fakt_umsatz");
  });

  test("a table rewrites the `references` to its columns and lists their keys", async () => {
    const dim = await rename("schema:bi_mart.dim_kunde", "kunden");
    expect(dim.files[SCHEMAS]).toContain("references bi_mart.kunden.kunde_key\n");
    expect(dim.edit.renamedKeys).toMatchObject({
      "schema:bi_mart.dim_kunde": "schema:bi_mart.kunden",
      "schema:bi_mart.dim_kunde.kunde_key": "schema:bi_mart.kunden.kunde_key",
    });
  });
});
