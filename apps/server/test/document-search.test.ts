import { DocumentSearchResponse } from "@c4visual/api-contract";
import { contentIdOf, type DocumentKey } from "@c4visual/model";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { AppDependencies } from "../src/app.ts";
import { documentTexts } from "../src/db/schema.ts";
import {
  levelOf,
  SEARCH_FORMAT,
  searchableText,
  searchWords,
} from "../src/documents/search-text.ts";
import { companyUpload } from "./demo-company.ts";
import { DEMO_QUERIES, DOCUMENTS, QUERIES, WORD_FORMS } from "./document-search-fixture.ts";
import { type SeedCommit, useSeededRepository, writeCommits } from "./git-seed.ts";
import { restoreTables, sessionFor, snapshotTables, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Finding words in documents (#566) over REST on real git: the twenty German queries, codes and parts of words, every
// kind of version, an index that makes itself, and nothing of a search in any log line.

const startServer = useTestServer({ warm: true, compiles: true });

afterEach(() => vi.restoreAllMocks());

/** No text is known that cannot be prepared: one with this word stands for it. */
const UNPREPARABLE = vi.hoisted(() => "XQ-unlesbar");
vi.mock("../src/documents/search-text.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/documents/search-text.ts")>();
  return {
    ...actual,
    searchableText: (text: string) => {
      if (text.includes(UNPREPARABLE)) throw new Error("cannot be prepared");
      return actual.searchableText(text);
    },
  };
});

const FOLDER = "departments/einkauf";
const document = (id: string, name: string, of: string) =>
  `  document ${id} "${name}" {\n    kind work_instruction\n    ${of}\n  }\n`;

function workspace(
  documents: Readonly<Record<string, { readonly name: string; readonly text: string }>>,
  more = "",
): Record<string, string> {
  const files: Record<string, string> = {
    "c4visual.json": WORKSPACE_CONFIG,
    "catalog/catalog.c4v":
      'company muster "Muster GmbH" {\n}\n\nsystem erp "ERP" {\n  category erp\n}\n\n' +
      'document erp_hilfe "Hilfe zum ERP" {\n  kind system_guide\n  file "erp.md"\n  describes erp\n}\n',
    "catalog/erp.md": "# Hilfe\n\nDie Meldung ZKX-4711 kommt bei vollem Druckerspeicher.\n",
    [`${FOLDER}/einkauf.c4v`]: `department einkauf "Einkauf" {\n${Object.entries(documents)
      .map(([id, { name }]) => document(id, name, `file "${id}.md"`))
      .join("")}${more}}\n`,
  };
  for (const [id, { text }] of Object.entries(documents)) files[`${FOLDER}/${id}.md`] = text;
  return files;
}

const LINKED = document(
  "extern",
  "Reklamation im Portal",
  'url "https://example.com/bestellfreigabe"',
);
const MAIN = workspace(DOCUMENTS, LINKED);
const withText = (id: string, text: string) => ({ ...MAIN, [`${FOLDER}/${id}.md`]: text });

const COMMITS: readonly SeedCommit[] = [
  { ref: "main", parent: null, files: withText("versand", "# Alt\n\nFrüher per Fernschreiber.\n") },
  { ref: "main", parent: 0, files: MAIN },
  {
    ref: "scenario/erp-neu",
    parent: 1,
    files: withText("versand", "Versand mit der Transportkachel, ohne Bestellfreigabe.\n"),
  },
];
const seeded = useSeededRepository(COMMITS);

async function start(more: Pick<AppDependencies, "documentSearchWaitMs"> = {}) {
  const { commits, copy } = seeded();
  const { repoPath, workspace: opened } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace: opened, ...more } });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const search = (query: string, options: object = {}, ref = "main") =>
    searchAt(server.app, cookie, ref, { query, ...options });
  return { ...server, cookie, commits, search };
}

async function searchAt(app: FastifyInstance, cookie: string, ref: string, body: object) {
  const answer = await app.inject({
    method: "POST",
    url: `/api/v1/refs/${encodeURIComponent(ref)}/documents/search`,
    headers: { cookie },
    payload: body,
  });
  expect(answer.statusCode, answer.body).toBe(200);
  return DocumentSearchResponse.parse(answer.json());
}

const post = (app: FastifyInstance, cookie: string, query: string) =>
  app.inject({
    method: "POST",
    url: "/api/v1/refs/main/documents/search",
    headers: { cookie },
    payload: { query },
  });

