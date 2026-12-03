import { applyOperations, compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { type ImportWorkbook, importRows, planImport } from "../src/index";

// A systems row that changes the category and fills "Ebene" (ADR-0032: a filled cell sets its
// field). The model keeps no flag for a declared level, an undeclared one is the category's
// default; the row's level is compared with the level the system has after the category
// change, so the file's level holds after the commit and the same file re-imports unchanged.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  [
    "catalog/systems.c4v",
    [
      'system lager "Lager" {',
      "}",
      'system mes "MES" {',
      "  category mes",
      "}",
      'system leit "Leitstand" {',
      "  category mes",
      "  level 4",
      "}",
      "",
    ].join("\n"),
  ],
]);

function workbook(rows: readonly (readonly [string, string, string])[]): ImportWorkbook {
  return {
    format: "xlsx",
    sheets: [
      {
        name: "Systems",
        overLimit: false,
        rows: [
          { number: 1, cells: ["ID", "Name", "Category", "Level"] },
          ...rows.map(([id, category, level], index) => ({
            number: index + 2,
            cells: [id, "", category, level],
          })),
        ],
      },
    ],
    hiddenSheets: [],
  };
}

function plan(model: Parameters<typeof importRows>[0]["model"], rows: ImportWorkbook) {
  return importRows({ model, workbook: rows, excluded: new Set(), failed: new Map() });
}

describe("a level cell beside a changed category", () => {
  test("the level that the old category's default gave is written once the category changes", async () => {
    const base = await compile(FILES);
    const file = workbook([
      ["lager", "MES", "4"],
      ["mes", "ERP", "3"],
      ["leit", "SCADA", "4"],
    ]);
    const { rows, applied } = await planImport({
      model: base.model,
      workbook: file,
      apply: (operations) => applyOperations(FILES, operations, { base }),
    });
    expect(rows.operations).toEqual([
      { op: "setElementField", element: "element:lager", category: "mes" },
      { op: "setElementField", element: "element:lager", level: 4 },
      { op: "setElementField", element: "element:mes", category: "erp" },
      { op: "setElementField", element: "element:mes", level: 3 },
      // A declared level off the old default stays: nothing to write.
      { op: "setElementField", element: "element:leit", category: "scada" },
    ]);
    const lager = rows.rows.find((row) => row.element === "element:lager");
    expect(lager?.changes).toContainEqual({ field: "level", column: "Level", old: "3", new: "4" });

    const after = await compile(new Map([...FILES, ...(applied?.files ?? new Map())]));
    expect(after.model.elements["element:lager"]).toMatchObject({ category: "mes", level: 4 });
    expect(after.model.elements["element:mes"]).toMatchObject({ category: "erp", level: 3 });
    expect(after.model.elements["element:leit"]).toMatchObject({ category: "scada", level: 4 });
    // The same file on the result changes nothing.
    const again = plan(after.model, file);
    expect(again.operations).toEqual([]);
    expect(again.rows.map((row) => row.action)).toEqual(["unchanged", "unchanged", "unchanged"]);
  });

  test("a level the model cannot tell declared from default is written: one import is final", async () => {
    // `erp` declares `level 4`, the ERP default: the model sees the same level as for `lager`,
    // which declares none. Both rows plan the cell's level, so after one import both are on it.
    const files = new Map([
      ...FILES,
      ["catalog/erp.c4v", 'system erp "ERP" {\n  category erp\n  level 4\n}\n'],
    ]);
    const base = await compile(files);
    expect(base.model.elements["element:erp"]).toMatchObject({ level: 4 });
    const file = workbook([
      ["erp", "MES", "3"],
      ["lager", "MES", "3"],
    ]);
    const { rows, applied } = await planImport({
      model: base.model,
      workbook: file,
      apply: (operations) => applyOperations(files, operations, { base }),
    });
    expect(rows.operations).toEqual([
      { op: "setElementField", element: "element:erp", category: "mes" },
      { op: "setElementField", element: "element:erp", level: 3 },
      { op: "setElementField", element: "element:lager", category: "mes" },
      { op: "setElementField", element: "element:lager", level: 3 },
    ]);
    expect(rows.rows.find((row) => row.element === "element:erp")?.changes).toContainEqual({
      field: "level",
      column: "Level",
      old: "4",
      new: "3",
    });
    const after = await compile(new Map([...files, ...(applied?.files ?? new Map())]));
    expect(after.model.elements["element:erp"]).toMatchObject({ category: "mes", level: 3 });
    expect(after.model.elements["element:lager"]).toMatchObject({ category: "mes", level: 3 });
    const again = plan(after.model, file);
    expect(again.operations).toEqual([]);
    expect(again.rows.map((row) => row.action)).toEqual(["unchanged", "unchanged"]);
  });
});
