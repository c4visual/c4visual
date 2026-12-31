// The search of the knowledge base (#665) by words, over REST: documents on `main`, dictionaries and pages from outside, each with places of its own.
// Every text is invented.
import { execFileSync } from "node:child_process";
import { DocumentStatesResponse, KnowledgeSearchResponse } from "@c4visual/api-contract";
import type { DocumentKey, ModelDocument } from "@c4visual/model";
import { sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import {
  documentConfirmations,
  searchPassages,
  searchTerms,
  searchTotals,
} from "../src/db/schema.ts";
import { demoWordOf } from "../src/documents/demo-word.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { documentsOf } from "../src/search/passage-index.ts";
import { refsMovedOutside } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { batch, besideTheServer, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const SEARCH = "/api/v1/knowledge/search";

/** `files` stand beside the system on `main`. */
async function world(files: Readonly<Record<string, string>> = {}) {
  const w = await knowledgeWorld(startServer, { files });
  type Who = Parameters<typeof w.call>[0];
  const search = async (
    query: string | readonly string[],
    options: object = {},
    who: Who = w.viewer,
  ) => {
    const answer = await w.call(who, "POST", SEARCH, {
      queries: typeof query === "string" ? [query] : query,
      ...options,
    });
    expect(answer.status, JSON.stringify(answer.json)).toBe(200);
    return KnowledgeSearchResponse.parse(answer.json);
  };
  const titles = async (...of: Parameters<typeof search>) =>
    (await search(...of)).pages.hits.map(({ title }) => title);
  /** A source in use with these pages, by title and text. */
  const inUse = async (
    name: string,
    texts: Readonly<Record<string, string>>,
    { element = "element:erp", ai = false, ref = "main" } = {},
  ) => {
    const { id } = await w.source(name, element, "wiki", ref);
    await bring(id, texts);
    if (ai) await w.call(w.expert, "PUT", `${id}/ai`, { ai });
    return id;
  };
  const bring = async (id: string, texts: Readonly<Record<string, string>>) => {
    const pages = Object.entries(texts).map(([title, text]) => page(title, { title, text }));
    await w.prepare(id, [batch(pages)]);
    expect((await w.use(id)).status).toBe(200);
  };
  const commit = async (files: Readonly<Record<string, string>>, ref = "main") => {
    const workspace = await besideTheServer(w.server);
    const main = await workspace.resolve("main");
    if (ref !== "main" && main !== null) await workspace.createBranch(ref, main);
    await workspace.commit({
      ref,
      expectedParent: await workspace.resolve(ref),
      changes: { upsert: new Map(Object.entries(files)) },
      author: { name: "Jörg", email: "joerg@example.invalid" },
      message: "x",
    });
  };
  return { ...w, search, titles, inUse, bring, commit };
}

const ERP = {
  "Bestellung freigeben":
    "Eine Bestellung muss freigegeben werden, bevor sie zum Lieferanten geht.\n\n## Meldung EK-2140\n\nDer Lieferant ist für das Werk gesperrt.",
  "Post goods receipt":
    "The receipt is posted with the order.\n\n## Reverse a receipt\n\nReceipts can be reversed until the invoice is there.",
  Stückliste:
    "Die Stückliste nennt die Teile. Das Feld VBAK.VBELN trägt die Nummer mit 2140 Stellen.",
  "Freigabe der Preise": "Die Preise ändert der Vertrieb.",
  Bestellfreigabe: "Wer hier unterschreibt, steht in der Vollmacht.",
};

test("finds a page by other forms of its words, by its codes and by parts of words", async () => {
  const w = await world();
  await w.inUse("Handbuch", ERP);

  const [hit] = (await w.search("Warum ist der Lieferant bei EK-2140 gesperrt?")).pages.hits;
  expect(hit).toMatchObject({
    title: "Bestellung freigeben",
    path: ["Bestellung freigeben", "Meldung EK-2140"],
    heading: 1,
    sourceName: "Handbuch",
    publisher: "vendor",
    element: "element:erp",
    version: "24",
    ai: false,
    outdated: false,
  });
  expect(hit?.passage.filter(({ found }) => found).map(({ text }) => text)).toEqual([
    "Lieferant",
    "gesperrt",
  ]);
  // The words of an English text are bent as English ones.
  expect((await w.titles("receipts reversing"))[0]).toBe("Post goods receipt");
  // A name inside a code, both spellings of an umlaut, and a word inside another one.
  expect(await w.titles("vbeln")).toEqual(["Stückliste"]);
  expect((await w.titles("Stueckliste"))[0]).toBe("Stückliste");
  expect((await w.titles("Freigabe")).slice(0, 2)).toEqual([
    "Freigabe der Preise",
    "Bestellfreigabe",
  ]);
  // A code stands in front, a number that happens to be the same does not.
  expect((await w.titles("Preise der Teile EK-2140"))[0]).toBe("Bestellung freigeben");
  expect((await w.titles("Preise der Teile 2140"))[0]).not.toBe("Bestellung freigeben");
  expect(await w.titles("Quittenmarmelade")).toEqual([]);
  expect(await w.titles("  ")).toEqual([]);
  // Neither half a character nor a NUL is a word.
  expect(await w.titles("vbeln\u0000 \ud83d")).toEqual(["Stückliste"]);
});

test("a system with its modules, a module with its system, and how many hits each has", async () => {
  const w = await world();
  await w.inUse("ERP", { A: "Lager buchen", B: "Lager sperren" });
  await w.inUse("PPS", { C: "Lager planen" }, { element: "element:erp.pps" });

  const { pages, systems } = await w.search("Lager");
  expect(pages.hits).toHaveLength(3);
  expect(systems).toEqual([
    { element: "element:erp", hits: 2 },
    { element: "element:erp.pps", hits: 1 },
  ]);
  expect(await w.titles("Lager", { element: "element:erp" })).toHaveLength(3);
  expect(await w.titles("Lager", { element: "element:erp.pps" })).toHaveLength(3);
  expect(await w.titles("Lager", { element: "element:mes" })).toEqual([]);
  // Counted over the hits, not over what is shown of them.
  expect(await w.search("Lager", { limit: 1 })).toMatchObject({
    pages: { hits: [{}], more: true },
    systems,
  });
});

test("in a version stand only the sources of its own systems, and they take no place from others", async () => {
  const w = await world({
    "catalog/hilfe.c4v":
      'document hilfe "Hilfe" {\n  kind system_guide\n  file "hilfe.md"\n  describes erp\n}\n',
    "catalog/hilfe.md": "Das Lager\n",
  });
  const crm =
    'system crm "CRM" {\n  category crm\n  properties {\n    lifecycle "planned"\n  }\n}\n';
  await w.commit({ "catalog/crm.c4v": crm }, "scenario/neu");
  await w.inUse("ERP", { Halle: "In der Halle ist neben vielem anderen auch ein Lager." });
  await w.inUse(
    "CRM",
    { A: "Lager Lager", B: "Lager Lager Lager" },
    { element: "element:crm", ref: "scenario/neu" },
  );
  const seen = async (options: object, by?: Parameters<typeof w.search>[2]) => {
    const { pages, systems, documents } = await w.search("Lager", { limit: 1, ...options }, by);
    const lifecycles = pages.hits.map(({ lifecycle }) => lifecycle);
    return {
      titles: pages.hits.map(({ title }) => title),
      ...{ more: pages.more, lifecycles, documents: documents.hits.length },
      systems: systems.map(({ element }) => element),
    };
  };

  const onMain = { titles: ["Halle"], more: false, lifecycles: [null], documents: 1 };
  expect(await seen({ ref: "main" })).toEqual({ ...onMain, systems: ["element:erp"] });
  // The documents of the scenario are not in the index, and those of `main` are not its own.
  const inScenario = { more: true, lifecycles: ["planned"], documents: 0 };
  const both = ["element:crm", "element:erp"];
  expect(await seen({ ref: "scenario/neu" })).toMatchObject({ ...inScenario, systems: both });
  // Without a version, as before it could be named: everything, and what `main` knows of it.
  expect(await seen({})).toMatchObject({ lifecycles: [null], documents: 1, systems: both });
  // For a system the version lacks there is nothing.
  expect(await seen({ ref: "main", element: "element:crm" })).toMatchObject({ titles: [] });
  const unknown = await w.call(w.viewer, "POST", "/api/v1/knowledge/search", {
    queries: ["Lager"],
    ref: "scenario/keins",
  });
  expect([unknown.status, unknown.json.code]).toEqual([404, "ref_not_found"]);
});

test("a merge while a search in `main` waits does not take its documents away", async () => {
  const w = await world({
    "catalog/hilfe.c4v":
      'document hilfe "Hilfe" {\n  kind system_guide\n  file "hilfe.md"\n  describes erp\n}\n',
    "catalog/hilfe.md": "Das Lager\n",
  });
  vi.spyOn(w.server.app.knowledgeMeaning, "ask").mockImplementationOnce(async () => {
    await w.commit({ "catalog/hilfe.md": "Das Lager ist voll\n" });
    return null;
  });
  const { documents } = await w.search("Lager", { ref: "main" });
  expect(documents.hits.map(({ document }) => document)).toEqual(["document:hilfe"]);
});

test("a version of the demo company shows nothing of the install's own sources, though its systems have the same keys", async () => {
  const w = await world();
  await w.inUse("Handbuch", ERP);
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", w.server.repoPath, ...args], { encoding: "utf8" }).trim();
  const main = git("rev-parse", "refs/heads/main");
  const own = ["-c", "user.name=x", "-c", "user.email=x@example.invalid", "commit-tree"];
  const demo = git(...own, `${main}^{tree}`, "-m", "demo");
  git("update-ref", "refs/demo/main", demo);
  refsMovedOutside(w.server.repoPath);
  const nothing = { hits: [], more: false };
  for (const ref of ["demo/main", demo])
    for (const reader of [w.viewer, await w.token()])
      expect(await w.search("EK-2140", { ref }, reader), ref).toMatchObject({
        ...{ documents: nothing, tables: nothing, pages: nothing, systems: [] },
      });
  // A commit of the company stays the company's.
  for (const ref of ["main", main]) expect(await w.titles("EK-2140", { ref })).not.toEqual([]);
});

test("a token gets only what is open to an AI, however good the other hits are", async () => {
  const w = await world();
  const closed = await w.inUse(
    "Geheim",
    Object.fromEntries(Array.from({ length: 25 }, (_, at) => [`Lager ${at}`, "Lager Lager Lager"])),
  );
  await w.inUse(
    "Offen",
    { Halle: "In der Halle ist auch ein Lager, neben vielem, was nicht dazu gehört." },
    { ai: true },
  );
  const token = await w.token();

  expect(await w.titles("Lager", { limit: 20 })).not.toContain("Halle");
  const answer = await w.search("Lager", { limit: 20 }, token);
  expect(answer.pages.hits.map(({ title }) => title)).toEqual(["Halle"]);
  expect(answer.systems).toEqual([{ element: "element:erp", hits: 1 }]);
  expect(JSON.stringify(answer)).not.toContain("Geheim");

  // An AI client of a login session counts as a token.
  const reader = {
    principal: { userId: w.expert.userId, role: "expert", tokenId: null },
    ai: true,
  } as const;
  const { knowledgeSearch } = w.server.app;
  const found = await knowledgeSearch.search(reader, { queries: ["Lager"], limit: 20 }, "x");
  expect(found.pages.hits.map(({ title }) => title)).toEqual(["Halle"]);

  // Both answers hold at once.
  await w.call(w.expert, "PUT", `${closed}/ai`, { ai: true });
  expect(await w.titles("Lager", {}, token)).toHaveLength(20);
  await w.call(w.expert, "PUT", `${closed}/ai`, { ai: false });
  expect(await w.titles("Lager", {}, token)).toEqual(["Halle"]);
});

test("a token cannot tell from its hits what a closed source holds", async () => {
  const w = await world();
  await w.inUse("Offen", { Presse: "KX-999 und die Bestellfreigabe" }, { ai: true });
  const token = await w.token();
  const ask = async () => [
    // A code that stands nowhere it may look is found by its parts, wherever else it stands.
    await w.titles("KX-123 qqa wwb eec rrd", {}, token),
    // Its one word with „Freigabe“ inside, however many commoner ones there are.
    await w.titles("Freigabe", {}, token),
  ];
  expect(await ask()).toEqual([["Presse"], ["Presse"]]);
  const words = Array.from(
    { length: 40 },
    (_, at) => `Sorte${"abcdefghij"[at % 10]}${"klmn"[Math.floor(at / 10)]}freigabe`,
  );
  await w.inUse("Geheim", {
    ...Object.fromEntries(Array.from({ length: 3 }, (_, at) => [`Liste ${at}`, words.join(" ")])),
    Code: "KX-123 qqa",
  });
  expect(await ask()).toEqual([["Presse"], ["Presse"]]);
});

test("words of a page that has gone stand nowhere any more", async () => {
  const w = await world();
  const id = await w.inUse("Handbuch", { A: "Fernschreiber KX-123" });
  await w.inUse("Anderes", { B: "Drucker" });
  const { passageIndex } = w.server.app;
  await passageIndex.sweep();
  const words = async () => (await w.server.db.select().from(searchTerms)).map(({ term }) => term);
  expect(await words()).toContain("kx-123");
  await w.call(w.expert, "DELETE", id);
  await new KnowledgeTidy({ db: w.server.db, pictures: { drop: async () => {} } as never }).run();
  await passageIndex.sweep();
  expect((await words()).filter((word) => /kx|123|fernschreib/.test(word))).toEqual([]);
  expect(await w.server.db.select().from(searchTotals)).toEqual([
    expect.objectContaining({ passages: 1 }),
  ]);
  expect(await w.titles("Drucker")).toEqual(["B"]);
});

test("a text that cannot be stored holds up no other, and is found by its title", async () => {
  const w = await world();
  const { passageIndex } = w.server.app;
  const write = vi.spyOn(passageIndex as unknown as { write: () => Promise<void> }, "write");
  // All together, and then the first one alone.
  write.mockRejectedValueOnce(new Error("together")).mockRejectedValueOnce(new Error("alone"));
  await w.inUse("Handbuch", { Anfang: "Fernschreiber", Ende: "Drucker" });
  await passageIndex.sweep();
  write.mockRestore();
  expect(await w.titles("Drucker")).toEqual(["Ende"]);
  expect(await w.titles("Fernschreiber")).toEqual([]);
  expect(await w.titles("Anfang")).toEqual(["Anfang"]);
  expect(w.server.logs.join("")).toContain("a text is not searchable");
});

test("only what is in use is found: not the next edition, not the last one, nothing of a deleted source", async () => {
  const w = await world();
  const id = await w.inUse("Handbuch", { Alt: "Fernschreiber", Bleibt: "Drucker" });
  await w.prepare(id, [
    batch([page("Neu", { title: "Neu", text: "Tablet" })], { stays: [{ reference: "Bleibt" }] }),
  ]);
  // Its passages are there before anybody decides, and nobody finds them.
  await w.server.app.passageIndex.sweep();
  expect(await w.titles("Tablet")).toEqual([]);
  expect(await w.titles("Fernschreiber")).toEqual(["Alt"]);
  await w.use(id);
  expect(await w.titles("Tablet")).toEqual(["Neu"]);
  expect(await w.titles("Fernschreiber")).toEqual([]);
  expect(await w.titles("Drucker")).toEqual(["Bleibt"]);
  await w.call(w.expert, "DELETE", id);
  expect(await w.titles("Drucker")).toEqual([]);
});

test("documents on main stand in their own layer, with where they stand and their state", async () => {
  const w = await world();
  await w.commit({
    "catalog/hilfe.c4v":
      'system crm "CRM" {\n  category crm\n}\n' +
      'document erp_hilfe "Hilfe zum ERP" {\n  kind system_guide\n  file "erp.md"\n  describes erp\n}\n' +
      'document crm_hilfe "Hilfe zum CRM" {\n  kind system_guide\n  file "crm.md"\n  describes crm\n}\n',
    "catalog/erp.md":
      "# Hilfe\n\n## Drucker\n\nDie Meldung ZKX-4711 kommt bei vollem Druckerspeicher.\n",
    "catalog/crm.md": "Der Drucker am Empfang druckt Besuchsberichte.\n",
  });
  await w.inUse("Handbuch", { "ZKX-4711": "ZKX-4711 am Drucker, Drucker, Drucker" });

  const { documents, pages } = await w.search("Drucker ZKX-4711");
  expect(documents.hits).toEqual([
    expect.objectContaining({
      document: "document:erp_hilfe",
      name: "Hilfe zum ERP",
      path: ["Hilfe zum ERP", "Hilfe", "Drucker"],
      state: expect.stringMatching(/^(?:approved|taken-over)$/),
    }),
    expect.objectContaining({ document: "document:crm_hilfe" }),
  ]);
  expect(pages.hits).toHaveLength(1);
  const near = await w.search("Drucker", { element: "element:erp.pps", layers: ["documents"] });
  expect(near.documents.hits.map(({ document }) => document)).toEqual(["document:erp_hilfe"]);
  expect(near.pages).toEqual({ hits: [], more: false });
});

test("an approval that came with the demo company is marked, one of a person is not", async () => {
  const w = await world();
  const names = ["beispiel", "eigene", "offen"];
  await w.commit({
    "catalog/hilfen.c4v": names
      .map(
        (id) =>
          `document ${id} "Hilfe ${id}" {\n  kind system_guide\n  file "${id}.md"\n  describes erp\n}\n`,
      )
      .join(""),
    ...Object.fromEntries(names.map((id) => [`catalog/${id}.md`, `Der Drucker, ${id}.\n`])),
  });
  const main = await w.server.app.models.getCompiled("main");
  if (main === null) throw new Error("no main");
  const approve = async (id: string, personId: string | null, personName: string) => {
    const document = `document:${id}`;
    const { content } = main.result.model.elements[document as DocumentKey] as ModelDocument;
    await w.server.db.insert(documentConfirmations).values({
      ...{ document, content: content as string, commit: main.commit, state: "approved" as const },
      ...{ personId, personName, at: new Date(), facts: [] },
    });
  };
  await approve("beispiel", null, demoWordOf("IT"));
  await approve("eigene", w.expert.userId, "Eva Expertin");

  const { documents } = await w.search("Drucker");
  // Every field but where the passage stands: a mark that does not hold is not there at all.
  expect(
    Object.fromEntries(
      documents.hits.map(({ document, name: _, path: _path, heading, passage, weak, ...rest }) => [
        document,
        rest,
      ]),
    ),
  ).toEqual({
    "document:beispiel": { state: "approved", demo: true },
    "document:eigene": { state: "approved" },
    "document:offen": { state: "taken-over" },
  });
  // The list of the states says the same.
  const { json } = await w.call(w.viewer, "GET", "/api/v1/refs/main/documents/states");
  expect(DocumentStatesResponse.parse(json).documents.filter(({ demo }) => demo)).toEqual([
    expect.objectContaining({ document: "document:beispiel", state: "approved" }),
  ]);
});

test("each of two documents with one text is found by its own name, and a renamed one gets new passages", async () => {
  const w = await world();
  const guide = (id: string, name: string, file: string) =>
    `document ${id} "${name}" {\n  kind system_guide\n  file "${file}"\n  describes erp\n}\n`;
  await w.commit({
    "catalog/zwei.c4v": guide("eins", "Kurzhilfe", "a.md") + guide("zwei", "Leitfaden", "b.md"),
    "catalog/a.md": "Ein Text.\n",
    "catalog/b.md": "Ein Text.\n",
  });
  const { hits } = (await w.search("Leitfaden")).documents;
  expect(hits.map(({ document, path }) => [document, path])).toEqual([
    ["document:zwei", ["Leitfaden"]],
  ]);
  const document = { kind: "document", key: "document:zwei", content: "c", file: "b.md" };
  const ownersOf = (name: string) => [
    ...documentsOf({
      commit: "x",
      result: { model: { elements: { "document:zwei": { ...document, name } } } },
    } as never).keys(),
  ];
  expect(ownersOf("Leitfaden")).not.toEqual(ownersOf("Neubegriff"));
});

test("a table of the dictionary by the code in a question or by the name somebody typed", async () => {
  const w = await world();
  const { id } = await w.source("Datenbank", "element:erp", "dictionary");
  const state = await w.entrance.open(id, w.by(), { uploaded: true });
  const column = (name: string) => ({ name, type: "int", key: false, description: null });
  const tables = [{ database: "ERP", schema: "dbo", name: "FAUF", columns: [column("STAT_KZ")] }];
  await w.entrance.addTables(state, 1, { tables });
  await w.entrance.addTables(state, 2, {
    unread: {},
    unreadExamples: [],
    cut: 0,
    ignoredColumns: [],
    ignoredSheets: [],
  });
  await w.entrance.end(state, "complete");
  await w.use(id);
  for (const query of ["Was bedeutet STAT_KZ in meinem Auftrag, wenn da ein T steht?", "fauf"])
    expect((await w.search(query)).tables.hits, query).toEqual([
      expect.objectContaining({ source: id, table: expect.objectContaining({ name: "FAUF" }) }),
    ]);
  expect((await w.search("Was bedeutet das Kennzeichen in meinem Auftrag?")).tables.hits).toEqual(
    [],
  );
  // Closed to an AI like a page.
  expect((await w.search("fauf", {}, await w.token())).tables.hits).toEqual([]);
});

test("several searches make one list, where a page many of them find stands in front", async () => {
  const w = await world();
  await w.inUse("Handbuch", {
    A: "Skonto abziehen",
    B: "cash discount",
    C: "Skonto, in English a cash discount",
  });
  expect(await w.titles(["Skonto", "cash discount"])).toEqual(["C", "A", "B"]);
  expect((await w.call(w.viewer, "POST", SEARCH, { queries: Array(6).fill("a") })).status).toBe(
    400,
  );
});

test("of a page several searches find, the passage of the search that has it further in front is shown", async () => {
  const w = await world();
  await w.inUse("Handbuch", {
    A: "## Skonto\n\nSkonto abziehen, Skonto buchen.\n\n## Mahnung\n\nHier steht von der Mahnung wenig, dafür viel über Briefe und Porto.",
    B: "Mahnung und noch eine Mahnung",
  });
  for (const queries of [
    ["Skonto", "Mahnung"],
    ["Mahnung", "Skonto"],
  ])
    expect((await w.search(queries)).pages.hits[0]).toMatchObject({
      title: "A",
      path: ["A", "Skonto"],
      heading: 1,
      weak: false,
    });
});

test("an admin sees how far the index is and has it made anew", async () => {
  const w = await world();
  await w.inUse("Handbuch", ERP);
  const admin = await sessionFor(w.server, [{ role: "admin" }]);
  const { passageIndex } = w.server.app;
  await passageIndex.sweep();
  const url = "/api/v1/admin/knowledge-index";
  expect((await w.call(admin, "GET", url)).json).toEqual({
    passages: 7,
    complete: true,
    vectors: 0,
  });
  expect((await w.call(w.expert, "GET", url)).status).toBe(403);
  expect((await w.call(admin, "POST", `${url}/rebuild`)).status).toBe(200);
  // By itself, or by the first search.
  await vi.waitFor(async () =>
    expect((await w.call(admin, "GET", url)).json).toMatchObject({ passages: 7, complete: true }),
  );
  expect(await w.titles("Vollmacht")).toEqual(["Bestellfreigabe"]);
});

describe("what an admin reads of the index", () => {
  const counted = async (files: Readonly<Record<string, string>> = {}) => {
    const w = await world(files);
    const admin = await sessionFor(w.server, [{ role: "admin" }]);
    const index = async () => {
      const { json } = await w.call(admin, "GET", "/api/v1/admin/knowledge-index");
      return [json.passages, json.complete ? "complete" : "building"];
    };
    return { ...w, admin, index, sweep: () => w.server.app.passageIndex.sweep() };
  };
  const HELP = {
    "catalog/hilfe.c4v":
      'document hilfe "Hilfe" {\n  kind system_guide\n  file "hilfe.md"\n  describes erp\n}\n',
    "catalog/hilfe.md": "Das Lager\n",
  };

  test("content that has just come in makes it incomplete at once, until its passages are there", async () => {
    const w = await counted();
    await w.sweep();
    expect(await w.index()).toEqual([0, "complete"]);
    // The first pages of an install, or those of the demo company.
    await w.inUse("Handbuch", { A: "Lager" });
    expect(await w.index()).toEqual([0, "building"]);
    await w.sweep();
    expect(await w.index()).toEqual([1, "complete"]);
    // The first document.
    await w.commit(HELP);
    expect(await w.index()).toEqual([1, "building"]);
    await w.sweep();
    expect(await w.index()).toEqual([2, "complete"]);
    // A commit that brings no text in.
    await w.commit({ "catalog/crm.c4v": 'system crm "CRM" {\n  category crm\n}\n' });
    expect(await w.index()).toEqual([2, "complete"]);
  });

  test("after an upgrade that cuts texts anew and after a restore without the index it is incomplete until it is made", async () => {
    const w = await counted(HELP);
    await w.inUse("Handbuch", { A: "Lager" });
    await w.sweep();
    await w.server.db.update(searchPassages).set({ format: 0 });
    // The old ones are found until the new ones are there.
    expect(await w.index()).toEqual([2, "building"]);
    await w.sweep();
    expect(await w.index()).toEqual([2, "complete"]);
    for (const table of [searchPassages, searchTerms, searchTotals])
      await w.server.db.delete(table);
    expect(await w.index()).toEqual([0, "building"]);
    await w.sweep();
    expect(await w.index()).toEqual([2, "complete"]);
  });

  test("when main cannot be read, the pages are counted, it is not complete, and it can be made anew", async () => {
    const w = await counted(HELP);
    await w.inUse("Handbuch", { A: "Lager" });
    await w.sweep();
    const broken = vi
      .spyOn(w.server.app.models, "getCompiled")
      .mockRejectedValue(new Error("the volume is away"));
    expect(await w.index()).toEqual([1, "building"]);
    const url = "/api/v1/admin/knowledge-index/rebuild";
    expect((await w.call(w.admin, "POST", url)).status).toBe(200);
    broken.mockRestore();
    await w.sweep();
    expect(await w.index()).toEqual([2, "complete"]);
  });

  test("only what can be found is counted: no prepared state, no last one, nothing of a deleted source", async () => {
    const w = await counted();
    const id = await w.inUse("Handbuch", { A: "Lager" });
    await w.sweep();
    const next = Object.entries({ A: "Lager", B: "Halle", C: "Rampe" });
    await w.prepare(id, [batch(next.map(([title, text]) => page(title, { title, text })))]);
    // Whether they have passages already is no matter: nobody can find them.
    expect(await w.index()).toEqual([1, "complete"]);
    await w.sweep();
    expect(await w.titles("Halle")).toEqual([]);
    expect(await w.index()).toEqual([1, "complete"]);
    // Prepared early, so they are there at the moment the state is used.
    expect((await w.use(id)).status).toBe(200);
    expect(await w.index()).toEqual([3, "complete"]);
    await w.bring(id, { D: "Tor" });
    await w.sweep();
    expect(await w.index()).toEqual([1, "complete"]);
    expect((await w.call(w.expert, "DELETE", id)).status).toBe(204);
    expect(await w.index()).toEqual([0, "complete"]);
  });
});

test("while nothing has changed a search asks the index with one small query", async () => {
  const w = await world();
  const id = await w.inUse("Handbuch", { A: "Lager" });
  const { passageIndex } = w.server.app;
  const { db } = passageIndex as unknown as { db: { execute: () => Promise<unknown> } };
  const main = await w.server.app.models.getCompiled("main");
  const queries = async () => {
    const execute = vi.spyOn(db, "execute");
    expect(await passageIndex.fill(main)).toBe(true);
    const { length } = execute.mock.calls;
    execute.mockRestore();
    return length;
  };
  expect(await queries()).toBeGreaterThan(1);
  expect(await queries()).toBe(1);
  // A prepared state is looked through once.
  await w.prepare(id, [batch([page("B", { title: "B", text: "Halle" })])]);
  expect(await queries()).toBe(3);
  expect(await queries()).toBe(1);
});

describe("while a state is only prepared", () => {
  /** A source in use, and the next state of it, of which nobody has made a passage yet. */
  const preparing = async () => {
    const w = await world();
    const id = await w.inUse("Handbuch", { A: "Lager" });
    const { passageIndex } = w.server.app;
    await passageIndex.sweep();
    const texts = Object.entries({ A: "Lager", B: "Halle", C: "Rampe" });
    await w.prepare(id, [batch(texts.map(([title, text]) => page(title, { title, text })))]);
    const passages = () => w.server.db.$count(searchPassages);
    return { ...w, id, passageIndex, passages };
  };

  test("a search is complete and makes nothing of it; the sweep does, so it is found once it is used", async () => {
    const w = await preparing();
    expect(await w.search("Lager")).toMatchObject({ complete: true, pages: { hits: [{}] } });
    expect(await w.search("Halle")).toMatchObject({ complete: true, pages: { hits: [] } });
    expect(await w.passages()).toBe(1);
    await w.passageIndex.sweep();
    expect(await w.passages()).toBe(3);
    const filling = vi.spyOn(w.passageIndex as unknown as { fillPages: () => void }, "fillPages");
    await w.use(w.id);
    expect(await w.search("Halle")).toMatchObject({ complete: true, pages: { hits: [{}] } });
    expect(filling).not.toHaveBeenCalled();
  });

  test("a search while its pages are being made is complete, and not once it is used before they are all there", async () => {
    const w = await preparing();
    const index = w.passageIndex as unknown as {
      fillPages: (pages: readonly unknown[]) => Promise<void>;
    };
    const fillPages = index.fillPages.bind(index);
    let begun = () => {};
    let go = () => {};
    const isBegun = new Promise<void>((resolve) => {
      begun = resolve;
    });
    const isFree = new Promise<void>((resolve) => {
      go = resolve;
    });
    vi.spyOn(index, "fillPages").mockImplementationOnce(async (pages) => {
      begun();
      await isFree;
      await fillPages(pages);
    });
    const sweep = w.passageIndex.sweep();
    await isBegun;
    expect(await w.search("Lager")).toMatchObject({ complete: true, pages: { hits: [{}] } });
    await w.use(w.id);
    expect(await w.search("Halle")).toMatchObject({ complete: false, pages: { hits: [] } });
    go();
    await sweep;
    vi.restoreAllMocks();
    expect(await w.search("Halle")).toMatchObject({ complete: true, pages: { hits: [{}] } });
  });

  test("a merge while its pages are being made: the new document comes before the next of them", async () => {
    const w = await preparing();
    const made: string[] = [];
    const index = w.passageIndex as unknown as {
      store: (owners: readonly { readonly title: string }[]) => Promise<void>;
    };
    const store = index.store.bind(index);
    // One page a batch, so that something is left after the merge.
    const missing = w.passageIndex as unknown as { missingPages: () => Promise<unknown[]> };
    const missingPages = missing.missingPages.bind(missing);
    vi.spyOn(missing, "missingPages").mockImplementation(async () =>
      (await missingPages()).slice(0, 1),
    );
    const during: boolean[] = [];
    vi.spyOn(index, "store").mockImplementation(async (owners) => {
      made.push(...owners.map(({ title }) => title));
      if (made.length === 1)
        await w.commit({
          "catalog/hilfe.c4v":
            'document hilfe "Hilfe" {\n  kind system_guide\n  file "hilfe.md"\n  describes erp\n}\n',
          "catalog/hilfe.md": "Das Tor\n",
        });
      await store(owners);
      during.push((await w.search("Lager")).complete);
    });
    await w.passageIndex.sweep();
    expect(made).toEqual(["B", "Hilfe", "C"]);
    // Only until the document has its passages, not until the last prepared page has them.
    expect(during).toEqual([false, false, true]);
    // The tidying at the end leaves it.
    expect((await w.search("Tor")).documents.hits).toHaveLength(1);
  });

  test("used before anything was made of it, the next search makes it itself", async () => {
    const w = await preparing();
    await w.use(w.id);
    expect(await w.search("Halle")).toMatchObject({ complete: true, pages: { hits: [{}] } });
  });

  test("the pages in use come before the prepared ones", async () => {
    const w = await preparing();
    const other = await w.source("Zweites", "element:erp.pps");
    await w.bring(other.id, { D: "Tor" });
    const made: string[] = [];
    const index = w.passageIndex as unknown as {
      store: (owners: readonly { readonly title: string }[]) => Promise<void>;
    };
    const store = index.store.bind(index);
    vi.spyOn(index, "store").mockImplementation(async (owners) => {
      made.push(...owners.map(({ title }) => title));
      await store(owners);
    });
    await w.passageIndex.sweep();
    expect(made).toEqual(["D", "B", "C"]);
  });
});

test("while the index is thrown away nobody is told that all is there", async () => {
  const w = await world();
  await w.inUse("Handbuch", { A: "Lager" });
  const { passageIndex } = w.server.app;
  await passageIndex.sweep();
  const index = passageIndex as unknown as { recount: () => Promise<void> };
  const recount = index.recount.bind(index);
  let answer: unknown;
  // Counting anew takes a second on a large install, and the passages have gone by then.
  vi.spyOn(index, "recount").mockImplementationOnce(async () => {
    const { complete, pages } = await w.search("Lager");
    answer = [complete, pages.hits.length];
    await recount();
  });
  await passageIndex.rebuild();
  expect(answer).toEqual([false, 0]);
  await vi.waitFor(async () =>
    expect(await w.search("Lager")).toMatchObject({ complete: true, pages: { hits: [{}] } }),
  );
});

test("while the index is made, others search in what is there and are told so", async () => {
  const w = await world();
  await w.inUse("Handbuch", { A: "Lager" });
  const { passageIndex } = w.server.app;
  await passageIndex.sweep();
  await w.inUse("Neu", { B: "Lager" });
  const filling = vi.spyOn(passageIndex, "fill").mockResolvedValueOnce(false);
  expect(await w.search("Lager")).toMatchObject({
    complete: false,
    pages: { hits: [{ title: "A" }] },
  });
  filling.mockRestore();
  expect(await w.search("Lager")).toMatchObject({ complete: true, pages: { hits: [{}, {}] } });
});

test("what people search for stands in no table and no log line, also when the database fails", async () => {
  const w = await world();
  await w.inUse("Handbuch", ERP);
  const word = "Geheimwortsuche";
  await w.search(word);
  await w.search([word, "Bestellung"], { element: "element:erp" });
  expect((await w.call(w.viewer, "POST", SEARCH, { queries: [word], more: word })).status).toBe(
    400,
  );
  expect((await w.call(w.viewer, "POST", SEARCH, { queries: [word.repeat(40)] })).status).toBe(400);
  const { db } = w.server;
  // Nor in a row of any table.
  const { rows: tables } = (await db.execute(
    sql`select table_name as name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE'`,
  )) as unknown as { rows: { name: string }[] };
  expect(tables.map(({ name }) => name)).toContain("search_terms");
  const holding = sql.join(
    tables.map(
      ({ name }) =>
        sql`select ${name} as name where exists (select 1 from ${sql.identifier(name)} as r where r::text ilike ${`%${word}%`})`,
    ),
    sql` union all `,
  );
  expect(((await db.execute(holding)) as unknown as { rows: unknown[] }).rows).toEqual([]);
  await db.execute(sql`alter table search_passages rename column times to gone`);
  expect((await w.call(w.viewer, "POST", SEARCH, { queries: [`Bestellung ${word}`] })).status).toBe(
    500,
  );
  await db.execute(sql`alter table search_passages rename column gone to times`);
  const output = w.server.logs.join("").toLowerCase();
  expect(output).toContain("/knowledge/search");
  expect(output).toContain("database operation failed");
  expect(output).not.toContain(word.toLowerCase());
  expect(
    (await w.server.app.inject({ method: "POST", url: SEARCH, payload: { queries: ["a"] } }))
      .statusCode,
  ).toBe(401);
});

describe("tables of several dictionaries", () => {
  /** A dictionary in use with these tables of one column each. */
  const dictionary = async (
    w: Awaited<ReturnType<typeof world>>,
    name: string,
    element: string,
    names: readonly string[],
    columnNames: readonly string[] = ["ID"],
  ) => {
    const { id } = await w.source(name, element, "dictionary");
    const state = await w.entrance.open(id, w.by(), { uploaded: true });
    const columns = columnNames.map((column) => ({
      ...{ name: column, type: "int", key: false, description: null },
    }));
    const tables = names.map((table) => ({ database: null, schema: "dbo", name: table, columns }));
    await w.entrance.addTables(state, 1, { tables });
    await w.entrance.addTables(state, 2, {
      ...{ unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] },
    });
    await w.entrance.end(state, "complete");
    expect((await w.use(id)).status).toBe(200);
    return id;
  };

  test("the column that was meant is shown, to people and to an AI client", async () => {
    const w = await world();
    const columns = ["A_CODE", "B_CODE", "C_CODE", "CODE"];
    const id = await dictionary(w, "Alpha", "element:erp", ["SALES"], columns);
    await w.call(w.expert, "PUT", `${id}/ai`, { ai: true });
    for (const who of [w.viewer, await w.token()])
      for (const query of ["CODE", "Was steht in SALES.CODE?"]) {
        const [hit] = (await w.search(query, {}, who)).tables.hits;
        expect(hit?.table.found.map(({ name }) => name)).toEqual(["CODE", "A_CODE", "B_CODE"]);
      }
    // Several names find the same table, each by other columns, and one by the table itself.
    const shown = async (...queries: string[]) => {
      const [hit] = (await w.search(queries)).tables.hits;
      return [hit?.table.match, ...(hit?.table.found.map(({ name }) => name) ?? [])];
    };
    expect(await shown("SALES", "CODE")).toEqual(["table", "CODE", "A_CODE", "B_CODE"]);
    expect(await shown("SALES CODE")).toEqual(["table", "CODE", "A_CODE", "B_CODE"]);
    expect(await shown("C_COD", "CODE")).toEqual(["begins", "CODE", "C_CODE", "A_CODE"]);
  });

  test("the best table stands first, whatever its source is called", async () => {
    const w = await world({ "catalog/crm.c4v": 'system crm "CRM" {\n  category crm\n}\n' });
    await dictionary(w, "Alpha", "element:erp", ["FAUF02", "FAUF01", "KUNDE_ALT"]);
    await dictionary(w, "Zulu", "element:crm", ["FAUF", "KUNDE", "FAUF01"]);
    const found = async (queries: string | readonly string[], limit = 20) =>
      (await w.search(queries, { limit })).tables.hits.map(
        ({ sourceName, table }) => `${sourceName} ${table.name}`,
      );
    expect(await found("FAUF", 1)).toEqual(["Zulu FAUF"]);
    // Then by how well they fit; what is equally good in the order of the sources.
    expect(await found("FAUF")).toEqual([
      "Zulu FAUF",
      "Alpha FAUF01",
      "Zulu FAUF01",
      "Alpha FAUF02",
    ]);
    // The exact name of the second search before the longer names of the first.
    expect((await found(["FAUF0", "KUNDE"], 2))[0]).toBe("Zulu KUNDE");
    // Inside one system the other one counts for nothing.
    const { hits } = (await w.search("FAUF", { element: "element:erp" })).tables;
    expect(hits.map(({ table }) => table.name)).toEqual(["FAUF01", "FAUF02"]);
  });

  test("whether there are more is known at the largest page, too", async () => {
    const w = await world();
    const fifty = Array.from({ length: 50 }, (_, at) => `KUNDE_FAUF${at}`);
    await dictionary(w, "Alpha", "element:erp", ["FAUF", ...fifty]);
    const all = async (queries: string | readonly string[]) =>
      (await w.search(queries, { limit: 50 })).tables;
    expect(await all("FAUF")).toMatchObject({ hits: { length: 50 }, more: true });
    expect(await all("KUNDE")).toMatchObject({ hits: { length: 50 }, more: false });
    // The same tables again are no others.
    expect(await all(["KUNDE", "KUND"])).toMatchObject({ hits: { length: 50 }, more: false });
  });
});