const keyOf = (id: string) => `document:einkauf.${id}` as DocumentKey;
const keysOf = ({ hits }: DocumentSearchResponse) => hits.map((hit) => hit.document);
const textOf = (pieces: readonly { text: string }[] | null | undefined) =>
  (pieces ?? []).map(({ text }) => text).join("");
const foundIn = (pieces: readonly { text: string; found: boolean }[] | null | undefined) =>
  (pieces ?? []).filter(({ found }) => found).map(({ text }) => text);

/** „Lieferung annehmen“ never says „Wareneingang“, the word somebody types for it. At most two of twenty may be missed (#566). */
const MISSED: readonly string[] = ["Wareneingang buchen"];

describe("what a search finds", () => {
  // #566 asked for 18 of 20 among the first five; all twenty are.
  test.each([0, 10])(
    "ten of twenty German queries, from %i on, have the document among the first five",
    async (from) => {
      expect(QUERIES).toHaveLength(20);
      const { search } = await start();
      const missed: string[] = [];
      for (const [query, id] of QUERIES.slice(from, from + 10)) {
        const keys = keysOf(await search(query));
        if (!keys.slice(0, 5).includes(keyOf(id))) missed.push(`${query}: ${keys.join(", ")}`);
      }
      expect(missed).toEqual([]);
    },
  );

  describe("twenty more on the demo company", () => {
    const REF = "scenario/demo";
    let kept: { readonly repoPath: string; readonly rows: string; readonly cookie: string };
    // Compiled and indexed once, by the first search; each test gets the tables of it.
    beforeAll(async () => {
      const { repoPath, workspace: opened } = await seeded().copy({ forFile: true });
      await writeCommits(repoPath, [
        { ref: REF, parent: null, files: Object.fromEntries(companyUpload) },
      ]);
      const server = await startServer({ config: { repoPath }, deps: { workspace: opened } });
      const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
      await searchAt(server.app, cookie, REF, { query: "Wareneingang" });
      kept = { repoPath, rows: await snapshotTables(server.client), cookie };
      await startServer.recycle();
    });

    test("so many are asked, and every one that is missed is one of them", () => {
      expect(DEMO_QUERIES).toHaveLength(20);
      expect(DEMO_QUERIES.map(([query]) => query)).toEqual(expect.arrayContaining([...MISSED]));
    });

    test.each([0, 10])("ten of them from %i on", async (from) => {
      const { repoPath, rows, cookie } = kept;
      const server = await startServer({ config: { repoPath } });
      await server.app.ready();
      await restoreTables(server.client, rows);
      const missed: string[] = [];
      const asked = DEMO_QUERIES.slice(from, from + 10);
      for (const [query, id] of asked) {
        const keys = keysOf(await searchAt(server.app, cookie, REF, { query }));
        if (!keys.slice(0, 5).includes(`document:${id}` as DocumentKey)) missed.push(query);
      }
      const known = asked.map(([query]) => query).filter((query) => MISSED.includes(query));
      expect(missed).toEqual(known);
    });
  });

  test("codes and parts of them are found, and marked as a whole", async () => {
    const { search } = await start();
    for (const [query, id, word] of [
      ["ME21N", "bestellung_anlegen", "ME21N"],
      ["21n", "bestellung_anlegen", "ME21N"],
      ["ORA-00942", "erp_fehler", "ORA-00942"],
      ["00942", "erp_fehler", "ORA-00942"],
      ["C_ORDER_ID", "erp_fehler", "C_ORDER_ID"],
      ["ORDER", "erp_fehler", "C_ORDER_ID"],
    ] as const) {
      const { hits } = await search(query);
      const hit = hits.find((one) => one.document === keyOf(id));
      expect(foundIn(hit?.passage).join(" "), query).toContain(word);
    }
  });

  test("a part of a compound finds the word", async () => {
    const { search } = await start();
    const { hits } = await search("freigabe", {}, "scenario/erp-neu");
    const hit = hits.find((one) => one.document === keyOf("versand"));
    expect(foundIn(hit?.passage)).toEqual(["Bestellfreigabe"]);
  });

  test("a hit in the name stands before one in the text; a passage shows the words", async () => {
    const { search } = await start();
    const answer = await search("Bestellung");
    expect(answer.hits.map(({ inName }) => inName)).toEqual(
      answer.hits.map(({ inName }) => inName).toSorted((a, b) => Number(b) - Number(a)),
    );
    expect(foundIn(answer.hits[0]?.name)).toEqual(["Bestellung"]);
    const { hits } = await search("Bewegungsart 101");
    expect(hits).toHaveLength(1);
    expect(foundIn(hits[0]?.passage)).toEqual(["Bewegungsart", "101"]);
    expect(textOf(hits[0]?.passage)).toContain("MIGO starten, Bewegungsart 101 wählen.");
  });

  test("a system's guide by its text, a linked document by its name only", async () => {
    const { search } = await start();
    expect(keysOf(await search("ZKX-4711"))).toEqual(["document:erp_hilfe"]);
    const { hits } = await search("Reklamation");
    expect(hits).toMatchObject([{ document: keyOf("extern"), inName: true, passage: null }]);
    expect(keysOf(await search("bestellfreigabe"))).not.toContain(keyOf("extern"));
  });

  test("only the documents asked for, at most `limit`, with the number of all", async () => {
    const { search } = await start();
    const documents = [keyOf("versand"), keyOf("wareneingang")];
    expect(keysOf(await search("buchen", { documents })).sort()).toEqual(documents.sort());
    const { hits, total } = await search("Bestellung", { limit: 1 });
    expect(hits).toHaveLength(1);
    expect(total).toBeGreaterThan(1);
  });

  test("what the page shows already takes no place among the hits, and the others keep their order", async () => {
    const { search } = await start();
    const all = await search("Bestellung");
    const names = all.hits.filter(({ inName }) => inName).map((hit) => hit.document);
    expect(names.length).toBeGreaterThan(1);
    const limit = names.length;
    expect(keysOf(await search("Bestellung", { limit }))).toEqual(names);
    const others = keysOf(all).filter((key) => !names.includes(key));
    const rest = await search("Bestellung", { limit, without: names });
    expect(keysOf(rest)).toEqual(others.slice(0, limit));
    expect(rest.total).toBe(others.length);
    // A document with every word that is shown already: the others do not come in for having some.
    const only = await search("Bewegungsart 101");
    const left = await search("Bewegungsart 101", { without: keysOf(only) });
    expect(left).toMatchObject({ hits: [], total: 0, everyWord: true });
  });

  test("words no document has together: those that have most of them, and it says so", async () => {
    const { search } = await start();
    expect(await search("Handscanner Spedition Inventur")).toMatchObject({
      everyWord: false,
      hits: [{ document: keyOf("inventur") }],
    });
    for (const query of ["", " ", "%", "Quantenphysik", "\u0000", "'; drop users; --"]) {
      expect((await search(query)).hits, query).toEqual([]);
    }
  });
});

