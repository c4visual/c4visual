import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { strToU8, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import {
  CellBudget,
  DEFAULT_IMPORT_READ_LIMITS,
  ImportError,
  parseCsv,
  readImportFile,
  SheetRows,
} from "../src/index";

// The cell budget of one file: the file's bytes do not bound the cells a workbook expands
// to, so the reader counts the cells of the rows it keeps and refuses the file past
// `IMPORT_LIMITS.maxCells`, before the rows fill the server's memory.

/** What a refused read threw, or the workbook's kept cells when it was read. */
function read(name: string, data: Uint8Array): ImportError | number {
  try {
    const workbook = readImportFile({ name, data }, DEFAULT_IMPORT_READ_LIMITS);
    return workbook.sheets
      .flatMap((sheet) => sheet.rows)
      .reduce((cells, row) => cells + row.cells.length, 0);
  } catch (error) {
    if (error instanceof ImportError) return error;
    throw error;
  }
}

/** An `.ods` whose every sheet is one filled cell repeated over 16384 columns and `rows` rows. */
function repeatedOds(sheets: number, rows: number, columns = 16384): Uint8Array {
  const table = (index: number) =>
    `<table:table table:name="s${index}"><table:table-row table:number-rows-repeated="${rows}">` +
    `<table:table-cell table:number-columns-repeated="${columns}" office:value-type="string">` +
    "<text:p>x</text:p></table:table-cell></table:table-row></table:table>";
  const content =
    '<?xml version="1.0" encoding="UTF-8"?><office:document-content' +
    ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"' +
    ' xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
    ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">' +
    `<office:body><office:spreadsheet>${Array.from({ length: sheets }, (_, index) => table(index)).join("")}` +
    "</office:spreadsheet></office:body></office:document-content>";
  return zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.spreadsheet"), { level: 0 }],
    "content.xml": strToU8(content),
  });
}

