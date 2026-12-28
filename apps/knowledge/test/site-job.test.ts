// Reading an invented wiki (#662): the look before the start, and page by page with this file in the place of the server.
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { isPageOfSite, type SiteBatch } from "@c4visual/api-contract";
import { describe, expect, inject, test } from "vitest";
import type { JobContext } from "../src/jobs/job";
import { readSite, type SiteTools, siteLook } from "../src/jobs/site";
import { type HtmlAbout, readHtmlPage, type SitePage } from "../src/reading/html-page";
import { htmlReader } from "../src/reading/html-reader";
import { Refused } from "../src/server-client";
import { webAccess } from "../src/web/access";
import { WebClient } from "../src/web/client";
import { Pace } from "../src/web/pace";
import { PageUnread } from "../src/web/site";
import { type Answer, inventedSite } from "./invented-site";

const HOST = "https://wiki.example.com";
const START = `${HOST}/doku/`;
const LONG = "Eine Bestellung legt der Einkauf an, und die Leitung gibt sie frei. ".repeat(4);
const html = (title: string, body = ""): Answer => ({
  body: `<title>${title}</title><main><h1>${title}</h1><p>${LONG}</p>${body}</main>`,
});

/** The reader as the closed-off process runs it, but in this one: each process takes its time. */
const readHere: SiteTools["read"] = async (file, about) => {
  const parts: Record<string, unknown>[] = [];
  const before = Buffer.from(JSON.stringify(about));
  const whole = Buffer.concat([before, file]);
  await htmlReader(
    { bytes: whole.length, whole: async () => whole, chunks: undefined as never },
    async (part) => {
      parts.push(part as never);
    },
    { reader: "html", bytes: whole.length, about: before.length },
  );
  if (parts.some((part) => "refused" in part)) throw new PageUnread("too-large");
  const leadsTo = parts.flatMap((part) => (part.leadsTo as string[] | undefined) ?? []);
  return { ...(parts.at(-1)?.page as SitePage), leadsTo };
};

async function world(
  pages: Record<string, Answer | (() => Answer)>,
  tools: Partial<SiteTools> = {},
  hosts = ["wiki.example.com:443", "bilder.example.com:443"],
) {
  const site = await inventedSite((path, { headers }) => {
    const found = pages[`${headers.host === "wiki.example.com" ? "" : headers.host}${path}`];
    return typeof found === "function" ? found() : (found ?? { status: 404 });
  });
  const batches: SiteBatch[] = [];
  const list = new Map<string, boolean>();
  const pictures: Buffer[] = [];
  const told: number[] = [];
  let refuse: (batch: SiteBatch) => boolean = () => false;
  const context: JobContext = {
    next: 1,
    signal: AbortSignal.timeout(20_000),
    input: () => Promise.reject(new Error("no file")),
    nextStep: async () => ({
      addresses: [...list]
        .filter(([, isDone]) => !isDone)
        .map(([address]) => address)
        .slice(0, 50),
    }),
    async picture(bytes) {
      told.push(clock);
      pictures.push(Buffer.from(bytes));
      return bytes.toString() === "kaputt"
        ? { lost: "broken" }
        : { hash: String(pictures.length).repeat(64) };
    },
    async batch(batch) {
      const one = batch as SiteBatch;
      if (refuse(one)) throw new Refused({ refused: "batch" });
      batches.push(one);
      told.push(clock);
      // The answer of a look has no list.
      if (!Array.isArray(one.pages)) return;
      for (const { listed } of [...one.pages, ...one.unread]) list.set(listed, true);
      for (const address of one.found) if (!list.has(address)) list.set(address, false);
    },
  };
  // One clock for all of it. Nobody waits here; how long the pauses are is tested with the client.
  let clock = 0;
  const pace = new Pace({
    pauseMs: 1000,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  });
  const client = new WebClient({ hosts, connect: site.connect, pace, agent: "C4visual/1" });
  const all: SiteTools = {
    ...{ web: () => ({ pace, client }), read: readHere, now: () => clock },
    ...tools,
  };
  return {
    ...{ ...site, batches, list, pictures },
    /** The longest time in minutes in which the server heard nothing. */
    silence: () => {
      const at = [0, ...told, clock];
      return Math.max(...at.slice(1).map((one, before) => one - (at[before] as number))) / 60_000;
    },
    look: async () => {
      await siteLook({ start: START, pictures: false }, context, all);
      return batches[0];
    },
    read: async (more: { pictures?: boolean; hasRead?: boolean } = {}) => {
      if (!list.has(START)) list.set(START, false);
      await readSite({ start: START, pictures: false, hasRead: false, ...more }, context, all);
      return batches;
    },
    refuseWhen: (when: (batch: SiteBatch) => boolean) => {
      refuse = when;
    },
    pagesRead: () => batches.flatMap((batch) => batch.pages.map(({ page }) => page)),
    unread: () =>
      batches.flatMap((batch) =>
        batch.unread.map(({ listed, code }) => [listed.slice(START.length), code]),
      ),
  };
}

