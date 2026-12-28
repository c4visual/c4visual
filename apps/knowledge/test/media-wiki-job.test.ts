// Reading an invented MediaWiki (#662) in both ways, over its interface and page by page, and that both find the same pages at the same addresses.
import type { MediaWikiLooked, MediaWikiRun, SiteBatch } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { linksIn } from "../src/jobs/media-wiki";
import { API, type InventedArticle, inventedMediaWiki } from "./invented-media-wiki";
import type { Answer } from "./invented-site";
import { HOST, world } from "./site-world";

const HOME = `${HOST}/wiki/Hauptseite`;
const LONG = "Eine Bestellung legt der Einkauf an, und die Leitung gibt sie frei. ".repeat(4);
const link = (path: string, text = path) => `<a href="/wiki/${path}">${text}</a>`;
const ARTICLES: readonly InventedArticle[] = [
  {
    ...{ id: 1, title: "Hauptseite", revision: 10 },
    html: `<p>${LONG}</p><ul><li>${link("Bestellung_anlegen", "Bestellung")}<li>${link("bestellung_anlegen", "klein")}<li>${link("Order", "Umleitung")}<li>${link("Hilfe:Suche", "Hilfe")}<li>${link("Diskussion:Hauptseite", "Reden")}<li>${link("Benutzer:Eva", "Eva")}<li>${link("Rechnung/en", "English")}<li>${link("Rechnung", "Rechnung")}<li>${link("Fehlt", "Fehlt")}<li><a href="https://a.example/x">Fremd</a></ul>`,
  },
  {
    ...{ id: 2, title: "Bestellung anlegen", revision: 20 },
    html: `<h1>Vorher</h1><p>${LONG}</p><p>Siehe ${link("Rechnung#Teil", "Rechnung")}.</p>`,
  },
  { id: 3, title: "Rechnung", revision: 30, html: `<p>${LONG}</p>` },
  { id: 4, title: "Rechnung/en", revision: 40, language: "en", html: `<p>${LONG}</p>` },
  { id: 5, title: "Order", redirect: "Bestellung anlegen" },
  { id: 6, title: "Hilfe:Suche", nameSpace: 12, revision: 60, html: `<p>${LONG}</p>` },
  { id: 7, title: "Diskussion:Hauptseite", nameSpace: 1, html: `<p>${LONG}</p>` },
  { id: 8, title: "Benutzer:Eva", nameSpace: 2, html: `<p>${LONG}</p>` },
];
const BANNED: Answer = { body: "User-agent: *\nDisallow: /w/" };

type Instead = (path: string) => Answer | undefined;

async function wikiWorld(
  instead: Instead = () => undefined,
  wiki: Partial<Parameters<typeof inventedMediaWiki>[0]> = {},
) {
  const answer = inventedMediaWiki({ articles: ARTICLES, ...wiki });
  return world((path) => instead(path) ?? answer(path));
}
const banned = () => wikiWorld((path) => (path === "/robots.txt" ? BANNED : undefined));

const lookedOf = (batch: SiteBatch | undefined) =>
  (batch as unknown as { mediaWiki: MediaWikiLooked }).mediaWiki;

/** What the server makes of the look and a choice. */
function runOf(looked: MediaWikiLooked, languages: string[] = [], nameSpaces = [0]): MediaWikiRun {
  if (looked.way === "pages") return looked;
  const { way, articles, language, home, interface: address } = looked;
  return { way, articles, language, home, interface: address, languages, nameSpaces };
}

