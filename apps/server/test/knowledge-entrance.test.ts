import { REPEAT_HEADER } from "@c4visual/api-contract";
// The one entrance for content from outside (ADR-0053 §2): batches, refusals, limits, using and refusing a state.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { knowledgePages, knowledgeStates, knowledgeTotals, pictures } from "../src/db/schema.ts";
import { pageKey, SLOW_PAGES_MAX } from "../src/knowledge/entrance.ts";
import * as files from "./fixtures/pictures.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const bytes = (data: string) => Buffer.from(data, "base64");

test("a new state is seen by nobody until it is used, then it replaces the old one in one step", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [batch([page("a"), page("b", { parent: "a" }), page("c", { position: 1 })])]);
  expect((await w.call(w.viewer, "GET", `${id}/pages`)).status).toBe(404);
  expect((await w.call(w.viewer, "GET", `${id}/pages?prepared=true`)).status).toBe(404);
  expect((await w.call(w.expert, "GET", `${id}/pages?prepared=true`)).json.pages).toHaveLength(2);
  expect((await w.use(id)).json.details.live).toMatchObject({ pages: 3, incomplete: false });
  expect(await w.titles(id)).toEqual(["Seite a", "Seite c"]);
  expect(await w.titles(id, `?parent=${pageKey("a")}`)).toEqual(["Seite b"]);

  // The next one: a stays, b has another text, c is gone, d is new, e was not read and never known.
  await w.prepare(id, [
    batch([page("b", { parent: "a", text: "anders" }), page("d", { position: 2 })], {
      stays: [{ reference: "a" }],
      unread: [{ reference: "e", code: "too-large" }],
    }),
  ]);
  const { json: state } = await w.call(w.expert, "GET", `${id}/state`);
  expect(state).toMatchObject({
    status: "complete",
    pages: 3,
    report: { added: 1, changed: 1, same: 1, gone: 1, unread: { "too-large": 1 } },
  });
  expect(await w.titles(id)).toEqual(["Seite a", "Seite c"]);
  await w.use(id);
  expect(await w.titles(id)).toEqual(["Seite a", "Seite d"]);
  const b = await w.call(w.viewer, "GET", `${id}/pages/${pageKey("b")}`);
  expect(b.json).toMatchObject({ text: "anders", above: [{ title: "Seite a" }] });
});

test("a page of a wiki that could not be read this time keeps its text and its day; one it no longer has is gone", async () => {
  let now = new Date("2026-12-01T08:00:00Z");
  const w = await knowledgeWorld(startServer, { now: () => now });
  const { id } = await w.source();
  await w.prepare(id, [batch(["a", "b", "c", "d"].map((name) => page(name)))]);
  await w.use(id);
  now = new Date("2026-12-01T08:30:00Z");
  const unread = [
    { reference: "b", code: "unreadable" as const },
    { reference: "c", code: "not-found" as const },
    { reference: "d", code: "forbidden" as const },
  ];
  await w.prepare(id, [batch([page("a")], { unread })]);
  expect((await w.call(w.expert, "GET", `${id}/state`)).json.report).toMatchObject({
    gone: 2,
    unread: { unreadable: 1, "not-found": 1, forbidden: 1 },
  });
  await w.use(id);
  expect((await w.titles(id)).sort()).toEqual(["Seite a", "Seite b"]);
  const read = async (key: string) =>
    (await w.call(w.viewer, "GET", `${id}/pages/${pageKey(key)}`)).json.readAt;
  expect([await read("a"), await read("b")]).toEqual([
    "2026-12-01T08:30:00.000Z",
    "2026-12-01T08:00:00.000Z",
  ]);
});

