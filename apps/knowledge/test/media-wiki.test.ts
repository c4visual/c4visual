// The interface of a MediaWiki (#662) on an invented one: its facts, its list, its articles, and everything it may answer instead.
import { describe, expect, test } from "vitest";
import { WebClient } from "../src/web/client";
import { articleAddress, articlesOf, MediaWiki, maybeArticles } from "../src/web/media-wiki";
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
