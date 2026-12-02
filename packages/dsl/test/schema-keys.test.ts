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

// How a DWH table is keyed and versioned (spec 1.2, ADR-0042 §2, §4, §6): `references` (a physical
// foreign key to a key column), `surrogate` and `history from | to | current` on a column, and
// `kind date` on a table. The model rules over them (C4V-SRC-012, -019) are `@c4visual/model`'s.

const DATA = "catalog/data.c4v";
const SCHEMAS = "catalog/schemas/bi.c4v";

const DATA_TEXT = `system bi "BI" {
  container dwh "DWH" { technology "Microsoft SQL Server" }
}
masterData kunde "Kundenstamm" {
  leading bi
  field nummer "Kundennummer" { key }
}
transactionData rechnung "Ausgangsrechnung" {
  field nummer "Rechnungsnummer" { key }
  field datum "Rechnungsdatum" { type date }
  field kunde "Rechnungsempfänger" { references kunde }
}
`;

const SCHEMAS_TEXT = `schema bi_mart "mart" {
  system bi.dwh
  table fakt "FACT_SALES" {
    holds rechnung
    loadsFrom fakt                  // an incremental load: the mart's tables are DWH tables
    column rechnung "INVOICE_NO" { key  maps rechnung.nummer }
    column kunde_key "CUSTOMER_KEY" { references bi_mart.dim_kunde.kunde_key  maps rechnung.kunde }
    column datum_key "DATE_KEY" { references dim_datum.datum_key  maps rechnung.datum }
    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.datum }
  }
  table dim_kunde "DIM_CUSTOMER" {
    holds kunde
    column kunde_key "CUSTOMER_KEY" { key  surrogate }
    column nummer "CUSTOMER_NO" { maps kunde.nummer }
    column gueltig_ab "VALID_FROM" { history from }
    column gueltig_bis "VALID_TO" { history to }
    column aktuell "IS_CURRENT" { history current }
  }
  table dim_datum "DIM_DATE" {
    kind date
    column datum_key "DATE_KEY" { key  surrogate }
    column datum "CALENDAR_DATE" { datatype "DATE" }
  }
}
`;

// One build for the file; the cases share its linked workspace.
let built: Built;
beforeAll(async () => {
  built = await build({ [DATA]: DATA_TEXT, [SCHEMAS]: SCHEMAS_TEXT });
});

describe("references, surrogate, history and kind date (spec 1.2)", () => {
  test("link without diagnostics, every statement its own node", () => {
    expect(built.workspace.diagnostics).toEqual([]);
    const [schema] = fileOf(built.workspace, SCHEMAS).ast.declarations.filter(ast.isSchema);
    const fact = schema?.tables.find((table) => table.name === "fakt");
    expect(fact?.columns[1]?.statements.map((statement) => statement.$type)).toEqual([
      "ColumnReferencesStatement",
      "MapsStatement",
    ]);
    const date = schema?.tables.find((table) => table.name === "dim_datum");
    expect(date?.statements.map((statement) => statement.$type)).toEqual(["KindStatement"]);
    expect(date?.columns[0]?.statements.map((statement) => statement.$type)).toEqual([
      "ColumnKeyStatement",
      "SurrogateStatement",
    ]);
  });

  test("`references` resolves to the key column, by its full path or inside its schema", () => {
    expect(elementOf(built, "schema:bi_mart.fakt.kunde_key", "column")).toMatchObject({
      references: "schema:bi_mart.dim_kunde.kunde_key",
      maps: ["field:rechnung.kunde"],
      surrogate: false,
    });
    expect(elementOf(built, "schema:bi_mart.fakt.datum_key", "column")).toMatchObject({
      references: "schema:bi_mart.dim_datum.datum_key",
    });
    expect(elementOf(built, "schema:bi_mart.fakt.datum", "column")).not.toHaveProperty(
      "references",
    );
  });

  test("a surrogate key and the validity columns of a dimension", () => {
    expect(elementOf(built, "schema:bi_mart.dim_kunde.kunde_key", "column")).toMatchObject({
      keyColumn: true,
      surrogate: true,
    });
    expect(elementOf(built, "schema:bi_mart.dim_kunde.kunde_key", "column")).not.toHaveProperty(
      "history",
    );
    expect(
      ["gueltig_ab", "gueltig_bis", "aktuell"].map(
        (id) => elementOf(built, `schema:bi_mart.dim_kunde.${id}`, "column").history,
      ),
    ).toEqual(["from", "to", "current"]);
  });

  test("the date dimension is `kind date`; other tables have no kind", () => {
    expect(elementOf(built, "schema:bi_mart.dim_datum", "table")).toMatchObject({
      tableKind: "date",
    });
    expect(elementOf(built, "schema:bi_mart.fakt", "table")).not.toHaveProperty("tableKind");
  });

  test("the model rules see them: no finding, a references column is no second mapping", () => {
    const { model, diagnostics } = merge(built.partials);
    expect(diagnostics).toEqual([]);
    expect(runRules(model).filter((d) => d.code.startsWith("C4V-SRC-"))).toEqual([]);
  });
});

