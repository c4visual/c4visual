import { compoundFileStream } from "./cfb";
import { invalidImport } from "./errors";
import {
  CellBudget,
  type ImportSheet,
  requireCellLength,
  SheetRows,
  type WorkbookSheets,
} from "./sheets";
import { damaged, normalizeLineBreaks } from "./zip-xml";

// An `.xls` workbook (Excel 97-2003, BIFF8 in the compound file stream `Workbook`, [MS-XLS]) read
// into sheets of cell texts, the same as its `.xlsx` version: the workbook globals give the
// sheets (BoundSheet8) and the shared strings (SST), each worksheet substream its cells. Formats,
// fonts, comments, drawings and the formulas' expressions are not read; a formula gives its cached
// value. Excel 5.0/95 (BIFF5, the stream `Book`) and older files are `unsupported_format`.

const RECORD = {
  formula: 0x0006,
  eof: 0x000a,
  date1904: 0x0022,
  filePass: 0x002f,
  continue: 0x003c,
  boundSheet: 0x0085,
  mulRk: 0x00bd,
  rString: 0x00d6,
  sst: 0x00fc,
  labelSst: 0x00fd,
  number: 0x0203,
  label: 0x0204,
  boolErr: 0x0205,
  string: 0x0207,
  rk: 0x027e,
  bof: 0x0809,
} as const;

const BIFF8 = 0x0600;
const GLOBALS = 0x0005;
const WORKSHEET = 0x0010;

/** BErr: the error values of a cell or a formula result, as Excel shows them. */
const ERRORS: Readonly<Record<number, string>> = {
  0: "#NULL!",
  7: "#DIV/0!",
  15: "#VALUE!",
  23: "#REF!",
  29: "#NAME?",
  36: "#NUM!",
  42: "#N/A",
  43: "#GETTING_DATA",
};

const latin1 = new TextDecoder("latin1");
const utf16 = new TextDecoder("utf-16le");

interface BiffRecord {
  readonly type: number;
  readonly data: Uint8Array;
  /** The offset of the record after it. */
  readonly next: number;
}

function view(data: Uint8Array): DataView {
  return new DataView(data.buffer, data.byteOffset, data.byteLength);
}

/** The record at `offset`, `undefined` at the end of the stream. */
function recordAt(stream: Uint8Array, offset: number): BiffRecord | undefined {
  if (offset + 4 > stream.byteLength) return undefined;
  const header = view(stream.subarray(offset, offset + 4));
  const type = header.getUint16(0, true);
  const length = header.getUint16(2, true);
  const start = offset + 4;
  if (start + length > stream.byteLength) throw damaged("A record of the .xls workbook is cut off");
  return { type, data: stream.subarray(start, start + length), next: start + length };
}

/** The data of the record at `record` and of the Continue records after it. */
function continued(stream: Uint8Array, record: BiffRecord): Uint8Array[] {
  const segments = [record.data];
  for (let next = recordAt(stream, record.next); next?.type === RECORD.continue; ) {
    segments.push(next.data);
    next = recordAt(stream, next.next);
  }
  return segments;
}

/**
 * Reads a record's data split by Continue records: plain numbers run on into the next segment, and
 * a string's characters that run on start the segment with a new flags byte ([MS-XLS] 2.2.2,
 * "Continue records").
 */
class SegmentReader {
  private readonly segments: readonly Uint8Array[];
  private index = 0;
  private offset = 0;

  constructor(segments: readonly Uint8Array[], offset = 0) {
    this.segments = segments;
    this.offset = offset;
  }

  private current(): Uint8Array {
    for (;;) {
      const segment = this.segments[this.index];
      if (segment === undefined) throw damaged("A string of the .xls workbook is cut off");
      if (this.offset < segment.byteLength) return segment;
      this.index++;
      this.offset = 0;
    }
  }

  u8(): number {
    const segment = this.current();
    return segment[this.offset++] ?? 0;
  }

  u16(): number {
    return this.u8() | (this.u8() << 8);
  }

