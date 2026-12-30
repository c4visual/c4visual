// A page an Expert took out for good (ADR-0053 §7): gone at once, and nothing brings it in again for this system.
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import {
  knowledgePages,
  knowledgeRemovedPages,
  knowledgeSources,
  knowledgeStateFiles,
  knowledgeStatePictures,
  knowledgeStates,
  knowledgeTotals,
  pictures,
} from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { textHashOf } from "../src/knowledge/removed.ts";
import * as files from "./fixtures/pictures.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

const remove = (w: Awaited<ReturnType<typeof knowledgeWorld>>, id: string, reference: string) =>
  w.call(w.expert, "DELETE", `${id}/pages/${pageKey(reference)}`);

test("a page of a wiki does not come back, not under another address, number or in another source of the system", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [
    batch([
      page("alt", { pageId: 7, text: "Geheime  Zahlen" }),
      page("kind", { parent: "alt" }),
      page("b"),
    ]),
  ]);
  await w.use(id);
  // Prepared, and not looked at yet: it goes there too, and whoever looks has to look again.
  await w.prepare(id, [
    batch([page("neu", { pageId: 7, text: "anders" }), page("b", { text: "neuer Text" })]),
  ]);
  const looked = (await w.call(w.expert, "GET", `${id}/state`)).json;
  const viewer = await w.call(w.viewer, "DELETE", `${id}/pages/${pageKey("alt")}`);
  expect(viewer.status).toBe(403);
  expect((await remove(w, id, "gibtsnicht")).json.code).toBe("not_found");
  expect((await remove(w, id, "alt")).status).toBe(204);
  // What was below it is still found.
  expect((await w.titles(id)).sort()).toEqual(["Seite b", "Seite kind"]);
  expect((await w.call(w.viewer, "GET", `${id}/pages/${pageKey("alt")}`)).status).toBe(410);
  const now = (await w.call(w.expert, "GET", `${id}/state`)).json;
  expect([looked.pages, now.pages]).toEqual([2, 1]);
  const stale = { state: looked.id, changedAt: looked.changedAt, live: looked.live };
  expect((await w.call(w.expert, "POST", `${id}/state/use`, stale)).status).toBe(409);
  await w.call(w.expert, "POST", `${id}/state/refuse`, { state: now.id });

  await w.prepare(id, [
    batch(
      [
        page("alt", { text: "ganz anders" }),
        page("verschoben", { pageId: 7, text: "auch anders" }),
        page("kopie", { text: " geheime\nZahlen\n" }),
      ],
      {
        stays: [{ reference: "b" }, { reference: "kind", place: { parent: "alt", position: 1 } }],
      },
    ),
  ]);
  const { report } = (await w.call(w.expert, "GET", `${id}/state`)).json;
  expect(report).toMatchObject({ added: 0, removed: 3, same: 2 });
  await w.use(id);
  expect((await w.titles(id)).sort()).toEqual(["Seite b", "Seite kind"]);

  // Another source of a module: the text again, and an address that is only like the other one's.
  const module = await w.source("Handbuch", "element:erp.pps", "files");
  const original = { kind: "file" as const, file: "handbuch.pdf", page: 1 };
  await w.prepare(module.id, [
    batch([page("alt", { original }), page("s2", { original, text: "Geheime Zahlen" })]),
  ]);
  await w.use(module.id);
  expect(await w.titles(module.id)).toEqual(["Seite alt"]);
});

test("a page of a file is told by its text: under a new name, and never the one that has its place now", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const of = (file: string, at: number, text: string) =>
    page(`${file}#${at}`, { original: { kind: "file", file, page: at }, text });
  const linked = (file: string) => `Preise, siehe [oben](page:${pageKey(`${file}#1`)})`;
  await w.prepare(id, [
    batch([of("a.pdf", 1, "Vorwort"), of("a.pdf", 2, linked("a.pdf")), of("a.pdf", 3, "")]),
  ]);
  await w.use(id);
  expect((await remove(w, id, "a.pdf#2")).status).toBe(204);
  // One without a text has nothing to be told by again: only it goes.
  expect((await remove(w, id, "a.pdf#3")).status).toBe(204);
  await w.prepare(id, [
    batch([
      of("b.pdf", 1, "Vorwort"),
      of("b.pdf", 2, linked("b.pdf")),
      of("a.pdf", 2, "Neues Kapitel"),
      of("b.pdf", 3, ""),
    ]),
  ]);
  const state = (await w.call(w.expert, "GET", `${id}/state`)).json;
  // Both places are named: what stands there now has another text, or none, and a person has to look.
  const place = async (file: string, page: number) => ({
    key: await w.addressOf(id, `${file}#${page}`, true),
    original: { kind: "file", file, page },
  });
  expect(state).toMatchObject({
    pages: 3,
    report: { removed: 1, samePlace: 1, samePlaces: [await place("a.pdf", 2)] },
  });
  await w.use(id);
  expect((await w.titles(id)).sort()).toEqual(["Seite a.pdf#2", "Seite b.pdf#1", "Seite b.pdf#3"]);
});

