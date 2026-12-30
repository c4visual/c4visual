// The search by meaning (#665), with a container played by the test: it turns texts into numbers by the words it knows. The real model runs in the
// Docker job (scripts/search-model-smoke.mjs).
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_VECTOR_BYTES,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeSearchResponse,
  KnowledgeTexts,
} from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import { describe, expect, onTestFinished, test, vi } from "vitest";
import { searchVectors } from "../src/db/schema.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { VectorIndex } from "../src/search/vector-index.ts";
import { VectorStore } from "../src/search/vectors.ts";
import { buildInfo } from "../src/version.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const TOKEN = "x".repeat(40);

/** What the texts of these tests are about: each row is one direction of the numbers. */
const MEANINGS = [
  ["bestellung", "purchase order"],
  ["rechnung", "invoice"],
  ["drucker", "printer"],
];

/** Each meaning has eight of the numbers, so that one alone has the length 254 of the model's vectors. */
const EACH = 8;

function numbersOf(text: string): Int8Array {
  const vector = new Int8Array(KNOWLEDGE_VECTOR_BYTES);
  const found = MEANINGS.flatMap((words, at) =>
    words.some((word) => text.toLowerCase().includes(word)) ? [at] : [],
  );
  // Something about none of it points away from all of them.
  const directions = found.length === 0 ? [MEANINGS.length] : found;
  const size = Math.round(254 / Math.sqrt(EACH * directions.length));
  for (const at of directions) vector.fill(size, at * EACH, (at + 1) * EACH);
  return vector;
}

