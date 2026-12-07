import { strFromU8, unzipSync } from "fflate";
import { expect, test } from "vitest";
import { tableXlsx } from "../src/features/export/table-xlsx";

const sheetOf = (bytes: Uint8Array) =>
  strFromU8(unzipSync(bytes)["xl/worksheets/sheet1.xml"] ?? new Uint8Array());

test("the same rows give the same bytes", () => {
  const rows = [
    ["Name", "System"],
    ["Kunde", "ERP"],
  ];
  expect(tableXlsx("Tabelle", rows)).toEqual(tableXlsx("Tabelle", rows));
});

test("cells are inline strings with a bold header, empty cells are left out", () => {
  const sheet = sheetOf(
    tableXlsx("Tabelle", [
      ["Name", "", "C"],
      ["=1+1", "x", ""],
    ]),
  );
  expect(sheet).toContain(
    '<row r="1"><c r="A1" s="1" t="inlineStr"><is><t xml:space="preserve">Name</t></is></c><c r="C1" s="1" t="inlineStr">',
  );
  expect(sheet).toContain('<c r="A2" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>');
  expect(sheet).not.toMatch(/<f(?:\s|>)/u);
  expect(sheet).toContain('state="frozen"');
});

test("XML specials, control characters and literal escapes are stored as SpreadsheetML reads them", () => {
  const sheet = sheetOf(tableXlsx("T", [['a<b & "c"', "x\u0001y", "_x0041_"]]));
  expect(sheet).toContain("a&lt;b &amp; &quot;c&quot;");
  expect(sheet).toContain("x_x0001_y");
  expect(sheet).toContain("_x005F_x0041_");
});

test("a sheet name Excel refuses is an error", () => {
  expect(() => tableXlsx("a/b", [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("", [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("x".repeat(32), [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("'a", [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("a'", [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("History", [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("history", [["x"]])).toThrow(/worksheet name/u);
  expect(() => tableXlsx("a'b", [["x"]])).not.toThrow();
  expect(() => tableXlsx("History 2026", [["x"]])).not.toThrow();
});