  u32(): number {
    return (this.u16() | (this.u16() << 16)) >>> 0;
  }

  skip(bytes: number): void {
    let left = bytes;
    while (left > 0) {
      const segment = this.current();
      const step = Math.min(left, segment.byteLength - this.offset);
      this.offset += step;
      left -= step;
    }
  }

  /** `count` characters, 1 byte each (`highByte` false) or UTF-16LE, across segments. */
  chars(count: number, highByte: boolean): string {
    let text = "";
    let left = count;
    let wide = highByte;
    while (left > 0) {
      let segment = this.segments[this.index];
      if (segment === undefined || this.offset >= segment.byteLength) {
        // The characters run on into the next Continue record, which starts with a flags byte.
        this.index++;
        this.offset = 0;
        segment = this.segments[this.index];
        if (segment === undefined || segment.byteLength === 0) {
          throw damaged("A string of the .xls workbook is cut off");
        }
        wide = ((segment[this.offset++] ?? 0) & 0x01) === 1;
      }
      const width = wide ? 2 : 1;
      const fit = Math.min(left, Math.floor((segment.byteLength - this.offset) / width));
      if (fit === 0) throw damaged("A string of the .xls workbook is cut off");
      const bytes = segment.subarray(this.offset, this.offset + fit * width);
      text += wide ? utf16.decode(bytes) : latin1.decode(bytes);
      this.offset += fit * width;
      left -= fit;
    }
    return text;
  }

  /**
   * An XLUnicodeRichExtendedString (the SST's strings) or, with `lengthBytes` 1, a
   * ShortXLUnicodeString: the characters, rich-text runs and phonetic data skipped.
   */
  string(lengthBytes: 1 | 2 = 2): string {
    const count = lengthBytes === 1 ? this.u8() : this.u16();
    const flags = this.u8();
    const runs = flags & 0x08 ? this.u16() : 0;
    const extended = flags & 0x04 ? this.u32() : 0;
    const text = this.chars(count, (flags & 0x01) === 1);
    this.skip(4 * runs + extended);
    return normalizeLineBreaks(text);
  }
}

/** An RK number ([MS-XLS] 2.5.217): a 30-bit integer or the high bits of a double, maybe ÷ 100. */
function rkValue(rk: number): number {
  let value: number;
  if (rk & 0x02) {
    value = (rk | 0) >> 2;
  } else {
    const bytes = new DataView(new ArrayBuffer(8));
    bytes.setUint32(4, rk & 0xfffffffc, true);
    value = bytes.getFloat64(0, true);
  }
  return rk & 0x01 ? value / 100 : value;
}

interface SheetEntry {
  readonly name: string;
  readonly offset: number;
}

interface Globals {
  readonly sheets: readonly SheetEntry[];
  readonly hiddenSheets: readonly string[];
  readonly sharedStrings: readonly string[];
  readonly date1904?: true;
  /** Where the globals substream ends: the sheets' substreams follow it. */
  readonly end: number;
  /**
   * Each sheet's substream start (any kind, hidden too) → the next sheet's start after it, where
   * its substream must end (the last one's: none, the stream's end).
   */
  readonly nextStart: ReadonlyMap<number, number | undefined>;
}

