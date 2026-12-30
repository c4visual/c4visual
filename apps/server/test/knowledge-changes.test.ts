// Which pages a prepared state changes (#805): behind the numbers of its report, and marked in its table of contents.
import { KNOWLEDGE_LEVEL_SIZE, type KnowledgeChange } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { knowledgeJobs, knowledgePages, knowledgeStateFiles } from "../src/db/schema.ts";
import { countInside } from "../src/knowledge/addresses.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

async function world(kind: "files" | "wiki", options: { readonly now?: () => Date } = {}) {
  const w = await knowledgeWorld(startServer, options);
  const { id } = await w.source("Handbuch", "element:erp", kind);
  const get = async (path: string) => (await w.call(w.expert, "GET", `${id}/${path}`)).json;
  const listed = async (what: KnowledgeChange) =>
    (await get(`state/changes?what=${what}`)).pages.map(
      ({ title, above }: { title: string; above: string | null }) =>
        above === null ? title : `${above} / ${title}`,
    );
  /** What the table of contents says, by title. */
  const marks = async (query: string) =>
    Object.fromEntries(
      (await get(`pages?${query}`)).pages.map(
        ({ title, change }: { title: string; change?: string }) => [title, change],
      ),
    );
  return { w, id, get, listed, marks };
}

/** Pages of a zip, `path: [title, text]`, below a page for the file. */
const zip = (files: Readonly<Record<string, readonly [string, string]>>, title = "Hilfe") => {
  const original = (path?: string) => ({ kind: "file" as const, file: "h.zip", path });
  return batch([
    page("h.zip", { title, text: "", original: { kind: "file", file: "h.zip" } }),
    ...Object.entries(files).map(([path, [title, text]], position) =>
      page(`h.zip/${path}`, { title, text, position, parent: "h.zip", original: original(path) }),
    ),
  ]);
};

test("new, changed and gone pages of a file are named and marked, also one whose link leads elsewhere", async () => {
  const { w, id, get, listed, marks } = await world("files");
  const to = (path: string) => `Siehe [dort](page:${pageKey(`h.zip/${path}`)}).`;
  await w.prepare(id, [
    zip({
      "a.html": ["Buchen", "a"],
      "b.html": ["Prüfen", "b"],
      "c.html": ["Start", to("a.html")],
      "d.html": ["Ablegen", "d"],
    }),
  ]);
  // Nothing to compare with: then every page would be a new one.
  const top = await w.addressOf(id, "h.zip", true);
  expect(await marks(`prepared=true&parent=${top}`)).toMatchObject({ Buchen: undefined });
  expect(await listed("added")).toEqual([]);
  await w.use(id);

  const gone = await w.addressOf(id, "h.zip/d.html");
  await w.prepare(id, [
    zip({
      "0.html": ["Vorwort", "0"],
      "a.html": ["Buchen", "a, geändert"],
      "b.html": ["Prüfen", "b"],
      "c.html": ["Start", to("b.html")],
    }),
  ]);
  expect(await marks(`prepared=true&parent=${top}`)).toEqual({
    ...{ Buchen: "changed", Prüfen: undefined, Start: "changed", Vorwort: "added" },
  });
  expect(await listed("added")).toEqual(["Hilfe / Vorwort"]);
  expect(await listed("changed")).toEqual(["Hilfe / Buchen", "Hilfe / Start"]);
  // What falls away has its address in the state in use, where it can still be read.
  expect((await get("state/changes?what=gone")).pages).toEqual([
    { key: gone, title: "Ablegen", above: "Hilfe" },
  ]);
  const { report } = await get("state");
  expect(report).toMatchObject({ added: 1, changed: 2, gone: 1 });
  // The state in use says nothing of it.
  expect(await marks(`parent=${top}`)).toMatchObject({ Buchen: undefined, Start: undefined });
});

test("in a wiki, too; a page that could not be read is neither new nor changed", async () => {
  const { w, id, listed, marks } = await world("wiki");
  await w.prepare(id, [batch(["a", "b", "c", "d"].map((name) => page(name)))]);
  await w.use(id);
  await w.prepare(id, [
    batch([page("a"), page("b", { text: "neu" }), page("n", { parent: "a" })], {
      unread: [{ reference: "c", code: "unreadable" }],
    }),
  ]);
  expect(await marks("prepared=true")).toEqual({
    ...{ "Seite a": undefined, "Seite b": "changed", "Seite c": undefined },
  });
  expect(await listed("added")).toEqual(["Seite a / Seite n"]);
  expect(await listed("changed")).toEqual(["Seite b"]);
  expect(await listed("gone")).toEqual(["Seite d"]);
  // A page taken out is in no list any more.
  await w.call(w.expert, "DELETE", `${id}/pages/${pageKey("b")}?prepared=true`);
  expect(await listed("changed")).toEqual([]);
});

