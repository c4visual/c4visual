import { createHash } from "node:crypto";
import {
  DICTIONARY_EXAMPLES,
  DICTIONARY_PART_LENGTH,
  type DictionaryBatch,
  type DictionaryColumn,
  type DictionaryReport,
  type DictionaryTable,
} from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeStateTables, knowledgeTables, knowledgeTerms } from "../db/schema.ts";
import type { StateRow } from "./rows.ts";

// The tables of a dictionary (#664): how a batch of them is stored and compared with the state in use. `entrance.ts` is the only caller.

/** Tables whose old columns stand in memory at once: each may have 3 MB of them. */
export const COMPARED = 16;
/** Letters of a word of a description that is looked for: a longer one is no word. */
const WORD_MAX = 64;

/** A name as the search compares it. Whether a database tells upper and lower case apart, a list does not say. */
export const foldName = (name: string) => name.normalize("NFC").toLowerCase();

/** The words of a folded text: letters, digits and what stands inside a name. */
export const wordsOf = (folded: string): string[] => folded.match(/[\p{L}\p{N}_]+/gu) ?? [];

const sha256 = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** A table's address, made of its names as they are written: two that differ in upper and lower case are two tables. */
export const tableKey = ({ database, schema, name }: Omit<DictionaryTable, "columns">) =>
  sha256([database, schema, name]).slice(0, 32);

export const emptyDictionaryReport = (): DictionaryReport => ({
  added: { tables: 0, columns: 0, examples: [] },
  changed: { tables: 0, columns: 0, examples: [] },
  gone: { tables: 0, columns: 0, examples: [] },
  same: 0,
  columns: 0,
  places: [],
  placeCount: 0,
  unread: {},
  unreadExamples: [],
  cut: 0,
  ignoredColumns: [],
  ignoredSheets: [],
});

/** Whether every text of a batch is one that a reader sees whole: people read them, a token may, and each could hide something. */
export function isSeen(batch: DictionaryBatch): boolean {
  const texts: (string | null)[] = [];
  if ("tables" in batch) {
    for (const { database, schema, name, columns } of batch.tables) {
      texts.push(database, schema, name);
      for (const column of columns) texts.push(column.name, column.type, column.description);
    }
  } else if ("unread" in batch) {
    texts.push(...batch.ignoredColumns, ...batch.ignoredSheets);
    texts.push(...batch.unreadExamples.map(({ sheet }) => sheet));
  }
  return texts.every((text) => text === null || cleanForeignText(text) === text);
}

export type StoredTables =
  | { readonly tables: number; readonly columns: number; readonly report: DictionaryReport }
  /** A table twice in this state, or a column twice in a table. */
  | "duplicate";

/** Stores the tables of one batch for `state`; one that the state in use has just like this is only named. */
export async function storeTables(
  tx: Database,
  state: StateRow,
  tables: readonly DictionaryTable[],
): Promise<StoredTables> {
  const rows = tables.map((table) => rowOf(state.source, table));
  const keys = rows.map(({ key }) => key);
  if (new Set(keys).size < keys.length) return "duplicate";
  if (tables.some(({ columns }) => new Set(columns.map(({ name }) => name)).size < columns.length))
    return "duplicate";
  const known = await tx.$count(
    knowledgeStateTables,
    and(eq(knowledgeStateTables.state, state.id), inArray(knowledgeStateTables.key, keys)),
  );
  if (known > 0) return "duplicate";
  const inUse = new Map(
    state.base === null
      ? []
      : (
          await tx
            .select({
              key: knowledgeStateTables.key,
              id: knowledgeTables.id,
              fingerprint: knowledgeTables.fingerprint,
            })
            .from(knowledgeStateTables)
            .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
            .where(
              and(
                eq(knowledgeStateTables.state, state.base),
                inArray(knowledgeStateTables.key, keys),
              ),
            )
        ).map((row) => [row.key, row] as const),
  );
  const fresh = rows.filter(({ key, fingerprint }) => inUse.get(key)?.fingerprint !== fingerprint);
  const report = structuredClone(state.dictionary ?? emptyDictionaryReport());
  report.same += rows.length - fresh.length;
  const name = (group: "added" | "changed", row: (typeof rows)[number]) => {
    report[group].tables++;
    if (report[group].examples.length < DICTIONARY_EXAMPLES)
      report[group].examples.push({ database: row.database, schema: row.schema, name: row.name });
  };
  const changed = new Map<number, (typeof rows)[number]>();
  for (const row of fresh) {
    const old = inUse.get(row.key);
    name(old === undefined ? "added" : "changed", row);
    if (old === undefined) report.added.columns += row.columnCount;
    else changed.set(old.id, row);
  }
  // The columns in use are read only of tables that differ, and a few at a time: a short new list may meet very long old ones.
  const ids = [...changed.keys()];
  for (let at = 0; at < ids.length; at += COMPARED) {
    const old = await tx
      .select({ id: knowledgeTables.id, columns: knowledgeTables.columns })
      .from(knowledgeTables)
      .where(inArray(knowledgeTables.id, ids.slice(at, at + COMPARED)));
    for (const { id, columns } of old) {
      const difference = compared(columns, changed.get(id)?.columns ?? []);
      report.added.columns += difference.added;
      report.changed.columns += difference.changed;
      report.gone.columns += difference.gone;
    }
  }
  const made =
    fresh.length === 0
      ? []
      : await tx
          .insert(knowledgeTables)
          .values(fresh)
          .returning({ key: knowledgeTables.key, id: knowledgeTables.id });
  const stored = new Map(made.map(({ key, id }) => [key, id]));
  await addTerms(tx, state.source, fresh);
  await tx.insert(knowledgeStateTables).values(
    keys.map((key) => ({
      state: state.id,
      key,
      table: stored.get(key) ?? (inUse.get(key)?.id as number),
    })),
  );
  const columns = rows.reduce((sum, { columnCount }) => sum + columnCount, 0);
  report.columns += columns;
  return { tables: rows.length, columns, report };
}

