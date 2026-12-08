import { IMPORT_LIMITS } from "@c4visual/api-contract";
import type { ImportReadLimits } from "./errors";
import { invalidImport } from "./errors";
import {
  CellBudget,
  type ImportSheet,
  requireCellLength,
  requireSheetName,
  SheetRows,
  type WorkbookSheets,
} from "./sheets";
import { damaged, MAX_COLUMN, MAX_ROW, numberText, parseXml, ZipPackage } from "./zip-xml";

// An `.ods` workbook (OpenDocument spreadsheet, ODF 1.2/1.3, as LibreOffice and Excel save it)
// read into sheets of cell texts, the same as its `.xlsx` version: only `content.xml` is
// read (plus `mimetype` and the manifest, to tell the format and a password). Styles are read only
// for a sheet's visibility; number formats, annotations and drawings are not read.

const MIMETYPE = "application/vnd.oasis.opendocument.spreadsheet";
const CONTENT = "content.xml";
const MANIFEST = "META-INF/manifest.xml";
/**
 * Excel's characters per cell, the limit of every workbook format. A longer `.ods` cell is
 * refused, so that `text:s` (a few bytes for thousands of spaces) never builds texts much larger
 * than the file.
 */
const MAX_CELL_CHARACTERS = IMPORT_LIMITS.cellCharacters;

const NAMESPACES = {
  "urn:oasis:names:tc:opendocument:xmlns:office:1.0": "office",
  "urn:oasis:names:tc:opendocument:xmlns:table:1.0": "table",
  "urn:oasis:names:tc:opendocument:xmlns:text:1.0": "text",
  "urn:oasis:names:tc:opendocument:xmlns:style:1.0": "style",
  "urn:oasis:names:tc:opendocument:xmlns:drawing:1.0": "draw",
  "urn:oasis:names:tc:opendocument:xmlns:manifest:1.0": "manifest",
  "urn:org:documentfoundation:names:experimental:calc:xmlns:calcext:1.0": "calcext",
} as const;

/**
 * A formula with a boolean result that the file stores as a number (LibreOffice has no boolean
 * cell type: `=TRUE()` is `office:value-type="float"` `office:value="1"`, shown as `TRUE`). The
 * shown word in English and German, by the value it stands for.
 */
const BOOLEAN_WORDS: Readonly<Record<string, "TRUE" | "FALSE">> = {
  "1:TRUE": "TRUE",
  "1:WAHR": "TRUE",
  "0:FALSE": "FALSE",
  "0:FALSCH": "FALSE",
};

/** Whether a zip package is an OpenDocument spreadsheet (by its `mimetype` entry). */
export function isOpenDocumentSpreadsheet(pkg: ZipPackage): boolean {
  if (!pkg.has("mimetype")) return false;
  // A template (`.ots`, `…spreadsheet-template`) holds the same content.
  return (pkg.read(["mimetype"]).get("mimetype") ?? "").trim().startsWith(MIMETYPE);
}

/** A repeat count attribute: at least 1, `undefined` when it is not a positive integer. */
function repeatCount(value: string | undefined): number | undefined {
  if (value === undefined) return 1;
  const count = Number(value);
  return Number.isInteger(count) && count >= 1 ? count : undefined;
}

/** The text a cell holds in its `text:p` paragraphs (ODF 1.2 §6.1.2 white space rules). */
class CellText {
  private paragraphs: string[] = [];
  private current: string | undefined;
  /** The characters so far, the line breaks between paragraphs included. */
  private length = 0;

  private append(value: string): void {
    if (this.current === undefined) return;
    this.length += value.length;
    if (this.length > MAX_CELL_CHARACTERS) {
      throw damaged(`A cell of the .ods file holds more than ${MAX_CELL_CHARACTERS} characters`);
    }
    this.current += value;
  }

  /** A new `text:p` or `text:h`. */
  paragraph(): void {
    if (this.paragraphs.length > 0) this.length++;
    this.current = "";
  }

  endParagraph(): void {
    if (this.current !== undefined) this.paragraphs.push(this.current);
    this.current = undefined;
  }

  /** Character data: each sequence of spaces, tabs and line breaks is one space. */
  characters(value: string): void {
    this.append(value.replace(/[ \t\r\n]+/g, " "));
  }

  /** `text:s` (`text:c` spaces), `text:tab` and `text:line-break`. */
  literal(value: string): void {
    this.append(value);
  }

  /** The paragraphs, one line each. */
  value(): string {
    return this.paragraphs.join("\n");
  }
}

interface CellState {
  readonly attrs: Readonly<Record<string, string>>;
  readonly repeat: number;
  readonly text: CellText;
}

