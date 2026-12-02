import { contextPack, exportDbt, type PhysicalData } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import { type CompanyModel, SQL_DIALECTS, type SqlDialect } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { parseDocument } from "yaml";
import { sqlStringLiteral } from "../src/sql";

// Workspace codes as SQL string literals (ADR-0042 §12): one writer for the physical chunks' KPI
// SQL, the MetricFlow filters and dbt's `accepted_values`, per dialect. BigQuery and Databricks
// read backslash escapes and no doubled quote, Snowflake both, the others standard SQL.

/** A code with a quote and one ending in a backslash, the two characters dialects differ on. */
const QUOTE = "O'Hara";
const BACKSLASH = "IC\\";

/** The literal of each code per dialect, as the dialect reads it back. */
const EXPECTED: Readonly<Record<SqlDialect, readonly [quote: string, backslash: string]>> = {
  tsql: ["'O''Hara'", "'IC\\'"],
  postgres: ["'O''Hara'", "'IC\\'"],
  oracle: ["'O''Hara'", "'IC\\'"],
  hana: ["'O''Hara'", "'IC\\'"],
  db2: ["'O''Hara'", "'IC\\'"],
  duckdb: ["'O''Hara'", "'IC\\'"],
  snowflake: ["'O''Hara'", "'IC\\\\'"],
  bigquery: ["'O\\'Hara'", "'IC\\\\'"],
  databricks: ["'O\\'Hara'", "'IC\\\\'"],
};

/** The technology that names each dialect through the alias table. */
const TECHNOLOGY: Readonly<Record<SqlDialect, string>> = {
  tsql: "SQL Server",
  postgres: "PostgreSQL 16",
  oracle: "Oracle",
  hana: "SAP HANA",
  db2: "DB2",
  duckdb: "DuckDB",
  snowflake: "Snowflake",
  bigquery: "BigQuery",
  databricks: "Databricks",
};

describe("sqlStringLiteral", () => {
  test("covers every dialect", () => {
    expect(Object.keys(EXPECTED).sort()).toEqual([...SQL_DIALECTS].sort());
  });

  test.each(SQL_DIALECTS)("%s: a quote and a backslash as the dialect reads them", (dialect) => {
    expect(sqlStringLiteral(QUOTE, dialect)).toBe(EXPECTED[dialect][0]);
    expect(sqlStringLiteral(BACKSLASH, dialect)).toBe(EXPECTED[dialect][1]);
  });

  test("an unknown dialect is standard SQL; a crafted code stays one literal", () => {
    expect(sqlStringLiteral(QUOTE, undefined)).toBe("'O''Hara'");
    expect(sqlStringLiteral("\\') OR 1=1 --", "snowflake")).toBe("'\\\\'') OR 1=1 --'");
    expect(sqlStringLiteral("\\') OR 1=1 --", "bigquery")).toBe("'\\\\\\') OR 1=1 --'");
  });

  test("BigQuery and Databricks escape line breaks, which BigQuery refuses in a literal", () => {
    expect(sqlStringLiteral("a\nb\rc", "bigquery")).toBe("'a\\nb\\rc'");
    expect(sqlStringLiteral("a\nb", "databricks")).toBe("'a\\nb'");
    expect(sqlStringLiteral("a\nb", "postgres")).toBe("'a\nb'");
  });

  test("SQL Server writes a value outside ASCII as a Unicode literal, an ASCII one plain", () => {
    expect(sqlStringLiteral("東京", "tsql")).toBe("N'東京'");
    expect(sqlStringLiteral("Größe'n", "tsql")).toBe("N'Größe''n'");
    expect(sqlStringLiteral("😀", "tsql")).toBe("N'😀'");
    expect(sqlStringLiteral("RE", "tsql")).toBe("'RE'");
    expect(sqlStringLiteral("東京", "postgres")).toBe("'東京'");
    expect(sqlStringLiteral("東京", undefined)).toBe("'東京'");
  });
});

