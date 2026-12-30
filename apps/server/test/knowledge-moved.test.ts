// An article of a MediaWiki that moved to another title, and so to another web address, keeps the address people have linked to; its number tells it (#836).
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { knowledgeSitePages, knowledgeSites, knowledgeStates } from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { forgetList } from "../src/knowledge/moved.ts";
import { useTestServer } from "./helpers.ts";
import { knowledgeWorld, page } from "./knowledge-world.ts";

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

const WIKI = {
  ...{ way: "interface" as const, language: "de", home: null, nameSpaces: [0], languages: [] },
  ...{ interface: "https://wiki.example.com/w/api.php", coveredBy: null },
};

async function world() {
  let now = new Date("2026-01-10T09:00:00.000Z");
  const w = await knowledgeWorld(startServer, { now: () => now });
  const { id } = await w.source();
  /** The numbers of the prepared state; the lists of pages behind them have to be as long (#805). */
  const report = async () => {
    const { report: numbers, live } = (await w.call(w.expert, "GET", `${id}/state`)).json;
    for (const what of live === null ? [] : (["added", "changed", "gone"] as const)) {
      const list = await w.call(w.expert, "GET", `${id}/state/changes?what=${what}`);
      expect([what, list.json.pages.length]).toEqual([what, numbers[what]]);
    }
    return numbers;
  };
  /** What stands at the address the article with this title once had. */
  const read = async (title: string, query = "") => {
    const { json } = await w.call(w.expert, "GET", `${id}/pages/${pageKey(at(title))}${query}`);
    return json.code ?? json.text;
  };
  /** A reading of the wiki, with what its list names; `path`: where its articles are. */
  const next = async (
    articles: ReturnType<typeof page>[],
    {
      stays = [],
      unread = [],
      notReached = [],
      isWhole = false,
      path = "https://wiki.example.com/wiki/$1",
    }: {
      stays?: string[];
      unread?: [title: string, pageId: number][];
      /** Named by the list, when the reading was stopped before it came to them. */
      notReached?: [title: string, pageId: number][];
      /** The list came to its end: what it does not name the wiki does not have any more. */
      isWhole?: boolean;
      path?: string;
    } = {},
  ) => {
    now = new Date(now.getTime() + 60_000);
    const state = await w.entrance.open(id, w.by(), { uploaded: false });
    const mediaWiki = { ...WIKI, articles: path };
    const site = { state, start: at("A"), pictures: false, pause: 1, startedAt: new Date() };
    await w.server.db.insert(knowledgeSites).values({ ...site, mediaWiki, isListed: isWhole });
    const named = [...unread, ...notReached];
    if (named.length > 0)
      await w.server.db.insert(knowledgeSitePages).values(
        named.map(([title, pageId]) => ({
          ...{ state, key: pageKey(at(title)), address: at(title), pageId, revision: "9" },
        })),
      );
    const answer = await w.entrance.addBatch(state, 1, {
      pages: articles,
      stays: stays.map((title) => ({ reference: at(title) })),
      unread: unread.map(([title]) => ({ reference: at(title), code: "unreadable" as const })),
    });
    expect(answer).toMatchObject({ stored: true });
    // As the job of a site ends: its list goes, but for what has to stay with the state.
    await w.entrance.end(state, notReached.length > 0 ? "stopped" : "complete", undefined, {
      within: (tx) => forgetList(tx, state, mediaWiki),
    });
    // Whatever a test looks at: no state may say a number that its lists do not have.
    await report();
    return state;
  };
  const takeOut = async (title: string, prepared = true) => {
    const url = `${id}/pages/${await w.addressOf(id, at(title), prepared)}`;
    const answer = await w.call(w.expert, "DELETE", `${url}${prepared ? "?prepared=true" : ""}`);
    expect(answer.status).toBe(204);
  };
  return { w, id, report, read, next, takeOut };
}

test("its old address leads to it, before the update is used and after; it counts as changed", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("Hauptseite", 1), article("Bestellung", 2)]);
  await w.use(id);
  await next([article("Bestellung_anlegen", 2, { revision: "2" })], { stays: ["Hauptseite"] });
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 1, gone: 0 });
  expect(await read("Bestellung", "?prepared=true")).toBe("Artikel 2");
  await w.use(id);
  expect(await read("Bestellung")).toBe("Artikel 2");
  // It has one address, and the one of its new title was never given out.
  expect(await read("Bestellung_anlegen")).toBe("not_found");
  // The next updates keep it, whether it is read again or stays.
  await next([], { stays: ["Hauptseite", "Bestellung_anlegen"] });
  expect(await report()).toMatchObject({ added: 0, changed: 0, same: 2, gone: 0 });
  await w.use(id);
  expect(await read("Bestellung")).toBe("Artikel 2");
  await next([article("Bestellung_anlegen", 2, { revision: "3" })], { stays: ["Hauptseite"] });
  await w.use(id);
  expect(await read("Bestellung")).toBe("Artikel 2");
});

