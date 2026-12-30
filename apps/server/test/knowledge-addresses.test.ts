// The address of a page is given once and kept over the editions of its file, while its place changes with each (#663).
import { expect, test } from "vitest";
import { knowledgeGonePages } from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

/** A manual as a reader sends it: a page for the file, and one for each page below it, named by its number. */
const manual = (file: string, texts: readonly string[]) => [
  page(file, { title: file, text: "", original: { kind: "file", file } }),
  ...texts.map((text, at) =>
    page(`${file}#${at + 1}`, {
      parent: file,
      position: at + 1,
      title: `Seite ${at + 1}`,
      text,
      original: { kind: "file", file, page: at + 1 },
    }),
  ),
];
const linkTo = (reference: string) => `Siehe [dort](page:${pageKey(reference)}).`;

async function world() {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source("Handbücher", "element:erp", "files");
  const read = async (address: string, query = "") =>
    (await w.call(w.expert, "GET", `${id}/pages/${address}${query}`)).json;
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report;
  return { w, id, read, report };
}

test("a page keeps its address over every edition, and an old one never leads to another page", async () => {
  const { w, id, read, report } = await world();
  await w.prepare(id, [batch(manual("h.pdf", ["a", "b", "c"]))]);
  await w.use(id);
  const [a, b, c] = await Promise.all([1, 2, 3].map((at) => w.addressOf(id, `h.pdf#${at}`)));

  await w.prepare(id, [batch(manual("h.pdf", ["Neu", "a", "c", "Neues Ende"]))]);
  expect(await report()).toMatchObject({ same: 3, changed: 0, added: 2, gone: 1 });
  // Already before anybody uses it.
  expect((await read(a as string, "?prepared=true")).text).toBe("a");
  await w.use(id);
  expect((await read(a as string)).text).toBe("a");
  expect((await read(c as string)).text).toBe("c");
  expect((await read(b as string)).code).toBe("knowledge_page_gone");
  const front = await w.addressOf(id, "h.pdf#1");
  expect([a, b, c]).not.toContain(front);

  // The page that was gone long ago leaves its address to nobody, although its place is taken again.
  await w.prepare(id, [batch(manual("h.pdf", ["Noch neuer", "Neu", "a", "c", "Neues Ende"]))]);
  await w.use(id);
  expect((await read(a as string)).text).toBe("a");
  expect((await read(front)).text).toBe("Neu");
  expect((await read(b as string)).code).toBe("knowledge_page_gone");
});

test("an old address says since when its page is gone, to whoever may read the source, and forgets it when the page is back", async () => {
  let now = new Date("2026-01-10T09:00:00.000Z");
  const w = await knowledgeWorld(startServer, { now: () => now });
  const { id } = await w.source();
  const get = async (reference: string, who: Parameters<typeof w.call>[0] = w.viewer, query = "") =>
    (await w.call(who, "GET", `${id}/pages/${pageKey(reference)}${query}`)).json;
  await w.prepare(id, [batch([page("a"), page("b"), page("c")])]);
  await w.use(id);
  now = new Date("2026-03-10T09:00:00.000Z");
  await w.prepare(id, [batch([page("a"), page("c")])]);
  // Not before it is used.
  expect((await get("b")).title).toBe("Seite b");
  expect((await get("b", w.expert, "?prepared=true")).code).toBe("not_found");
  await w.use(id);
  const gone = { code: "knowledge_page_gone", details: { since: now.toISOString() } };
  expect(await get("b")).toMatchObject(gone);
  expect((await get("nie")).code).toBe("not_found");
  // With "no" on AI a token does not learn that there was a page.
  expect((await get("b", await w.token())).code).toBe("knowledge_not_for_ai");

  // Taken out for good: the same words, so nobody learns why.
  now = new Date("2026-04-10T09:00:00.000Z");
  expect((await w.call(w.expert, "DELETE", `${id}/pages/${pageKey("c")}`)).status).toBe(204);
  expect(await get("c")).toMatchObject({ ...gone, details: { since: now.toISOString() } });

  now = new Date("2026-05-10T09:00:00.000Z");
  await w.prepare(id, [batch([page("a"), page("b")])]);
  await w.use(id);
  expect((await get("b")).title).toBe("Seite b");
  // The day of the one that is still gone stays.
  expect((await get("c")).details.since).toBe("2026-04-10T09:00:00.000Z");
  expect(await w.server.db.$count(knowledgeGonePages)).toBe(1);
});