test("a page that stays and was taken out meanwhile is left out alone; an unknown one still ends the batch", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [batch([page("a"), page("b")])]);
  await w.use(id);
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  await remove(w, id, "a");
  const stay = (reference: string) => ({ reference });
  expect(await w.entrance.addBatch(state, 1, batch([], { stays: [stay("c")] }))).toEqual({
    refused: { code: "unknown-reference" },
  });
  const both = batch([], {
    stays: [stay("b")],
    unread: [{ reference: "a", code: "unreadable" }],
  });
  expect(await w.entrance.addBatch(state, 1, both)).toMatchObject({ stored: true });
  expect(await w.entrance.addBatch(state, 2, batch([], { stays: [stay("a")] }))).toMatchObject({
    stored: true,
  });
  await w.entrance.end(state, "complete");
  await w.use(id);
  expect(await w.titles(id)).toEqual(["Seite b"]);
});

test("only what tells the page again stays: no title, no text, no picture nobody else shows", async () => {
  const w = await knowledgeWorld(startServer);
  const { db } = w.server;
  const { id } = await w.source();
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  const add = async (data: string) => {
    const added = await w.entrance.addPicture(state, Buffer.from(data, "base64"));
    if (!("hash" in added)) throw new Error("not stored");
    return added.hash;
  };
  const [own, shared] = [await add(files.png), await add(files.jpeg)];
  await w.entrance.addBatch(
    state,
    1,
    batch([
      page("a", { title: "Gehälter", text: `![x](picture:${own}) ![y](picture:${shared})` }),
      page("b", { text: `![y](picture:${shared})` }),
    ]),
  );
  await w.entrance.end(state, "complete");
  await w.use(id);
  const [before] = await db.select().from(knowledgeTotals);
  await remove(w, id, "a");

  const [row, ...others] = await db.select().from(knowledgeRemovedPages);
  expect(others).toEqual([]);
  expect(row).toMatchObject({ root: "element:erp", reference: "a", wiki: "wiki.example.com" });
  expect(row?.textHash).toMatch(/^[0-9a-f]{64}$/);
  expect(Object.keys(row ?? {}).sort()).toEqual(
    ["id", "pageId", "reference", "removedAt", "root", "textHash", "wiki"].sort(),
  );
  expect((await db.select().from(knowledgePages)).map(({ title }) => title)).toEqual(["Seite b"]);
  expect((await db.select().from(pictures)).map(({ hash }) => hash)).toEqual([shared]);
  expect((await db.select().from(knowledgeStatePictures)).map(({ hash }) => hash)).toEqual([
    shared,
  ]);
  const [after] = await db.select().from(knowledgeTotals);
  expect(after?.textBytes).toBeLessThan(before?.textBytes ?? 0);

  const admin = await sessionFor(w.server, [{ role: "admin" }]);
  const audit = JSON.stringify((await w.call(admin, "GET", "/api/v1/admin/audit?limit=50")).json);
  expect(audit).toContain('"remove-page"');
  expect(audit).not.toContain("Gehälter");
});

test("a number or an address means something in its own wiki only", async () => {
  const w = await knowledgeWorld(startServer);
  const vendor = await w.source("Hersteller");
  const own = await w.source("Eigenes", "element:erp.pps");
  await w.prepare(vendor.id, [batch([page("Preise", { pageId: 42, text: "Liste" })])]);
  await w.use(vendor.id);
  const original = { kind: "web" as const, url: "https://intern.example.com/Preise" };
  const ours = page("Preise", { pageId: 42, original, text: "Unsere Preise" });
  await w.prepare(own.id, [batch([ours])]);
  await w.use(own.id);
  await remove(w, vendor.id, "Preise");
  expect(await w.titles(own.id)).toEqual(["Seite Preise"]);
  await w.prepare(own.id, [batch([{ ...ours, text: "Unsere neuen Preise" }])]);
  await w.use(own.id);
  expect(await w.titles(own.id)).toEqual(["Seite Preise"]);
});

