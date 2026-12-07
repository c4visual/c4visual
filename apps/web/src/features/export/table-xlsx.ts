import { strToU8, zipSync } from "fflate";

// The `.xlsx` of a table download: one worksheet of text cells as inline strings, a bold
// and frozen header row, no formulas, no shared strings, no external parts. The browser's own
// writer, so the SPA never loads `packages/import` (Node only, root CLAUDE.md); it writes the same
// SpreadsheetML subset as the import template's `xlsx-writer.ts` (change the cell escaping of both
// together).

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const CONTENT_TYPES_NS = "http://schemas.openxmlformats.org/package/2006/content-types";
const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

/** Fixed zip entry times: the same table gives the same bytes (root CLAUDE.md invariant 2). */
const ENTRY_TIME = new Date(1980, 0, 1, 0, 0, 0);

const XML_ENTITIES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"]/gu, (ch) => XML_ENTITIES[ch] ?? ch);
}

/** A code unit XML 1.0 cannot hold: a control character but tab and line feed, U+FFFE/F, a lone surrogate. */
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

/** A cell text as SpreadsheetML stores it: a literal `_xHHHH_` as `_x005F_xHHHH_`, the rest as `_xHHHH_`. */
function cellText(text: string): string {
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
function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  }
  return name;
}

const STYLES = `${XML_DECLARATION}<styleSheet xmlns="${MAIN_NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/** The characters of an Excel sheet name: 1–31, none of `[]:*?/\`. */
const SHEET_NAME = /^[^[\]:*?/\\]{1,31}$/u;

/**
 * The sheet name rule of Excel: 1–31 characters, none of `[]:*?/\`, no apostrophe at either end,
 * not the reserved name "History".
 */
function validSheetName(name: string): boolean {
  return (
    SHEET_NAME.test(name) &&
    !name.startsWith("'") &&
    !name.endsWith("'") &&
    name.toLowerCase() !== "history"
  );
}

/**
 * A one-sheet `.xlsx` of the rows, row 1 the bold, frozen header; `""` is an empty cell.
 * Deterministic: the same rows give the same bytes.
 *
 * @throws Error for a sheet name Excel refuses
 */
export function tableXlsx(sheetName: string, rows: readonly (readonly string[])[]): Uint8Array {
  if (!validSheetName(sheetName)) {
    throw new Error(`Invalid worksheet name ${JSON.stringify(sheetName)}`);
  }
  const sheetRows = rows.map((cells, r) => {
    const style = r === 0 ? ' s="1"' : "";
    const row = cells
      .map((text, c) =>
        text === ""
          ? ""
          : `<c r="${columnName(c)}${r + 1}"${style} t="inlineStr"><is><t xml:space="preserve">${cellText(text)}</t></is></c>`,
      )
      .join("");
    return `<row r="${r + 1}">${row}</row>`;
  });
  const view = `<sheetView tabSelected="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView>`;
  const parts: Record<string, string> = {
    "[Content_Types].xml": `${XML_DECLARATION}<Types xmlns="${CONTENT_TYPES_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`,
    "_rels/.rels": `${XML_DECLARATION}<Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML_DECLARATION}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="${escapeXml(sheetName)}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML_DECLARATION}<Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId1" Type="${REL_NS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL_NS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": STYLES,
    "xl/worksheets/sheet1.xml": `${XML_DECLARATION}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetViews>${view}</sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData>${sheetRows.join("")}</sheetData><pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/></worksheet>`,
  };
  return zipSync(
    Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])),
    { level: 6, mtime: ENTRY_TIME },
  );
}
