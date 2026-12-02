import { strToU8, zipSync } from "fflate";

// A small `.xlsx` writer (ECMA-376 SpreadsheetML, transitional) for the import template (
// ADR-0032 "The own reader"): worksheets of text cells as inline strings, a bold and frozen header
// row, no other styles, no formulas, no shared strings. The reader beside it (`xlsx.ts`) reads
// what it writes; Excel and LibreOffice open it (test/fixtures/import/README.md).

/** One worksheet: its tab name and its rows of cell texts, the first row the header. */
export interface XlsxSheetInput {
  /** At most 31 characters, none of `[]:*?/\` (Excel's rule for sheet names). */
  readonly name: string;
  /** Rows from row 1 on; `""` is an empty cell (not written). */
  readonly rows: readonly (readonly string[])[];
  /** Row 1 bold and frozen (it stays visible while scrolling). */
  readonly header: boolean;
}

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const SHEET_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/**
 * The time of every zip entry: fixed, so the same sheets give the same bytes (root CLAUDE.md
 * invariant 2). Built from local fields, as zip stores local DOS times.
 */
const ENTRY_TIME = new Date(1980, 0, 1, 0, 0, 0);

/** Excel's sheet name rule. @throws Error for a name Excel refuses. */
function checkSheetName(name: string): void {
  if (name.length === 0 || name.length > 31 || /[[\]:*?/\\]/u.test(name)) {
    throw new Error(`Invalid worksheet name ${JSON.stringify(name)}`);
  }
}

const XML_ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

/** Text for XML character data or an attribute value. */
function escapeXml(text: string): string {
  return text.replace(/[&<>"]/gu, (ch) => XML_ENTITIES[ch] ?? ch);
}

/**
 * A UTF-16 code unit XML 1.0 cannot hold as it is: a control character but tab and line feed (a
 * carriage return too, which XML would read as a line feed), U+FFFE, U+FFFF and a lone surrogate.
 */
function needsEscape(text: string, index: number): boolean {
  const code = text.charCodeAt(index);
  if (code < 0x20) return code !== 0x09 && code !== 0x0a;
  if (code === 0xfffe || code === 0xffff) return true;
  if (code >= 0xd800 && code <= 0xdbff) {
    const next = text.charCodeAt(index + 1);
    return !(next >= 0xdc00 && next <= 0xdfff);
  }
  if (code >= 0xdc00 && code <= 0xdfff) {
    const previous = index > 0 ? text.charCodeAt(index - 1) : 0;
    return !(previous >= 0xd800 && previous <= 0xdbff);
  }
  return false;
}

/**
 * A cell text as SpreadsheetML stores it: a literal `_xHHHH_` escaped as `_x005F_xHHHH_`, and the
 * code units XML cannot hold ({@link needsEscape}) as `_xHHHH_`; `xlsx.ts` undoes both.
 */
export function escapeCellText(text: string): string {
  const literal = text.replace(/_x(?=[0-9a-fA-F]{4}_)/gu, "_x005F_x");
  let escaped = "";
  for (let i = 0; i < literal.length; i++) {
    escaped += needsEscape(literal, i)
      ? `_x${literal.charCodeAt(i).toString(16).toUpperCase().padStart(4, "0")}_`
      : literal.charAt(i);
  }
  return escapeXml(escaped);
}

/** Column index 0 → `A`, 25 → `Z`, 26 → `AA`. */
export function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

/** The cell style index of the header row (`styles.xml`: 0 the default, 1 bold). */
const BOLD = 1;

function worksheetXml(sheet: XlsxSheetInput, selected: boolean): string {
  const rows: string[] = [];
  for (const [r, cells] of sheet.rows.entries()) {
    const style = sheet.header && r === 0 ? ` s="${BOLD}"` : "";
    let row = "";
    for (const [c, text] of cells.entries()) {
      if (text === "") continue;
      row += `<c r="${columnName(c)}${r + 1}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeCellText(text)}</t></is></c>`;
    }
    rows.push(`<row r="${r + 1}">${row}</row>`);
  }
  const tab = selected ? ' tabSelected="1"' : "";
  const view = sheet.header
    ? `<sheetView${tab} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView>`
    : `<sheetView${tab} workbookViewId="0"/>`;
  return `${XML_DECLARATION}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetViews>${view}</sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${rows.join("")}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`;
}

/** Two cell formats: 0 the default font, 1 the same font bold. */
const STYLES = `${XML_DECLARATION}<styleSheet xmlns="${MAIN_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/**
 * An `.xlsx` workbook of the sheets, in tab order, the first one selected. Deterministic: the
 * same sheets give the same bytes.
 *
 * @throws Error for no sheets, a sheet name Excel refuses or two sheets of one name
 */
export function writeXlsx(sheets: readonly XlsxSheetInput[]): Uint8Array {
  if (sheets.length === 0) throw new Error("A workbook needs at least one sheet");
  const names = new Set<string>();
  for (const sheet of sheets) {
    checkSheetName(sheet.name);
    const folded = sheet.name.toLowerCase();
    if (names.has(folded)) throw new Error(`Two worksheets named ${JSON.stringify(sheet.name)}`);
    names.add(folded);
  }
  const overrides = sheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${SHEET_TYPE}"/>`,
    )
    .join("");
  const sheetList = sheets
    .map(
      (sheet, i) =>
        `<sheet name="${escapeXml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
    )
    .join("");
  const sheetRels = sheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL_NS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("");
  const parts: Record<string, string> = {
    "[Content_Types].xml": `${XML_DECLARATION}<Types xmlns="${CONTENT_TYPES_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides}</Types>`,
    "_rels/.rels": `${XML_DECLARATION}<Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML_DECLARATION}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets>${sheetList}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML_DECLARATION}<Relationships xmlns="${PACKAGE_REL_NS}">${sheetRels}<Relationship Id="rId${sheets.length + 1}" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
  };
  for (const [i, sheet] of sheets.entries()) {
    parts[`xl/worksheets/sheet${i + 1}.xml`] = worksheetXml(sheet, i === 0);
  }
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])),
    { level: 6, mtime: ENTRY_TIME },
  );
}
