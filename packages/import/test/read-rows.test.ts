import { strToU8 } from "fflate";
import { describe, expect, test } from "vitest";
import { CsvRecords, ImportError, RowFile, readImportFile, writeXlsx } from "../src/index";

const LIMITS = { maxBytes: 20 * 1024 * 1024, maxFiles: 1 };

function rowsOf(data: Uint8Array): (readonly [string, number, readonly string[]])[] {
  const rows: (readonly [string, number, readonly string[]])[] = [];
  new RowFile(data, LIMITS).read((sheet) => ({
    full: false,
    add: (number, cells) => rows.push([sheet, number, cells]),
  }));
  return rows;
}

describe("a file read row by row (RowFile)", () => {
  test("a CSV text cut anywhere gives the same records", () => {
    const text = 'a;"b\r\nc";"d""e"\r\n\r\nü;"";x\rlast;';
    const inPieces = (length: number) => {
      const rows: unknown[] = [];
      const records = new CsvRecords(";", { add: (number, cells) => rows.push([number, cells]) });
      for (let at = 0; at < text.length; at += length)
        records.push(text.slice(at, at + length), false);
      records.push("", true);
      return rows;
    };
    const whole = inPieces(1000);
    expect(whole).toEqual([
      [1, ["a", "b\nc", 'd"e']],
      [2, [""]],
      [3, ["ü", "", "x"]],
      [4, ["last", ""]],
    ]);
    for (let length = 1; length < 40; length++) expect(inPieces(length)).toEqual(whole);
  });

  test("a workbook's rows are those the import reads", () => {
    const data = writeXlsx([
      {
        name: "Eins",
        header: true,
        rows: [
          ["Tabelle", "Spalte"],
          ["A", "B"],
        ],
      },
    ]);
    const read = readImportFile({ name: "x.xlsx", data }, LIMITS);
    expect(rowsOf(data)).toEqual(
      read.sheets.flatMap(({ name, rows }) => rows.map((row) => [name, row.number, row.cells])),
    );
  });

  test("a sheet larger than one piece gives every row once, in order", () => {
    const rows = Array.from({ length: 1000 }, (_, at) => [
      `Tabelle ${at}`,
      "Prüfgröße €".repeat(800),
    ]);
    const data = writeXlsx([{ name: "Groß", header: true, rows }]);
    expect(rowsOf(data)).toEqual(rows.map((cells, at) => ["Groß", at + 1, cells]));
  });

  test("a file that is no workbook is refused", () => {
    expect(() => rowsOf(strToU8("Tabelle;Spalte\n"))).toThrow(ImportError);
  });
});