/** A server on a version of its own whose documents are `name: text`. */
const startWith = async (texts: Readonly<Record<string, string>>) => (await startOn(texts)).search;

async function startOn(texts: Readonly<Record<string, string>>) {
  const { copy } = seeded();
  const { repoPath, workspace: opened } = await copy();
  const documents = Object.fromEntries(
    Object.entries(texts).map(([name, text], index) => [`d${index}`, { name, text }]),
  );
  await writeCommits(repoPath, [
    { ref: "scenario/eigen", parent: null, files: workspace(documents) },
  ]);
  const server = await startServer({ config: { repoPath }, deps: { workspace: opened } });
  const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
  const search = async (query: string) => {
    const { hits } = await searchAt(server.app, cookie, "scenario/eigen", { query });
    return hits.map((hit) => ({ ...hit, title: textOf(hit.name) }));
  };
  return { search, logs: server.logs };
}

describe("ordinary German words", () => {
  test("the exact word in a text stands before a name that only looks like it", async () => {
    const search = await startWith({
      "Bestellung anlegen": "Lieferant wählen.\n",
      "Anleitung zum Drucken": "Papier einlegen.\n",
      "Update einspielen": "Neu starten.\n",
      "Kartons falten": "Deckel zu.\n",
      Abteilungen: "Übersicht.\n",
      Umzug:
        "Die Stelle wechseln, die Leiter aufstellen, Daten sichern, Karte zeigen, Teile zählen.\n",
    });
    for (const query of ["Stelle", "Stellen", "Leiter", "Daten", "Karte", "Teile"]) {
      expect((await search(query))[0]?.title, query).toBe("Umzug");
    }
    // Another form of a word in a name is a hit in the name all the same.
    expect((await search("Bestellungen"))[0]).toMatchObject({ inName: true });
  });

  // The words themselves have their tables in `document-search-text.test.ts`.
  test("PostgreSQL says of every text what `levelOf` says", async () => {
    const { app, db } = await startServer();
    const texts = [...new Set(WORD_FORMS.map(([, text]) => text))].map((text) => ({
      content: contentIdOf(text),
      format: SEARCH_FORMAT,
      ...searchableText(`# Eins\n\n${text}\n`),
    }));
    await db.insert(documentTexts).values(texts);
    const contents = texts.map(({ content }) => content);
    const queries = WORD_FORMS.map(([query]) => query);
    for (const query of [...queries, "MES starten", "Fräsen am MES.", "ÖL prüfen", "Wo ist ID"]) {
      const words = searchWords(query);
      const found = await app.documentSearch.match(contents, words, "");
      for (const { content, plain, words: folded } of texts) {
        const levels = words.map((word) => levelOf(folded, word, plain));
        expect(
          found.get(content)?.words.map(({ level }) => level) ?? words.map(() => 0),
          `${query}: ${plain}`,
        ).toEqual(levels);
      }
    }
  });
});