// A DWH with a fact table (a dbt model, so a MetricFlow semantic model) loaded from the ERP's table
// (landed in the DWH, a source, so dbt's accepted_values), a code list and a KPI filtered by both
// codes.
function workspace(technology: string): Map<string, string> {
  return new Map([
    ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
    [
      "catalog/systems.c4v",
      `system dwh "Data Warehouse" {
  container db "DWH-Datenbank" { technology "${technology}" }
}
system erp "ERP" {}
`,
    ],
    [
      "catalog/data.c4v",
      `transactionData rechnung "Rechnung" {
  origin erp
  field nummer "Rechnungsnummer" { key }
  field datum "Rechnungsdatum" { type date }
  field art "Art" {
    type code
    value "O'Hara"
    value "IC\\\\"
  }
  field betrag "Betrag" { type amount }
}
`,
    ],
    [
      "departments/controlling/controlling.c4v",
      `department controlling "Controlling" {
  measure umsatz "Umsatz" {
    from rechnung.betrag
    aggregation sum
    time rechnung.datum
    where rechnung.art in "O'Hara", "IC\\\\"
  }
}
`,
    ],
    [
      "catalog/schemas/schemas.c4v",
      `schema erp_app "APP" {
  system erp
  landing "DWH" "RAW_ERP"
  table rechnung "INVOICE" {
    holds rechnung
    column nummer "INVOICE_NO" { key  maps rechnung.nummer }
    column art "INVOICE_TYPE" { maps rechnung.art }
  }
}

schema mart "MART" {
  system dwh.db
  table fakt "FACT_INVOICE" {
    dbt "fct_rechnung"
    holds rechnung
    loadsFrom erp_app.rechnung
    column nummer "INVOICE_NO" { key  maps rechnung.nummer }
    column datum "INVOICE_DATE" { datatype "DATE"  maps rechnung.datum }
    column art "INVOICE_TYPE" { maps rechnung.art }
    column betrag "AMOUNT" { datatype "NUMERIC(15,2)"  maps rechnung.betrag }
  }
}
`,
    ],
  ]);
}

function read(text: string): Record<string, unknown> {
  const document = parseDocument(text, { version: "1.1" });
  expect(document.errors, text).toEqual([]);
  return document.toJS() as Record<string, unknown>;
}

const models = new Map<SqlDialect, CompanyModel>();

beforeAll(async () => {
  for (const dialect of SQL_DIALECTS) {
    models.set(dialect, (await compile(workspace(TECHNOLOGY[dialect]))).model);
  }
});

function modelOf(dialect: SqlDialect): CompanyModel {
  return models.get(dialect) as CompanyModel;
}

