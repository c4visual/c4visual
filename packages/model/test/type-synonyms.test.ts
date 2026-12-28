import { expect, test } from "vitest";
import { isSameType } from "../src/type-synonyms";
import type { SqlDialect } from "../src/types/values";

/** `same`: also the other way round. */
const check = (dialect: SqlDialect | undefined, one: string, other: string, same: boolean) => {
  expect(isSameType(one, other, dialect), `${dialect}: ${one} / ${other}`).toBe(same);
  expect(isSameType(other, one, dialect), `${dialect}: ${other} / ${one}`).toBe(same);
};

test("how a type is written does not matter, its length does", () => {
  check(undefined, "NVARCHAR(10)", "nvarchar (10)", true);
  check(undefined, "NVARCHAR(10)", "nvarchar", true);
  check(undefined, "DECIMAL(10, 2)", "decimal(10,2)", true);
  check(undefined, "DECIMAL(10)", "decimal(10,0)", true);
  check(undefined, "DECIMAL(10,2)", "decimal(12,2)", false);
  check(undefined, "timestamp(6) with time zone", "TIMESTAMP WITH TIME ZONE", true);
  check(undefined, "timestamp(6) with time zone", "timestamp(6)", false);
});

test.each<[SqlDialect, string, string]>([
  ["tsql", "INTEGER", "int"],
  ["tsql", "character varying(20)", "varchar(20)"],
  ["tsql", "numeric(10,2)", "DECIMAL(10,2)"],
  ["tsql", "real", "float(24)"],
  ["tsql", "float(53)", "double precision"],
  ["db2", "FLOAT(53)", "DOUBLE"],
  ["postgres", "varchar(20)", "character varying(20)"],
  ["postgres", "int4", "integer"],
  ["postgres", "timestamptz(6)", "timestamp(6) with time zone"],
  ["postgres", "timestamp", "timestamp without time zone"],
  ["postgres", "float", "double precision"],
  ["oracle", "VARCHAR(20)", "VARCHAR2(20)"],
  ["oracle", "DECIMAL(10,2)", "NUMBER(10,2)"],
  ["oracle", "INTEGER", "NUMBER(38,0)"],
  ["db2", "NUMERIC(10,2)", "DECIMAL(10,2)"],
  ["hana", "INT", "INTEGER"],
  ["snowflake", "TEXT", "VARCHAR(16777216)"],
  ["snowflake", "INT", "NUMBER(38,0)"],
  ["databricks", "INTEGER", "INT"],
  ["databricks", "LONG", "BIGINT"],
  ["bigquery", "BIGINT", "INT64"],
  ["duckdb", "TEXT", "VARCHAR"],
])("%s: %s is %s", (dialect, one, other) => {
  check(dialect, one, other, true);
  // Without the dialect nobody knows.
  check(
    undefined,
    one,
    other,
    one.replace(/\s/g, "").toUpperCase() === other.replace(/\s/g, "").toUpperCase(),
  );
});

test("a synonym with another length, one of another dialect and a type that only holds much the same are different", () => {
  check("postgres", "varchar(20)", "character varying(30)", false);
  check("oracle", "INTEGER", "NUMBER(10,2)", false);
  check("tsql", "int4", "int", false);
  check("tsql", "datetime", "datetime2", false);
  check("postgres", "float(10)", "double precision", false);
  check("postgres", "float(10)", "real", true);
  check("tsql", "real", "float", false);
  check("tsql", "double precision", "float(24)", false);
  check("snowflake", "CHAR", "VARCHAR(100)", false);
  check("snowflake", "CHAR(100)", "VARCHAR(100)", true);
  // A name every object has is no synonym.
  check("tsql", "constructor", "int", false);
});
