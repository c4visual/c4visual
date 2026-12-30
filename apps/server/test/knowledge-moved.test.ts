// An article of a MediaWiki that moved to another title, and so to another web address, keeps the address people have linked to; its number tells it (#836).
import { expect, test } from "vitest";
import { pageKey } from "../src/knowledge/entrance.ts";
import { useTestServer } from "./helpers.ts";
import { batch, knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });

const at = (title: string, host = "wiki.example.com") => `https://${host}/wiki/${title}`;
/** An article with its number, as both ways of reading a MediaWiki bring it. */
const article = (
  title: string,
  pageId: number,
  change: Parameters<typeof page>[1] = {},
  host?: string,
) =>
  page(at(title, host), {
    ...{ title, pageId, text: `Artikel ${pageId}`, revision: "1" },
    original: { kind: "web", url: at(title, host) },
    ...change,
  });

async function world() {
  const w = await knowledgeWorld(startServer);
  const { id } = await w.source();
  const report = async () => (await w.call(w.expert, "GET", `${id}/state`)).json.report;
  /** What stands at the address the article with this title once had. */
  const read = async (title: string, query = "") => {
    const { json } = await w.call(w.expert, "GET", `${id}/pages/${pageKey(at(title))}${query}`);
    return json.code ?? json.text;
  };
  const next = async (articles: ReturnType<typeof page>[], stays: string[] = []) => {
    const rest = { stays: stays.map((title) => ({ reference: at(title) })) };
    await w.prepare(id, [batch(articles, rest)]);
  };
  return { w, id, report, read, next };
}

test("its old address leads to it, before the update is used and after; it counts as changed", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("Hauptseite", 1), article("Bestellung", 2)]);
  await w.use(id);
  await next([article("Bestellung_anlegen", 2, { revision: "2" })], ["Hauptseite"]);
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 1, gone: 0 });
  expect(await read("Bestellung", "?prepared=true")).toBe("Artikel 2");
  await w.use(id);
  expect(await read("Bestellung")).toBe("Artikel 2");
  // It has one address, and the one of its new title was never given out.
  expect(await read("Bestellung_anlegen")).toBe("not_found");
  // The next updates keep it, whether it is read again or stays.
  await next([], ["Hauptseite", "Bestellung_anlegen"]);
  expect(await report()).toMatchObject({ added: 0, changed: 0, same: 2, gone: 0 });
  await w.use(id);
  expect(await read("Bestellung")).toBe("Artikel 2");
  await next([article("Bestellung_anlegen", 2, { revision: "3" })], ["Hauptseite"]);
  await w.use(id);
  expect(await read("Bestellung")).toBe("Artikel 2");
});

test("a new article at the old title gets an address of its own, at once or years later", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2)]);
  await w.use(id);
  await next([article("A_neu", 1), article("A", 3)], ["B"]);
  expect(await report()).toMatchObject({ added: 1, changed: 1, same: 1, gone: 0 });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
  const third = await w.addressOf(id, at("A"));
  expect(third).not.toBe(pageKey(at("A")));
  // Later, beside the moved one that has not changed: both would claim the same address.
  await next([article("A", 3, { revision: "2", text: "Neuer" })], ["A_neu", "B"]);
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
  expect(await w.addressOf(id, at("A"))).toBe(third);
});

test("two articles that change places take their addresses along", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2)]);
  await w.use(id);
  await next([article("B", 1), article("A", 2)]);
  expect(await report()).toMatchObject({ added: 0, changed: 2, gone: 0 });
  await w.use(id);
  expect([await read("A"), await read("B")]).toEqual(["Artikel 1", "Artikel 2"]);
});

test("another number at the same title is another article, but keeps the address, as before", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1)]);
  await w.use(id);
  await next([article("A", 7)]);
  expect(await report()).toMatchObject({ added: 0, changed: 1, gone: 0 });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 7");
});

test("numbers of another wiki say nothing", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1)]);
  await w.use(id);
  await next([article("B", 1, {}, "andere.example.com")]);
  expect(await report()).toMatchObject({ added: 1, changed: 0, gone: 1 });
  await w.use(id);
  expect(await read("A")).toBe("knowledge_page_gone");
});