async function world(meaning = true) {
  const w = await knowledgeWorld(startServer, { container: TOKEN, meaning });
  const ask = async (body: unknown, token = TOKEN) => {
    const answer = await w.server.app.inject({
      method: "POST",
      url: KNOWLEDGE_JOBS_PATHS.texts,
      headers: {
        authorization: `Bearer ${token}`,
        [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
        "content-type": "application/json",
      },
      payload: JSON.stringify(body),
    });
    return { status: answer.statusCode, json: answer.statusCode === 204 ? null : answer.json() };
  };
  /** Plays the container until `stop`. Collects what it was given. */
  const container = () => {
    const given: KnowledgeTexts["texts"][] = [];
    let isOver = false;
    const run = (async () => {
      let done: object[] = [];
      while (!isOver) {
        const { status, json } = await ask({ model: "ready", done });
        if (status !== 200) break;
        const { texts } = KnowledgeTexts.parse(json);
        given.push(texts);
        done = texts.map(({ id, text }) => ({
          id,
          vector: Buffer.from(numbersOf(text).buffer).toString("base64"),
        }));
      }
    })();
    return {
      given,
      stop: async () => {
        isOver = true;
        w.server.app.knowledgeMeaning.warm();
        await run;
      },
    };
  };
  type Queries = string | readonly string[];
  const search = async (query: Queries, options: object = {}) =>
    KnowledgeSearchResponse.parse(
      (
        await w.call(w.viewer, "POST", "/api/v1/knowledge/search", {
          queries: typeof query === "string" ? [query] : query,
          ...options,
        })
      ).json,
    );
  const inUse = async (texts: Readonly<Record<string, string>>) => {
    const { id } = await w.source("Handbuch");
    const pages = Object.entries(texts).map(([title, text]) => page(title, { title, text }));
    await w.prepare(id, [batch(pages)]);
    await w.use(id);
    await w.server.app.passageIndex.sweep();
    return id;
  };
  const vectors = () => w.server.db.$count(searchVectors);
  const computed = (count: number) =>
    vi.waitFor(async () => expect(await vectors()).toBe(count), { timeout: 4000, interval: 10 });
  /** Searches until the vectors are read, which the first search only begins. */
  const byMeaning = async (query: Queries, options: object = {}) =>
    vi.waitFor(
      async () => {
        const answer = await search(query, options);
        expect(answer.by).toBe("meaning");
        return answer;
      },
      { timeout: 3000, interval: 20 },
    );
  return { ...w, ask, container, search, inUse, vectors, computed, byMeaning };
}

const TEXTS = {
  "Release a purchase order": "A purchase order needs a release.",
  "Pay an invoice": "An invoice is paid on its day. Message EK-2140 stops it.",
  "Printer without paper": "The printer blinks.",
};

test("a German question finds the English page, once its passages have their numbers", async () => {
  const w = await world();
  await w.inUse(TEXTS);
  const before = await w.search("Wie gebe ich eine Bestellung frei?");
  expect(before).toMatchObject({ by: "words", pages: { hits: [] } });

  const container = w.container();
  await w.computed(3);
  const { pages } = await w.byMeaning("Wie gebe ich eine Bestellung frei?");
  expect(pages.hits.map(({ title, weak }) => [title, weak])).toEqual([
    ["Release a purchase order", false],
    // Always the nearest there are; a page says of these that they hardly fit.
    ["Pay an invoice", true],
    ["Printer without paper", true],
  ]);
  // A code stands in front, however near something else is, and what words find is not weak.
  const code = (await w.byMeaning("EK-2140 bei der Bestellung")).pages.hits;
  expect(code.map(({ title, weak }) => [title, weak]).slice(0, 2)).toEqual([
    ["Pay an invoice", false],
    ["Release a purchase order", false],
  ]);
  // The title and the headings belong to what a passage says.
  expect(container.given.flat()).toContainEqual({
    id: expect.any(String),
    kind: "passage",
    text: "Pay an invoice\nAn invoice is paid on its day. Message EK-2140 stops it.",
  });
  await container.stop();
});

test("an empty search, sent when a search field opens, makes the first real one go by meaning", async () => {
  const w = await world();
  await w.inUse(TEXTS);
  const container = w.container();
  await w.computed(3);
  expect(await w.search(" ")).toMatchObject({ pages: { hits: [], more: false } });
  await vi.waitFor(() =>
    expect(container.given.flat().some(({ kind }) => kind === "question")).toBe(true),
  );
  await container.stop();
  const again = w.container();
  expect((await w.search("Bestellung")).by).toBe("meaning");
  await again.stop();
});

test("a token gets by meaning, too, only what is open to an AI, and what has gone is not found", async () => {
  const w = await world();
  const id = await w.inUse(TEXTS);
  const container = w.container();
  await w.computed(3);
  await w.byMeaning("Drucker");
  const token = await w.token();
  const search = async () =>
    (await w.call(token, "POST", "/api/v1/knowledge/search", { queries: ["Drucker"] })).json;
  expect(await search()).toMatchObject({ by: "meaning", pages: { hits: [] } });
  await w.call(w.expert, "PUT", `${id}/ai`, { ai: true });
  expect((await search()).pages.hits[0].title).toBe("Printer without paper");

  await w.prepare(id, [batch([page("Neu", { title: "Neu", text: "Nothing." })])]);
  await w.use(id);
  await new KnowledgeTidy({ db: w.server.db, pictures: { drop: async () => {} } as never }).run();
  await w.server.app.passageIndex.sweep();
  await w.computed(1);
  const after = await w.byMeaning("Drucker");
  expect(after.pages.hits.map(({ title }) => title)).toEqual(["Neu"]);
  await container.stop();
});

test("passages go together by their length, so a question never waits for more than a full one", async () => {
  const w = await world();
  const texts = [1300, 1300, 100, 100, 1300, 700, 700, 700];
  await w.inUse(
    Object.fromEntries(texts.map((length, at) => [`S${at}`, `${at} `.padEnd(length, "x ").trim()])),
  );
  const given: number[] = [];
  for (let left = texts.length; left > 0; left -= given.at(-1) as number)
    given.push((await w.ask({ model: "ready", done: [] })).json.texts.length);
  expect(given).toEqual([1, 2, 2, 2, 1]);
});

test("a question goes out before the passages, and stands in no table and no log", async () => {
  const w = await world();
  await w.inUse(
    Object.fromEntries(Array.from({ length: 12 }, (_, at) => [`Seite ${at}`, "invoice"])),
  );
  const meaning = w.server.app.knowledgeMeaning;
  const first = await w.ask({ model: "ready", done: [] });
  expect(first.json.texts).toHaveLength(8);
  const searches: Promise<unknown>[] = [];
  // Once the vectors are read, the question is sent.
  await vi.waitFor(async () => {
    searches.push(w.search("Geheimwortsuche"));
    const next = await meaning.next({ model: "ready", done: [] }, AbortSignal.timeout(500));
    expect(next?.texts).toContainEqual({
      id: expect.any(String),
      kind: "question",
      text: "Geheimwortsuche",
    });
  });
  const { rows } = (await w.server.db.execute(
    sql`select count(*)::int as jobs from knowledge_jobs`,
  )) as unknown as {
    rows: { jobs: number }[];
  };
  expect(rows).toEqual([{ jobs: 0 }]);
  await Promise.all(searches);
  // Nor where something goes wrong: numbers nobody asked for, a container that leaves, a database that is away.
  await w.ask({ model: "ready", done: [{ id: "Geheimwortsuche", vector: "x" }] });
  await meaning.next({ model: "ready", done: [] }, AbortSignal.abort());
  const execute = vi.spyOn(w.server.db, "execute").mockRejectedValue(new Error("away"));
  const failed = await w.call(w.viewer, "POST", "/api/v1/knowledge/search", {
    queries: ["Geheimwortsuche"],
  });
  execute.mockRestore();
  expect(failed.status).toBe(500);
  expect(JSON.stringify(failed.json)).not.toContain("Geheimwort");
  expect(w.server.logs.join("").toLowerCase()).not.toContain("geheimwort");
});

test("without numbers in time the words answer alone, and nobody else waits for that", async () => {
  const w = await world();
  await w.inUse({ Lager: "Das Lager" });
  const container = w.container();
  await w.byMeaning("Lager");
  await container.stop();
  // It takes the question and never comes back.
  const taken = w.ask({ model: "ready", done: [] });
  const search = w.search("Lager");
  expect((await taken).json.texts).toMatchObject([{ kind: "question", text: "Lager" }]);
  let isOver = false;
  void search.then(() => {
    isOver = true;
  });
  const tables = await w.search("Lager", { layers: ["tables"] });
  expect(tables.by).toBe("words");
  // The dictionaries always go by words: there is nothing to wait for.
  expect(tables).not.toHaveProperty("withoutMeaning");
  expect(isOver).toBe(false);
  expect(await search).toMatchObject({
    ...{ by: "words", withoutMeaning: "late" },
    pages: { hits: [{ title: "Lager" }] },
  });
});

test("what is only the nearest there is counts for no system", async () => {
  const w = await world();
  await w.inUse(TEXTS);
  const container = w.container();
  await w.computed(3);
  const { pages, systems } = await w.byMeaning("Kantine");
  expect(pages.hits.map(({ weak }) => weak)).toEqual([true, true, true]);
  expect(systems).toEqual([]);
  expect((await w.byMeaning("Drucker")).systems).toEqual([{ element: "element:erp", hits: 1 }]);
  await container.stop();
});

test("what an admin reads counts the same passages for words and for meaning: only those that can be found", async () => {
  const w = await world();
  const admin = await sessionFor(w.server, [{ role: "admin" }]);
  const counted = async () => {
    const { json } = await w.call(admin, "GET", "/api/v1/admin/knowledge-index");
    return [json.passages, json.vectors, json.complete];
  };
  const id = await w.inUse({ Lager: "Das Lager" });
  expect(await counted()).toEqual([1, 0, true]);
  const container = w.container();
  await w.computed(1);
  expect(await counted()).toEqual([1, 1, true]);
  // Words and numbers of a prepared state are made early, and nobody finds them.
  const next = ["Halle", "Rampe"].map((title) => page(title, { title, text: title }));
  await w.prepare(id, [batch(next)]);
  await w.server.app.passageIndex.sweep();
  await w.computed(3);
  expect(await counted()).toEqual([1, 1, true]);
  await w.use(id);
  expect(await counted()).toEqual([2, 2, true]);
  await container.stop();
});

test("of several searches a good hit is quoted, not one that hardly fits and stands further in front", async () => {
  const w = await world();
  await w.inUse({
    Office:
      "## Desk\n\nA purchase order lies here.\n\n## Corner\n\nThe printer stands here, an invoice in it.",
    "Printer without paper": "The printer blinks.",
  });
  const container = w.container();
  await w.computed(3);
  const office = async (...queries: string[]) => {
    const { hits } = (await w.byMeaning(queries)).pages;
    // Each search alone has it at another place: in front where it is only the nearest there is.
    if (queries.length === 1) expect(hits[queries[0] === "Drucker" ? 1 : 0]?.title).toBe("Office");
    const { path, heading, weak } = hits.find(({ title }) => title === "Office") ?? {};
    return { path, heading, weak };
  };
  // For the first search it is only the nearest there is, by a passage that has nothing to do with it.
  const loose = { path: ["Office", "Desk"], heading: 1, weak: true };
  const good = { path: ["Office", "Corner"], heading: 2, weak: false };
  expect(await office("Kantine")).toEqual(loose);
  expect(await office("Drucker")).toEqual(good);
  expect(await office("Kantine", "Drucker")).toEqual(good);
  expect(await office("Drucker", "Kantine")).toEqual(good);
  expect(await office("Kantine", "Mensa")).toEqual(loose);
  await container.stop();
});

test("an admin sees why the search goes by words alone", async () => {
  const w = await world();
  const admin = await sessionFor(w.server, [{ role: "admin" }]);
  const state = async () =>
    (await w.call(admin, "GET", "/api/v1/admin/knowledge-container")).json.meaning;
  // Whoever searches is told only where the same search may find more later, and only where there is a text for it.
  const why = async () => (await w.search("Lager")).withoutMeaning;
  await w.inUse({ Lager: "Das Lager" });
  expect([await state(), await why()]).toEqual(["no-container", undefined]);
  void w.ask({ model: "memory", done: [] });
  await vi.waitFor(async () => expect(await state()).toBe("memory"));
  for (const [model, seen, later] of [
    ["busy", "busy", "busy"],
    ["broken", "broken", undefined],
    ["ready", "on", "late"],
  ] as const) {
    void w.ask({ model, done: [] });
    await vi.waitFor(async () => expect(await state()).toBe(seen));
    expect(await why(), model).toBe(later);
  }
  // Whatever waits is answered when the server ends.
});

test("switched off, no text leaves the server", async () => {
  const w = await world(false);
  await w.inUse(TEXTS);
  const meaning = w.server.app.knowledgeMeaning;
  expect(meaning.state).toBe("off");
  expect(await meaning.next({ model: "ready", done: [] }, AbortSignal.timeout(200))).toBeNull();
  expect(await w.search("printer")).toMatchObject({ by: "words", pages: { hits: [{}] } });
});

test("only the container is let in, with numbers for what it was asked", async () => {
  const w = await world();
  await w.inUse(TEXTS);
  const vector = Buffer.alloc(KNOWLEDGE_VECTOR_BYTES, 1).toString("base64");
  expect((await w.ask({ model: "ready", done: [] }, "wrong")).status).toBe(401);
  for (const done of [
    [{ id: "1", vector }],
    [{ id: "1", vector: vector.slice(4) }],
    [{ id: "1", vector, more: 1 }],
    "x",
  ])
    expect((await w.ask({ model: "ready", done })).status, JSON.stringify(done)).toBe(422);
  const { texts } = (await w.ask({ model: "ready", done: [] })).json;
  // A second container, while the first one is replaced, takes nothing away from it.
  await w.inUse(Object.fromEntries(Array.from({ length: 6 }, (_, at) => [`Neu ${at}`, `x${at}`])));
  expect((await w.ask({ model: "ready", done: [] })).status).toBe(200);
  expect((await w.ask({ model: "ready", done: [{ id: texts[0].id, vector }] })).status).toBe(200);
  expect(await w.vectors()).toBe(1);
  const twice = [texts[1], texts[1]].map(({ id }) => ({ id, vector }));
  expect((await w.ask({ model: "ready", done: twice })).status).toBe(422);
});

describe("the texts for a container", () => {
  const gone = () => AbortSignal.abort();

  test("a question that went to a container which has gone is given to the next one", async () => {
    const w = await world();
    await w.inUse({ Lager: "Lager" });
    const container = w.container();
    await w.byMeaning("Lager");
    await container.stop();
    const meaning = w.server.app.knowledgeMeaning;
    const numbers = meaning.ask(["Lager"], 3000);
    expect(await meaning.next({ model: "ready", done: [] }, gone())).toBeNull();
    const given = await meaning.next({ model: "ready", done: [] }, AbortSignal.timeout(2000));
    const [question] = given?.texts ?? [];
    expect(question).toMatchObject({ kind: "question", text: "Lager" });
    const vector = Buffer.from(numbersOf("invoice").buffer).toString("base64");
    const done = [{ id: question?.id ?? "", vector }];
    await meaning.next({ model: "ready", done }, gone());
    expect(await numbers).toEqual([numbersOf("invoice")]);
  });
});

describe("the vectors in memory", () => {
  test("after a failed reading the old ones answer, and the next search reads again", async () => {
    const w = await world();
    await w.inUse(TEXTS);
    const container = w.container();
    await w.computed(3);
    await container.stop();
    const lines: object[] = [];
    let isAway = false;
    const db = new Proxy(w.server.db, {
      get: (target, name) =>
        name === "execute" && isAway
          ? () => Promise.reject(new Error("away"))
          : Reflect.get(target, name, target),
    });
    const index = new VectorIndex({ db, log: { error: (line) => lines.push(line) } });
    onTestFinished(() => index.close());
    const nearest = async () =>
      (await index.nearest(numbersOf("invoice"), ["p1", "p2", "p3", "p99"], 1))?.[0]?.passage;
    expect(await nearest()).toBeUndefined();
    expect(await index.load()).toBe(true);
    const before = await nearest();
    expect(before).toBeGreaterThan(0);

    isAway = true;
    index.passagesGone();
    expect(await index.load()).toBe(false);
    expect(lines).toHaveLength(1);
    expect(await nearest()).toBe(before);
    // What comes meanwhile is there at once, and after the next reading as well as the database has it.
    index.add([
      { passage: 1000, owner: "p99", vector: new Uint8Array(numbersOf("invoice").buffer) },
    ]);
    expect((await index.nearest(numbersOf("invoice"), ["p99"], 1))?.[0]?.passage).toBe(1000);
    isAway = false;
    expect(await index.load()).toBe(true);
    expect(await index.nearest(numbersOf("invoice"), ["p99"], 1)).toEqual([]);
    expect(await nearest()).toBe(before);
  });

  test("the nearest passage of each owner, the nearest owner first, and only of the allowed ones", () => {
    const store = new VectorStore();
    const add = (passage: number, owner: string, ...numbers: number[]) => {
      const vectors = new Int8Array(KNOWLEDGE_VECTOR_BYTES);
      vectors.set(numbers);
      store.add({ passages: Float64Array.of(passage), owners: [owner], vectors });
    };
    add(1, "p1", 10, 0);
    add(2, "p1", 100, 0);
    add(3, "p2", 0, 100);
    add(2 ** 40, "d3", 50, 50);
    const question = new Int8Array(KNOWLEDGE_VECTOR_BYTES);
    question.set([100, 10]);
    expect(
      store
        .nearest(question, ["p1", "p2", "d3", "p9"], 2)
        .map(({ owner, passage }) => [owner, passage]),
    ).toEqual([
      ["p1", 2],
      ["d3", 2 ** 40],
    ]);
    expect(store.nearest(question, ["p2"], 5)).toEqual([
      { owner: "p2", passage: 3, nearness: 1000 / 254 ** 2 },
    ]);
    expect(store.nearest(question, [], 5)).toEqual([]);
  });
});
