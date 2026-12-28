import { DICTIONARY_HITS, type DictionaryTableMatch } from "@c4visual/api-contract";
import {
  type CompanyModel,
  canonicalMapping,
  describedTables,
  type LandscapeKey,
  type ListedTable,
  matchDictionary,
  type TableMatch,
} from "@c4visual/model";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { knowledgeStateTables, knowledgeTables } from "../db/schema.ts";
import { COMPARED, foldName } from "./dictionary.ts";

// Which tables of a version's model stand in an uploaded list (#664). The rules are `matchDictionary`'s in packages/model; here only what it needs is read:
// the tables with a name the model has, and the columns of those that fit once. So neither the size of the list counts nor how often a name stands in it.

/** Names in one query. */
const NAMES = 1000;

/** The tables the model describes for `system`, each with the tables of the list it can be; `only`: those that can be this one of the list. */
export async function matchState(
  db: Database,
  state: string,
  {
    model,
    system,
    only,
  }: {
    model: CompanyModel;
    system: LandscapeKey;
    only?: { readonly key: string; readonly name: string };
  },
): Promise<DictionaryTableMatch[]> {
  const all = new Set(describedTables(model, system).map(({ name }) => foldName(name)));
  const names =
    only === undefined ? [...all] : [foldName(only.name)].filter((name) => all.has(name));
  const listed = new Map<string, ListedTable & { readonly id: number }>();
  for (let at = 0; at < names.length; at += NAMES) {
    const rows = await db
      .select({
        id: knowledgeTables.id,
        key: knowledgeTables.key,
        database: knowledgeTables.database,
        schema: knowledgeTables.schema,
        name: knowledgeTables.name,
      })
      .from(knowledgeStateTables)
      .innerJoin(knowledgeTables, eq(knowledgeTables.id, knowledgeStateTables.table))
      .where(
        and(
          eq(knowledgeStateTables.state, state),
          inArray(knowledgeTables.foldedName, names.slice(at, at + NAMES)),
        ),
      )
      .orderBy(knowledgeTables.key);
    for (const row of rows) listed.set(row.key, { ...row, columns: [] });
  }
  const fitsOnce = matchDictionary(model, system, [...listed.values()]).flatMap(({ found }) =>
    found.length === 1 ? found : [],
  );
  await addColumns(db, listed, [...new Set(fitsOnce)]);
  return matchDictionary(model, system, [...listed.values()])
    .filter(({ found }) => only === undefined || found.includes(only.key))
    .map((match) => answerOf(model, listed, match));
}

/** Without their descriptions, which may be 3 MB a table and are not compared. */
async function addColumns(
  db: Database,
  listed: Map<string, ListedTable & { readonly id: number }>,
  keys: readonly string[],
): Promise<void> {
  for (let at = 0; at < keys.length; at += COMPARED) {
    const tables = keys.slice(at, at + COMPARED).flatMap((key) => listed.get(key) ?? []);
    const rows = await db
      .select({ id: knowledgeTables.id, columns: knowledgeTables.columns })
      .from(knowledgeTables)
      .where(
        inArray(
          knowledgeTables.id,
          tables.map(({ id }) => id),
        ),
      );
    const columns = new Map(rows.map((row) => [row.id, row.columns]));
    for (const table of tables)
      listed.set(table.key, {
        ...table,
        columns: (columns.get(table.id) ?? []).map(({ name, type, key }) => ({ name, type, key })),
      });
  }
}

function answerOf(
  model: CompanyModel,
  listed: ReadonlyMap<string, ListedTable>,
  { table, found, columns }: TableMatch,
): DictionaryTableMatch {
  return {
    table,
    found: found.slice(0, DICTIONARY_HITS).flatMap((key) => {
      const one = listed.get(key);
      return one === undefined
        ? []
        : [{ key, database: one.database, schema: one.schema, name: one.name }];
    }),
    columns: columns.map((match) => {
      const column = model.elements[match.column];
      return {
        ...match,
        found: match.found.slice(0, DICTIONARY_HITS),
        maps:
          column?.kind === "column" && column.maps !== undefined
            ? [...canonicalMapping(model, column.maps)]
            : [],
      };
    }),
  };
}

/** What is worth a look: tables and columns that are not in the list, that fit several of it, or that it describes otherwise. */
export function differencesOf(matches: readonly DictionaryTableMatch[]): DictionaryTableMatch[] {
  return matches.flatMap((match) => {
    const columns = match.columns.filter(
      ({ found, type, key }) => found.length !== 1 || type !== undefined || key !== undefined,
    );
    return match.found.length !== 1 || columns.length > 0 ? [{ ...match, columns }] : [];
  });
}