test("of files nothing is carried over: a page that was not read has no text, and the way to the original", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const original = (at: number) => ({ kind: "file" as const, file: "handbuch.pdf", page: at });
  await w.prepare(id, [
    batch([page("s1", { original: original(1) }), page("s2", { original: original(2) })]),
  ]);
  await w.use(id);
  const known = { parent: null, position: 1, title: "Seite 2", original: original(2) };
  await w.prepare(id, [
    batch(
      [
        page("s1", { original: original(1), text: "neue Ausgabe" }),
        page("s3", { text: "slow", original: original(3) }),
      ],
      {
        unread: [
          { reference: "s2", code: "unreadable", page: known },
          { reference: "ganze-datei.pdf", code: "encrypted" },
        ],
      },
    ),
  ]);
  await w.use(id);
  const read = async (reference: string) =>
    (await w.call(w.viewer, "GET", `${id}/pages/${await w.addressOf(id, reference)}`)).json;
  expect(await read("s2")).toMatchObject({ text: "", unread: "unreadable", original: original(2) });
  expect(await read("s3")).toMatchObject({ text: "", unread: "too-slow", original: original(3) });
  expect(await read("s1")).toMatchObject({ text: "neue Ausgabe", unread: null });
  expect(await w.titles(id)).toHaveLength(3);
});

test("a batch is stored once, in its order, and refused as a whole", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const add = (number: number, input: unknown) => w.entrance.addBatch(state, number, input);
  expect(await add(2, batch([page("a")]))).toEqual({ refused: { code: "gap" } });
  expect(await add(1, batch([page("a")]))).toEqual({ stored: true, status: "filling" });
  // Sent again after a lost answer, whatever is in it now.
  expect(await add(1, batch([page("other")]))).toEqual({ stored: true, status: "filling" });
  const refusals: [unknown, object][] = [
    [{ pages: [] }, { code: "schema" }],
    [batch([{ ...page("x"), author: "Eva" } as never]), { code: "schema" }],
    [batch([page("x"), page("x")]), { code: "duplicate" }],
    [batch([page("x"), page("a")]), { code: "duplicate" }],
    [batch([], { stays: [{ reference: "x" }] }), { code: "unknown-reference" }],
    [
      batch([page("x"), page("y", { text: "a\n\n[x](javascript:1)" })]),
      { code: "markdown-link", page: 1, line: 3 },
    ],
    [
      batch([page("x", { text: "unsicht\u200Bbar" })]),
      { code: "markdown-unseen", page: 0, line: 1 },
    ],
    [
      batch([page("x", { original: { kind: "web", url: "http://wiki.example.com" } })]),
      { code: "original", page: 0 },
    ],
    [batch([page("x", { title: "Rechnung\u202Efdp" })]), { code: "unseen", page: 0 }],
    [batch([page("x", { version: "24\u200B" })]), { code: "unseen", page: 0 }],
    [
      batch([page("x", { original: { kind: "file", file: "a\u{E0041}.pdf" } })]),
      { code: "unseen", page: 0 },
    ],
    [
      batch([], {
        unread: [
          {
            reference: "x",
            code: "unreadable",
            page: { parent: null, position: 0, title: "a\u202Eb", original: page("x").original },
          },
        ],
      }),
      { code: "unseen" },
    ],
    [batch([page("x", { date: "0000-01-01" })]), { code: "schema" }],
    [batch([page("x\uD83D")]), { code: "schema" }],
    [batch([page("x", { original: { kind: "web", url: "https://x.de/\0" } })]), { code: "schema" }],
    [
      batch(Array.from({ length: 5 }, (_, at) => page(`g${at}`, { text: "x".repeat(900_000) }))),
      { code: "batch-size" },
    ],
    [
      batch([page("x", { text: `![x](picture:${"ab".repeat(32)})` })]),
      { code: "unknown-picture", page: 0 },
    ],
    [
      batch([
        page("x", {
          lost: [
            { code: "chart", count: 1 },
            { code: "chart", count: 2 },
          ],
        }),
      ]),
      { code: "lost", page: 0 },
    ],
    [batch([page("x", { text: "ä".repeat(600_000) })]), { code: "text-size", page: 0 }],
  ];
  for (const [input, refused] of refusals) expect(await add(2, input)).toEqual({ refused });
  expect(await add(2, batch([page("x")]))).toMatchObject({ stored: true });
  await w.entrance.end(state, "complete");
  expect(await add(3, batch([page("y")]))).toEqual({ refused: { code: "closed" } });
  expect((await w.call(w.expert, "GET", `${id}/state`)).json.pages).toBe(2);
});

