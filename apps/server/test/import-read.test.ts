import { IMPORT_LIMITS, PayloadTooLargeDetails } from "@c4visual/api-contract";
import {
  type ImportFile,
  type ImportSheet,
  readImportFile,
  requireRowLimit,
} from "@c4visual/import";
import { strToU8 } from "fflate";
import { describe, expect, test } from "vitest";
import {
  importFixture,
  inlineRows,
  withDeclaredSize,
  xlsx,
  xlsxParts,
  zip,
} from "./import-fixtures.ts";
import { ods } from "./import-legacy-fixtures.ts";

const LIMITS = { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 };

function read(name: string, data = importFixture(name), limits = LIMITS) {
  return readImportFile({ name, data } satisfies ImportFile, limits);
}

function refusal(reason: string, extra: Record<string, unknown> = {}) {
  return expect.objectContaining({
    code: "invalid_import",
    statusCode: 422,
    details: { reason, ...extra },
  });
}

/** Rows as [number, cells] pairs, for readable expectations. */
function rowsOf(sheet: ImportSheet | undefined): Array<[number, readonly string[]]> {
  return (sheet?.rows ?? []).map((row) => [row.number, row.cells]);
}

/**
 * The cell texts both workbooks hold (fixtures/import/README.md): shared strings with umlauts,
 * typographic quotes, `&` and `<>`, a line break and leading spaces; numbers; booleans (a constant
 * and a formula); a number, a string and an error as cached formula values; a blank row 5; a cell
 * far right on the second sheet.
 */
const SYSTEME: Array<[number, string[]]> = [
  [1, ["ID", "Name", "Kategorie", "Nutzer", "Aktiv", "Jahresnutzer"]],
  [2, ["erp", "SAP S/4HANA", "ERP", "250", "TRUE", "3000"]],
  [3, ["mes", "MES Prüffeld", "MES", "40", "FALSE", "480"]],
  [4, ["crm", "Kunden „CRM“ & Vertrieb <alt>", "CRM", "12.5", "TRUE", "crm-CRM"]],
  [6, ["plm", "Zeile 1\nZeile 2", "PLM", "0.1", "TRUE", "#DIV/0!"]],
  [7, ["  führend", "Größe ÄÖÜ ß €", "", "", "", "302.5"]],
];
const SCHNITTSTELLEN: Array<[number, string[]]> = [
  [1, ["Quelle", "Ziel", "Daten"]],
  [2, ["erp", "mes", "Fertigungsauftrag"]],
  [3, ["", "", "", "", "", "", "", "weit rechts"]],
];

describe("readImportFile: workbooks", () => {
  // The .xls and .ods read into the same sheets as their .xlsx versions.
  test.each([
    ["excel.xlsx", "xlsx"],
    ["libreoffice.xlsx", "xlsx"],
    ["excel.xls", "xls"],
    ["libreoffice.ods", "ods"],
  ] as const)("%s reads into the sheets and cell texts both apps saved", (name, format) => {
    const workbook = read(name);
    expect(workbook.format).toBe(format);
    expect(workbook.sheets.map((sheet) => sheet.name)).toEqual(["Systeme", "Schnittstellen"]);
    expect(rowsOf(workbook.sheets[0])).toEqual(SYSTEME);
    expect(rowsOf(workbook.sheets[1])).toEqual(SCHNITTSTELLEN);
    expect(workbook.format === "csv" ? undefined : workbook.hiddenSheets).toEqual([]);
  });

  test("by content, not by name: an .xls or .ods under another name reads as one", () => {
    expect(read("renamed.csv", importFixture("excel.xls")).format).toBe("xls");
    expect(read("renamed.xlsx", importFixture("libreoffice.ods")).format).toBe("ods");
  });

  test("an encrypted workbook is refused, a damaged compound file too", () => {
    expect(() => read("excel-encrypted.xlsx")).toThrow(refusal("encrypted"));
    // A damaged compound file (cut short, or with garbage sector ids) is read without running away.
    const encrypted = importFixture("excel-encrypted.xlsx");
    expect(() => read("cut.xlsx", encrypted.subarray(0, 1024))).toThrow(
      refusal("unsupported_format"),
    );
    const garbage = encrypted.slice(0, 4096);
    garbage.fill(0xab, 0x2c);
    expect(() => read("garbage.xlsx", garbage)).toThrow(refusal("unsupported_format"));
  });
});

