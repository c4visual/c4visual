/**
 * A table as CSV text for a download (the interface catalogue, the process × system matrix): what
 * German Excel opens with a double click, by the rules of the import template's `.csv`
 * (ADR-0032; `packages/import/src/csv-writer.ts`, which this package cannot depend on): `;`
 * between fields, CRLF after every record, a UTF-8 byte order mark first (Excel then reads the
 * umlauts), RFC 4180 quotes where a field needs them, and the formula guard.
 */

/** The delimiter German Excel writes and reads. */
const DELIMITER = ";";

/** The byte order mark; encoded as UTF-8 it is the BOM Excel looks for. */
const BOM = String.fromCharCode(0xfeff);

/**
 * A text Excel runs as a formula when it opens a CSV file: one that starts with `=`, `+`, `-` or
 * `@`, here also after apostrophes (ADR-0032, update of 2026-11-13).
 */
const FORMULA_START = /^'*[=+\-@]/u;

/**
 * The formula guard of ADR-0032 (CSV injection): an apostrophe in front of a text that starts
 * like a formula, so Excel shows it as text. An element name is free text and must never run.
 */
export function guardCsvFormula(text: string): string {
  return FORMULA_START.test(text) ? `'${text}` : text;
}

/** A field as written: guarded, and quoted when it holds a delimiter, quote or line break. */
function field(text: string): string {
  const guarded = guardCsvFormula(text);
  return /[;"\r\n]/u.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

/**
 * CSV text of `rows` (the first one the header): a byte order mark, `;` between fields, CRLF
 * after every record, every field guarded against formulas. Save it as UTF-8.
 */
export function tableCsv(rows: readonly (readonly string[])[]): string {
  return BOM + rows.map((cells) => `${cells.map(field).join(DELIMITER)}\r\n`).join("");
}
