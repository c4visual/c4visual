import { strToU8 } from "fflate";
import { describe, expect, test } from "vitest";
import { CsvRecords, decodeInPieces } from "../src/csv";
import { ImportError, RowFile, readImportFile, writeXlsx } from "../src/index";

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
    const inPieces = (bytes: number) => {
      const rows: unknown[] = [];
      const records = new CsvRecords(";", {
        full: false,
        add: (number, cells) => rows.push([number, cells]),
        sheet: () => ({ name: "", rows: [], overLimit: false }),
      });
      decodeInPieces(strToU8(text), bytes, (piece) => records.push(piece, false));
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
    for (let bytes = 1; bytes < 40; bytes++) expect(inPieces(bytes)).toEqual(whole);
  });

  test("more rows than an import takes come out, each once", () => {
    const text = `Tabelle;Spalte\n${Array.from({ length: 5000 }, (_, at) => `T;S${at}`).join("\n")}`;
    const rows = rowsOf(strToU8(text));
    expect(rows).toHaveLength(5001);
    expect(rows.at(-1)).toEqual(["", 5001, ["T", "S4999"]]);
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

  test("a quote that is never closed ends before it has collected the file", () => {
    const text = `a;b\n"${"x".repeat(3 * 1024 * 1024)}`;
    expect(() => rowsOf(strToU8(text))).toThrow(ImportError);
  });

  test("bytes that are no text are refused", () => {
    expect(() => rowsOf(new Uint8Array([1, 0, 2]))).toThrow(ImportError);
  });
});