/**
 * The text of a cell by its type: a number (`float`, `percentage`, `currency`) its value in the
 * shortest form, a boolean `TRUE` or `FALSE`, a date or time its ISO value as written, a string
 * its `office:string-value` (a formula's text) or its paragraphs; an error (`calcext:value-type`
 * `error`, as `#DIV/0!`) and a cell without a type its paragraphs. A formula cell gives its cached
 * value, as in an `.xlsx`. `numeric` when the text is a number's value (`ImportRow.numeric`).
 */
function cellText(cell: CellState): { readonly text: string; readonly numeric: boolean } {
  const text = typedText(cell);
  return typeof text === "string" ? { text, numeric: false } : text;
}

/** `cellText`: a number's value as `{ text, numeric: true }`, every other text as it is. */
function typedText(cell: CellState): string | { readonly text: string; readonly numeric: true } {
  const { attrs } = cell;
  const shown = cell.text.value();
  if (attrs["calcext:value-type"] === "error") return shown;
  switch (attrs["office:value-type"]) {
    case "float":
    case "percentage":
    case "currency": {
      const value = attrs["office:value"];
      if (value === undefined) return shown;
      const word = BOOLEAN_WORDS[`${Number(value)}:${shown.trim().toUpperCase()}`];
      return word ?? { text: numberText(value), numeric: true };
    }
    case "boolean": {
      const value = attrs["office:boolean-value"];
      if (value === undefined) return shown;
      return value.trim().toLowerCase() === "true" ? "TRUE" : "FALSE";
    }
    case "date":
      return attrs["office:date-value"] ?? shown;
    case "time":
      return attrs["office:time-value"] ?? shown;
    case "string":
      return attrs["office:string-value"] ?? shown;
    default:
      return shown;
  }
}

/**
 * Reads `content.xml`: the table styles with `table:display="false"` (hidden sheets), then every
 * top-level `table:table` in order. Repeated rows and cells (`table:number-rows-repeated`,
 * `table:number-columns-repeated`) count their rows and columns; an empty repeat only moves on, so
 * LibreOffice's trailing million empty rows cost nothing, and a sheet stops keeping rows past the
 * row limit. Every kept row draws on `budget`: a repeated filled cell in repeated rows is 16384
 * cells per kept row from a few bytes. Text in annotations, drawings and nested tables is
 * not read.
 */