test("what a job writes about itself holds with the batch or not at all", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const crash = async () => {
    throw new Error("the server stops here");
  };
  await expect(w.entrance.addBatch(state, 1, batch([page("a")]), crash)).rejects.toThrow("stops");
  expect(await w.server.db.$count(knowledgePages)).toBe(0);
  let written = 0;
  const write = async () => {
    written++;
  };
  // Sent once more it is stored, and a third time it changes nothing.
  for (let at = 0; at < 2; at++)
    expect(await w.entrance.addBatch(state, 1, batch([page("a")]), write)).toMatchObject({
      stored: true,
    });
  expect(written).toBe(1);
  await expect(w.entrance.end(state, "complete", undefined, { within: crash })).rejects.toThrow(
    "stops",
  );
  await w.entrance.end(state, "complete", undefined, { within: write });
  expect(written).toBe(2);
  expect((await w.call(w.expert, "GET", `${id}/state`)).json).toMatchObject({
    status: "complete",
    pages: 1,
  });
});

test("a tree that says something impossible loses no page", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [
    batch([
      page("ring-1", { parent: "ring-2" }),
      page("ring-2", { parent: "ring-1" }),
      page("self", { parent: "self" }),
      page("orphan", { parent: "nowhere" }),
      page("child", { parent: "orphan" }),
    ]),
  ]);
  await w.use(id);
  // The ring is opened at one of its two pages, and the other one stands below it.
  const top: string[] = await w.titles(id);
  expect(top).toHaveLength(3);
  const below = await Promise.all(
    top.map((title) => w.titles(id, `?parent=${pageKey(title.replace("Seite ", ""))}`)),
  );
  expect([...top, ...below.flat()].sort()).toEqual([
    "Seite child",
    "Seite orphan",
    "Seite ring-1",
    "Seite ring-2",
    "Seite self",
  ]);
});

test("pictures come before their page, and one the store does not take is lost", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const added = await w.entrance.addPicture(state, bytes(files.png));
  if (!("hash" in added)) throw new Error("not stored");
  expect(await w.entrance.addPicture(state, bytes(files.png))).toEqual(added);
  expect(await w.entrance.addPicture(state, bytes(files.gif))).toEqual({ lost: "picture-type" });
  expect(await w.entrance.addPicture(state, bytes(files.webpAnimated))).toEqual({
    lost: "picture-animated",
  });
  const shown = page("a", { text: `![x](picture:${added.hash})` });
  expect(await w.entrance.addBatch(state, 1, batch([shown]))).toMatchObject({ stored: true });
  await w.entrance.end(state, "complete");
  await w.use(id);
  const url = `${id}/pictures/${added.hash}`;
  expect((await w.call(w.viewer, "GET", url)).raw.headers["content-type"]).toBe("image/png");
  // A page that stays brings its picture along.
  await w.prepare(id, [batch([], { stays: [{ reference: "a" }] })]);
  await w.use(id);
  expect((await w.call(w.viewer, "GET", url)).status).toBe(200);
});

