// A page of a wiki that was taken out for good is told by its number in its own wiki only, also when one host has several (#942).
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { knowledgeRemovedPages, knowledgeSites } from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { removedPages, rowsOf, textHashOf } from "../src/knowledge/removed.ts";
import { wikiOf } from "../src/knowledge/wikis.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

const HOST = "https://wiki.example.com";
const [DE, EN] = [`${HOST}/de/$1`, `${HOST}/en/$1`];
const at = (articles: string, title: string) => articles.replace("$1", title);
const article = (articles: string, title: string, pageId: number, text: string) => {
  const address = at(articles, title);
  return page(address, { title, pageId, text, original: { kind: "web", url: address } });
};

async function world() {
  const w = await knowledgeWorld(startServer);
  const { db } = w.server;
  /** A reading of the wiki whose articles stand at `articles`. `known`: whether the reading could tell where that is, as page by page it may not. */
  const prepare = async (
    id: string,
    articles: string,
    pages: readonly ReturnType<typeof article>[],
    { way = "interface", known = true }: { way?: "interface" | "pages"; known?: boolean } = {},
  ) => {
    const state = await w.entrance.open(id, w.by(), { uploaded: false });
    const shared = { language: "de", home: null };
    await db.insert(knowledgeSites).values({
      ...{ state, start: at(articles, "Start"), pictures: false, pause: 1, startedAt: new Date() },
      mediaWiki:
        way === "pages"
          ? { ...shared, way, articles: known ? articles : null }
          : {
              ...{ ...shared, way, articles, nameSpaces: [0], languages: [], coveredBy: null },
              interface: `${HOST}/api.php`,
            },
    });
    expect(await w.entrance.addBatch(state, 1, batch(pages))).toMatchObject({ stored: true });
    await w.entrance.end(state, "complete");
    const { report } = (await w.call(w.expert, "GET", `${id}/state`)).json;
    return report;
  };
  const read = async (...of: Parameters<typeof prepare>) => {
    const report = await prepare(...of);
    expect((await w.use(of[0])).status).toBe(200);
    return report;
  };
  const remove = async (id: string, articles: string, title: string) => {
    const url = `${id}/pages/${pageKey(at(articles, title))}`;
    expect((await w.call(w.expert, "DELETE", url)).status).toBe(204);
  };
  /** What a version before 0.6.6 wrote down of a page: its host, and no path. */
  const removedBefore = (articles: string, title: string, pageId: number, text: string) =>
    db.insert(knowledgeRemovedPages).values({
      ...{ root: "element:erp", reference: at(articles, title), wiki: "wiki.example.com", pageId },
      ...{ textHash: textHashOf(text), removedAt: new Date() },
    });
  /** One wiki each, on the system and on a module of it. */
  const two = async () => [
    (await w.source("Eins")).id,
    (await w.source("Zwei", "element:erp.pps")).id,
  ];
  const first = async () => (await two()) as [string, string];
  return { w, db, prepare, read, remove, removedBefore, two: first };
}

const nothingNamed = { removed: 0, samePlace: 0 };

test("a wiki for each language: the same number in the other one is another page", async () => {
  const { w, two, prepare, read, remove } = await world();
  const [de, en] = await two();
  await read(de, DE, [article(DE, "Preise", 42, "Preisliste"), article(DE, "B", 1, "b")]);
  await read(en, EN, [article(EN, "Assembly", 42, "Assembly")]);
  // Prepared, and in use: neither loses it.
  await prepare(en, EN, [article(EN, "Assembly", 42, "Assembly, second edition")]);
  await remove(de, DE, "Preise");
  expect([await w.titles(de), await w.titles(en)]).toEqual([["B"], ["Assembly"]]);
  const { json } = await w.call(w.expert, "GET", `${en}/state`);
  expect(json).toMatchObject({ pages: 1, report: { ...nothingNamed, changed: 1 } });
  await w.use(en);
  const third = [article(EN, "Assembly", 42, "Assembly, third edition")];
  expect(await read(en, EN, third)).toMatchObject({ ...nothingNamed, changed: 1 });
  expect(await w.titles(en)).toEqual(["Assembly"]);
});