describe("the look before the start", () => {
  test("says what the site is and what it asks of readers", async () => {
    const w = await world({
      "/robots.txt": { body: `User-agent: *\nCrawl-delay: 0\nSitemap: ${HOST}/karte.xml` },
      "/karte.xml": {
        body: `<?xml version="1.0"?><sitemapindex><sitemap><loc>${HOST}/karte-1.xml.gz</loc></sitemap><sitemap><loc>https://evil.example/x.xml</loc></sitemap></sitemapindex>`,
      },
      "/karte-1.xml.gz": {
        body: gzipSync(
          `<urlset><url><loc> ${START} </loc></url><url><loc>${START}a</loc></url><url><loc>${START}a#b</loc></url><url><loc>${HOST}/shop/</loc></url><url><loc>${START}b?x=1&amp;y=2</loc></url></urlset>`,
        ),
      },
      "/doku/": html("Wiki", '<a rel="license" href="https://cc.example/by">CC</a>'),
    });
    expect(await w.look()).toEqual({
      ...{ title: "Wiki", pages: 2, onlyQueries: false, pause: 1, reservations: true },
      licences: ["https://cc.example/by"],
    });
    expect(w.opened.every((host) => host === "wiki.example.com:443")).toBe(true);
  });

  test("a site whose articles have only addresses with a question mark", async () => {
    const links = [1, 2, 3, 4].map((n) => `<a href="/index.php?title=${n}">x</a>`).join("");
    const w = await world({ "/doku/": html("Wiki", links) });
    expect(await w.look()).toMatchObject({ pages: null, onlyQueries: true });
  });

  test("says it when an error kept us from the file with reservations", async () => {
    const w = await world({ "/doku/": html("Wiki"), "/.well-known/tdmrep.json": { status: 500 } });
    expect(await w.look()).toMatchObject({ reservations: false });
  });

  test.each<[string, Record<string, Answer>, object]>([
    ["a ban", { "/robots.txt": { body: "User-agent: *\nDisallow: /" } }, { closed: "robots" }],
    ["a check", { "/doku/": { status: 403 } }, { closed: "bot-check" }],
    ["no page", {}, { closed: "no-page" }],
    [
      "a file",
      { "/doku/": { headers: { "content-type": "application/pdf" }, body: "x" } },
      { closed: "no-page" },
    ],
  ])("%s", async (_, pages, expected) => {
    expect(await (await world(pages)).look()).toEqual(expected);
  });

  test("a host that is not on the container's own list, whatever the server says", async () => {
    const w = await world({ "/doku/": html("Wiki") }, {}, ["andere.example.com:443"]);
    expect(await w.look()).toEqual({ closed: "robots-unreachable", failure: "host" });
    expect(w.asked).toEqual([]);
  });
});

