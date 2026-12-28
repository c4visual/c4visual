import {
  type DICTIONARY_UNREAD_CODES,
  type DictionaryBatch,
  type DictionaryColumn,
  type DictionaryProblem,
  type DictionaryTable,
  type DictionaryUnread,
  DICTIONARY_LIMITS as LIMITS,
} from "@c4visual/api-contract";
import {
  booleanValue,
  CsvRecords,
  columnOf,
  detectDelimiter,
  ImportError,
  RowFile,
} from "@c4visual/import";
import { cleanForeignText } from "@c4visual/markdown";
import { NoText, PackedText } from "./packed-text";
import type { FileInput } from "./readers";

/** The cells of a row that are kept; every other column is ignored. */
const KEPT = {
  database: true,
  schema: true,
  table: true,
  column: true,
  datatype: true,
  key: true,
  description: true,
} as const;

type Kept = keyof typeof KEPT;
type UnreadCode = (typeof DICTIONARY_UNREAD_CODES)[number];

const NAMES = ["database", "schema", "table", "column"] as const satisfies readonly Kept[];

/** Bytes of tables in one part: the program holds each part in its own memory. */
const PART_BYTES = 1024 * 1024;
/** Bytes of one table, which is never torn apart and has to fit into a batch with some room. */
const TABLE_BYTES = 3 * 1024 * 1024;

/** Bytes of a CSV text, unpacked: 3,000,000 columns take about 300 MB. */
const TEXT_BYTES = 512 * 1024 * 1024;
/** Bytes of the parts of a workbook, unpacked. */
const WORKBOOK_BYTES = 512 * 1024 * 1024;
/** Columns a workbook may have. It has to stand in memory unpacked: a plain one of 300,000 takes 592 of the 614 MB one file may use, and real ones carry more. */
const WORKBOOK_COLUMNS = 200_000;
/** An `.ods` is one text of XML, not a text for each sheet that could be read in pieces: one of 100,000 columns takes about 630 MB. */
const OPEN_DOCUMENT_COLUMNS = 50_000;
/** Characters of a CSV text that a record may begin with: a quote that is never closed must not collect the rest of the file. */
const RECORD_CHARACTERS = 1024 * 1024;

/**
 * The tables of a list of columns: a file with the headers of the `tables` sheet of the import or of a database's catalog. Foreign text
 * throughout: what comes out is cleaned, but still to be checked.
 *
 * The rows of one table may stand anywhere, and millions of them do not fit into memory. So the list is read twice: first the rows of each
 * table are counted, then each table is handed out with its last row. Lists come sorted by table, so few are ever open.
 */
export async function readDictionary(
  file: Pick<FileInput, "bytes" | "chunks">,
  out: (part: DictionaryBatch) => Promise<void>,
): Promise<void> {
  try {
    const list = await listOf(file);
    const rows = new Map<string, number>();
    let hasHeaders = false;
    let count = 0;
    await list.read(
      () =>
        sheetSink({
          header(places) {
            hasHeaders ||= places !== null;
          },
          row(texts) {
            if (++count > list.most) throw new NoText("too-large");
            const key = keyOf(texts);
            if (key !== null) rows.set(key, (rows.get(key) ?? 0) + 1);
          },
        }),
      async () => {},
    );
    const parts: DictionaryBatch[] = [];
    const tables = new Tables(rows, parts);
    // Nothing piles up: a part is gone before the next piece of the file is looked at.
    const hand = async () => {
      for (const part of parts.splice(0)) await out(part);
    };
    const hiddenSheets = await list.read((sheet) => sheetSink(tables.sheet(sheet)), hand);
    for (const sheet of hiddenSheets) tables.ignoreSheet(sheet);
    if (tables.isEmpty) parts.push({ problem: hasHeaders ? "empty" : "headers" });
    else tables.end();
    await hand();
  } catch (error) {
    if (error instanceof NoText) await out({ problem: error.reason });
    else if (error instanceof ImportError) await out({ problem: problemOf(error) });
    else throw error;
  }
}

type OpenSheet = (sheet: string) => ReturnType<typeof sheetSink>;

/** A list that can be read again from its beginning. Each time it answers the sheets it did not open. */
interface ListFile {
  /** Rows it may have. */
  readonly most: number;
  /** `pause` is waited for between two pieces, and at the end. */
  read(open: OpenSheet, pause: () => Promise<void>): Promise<readonly string[]>;
}