/** The workbook globals substream: the worksheets (chart and macro sheets left out) and the SST. */
function readGlobals(stream: Uint8Array): Globals {
  const bof = recordAt(stream, 0);
  if (bof === undefined || bof.type !== RECORD.bof || bof.data.byteLength < 4) {
    throw invalidImport(
      "unsupported_format",
      "Excel 5.0/95 and older workbooks (.xls) are not supported",
    );
  }
  const header = view(bof.data);
  if (header.getUint16(0, true) !== BIFF8 || header.getUint16(2, true) !== GLOBALS) {
    throw invalidImport(
      "unsupported_format",
      "Excel 5.0/95 and older workbooks (.xls) are not supported",
    );
  }
  const sheets: SheetEntry[] = [];
  const hiddenSheets: string[] = [];
  const offsets = new Set<number>();
  const starts = new Set<number>();
  let sharedStrings: string[] = [];
  let date1904: true | undefined;
  let end = bof.next;
  let ended = false;
  for (let record = recordAt(stream, bof.next); record !== undefined; ) {
    end = record.next;
    switch (record.type) {
      case RECORD.date1904: {
        if (record.data.byteLength !== 2)
          throw damaged("The .xls date system record has the wrong size");
        const mode = view(record.data).getUint16(0, true);
        if (mode > 1) throw damaged("The .xls date system is unknown");
        date1904 = mode === 1 ? true : undefined;
        break;
      }
      case RECORD.filePass:
        throw invalidImport("encrypted", "The workbook is encrypted with a password");
      case RECORD.boundSheet: {
        if (record.data.byteLength < 8) throw damaged("A sheet entry of the .xls file is cut off");
        const data = view(record.data);
        const offset = data.getUint32(0, true);
        const hidden = (data.getUint8(4) & 0x03) !== 0;
        const kind = data.getUint8(5);
        const name = new SegmentReader([record.data], 6).string(1);
        starts.add(offset);
        if (kind !== 0) break;
        // Excel never writes two sheets of one substream; each would read it again.
        if (offsets.has(offset)) throw damaged("Two sheets of the .xls file share a substream");
        offsets.add(offset);
        if (hidden) hiddenSheets.push(name);
        else sheets.push({ name, offset });
        break;
      }
      case RECORD.sst:
        sharedStrings = readSharedStrings(continued(stream, record));
        break;
      default:
        break;
    }
    ended = record.type === RECORD.eof;
    if (ended) break;
    record = recordAt(stream, record.next);
  }
  if (!ended) throw damaged("The globals of the .xls workbook are cut off");
  return {
    sheets,
    hiddenSheets,
    sharedStrings,
    date1904,
    end,
    nextStart: nextStarts(starts),
  };
}

/** Each start → the next larger start (the largest: `undefined`), sorted once. */
function nextStarts(starts: ReadonlySet<number>): Map<number, number | undefined> {
  const sorted = [...starts].sort((a, b) => a - b);
  return new Map(sorted.map((start, index) => [start, sorted[index + 1]]));
}

/** The SST: its unique strings, in order. The count is bounded by the bytes that hold them. */
function readSharedStrings(segments: readonly Uint8Array[]): string[] {
  const reader = new SegmentReader(segments, 8);
  const first = segments[0];
  if (first === undefined || first.byteLength < 8)
    throw damaged("The .xls string table is cut off");
  const unique = view(first).getUint32(4, true);
  const bytes = segments.reduce((sum, segment) => sum + segment.byteLength, 0);
  // Each string takes at least 3 bytes, so a lying count stops at the data's end.
  const count = Math.min(unique, Math.floor(bytes / 3));
  const strings: string[] = [];
  for (let i = 0; i < count; i++) strings.push(reader.string());
  return strings;
}

/** A cell's text from a NUMBER, RK or cached formula number: the shortest form, as in `.xlsx`. */
function numberText(value: number): string {
  return String(value);
}

/** BIFF8's columns per sheet (A–IV). */
const BIFF8_COLUMNS = 256;

/**
 * One worksheet substream: its cell records by row and column, the rows in order (blank rows
 * dropped, as in `.xlsx`). Cells of embedded substreams (a chart's BOF … EOF) are not read.
 * The substream lies after the globals (`globals.end`) and ends before the next sheet's starts
 * (`globals.nextStart`), else the sheets overlap and the file is `unsupported_format`: each byte of
 * the stream is read for one sheet at most.
 */