test("a page that went along with another of the same text may still be told to stay", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [
    batch([page("a", { text: "gleich" }), page("b", { text: "gleich" }), page("c")]),
  ]);
  await w.use(id);
  const state = await w.entrance.open(id, w.by(), { uploaded: false });
  await remove(w, id, "a");
  expect(await w.titles(id)).toEqual(["Seite c"]);
  const stays = [{ reference: "b" }, { reference: "c" }];
  expect(await w.entrance.addBatch(state, 1, batch([], { stays }))).toMatchObject({ stored: true });
  // By its name nothing is barred: with another text it is another page.
  expect(await w.entrance.addBatch(state, 2, batch([page("b", { text: "neu" })]))).toMatchObject({
    stored: true,
  });
  await w.entrance.end(state, "complete");
  await w.use(id);
  expect((await w.titles(id)).sort()).toEqual(["Seite b", "Seite c"]);
});

test("the pictures of a page that is left out do not come back with it", async () => {
  const w = await knowledgeWorld(startServer);
  const { db } = w.server;
  const { id } = await w.source();
  const fill = async () => {
    const state = await w.entrance.open(id, w.by(), { uploaded: false });
    const added = await w.entrance.addPicture(state, Buffer.from(files.png, "base64"));
    if (!("hash" in added)) throw new Error("not stored");
    const text = `![Gehälter](picture:${added.hash})`;
    await w.entrance.addBatch(state, 1, batch([page("a", { text }), page("b")]));
    return state;
  };
  await w.entrance.end(await fill(), "complete");
  await w.use(id);
  // Also one that is being filled right now, whose count of bytes goes down again.
  const filling = await fill();
  await remove(w, id, "a");
  const bytes = async () =>
    (await db.select().from(knowledgeStates).where(eq(knowledgeStates.id, filling)))[0]
      ?.pictureBytes;
  expect(await bytes()).toBe(0);
  expect(await db.$count(pictures)).toBe(0);
  await w.call(w.expert, "POST", `${id}/state/refuse`, { state: filling });

  await w.entrance.end(await fill(), "complete");
  expect(await db.$count(knowledgeStatePictures)).toBe(0);
  expect(await db.$count(pictures)).toBe(0);
  const [state] = await db
    .select()
    .from(knowledgeStates)
    .where(eq(knowledgeStates.status, "complete"));
  expect(state).toMatchObject({ pages: 1, pictureBytes: 0, report: { removed: 1 } });
});

test("a source that moves takes along what was taken out, and leaves behind what was taken out there", async () => {
  const w = await knowledgeWorld(startServer);
  const { db } = w.server;
  const lost = await w.source("Alt");
  const [there, other] = [await w.source("Dort"), await w.source("Bleibt")];
  const all = [page("a"), page("b"), page("c")];
  for (const { id } of [lost, there, other]) {
    await w.prepare(id, [batch(all)]);
    await w.use(id);
  }
  // As after a push that renamed the system.
  const at = (id: string, element: string) =>
    db.update(knowledgeSources).set({ element }).where(eq(knowledgeSources.id, id));
  await at(lost.id, "element:alt");
  await remove(w, lost.id, "a");
  await remove(w, there.id, "b");
  expect(await w.titles(lost.id)).toHaveLength(2);
  const move = (from: string) =>
    w.call(w.expert, "PUT", `${lost.id}/element`, {
      ref: "main",
      from,
      element: "element:erp.pps",
    });
  expect((await move("element:erp")).json.code).toBe("conflict");
  expect((await move("element:alt")).status).toBe(200);
  expect(await w.titles(lost.id)).toEqual(["Seite c"]);
  await w.prepare(lost.id, [batch(all)]);
  await w.use(lost.id);
  expect(await w.titles(lost.id)).toEqual(["Seite c"]);
});

