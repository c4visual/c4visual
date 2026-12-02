import { compile } from "@c4visual/engine";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { DEFAULT_IMPORT_READ_LIMITS, importRows, readImportFile } from "../src/index";

// A multi-line cell (a description) with Windows line breaks: an .xlsx keeps an escaped carriage
// return (`_x000D_`, `&#13;`) as `\r`, while the CSV and .xls readers hand over `\n` alone. The
// rows read `\r\n` and `\r` as `\n`, so the row imports the same from every format.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
]);

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A one-sheet `.xlsx` of inline-string rows; each cell's XML text is written as given. */
function xlsx(rows: readonly (readonly string[])[]): Uint8Array {
  const cell = (text: string) =>
    `<c t="inlineStr"><is><t xml:space="preserve">${text}</t></is></c>`;
  const sheet = `<worksheet xmlns="${MAIN}"><sheetData>${rows
    .map((cells, index) => `<row r="${index + 1}">${cells.map(cell).join("")}</row>`)
    .join("")}</sheetData></worksheet>`;
  return zipSync({
    "_rels/.rels": strToU8(
      `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="Systems" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

describe("a description with Windows line breaks", () => {
  test("an .xlsx cell's `_x000D_` and `&#13;` are line breaks, and the row imports", async () => {
    const { model } = await compile(FILES);
    for (const text of [
      "Zeile 1_x000D_\nZeile 2",
      "Zeile 1&#13;\nZeile 2",
      "Zeile 1&#13;Zeile 2",
    ]) {
      const workbook = readImportFile(
        {
          name: "inventar.xlsx",
          data: xlsx([
            ["ID", "Name", "Description"],
            ["erp", "ERP", text],
          ]),
        },
        DEFAULT_IMPORT_READ_LIMITS,
      );
      expect(workbook.sheets[0]?.rows[1]?.cells[2]).toMatch(/\r/u);
      const { rows, operations } = importRows({
        model,
        workbook,
        excluded: new Set(),
        failed: new Map(),
      });
      expect(
        rows.map((row) => [row.action, row.issues]),
        text,
      ).toEqual([["changed", []]]);
      expect(operations).toEqual([
        { op: "setElementField", element: "element:erp", description: "Zeile 1\nZeile 2" },
      ]);
    }
  });

  test("a one-line cell with a carriage return stays invalid_value", async () => {
    const { model } = await compile(FILES);
    const workbook = readImportFile(
      {
        name: "inventar.xlsx",
        data: xlsx([
          ["ID", "Name"],
          ["erp", "E_x000D_RP"],
        ]),
      },
      DEFAULT_IMPORT_READ_LIMITS,
    );
    const { rows } = importRows({ model, workbook, excluded: new Set(), failed: new Map() });
    expect(rows.map((row) => [row.action, row.issues.map((issue) => issue.code)])).toEqual([
      ["skipped", ["invalid_value"]],
    ]);
  });
});
