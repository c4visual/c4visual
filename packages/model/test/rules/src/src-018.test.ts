import { describe, expect, test } from "vitest";
import { src018 } from "../../../src/rules/src/src-018";
import { container, model, range, schema, system, table } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const DATA = [
  system("bi"),
  container("bi.dwh"),
  system("crm"),
  container("crm.db"),
  schema("bi_mart", { name: "mart", system: "bi.dwh" }),
  schema("bi_core", { name: "core", system: "bi" }),
  schema("crm_mart", { name: "mart", system: "crm.db" }),
];

describe("C4V-SRC-018 a dbt name that is no valid dbt node name, or used twice in one system", () => {
  test("is a warning", () => {
    expect(src018.code).toBe("C4V-SRC-018");
    expect(src018.severity).toBe("warning");
  });

  test("reports a name that is no dbt node name, at the table", () => {
    const m = model(
      ...DATA,
      table("bi_mart.a", { name: "A", dbt: "fct-sales", line: 3 }),
      table("bi_mart.b", { name: "B", dbt: "1st_model" }),
      table("bi_mart.c", { name: "C", dbt: "" }),
      table("bi_mart.d", { name: "D", dbt: "Fct_Sales_2" }),
      table("bi_mart.e", { name: "E", dbt: "_intern" }),
    );
    const findings = src018.check(m);
    expect(findings.map((d) => d.params)).toEqual([
      { table: "schema:bi_mart.b", dbt: "1st_model", dbtProblem: "invalid" },
      { table: "schema:bi_mart.c", dbt: "", dbtProblem: "invalid" },
      { table: "schema:bi_mart.a", dbt: "fct-sales", dbtProblem: "invalid" },
    ]);
    expect(findings[2]).toEqual({
      code: "C4V-SRC-018",
      severity: "warning",
      params: { table: "schema:bi_mart.a", dbt: "fct-sales", dbtProblem: "invalid" },
      target: "schema:bi_mart.a",
      source: { file: "catalog/schemas.c4v", range: range(3) },
    });
  });

  test("reports a name used twice in one system, at each table after the first by key", () => {
    const m = model(
      ...DATA,
      table("bi_mart.fakt", { name: "FAKT", dbt: "fct_sales" }),
      // Another schema of the same system: the container counts as its system.
      table("bi_core.fakt", { name: "FAKT", dbt: "fct_sales" }),
      table("bi_mart.zweit", { name: "ZWEIT", dbt: "fct_sales" }),
      // Another system may use it; names compare exactly.
      table("crm_mart.fakt", { name: "FAKT", dbt: "fct_sales" }),
      table("bi_mart.gross", { name: "GROSS", dbt: "FCT_SALES" }),
    );
    expect(src018.check(m).map((d) => d.params)).toEqual([
      { table: "schema:bi_mart.fakt", dbt: "fct_sales", dbtProblem: "duplicate" },
      { table: "schema:bi_mart.zweit", dbt: "fct_sales", dbtProblem: "duplicate" },
    ]);
  });

  test("the tables of a schema without a resolving system count as a system of their own", () => {
    const m = model(
      schema("a", { name: "a" }),
      schema("b", { name: "b", system: "fehlt" }),
      table("a.x", { name: "X", dbt: "m" }),
      table("a.y", { name: "Y", dbt: "m" }),
      table("b.x", { name: "X", dbt: "m" }),
    );
    expect(src018.check(m).map((d) => d.target)).toEqual(["schema:a.y"]);
  });

  test("finds nothing in the example", () => {
    expect(src018.check(musterMasterData())).toEqual([]);
  });
});
