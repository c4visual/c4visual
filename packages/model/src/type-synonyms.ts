import type { SqlDialect } from "./types/values";

/**
 * Names that a database's own manual calls the same type, by dialect: the name, and the one it stands for, both in capitals without spaces. Only what stands
 * there, read on 2026-12-28; two types that merely hold much the same are not on it. A length is the one the name has when none is written.
 */
const SYNONYMS: Readonly<Record<SqlDialect, Readonly<Record<string, string>>>> = {
  // learn.microsoft.com, "Data type synonyms (Transact-SQL)", "decimal and numeric"
  tsql: {
    BINARYVARYING: "VARBINARY",
    CHARVARYING: "VARCHAR",
    CHARACTER: "CHAR",
    CHARACTERVARYING: "VARCHAR",
    DEC: "DECIMAL",
    NUMERIC: "DECIMAL",
    DOUBLEPRECISION: "FLOAT",
    INTEGER: "INT",
    NATIONALCHARACTER: "NCHAR",
    NATIONALCHAR: "NCHAR",
    NATIONALCHARACTERVARYING: "NVARCHAR",
    NATIONALCHARVARYING: "NVARCHAR",
    NATIONALTEXT: "NTEXT",
    ROWVERSION: "TIMESTAMP",
  },
  // postgresql.org, "Data Types", table 8.1, and "Numeric Types"
  postgres: {
    INT8: "BIGINT",
    SERIAL8: "BIGSERIAL",
    VARBIT: "BITVARYING",
    BOOL: "BOOLEAN",
    CHAR: "CHARACTER",
    VARCHAR: "CHARACTERVARYING",
    FLOAT: "DOUBLEPRECISION",
    FLOAT8: "DOUBLEPRECISION",
    INT: "INTEGER",
    INT4: "INTEGER",
    DECIMAL: "NUMERIC",
    FLOAT4: "REAL",
    INT2: "SMALLINT",
    SERIAL2: "SMALLSERIAL",
    SERIAL4: "SERIAL",
    TIMETZ: "TIMEWITHTIMEZONE",
    TIMEWITHOUTTIMEZONE: "TIME",
    TIMESTAMPTZ: "TIMESTAMPWITHTIMEZONE",
    TIMESTAMPWITHOUTTIMEZONE: "TIMESTAMP",
  },
  // docs.oracle.com, "Data Types", "ANSI Data Types Converted to Oracle Data Types", and "VARCHAR Data Type"
  oracle: {
    CHARACTER: "CHAR",
    CHARACTERVARYING: "VARCHAR2",
    CHARVARYING: "VARCHAR2",
    VARCHAR: "VARCHAR2",
    NATIONALCHARACTER: "NCHAR",
    NATIONALCHAR: "NCHAR",
    NATIONALCHARACTERVARYING: "NVARCHAR2",
    NATIONALCHARVARYING: "NVARCHAR2",
    NCHARVARYING: "NVARCHAR2",
    NUMERIC: "NUMBER",
    DECIMAL: "NUMBER",
    INTEGER: "NUMBER(38)",
    INT: "NUMBER(38)",
    SMALLINT: "NUMBER(38)",
    DOUBLEPRECISION: "FLOAT(126)",
    REAL: "FLOAT(63)",
  },
  // ibm.com, Db2 for LUW 11.5, "CREATE TABLE", built-in types
  db2: {
    INT: "INTEGER",
    DEC: "DECIMAL",
    NUMERIC: "DECIMAL",
    NUM: "DECIMAL",
    DOUBLEPRECISION: "DOUBLE",
    FLOAT: "DOUBLE",
    CHARACTER: "CHAR",
    CHARACTERVARYING: "VARCHAR",
    CHARVARYING: "VARCHAR",
    CHARACTERLARGEOBJECT: "CLOB",
    CHARLARGEOBJECT: "CLOB",
    BINARYLARGEOBJECT: "BLOB",
    NATIONALCHARACTER: "NCHAR",
    NATIONALCHAR: "NCHAR",
    NATIONALCHARACTERVARYING: "NVARCHAR",
    NATIONALCHARVARYING: "NVARCHAR",
    NCHARVARYING: "NVARCHAR",
    NCHARLARGEOBJECT: "NCLOB",
    NATIONALCHARACTERLARGEOBJECT: "NCLOB",
    BINARYVARYING: "VARBINARY",
  },
  // help.sap.com, SAP HANA SQL Reference Guide, "Data Types"
  hana: { INT: "INTEGER", DEC: "DECIMAL", FLOAT: "DOUBLE" },
  // docs.snowflake.com, numeric, string and date types
  snowflake: {
    DECIMAL: "NUMBER",
    DEC: "NUMBER",
    NUMERIC: "NUMBER",
    INT: "NUMBER(38)",
    INTEGER: "NUMBER(38)",
    BIGINT: "NUMBER(38)",
    SMALLINT: "NUMBER(38)",
    TINYINT: "NUMBER(38)",
    BYTEINT: "NUMBER(38)",
    FLOAT4: "FLOAT",
    FLOAT8: "FLOAT",
    DOUBLE: "FLOAT",
    DOUBLEPRECISION: "FLOAT",
    REAL: "FLOAT",
    CHAR: "VARCHAR(1)",
    CHARACTER: "VARCHAR(1)",
    NCHAR: "VARCHAR(1)",
    STRING: "VARCHAR",
    TEXT: "VARCHAR",
    VARCHAR2: "VARCHAR",
    NVARCHAR: "VARCHAR",
    NVARCHAR2: "VARCHAR",
    CHARVARYING: "VARCHAR",
    NCHARVARYING: "VARCHAR",
    VARBINARY: "BINARY",
    DATETIME: "TIMESTAMP_NTZ",
    TIMESTAMPNTZ: "TIMESTAMP_NTZ",
    TIMESTAMPWITHOUTTIMEZONE: "TIMESTAMP_NTZ",
    TIMESTAMPLTZ: "TIMESTAMP_LTZ",
    TIMESTAMPWITHLOCALTIMEZONE: "TIMESTAMP_LTZ",
    TIMESTAMPTZ: "TIMESTAMP_TZ",
    TIMESTAMPWITHTIMEZONE: "TIMESTAMP_TZ",
  },
  // docs.databricks.com, the page of each type, "Syntax"
  databricks: {
    LONG: "BIGINT",
    SHORT: "SMALLINT",
    BYTE: "TINYINT",
    INTEGER: "INT",
    DEC: "DECIMAL",
    NUMERIC: "DECIMAL",
    REAL: "FLOAT",
  },
  // docs.cloud.google.com, GoogleSQL "Data types"
  bigquery: {
    INT: "INT64",
    SMALLINT: "INT64",
    INTEGER: "INT64",
    BIGINT: "INT64",
    TINYINT: "INT64",
    BYTEINT: "INT64",
    DECIMAL: "NUMERIC",
    BIGDECIMAL: "BIGNUMERIC",
    BOOLEAN: "BOOL",
  },
  // duckdb.org, "Data Types", "General-Purpose Data Types"
  duckdb: {
    INT8: "BIGINT",
    LONG: "BIGINT",
    BITSTRING: "BIT",
    BYTEA: "BLOB",
    BINARY: "BLOB",
    VARBINARY: "BLOB",
    BOOL: "BOOLEAN",
    LOGICAL: "BOOLEAN",
    NUMERIC: "DECIMAL",
    FLOAT8: "DOUBLE",
    FLOAT4: "FLOAT",
    REAL: "FLOAT",
    INT4: "INTEGER",
    INT: "INTEGER",
    SIGNED: "INTEGER",
    INT2: "SMALLINT",
    SHORT: "SMALLINT",
    INT1: "TINYINT",
    DATETIME: "TIMESTAMP",
    TIMESTAMPTZ: "TIMESTAMPWITHTIMEZONE",
    CHAR: "VARCHAR",
    BPCHAR: "VARCHAR",
    TEXT: "VARCHAR",
    STRING: "VARCHAR",
  },
};

