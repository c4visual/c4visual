import { strToU8 } from "fflate";
import { guardFormula } from "./values";

// The CSV of the import template: what German Excel opens with a double click and the
// reader (`csv.ts`) reads back unchanged. `;` between fields, CRLF between records, UTF-8 with a
// BOM (Excel then reads the umlauts), RFC 4180 quotes where a field needs them (also around a `,`
// or tab, which an Excel with another list separator splits at), and an apostrophe before any
// text Excel would run as a formula, at the start of a field and after a `,`, tab or line break
// inside it (`guardFormula`, CSV injection), which the import drops again (`cellValue`).
// `packages/views/src/tables/csv.ts` writes by the same rules: change them together.

/** The delimiter German Excel writes and reads. */
const DELIMITER = ";";

/** The UTF-8 byte order mark, so Excel reads the file as UTF-8. */
const BOM = String.fromCharCode(0xfeff);

/** A field as written: guarded, and quoted when it holds `;`, `,`, a tab, quote or line break. */
function field(text: string): string {
  const guarded = guardFormula(text, "csv");
  return /[;,\t"\r\n]/u.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

/** CSV bytes of the rows: UTF-8 with a BOM, `;`, CRLF after every record. */
export function writeCsv(rows: readonly (readonly string[])[]): Uint8Array {
  const text = rows.map((cells) => `${cells.map(field).join(DELIMITER)}\r\n`).join("");
  return strToU8(BOM + text);
}