describe("the codes of a KPI filter and a code list in each dialect", () => {
  test.each(SQL_DIALECTS)("%s: the physical chunk's WHERE", (dialect) => {
    const pack = contextPack(modelOf(dialect), { locale: "en" });
    const chunk = pack.chunks.find((entry) => entry.kind === "physical");
    const table = (chunk?.data as PhysicalData | undefined)?.tables.find(
      (entry) => entry.table === "schema:mart.fakt",
    );
    const [quote, backslash] = EXPECTED[dialect];
    // PostgreSQL quotes the upper-case column name, the others write it as it is.
    const column = dialect === "postgres" ? '"INVOICE_TYPE"' : "INVOICE_TYPE";
    expect(table?.measures?.[0]?.where?.[0]?.sql).toBe(`f.${column} IN (${quote}, ${backslash})`);
  });

  test.each(SQL_DIALECTS)("%s: the MetricFlow filter", (dialect) => {
    const data = read(exportDbt(modelOf(dialect), { system: "element:dwh", locale: "en" }));
    const metric = (data.metrics as { name: string; filter?: string[] }[]).find(
      (entry) => entry.name === "umsatz",
    );
    const [quote, backslash] = EXPECTED[dialect];
    expect(metric?.filter).toEqual([
      `{{ Dimension('rechnung__art') }} IN (${quote}, ${backslash})`,
    ]);
  });

  test.each(SQL_DIALECTS)("%s: accepted_values as the dialect's literals, unquoted", (dialect) => {
    const data = read(exportDbt(modelOf(dialect), { system: "element:dwh", locale: "en" }));
    const sources = data.sources as {
      tables: { name: string; columns?: { name: string; data_tests?: unknown[] }[] }[];
    }[];
    const column = sources
      .flatMap((source) => source.tables)
      .find((table) => table.name === "rechnung")
      ?.columns?.find((entry) => entry.name === "INVOICE_TYPE");
    // dbt's accepted_values writes `'{{ value }}'` unescaped: the export quotes the codes itself.
    expect(column?.data_tests).toEqual([
      {
        accepted_values: {
          arguments: { values: [...EXPECTED[dialect]], quote: false },
          config: { severity: "warn" },
        },
      },
    ]);
  });

  test("codes the dialect reads as written keep dbt's own quoting", async () => {
    const plain = workspace("PostgreSQL 16");
    plain.set(
      "catalog/data.c4v",
      (plain.get("catalog/data.c4v") as string)
        .replace(`value "O'Hara"`, 'value "RE"')
        .replace('value "IC\\\\"', 'value "GU"'),
    );
    plain.set(
      "departments/controlling/controlling.c4v",
      (plain.get("departments/controlling/controlling.c4v") as string).replace(
        `"O'Hara", "IC\\\\"`,
        '"RE", "GU"',
      ),
    );
    const model = (await compile(plain)).model;
    const text = exportDbt(model, { system: "element:dwh", locale: "en" });
    expect(text).toContain("accepted_values:\n");
    expect(text).not.toContain("quote: false");
    expect(read(text).metrics).toMatchObject([
      { filter: ["{{ Dimension('rechnung__art') }} IN ('RE', 'GU')"] },
    ]);
  });

  test("SQL Server: a code outside ASCII is a Unicode literal in the WHERE, filter and test", async () => {
    const files = workspace("SQL Server");
    files.set(
      "catalog/data.c4v",
      (files.get("catalog/data.c4v") as string)
        .replace(`value "O'Hara"`, 'value "東京"')
        .replace('value "IC\\\\"', 'value "RE"'),
    );
    files.set(
      "departments/controlling/controlling.c4v",
      (files.get("departments/controlling/controlling.c4v") as string).replace(
        `"O'Hara", "IC\\\\"`,
        '"東京", "RE"',
      ),
    );
    const model = (await compile(files)).model;
    const chunk = contextPack(model, { locale: "en" }).chunks.find(
      (entry) => entry.kind === "physical",
    );
    const table = (chunk?.data as PhysicalData | undefined)?.tables.find(
      (entry) => entry.table === "schema:mart.fakt",
    );
    expect(table?.measures?.[0]?.where?.[0]?.sql).toBe("f.INVOICE_TYPE IN (N'東京', 'RE')");
    const data = read(exportDbt(model, { system: "element:dwh", locale: "en" }));
    expect(data.metrics).toMatchObject([
      { filter: ["{{ Dimension('rechnung__art') }} IN (N'東京', 'RE')"] },
    ]);
    const sources = data.sources as {
      tables: { name: string; columns?: { name: string; data_tests?: unknown[] }[] }[];
    }[];
    const column = sources
      .flatMap((source) => source.tables)
      .find((entry) => entry.name === "rechnung")
      ?.columns?.find((entry) => entry.name === "INVOICE_TYPE");
    expect(column?.data_tests).toEqual([
      {
        accepted_values: {
          arguments: { values: ["N'東京'", "'RE'"], quote: false },
          config: { severity: "warn" },
        },
      },
    ]);
  });
});