function rowOf(source: string, { columns, ...names }: DictionaryTable) {
  const { database, schema, name } = names;
  return {
    source,
    key: tableKey(names),
    database,
    schema,
    name,
    columns,
    columnCount: columns.length,
    foldedName: foldName(name),
    foldedColumns: [...new Set(columns.map((column) => foldName(column.name)))],
    foldedKeys: [
      ...new Set(columns.filter(({ key }) => key === true).map((column) => foldName(column.name))),
    ],
    foldedWords: [
      ...new Set(columns.flatMap(({ description }) => wordsOf(foldName(description ?? "")))),
    ].filter((word) => word.length >= DICTIONARY_PART_LENGTH && word.length <= WORD_MAX),
    // Not of the JSON as the database gives it back, which orders the fields its own way.
    fingerprint: sha256(columns.map(factsOf)),
  };
}

const factsOf = ({ name, type, key, description }: DictionaryColumn) => [
  name,
  type,
  key,
  description,
];

function compared(old: readonly DictionaryColumn[], now: readonly DictionaryColumn[]) {
  const before = new Map(old.map((column) => [column.name, JSON.stringify(factsOf(column))]));
  let added = 0;
  let changed = 0;
  for (const column of now) {
    const facts = before.get(column.name);
    if (facts === undefined) added++;
    else if (facts !== JSON.stringify(factsOf(column))) changed++;
    before.delete(column.name);
  }
  return { added, changed, gone: before.size };
}

/** The report of a state that has all its tables: what is gone, and which databases and schemas there are. */
export async function closeReport(tx: Database, state: StateRow): Promise<DictionaryReport> {
  const report = structuredClone(state.dictionary ?? emptyDictionaryReport());
  if (state.base !== null) {
    const isGone = and(
      eq(knowledgeStateTables.state, state.base),
      sql`not exists (select 1 from knowledge_state_tables n where n.state = ${state.id} and n.key = ${knowledgeStateTables.key})`,
    );
    const [gone] = await tx
      .select({
        tables: sql<number>`count(*)`.mapWith(Number),
        columns: sql<number>`coalesce(sum(${knowledgeTables.columnCount}), 0)`.mapWith(Number),
      })
      .from(knowledgeStateTables)
      .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
      .where(isGone);
    report.gone.tables = gone?.tables ?? 0;
    report.gone.columns += gone?.columns ?? 0;
    if (report.gone.tables > 0)
      report.gone.examples = await tx
        .select({
          database: knowledgeTables.database,
          schema: knowledgeTables.schema,
          name: knowledgeTables.name,
        })
        .from(knowledgeStateTables)
        .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
        .where(isGone)
        .orderBy(knowledgeTables.foldedName, knowledgeTables.key)
        .limit(DICTIONARY_EXAMPLES);
  }
  const places = await tx
    .select({
      database: knowledgeTables.database,
      schema: knowledgeTables.schema,
      tables: sql<number>`count(*)`.mapWith(Number),
      all: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(knowledgeStateTables)
    .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
    .where(eq(knowledgeStateTables.state, state.id))
    .groupBy(knowledgeTables.database, knowledgeTables.schema)
    .orderBy(knowledgeTables.database, knowledgeTables.schema)
    .limit(DICTIONARY_EXAMPLES);
  report.placeCount = places[0]?.all ?? 0;
  report.places = places.map(({ database, schema, tables }) => ({ database, schema, tables }));
  return report;
}

/** One at a time for a source: nobody takes a name away that the other is just bringing in again. */
const lockTerms = (tx: Database, source: string) =>
  tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${`c4v:knowledge-terms ${source}`}, 0))`,
  );

/** The names and words of new tables, as far as the dictionary does not have them. */
async function addTerms(
  tx: Database,
  source: string,
  rows: readonly { readonly foldedColumns: string[]; readonly foldedWords: string[] }[],
): Promise<void> {
  const terms = new Set(rows.flatMap((row) => [...row.foldedColumns, ...row.foldedWords]));
  if (terms.size === 0) return;
  await lockTerms(tx, source);
  await tx.execute(
    sql`insert into ${knowledgeTerms} (source, term) select ${source}, unnest(${sql.param([...terms])}::text[]) on conflict do nothing`,
  );
}

/** Lets go of names and words that no table of the source has any more. */
export async function dropTerms(db: Database, source: string): Promise<void> {
  await db.transaction(async (tx) => {
    await lockTerms(tx, source);
    await tx.execute(
      // `except` and not `not in`: that one looks through all names again for each of them once they do not fit into its memory.
      sql`delete from ${knowledgeTerms} t using (
          select ${knowledgeTerms.term} as term from ${knowledgeTerms} where ${knowledgeTerms.source} = ${source} except
          select unnest(${knowledgeTables.foldedColumns} || ${knowledgeTables.foldedWords}) from ${knowledgeTables} where ${knowledgeTables.source} = ${source}
        ) gone where t.source = ${source} and t.term = gone.term`,
    );
  });
}
