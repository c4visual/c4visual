// The data dictionary of a system (#664): storing, comparing, using and finding tables. Every name is invented.
import type { DictionaryColumn, DictionaryTable } from "@c4visual/api-contract";
import { GitWorkspace } from "@c4visual/workspace";
import { expect, test } from "vitest";
import { knowledgeStateTables, knowledgeTables } from "../src/db/schema.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { KNOWLEDGE_URL, knowledgeWorld } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

const column = (name: string, facts: Partial<DictionaryColumn> = {}): DictionaryColumn => ({
  name,
  type: "int",
  key: false,
  description: null,
  ...facts,
});
const table = (
  name: string,
  columns: readonly DictionaryColumn[],
  schema = "dbo",
): DictionaryTable => ({
  database: "ERP",
  schema,
  name,
  columns: [...columns],
});
const REST = { unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] };

async function world(options: Parameters<typeof knowledgeWorld>[1] = {}) {
  const w = await knowledgeWorld(startServer, options);
  const { id } = await w.source("Datenbank", "element:erp", "dictionary");
  const fill = async (tables: readonly DictionaryTable[], rest: object = REST) => {
    const state = await w.entrance.open(id, w.by(), { uploaded: true });
    expect(await w.entrance.addTables(state, 1, { tables })).toBe("stored");
    expect(await w.entrance.addTables(state, 2, rest)).toBe("stored");
    await w.entrance.end(state, "complete");
    return state;
  };
  const find = async (text: string, who: Parameters<typeof w.call>[0] = w.viewer) =>
    (await w.call(who, "POST", `${id}/tables/search`, { text })).json;
  return { ...w, id, fill, find };
}

test("a list is seen by who uploaded it, and by all once it is used", async () => {
  const w = await world();
  const columns = Array.from({ length: 20 }, (_, at) => column(`F${at}`, { key: at === 0 }));
  await w.fill([table("KOPF", columns)], {
    ...REST,
    unread: { twice: 1 },
    unreadExamples: [{ sheet: null, row: 7, code: "twice" }],
    ignoredColumns: ["Zeilen"],
  });
  const other = await sessionFor(w.server, [{ role: "expert" }]);
  expect((await w.call(other, "GET", `${w.id}/state`)).status).toBe(404);
  expect((await w.call(w.viewer, "POST", `${w.id}/tables/search`, {})).status).toBe(404);
  expect((await w.call(w.expert, "GET", `${w.id}/state`)).json).toMatchObject({
    pages: 1,
    dictionary: {
      added: { tables: 1, columns: 20, examples: [{ name: "KOPF" }] },
      columns: 20,
      places: [{ database: "ERP", schema: "dbo", tables: 1 }],
      unread: { twice: 1 },
      ignoredColumns: ["Zeilen"],
    },
  });
  expect((await w.use(w.id)).json.details.live).toMatchObject({
    pages: 1,
    dictionary: { columns: 20, placeCount: 1 },
  });
  const found = await w.find("kopf");
  expect(found).toMatchObject({
    total: 1,
    tables: [{ name: "KOPF", columns: 20, match: "table" }],
  });
  const { json } = await w.call(w.viewer, "GET", `${w.id}/tables/${found.tables[0].key}`);
  expect(json).toMatchObject({ database: "ERP", schema: "dbo", name: "KOPF", columns });
});

test("the preview says what is new, changed and gone, and a table keeps its address", async () => {
  const w = await world();
  await w.fill([
    table("SAME", [column("A")]),
    table("OTHER", [column("A"), column("B"), column("C")]),
    table("GONE", [column("A"), column("B")]),
  ]);
  await w.use(w.id);
  const before = (await w.find("OTHER")).tables[0].key;
  await w.fill([
    table("SAME", [column("A")]),
    table("OTHER", [column("A"), column("B", { type: "char(4)" }), column("D"), column("E")]),
    table("NEW", [column("A")]),
  ]);
  expect((await w.call(w.expert, "GET", `${w.id}/state`)).json.dictionary).toMatchObject({
    added: { tables: 1, columns: 3, examples: [{ name: "NEW" }] },
    changed: { tables: 1, columns: 1, examples: [{ name: "OTHER" }] },
    gone: { tables: 1, columns: 3, examples: [{ name: "GONE" }] },
    same: 1,
    columns: 6,
  });
  await w.use(w.id);
  expect((await w.find("OTHER")).tables[0].key).toBe(before);
  expect(await w.find("GONE")).toMatchObject({ total: 0, tables: [] });
  // The table that stayed is stored once; the two that nobody uses any more go with their state.
  expect(await w.server.db.$count(knowledgeTables)).toBe(5);
  await new KnowledgeTidy({ db: w.server.db, pictures: { drop: async () => {} } } as never).run();
  expect(await w.server.db.$count(knowledgeTables)).toBe(3);
  expect(await w.server.db.$count(knowledgeStateTables)).toBe(3);
});