test("the limits of the install stop a state, and what is there stays to be looked at", async () => {
  const w = await knowledgeWorld(startServer, {
    limits: { pages: 2, textBytes: 1000, pictureBytes: 1 },
  });
  const { id } = await w.source();
  const stopped = async (
    fill: (state: string) => Promise<unknown>,
    answer: object,
    reason: string,
  ) => {
    const state = await w.entrance.open(id, w.by(), { uploaded: false });
    await w.entrance.addBatch(state, 1, batch([page("a")]));
    expect(await fill(state)).toEqual(answer);
    const { json } = await w.call(w.expert, "GET", `${id}/state`);
    expect(json).toMatchObject({ status: "stopped", reason, pages: 1 });
    return state;
  };
  const refuse = (state: string) => w.call(w.expert, "POST", `${id}/state/refuse`, { state });
  const second =
    (...pages: Parameters<typeof batch>[0]) =>
    (state: string) =>
      w.entrance.addBatch(state, 2, batch(pages));
  await refuse(
    await stopped(
      second(page("b"), page("c")),
      { refused: { code: "limit-pages" } },
      "limit-pages",
    ),
  );
  const long = page("b", { text: "x".repeat(1000) });
  await refuse(await stopped(second(long), { refused: { code: "limit-text" } }, "limit-text"));
  await stopped(
    (state) => w.entrance.addPicture(state, bytes(files.png)),
    { limit: "limit-pictures" },
    "limit-pictures",
  );
  // Neither the picture nor its bytes stay behind.
  expect(await w.server.db.select({ hash: pictures.hash }).from(pictures)).toEqual([]);
  expect((await w.use(id)).json.details.live).toMatchObject({ pages: 1, incomplete: true });
});

test("the texts of all sources share one limit, open states included, and one that stays counts once", async () => {
  const w = await knowledgeWorld(startServer, { limits: { textBytes: 1000 } });
  const one = await w.source("Eins");
  const two = await w.source("Zwei");
  await w.prepare(one.id, [batch([page("a", { text: "x".repeat(600) })])]);
  const state = await w.entrance.open(two.id, w.by(), { uploaded: false });
  const long = batch([page("a", { text: "y".repeat(500) })]);
  expect(await w.entrance.addBatch(state, 1, long)).toEqual({ refused: { code: "limit-text" } });
  // The same page in a new state of its source takes nothing.
  await w.use(one.id);
  await w.prepare(one.id, [batch([], { stays: [{ reference: "a" }] })]);
  await w.use(one.id);
  expect(await w.server.db.select().from(knowledgeTotals)).toEqual([{ id: 1, textBytes: 600 }]);
});

test("a page that takes too long is left out, and too many of them end the state, also in batches that are refused", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const slow = (from: number, count: number) =>
    Array.from({ length: count }, (_, at) => page(`s${from + at}`, { text: "slow" }));
  expect(await w.entrance.addBatch(state, 1, batch([page("a"), ...slow(0, 1)]))).toEqual({
    stored: true,
    status: "filling",
  });
  const bad = page("x", { text: "[x](javascript:1)" });
  expect(await w.entrance.addBatch(state, 2, batch([...slow(1, 10), bad]))).toMatchObject({
    refused: { code: "markdown-link", page: 10 },
  });
  expect(await w.entrance.addBatch(state, 2, batch(slow(1, SLOW_PAGES_MAX - 11)))).toEqual({
    refused: { code: "slow-pages" },
  });
  const [row] = await w.server.db
    .select()
    .from(knowledgeStates)
    .where(eq(knowledgeStates.id, state));
  expect(row).toMatchObject({
    status: "failed",
    reason: "slow-pages",
    pages: 1,
    report: { unread: { "too-slow": 1 } },
  });
  // It cannot be used, and holds up no new attempt.
  expect((await w.call(w.expert, "GET", `${id}/state`)).status).toBe(404);
  await w.prepare(id, [batch([page("a")])]);
  expect((await w.use(id)).status).toBe(200);
});

test("a batch sent again while the first is still being checked is answered as stored", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  let written = 0;
  const both = await Promise.all(
    [1, 2].map(() =>
      w.entrance.addBatch(state, 1, batch([page("a")]), async () => {
        written++;
      }),
    ),
  );
  expect(both).toEqual([
    { stored: true, status: "filling" },
    { stored: true, status: "filling" },
  ]);
  expect(written).toBe(1);
  expect(await w.server.db.$count(knowledgePages)).toBe(1);
});

