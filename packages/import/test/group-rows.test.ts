import { applyOperations, compile } from "@c4visual/engine";
import { describe, expect, test } from "vitest";
import { type ImportWorkbook, importRows, planImport } from "../src/index";

// Rows of the Stammdaten sheet that name an attribute group (ADR-0032): a row matched by its
// "Gruppen-ID" with another "Gruppe" renames the group, as a row matched by ID renames any other
// element; a group ID over the identifier limit, and any value the edit schema refuses as too
// long, is `too_long` with its limit on the column that holds it.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
  [
    "catalog/masterdata.c4v",
    [
      'masterData material "Materialstamm" {',
      '  group basis "Grunddaten" {',
      "    leading erp",
      "  }",
      "}",
      "",
    ].join("\n"),
  ],
]);

function sheet(header: readonly string[], rows: readonly (readonly string[])[]): ImportWorkbook {
  return {
    format: "xlsx",
    sheets: [
      {
        name: "Master data",
        overLimit: false,
        rows: [
          { number: 1, cells: header },
          ...rows.map((cells, index) => ({ number: index + 2, cells })),
        ],
      },
    ],
    hiddenSheets: [],
  };
}

const HEADER = ["ID", "Master data", "Group ID", "Group", "ERP"];

describe("a group row matched by its group ID", () => {
  test("another group name renames the group, and the same file re-imports unchanged", async () => {
    const base = await compile(FILES);
    const file = sheet(HEADER, [["material", "Materialstamm", "basis", "Basisdaten", "L"]]);
    const { rows, applied } = await planImport({
      model: base.model,
      workbook: file,
      apply: (operations) => applyOperations(FILES, operations, { base }),
    });
    expect(rows.operations).toEqual([
      { op: "setElementField", element: "data:material.basis", name: "Basisdaten" },
    ]);
    expect(rows.rows[0]?.changes).toEqual([
      { field: "group", column: "Group", old: "Grunddaten", new: "Basisdaten" },
    ]);
    const after = await compile(new Map([...FILES, ...(applied?.files ?? new Map())]));
    expect(after.model.elements["data:material.basis"]).toMatchObject({ name: "Basisdaten" });
    const again = importRows({
      model: after.model,
      workbook: file,
      excluded: new Set(),
      failed: new Map(),
    });
    expect(again.operations).toEqual([]);
    expect(again.rows.map((row) => row.action)).toEqual(["unchanged"]);
  });

  test("a row matched by the group name alone keeps it", async () => {
    const { model } = await compile(FILES);
    const rows = importRows({
      model,
      workbook: sheet(HEADER, [["material", "Materialstamm", "", "grunddaten", "L"]]),
      excluded: new Set(),
      failed: new Map(),
    });
    expect(rows.operations).toEqual([]);
  });

  test("after two groups swap their names, a later row's group name finds the renamed group", async () => {
    const files = new Map([
      ...FILES,
      [
        "catalog/masterdata.c4v",
        [
          'masterData material "Materialstamm" {',
          '  group billing "Billing" {',
          "    leading erp",
          "  }",
          '  group shipping "Shipping" {',
          "    leading erp",
          "  }",
          "}",
          "",
        ].join("\n"),
      ],
    ]);
    const base = await compile(files);
    const file: ImportWorkbook = {
      format: "xlsx",
      sheets: [
        {
          name: "Master data",
          overLimit: false,
          rows: [
            { number: 1, cells: HEADER },
            { number: 2, cells: ["material", "Materialstamm", "billing", "Shipping", "L"] },
            { number: 3, cells: ["material", "Materialstamm", "shipping", "Billing", "L"] },
          ],
        },
        {
          name: "Fields",
          overLimit: false,
          rows: [
            { number: 1, cells: ["Data object", "Group", "ID", "Field"] },
            { number: 2, cells: ["material", "Shipping", "gewicht", "Gewicht"] },
          ],
        },
      ],
      hiddenSheets: [],
    };
    const { rows, applied } = await planImport({
      model: base.model,
      workbook: file,
      apply: (operations) => applyOperations(files, operations, { base }),
    });
    expect(rows.rows.filter((row) => row.issues.length > 0)).toEqual([]);
    expect(rows.operations.slice(0, 2)).toEqual([
      { op: "setElementField", element: "data:material.billing", name: "Shipping" },
      { op: "setElementField", element: "data:material.shipping", name: "Billing" },
    ]);
    const after = await compile(new Map([...files, ...(applied?.files ?? new Map())]));
    expect(after.model.elements["data:material.billing"]).toMatchObject({ name: "Shipping" });
    expect(after.model.elements["field:material.gewicht"]).toMatchObject({
      group: "data:material.billing",
    });
    const again = importRows({
      model: after.model,
      workbook: file,
      excluded: new Set(),
      failed: new Map(),
    });
    expect(again.operations).toEqual([]);
  });
});

describe("a later row naming a renamed group by its old name", () => {
  test("finds the group while no other group has that name now", async () => {
    const { model } = await compile(FILES);
    const rows = importRows({
      model,
      workbook: {
        format: "xlsx",
        sheets: [
          {
            name: "Master data",
            overLimit: false,
            rows: [
              { number: 1, cells: HEADER },
              { number: 2, cells: ["material", "Materialstamm", "basis", "Basisdaten", "L"] },
            ],
          },
          {
            name: "Fields",
            overLimit: false,
            rows: [
              { number: 1, cells: ["Data object", "Group", "ID", "Field"] },
              { number: 2, cells: ["material", "Grunddaten", "gewicht", "Gewicht"] },
            ],
          },
        ],
        hiddenSheets: [],
      },
      excluded: new Set(),
      failed: new Map(),
    });
    expect(rows.rows.filter((row) => row.issues.length > 0)).toEqual([]);
    expect(rows.operations[1]).toMatchObject({ op: "addField", data: "data:material.basis" });
  });
});

describe("too long values of a group row", () => {
  test("a group ID over the identifier limit is too_long on its column", async () => {
    const { model } = await compile(FILES);
    const rows = importRows({
      model,
      workbook: sheet(HEADER, [["material", "Materialstamm", `g${"x".repeat(100)}`, "Neu", "L"]]),
      excluded: new Set(),
      failed: new Map(),
    });
    expect(rows.rows[0]?.issues).toEqual([
      {
        code: "too_long",
        sheet: "Master data",
        row: 2,
        column: "Group ID",
        params: { max: 100 },
      },
    ]);
  });

  test("a list the edit schema refuses is too_long with its limit, on its column", async () => {
    // 201 consumers of a new group: each system column is within the limits, the group's list
    // is not (`EDIT_LIMITS.list`).
    const systems = Array.from({ length: 201 }, (_, index) => `s${index + 1}`);
    const files = new Map([
      ...FILES,
      [
        "catalog/systems.c4v",
        [
          'system erp "ERP" {\n}',
          ...systems.map((id) => `system ${id} "${id.toUpperCase()}" {\n}`),
          "",
        ].join("\n"),
      ],
    ]);
    const { model } = await compile(files);
    const rows = importRows({
      model,
      workbook: sheet(
        [...HEADER, ...systems.map((id) => id.toUpperCase())],
        [["material", "Materialstamm", "neu", "Neu", "L", ...systems.map(() => "C")]],
      ),
      excluded: new Set(),
      failed: new Map(),
    });
    expect(rows.rows[0]?.issues).toEqual([
      {
        code: "too_long",
        sheet: "Master data",
        row: 2,
        column: "Consumers",
        params: { max: 200 },
      },
    ]);
  });
});
