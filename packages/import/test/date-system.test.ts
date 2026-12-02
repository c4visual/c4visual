import { compile } from "@c4visual/engine";
import { wellKnownProperty } from "@c4visual/model";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { DEFAULT_IMPORT_READ_LIMITS, importRows, readImportFile } from "../src/index";
import { wellKnownCell } from "../src/values";

// A workbook's date cell arrives as its serial number. A workbook in the 1904 date system
// (`workbookPr date1904`: Excel for Mac 2008 and older by default) counts it from 1904-01-01,
// 1462 days after the 1900 system's 1899-12-30, so its serials are read with that offset.

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
]);

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A one-sheet `.xlsx`: a number cell for a number, an inline string otherwise. */
function xlsx(rows: readonly (readonly (string | number)[])[], workbookPr = ""): Uint8Array {
  const cell = (value: string | number) =>
    typeof value === "number"
      ? `<c><v>${value}</v></c>`
      : `<c t="inlineStr"><is><t>${value}</t></is></c>`;
  const sheet = `<worksheet xmlns="${MAIN}"><sheetData>${rows
    .map((cells, index) => `<row r="${index + 1}">${cells.map(cell).join("")}</row>`)
    .join("")}</sheetData></worksheet>`;
  return zipSync({
    "_rels/.rels": strToU8(
      `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}">${workbookPr}<sheets><sheet name="Systems" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  });
}

function read(data: Uint8Array) {
  return readImportFile({ name: "inventar.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS);
}

describe("the date system of a workbook", () => {
  test("wellKnownCell reads a 1904-system serial 1462 days later", () => {
    const contractEnd = wellKnownProperty("contract_end", "system");
    if (contractEnd === undefined) throw new Error("contract_end is well-known");
    expect(wellKnownCell(contractEnd, "47118", false, true)).toBe("2028-12-31");
    expect(wellKnownCell(contractEnd, "45656", false, true, true)).toBe("2028-12-31");
    expect(wellKnownCell(contractEnd, "10000", false, true, true)).toBe("1931-05-19");
    // The last day either system holds is 9999-12-31.
    expect(wellKnownCell(contractEnd, "2958465", false, true)).toBe("9999-12-31");
    expect(wellKnownCell(contractEnd, "2957003", false, true, true)).toBe("9999-12-31");
    expect(wellKnownCell(contractEnd, "2957004", false, true, true)).toBeUndefined();
    // A typed date is no serial.
    expect(wellKnownCell(contractEnd, "31.12.2028", false, false, true)).toBe("2028-12-31");
  });

  test("the .xlsx reader passes `workbookPr date1904` on, the 1900 system leaves it out", () => {
    const rows = [["ID"], ["erp"]];
    expect(read(xlsx(rows))).not.toHaveProperty("date1904");
    expect(read(xlsx(rows, '<workbookPr date1904="0"/>'))).not.toHaveProperty("date1904");
    expect(read(xlsx(rows, '<workbookPr date1904="false"/>'))).not.toHaveProperty("date1904");
    expect(read(xlsx(rows, '<workbookPr date1904="1"/>'))).toMatchObject({ date1904: true });
    expect(read(xlsx(rows, '<workbookPr date1904="true"/>'))).toMatchObject({ date1904: true });
  });

  test("`date1904` is read as an xsd:boolean: whitespace around the value does not count", () => {
    const rows = [["ID"], ["erp"]];
    for (const value of [" true ", "\ttrue", "1 ", "\n 1\n", "&#9;true&#10;", "&#13;1"]) {
      expect(read(xlsx(rows, `<workbookPr date1904="${value}"/>`)), value).toMatchObject({
        date1904: true,
      });
    }
    for (const value of [" false ", "0", " 0\t", "", " ", "True", "yes", "1 1", "t rue"]) {
      expect(read(xlsx(rows, `<workbookPr date1904="${value}"/>`)), value).not.toHaveProperty(
        "date1904",
      );
    }
  });

  test("a 1904-system workbook's date cell imports as the date it shows", async () => {
    const { model } = await compile(FILES);
    const plan = (workbookPr: string, serial: number) =>
      importRows({
        model,
        workbook: read(
          xlsx(
            [
              ["ID", "Name", "contract_end"],
              ["erp", "ERP", serial],
            ],
            workbookPr,
          ),
        ),
        excluded: new Set(),
        failed: new Map(),
      }).operations;
    const contractEnd = [
      { op: "setProperty", element: "element:erp", key: "contract_end", value: "2028-12-31" },
    ];
    expect(plan("", 47118)).toEqual(contractEnd);
    expect(plan('<workbookPr date1904="1"/>', 45656)).toEqual(contractEnd);
  });
});
