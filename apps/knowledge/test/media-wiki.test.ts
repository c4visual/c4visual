// The interface of a MediaWiki (#662) on an invented one: its facts, its list, its articles, and everything it may answer instead.
import { describe, expect, test } from "vitest";
import { WebClient } from "../src/web/client";
import {
  articleAddress,
  articlesOf,
  fileNameIn,
  isPartOfFile,
  MediaWiki,
  maybeArticles,
  signOf,
} from "../src/web/media-wiki";
import { Pace } from "../src/web/pace";
import { Site } from "../src/web/site";
import { API, type InventedMediaWiki, inventedMediaWiki } from "./invented-media-wiki";
import { type Answer, inventedSite } from "./invented-site";

const HOST = "https://wiki.example.com";
const ARTICLES = [
  { id: 1, title: "Hauptseite", revision: 10 },
  { id: 2, title: "Bestellung anlegen", revision: 20 },
  { id: 3, title: "Ärger: was tun?", revision: 30, language: "en" },
  { id: 4, title: "Order", redirect: "Bestellung anlegen" },
  { id: 5, title: "Handbuch:Einkauf", nameSpace: 100, revision: 50 },
  { id: 6, title: "Benutzer:Eva", nameSpace: 2 },
];

type Instead = (url: string, times: number) => Answer | undefined;

/** `instead` answers first; what it does not know the wiki answers. */
async function world(wiki: Partial<InventedMediaWiki> = {}, instead: Instead = () => undefined) {
  const answer = inventedMediaWiki({ articles: ARTICLES, ...wiki });
  const times = new Map<string, number>();
  const place = await inventedSite((url) => {
    const asked = (times.get(url) ?? 0) + 1;
    times.set(url, asked);
    return instead(url, asked) ?? answer(url) ?? { status: 404 };
  });
  let now = 0;
  const pace = new Pace({
    ...{ pauseMs: 1000, now: () => now },
    wait: async (ms) => {
      now += ms;
    },
  });
  const client = new WebClient({
    ...{ hosts: ["wiki.example.com:443"] as never, connect: place.connect, pace, agent: "x" },
  });
  const site = await Site.open<never>(`${HOST}/wiki/Hauptseite`, {
    ...{ client, pace, hasRead: true, signal: AbortSignal.timeout(20_000) },
    read: () => Promise.reject(new Error("no page")),
  });
  const open = () => MediaWiki.open(site, HOST + API);
  return {
    ...{ ...place, site, open, now: () => now },
    wiki: async () => {
      const found = await open();
      if (found === undefined) throw new Error("no interface");
      return found;
    },
  };
}

async function all<T>(parts: AsyncGenerator<T>): Promise<T[]> {
  const found: T[] = [];
  for await (const part of parts) found.push(part);
  return found;
}

const say = (value: unknown, headers: Record<string, string> = {}): Answer => ({
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(value),
});
const isAbout = (url: string, name: string, value: string) =>
  new URL(url, HOST).searchParams.get(name) === value;