test("in its own wiki the page stays out: at its address, moved with another text, and with its text elsewhere", async () => {
  const { w, two, read, remove } = await world();
  const [de, en] = await two();
  await read(de, DE, [article(DE, "Preise", 42, "Preisliste"), article(DE, "B", 1, "b")]);
  await remove(de, DE, "Preise");
  const again = [
    article(DE, "Preise", 77, "ein anderer Artikel an seiner Stelle"),
    article(DE, "Umbenannt", 42, "Preisliste 2027"),
    article(DE, "Kopie", 78, " preisliste\n"),
    article(DE, "B", 1, "b"),
  ];
  expect(await read(de, DE, again)).toMatchObject({ removed: 3, samePlace: 0, same: 1 });
  expect(await w.titles(de)).toEqual(["B"]);
  // The same text goes everywhere, as before.
  expect(await read(en, EN, [article(EN, "Copy", 5, "Preisliste")])).toMatchObject({ removed: 1 });
});

test("one wiki as two sources, read in two ways: both lose the page, also where it has moved", async () => {
  for (const known of [true, false]) {
    const { w, two, read, remove } = await world();
    const [one, other] = await two();
    await read(one, DE, [article(DE, "Preise", 42, "Preisliste"), article(DE, "B", 1, "b")]);
    const moved = [article(DE, "Umbenannt", 42, "Preisliste 2027"), article(DE, "C", 3, "c")];
    await read(other, DE, moved, { way: "pages", known });
    await remove(one, DE, "Preise");
    expect([await w.titles(one), await w.titles(other)]).toEqual([["B"], ["C"]]);
    // And the other way round, from the one that does not know where the articles stand.
    await remove(other, DE, "C");
    const again = [article(DE, "C_neu", 3, "c, geändert"), article(DE, "B", 1, "b")];
    expect(await read(one, DE, again)).toMatchObject({ removed: 1 });
    expect(await w.titles(one)).toEqual(["B"]);
  }
});

test("a wiki for each version: the page of the same number and title comes in, and a person is asked to look", async () => {
  const [V10, V11] = [`${HOST}/v10/$1`, `${HOST}/v11/$1`];
  const { w, two, read, remove } = await world();
  const [old, fresh] = await two();
  await read(old, V10, [article(V10, "Preise", 42, "Preise von 10"), article(V10, "B", 1, "b10")]);
  await read(fresh, V11, [article(V11, "Preise", 42, "Preise von 11")]);
  await remove(old, V10, "Preise");
  expect(await w.titles(fresh)).toEqual(["Preise"]);
  const next = [article(V11, "Preise", 42, "Preise von 11.1"), article(V11, "Neu", 43, "neu")];
  expect(await read(fresh, V11, next)).toMatchObject({
    ...{ removed: 0, added: 1, changed: 1, samePlace: 1 },
    samePlaces: [{ original: { kind: "web", url: at(V11, "Preise") } }],
  });
  // Nothing about it has changed since somebody looked.
  expect(await read(fresh, V11, next)).toMatchObject({ ...nothingNamed, same: 2 });
});

test("a wiki that has moved to another path: its page comes back with a word, also under another title", async () => {
  const [before, after] = [`${HOST}/wiki/$1`, `${HOST}/w/$1`];
  const { w, two, prepare, read, remove } = await world();
  const [id] = await two();
  await read(id, before, [article(before, "Preise", 42, "Preisliste")]);
  // The reading at the new path is prepared when the page goes out of the one in use.
  await prepare(id, after, [
    article(after, "Preise", 42, "Neue Liste"),
    article(after, "B", 1, "b"),
  ]);
  await remove(id, before, "Preise");
  const { json } = await w.call(w.expert, "GET", `${id}/state`);
  expect(json).toMatchObject({ pages: 2, report: { removed: 0, samePlace: 1 } });
  await w.call(w.expert, "POST", `${id}/state/refuse`, { state: json.id });
  const again = [article(after, "Umbenannt", 42, "Noch eine"), article(after, "B", 1, "b")];
  expect(await read(id, after, again)).toMatchObject({ removed: 0, samePlace: 1 });
  // With its text it stays out there as well.
  const same = [article(after, "Preise", 42, "Preisliste"), article(after, "B", 1, "b")];
  expect(await read(id, after, same)).toMatchObject({ removed: 1, samePlace: 0 });
});

test("what a version before wrote down: its address says which wiki it was", async () => {
  const { w, two, read, removedBefore } = await world();
  const [de, en] = await two();
  await removedBefore(DE, "Preise", 42, "Preisliste");
  expect(await read(en, EN, [article(EN, "Assembly", 42, "Assembly")])).toMatchObject(nothingNamed);
  expect(await w.titles(en)).toEqual(["Assembly"]);
  const again = [
    article(DE, "Preise", 77, "anders"),
    article(DE, "Umbenannt", 42, "Preisliste 2027"),
    article(DE, "Kopie", 78, "Preisliste"),
    article(DE, "B", 1, "b"),
  ];
  expect(await read(de, DE, again)).toMatchObject({ removed: 3, samePlace: 0 });
  // Read as two sources, in two ways: the other one does not know where the articles stand.
  const pages = [article(DE, "Umbenannt", 42, "Preisliste 2027"), article(DE, "C", 3, "c")];
  expect(await read(en, DE, pages, { way: "pages", known: false })).toMatchObject({ removed: 1 });
});