function readWorksheet(
  stream: Uint8Array,
  sheet: SheetEntry,
  globals: Globals,
  budget: CellBudget,
): ImportSheet {
  const { sharedStrings } = globals;
  const limit = globals.nextStart.get(sheet.offset) ?? stream.byteLength;
  const overlap = () => damaged("The sheets of the .xls file overlap");
  if (sheet.offset < globals.end) throw overlap();
  const bof = recordAt(stream, sheet.offset);
  if (bof === undefined || bof.type !== RECORD.bof || bof.data.byteLength < 4) {
    throw damaged(`Sheet ${JSON.stringify(sheet.name)} of the .xls file is missing`);
  }
  if (view(bof.data).getUint16(2, true) !== WORKSHEET) {
    throw damaged(`Sheet ${JSON.stringify(sheet.name)} of the .xls file is no worksheet`);
  }
  // The filled cells only, as they come: the rows are padded once `SheetRows` keeps them.
  const byRow = new Map<number, SparseRow>();
  /** Sets a cell's text; `numeric` for a number's value (`ImportRow.numeric`). */
  const set = (row: number, column: number, text: string, numeric = false): void => {
    // BIFF8 sheets end at column IV (256 columns); a cell beyond it is damage, never padding.
    if (column >= BIFF8_COLUMNS) {
      throw damaged(`A cell of sheet ${JSON.stringify(sheet.name)} lies beyond column IV`);
    }
    if (text === "") return;
    // A BIFF8 string counts its characters in 16 bits: up to twice a cell's limit.
    requireCellLength(text, "xls");
    let entry = byRow.get(row);
    if (entry === undefined) {
      entry = { columns: [], texts: [], numeric: [] };
      byRow.set(row, entry);
    }
    entry.columns.push(column);
    entry.texts.push(text);
    entry.numeric.push(numeric);
  };
  const cellOf = (data: Uint8Array, size: number): DataView => {
    if (data.byteLength < size) {
      throw damaged(`A cell of sheet ${JSON.stringify(sheet.name)} of the .xls file is cut off`);
    }
    return view(data);
  };

  let depth = 1;
  /** A formula with a string result: its text is the next String record. */
  let pending: { row: number; column: number } | undefined;
  if (bof.next > limit) throw overlap();
  let ended = false;
  for (let record = recordAt(stream, bof.next); record !== undefined; ) {
    const { type, data } = record;
    if (record.next > limit) throw overlap();
    if (type === RECORD.bof) depth++;
    else if (type === RECORD.eof && --depth === 0) {
      ended = true;
      break;
    }
    if (depth === 1) {
      switch (type) {
        case RECORD.labelSst: {
          const cell = cellOf(data, 10);
          const index = cell.getUint32(6, true);
          const text = sharedStrings[index];
          if (text === undefined) {
            throw damaged(`Sheet ${JSON.stringify(sheet.name)} refers to a missing shared string`);
          }
          set(cell.getUint16(0, true), cell.getUint16(2, true), text);
          break;
        }
        case RECORD.label:
        case RECORD.rString: {
          const cell = cellOf(data, 9);
          const text = new SegmentReader(continued(stream, record), 6).string();
          set(cell.getUint16(0, true), cell.getUint16(2, true), text);
          break;
        }
        case RECORD.number: {
          const cell = cellOf(data, 14);
          set(
            cell.getUint16(0, true),
            cell.getUint16(2, true),
            numberText(cell.getFloat64(6, true)),
            true,
          );
          break;
        }
        case RECORD.rk: {
          const cell = cellOf(data, 10);
          const text = numberText(rkValue(cell.getUint32(6, true)));
          set(cell.getUint16(0, true), cell.getUint16(2, true), text, true);
          break;
        }
        case RECORD.mulRk: {
          const cell = cellOf(data, 6);
          const row = cell.getUint16(0, true);
          const first = cell.getUint16(2, true);
          const count = Math.floor((data.byteLength - 6) / 6);
          for (let i = 0; i < count; i++) {
            set(row, first + i, numberText(rkValue(cell.getUint32(4 + 6 * i + 2, true))), true);
          }
          break;
        }
        case RECORD.boolErr: {
          const cell = cellOf(data, 8);
          const value = cell.getUint8(6);
          const text =
            cell.getUint8(7) === 1 ? (ERRORS[value] ?? "#N/A") : value === 0 ? "FALSE" : "TRUE";
          set(cell.getUint16(0, true), cell.getUint16(2, true), text);
          break;
        }
        case RECORD.formula: {
          const cell = cellOf(data, 14);
          const row = cell.getUint16(0, true);
          const column = cell.getUint16(2, true);
          pending = undefined;
          if (cell.getUint16(12, true) !== 0xffff) {
            set(row, column, numberText(cell.getFloat64(6, true)), true);
            break;
          }
          const kind = cell.getUint8(6);
          const value = cell.getUint8(8);
          if (kind === 0) pending = { row, column };
          else if (kind === 1) set(row, column, value === 0 ? "FALSE" : "TRUE");
          else if (kind === 2) set(row, column, ERRORS[value] ?? "#N/A");
          break;
        }
        case RECORD.string: {
          if (pending === undefined) break;
          const text = new SegmentReader(continued(stream, record)).string();
          set(pending.row, pending.column, text);
          pending = undefined;
          break;
        }
        default:
          break;
      }
    }
    record = recordAt(stream, record.next);
  }

  if (!ended) {
    throw damaged(`Sheet ${JSON.stringify(sheet.name)} of the .xls file is cut off`);
  }

  const rows = new SheetRows(sheet.name, budget);
  for (const [row, sparse] of [...byRow].sort(([a], [b]) => a - b)) {
    if (rows.full) break;
    const { cells, numeric } = padded(sparse);
    rows.add(row + 1, cells, numeric);
  }
  return rows.sheet();
}