async function listOf({ bytes, chunks }: Pick<FileInput, "bytes" | "chunks">): Promise<ListFile> {
  const from = chunks[Symbol.asyncIterator]();
  // What the file is, its first bytes say. They may come one by one.
  let start = Buffer.alloc(0);
  while (start.length < 8) {
    const { done, value } = await from.next();
    if (done === true) break;
    start = Buffer.concat([start, value]);
  }
  if (start.length === 0) throw new NoText("format");
  async function* all(): AsyncGenerator<Buffer> {
    yield start;
    yield* { [Symbol.asyncIterator]: () => from };
  }
  if (RowFile.isWorkbook(start)) {
    const data = Buffer.allocUnsafeSlow(bytes);
    let at = 0;
    for await (const chunk of all()) at += chunk.copy(data, at);
    const workbook = new RowFile(data.subarray(0, at), { maxBytes: WORKBOOK_BYTES, maxFiles: 1 });
    return {
      most: workbook.isOpenDocument ? OPEN_DOCUMENT_COLUMNS : WORKBOOK_COLUMNS,
      async read(open, pause) {
        const { hiddenSheets } = workbook.read(open);
        await pause();
        return hiddenSheets;
      },
    };
  }
  const text = await PackedText.take(all(), PackedText.isPacked(start), TEXT_BYTES);
  return {
    most: Number.POSITIVE_INFINITY,
    async read(open, pause) {
      const sink = open("");
      let records: CsvRecords | undefined;
      let before = "";
      for await (const piece of text.read()) {
        before += piece;
        // The header row decides the delimiter, so it has to be there as a whole.
        if (records === undefined && before.length < RECORD_CHARACTERS) continue;
        records ??= new CsvRecords(detectDelimiter(before), sink);
        records.push(before, false);
        before = "";
        if (records.open > RECORD_CHARACTERS) throw new NoText("format");
        await pause();
      }
      records ??= new CsvRecords(detectDelimiter(before), sink);
      records.push(before, true);
      return [];
    },
  };
}

function problemOf(error: ImportError): DictionaryProblem {
  if (error.code === "payload_too_large") return "too-large";
  const { details } = error;
  if (!("reason" in details)) return "format";
  return details.reason === "encrypted" || details.reason === "empty" ? details.reason : "format";
}

/** Bytes of a column as JSON, with a little more than its field names take. */
const sizeOf = ({ name, type, description }: DictionaryColumn): number =>
  60 + Buffer.byteLength(JSON.stringify([name, type, description]));

type Places = Readonly<Partial<Record<Kept, number>>>;
type Texts = Readonly<Partial<Record<Kept, string>>>;

/** Names the table of a row, as it is written; `null`: the row names none. */
const keyOf = ({ database, schema, table }: Texts): string | null =>
  table ? JSON.stringify([database || null, schema || null, table]) : null;

/** Takes the rows of one sheet apart. Its first row that is not empty is the header; without the two columns a list needs it is none. */
function sheetSink(to: {
  header(places: Places | null, ignored: readonly string[]): void;
  row(texts: Texts, row: number): void;
}) {
  let places: Places | null | undefined;
  return {
    add(row: number, cells: readonly string[]): void {
      if (places === null) return;
      if (places === undefined) {
        if (cells.every((cell) => cell.trim() === "")) return;
        const found = placesOf(cells);
        places =
          found.places.table === undefined || found.places.column === undefined
            ? null
            : found.places;
        to.header(places, found.ignored);
        return;
      }
      const texts: Partial<Record<Kept, string>> = {};
      let isBlank = true;
      for (const kept in places) {
        const text = (cells[places[kept as Kept] as number] ?? "").trim();
        texts[kept as Kept] = text;
        if (text !== "") isBlank = false;
      }
      if (!isBlank) to.row(texts, row);
    },
    get full(): boolean {
      return places === null;
    },
  };
}

function placesOf(cells: readonly string[]) {
  const places: Partial<Record<Kept, number>> = {};
  const ignored: string[] = [];
  for (const [at, header] of cells.entries()) {
    const found = columnOf("tables", header);
    const kept = found.type === "field" && Object.hasOwn(KEPT, found.column) ? found.column : null;
    // The first of two that mean the same is kept.
    if (kept === null || places[kept as Kept] !== undefined) ignored.push(header);
    else places[kept as Kept] = at;
  }
  return { places, ignored };
}

/** A table whose last row has not come yet. */
interface Open extends DictionaryTable {
  readonly columns: DictionaryColumn[];
  readonly names: Set<string>;
  bytes: number;
}

class Tables {
  isEmpty = true;
  /** How many rows of each table are still to come. */
  private readonly rows: Map<string, number>;
  private readonly parts: DictionaryBatch[];
  private readonly open = new Map<string, Open>();
  private part: DictionaryTable[] = [];
  private partBytes = 0;
  private readonly unread: Partial<Record<UnreadCode, number>> = {};
  private readonly unreadExamples: DictionaryUnread[] = [];
  private cut = 0;
  private readonly ignoredColumns = new Set<string>();
  private readonly ignoredSheets = new Set<string>();