describe("the reading", () => {
  test("goes from page to page, stays below the start and hands over what each page is", async () => {
    const w = await world({
      "/sitemap.xml": { body: `<urlset><url><loc>${START}karte</loc></url></urlset>` },
      "/doku/": html(
        "Start",
        '<a href="a#x">A</a><a href="/anderes/">Nein</a><a href="b?c=d">Nein</a><a href="login">Nein</a><a href="https://a.example/">Fremd</a>',
      ),
      "/doku/a": html("A", '<a href="./">Start</a><a href="weg">Weg</a>'),
      "/doku/karte": html("Karte"),
    });
    const batches = await w.read();
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Start", "A", "Karte"]);
    expect(w.unread()).toEqual([["weg", "not-found"]]);
    // Before its links are on the list, no page is done.
    expect(batches[0]).toMatchObject({ found: [`${START}a`, `${START}karte`], pages: [] });
    const [first] = w.pagesRead();
    expect(first).toMatchObject({
      reference: START,
      parent: null,
      original: { kind: "web", url: START },
      lost: [],
    });
    expect(first?.text).toMatch(/\[A\]\(page:[0-9a-f]{32}\)/);
    expect(first?.text).toContain("[Fremd](https://a.example/)");
    expect(w.paths()).not.toContain("/anderes/");
  });

  test("a redirect inside the site brings the page under its own address", async () => {
    const w = await world({
      "/doku/": html("Start", '<a href="alt">Alt</a><a href="fort">Fort</a>'),
      "/doku/alt": { status: 301, headers: { location: "/doku/neu" } },
      "/doku/neu": html("Neu"),
      "/doku/fort": { status: 301, headers: { location: "/anderes/" } },
      "/anderes/": html("Anderes"),
    });
    const batches = await w.read();
    expect(
      batches.flatMap(({ pages }) => pages).map(({ listed, page }) => [listed, page.reference]),
    ).toEqual([
      [START, START],
      [`${START}alt`, `${START}neu`],
    ]);
    expect(w.unread()).toEqual([["fort", "not-found"]]);
  });

  test("pictures: each asked for once, also from another allowed host by its own rules; what is lost is counted", async () => {
    const shown = [
      "/a.png",
      "/a.png#x",
      "/kaputt.png",
      "/weg.png",
      "https://bilder.example.com/b.png",
      "https://bilder.example.com/geheim/c.png",
      "https://evil.example/d.png",
    ];
    const img = shown.map((src) => `<img src="${src}" alt="x">`).join(" ");
    const png = (body: string): Answer => ({ headers: { "content-type": "image/png" }, body });
    const w = await world({
      "/doku/": html("Start", `<p>${img}</p><a href="b">b</a>`),
      "/doku/b": html("B", '<img src="/a.png">'),
      "/a.png": png("a"),
      "/kaputt.png": png("kaputt"),
      "bilder.example.com/robots.txt": { body: "User-agent: *\nDisallow: /geheim" },
      "bilder.example.com/b.png": png("b"),
      "bilder.example.com/geheim/c.png": png("c"),
    });
    await w.read({ pictures: true });
    const [start, b] = w.pagesRead();
    expect(start?.text.match(/picture:\d/g)).toHaveLength(3);
    expect(start?.lost).toEqual(
      expect.arrayContaining([
        { code: "picture-unreadable", count: 1 },
        { code: "picture-missing", count: 3 },
      ]),
    );
    expect(b?.text).toContain(`picture:${"1".repeat(64)}`);
    expect(w.pictures.map(String)).toEqual(["a", "kaputt", "b"]);
    expect(w.paths().filter((path) => path === "/a.png")).toHaveLength(1);
    // Without the wish for pictures none is asked for.
    const without = await world({ "/doku/": html("Start", '<img src="/a.png">') });
    await without.read();
    expect(without.paths()).not.toContain("/a.png");
  });

  test("when the site closes, the run ends with the reason, and pages that did not work stay on the list", async () => {
    const w = await world({
      "/doku/": html(
        "Start",
        '<a href="a">a</a><a href="b">b</a><a href="c">c</a><a href="d">d</a>',
      ),
      "/doku/a": html("A"),
      "/doku/b": { status: 403 },
      "/doku/c": { status: 403 },
      "/doku/d": { status: 403 },
    });
    const batches = await w.read();
    expect(batches.at(-1)).toEqual({
      pages: [],
      unread: [],
      found: [],
      closed: { closed: "bot-check" },
    });
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Start", "A"]);
    expect(
      [...w.list].filter(([, isDone]) => !isDone).map(([address]) => address.slice(START.length)),
    ).toEqual(["b", "c", "d"]);
  });

  test("one page that never works does not keep the run from its end", async () => {
    const w = await world({
      "/doku/": html("Start", '<a href="a">a</a><a href="b">b</a>'),
      "/doku/a": { status: 500 },
      "/doku/b": html("B"),
    });
    await w.read();
    expect(w.unread()).toEqual([["a", "unreadable"]]);
    expect([...w.list.values()].every(Boolean)).toBe(true);
  });

  test("a page the server does not take costs itself, not the others", async () => {
    const w = await world({
      "/doku/": html("Start", '<a href="a">a</a><a href="b">b</a>'),
      "/doku/a": html("Schlecht"),
      "/doku/b": html("B"),
    });
    w.refuseWhen(({ pages }) => pages.some(({ page }) => page.title === "Schlecht"));
    await w.read();
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Start", "B"]);
    expect(w.unread()).toEqual([["a", "unreadable"]]);
  });

  test("hands in what it has in time, however slow the site is", async () => {
    let now = 0;
    const pages = Object.fromEntries(["a", "b", "c"].map((name) => [`/doku/${name}`, html(name)]));
    const w = await world(
      { "/doku/": html("Start", '<a href="a">a</a><a href="b">b</a><a href="c">c</a>'), ...pages },
      { now: () => (now += 40_000) },
    );
    const batches = await w.read();
    expect(Math.max(...batches.map((batch) => batch.pages.length))).toBeLessThanOrEqual(2);
  });
});

