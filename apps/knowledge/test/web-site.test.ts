// What a site forbids (#662): `robots.txt`, reservations of rights and checks against bots. Each ends the run or leaves one page out, and nothing overrides it.
import { describe, expect, test } from "vitest";
import { isPuzzle } from "../src/web/bot-checks";
import { WebClient } from "../src/web/client";
import { Pace } from "../src/web/pace";
import { readRobots } from "../src/web/robots";
import { PageUnread, type ReadPage, Site, type SiteClosed } from "../src/web/site";
import { type Answer, inventedSite } from "./invented-site";

const HOST = "https://wiki.example.com";
const START = `${HOST}/doku/`;
const LONG = "Eine Bestellung wird im Einkauf angelegt. ".repeat(20);

/** Reads a page as the real reader does, as far as these tests need it. */
const read = async (html: Buffer): Promise<ReadPage> => {
  const text = html.toString();
  if (text.includes("UNREADABLE")) throw new PageUnread("unreadable");
  const meta: Record<string, string[]> = {};
  for (const [, name = "", content = ""] of text.matchAll(
    /<meta name="([^"]*)" content="([^"]*)"/g,
  ))
    meta[name.toLowerCase()] = [...(meta[name.toLowerCase()] ?? []), content];
  // What stands between the marks, but for that of programs.
  const words = text.split("<").map((part) => {
    const isProgram = part.startsWith("script") || part.startsWith("noscript");
    return isProgram ? "" : part.slice(part.indexOf(">") + 1);
  });
  return { text: words.join(""), head: { meta } };
};

async function world(pages: Record<string, Answer | (() => Answer)>) {
  const site = await inventedSite((path) => {
    const found = pages[path];
    if (found !== undefined) return typeof found === "function" ? found() : found;
    return path.startsWith("/doku") ? { body: `<p>${LONG}</p>` } : { status: 404 };
  });
  let now = 0;
  const pace = new Pace({
    pauseMs: 1000,
    now: () => now,
    wait: async (ms) => {
      now += ms;
    },
  });
  const client = new WebClient({
    hosts: ["wiki.example.com:443"],
    connect: site.connect,
    pace,
    agent: "C4visual/1",
  });
  const open = (more: { hasRead?: boolean } = {}) =>
    Site.open(START, { client, pace, read, signal: AbortSignal.timeout(4000), ...more });
  /** The code of what a page or the whole run came to. */
  const outcome = (work: Promise<unknown>) =>
    work.then(
      (found) =>
        found instanceof Site ? "open" : ((found as { leftOut?: string }).leftOut ?? "read"),
      (error: SiteClosed) => `ends: ${error.reason}`,
    );
  return { ...site, open, outcome, now: () => now };
}

const robots = (body: string): Answer => ({ headers: { "content-type": "text/plain" }, body });

