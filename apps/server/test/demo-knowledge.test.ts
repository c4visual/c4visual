// The demo company's knowledge sources (#668): they come in without the container, one that fails leaves nothing behind, and a public demo tells its own
// from any other.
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
  readDemoKnowledge,
} from "../src/demo/demo-knowledge.ts";
import { requireNoForeignAppData } from "../src/demo/public-demo-content.ts";
import { DEMO_DIR } from "./demo-company.ts";
import { demoKnowledgeWorld } from "./demo-knowledge-world.ts";
import { useTestServer } from "./helpers.ts";
import { KNOWLEDGE_URL } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
let demo: readonly DemoSource[];
beforeAll(async () => {
  demo = await readDemoKnowledge(DEMO_DIR);
});

const world = (
  toLoad: readonly DemoSource[],
  options: Parameters<typeof demoKnowledgeWorld>[2] = {},
) => demoKnowledgeWorld(startServer, toLoad, options);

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

test("the manual and the slides are in use as if a person had brought them in", async () => {
  const files = demo.filter((source) => source.files !== undefined);
  const w = await world(files);
  expect([w.failed, files.length]).toEqual([[], 2]);
  const rows = await w.db.select().from(knowledgeSources).orderBy(knowledgeSources.element);
  const [crm, mes] = rows.map(({ id }) => id);
  // A new edition finds the old one, which would stay or be replaced by one of the same name.
  const { json } = await w.call(w.expert, "GET", `${mes}/files`);
  expect(json.open).toBeNull();
  expect(json.inUse).toMatchObject([{ name: "mes-manual-de.pdf", edition: "2026-03-01" }]);
  expect(json.confirmed).toMatchObject({ files: [{ name: "mes-manual-de.pdf" }] });
  expect(await w.titles(crm ?? "")).toEqual(["CRM: Grundlagen für den Außendienst"]);
  // The page of the emergency forms is a scan: it shows the picture and says so.
  const address = await w.addressOf(mes ?? "", "mes-manual-de.pdf#9");
  const scan = (await w.call(w.viewer, "GET", `${mes}/pages/${address}`)).json;
  expect(JSON.stringify(scan)).toContain('"scanned"');
  const [hash] = [...(files.find((one) => one.element === "element:mes")?.pictures?.keys() ?? [])];
  expect(JSON.stringify(scan)).toContain(hash);
  const picture = await w.call(w.viewer, "GET", `${mes}/pictures/${hash}`);
  expect([picture.status, picture.raw.headers["content-type"]]).toEqual([200, "image/png"]);
  // A public demo starts with them, their pictures included, and with nothing else.
  expect(await holdsOnlyDemoKnowledge(w.db, demo)).toBe(true);
  await expect(requireNoForeignAppData(w.db, [], demo)).resolves.toBeUndefined();
  const others = demo.map(({ pictures: _, ...source }) => source);
  await expect(requireNoForeignAppData(w.db, [], others)).rejects.toThrow("pictures of documents");
});

test("an AI client reads each of them over MCP, because the demo says yes to it", async () => {
  const w = await world(demo);
  const client = await w.token();
  const ask = async (name: string, args: object) => {
    const { raw } = await w.call(
      client,
      "POST",
      "/mcp?lang=en",
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      { accept: "application/json, text/event-stream" },
    );
    return JSON.parse(raw.json().result.content[0].text);
  };
  const { sources } = await ask("list_knowledge_sources", {});
  expect(sources).toHaveLength(demo.length);
  const idOf = (start: string) =>
    sources.find(({ name }: { name: string }) => name.startsWith(start)).source;
  for (const [start, reference, says] of [
    ["Beispiel ERP: Wiki des Herstellers (englisch)", "en/purchasing/error-ek-2140", "EK-2140"],
    ["Beispiel ERP: Wiki des Herstellers (deutsch)", "de/grundlagen/vertretung", "Vertretung"],
    ["Beispiel MES", "mes-manual-de.pdf#4", "S23"],
    ["Beispiel CRM", "crm-grundlagen-de.pptx#6", "CRM-E19"],
  ] as const) {
    const source = idOf(start);
    const page = await w.addressOf(source, reference);
    expect(JSON.stringify(await ask("get_knowledge_page", { source, page })), start).toContain(
      says,
    );
  }
  const tables = await ask("search_tables", { text: "AUSSCHUSSGRUND" });
  expect(JSON.stringify(tables)).toContain("RUECKMELDUNG");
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
  const some = demo.filter(({ files, facts }) => files === undefined && facts.language === "de");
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
  expect(w.failed).toMatchObject([{ err: { message: "13 of 14 pages and tables, 1 unread" } }]);
});

test("so does a file with such a page or without its picture, and a public demo still starts", async () => {
  const manual = demo.filter(({ element }) => element === "element:mes");
  const slow = manual.map(({ files = [], ...source }) => ({
    ...source,
    files: files.map((file) => ({
      ...file,
      pages: file.pages.map((page, at) => (at === 1 ? { ...page, text: "slow" } : page)),
    })),
  }));
  const w = await world([...slow, ...manual.map((source) => ({ ...source, pictures: new Map() }))]);
  expect(w.failed).toMatchObject([
    { err: { message: "11 of 11 pages and tables, 1 unread" } },
    { source: "Beispiel MES: Bedienhandbuch" },
  ]);
  expect(await w.db.$count(knowledgeStates, eq(knowledgeStates.status, "live"))).toBe(0);
  await expect(requireNoForeignAppData(w.db, [], demo)).resolves.toBeUndefined();
});