test("while a file is being read nothing is compared: what is still to come would look gone", async () => {
  const { w, id, listed } = await world("files");
  const file = (name: string) => page(name, { original: { kind: "file", file: name } });
  await w.prepare(id, [batch([file("a.pdf"), file("b.pdf")])]);
  await w.use(id);
  const answers = { basis: "contract", text: "x", ai: false, rightsHolder: "x" } as const;
  const state = await w.entrance.open(id, w.by(), { uploaded: true, answers });
  await w.entrance.addBatch(state, 1, batch([file("a.pdf"), file("c.pdf")]));
  const row = { state, bytes: 1, pictures: false, title: "", version: null, edition: null };
  await w.server.db.insert(knowledgeStateFiles).values([
    { ...row, name: "a.pdf", position: 0, status: "read" },
    { ...row, name: "b.pdf", position: 1, status: "reading" },
  ]);
  const job = { kind: "file" as const, lane: "other" as const, subject: state };
  await w.server.db
    .insert(knowledgeJobs)
    .values({ ...job, parameters: {} as never, createdAt: new Date() });
  expect(await listed("gone")).toEqual([]);
  // Left behind by a stop of the server: the card looks at the files first, and that ends it.
  await w.server.db.delete(knowledgeJobs);
  await w.call(w.expert, "GET", `${id}/files`);
  expect(await listed("gone")).toEqual(["Seite b.pdf"]);
  expect(await listed("added")).toEqual(["Seite c.pdf"]);
});

test("what is corrected in the state in use shows after a minute at the latest", async () => {
  let now = new Date("2026-01-10T09:00:00.000Z");
  const { w, id, listed } = await world("files", { now: () => now });
  const files = { "a.html": ["Buchen", "a"] } as const;
  await w.prepare(id, [zip(files)]);
  await w.use(id);
  await w.prepare(id, [zip(files, "Handbuch")]);
  expect(await listed("changed")).toEqual(["Handbuch"]);
  // The file in use gets that title as well: nothing about the prepared state tells it.
  await w.server.db
    .update(knowledgePages)
    .set({ title: "Handbuch" })
    .where(eq(knowledgePages.title, "Hilfe"));
  now = new Date("2026-01-10T09:01:01.000Z");
  expect(await listed("changed")).toEqual([]);
});

test("the pages of several files stand file by file, also those whose links lead elsewhere", async () => {
  const { w, id, listed } = await world("files");
  const manual = (file: string, change = "") =>
    [1, 2, 3].map((at) =>
      page(`${file}#${at}`, {
        ...{ title: `${file} ${at}`, text: `${file} ${at}${at === 2 ? "" : change}`, position: at },
        original: { kind: "file", file, page: at },
      }),
    );
  await w.prepare(id, [batch([...manual("a.pdf"), ...manual("b.pdf")])]);
  await w.use(id);
  await w.prepare(id, [batch([...manual("a.pdf", " neu"), ...manual("b.pdf", " neu")])]);
  expect(await listed("changed")).toEqual(["a.pdf 1", "a.pdf 3", "b.pdf 1", "b.pdf 3"]);
});

test("a long list comes in parts, and only to those who may look at the state", async () => {
  const { w, id, get } = await world("wiki");
  await w.prepare(id, [batch([page("a")])]);
  await w.use(id);
  const names = Array.from({ length: KNOWLEDGE_LEVEL_SIZE + 1 }, (_, at) => `n${at}`);
  const pages = names.map((name, position) => page(name, { position }));
  const parts = [pages.slice(0, 100), pages.slice(100, 200), pages.slice(200)];
  await w.prepare(
    id,
    parts.map((part) => batch(part)),
    true,
  );
  const first = await get("state/changes?what=added");
  expect(first.pages).toHaveLength(KNOWLEDGE_LEVEL_SIZE);
  const rest = await get(`state/changes?what=added&after=${first.next}`);
  expect(rest).toMatchObject({ pages: [{ title: `Seite n${KNOWLEDGE_LEVEL_SIZE}` }], next: null });

  const url = `${id}/state/changes?what=added`;
  expect((await w.call(w.viewer, "GET", url)).status).toBe(403);
  expect((await w.call(await w.token(), "GET", url)).status).toBe(403);
  // Somebody else's upload is that person's until it is in use.
  expect((await w.call(await w.another(), "GET", url)).status).toBe(404);
});

