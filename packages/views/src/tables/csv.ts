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
 * Where Excel may start a cell when it opens a CSV file, and what it runs as a formula there
 * (ADR-0032, updates of 2026-11-13 and 2026-12-08): the start of the field and, since an Excel
 * whose list separator is `,` splits this `;` file at commas and takes a quote in the middle of
 * a line as plain text, also the place after every `,`, tab, CR and LF inside the field; from
 * there past whitespace and double quotes, then any apostrophes, then `=`, `+`, `-` or `@`.
 * Groups 1 and 2 are the text in front of the place of the guard. The same rule as
 * `guardFormula` in `packages/import/src/values.ts`: change them together.
 */
const FORMULA_START = /(^|[,\t\r\n])([\s"]*)(?='*[=+\-@])/gu;

/**
 * The formula guard of ADR-0032 (CSV injection): an apostrophe in front of every place of a text
 * where a cell of Excel could start like a formula (the start, and after a `,`, tab or line break
 * inside it), so Excel shows it as text. An element name is free text and must never run.
 */
export function guardCsvFormula(text: string): string {
  return text.replace(FORMULA_START, "$1$2'");
}

/** A field as written: guarded, and quoted when it holds `;`, `,`, a tab, quote or line break. */
function field(text: string): string {
  const guarded = guardCsvFormula(text);
  return /[;,\t"\r\n]/u.test(guarded) ? `"${guarded.replaceAll('"', '""')}"` : guarded;
}

/**
 * CSV text of `rows` (the first one the header): a byte order mark, `;` between fields, CRLF
 * after every record, every field guarded against formulas. Save it as UTF-8.
 */
export function tableCsv(rows: readonly (readonly string[])[]): string {
  return BOM + rows.map((cells) => `${cells.map(field).join(DELIMITER)}\r\n`).join("");
}