describe("what the wiki is", () => {
  test("its path, its licence, and the name spaces that hold articles", async () => {
    const { facts } = await (await world()).wiki();
    expect(facts).toEqual({
      articles: `${HOST}/wiki/$1`,
      language: "de",
      licence: { name: "CC BY-SA 4.0", address: "https://licence.example.com/by-sa" },
      stores: [`${HOST}/images`, `${HOST}/images/thumb`],
      nameSpaces: [
        { id: 0, name: "", isContent: true },
        { id: 4, name: "Hilfewiki", isContent: false },
        { id: 12, name: "Hilfe", isContent: false },
        { id: 100, name: "Handbuch", isContent: true },
      ],
    });
  });

  test.each<[string, Partial<InventedMediaWiki>, Instead]>([
    [
      "robots.txt forbids it",
      {},
      (url) => (url === "/robots.txt" ? { body: "User-agent: *\nDisallow: /w/" } : undefined),
    ],
    [
      "it wants a sign-in",
      {},
      (url) =>
        url.startsWith(API) ? say({ error: { code: "readapidenied", info: "" } }) : undefined,
    ],
    ["it is switched off", {}, (url) => (url.startsWith(API) ? { status: 404 } : undefined)],
    [
      "it answers with something else",
      {},
      (url) => (url.startsWith(API) ? say({ query: { general: {} } }) : undefined),
    ],
    [
      "it is no JSON",
      {},
      (url) =>
        url.startsWith(API)
          ? { headers: { "content-type": "application/json" }, body: "{" }
          : undefined,
    ],
    ["it speaks for another host", { host: "evil.example" }, () => undefined],
    ["its articles have no path", { articlePath: "/wiki/" }, () => undefined],
  ])("there is none for us when %s", async (_, wiki, instead) => {
    const w = await world(wiki, instead);
    expect(await w.open()).toBeUndefined();
    expect(w.opened.every((host) => host === "wiki.example.com:443")).toBe(true);
  });

  test("one on another host is not even asked", async () => {
    const w = await world();
    const before = w.asked.length;
    expect(await MediaWiki.open(w.site, "https://evil.example/w/api.php")).toBeUndefined();
    expect(w.asked).toHaveLength(before);
  });
});

describe("the list", () => {
  test("articles in parts, with number, revision and address; no redirect, nobody's page", async () => {
    const wiki = await (await world({ atOnce: 2 })).wiki();
    const parts = await all(wiki.articles(0));
    expect(parts).toHaveLength(2);
    const [articles, redirects] = [
      parts.flatMap((part) => ("articles" in part ? part.articles : [])),
      parts.flatMap((part) => ("redirects" in part ? part.redirects : [])),
    ];
    const at = (title: string) => `${HOST}/wiki/${title}`;
    expect(articles).toEqual([
      {
        ...{ pageId: 2, title: "Bestellung anlegen", address: at("Bestellung_anlegen") },
        ...{ revision: "20", language: "de" },
      },
      { pageId: 1, title: "Hauptseite", address: at("Hauptseite"), revision: "10", language: "de" },
      {
        ...{ pageId: 3, title: "Ärger: was tun?", address: at("%C3%84rger:_was_tun%3F") },
        ...{ revision: "30", language: "en" },
      },
    ]);
    expect(redirects).toEqual([[at("Order"), at("Bestellung_anlegen")]]);
    expect(await all(wiki.articles(12))).toEqual([{ articles: [], redirects: [] }]);
  });

  test("one that never ends, or breaks off, is not taken for whole", async () => {
    const endless = await world({}, (url) =>
      isAbout(url, "generator", "allpages")
        ? say({ continue: { gapcontinue: "A", continue: "x" }, query: { pages: [] } })
        : undefined,
    );
    expect((await all((await endless.wiki()).articles(0))).at(-1)).toEqual({
      leftOut: "unreadable",
    });
    const broken = await world({ atOnce: 1 }, (url) =>
      isAbout(url, "gapcontinue", "Hauptseite") ? { status: 500 } : undefined,
    );
    expect((await all((await broken.wiki()).articles(0))).at(-1)).toMatchObject({
      leftOut: "unreadable",
      again: true,
    });
  });
});

