import {
  DICTIONARY_FOUND,
  DICTIONARY_HITS,
  type DICTIONARY_MATCHES,
  DICTIONARY_PART_LENGTH,
  type DictionaryHit,
} from "@c4visual/api-contract";
import { asc, eq, inArray, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeStateTables, knowledgeTables, knowledgeTerms } from "../db/schema.ts";
import { COMPARED, foldName, wordsOf } from "./dictionary.ts";

// Finding tables of a dictionary (#664). In two steps, because an index over an array finds whole entries only: first which names and words there are that
// begin with or contain what was typed (`knowledge_terms`, short rows, read through), then the tables that have one of these.

/** Names and words one typed word may stand for: the best of them, or one letter more would be the better question. */
const TERMS = 500;
/** Words of a question that count. */
const WORDS = 8;

/** The place of each reason in the order of the hits; a table comes before its columns. */
const RANK = {
  table: 0,
  key: 1,
  column: 2,
  tableBegins: 3,
  begins: 4,
  tablePart: 5,
  part: 6,
  words: 7,
};

const MATCH_OF: readonly (typeof DICTIONARY_MATCHES)[number][] = [
  "table",
  "key",
  "column",
  "begins",
  "begins",
  "part",
  "part",
  "words",
];

type Found = Omit<DictionaryHit, "found"> & { readonly id: number };

export async function findTables(
  db: Database,
  { source, state }: { readonly source: string; readonly state: string },
  text: string | undefined,
): Promise<{ readonly tables: DictionaryHit[]; readonly total: number }> {
  if (text === undefined) {
    const total = await db.$count(knowledgeStateTables, eq(knowledgeStateTables.state, state));
    const tables = await db
      .select({
        key: knowledgeTables.key,
        database: knowledgeTables.database,
        schema: knowledgeTables.schema,
        name: knowledgeTables.name,
        columns: knowledgeTables.columnCount,
      })
      .from(knowledgeStateTables)
      .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
      .where(eq(knowledgeStateTables.state, state))
      .orderBy(asc(knowledgeTables.foldedName), asc(knowledgeTables.key))
      .limit(DICTIONARY_HITS);
    return { tables: tables.map((table) => ({ ...table, match: null, found: [] })), total };
  }
  const whole = foldName(text);
  const words = [...new Set(wordsOf(whole))].slice(0, WORDS);
  const legs: SQL[] = [];
  for (const word of words) legs.push(tablesWith(source, word, await termsFor(db, source, word)));
  // A name may hold spaces, so what was typed is also one name. Of several words each has to be found, and the weakest place counts.
  const found = sql`
    select ${knowledgeTables.id} as id, case when ${knowledgeTables.foldedName} = ${whole} then ${RANK.table}::int
        when ${whole} = any(${knowledgeTables.foldedKeys}) then ${RANK.key}::int else ${RANK.column}::int end as rank
      from ${knowledgeTables} where ${knowledgeTables.source} = ${source}
        and (${knowledgeTables.foldedName} = ${whole} or ${knowledgeTables.foldedColumns} @> array[${whole}]::text[])
    ${
      legs.length === 0
        ? sql``
        : sql`union all select id, max(rank) from (${sql.join(legs, sql` union all `)}) each group by id having count(*) = ${legs.length}`
    }`;
  const query = sql`
    with best as (select id, min(rank) as rank from (${found}) hits group by id)
    select t.id, t.key, t.database, t.schema, t.name, t.column_count as columns, best.rank, count(*) over () as total
    from best join knowledge_state_tables s on s."table" = best.id and s.state = ${state}
      join knowledge_tables t on t.id = best.id
    order by best.rank, length(t.folded_name), t.folded_name, t.key limit ${DICTIONARY_HITS}`;
  const { rows } = (await db.transaction(async (tx) => {
    // PostgreSQL takes comparing two lists for one cheap step, however long they are, and would compare 500 names with those of every table instead of
    // asking the index.
    await tx.execute(sql`select set_config('enable_seqscan', 'off', true)`);
    return tx.execute(query);
  })) as unknown as {
    rows: (Omit<Found, "match"> & { rank: number; total: string })[];
  };
  const hits = rows.map(({ id, key, database, schema, name, columns, rank }) => ({
    id: Number(id),
    ...{ key, database, schema, name, columns },
    match: MATCH_OF[rank] ?? null,
  }));
  return {
    tables: await withColumns(db, hits, [whole, ...words]),
    total: Number(rows[0]?.total ?? 0),
  };
}