describe("an abbreviation among other words", () => {
  const TEXTS = {
    "Messekontakte erfassen": "Visitenkarten abtippen.\n",
    Endprüfung: "Der Strom wird gemessen. Fehlt ein Messwert, wird noch einmal gemessen.\n",
    "Am Terminal anmelden":
      "Das MES-Terminal zeigt die Anmeldung. Fehlt sie, den Grund erfassen.\n",
    "Ölwechsel an der Presse": "Altöl in das Fass geben.\n",
    "Presse reinigen": "Handschuhe wechseln, wenn Öl daran ist.\n",
  };
  const start = async () => {
    const { search } = await startOn(TEXTS);
    return async (query: string) => (await search(query)).map(({ title }) => title);
  };

  test("is not found inside other words, in a name or a text", async () => {
    const titles = await start();
    // No text has „Störgrund“; „mes“ in „Messe“ says nothing about the question.
    for (const query of ["MES Störgrund fehlt", "Störgrund fehlt im MES"]) {
      const found = await titles(query);
      expect(found[0], query).toBe("Am Terminal anmelden");
      expect(found, query).not.toContain("Messekontakte erfassen");
    }
    expect(await titles("MES fehlt")).toEqual(["Am Terminal anmelden"]);
    expect((await titles("MES erfassen"))[0]).toBe("Am Terminal anmelden");
    // With its sentence's point behind it, too.
    expect(await titles("Störgrund fehlt im MES.")).not.toContain("Messekontakte erfassen");
  });

  test("may alone, or in a search all in capitals, be the beginning of a word", async () => {
    const titles = await start();
    for (const query of ["MES", "Mes", "mes", "Messe", "VISITENKARTEN MES", "Visitenkarten Mes"])
      expect((await titles(query))[0], query).toBe("Messekontakte erfassen");
  });

  test("is no short German word: these begin many others", async () => {
    const titles = await start();
    for (const query of ["Öl wechseln", "öl presse"])
      expect((await titles(query))[0], query).toBe("Ölwechsel an der Presse");
    expect(await titles("Öl nachfüllen")).toContain("Ölwechsel an der Presse");
  });

  test("is found where the text has it in capitals, also as a part, or for itself in small letters", async () => {
    const { search } = await startOn({
      Eins: "EDIFACT-Nachrichten lesen. Der Editor bleibt zu.\n",
      Zwei: "PC01 einschalten und anmelden. Die Kapsel ist leer.\n",
      Drei: "Unter mes.example.com anmelden.\n",
      Vier: "Zwei LKWs an die Rampe.\n",
      Fünf: "Vor der Messe am MES-Terminal anmelden, dann die Messung.\n",
      Sechs: "Im Editor eine Nachricht schreiben und anmelden.\n",
    });
    const marked = async (query: string) =>
      (await search(query)).map(({ title, passage }) => [title, ...foundIn(passage)]);
    expect(await marked("EDI Nachricht")).toEqual([["Eins", "EDIFACT-Nachrichten"]]);
    expect(await marked("PC anmelden")).toEqual([["Zwei", "PC01", "anmelden"]]);
    expect(await marked("LKW Rampe")).toEqual([["Vier", "LKWs", "Rampe"]]);
    expect(await marked("MES anmelden")).toEqual([
      ["Fünf", "MES-Terminal", "anmelden"],
      ["Drei", "mes.example.com", "anmelden"],
    ]);
  });
});

