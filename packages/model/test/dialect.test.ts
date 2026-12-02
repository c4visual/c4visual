import {
  DIALECT_ALIASES,
  dialectOfTechnology,
  foldIdentifier,
  quoteIdentifier,
  SQL_DIALECTS,
  schemaDialect,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { container, model, schema, system } from "./builders";

describe("dialectOfTechnology", () => {
  test.each([
    ["Microsoft SQL Server", "tsql"],
    ["microsoft sql  server 2019", "tsql"],
    ["MSSQL", "tsql"],
    ["Azure SQL Database", "tsql"],
    ["Microsoft Fabric Warehouse", "tsql"],
    ["Azure Synapse Analytics", "tsql"],
    ["PostgreSQL 16", "postgres"],
    ["Postgres", "postgres"],
    ["Oracle Database 19c", "oracle"],
    ["SAP HANA", "hana"],
    ["IBM Db2", "db2"],
    ["Snowflake", "snowflake"],
    ["Databricks SQL", "databricks"],
    ["Google BigQuery", "bigquery"],
    ["DuckDB", "duckdb"],
  ])("%s → %s", (technology, dialect) => {
    expect(dialectOfTechnology(technology)).toBe(dialect);
  });

  test("matches only where a word starts, and nothing without a technology", () => {
    expect(dialectOfTechnology("Java, On-Premises")).toBeUndefined();
    expect(dialectOfTechnology("Mysnowflake")).toBeUndefined();
    expect(dialectOfTechnology("Hausinterne Datenbank")).toBeUndefined();
    expect(dialectOfTechnology(undefined)).toBeUndefined();
  });

  test("every alias names a dialect of the closed set", () => {
    const dialects: readonly string[] = SQL_DIALECTS;
    for (const [, dialect] of DIALECT_ALIASES) expect(dialects).toContain(dialect);
  });
});

describe("schemaDialect", () => {
  const m = model(
    system("erp"),
    container("erp.db", { technology: "Microsoft SQL Server" }),
    container("erp.app", { technology: "Java" }),
  );

  test("the declared dialect wins over the container's technology", () => {
    expect(schemaDialect(m, schema("a", { system: "erp.db", dialect: "postgres" }))).toBe(
      "postgres",
    );
    expect(schemaDialect(m, schema("b", { system: "erp.db" }))).toBe("tsql");
  });

  test("a system, a container without a matching technology and no system give none", () => {
    expect(schemaDialect(m, schema("a", { system: "erp" }))).toBeUndefined();
    expect(schemaDialect(m, schema("b", { system: "erp.app" }))).toBeUndefined();
    expect(schemaDialect(m, schema("c"))).toBeUndefined();
    expect(schemaDialect(m, schema("d", { system: "erp.fehlt" }))).toBeUndefined();
  });
});

describe("foldIdentifier", () => {
  test("PostgreSQL keeps the name, every other dialect folds to upper case", () => {
    expect(foldIdentifier("Kunde", "postgres")).toBe("Kunde");
    expect(foldIdentifier("Kunde", "tsql")).toBe("KUNDE");
    expect(foldIdentifier("Kunde", "oracle")).toBe("KUNDE");
    expect(foldIdentifier("Kunde", undefined)).toBe("KUNDE");
  });
});

describe("quoteIdentifier", () => {
  test("keeps a plain identifier in the dialect's folded case", () => {
    expect(quoteIdentifier("RECHNUNG_NR", "tsql")).toBe("RECHNUNG_NR");
    expect(quoteIdentifier("Rechnung_Nr", "tsql")).toBe("Rechnung_Nr");
    expect(quoteIdentifier("RECHNUNG_NR", "oracle")).toBe("RECHNUNG_NR");
    expect(quoteIdentifier("rechnung_nr", "postgres")).toBe("rechnung_nr");
  });

  test("quotes any other name the dialect's way", () => {
    expect(quoteIdentifier("Rechnung Nr", "tsql")).toBe("[Rechnung Nr]");
    expect(quoteIdentifier("a]b", "tsql")).toBe("[a]]b]");
    expect(quoteIdentifier("rechnung_nr", "oracle")).toBe('"rechnung_nr"');
    expect(quoteIdentifier("RECHNUNG_NR", "postgres")).toBe('"RECHNUNG_NR"');
    expect(quoteIdentifier('a"b', "db2")).toBe('"a""b"');
    expect(quoteIdentifier("net amount", "databricks")).toBe("`net amount`");
    expect(quoteIdentifier("a`b", "bigquery")).toBe("`a\\`b`");
  });

  test("quotes a common reserved word, and gives no text without a dialect", () => {
    expect(quoteIdentifier("DATE", "tsql")).toBe("[DATE]");
    expect(quoteIdentifier("order", "postgres")).toBe('"order"');
    expect(quoteIdentifier("KUNDE", undefined)).toBeUndefined();
  });
});
