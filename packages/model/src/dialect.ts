import type { CompanyModel } from "./model";
import type { PhysicalSchema } from "./types/schema";
import type { SqlDialect } from "./types/values";

/**
 * The alias table of ADR-0042 §9: words of a container's `technology` and the dialect each names,
 * in the order they are tried. A word matches case-insensitively where a word of the technology
 * starts (`"Microsoft SQL Server 2019"` → `tsql`, `"PostgreSQL 16"` → `postgres`); a two-word
 * alias matches across any whitespace. The first alias that matches wins.
 */
export const DIALECT_ALIASES: readonly (readonly [alias: string, dialect: SqlDialect])[] = [
  ["sql server", "tsql"],
  ["mssql", "tsql"],
  ["azure sql", "tsql"],
  ["fabric", "tsql"],
  ["synapse", "tsql"],
  ["postgres", "postgres"],
  ["oracle", "oracle"],
  ["hana", "hana"],
  ["db2", "db2"],
  ["snowflake", "snowflake"],
  ["databricks", "databricks"],
  ["bigquery", "bigquery"],
  ["duckdb", "duckdb"],
];

/** One pattern per alias: at a word start (string start or after a non-alphanumeric character). */
const ALIAS_PATTERNS: readonly (readonly [RegExp, SqlDialect])[] = DIALECT_ALIASES.map(
  ([alias, dialect]) => [new RegExp(`(?:^|[^a-z0-9])${alias.replace(" ", "\\s+")}`, "i"), dialect],
);

/**
 * The dialect a container's `technology` names through the alias table (`DIALECT_ALIASES`), or
 * `undefined` when no alias matches (or there is no technology).
 */
export function dialectOfTechnology(technology: string | undefined): SqlDialect | undefined {
  if (technology === undefined) return undefined;
  return ALIAS_PATTERNS.find(([pattern]) => pattern.test(technology))?.[1];
}

/**
 * The dialect in effect for a schema (ADR-0042 §9): its `dialect`, else the `technology` of the
 * container its `system` names through the alias table. A schema on a system (no container) has
 * no technology, so without `dialect` it has no dialect (C4V-SRC-020): MCP and the context pack
 * then give join pairs and no SQL text.
 */
export function schemaDialect(
  model: CompanyModel,
  schema: Pick<PhysicalSchema, "system" | "dialect">,
): SqlDialect | undefined {
  if (schema.dialect !== undefined) return schema.dialect;
  if (schema.system === undefined) return undefined;
  const element = model.elements[schema.system];
  return element?.kind === "container" ? dialectOfTechnology(element.technology) : undefined;
}

/**
 * The form two physical names are compared in (C4V-SRC-008, C4V-SRC-014): names are equal when
 * their folded forms are. PostgreSQL keeps a name as written (it folds only plain unquoted names
 * to lower case, so two stored names that differ only in case are distinct); Oracle, DB2, HANA and
 * Snowflake fold to upper case; SQL Server, the other dialects and an unknown dialect compare
 * case-insensitively, also in upper case.
 */
export function foldIdentifier(name: string, dialect: SqlDialect | undefined): string {
  return dialect === "postgres" ? name : name.toUpperCase();
}

/**
 * The dialect's true literal (ADR-0042 §4), what a `history current` column is compared with: `1`
 * on SQL Server (a `BIT` flag), Oracle and DB2 (flags are numbers there), `TRUE` on PostgreSQL and
 * the other dialects. `undefined` for an unknown dialect: without a dialect there is no SQL text
 * (C4V-SRC-020).
 */
export function trueLiteral(dialect: SqlDialect | undefined): string | undefined {
  if (dialect === undefined) return undefined;
  return dialect === "tsql" || dialect === "oracle" || dialect === "db2" ? "1" : "TRUE";
}

/** Plain identifiers per case rule: what a dialect accepts unquoted. */
const PLAIN_ANY_CASE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const PLAIN_UPPER = /^[A-Z_][A-Z0-9_]*$/;
const PLAIN_LOWER = /^[a-z_][a-z0-9_]*$/;

/**
 * SQL reserved words that are common as physical names (`DATE`, `ORDER`, `USER`, …): quoted in
 * every dialect. Not every reserved word of every dialect, the ones a source table is likely to
 * use as a name.
 */
const RESERVED = new Set([
  "ALL",
  "AND",
  "AS",
  "ASC",
  "BETWEEN",
  "BY",
  "CASE",
  "CHECK",
  "COLUMN",
  "CONSTRAINT",
  "CREATE",
  "CROSS",
  "CURRENT",
  "DATE",
  "DEFAULT",
  "DELETE",
  "DESC",
  "DISTINCT",
  "DROP",
  "ELSE",
  "END",
  "EXISTS",
  "FALSE",
  "FOR",
  "FOREIGN",
  "FROM",
  "FULL",
  "GROUP",
  "HAVING",
  "IN",
  "INNER",
  "INSERT",
  "INTO",
  "IS",
  "JOIN",
  "KEY",
  "LEFT",
  "LIKE",
  "NOT",
  "NULL",
  "OF",
  "ON",
  "OR",
  "ORDER",
  "OUTER",
  "PRIMARY",
  "REFERENCES",
  "RIGHT",
  "SELECT",
  "SET",
  "TABLE",
  "THEN",
  "TIME",
  "TIMESTAMP",
  "TO",
  "TRUE",
  "UNION",
  "UNIQUE",
  "UPDATE",
  "USER",
  "VALUES",
  "VIEW",
  "WHEN",
  "WHERE",
  "WITH",
]);

/**
 * A physical name as the dialect writes it in SQL text (ADR-0042 §1): as it is when it is a plain
 * identifier in the dialect's folded case (any case for the case-insensitive dialects, upper case
 * for Oracle, DB2, HANA and Snowflake, lower case for PostgreSQL) and no common reserved word;
 * otherwise quoted, `[…]` on SQL Server, backticks on Databricks and BigQuery, `"…"` elsewhere,
 * with the closing quote doubled (or escaped with a backslash on BigQuery). `undefined` for an
 * unknown dialect: without a dialect there is no SQL text (C4V-SRC-020).
 */
export function quoteIdentifier(name: string, dialect: SqlDialect | undefined): string | undefined {
  if (dialect === undefined) return undefined;
  if (isPlain(name, dialect) && !RESERVED.has(name.toUpperCase())) return name;
  switch (dialect) {
    case "tsql":
      return `[${name.replaceAll("]", "]]")}]`;
    case "databricks":
      return `\`${name.replaceAll("`", "``")}\``;
    case "bigquery":
      return `\`${name.replaceAll("\\", "\\\\").replaceAll("`", "\\`")}\``;
    default:
      return `"${name.replaceAll('"', '""')}"`;
  }
}

function isPlain(name: string, dialect: SqlDialect): boolean {
  switch (dialect) {
    case "postgres":
      return PLAIN_LOWER.test(name);
    case "oracle":
    case "db2":
    case "hana":
    case "snowflake":
      return PLAIN_UPPER.test(name);
    default:
      return PLAIN_ANY_CASE.test(name);
  }
}