describe("what the new statements accept", () => {
  test("`references` names a column; a table is C4V-REF-002, an unknown path C4V-REF-001", async () => {
    const workspace = await link({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {
  table a "A" {
    column k "K" { key }
  }
  table t "T" {
    column c "C" { references s.a }
    column d "D" { references s.a.x }
  }
}
`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-REF-002",
        params: {
          reference: "s.a",
          kind: "table",
          keyword: "references",
          expected: ["column"],
          named: "schema:s.a",
        },
        at: `${SCHEMAS}:5:30`,
        target: "schema:s.t.c",
      },
      {
        code: "C4V-REF-001",
        params: expect.objectContaining({ reference: "s.a.x" }),
        at: `${SCHEMAS}:6:30`,
        target: "schema:s.t.d",
      },
    ]);
  });

  test("`history` and a table's `kind` are closed sets (C4V-VAL-001)", async () => {
    const workspace = await link({
      [SCHEMAS]: `schema s "dbo" {
  table t "T" {
    kind fact
    column c "C" { history frm }
  }
}
`,
    });
    expect(summary(workspace.diagnostics)).toEqual([
      {
        code: "C4V-VAL-001",
        params: { value: "fact", keyword: "kind", expected: ["date"] },
        at: `${SCHEMAS}:2:9`,
        target: "schema:s.t",
      },
      {
        code: "C4V-VAL-001",
        params: {
          value: "frm",
          keyword: "history",
          expected: ["from", "to", "current"],
          suggestion: "from",
        },
        at: `${SCHEMAS}:3:27`,
        target: "schema:s.t.c",
      },
    ]);
  });

  test("an asset's `kind` keeps its own set", async () => {
    const workspace = await link({ "catalog/ot.c4v": `asset m "M" { kind date }` });
    expect(summary(workspace.diagnostics)).toMatchObject([
      { code: "C4V-VAL-001", params: { value: "date", keyword: "kind" } },
    ]);
  });

  test("an unfinished statement is a syntax error, never a throw", async () => {
    const built = await build({
      [DATA]: DATA_TEXT,
      [SCHEMAS]: `schema s "dbo" {\n  table t "T" {\n    kind\n    column c "C" { references s. history \n`,
    });
    expect(built.workspace.diagnostics.map((d) => d.code)).toContain("C4V-SYN-001");
    expect(() => merge(buildPartialModels(built.workspace))).not.toThrow();
  });
});

describe("rename of a referenced column (invariant 3)", () => {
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

  test("a column rewrites every `references` that names it, full or relative", async () => {
    const kunde = await rename("schema:bi_mart.dim_kunde.kunde_key", "kunde_sk");
    expect(kunde.files[SCHEMAS]).toContain("references bi_mart.dim_kunde.kunde_sk  maps");
    expect(kunde.files[SCHEMAS]).toContain('column kunde_sk "CUSTOMER_KEY" { key  surrogate }');
    expect(kunde.edit.renamedKeys).toEqual({
      "schema:bi_mart.dim_kunde.kunde_key": "schema:bi_mart.dim_kunde.kunde_sk",
    });
    const datum = await rename("schema:bi_mart.dim_datum.datum_key", "datum_sk");
    expect(datum.files[SCHEMAS]).toContain("references dim_datum.datum_sk  maps");
  });
});