  constructor(rows: Map<string, number>, parts: DictionaryBatch[]) {
    this.rows = rows;
    this.parts = parts;
  }

  sheet(sheet: string) {
    return {
      header: (places: Places | null, ignored: readonly string[]): void => {
        if (places === null) this.ignoreSheet(sheet);
        else for (const header of ignored) note(this.ignoredColumns, header);
      },
      row: (texts: Texts, row: number): void => {
        const key = keyOf(texts);
        const code = key === null ? "no-table" : this.take(key, texts);
        if (code !== null) {
          this.unread[code] = (this.unread[code] ?? 0) + 1;
          if (this.unreadExamples.length < LIMITS.unread)
            this.unreadExamples.push({ sheet: shown(sheet) || null, row, code });
        }
        if (key === null) return;
        const left = (this.rows.get(key) ?? 0) - 1;
        this.rows.set(key, left);
        if (left === 0) this.close(key);
      },
    };
  }

  /** Adds the column a row describes, or says why not. */
  private take(key: string, texts: Texts): UnreadCode | null {
    const { table: name = "", column: columnName = "" } = texts;
    if (columnName === "") return "no-column";
    if (NAMES.some((at) => (texts[at] ?? "").length > LIMITS.name)) return "too-long";
    // A name is taken as it is or not at all; a type and a description lose what nobody sees.
    if (NAMES.some((at) => oneLine(texts[at] ?? "") !== (texts[at] ?? ""))) return "unseen";
    let table = this.open.get(key);
    if (table === undefined) {
      table = {
        database: texts.database || null,
        schema: texts.schema || null,
        name,
        columns: [],
        names: new Set(),
        bytes: Buffer.byteLength(key),
      };
      this.open.set(key, table);
    }
    if (table.names.has(columnName)) return "twice";
    const column: DictionaryColumn = {
      name: columnName,
      type: this.shortened(texts.datatype ?? "", LIMITS.type),
      key: texts.key ? (booleanValue(texts.key) ?? null) : null,
      description: this.shortened(texts.description ?? "", LIMITS.description),
    };
    const size = sizeOf(column);
    if (table.columns.length === LIMITS.columns || table.bytes + size > TABLE_BYTES)
      return "too-many";
    table.names.add(columnName);
    table.columns.push(column);
    table.bytes += size;
    return null;
  }

  /** A long description must not cost the column its place in the list, so its end goes. */
  private shortened(text: string, most: number): string | null {
    const line = oneLine(text);
    if (line.length <= most) return line || null;
    this.cut++;
    return `${line
      .slice(0, most - 1)
      .toWellFormed()
      .trimEnd()}…`;
  }

  /** The table is whole: it goes into the part, and a full part goes out. */
  private close(key: string): void {
    const table = this.open.get(key);
    if (table === undefined) return;
    this.open.delete(key);
    // Its first row may have been left out.
    if (table.columns.length === 0) return;
    this.isEmpty = false;
    const { names: _, bytes, ...rest } = table;
    if (
      this.part.length === LIMITS.tables ||
      (this.part.length > 0 && this.partBytes + bytes > PART_BYTES)
    )
      this.send();
    this.part.push(rest);
    this.partBytes += bytes;
  }

  private send(): void {
    this.parts.push({ tables: this.part });
    this.part = [];
    this.partBytes = 0;
  }

  /** The last tables, and what was left out. */
  end(): void {
    this.send();
    this.parts.push({
      unread: this.unread,
      unreadExamples: this.unreadExamples,
      cut: this.cut,
      ignoredColumns: [...this.ignoredColumns],
      ignoredSheets: [...this.ignoredSheets],
    });
  }

  ignoreSheet(sheet: string): void {
    note(this.ignoredSheets, sheet);
  }
}

/** Letters, digits and signs that every reader sees, without two spaces side by side: most cells, and nothing to clean. */
const PLAIN = /^(?:[!-~\u{a1}-\u{ac}\u{ae}-\u{24f}]| (?! ))*$/u;

/** One line without what a reader does not see. */
const oneLine = (text: string) =>
  PLAIN.test(text) ? text.trim() : cleanForeignText(text).replace(/\s+/gu, " ").trim();

/** A header or the name of a sheet, for people to recognise it. */
const shown = (text: string) => oneLine(text.slice(0, 1000)).slice(0, 255).toWellFormed().trim();

function note(names: Set<string>, text: string): void {
  const name = shown(text);
  if (name !== "" && names.size < LIMITS.ignored) names.add(name);
}
