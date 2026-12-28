import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { invalidImport } from "./errors";

/**
 * One non-blank row of a sheet. `number` is the row as the spreadsheet numbers it (1-based, blank
 * rows counted), so a row issue can name it; for a CSV it counts records (a quoted line break
 * stays in its record).
 */
export interface ImportRow {
  readonly number: number;
  /**
   * The cell texts from column A on (index 0): `""` for an empty cell, trailing empty cells left
   * out, so the last cell is never `""`. Texts are as stored, not trimmed.
   */
  readonly cells: readonly string[];
  /**
   * The indexes of the cells a workbook stores as numbers (an `.xlsx` cell of type `n`, an
   * `.xls` NUMBER, RK or formula number, an `.ods` float, percentage or currency), ascending;
   * left out when there is none, and always for a CSV file, whose cells are all typed text. A
   * number cell's text is its value in the shortest form, so its point is always the decimal
   * point: `0.125` is never 125.
   */
  readonly numeric?: readonly number[];
}

/** A sheet of a workbook, or the one sheet of a CSV file. */
export interface ImportSheet {
  /** The sheet tab's name; a CSV's sheet is named after the file without its extension. */
  readonly name: string;
  /**
   * The non-blank rows, in order. The first one is the header row. A sheet over the row limit
   * keeps only its header and the first `IMPORT_LIMITS.maxRows` data rows.
   */
  readonly rows: readonly ImportRow[];
  /**
   * More than `IMPORT_LIMITS.maxRows` data rows (non-blank rows after the header). The reader does
   * not refuse such a sheet of a workbook: only a sheet the import uses as content is refused
   * (`requireRowLimit`, ADR-0032: other sheets are listed as ignored). A CSV file's one sheet is
   * always content and refused by `readCsv`.
   */
  readonly overLimit: boolean;
}

/** How a CSV file was read. */
export interface CsvDetection {
  readonly delimiter: ";" | "," | "\t";
  readonly encoding: "utf-8" | "windows-1252" | "utf-16le" | "utf-16be";
}

/** The sheets of a workbook: `.xlsx` (`readXlsx`), `.xls` (`readXls`) or `.ods` (`readOds`). */
export interface WorkbookSheets {
  /** The visible worksheets, in tab order. */
  readonly sheets: readonly ImportSheet[];
  /**
   * The names of the hidden and very hidden worksheets, in tab order: not read (no part inflated),
   * so the import can list them as ignored (ADR-0032).
   */
  readonly hiddenSheets: readonly string[];
  /**
   * The workbook counts its date serials from 1904-01-01. Read from `workbookPr date1904`
   * in `.xlsx` or the Date1904 record in `.xls`. Left out for the 1900 date system and for
   * `.ods`, which stores dates as dates.
   */
  readonly date1904?: true;
}

/** The workbook formats the import reads (ADR-0032). */
export type WorkbookFormat = "xlsx" | "xls" | "ods";

/** An imported file read into plain sheets of cell texts (`readImportFile`). */
export type ImportWorkbook =
  | ({ readonly format: WorkbookFormat } & WorkbookSheets)
  | ({ readonly format: "csv"; readonly sheets: readonly [ImportSheet] } & CsvDetection);

/** Where a reader puts the rows of one sheet, in order: {@link SheetRows}, or a caller that keeps none of them (`RowFile`). */
export interface SheetSink {
  add(number: number, cells: string[], numeric?: ReadonlySet<number>): void;
  /** No further row is wanted: the reader neither reads nor pads its cells. */
  readonly full: boolean;
  sheet(): ImportSheet;
}

/**
 * The cells one read of a file may keep, over all its sheets (`IMPORT_LIMITS.maxCells`).
 * The file's size does not bound them: a repeated `.ods` cell in repeated rows, or an `.xlsx` row
 * whose only cell is in column XFD, declares 16384 cells in a few bytes, and 1001 such rows per
 * sheet are gigabytes of rows. `readImportFile` creates one budget per file and every
 * `SheetRows` of that file draws on it.
 */
export class CellBudget {
  /** Whether the rows stay in memory. When not, a large sheet must not stand there as one text either. */
  readonly keepsRows: boolean = true;
  private kept = 0;
  private characters = 0;
  private readonly maxCharacters: number;

  /**
   * `maxCharacters`: the characters the kept cells may hold together. The cells do not bound
   * them either: an `.xlsx` cell that names a shared string holds that string by reference, so
   * thousands of cells share one long text at no cost in the file, and every later pass over the
   * rows (trimming, matching, the checks of each column) reads it once per cell.
   * `IMPORT_LIMITS.maxCharacters` states the arithmetic; `readImportFile` passes that or the
   * upload limit in bytes, whichever is larger: a file's own bytes hold at least one byte per
   * character of a CSV text and of an inline string, so only shared or repeated texts pass it.
   */
  constructor(maxCharacters: number = IMPORT_LIMITS.maxCharacters) {
    this.maxCharacters = maxCharacters;
  }

