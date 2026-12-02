import { readFileSync } from "node:fs";
import { strToU8, zipSync } from "fflate";

/** Spreadsheets saved by Excel and LibreOffice (test/fixtures/import/README.md). */
export function importFixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(new URL(`./fixtures/import/${name}`, import.meta.url)));
}

export const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_TYPE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export interface TestSheet {
  readonly name: string;
  /** The `<sheetData>` content. */
  readonly data: string;
  readonly state?: "hidden" | "veryHidden";
}

/**
 * The parts of a minimal transitional `.xlsx` package: package and workbook relationships, the
 * workbook, the worksheets and (when given) the shared strings.
 */
export function xlsxParts(
  sheets: readonly TestSheet[],
  sharedStrings?: string,
): Record<string, string> {
  const sheetRels = sheets.map(
    (_, i) =>
      `<Relationship Id="rId${i + 1}" Type="${REL_TYPE}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
  );
  const sharedRel =
    sharedStrings === undefined
      ? ""
      : `<Relationship Id="rIdS" Type="${REL_TYPE}/sharedStrings" Target="/xl/sharedStrings.xml"/>`;
  const parts: Record<string, string> = {
    "[Content_Types].xml": "<Types/>",
    "_rels/.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_REL_NS}"><Relationship Id="rId1" Type="${REL_TYPE}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${sheets
      .map(
        (sheet, i) =>
          `<sheet name="${sheet.name}" sheetId="${i + 1}"${sheet.state === undefined ? "" : ` state="${sheet.state}"`} r:id="rId${i + 1}"/>`,
      )
      .join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="${PACKAGE_REL_NS}">${sheetRels.join("")}${sharedRel}</Relationships>`,
  };
  sheets.forEach((sheet, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] =
      `<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="${MAIN_NS}"><sheetData>${sheet.data}</sheetData></worksheet>`;
  });
  if (sharedStrings !== undefined) {
    parts["xl/sharedStrings.xml"] =
      `<?xml version="1.0" encoding="UTF-8"?><sst xmlns="${MAIN_NS}">${sharedStrings}</sst>`;
  }
  return parts;
}

export function zip(parts: Readonly<Record<string, string | Uint8Array>>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries(parts).map(([name, content]) => [
        name,
        typeof content === "string" ? strToU8(content) : content,
      ]),
    ),
  );
}

export function xlsx(sheets: readonly TestSheet[], sharedStrings?: string): Uint8Array {
  return zip(xlsxParts(sheets, sharedStrings));
}

/** `count` rows of one inline-string cell each, numbered from 1. */
export function inlineRows(count: number): string {
  let rows = "";
  for (let r = 1; r <= count; r++) {
    rows += `<row r="${r}"><c r="A${r}" t="inlineStr"><is><t>row ${r}</t></is></c></row>`;
  }
  return rows;
}

/**
 * Overwrites the uncompressed size a zip's central directory declares for `name` (what fflate
 * sizes its output buffer by), as a zip that lies about its sizes does.
 */
export function withDeclaredSize(data: Uint8Array, name: string, size: number): Uint8Array {
  const patched = data.slice();
  const view = new DataView(patched.buffer);
  const wanted = strToU8(name);
  for (let offset = 0; offset + 46 <= patched.length; offset++) {
    if (view.getUint32(offset, true) !== 0x02014b50) continue;
    const nameLength = view.getUint16(offset + 28, true);
    const entryName = patched.subarray(offset + 46, offset + 46 + nameLength);
    if (entryName.length === wanted.length && entryName.every((byte, i) => byte === wanted[i])) {
      view.setUint32(offset + 24, size, true);
      return patched;
    }
  }
  throw new Error(`No central directory entry ${name}`);
}

/** A column letter from its index: 0 → A, 25 → Z, 26 → AA. */
function columnLetter(index: number): string {
  let letters = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letters = String.fromCharCode(65 + ((n - 1) % 26)) + letters;
  }
  return letters;
}

/** XML text with `&`, `<` and `>` escaped. */
function escapeXml(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/**
 * The `<sheetData>` of a table, one row per array from row 1, each non-empty cell an inline
 * string: what the import's tests write as a sheet (`xlsx([{ name, data: table(rows) }])`).
 */
export function table(rows: readonly (readonly string[])[]): string {
  return rows
    .map((cells, r) => {
      const xml = cells
        .map((cell, c) =>
          cell === ""
            ? ""
            : `<c r="${columnLetter(c)}${r + 1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(cell)}</t></is></c>`,
        )
        .join("");
      return `<row r="${r + 1}">${xml}</row>`;
    })
    .join("");
}