interface Terms {
  readonly begins: readonly string[];
  readonly parts: readonly string[];
}

/** The names and words of a dictionary that begin with `word` or contain it; of a short one only itself. */
async function termsFor(db: Database, source: string, word: string): Promise<Terms> {
  if (word.length < DICTIONARY_PART_LENGTH) return { begins: [word], parts: [] };
  const { term } = knowledgeTerms;
  const rows = await db
    .select({ term, begins: sql<boolean>`starts_with(${term}, ${word})` })
    .from(knowledgeTerms)
    .where(sql`${knowledgeTerms.source} = ${source} and strpos(${term}, ${word}) > 0`)
    .orderBy(sql`starts_with(${term}, ${word}) desc`, sql`length(${term})`, asc(term))
    .limit(TERMS);
  return {
    begins: rows.filter(({ begins }) => begins).map(({ term }) => term),
    parts: rows.filter(({ begins }) => !begins).map(({ term }) => term),
  };
}

/** The tables of a source that have `word` somewhere, each once with the best place. Every way in uses an index of its own or reads short rows. */
function tablesWith(source: string, word: string, { begins, parts }: Terms): SQL {
  const { id, foldedName, foldedColumns, foldedWords } = knowledgeTables;
  // Without the source: its index would be taken instead of the one that knows the names. Tables of another one go when they meet the state.
  const has = (column: typeof foldedColumns | typeof foldedWords, terms: readonly string[]) =>
    sql`from ${knowledgeTables} where ${column} && ${sql.param([...terms])}::text[]`;
  const named = sql`from ${knowledgeTables} where ${knowledgeTables.source} = ${source} and`;
  const ways = [
    sql`select ${id} as id, ${RANK.begins}::int as rank ${has(foldedColumns, begins)}`,
    sql`select ${id}, ${RANK.words}::int ${has(foldedWords, [...begins, ...parts])}`,
    word.length < DICTIONARY_PART_LENGTH
      ? sql`select ${id}, ${RANK.tableBegins}::int ${named} ${foldedName} = ${word}`
      : sql`select ${id}, case when starts_with(${foldedName}, ${word}) then ${RANK.tableBegins}::int else ${RANK.tablePart}::int end ${named} strpos(${foldedName}, ${word}) > 0`,
    ...(parts.length === 0
      ? []
      : [sql`select ${id}, ${RANK.part}::int ${has(foldedColumns, parts)}`]),
  ];
  return sql`select id, min(rank) as rank from (${sql.join(ways, sql` union all `)}) ways group by id`;
}

/** Names of each hit the first columns that have one of `words`, in the order of the list: here and not in the database, which may fold letters another way. */
async function withColumns(
  db: Database,
  hits: readonly Found[],
  words: readonly string[],
): Promise<DictionaryHit[]> {
  const found = new Map<number, DictionaryHit["found"]>();
  const holds = (text: string | null) => {
    const folded = foldName(text ?? "");
    return words.some((word) =>
      word.length < DICTIONARY_PART_LENGTH ? folded === word : folded.includes(word),
    );
  };
  for (let at = 0; at < hits.length; at += COMPARED) {
    const part = hits.slice(at, at + COMPARED).map(({ id }) => id);
    const rows = await db
      .select({ id: knowledgeTables.id, columns: knowledgeTables.columns })
      .from(knowledgeTables)
      .where(inArray(knowledgeTables.id, part));
    for (const { id, columns } of rows) {
      const named = columns.filter(({ name }) => holds(name));
      const described = columns.filter((one) => !named.includes(one) && holds(one.description));
      found.set(
        id,
        [...named, ...described]
          .slice(0, DICTIONARY_FOUND)
          .map(({ name, description }) => ({ name, description })),
      );
    }
  }
  return hits.map(({ id, ...hit }) => ({ ...hit, found: found.get(id) ?? [] }));
}
