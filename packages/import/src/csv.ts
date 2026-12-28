import { isUtf8 } from "node:buffer";
import { IMPORT_LIMITS } from "@c4visual/api-contract";
import { invalidImport } from "./errors";
import {
  CellBudget,
  type CsvDetection,
  type ImportSheet,
  requireRowLimit,
  type SheetSink,
} from "./sheets";

type Delimiter = CsvDetection["delimiter"];
type Encoding = CsvDetection["encoding"];

/** Delimiters in the order a tie in the header row is decided (German Excel writes `;`). */
const DELIMITERS: readonly Delimiter[] = [";", "\t", ","];

/** The text of a CSV file and how it was decoded. */
export interface CsvText {
  readonly text: string;
  readonly encoding: Encoding;
}

function decoder(encoding: Encoding) {
  // fatal: a byte sequence that is not valid in the encoding throws instead of becoming U+FFFD.
  return new TextDecoder(encoding, { fatal: true, ignoreBOM: true });
}

/**
 * Decodes a CSV file: UTF-16 when it starts with a UTF-16 BOM (Excel's "Unicode-Text"), else UTF-8
 * with a BOM dropped, and Windows-1252 when a file without a BOM is not valid UTF-8 (German Excel's
 * "CSV (Trennzeichen-getrennt)" writes the Windows code page). A file whose BOM declares UTF-8 or
 * UTF-16 and that is not valid in it is `unsupported_format`, never read another way. A NUL byte outside UTF-16 means a binary
 * file: `unsupported_format`.
 *
 * @throws ImportError `invalid_import`
 */
export function decodeCsv(data: Uint8Array): CsvText {
  let text = "";
  const encoding = decodeInPieces(data, Number.POSITIVE_INFINITY, (piece) => {
    text += piece;
  });
  return { text, encoding };
}

/** {@link decodeCsv}, handing out the text of `bytes` bytes at a time, so that it never stands in memory as a whole. */
export function decodeInPieces(
  data: Uint8Array,
  bytes: number,
  piece: (text: string) => void,
): Encoding {
  const [b0, b1, b2] = data;
  let encoding: Encoding;
  let rest: Uint8Array;
  if ((b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)) {
    encoding = b0 === 0xff ? "utf-16le" : "utf-16be";
    rest = data.subarray(2);
  } else {
    const declared = b0 === 0xef && b1 === 0xbb && b2 === 0xbf;
    rest = declared ? data.subarray(3) : data;
    if (rest.includes(0)) {
      throw invalidImport("unsupported_format", "The file is not a text file");
    }
    if (isUtf8(rest)) encoding = "utf-8";
    // Every byte has a Windows-1252 meaning in the WHATWG decoder, so this one never throws.
    else if (!declared) encoding = "windows-1252";
    else throw invalidImport("unsupported_format", "The file is not valid UTF-8 text");
  }
  const decoding = decoder(encoding);
  for (let at = 0; ; at += bytes) {
    const isLast = at + bytes >= rest.byteLength;
    let text: string;
    try {
      text = decoding.decode(rest.subarray(at, isLast ? undefined : at + bytes), {
        stream: !isLast,
      });
    } catch {
      throw invalidImport("unsupported_format", "The file is not valid UTF-16 text");
    }
    piece(text);
    if (isLast) return encoding;
  }
}

function isLineBreak(ch: string): boolean {
  return ch === "\n" || ch === "\r";
}

/**
 * The delimiter of the header row (the first non-blank record): the one of `;`, tab and `,` it
 * holds most often outside quotes; on a tie the first of that order, `;` when it has none.
 */
export function detectDelimiter(text: string): Delimiter {
  const counts = new Map<string, number>(DELIMITERS.map((delimiter) => [delimiter, 0]));
  let quoted = false;
  let content = false;
  for (const ch of text) {
    if (quoted) {
      // A doubled quote closes and opens again: the state ends up the same.
      if (ch === '"') quoted = false;
      continue;
    }
    if (ch === '"') {
      quoted = true;
      content = true;
    } else if (isLineBreak(ch)) {
      if (content) break;
      for (const delimiter of DELIMITERS) counts.set(delimiter, 0);
    } else if (counts.has(ch)) {
      counts.set(ch, (counts.get(ch) ?? 0) + 1);
    } else if (ch.trim() !== "") {
      content = true;
    }
  }
  let best: Delimiter = ";";
  let most = 0;
  for (const delimiter of DELIMITERS) {
    const count = counts.get(delimiter) ?? 0;
    if (count > most) {
      best = delimiter;
      most = count;
    }
  }
  return best;
}