describe("robots.txt", () => {
  test("the group for this reader, else the one for all; the longest rule decides, of two as long the one that allows", () => {
    const rules = readRobots(
      "\uFEFFUser-agent: Andere\nDisallow: /\n\nUSER-AGENT: *\nDisallow: /welt\n\nuser-agent: x\nuser-agent: C4visual/2.0\nDisallow: /a # Rest\nAllow: /a/b\nDisallow: /a/b/*.pdf$\nDisallow: /q?x=\nDisallow: /p%C3%A4\nDisallow: /gleich\nAllow: /gleich\nDisallow:\nCrawl-delay: 2.5\nSitemap: https://wiki.example.com/s.xml\n",
    );
    for (const [path, allowed] of [
      ["/welt", true],
      ["/a", false],
      ["/abc", false],
      ["/a/b", true],
      ["/a/b/c.pdf", false],
      ["/a/b/c.pdfx", true],
      ["/q?x=1", false],
      ["/q?y=1", true],
      ["/pä", false],
      ["/p%c3%a4", false],
      ["/%61", false],
      ["/gleich", true],
      ["/robots.txt", true],
    ] as const)
      expect(rules.allows(path), path).toBe(allowed);
    expect(rules).toMatchObject({
      pauseSeconds: 2.5,
      sitemaps: ["https://wiki.example.com/s.xml"],
    });
    expect(readRobots("User-agent: *\r\nDisallow: /").allows("/x")).toBe(false);
    // Two groups for one reader are one, and rules before any name are nobody's.
    expect(
      readRobots(
        "Disallow: /\nUser-agent: *\nDisallow: /a\nUser-agent: b\nDisallow: /c\nUser-agent: *\nDisallow: /d",
      ).allows("/d"),
    ).toBe(false);
    expect(readRobots("Disallow: /\nUser-agent: *\nDisallow: /a").allows("/x")).toBe(true);
  });

  test("a rule and an address written in two ways are one", () => {
    const allows = (rule: string, path: string) =>
      readRobots(`User-agent: *\nDisallow: ${rule}`).allows(path);
    for (const [rule, path] of [
      ["/path/file-with-a-%2A.html", "/path/file-with-a-*.html"],
      ["/wiki/Foo_%28bar%29", "/wiki/Foo_(bar)"],
      ["/wiki/Spezial%3A", "/wiki/Spezial:Suche"],
      ["/a{b}", "/a%7Bb%7D"],
      ["/bücher", "/b%c3%bccher"],
      ["/preis-$5", "/preis-$5"],
      ["/x$y", "/x$y"],
    ] as const)
      expect(allows(rule, path), rule).toBe(false);
    // An escaped slash is no slash, and an escaped star no pattern.
    expect(allows("/a%2Fb", "/a/b")).toBe(true);
    expect(allows("/a%2Ab", "/axb")).toBe(true);
  });

  test("other lines do not part the names of a group", () => {
    const rules = readRobots(
      "User-agent: c4visual\nCrawl-delay: 5\nHost: a\n\nUser-agent: *\nDisallow: /\n",
    );
    expect(rules.allows("/x")).toBe(false);
    expect(rules.pauseSeconds).toBe(5);
  });

  test("a long file is read to its end, and a hostile one costs nothing", () => {
    const start = performance.now();
    expect(readRobots(`${"#\n".repeat(100_000)}User-agent: *\nDisallow: /`).allows("/x")).toBe(
      false,
    );
    const many = readRobots(
      `${"User-agent: *\n".repeat(20_000)}${"Allow: /a\n".repeat(20_000)}Disallow: /b`,
    );
    expect(many.allows("/b")).toBe(false);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("a rule made to take long does not", () => {
    const start = performance.now();
    const rules = readRobots(`User-agent: *\n${`Disallow: /${"*a".repeat(1000)}$\n`.repeat(100)}`);
    expect(rules.allows(`/${"a".repeat(900)}b`)).toBe(true);
    expect(performance.now() - start).toBeLessThan(1000);
  });

  test("what it forbids is not asked for; its pause counts, for every request", async () => {
    const w = await world({
      "/robots.txt": robots("User-agent: *\nDisallow: /doku/geheim\nCrawl-delay: 5"),
    });
    const site = await w.open();
    expect(await w.outcome(site.page(START))).toBe("read");
    expect(await w.outcome(site.page(`${START}geheim/a`))).toBe("forbidden");
    expect(await w.outcome(site.page(`${START}b`))).toBe("read");
    expect(w.paths()).toEqual(["/robots.txt", "/.well-known/tdmrep.json", "/doku/", "/doku/b"]);
    // Also before the request right after it.
    expect(w.now()).toBeGreaterThanOrEqual(15_000);
  });

  test.each<[string, Answer, string]>([
    ["it forbids the start", robots("User-agent: c4visual\nDisallow: /"), "ends: robots"],
    ["a server error", { status: 500 }, "ends: robots-unreachable"],
    ["another status", { status: 400 }, "ends: robots-unreachable"],
    [
      "broken off",
      { headers: { "content-length": "100" }, body: "User", isBroken: true },
      "ends: robots-unreachable",
    ],
    [
      "elsewhere",
      { status: 302, headers: { location: "https://evil.example/robots.txt" } },
      "ends: robots-unreachable",
    ],
    ["401", { status: 401 }, "ends: bot-check"],
    ["403", { status: 403 }, "ends: bot-check"],
    ["429 without a time", { status: 429 }, "ends: bot-check"],
    [
      "longer pauses than a run can make",
      robots("User-agent: *\nCrawl-delay: 600"),
      "ends: too-slow",
    ],
    [
      "a puzzle",
      { body: "<script></script><noscript>Enable JavaScript</noscript>" },
      "ends: bot-check",
    ],
    [
      "404 with a page that wants a script for its search",
      {
        status: 404,
        body: "<script></script><noscript>Please enable JavaScript for the search.</noscript>",
      },
      "open",
    ],
    [
      "rules that name a folder of a check",
      robots("User-agent: *\nDisallow: /cdn-cgi/challenge-platform/\nDisallow: /cf-chl"),
      "open",
    ],
    ["404", { status: 404 }, "open"],
    ["410", { status: 410 }, "open"],
  ])("%s", async (_, answer, expected) => {
    const w = await world({ "/robots.txt": answer });
    expect(await w.outcome(w.open())).toBe(expected);
    expect(w.paths()).not.toContain("/doku/");
  });
});

describe("a reservation of rights", () => {
  test.each<[string, Record<string, Answer>]>([
    [
      "tdmrep.json",
      {
        "/.well-known/tdmrep.json": {
          body: '[{"location":"/x","tdm-reservation":1},{"location":"/doku/*","tdm-reservation":1}]',
        },
      },
    ],
    [
      "content signal ai-input",
      { "/robots.txt": robots("User-agent: *\nContent-Signal: search=yes, ai-input=no\nAllow: /") },
    ],
    ["content signal ai-train", { "/robots.txt": robots("Content-signal: ai-train = no") }],
    [
      "header",
      {
        "/doku/": { headers: { "content-type": "text/html", "TDM-Reservation": "1" }, body: LONG },
      },
    ],
    [
      "header noai",
      {
        "/doku/": {
          headers: { "content-type": "text/html", "X-Robots-Tag": "noindex, noai" },
          body: LONG,
        },
      },
    ],
    [
      "header noarchive, sent twice",
      {
        "/doku/": {
          headers: { "content-type": "text/html", "X-Robots-Tag": ["max-snippet: 5", "NoArchive"] },
          body: LONG,
        },
      },
    ],
    [
      "header for this reader",
      {
        "/doku/": {
          headers: { "content-type": "text/html", "X-Robots-Tag": "c4visual: noai" },
          body: LONG,
        },
      },
    ],
    ["meta", { "/doku/": { body: `<meta name="tdm-reservation" content="1">${LONG}` } }],
    ["meta noai", { "/doku/": { body: `<meta name="ROBOTS" content="noindex,NOAI">${LONG}` } }],
    ["meta noarchive", { "/doku/": { body: `<meta name="robots" content="noarchive">${LONG}` } }],
  ])("%s ends the run", async (_, pages) => {
    const w = await world(pages);
    expect(await w.outcome(w.open().then((site) => site.page(START)))).toBe("ends: reserved");
  });

  test("a rule of tdmrep.json in another spelling, and a header behind one for another reader", async () => {
    const w = await world({
      "/.well-known/tdmrep.json": {
        body: '[{"location":"/doku/b\u00fccher/*","tdm-reservation":1}]',
      },
      "/doku/a": {
        headers: { "content-type": "text/html", "X-Robots-Tag": ["googlebot: noindex", "noai"] },
        body: LONG,
      },
      "/doku/b": {
        headers: {
          "content-type": "text/html",
          "X-Robots-Tag": "unavailable_after: Fri, 25 Jun 2030 15:00:00 GMT, noarchive",
        },
        body: LONG,
      },
      "/doku/c": {
        headers: { "content-type": "text/html", "X-Robots-Tag": "googlebot: noindex, noai" },
        body: LONG,
      },
    });
    const site = await w.open();
    await site.page(START);
    const pages = [`b%C3%BCcher/x`, "a", "b", "c"];
    const outcomes = [];
    for (const page of pages) outcomes.push(await w.outcome(site.page(START + page)));
    expect(outcomes).toEqual(["forbidden", "forbidden", "forbidden", "read"]);
  });

  test("when a run goes on, the next page speaks for itself", async () => {
    const w = await world({
      "/doku/a": { body: `<meta name="robots" content="noai">${LONG}` },
      "/doku/b": { status: 403 },
      "/doku/c": { status: 500 },
    });
    for (const page of ["a", "b", "c"]) {
      const site = await w.open({ hasRead: true });
      expect(await w.outcome(site.page(START + page)), page).toBe(
        page === "c" ? "unreadable" : "forbidden",
      );
      expect(await w.outcome(site.page(START))).toBe("read");
    }
    // A page that is not there is an answer, too.
    const site = await (
      await world({ "/doku/": { status: 404 }, "/doku/b": { status: 403 } })
    ).open();
    expect(await w.outcome(site.page(START))).toBe("not-found");
    expect(await w.outcome(site.page(`${START}b`))).toBe("forbidden");
  });

  test("for one page only that page is left out", async () => {
    const w = await world({
      "/.well-known/tdmrep.json": {
        body: '[{"location":"/doku/a$","tdm-reservation":1},{"location":"/","tdm-reservation":0}]',
      },
      "/doku/b": { headers: { "content-type": "text/html", "tdm-reservation": "1" }, body: LONG },
      "/doku/c": { body: `<meta name="robots" content="noai">${LONG}` },
    });
    const site = await w.open();
    expect(await w.outcome(site.page(START))).toBe("read");
    for (const page of ["a", "b", "c"])
      expect(await w.outcome(site.page(START + page)), page).toBe("forbidden");
    expect(await w.outcome(site.page(`${START}ab`))).toBe("read");
    expect(w.paths()).not.toContain("/doku/a");
  });

  test("what is said to another reader, or is no reservation, stops nothing", async () => {
    const w = await world({
      "/robots.txt": robots("User-agent: *\nContent-Signal: search=yes, ai-train=yes"),
      "/.well-known/tdmrep.json": { body: "<html>" },
      "/doku/": {
        headers: {
          "content-type": "text/html",
          "X-Robots-Tag": "googlebot: noarchive, unavailable_after: 25 Jun 2030",
          "tdm-reservation": "0",
        },
        body: `<meta name="googlebot" content="noarchive">${LONG}`,
      },
    });
    expect(await w.outcome(w.open().then((site) => site.page(START)))).toBe("read");
  });
});

describe("a check against bots", () => {
  const PUZZLE =
    '<title>Just a moment...</title><script src="/cdn-cgi/challenge-platform/x.js"></script><noscript>Enable JavaScript and cookies to continue</noscript>';

  test.each<[string, Answer]>([
    ["401", { status: 401 }],
    ["403", { status: 403, body: "Nein" }],
    ["429 without a waiting time", { status: 429 }],
    ["503 with a puzzle", { status: 503, body: PUZZLE }],
    ["a puzzle as a page", { body: PUZZLE }],
    [
      "a page that is only a script",
      {
        body: "<div id=root></div><noscript>You need to enable JavaScript to run this app.</noscript><script src=a.js></script>",
      },
    ],
    [
      "a header",
      { headers: { "content-type": "text/html", "cf-mitigated": "challenge" }, body: LONG },
    ],
  ])("%s at the start ends the run", async (_, answer) => {
    const w = await world({ "/doku/": answer });
    expect(await w.outcome(w.open().then((site) => site.page(START)))).toBe("ends: bot-check");
  });

  test("later one page is left out, three in a row end the run", async () => {
    const no = { status: 403 };
    const w = await world({
      "/doku/a": no,
      "/doku/b": no,
      "/doku/c": { status: 429 },
      "/doku/d": { body: PUZZLE },
    });
    const site = await w.open();
    const outcomes = [];
    for (const page of ["", "a", "b", "x", "b", "c", "d"])
      outcomes.push(await w.outcome(site.page(START + page)));
    expect(outcomes).toEqual([
      "read",
      "forbidden",
      "forbidden",
      "read",
      "forbidden",
      "forbidden",
      "ends: bot-check",
    ]);
  });

  test("pages that are not there are just that, whatever script the site puts into them", async () => {
    const missing = { status: 404, body: PUZZLE };
    const w = await world({ "/doku/a": missing, "/doku/b": missing, "/doku/c": missing });
    const site = await w.open();
    for (const page of ["a", "b", "c"])
      expect(await w.outcome(site.page(START + page))).toBe("not-found");
  });

  test("a hostile page does not keep the search for a puzzle busy", () => {
    const start = performance.now();
    isPuzzle(`<script >${"<noscript".repeat(60_000)}`, "");
    isPuzzle(`<script >${"<noscript>x</noscript>".repeat(25_000)}`, "");
    expect(performance.now() - start).toBeLessThan(500);
  });

  test("a page with a captcha beside its text is a page", () => {
    expect(isPuzzle(`<script></script><div class="g-recaptcha"></div>${LONG}`, LONG)).toBe(false);
    expect(isPuzzle("<p>Kurz.</p><script></script>", "Kurz.")).toBe(false);
    const short =
      "Eine Bestellung legt der Einkauf an. Die Freigabe macht die Leitung, sobald der Betrag über der Grenze liegt, die im System steht.";
    const usual =
      '<script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script><noscript>JavaScript for the search</noscript>';
    expect(isPuzzle(usual + short, short)).toBe(false);
  });
});

describe("where a page may be", () => {
  test("a redirect to what is banned is a ban, at the start for the whole run", async () => {
    const pages = {
      "/robots.txt": robots("User-agent: *\nDisallow: /geheim"),
      "/doku/a": { status: 302, headers: { location: "/geheim/x" } },
    };
    const w = await world(pages);
    const site = await w.open();
    await site.page(START);
    expect(await w.outcome(site.page(`${START}a`))).toBe("forbidden");
    const other = await world({ ...pages, "/doku/": pages["/doku/a"] });
    expect(await other.outcome(other.open().then((one) => one.page(START)))).toBe("ends: robots");
    expect([...w.paths(), ...other.paths()]).not.toContain("/geheim/x");
  });

  test("another host has rules of its own, so it is not asked under these", async () => {
    const w = await world({});
    const site = await w.open();
    const before = w.asked.length;
    expect(await w.outcome(site.page("https://bilder.example.com/a"))).toBe("forbidden");
    expect(w.asked).toHaveLength(before);
  });
});

describe("a page that cannot be read", () => {
  test("is left out with its reason; errors in a row make the pauses longer and end the run", async () => {
    let tries = 0;
    const w = await world({
      "/doku/weg": { status: 404 },
      "/doku/pdf": { headers: { "content-type": "application/pdf" }, body: "x" },
      "/doku/fort": { status: 301, headers: { location: "/anderswo" } },
      "/doku/kaputt": { body: "UNREADABLE" },
      "/doku/fehler": { status: 500 },
      "/doku/warte": () =>
        tries++ === 0 ? { status: 503, headers: { "retry-after": "120" } } : { body: LONG },
    });
    const site = await w.open();
    await site.page(START);
    const below = (to: string) => to.startsWith(START);
    for (const [page, leftOut] of [
      ["weg", "not-found"],
      ["pdf", "type"],
      ["fort", "not-found"],
      ["kaputt", "unreadable"],
    ] as const)
      expect(await w.outcome(site.page(START + page, below)), page).toBe(leftOut);
    const before = w.now();
    // It names a time: that is waited for once, and the page asked for again.
    expect(await w.outcome(site.page(`${START}warte`))).toBe("read");
    expect(w.now() - before).toBeGreaterThanOrEqual(120_000);
    const at = w.now();
    expect(await w.outcome(site.page(`${START}fehler`))).toBe("unreadable");
    expect(await w.outcome(site.page(`${START}fehler`))).toBe("unreadable");
    expect(await w.outcome(site.page(`${START}fehler`))).toBe("ends: unreachable");
    expect(w.now() - at).toBeGreaterThanOrEqual(30_000);
  });

  test("a site that is busy at the start and says for how long is waited for", async () => {
    let tries = 0;
    const w = await world({
      "/doku/": () =>
        tries++ === 0 ? { status: 429, headers: { "retry-after": "5" } } : { body: LONG },
    });
    expect(await w.outcome(w.open().then((site) => site.page(START)))).toBe("read");
    const long = await world({ "/doku/": { status: 429, headers: { "retry-after": "3600" } } });
    expect(await long.outcome(long.open().then((site) => site.page(START)))).toBe("ends: too-slow");
  });

  test("a site that does not work at the start is not waited for", async () => {
    const w = await world({ "/doku/": { status: 500 } });
    expect(await w.outcome(w.open().then((site) => site.page(START)))).toBe("ends: unreachable");
  });
});