test("a link leads to the page that stands at its place in the same edition", async () => {
  const { w, id, read } = await world();
  await w.prepare(id, [batch(manual("h.pdf", ["Vorwort", linkTo("h.pdf#3"), "Ziel"]))]);
  await w.use(id);
  const [from, to] = [await w.addressOf(id, "h.pdf#2"), await w.addressOf(id, "h.pdf#3")];
  expect((await read(from)).links).toEqual([{ page: pageKey("h.pdf#3"), key: to }]);

  // One page further back: the text names another place, and the same page answers.
  await w.prepare(id, [batch(manual("h.pdf", ["Neu", "Vorwort", linkTo("h.pdf#4"), "Ziel"]))]);
  await w.use(id);
  const moved = await read(from);
  expect(moved.text).toBe(linkTo("h.pdf#4"));
  expect(moved.links).toEqual([{ page: pageKey("h.pdf#4"), key: to }]);
  expect((await read(to)).text).toBe("Ziel");
});

test("the tree and the way up speak of addresses", async () => {
  const { w, id, read } = await world();
  const chapter = (text: string, parent = "h.pdf#2") =>
    page("h.pdf#2.1", {
      parent,
      title: "Unterpunkt",
      text,
      original: { kind: "file", file: "h.pdf", page: 9 },
    });
  await w.prepare(id, [batch([...manual("h.pdf", ["a", "b"]), chapter("x")])]);
  await w.use(id);
  await w.prepare(id, [batch([...manual("h.pdf", ["Neu", "a", "b"]), chapter("x", "h.pdf#3")])]);
  await w.use(id);
  const top = await w.addressOf(id, "h.pdf");
  const level = (await w.call(w.viewer, "GET", `${id}/pages?parent=${top}`)).json.pages;
  const addresses = await Promise.all([1, 2, 3].map((at) => w.addressOf(id, `h.pdf#${at}`)));
  expect(level.map(({ key }: { key: string }) => key)).toEqual(addresses);
  // Below a page that moved: its address and its place are two things by now.
  const below = (await w.call(w.viewer, "GET", `${id}/pages?parent=${addresses[2]}`)).json.pages;
  expect(below.map(({ title }: { title: string }) => title)).toEqual(["Unterpunkt"]);
  const under = await read(await w.addressOf(id, "h.pdf#2.1"));
  expect(under.above.map(({ key }: { key: string }) => key)).toEqual([top, addresses[2]]);
});

test("a file nobody brought in again stays as it is beside a new edition of another one", async () => {
  const { w, id, read, report } = await world();
  const other = manual("b.pdf", ["x", "y"]);
  await w.prepare(id, [batch([...manual("a.pdf", ["a", "b"]), ...other])]);
  await w.use(id);
  await w.prepare(id, [batch([...manual("a.pdf", ["Neu", "a", "b"]), ...other])]);
  await w.use(id);
  const y = await w.addressOf(id, "b.pdf#2");
  const stays = other.map(({ reference }) => ({ reference }));
  await w.prepare(id, [batch(manual("a.pdf", ["a", "b"]), { stays })]);
  expect(await report()).toMatchObject({ same: 6, changed: 0, added: 0, gone: 1 });
  await w.use(id);
  expect(await w.addressOf(id, "b.pdf#2")).toBe(y);
  expect((await read(y)).text).toBe("y");
});

test("the chapters of a Word file are found by what they say, not by their number", async () => {
  const { w, id, read, report } = await world();
  const original = { kind: "file" as const, file: "w.docx" };
  const chapters = (titles: readonly string[]) =>
    batch(
      titles.map((title, at) =>
        page(`w.docx#${at + 1}`, { title, text: `Alles über ${title}`, position: at, original }),
      ),
    );
  await w.prepare(id, [chapters(["Einkauf", "Verkauf", "Lager"])]);
  await w.use(id);
  const buying = await w.addressOf(id, "w.docx#1");
  await w.prepare(id, [chapters(["Vorwort", "Einkauf", "Verkauf", "Lager"])]);
  expect(await report()).toMatchObject({ same: 3, changed: 0, added: 1, gone: 0 });
  await w.use(id);
  expect((await read(buying)).title).toBe("Einkauf");
});

