import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { isCompoundFile, isEncryptedPackage } from "./cfb";
import { readCsv } from "./csv";
import { type ImportReadLimits, invalidImport, tooLarge } from "./errors";
import { isOpenDocumentSpreadsheet, readOds } from "./ods";
import {
  CellBudget,
  type ImportWorkbook,
  requireContent,
  type SheetSink,
  type WorkbookFormat,
  type WorkbookSheets,
} from "./sheets";
import { readXls } from "./xls";
import { readXlsx } from "./xlsx";
import { ZipPackage } from "./zip-xml";

/** An uploaded spreadsheet: its file name (for the CSV extension and sheet name) and bytes. */
export interface ImportFile {
  readonly name: string;
  readonly data: Uint8Array;
}

/** File name extensions read as CSV text (Excel saves tab-separated text as `.txt`). */
const CSV_EXTENSIONS = [".csv", ".tsv", ".txt"];

function isZip(data: Uint8Array): boolean {
  // A local file header, or the end record of an empty archive.
  return data[0] === 0x50 && data[1] === 0x4b && (data[2] === 0x03 || data[2] === 0x05);
}

/**
 * Reads an imported spreadsheet into plain sheets of cell texts, by its content
 * first: a zip is an `.ods` spreadsheet when its `mimetype` says so (`readOds`), else an `.xlsx`
 * workbook (`readXlsx`); an OLE2 compound file an encrypted `.xlsx` (`encrypted`) or an `.xls`
 * workbook (`readXls`); any other file a CSV text when its name ends in `.csv`, `.tsv` or
 * `.txt` (`readCsv`), else `unsupported_format`.
 *
 * Refuses a file over `maxBytes` (`C4V_UPLOAD_MAX_MB`) and a workbook whose needed parts declare
 * more than `maxBytes` uncompressed with 413 `payload_too_large` (`PayloadTooLargeDetails`, as for
 * uploads), a CSV file with more than `IMPORT_LIMITS.maxRows` data rows with `too_many_rows`, and
 * a file without a filled cell in a visible sheet with `empty` (422 `invalid_import`,
 * `InvalidImportDetails`). One `CellBudget` covers the whole file: a file whose kept rows hold
 * more than `IMPORT_LIMITS.maxCells` cells is `unsupported_format` before its rows fill the
 * memory (the declared bytes do not bound the cells a workbook expands to), and so is one whose
 * kept cells hold more than `IMPORT_LIMITS.maxCharacters` characters (or `maxBytes`, when that is
 * more: cells may share one text), a workbook with a cell over `IMPORT_LIMITS.cellCharacters` or
 * a sheet name over `IMPORT_LIMITS.sheetName`, before any row is read. A workbook sheet over
 * the row limit is only marked `overLimit`: the
 * import refuses it with `requireRowLimit` when it reads that sheet as content (ADR-0032), and it
 * lists `hiddenSheets` as ignored.
 *
 * @throws ImportError `invalid_import`, `payload_too_large`
 */
export function readImportFile(file: ImportFile, limits: ImportReadLimits): ImportWorkbook {
  const { data, name } = file;
  requireSize(data, limits);
  // At least the file's own bytes: a text that is in them (a CSV, an inline string) never passes.
  const budget = new CellBudget(Math.max(IMPORT_LIMITS.maxCharacters, limits.maxBytes));
  let workbook: ImportWorkbook | undefined = readWorkbook(data, limits, budget);
  if (workbook === undefined) {
    if (!CSV_EXTENSIONS.some((extension) => name.toLowerCase().endsWith(extension))) {
      throw invalidImport(
        "unsupported_format",
        "The file is neither a workbook (.xlsx, .xls, .ods) nor CSV text",
      );
    }
    const { sheet, delimiter, encoding } = readCsv(data, name, budget);
    workbook = { format: "csv", sheets: [sheet], delimiter, encoding };
  }
  requireContent(workbook.sheets);
  return workbook;
}

function requireSize(data: Uint8Array, limits: ImportReadLimits): void {
  if (data.byteLength > limits.maxBytes) throw tooLarge(limits);
  if (data.byteLength === 0) throw invalidImport("empty", "The file is empty");
}

/** A workbook of any format, told by its content; `undefined`: it is none. */
function readWorkbook(
  data: Uint8Array | ZipPackage,
  limits: ImportReadLimits,
  budget: CellBudget,
): (WorkbookSheets & { readonly format: WorkbookFormat }) | undefined {
  if (data instanceof ZipPackage || isZip(data)) {
    const pkg = data instanceof ZipPackage ? data : new ZipPackage(data, limits);
    return isOpenDocumentSpreadsheet(pkg)
      ? { format: "ods", ...readOds(pkg, limits, budget) }
      : { format: "xlsx", ...readXlsx(pkg, limits, budget) };
  }
  if (!isCompoundFile(data)) return undefined;
  if (isEncryptedPackage(data)) {
    throw invalidImport("encrypted", "The workbook is encrypted with a password");
  }
  return { format: "xls", ...readXls(data, budget) };
}

/**
 * A workbook far larger than an import, whose rows nobody keeps: each goes to the sink that `open` gives for its sheet. It may be read several
 * times. Without the limits of an import on rows, cells and characters, so only for a process with
 * limits of its own on memory and time. Rows of a CSV text of any length: `CsvRecords`.
 */
export class RowFile {
  private readonly data: Uint8Array | ZipPackage;
  private readonly limits: ImportReadLimits;

  /** @throws ImportError `invalid_import`, `payload_too_large` */
  constructor(data: Uint8Array, limits: ImportReadLimits) {
    requireSize(data, limits);
    this.limits = limits;
    this.data = isZip(data) ? new ZipPackage(data, limits) : data;
  }

  get isOpenDocument(): boolean {
    return this.data instanceof ZipPackage && isOpenDocumentSpreadsheet(this.data);
  }

  /** Whether a file that begins like this is a workbook. */
  static isWorkbook(start: Uint8Array): boolean {
    return isZip(start) || isCompoundFile(start);
  }

  /** @throws ImportError `invalid_import`, `payload_too_large` */
  read(open: OpenSheet): { readonly hiddenSheets: readonly string[] } {
    const workbook = readWorkbook(this.data, this.limits, new HandedOn(open));
    if (workbook === undefined) {
      throw invalidImport("unsupported_format", "The file is no workbook (.xlsx, .xls, .ods)");
    }
    return { hiddenSheets: workbook.hiddenSheets };
  }
}

type OpenSheet = (sheet: string) => Omit<SheetSink, "sheet">;

/** No budget: the rows of each sheet go to whoever asked for them. */
class HandedOn extends CellBudget {
  override readonly keepsRows = false;
  private readonly open: OpenSheet;

  constructor(open: OpenSheet) {
    super();
    this.open = open;
  }

  override sheet(name: string): SheetSink {
    const sink = this.open(name);
    return {
      add: (number, cells, numeric) => sink.add(number, cells, numeric),
      get full() {
        return sink.full;
      },
      sheet: () => ({ name, rows: [], overLimit: false }),
    };
  }
}