describe("readImportFile: CSV files", () => {
  const csvRows = (decimal: string): Array<[number, string[]]> => [
    [1, ["ID", "Name", "Kategorie", "Nutzer", "Aktiv", "Jahresnutzer"]],
    [2, ["erp", "SAP S/4HANA", "ERP", "250", "TRUE", "3000"]],
    [3, ["mes", "MES Prüffeld", "MES", "40", "FALSE", "480"]],
    [4, ["crm", "Kunden „CRM“ & Vertrieb <alt>", "CRM", `12${decimal}5`, "TRUE", "crm-CRM"]],
    [6, ["plm", "Zeile 1\nZeile 2", "PLM", `0${decimal}1`, "TRUE", "#DIV/0!"]],
    [7, ["  führend", "Größe ÄÖÜ ß €", "", "", "", `302${decimal}5`]],
  ];

  test.each([
    ["excel-semicolon-1252.csv", ";", "windows-1252"],
    ["excel-utf8-bom.csv", ";", "utf-8"],
    ["excel-tab.txt", "\t", "windows-1252"],
    ["excel-unicode.txt", "\t", "utf-16le"],
  ] as const)("%s keeps its umlauts (delimiter %j, %s)", (name, delimiter, encoding) => {
    const workbook = read(name);
    expect(workbook).toMatchObject({ format: "csv", delimiter, encoding });
    expect(workbook.sheets).toHaveLength(1);
    expect(workbook.sheets[0]?.name).toBe(name.slice(0, name.lastIndexOf(".")));
    // German Excel writes the cells as it shows them: a decimal comma.
    expect(rowsOf(workbook.sheets[0])).toEqual(csvRows(","));
  });

  test("text under another name is refused, CSV text needs .csv, .tsv or .txt", () => {
    const text = strToU8("ID;Name\nerp;ERP\n");
    expect(read("systeme.tsv", text).sheets[0]?.rows).toHaveLength(2);
    expect(read("SYSTEME.CSV", text).sheets[0]?.name).toBe("SYSTEME");
    expect(() => read("systeme.json", text)).toThrow(refusal("unsupported_format"));
    expect(() => read("systeme.csv", new Uint8Array([0x49, 0x44, 0x00, 0x3b]))).toThrow(
      refusal("unsupported_format"),
    );
  });
});