describe("the look", () => {
  test("says what there is to choose from: name spaces, languages, licence", async () => {
    const w = await wikiWorld();
    const looked = await w.look(HOME);
    expect(looked).toMatchObject({ title: "Hauptseite", pages: 3, onlyQueries: false });
    expect(lookedOf(looked)).toEqual({
      ...{ way: "interface", interface: HOST + API, articles: `${HOST}/wiki/$1`, language: "de" },
      ...{ home: HOME, isWhole: true },
      licence: { name: "CC BY-SA 4.0", address: "https://licence.example.com/by-sa" },
      nameSpaces: [
        {
          ...{ id: 0, name: "", isContent: true, count: 3 },
          languages: [{ code: "en", count: 1 }],
        },
        { id: 12, name: "Hilfe", isContent: false, count: 1, languages: [] },
      ],
    });
  });

  test("where the interface is banned it says so, and not even its list is asked for", async () => {
    const w = await banned();
    expect(lookedOf(await w.look(HOME))).toEqual({
      ...{ way: "pages", articles: `${HOST}/wiki/$1`, language: "de", home: HOME },
    });
    expect(w.paths()).not.toContain(API);
  });

  test("a list too long for the look gives the least, not a wrong number", async () => {
    const many = Array.from({ length: 400 }, (_, at) => ({ id: at + 10, title: `A${at}` }));
    const w = await wikiWorld(undefined, { articles: [...ARTICLES, ...many], atOnce: 1 });
    const looked = await w.look(HOME);
    expect(looked).toMatchObject({ pages: null });
    expect(lookedOf(looked)).toMatchObject({ isWhole: false });
    expect(w.silence()).toBeLessThan(5);
  });
});

describe("over the interface", () => {
  const read = async (w: Awaited<ReturnType<typeof wikiWorld>>, more: object = {}) => {
    const looked = lookedOf(await w.look(HOME));
    w.batches.length = 0;
    return w.read({ start: HOME, mediaWiki: runOf(looked), ...more });
  };

  test("the list first and whole, then each article finished, with number and revision", async () => {
    const w = await wikiWorld();
    const batches = await read(w);
    const isListed = batches.findIndex((batch) => batch.isListed);
    // As it is in this run: the look may be an old one, or there was none.
    expect(batches.find(({ licence }) => licence !== undefined)?.licence).toEqual({
      ...{ name: "CC BY-SA 4.0", address: "https://licence.example.com/by-sa" },
    });
    expect(batches.findIndex(({ pages }) => pages.length > 0)).toBeGreaterThan(isListed);
    expect(batches.flatMap(({ articles = [] }) => articles).map(({ pageId }) => pageId)).toEqual([
      2, 1, 3,
    ]);
    const [order] = w.pagesRead();
    expect(order).toMatchObject({
      ...{ title: "Bestellung anlegen", reference: `${HOST}/wiki/Bestellung_anlegen` },
      ...{ pageId: 2, revision: "20" },
    });
    // The first heading of the article is not taken for its title.
    expect(order?.text).toMatch(/^# Vorher\n/);
    // No page of an article was fetched beside the first one.
    expect(new Set(w.paths().filter((path) => path.startsWith("/wiki/")))).toEqual(
      new Set(["/wiki/Hauptseite"]),
    );
  });

  test("links stay inside where the article is read, over a redirect and with a place, too; others lead to the original", async () => {
    const w = await wikiWorld();
    await read(w);
    const text = (title: string) => w.pagesRead().find((page) => page.title === title)?.text ?? "";
    const main = text("Hauptseite");
    const key = /\[Bestellung\]\((page:[0-9a-f]{32})\)/.exec(main)?.[1] as string;
    expect(main).toContain(`[Umleitung](${key})`);
    expect(main).toMatch(/\[Rechnung\]\(page:/);
    expect(main).toContain(`[Hilfe](${HOST}/wiki/Hilfe:Suche)`);
    expect(main).toContain(`[Eva](${HOST}/wiki/Benutzer:Eva)`);
    expect(main).toContain(`[English](${HOST}/wiki/Rechnung/en)`);
    expect(main).toContain("[Fremd](https://a.example/x)");
    expect(text("Bestellung anlegen")).toMatch(/\[Rechnung\]\(page:/);
  });

  test("name spaces and languages only as chosen", async () => {
    const w = await wikiWorld();
    const looked = lookedOf(await w.look(HOME));
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki: runOf(looked, ["en"], [0, 12]) });
    expect(
      w
        .pagesRead()
        .map(({ title }) => title)
        .sort(),
    ).toEqual([...["Bestellung anlegen", "Hauptseite", "Hilfe:Suche", "Rechnung", "Rechnung/en"]]);
  });

  test("a run that goes on does not tell the list again, and still knows where links lead", async () => {
    const w = await wikiWorld();
    const run = runOf(lookedOf(await w.look(HOME)));
    await w.read({ start: HOME, mediaWiki: run });
    for (const address of [HOME]) w.list.set(address, false);
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki: run, hasRead: true, hasList: true });
    expect(w.batches.every(({ articles, isListed }) => articles === undefined && !isListed)).toBe(
      true,
    );
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Hauptseite"]);
    expect(w.pagesRead()[0]?.text).toMatch(/\[Umleitung\]\(page:/);
  });

  test("a list that breaks off closes the run and is never said to be whole", async () => {
    let isBroken = false;
    const w = await wikiWorld(
      (path) => (isBroken && path.includes("gapcontinue=") ? { status: 500 } : undefined),
      { atOnce: 2 },
    );
    const run = runOf(lookedOf(await w.look(HOME)));
    isBroken = true;
    w.batches.length = 0;
    const batches = await w.read({ start: HOME, mediaWiki: run });
    expect(batches.at(-1)?.closed).toEqual({ closed: "unreachable" });
    expect(batches.some(({ isListed }) => isListed)).toBe(false);
  });

  test("an interface that is closed later ends the run with the reason, and not every article as forbidden", async () => {
    let robots = "";
    let denies = false;
    const w = await wikiWorld((path) => {
      if (path === "/robots.txt") return { body: robots };
      return denies && path.includes("action=parse")
        ? {
            headers: { "content-type": "application/json" },
            body: '{"error":{"code":"permissiondenied"}}',
          }
        : undefined;
    });
    const run = runOf(lookedOf(await w.look(HOME)));
    denies = true;
    w.batches.length = 0;
    expect((await w.read({ start: HOME, mediaWiki: run })).at(-1)?.closed).toEqual({
      closed: "bot-check",
    });
    expect(w.unread()).toEqual([]);
    robots = "User-agent: *\nDisallow: /w/";
    w.batches.length = 0;
    expect((await w.read({ start: HOME, mediaWiki: run, hasRead: true })).at(-1)?.closed).toEqual({
      closed: "robots",
    });
  });

  test("a wiki whose articles have only addresses with a question mark", async () => {
    const start = `${HOST}/wiki/`;
    const first = inventedMediaWiki({ articles: ARTICLES })("/wiki/Hauptseite");
    const answer = inventedMediaWiki({ articles: ARTICLES, articlePath: "/w/index.php?title=$1" });
    const both = await world((path) => (path === "/wiki/" ? first : answer(path)));
    const looked = lookedOf(await both.look(start));
    expect(looked).toMatchObject({ way: "interface", articles: `${HOST}/w/index.php?title=$1` });
    both.batches.length = 0;
    await both.read({ start, mediaWiki: runOf(looked) });
    expect(both.pagesRead().map(({ reference }) => reference)).toContain(
      `${HOST}/w/index.php?title=Rechnung`,
    );
  });
});