const matches = ({ tables }: { tables: { name: string; match: string }[] }) =>
  tables.map(({ name, match }) => [name, match]);

test("whole names come first, then beginnings, then parts, then words of a description", async () => {
  const w = await world();
  await w.fill([
    table("PARTNER", [column("X", { description: "Art der Kundengruppe" })]),
    table("GROSSKUNDE", [column("X")]),
    table("KUNDENLISTE", [column("X")]),
    table("AUFTRAG", [column("Kunde")]),
    table("ADRESSE", [column("KUNDE", { key: true })]),
    table("Kunde", [column("NR", { key: true })]),
    table("ARTIKEL", [column("KUNDENNUMMER")]),
    table("RABATT", [column("S_KUNDE_NR")]),
    table("LAGER", [column("PLATZ")]),
  ]);
  await w.use(w.id);
  const all = await w.find("kunde");
  expect(matches(all)).toEqual([
    ["Kunde", "table"],
    ["ADRESSE", "key"],
    ["AUFTRAG", "column"],
    ["KUNDENLISTE", "begins"],
    ["ARTIKEL", "begins"],
    ["GROSSKUNDE", "part"],
    ["RABATT", "part"],
    ["PARTNER", "words"],
  ]);
  expect(all.total).toBe(8);
  expect(all.tables[6].found).toEqual([{ name: "S_KUNDE_NR", description: null }]);
  expect(all.tables[7].found).toEqual([{ name: "X", description: "Art der Kundengruppe" }]);
  // Below three letters whole names only.
  expect(matches(await w.find("nr"))).toEqual([["Kunde", "key"]]);
  const first = await w.call(w.viewer, "POST", `${w.id}/tables/search`, {});
  expect(first.json.tables[0]).toMatchObject({ name: "ADRESSE", match: null, found: [] });
});

test("several words all have to be in a table, and a name with a space is one name, too", async () => {
  const w = await world();
  await w.fill([
    table("PREIS", [column("KUNDE"), column("WERT", { description: "Rabatt in Prozent" })]),
    table("KUNDE", [column("NR")]),
    table("STAFFEL", [column("RABATT")]),
    table("LISTE", [column("Kunden Rabatt")]),
  ]);
  await w.use(w.id);
  expect(matches(await w.find("Rabatt Kunde"))).toEqual([
    ["LISTE", "part"],
    ["PREIS", "words"],
  ]);
  expect(matches(await w.find("kunden rabatt"))).toEqual([["LISTE", "column"]]);
});

test("umlauts are letters like others, and signs mean nothing but themselves", async () => {
  const w = await world();
  await w.fill([
    table("Maße", [column("GRÖSSE", { description: "Größe in mm, 100 % genau" })]),
    table("A_B", [column("X")]),
    table("AXB", [column("X")]),
  ]);
  await w.use(w.id);
  expect(matches(await w.find("größe"))).toEqual([["Maße", "words"]]);
  expect(matches(await w.find("MASSE"))).toEqual([]);
  expect(matches(await w.find("a_b"))).toEqual([["A_B", "table"]]);
  for (const text of ["%", "%%%", "'; drop table", "\\", "{a,b}", '"'])
    expect((await w.find(text)).total, text).toBe(0);
});