test("what a version before wrote down, where nobody can know: another version, another path, one path inside the other", async () => {
  const [V10, V11, ROOT] = [`${HOST}/v10/$1`, `${HOST}/v11/$1`, `${HOST}/$1`];
  const { two, read, removedBefore } = await world();
  const [one, other] = await two();
  await removedBefore(V10, "Preise", 42, "Preisliste");
  const next = [article(V11, "Preise", 42, "Preise von 11"), article(V11, "Rabatte", 43, "r")];
  expect(await read(one, V11, next)).toMatchObject({ removed: 0, samePlace: 1 });
  // In the wiki at the root „v10/Preise“ may be a subpage, which has another title by now.
  const root = [article(ROOT, "Umbenannt", 42, "Preisliste 2027"), article(ROOT, "B", 1, "b")];
  expect(await read(other, ROOT, root)).toMatchObject({ removed: 0, samePlace: 1 });
  // The path of its own wiki is the longer one, and there it is certain.
  const own = [article(V10, "Umbenannt", 42, "Preisliste 2027"), article(V10, "B", 1, "b")];
  expect(await read(other, V10, own)).toMatchObject({ removed: 1, samePlace: 0 });
});

test("a page that went by mistake comes in again with the next reading, and is named", async () => {
  const { w, db, two, read } = await world();
  const [, en] = await two();
  await read(en, EN, [article(EN, "B", 1, "b")]);
  // As 0.6.5 left it: the page out of the state, and its name so that a reader hears that it stays no more.
  await db.insert(knowledgeRemovedPages).values([
    {
      ...{ root: "element:erp", reference: at(DE, "Preise"), wiki: "wiki.example.com" },
      ...{ pageId: 42, textHash: textHashOf("Preisliste"), removedAt: new Date() },
    },
    { root: "element:erp", reference: at(EN, "Assembly"), removedAt: new Date() },
  ]);
  const next = [article(EN, "Assembly", 42, "Assembly"), article(EN, "B", 1, "b")];
  expect(await read(en, EN, next)).toMatchObject({ removed: 0, added: 1, samePlace: 1 });
  expect((await w.titles(en)).sort()).toEqual(["Assembly", "B"]);
});

test("a source that goes to another system loses nothing to the number of another wiki there", async () => {
  const { w, two, read, remove } = await world();
  const [de, en] = await two();
  await read(de, DE, [article(DE, "Preise", 42, "Preisliste"), article(DE, "B", 1, "b")]);
  await remove(de, DE, "Preise");
  await read(en, EN, [article(EN, "Assembly", 42, "Assembly")]);
  const to = { ref: "main", from: "element:erp.pps", element: "element:erp" };
  expect((await w.call(w.expert, "PUT", `${en}/element`, to)).status).toBe(200);
  expect(await w.titles(en)).toEqual(["Assembly"]);
});

test("0.6.5 keeps out by address and text what this version has taken out, and nothing wrong by its number", async () => {
  const { w, db, two, read, remove } = await world();
  const [de] = await two();
  await read(de, DE, [article(DE, "Preise", 42, "Preisliste"), article(DE, "B", 1, "b")]);
  await remove(de, DE, "Preise");
  expect(await w.titles(de)).toEqual(["B"]);
  const rows = await db
    .select()
    .from(knowledgeRemovedPages)
    .where(eq(knowledgeRemovedPages.root, "element:erp"));
  // As that version asks (`removedPages`): by host and address, by host and number, by the text.
  const host = "wiki.example.com";
  const isOut = (of: { reference: string; pageId: number; text: string }) =>
    rows.some(
      ({ wiki, reference, pageId, textHash }) =>
        (wiki === host && (reference === of.reference || pageId === of.pageId)) ||
        textHash === textHashOf(of.text),
    );
  expect(isOut({ reference: at(DE, "Preise"), pageId: 77, text: "anders" })).toBe(true);
  expect(isOut({ reference: at(DE, "Kopie"), pageId: 78, text: "Preisliste" })).toBe(true);
  expect(isOut({ reference: at(EN, "Assembly"), pageId: 42, text: "Assembly" })).toBe(false);
});