describe("page by page", () => {
  test("articles in the wiki's own language, by their own address; no talk, no user, no translation", async () => {
    const w = await banned();
    const run = runOf(lookedOf(await w.look(HOME)));
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki: run });
    // Asked for in two spellings; the server tells by the number that it is one article.
    expect(
      new Set(
        w
          .pagesRead()
          .map(
            ({ reference, pageId, revision }) =>
              `${reference.slice(HOST.length)} ${pageId} ${revision}`,
          ),
      ),
    ).toEqual(
      new Set([
        "/wiki/Hauptseite 1 10",
        "/wiki/Bestellung_anlegen 2 20",
        "/wiki/Hilfe:Suche 6 60",
        "/wiki/Rechnung 3 30",
      ]),
    );
    const asked = w.paths();
    for (const path of ["/wiki/Diskussion:Hauptseite", "/wiki/Benutzer:Eva", API])
      expect(asked).not.toContain(path);
    // One language below a title may be an article: its page says that it is a translation.
    expect(w.batches.flatMap(({ skipped = [] }) => skipped)).toEqual([`${HOST}/wiki/Rechnung/en`]);
    const left = w.batches.flatMap(({ unread }) => unread);
    expect(left).toEqual([{ listed: `${HOST}/wiki/Fehlt`, code: "not-found" }]);
  });

  test("what only its page shows to be none is done without a word", async () => {
    // A name space with a name nobody foresees, and a translation that is no subpage.
    const strange: InventedArticle[] = [
      {
        ...(ARTICLES[0] as InventedArticle),
        html: `<p>${LONG}</p>${link("Plausch:X")}${link("Bill_(English)")}`,
      },
      { id: 21, title: "Plausch:X", nameSpace: 101 },
      { id: 22, title: "Bill (English)", language: "en" },
    ];
    const w = await wikiWorld((path) => (path === "/robots.txt" ? BANNED : undefined), {
      articles: strange,
    });
    const run = runOf(lookedOf(await w.look(HOME)));
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki: run });
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Hauptseite"]);
    expect(w.unread()).toEqual([]);
    expect(w.batches.flatMap(({ skipped = [] }) => skipped)).toHaveLength(2);
    expect([...w.list.values()].every(Boolean)).toBe(true);
  });
});