test("signs belong to a name, and short words count beside others", async () => {
  const w = await world();
  await w.fill([
    table("/BIC/AZSD01", [column("/BIC/ZKUNDE")]),
    table("V$SESSION", [column("KUNDEN-NR", { description: "Datum in Tagen" })]),
  ]);
  await w.use(w.id);
  expect(matches(await w.find("/bic/az"))).toEqual([["/BIC/AZSD01", "begins"]]);
  expect(matches(await w.find("/bic/zk"))).toEqual([["/BIC/AZSD01", "begins"]]);
  for (const text of ["v$sess", "kunden-n"])
    expect(matches(await w.find(text)), text).toEqual([["V$SESSION", "begins"]]);
  expect(matches(await w.find("datum in tagen"))).toEqual([["V$SESSION", "words"]]);
  expect(matches(await w.find("kunden nr"))).toEqual([["V$SESSION", "part"]]);
});

test("a text in very many names finds every table, and a hit names a column for each word", async () => {
  const w = await world({ limits: { dictionaryColumns: 1000 } });
  await w.fill([
    ...Array.from({ length: 6 }, (_, at) =>
      table(
        `T${at}`,
        Array.from({ length: 100 }, (_, index) => column(`DAT_${at}_${index}`)),
      ),
    ),
    table("MARA", [
      ...["DATUM_1", "DATUM_2", "DATUM_3", "DATUM_LETZTE_AENDERUNG"].map((name) => column(name)),
      column("X", { description: "Rabatt" }),
    ]),
  ]);
  await w.use(w.id);
  expect((await w.find("dat")).total).toBe(7);
  expect(matches(await w.find("mara dat"))).toEqual([["MARA", "begins"]]);
  const both = await w.find("dat rabatt");
  expect(matches(both)).toEqual([["MARA", "words"]]);
  expect(both.tables[0].found.map(({ name }: { name: string }) => name)).toEqual([
    "DATUM_1",
    "X",
    "DATUM_2",
  ]);
});

test("a column called exactly like the text or a word of it stands first among those shown", async () => {
  const w = await world();
  const others = ["A_CODE", "B_CODE", "CODE_C"].map((name) => column(name));
  await w.fill([
    table("SALES", [...others, column("CODE", { key: true })]),
    table("STOCK", [...others, column("Code")]),
    table("MIXED", [...others, column("NR"), column("CODE")]),
    table("TWICE", ["Code", "CODE", "code"].map((name) => column(name)).concat(column("RABATT"))),
  ]);
  await w.use(w.id);
  const shown = async (text: string) => {
    const { tables } = await w.find(text);
    return Object.fromEntries(
      tables.map(({ name, found }: { name: string; found: { name: string }[] }) => [
        name,
        found.map((one) => one.name),
      ]),
    );
  };
  expect(await shown("code")).toEqual({
    SALES: ["CODE", "A_CODE", "B_CODE"],
    STOCK: ["Code", "A_CODE", "B_CODE"],
    MIXED: ["CODE", "A_CODE", "B_CODE"],
    TWICE: ["Code", "CODE", "code"],
  });
  // Three that differ in upper and lower case leave room for the other word.
  expect((await shown("code rabatt")).TWICE).toEqual(["Code", "RABATT", "CODE"]);
  expect(await shown("sales code")).toEqual({ SALES: ["CODE", "A_CODE", "B_CODE"] });
  expect((await shown("code nr")).MIXED).toEqual(["CODE", "NR", "A_CODE"]);
  // A beginning before a part, as in the order of the tables.
  expect((await shown("cod")).SALES?.[0]).toBe("CODE_C");
  // Below three letters there are whole names only.
  expect(await shown("nr")).toEqual({ MIXED: ["NR"] });
});