/** What becomes of a page when `removed` was taken out: it stays out, somebody is asked to look, or it comes in without a word. `null`: the reading did not know where the articles stand. */
function fate(
  removed: { readonly at: string; readonly articles: string | null | "before 0.6.6" },
  now: { readonly at: string; readonly articles: string | null; readonly former?: string },
) {
  const url = (address: string) => ({ kind: "web" as const, url: address });
  const known = { reference: removed.at, pageId: 42, textHash: textHashOf("Preisliste") };
  const rows =
    removed.articles === "before 0.6.6"
      ? [{ ...known, wiki: new URL(removed.at).host }]
      : rowsOf(known, wikiOf(url(removed.at), removed.articles));
  const asked = removedPages(rows);
  const page = { reference: now.at, pageId: 42, original: url(now.at), text: "anders" };
  const wiki = wikiOf(page.original, now.articles);
  if (asked.has(page, wiki)) return "out";
  return asked.mayHave(page, wiki, now.former ?? null) ? "named" : "in";
}

test("a host with a port is one like any other", () => {
  const PORT = "https://wiki.example.com:8443/de/$1";
  const page = at(PORT, "Preise");
  for (const articles of [PORT, null, "before 0.6.6"] as const) {
    expect(fate({ at: page, articles }, { at: page, articles: PORT })).toBe("out");
    expect(fate({ at: page, articles }, { at: page, articles: null })).toBe("out");
    // Another port is another wiki.
    expect(fate({ at: page, articles }, { at: at(DE, "Rabatte"), articles: DE })).toBe("in");
  }
});

test("when one of the two readings did not know where the articles stand, the number is enough to ask a person", () => {
  const [part, moved] = [at(DE, "Handbuch/Teil"), at(DE, "Handbuch/Teil_neu")];
  // A subpage: its folder is not where the articles stand.
  expect(fate({ at: part, articles: null }, { at: moved, articles: DE })).toBe("named");
  expect(fate({ at: part, articles: null }, { at: at(DE, "Teil_neu"), articles: null })).toBe(
    "named",
  );
  expect(fate({ at: part, articles: DE }, { at: at(DE, "Archiv/Alt"), articles: null })).toBe(
    "named",
  );
  const old = "before 0.6.6";
  expect(fate({ at: at(DE, "Preise"), articles: old }, { at: moved, articles: null })).toBe(
    "named",
  );
  // In one folder it is one wiki, as before.
  expect(
    fate({ at: at(DE, "Preise"), articles: null }, { at: at(DE, "Neu"), articles: null }),
  ).toBe("out");
  expect(fate({ at: at(DE, "Preise"), articles: null }, { at: at(DE, "Neu"), articles: DE })).toBe(
    "out",
  );
  expect(fate({ at: at(DE, "Preise"), articles: DE }, { at: at(DE, "Neu"), articles: null })).toBe(
    "out",
  );
});

test("a source that is read from another path than before: also an article with another title is named", () => {
  const [before, after] = [`${HOST}/wiki/$1`, `${HOST}/w/$1`];
  const now = { at: at(after, "Umbenannt"), articles: after };
  for (const articles of [before, "before 0.6.6"] as const) {
    const removed = { at: at(before, "Preise"), articles };
    expect(fate(removed, { ...now, former: before })).toBe("named");
    // Another source, which was always read from there, is another wiki.
    expect(fate(removed, { ...now, former: after })).toBe("in");
  }
});

test("the address of an old row stands right where the articles do, also behind a question mark or before an ending", () => {
  for (const articles of [`${HOST}/index.php?title=$1`, `${HOST}/wiki/$1.html`]) {
    const removed = { at: at(articles, "Preise"), articles: "before 0.6.6" as const };
    expect(fate(removed, { at: at(articles, "Umbenannt"), articles })).toBe("out");
    expect(fate(removed, { at: at(DE, "Umbenannt"), articles: DE })).toBe("in");
  }
});

test("titles are compared as a whole", () => {
  const [V10, V11] = [`${HOST}/v10/$1`, `${HOST}/v11/$1`];
  const QUERY = `${HOST}/index.php?title=$1`;
  for (const articles of [V10, "before 0.6.6"] as const) {
    const removed = { at: at(V10, "Preise"), articles };
    expect(fate(removed, { at: at(V11, "Preise"), articles: V11 })).toBe("named");
    expect(fate(removed, { at: at(V11, "eise"), articles: V11 })).toBe("in");
    expect(fate(removed, { at: at(QUERY, "Preise"), articles: QUERY })).toBe("named");
  }
  const shown = { at: at(V10, "%C3%9Cbersicht"), articles: V10 };
  expect(fate(shown, { at: at(V11, "%C3%9Cbersicht"), articles: V11 })).toBe("named");
});
