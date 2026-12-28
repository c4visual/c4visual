// What is left of knowledge sources nobody reads any more (ADR-0053 §8), and the running total of the pictures.
import { sql } from "drizzle-orm";
import { expect, test } from "vitest";
import {
  knowledgePages,
  knowledgeSources,
  knowledgeStatePages,
  knowledgeStatePictures,
  knowledgeStates,
  knowledgeTotals,
  pictures,
  pictureTotals,
} from "../src/db/schema.ts";
import { KnowledgeTidy, knowledgePictureUses } from "../src/knowledge/tidy.ts";
import { PictureService } from "../src/pictures/service.ts";
import * as files from "./fixtures/pictures.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const HOUR = 60 * 60_000;

async function tidyWorld() {
  let now = new Date("2026-12-01T08:00:00Z");
  const w = await knowledgeWorld(startServer, { now: () => now });
  const { db } = w.server;
  const store = new PictureService({
    db,
    maxBytes: 1024 * 1024,
    shelves: {
      document: { maxTotalBytes: 1024 * 1024, uses: async () => new Map() },
      knowledge: { maxTotalBytes: 1024 * 1024, uses: knowledgePictureUses },
    },
    recordAudit: async () => {},
    log: { info: () => {}, error: () => {} },
  });
  const tidy = (held: readonly string[] = []) =>
    new KnowledgeTidy({
      db,
      pictures: store,
      held: async () => new Set(held),
      now: () => now,
    });
  const counts = async () => ({
    sources: await db.$count(knowledgeSources),
    states: await db.$count(knowledgeStates),
    places: await db.$count(knowledgeStatePages),
    pages: await db.$count(knowledgePages),
    named: await db.$count(knowledgeStatePictures),
    pictures: await db.$count(pictures),
  });
  const later = (hours: number) => {
    now = new Date(now.getTime() + hours * HOUR);
  };
  /** A state of `pages` with one picture, prepared and ended. */
  const withPicture = async (id: string, data: string, pages: number, uploaded = false) => {
    const state = await w.entrance.open(id, w.by(), { uploaded });
    const added = await w.entrance.addPicture(state, Buffer.from(data, "base64"));
    if (!("hash" in added)) throw new Error("not stored");
    const all = Array.from({ length: pages }, (_, at) => page(`p${at}`, { position: at }));
    all[0] = page("p0", { text: `![x](picture:${added.hash})` });
    await w.entrance.addBatch(state, 1, batch(all));
    await w.entrance.end(state, "complete");
    return { state, hash: added.hash };
  };
  return { ...w, db, store, tidy, counts, later, withPicture };
}

test("a replaced state goes with what only it had; a deleted source goes as a whole", async () => {
  const w = await tidyWorld();
  const { id } = await w.source();
  await w.withPicture(id, files.png, 3);
  await w.use(id);
  // p1 stays, p0 has another picture, p2 is gone.
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const added = await w.entrance.addPicture(state, Buffer.from(files.webp, "base64"));
  const text = `![x](picture:${"hash" in added ? added.hash : ""})`;
  await w.entrance.addBatch(
    state,
    1,
    batch([page("p0", { text })], { stays: [{ reference: "p1" }] }),
  );
  await w.entrance.end(state, "complete");
  await w.use(id);
  expect(await w.counts()).toMatchObject({ states: 2, places: 5, pages: 4, pictures: 2 });
  expect(await w.tidy().run()).toBe(1);
  expect(await w.counts()).toEqual({
    sources: 1,
    states: 1,
    places: 2,
    pages: 2,
    named: 1,
    pictures: 1,
  });
  expect(await w.titles(id)).toEqual(["Seite p0", "Seite p1"]);

  await w.call(w.expert, "DELETE", id);
  await w.tidy().run();
  expect(Object.values(await w.counts())).toEqual([0, 0, 0, 0, 0, 0]);
  expect(await w.db.select().from(pictureTotals)).toEqual([
    { purpose: "knowledge", count: 0, bytes: 0 },
  ]);
  expect(await w.db.select().from(knowledgeTotals)).toEqual([{ id: 1, textBytes: 0 }]);
});