function readContent(xml: string, budget: CellBudget): WorkbookSheets {
  const hiddenStyles = new Set<string>();
  const sheets: ImportSheet[] = [];
  const hiddenSheets: string[] = [];

  let styleName: string | undefined;
  let tableDepth = 0;
  let rows: SheetRows | undefined;
  let hidden = false;
  let rowNumber = 0;
  let rowRepeat = 1;
  let cells: string[] | undefined;
  /** The row has a filled cell (also one not kept, past the row limit). */
  let filled = false;
  let numeric = new Set<number>();
  let column = 0;
  let cell: CellState | undefined;
  /** Inside an annotation or a drawing (text not read), as a depth. */
  let skipped = 0;

  const fail = (message: string): never => {
    throw damaged(`${CONTENT}: ${message}`);
  };

  parseXml(xml, CONTENT, NAMESPACES, {
    open(name, attrs) {
      if (name === "style:style") {
        const { "style:name": style, "style:family": family } = attrs();
        styleName = family === "table" ? style : undefined;
        return;
      }
      if (name === "style:table-properties") {
        if (styleName !== undefined && attrs()["table:display"] === "false") {
          hiddenStyles.add(styleName);
        }
        return;
      }
      if (name === "table:table") {
        tableDepth++;
        if (tableDepth > 1) return;
        const { "table:name": tableName, "table:style-name": style } = attrs();
        const sheetName = requireSheetName(tableName ?? "");
        hidden = style !== undefined && hiddenStyles.has(style);
        if (hidden) hiddenSheets.push(sheetName);
        rows = hidden ? undefined : new SheetRows(sheetName, budget);
        rowNumber = 0;
        return;
      }
      if (tableDepth !== 1 || hidden) return;
      if (skipped > 0 || name === "office:annotation" || name.startsWith("draw:")) {
        skipped++;
        return;
      }
      switch (name) {
        case "table:table-row": {
          const repeat = repeatCount(attrs()["table:number-rows-repeated"]);
          if (repeat === undefined) fail("invalid table:number-rows-repeated");
          rowRepeat = repeat ?? 1;
          cells = [];
          filled = false;
          numeric = new Set();
          column = 0;
          return;
        }
        case "table:table-cell":
        case "table:covered-table-cell": {
          if (cells === undefined) return;
          const all = attrs();
          const repeat = repeatCount(all["table:number-columns-repeated"]);
          if (repeat === undefined) fail("invalid table:number-columns-repeated");
          cell = { attrs: all, repeat: repeat ?? 1, text: new CellText() };
          return;
        }
        case "text:p":
        case "text:h":
          cell?.text.paragraph();
          return;
        case "text:s": {
          const count = repeatCount(attrs()["text:c"]) ?? 1;
          cell?.text.literal(" ".repeat(Math.min(count, MAX_CELL_CHARACTERS + 1)));
          return;
        }
        case "text:tab":
          cell?.text.literal("\t");
          return;
        case "text:line-break":
          cell?.text.literal("\n");
          return;
        default:
          return;
      }
    },
    close(name) {
      if (name === "style:style") {
        styleName = undefined;
        return;
      }
      if (name === "table:table") {
        tableDepth--;
        if (tableDepth === 0 && rows !== undefined) sheets.push(rows.sheet());
        if (tableDepth === 0) rows = undefined;
        return;
      }
      if (tableDepth !== 1 || hidden) return;
      if (skipped > 0) {
        skipped--;
        return;
      }
      switch (name) {
        case "text:p":
        case "text:h":
          cell?.text.endParagraph();
          return;
        case "table:table-cell":
        case "table:covered-table-cell": {
          if (cells === undefined || cell === undefined) return;
          const { text, numeric: isNumber } = cellText(cell);
          // A value an attribute holds (a formula's text, a date as written) is a cell's text too.
          requireCellLength(text, "ods");
          const start = column;
          column += cell.repeat;
          cell = undefined;
          if (text === "") return;
          if (column > MAX_COLUMN) fail("a filled cell lies right of column XFD");
          filled = true;
          // Past the row limit no row is kept: its repeated cells are not filled in.
          if (rows === undefined || rows.full) return;
          while (cells.length < start) cells.push("");
          for (let at = start; at < column; at++) {
            cells[at] = text;
            if (isNumber) numeric.add(at);
          }
          return;
        }
        case "table:table-row": {
          if (cells === undefined || rows === undefined) return;
          const first = rowNumber + 1;
          rowNumber += rowRepeat;
          if (filled) {
            if (rowNumber > MAX_ROW) fail("a filled row lies below row 1048576");
            for (let number = first; number <= rowNumber && !rows.full; number++) {
              rows.add(number, [...cells], numeric);
            }
          }
          cells = undefined;
          return;
        }
        default:
          return;
      }
    },
    text(value) {
      if (tableDepth === 1 && skipped === 0) cell?.text.characters(value);
    },
  });
  return { sheets, hiddenSheets };
}

/**
 * Whether the manifest lists `content.xml` with encryption data (a password-protected `.ods`).
 */
function isEncrypted(pkg: ZipPackage): boolean {
  const xml = pkg.read([MANIFEST]).get(MANIFEST);
  if (xml === undefined) return false;
  let entry: string | undefined;
  let encrypted = false;
  parseXml(xml, MANIFEST, NAMESPACES, {
    open(name, attrs) {
      if (name === "manifest:file-entry") entry = attrs()["manifest:full-path"];
      else if (name === "manifest:encryption-data" && entry === CONTENT) encrypted = true;
    },
    close(name) {
      if (name === "manifest:file-entry") entry = undefined;
    },
  });
  return encrypted;
}

/**
 * Reads an `.ods` workbook into its visible sheets, in tab order, and the names of its hidden ones
 * (not kept), the same sheets and cell texts as the workbook saved as `.xlsx`. Inflates
 * only `mimetype`, the manifest and `content.xml`, each within `maxBytes` by its declared size
 * first (as `readXlsx`). A password-protected file is `encrypted`; a damaged one, or a zip without
 * `content.xml`, `unsupported_format`, as is a file that keeps more than `IMPORT_LIMITS.maxCells`
 * cells (`budget`); a sheet with more than `IMPORT_LIMITS.maxRows` data rows is not refused here
 * but marked `overLimit`.
 *
 * @throws ImportError `invalid_import`, `payload_too_large`
 */
export function readOds(
  data: Uint8Array | ZipPackage,
  limits: ImportReadLimits,
  budget: CellBudget = new CellBudget(),
): WorkbookSheets {
  const pkg = data instanceof ZipPackage ? data : new ZipPackage(data, limits);
  if (isEncrypted(pkg)) {
    throw invalidImport("encrypted", "The spreadsheet is encrypted with a password");
  }
  const xml = pkg.read([CONTENT]).get(CONTENT);
  if (xml === undefined) throw damaged("The file is not an .ods spreadsheet");
  return readContent(xml, budget);
}
