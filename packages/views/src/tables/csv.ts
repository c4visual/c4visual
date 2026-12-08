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
 * The same rule as `guardFormula` in `packages/import/src/values.ts`: change them together.
 */
const FORMULA_CHARACTERS: ReadonlySet<string> = new Set(["=", "+", "-", "@"]);

/** What ends a cell for an Excel that splits at commas: the next cell starts behind it. */
const CELL_BREAKS: ReadonlySet<string> = new Set([",", "\t", "\r", "\n"]);

const WHITESPACE = /\s/u;

/**
 * The formula guard of ADR-0032 (CSV injection): an apostrophe in front of every place of a text
 * where a cell of Excel could start like a formula (the start, and after a `,`, tab or line break
 * inside it), so Excel shows it as text. An element name is free text and must never run. One
 * pass over the text: a regular expression for the rule takes time quadratic in a run of tabs or
 * line breaks, which are both a cell break and whitespace.
 */
export function guardCsvFormula(text: string): string {
  let guarded = "";
  let from = 0;
  // Whether only whitespace and double quotes stand between the last cell break (or the start
  // of the text) and here.
  let atCellStart = true;
  let index = 0;
  while (index < text.length) {
    const character = text.charAt(index);
    if (atCellStart && (character === "'" || FORMULA_CHARACTERS.has(character))) {
      let end = index;
      while (text.charAt(end) === "'") end += 1;
      if (FORMULA_CHARACTERS.has(text.charAt(end))) {
        guarded += `${text.slice(from, index)}'`;
        from = index;
      }
      atCellStart = false;
      // On behind the apostrophes, or behind the formula character that had none.
      index = end > index ? end : index + 1;
      continue;
    }
    if (CELL_BREAKS.has(character)) atCellStart = true;
    else if (character !== '"' && !WHITESPACE.test(character)) atCellStart = false;
    index += 1;
  }
  return guarded + text.slice(from);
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