test("a batch is stored once and refused as a whole", async () => {
  const w = await world();
  const state = await w.entrance.open(w.id, w.by(), { uploaded: true });
  const add = (number: number, input: unknown) => w.entrance.addTables(state, number, input);
  expect(await add(2, { tables: [table("A", [column("X")])] })).toBe("refused");
  expect(await add(1, { tables: [table("A", [column("X")])] })).toBe("stored");
  expect(await add(1, { tables: [table("B", [column("X")])] })).toBe("stored");
  for (const wrong of [
    { tables: [] },
    { tables: [{ ...table("B", [column("X")]), rows: 481516 }] },
    { tables: [table("A", [column("X")])] },
    { tables: [table("B", [column("X")]), table("B", [column("X")])] },
    { tables: [table("B", [column("X"), column("X")])] },
    { tables: [table("hid\u200bden", [column("X")])] },
    { tables: [table("B", [column("X", { description: "fdp\u202egnp" })])] },
    { pages: [], stays: [], unread: [] },
  ])
    expect(await add(2, wrong), JSON.stringify(wrong)).toBe("refused");
  expect(await w.entrance.addBatch(state, 2, { pages: [], stays: [], unread: [] })).toEqual({
    refused: { code: "schema" },
  });
  expect(await w.server.db.$count(knowledgeTables)).toBe(1);
});