describe("an article", () => {
  const address = `${HOST}/wiki/Bestellung_anlegen`;

  test("comes finished, with the revision it has", async () => {
    const wiki = await (await world()).wiki();
    const article = await wiki.article(2, address);
    expect(article).toMatchObject({ pageId: 2, title: "Bestellung anlegen", revision: "20" });
    expect(await wiki.article(99, address)).toEqual({ leftOut: "not-found" });
  });

  test("that robots.txt forbids by its own address is not asked for over the interface either", async () => {
    const w = await world({}, (url) =>
      url === "/robots.txt" ? { body: "User-agent: *\nDisallow: /wiki/Bestellung" } : undefined,
    );
    const wiki = await w.wiki();
    const before = w.asked.length;
    expect(await wiki.article(2, address)).toEqual({ leftOut: "forbidden" });
    expect(w.asked).toHaveLength(before);
  });

  test("another one than was asked for is none", async () => {
    const w = await world({}, (url) =>
      isAbout(url, "action", "parse")
        ? say({ parse: { title: "X", pageid: 7, text: "" } })
        : undefined,
    );
    expect(await (await w.wiki()).article(2, address)).toEqual({ leftOut: "unreadable" });
  });

  test("a wiki that is busy is waited for once, as long as it says", async () => {
    const w = await world({}, (url, times) =>
      isAbout(url, "action", "parse") && times === 1
        ? say({ error: { code: "maxlag", info: "" } }, { "retry-after": "40" })
        : undefined,
    );
    const wiki = await w.wiki();
    const before = w.now();
    expect(await wiki.article(2, address)).toMatchObject({ pageId: 2 });
    expect(w.now() - before).toBeGreaterThanOrEqual(40_000);
  });

  test("one that stays busy closes the site after three in a row, as errors do", async () => {
    const w = await world({}, (url) =>
      isAbout(url, "action", "parse")
        ? say({ error: { code: "ratelimited", info: "" } })
        : undefined,
    );
    const wiki = await w.wiki();
    for (let round = 0; round < 2; round++)
      expect(await wiki.article(2, address)).toEqual({ leftOut: "unreadable", again: true });
    await expect(wiki.article(2, address)).rejects.toMatchObject({ reason: "unreachable" });
  });
});

test("an address is written as the wiki writes it", () => {
  const at = (title: string) =>
    articleAddress(`${HOST}/wiki/$1`, title).slice(`${HOST}/wiki/`.length);
  expect(
    ["Handbuch:Einkauf/A (neu), 50% & mehr", "Was ist's?", "a  b_c", "$1 $& kosten"].map(at),
  ).toEqual([
    "Handbuch:Einkauf/A_(neu),_50%25_%26_mehr",
    "Was_ist%27s%3F",
    "a_b_c",
    "$1_$%26_kosten",
  ]);
  expect(articleAddress(`${HOST}/w/index.php?title=$1`, "Ä b")).toBe(
    `${HOST}/w/index.php?title=%C3%84_b`,
  );
});

test("where the articles stand is told by one of them and its name, or by its link to itself", () => {
  const of = (name: string, ...paths: string[]) =>
    articlesOf(
      paths.map((path) => HOST + path),
      name,
    );
  expect(of("Bestellung_(neu)", "/wiki/Bestellung_(neu)")).toBe(`${HOST}/wiki/$1`);
  expect(of("Hilfe:A/B", "/Hilfe:A/B")).toBe(`${HOST}/$1`);
  // A redirect at another address; a subpage of the same name.
  expect(of("Hauptseite", "/wiki/Main_Page", "/wiki/Alt/Hauptseite", "/wiki/Hauptseite#x")).toBe(
    `${HOST}/wiki/$1`,
  );
  expect(of("Bestellung", "/wiki/bestellung", "/w/index.php?title=/Bestellung")).toBeNull();
});

test("what its name says is no article is not asked for; what may be one is", () => {
  const of = (...titles: string[]) =>
    maybeArticles(
      `${HOST}/wiki/$1`,
      titles.map((title) => `${HOST}/wiki/${title}`),
      "en",
    ).map((address) => address.slice(`${HOST}/wiki/`.length));
  const no = [
    "Special:Search",
    "Spezial:Suche",
    "Talk:A",
    "Benutzer:Eva",
    "Hilfe_Diskussion:A",
    "File:A.png",
    "User_talk:B",
  ];
  expect(of(...no)).toEqual([]);
  const yes = [
    "A",
    "Help:A",
    "Modul:Einkauf",
    "Small_talk:_x",
    "Schnittstelle/io",
    "Input/id",
    "Setup/no",
    "A/b",
    "SAP/MM",
    "Handbuch:Talk",
  ];
  expect(of(...yes)).toEqual(yes);
  // Three languages below one title are translations of it.
  expect(
    of("Kauf", "Kauf/de", "Kauf/en", "Kauf/pt-br", "Kauf/ast", "Kauf/Preis", "Input/id"),
  ).toEqual(["Kauf", "Kauf/en", "Kauf/Preis", "Input/id"]);
});

