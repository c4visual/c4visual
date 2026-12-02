/**
 * SQL string literals of workspace codes (ADR-0042 §12: filters are SQL-quoted), the one writer
 * for the KPI SQL of the physical chunks, the MetricFlow filters and dbt's `accepted_values`.
 * Pure.
 */

import type { SqlDialect } from "@c4visual/model";

/** The backslash escapes BigQuery and Databricks (Spark SQL) read inside a quoted literal. */
const BACKSLASH_ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  "'": "\\'",
  "\n": "\\n",
  "\r": "\\r",
};

/**
 * `value` as a single-quoted SQL string literal in `dialect`, read back as exactly `value`:
 * BigQuery and Databricks read backslash escapes and no doubled `'` (BigQuery refuses it,
 * Databricks joins `'a''b'` to `ab`), so `\`, `'` and the line breaks (BigQuery allows none in a
 * quoted literal) are backslash-escaped; Snowflake reads backslash escapes and a doubled `'`, so
 * `\` is doubled and `'` doubled; every other dialect, and an unknown one, keeps a backslash as
 * written and doubles `'` (standard SQL).
 */
export function sqlStringLiteral(value: string, dialect: SqlDialect | undefined): string {
  switch (dialect) {
    case "bigquery":
    case "databricks":
      return `'${value.replace(/[\\'\n\r]/g, (char) => BACKSLASH_ESCAPES[char] ?? char)}'`;
    case "snowflake":
      return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "''")}'`;
    default:
      return `'${value.replaceAll("'", "''")}'`;
  }
}
