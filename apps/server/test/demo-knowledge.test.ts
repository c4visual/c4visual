// The demo company's knowledge sources (#668): they come in without the container, one that fails leaves nothing behind, and a public demo tells its own
// from any other.
import type { CompanyModel } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { beforeAll, expect, test } from "vitest";
import {
  knowledgePages,
  knowledgeSources,
  knowledgeStates,
  knowledgeTables,
} from "../src/db/schema.ts";
import {
  type DemoSource,
  holdsOnlyDemoKnowledge,
  loadDemoKnowledge,
  readDemoKnowledge,
} from "../src/demo/demo-knowledge.ts";
import { KnowledgeSourceService } from "../src/knowledge/sources.ts";
import { DEMO_DIR } from "./demo-company.ts";
import { useTestServer } from "./helpers.ts";
import { KNOWLEDGE_URL, knowledgeWorld } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
let demo: readonly DemoSource[];
beforeAll(async () => {
  demo = await readDemoKnowledge(DEMO_DIR);
});

async function world(
  toLoad: readonly DemoSource[],
  { dictionaryColumns = 5000, tokenId = null as string | null } = {},
) {
  const w = await knowledgeWorld(startServer, { limits: { dictionaryColumns } });
  const { db } = w.server;
  const recordAudit = async () => {};
  const model = { elements: { "element:erp": { kind: "system" } } } as unknown as CompanyModel;
  const sources = new KnowledgeSourceService({
    ...{ db, recordAudit, model: async () => model, hasRef: async () => true },
    pictures: { drop: async () => {} } as never,
  });
  const failed: unknown[] = [];
  const log = { info: () => {}, error: (one: object) => failed.push(one) };
  const principal = { userId: w.expert.userId, role: "admin", tokenId } as never;
  await loadDemoKnowledge({ sources, entrance: w.entrance }, principal, toLoad, log as never);
  return { ...w, db, failed };
}

test("the wiki and the list of tables are in use, and count as the demo's own", async () => {
  const w = await world(demo);
  expect(w.failed).toEqual([]);
  const list = `${KNOWLEDGE_URL}?ref=main&element=element:erp`;
  const { json } = await w.call(await w.token(), "GET", list);
  type Listed = { name: string; details: { live: { pages: number } } };
  expect(json.sources.map(({ name, details }: Listed) => [name, details.live.pages])).toEqual([
    ["Beispiel ERP: Wiki des Herstellers (deutsch)", 14],
    ["Beispiel ERP: Wiki des Herstellers (englisch)", 46],
    ["ERP-Datenbank", 300],
  ]);
  expect(await holdsOnlyDemoKnowledge(w.db, demo)).toBe(true);
});

test("anything else in them or beside them is not the demo's own", async () => {
  // The smallest source and one table, which is enough.
  const [dictionary, wiki] = demo.map(({ tables, ...source }) => ({
    ...source,
    ...(tables === undefined ? {} : { tables: tables.slice(0, 1) }),
  }));
  const own = [dictionary, wiki].flatMap((one) => one ?? []);
  const w = await world(own);
  const isOwn = () => holdsOnlyDemoKnowledge(w.db, own);
  expect([w.failed, own.length, await isOwn()]).toEqual([[], 2, true]);
  const change = async (table: typeof knowledgePages | typeof knowledgeTables) => {
    const [row] = await w.db.select().from(table).limit(1);
    const { id = 0, fingerprint = "" } = row ?? {};
    await w.db.update(table).set({ fingerprint: "x" }).where(eq(table.id, id));
    expect(await isOwn()).toBe(false);
    await w.db.update(table).set({ fingerprint }).where(eq(table.id, id));
  };
  await change(knowledgePages);
  await change(knowledgeTables);
  const [source] = await w.db.select().from(knowledgeSources).limit(1);
  const { id = "", licence = null } = source ?? {};
  for (const words of [{ licence: "Firma GmbH" }, { name: "Andere", deletedAt: new Date() }]) {
    await w.db.update(knowledgeSources).set(words).where(eq(knowledgeSources.id, id));
    expect(await isOwn(), Object.keys(words)[0]).toBe(false);
    const before = { licence, name: source?.name ?? "", deletedAt: null };
    await w.db.update(knowledgeSources).set(before).where(eq(knowledgeSources.id, id));
  }
  expect(await isOwn()).toBe(true);
  await w.source("Noch eine");
  expect(await isOwn()).toBe(false);
});

test("a source over a limit is taken away again, the others come in, and a public demo still starts", async () => {
  const some = demo.filter(({ facts }) => facts.language === "de");
  const w = await world(some, { dictionaryColumns: 100 });
  expect(w.failed).toMatchObject([{ source: "ERP-Datenbank" }]);
  const rows = await w.db.select().from(knowledgeSources);
  expect(rows.filter(({ deletedAt }) => deletedAt === null)).toHaveLength(1);
  // Before anything was tidied up, which only a started server does.
  expect(await holdsOnlyDemoKnowledge(w.db, demo)).toBe(true);
  // Nor does one that a crash left half filled stand in the way.
  await w.db
    .update(knowledgeSources)
    .set({ deletedAt: null })
    .where(eq(knowledgeSources.name, "ERP-Datenbank"));
  expect(await holdsOnlyDemoKnowledge(w.db, demo)).toBe(true);
});

const germanWiki = () =>
  demo.filter(({ facts }) => facts.kind === "wiki" && facts.language === "de");

test("an admin's API token loads them too", async () => {
  const w = await world(germanWiki(), { tokenId: "00000000-0000-4000-8000-000000000001" });
  expect(w.failed).toEqual([]);
  expect(await w.db.$count(knowledgeStates, eq(knowledgeStates.status, "live"))).toBe(1);
});

test("a page that went missing on the way counts as a failure", async () => {
  // The test's checker takes too long with this text.
  const slow = germanWiki().map(({ pages = [], ...source }) => ({
    ...source,
    pages: pages.map((page, at) => (at === 0 ? { ...page, text: "slow" } : page)),
  }));
  const w = await world(slow);
  expect(w.failed).toMatchObject([{ err: { message: "13 of 14 pages and tables" } }]);
});