test("pictures that come along with pages that stay count against the limit", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const added = await w.entrance.addPicture(state, bytes(files.png));
  const text = `![x](picture:${"hash" in added ? added.hash : ""})`;
  await w.entrance.addBatch(state, 1, batch([page("a", { text })]));
  await w.entrance.end(state, "complete");
  await w.use(id);
  // As if the setting had been lowered since: the limit is 1 MB.
  await w.server.db.update(pictures).set({ bytes: 2 * 1024 * 1024 });
  const next = await w.entrance.open(id, w.by(), { uploaded: false });
  const stays = batch([], { stays: [{ reference: "a" }] });
  expect(await w.entrance.addBatch(next, 1, stays)).toEqual({
    refused: { code: "limit-pictures" },
  });
  expect((await w.call(w.expert, "GET", `${id}/state`)).json).toMatchObject({
    status: "stopped",
    reason: "limit-pictures",
    pages: 0,
  });
});

test("one state at a time: whoever starts another is told who prepared the open one", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const other = await sessionFor(w.server, [{ role: "expert" }]);
  const state = await w.prepare(id, [batch([page("a")])], true);
  await expect(
    w.entrance.open(id, { kind: "schedule" }, { uploaded: false }),
  ).rejects.toMatchObject({
    code: "knowledge_state_open",
    details: { id: state, preparedKind: "person", visible: false },
  });
  // Somebody else's upload: neither to be looked into nor used, but refused.
  expect((await w.call(other, "GET", `${id}/state`)).status).toBe(404);
  const { json } = await w.call(w.expert, "GET", `${id}/state`);
  const seen = { state, changedAt: json.changedAt, live: null };
  expect((await w.call(other, "POST", `${id}/state/use`, seen)).status).toBe(404);
  expect((await w.call(other, "POST", `${id}/state/refuse`, { state })).status).toBe(204);
  expect((await w.call(w.expert, "POST", `${id}/state/use`, seen)).json.code).toBe(
    "knowledge_state_changed",
  );
  expect((await w.call(w.viewer, "GET", `${id}/pages`)).status).toBe(404);
});

test("only what was looked at is used", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.prepare(id, [batch([page("a")])]);
  const { json } = await w.call(w.expert, "GET", `${id}/state`);
  const seen = { state, changedAt: json.changedAt, live: null };
  for (const other of [
    { ...seen, changedAt: "2026-01-01T00:00:00.000Z" },
    { ...seen, live: state },
    { ...seen, state: "00000000-0000-4000-8000-000000000000" },
  ])
    expect((await w.call(w.expert, "POST", `${id}/state/use`, other)).status).toBe(409);
  expect((await w.call(w.viewer, "POST", `${id}/state/use`, seen)).status).toBe(403);
  expect((await w.call(w.expert, "POST", `${id}/state/use`, seen)).status).toBe(200);
});

test("used twice at once, as a browser sends it when the connection breaks: once, and both are told so (#979)", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const state = await w.prepare(id, [batch([page("a")])]);
  const { json } = await w.call(w.expert, "GET", `${id}/state`);
  const seen = { state, changedAt: json.changedAt, live: null };
  const click = { [REPEAT_HEADER]: "00000000-0000-4000-8000-000000000001" };
  const use = () => w.call(w.expert, "POST", `${id}/state/use`, seen, click);
  const both = await Promise.all([use(), use()]);
  expect(both.map(({ status }) => status)).toEqual([200, 200]);
  expect(both[1]?.json).toEqual(both[0]?.json);
  // Refusing answers without a body, and is told again as well.
  const next = await w.prepare(id, [batch([page("a"), page("b")])]);
  const again = { [REPEAT_HEADER]: "00000000-0000-4000-8000-000000000002" };
  const refuse = () => w.call(w.expert, "POST", `${id}/state/refuse`, { state: next }, again);
  const refused = await Promise.all([refuse(), refuse()]);
  expect(refused.map(({ status }) => status)).toEqual([204, 204]);
});
