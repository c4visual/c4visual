import { z } from "zod";

// The data dictionary of a system (ADR-0053): the list of its tables and columns, as somebody exported it from the database's catalog.
// Names, types, key flags and descriptions only, never records, samples or counts of rows (ADR-0040).

/** Limits of one table and one batch. How many columns a dictionary may have is a setting of the install. */
export const DICTIONARY_LIMITS = {
  /** Characters of the name of a database, schema, table or column. */
  name: 255,
  /** Characters of a type as the database writes it. */
  type: 255,
  description: 4000,
  /** Columns of one table: no database we know of has as many. */
  columns: 10_000,
  /** Tables of one batch. */
  tables: 1000,
  /** Rows that were not read, named one by one; all are counted. */
  unread: 1000,
  /** Headers and sheets nobody reads, named one by one. */
  ignored: 100,
} as const;

/** One line without control characters, half characters or spaces around it. */
const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(
      /^[^\s\p{Cc}\p{Cs}](?:[^\p{Cc}\p{Cs}\u2028\u2029]*[^\s\p{Cc}\p{Cs}])?$/u,
      "Expected one line",
    );

const name = line(DICTIONARY_LIMITS.name);

export const DictionaryColumn = z.strictObject({
  name,
  type: line(DICTIONARY_LIMITS.type).nullable(),
  /** `null`: the list does not say, or not with a yes or a no. */
  key: z.boolean().nullable(),
  description: line(DICTIONARY_LIMITS.description).nullable(),
});

export type DictionaryColumn = z.infer<typeof DictionaryColumn>;

/** A table with all its columns in the order of the list. Database, schema and name together name it. */
export const DictionaryTable = z.strictObject({
  database: name.nullable(),
  schema: name.nullable(),
  name,
  columns: z.array(DictionaryColumn).min(1).max(DICTIONARY_LIMITS.columns),
});

export type DictionaryTable = z.infer<typeof DictionaryTable>;

/**
 * Why a row is not in the dictionary: `no-table` and `no-column` (an empty cell), `twice` (the table has a column of this name already),
 * `too-long` (a cell), `unseen` (characters no reader sees, in a name), `too-many` (more columns or text than one table may have).
 */
export const DICTIONARY_UNREAD_CODES = [
  "no-table",
  "no-column",
  "twice",
  "too-long",
  "unseen",
  "too-many",
] as const;

export const DictionaryUnread = z.strictObject({
  /** The sheet, `null` for a CSV file, and the row as the spreadsheet numbers it. */
  sheet: line(255).nullable(),
  row: z.int().positive(),
  code: z.enum(DICTIONARY_UNREAD_CODES),
});

export type DictionaryUnread = z.infer<typeof DictionaryUnread>;

/**
 * Why nothing of a file can be used: `format` (no spreadsheet and no CSV text, or damaged), `encrypted`, `headers` (no visible sheet names
 * a table and a column), `empty` (no row could be read), `too-large` (unpacked).
 */
export const DICTIONARY_PROBLEMS = [
  "format",
  "encrypted",
  "headers",
  "empty",
  "too-large",
] as const;

export type DictionaryProblem = (typeof DICTIONARY_PROBLEMS)[number];

const count = z.int().min(0);

/**
 * What the reader hands out, part by part: first the tables, then one part that says what was left out. Or a single one with the problem.
 */
export const DictionaryBatch = z.union([
  z.strictObject({ tables: z.array(DictionaryTable).min(1).max(DICTIONARY_LIMITS.tables) }),
  z.strictObject({
    unread: z.partialRecord(z.enum(DICTIONARY_UNREAD_CODES), count),
    unreadExamples: z.array(DictionaryUnread).max(DICTIONARY_LIMITS.unread),
    /** Headers of columns that are not kept, and sheets without the headers of a list. */
    ignoredColumns: z.array(line(255)).max(DICTIONARY_LIMITS.ignored),
    ignoredSheets: z.array(line(255)).max(DICTIONARY_LIMITS.ignored),
  }),
  z.strictObject({ problem: z.enum(DICTIONARY_PROBLEMS) }),
]);

export type DictionaryBatch = z.infer<typeof DictionaryBatch>;
