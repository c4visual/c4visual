import {
  type DICTIONARY_UNREAD_CODES,
  type DictionaryBatch,
  type DictionaryColumn,
  type DictionaryProblem,
  type DictionaryTable,
  type DictionaryUnread,
  DICTIONARY_LIMITS as LIMITS,
} from "@c4visual/api-contract";
import { booleanValue, columnOf, ImportError, RowFile } from "@c4visual/import";
import { cleanForeignText } from "@c4visual/markdown";

/** The cells of a row that are kept, each with the length it may have; every other column is ignored. */
const KEPT = {
  database: LIMITS.name,
  schema: LIMITS.name,
  table: LIMITS.name,
  column: LIMITS.name,
  datatype: LIMITS.type,
  key: LIMITS.name,
  description: LIMITS.description,
} as const;

type Kept = keyof typeof KEPT;
type UnreadCode = (typeof DICTIONARY_UNREAD_CODES)[number];

const NAMES = ["database", "schema", "table", "column"] as const satisfies readonly Kept[];

/** Bytes of tables in one part: the program holds each part in its own memory. */
const PART_BYTES = 1024 * 1024;
/** Bytes of one table, which is never torn apart and has to fit into a batch with some room. */
const TABLE_BYTES = 3 * 1024 * 1024;

/**
 * The tables of a list of columns: a file with the headers of the `tables` sheet of the import or of a database's catalog. Foreign text
 * throughout: what comes out is cleaned, but still to be checked.
 *
 * The rows of one table may stand anywhere, and millions of them do not fit into memory. So the file is read twice: first the rows of each
 * table are counted, then each table is handed out with its last row. Lists come sorted by table, so few are ever open.
 */
export async function readDictionary(
  file: Buffer,
  out: (part: DictionaryBatch) => void,
): Promise<void> {
  let list: RowFile;
  const rows = new Map<string, number>();
  let hasHeaders = false;
  try {
    list = new RowFile(file, { maxBytes: UNPACKED_BYTES, maxFiles: 1 });
    list.read(() =>
      sheetSink({
        header(places) {
          hasHeaders ||= places !== null;
        },
        row(texts) {
          const key = keyOf(texts);
          if (key !== null) rows.set(key, (rows.get(key) ?? 0) + 1);
        },
      }),
    );
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    out({ problem: problemOf(error) });
    return;
  }
  const tables = new Tables(rows, out);
  const { hiddenSheets } = list.read((sheet) => sheetSink(tables.sheet(sheet)));
  for (const sheet of hiddenSheets) tables.ignoreSheet(sheet);
  if (!tables.isEmpty) tables.end();
  else out({ problem: hasHeaders ? "empty" : "headers" });
}

/** The longest text V8 holds: a part of a workbook is one text while it is read. */
const UNPACKED_BYTES = 512 * 1024 * 1024 - 32;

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
    if (found.type === "field" && Object.hasOwn(KEPT, found.column))
      places[found.column as Kept] ??= at;
    else ignored.push(header);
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
  private readonly out: (part: DictionaryBatch) => void;
  private readonly open = new Map<string, Open>();
  private part: DictionaryTable[] = [];
  private partBytes = 0;
  private readonly unread: Partial<Record<UnreadCode, number>> = {};
  private readonly unreadExamples: DictionaryUnread[] = [];
  private readonly ignoredColumns = new Set<string>();
  private readonly ignoredSheets = new Set<string>();

  constructor(rows: Map<string, number>, out: (part: DictionaryBatch) => void) {
    this.rows = rows;
    this.out = out;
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
    for (const kept in texts)
      if ((texts[kept as Kept] ?? "").length > KEPT[kept as Kept]) return "too-long";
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
      type: oneLine(texts.datatype ?? "") || null,
      key: texts.key ? (booleanValue(texts.key) ?? null) : null,
      description: oneLine(texts.description ?? "") || null,
    };
    const size = sizeOf(column);
    if (table.columns.length === LIMITS.columns || table.bytes + size > TABLE_BYTES)
      return "too-many";
    table.names.add(columnName);
    table.columns.push(column);
    table.bytes += size;
    return null;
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
    this.out({ tables: this.part });
    this.part = [];
    this.partBytes = 0;
  }

  /** The last tables, and what was left out. */
  end(): void {
    this.send();
    this.out({
      unread: this.unread,
      unreadExamples: this.unreadExamples,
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