test("a new article at the old title gets an address of its own, at once or years later", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2)]);
  await w.use(id);
  await next([article("A_neu", 1), article("A", 3)], { stays: ["B"] });
  expect(await report()).toMatchObject({ added: 1, changed: 1, same: 1, gone: 0 });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
  const third = await w.addressOf(id, at("A"));
  expect(third).not.toBe(pageKey(at("A")));
  // Later, beside the moved one that has not changed: both would claim the same address.
  await next([article("A", 3, { revision: "2", text: "Neuer" })], { stays: ["A_neu", "B"] });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
  expect(await w.addressOf(id, at("A"))).toBe(third);
});

test("two articles that change places take their addresses along", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([article("B", 1), article("A", 2)], { stays: ["C", "D"] });
  expect(await report()).toMatchObject({ added: 0, changed: 2, same: 2, gone: 0 });
  await w.use(id);
  expect([await read("A"), await read("B")]).toEqual(["Artikel 1", "Artikel 2"]);
});

test("another number at the same title is another article, but keeps the address, as before", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2)]);
  await w.use(id);
  await next([article("A", 7)], { stays: ["B"] });
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 1, gone: 0 });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 7");
});

test("one that takes the place of a deleted one: the deleted one is counted as gone", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2), article("C", 3)]);
  await w.use(id);
  await next([article("B", 1, { revision: "2" })], { stays: ["C"] });
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 1, gone: 1 });
  await w.use(id);
  expect([await read("A"), await read("B")]).toEqual(["Artikel 1", "knowledge_page_gone"]);
});

test("a wiki that was built anew gives other numbers to the same titles: every address stays with its title", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("B", 2), article("C", 3)]);
  await w.use(id);
  await next([article("A", 2), article("B", 3), article("C", 1)]);
  expect(await report()).toMatchObject({ added: 0, gone: 0 });
  await w.use(id);
  expect([await read("A"), await read("B"), await read("C")]).toEqual([
    ...["Artikel 2", "Artikel 3", "Artikel 1"],
  ]);
});

test("numbers of another wiki say nothing, not even of one on the same host", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1)]);
  await w.use(id);
  await next([article("v11/B", 1)], { path: "https://wiki.example.com/wiki/v11/$1" });
  expect(await report()).toMatchObject({ added: 1, changed: 0, gone: 1 });
  await w.use(id);
  expect(await read("A")).toBe("knowledge_page_gone");
});

test("an article that is there twice, as before an update saw its move, keeps its address where it stays", async () => {
  for (const [stays, goes] of [
    ["A", "B"],
    ["B", "A"],
  ] as const) {
    const { w, id, read, next } = await world();
    await next([article("A", 1), article("B", 1), article("C", 3)]);
    await w.use(id);
    await next([], { stays: [stays, "C"] });
    await w.use(id);
    expect([await read(stays), await read(goes)]).toEqual(["Artikel 1", "knowledge_page_gone"]);
  }
});

test("when a moved article cannot be read, its address leads nowhere rather than to the one that took its title", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([article("A", 9)], { stays: ["C", "D"], unread: [["B", 1]] });
  // Two articles: the new one, and the one nobody could read, which is there under neither title (#909).
  const numbers = { added: 1, changed: 0, same: 2, gone: 1, unread: { unreadable: 1 } };
  expect(await report()).toMatchObject(numbers);
  await w.use(id);
  expect(await read("A")).toBe("knowledge_page_gone");
  expect(await w.addressOf(id, at("A"))).not.toBe(pageKey(at("A")));
});

