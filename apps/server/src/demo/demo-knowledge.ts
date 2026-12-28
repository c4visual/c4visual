import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  DICTIONARY_LIMITS,
  DictionaryTable,
  ElementKeySchema,
  KNOWLEDGE_BATCH_LIMITS,
  KnowledgeBasisRequest,
  KnowledgePageInput,
  KnowledgeSourceFacts,
} from "@c4visual/api-contract";
import { z } from "zod";
import type { Principal } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import {
  knowledgePages,
  knowledgeSources,
  knowledgeStates,
  knowledgeTables,
} from "../db/schema.ts";
import { rowOf as tableRow } from "../knowledge/dictionary.ts";
import { type KnowledgeEntrance, pageRow } from "../knowledge/entrance.ts";
import type { KnowledgeSourceService } from "../knowledge/sources.ts";
import { DEMO_TRANSPORT, type DemoLog } from "./load-demo.ts";

// The demo company's knowledge sources (ADR-0053, #668): finished pages and tables beside the demo layer, made by `scripts/demo-knowledge.mjs`. A load brings
// them in through the service and the entrance a person uses, without the knowledge container.

const DemoSource = z.strictObject({
  element: ElementKeySchema,
  facts: KnowledgeSourceFacts,
  basis: KnowledgeBasisRequest,
  ai: z.boolean(),
  pages: z.array(KnowledgePageInput).optional(),
  tables: z.array(DictionaryTable).optional(),
});

export type DemoSource = z.infer<typeof DemoSource>;

/** The sources in `<dir>/knowledge/*.json`, by file name. A layer without that folder has none. */
export async function readDemoKnowledge(dir: string): Promise<readonly DemoSource[]> {
  const folder = join(resolve(dir), "knowledge");
  const names = await readdir(folder).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const sources: DemoSource[] = [];
  for (const name of names.filter((file) => file.endsWith(".json")).sort())
    sources.push(DemoSource.parse(JSON.parse(await readFile(join(folder, name), "utf8"))));
  return sources;
}

export interface DemoKnowledgeDependencies {
  readonly sources: Pick<
    KnowledgeSourceService,
    "create" | "setBasis" | "setAi" | "openState" | "delete"
  >;
  readonly entrance: Pick<KnowledgeEntrance, "open" | "addBatch" | "addTables" | "end" | "use">;
}

/**
 * Brings the sources in after the demo company, as the admin who loads it. The company stands whatever happens here: a source that fails, for example at a
 * limit that is set lower, is taken away again and logged.
 */
export async function loadDemoKnowledge(
  deps: DemoKnowledgeDependencies,
  principal: Principal,
  demo: readonly DemoSource[],
  log: DemoLog,
): Promise<void> {
  for (const source of demo) {
    const { name } = source.facts;
    try {
      await loadSource(deps, principal, source);
      log.info({ source: name }, "demo knowledge source");
    } catch (error) {
      log.error({ err: error, source: name }, "demo knowledge source not loaded");
    }
  }
}