test("a page of a zip is named by its path, whatever it says and is called", async () => {
  const { w, id, read, report } = await world();
  const original = { kind: "file" as const, file: "hilfe.zip" };
  const at = (path: string, title: string) =>
    page(path, { title, text: `Text: ${title}`, original });
  await w.prepare(id, [batch([at("start.html", "Start"), at("preise.html", "Preise")])]);
  await w.use(id);
  const prices = await w.addressOf(id, "preise.html");
  await w.prepare(id, [
    batch([at("start.html", "Start"), at("neu.html", "Neu"), at("preise.html", "Konditionen")]),
  ]);
  expect(await report()).toMatchObject({ same: 1, changed: 1, added: 1, gone: 0 });
  await w.use(id);
  expect((await read(prices)).title).toBe("Konditionen");
});

test("one letter in another case is a change, a link to a page that moved is none", async () => {
  const { w, id, report } = await world();
  await w.prepare(id, [batch(manual("h.pdf", ["Leistung 5 mW", linkTo("h.pdf#3"), "Ziel"]))]);
  await w.use(id);
  await w.prepare(id, [
    batch(manual("h.pdf", ["Neu", "Leistung 5 MW", linkTo("h.pdf#4"), "Ziel"])),
  ]);
  expect(await report()).toMatchObject({ same: 3, changed: 1, added: 1, gone: 0 });
});

test("of a file of which most pages stay, the one that is sent stands between them", async () => {
  const { w, id, read, report } = await world();
  const pages = manual("h.pdf", ["a", "b", "c"]);
  await w.prepare(id, [batch(pages)]);
  await w.use(id);
  const b = await w.addressOf(id, "h.pdf#2");
  const [top, one, , three] = pages.map(({ reference }) => ({ reference }));
  const changed = manual("h.pdf", ["a", "b, geändert", "c"]).slice(2, 3);
  await w.prepare(id, [batch(changed, { stays: [top, one, three] as { reference: string }[] })]);
  expect(await report()).toMatchObject({ same: 3, changed: 1, added: 0, gone: 0 });
  await w.use(id);
  expect((await read(b)).text).toBe("b, geändert");
});

test("a page that was not read is counted as such and nowhere else, and keeps its address", async () => {
  const { w, id, read, report } = await world();
  await w.prepare(id, [batch(manual("h.pdf", ["a", "b", "c"]))]);
  await w.use(id);
  const b = await w.addressOf(id, "h.pdf#2");
  const [top, one, two, three] = manual("h.pdf", ["a", "", "c"]);
  if (!top || !one || !two || !three) throw new Error("no manual");
  const { reference, parent, position, title, original } = two;
  const unread = [
    { reference, code: "unreadable" as const, page: { parent, position, title, original } },
  ];
  await w.prepare(id, [batch([top, one, three], { unread })]);
  expect(await report()).toMatchObject({
    ...{ same: 3, changed: 0, added: 0, gone: 0 },
    unread: { unreadable: 1 },
  });
  await w.use(id);
  expect((await read(b)).unread).toBe("unreadable");
});

test("a source with content keeps its kind, since addresses hang on it", async () => {
  const { w, id } = await world();
  const change = (kind: string) =>
    w.call(w.expert, "PUT", id, { ...w.FACTS, name: "Handbücher", kind });
  expect((await change("wiki")).status).toBe(200);
  expect((await change("files")).status).toBe(200);
  await w.prepare(id, [batch(manual("h.pdf", ["a"]))]);
  expect((await change("wiki")).json.code).toBe("conflict");
  await w.use(id);
  expect((await change("wiki")).json.code).toBe("conflict");
  expect((await change("files")).status).toBe(200);
});

test("in a wiki the web address names the page: another text changes nothing about it", async () => {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  await w.prepare(id, [batch([page("a"), page("b")])]);
  await w.use(id);
  await w.prepare(id, [batch([page("a", { text: "neu" }), page("c", { text: "Text von b" })])]);
  const { report } = (await w.call(w.expert, "GET", `${id}/state`)).json;
  expect(report).toMatchObject({ same: 0, changed: 1, added: 1, gone: 1 });
  await w.use(id);
  expect([await w.addressOf(id, "a"), await w.addressOf(id, "c")]).toEqual(["a", "c"].map(pageKey));
});

