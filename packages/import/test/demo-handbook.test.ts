import { readdirSync, readFileSync, statSync } from "node:fs";
import { classifyFile, compile } from "@c4visual/engine";
import { locales } from "@c4visual/i18n";
import type { FileSet } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  importRows,
  importTemplate,
  readImportFile,
} from "../src/index";

// The Kennzahlenhandbuch of the demo company: the template of
// its `main` lists every KPI on the sheet „Kennzahlen“ and, read back, plans zero operations in
// either language, so the browser's round trip in `apps/web/e2e/demo/kpi-data-context.spec.ts`
// has nothing to take over. One compile for the file.

const DEMO_COMPANY = new URL("../../../examples/demo-company/", import.meta.url);

function readDemoCompany(): FileSet {
  const paths = readdirSync(DEMO_COMPANY, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, DEMO_COMPANY)).isFile())
    .filter((name) => classifyFile(name).kind !== "ignored")
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, DEMO_COMPANY), "utf8")]));
}

const compiled = await compile(readDemoCompany());
const measures = Object.values(compiled.model.elements).filter(
  (element) => element.kind === "measure",
);

describe("the demo company's Kennzahlenhandbuch", () => {
  test.each(locales)("%s: lists every KPI and re-imports with zero operations", (locale) => {
    const file = importTemplate(compiled.model, "main", { format: "xlsx", locale });
    const workbook = readImportFile(
      { name: file.fileName, data: file.data },
      DEFAULT_IMPORT_READ_LIMITS,
    );
    const rows = importRows({
      model: compiled.model,
      workbook,
      excluded: new Set(),
      failed: new Map(),
    });
    const kpiRows = rows.rows.filter((row) => row.kind === "measures");
    expect(kpiRows).toHaveLength(measures.length);
    expect(measures).toHaveLength(19);
    // Every sheet of the template, not only the handbook: the file the page downloads.
    expect(rows.rows.filter((row) => row.action !== "unchanged")).toEqual([]);
    expect(rows.rows.flatMap((row) => row.issues)).toEqual([]);
    expect(rows.operations).toEqual([]);
  });
});