test("an article that could not be read after its move has its old address again when it comes back", async () => {
  const { w, id, report, read, next } = await world();
  await next([article("A", 1), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([article("A", 9)], { stays: ["C", "D"], unread: [["B", 1]] });
  await w.use(id);
  // Until then the old link leads nowhere, and never to the article that has its title now.
  expect(await read("A")).toBe("knowledge_page_gone");
  const own = await w.addressOf(id, at("A"));
  await next([article("B", 1)], { stays: ["A", "C", "D"] });
  // It was not in use, so it is a new page of this state.
  expect(await report()).toMatchObject({ added: 1, changed: 0, same: 3, gone: 0, unread: {} });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
  expect([await w.addressOf(id, at("B")), await w.addressOf(id, at("A"))]).toEqual([
    pageKey(at("A")),
    own,
  ]);
});

test("the old address waits over several updates, also when nobody has taken the title, and is kept from whoever takes it later", async () => {
  const { w, id, read, next } = await world();
  await next([article("A", 1), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([], { stays: ["C", "D"], unread: [["B", 1]], isWhole: true });
  await w.use(id);
  // Stopped before its list was whole: that says nothing of an article it does not name.
  await next([], { stays: ["C", "D"], notReached: [["E", 5]] });
  await w.use(id);
  await next([article("A", 9)], { stays: ["C", "D"], unread: [["B", 1]], isWhole: true });
  await w.use(id);
  expect(await read("A")).toBe("knowledge_page_gone");
  expect(await w.addressOf(id, at("A"))).not.toBe(pageKey(at("A")));
  // It has moved once more by now.
  await next([article("Endlich", 1)], { stays: ["A", "C", "D"], isWhole: true });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
  await next([], { stays: ["Endlich", "A", "C", "D"], isWhole: true });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 1");
});

test("an article that moves back to its old title, and one that was reached after a stop, have their address again", async () => {
  const { w, id, read, next } = await world();
  await next([article("A", 1), article("B", 2), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([], { stays: ["C", "D"], unread: [["A_neu", 1]], notReached: [["B_neu", 2]] });
  await w.use(id);
  await next([article("A", 1), article("B_neu", 2)], { stays: ["C", "D"] });
  await w.use(id);
  expect([await read("A"), await read("B")]).toEqual(["Artikel 1", "Artikel 2"]);
});

test("when the new article at the old title is the one that could not be read, the old link goes along with the moved one", async () => {
  for (const isReadLater of [true, false]) {
    const { w, id, report, read, next } = await world();
    await next([article("A", 1), article("C", 3), article("D", 4)]);
    await w.use(id);
    // The old copy at the title of the new one goes when its article was read elsewhere, and is all there is of it when not.
    const unread: [string, number][] = isReadLater
      ? [["A", 9]]
      : [
          ["A", 9],
          ["B", 1],
        ];
    await next(isReadLater ? [article("B", 1, { text: "neu" })] : [], {
      stays: ["C", "D"],
      unread,
    });
    expect(await report()).toMatchObject({ added: 0, changed: isReadLater ? 1 : 0, gone: 0 });
    expect((await w.call(w.expert, "GET", `${id}/state`)).json.pages).toBe(3);
    await w.use(id);
    expect((await w.titles(id)).sort()).toEqual([isReadLater ? "B" : "A", "C", "D"].sort());
    expect(await read("A")).toBe(isReadLater ? "neu" : "Artikel 1");
    await next([article("A", 9), article("B", 1, { text: "neuer" })], { stays: ["C", "D"] });
    await w.use(id);
    expect(await read("A")).toBe("neuer");
    expect(await w.addressOf(id, at("A"))).not.toBe(pageKey(at("A")));
  }
});

test("the address of an article the wiki has deleted waits for nobody", async () => {
  const { w, id, read, next } = await world();
  await next([article("A", 1), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([], { stays: ["C", "D"], unread: [["B", 1]], isWhole: true });
  await w.use(id);
  // A whole list without it: whoever has the title now has the address, as with any page that was deleted.
  await next([article("A", 9)], { stays: ["C", "D"], isWhole: true });
  await w.use(id);
  expect(await read("A")).toBe("Artikel 9");
});

test("what waits belongs to its wiki: numbers of another one, or of one that was built anew, get nothing", async () => {
  for (const isOther of [true, false]) {
    const { w, id, next } = await world();
    await next([article("A", 1), article("C", 3), article("D", 4)]);
    await w.use(id);
    await next([], { stays: ["C", "D"], unread: [["B", 1]] });
    await w.use(id);
    const path = "https://wiki.example.com/wiki/v2/$1";
    if (isOther) await next([article("v2/X", 1), article("v2/C", 3)], { path });
    else await next([article("X", 1), article("C", 33), article("D", 44)]);
    await w.use(id);
    const title = isOther ? "v2/X" : "X";
    expect(await w.addressOf(id, at(title))).toBe(pageKey(at(title)));
  }
});

test("a reading that is stopped before it comes to a moved article counts the one at its old title as new", async () => {
  const { w, id, report, next } = await world();
  await next([article("A", 1), article("C", 3), article("D", 4)]);
  await w.use(id);
  await next([article("A", 9)], { stays: ["C", "D"], notReached: [["B", 1]] });
  expect(await report()).toMatchObject({ added: 1, changed: 0, same: 2, gone: 1, unread: {} });
});

test("the numbers fit the lists when pages leave a state with an article that could not be read", async () => {
  const { w, id, report, next, takeOut } = await world();
  const others = ["G", "H"].map((title, at) => article(title, 7 + at));
  const six = ["A", "B", "C", "D", "E", "F"].map((title, at) => article(title, 1 + at));
  await next([...six.filter(({ title }) => title !== "B"), ...others]);
  await w.use(id);
  // Two change their titles besides, and most stay.
  const now = [article("A", 9), article("E", 6), article("F", 5)];
  await next(now, { stays: ["C", "D", "G", "H"], unread: [["B", 1]] });
  const unread = { unreadable: 1 };
  expect(await report()).toMatchObject({ added: 1, changed: 2, same: 4, gone: 1, unread });
  await takeOut("C");
  expect(await report()).toMatchObject({ added: 1, changed: 2, same: 3, gone: 1, unread });
  // Its title goes out of the state in use as well, where the other of the two stood: that one has nothing to be compared with any more.
  await takeOut("E");
  expect(await report()).toMatchObject({ added: 2, changed: 0, same: 3, gone: 1, unread });
  // The same with the article nobody could read, which stood at this title.
  await takeOut("A");
  expect(await report()).toMatchObject({ added: 1, changed: 0, same: 3, gone: 0 });
});

test("a state that was prepared by 0.6.4 says what its lists say, and is right after a page has left it", async () => {
  const { w, id, report, next, takeOut } = await world();
  await next([article("A", 1), article("C", 3), article("D", 4)]);
  await w.use(id);
  const state = await next([article("A", 9)], { stays: ["C", "D"], unread: [["B", 1]] });
  const { db } = w.server;
  const stored = async () =>
    (await db.select().from(knowledgeStates).where(eq(knowledgeStates.id, state)))[0]?.report;
  const right = await stored();
  if (right === undefined) throw new Error("no state");
  // The numbers of that version.
  const wrong = { ...right, added: 0, changed: 1, gone: 0 };
  await db.update(knowledgeStates).set({ report: wrong }).where(eq(knowledgeStates.id, state));
  expect(await report()).toMatchObject({ added: 1, changed: 0, same: 2, gone: 1 });
  await takeOut("C");
  expect(await stored()).toMatchObject({ added: 1, changed: 0, same: 1, gone: 1 });
  expect((await w.use(id)).status).toBe(200);
});

test("a text that has not changed leads to an article under its old title, until another one has that", async () => {
  const { w, id, next } = await world();
  const text = `Siehe [dort](page:${pageKey(at("A"))}).`;
  await next([article("A", 1), article("X", 2, { text }), article("Y", 3)]);
  await w.use(id);
  const links = async () =>
    (await w.call(w.expert, "GET", `${id}/pages/${pageKey(at("X"))}`)).json.links;
  await next([article("A_neu", 1)], { stays: ["X", "Y"] });
  await w.use(id);
  expect(await links()).toEqual([{ page: pageKey(at("A")), key: pageKey(at("A")) }]);
  await next([article("A", 7)], { stays: ["A_neu", "X", "Y"] });
  await w.use(id);
  // As on the wiki itself: the link names a title, and that is the new article's now.
  expect(await links()).toEqual([{ page: pageKey(at("A")), key: await w.addressOf(id, at("A")) }]);
});

test("a page without a number keeps its address at the old title of a moved article", async () => {
  const { w, id, next } = await world();
  const noNumber = (text: string) => ({ ...article("A", 1, { text }), pageId: undefined });
  await next([article("A", 1), article("C", 3)]);
  await w.use(id);
  await next([article("B", 1), noNumber("eins")], { stays: ["C"] });
  await w.use(id);
  const address = await w.addressOf(id, at("A"));
  await next([noNumber("zwei")], { stays: ["B", "C"] });
  await w.use(id);
  expect(await w.addressOf(id, at("A"))).toBe(address);
});

test("a page that is taken out of the prepared state changes no other number, also beside a moved article", async () => {
  const { w, id, report, next, takeOut } = await world();
  await next([article("A", 1), article("B", 2), article("C", 3)]);
  await w.use(id);
  await next([article("A_neu", 1), article("Neu", 5)], { stays: ["B", "C"] });
  expect(await report()).toMatchObject({ added: 1, changed: 1, same: 2, gone: 0 });
  await takeOut("Neu");
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 2, gone: 0 });
});

test("another article at the place of one that has an address of its own takes that address: counted as changed, and nothing is new or gone", async () => {
  const { w, id, report, next } = await world();
  await next([article("A", 1), article("B", 2), article("C", 3)]);
  await w.use(id);
  await next([article("A_neu", 1), article("A", 4)], { stays: ["B", "C"] });
  await w.use(id);
  const own = await w.addressOf(id, at("A"));
  expect(own).not.toBe(pageKey(at("A")));
  await next([article("A", 9)], { stays: ["A_neu", "B", "C"] });
  expect(await report()).toMatchObject({ added: 0, changed: 1, same: 3, gone: 0 });
  expect(await w.addressOf(id, at("A"), true)).toBe(own);
});
