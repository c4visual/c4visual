import { csvSheetName, decodeCsv, detectDelimiter, parseCsv } from "@c4visual/import";
import { strToU8 } from "fflate";
import { describe, expect, test } from "vitest";

function rows(text: string, delimiter: ";" | "," | "\t" = ";") {
  return parseCsv(text, delimiter, "t").rows.map((row) => [row.number, row.cells]);
}

describe("parseCsv (RFC 4180)", () => {
  test("splits fields and records on CRLF, LF and CR", () => {
    expect(rows("a;b\r\nc;d\ne;f\rg")).toEqual([
      [1, ["a", "b"]],
      [2, ["c", "d"]],
      [3, ["e", "f"]],
      [4, ["g"]],
    ]);
  });

  test("quoted fields hold delimiters, line breaks and doubled quotes", () => {
    expect(rows('"a;b";"Zeile 1\r\nZeile 2";"sagt ""Hallo"""\r\nnext;"";x')).toEqual([
      [1, ["a;b", "Zeile 1\nZeile 2", 'sagt "Hallo"']],
      [2, ["next", "", "x"]],
    ]);
  });

  test("counts records, not lines, and skips blank records", () => {
    expect(rows('ID;Name\n\n"a\nb";c\n;;\nd\n')).toEqual([
      [1, ["ID", "Name"]],
      [3, ["a\nb", "c"]],
      [5, ["d"]],
    ]);
  });

  test("drops trailing empty cells, keeps inner ones and the texts as written", () => {
    expect(rows(";a;;b;;\n  x  ;")).toEqual([
      [1, ["", "a", "", "b"]],
      [2, ["  x  "]],
    ]);
  });

  test("reads like Excel where RFC 4180 is strict", () => {
    // Text after a closing quote belongs to the field; a quote inside an unquoted field is text.
    expect(rows('"ab"cd;e"f"')).toEqual([[1, ["abcd", 'e"f"']]]);
  });

  test("a quote that is never closed is unsupported_format", () => {
    expect(() => rows('a;"b\nc;d')).toThrow(
      expect.objectContaining({
        code: "invalid_import",
        details: { reason: "unsupported_format" },
      }),
    );
  });

  test("uses the given delimiter only", () => {
    expect(rows("a,b;c\td", ",")).toEqual([[1, ["a", "b;c\td"]]]);
    expect(rows("a,b;c\td", "\t")).toEqual([[1, ["a,b;c", "d"]]]);
  });
});

describe("detectDelimiter", () => {
  test("takes the delimiter the header row holds most often outside quotes", () => {
    expect(detectDelimiter("ID;Name;Hersteller\n1,2,3,4,5")).toBe(";");
    expect(detectDelimiter("ID,Name,Hersteller\na;b")).toBe(",");
    expect(detectDelimiter("ID\tName\tHersteller")).toBe("\t");
    expect(detectDelimiter('"a,b,c,d";Name;x')).toBe(";");
  });

  test("starts at the first non-blank record; ties and none mean ';'", () => {
    expect(detectDelimiter("\r\n;;;\n\nID,Name")).toBe(",");
    expect(detectDelimiter("a;b,c")).toBe(";");
    expect(detectDelimiter("a\tb,c")).toBe("\t");
    expect(detectDelimiter("ID")).toBe(";");
    expect(detectDelimiter("")).toBe(";");
  });
});

describe("decodeCsv", () => {
  test("UTF-8 with or without a BOM, Windows-1252 when not valid UTF-8", () => {
    expect(decodeCsv(strToU8("\uFEFFMüller;€"))).toEqual({ text: "Müller;€", encoding: "utf-8" });
    expect(decodeCsv(strToU8("Müller"))).toEqual({ text: "Müller", encoding: "utf-8" });
    // "Müller;€ „x“" as German Excel's "CSV (Trennzeichen-getrennt)" writes it.
    const cp1252 = new Uint8Array([
      0x4d, 0xfc, 0x6c, 0x6c, 0x65, 0x72, 0x3b, 0x80, 0x20, 0x84, 0x78, 0x93,
    ]);
    expect(decodeCsv(cp1252)).toEqual({ text: "Müller;€ „x“", encoding: "windows-1252" });
  });

  test("a file whose BOM declares UTF-8 is never read as Windows-1252", () => {
    const bytes = [...strToU8("\uFEFFcrm;Größe\r\nerp;"), 0xfc];
    expect(() => decodeCsv(new Uint8Array(bytes))).toThrow(
      expect.objectContaining({ details: { reason: "unsupported_format" } }),
    );
    // Without the BOM the same bytes are a guess, as before.
    expect(decodeCsv(new Uint8Array(bytes.slice(3))).encoding).toBe("windows-1252");
  });

  test("UTF-16 with a BOM, both byte orders", () => {
    const le = new Uint8Array([0xff, 0xfe, 0x41, 0x00, 0xe4, 0x00]);
    const be = new Uint8Array([0xfe, 0xff, 0x00, 0x41, 0x00, 0xe4]);
    expect(decodeCsv(le)).toEqual({ text: "Aä", encoding: "utf-16le" });
    expect(decodeCsv(be)).toEqual({ text: "Aä", encoding: "utf-16be" });
    expect(() => decodeCsv(new Uint8Array([0xff, 0xfe, 0x00, 0xd8]))).toThrow(
      expect.objectContaining({ details: { reason: "unsupported_format" } }),
    );
  });
});

test("csvSheetName drops folders and the extension", () => {
  expect(csvSheetName("C:\\Export\\Systeme.csv")).toBe("Systeme");
  expect(csvSheetName("a/b/schnittstellen.v2.csv")).toBe("schnittstellen.v2");
  expect(csvSheetName(".csv")).toBe(".csv");
});