test("a list over the limit, and one that cannot be used, ends as failed and leaves the one in use", async () => {
  const w = await world({ limits: { dictionaryColumns: 3 } });
  await w.fill([table("A", [column("X")])]);
  await w.use(w.id);
  const attempt = async (...batches: unknown[]) => {
    const state = await w.entrance.open(w.id, w.by(), { uploaded: true });
    let answer = "";
    for (const [at, one] of batches.entries())
      answer = await w.entrance.addTables(state, at + 1, one);
    const { json } = await w.call(w.expert, "GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`);
    return [answer, json.sources[0].details.maintenance];
  };
  expect(
    await attempt(
      { tables: [table("A", [column("X"), column("Y")])] },
      { tables: [table("B", [column("X"), column("Y")])] },
    ),
  ).toMatchObject(["ended", { open: null, failed: { reason: "limit-columns" } }]);
  expect(await attempt({ problem: "headers" })).toMatchObject([
    "ended",
    { open: null, failed: { reason: "list-headers" } },
  ]);
  expect((await w.find("A")).total).toBe(1);
  await w.fill([table("B", [column("X")])]);
  const { json } = await w.call(w.expert, "GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`);
  expect(json.sources[0].details.maintenance).toMatchObject({ failed: null, open: {} });
});

test("only what was looked at is used, and not when somebody replaced the list in between", async () => {
  const w = await world();
  await w.fill([table("A", [column("X")])]);
  const seen = (await w.call(w.expert, "GET", `${w.id}/state`)).json;
  await w.use(w.id);
  await w.fill([table("B", [column("X")])]);
  const answer = await w.call(w.expert, "POST", `${w.id}/state/use`, {
    state: seen.id,
    changedAt: seen.changedAt,
    live: seen.live,
  });
  expect(answer.json.code).toBe("knowledge_state_changed");
});

test("a system has one dictionary, a module none, and no other source becomes one", async () => {
  const w = await world();
  await expect(w.source("Zweite", "element:erp", "dictionary")).rejects.toThrow(
    "knowledge_sources_full",
  );
  await expect(w.source("Modul", "element:erp.pps", "dictionary")).rejects.toThrow(
    "element_not_found",
  );
  const wiki = await w.source();
  const facts = { ...w.FACTS, name: "Wiki", kind: "dictionary" };
  expect((await w.call(w.expert, "PUT", wiki.id, facts)).json.code).toBe("conflict");
  // After it is deleted, there is room for another.
  expect((await w.call(w.expert, "DELETE", w.id)).status).toBe(204);
  await w.source("Zweite", "element:erp", "dictionary");
});

test("with a no on AI a token gets no table and no number of hits", async () => {
  const w = await world();
  await w.fill([table("A", [column("X")])]);
  await w.use(w.id);
  const { key } = (await w.find("A")).tables[0];
  const token = await w.token();
  for (const answer of [
    await w.call(token, "POST", `${w.id}/tables/search`, { text: "A" }),
    await w.call(token, "POST", `${w.id}/tables/search`, {}),
    await w.call(token, "GET", `${w.id}/tables/${key}`),
  ])
    expect(answer.json).toMatchObject({ code: "knowledge_not_for_ai" });
  await w.call(w.expert, "PUT", `${w.id}/ai`, { ai: true });
  expect((await w.find("A", token)).total).toBe(1);
});

test("what is new says its places without loading them all, and more tables that changed than are compared at once", async () => {
  const w = await world({ limits: { dictionaryColumns: 1000 } });
  const tables = (type: string) =>
    Array.from({ length: 130 }, (_, at) => table("T", [column("A", { type })], `s${at}`));
  await w.fill(tables("int"));
  expect((await w.use(w.id)).json.details.live.dictionary).toMatchObject({ placeCount: 130 });
  await w.fill(tables("bigint"));
  const { dictionary } = (await w.call(w.expert, "GET", `${w.id}/state`)).json;
  expect(dictionary.places).toHaveLength(100);
  expect(dictionary).toMatchObject({
    changed: { tables: 130, columns: 130 },
    added: { tables: 0, columns: 0 },
    gone: { tables: 0, columns: 0 },
  });
});

test("the answers for a file hold once its list is in use, and one given since then stays", async () => {
  const w = await world();
  const answers = { basis: "own-database" as const, text: "Auszug vom Juli", ai: true };
  const upload = async () => {
    const state = await w.entrance.open(w.id, w.by(), { uploaded: true, answers });
    await w.entrance.addTables(state, 1, { tables: [table("A", [column("X")])] });
    await w.entrance.end(state, "complete");
  };
  const source = async () => {
    const { json } = await w.call(w.expert, "GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`);
    return json.sources[0];
  };
  await upload();
  expect(await source()).toMatchObject({
    ai: false,
    details: { maintenance: { basis: { basis: "licence" } } },
  });
  await w.use(w.id);
  expect(await source()).toMatchObject({
    ai: true,
    details: { maintenance: { basis: { basis: "own-database", text: "Auszug vom Juli" } } },
  });
  // A "no" given while the next list waits is not overruled by the "yes" of that list.
  await upload();
  await w.call(w.expert, "PUT", `${w.id}/ai`, { ai: false });
  await w.use(w.id);
  expect((await source()).ai).toBe(false);
});

test("of a list that failed only the reason stays, and an upload without a job bars nobody", async () => {
  let now = new Date("2026-12-01T08:00:00Z");
  const w = await world({ now: () => now });
  const tidy = () =>
    new KnowledgeTidy({
      db: w.server.db,
      pictures: { drop: async () => {} },
      now: () => now,
    } as never).run();
  const failed = async () => {
    const { json } = await w.call(w.expert, "GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`);
    return json.sources[0].details.maintenance.failed;
  };
  const state = await w.entrance.open(w.id, w.by(), { uploaded: true });
  await w.entrance.addTables(state, 1, { tables: [table("A", [column("X")])] });
  await tidy();
  expect(await failed()).toBeNull();
  await w.entrance.end(state, "failed", "limit-columns");
  await tidy();
  expect(await w.server.db.$count(knowledgeTables)).toBe(0);
  expect(await failed()).toMatchObject({ reason: "limit-columns" });
  await w.entrance.open(w.id, w.by(), { uploaded: true });
  now = new Date("2026-12-01T08:11:00Z");
  await tidy();
  expect(await failed()).toMatchObject({ reason: "reader" });
  await w.entrance.open(w.id, w.by(), { uploaded: true });
});

const SCHEMAS = "catalog/schemas.c4v";
const schemas = (tables: string) => `data kunde "Kunde" {
  field nummer "Nummer" { key }
}
schema erp_dbo "dbo" {
  system erp
  dialect tsql
${tables}
}
`;

test("a table says which one of the model it is, what its columns store and what differs", async () => {
  const w = await world({
    files: {
      [SCHEMAS]: schemas(`  table kunde "KUNDE" {
    holds kunde
    column nummer "KUNDEN_NR" { key  datatype "INTEGER"  maps kunde.nummer }
    column name "NAME" { datatype "NVARCHAR(40)" }
    column alt "ALT" { }
  }
  table werk "WERK" { }
  table lager "LAGER" { }`),
    },
  });
  await w.fill([
    table("Kunde", [
      column("kunden_nr"),
      column("name", { type: "nvarchar(30)" }),
      column("neu", { description: "kunden" }),
    ]),
    table("Lager", [column("X")]),
    ...Array.from({ length: 51 }, (_, at) => ({
      ...table("Lager", [column("X")]),
      database: `ERP${at}`,
    })),
  ]);
  await w.use(w.id);
  const { key } = (await w.find("kunde")).tables[0];
  const at = `${w.id}/tables/${key}`;
  const nummer = {
    column: "schema:erp_dbo.kunde.nummer",
    found: ["kunden_nr"],
    key: { model: true, list: false },
    maps: ["field:kunde.nummer"],
  };
  const name = {
    column: "schema:erp_dbo.kunde.name",
    found: ["name"],
    type: { model: "NVARCHAR(40)", list: "nvarchar(30)" },
    maps: [],
  };
  const alt = { column: "schema:erp_dbo.kunde.alt", found: [], maps: [] };
  const kunde = {
    table: "schema:erp_dbo.kunde",
    found: [{ key, database: "ERP", schema: "dbo", name: "Kunde" }],
  };
  const { json } = await w.call(w.viewer, "GET", `${at}?ref=main`);
  expect(json.described).toEqual([{ ...kunde, columns: [alt, name, nummer] }]);
  expect((await w.call(w.viewer, "GET", at)).json.described).toBeUndefined();
  expect((await w.call(w.viewer, "GET", `${at}?ref=scenario/fehlt`)).json.code).toBe(
    "ref_not_found",
  );

  const differences = await w.call(w.expert, "GET", `${w.id}/differences?ref=main`);
  expect(differences.json).toMatchObject({ described: 3 });
  expect(differences.json.tables).toMatchObject([
    { ...kunde, columns: [alt, name, nummer] },
    { table: "schema:erp_dbo.lager", columns: [] },
    { table: "schema:erp_dbo.werk", found: [], columns: [] },
  ]);
  // Fifty of them are named, and each of the others still knows that it can be this one.
  const fifty: string[] = differences.json.tables[1].found.map((one: { key: string }) => one.key);
  expect(fifty).toHaveLength(50);
  const rows = await w.server.db.select().from(knowledgeTables);
  const others = rows.filter(({ name, key }) => name === "Lager" && !fifty.includes(key));
  expect(others).toHaveLength(2);
  for (const other of others) {
    const one = await w.call(w.viewer, "GET", `${w.id}/tables/${other.key}?ref=main`);
    expect(one.json.described).toMatchObject([{ table: "schema:erp_dbo.lager" }]);
  }
  // It is for those who maintain the model, in a login session.
  expect((await w.call(w.viewer, "GET", `${w.id}/differences?ref=main`)).status).toBe(403);
  expect((await w.call(await w.token(), "GET", `${w.id}/differences?ref=main`)).status).toBe(403);
  const wiki = await w.source("Wiki");
  await w.prepare(wiki.id, []);
  await w.use(wiki.id);
  expect((await w.call(w.expert, "GET", `${wiki.id}/differences?ref=main`)).status).toBe(404);
});

test("a scenario is compared with its own model, and the open list only by who sees it", async () => {
  const w = await world({ files: { [SCHEMAS]: schemas('  table werk "WERK" { }') } });
  const workspace = await GitWorkspace.open(w.server.repoPath);
  const made = await workspace.createBranch("scenario/neu", "main");
  if (made.status !== "created") throw new Error(made.status);
  await workspace.commit({
    ref: "scenario/neu",
    expectedParent: made.commit,
    changes: { upsert: new Map([[SCHEMAS, schemas('  table halle "HALLE" { }')]]) },
    author: { name: "Jörg", email: "joerg@example.invalid" },
    message: "x",
  });
  await w.fill([table("WERK", [column("A")])]);
  const differences = async (ref: string, who = w.expert, more = "") =>
    w.call(who, "GET", `${w.id}/differences?ref=${encodeURIComponent(ref)}${more}`);
  expect((await differences("main")).status).toBe(404);
  const other = await sessionFor(w.server, [{ role: "expert" }]);
  expect((await differences("main", other, "&prepared=true")).status).toBe(404);
  expect((await differences("main", w.expert, "&prepared=true")).json.tables).toEqual([]);
  await w.use(w.id);
  expect((await differences("main", other)).json.tables).toEqual([]);
  expect((await differences("scenario/neu")).json.tables).toEqual([
    { table: "schema:erp_dbo.halle", found: [], columns: [] },
  ]);
});