describe("what the review found (#662)", () => {
  const robots = (delay: number, more = ""): Answer => ({
    body: `User-agent: *\nCrawl-delay: ${delay}\n${more}`,
  });
  const map = (...addresses: string[]): Answer => ({
    body: `<urlset>${addresses.map((address) => `<url><loc>${address}</loc></url>`).join("")}</urlset>`,
  });

  test("pictures that do not come never keep the server without a word, nor the page from its end", async () => {
    const many = Array.from({ length: 200 }, (_, at) => `<img src="/weg/${at}.png">`).join("");
    const w = await world({ "/robots.txt": robots(10), "/doku/": html("Start", many) });
    await w.read({ pictures: true });
    expect(w.silence()).toBeLessThan(5);
    expect(w.pagesRead()[0]?.lost).toEqual([{ code: "picture-missing", count: 200 }]);
    // Five minutes of asking, one every ten seconds.
    expect(w.paths().filter((path) => path.startsWith("/weg/")).length).toBeLessThan(35);
  });

  test("a host whose pictures break off is left alone after three", async () => {
    const many = Array.from(
      { length: 9 },
      (_, at) => `<img src="https://bilder.example.com/${at}.png">`,
    );
    const broken = Object.fromEntries(
      many.map((_, at) => [
        `bilder.example.com/${at}.png`,
        { isBroken: true, body: "x", headers: { "content-type": "image/png" } },
      ]),
    );
    const w = await world({ ...broken, "/doku/": html("Start", many.join("")) });
    await w.read({ pictures: true });
    expect(w.paths().filter((path) => path.endsWith(".png"))).toHaveLength(3);
    expect(w.pagesRead()[0]?.lost).toEqual([{ code: "picture-missing", count: 9 }]);
  });

  test("the map is on the list before the first page is stored", async () => {
    const w = await world({
      "/doku/": html("Start"),
      "/doku/b": html("B"),
      "/sitemap.xml": map(`${START}b`),
    });
    const batches = await w.read();
    const first = batches.findIndex(({ pages }) => pages.length > 0);
    expect(batches.slice(0, first).flatMap(({ found }) => found)).toEqual([`${START}b`]);
    expect(w.pagesRead().map(({ title }) => title)).toEqual(["Start", "B"]);
  });

  test("many maps behind long pauses: the look gives up on them in time, the reading says that it goes on", async () => {
    const names = Array.from({ length: 20 }, (_, at) => `/karte-${at}.xml`);
    const pages = {
      "/robots.txt": robots(30, names.map((name) => `Sitemap: ${HOST}${name}`).join("\n")),
      "/doku/": html("Start"),
      ...Object.fromEntries(names.map((name) => [name, map(`${START}`)])),
    };
    const look = await world(pages);
    expect(await look.look()).toMatchObject({ title: "Start", pages: null });
    expect(look.silence()).toBeLessThan(5);
    const reading = await world(pages);
    await reading.read();
    expect(reading.silence()).toBeLessThan(5);
  });

  test("the look follows only where the reading does", async () => {
    const w = await world({
      "/doku/": { status: 302, headers: { location: "/5.0/" } },
      "/5.0/": html("Manual"),
    });
    expect(await w.look()).toEqual({ closed: "no-page" });
  });

  test("a site that goes away at the end of a block keeps its pages on the list", async () => {
    const names = Array.from({ length: 60 }, (_, at) => `p${String(at).padStart(2, "0")}`);
    const w = await world({
      "/doku/": html("Start", names.map((name) => `<a href="${name}">x</a>`).join("")),
      ...Object.fromEntries(
        names.map((name, at) => [`/doku/${name}`, at < 48 ? html(name) : { status: 500 }]),
      ),
    });
    const batches = await w.read();
    expect(batches.at(-1)?.closed).toEqual({ closed: "unreachable" });
    expect(w.pagesRead()).toHaveLength(49);
    expect(w.unread()).toEqual([]);
    expect([...w.list.values()].filter((isDone) => !isDone)).toHaveLength(12);
  });

  test("one page that fails among many is written off once the site has answered again", async () => {
    const w = await world({
      "/doku/": html("Start", '<a href="a">a</a><a href="b">b</a><a href="c">c</a>'),
      "/doku/a": { status: 500 },
      "/doku/c": html("C"),
    });
    await w.read();
    expect(w.unread()).toEqual([
      ["a", "unreadable"],
      ["b", "not-found"],
    ]);
    expect(w.paths().filter((path) => path === "/doku/a")).toHaveLength(1);
  });

  test("addresses go in by their letters, too: the server takes 4 MB", async () => {
    const long = Array.from({ length: 5000 }, (_, at) => `${START}${at}-${"x".repeat(900)}`);
    // The site goes away after the first page, or this would read all of them.
    const gone = long.slice(0, 3).map((address) => [address.slice(HOST.length), { status: 500 }]);
    const w = await world({
      ...{ "/doku/": html("Start"), "/sitemap.xml": map(...long) },
      ...Object.fromEntries(gone),
    });
    await expect(w.read().then(() => "ended")).resolves.toBe("ended");
    const sizes = w.batches.map((batch) => JSON.stringify(batch).length);
    expect(Math.max(...sizes)).toBeLessThan(4 * 1024 * 1024);
    expect(w.list.size).toBe(5001);
  });

  test("a look beside a reading of the same site waits for its turn", async () => {
    const web = {
      hosts: ["wiki.example.com:443", "a.example.com:443"] as never,
      contact: null,
      proxy: null,
    };
    const access = webAccess({ web, version: "1" }, async () => Promise.reject(new Error("no")));
    expect(access(START).pace).toBe(access(`${HOST}/anders`).pace);
    expect(access(START).pace).not.toBe(access("https://a.example.com/").pace);
    // What one of them learned about the pauses is taken back when the site asks for less.
    const pace = new Pace({ pauseMs: 1000, now: () => 0 });
    pace.askedFor(30_000);
    pace.askedFor(0);
    await pace.run(async () => {}, AbortSignal.timeout(100));
    expect(pace.sinceLast).toBe(1000);
  });
});