describe("the index", () => {
  test("a text that cannot be prepared costs the others nothing", async () => {
    const unpreparable = `Den Gabelstapler laden. ${UNPREPARABLE}\n`;
    const { search, logs } = await startOn({
      Eins: unpreparable,
      Zwei: "Den Gabelstapler laden.\n",
    });
    expect((await search("Gabelstapler")).map(({ title }) => title)).toEqual(["Zwei"]);
    const told = logs.filter((line) => line.includes("document search: text not searchable"));
    expect(told).toHaveLength(1);
    // Which one it is, by the id of its content; nothing of the text.
    expect(told[0]).toContain(contentIdOf(unpreparable));
    expect(told[0]).not.toContain("Gabelstapler");
  });

  test("nobody waits for more than one search of somebody else", async () => {
    const { app } = await start();
    const order: string[] = [];
    const turn = (user: string, name: string) =>
      app.documentSearch.inTurn(user, async () => void order.push(name));
    await Promise.all([turn("a", "a1"), turn("a", "a2"), turn("a", "a3"), turn("b", "b1")]);
    expect(order.indexOf("b1")).toBeLessThan(order.indexOf("a3"));
  });

  test("a search that waited too long for the one before it answers 503, and the next one finds again", async () => {
    const { app, cookie, search } = await start({ documentSearchWaitMs: 20 });
    // Its texts are there: this is about the queue of the searches.
    await search("Bestellung");
    const gate = Promise.withResolvers<void>();
    const before = app.documentSearch.inTurn("somebody", () => gate.promise);
    const busy = await post(app, cookie, "Bestellung");
    expect(busy.statusCode, busy.body).toBe(503);
    expect(busy.json()).toEqual({
      code: "service_unavailable",
      message: "Too many searches at once; try again",
    });
    gate.resolve();
    await before;
    expect((await search("Bestellung")).hits).not.toEqual([]);
  });

  test("nothing is prepared or searched for a client that has gone", async () => {
    const { app, db } = await start();
    const compiled = await app.models.getCompiled("main");
    if (compiled === null) throw new Error("main is not there");
    const match = vi.spyOn(app.documentSearch, "match");
    const ask = (gone: boolean) =>
      app.documentSearch.search(compiled, { query: "Bestellung", limit: 5 }, "one", () => gone);
    expect(await ask(true)).toEqual({ hits: [], total: 0, everyWord: true });
    expect(await db.select().from(documentTexts)).toEqual([]);
    expect(match).not.toHaveBeenCalled();
    expect((await ask(false)).hits).not.toEqual([]);
    expect(match).toHaveBeenCalledOnce();
  });

  test("the passages belong to the turn: the next search waits for them too", async () => {
    const { app, search } = await start();
    const done: unknown[] = [];
    const { inTurn } = app.documentSearch;
    const spied: typeof inTurn = (user, task) =>
      inTurn.call(app.documentSearch, user, async () => {
        const result = await task();
        done.push(result);
        return result;
      }) as ReturnType<typeof task>;
    vi.spyOn(app.documentSearch, "inTurn").mockImplementation(spied);
    const { hits } = await search("Bewegungsart 101");
    expect(hits[0]?.passage).not.toBeNull();
    expect(done).toMatchObject([{ hits }]);
  });

  test("searches every kind of version, each with its own text", async () => {
    const { search, commits } = await start();
    expect(keysOf(await search("Transportkachel"))).toEqual([]);
    expect(keysOf(await search("Transportkachel", {}, "scenario/erp-neu"))).toEqual([
      keyOf("versand"),
    ]);
    expect(keysOf(await search("Fernschreiber", {}, commits[0]))).toEqual([keyOf("versand")]);
    expect(keysOf(await search("Fernschreiber"))).toEqual([]);
  });

  test("has one row for a text, whoever holds it, and is made again when it was emptied", async () => {
    const { search, db } = await start();
    await search("Bestellung");
    await search("Bestellung", {}, "scenario/erp-neu");
    const rows = await db.select({ content: documentTexts.content }).from(documentTexts);
    expect(rows.map(({ content }) => content)).toContain(contentIdOf(DOCUMENTS.edi?.text ?? ""));
    expect(new Set(rows.map(({ content }) => content)).size).toBe(rows.length);
    await db.delete(documentTexts);
    expect(keysOf(await search("Fernwirkung"))).toEqual([]);
    expect(keysOf(await search("Speditionen"))).toEqual([keyOf("versand")]);
    // An entry of another build is no entry.
    await db.update(documentTexts).set({ format: SEARCH_FORMAT + 1, words: " nichts " });
    expect(keysOf(await search("Speditionen"))).toEqual([keyOf("versand")]);
  });

  test("a text committed over REST is found at once, and one written past the app too", async () => {
    const server = await start();
    const { search, app, repoPath } = server;
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const head = server.commits[1] as string;
    const saved = await app.inject({
      method: "POST",
      url: "/api/v1/refs/main/commits",
      headers: { cookie },
      payload: {
        expectedParent: head,
        origin: "editor",
        changes: {
          upsert: [
            { path: `${FOLDER}/versand.md`, content: "Der Gefahrgutzettel gehört außen dran.\n" },
          ],
        },
      },
    });
    expect(saved.statusCode, saved.body).toBe(201);
    expect(keysOf(await search("Gefahrgutzettel"))).toEqual([keyOf("versand")]);
    await writeCommits(repoPath, [
      {
        ref: "main",
        parent: saved.json().commit,
        files: withText("versand", "Mit\r\nWindows-Zeilen: Ladungssicherung\r\n"),
      },
    ]);
    expect(keysOf(await search("Ladungssicherung"))).toEqual([keyOf("versand")]);
  });

  test("the sweep makes what every ref needs and drops what none holds", async () => {
    const { app, db } = await start();
    const old = { format: SEARCH_FORMAT, plain: "", words: "", headings: "" };
    await db.insert(documentTexts).values([
      { ...old, content: "a".repeat(40), lastUsedAt: new Date(Date.now() - 48 * 3_600_000) },
      { ...old, content: "b".repeat(40) },
    ]);
    await app.documentSearch.sweep();
    const kept = (await db.select().from(documentTexts)).map(({ content }) => content);
    expect(kept).toContain(contentIdOf("Versand mit der Transportkachel, ohne Bestellfreigabe.\n"));
    expect(kept).not.toContain("a".repeat(40));
    expect(kept).toContain("b".repeat(40));
  });
});

