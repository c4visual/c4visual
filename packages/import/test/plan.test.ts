import { API_ERROR_STATUS } from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { getResources } from "@c4visual/i18n";
import type { EditOperation } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  DEFAULT_IMPORT_READ_LIMITS,
  ImportError,
  type ImportWorkbook,
  importRows,
  planImport,
  readImportFile,
  rowId,
} from "../src/index";

// The one planning loop of the server's import and `c4visual import`: rows → operations →
// `apply`, a refused row skipped as `planner_failed` and the rest planned again.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["departments/it/it.c4v", 'department it "IT" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n  owner it\n}\n'],
]);

const ui = getResources("en", "ui").import.column.systems;

function systems(...rows: (readonly string[])[]): ImportWorkbook {
  const cells = [[ui.id, ui.name, ui.vendor], ...rows];
  return {
    format: "csv",
    delimiter: ";",
    encoding: "utf-8",
    sheets: [
      {
        name: "systeme",
        rows: cells.map((row, index) => ({ number: index + 1, cells: [...row] })),
        overLimit: false,
      },
    ],
  };
}

describe("planImport", () => {
  test("a cell with half of a surrogate pair is the row's issue, not the submit's", async () => {
    const { model } = await compile(FILES);
    const workbook = systems(
      ["", "A\ud800B", ""],
      ["", "MES", "Vendor \udc00"],
      ["", "Lager \u{1F4E6}", ""],
    );
    const rows = importRows({ model, workbook, excluded: new Set(), failed: new Map() });
    expect(rows.rows.map((row) => [row.action, row.issues.map((issue) => issue.code)])).toEqual([
      ["skipped", ["invalid_value"]],
      ["skipped", ["invalid_value"]],
      ["new", []],
    ]);
  });

  test("plans the rows' operations with apply, as the engine applies them", async () => {
    const base = await compile(FILES);
    const workbook = systems(["erp", "", "SAP"], ["mes", "MES", ""]);
    const batches: (readonly EditOperation[])[] = [];
    const { rows, applied } = await planImport({
      model: base.model,
      workbook,
      apply: (operations) => {
        batches.push(operations);
        return applyOperations(FILES, operations, { base });
      },
    });
    expect(rows.rows.map((row) => [row.row, row.action])).toEqual([
      [2, "changed"],
      [3, "new"],
    ]);
    expect(batches).toEqual([rows.operations]);
    expect([...(applied?.files.keys() ?? [])]).toEqual(["catalog/systems.c4v"]);
  });

  test("a refused row is planner_failed; the others are planned again without it", async () => {
    const base = await compile(FILES);
    const workbook = systems(["erp", "", "SAP"], ["mes", "MES", ""]);
    let calls = 0;
    const { rows, applied } = await planImport({
      model: base.model,
      workbook,
      excluded: new Set<string>(),
      apply: async (operations) => {
        calls++;
        if (calls === 1) {
          const index = operations.findIndex((operation) => operation.op === "addSystem");
          return { ok: false, index, failure: { reason: "id_taken", params: { id: "mes" } } };
        }
        return applyOperations(FILES, operations, { base });
      },
    });
    expect(calls).toBe(2);
    expect(rows.rows[1]).toMatchObject({
      action: "skipped",
      issues: [{ code: "planner_failed", row: 3, params: { reason: "id_taken", id: "mes" } }],
    });
    expect(applied?.ok).toBe(true);
  });

  test("no plan for 0 operations; unticked rows plan nothing", async () => {
    const base = await compile(FILES);
    const apply = () => Promise.reject(new Error("not called"));
    const unchanged = await planImport({ model: base.model, workbook: systems(["erp"]), apply });
    expect([unchanged.rows.operations.length, unchanged.applied]).toEqual([0, undefined]);
    const excluded = await planImport({
      model: base.model,
      workbook: systems(["mes", "MES"]),
      excluded: new Set([rowId("systeme", 2)]),
      apply,
    });
    expect(excluded.rows.rows[0]).toMatchObject({ action: "skipped", excluded: true });
  });
});

describe("ImportError", () => {
  test("carries the API's code, status and details; the read limits are the server's defaults", () => {
    expect(DEFAULT_IMPORT_READ_LIMITS).toEqual({ maxBytes: 20 * 1024 * 1024, maxFiles: 2000 });
    let thrown: unknown;
    try {
      readImportFile({ name: "leer.csv", data: new Uint8Array() }, DEFAULT_IMPORT_READ_LIMITS);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ImportError);
    expect(thrown).toMatchObject({
      code: "invalid_import",
      statusCode: API_ERROR_STATUS.invalid_import,
      details: { reason: "empty" },
    });
  });
});
