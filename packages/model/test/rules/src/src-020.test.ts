import { describe, expect, test } from "vitest";
import { src020 } from "../../../src/rules/src/src-020";
import { container, model, range, schema, system } from "../../builders";
import { musterMasterData } from "../../fixtures/muster-master-data";

describe("C4V-SRC-020 a schema without a dialect", () => {
  test("is an info", () => {
    expect(src020.code).toBe("C4V-SRC-020");
    expect(src020.severity).toBe("info");
  });

  test("reports a schema on a system without a container, at the schema", () => {
    const m = model(system("crm"), schema("crm_dbo", { name: "dbo", system: "crm", line: 4 }));
    expect(src020.check(m)).toEqual([
      {
        code: "C4V-SRC-020",
        severity: "info",
        params: { schema: "schema:crm_dbo" },
        target: "schema:crm_dbo",
        source: { file: "catalog/schemas.c4v", range: range(4) },
      },
    ]);
  });

  test("reports an unmatched technology, a container without one and a schema without system", () => {
    const m = model(
      system("mes"),
      container("mes.db", { technology: "Hausinterne Datenbank" }),
      container("mes.app"),
      schema("a", { name: "dbo", system: "mes.db" }),
      schema("b", { name: "dbo", system: "mes.app" }),
      schema("c", { name: "dbo" }),
    );
    expect(src020.check(m).map((d) => d.target)).toEqual(["schema:a", "schema:b", "schema:c"]);
  });

  test("the technology of a container or a declared dialect gives the dialect", () => {
    const m = model(
      system("erp"),
      container("erp.db", { technology: "Microsoft SQL Server" }),
      system("crm"),
      schema("a", { name: "dbo", system: "erp.db" }),
      schema("b", { name: "dbo", system: "crm", dialect: "snowflake" }),
    );
    expect(src020.check(m)).toEqual([]);
  });

  test("finds nothing in the example", () => {
    expect(src020.check(musterMasterData())).toEqual([]);
  });
});