describe("what people search for", () => {
  const WORD = "Geheimwortsuche";

  test("stands in no log line, neither for an answer nor for a refusal nor for a database that fails", async () => {
    const { app, cookie, logs, db, search } = await start();
    await search(WORD);
    const url = "/api/v1/refs/main/documents/search";
    const post = (payload: object | string, at = url) =>
      app.inject({
        method: "POST",
        url: at,
        headers: { cookie, "content-type": "application/json" },
        payload,
      });
    expect((await post({ query: WORD, more: WORD })).statusCode).toBe(400);
    expect((await post(`{"query": "${WORD}`)).statusCode).toBe(400);
    expect((await post({ query: WORD.repeat(20) })).statusCode).toBe(400);
    expect((await post({ query: WORD }, url.replace("main", "scenario%2Fgone"))).statusCode).toBe(
      404,
    );
    await db.execute(sql`alter table document_texts rename column headings to gone`);
    expect((await post({ query: WORD })).statusCode).toBe(500);
    await db.execute(sql`alter table document_texts rename column gone to headings`);
    const output = logs.join("").toLowerCase();
    expect(output).toContain("/documents/search");
    expect(output).toContain("database operation failed");
    expect(output).not.toContain(WORD.toLowerCase());
  });

  test("needs a login and a role that reads the model", async () => {
    const server = await start();
    const { app } = server;
    const ask = (headers: Record<string, string>) =>
      app.inject({
        method: "POST",
        url: "/api/v1/refs/main/documents/search",
        headers,
        payload: { query: "Bestellung" },
      });
    expect((await ask({})).statusCode).toBe(401);
    const { cookie } = await sessionFor(server, []);
    expect((await ask({ cookie })).statusCode).toBe(403);
    expect((await ask({ cookie: server.cookie, origin: "https://evil.example" })).statusCode).toBe(
      403,
    );
  });
});
