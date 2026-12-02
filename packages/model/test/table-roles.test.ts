import {
  dwhSystems,
  isDwhTable,
  type PhysicalTable,
  tableDirectLoadSources,
  tableLoadSources,
  tableRole,
  tableSystem,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  container,
  group,
  masterData,
  model,
  schema,
  system,
  table,
  transactionData,
} from "./builders";
import { musterMasterData } from "./fixtures/muster-master-data";

// The loads of physical tables and the roles derived from them (spec 1.2, ADR-0042 §2, §7).

const DATA = [
  system("erp"),
  container("erp.db"),
  system("bi"),
  container("bi.dwh"),
  masterData("kunde"),
  group("kunde.vertrieb"),
  transactionData("rechnung"),
  schema("erp_dbo", { name: "dbo", system: "erp.db" }),
  table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
  table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  schema("bi_mart", { name: "mart", system: "bi.dwh" }),
  table("bi_mart.stage", { name: "STAGE", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
  table("bi_mart.fakt", {
    name: "FAKT",
    holds: ["rechnung", "kunde"],
    loadsFrom: ["bi_mart.stage"],
  }),
  table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"], loadsFrom: ["erp_dbo.kunde"] }),
  table("bi_mart.dim_gruppe", { name: "DIM_GRUPPE", holds: ["kunde.vertrieb"] }),
  table("bi_mart.dim_werk", { name: "DIM_WERK", holdsOrg: ["site"] }),
  table("bi_mart.dim_datum", { name: "DIM_DATUM", kind: "date" }),
  table("bi_mart.hilfe", { name: "HILFE" }),
  // Another schema on the DWH's system itself: the container counts as its system.
  schema("bi_ref", { name: "ref", system: "bi" }),
  table("bi_ref.kalender", { name: "KALENDER", kind: "date" }),
];

const M = model(...DATA);

function tableOf(m: ReturnType<typeof model>, path: string): PhysicalTable {
  const element = m.elements[`schema:${path}`];
  if (element?.kind !== "table") throw new Error(`no table ${path}`);
  return element;
}

const role = (path: string, m = M) => tableRole(m, tableOf(m, path));

describe("loads", () => {
  test("the direct sources: each once, without the table itself, by key", () => {
    const m = model(
      ...DATA,
      table("bi_mart.inkrementell", {
        name: "INKREMENTELL",
        loadsFrom: ["bi_mart.inkrementell", "erp_dbo.kunde", "erp_dbo.kopf", "erp_dbo.kopf"],
      }),
    );
    expect(tableDirectLoadSources(m, tableOf(m, "bi_mart.inkrementell"))).toEqual([
      "schema:erp_dbo.kopf",
      "schema:erp_dbo.kunde",
    ]);
  });

  test("read transitively, without the table itself, also on a cycle", () => {
    expect(tableLoadSources(M, tableOf(M, "bi_mart.fakt"))).toEqual([
      "schema:bi_mart.stage",
      "schema:erp_dbo.kopf",
    ]);
    expect(tableLoadSources(M, tableOf(M, "erp_dbo.kopf"))).toEqual([]);
    const cycle = model(
      schema("s", { name: "s" }),
      table("s.a", { name: "A", loadsFrom: ["s.b"] }),
      table("s.b", { name: "B", loadsFrom: ["s.a"] }),
    );
    expect(tableLoadSources(cycle, tableOf(cycle, "s.a"))).toEqual(["schema:s.b"]);
  });

  test("a target that is no table loads nothing", () => {
    const m = model(
      schema("s", { name: "s" }),
      table("s.t", { name: "T", loadsFrom: ["s", "s.fehlt"] }),
    );
    expect(tableLoadSources(m, tableOf(m, "s.t"))).toEqual([]);
    expect(role("s.t", m)).toBe("source");
  });

  test("a table's system is its schema's, at system level", () => {
    expect(tableSystem(M, tableOf(M, "erp_dbo.kopf"))).toBe("element:erp");
    expect(tableSystem(M, tableOf(M, "bi_ref.kalender"))).toBe("element:bi");
    const loose = model(schema("s", { name: "s", system: "fehlt" }), table("s.t", { name: "T" }));
    expect(tableSystem(loose, tableOf(loose, "s.t"))).toBeUndefined();
  });
});

describe("roles (derived, ADR-0042 §2)", () => {
  test("a table without loadsFrom in a system without loads is a source", () => {
    expect(role("erp_dbo.kopf")).toBe("source");
    expect(role("erp_dbo.kunde")).toBe("source");
    expect(isDwhTable(M, tableOf(M, "erp_dbo.kopf"))).toBe(false);
  });

  test("a DWH table that holds transaction data is a fact, also beside master data", () => {
    expect(role("bi_mart.stage")).toBe("fact");
    expect(role("bi_mart.fakt")).toBe("fact");
  });

  test("master data, a group, an org dimension or kind date make a dimension", () => {
    expect(role("bi_mart.dim_kunde")).toBe("dimension");
    expect(role("bi_mart.dim_gruppe")).toBe("dimension");
    expect(role("bi_mart.dim_werk")).toBe("dimension");
    expect(role("bi_mart.dim_datum")).toBe("dimension");
    expect(role("bi_ref.kalender")).toBe("dimension");
  });

  test("a DWH table that is neither is dwh", () => {
    expect(role("bi_mart.hilfe")).toBe("dwh");
  });

  test("a table another loads from and that loads from none stays a source in a loading system", () => {
    const m = model(
      ...DATA,
      schema("erp_report", { name: "report", system: "erp.db" }),
      table("erp_report.umsatz", {
        name: "UMSATZ",
        holds: ["rechnung"],
        loadsFrom: ["erp_dbo.kopf"],
      }),
      table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site"] }),
    );
    expect(role("erp_report.umsatz", m)).toBe("fact");
    expect(role("erp_dbo.kopf", m)).toBe("source");
    // The ERP loads now, so its tables that no table loads from are DWH tables, unless their
    // schema says where its loads land: `landing` is a source schema's.
    expect(role("erp_dbo.werk", m)).toBe("dimension");
    const landing = model(
      ...DATA.filter((element) => element.key !== "schema:erp_dbo"),
      schema("erp_dbo", { name: "dbo", system: "erp.db", landing: ["BIDW", "raw_erp"] }),
      schema("erp_report", { name: "report", system: "erp.db" }),
      table("erp_report.umsatz", {
        name: "UMSATZ",
        holds: ["rechnung"],
        loadsFrom: ["erp_dbo.kopf"],
      }),
      table("erp_dbo.werk", { name: "WERK", holdsOrg: ["site"] }),
    );
    expect(role("erp_dbo.werk", landing)).toBe("source");
  });

  test("a self-load makes a DWH table; a schema without a system counts on its own", () => {
    const m = model(
      transactionData("rechnung"),
      schema("a", { name: "a" }),
      table("a.inkrementell", { name: "INK", holds: ["rechnung"], loadsFrom: ["a.inkrementell"] }),
      table("a.daneben", { name: "DANEBEN", kind: "date" }),
      schema("b", { name: "b" }),
      table("b.allein", { name: "ALLEIN", kind: "date" }),
    );
    expect(role("a.inkrementell", m)).toBe("fact");
    expect(role("a.daneben", m)).toBe("dimension");
    expect(role("b.allein", m)).toBe("source");
  });

  test("a holds target that does not resolve counts for nothing", () => {
    const m = model(
      ...DATA,
      table("bi_mart.fehlt", { name: "FEHLT", holds: ["unbekannt"], loadsFrom: ["erp_dbo.kopf"] }),
    );
    expect(role("bi_mart.fehlt", m)).toBe("dwh");
  });

  test("the example: the dbo tables are sources, the report tables DWH tables", () => {
    const m = musterMasterData();
    expect(
      Object.fromEntries(
        Object.values(m.elements)
          .filter((element) => element.kind === "table")
          .map((element) => [element.key, tableRole(m, element)]),
      ),
    ).toEqual({
      "schema:erp_dbo.rechnungskopf": "source",
      "schema:erp_dbo.rechnungsposition": "source",
      "schema:erp_dbo.werk": "source",
      "schema:erp_report.dim_datum": "dimension",
      "schema:erp_report.dim_kunde": "dimension",
      "schema:erp_report.umsatz": "fact",
    });
  });
});

describe("DWH systems (the dbt export's targets)", () => {
  test("the systems that hold a DWH table, a container rolled up, each once by key", () => {
    expect(dwhSystems(M)).toEqual(["element:bi"]);
    const m = model(
      ...DATA,
      system("aa"),
      schema("aa_mart", { name: "mart", system: "aa" }),
      table("aa_mart.fakt", { name: "FAKT", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
      // A DWH table whose schema names no system that resolves adds none.
      schema("lose", { name: "lose", system: "fehlt" }),
      table("lose.fakt", { name: "FAKT", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
    );
    expect(dwhSystems(m)).toEqual(["element:aa", "element:bi"]);
  });

  test("a model without loads has none; the example's DWH lives on the ERP", () => {
    expect(dwhSystems(model(...DATA.filter((element) => element.kind !== "table")))).toEqual([]);
    expect(dwhSystems(musterMasterData())).toEqual(["element:erp"]);
  });
});