test("a path with an umlaut is written as in an address; half a sign ends no reading", async () => {
  const { facts } = await (await world({ articlePath: "/größe/$1" })).wiki();
  expect(facts.articles).toBe(`${HOST}/gr%C3%B6%C3%9Fe/$1`);
  expect(articleAddress(facts.articles, "A\ud800B")).toBe(`${HOST}/gr%C3%B6%C3%9Fe/A%EF%BF%BDB`);
});

test("the name of a file in the address of a picture", () => {
  const of = (path: string) => fileNameIn(HOST + path);
  expect(of("/images/a/ab/Maske_1.png")).toBe("Maske_1.png");
  expect(of("/images/thumb/a/ab/Ma%C3%9Fe.svg/300px-Ma%C3%9Fe.svg.png")).toBe("Maße.svg");
  expect(of("/w/thumb.php?f=Maske_1.png&width=300")).toBe("Maske_1.png");
  expect(of("/w/thumb.php?f=100%25.png&width=300")).toBe("100%.png");
  // An old state of a file has another name than the file whose licence is known.
  expect(of("/images/thumb/archive/a/ab/2020!Maske_1.png/300px-Maske_1.png")).toBe(
    "2020!Maske_1.png",
  );
  expect(of("/images/%E0%A4%A")).toBeUndefined();
  expect(of("/")).toBeUndefined();
});

describe("the pictures of an article", () => {
  const filesOf = async (about: Record<string, unknown> | undefined, instead?: Instead) => {
    const files = [{ name: "Maske_1.png", ...(about === undefined ? {} : { about }) }];
    const articles = [{ id: 1, title: "Hauptseite", files: ["Maske_1.png"] }];
    const w = await world({ articles, files }, instead);
    return (await w.wiki()).files(1, `${HOST}/wiki/Hauptseite`);
  };

  test.each([
    ["its short name", { LicenseShortName: "CC BY 4.0", UsageTerms: "Lang" }, "CC BY 4.0", true],
    ["marks of HTML in it", { LicenseShortName: "<b>CC</b>\n BY" }, "CC BY", true],
    ["only an address", { LicenseUrl: "https://l.example/" }, "https://l.example/", true],
    ["nothing at all", undefined, null, true],
    ["something odd", { LicenseShortName: ["x"], NonFree: null }, null, true],
    ["marked as not free", { LicenseShortName: "Logo", NonFree: "true" }, "Logo", false],
    ["marked with a number", { NonFree: 1 }, null, false],
    ["said to be free", { LicenseShortName: "CC0", NonFree: "" }, "CC0", true],
    ["a name that says it", { LicenseShortName: "Fair use" }, "Fair use", false],
    [
      "terms that say it",
      { LicenseShortName: "Foto", UsageTerms: "All rights reserved" },
      "Foto",
      false,
    ],
    ["the same in German", { LicenseShortName: "Nicht frei" }, "Nicht frei", false],
    ["only signs nobody sees", { LicenseShortName: "\u200b \u202e" }, null, true],
  ])("the licence: %s", async (_, about, licence, isFree) => {
    const { files, isWhole } = await filesOf(about);
    expect(isWhole).toBe(true);
    expect(files.get("Maske_1.png")).toEqual({
      ...{ licence, isFree, filePage: `${HOST}/wiki/Datei:Maske_1.png` },
      original: `${HOST}/images/a/ab/Maske_1.png`,
      address: `${HOST}/images/thumb/a/ab/Maske_1.png/1280px-Maske_1.png`,
    });
  });

  test.each<[string, unknown, boolean]>([
    ["beside something odd", { NonFree: { value: "true" }, X: "y", LicenseUrl: {} }, false],
    ["without its wrapping", { NonFree: "true" }, false],
    ["that is an object", { NonFree: { value: { toString: 1, valueOf: 1 } } }, false],
    ["that says nothing", { NonFree: {} }, false],
    ["in a list", [{ name: "NonFree", value: "true" }], false],
    ["that is none", { NonFree: { value: "false" }, X: 3 }, true],
  ])("a mark does not get lost: one %s", async (_, extmetadata, isFree) => {
    const info = { url: `${HOST}/images/a/ab/A.png`, extmetadata };
    const { files } = await filesOf({}, (url) =>
      isAbout(url, "generator", "images")
        ? say({ query: { pages: [{ title: "Datei:A.png", imageinfo: [info] }] } })
        : undefined,
    );
    expect(files.get("A.png")).toMatchObject({ licence: null, isFree });
  });

  test("a name and a password never get into the link below a picture", async () => {
    const info = { url: `${HOST}/a.png`, descriptionurl: "https://eva:geheim@x.example/A" };
    const { files } = await filesOf({}, (url) =>
      isAbout(url, "generator", "images")
        ? say({ query: { pages: [{ title: "Datei:A.png", imageinfo: [info] }] } })
        : undefined,
    );
    expect(files.get("A.png")?.filePage).toBe("https://x.example/A");
  });

  test("a licence as long as an answer may be takes no time", async () => {
    const before = performance.now();
    const { files } = await filesOf({ LicenseShortName: "<".repeat(2_000_000) });
    expect(files.get("Maske_1.png")?.licence).toBe("<".repeat(100));
    expect(performance.now() - before).toBeLessThan(1000);
  });

  test("a list that does not come is not whole, and a program as page of the file is no link", async () => {
    const isAsked = (url: string) => isAbout(url, "generator", "images");
    const broken = await filesOf({}, (url) => (isAsked(url) ? { status: 500 } : undefined));
    expect(broken).toEqual({ files: new Map(), isWhole: false });
    const info = {
      thumburl: "javascript:x",
      url: "https://x.example/a.png",
      descriptionurl: "javascript:alert(1)",
    };
    const odd = await filesOf({}, (url) =>
      isAsked(url)
        ? say({
            query: {
              pages: [
                { title: "Datei:A.png", imageinfo: [{ ...info, thumburl: 3 }] },
                { title: "Datei:B.png", imageinfo: [info] },
              ],
            },
          })
        : undefined,
    );
    expect([...odd.files]).toEqual([
      [
        "A.png",
        {
          licence: null,
          isFree: true,
          address: "https://x.example/a.png",
          original: "https://x.example/a.png",
          filePage: `${HOST}/wiki/Datei:A.png`,
        },
      ],
    ]);
  });
});

