// A list of tables and columns from the page to the prepared state (#664): the place, the bytes, the container's parts, and every way it can
// fail. The container is a few lines of `fetch` here; its reader has tests of its own (apps/knowledge).
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeJobOffer,
} from "@c4visual/api-contract";
import { describe, expect, test, vi } from "vitest";
import { knowledgeJobs } from "../src/db/schema.ts";
import { buildInfo } from "../src/version.ts";
import { useInflight, useTestServer } from "./helpers.ts";
import { KNOWLEDGE_URL, knowledgeWorld } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const track = useInflight();
const TOKEN = "knowledge-test-credential-0123456789";
const ANSWERS = { basis: "own-database", text: "Auszug vom Test", ai: true };
const FILE = "Tabelle;Spalte\nKOPF;NR\n";
const PARTS = [
  {
    tables: [
      {
        database: null,
        schema: null,
        name: "KOPF",
        columns: [{ name: "NR", type: null, key: null, description: null }],
      },
    ],
  },
  { unread: {}, unreadExamples: [], cut: 0, ignoredColumns: [], ignoredSheets: [] },
];

async function world() {
  const w = await knowledgeWorld(startServer, {
    container: TOKEN,
    limits: { dictionaryBytes: 1000 },
  });
  const { id } = await w.source("Datenbank", "element:erp", "dictionary");
  const address = await w.server.app.listen({ host: "127.0.0.1", port: 0 });
  const headers = {
    authorization: `Bearer ${TOKEN}`,
    [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
  };
  const post = (path: string, body: object, lease?: string) =>
    fetch(`${address}${path}`, {
      method: "POST",
      headers: {
        ...headers,
        "content-type": "application/json",
        ...(lease === undefined ? {} : { [KNOWLEDGE_LEASE_HEADER]: lease }),
      },
      body: JSON.stringify(body),
    });
  await post(KNOWLEDGE_JOBS_PATHS.wait, { lane: "none" });
  const place = (bytes = FILE.length, answers: object = ANSWERS) =>
    w.call(w.expert, "POST", `${id}/dictionary`, { ...answers, bytes });
  /** Sends the file and lets the container take it; answers what it may do next. */
  const upload = async () => {
    const { json } = await place();
    const sent = track(
      fetch(`${address}/api/v1/knowledge/uploads/${json.place}`, {
        method: "PUT",
        headers: { cookie: w.expert.cookie, "content-type": "application/octet-stream" },
        body: FILE,
      }),
    );
    const offered = await (await post(KNOWLEDGE_JOBS_PATHS.wait, { lane: "other" })).json();
    const { id: job, lease, job: what } = KnowledgeJobOffer.parse(offered);
    const to = (path: string) => path.replace(":id", job);
    const file = await fetch(`${address}${to(KNOWLEDGE_JOBS_PATHS.input)}`, {
      headers: { ...headers, [KNOWLEDGE_LEASE_HEADER]: lease },
    });
    expect(await file.text()).toBe(FILE);
    expect((await sent).status).toBe(200);
    return {
      what,
      batch: (number: number, body: object) =>
        post(to(KNOWLEDGE_JOBS_PATHS.batch).replace(":number", String(number)), body, lease),
      end: (body: object) => post(to(KNOWLEDGE_JOBS_PATHS.end), body, lease),
    };
  };
  const maintenance = async () =>
    (await w.call(w.expert, "GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`)).json.sources[0]
      .details.maintenance;
  return { ...w, id, address, place, upload, maintenance };
}

test("a list goes from the page through the container into the preview and into use", async () => {
  const w = await world();
  const { what, batch, end } = await w.upload();
  expect(what).toEqual({ kind: "file", parameters: { bytes: FILE.length, reader: "dictionary" } });
  expect(await w.maintenance()).toMatchObject({
    basis: { basis: "licence" },
    open: { status: "filling" },
  });
  for (const [at, part] of PARTS.entries()) expect((await batch(at + 1, part)).status).toBe(200);
  expect((await end({ outcome: "done" })).status).toBe(200);
  expect(await w.maintenance()).toMatchObject({ open: { status: "complete" }, failed: null });
  await w.use(w.id);
  expect(await w.maintenance()).toMatchObject({
    basis: { basis: "own-database", text: "Auszug vom Test" },
  });
  const { json } = await w.call(w.viewer, "POST", `${w.id}/tables/search`, { text: "nr" });
  expect(json.tables).toMatchObject([{ name: "KOPF", match: "column" }]);
});

test("the small request before it refuses what a large one would hear too late", async () => {
  const w = await world();
  expect((await w.place(1001)).json).toMatchObject({ code: "payload_too_large" });
  expect((await w.place(10, { ...ANSWERS, text: " " })).status).toBe(400);
  const { id: files } = await w.source("Handbuch", "element:erp", "files");
  const body = { ...ANSWERS, bytes: 10 };
  expect((await w.call(w.expert, "POST", `${files}/dictionary`, body)).status).toBe(404);
  expect((await w.call(w.viewer, "POST", `${w.id}/dictionary`, body)).status).toBe(403);
  expect((await w.call(await w.token(), "POST", `${w.id}/dictionary`, body)).status).toBe(403);
  // None of them has taken the one place, nor changed an answer.
  expect(await w.maintenance()).toMatchObject({ basis: { basis: "licence" } });
  const { batch, end } = await w.upload();
  await batch(1, PARTS[0] as object);
  await end({ outcome: "done" });
  expect((await w.place()).json).toMatchObject({ code: "knowledge_state_open" });
});

test.each([
  ["file-too-large", "list-too-large"],
  ["file-too-slow", "list-too-slow"],
  ["error", "reader"],
])("what the container gives up for is what the page says: %s", async (reason, said) => {
  const w = await world();
  const { batch, end } = await w.upload();
  await batch(1, PARTS[0] as object);
  await end({ outcome: "failed", reason });
  expect(await w.maintenance()).toMatchObject({ open: null, failed: { reason: said } });
  // The next one may come at once.
  expect((await w.place()).status).toBe(201);
});

test("a container that says done without a table has not done it", async () => {
  const w = await world();
  const { end } = await w.upload();
  const answer = await end({ outcome: "done" });
  expect([answer.status, await answer.json()]).toEqual([422, { refused: "incomplete" }]);
});

test("a no on AI holds at once, also for the list in use", async () => {
  const w = await world();
  await w.call(w.expert, "PUT", `${w.id}/ai`, { ai: true });
  await w.place(10, { ...ANSWERS, ai: false });
  const { json } = await w.call(w.expert, "GET", `${KNOWLEDGE_URL}?ref=main&element=element:erp`);
  expect(json.sources[0].ai).toBe(false);
});

describe("somebody answers for the source while a list is on its way (#1016)", () => {
  const SEEN = { basis: { basis: "licence", text: "CC BY 4.0" }, ai: true };
  /** A dictionary with „Ja“, seen that way by whoever sends a list now. */
  async function asked() {
    const w = await world();
    const say = async (what: string, body: object) =>
      expect((await w.call(w.expert, "PUT", `${w.id}/${what}`, body)).status).toBe(200);
    await say("ai", { ai: true });
    const send = async (place: string) => {
      const answer = await fetch(`${w.address}/api/v1/knowledge/uploads/${place}`, {
        method: "PUT",
        headers: { cookie: w.expert.cookie, "content-type": "application/octet-stream" },
        body: FILE,
      });
      return [answer.status, ((await answer.json()) as { readonly code?: string }).code];
    };
    const stands = async () => {
      const { ai, details } = (await w.call(w.expert, "GET", w.id)).json;
      const jobs = await w.server.db.select().from(knowledgeJobs);
      return { ai, open: details.maintenance.open, jobs: jobs.length };
    };
    return { ...w, say, send, stands };
  }
  const REFUSED = [409, "knowledge_answers_changed"];

  test.each([
    ["a „Nein“ against the „Ja“ of the list", "ai", { ai: false }, false],
    ["another basis", "basis", { basis: "consent", text: "Mail vom 1. März" }, true],
  ])(
    "%s, after the place: nothing is prepared, no byte is read, and the place is free",
    async (_, what, body, ai) => {
      const w = await asked();
      // As from a page of 0.6.6, which does not say what it saw: from the place on the server knows it.
      const { json } = await w.place();
      await w.say(what, body);
      expect(await w.send(json.place)).toEqual(REFUSED);
      expect(await w.stands()).toEqual({ ai, open: null, jobs: 0 });
      expect((await w.place()).status).toBe(201);
    },
  );

  test("before the first place or between two of them: only what the window saw tells it", async () => {
    const w = await asked();
    await w.say("ai", { ai: false });
    // The page asks for a new place by itself when a file broke off, with the answers and the window it has.
    const next = await w.place(FILE.length, { ...ANSWERS, seen: SEEN });
    expect([next.status, next.json.code]).toEqual(REFUSED);
    expect(await w.stands()).toEqual({ ai: false, open: null, jobs: 0 });
    // Whoever has seen the „Nein“ may say „Ja“ again.
    const known = { ...ANSWERS, seen: { ...SEEN, ai: false } };
    expect((await w.place(FILE.length, known)).status).toBe(201);
  });

  test("a „Nein“ said by itself before stands whatever becomes of the list, and stops no second try (#1045)", async () => {
    const w = await asked();
    await w.say("ai", { ai: false, seen: true });
    const no = { ...ANSWERS, ai: false, seen: { ...SEEN, ai: false } };
    await w.say("basis", { basis: "consent", text: "Mail vom 1. März" });
    expect((await w.place(FILE.length, no)).json.code).toBe("knowledge_answers_changed");
    expect((await w.stands()).ai).toBe(false);
    await w.say("basis", SEEN.basis);
    expect((await w.place(FILE.length, no)).status).toBe(201);
  });

  test("a „Nein“ nobody has touched replaces no „Ja“ somebody else has said (#1045)", async () => {
    const w = await asked();
    const untouched = { ...ANSWERS, ai: false, seen: { ...SEEN, ai: null } };
    expect((await w.place(FILE.length, untouched)).json.code).toBe("knowledge_answers_changed");
    expect(await w.stands()).toEqual({ ai: true, open: null, jobs: 0 });
  });

  test("the same answer once more from somebody else stops nothing", async () => {
    const w = await asked();
    const { json } = await w.place();
    await w.say("ai", { ai: false });
    await w.say("ai", { ai: true });
    const sent = track(w.send(json.place));
    await vi.waitFor(async () => expect((await w.stands()).open).not.toBeNull());
    await w.server.app.close().catch(() => {});
    await sent.catch(() => {});
  });
});
