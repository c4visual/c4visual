import { describe, expect, test } from "vitest";
import { readXlsx } from "../src/index";
import { inlineRows, MAIN_NS, withDeclaredSize, xlsx, xlsxParts, zip } from "./import-fixtures";

const LIMITS = { maxBytes: 1024 * 1024, maxFiles: 2000 };

function rowsOf(data: Uint8Array): Array<Array<[number, readonly string[]]>> {
  return readXlsx(data, LIMITS).sheets.map((sheet) =>
    sheet.rows.map((row) => [row.number, row.cells]),
  );
}

const damaged = expect.objectContaining({
  code: "invalid_import",
  details: { reason: "unsupported_format" },
});

describe("readXlsx", () => {
  test("reads inline strings, rich text without phonetic runs, and escaped characters", () => {
    const data = [
      '<row r="1">',
      '<c r="A1" t="inlineStr"><is><t>Name</t></is></c>',
      '<c r="B1" t="inlineStr"><is><r><t>Fett</t></r><r><rPr><b/></rPr><t xml:space="preserve"> und dünn</t></r><rPh sb="0" eb="1"><t>ふりがな</t></rPh></is></c>',
      '<c r="C1" t="inlineStr"><is><t>Zeile_x000D_\nzwei _x005F_x000D_</t></is></c>',
      '<c r="D1" t="inlineStr"><is><t><![CDATA[a < b]]>&#x1F600;&#228;&amp;&unknown;</t></is></c>',
      // A literal CRLF or CR reads as LF, as in any XML; a written &#13; stays a CR.
      '<c r="E1" t="inlineStr"><is><t>a\r\nb\rc&#13;d</t></is></c>',
      "</row>",
    ].join("");
    expect(rowsOf(xlsx([{ name: "Inline", data }]))).toEqual([
      [[1, ["Name", "Fett und dünn", "Zeile\r\nzwei _x000D_", "a < b😀ä&&unknown;", "a\nb\nc\rd"]]],
    ]);
  });

  test("reads shared strings (rich text too) and every cached value type", () => {
    const shared = [
      "<si><t>ERP</t></si>",
      "<si><r><t>SAP </t></r><r><t>S/4</t></r><rPh><t>x</t></rPh></si>",
    ].join("");
    const data = [
      '<row r="2">',
      '<c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c>',
      '<c r="C2"><v>1.5E-3</v></c><c r="D2" t="n"><v>4711</v></c>',
      '<c r="E2" t="b"><v>0</v></c><c r="F2" t="e"><v>#N/A</v></c>',
      '<c r="G2" t="str"><f>A2&amp;B2</f><v>ERPSAP S/4</v></c>',
      '<c r="H2" t="d"><v>2026-11-12T00:00:00</v></c>',
      '<c r="I2"><f>1+1</f></c>',
      '<c r="J2" s="3"/>',
      "</row>",
    ].join("");
    expect(rowsOf(xlsx([{ name: "Typen", data }], shared))).toEqual([
      [
        [
          2,
          [
            "ERP",
            "SAP S/4",
            "0.0015",
            "4711",
            "FALSE",
            "#N/A",
            "ERPSAP S/4",
            "2026-11-12T00:00:00",
          ],
        ],
      ],
    ]);
    // The number cells (type n, also by default) are named, so 0.125 is never read as 125.
    expect(
      readXlsx(xlsx([{ name: "Typen", data }], shared), LIMITS).sheets[0]?.rows[0]?.numeric,
    ).toEqual([2, 3]);
  });

  test("numbers rows and cells without a reference after the previous one", () => {
    const data =
      '<row><c t="inlineStr"><is><t>a</t></is></c><c t="inlineStr"><is><t>b</t></is></c></row>' +
      '<row r="4"><c r="C4"><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row>';
    expect(rowsOf(xlsx([{ name: "Ohne", data }]))).toEqual([
      [
        [1, ["a", "b"]],
        [4, ["", "", "1", "2"]],
        [5, ["3"]],
      ],
    ]);
  });

  test("reads visible worksheets in tab order and names the hidden ones without reading them", () => {
    const book = xlsx([
      { name: "Systeme &amp; Daten", data: inlineRows(1) },
      { name: "Listen", data: inlineRows(1), state: "veryHidden" },
      { name: "Stammdaten", data: inlineRows(2) },
      { name: "Alt", data: inlineRows(1), state: "hidden" },
    ]);
    const { sheets, hiddenSheets } = readXlsx(book, LIMITS);
    expect(sheets.map((sheet) => [sheet.name, sheet.rows.length])).toEqual([
      ["Systeme & Daten", 1],
      ["Stammdaten", 2],
    ]);
    expect(hiddenSheets).toEqual(["Listen", "Alt"]);
    // A hidden sheet's part is never inflated, so its declared size does not count.
    const huge = withDeclaredSize(book, "xl/worksheets/sheet2.xml", LIMITS.maxBytes + 1);
    expect(readXlsx(huge, LIMITS).hiddenSheets).toEqual(["Listen", "Alt"]);
  });

  test("reads the strict namespace and prefixed element names", () => {
    const strict = "http://purl.oclc.org/ooxml/spreadsheetml/main";
    const parts = xlsxParts([{ name: "Strict", data: "" }]);
    parts["xl/workbook.xml"] = parts["xl/workbook.xml"]
      ?.replace(MAIN_NS, strict)
      .replace(
        "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
        "http://purl.oclc.org/ooxml/officeDocument/relationships",
      ) as string;
    parts["xl/worksheets/sheet1.xml"] =
      `<x:worksheet xmlns:x="${strict}"><x:sheetData><x:row r="1"><x:c r="A1" t="inlineStr"><x:is><x:t>strikt</x:t></x:is></x:c></x:row></x:sheetData></x:worksheet>`;
    expect(rowsOf(zip(parts))).toEqual([[[1, ["strikt"]]]]);
  });

  test("refuses damaged parts: bad XML, a missing shared string, rows out of order", () => {
    const bad = (data: string, shared?: string) => () =>
      readXlsx(xlsx([{ name: "A", data }], shared), LIMITS);
    expect(bad("<row><c>")).toThrow(damaged);
    expect(bad('<row r="1"><c r="A1" t="s"><v>3</v></c></row>', "<si><t>x</t></si>")).toThrow(
      damaged,
    );
    expect(bad('<row r="2"/><row r="1"/>')).toThrow(damaged);
    expect(bad('<row r="1"><c r="XFE1"><v>1</v></c></row>')).toThrow(damaged);
    const missingSheet = xlsxParts([{ name: "A", data: "" }]);
    delete missingSheet["xl/worksheets/sheet1.xml"];
    expect(() => readXlsx(zip(missingSheet), LIMITS)).toThrow(damaged);
  });

  test("never takes an address outside the file for one of its parts", () => {
    const parts = xlsxParts([{ name: "A", data: inlineRows(1) }]);
    const rels = parts["xl/_rels/workbook.xml.rels"] ?? "";
    const outside = (target: string) =>
      rels.replace('Target="worksheets/sheet1.xml"', `Target="${target}" TargetMode="External"`);
    // Also when the address reads like the name of a part.
    for (const target of ["https://example.com/sheet1.xml", "worksheets/sheet1.xml"]) {
      const book = zip({ ...parts, "xl/_rels/workbook.xml.rels": outside(target) });
      expect(readXlsx(book, LIMITS).sheets, target).toEqual([]);
    }
  });

  test("refuses two sheets of one worksheet part, which it would parse once per sheet", () => {
    const parts = xlsxParts([
      { name: "A", data: inlineRows(2) },
      { name: "B", data: inlineRows(2) },
    ]);
    expect(rowsOf(zip(parts))).toHaveLength(2);
    const workbook = parts["xl/workbook.xml"] ?? "";
    parts["xl/workbook.xml"] = workbook.replace('r:id="rId2"', 'r:id="rId1"');
    expect(() => readXlsx(zip(parts), LIMITS)).toThrow(damaged);
    expect(() => readXlsx(zip(parts), LIMITS)).toThrow("is listed twice");
  });

  test("counts every inflated part against maxBytes", () => {
    const parts = xlsxParts([{ name: "A", data: inlineRows(40) }]);
    const total = Object.entries(parts)
      .filter(([name]) => name !== "[Content_Types].xml")
      .reduce((sum, [, text]) => sum + Buffer.byteLength(text), 0);
    const data = zip(parts);
    expect(readXlsx(data, { maxBytes: total, maxFiles: 1 }).sheets).toHaveLength(1);
    expect(() => readXlsx(data, { maxBytes: total - 1, maxFiles: 1 })).toThrow(
      expect.objectContaining({ code: "payload_too_large" }),
    );
  });
});
