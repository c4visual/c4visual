import { DocumentSearchResponse } from "@c4visual/api-contract";
import { contentIdOf, type DocumentKey } from "@c4visual/model";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, test, vi } from "vitest";
import { documentTexts } from "../src/db/schema.ts";
import { SEARCH_FORMAT } from "../src/documents/search-text.ts";
import { companyUpload } from "./demo-company.ts";
import { DEMO_QUERIES, DOCUMENTS, QUERIES } from "./document-search-fixture.ts";
import { type SeedCommit, useSeededRepository, writeCommits } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Finding words in documents (#566) over REST on real git: the twenty German queries, codes and parts of words, every
// kind of version, an index that makes itself, and nothing of a search in any log line.

const startServer = useTestServer({ warm: true, compiles: true });

afterEach(() => vi.restoreAllMocks());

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

async function start() {
  const { commits, copy } = seeded();
  const { repoPath, workspace: opened } = await copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace: opened } });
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

const keyOf = (id: string) => `document:einkauf.${id}` as DocumentKey;
const keysOf = ({ hits }: DocumentSearchResponse) => hits.map((hit) => hit.document);
const textOf = (pieces: readonly { text: string }[] | null | undefined) =>
  (pieces ?? []).map(({ text }) => text).join("");
const foundIn = (pieces: readonly { text: string; found: boolean }[] | null | undefined) =>
  (pieces ?? []).filter(({ found }) => found).map(({ text }) => text);

describe("what a search finds", () => {
  test("twenty German queries: at least 18 have the document among the first five", async () => {
    const { search } = await start();
    const missed: string[] = [];
    for (const [query, id] of QUERIES) {
      const keys = keysOf(await search(query));
      if (!keys.slice(0, 5).includes(keyOf(id))) missed.push(`${query}: ${keys.join(", ")}`);
    }
    expect(QUERIES).toHaveLength(20);
    expect(missed).toEqual([]);
  });

  test("twenty more on the demo company: at least 18", async () => {
    const { copy } = seeded();
    const { repoPath, workspace: opened } = await copy();
    await writeCommits(repoPath, [
      { ref: "scenario/demo", parent: null, files: Object.fromEntries(companyUpload) },
    ]);
    const server = await startServer({ config: { repoPath }, deps: { workspace: opened } });
    const { cookie } = await sessionFor(server, [{ role: "viewer" }]);
    const missed: string[] = [];
    for (const [query, id] of DEMO_QUERIES) {
      const keys = keysOf(await searchAt(server.app, cookie, "scenario/demo", { query }));
      if (!keys.slice(0, 5).includes(`document:${id}` as DocumentKey))
        missed.push(`${query}: ${keys.join(", ")}`);
    }
    expect(DEMO_QUERIES).toHaveLength(20);
    // „Lieferung annehmen“ never says „Wareneingang“, the word somebody types for it.
    expect(missed.length, missed.join("\n")).toBeLessThanOrEqual(2);
  });

  test.each([
    ["ME21N", "bestellung_anlegen", "ME21N"],
    ["21n", "bestellung_anlegen", "ME21N"],
    ["ORA-00942", "erp_fehler", "ORA-00942"],
    ["00942", "erp_fehler", "ORA-00942"],
    ["C_ORDER_ID", "erp_fehler", "C_ORDER_ID"],
    ["ORDER", "erp_fehler", "C_ORDER_ID"],
  ])("%s is found in %s as %s", async (query, id, word) => {
    const { search } = await start();
    const { hits } = await search(query);
    const hit = hits.find((one) => one.document === keyOf(id));
    expect(foundIn(hit?.passage).join(" ")).toContain(word);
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
async function startWith(texts: Readonly<Record<string, string>>) {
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
  return async (query: string) => {
    const { hits } = await searchAt(server.app, cookie, "scenario/eigen", { query });
    return hits.map((hit) => ({ ...hit, title: textOf(hit.name) }));
  };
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

  test.each([
    ["Abschluss", "Den Auftrag abschließen."],
    ["abschließen", "Nach dem Abschluss drucken."],
    ["schließen", "Das Tor ist geschlossen."],
    ["angeschlossen", "Den Scanner anschließen."],
    ["Freigabe", "Die Bestellung freigeben."],
    ["Konto", "Konten abstimmen."],
    ["Firma", "Zwei Firmen."],
    ["Storno", "Den Beleg stornieren."],
    ["Email", "Eine E-Mail senden."],
    ["Nothalt", "Den Not-Halt drücken."],
    ["SAP-System", "Im SAP System."],
    ["5000", "Ab 5.000 Euro."],
    ["5.000", "Ab 5000 Euro."],
  ])("%s finds „%s“", async (query, text) => {
    const search = await startWith({ Eins: `${text}\n`, Zwei: "Etwas anderes.\n" });
    const hits = await search(query);
    expect(hits.map(({ title }) => title)).toEqual(["Eins"]);
    expect(foundIn(hits[0]?.passage)).not.toEqual([]);
  });

  test("a single digit counts where it stands alone", async () => {
    const search = await startWith({ Eins: "In Halle 5, Regal 13.\n", Zwei: "In Halle 3.\n" });
    const hits = await search("Halle 3");
    expect(hits.map(({ title }) => title)).toEqual(["Zwei"]);
    expect(foundIn(hits[0]?.passage)).toEqual(["Halle", "3"]);
  });

  test("the marks keep every character whole", async () => {
    const search = await startWith({
      Eins: "Vor \u{1D400}\u{1D401}\u{1D402} da\u0308nn Gro\u00ADße.\n",
    });
    expect(foundIn((await search("abc"))[0]?.passage)).toEqual(["\u{1D400}\u{1D401}\u{1D402}"]);
    expect(foundIn((await search("große"))[0]?.passage)).toEqual(["Gro\u00ADße"]);
  });
});

describe("the index", () => {
  test("a text that cannot be prepared costs the others nothing", async () => {
    // More list markers in one line than a call takes arguments (`replacePictures`).
    const hostile = `${"- ".repeat(200_000)}![x](picture:${"a".repeat(64)})\n`;
    const search = await startWith({ Eins: hostile, Zwei: "Den Gabelstapler laden.\n" });
    expect((await search("Gabelstapler")).map(({ title }) => title)).toEqual(["Zwei"]);
  });

  test("nobody waits for more than one search of somebody else", async () => {
    const { app } = await start();
    const order: string[] = [];
    const turn = (user: string, name: string) =>
      app.documentSearch.inTurn(user, async () => void order.push(name));
    await Promise.all([turn("a", "a1"), turn("a", "a2"), turn("a", "a3"), turn("b", "b1")]);
    expect(order.indexOf("b1")).toBeLessThan(order.indexOf("a3"));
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
