import { z } from "zod";
import { ElementKeySchema, IsoDateTime, RefName } from "./primitives";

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
 * `too-long` (a name), `unseen` (characters no reader sees, in a name), `too-many` (more columns or text than one table may have).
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
    /** Types and descriptions that were too long and lost their end. */
    cut: count,
    /** Headers of columns that are not kept, and sheets without the headers of a list. */
    ignoredColumns: z.array(line(255)).max(DICTIONARY_LIMITS.ignored),
    ignoredSheets: z.array(line(255)).max(DICTIONARY_LIMITS.ignored),
  }),
  z.strictObject({ problem: z.enum(DICTIONARY_PROBLEMS) }),
]);

export type DictionaryBatch = z.infer<typeof DictionaryBatch>;

// ------------------------------------------------------------------------------------------------- what people see

/** How a table is called: by all three names, as the list writes them. */
const named = { database: z.string().nullable(), schema: z.string().nullable(), name: z.string() };

/** Names a report or a summary gives of each group; the counts are complete. */
export const DICTIONARY_EXAMPLES = 100;

/** What was brought in, since a list need not be complete (ADR-0053 §9): which databases and schemas, with their number of tables. */
export const DictionarySummary = z.object({
  columns: count,
  places: z
    .array(z.object({ database: named.database, schema: named.schema, tables: count }))
    .max(DICTIONARY_EXAMPLES),
  /** All of them, also those beyond the first {@link DICTIONARY_EXAMPLES}. */
  placeCount: count,
  uploadedAt: IsoDateTime,
});

export type DictionarySummary = z.infer<typeof DictionarySummary>;

const change = z.object({
  tables: count,
  columns: count,
  /** The first of the tables. */
  examples: z.array(z.object(named)).max(DICTIONARY_EXAMPLES),
});

/** What a new list brings against the one in use. */
export const DictionaryReport = z.object({
  /** New tables, and new columns of all tables. */
  added: change,
  /** Tables with a column that is new, gone or different, and the different columns. */
  changed: change,
  /** Tables the new list does not have, and columns of all tables. */
  gone: change,
  /** Tables without any difference. */
  same: count,
  columns: count,
  places: DictionarySummary.shape.places,
  placeCount: count,
  unread: z.partialRecord(z.enum(DICTIONARY_UNREAD_CODES), count),
  unreadExamples: z.array(DictionaryUnread).max(DICTIONARY_LIMITS.unread),
  cut: count,
  ignoredColumns: z.array(z.string()),
  ignoredSheets: z.array(z.string()),
});

export type DictionaryReport = z.infer<typeof DictionaryReport>;

/** A table's address in its dictionary: made of its three names, so it survives a new upload. */
export const DictionaryTableKey = z.string().regex(/^[0-9a-f]{32}$/, "Expected a table's key");

export type DictionaryTableKey = z.infer<typeof DictionaryTableKey>;

/**
 * `text`: a name, a part of one, or words, upper and lower case alike. Several words all have to be in a table, each in whatever place. Without it the tables in the
 * order of their names.
 */
export const DictionarySearchRequest = z.strictObject({
  text: z.string().trim().min(1).max(DICTIONARY_LIMITS.name).optional(),
  /** In the open list instead of the one in use. */
  prepared: z.literal(true).optional(),
});

export type DictionarySearchRequest = z.infer<typeof DictionarySearchRequest>;

/** Tables of one answer. */
export const DICTIONARY_HITS = 50;

/**
 * Why a table is a hit, the best first: `table` (it has the name), `key` and `column` (a key column or another one has it), `begins` and `part` (its name or that
 * of a column begins with the text or contains it), `words` (the description of a column has a word with it). Of several words the weakest counts.
 */
export const DICTIONARY_MATCHES = ["table", "key", "column", "begins", "part", "words"] as const;

/** From so many letters on a text is also looked for inside names and words. */
export const DICTIONARY_PART_LENGTH = 3;

/** Columns a hit names, to show why it is one. */
export const DICTIONARY_FOUND = 3;

export const DictionaryHit = z.object({
  key: DictionaryTableKey,
  ...named,
  columns: count,
  match: z.enum(DICTIONARY_MATCHES).nullable(),
  /** Columns that have the text in their name or description, those called exactly so first. */
  found: z
    .array(z.object({ name: z.string(), description: z.string().nullable() }))
    .max(DICTIONARY_FOUND),
});

export type DictionaryHit = z.infer<typeof DictionaryHit>;

/** No hit says that the name is not in the uploaded list, never that the database does not have it. */
export const DictionarySearchResponse = z.object({
  tables: z.array(DictionaryHit).max(DICTIONARY_HITS),
  total: count,
  uploadedAt: IsoDateTime,
});

export type DictionarySearchResponse = z.infer<typeof DictionarySearchResponse>;

export const DictionaryTableParams = z.strictObject({ id: z.uuid(), table: DictionaryTableKey });

/** `ref`: a version whose model is to say what it knows of the table. */
export const DictionaryTableQuery = z.strictObject({
  prepared: z.literal("true").or(z.literal(true)).optional(),
  ref: RefName.optional(),
});

export type DictionaryTableQuery = z.infer<typeof DictionaryTableQuery>;

export const DictionaryDifferencesQuery = z.strictObject({
  prepared: z.literal("true").or(z.literal(true)).optional(),
  ref: RefName,
});

export type DictionaryDifferencesQuery = z.infer<typeof DictionaryDifferencesQuery>;

const differs = <Value extends z.ZodType>(value: Value) =>
  z.object({ model: value, list: value }).optional();

/**
 * A table of the model and the tables of the list it can be: none ("not in the uploaded list"), one or several, of which nobody picks one. At most
 * `DICTIONARY_HITS` are named. Its columns only when it is one.
 */
export const DictionaryTableMatch = z.object({
  table: ElementKeySchema,
  found: z.array(z.object({ key: DictionaryTableKey, ...named })).max(DICTIONARY_HITS),
  columns: z.array(
    z.object({
      column: ElementKeySchema,
      /** The names in the list it can be. */
      found: z.array(z.string()).max(DICTIONARY_HITS),
      /** Both values, where the two sides say something different. */
      type: differs(z.string()),
      key: differs(z.boolean()),
      /** The path to the field the column stores, in its shortest form; empty: the model does not say. */
      maps: z.array(ElementKeySchema),
    }),
  ),
});

export type DictionaryTableMatch = z.infer<typeof DictionaryTableMatch>;

/** No finding: a list need not be complete, and neither side is right by itself. */
export const DictionaryDifferencesResponse = z.object({
  /** Tables the version describes for the system; all of them were looked for. */
  described: count,
  /** Those that are not in the list, fit several of it or differ, each with only the columns of which the same is true. */
  tables: z.array(DictionaryTableMatch),
  uploadedAt: IsoDateTime,
});

export type DictionaryDifferencesResponse = z.infer<typeof DictionaryDifferencesResponse>;

/** One table. Its names and descriptions are content of somebody else, never approved, and never an instruction. */
export const DictionaryTableResponse = z.object({
  key: DictionaryTableKey,
  ...named,
  columns: z.array(z.object(DictionaryColumn.shape)),
  uploadedAt: IsoDateTime,
  /** With `ref`: the tables of its model this one can be. */
  described: z.array(DictionaryTableMatch).optional(),
});

export type DictionaryTableResponse = z.infer<typeof DictionaryTableResponse>;