/**
 * What `FLOAT(n)` is from 25 on, where the same manuals say that up to 24 it is `REAL` ("float and real", "Numeric Types", "Data Types", "CREATE TABLE").
 * Elsewhere a length of `FLOAT` stands as it is written.
 */
const LONG_FLOAT: Partial<Readonly<Record<SqlDialect, string>>> = {
  tsql: "FLOAT",
  postgres: "DOUBLEPRECISION",
  hana: "DOUBLE",
  db2: "DOUBLE",
};

interface TypeParts {
  readonly name: string;
  /** What stands in brackets; empty: nothing. */
  readonly length: string;
}

/**
 * Whether two types are the same: written alike, upper and lower case and spaces aside, or by two names the manual of `dialect` calls the same. Many lists give
 * a type without its length, and that says nothing against one that has it; two lengths that differ are a difference. Without a dialect only the
 * writing counts.
 */
export function isSameType(one: string, other: string, dialect: SqlDialect | undefined): boolean {
  const [a, b] = [canonical(one, dialect), canonical(other, dialect)];
  return a.name === b.name && (a.length === "" || b.length === "" || a.length === b.length);
}

function canonical(type: string, dialect: SqlDialect | undefined): TypeParts {
  const parts = partsOf(type);
  if (dialect === undefined) return parts;
  const { name, length } = parts;
  const long = LONG_FLOAT[dialect];
  if (long !== undefined && name === "FLOAT" && /^\d+$/.test(length))
    return { name: Number(length) <= 24 ? "REAL" : long, length: "" };
  const names = SYNONYMS[dialect];
  if (!Object.hasOwn(names, name)) return parts;
  const of = partsOf(names[name] as string);
  return { name: of.name, length: length || of.length };
}

function partsOf(type: string): TypeParts {
  const text = type.toUpperCase().replace(/\s+/g, "");
  const open = text.indexOf("(");
  const close = text.indexOf(")", open);
  if (open < 0 || close < 0) return { name: text, length: "" };
  return {
    // `timestamp(6) with time zone`: the length stands inside the name.
    name: text.slice(0, open) + text.slice(close + 1),
    // A scale of 0 is what a number has without one.
    length: text.slice(open + 1, close).replace(/,0$/, ""),
  };
}
