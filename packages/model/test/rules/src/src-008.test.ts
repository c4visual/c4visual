import { describe, expect, test } from "vitest";
import { src008 } from "../../../src/rules/src/src-008";
import { column, container, model, range, schema, system, table } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

const FILE = "catalog/schemas.c4v";

describe("C4V-SRC-008 two tables or columns with the same physical name", () => {
  test("is an error", () => {
    expect(src008.code).toBe("C4V-SRC-008");
    expect(src008.severity).toBe("error");
  });

  test("reports the later table of a schema, at its identifier, with the first", () => {
    const m = model(
      system("erp"),
      container("erp.db", { technology: "Microsoft SQL Server" }),
      schema("erp_dbo", { name: "dbo", system: "erp.db", line: 1 }),
      table("erp_dbo.kopf", { name: "RECHNUNG", line: 2 }),
      table("erp_dbo.kopf2", { name: "Rechnung", line: 3 }),
    );
    expect(src008.check(m)).toEqual([
      {
        code: "C4V-SRC-008",
        severity: "error",
        params: { element: "schema:erp_dbo.kopf2", first: "schema:erp_dbo.kopf" },
        target: "schema:erp_dbo.kopf2",
        source: { file: FILE, range: range(3) },
      },
    ]);
  });

  test("reports two columns of a table, and every later duplicate", () => {
    const m = model(
      system("erp"),
      schema("erp_dbo", { name: "dbo", system: "erp" }),
      table("erp_dbo.kopf", { name: "KOPF", line: 1 }),
      column("erp_dbo.kopf.nummer", { name: "NR", line: 2 }),
      column("erp_dbo.kopf.nr", { name: "nr", line: 3 }),
      column("erp_dbo.kopf.nr2", { name: "Nr", line: 4 }),
      column("erp_dbo.kopf.datum", { name: "DATUM", line: 5 }),
    );
    // An unknown dialect (a system without a container) compares case-insensitively.
    expect(src008.check(m).map((d) => [d.target, d.params.first])).toEqual([
      ["schema:erp_dbo.kopf.nr", "schema:erp_dbo.kopf.nummer"],
      ["schema:erp_dbo.kopf.nr2", "schema:erp_dbo.kopf.nummer"],
    ]);
  });

  test("on PostgreSQL two names that differ only in case are distinct", () => {
    const m = model(
      system("dwh"),
      container("dwh.db", { technology: "PostgreSQL 16" }),
      schema("mart", { name: "mart", system: "dwh.db" }),
      table("mart.a", { name: "sales", line: 1 }),
      table("mart.b", { name: "Sales", line: 2 }),
      table("mart.c", { name: "sales", line: 3 }),
    );
    expect(src008.check(m).map((d) => d.target)).toEqual(["schema:mart.c"]);
  });

  test("Oracle folds to upper case, and the declared dialect wins over the technology", () => {
    const m = model(
      system("dwh"),
      container("dwh.db", { technology: "PostgreSQL" }),
      schema("ora", { name: "ORA", system: "dwh.db", dialect: "oracle" }),
      table("ora.a", { name: "kunde", line: 1 }),
      table("ora.b", { name: "KUNDE", line: 2 }),
    );
    expect(src008.check(m).map((d) => d.target)).toEqual(["schema:ora.b"]);
  });

  test("compares within one schema and one table only", () => {
    const m = model(
      system("erp"),
      schema("a", { name: "dbo", system: "erp" }),
      table("a.kopf", { name: "KOPF" }),
      column("a.kopf.nr", { name: "NR" }),
      table("a.pos", { name: "POS" }),
      column("a.pos.nr", { name: "NR" }),
      schema("b", { name: "stage", system: "erp" }),
      table("b.kopf", { name: "KOPF" }),
    );
    expect(src008.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src008.check(musterMasterData())).toEqual([]);
  });
});
