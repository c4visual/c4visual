import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { readOds } from "@c4visual/import";
import { describe, expect, test } from "vitest";
import { withDeclaredSize } from "./import-fixtures.ts";
import { ods, odsCell, odsContent } from "./import-legacy-fixtures.ts";

const LIMITS = { maxBytes: 1024 * 1024, maxFiles: 2000 };

function rowsOf(data: Uint8Array): Array<Array<[number, readonly string[]]>> {
  return readOds(data, LIMITS).sheets.map((sheet) =>
    sheet.rows.map((row) => [row.number, row.cells]),
  );
}

const refusal = (reason: string) =>
  expect.objectContaining({ code: "invalid_import", details: { reason } });

const table = (name: string, rows: string, style = "") =>
  `<table:table table:name="${name}"${style === "" ? "" : ` table:style-name="${style}"`}>${rows}</table:table>`;
const row = (cells: string, attrs = "") => `<table:table-row${attrs}>${cells}</table:table-row>`;

describe("readOds", () => {
  test("reads each value type into the texts an .xlsx gives", () => {
    const cells = [
      '<table:table-cell office:value-type="float" office:value="1.5E-3"><text:p>0,0015</text:p></table:table-cell>',
      '<table:table-cell office:value-type="percentage" office:value="0.25"><text:p>25 %</text:p></table:table-cell>',
      '<table:table-cell office:value-type="currency" office:currency="EUR" office:value="12"><text:p>12,00 €</text:p></table:table-cell>',
      '<table:table-cell office:value-type="boolean" office:boolean-value="true"><text:p>WAHR</text:p></table:table-cell>',
      '<table:table-cell office:value-type="boolean" office:boolean-value="false"><text:p>FALSCH</text:p></table:table-cell>',
      // LibreOffice's boolean formulas are numbers shown as a boolean word.
      '<table:table-cell table:formula="of:=TRUE()" office:value-type="float" office:value="1"><text:p>WAHR</text:p></table:table-cell>',
      '<table:table-cell office:value-type="float" office:value="1"><text:p>1</text:p></table:table-cell>',
      '<table:table-cell office:value-type="date" office:date-value="2026-11-14"><text:p>14.11.26</text:p></table:table-cell>',
      '<table:table-cell office:value-type="time" office:time-value="PT08H30M00S"><text:p>08:30</text:p></table:table-cell>',
      '<table:table-cell office:value-type="string" office:string-value="a-b"><text:p>a-b</text:p></table:table-cell>',
      '<table:table-cell office:value-type="float" office:value="0" calcext:value-type="error"><text:p>#WERT!</text:p></table:table-cell>',
    ].join("");
    expect(rowsOf(ods(odsContent(table("Typen", row(cells)))))).toEqual([
      [
        [
          1,
          [
            "0.0015",
            "0.25",
            "12",
            "TRUE",
            "FALSE",
            "TRUE",
            "1",
            "2026-11-14",
            "PT08H30M00S",
            "a-b",
            "#WERT!",
          ],
        ],
      ],
    ]);
    // Floats, percentages and currencies are number cells; a boolean formula's word is not.
    const [typed] = readOds(ods(odsContent(table("Typen", row(cells)))), LIMITS).sheets;
    expect(typed?.rows[0]?.numeric).toEqual([0, 1, 2, 6]);
  });

  test("reads paragraphs, spaces, tabs, line breaks and spans; not annotations or drawings", () => {
    const cell = [
      "<table:table-cell>",
      "<office:annotation><text:p>Kommentar</text:p></office:annotation>",
      '<text:p><text:s text:c="2"/>vorn  innen<text:tab/>Tab</text:p>',
      "<text:p>Zeile<text:line-break/>Umbruch <text:span>fett</text:span></text:p>",
      "<draw:frame><draw:text-box><text:p>Form</text:p></draw:text-box></draw:frame>",
      "</table:table-cell>",
    ].join("");
    expect(rowsOf(ods(odsContent(table("Text", row(cell)))))).toEqual([
      [[1, ["  vorn innen\tTab\nZeile\nUmbruch fett"]]],
    ]);
  });

  test("repeated rows and cells count, empty repeats only move on, covered cells count", () => {
    const rows = [
      row(`${odsCell("a")}<table:table-cell table:number-columns-repeated="2"/>${odsCell("b")}`),
      row(
        '<table:table-cell table:number-columns-repeated="16384"/>',
        ' table:number-rows-repeated="3"',
      ),
      row(odsCell("x", ' table:number-columns-repeated="3"'), ' table:number-rows-repeated="2"'),
      row(
        `${odsCell("m", ' table:number-columns-spanned="2"')}<table:covered-table-cell/>${odsCell("c")}`,
      ),
      row(
        '<table:table-cell table:number-columns-repeated="16384"/>',
        ' table:number-rows-repeated="1048567"',
      ),
    ].join("");
    // A sub-table in a cell is not part of the sheet.
    const nested = row(
      `<table:table-cell>${table("Innen", row(odsCell("innen")))}</table:table-cell>${odsCell("z")}`,
    );
    expect(rowsOf(ods(odsContent(table("Wiederholt", rows + nested))))).toEqual([
      [
        [1, ["a", "", "", "b"]],
        [5, ["x", "x", "x"]],
        [6, ["x", "x", "x"]],
        [7, ["m", "", "c"]],
        [1_048_575, ["", "z"]],
      ],
    ]);
  });

  test("hidden sheets (table:display false) are listed, the rest in tab order", () => {
    const styles =
      '<style:style style:name="ta1" style:family="table"><style:table-properties table:display="true"/></style:style>' +
      '<style:style style:name="ta2" style:family="table"><style:table-properties table:display="false"/></style:style>';
    const tables = [
      table("Erstes", row(odsCell("1")), "ta1"),
      table("Versteckt", row(odsCell("2")), "ta2"),
      table("Letztes", row(odsCell("3"))),
    ].join("");
    const workbook = readOds(ods(odsContent(tables, styles)), LIMITS);
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Erstes", "Letztes"]);
    expect(workbook.hiddenSheets).toEqual(["Versteckt"]);
  });

  test("a sheet over the row limit is marked, not refused, also from one repeated row", () => {
    const rows = row(odsCell("Kopf")) + row(odsCell("x"), ' table:number-rows-repeated="1000000"');
    const [sheet] = readOds(ods(odsContent(table("Viele", rows))), LIMITS).sheets;
    expect(sheet?.overLimit).toBe(true);
    expect(sheet?.rows).toHaveLength(IMPORT_LIMITS.maxRows + 1);
  });

  test("a password, a zip bomb, a filled cell outside the sheet bounds, a too long cell and damage are refused", () => {
    const content = odsContent(table("S", row(odsCell("a"))));
    const manifest =
      '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0">' +
      '<manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml">' +
      '<manifest:encryption-data manifest:checksum="x"/></manifest:file-entry></manifest:manifest>';
    expect(() => readOds(ods(content, { manifest }), LIMITS)).toThrow(refusal("encrypted"));
    const plain = manifest.replace(/<manifest:encryption-data[^>]*\/>/, "");
    expect(rowsOf(ods(content, { manifest: plain }))).toEqual([[[1, ["a"]]]]);

    const bomb = withDeclaredSize(ods(content), "content.xml", LIMITS.maxBytes + 1);
    expect(() => readOds(bomb, LIMITS)).toThrow(
      expect.objectContaining({ code: "payload_too_large", statusCode: 413 }),
    );
    const right = row(`<table:table-cell table:number-columns-repeated="16384"/>${odsCell("a")}`);
    expect(() => readOds(ods(odsContent(table("S", right))), LIMITS)).toThrow(
      refusal("unsupported_format"),
    );
    const below = row(odsCell("a"), ' table:number-rows-repeated="1048577"');
    expect(() => readOds(ods(odsContent(table("S", below))), LIMITS)).toThrow(
      refusal("unsupported_format"),
    );
    // Many text:s in one cell: a few bytes each, but past Excel's 32,767 characters.
    const spaces = row(odsCell(`x${'<text:s text:c="10000"/>'.repeat(500)}`));
    expect(() => readOds(ods(odsContent(table("S", spaces))), LIMITS)).toThrow(
      refusal("unsupported_format"),
    );
    const longest = row(odsCell(`x${'<text:s text:c="10000"/>'.repeat(3)}${"y".repeat(2766)}`));
    expect(rowsOf(ods(odsContent(table("S", longest))))[0]?.[0]?.[1][0]).toHaveLength(32_767);
    expect(() => readOds(ods("<office:document-content"), LIMITS)).toThrow(
      refusal("unsupported_format"),
    );
    const repeat = row(odsCell("a"), ' table:number-rows-repeated="-1"');
    expect(() => readOds(ods(odsContent(table("S", repeat))), LIMITS)).toThrow(
      refusal("unsupported_format"),
    );
  });
});