describe("in the closed-off process", () => {
  const about: HtmlAbout = { address: START, charset: null, start: START, pictures: {} };
  const read = (body: string, more: Partial<HtmlAbout> = {}) =>
    readHtmlPage(Buffer.from(body), { ...about, ...more }, AbortSignal.timeout(20_000), {
      program: join(inject("dist"), "reader.mjs"),
    });

  test("a page comes out as text, with its pictures, and where it leads", async () => {
    const hash = "f".repeat(64);
    const page = await read('<h1>Ä</h1><p>da <img src="a.png"></p><a href="b">b</a>', {
      pictures: { [`${START}a.png`]: hash },
    });
    expect(page).toMatchObject({ title: "Ä", leadsTo: [`${START}b`], pictures: [`${START}a.png`] });
    expect(page.text).toContain(`da ![](picture:${hash})`);
  });

  test("a page that takes the reader too long costs itself: the process is ended at the limit", async () => {
    // Nothing in it is large or deep, but the Markdown parser takes 18 seconds for it (#718).
    const html = Buffer.from(`<p>${"a<b>b</b>".repeat(19_000)}`);
    const start = performance.now();
    await expect(
      readHtmlPage(html, about, AbortSignal.timeout(20_000), {
        program: join(inject("dist"), "reader.mjs"),
        limits: { time: 700, whole: 700 },
      }),
    ).rejects.toMatchObject({ leftOut: "too-slow" });
    expect(performance.now() - start).toBeLessThan(4000);
    // The next page is read as if nothing had been.
    expect((await read("<h1>Ä</h1><p>da")).title).toBe("Ä");
  });

  test("extremely deep nesting costs the page, and the run goes on", async () => {
    await expect(read("<div>".repeat(100_000))).rejects.toMatchObject({ leftOut: "unreadable" });
    await expect(read(`<p>${"wort ".repeat(300_000)}`)).rejects.toMatchObject({
      leftOut: "too-large",
    });
  });
});