describe("readImportFile: limits", () => {
  test("a file over C4V_UPLOAD_MAX_MB is 413 payload_too_large, as for uploads", () => {
    const limits = { maxBytes: 100, maxFiles: 2000 };
    const data = strToU8(`ID;Name\n${"x;y\n".repeat(30)}`);
    expect(data.length).toBeGreaterThan(100);
    let thrown: unknown;
    try {
      read("big.csv", data, limits);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toMatchObject({ code: "payload_too_large", statusCode: 413 });
    expect(PayloadTooLargeDetails.parse((thrown as { details: unknown }).details)).toEqual({
      limit: "maxBytes",
      maxBytes: 100,
      maxFiles: 2000,
    });
  });

  test("a zip bomb is refused by its declared sizes before anything is inflated", () => {
    const limits = { maxBytes: 1024 * 1024, maxFiles: 2000 };
    // Two megabytes of one repeated row deflate to a few kilobytes.
    const bomb = xlsx([{ name: "Bombe", data: '<row><c t="b"><v>1</v></c></row>'.repeat(64_000) }]);
    expect(bomb.length).toBeLessThan(limits.maxBytes / 10);
    expect(() => read("bombe.xlsx", bomb, limits)).toThrow(
      expect.objectContaining({
        code: "payload_too_large",
        details: { limit: "maxBytes", maxBytes: limits.maxBytes, maxFiles: 2000 },
      }),
    );
  });

  test("a zip entry that declares too small a size is cut short and refused", () => {
    const honest = xlsx([{ name: "Systeme", data: inlineRows(20) }]);
    expect(read("honest.xlsx", honest).sheets[0]?.rows).toHaveLength(20);
    const lying = withDeclaredSize(honest, "xl/worksheets/sheet1.xml", 200);
    expect(() => read("lying.xlsx", lying)).toThrow(refusal("unsupported_format"));
  });

  test(`a CSV file may have ${IMPORT_LIMITS.maxRows} data rows after its header, not more`, () => {
    const max = IMPORT_LIMITS.maxRows;
    const header = "ID;Name\n";
    expect(read("max.csv", strToU8(header + "x;y\n".repeat(max))).sheets[0]?.rows).toHaveLength(
      max + 1,
    );
    // Blank rows do not count.
    const blanks = strToU8(`${header}${";\n".repeat(50)}${"x;y\n".repeat(max)}`);
    expect(read("blanks.csv", blanks).sheets[0]?.rows).toHaveLength(max + 1);
    const tooMany = { sheet: "over", maxRows: max };
    expect(() => read("over.csv", strToU8(header + "x;y\n".repeat(max + 1)))).toThrow(
      refusal("too_many_rows", tooMany),
    );
  });

  test(`a workbook sheet over ${IMPORT_LIMITS.maxRows} data rows is marked, not refused`, () => {
    // ADR-0032: only a sheet the import reads as content is refused (requireRowLimit); another
    // large sheet (raw data, a pivot source) is listed as ignored.
    const max = IMPORT_LIMITS.maxRows;
    const book = (rows: number) =>
      xlsx([
        { name: "Systeme", data: inlineRows(2) },
        { name: "over", data: inlineRows(rows) },
      ]);
    const atMax = read("max.xlsx", book(max + 1)).sheets[1];
    expect(atMax?.rows).toHaveLength(max + 1);
    expect(atMax?.overLimit).toBe(false);
    expect(() => requireRowLimit(atMax as ImportSheet)).not.toThrow();

    const [systeme, over] = read("over.xlsx", book(max + 3)).sheets;
    expect(systeme?.overLimit).toBe(false);
    expect(over?.overLimit).toBe(true);
    // Only the header and the first maxRows data rows are kept.
    expect(over?.rows).toHaveLength(max + 1);
    expect(over?.rows.at(-1)?.number).toBe(max + 1);
    expect(() => requireRowLimit(over as ImportSheet)).toThrow(
      refusal("too_many_rows", { sheet: "over", maxRows: max }),
    );
  });

  test("a file without a filled cell is empty", () => {
    expect(() => read("leer.csv", new Uint8Array())).toThrow(refusal("empty"));
    expect(() => read("leer.xlsx", new Uint8Array())).toThrow(refusal("empty"));
    expect(() => read("leer.csv", strToU8("﻿;;;\r\n\r\n;\r\n"))).toThrow(refusal("empty"));
    const blank = xlsx([{ name: "Leer", data: '<row r="1"><c r="A1" t="s"/></row>' }]);
    expect(() => read("leer.xlsx", blank)).toThrow(refusal("empty"));
    // Only hidden sheets hold cells: nothing visible to import.
    const hidden = xlsx([
      { name: "Leer", data: "" },
      { name: "Versteckt", data: inlineRows(3), state: "hidden" },
    ]);
    expect(() => read("versteckt.xlsx", hidden)).toThrow(refusal("empty"));
    // A hidden sheet is named, so the import can list it as ignored.
    const named = xlsx([
      { name: "Systeme", data: inlineRows(2) },
      { name: "Versteckt", data: inlineRows(3), state: "hidden" },
    ]);
    const workbook = read("benannt.xlsx", named);
    expect(workbook.format === "xlsx" ? workbook.hiddenSheets : undefined).toEqual(["Versteckt"]);
  });

  test("a zip that is no workbook, or a damaged one, is unsupported_format", () => {
    expect(() => read("x.xlsx", zip({ "readme.txt": "hello" }))).toThrow(
      refusal("unsupported_format"),
    );
    const parts = xlsxParts([{ name: "A", data: inlineRows(1) }]);
    const brokenWorkbook = { ...parts, "xl/workbook.xml": "<workbook>" };
    expect(() => read("x.xlsx", zip(brokenWorkbook))).toThrow(refusal("unsupported_format"));
    // An .xlsb: the package's office document is a binary workbook.
    const rels = parts["_rels/.rels"]?.replace("xl/workbook.xml", "xl/workbook.bin") ?? "";
    const xlsb = { "_rels/.rels": rels, "xl/workbook.bin": new Uint8Array([1, 2, 3]) };
    expect(() => read("x.xlsb", zip(xlsb))).toThrow(refusal("unsupported_format"));
    const truncated = importFixture("excel.xlsx").subarray(0, 4000);
    expect(() => read("x.xlsx", truncated)).toThrow(refusal("unsupported_format"));
    // Another OpenDocument file (a text document) is no spreadsheet.
    const odt = ods("<x/>", { mimetype: "application/vnd.oasis.opendocument.text" });
    expect(() => read("x.odt", odt)).toThrow(refusal("unsupported_format"));
  });
});