test("one changed word does not bring a page back unnoticed: its place is named until somebody decides on it", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const of = (at: number, text: string) =>
    page(`a.pdf#${at}`, { original: { kind: "file", file: "a.pdf", page: at }, text });
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json?.report;
  await w.prepare(id, [batch([of(1, "Vorwort"), of(2, "Passwort: rot"), of(3, "Passwort: rot")])]);
  await w.use(id);
  // Prepared before the page is taken out, and after it.
  await w.prepare(id, [batch([of(1, "Vorwort"), of(2, "Passwort: rot!"), of(3, "Ende")])]);
  expect(await report()).toMatchObject({ samePlace: 0 });
  await remove(w, id, "a.pdf#2");
  // The third went along: its place is named as well.
  const both = await Promise.all([2, 3].map((at) => w.addressOf(id, `a.pdf#${at}`, true)));
  const named = (await report()).samePlaces.map(({ key }: { key: string }) => key);
  expect(named.sort()).toEqual(both.sort());

  // Taken out where it is prepared. Nothing names it any more, and it does not come again.
  const out = `${id}/pages/${await w.addressOf(id, "a.pdf#2", true)}?prepared=true`;
  expect((await w.call(w.viewer, "DELETE", out)).status).toBe(403);
  expect((await w.call(w.expert, "DELETE", out)).status).toBe(204);
  expect(await report()).toMatchObject({ removed: 1, samePlace: 1 });
  await w.use(id);
  expect((await w.titles(id)).sort()).toEqual(["Seite a.pdf#1", "Seite a.pdf#3"]);

  await w.prepare(id, [batch([of(1, "Vorwort"), of(2, "passwort:\nrot !"), of(3, "Ende")])]);
  // The third is in use as it is: somebody has decided on it.
  expect(await report()).toMatchObject({ removed: 1, same: 2, samePlace: 0 });
});

test("the numbers of a prepared state are those of the pages it still has: files", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const manual = (texts: readonly string[]) =>
    batch(
      texts.map((text, at) =>
        page(`a.pdf#${at + 1}`, {
          ...{ title: text, text, position: at },
          original: { kind: "file", file: "a.pdf", page: at + 1 },
        }),
      ),
    );
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report;
  const out = async (at: number) => {
    const address = await w.addressOf(id, `a.pdf#${at}`, true);
    const answer = await w.call(w.expert, "DELETE", `${id}/pages/${address}?prepared=true`);
    expect(answer.status).toBe(204);
  };
  // The first state has nothing to be compared with.
  await w.prepare(id, [manual(["eins", "zwei", "drei", "vier", "fünf"])]);
  await out(5);
  expect(await report()).toMatchObject({ added: 4, changed: 0, same: 0, gone: 0, removed: 1 });
  await w.use(id);

  const now = manual(["neu", "eins", "zwei", "drei", "vier"]);
  const [, , , fourth] = now.pages;
  if (fourth === undefined) throw new Error("no page");
  await w.prepare(id, [
    { ...now, pages: now.pages.with(3, { ...fourth, text: "drei, geändert" }) },
  ]);
  expect(await report()).toMatchObject({ added: 1, changed: 1, same: 3, gone: 0, removed: 0 });
  // The new one; then the changed one, whose old edition falls away with it; then one that is in use, too, and goes there as well.
  await out(1);
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 3, gone: 0, removed: 1 });
  await out(4);
  expect(await report()).toMatchObject({ added: 0, changed: 0, same: 3, gone: 1, removed: 2 });
  await out(2);
  expect(await report()).toMatchObject({ added: 0, changed: 0, same: 2, gone: 1, removed: 3 });
});

test("the numbers of a prepared state are those of the pages it still has: a wiki", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report;
  await w.prepare(id, [batch(["a", "b", "c", "d", "e"].map((name) => page(name)))]);
  await w.use(id);
  await w.prepare(id, [
    batch([page("a"), page("b", { text: "neu" }), page("c", { text: "auch neu" }), page("n")], {
      unread: [{ reference: "d", code: "unreadable" }],
    }),
  ]);
  const before = { added: 1, changed: 2, same: 1, gone: 1, unread: { unreadable: 1 } };
  expect(await report()).toMatchObject({ ...before, removed: 0 });
  const out = (reference: string, query = "?prepared=true") =>
    w.call(w.expert, "DELETE", `${id}/pages/${pageKey(reference)}${query}`);
  await out("n");
  expect(await report()).toMatchObject({ ...before, added: 0, removed: 1 });
  await out("b");
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 1, gone: 1, removed: 2 });
  await out("a");
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 0, gone: 1, removed: 3 });
  // Not read this time, so it stands there as it was: it counts as that and not as the same.
  await out("d");
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 0, gone: 1, removed: 4 });
  // Out of the one in use, where it is the only one that falls away.
  await out("e", "");
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 0, gone: 0, removed: 4 });
});

