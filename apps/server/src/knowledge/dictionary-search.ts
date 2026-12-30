import {
  DICTIONARY_FOUND,
  DICTIONARY_HITS,
  type DICTIONARY_MATCHES,
  DICTIONARY_PART_LENGTH,
  type DictionaryHit,
} from "@c4visual/api-contract";
import { inArray, type SQL, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeStateTables, knowledgeTables } from "../db/schema.ts";
import { COMPARED, foldName } from "./dictionary.ts";

// Finding tables of a dictionary (#664): every table of the state is read through, its names and descriptions as one text each. An index would need a
// vocabulary beside it to find parts, was slower, and had to stop at some number of names, so that a table could be missing without a word about it.

/** Words of a question that count; more of them only cost time. */
const WORDS = 16;

/** The place of a reason in the order of the hits, a table before its columns; the last is none. */
const RANKS = [
  "table",
  "key",
  "column",
  "begins",
  "begins",
  "part",
  "part",
  "words",
] as const satisfies readonly (typeof DICTIONARY_MATCHES)[number][];
const NONE_SQL = sql.raw(String(RANKS.length));

/** How well one word fits a table; no name holds a line break. */
const rankOf = (word: string): SQL =>
  sql`case when starts_with(folded_name, ${word}) then 3 when strpos(folded_names, ${`\n${word}`}) > 0 then 4
    when strpos(folded_name, ${word}) > 0 then 5 when strpos(folded_names, ${word}) > 0 then 6
    when strpos(folded_texts, ${word}) > 0 then 7 else ${NONE_SQL} end`;

export async function findTables(
  db: Database,
  state: string,
  text: string | undefined,
): Promise<{ readonly tables: DictionaryHit[]; readonly total: number }> {
  const { hits, total } = await findTablesIn(db, [state], text);
  return { tables: hits.map(({ table }) => table), total };
}

/** The same in several dictionaries at once: one list, the best first wherever it stands. Tables of one name come in the order of `states`. */
export async function findTablesIn(
  db: Database,
  states: readonly string[],
  text: string | undefined,
): Promise<{
  readonly hits: { readonly state: string; readonly table: DictionaryHit }[];
  readonly total: number;
}> {
  const whole = foldName(text ?? "");
  // A short text is only a whole name. In a longer one every word counts, a short one too: "kunden nr", "Datum in Tagen".
  const words =
    whole.length < DICTIONARY_PART_LENGTH
      ? []
      : [...new Set(whole.split(/\s+/).filter((word) => word !== ""))].slice(0, WORDS);
  const rank =
    text === undefined
      ? sql`0`
      : sql`case when folded_name = ${whole} then 0 when ${whole} = any(folded_keys) then 1 when strpos(folded_names, ${`\n${whole}\n`}) > 0 then 2
          else ${words.length === 0 ? NONE_SQL : sql`greatest(${sql.join(words.map(rankOf), sql`, `)})`} end`;
  const ids = sql`${sql.param([...states])}::uuid[]`;
  const { rows } = (await db.execute(sql`
    select id, state, key, database, schema, name, columns, rank, count(*) over () as total
    from (
      select t.id, s.state, array_position(${ids}, s.state) as place, t.key, t.database, t.schema, t.name, t.column_count as columns, t.folded_name, ${rank} as rank
      from ${knowledgeStateTables} s join ${knowledgeTables} t on t.id = s."table" where s.state = any(${ids})) ranked
    where rank < ${NONE_SQL}
    order by rank, ${text === undefined ? sql`` : sql`length(folded_name), `}folded_name, place, key limit ${DICTIONARY_HITS}`)) as unknown as {
    rows: (Omit<DictionaryHit, "match" | "found"> & {
      readonly id: string | number;
      readonly state: string;
      readonly rank: number;
      readonly total: string | number;
    })[];
  };
  const found =
    text === undefined
      ? new Map<number, DictionaryHit["found"]>()
      : await columnsFor(
          db,
          rows.map(({ id }) => Number(id)),
          whole,
          words,
        );
  return {
    hits: rows.map(({ id, state, rank, total: _, ...hit }) => ({
      state,
      table: {
        ...hit,
        match: text === undefined ? null : (RANKS[rank] ?? null),
        found: found.get(Number(id)) ?? [],
      },
    })),
    total: Number(rows[0]?.total ?? 0),
  };
}

/** How well a word fits the name of a column, as {@link rankOf} has it: the whole name, its beginning, or a part of it. */
const NAME_FITS = [
  (name: string, word: string) => name === word,
  (name: string, word: string) => name.startsWith(word),
  (name: string, word: string) => name.includes(word),
] as const;

/**
 * The columns that show why each table is a hit. First those called exactly like the text or a word of it. Then for every word the one that fits it best, by its name if
 * there is one and else by its description, and then others by their name. A text without `words` is only a whole name.
 */
async function columnsFor(
  db: Database,
  tables: readonly number[],
  whole: string,
  words: readonly string[],
): Promise<Map<number, DictionaryHit["found"]>> {
  const found = new Map<number, DictionaryHit["found"]>();
  for (let at = 0; at < tables.length; at += COMPARED) {
    const rows = await db
      .select({ id: knowledgeTables.id, columns: knowledgeTables.columns })
      .from(knowledgeTables)
      .where(inArray(knowledgeTables.id, tables.slice(at, at + COMPARED)));
    for (const { id, columns } of rows) {
      const names = columns.map(({ name }) => foldName(name));
      const texts = columns.map(({ description }) => foldName(description ?? ""));
      const chosen = new Set<number>();
      const choose = (fits: (name: string) => boolean) => {
        for (const [index, name] of names.entries()) if (fits(name)) chosen.add(index);
      };
      for (const exact of [whole, ...words]) choose((name) => name === exact);
      for (const word of words) {
        const best =
          NAME_FITS.map((fits) => names.findIndex((name) => fits(name, word))).find(
            (index) => index >= 0,
          ) ?? texts.findIndex((text) => text.includes(word));
        if (best >= 0) chosen.add(best);
      }
      choose((name) => words.some((word) => name.includes(word)));
      found.set(
        id,
        [...chosen].slice(0, DICTIONARY_FOUND).flatMap((index) => {
          const column = columns[index];
          return column === undefined
            ? []
            : [{ name: column.name, description: column.description }];
        }),
      );
    }
  }
  return found;
}
