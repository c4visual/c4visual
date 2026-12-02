import { describe, expect, test } from "vitest";
import { src017 } from "../../../src/rules/src/src-017";
import {
  column,
  field,
  masterData,
  model,
  range,
  schema,
  table,
  transactionData,
} from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const DATA = [
  masterData("kunde"),
  field("kunde.nummer", { key: true }),
  transactionData("rechnung"),
  field("rechnung.nummer", { key: true }),
  schema("erp_dbo", { name: "dbo" }),
  table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"] }),
  table("erp_dbo.kunde", { name: "KUNDE", holds: ["kunde"] }),
  schema("bi_mart", { name: "mart" }),
  table("bi_mart.fakt", { name: "FAKT", holds: ["rechnung"], loadsFrom: ["erp_dbo.kopf"] }),
  table("bi_mart.dim_kunde", { name: "DIM_KUNDE", holds: ["kunde"], loadsFrom: ["erp_dbo.kunde"] }),
];

describe("C4V-SRC-017 a physical statement where it has no meaning", () => {
  test("is a warning", () => {
    expect(src017.code).toBe("C4V-SRC-017");
    expect(src017.severity).toBe("warning");
  });

  test("`dbt` on a source table, at the table", () => {
    const m = model(
      ...DATA.filter((element) => element.key !== "schema:erp_dbo.kopf"),
      table("erp_dbo.kopf", { name: "KOPF", holds: ["rechnung"], dbt: "stg_kopf", line: 4 }),
    );
    expect(src017.check(m)).toEqual([
      {
        code: "C4V-SRC-017",
        severity: "warning",
        params: { element: "schema:erp_dbo.kopf", keyword: "dbt", tableRole: "source" },
        target: "schema:erp_dbo.kopf",
        source: { file: "catalog/schemas.c4v", range: range(4) },
      },
    ]);
    // On a DWH table it names the dbt model.
    const dwh = model(
      ...DATA.filter((element) => element.key !== "schema:bi_mart.fakt"),
      table("bi_mart.fakt", {
        name: "F",
        holds: ["rechnung"],
        loadsFrom: ["erp_dbo.kopf"],
        dbt: "fct",
      }),
    );
    expect(src017.check(dwh)).toEqual([]);
  });

  test("`landing` on a schema whose tables load, at the schema with a loading table's role", () => {
    const m = model(
      ...DATA.filter((element) => element.key !== "schema:bi_mart"),
      schema("bi_mart", { name: "mart", landing: ["BIDW", "raw"], line: 7 }),
    );
    expect(src017.check(m)).toEqual([
      {
        code: "C4V-SRC-017",
        severity: "warning",
        params: { element: "schema:bi_mart", keyword: "landing", tableRole: "dimension" },
        target: "schema:bi_mart",
        source: { file: "catalog/schemas.c4v", range: range(7) },
      },
    ]);
    // On a source schema it says where the loads land.
    const source = model(
      ...DATA.filter((element) => element.key !== "schema:erp_dbo"),
      schema("erp_dbo", { name: "dbo", landing: ["BIDW", "raw"] }),
    );
    expect(src017.check(source)).toEqual([]);
  });

  test("`history` on a column of a table that is no dimension, at the column", () => {
    const m = model(
      ...DATA,
      column("bi_mart.dim_kunde.von", { name: "VON", history: "from" }),
      column("bi_mart.fakt.von", { name: "VON", history: "from", line: 9 }),
      column("erp_dbo.kunde.bis", { name: "BIS", history: "to", line: 10 }),
    );
    expect(src017.check(m).map((d) => [d.target, d.params, d.source?.range])).toEqual([
      [
        "schema:bi_mart.fakt.von",
        { element: "schema:bi_mart.fakt.von", keyword: "history", tableRole: "fact" },
        range(9),
      ],
      [
        "schema:erp_dbo.kunde.bis",
        { element: "schema:erp_dbo.kunde.bis", keyword: "history", tableRole: "source" },
        range(10),
      ],
    ]);
  });

  test("`kind date` on a table that is no dimension, at the table", () => {
    const m = model(
      ...DATA,
      table("bi_mart.dim_datum", { name: "DIM_DATUM", kind: "date" }),
      table("erp_dbo.kalender", { name: "KALENDER", kind: "date" }),
      table("bi_mart.datiert", {
        name: "DATIERT",
        kind: "date",
        holds: ["rechnung"],
        loadsFrom: ["erp_dbo.kopf"],
      }),
    );
    expect(src017.check(m).map((d) => d.params)).toEqual([
      { element: "schema:bi_mart.datiert", keyword: "kind", tableRole: "fact" },
      { element: "schema:erp_dbo.kalender", keyword: "kind", tableRole: "source" },
    ]);
  });

  test("`surrogate` together with `maps`, at the column, in a table of any role", () => {
    const m = model(
      ...DATA,
      column("bi_mart.dim_kunde.sk", { name: "SK", key: true, surrogate: true }),
      column("bi_mart.dim_kunde.sk2", {
        name: "SK2",
        key: true,
        surrogate: true,
        maps: "kunde.nummer",
      }),
    );
    expect(src017.check(m).map((d) => d.params)).toEqual([
      { element: "schema:bi_mart.dim_kunde.sk2", keyword: "surrogate", tableRole: "dimension" },
    ]);
  });

  test("a DWH table that is neither fact nor dimension has the role dwh", () => {
    const m = model(
      ...DATA,
      table("bi_mart.hilfe", { name: "HILFE" }),
      column("bi_mart.hilfe.von", { name: "VON", history: "from" }),
    );
    expect(src017.check(m).map((d) => d.params)).toEqual([
      { element: "schema:bi_mart.hilfe.von", keyword: "history", tableRole: "dwh" },
    ]);
  });

  test("finds nothing in the example", () => {
    expect(src017.check(musterMasterData())).toEqual([]);
  });
});