test("a stop in the middle loses nothing: the next run goes on", async () => {
  const w = await tidyWorld();
  const { id } = await w.source();
  const { state } = await w.withPicture(id, files.png, 2);
  await w.call(w.expert, "POST", `${id}/state/refuse`, { state });
  const first = new KnowledgeTidy({
    db: w.db,
    pictures: w.store,
    // Ends after the first batch, as a restart would.
    rest: async () => first.stop(),
  });
  expect(await first.run()).toBe(0);
  expect(await w.counts()).toMatchObject({ states: 1, places: 0, named: 1, pictures: 1 });
  expect(await w.tidy().run()).toBe(1);
  expect(await w.counts()).toMatchObject({ sources: 1, states: 0, pages: 0, pictures: 0 });
});

test("an upload nobody decided on goes after a day, everything else after 30 days", async () => {
  const w = await tidyWorld();
  const uploaded = await w.source("Handbuch");
  const read = await w.source("Wiki");
  const filled = await w.source("Lang");
  await w.prepare(uploaded.id, [batch([page("a")])], true);
  await w.prepare(read.id, [batch([page("a")])]);
  // A reading that takes longer than a day, and an upload a job still holds.
  const long = await w.entrance.open(filled.id, w.by(), { uploaded: true });
  w.later(22);
  await w.tidy([long]).run();
  expect(await w.counts()).toMatchObject({ states: 3 });
  w.later(3);
  await w.tidy([long]).run();
  expect(await w.counts()).toMatchObject({ sources: 3, states: 2 });
  expect(await w.entrance.addBatch(long, 1, batch([page("a")]))).toMatchObject({ stored: true });
  w.later(27 * 24);
  await w.tidy([long]).run();
  expect(await w.counts()).toMatchObject({ states: 2 });
  w.later(3 * 24);
  await w.tidy([long]).run();
  expect(await w.counts()).toMatchObject({ states: 1 });
  await w.tidy().run();
  expect(await w.counts()).toMatchObject({ states: 0 });
});

test("files come in one after the other, and between them no job holds the state: it stays open", async () => {
  const w = await tidyWorld();
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const state = await w.entrance.open(id, w.by(), { uploaded: true });
  w.later(23);
  await w.tidy().run();
  const known = { kind: "file" as const, file: "handbuch.pdf", page: 1 };
  expect(await w.entrance.addBatch(state, 1, batch([page("a", { original: known })]))).toEqual({
    stored: true,
    status: "filling",
  });
});

test("a picture stays while another source or a document has it", async () => {
  const w = await tidyWorld();
  const one = await w.source("Eins");
  const two = await w.source("Zwei");
  for (const { id } of [one, two]) {
    await w.withPicture(id, files.png, 1);
    await w.use(id);
  }
  await w.call(w.expert, "DELETE", one.id);
  await w.tidy().run();
  expect(await w.counts()).toMatchObject({ sources: 1, pictures: 1 });
  await w.store.add({ userId: w.expert.userId }, Buffer.from(files.png, "base64"));
  await w.call(w.expert, "DELETE", two.id);
  await w.tidy().run();
  expect(await w.counts()).toMatchObject({ sources: 0, pictures: 1 });
});

test("the running total follows a rollback, and is put right when it is wrong", async () => {
  const w = await tidyWorld();
  const total = async () =>
    (await w.db.select().from(pictureTotals)).map(({ purpose, count }) => [purpose, count]);
  const owner = { userId: w.expert.userId };
  await w.store.add(owner, Buffer.from(files.png, "base64"));
  const failing = async () => {
    throw new Error("after it was stored");
  };
  await expect(
    w.store.add(owner, Buffer.from(files.webp, "base64"), "document", failing),
  ).rejects.toThrow("after it was stored");
  expect(await total()).toEqual([["document", 1]]);
  await w.db.execute(sql`update picture_totals set count = 7, bytes = 999999999`);
  await expect(w.store.add(owner, Buffer.from(files.webp, "base64"))).rejects.toMatchObject({
    code: "picture_store_full",
  });
  await w.store.recount();
  expect(await total()).toEqual([["document", 1]]);
  await w.db
    .insert(knowledgeTotals)
    .values({ textBytes: 7 })
    .onConflictDoUpdate({
      target: knowledgeTotals.id,
      set: { textBytes: 7 },
    });
  await w.tidy().recountTexts();
  expect(await w.db.select().from(knowledgeTotals)).toEqual([{ id: 1, textBytes: 0 }]);
  await w.store.add(owner, Buffer.from(files.webp, "base64"));
});

test("a picture no state names any more is found later, once an hour", async () => {
  const w = await tidyWorld();
  const { id } = await w.source();
  await w.withPicture(id, files.png, 1);
  await w.db.delete(knowledgeStatePictures);
  await w.tidy().run();
  expect((await w.counts()).pictures).toBe(0);
});