test("a small sign keeps its own address only in the folder of its file", () => {
  const original = `${HOST}/images/a/ab/Haken.svg`;
  const of = (address: string) => signOf(address, { original });
  const sign = `${HOST}/images/thumb/a/ab/Haken.svg/20px-Haken.svg.png`;
  expect(of(sign)).toBe(sign);
  for (const other of [
    `${HOST}/images/thumb/a/ab/Haken.svg/300px-Haken.svg.png`,
    `${HOST}/images/thumb/b/bc/Haken.svg/20px-Haken.svg.png`,
    "https://x.example/images/thumb/a/ab/Haken.svg/20px-Haken.svg.png",
    `${sign}?x=1`,
    original,
  ])
    expect(of(other), other).toBeUndefined();
});

test("another page or language of a file is a part of it", () => {
  const of = (path: string) => isPartOfFile(HOST + path);
  for (const path of [
    "page3-300px-A.pdf.jpg",
    "lossy-page12-300px-A.tif.jpg",
    "langde-300px-A.svg.png",
  ])
    expect(of(`/images/thumb/a/ab/A/${path}`), path).toBe(true);
  expect(of("/w/thumb.php?f=A.pdf&page=3")).toBe(true);
  for (const path of [
    "page1-300px-A.pdf.jpg",
    "300px-page3-300px.png",
    "lossy-page1-300px-A.tif.jpg",
  ])
    expect(of(`/images/thumb/a/ab/A/${path}`), path).toBe(false);
  expect(of("/images/a/ab/page3.png")).toBe(false);
});