test("what belongs to a site: its folder and what is below, no form, no file, nothing asked with a question mark", () => {
  const below = (start: string, ...addresses: string[]) =>
    addresses.filter((address) => isPageOfSite(start, address));
  const all = [
    `${HOST}/doku`,
    `${HOST}/doku/`,
    `${HOST}/doku/a`,
    `${HOST}/dokument`,
    `${HOST}/`,
    `${HOST}/doku/a?b`,
    `${HOST}/doku/edit`,
    `${HOST}/doku/a.PDF`,
    `${HOST}/doku/../x`,
    "https://wiki.example.com.evil.example/doku/a",
    "http://wiki.example.com/doku/a",
  ];
  expect(below(`${HOST}/doku`, ...all)).toEqual([
    `${HOST}/doku`,
    `${HOST}/doku/`,
    `${HOST}/doku/a`,
    `${HOST}/doku/../x`,
  ]);
  // A version is a folder, though it has a dot.
  expect(below(`${HOST}/doku/12.0`, `${HOST}/doku/11.0/a`, `${HOST}/doku/12.0/a`)).toEqual([
    `${HOST}/doku/12.0/a`,
  ]);
  expect(below(`${HOST}/doku/index.html`, ...all)).toEqual([
    `${HOST}/doku/`,
    `${HOST}/doku/a`,
    `${HOST}/doku/../x`,
  ]);
});

test("the reader names itself with its version, and with the contact the admin has set", async () => {
  const site = await inventedSite(() => ({ status: 404 }));
  const web = { hosts: ["wiki.example.com:443"], contact: "it@example.com", proxy: null };
  const { client } = webAccess({ web, version: "1.2.3" }, site.connect, 0)(START);
  await client.get(START, { bytes: 10, signal: AbortSignal.timeout(4000) });
  expect(site.asked[0]?.headers["user-agent"]).toBe("C4visual/1.2.3 (+it@example.com)");
});
