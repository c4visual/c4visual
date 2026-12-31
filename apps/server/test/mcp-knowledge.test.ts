// Knowledge sources and dictionaries over /mcp (ADR-0053 §6, #667): the answer "no" counts for a token and for a session, from the next call on, and a version
// decides which systems there are. What the tools make of it: packages/mcp/test/knowledge-tools.test.ts. Every name is invented.
import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { pageKey } from "../src/knowledge/entrance.ts";
import { refsMovedOutside } from "./git-seed.ts";
import { useTestServer } from "./helpers.ts";
import { batch, besideTheServer, KNOWLEDGE_URL, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

async function world() {
  const w = await knowledgeWorld(startServer);
  type Who = Parameters<typeof w.call>[0];
  const ask = async (who: Who, name: string, args: Record<string, unknown> = {}) => {
    const { raw } = await w.call(
      who,
      "POST",
      "/mcp?lang=en",
      { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
      { accept: "application/json, text/event-stream" },
    );
    expect(raw.statusCode, raw.body).toBe(200);
    const text = raw.json().result.content[0].text as string;
    // biome-ignore lint/suspicious/noExplicitAny: tests read arbitrary JSON answers.
    return { text, json: JSON.parse(text) as any };
  };
  const open = (id: string, ai: boolean) => w.call(w.expert, "PUT", `${id}/ai`, { ai });
  const manual = await w.source("Handbuch");
  await w.prepare(manual.id, [
    batch([
      page("start", {
        text: `Streng geheim [Weiter](page:${pageKey("unten")})`,
        title: "Geheimer Titel",
      }),
      page("unten", { parent: "start" }),
    ]),
  ]);
  await w.use(manual.id);
  const list = await w.source("Tabellen", "element:erp", "dictionary");
  const state = await w.entrance.open(list.id, w.by(), { uploaded: true });
  const column = { name: "KUNDEN_NR", type: "int", key: true, description: "Geheimes Feld" };
  const names = { database: null, schema: "dbo", name: "KOPF" };
  await w.entrance.addTables(state, 1, { tables: [{ ...names, columns: [column] }] });
  await w.entrance.addTables(state, 2, {
    ...{ unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] },
  });
  await w.entrance.end(state, "complete");
  await w.use(list.id);
  return { ...w, ask, open, manual: manual.id, list: list.id };
}

test("a no closes a source for tokens and sessions alike, a yes opens it, and each counts at once", async () => {
  const w = await world();
  const key = await w.addressOf(w.manual, "start");
  const { json } = await w.call(w.viewer, "POST", `${w.list}/tables/search`, { text: "kopf" });
  const table = json.tables[0].key;
  const readAll = async (who: Parameters<typeof w.call>[0]) => [
    await w.ask(who, "list_knowledge_sources"),
    await w.ask(who, "get_element", { key: "element:erp" }),
    await w.ask(who, "get_knowledge_page", { source: w.manual, page: key }),
    await w.ask(who, "search_tables", { text: "kunden" }),
    await w.ask(who, "get_table", { source: w.list, table }),
  ];
  const clients = [w.expert, await w.token()];
  const isClosed = async () => {
    for (const who of clients) {
      const answers = await readAll(who);
      const all = answers.map(({ text }) => text).join("\n");
      expect(all).not.toMatch(/[Gg]eheim|KUNDEN_NR|KOPF|dictionary|"pages"|"tables"/);
      for (const at of [2, 4]) expect(answers[at]?.json.error.code).toBe("knowledge_not_for_ai");
      expect(answers[0]?.json.sources).toMatchObject([
        { name: "Handbuch", notForAi: true },
        { name: "Tabellen", notForAi: true },
      ]);
      expect(answers[1]?.json.knowledge).toHaveLength(2);
      expect(answers[3]?.json).toMatchObject({ dictionaries: [], notForAi: [{}, {}] });
    }
  };
  await isClosed();
  await w.open(w.manual, true);
  await w.open(w.list, true);
  for (const who of clients) {
    const [sources, , read, found, one] = (await readAll(who)).map(({ json }) => json);
    expect(sources.sources).toMatchObject([
      { kind: "wiki", state: "not-approved", pages: 2 },
      { kind: "dictionary", tables: 1, columns: 1 },
    ]);
    expect(read).toMatchObject({
      page: {
        ...{
          title: "Geheimer Titel",
          address: `http://localhost:3000/r/main/e/knowledge/${w.manual}/${key}`,
        },
        original: { url: "https://wiki.example.com/start" },
      },
      below: [{ title: "Seite unten" }],
    });
    const below = await w.addressOf(w.manual, "unten");
    expect(read.foreignText).toBe(`> Streng geheim [Weiter](page:${below})`);
    expect(found.dictionaries[0]).toMatchObject({ total: 1, tables: [{ table, name: "KOPF" }] });
    expect(one).toMatchObject({ name: "KOPF", columns: [{ name: "KUNDEN_NR", key: true }] });
  }
  await w.open(w.manual, false);
  await w.open(w.list, false);
  await isClosed();
});

test("a prepared state is never seen over MCP, not even by who made it", async () => {
  const w = await world();
  await w.open(w.manual, true);
  await w.open(w.list, true);
  await w.prepare(w.manual, [batch([page("neu", { title: "Vorbereitet" })])]);
  const state = await w.entrance.open(w.list, w.by(), { uploaded: true });
  const column = { name: "VORBEREITET", type: null, key: null, description: null };
  const names = { database: null, schema: null, name: "NEU" };
  await w.entrance.addTables(state, 1, { tables: [{ ...names, columns: [column] }] });
  const key = await w.addressOf(w.manual, "neu", true);
  const { json } = await w.call(w.expert, "GET", `${w.manual}/pages/${key}?prepared=true`);
  expect(json.title).toBe("Vorbereitet");
  const read = await w.ask(w.expert, "get_knowledge_page", { source: w.manual, page: key });
  expect(read.json.error.code).toBe("not_found");
  for (const { text } of [
    await w.ask(w.expert, "list_knowledge_sources"),
    await w.ask(w.expert, "get_element", { key: "element:erp" }),
    await w.ask(w.expert, "get_knowledge_page", { source: w.manual }),
  ]) {
    expect(text).not.toMatch(/vorbereitet|maintenance|prepared/i);
  }
  const found = await w.ask(w.expert, "search_tables", { text: "vorbereitet" });
  expect(found.json.dictionaries[0].total).toBe(0);
});

test("a manual of a system that only a scenario has is found there and not on main", async () => {
  const w = await world();
  const workspace = await besideTheServer(w.server);
  const made = await workspace.createBranch("scenario/neu", "main");
  if (made.status !== "created") throw new Error(made.status);
  await workspace.commit({
    ...{ ref: "scenario/neu", expectedParent: made.commit, message: "x" },
    changes: { upsert: new Map([["catalog/neu.c4v", 'system wms "WMS" { category wms }\n']]) },
    author: { name: "Jörg", email: "joerg@example.invalid" },
  });
  const { json: source } = await w.call(w.expert, "POST", KNOWLEDGE_URL, {
    ...{ kind: "files", publisher: "vendor", version: null, language: null, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false },
    ...{ name: "Handbuch WMS", element: "element:wms", ref: "scenario/neu" },
  });
  await w.call(w.expert, "PUT", `${source.id}/basis`, { basis: "licence", text: "CC0" });
  await w.open(source.id, true);
  await w.prepare(source.id, [batch([page("start")])]);
  await w.use(source.id);
  const args = { source: source.id, page: await w.addressOf(source.id, "start") };
  const there = await w.ask(w.viewer, "get_knowledge_page", { ref: "scenario/neu", ...args });
  expect(there.json.source).toMatchObject({ name: "Handbuch WMS", element: "element:wms" });
  const here = await w.ask(w.viewer, "get_knowledge_page", args);
  expect(here.json.error.code).toBe("not_found");
  expect((await w.ask(w.viewer, "list_knowledge_sources")).text).not.toContain("WMS");
});

test("the demo company has none of the install's sources, by its name and by its commit", async () => {
  const w = await world();
  await w.open(w.manual, true);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", w.server.repoPath, ...args], { encoding: "utf8" }).trim();
  const person = ["-c", "user.name=Demo", "-c", "user.email=demo@example.invalid"];
  // The same files, so the same keys, in a history of its own.
  const demo = git(...person, "commit-tree", "refs/heads/main^{tree}", "-m", "Demo");
  git("update-ref", "refs/demo/main", demo);
  refsMovedOutside(w.server.repoPath);
  const main = git("rev-parse", "refs/heads/main");
  const page = await w.addressOf(w.manual, "start");
  for (const [ref, count, code] of [
    ["demo/main", 0, "not_found"],
    [demo, 0, "not_found"],
    [main, 2, undefined],
    ["main", 2, undefined],
  ] as const) {
    const { json } = await w.ask(w.viewer, "list_knowledge_sources", { ref });
    expect(json.total, ref).toBe(count);
    const read = await w.ask(w.viewer, "get_knowledge_page", { ref, source: w.manual, page });
    expect(read.json.error?.code, ref).toBe(code);
  }
});

test("a sign that PostgreSQL refuses and a made-up place are the client's mistake, not a failure", async () => {
  const w = await world();
  await w.open(w.manual, true);
  await w.open(w.list, true);
  const { json } = await w.ask(w.viewer, "get_knowledge_page", {
    ...{ source: w.manual, cursor: "below.0-zz" },
  });
  expect(json.error.code).toBe("invalid_cursor");
  const call = { name: "search_tables", arguments: { text: "a\u0000bc" } };
  const { raw } = await w.call(
    w.viewer,
    "POST",
    "/mcp",
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: call },
    { accept: "application/json, text/event-stream" },
  );
  expect(raw.body).toContain("Expected one line");
});
