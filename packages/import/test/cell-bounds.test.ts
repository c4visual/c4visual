import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { compile } from "@c4visual/engine";
import { strToU8, zipSync } from "fflate";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  CellBudget,
  csvSheetName,
  DEFAULT_IMPORT_READ_LIMITS,
  ImportError,
  type ImportWorkbook,
  importRows,
  readImportFile,
  SheetRows,
} from "../src/index";

// The bounds on a cell's text: the cell budget counts cells, and an `.xlsx` cell that names a
// shared string holds it by reference, so the reader also counts the characters of the cells it
// keeps (`IMPORT_LIMITS.maxCharacters`), a workbook cell holds at most Excel's own
// `IMPORT_LIMITS.cellCharacters`, and the preview repeats a row's name clipped, a sheet's name
// within `IMPORT_LIMITS.sheetName` and at most 20 issues per row. The cases count characters,
// calls and output, never time.

const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006/relationships";
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** One `.xlsx` sheet of these `<row>` elements, with these shared strings. */
function xlsx(rows: string, shared: readonly string[] = [], sheetName = "s"): Uint8Array {
  return zipSync(
    {
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${PACKAGE}">` +
          `<Relationship Id="rId1" Type="${OFFICE}/worksheet" Target="worksheets/sheet1.xml"/>` +
          `<Relationship Id="rId2" Type="${OFFICE}/sharedStrings" Target="sharedStrings.xml"/>` +
          "</Relationships>",
      ),
      "xl/sharedStrings.xml": strToU8(
        `<sst xmlns="${MAIN}">${shared.map((text) => `<si><t>${text}</t></si>`).join("")}</sst>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${MAIN}"><sheetData>${rows}</sheetData></worksheet>`,
      ),
    },
    { level: 9 },
  );
}

/** `rows` rows of `columns` cells, each naming the shared string 0. */
function sharing(rows: number, columns: number): string {
  const cells = '<c t="s"><v>0</v></c>'.repeat(columns);
  return `<row>${cells}</row>`.repeat(rows);
}

/** One `.ods` table of these `<table:table-row>` elements. */
function ods(rows: string, tableName = "s"): Uint8Array {
  const content =
    '<?xml version="1.0" encoding="UTF-8"?><office:document-content' +
    ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"' +
    ' xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
    ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">' +
    `<office:body><office:spreadsheet><table:table table:name="${tableName}">${rows}</table:table>` +
    "</office:spreadsheet></office:body></office:document-content>";
  return zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.spreadsheet"), { level: 0 }],
    "content.xml": strToU8(content),
  });
}

/** What a refused read threw, or the characters of the workbook's kept cells. */
function read(name: string, data: Uint8Array, maxBytes?: number): ImportError | number {
  try {
    const limits =
      maxBytes === undefined
        ? DEFAULT_IMPORT_READ_LIMITS
        : { ...DEFAULT_IMPORT_READ_LIMITS, maxBytes };
    let characters = 0;
    for (const sheet of readImportFile({ name, data }, limits).sheets) {
      for (const row of sheet.rows) for (const cell of row.cells) characters += cell.length;
    }
    return characters;
  } catch (error) {
    if (error instanceof ImportError) return error;
    throw error;
  }
}

function expectRefused(result: ImportError | number, message: string): void {
  expect(result).toBeInstanceOf(ImportError);
  expect(result).toMatchObject({
    code: "invalid_import",
    statusCode: 422,
    details: { reason: "unsupported_format" },
    message,
  });
}

/** The lengths of the texts `String.prototype.trim` ran on while `run` ran. */
function trimmed(run: () => void): number[] {
  const lengths: number[] = [];
  const original = String.prototype.trim;
  vi.spyOn(String.prototype, "trim").mockImplementation(function (this: string) {
    lengths.push(this.length);
    return original.call(this);
  });
  try {
    run();
  } finally {
    vi.restoreAllMocks();
  }
  return lengths;
}

function workbook(...sheets: (readonly (readonly string[])[])[]): ImportWorkbook {
  return {
    format: "xlsx",
    hiddenSheets: [],
    sheets: sheets.map((rows, sheet) => ({
      name: `Sheet${sheet + 1}`,
      rows: rows.map((cells, index) => ({ number: index + 1, cells })),
      overLimit: false,
    })),
  };
}

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/organization.c4v", 'company acme "Acme" {\n}\n'],
  ["catalog/systems.c4v", 'system erp "ERP" {\n}\n'],
]);

