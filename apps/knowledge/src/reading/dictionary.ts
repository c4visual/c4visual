import {
  type DICTIONARY_UNREAD_CODES,
  type DictionaryBatch,
  type DictionaryColumn,
  type DictionaryProblem,
  type DictionaryTable,
  type DictionaryUnread,
  DICTIONARY_LIMITS as LIMITS,
} from "@c4visual/api-contract";
import { booleanValue, columnOf, ImportError, readRows } from "@c4visual/import";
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
 * The tables of a list of columns: a file with the headers of the `tables` sheet of the import or of a database's catalog. The rows of one table
 * may stand anywhere, so everything is handed out at the end. Foreign text throughout: what comes out is cleaned, but still to be checked.
 */
export async function readDictionary(
  file: Buffer,
  out: (part: DictionaryBatch) => void,
): Promise<void> {
  const list = new List();
  try {
    const { hiddenSheets } = readRows(file, { maxBytes: UNPACKED_BYTES, maxFiles: 1 }, (sheet) =>
      list.sheet(sheet),
    );
    for (const sheet of hiddenSheets) list.ignoreSheet(sheet);
  } catch (error) {
    if (!(error instanceof ImportError)) throw error;
    out({ problem: problemOf(error) });
    return;
  }
  if (list.tables.size === 0) {
    out({ problem: list.hasHeaders ? "empty" : "headers" });
    return;
  }
  let part: DictionaryTable[] = [];
  let bytes = 0;
  for (const { names: _, bytes: size, ...table } of list.tables.values()) {
    if (part.length === LIMITS.tables || (part.length > 0 && bytes + size > PART_BYTES)) {
      out({ tables: part });
      part = [];
      bytes = 0;
    }
    part.push(table);
    bytes += size;
  }
  out({ tables: part });
  out(list.leftOut());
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

interface Collected extends DictionaryTable {
  readonly columns: DictionaryColumn[];
  readonly names: Set<string>;
  bytes: number;
}

class List {
  readonly tables = new Map<string, Collected>();
  hasHeaders = false;
  private readonly unread: Partial<Record<UnreadCode, number>> = {};
  private readonly unreadExamples: DictionaryUnread[] = [];
  private readonly ignoredColumns = new Set<string>();
  private readonly ignoredSheets = new Set<string>();

  /** Where the rows of one sheet go. Its first row that is not empty is the header. */
  sheet(sheet: string) {
    /** Where each kept cell stands; `null`: this sheet is no list. */
    let places: Partial<Record<Kept, number>> | null | undefined;
    return {
      add: (row: number, cells: readonly string[]): void => {
        if (places === undefined) {
          if (cells.every((cell) => cell.trim() === "")) return;
          places = this.header(sheet, cells);
        } else if (places !== null) {
          const code = this.take(places, cells);
          if (code !== null) this.left(code, sheet, row);
        }
      },
      get full(): boolean {
        return places === null;
      },
    };
  }

  private header(sheet: string, cells: readonly string[]): Partial<Record<Kept, number>> | null {
    const places: Partial<Record<Kept, number>> = {};
    const ignored: string[] = [];
    for (const [at, header] of cells.entries()) {
      const found = columnOf("tables", header);
      if (found.type === "field" && Object.hasOwn(KEPT, found.column))
        places[found.column as Kept] ??= at;
      else ignored.push(header);
    }
    if (places.table === undefined || places.column === undefined) {
      this.ignoreSheet(sheet);
      return null;
    }
    this.hasHeaders = true;
    for (const header of ignored) note(this.ignoredColumns, header);
    return places;
  }

  /** Adds the column a row describes, or says why not. */
  private take(places: Partial<Record<Kept, number>>, cells: readonly string[]): UnreadCode | null {
    const texts: Partial<Record<Kept, string>> = {};
    for (const kept of Object.keys(places) as Kept[]) {
      const text = cells[places[kept] as number] ?? "";
      if (text.length > 2 * KEPT[kept]) return "too-long";
      texts[kept] = text.trim();
    }
    if (Object.values(texts).every((text) => text === "")) return null;
    if (!texts.table) return "no-table";
    if (!texts.column) return "no-column";
    // A name is taken as it is or not at all; a type and a description lose what nobody sees.
    if (NAMES.some((name) => oneLine(texts[name] ?? "") !== (texts[name] ?? ""))) return "unseen";
    const type = oneLine(texts.datatype ?? "");
    const description = oneLine(texts.description ?? "");
    const isTooLong =
      NAMES.some((name) => (texts[name] ?? "").length > LIMITS.name) ||
      type.length > LIMITS.type ||
      description.length > LIMITS.description;
    if (isTooLong) return "too-long";
    const database = texts.database || null;
    const schema = texts.schema || null;
    const key = JSON.stringify([database, schema, texts.table]);
    let table = this.tables.get(key);
    if (table === undefined) {
      table = {
        database,
        schema,
        name: texts.table,
        columns: [],
        names: new Set(),
        bytes: Buffer.byteLength(key),
      };
      this.tables.set(key, table);
    }
    if (table.names.has(texts.column)) return "twice";
    const column: DictionaryColumn = {
      name: texts.column,
      type: type || null,
      key: texts.key ? (booleanValue(texts.key) ?? null) : null,
      description: description || null,
    };
    const size = sizeOf(column);
    if (table.columns.length === LIMITS.columns || table.bytes + size > TABLE_BYTES)
      return "too-many";
    table.names.add(column.name);
    table.columns.push(column);
    table.bytes += size;
    return null;
  }

  ignoreSheet(sheet: string): void {
    note(this.ignoredSheets, sheet);
  }

  leftOut(): DictionaryBatch {
    return {
      unread: this.unread,
      unreadExamples: this.unreadExamples,
      ignoredColumns: [...this.ignoredColumns],
      ignoredSheets: [...this.ignoredSheets],
    };
  }

  private left(code: UnreadCode, sheet: string, row: number): void {
    this.unread[code] = (this.unread[code] ?? 0) + 1;
    if (this.unreadExamples.length < LIMITS.unread)
      this.unreadExamples.push({ sheet: shown(sheet) || null, row, code });
  }
}

/** One line without what a reader does not see. */
const oneLine = (text: string) => cleanForeignText(text).replace(/\s+/gu, " ").trim();

/** A header or the name of a sheet, for people to recognise it. */
const shown = (text: string) => oneLine(text.slice(0, 1000)).slice(0, 255).toWellFormed().trim();

function note(names: Set<string>, text: string): void {
  const name = shown(text);
  if (name !== "" && names.size < LIMITS.ignored) names.add(name);
}