async function loadSource(
  { sources, entrance }: DemoKnowledgeDependencies,
  principal: Principal,
  { element, facts, basis, ai, pages = [], tables }: DemoSource,
): Promise<void> {
  const { id } = await sources.create(principal, DEMO_TRANSPORT, {
    ...facts,
    element,
    ref: "main",
  });
  try {
    await sources.setBasis(principal, DEMO_TRANSPORT, id, basis);
    await sources.setAi(principal, DEMO_TRANSPORT, id, ai);
    const by = { kind: "person", userId: principal.userId } as const;
    const state = await entrance.open(id, by, { uploaded: false });
    let number = 0;
    for (const part of partsOf(pages, KNOWLEDGE_BATCH_LIMITS.pages)) {
      number += 1;
      const answer = await entrance.addBatch(state, number, { pages: part, stays: [], unread: [] });
      if (!("stored" in answer) || answer.status !== "filling")
        throw new Error(`Part ${number}: ${JSON.stringify(answer)}`);
    }
    if (tables !== undefined) {
      const rest = {
        unread: {},
        unreadExamples: [],
        cut: 0,
        ignoredColumns: [],
        ignoredSheets: [],
      };
      for (const part of [
        ...partsOf(tables, DICTIONARY_LIMITS.tables).map((tables) => ({ tables })),
        rest,
      ]) {
        number += 1;
        const answer = await entrance.addTables(state, number, part);
        if (answer !== "stored") throw new Error(`Part ${number}: ${answer}`);
      }
    }
    await entrance.end(state, "complete");
    // As in a login session: an API token may load the demo, but it sees no prepared state.
    const reader = { principal: { ...principal, tokenId: null } };
    const { changedAt, live, pages: stored } = await sources.openState(reader, id);
    // A page that is checked too slowly is left out without a word, and this one would not be the demo's then.
    const expected = pages.length + (tables?.length ?? 0);
    if (stored !== expected) throw new Error(`${stored} of ${expected} pages and tables`);
    await entrance.use(principal, DEMO_TRANSPORT, id, { state, changedAt, live });
  } catch (error) {
    await sources.delete(principal, DEMO_TRANSPORT, id);
    throw error;
  }
}

const partsOf = <Item>(items: readonly Item[], size: number): Item[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, at) =>
    items.slice(at * size, (at + 1) * size),
  );

/**
 * Whether the database holds no knowledge source but those of `demo`, each with exactly its pages or tables. One that is missing counts for nothing, and
 * neither does one of them that is deleted or never came into use, after a load that failed or was cut off: nobody can read it.
 */
export async function holdsOnlyDemoKnowledge(
  db: Database,
  demo: readonly DemoSource[],
): Promise<boolean> {
  const sources = await db.select().from(knowledgeSources);
  const expected = new Map(demo.map((one) => [`${one.element} ${one.facts.name}`, one]));
  const inUse = new Map<string, { readonly state: string; readonly source: DemoSource }>();
  const unread = new Set<string>();
  for (const row of sources) {
    const source = expected.get(`${row.element} ${row.name}`);
    if (source === undefined) return false;
    if (row.deletedAt !== null || row.liveState === null) {
      unread.add(row.id);
      continue;
    }
    // Described as in the demo, and each only once.
    if ([...inUse.values()].some((one) => one.source === source)) return false;
    const facts = Object.entries(source.facts);
    if (!facts.every(([name, value]) => row[name as keyof typeof row] === value)) return false;
    inUse.set(row.id, { state: row.liveState, source });
  }
  const states = await db
    .select({ id: knowledgeStates.id, source: knowledgeStates.source })
    .from(knowledgeStates);
  if (!states.every(({ id, source }) => unread.has(source) || inUse.get(source)?.state === id))
    return false;
  const { source, reference, fingerprint } = knowledgePages;
  const pages = await db
    .select({ source, name: reference, content: fingerprint })
    .from(knowledgePages);
  const tables = await db
    .select({
      source: knowledgeTables.source,
      name: knowledgeTables.key,
      content: knowledgeTables.fingerprint,
    })
    .from(knowledgeTables);
  const stored = [...pages, ...tables].filter((one) => !unread.has(one.source));
  const contents = new Set(stored.map(contentKey));
  const own = [...inUse].flatMap(
    ([
      id,
      {
        source: { pages = [], tables = [] },
      },
    ]) => [
      ...pages.map((page) => pageRow(id, page, [])).map((row) => ({ ...row, name: row.reference })),
      ...tables.map((table) => tableRow(id, table)).map((row) => ({ ...row, name: row.key })),
    ],
  );
  return (
    own.length === contents.size &&
    own.every(({ source, name, fingerprint: content }) =>
      contents.has(contentKey({ source, name, content })),
    )
  );
}

const contentKey = (one: { source: string; name: string; content: string }) =>
  JSON.stringify([one.source, one.name, one.content]);