test("a page that leaves the state in use as well is a new one in the prepared state from then on", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report;
  await w.prepare(id, [
    batch([page("x", { text: "gleich" }), page("k", { text: "gleich" }), page("z")]),
  ]);
  await w.use(id);
  await w.prepare(id, [batch([page("k", { text: "neu" }), page("z")])]);
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 1, gone: 1 });
  // Its text takes the other one out of the state in use, too.
  await w.call(w.expert, "DELETE", `${id}/pages/${pageKey("x")}`);
  expect(await report()).toMatchObject({ added: 1, changed: 0, same: 1, gone: 0 });
  await w.call(w.expert, "DELETE", `${id}/pages/${pageKey("k")}?prepared=true`);
  expect(await report()).toMatchObject({ added: 0, changed: 0, same: 1, gone: 0 });
});

test("the number of pages that were not read goes down with each of them that is taken out: a wiki", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report;
  const out = async (reference: string, query = "?prepared=true") =>
    expect(
      (await w.call(w.expert, "DELETE", `${id}/pages/${pageKey(reference)}${query}`)).status,
    ).toBe(204);
  await w.prepare(id, [batch(["a", "b", "c", "d", "e"].map((name) => page(name)))]);
  await w.use(id);
  const unread = (["b", "c", "d"] as const).map((reference) => ({
    ...{ reference, code: "unreadable" as const },
  }));
  const forbidden = { reference: "e", code: "forbidden" as const };
  const state = await w.prepare(id, [batch([page("a")], { unread: [...unread, forbidden] })]);
  const others = { added: 0, changed: 0, same: 1, gone: 1 };
  expect(await report()).toMatchObject({ ...others, unread: { unreadable: 3, forbidden: 1 } });
  await out("b");
  expect(await report()).toMatchObject({ ...others, unread: { unreadable: 2, forbidden: 1 } });
  expect((await report()).unreadExamples).toEqual([...unread.slice(1), forbidden]);

  // The report names 100 of them at most; one that it does not name goes down all the same, and one that was read does not count as one.
  const [row] = await w.server.db
    .select()
    .from(knowledgeStates)
    .where(eq(knowledgeStates.id, state));
  if (row === undefined) throw new Error("no state");
  await w.server.db
    .update(knowledgeStates)
    .set({ report: { ...row.report, unreadExamples: [forbidden] } })
    .where(eq(knowledgeStates.id, state));
  await out("c");
  expect(await report()).toMatchObject({ ...others, unread: { unreadable: 1, forbidden: 1 } });
  await out("a");
  expect(await report()).toMatchObject({ same: 0, unread: { unreadable: 1, forbidden: 1 } });

  // One the prepared state does not have at all, out of the state in use.
  await out("e", "");
  const { report: last } = (await w.call(w.expert, "GET", `${id}/state`)).json;
  expect(last).toMatchObject({ same: 0, gone: 0, unreadExamples: [] });
  expect(last.unread).toEqual({ unreadable: 1 });
});

test("pages that were not read and leave together all go from their number, named or not", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const twin = { text: "Baustelle" };
  await w.prepare(id, [batch([page("a", twin), page("b", twin), page("c")])]);
  await w.use(id);
  const unread = ["a", "b", "c"].map((reference) => ({ reference, code: "unreadable" as const }));
  const state = await w.prepare(id, [batch([], { unread })]);
  // As with more than a hundred: of the two that go the second one is the only one that is not named.
  const [row] = await w.server.db
    .select()
    .from(knowledgeStates)
    .where(eq(knowledgeStates.id, state));
  if (row === undefined) throw new Error("no state");
  await w.server.db
    .update(knowledgeStates)
    .set({
      report: {
        ...row.report,
        unreadExamples: unread.filter(({ reference }) => reference !== "b"),
      },
    })
    .where(eq(knowledgeStates.id, state));
  const url = `${id}/pages/${pageKey("a")}?prepared=true`;
  expect((await w.call(w.expert, "DELETE", url)).status).toBe(204);
  const { report } = (await w.call(w.expert, "GET", `${id}/state`)).json;
  expect(report.unread).toEqual({ unreadable: 1 });
});