/** A row's cells in the order of their records: a later one of the same column replaces it. */
interface SparseRow {
  readonly columns: number[];
  readonly texts: string[];
  readonly numeric: boolean[];
}

/** The row from column A on, empty cells filled in, and its number cells. */
function padded(row: SparseRow): { cells: string[]; numeric: Set<number> } {
  const width = row.columns.reduce((most, column) => Math.max(most, column + 1), 0);
  const cells = new Array<string>(width).fill("");
  const numeric = new Set<number>();
  for (const [index, column] of row.columns.entries()) {
    cells[column] = row.texts[index] ?? "";
    if (row.numeric[index]) numeric.add(column);
    else numeric.delete(column);
  }
  return { cells, numeric };
}

/**
 * Reads an `.xls` workbook (Excel 97-2003, BIFF8) into its visible worksheets, in tab order, and
 * the names of its hidden ones (not read), the same sheets and cell texts as the workbook saved as
 * `.xlsx`. Cell texts: shared and inline strings, numbers (NUMBER, RK, MULRK) in their
 * shortest form, booleans `TRUE` or `FALSE`, errors as Excel shows them (`#DIV/0!`) and cached
 * formula values; dates stay numbers, since formats are not read. The stream is never larger than
 * the file, which is within `maxBytes`. A stream shorter than its directory entry says, and globals
 * or a worksheet without their EOF record, are damage, never a shorter sheet. A password-protected workbook (FilePass) is `encrypted`;
 * BIFF5 and older, and a damaged file, are `unsupported_format`, as is a workbook that keeps more
 * than `IMPORT_LIMITS.maxCells` cells (`budget`); a sheet with more than `IMPORT_LIMITS.maxRows`
 * data rows is not refused here but marked `overLimit`.
 *
 * @throws ImportError `invalid_import`
 */
export function readXls(data: Uint8Array, budget: CellBudget = new CellBudget()): WorkbookSheets {
  const stream = compoundFileStream(data, "Workbook");
  if (stream === undefined) {
    throw invalidImport(
      "unsupported_format",
      compoundFileStream(data, "Book") === undefined
        ? "The compound file holds no Excel workbook"
        : "Excel 5.0/95 workbooks (.xls) are not supported",
    );
  }
  const globals = readGlobals(stream);
  return {
    sheets: globals.sheets.map((sheet) => readWorksheet(stream, sheet, globals, budget)),
    hiddenSheets: globals.hiddenSheets,
    ...(globals.date1904 ? { date1904: true } : {}),
  };
}