  /** Where the rows of the sheet `name` go. */
  sheet(name: string): SheetSink {
    return new SheetRows(name, this);
  }

  /**
   * Counts `cells` more kept cells that hold `characters` together.
   *
   * @throws ImportError `invalid_import` `unsupported_format` once the file keeps more than
   *   `IMPORT_LIMITS.maxCells` cells or more characters than the budget's
   */
  add(cells: number, characters = 0): void {
    this.kept += cells;
    if (this.kept > IMPORT_LIMITS.maxCells) {
      throw invalidImport(
        "unsupported_format",
        `The file holds more than ${IMPORT_LIMITS.maxCells} cells`,
      );
    }
    this.characters += characters;
    if (this.characters > this.maxCharacters) {
      throw invalidImport(
        "unsupported_format",
        `The file's cells hold more than ${this.maxCharacters} characters`,
      );
    }
  }
}

/**
 * A workbook cell's text within `IMPORT_LIMITS.cellCharacters` (Excel's own limit); checked by
 * length alone, before any pass over the text.
 *
 * @throws ImportError `invalid_import` `unsupported_format` for a longer one, as a damaged file
 */
export function requireCellLength(text: string, format: WorkbookFormat): void {
  if (text.length > IMPORT_LIMITS.cellCharacters) {
    throw invalidImport(
      "unsupported_format",
      `A cell of the .${format} file holds more than ${IMPORT_LIMITS.cellCharacters} characters`,
    );
  }
}

/**
 * A workbook sheet's name within `IMPORT_LIMITS.sheetName`: every row, issue and note of a sheet
 * repeats it, and a row is named by it (`rowId`, `ImportRowRef`), so a longer one is refused
 * rather than cut (two sheets may share their first characters).
 *
 * @throws ImportError `invalid_import` `unsupported_format` for a longer one, as a damaged file
 */
export function requireSheetName(name: string): string {
  if (name.length > IMPORT_LIMITS.sheetName) {
    throw invalidImport(
      "unsupported_format",
      `A sheet's name is longer than ${IMPORT_LIMITS.sheetName} characters`,
    );
  }
  return name;
}

/**
 * Collects the non-blank rows of one sheet. After the header and `IMPORT_LIMITS.maxRows` data rows
 * it keeps no further row and marks the sheet `overLimit`, so a huge sheet is not kept in memory.
 * Every kept row's cells and their characters count against the file's `budget`.
 */
export class SheetRows implements SheetSink {
  private readonly name: string;
  private readonly budget: CellBudget;
  private readonly rows: ImportRow[] = [];
  private overLimit = false;

  constructor(name: string, budget: CellBudget) {
    this.name = name;
    this.budget = budget;
  }

  /**
   * Adds a row; a blank one (no non-empty cell) is dropped. `numeric` holds the indexes of the
   * row's number cells (`ImportRow.numeric`).
   *
   * @throws ImportError `invalid_import` `unsupported_format` when the file's kept cells pass
   *   `IMPORT_LIMITS.maxCells` or their characters the budget's (`CellBudget`)
   */
  add(number: number, cells: string[], numeric?: ReadonlySet<number>): void {
    let end = cells.length;
    while (end > 0 && cells[end - 1] === "") end--;
    if (end === 0) return;
    if (this.rows.length > IMPORT_LIMITS.maxRows) {
      this.overLimit = true;
      return;
    }
    // The row's length with its empty cells: what the array holds, not what is filled; and the
    // characters of its texts, a shared one each time a cell holds it (a length, never a pass).
    let characters = 0;
    for (let index = 0; index < end; index++) characters += (cells[index] as string).length;
    this.budget.add(end, characters);
    cells.length = end;
    const numbers = [...(numeric ?? [])].filter((index) => index < end).sort((a, b) => a - b);
    this.rows.push(numbers.length > 0 ? { number, cells, numeric: numbers } : { number, cells });
  }

  /** Whether the sheet is over the row limit: no further row is kept. */
  get full(): boolean {
    return this.overLimit;
  }

  sheet(): ImportSheet {
    return { name: this.name, rows: this.rows, overLimit: this.overLimit };
  }
}

/**
 * Refuses a content sheet with more than `IMPORT_LIMITS.maxRows` data rows (`too_many_rows` with
 * `sheet` and `maxRows`). The import calls it for each sheet it reads as content.
 *
 * @throws ImportError `invalid_import`
 */
export function requireRowLimit(sheet: ImportSheet): void {
  if (!sheet.overLimit) return;
  throw invalidImport(
    "too_many_rows",
    `Sheet ${JSON.stringify(sheet.name)} has more than ${IMPORT_LIMITS.maxRows} data rows`,
    { sheet: sheet.name, maxRows: IMPORT_LIMITS.maxRows },
  );
}

/** Refuses a file whose sheets have no non-blank cell. */
export function requireContent(sheets: readonly ImportSheet[]): void {
  if (!sheets.some((sheet) => sheet.rows.length > 0)) {
    throw invalidImport("empty", "The file has no filled cell");
  }
}