/** An `.xlsx` whose every sheet has `rows` rows with one cell each, in column XFD (the last). */
function sparseXlsx(sheets: number, rows: number): Uint8Array {
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const numbers = Array.from({ length: sheets }, (_, index) => index + 1);
  const row = (number: number) =>
    `<row r="${number}"><c r="XFD${number}" t="inlineStr"><is><t>x</t></is></c></row>`;
  const sheet =
    `<?xml version="1.0"?><worksheet xmlns="${main}"><sheetData>` +
    `${Array.from({ length: rows }, (_, index) => row(index + 1)).join("")}</sheetData></worksheet>`;
  const parts: Record<string, Uint8Array> = {
    "_rels/.rels": strToU8(
      `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    ),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${numbers
        .map((number) => `<sheet name="s${number}" sheetId="${number}" r:id="rId${number}"/>`)
        .join("")}</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": strToU8(
      `<Relationships xmlns="${relationships}">${numbers
        .map(
          (number) =>
            `<Relationship Id="rId${number}" Type="${office}/worksheet" Target="worksheets/sheet${number}.xml"/>`,
        )
        .join("")}</Relationships>`,
    ),
  };
  for (const number of numbers) parts[`xl/worksheets/sheet${number}.xml`] = strToU8(sheet);
  return zipSync(parts, { level: 9 });
}

/** One `.xlsx` sheet of these `<row>` elements (inside `sheetData`). */
function oneSheetXlsx(rows: string): Uint8Array {
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const relationships = "http://schemas.openxmlformats.org/package/2006/relationships";
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  return zipSync(
    {
      "_rels/.rels": strToU8(
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      ),
      "xl/workbook.xml": strToU8(
        `<workbook xmlns="${main}" xmlns:r="${office}"><sheets><sheet name="s" sheetId="1" r:id="rId1"/></sheets></workbook>`,
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        `<worksheet xmlns="${main}"><sheetData>${rows}</sheetData></worksheet>`,
      ),
    },
    { level: 9 },
  );
}

/** One `.ods` table of these `<table:table-row>` elements. */
function oneTableOds(rows: string): Uint8Array {
  const content =
    '<?xml version="1.0" encoding="UTF-8"?><office:document-content' +
    ' xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"' +
    ' xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0"' +
    ' xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0">' +
    `<office:body><office:spreadsheet><table:table table:name="s">${rows}</table:table>` +
    "</office:spreadsheet></office:body></office:document-content>";
  return zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.spreadsheet"), { level: 0 }],
    "content.xml": strToU8(content),
  });
}

/**
 * `run`'s result and how often it called the prototype method `name` (an `Array` or `Set`
 * method), counted by a wrapper that is removed again afterwards.
 */
function counting<T>(
  prototype: object,
  name: string,
  run: () => T,
): { readonly result: T; readonly calls: number } {
  const methods = prototype as Record<string, (...args: unknown[]) => unknown>;
  const original = methods[name];
  if (original === undefined) throw new Error(`No method ${name}`);
  let calls = 0;
  methods[name] = function (this: unknown, ...args: unknown[]) {
    calls++;
    return original.apply(this, args);
  };
  try {
    const result = run();
    return { result, calls };
  } finally {
    methods[name] = original;
  }
}

/** The header and `IMPORT_LIMITS.maxRows` data rows, one small cell each: the sheet is full. */
const KEPT = IMPORT_LIMITS.maxRows + 1;

function expectTooManyCells(result: ImportError | number): void {
  expect(result).toBeInstanceOf(ImportError);
  expect(result).toMatchObject({
    code: "invalid_import",
    statusCode: 422,
    details: { reason: "unsupported_format" },
    message: `The file holds more than ${IMPORT_LIMITS.maxCells} cells`,
  });
}

describe("the cell budget of one imported file", () => {
  test("an .ods of 16 sheets, each one repeated cell in repeated rows, is refused, not expanded", () => {
    // 16 sheets x 1001 kept rows x 16384 cells would be 262 million cells (about 3 GB of rows)
    // from a file of a few hundred bytes.
    const file = repeatedOds(16, 1002);
    expect(file.byteLength).toBeLessThan(1024);
    const before = process.memoryUsage().heapUsed;
    expectTooManyCells(read("bomb.ods", file));
    // The refused read kept at most the budget: far below the 3 GB the file declares.
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(256 * 1024 * 1024);
  });

  test("an .xlsx whose rows each have one cell in column XFD is refused, not padded", () => {
    // 3 sheets x 1001 kept rows x 16384 cells would be 49 million cells from about 16 KB.
    const file = sparseXlsx(3, 1002);
    expect(file.byteLength).toBeLessThan(64 * 1024);
    const before = process.memoryUsage().heapUsed;
    expectTooManyCells(read("sparse.xlsx", file));
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(256 * 1024 * 1024);
  });

  test("the budget is the file's, not a sheet's: sheets within it each still add up", () => {
    // One sheet of 200 rows x 16384 cells is 3.3 million cells, within the budget; two are not.
    expect(read("wide.ods", repeatedOds(1, 200))).toBe(200 * 16384);
    expectTooManyCells(read("wide.ods", repeatedOds(2, 200)));
  });

  test("a wide sheet within the budget reads as before, its rows over the row limit not counted", () => {
    // 1002 rows of 4000 cells: the header and 1000 data rows are kept (4 million cells), the
    // sheet is marked over the row limit, and the rows after it cost nothing.
    const workbook = readImportFile(
      { name: "wide.ods", data: repeatedOds(1, 5000, 4000) },
      DEFAULT_IMPORT_READ_LIMITS,
    );
    expect(workbook.sheets[0]?.rows).toHaveLength(IMPORT_LIMITS.maxRows + 1);
    expect(workbook.sheets[0]?.overLimit).toBe(true);
  });

  test("an .xlsx sheet past the row limit neither reads nor pads the cells of later rows", () => {
    // The kept rows and one more, which marks the sheet full.
    const kept = Array.from(
      { length: KEPT + 1 },
      (_, index) => `<row r="${index + 1}"><c r="A${index + 1}"><v>1</v></c></row>`,
    ).join("");
    // A shared string that does not exist: read, it would refuse the file.
    const missing = `<row r="${KEPT + 2}"><c r="A${KEPT + 2}" t="s"><v>7</v></c></row>`;
    const [sheet] = readImportFile(
      { name: "full.xlsx", data: oneSheetXlsx(kept + missing) },
      DEFAULT_IMPORT_READ_LIMITS,
    ).sheets;
    expect(sheet?.rows).toHaveLength(KEPT);
    // 200 rows with one cell in column XFD after the limit: padded, each was 16383 pushes.
    const wide = Array.from({ length: 200 }, (_, index) => {
      const number = KEPT + 3 + index;
      return `<row r="${number}"><c r="XFD${number}"><v>1</v></c></row>`;
    }).join("");
    const data = oneSheetXlsx(kept + missing + wide);
    const { result, calls } = counting(Array.prototype, "push", () =>
      readImportFile({ name: "wide.xlsx", data }, DEFAULT_IMPORT_READ_LIMITS),
    );
    expect(calls).toBeLessThan(200_000);
    const [full] = result.sheets;
    expect(full?.overLimit).toBe(true);
    expect(full?.rows).toHaveLength(KEPT);
  });

  test("an .ods sheet past the row limit does not fill in the repeated cells of later rows", () => {
    const kept =
      '<table:table-row><table:table-cell office:value-type="float" office:value="1"/></table:table-row>'.repeat(
        KEPT,
      );
    const wide =
      "<table:table-row>" +
      '<table:table-cell table:number-columns-repeated="16384" office:value-type="float" office:value="1"/>' +
      "</table:table-row>";
    // 200 rows after the limit: filled in, each was 16384 numbers added to the row's set.
    const data = oneTableOds(kept + wide.repeat(200));
    const { result, calls } = counting(Set.prototype, "add", () =>
      readImportFile({ name: "wide.ods", data }, DEFAULT_IMPORT_READ_LIMITS),
    );
    expect(calls).toBeLessThan(200_000);
    const [sheet] = result.sheets;
    expect(sheet?.overLimit).toBe(true);
    expect(sheet?.rows).toHaveLength(KEPT);
  });

  test("a row counts from column A to its last filled cell; blank rows and trailing empty cells do not", () => {
    const budget = new CellBudget();
    const rows = new SheetRows("s", budget);
    rows.add(1, ["", "", "x", "", ""]);
    rows.add(2, ["", ""]);
    expect(rows.sheet().rows).toEqual([{ number: 1, cells: ["", "", "x"] }]);
    // 3 cells are counted: the budget takes exactly `maxCells - 3` more.
    budget.add(IMPORT_LIMITS.maxCells - 3);
    expect(() => budget.add(1)).toThrow(ImportError);
  });

  test("a CSV text draws on the budget it is given", () => {
    const budget = new CellBudget();
    budget.add(IMPORT_LIMITS.maxCells - 3);
    expect(parseCsv("a;b;c\n", ";", "s", budget).rows).toHaveLength(1);
    expect(() => parseCsv("a\n", ";", "s", budget)).toThrow(
      `The file holds more than ${IMPORT_LIMITS.maxCells} cells`,
    );
  });
});