/** Two files of which the second page could not be read, uploaded and with what each brought into the report. */
async function twoFiles(own: readonly [number, number]) {
  const w = await knowledgeWorld(startServer);
  const { db } = w.server;
  const { id } = await w.source("Handbuch", "element:erp", "files");
  const of = (file: string, at: number) => ({
    ...{ reference: `${file}#${at}`, parent: null, position: at, title: `${file} ${at}` },
    original: { kind: "file" as const, file, page: at },
  });
  const missing = (file: string) => {
    const { reference, ...known } = of(file, 2);
    return { reference, code: "too-slow" as const, page: known };
  };
  const state = await w.entrance.open(id, w.by(), { uploaded: true });
  const filled = batch(
    ["a.pdf", "b.pdf"].map((file) => page(`${file}#1`, { ...of(file, 1), text: file })),
    { unread: [missing("a.pdf"), missing("b.pdf")] },
  );
  expect(await w.entrance.addBatch(state, 1, filled)).toMatchObject({ stored: true });
  const [row] = await db.select().from(knowledgeStates).where(eq(knowledgeStates.id, state));
  if (row === undefined) throw new Error("no state");
  // A file that stays as it is in use brought nothing that could not be read now.
  const sum = own[0] + own[1];
  const report = { ...row.report, unread: sum === 0 ? {} : { "too-slow": sum } };
  await db.update(knowledgeStates).set({ report }).where(eq(knowledgeStates.id, state));
  await db.insert(knowledgeStateFiles).values(
    ["a.pdf", "b.pdf"].map((name, position) => ({
      ...{ state, name, position, bytes: 1, title: name, pictures: false, status: "read" as const },
      report: { ...report, unread: own[position] === 0 ? {} : { "too-slow": own[position] } },
    })),
  );
  const takeOut = async (reference: string) => {
    const url = `${id}/pages/${await w.addressOf(id, reference, true)}?prepared=true`;
    expect((await w.call(w.expert, "DELETE", url)).status).toBe(204);
  };
  const unread = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report.unread;
  const files = () => db.select().from(knowledgeStateFiles).orderBy(knowledgeStateFiles.position);
  return { db, report, takeOut, unread, files };
}

test("in files it goes down as well, also in what the file itself brought", async () => {
  const { takeOut, unread, files } = await twoFiles([1, 1]);
  await takeOut("a.pdf#2");
  expect(await unread()).toEqual({ "too-slow": 1 });
  expect((await files()).map(({ report }) => report?.unread)).toEqual([{}, { "too-slow": 1 }]);
});

test("a page of a file that stays was not counted, so it does not take away the one of another file", async () => {
  const { takeOut, unread } = await twoFiles([0, 1]);
  await takeOut("a.pdf#2");
  expect(await unread()).toEqual({ "too-slow": 1 });
});

test("a page taken out while another file is read does not come back with the numbers from before", async () => {
  const { db, report, takeOut, unread, files } = await twoFiles([1, 1]);
  // As it is written down when a file begins to be read, for the case that it fails.
  await db
    .update(knowledgeStateFiles)
    .set({ status: "reading", report: null, before: { lastBatch: 1, slowPages: 0, report } })
    .where(eq(knowledgeStateFiles.name, "b.pdf"));
  await takeOut("a.pdf#2");
  const before = async () => (await files())[1]?.before?.report;
  expect(await before()).toMatchObject({ unread: { "too-slow": 1 }, removed: 1 });
  // One of the file that is being read was counted by now, and has no part in what was there before.
  expect(await unread()).toEqual({ "too-slow": 1 });
  await takeOut("b.pdf#2");
  expect(await unread()).toEqual({});
  expect(await before()).toMatchObject({ unread: { "too-slow": 1 }, removed: 1 });
});

test("what somebody uploaded, only that person takes apart", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbuch", "element:erp", "files");
  await w.prepare(id, [batch([page("a")])], true);
  const other = await sessionFor(w.server, [{ role: "expert" }]);
  const out = `${id}/pages/${pageKey("a")}?prepared=true`;
  expect((await w.call(other, "DELETE", out)).json.code).toBe("not_found");
  expect((await w.call(w.expert, "DELETE", out)).status).toBe(204);
});

test("a page that is only a picture is told by the picture", () => {
  const [one, two] = ["a".repeat(64), "b".repeat(64)];
  const hash = (picture: string) => textHashOf(`![Bild](picture:${picture})\n`);
  expect(hash(one)).toBe(textHashOf(`\n![bild](picture:${one})`));
  expect(hash(one)).not.toBe(hash(two));
  expect(textHashOf(" \n")).toBeNull();
});