test("a folder says how many new and changed pages stand in it, at any depth (#936)", async () => {
  const { w, id, get } = await world("wiki");
  const tree = (more: object) => [
    page("einkauf"),
    page("bestellen", { parent: "einkauf", ...more }),
    page("lager", { position: 1 }),
    page("form", { parent: "bestellen", text: "Formular" }),
  ];
  await w.prepare(id, [batch(tree({}))]);
  await w.use(id);
  await w.prepare(id, [
    batch([
      ...tree({ text: "anders" }).slice(0, 3),
      page("form", { parent: "bestellen", text: "Neues Formular" }),
      page("neu", { parent: "form" }),
    ]),
  ]);
  const level = async (parent?: string) =>
    (
      await get(`pages?prepared=true${parent === undefined ? "" : `&parent=${pageKey(parent)}`}`)
    ).pages.map((one: { title: string; change?: string; inside?: object }) => [
      ...[one.title, one.change, one.inside],
    ]);
  expect(await level()).toEqual([
    ["Seite einkauf", undefined, { added: 1, changed: 2 }],
    ["Seite lager", undefined, undefined],
  ]);
  // Its own mark is not in the number.
  expect(await level("einkauf")).toEqual([
    ["Seite bestellen", "changed", { added: 1, changed: 1 }],
  ]);
  expect(await level("form")).toEqual([["Seite neu", "added", undefined]]);
  expect((await get("pages")).pages[0].inside).toBeUndefined();
});

test("20,000 pages are counted at once, however deep they stand, and a ring stops nobody", () => {
  const count = 20_000;
  const chain = new Map(
    Array.from({ length: count }, (_, at) => [`${at}`, at === 0 ? null : `${at - 1}`]),
  );
  const all = new Map([...chain.keys()].map((key) => [key, "changed"] as const));
  const start = performance.now();
  const inside = countInside(chain, all);
  expect(performance.now() - start).toBeLessThan(500);
  expect(inside.get("0")).toEqual({ added: 0, changed: count - 1 });
  expect(inside.has(`${count - 1}`)).toBe(false);
  const ring = new Map([
    ["a", "b"],
    ["b", "a"],
    ["c", null],
    ["d", "c"],
  ]);
  expect(countInside(ring, new Map([["d", "added"]]))).toEqual(
    new Map([["c", { added: 1, changed: 0 }]]),
  );
});

test("a changed page names the one in use it is compared with, also when it stands elsewhere now (#936)", async () => {
  const { w, id, get } = await world("files");
  const link = (at: number) => `Siehe [dort](page:${pageKey(`a.pdf#${at}`)}).`;
  const manual = (texts: readonly (readonly [string, string])[]) =>
    batch(
      texts.map(([title, text], index) =>
        page(`a.pdf#${index + 1}`, {
          ...{ title, text, position: index },
          original: { kind: "file", file: "a.pdf", page: index + 1 },
        }),
      ),
    );
  await w.prepare(id, [
    manual([
      ["Buchen", "Eins"],
      ["Prüfen", `Zwei. ${link(1)}`],
      ["Ablegen", "Drei"],
    ]),
  ]);
  await w.use(id);
  const before = await w.addressOf(id, "a.pdf#2");
  const target = await w.addressOf(id, "a.pdf#1");
  // Not ended, as files are until they are used: their pages have addresses that nobody knows yet.
  const state = await w.entrance.open(id, w.by(), { uploaded: true });
  await w.entrance.addBatch(
    state,
    1,
    manual([
      ["Vorwort", "Null"],
      ["Buchen", "Eins"],
      ["Prüfen", `Zwei, geändert. ${link(2)}`],
      ["Ablegen", "Drei"],
    ]),
  );
  await w.server.db.insert(knowledgeStateFiles).values({
    ...{ state, name: "a.pdf", title: "", bytes: 1, pictures: false, position: 0 },
    ...{ version: null, edition: null, status: "read" },
  });
  const inUse = async (reference: string) =>
    get(`state/pages/${await w.addressOf(id, reference, true)}/in-use`);
  // It is page 3 now, and its link leads to the page it led to before.
  expect(await inUse("a.pdf#3")).toEqual({
    before,
    links: [{ page: pageKey("a.pdf#2"), key: target }],
  });
  for (const other of ["a.pdf#1", "a.pdf#2", "a.pdf#4"])
    expect(await inUse(other)).toEqual({ before: null, links: [] });

  const url = `${id}/state/pages/${await w.addressOf(id, "a.pdf#3", true)}/in-use`;
  expect((await w.call(w.viewer, "GET", url)).status).toBe(403);
  expect((await w.call(await w.token(), "GET", url)).status).toBe(403);
  expect((await w.call(await w.another(), "GET", url)).status).toBe(404);
  expect((await w.call(w.expert, "GET", `${id}/state/pages/${before}/in-use`)).status).toBe(404);
});
