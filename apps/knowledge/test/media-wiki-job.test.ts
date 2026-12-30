// Reading an invented MediaWiki (#662) in both ways, over its interface and page by page, and that both find the same pages at the same addresses.
import type { MediaWikiLooked, MediaWikiRun, SiteBatch } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import { linksIn } from "../src/jobs/media-wiki";
import { PageUnread } from "../src/web/site";
import {
  API,
  type InventedArticle,
  type InventedFile,
  inventedMediaWiki,
  shows,
} from "./invented-media-wiki";
import type { Answer } from "./invented-site";
import { HOST, readHere, world } from "./site-world";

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
  const about = { way, articles, language, home, interface: address };
  return { ...about, languages, nameSpaces, coveredBy: null };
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
      licence: { name: expect.stringMatching(/^.{290,300}$/), address: null },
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

describe("pictures over the interface", () => {
  const STORE = "bilder.example.com";
  const FREE = { LicenseShortName: "CC BY 4.0" };
  const picturesWorld = async (
    files: readonly InventedFile[],
    {
      instead,
      html = "",
      ...wiki
    }: { instead?: Instead; html?: string } & Partial<Parameters<typeof inventedMediaWiki>[0]> = {},
  ) => {
    const shown = files.map(({ name, store }) => `<p>${shows(name, store)}</p>`).join("");
    const article = {
      id: 1,
      title: "Hauptseite",
      html: `<p>${LONG}</p>${shown}${html}`,
      files: files.map(({ name }) => name),
    };
    const w = await wikiWorld(instead, { articles: [article], files, ...wiki });
    const looked = await w.look(HOME);
    w.batches.length = 0;
    return {
      ...{ w, looked },
      read: async (coversPictures = false, more: object = {}) => {
        const looks = lookedOf(looked);
        const coveredBy = coversPictures && looks.way === "interface" ? looks.licence : null;
        const run = { ...runOf(looks), coveredBy } as MediaWikiRun;
        await w.read({ start: HOME, mediaWiki: run, pictures: true, ...more });
        return w.pagesRead()[0];
      },
    };
  };

  test("each comes with its licence as a link to its page; not free and without one stay out, and are counted", async () => {
    const { w, read } = await picturesWorld([
      { name: "Maske_1.png", about: FREE },
      { name: "Logo.png", about: { LicenseShortName: "Logo", NonFree: "true" } },
      { name: "Ohne.png" },
      { name: "Fern.svg", about: { LicenseShortName: "CC0" }, store: STORE },
    ]);
    const page = await read();
    expect(page?.text).toContain(
      `![Maske](picture:${"1".repeat(64)})\\\n[CC BY 4.0](${HOST}/wiki/Datei:Maske_1.png)`,
    );
    expect(page?.text).toContain(`\\\n[CC0](https://${STORE}/wiki/Datei:Fern.svg)`);
    expect(page?.lost).toEqual([
      { code: "picture-not-free", count: 1 },
      { code: "picture-no-licence", count: 1 },
    ]);
    // Large enough to be read, and nothing was asked of those that stay out.
    expect(w.pictures.map(String)).toEqual(["Maske_1.png", "Fern.svg"]);
    expect(w.paths().filter((path) => path.startsWith("/images/"))).toHaveLength(2);
  });

  test("the licence of the wiki covers those that name none, when somebody has said so; never one that is not free", async () => {
    const files = [{ name: "Ohne.png" }, { name: "Logo.png", about: { NonFree: "1" } }];
    const { read } = await picturesWorld(files, {
      html: '<img src="https://bilder.example.com/fremd.png">',
    });
    const page = await read(true);
    expect(page?.text).toContain(`\\\n[CC BY-SA 4.0](${HOST}/wiki/Datei:Ohne.png)`);
    // A picture that is no file of this wiki is covered by nothing.
    expect(page?.lost).toEqual([
      { code: "picture-not-free", count: 1 },
      { code: "picture-no-licence", count: 1 },
    ]);
    const without = await picturesWorld(files, { licence: { url: "", text: "" } });
    expect((await without.read(true))?.text).not.toContain("picture:");
    // Since then the wiki has changed its licence, and nobody has said anything of the new one.
    const mediaWiki = {
      ...runOf(lookedOf(without.looked)),
      coveredBy: { name: "CC0", address: null },
    };
    const changed = await picturesWorld(files, { licence: { url: "", text: "Alle Rechte" } });
    const later = await changed.read(false, { mediaWiki });
    expect(later?.text).not.toContain("picture:");
  });

  test("nobody wants them: nothing is asked for", async () => {
    const { w, read } = await picturesWorld([{ name: "Maske_1.png", about: FREE }]);
    const page = await read(false, { pictures: false });
    expect(page?.text).not.toContain("picture:");
    expect(w.paths().filter((path) => path.startsWith("/images/"))).toEqual([]);
  });

  test("one file shown twice is one picture, and more files than come at once are all found", async () => {
    const files = ["A.png", "B.png", "C.png"].map((name) => ({ name, about: FREE }));
    const { w, read } = await picturesWorld(files, {
      atOnce: 1,
      html: '<p><img src="/images/a/ab/A.png"></p>',
    });
    const page = await read();
    expect(page?.text.match(/picture:/g)).toHaveLength(4);
    expect(w.pictures.map(String)).toEqual(["A.png", "B.png", "C.png"]);
  });

  test("an interface that lies about where a picture is leads nowhere: not to a strange host, nor to what is forbidden", async () => {
    const lies = [
      "https://evil.example/a.png",
      "https://127.0.0.1/a.png",
      `${HOST}/geheim/a.png`,
      "http://wiki.example.com/a.png",
    ];
    const { w, read } = await picturesWorld(
      lies.map((liesAt, at) => ({ name: `L${at}.png`, about: FREE, liesAt })),
      {
        instead: (path) =>
          path === "/robots.txt" ? { body: "User-agent: *\nDisallow: /geheim/" } : undefined,
      },
    );
    const page = await read();
    expect(page?.text).not.toContain("picture:");
    expect(page?.lost).toEqual([{ code: "picture-missing", count: 4 }]);
    expect(w.pictures).toEqual([]);
    expect(w.paths().filter((path) => path.includes("a.png"))).toEqual([]);
  });

  test("when the interface says nothing about pictures the articles still come, and it is not asked for ever", async () => {
    const articles = Array.from({ length: 8 }, (_, at) => ({
      ...{ id: at + 1, title: at === 0 ? "Hauptseite" : `Seite ${at}`, files: ["A.png"] },
      html: `<p>${LONG}</p>${shows("A.png")}`,
    }));
    const w = await wikiWorld(
      (path) => (path.includes("generator=images") ? { status: 500 } : undefined),
      { articles, files: [{ name: "A.png", about: FREE }] },
    );
    const mediaWiki = runOf(lookedOf(await w.look(HOME)));
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki, pictures: true });
    expect(w.pagesRead()).toHaveLength(8);
    expect(w.pagesRead().every(({ lost }) => lost[0]?.code === "picture-missing")).toBe(true);
    const asked = w.paths().filter((path) => path === API).length;
    // The look at the wiki and its four name spaces; the reading of one; the eight articles; and three times the pictures.
    expect(asked).toBe(5 + 2 + 8 + 3);
  });

  test("a file shown twice that stays out counts once; a page of a manual is not taken for another", async () => {
    const page = (at: number) =>
      `<p><img src="/images/thumb/a/ab/Handbuch.pdf/page${at}-300px-Handbuch.pdf.jpg" width="300" height="400"></p>`;
    const { w, read } = await picturesWorld(
      [
        { name: "Logo.png", about: { NonFree: "1" } },
        { name: "Handbuch.pdf", about: FREE },
      ],
      { html: `<p><img src="/images/thumb/a/ab/Logo.png/150px-Logo.png"></p>${page(3)}${page(7)}` },
    );
    const one = await read();
    expect(one?.lost).toEqual([
      { code: "picture-not-free", count: 1 },
      { code: "picture-missing", count: 2 },
    ]);
    expect(w.pictures.map(String)).toEqual(["Handbuch.pdf"]);
  });

  test("a small sign stays small", async () => {
    const sign =
      '<img src="/images/thumb/a/ab/Haken.svg/20px-Haken.svg.png" width="20" height="20">';
    const about = { ...FREE };
    const articles = [
      {
        id: 1,
        title: "Hauptseite",
        html: `<p>${LONG}</p><p>Ist ${sign} da?</p>`,
        files: ["Haken.svg"],
      },
    ];
    const { w, read } = await picturesWorld([], {
      articles,
      files: [{ name: "Haken.svg", about }],
    });
    expect((await read())?.text).toMatch(/Ist !\[\]\(picture:1+\) \[CC BY 4\.0\]\(\S+\) da\?/);
    expect(w.paths().filter((path) => path.startsWith("/images/"))).toEqual([
      "/images/thumb/a/ab/Haken.svg/20px-Haken.svg.png",
    ]);
  });

  test("with the longest pauses and many files the server still hears of it in time", async () => {
    const names = Array.from({ length: 10 }, (_, at) => `F${at}.png`);
    const { w, read } = await picturesWorld(
      names.map((name) => ({ name, about: { NonFree: "1" } })),
      {
        atOnce: 1,
        instead: (path) =>
          path === "/robots.txt" ? { body: "User-agent: *\nCrawl-delay: 120" } : undefined,
      },
    );
    expect((await read())?.lost).toEqual([{ code: "picture-not-free", count: 10 }]);
    expect(w.silence()).toBeLessThan(7);
  });

  test("an article that gets too long with its licences comes without its pictures", async () => {
    // How much is too much is a matter of the reader (`html.test.ts`). Here it says so of the second reading, the one with the pictures.
    const answer = inventedMediaWiki({
      articles: [
        { id: 1, title: "Hauptseite", html: `<p>${LONG}</p>${shows("A.png")}`, files: ["A.png"] },
      ],
      files: [{ name: "A.png", about: FREE }],
    });
    const w = await world(answer, {
      read: async (html, about, signal) => {
        if (Object.keys(about.pictures).length > 0) throw new PageUnread("too-large");
        return readHere(html, about, signal);
      },
    });
    const mediaWiki = runOf(lookedOf(await w.look(HOME)));
    w.batches.length = 0;
    await w.read({ start: HOME, mediaWiki, pictures: true });
    const [page] = w.pagesRead();
    expect(page?.text).toContain("Eine Bestellung");
    expect(page?.text).not.toContain("picture:");
    expect(page?.lost).toEqual([{ code: "picture-missing", count: 1 }]);
  });

  test("the look names the hosts of pictures that nobody has allowed", async () => {
    const files = [{ name: "A.png", about: FREE, store: "upload.example.org" }];
    const { looked } = await picturesWorld(files);
    expect(looked).toMatchObject({ pictureHosts: ["upload.example.org"] });
    const { looked: allowed } = await picturesWorld([{ name: "A.png", store: STORE }]);
    expect(allowed).toMatchObject({ pictureHosts: [] });
  });
});

