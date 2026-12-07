import { contextPack, physicalChunkId } from "@c4visual/context-pack";
import { compile } from "@c4visual/engine";
import type { CompanyModel } from "@c4visual/model";
import { describe, expect, test } from "vitest";

// A physical chunk's SQL block (ADR-0013 update 2026-11-29): its comments carry display names from
// the workspace as written, inside a fence longer than any backtick run. Display names are
// workspace text, so the block costs linear time on any of them (CodeQL js/polynomial-redos).

const LONG = 200_000;

/** A PostgreSQL DWH: orders with a customer, the customer's display name `name`. */
function workspace(name: string): Map<string, string> {
  return new Map([
    ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
    [
      "catalog/systems.c4v",
      `system dwh "Data Warehouse" {
  container db "DWH-Datenbank" { technology "PostgreSQL 16" }
}
system erp "ERP" {}
`,
    ],
    [
      "catalog/data.c4v",
      `masterData kunde "${name}" {
  leading erp
  field nummer "Kundennummer" { key }
}
transactionData auftrag "Auftrag" {
  origin erp
  field nummer "Auftragsnummer" { key }
  field kunde "Besteller" { references kunde }
}
`,
    ],
    [
      "catalog/schemas/schemas.c4v",
      `schema mart "mart" {
  system dwh.db
  table fakt "fakt" {
    holds auftrag
    column nummer "nr" { key  maps auftrag.nummer }
    column kunde "kunde_nr" { maps auftrag.kunde -> nummer }
  }
  table dim "dim_kunde" {
    holds kunde
    column nummer "nr" { key  maps kunde.nummer }
  }
}
`,
    ],
  ]);
}

async function modelNamed(name: string): Promise<CompanyModel> {
  return (await compile(workspace(name))).model;
}

/** The physical chunk's Markdown and how long the pack took. */
function physicalMarkdown(model: CompanyModel): { markdown: string; ms: number } {
  const start = performance.now();
  const pack = contextPack(model, { locale: "en" });
  const ms = performance.now() - start;
  const id = physicalChunkId("data:auftrag", "element:dwh");
  return { markdown: pack.chunks.find((chunk) => chunk.id === id)?.markdown ?? "", ms };
}

/** The lines of the chunk's SQL block, without its fences. */
function sqlLines(markdown: string): string[] {
  const lines = markdown.split("\n");
  const open = lines.findIndex((line) => /^`{3,}sql$/.test(line));
  const fence = (lines[open] ?? "").slice(0, -"sql".length);
  const close = lines.indexOf(fence, open + 1);
  return lines.slice(open + 1, close);
}

describe("the SQL block of a physical chunk", () => {
  test("a comment names the join by display names and keys as written, in a wider fence", async () => {
    const { markdown } = physicalMarkdown(await modelNamed("Kunden ```stamm``` `x`"));
    expect(markdown).toContain("\n````sql\n");
    expect(sqlLines(markdown)).toEqual([
      "FROM mart.fakt f",
      "LEFT JOIN mart.dim_kunde d1 ON f.kunde_nr = d1.nr -- Besteller (field:auftrag.kunde) → Kunden ```stamm``` `x` (data:kunde)",
    ]);
  });

  test("takes linear time on a long run of white space in a name", async () => {
    const name = `Kunden${" ".repeat(LONG)}stamm`;
    const { markdown, ms } = physicalMarkdown(await modelNamed(name));
    expect(ms).toBeLessThan(1000);
    expect(sqlLines(markdown)[1]).toContain(`→ ${name} (data:kunde)`);
  });

  test("takes linear time on many unclosed wide code span openers in a name", async () => {
    const name = "`` a".repeat(LONG / 4);
    const { markdown, ms } = physicalMarkdown(await modelNamed(name));
    expect(ms).toBeLessThan(1000);
    expect(sqlLines(markdown)[1]).toContain(`→ ${name} (data:kunde)`);
  });

  test("a name with more backtick runs than a call takes arguments gets a wider fence", async () => {
    const name = `${"` ".repeat(LONG)}\`\`\`\``;
    const { markdown } = physicalMarkdown(await modelNamed(name));
    expect(markdown).toContain("\n`````sql\n");
    expect(sqlLines(markdown)).toHaveLength(2);
  });
});

// A code span's fence is longer than any backtick run inside (#308). Databricks quotes a name
// with backticks and doubles a backtick inside, so a column physically named with one backtick
// always holds a run of two.
describe("the code spans of a physical chunk", () => {
  const files = new Map([
    ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
    [
      "catalog/systems.c4v",
      `system dwh "Data Warehouse" {
  container db "Lakehouse" { technology "Databricks" }
}
system erp "ERP" {}
`,
    ],
    [
      "catalog/data.c4v",
      `transactionData auftrag "Auftrag" {
  origin erp
  field nummer "Auftragsnummer" { key }
  field art "Art" {
    type code
    value "a\`\`b" "Sonderfall"
    value "N"
  }
}
`,
    ],
    [
      "catalog/schemas/schemas.c4v",
      `schema mart "mart" {
  system dwh.db
  table fakt "fakt" {
    holds auftrag
    column nummer "nr" { key  maps auftrag.nummer }
    column art "net\`amt" { maps auftrag.art }
  }
}
`,
    ],
  ]);

  test("a column name with a backtick and a code with two stand in fences longer than their runs", async () => {
    const { model, diagnostics } = await compile(files);
    // The workspace declares no company (C4V-ORG-002); nothing else is wrong with it.
    const errors = diagnostics.filter((diagnostic) => diagnostic.severity === "error");
    expect(errors.map((diagnostic) => diagnostic.code)).toEqual(["C4V-ORG-002"]);
    const lines = physicalMarkdown(model).markdown.split("\n");
    const column = lines.findIndex((line) => line.includes("amt"));
    expect(lines[column]).toBe(
      "  - ``` f.`net``amt` ``` (`schema:mart.fakt.art`) · Art (`field:auftrag.art`) · Code",
    );
    expect(lines[column + 1]).toBe("    - Values: ``` a``b ``` Sonderfall, `N`");
  });
});