async function rowsOf(...sheets: (readonly (readonly string[])[])[]) {
  const { model } = await compile(FILES);
  return importRows({
    model,
    workbook: workbook(...sheets),
    excluded: new Set(),
    failed: new Map(),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the characters of one imported file", () => {
  const LONG = 30_000;
  const TOO_MANY = `The file's cells hold more than ${IMPORT_LIMITS.maxCharacters} characters`;

  test("a workbook whose cells share one long string is refused before a row is read", () => {
    // 2,000 cells × 30,000 characters are 60 million characters from a file of a few KB.
    const data = xlsx(sharing(500, 4), ["x".repeat(LONG)]);
    expect(data.byteLength).toBeLessThan(64 * 1024);
    let result: ImportError | number | undefined;
    const lengths = trimmed(() => {
      result = read("shared.xlsx", data);
    });
    expectRefused(result as ImportError, TOO_MANY);
    // No pass over the shared text: it was one per cell, and again in every column's check.
    expect(lengths.filter((length) => length >= LONG)).toEqual([]);
  });

  test("within the budget the same workbook is read, the shared text counted per cell", () => {
    expect(read("shared.xlsx", xlsx(sharing(400, 4), ["x".repeat(LONG)]))).toBe(1600 * LONG);
  });

  test("the budget is at least the upload limit in bytes", () => {
    const data = xlsx(sharing(500, 4), ["x".repeat(LONG)]);
    expect(read("shared.xlsx", data, 64 * 1024 * 1024)).toBe(2000 * LONG);
    expect(IMPORT_LIMITS.maxCharacters).toBeGreaterThanOrEqual(DEFAULT_IMPORT_READ_LIMITS.maxBytes);
  });

  test("a repeated .ods cell counts its text once per cell", () => {
    const row =
      `<table:table-row><table:table-cell table:number-columns-repeated="4" office:value-type="string">` +
      `<text:p>${"x".repeat(LONG)}</text:p></table:table-cell></table:table-row>`;
    expectRefused(
      read(
        "repeated.ods",
        ods(row.replace("<table:table-row>", '<table:table-row table:number-rows-repeated="500">')),
      ),
      TOO_MANY,
    );
    expect(read("repeated.ods", ods(row))).toBe(4 * LONG);
  });

  test("a row counts the characters of the cells it keeps, blank rows and rows past the limit none", () => {
    const budget = new CellBudget(10);
    const rows = new SheetRows("s", budget);
    rows.add(1, ["abc", "", "de", ""]);
    rows.add(2, ["", ""]);
    // 5 characters are counted: the budget takes exactly 5 more.
    budget.add(0, 5);
    expect(() => budget.add(0, 1)).toThrow(ImportError);
    const full = new SheetRows("s", new CellBudget(IMPORT_LIMITS.maxRows + 1));
    for (let row = 1; row <= IMPORT_LIMITS.maxRows + 500; row++) full.add(row, ["x"]);
    expect(full.sheet()).toMatchObject({ overLimit: true });
  });
});

describe("the characters of one workbook cell", () => {
  const MAX = IMPORT_LIMITS.cellCharacters;
  const tooLong = (format: string) =>
    `A cell of the .${format} file holds more than ${MAX} characters`;

  test("the limit is Excel's", () => {
    expect(MAX).toBe(32_767);
  });

  test("an .ods cell over the limit is refused, one at the limit read", () => {
    const cell = (length: number) =>
      `<table:table-row><table:table-cell office:value-type="string"><text:p>${"x".repeat(length)}</text:p></table:table-cell></table:table-row>`;
    expect(read("cell.ods", ods(cell(MAX)))).toBe(MAX);
    expectRefused(read("cell.ods", ods(cell(MAX + 1))), tooLong("ods"));
  });

  test("an .ods cell whose value is an attribute is held to the same limit", () => {
    const cell = (length: number) =>
      `<table:table-row><table:table-cell office:value-type="string" office:string-value="${"x".repeat(length)}"/></table:table-row>`;
    expect(read("cell.ods", ods(cell(MAX)))).toBe(MAX);
    expectRefused(read("cell.ods", ods(cell(MAX + 1))), tooLong("ods"));
  });

  test("an .xlsx cell over the limit is refused as the .ods one: shared, inline and a formula's text", () => {
    const shared = '<row><c t="s"><v>0</v></c></row>';
    expect(read("cell.xlsx", xlsx(shared, ["x".repeat(MAX)]))).toBe(MAX);
    expectRefused(read("cell.xlsx", xlsx(shared, ["x".repeat(MAX + 1)])), tooLong("xlsx"));
    const inline = (length: number) =>
      `<row><c t="inlineStr"><is><t>${"x".repeat(length)}</t></is></c></row>`;
    expect(read("cell.xlsx", xlsx(inline(MAX)))).toBe(MAX);
    expectRefused(read("cell.xlsx", xlsx(inline(MAX + 1))), tooLong("xlsx"));
    const formula = (length: number) => `<row><c t="str"><v>${"x".repeat(length)}</v></c></row>`;
    expectRefused(read("cell.xlsx", xlsx(formula(MAX + 1))), tooLong("xlsx"));
  });

  test("a long shared string that no kept cell names refuses nothing", () => {
    const rows = '<row><c t="s"><v>1</v></c></row>';
    expect(read("cell.xlsx", xlsx(rows, ["x".repeat(MAX + 1), "ok"]))).toBe(2);
  });

  test("a CSV cell may be longer: the file's bytes bound it", () => {
    const cell = "x".repeat(MAX + 1);
    expect(read("cell.csv", strToU8(`Name;Tags\nERP;${cell}\n`))).toBe(cell.length + 11);
  });
});

describe("a sheet's name", () => {
  const MAX = IMPORT_LIMITS.sheetName;
  const tooLong = `A sheet's name is longer than ${MAX} characters`;
  const row = '<row><c t="inlineStr"><is><t>x</t></is></c></row>';
  const odsRow =
    '<table:table-row><table:table-cell office:value-type="string"><text:p>x</text:p></table:table-cell></table:table-row>';

  test("a workbook with a sheet name over the limit is refused, never cut", () => {
    expect(read("name.xlsx", xlsx(row, [], "n".repeat(MAX)))).toBe(1);
    expectRefused(read("name.xlsx", xlsx(row, [], "n".repeat(MAX + 1))), tooLong);
    expect(read("name.ods", ods(odsRow, "n".repeat(MAX)))).toBe(1);
    expectRefused(read("name.ods", ods(odsRow, "n".repeat(MAX + 1))), tooLong);
  });

  test("a CSV file's one sheet is named by the start of its file name", () => {
    expect(csvSheetName(`${"n".repeat(300)}.csv`)).toBe("n".repeat(MAX));
    expect(csvSheetName("folder/Systeme.csv")).toBe("Systeme");
  });
});

describe("what the preview repeats of a row", () => {
  test("a long name is clipped, for a skipped row too, and the preview stays small", async () => {
    const long = (index: number) => `System ${index}  ${"n".repeat(30_000)}`;
    const rows = await rowsOf([
      ["Name", "Hersteller"],
      ...Array.from({ length: 100 }, (_, index) => [long(index), "ACME"]),
      ["CRM", "ACME"],
    ]);
    expect(rows.rows).toHaveLength(101);
    expect(rows.rows[0]).toMatchObject({
      action: "skipped",
      name: `System 0 ${"n".repeat(70)}…`,
      issues: [{ code: "too_long", params: { max: 200 } }],
    });
    expect(rows.rows[100]).toMatchObject({ action: "new", name: "CRM" });
    expect(Math.max(...rows.rows.map((row) => row.name?.length ?? 0))).toBe(80);
    // It was 100 × 30,010 characters of names.
    expect(JSON.stringify(rows).length).toBeLessThan(60_000);
  });

  test("the tables sheet's table.column name is clipped as one value", async () => {
    const rows = await rowsOf([
      ["system", "schema", "table", "column", "key"],
      ["erp", "dbo", "t".repeat(20_000), "c".repeat(20_000), "ja"],
    ]);
    expect(rows.rows).toHaveLength(1);
    expect(rows.rows[0]?.name).toBe(`${"t".repeat(79)}…`);
    expect(JSON.stringify(rows).length).toBeLessThan(5_000);
  });

  test("a row lists its first 20 issues and reads no property cell after them", async () => {
    const properties = Array.from({ length: 300 }, (_, index) => `Eigenschaft: p${index}`);
    // A control character: `invalid_value`. Eleven characters, as no other text of the sheet.
    const bad = Array.from({ length: 300 }, () => "wrong\u0001value");
    let rows: Awaited<ReturnType<typeof rowsOf>> | undefined;
    const model = (await compile(FILES)).model;
    const lengths = trimmed(() => {
      rows = importRows({
        model,
        workbook: workbook([
          ["Name", ...properties],
          ["CRM", ...bad],
          ["MES", ...bad.slice(0, 5)],
          ["PLM"],
        ]),
        excluded: new Set(),
        failed: new Map(),
      });
    });
    expect(rows?.rows.map((row) => [row.name, row.action, row.issues.length])).toEqual([
      ["CRM", "skipped", 20],
      ["MES", "skipped", 5],
      ["PLM", "new", 0],
    ]);
    expect(rows?.rows[0]?.issues[19]).toMatchObject({
      code: "invalid_value",
      column: "Eigenschaft: p19",
    });
    // 20 property cells of the first row and 5 of the second, each read once and clipped once
    // for its issue: it was 300 and 5.
    expect(lengths.filter((length) => length === 11)).toHaveLength(2 * 25);
  });

  test("a Stammdaten row lists its first 20 issues of the matrix", async () => {
    // Columns whose cells are all C are system columns, and none of these names a system.
    const systems = Array.from({ length: 300 }, (_, index) => `sys${index}`);
    const rows = await rowsOf([
      ["Stammdaten", ...systems],
      ["Kunde", ...systems.map(() => "C")],
    ]);
    expect(rows.rows.map((row) => [row.action, row.issues.length])).toEqual([["skipped", 20]]);
    expect(rows.rows[0]?.issues[19]).toMatchObject({ code: "unknown_reference", column: "sys19" });
  });
});