describe("the licences of pictures that are there already (#822)", () => {
  const FREE = { LicenseShortName: "CC BY 4.0" };
  const NAMES = ["A.png", "B_&_C_(2).png", "D.png"];
  const articleOf = (at: number, files: readonly string[]) => ({
    ...{ id: at + 1, title: at === 0 ? "Hauptseite" : `Seite ${at}`, files },
    html: `<p>${LONG}</p>${files.map((name) => `<p>${shows(encodeURIComponent(name))}</p>`).join("")}`,
  });
  const ARTICLES_NOW = NAMES.map((name, at) => articleOf(at, [name]));
  type Wiki = Partial<Parameters<typeof inventedMediaWiki>[0]>;

  /** Reads the wiki, then once more as an update does, when its articles are the same and `later` holds. */
  const update = async (
    before: Wiki,
    later: Wiki,
    instead?: Instead,
    coversPictures = false,
    refused: (batch: SiteBatch) => boolean = () => false,
    changed: readonly string[] = [],
  ) => {
    const covered = (looked: MediaWikiLooked): MediaWikiRun => ({
      ...(runOf(looked) as Extract<MediaWikiRun, { way: "interface" }>),
      coveredBy: coversPictures && looked.way === "interface" ? looked.licence : null,
    });
    const first = await wikiWorld(undefined, { articles: ARTICLES_NOW, ...before });
    const mediaWiki = covered(lookedOf(await first.look(HOME)));
    first.batches.length = 0;
    await first.read({ start: HOME, mediaWiki, pictures: true });
    const w = await wikiWorld(instead, { articles: ARTICLES_NOW, ...before, ...later });
    for (const { reference, text } of first.pagesRead()) w.inUse.set(reference, text);
    w.refuseWhen(refused);
    for (const title of changed) w.changed.add(`${HOST}/wiki/${title}`);
    await w.read({ start: HOME, mediaWiki, pictures: true });
    return {
      ...{ w, first },
      stays: w.batches.flatMap(({ stays = [] }) => stays).length,
      asked: (what: string) => w.asked.map(({ url }) => url).filter((url) => url.includes(what)),
    };
  };
  const files = (about: (name: string) => InventedFile["about"]) =>
    NAMES.map((name) => ({ name, about: about(name) }) as InventedFile);

  test("are asked for with one question for all, and no article is read when they are the same", async () => {
    const { stays, asked, w } = await update({ files: files(() => FREE) }, {});
    expect(stays).toBe(3);
    expect(w.pagesRead()).toEqual([]);
    expect(asked("titles=")).toHaveLength(1);
    expect(asked("action=parse")).toEqual([]);
    expect(w.pictures).toEqual([]);
  });

  test("one that has changed is shown; only its article is read again", async () => {
    const { stays, w } = await update(
      { files: files(() => FREE) },
      { files: files((name) => (name === "D.png" ? { LicenseShortName: "CC BY-SA 4.0" } : FREE)) },
    );
    expect(stays).toBe(2);
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Seite 2"]);
    expect(w.pagesRead()[0]?.text).toContain("[CC BY-SA 4.0]");
  });

  test("a picture that is not free any more goes, and the server hears which", async () => {
    const { w } = await update(
      { files: files(() => FREE) },
      { files: files((name) => (name === "A.png" ? { ...FREE, NonFree: "true" } : FREE)) },
    );
    const [batch] = w.batches.filter(({ pages }) => pages.length > 0);
    expect(batch?.pages).toHaveLength(1);
    expect(batch?.pages[0]).toMatchObject({
      barred: [`${HOST}/wiki/Datei:A.png`],
      page: { title: "Hauptseite", lost: [{ code: "picture-not-free", count: 1 }] },
    });
    expect(batch?.pages[0]?.page.text).not.toContain("picture:");
  });

  test("one whose file the wiki has deleted is read again as well", async () => {
    const { stays, w } = await update(
      { files: files(() => FREE) },
      { files: files(() => FREE).slice(1) },
    );
    expect(stays).toBe(2);
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Hauptseite"]);
  });

  test("a licence of the wiki that covers them counts as long as it is the same", async () => {
    const wiki = { files: files(() => undefined) };
    expect((await update(wiki, {}, undefined, true)).stays).toBe(3);
    const other = await update(
      wiki,
      { licence: { url: "", text: "Alle Rechte" } },
      undefined,
      true,
    );
    expect(other.stays).toBe(0);
    expect(other.w.pagesRead().every(({ text }) => !text.includes("picture:"))).toBe(true);
  });

  test("words with signs of Markdown in them are the same licence, too", async () => {
    const odd = "CC_BY* [4.0] <F&E> `x` \\ #1 | ~z~ &amp;amp; © GFDL";
    const { stays } = await update({ files: files(() => ({ LicenseShortName: odd })) }, {});
    expect(stays).toBe(3);
  });

  test("when the interface does not say it, they stay as they are, and nobody asks for ever", async () => {
    const { stays, asked, w } = await update({ files: files(() => FREE) }, {}, (path) =>
      path.includes("titles=") ? { status: 500 } : undefined,
    );
    expect(stays).toBe(3);
    expect(w.pagesRead()).toEqual([]);
    expect(asked("titles=")).toHaveLength(1);
  });

  describe("a passing hiccup takes nothing from an article that is read again only for a licence", () => {
    const both = [articleOf(0, ["A.png", "D.png"]), articleOf(1, ["D.png"])];
    const now = (a: InventedFile["about"]) => ({
      articles: both,
      files: [
        { name: "A.png", about: a },
        { name: "D.png", about: FREE },
      ],
    });
    const before = now(FREE);
    const other = now({ LicenseShortName: "CC0" });
    const isAway = (what: string) => (path: string) =>
      path.includes(what) ? { status: 500 } : undefined;

    test.each([
      ["a picture that may stay does not come", isAway("/D.png/")],
      ["the pictures of the article cannot be asked for", isAway("generator=images")],
      ["the article itself does not come", isAway("action=parse")],
    ])("%s: the text in use stays, and the next update asks again", async (_, instead) => {
      const { stays, w } = await update(before, other, instead);
      expect(w.pagesRead()).toEqual([]);
      expect(w.batches.flatMap(({ unread }) => unread)).toEqual([]);
      expect(stays).toBe(2);
    });

    test.each([
      ["a picture that may stay does not come", isAway("/D.png/")],
      ["the pictures of the article cannot be asked for", isAway("generator=images")],
      ["the article itself does not come", isAway("action=parse")],
    ])(
      "%s: what is not free any more goes all the same, and nothing else (#902)",
      async (_, instead) => {
        const { stays, w } = await update(before, now({ NonFree: "1" }), instead);
        expect(stays).toBe(1);
        expect(w.pagesRead()).toEqual([]);
        expect(w.batches.flatMap(({ without }) => without ?? [])).toEqual([
          {
            listed: `${HOST}/wiki/Hauptseite`,
            files: [{ address: `${HOST}/wiki/Datei:A.png`, code: "picture-not-free" }],
          },
        ]);
      },
    );

    test("one without a licence goes with its reason; one the wiki has deleted stays until the article says more", async () => {
      const none = await update(before, now({}), isAway("action=parse"));
      expect(none.w.batches.flatMap(({ without }) => without?.files ?? [])).toEqual([
        { address: `${HOST}/wiki/Datei:A.png`, code: "picture-no-licence" },
      ]);
      const deleted = { articles: both, files: [{ name: "D.png", about: FREE }] };
      const gone = await update(before, deleted, isAway("action=parse"));
      expect(gone.stays).toBe(2);
      expect(gone.w.batches.every(({ without }) => without === undefined)).toBe(true);
    });

    /** The pictures the server is told to take out, by their names, each with the reason. */
    const outs = (w: Awaited<ReturnType<typeof update>>["w"]) =>
      w.batches.flatMap(({ without }) =>
        (without?.files ?? []).map(({ address, code }) => [address.split(":").at(-1), code]),
      );
    const alone = [articleOf(0, ["A.png"])];
    const wiki = (...all: [string, InventedFile["about"]][]) => ({
      files: all.map(([name, about]) => ({ name, about })),
    });

    test("the only picture of an article is named as well when nobody could ask for its pictures", async () => {
      const { w } = await update(
        { articles: alone, ...wiki(["A.png", FREE]) },
        wiki(["A.png", { NonFree: "1" }]),
        isAway("generator=images"),
      );
      expect(w.pagesRead()).toEqual([]);
      expect(outs(w)).toEqual([["A.png", "picture-not-free"]]);
    });

    test("one the wiki has deleted goes once the article was read, whatever became of the others", async () => {
      const { w } = await update(before, wiki(["D.png", FREE]), isAway("/D.png/"));
      expect(outs(w)).toEqual([["A.png", "picture-no-licence"]]);
    });

    test("one that has a new name stays until it came under that, and is never lost", async () => {
      const free = wiki(["A.png", FREE], ["D.png", FREE]);
      const later = {
        articles: [articleOf(0, ["Neu.png", "D.png"])],
        ...wiki(["Neu.png", FREE], ["D.png", FREE]),
      };
      const old = { articles: [articleOf(0, ["A.png", "D.png"])], ...free };
      const failed = await update(old, later, isAway("/Neu.png/"));
      expect(failed.stays).toBe(1);
      expect(outs(failed.w)).toEqual([]);
      const { w } = await update(old, later);
      expect(w.pagesRead()[0]?.text).toContain("Datei:Neu.png");
      const unasked = await update(old, later, isAway("generator=images"));
      expect(unasked.stays).toBe(1);
    });

    test("what only the question for the article calls not free goes, too", async () => {
      // The question for all of them is not answered for D, and says another licence of A.
      const long = Array.from({ length: 60 }, (_, at) => `${"Prüfmaß_".repeat(12)}${at}.png`);
      const names = ["A.png", ...long, "D.png"];
      const all = (a: InventedFile["about"], d: InventedFile["about"]) =>
        wiki(
          ...names.map(
            (name) =>
              [name, name === "A.png" ? a : name === "D.png" ? d : FREE] as [
                string,
                InventedFile["about"],
              ],
          ),
        );
      const articles = [articleOf(0, names)];
      const { w } = await update(
        { articles, ...all(FREE, FREE) },
        all({ LicenseShortName: "CC0" }, { NonFree: "1" }),
        (path) =>
          (path.includes("titles=") && path.includes("D.png")) || path.includes("/A.png/")
            ? { status: 500 }
            : undefined,
      );
      expect(outs(w)).toEqual([["D.png", "picture-not-free"]]);
    });

    test("when the server does not take that, the article counts as not read and the run goes on", async () => {
      const { w } = await update(
        before,
        now({ NonFree: "1" }),
        isAway("action=parse"),
        false,
        (one) => one.without !== undefined,
      );
      expect(w.batches.flatMap(({ unread }) => unread)).toEqual([
        { listed: `${HOST}/wiki/Hauptseite`, code: "unreadable" },
      ]);
    });
  });

  describe("an article that has changed and cannot be read (#911)", () => {
    const free = { files: files(() => FREE) };
    const barred = {
      files: files((name) => (name === "D.png" ? FREE : { ...FREE, NonFree: "1" })),
    };
    const isAway = (path: string) => /action=parse.*pageid=[12]\b/.test(path);
    /** All three have changed; the first two fail as `instead` says. */
    const changed = async (instead: Instead, later: Wiki = barred) => {
      const all = ["Hauptseite", "Seite_1", "Seite_2"];
      const { asked, w } = await update(free, later, instead, false, undefined, all);
      return {
        asked: asked("titles=").length,
        without: w.batches.flatMap(({ without }) => without ?? []),
        unread: w.batches.flatMap(({ unread }) => unread),
        read: w.pagesRead().map(({ title }) => title),
        closed: w.batches.at(-1)?.closed,
      };
    };
    const [one, two] = ["Hauptseite", "Seite_1"].map((title) => `${HOST}/wiki/${title}`);

    test("keeps its old text without what is not free any more, asked for all of them with one question", async () => {
      const files = [{ code: "picture-not-free" }];
      expect(await changed((path) => (isAway(path) ? { status: 500 } : undefined))).toMatchObject({
        ...{ asked: 1, unread: [], read: ["Seite 2"], closed: undefined },
        without: [
          { listed: one, unread: "unreadable", files },
          { listed: two, unread: "unreadable", files },
        ],
      });
    });

    test("stays whole when all is free, and when the wiki does not say it", async () => {
      const unread = [{ listed: one }, { listed: two }];
      const free = { files: files(() => FREE) };
      expect(
        await changed((path) => (isAway(path) ? { status: 500 } : undefined), free),
      ).toMatchObject({ asked: 1, without: [], unread });
      expect(
        await changed((path) =>
          isAway(path) || path.includes("titles=") ? { status: 500 } : undefined,
        ),
      ).toMatchObject({ asked: 1, without: [], unread, closed: undefined });
    });

    test("ends no update as the last ones of a list, when their pictures cannot be asked for either", async () => {
      const answer = await changed((path) =>
        /action=parse.*pageid=[23]\b/.test(path) || path.includes("titles=")
          ? { status: 500 }
          : undefined,
      );
      expect(answer).toMatchObject({ without: [], unread: { length: 2 }, closed: undefined });
    });

    test("many of them in a row with the longest pauses: the server still hears of it in time", async () => {
      const names = Array.from({ length: 12 }, (_, at) => `F${at}.png`);
      const all = {
        articles: names.map((name, at) => articleOf(at, [name])),
        files: names.map((name) => ({ name, about: FREE })),
      };
      // The site answers, so nothing is tried again; but no answer is an article.
      const { w } = await update(
        all,
        {},
        (path) =>
          path === "/robots.txt"
            ? { body: "User-agent: *\nCrawl-delay: 120" }
            : /action=parse.*pageid=/.test(path)
              ? {
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ parse: { title: "X", pageid: 999, text: "" } }),
                }
              : undefined,
        false,
        undefined,
        all.articles.map(({ title }) => title.replaceAll(" ", "_")),
      );
      expect(w.batches.flatMap(({ unread }) => unread)).toHaveLength(12);
      expect(w.silence()).toBeLessThan(7);
    });

    test("is not asked about when it was read, or when the wiki does not have it any more", async () => {
      expect(await changed(() => undefined)).toMatchObject({
        asked: 0,
        unread: [],
        read: { length: 3 },
      });
      const gone = await changed((path) =>
        isAway(path)
          ? {
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ error: { code: "nosuchpageid", info: "…" } }),
            }
          : undefined,
      );
      expect(gone).toMatchObject({
        ...{ asked: 0, without: [] },
        unread: [{ code: "not-found" }, { code: "not-found" }],
      });
    });
  });

  test("an article that lacks a picture only for today says so, and no other one (#924)", async () => {
    const articles = [articleOf(0, ["A.png"]), articleOf(1, ["D.png"])];
    const says = async (instead: Instead, about: InventedFile["about"] = FREE) => {
      const files = [
        { name: "A.png", about },
        { name: "D.png", about: FREE },
      ];
      const w = await wikiWorld(instead, { articles, files });
      const mediaWiki = runOf(lookedOf(await w.look(HOME)));
      w.batches.length = 0;
      await w.read({ start: HOME, mediaWiki, pictures: true });
      return w.batches.flatMap(({ pages }) => pages.map(({ isOpen = false }) => isOpen));
    };
    const fails = (what: RegExp, status: number) => (path: string) =>
      what.test(path) ? { status } : undefined;
    expect(await says(() => undefined)).toEqual([false, false]);
    // Nobody could ask for its pictures; the server of the picture has a bad day.
    expect(
      await says(fails(/generator=images.*pageids=1\b|pageids=1\b.*generator=images/, 500)),
    ).toEqual([true, false]);
    expect(await says(fails(/\/A\.png\//, 503))).toEqual([true, false]);
    // These say something about the picture, and tomorrow the same.
    expect(await says(fails(/\/A\.png\//, 404))).toEqual([false, false]);
    expect(await says(() => undefined, { NonFree: "1" })).toEqual([false, false]);
  });

  test("one that is read once more for the pictures it lacks loses none of those it has (#924)", async () => {
    const articles = [articleOf(0, ["A.png", "D.png"])];
    const all = [
      { name: "A.png", about: FREE },
      { name: "D.png", about: FREE },
    ];
    const again = async (instead?: Instead, files: readonly InventedFile[] = all) => {
      const first = await wikiWorld(
        (path) => (path.includes("/D.png/") ? { status: 503 } : undefined),
        { articles, files: all },
      );
      const mediaWiki = runOf(lookedOf(await first.look(HOME)));
      first.batches.length = 0;
      await first.read({ start: HOME, mediaWiki, pictures: true });
      const w = await wikiWorld(instead, { articles, files });
      for (const { reference, text } of first.pagesRead()) w.inUse.set(reference, text);
      w.open.add(HOME);
      await w.read({ start: HOME, mediaWiki, pictures: true });
      const names = (text = "") => [...text.matchAll(/Datei:(\w\.png)/g)].map(([, name]) => name);
      return {
        shows: w.pagesRead().map(({ text }) => names(text)),
        stays: w.batches.flatMap(({ stays = [] }) => stays),
        without: w.batches.flatMap(({ without }) => without ?? []),
        unread: w.batches.flatMap(({ unread }) => unread),
      };
    };
    const nothing = { shows: [], stays: [], without: [], unread: [] };
    const fails = (what: string) => (path: string) =>
      path.includes(what) ? { status: 500 } : undefined;
    // It is read although no licence has changed, and now the other one is there.
    expect(await again()).toEqual({ ...nothing, shows: [["A.png", "D.png"]] });
    // Its host is away again: the article is what it was.
    expect(await again(fails("/D.png/"))).toEqual({ ...nothing, shows: [["A.png"]] });
    // Today it would be the other one, or both.
    expect(await again(fails("/A.png/"))).toEqual({ ...nothing, stays: [HOME] });
    expect(await again(fails("generator=images"))).toEqual({ ...nothing, stays: [HOME] });
    // Not read at all it is tried again, and a licence counts all the same.
    expect(await again(fails("action=parse"))).toMatchObject({
      ...nothing,
      unread: [{ listed: HOME }],
    });
    const barred = [
      { name: "A.png", about: { NonFree: "1" } },
      { name: "D.png", about: FREE },
    ];
    expect(await again(fails("action=parse"), barred)).toMatchObject({
      ...nothing,
      without: [{ listed: HOME, unread: "unreadable", files: [{ code: "picture-not-free" }] }],
    });
  });

  test("a wiki that never answers the question ends no update: twice, and nobody asks any more", async () => {
    const articles = Array.from({ length: 180 }, (_, at) => articleOf(at, [`F${at}.png`]));
    const all = {
      articles,
      files: articles.map((_, at) => ({ name: `F${at}.png`, about: FREE })),
    };
    const { stays, asked, w } = await update(all, {}, (path) =>
      path.includes("titles=") ? { status: 403 } : undefined,
    );
    expect(w.batches.at(-1)?.closed).toBeUndefined();
    expect(stays).toBe(180);
    expect(asked("titles=")).toHaveLength(2);
  });

  test("when no file of a store on another host is there, it is the store that is away", async () => {
    const store = "bilder.example.com";
    const files = ["A.png", "D.png"].map((name) => ({ name, about: FREE, store }));
    const articles = files.map(({ name }, at) => ({
      ...articleOf(at, [name]),
      html: `<p>${LONG}</p><p>${shows(name, store)}</p>`,
    }));
    expect((await update({ articles, files }, { files: [] })).stays).toBe(2);
    // One of them is there: then the other one was deleted.
    expect((await update({ articles, files }, { files: files.slice(1) })).stays).toBe(1);
  });

  test("names with brackets fit into one address, too", async () => {
    const names = Array.from({ length: 47 }, (_, at) => `Halter_(links)_(${at}).png`);
    const all = {
      articles: [articleOf(0, names)],
      files: names.map((name) => ({ name, about: FREE })),
    };
    const { asked } = await update(all, {});
    expect(asked("titles=").length).toBeGreaterThan(1);
    expect(Math.max(...asked("titles=").map((path) => path.length))).toBeLessThan(2000);
  });

  test("many files with long names go in several questions, none too long for a server", async () => {
    const names = Array.from({ length: 120 }, (_, at) => `${"Prüfmaß_".repeat(12)}${at}.png`);
    const articles = [articleOf(0, names.slice(0, 60)), articleOf(1, names.slice(60))];
    const all = { articles, files: names.map((name) => ({ name, about: FREE })) };
    const { stays, asked } = await update(all, {});
    expect(stays).toBe(2);
    expect(asked("titles=").length).toBeGreaterThan(2);
    expect(Math.max(...asked("titles=").map((path) => path.length))).toBeLessThan(2000);
  });

  test("with the longest pauses the server still hears of it in time", async () => {
    const names = Array.from({ length: 400 }, (_, at) => `F${at}.png`);
    const all = {
      articles: [articleOf(0, names.slice(0, 200)), articleOf(1, names.slice(200))],
      files: names.map((name) => ({ name, about: FREE })),
    };
    const { w } = await update(all, {}, (path) =>
      path === "/robots.txt" ? { body: "User-agent: *\nCrawl-delay: 120" } : undefined,
    );
    expect(w.silence()).toBeLessThan(7);
  });
});

describe("what the wiki says last of a picture counts, in every pair of its two answers (#945)", () => {
  const OLD = 7;
  const NAMES = ["A.png", "D.png"] as const;
  const file = (name: string) => `${HOST}/wiki/Datei:${name}`;
  const text = `${LONG}\n\n${NAMES.map((name, at) => `![Maske](picture:${String(at + 1).repeat(64)})\\\n[CC BY 4.0](${file(name)})`).join("\n\n")}\n`;
  const SAYS = {
    free: { LicenseShortName: "CC BY 4.0" },
    other: { LicenseShortName: "CC0" },
    barred: { LicenseShortName: "CC BY 4.0", NonFree: "1" },
    none: {},
    gone: null,
  } as const;
  type Says = keyof typeof SAYS;
  const wikiThatSays = (a: Says, order: readonly string[]) =>
    inventedMediaWiki({
      atOnce: 1,
      articles: [
        {
          ...{ id: 1, title: "Hauptseite", revision: OLD, files: order },
          html: `<p>${LONG}</p>${NAMES.map((name) => `<p>${shows(name)}</p>`).join("")}`,
        },
      ],
      files: NAMES.flatMap((name) => {
        const about = name === "A.png" ? SAYS[a] : SAYS.free;
        return about === null ? [] : [{ name, about }];
      }),
    });

  interface Pair {
    /** What the question for the pictures of all articles says of A; of D always that it is free. */
    readonly first: Says | "silent";
    /** What the one for this article says of A, how much of it comes, and in which order. */
    readonly second: Says;
    readonly comes: "whole" | "up to A" | "up to D" | "nothing";
    readonly article: "read" | "not read";
    readonly kind: "same" | "open" | "changed";
    /** The file of D cannot be had today. */
    readonly lacksD: boolean;
  }
  const FAILS = { status: 500 };

  /** The pictures that stay with the article, whether A is named as one that had to go, and how the article was told. */
  const after = async (pair: Pair) => {
    const { first, second, comes, article, kind, lacksD } = pair;
    const order = comes === "up to D" ? ["D.png", "A.png"] : NAMES;
    const forAll = wikiThatSays(first === "silent" ? "free" : first, order);
    const forOne = wikiThatSays(second, order);
    const w = await world((path) => {
      if (path.includes("titles=")) return first === "silent" ? FAILS : forAll(path);
      if (path.includes("action=parse") && article === "not read") return FAILS;
      if (path.includes("generator=images")) {
        const isLater = path.includes("gimcontinue=");
        if (comes === "nothing" || (comes !== "whole" && isLater)) return FAILS;
      }
      if (lacksD && path.includes("/D.png/")) return FAILS;
      return forOne(path);
    });
    w.inUse.set(HOME, text);
    if (kind === "open") w.open.add(HOME);
    if (kind === "changed") w.changed.add(HOME);
    await w.read({ start: HOME, mediaWiki: RUN, pictures: true });
    const [page] = w.batches.flatMap(({ pages }) => pages);
    const [without] = w.batches.flatMap((batch) => batch.without ?? []);
    const out = without?.files.map(({ address }) => address) ?? [];
    return {
      stay:
        page === undefined
          ? NAMES.filter((name) => !out.includes(file(name)))
          : NAMES.filter((name) => page.page.text.includes(file(name))),
      isNamed: [...out, ...(page?.barred ?? [])].includes(file("A.png")),
      asked: w.asked.filter(({ url }) => url.includes("titles=")).length,
      isRead: page !== undefined,
    };
  };
  const RUN: MediaWikiRun = {
    ...{ way: "interface", interface: `${HOST}${API}`, articles: `${HOST}/wiki/$1` },
    ...{ language: "de", home: HOME, nameSpaces: [0], languages: [], coveredBy: null },
  };

  /** What has to become of A, in words that know nothing of the program. */
  const expected = ({ first, second, comes, article, kind }: Pair) => {
    // It is not read again when nothing speaks for that.
    const isRead = article === "read" && (kind !== "same" || !["free", "silent"].includes(first));
    // The second answer came as far as A.
    const later = isRead && (comes === "whole" || comes === "up to A") ? second : "silent";
    // What was said last of this very picture counts. An answer that did not come as far says nothing of it, and one that has all others but not this one neither.
    const last = later === "silent" || later === "gone" ? first : later;
    if (last === "barred" || last === "none") return "denied";
    // Deleted, or under another name by now: only the whole answer for an article that was read tells.
    const isDeleted = first === "gone" && later === "gone" && comes === "whole";
    return isDeleted ? "deleted" : "stays";
  };

  const FIRST = ["free", "other", "barred", "none", "gone", "silent"] as const;
  const SECOND = ["free", "barred", "none", "gone"] as const;
  const pairs = (kind: Pair["kind"], first: Pair["first"]): Pair[] => [
    ...SECOND.flatMap((second) =>
      (["whole", "up to A", "up to D", "nothing"] as const)
        // What does not come is the same whatever it would have been.
        .filter((comes) => comes === "whole" || comes === "up to A" || second === "free")
        .map((comes) => ({ kind, first, second, comes, article: "read", lacksD: false }) as const),
    ),
    ...(["whole", "up to A"] as const).map(
      (comes) => ({ kind, first, second: "barred", comes, article: "read", lacksD: true }) as const,
    ),
    { kind, first, second: "free", comes: "whole", article: "not read", lacksD: false },
  ];

  test.each(
    (["same", "open"] as const).flatMap((kind) => FIRST.map((first) => [kind, first] as const)),
  )("%s article, the first answer says %s", async (kind, first) => {
    for (const pair of pairs(kind, first)) {
      const { stay, isNamed } = await after(pair);
      const what = expected(pair);
      const left = what === "stays" ? ["A.png", "D.png"] : ["D.png"];
      expect({ pair, stay }).toEqual({ pair, stay: left });
      if (what === "denied") expect({ pair, isNamed }).toEqual({ pair, isNamed: true });
    }
  });

  test.each(FIRST)("changed article that is not read, the answer says %s", async (first) => {
    const rest = { second: "free", comes: "whole", article: "not read", lacksD: false } as const;
    const pair: Pair = { kind: "changed", first, ...rest };
    const { stay } = await after(pair);
    expect(stay).toEqual(expected(pair) === "denied" ? ["D.png"] : ["A.png", "D.png"]);
  });
});
