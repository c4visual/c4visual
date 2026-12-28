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
    const { changedAt, live } = await sources.openState({ principal }, id);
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

/** Whether the database holds no knowledge source but those of `demo`, each with exactly its pages or tables. One that is missing counts for nothing. */
export async function holdsOnlyDemoKnowledge(
  db: Database,
  demo: readonly DemoSource[],
): Promise<boolean> {
  const sources = await db.select().from(knowledgeSources);
  const expected = new Map(demo.map((one) => [`${one.element} ${one.facts.name}`, one]));
  const known = new Map<string, DemoSource>();
  for (const row of sources) {
    const key = `${row.element} ${row.name}`;
    const one = expected.get(key);
    const facts = one && Object.entries(one.facts);
    // Each only once, in use, and described as in the demo.
    if (one === undefined || row.deletedAt !== null || row.liveState === null) return false;
    if (!facts?.every(([name, value]) => row[name as keyof typeof row] === value)) return false;
    expected.delete(key);
    known.set(row.id, one);
  }
  const live = new Set(sources.map(({ liveState }) => liveState));
  const states = await db.select({ id: knowledgeStates.id }).from(knowledgeStates);
  if (!states.every(({ id }) => live.has(id))) return false;
  const contents = new Set([
    ...(
      await db
        .select({
          source: knowledgePages.source,
          name: knowledgePages.reference,
          content: knowledgePages.fingerprint,
        })
        .from(knowledgePages)
    ).map(contentKey),
    ...(
      await db
        .select({
          source: knowledgeTables.source,
          name: knowledgeTables.key,
          content: knowledgeTables.fingerprint,
        })
        .from(knowledgeTables)
    ).map(contentKey),
  ]);
  const own = [...known].flatMap(([source, { pages = [], tables = [] }]) => [
    ...pages.map((page) => {
      const { reference, fingerprint } = pageRow(source, page, []);
      return contentKey({ source, name: reference, content: fingerprint });
    }),
    ...tables.map((table) => {
      const { key, fingerprint } = tableRow(source, table);
      return contentKey({ source, name: key, content: fingerprint });
    }),
  ]);
  return own.length === contents.size && own.every((key) => contents.has(key));
}

const contentKey = (one: { source: string; name: string; content: string }) =>
  JSON.stringify([one.source, one.name, one.content]);
