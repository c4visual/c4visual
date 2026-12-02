import { describe, expect, test } from "vitest";
import { src014 } from "../../../src/rules/src/src-014";
import { container, model, range, schema, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

describe("C4V-SRC-014 two schema blocks for the same system, database and schema", () => {
  test("is an error", () => {
    expect(src014.code).toBe("C4V-SRC-014");
    expect(src014.severity).toBe("error");
  });

  test("reports the later block, at its identifier, with the first", () => {
    const m = model(
      system("erp"),
      container("erp.db", { technology: "Microsoft SQL Server" }),
      schema("erp_dbo", { name: "dbo", system: "erp.db", database: "ERPDB", line: 1 }),
      schema("erp_dbo2", { name: "DBO", system: "erp.db", database: "erpdb", line: 9 }),
    );
    expect(src014.check(m)).toEqual([
      {
        code: "C4V-SRC-014",
        severity: "error",
        params: { schema: "schema:erp_dbo2", first: "schema:erp_dbo" },
        target: "schema:erp_dbo2",
        source: { file: "catalog/schemas.c4v", range: range(9) },
      },
    ]);
  });

  test("a missing database is one value", () => {
    const m = model(
      system("crm"),
      schema("crm_a", { name: "dbo", system: "crm", line: 1 }),
      schema("crm_b", { name: "dbo", system: "crm", line: 2 }),
      schema("crm_c", { name: "dbo", system: "crm", database: "CRM", line: 3 }),
    );
    expect(src014.check(m).map((d) => d.target)).toEqual(["schema:crm_b"]);
  });

  test("another system, container, database or schema name is another schema", () => {
    const m = model(
      system("erp"),
      container("erp.db", { technology: "Microsoft SQL Server" }),
      container("erp.archiv", { technology: "Microsoft SQL Server" }),
      system("crm"),
      schema("a", { name: "dbo", system: "erp.db", database: "ERPDB" }),
      schema("b", { name: "dbo", system: "erp.archiv", database: "ERPDB" }),
      schema("c", { name: "dbo", system: "erp", database: "ERPDB" }),
      schema("d", { name: "dbo", system: "crm", database: "ERPDB" }),
      schema("e", { name: "dbo", system: "erp.db", database: "ERPARCHIV" }),
      schema("f", { name: "stage", system: "erp.db", database: "ERPDB" }),
      schema("g", { name: "dbo" }),
      schema("h", { name: "dbo" }),
    );
    expect(src014.check(m)).toEqual([]);
  });

  test("on PostgreSQL schema names that differ only in case are distinct", () => {
    const m = model(
      system("dwh"),
      container("dwh.db", { technology: "PostgreSQL" }),
      schema("a", { name: "mart", system: "dwh.db" }),
      schema("b", { name: "Mart", system: "dwh.db" }),
    );
    expect(src014.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src014.check(musterMasterData())).toEqual([]);
  });
});