/** The pages of a zip as its reader hands them out: `path: [title, text]`. */
const zip = (files: Readonly<Record<string, readonly [string, string]>>) =>
  batch(
    Object.entries(files).map(([path, [title, text]], position) =>
      page(`hilfe.zip/${path}`, {
        ...{ title, text, position },
        original: { kind: "file", file: "hilfe.zip", path },
      }),
    ),
  );
const inZip = (path: string) => `hilfe.zip/${path}`;

test("an address stays with the path and the title of a page in a zip, and links follow it", async () => {
  const { w, id, read } = await world();
  const start = ["Start", linkTo(inZip("a.html"))] as const;
  await w.prepare(id, [
    zip({ "start.html": start, "a.html": ["Buchen", "alt"], "b.html": ["Prüfen", "b"] }),
  ]);
  await w.use(id);
  const [from, a, b] = await Promise.all(
    ["start.html", "a.html", "b.html"].map((path) => w.addressOf(id, inZip(path))),
  );
  // The old text of the one stands in the other one now.
  await w.prepare(id, [
    zip({ "start.html": start, "a.html": ["Buchen", "neu"], "b.html": ["Prüfen", "alt"] }),
  ]);
  await w.use(id);
  expect(await read(a as string)).toMatchObject({ title: "Buchen", text: "neu" });
  expect(await read(b as string)).toMatchObject({ title: "Prüfen", text: "alt" });
  expect((await read(from as string)).links).toEqual([{ page: pageKey(inZip("a.html")), key: a }]);
});

test("files of a zip that are only called after their number go along with their text", async () => {
  const { w, id, read } = await world();
  // As its reader names a page without a title: after its file, without the ending.
  const files = (texts: readonly string[]) =>
    zip(Object.fromEntries(texts.map((text, at) => [`k/${at + 1}.html`, [`${at + 1}`, text]])));
  await w.prepare(id, [files(["Buchen", "Prüfen"])]);
  await w.use(id);
  const first = await w.addressOf(id, inZip("k/1.html"));
  await w.prepare(id, [files(["Vorwort", "Buchen", "Prüfen"])]);
  await w.use(id);
  expect((await read(first)).text).toBe("Buchen");
});

test("a title that only repeats the name of the file says nothing its path does not say", async () => {
  const { w, id, read } = await world();
  await w.prepare(id, [zip({ "alt.html": ["alt", "eins"], "neu.html": ["neu", "zwei"] })]);
  await w.use(id);
  const old = await w.addressOf(id, inZip("alt.html"));
  await w.prepare(id, [zip({ "alt.html": ["alt", "drei"], "neu.html": ["neu", "eins"] })]);
  await w.use(id);
  expect((await read(old)).text).toBe("eins");
});

test("a link that leads elsewhere now makes its page a changed one, and one that leads nowhere any more", async () => {
  const { w, id, report } = await world();
  const files = (target: string, rest: readonly string[] = ["a.html", "b.html"]) =>
    zip({
      "start.html": ["Start", linkTo(inZip(target))],
      ...Object.fromEntries(rest.map((path) => [path, [`Über ${path}`, `Text ${path}`]])),
    });
  await w.prepare(id, [files("a.html")]);
  await w.use(id);
  await w.prepare(id, [files("b.html")]);
  expect(await report()).toMatchObject({ same: 2, changed: 1, added: 0, gone: 0 });
  await w.use(id);
  // The reader names a page that is not there by an address no page has.
  await w.prepare(id, [files("fort.html", ["a.html", "b.html"])]);
  expect(await report()).toMatchObject({ same: 2, changed: 1, added: 0, gone: 0 });
  await w.use(id);
  await w.prepare(id, [files("auch-fort.html")]);
  expect(await report()).toMatchObject({ same: 3, changed: 0, added: 0, gone: 0 });
});

test("a link that is written as before may lead to another page: its file is another one now", async () => {
  const { w, id, report } = await world();
  const files = (chapters: readonly string[]) =>
    zip({
      "start.html": ["Start", linkTo(inZip("01.html"))],
      ...Object.fromEntries(
        chapters.map((title, at) => [`0${at + 1}.html`, [title, `Text ${title}`]]),
      ),
    });
  await w.prepare(id, [files(["Buchen", "Prüfen"])]);
  await w.use(id);
  await w.prepare(id, [files(["Vorwort", "Buchen", "Prüfen"])]);
  expect(await report()).toMatchObject({ same: 2, changed: 1, added: 1, gone: 0 });
});