test("both ways give the same articles the same address, number and revision", async () => {
  const pages = async (w: Awaited<ReturnType<typeof wikiWorld>>) => {
    const run = runOf(lookedOf(await w.look(HOME)), [], [0, 12]);
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki: run });
    const all = w.pagesRead().map(({ reference, pageId, revision, title, text }) => ({
      ...{ reference, pageId, revision, title },
      // Page by page the spelling of a link is that of the page; what is read says the same.
      text: text.replace(/\]\([^)]*\)/g, "]"),
    }));
    return [...new Map(all.map((one) => [one.reference, one])).values()].sort(
      (a, b) => (a.pageId ?? 0) - (b.pageId ?? 0),
    );
  };
  const [byInterface, byPages] = [await pages(await wikiWorld()), await pages(await banned())];
  expect(byInterface).toHaveLength(4);
  expect(byPages).toEqual(byInterface);
});

describe("what the review found (#662)", () => {
  const lookAt = async (w: Awaited<ReturnType<typeof wikiWorld>>, start = HOME) => {
    w.batches.length = 0;
    const looked = lookedOf(await w.look(start));
    w.batches.length = 0;
    return looked;
  };

  test("a redirect of the wiki leads around no rule: the target is banned by its own address", async () => {
    const secret: InventedArticle[] = [
      { ...(ARTICLES[0] as InventedArticle), html: `<p>${LONG}</p>${link("Kurz")}` },
      { id: 31, title: "Geheim" },
      { id: 32, title: "Kurz", redirect: "Geheim" },
    ];
    const w = await wikiWorld(
      (path) =>
        path === "/robots.txt"
          ? { body: "User-agent: *\nDisallow: /w/\nDisallow: /wiki/Geheim" }
          : undefined,
      { articles: secret },
    );
    await w.read({ start: HOME, mediaWiki: runOf(await lookAt(w)) });
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Hauptseite"]);
    expect(w.batches.flatMap(({ unread }) => unread)).toEqual([
      { listed: `${HOST}/wiki/Kurz`, code: "forbidden" },
    ]);
  });

  test("a reservation that came after the look ends a run over the interface, also one that goes on", async () => {
    let isReserved = false;
    const w = await wikiWorld((path) =>
      isReserved && path === "/wiki/Hauptseite"
        ? {
            headers: { "content-type": "text/html", "x-robots-tag": "noai" },
            body: `<main>${LONG}`,
          }
        : undefined,
    );
    const mediaWiki = runOf(await lookAt(w));
    isReserved = true;
    for (const more of [{}, { hasRead: true, hasList: true }]) {
      w.batches.length = 0;
      expect((await w.read({ start: HOME, mediaWiki, ...more })).at(-1)?.closed).toEqual({
        closed: "reserved",
      });
      expect(w.pagesRead()).toEqual([]);
    }
  });

  test("articles below index.php and one that is called like a program", async () => {
    const articlePath = "/index.php/$1";
    const page = (path: string) => `<a href="/index.php/${path}">${path}</a>`;
    const articles: InventedArticle[] = [
      {
        id: 1,
        title: "Hauptseite",
        html: `<p>${LONG}</p>${page("Hauptseite")}${page("Rechnung")}${page("Config.php")}`,
      },
      { id: 2, title: "Rechnung" },
      { id: 3, title: "Config.php" },
    ];
    const w = await wikiWorld((path) => (path === "/robots.txt" ? BANNED : undefined), {
      articles,
      articlePath,
    });
    const start = `${HOST}/index.php/Hauptseite`;
    expect(await w.look(start)).toMatchObject({ onlyQueries: false });
    const mediaWiki = runOf(lookedOf(w.batches[0]));
    w.batches.length = 0;
    await w.read({ start, mediaWiki });
    expect(w.pagesRead().map(({ title }) => title)).toEqual([
      "Hauptseite",
      "Rechnung",
      "Config.php",
    ]);
  });

  test("a name space with nothing but translations is there to be chosen", async () => {
    const articles: InventedArticle[] = [
      ...ARTICLES,
      { id: 41, title: "Handbuch:Buying", nameSpace: 100, language: "en" },
    ];
    const w = await wikiWorld(undefined, { articles });
    const looked = await lookAt(w);
    expect(looked).toMatchObject({
      nameSpaces: expect.arrayContaining([
        {
          id: 100,
          name: "Handbuch",
          isContent: true,
          count: 0,
          languages: [{ code: "en", count: 1 }],
        },
      ]),
    });
    await w.read({ start: HOME, mediaWiki: runOf(looked, ["en"], [100]) });
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Handbuch:Buying"]);
  });

  test("begins at a redirect or at another spelling, and still finds the wiki", async () => {
    const articles: InventedArticle[] = [
      {
        ...(ARTICLES[0] as InventedArticle),
        html: `<p>${LONG}</p>${link("Hauptseite")}${link("Rechnung")}`,
      },
      { id: 3, title: "Rechnung", revision: 30 },
      { id: 51, title: "Main Page", redirect: "Hauptseite" },
    ];
    const w = await wikiWorld(
      (path) => {
        if (path === "/robots.txt") return BANNED;
        return path === "/wiki/hauptseite"
          ? { status: 301, headers: { location: "/wiki/Hauptseite" } }
          : undefined;
      },
      { articles },
    );
    for (const start of [`${HOST}/wiki/Main_Page`, `${HOST}/wiki/hauptseite`]) {
      const looked = await lookAt(w, start);
      expect(looked).toMatchObject({ way: "pages", articles: `${HOST}/wiki/$1`, home: HOME });
      w.list.clear();
      await w.read({ start, mediaWiki: runOf(looked) });
      expect(new Set(w.pagesRead().map(({ title }) => title))).toEqual(
        new Set(["Hauptseite", "Rechnung"]),
      );
    }
  });

  test("odd words of a wiki end no look: a long licence, a private language", async () => {
    const long = await wikiWorld(undefined, { licence: { url: "", text: "Recht ".repeat(200) } });
    expect(await lookAt(long)).toMatchObject({
      licence: { name: expect.stringMatching(/^.{300}$/), address: null },
    });
    const odd = [{ ...(ARTICLES[0] as InventedArticle), language: "en-x-piglatin" }];
    const pages = await wikiWorld((path) => (path === "/robots.txt" ? BANNED : undefined), {
      articles: odd,
    });
    expect(await lookAt(pages)).toMatchObject({ way: "pages", language: null });
  });

  test("behind long pauses the look answers in time, with what it knows", async () => {
    const w = await wikiWorld((path) =>
      path === "/robots.txt" ? { body: "User-agent: *\nCrawl-delay: 120" } : undefined,
    );
    const looked = await w.look(HOME);
    expect(looked).toMatchObject({ pages: null, mediaWiki: { way: "interface", isWhole: false } });
    expect(w.silence()).toBeLessThan(9);
  });
});

test("a link is found by its address, whatever stands behind it, and only on this wiki", () => {
  const at = (address: string) => (address === `${HOST}/wiki/A` ? `${HOST}/wiki/B` : undefined);
  const html = `<a href="/wiki/A#x">1</a><a class="x" href="//wiki.example.com/wiki/A">2</a><a href="/wiki/C">3</a><a href="http://[">4</a><a href="https://evil.example/wiki/A">5</a>`;
  expect(linksIn(html, HOME, at)).toEqual({ [`${HOST}/wiki/A`]: `${HOST}/wiki/B` });
});
