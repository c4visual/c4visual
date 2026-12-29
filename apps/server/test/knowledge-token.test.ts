// Every route of the knowledge base that an API token may call (ADR-0053 §6, #667): with a "no" to AI it gives the source's name and nothing else, before
// somebody says yes and after they took it back. `docs/model/expert-tools.md` lists the same routes.
import { ROUTES, type RouteDescriptor } from "@c4visual/api-contract";
import { expect, test } from "vitest";
import * as files from "./fixtures/pictures.ts";
import { useTestServer } from "./helpers.ts";
import { batch, KNOWLEDGE_URL, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

/** What a token of the scope `read` may call. */
const OPEN = [
  ...["knowledgeSources", "knowledgeSource", "knowledgeTree", "knowledgePage"],
  ...["searchKnowledge", "searchDictionary", "dictionaryTable", "knowledgePicture"],
];

test("a token may call eight routes of the knowledge base", () => {
  const routes = Object.entries(ROUTES as Readonly<Record<string, RouteDescriptor>>)
    .filter(([, { path }]) => path.startsWith("/api/v1/knowledge/"))
    .filter(([, { tokenScope }]) => tokenScope !== "none")
    .map(([name]) => name);
  expect(routes.sort()).toEqual([...OPEN].sort());
});

test("with a no each of them gives a token the name of the source and nothing else", async () => {
  const w = await knowledgeWorld(startServer);
  const manual = (await w.source("Handbuch")).id;
  const state = await w.entrance.open(manual, w.by(), { uploaded: false });
  const picture = await w.entrance.addPicture(state, Buffer.from(files.png, "base64"));
  if (!("hash" in picture)) throw new Error("not stored");
  const text = `Geheimer Text ![Maske](picture:${picture.hash})`;
  await w.entrance.addBatch(state, 1, batch([page("a", { title: "Geheimer Titel", text })]));
  await w.entrance.end(state, "complete");
  await w.use(manual);
  const list = (await w.source("Tabellen", "element:erp", "dictionary")).id;
  const tables = await w.entrance.open(list, w.by(), { uploaded: true });
  const column = { name: "GEHEIM_NR", type: "int", key: true, description: null };
  const names = { database: null, schema: "dbo", name: "GEHEIM" };
  await w.entrance.addTables(tables, 1, { tables: [{ ...names, columns: [column] }] });
  await w.entrance.addTables(tables, 2, {
    ...{ unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] },
  });
  await w.entrance.end(tables, "complete");
  await w.use(list);

  const find = { text: "geheim" };
  const table = (await w.call(w.viewer, "POST", `${list}/tables/search`, find)).json.tables[0].key;
  const key = await w.addressOf(manual, "a");
  const token = await w.token();
  const closed = { ai: false, details: null, element: "element:erp" };
  const named = [
    { ...closed, id: manual, name: "Handbuch" },
    { ...closed, id: list, name: "Tabellen" },
  ];
  const nothing = { hits: [], more: false };
  const refused = { code: "knowledge_not_for_ai" };
  const search = "/api/v1/knowledge/search";
  const calls: Readonly<Record<string, readonly ["GET" | "POST", string, unknown?, unknown?]>> = {
    knowledgeSources: ["GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`, { sources: named }],
    knowledgeSource: ["GET", manual, named[0]],
    knowledgeTree: ["GET", `${manual}/pages`, refused],
    knowledgePage: ["GET", `${manual}/pages/${key}`, refused],
    knowledgePicture: ["GET", `${manual}/pictures/${picture.hash}`, refused],
    searchDictionary: ["POST", `${list}/tables/search`, refused, find],
    dictionaryTable: ["GET", `${list}/tables/${table}`, refused],
    searchKnowledge: [
      ...(["POST", search] as const),
      { documents: nothing, tables: nothing, pages: nothing, systems: [] },
      { queries: ["geheim"] },
    ],
  };
  expect(Object.keys(calls).sort()).toEqual([...OPEN].sort());

  const isClosed = async () => {
    for (const [route, [method, url, answer, body]] of Object.entries(calls)) {
      const { json, raw } = await w.call(token, method, url, body);
      expect(json, route).toMatchObject(answer as object);
      expect(raw.body, route).not.toMatch(/geheim/i);
    }
  };
  const setAi = async (ai: boolean) => {
    for (const id of [manual, list]) await w.call(w.expert, "PUT", `${id}/ai`, { ai });
  };
  await isClosed();
  await setAi(true);
  for (const [route, [method, url, , body]] of Object.entries(calls)) {
    const { status, json, raw } = await w.call(token, method, url, body);
    expect(status, route).toBe(200);
    if (route === "knowledgePicture") expect(raw.headers["content-type"]).toBe("image/png");
    else expect(JSON.stringify(json), route).toMatch(/geheim|"details":\{/i);
  }
  await setAi(false);
  await isClosed();
});