/**
 * Parses CSV text (RFC 4180) into the rows of one sheet: fields separated by `delimiter`, records
 * by CRLF, LF or CR; a field in double quotes may hold delimiters, line breaks (CRLF kept as LF, as
 * a workbook stores it) and doubled quotes. Leniently, as Excel reads it, text after a closing quote
 * belongs to the field and a quote inside an unquoted field is a plain character. A quote that is
 * never closed is `unsupported_format`; after `IMPORT_LIMITS.maxRows` data rows the sheet keeps
 * no further row and is `overLimit`; more than `IMPORT_LIMITS.maxCells` kept cells are
 * `unsupported_format` (`budget`, as for a workbook).
 *
 * @throws ImportError `invalid_import`
 */
export function parseCsv(
  text: string,
  delimiter: Delimiter,
  name: string,
  budget: CellBudget = new CellBudget(),
): ImportSheet {
  const rows = budget.sheet(name);
  const records = new CsvRecords(delimiter, rows);
  records.push(text, true);
  return rows.sheet();
}

/** The records of a CSV text that comes in pieces; a record may lie across several of them. */
export class CsvRecords {
  private readonly delimiter: Delimiter;
  private readonly rows: SheetSink;
  private record = 1;
  /** The beginning of a record whose end has not come yet. */
  private rest = "";

  constructor(delimiter: Delimiter, rows: SheetSink) {
    this.delimiter = delimiter;
    this.rows = rows;
  }

  /** Characters of the record that is not complete yet. */
  get open(): number {
    return this.rest.length;
  }

  push(piece: string, isLast: boolean): void {
    const text = this.rest === "" ? piece : this.rest + piece;
    let at = 0;
    while (at < text.length) {
      const found = csvRecord(text, at, this.delimiter);
      // It ends at the end of the text: more may follow, also the LF of a CRLF or the second of two quotes.
      if (!isLast && (found === undefined || found.next >= text.length)) break;
      if (found === undefined) {
        throw invalidImport(
          "unsupported_format",
          `Record ${this.record} of the CSV file has a quote that is never closed`,
        );
      }
      this.rows.add(this.record, found.cells);
      this.record++;
      at = found.next;
    }
    this.rest = text.slice(at);
  }
}

/** The record that starts at `i` and where the next one does; `undefined` when a quote is never closed. */
function csvRecord(
  text: string,
  start: number,
  delimiter: Delimiter,
): { readonly cells: string[]; readonly next: number } | undefined {
  const length = text.length;
  const cells: string[] = [];
  let i = start;
  while (i < length) {
    let field = "";
    if (text[i] === '"') {
      i++;
      for (;;) {
        const quote = text.indexOf('"', i);
        if (quote < 0) return undefined;
        field += text.slice(i, quote).replaceAll("\r\n", "\n");
        if (text[quote + 1] === '"') {
          field += '"';
          i = quote + 2;
        } else {
          i = quote + 1;
          break;
        }
      }
    }
    let end = i;
    while (end < length && text[end] !== delimiter && !isLineBreak(text.charAt(end))) end++;
    field += text.slice(i, end);
    cells.push(field);
    i = end;
    if (i < length && text[i] === delimiter) {
      i++;
      // A delimiter at the very end still opens one more (empty) field of this record.
      if (i === length) cells.push("");
      continue;
    }
    // A line break or the end of the text ends the record.
    return { cells, next: i + (text[i] === "\r" && text[i + 1] === "\n" ? 2 : 1) };
  }
  return { cells, next: length };
}

/**
 * The sheet name of a CSV file: its file name without folders and extension, cut to
 * `IMPORT_LIMITS.sheetName` characters (the file has one sheet, so a cut name still names it).
 */
export function csvSheetName(fileName: string): string {
  const base = fileName.slice(Math.max(fileName.lastIndexOf("/"), fileName.lastIndexOf("\\")) + 1);
  const dot = base.lastIndexOf(".");
  return (dot > 0 ? base.slice(0, dot) : base).slice(0, IMPORT_LIMITS.sheetName);
}

/**
 * Reads a CSV file into its one sheet: decoded by `decodeCsv`, the delimiter detected from the
 * header row (`detectDelimiter`). The one sheet is always content, so more than
 * `IMPORT_LIMITS.maxRows` data rows are `too_many_rows` (`requireRowLimit`).
 *
 * @throws ImportError `invalid_import`
 */
export function readCsv(
  data: Uint8Array,
  fileName: string,
  budget: CellBudget = new CellBudget(),
): { readonly sheet: ImportSheet } & CsvDetection {
  const { text, encoding } = decodeCsv(data);
  const delimiter = detectDelimiter(text);
  const sheet = parseCsv(text, delimiter, csvSheetName(fileName), budget);
  requireRowLimit(sheet);
  return { sheet, delimiter, encoding };
}
