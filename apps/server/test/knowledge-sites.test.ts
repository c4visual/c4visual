// Reading a site on the internet into a prepared state (#662), with this file in the place of the container: what a person may start, what the container is asked
// for, and that nothing it says gets around the list.
import type { KnowledgeSiteLooked } from "@c4visual/api-contract";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  knowledgeJobs,
  knowledgePages,
  knowledgeSitePages,
  knowledgeSites,
  knowledgeStatePages,
  knowledgeStates,
} from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { parentsByAddress } from "../src/knowledge/tree.ts";
import { KnowledgeSites, siteJob } from "../src/knowledge-jobs/sites.ts";
import * as files from "./fixtures/pictures.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { LOOKED, NOTHING, siteWorld as newSiteWorld, read, START } from "./knowledge-site-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const siteWorld = (options?: Parameters<typeof newSiteWorld>[1]) =>
  newSiteWorld(startServer, options);

describe("before the start", () => {
  test("only an Expert, only an allowed host, and only with the container", async () => {
    const w = await siteWorld();
    expect((await w.site("GET")).json).toEqual({
      hosts: ["wiki.example.com:443"],
      container: true,
      mostPages: 1000,
      progress: null,
    });
    expect((await w.site("GET", "", undefined, w.viewer)).status).toBe(403);
    expect(
      (await w.site("POST", "/look", { start: START, pictures: false }, w.viewer)).status,
    ).toBe(403);
    // Longer than an address may be once it is written as one, and one with a sign that is no name of a person.
    const long = `https://wiki.example.com/${"ü".repeat(400)}`;
    expect((await w.site("POST", "/look", { start: long, pictures: false })).status).toBe(422);
    const at = "https://wiki.example.com/@team/";
    expect((await w.site("POST", "/look", { start: at, pictures: false })).status).toBe(201);
    for (const start of [
      "https://evil.example/",
      "https://wiki.example.com:8443/",
      "https://wiki.example.com/a?b=c",
      "https://127.0.0.1/",
    ])
      expect((await w.site("POST", "/look", { start, pictures: false })).json.code, start).toBe(
        "knowledge_host_not_allowed",
      );
    for (const start of ["http://wiki.example.com/", "wiki.example.com"])
      expect((await w.site("POST", "/look", { start, pictures: false })).status, start).toBe(400);
    // A source of files has no address.
    const { id } = await w.source("Dateien", "element:erp", "files");
    expect((await w.call(w.expert, "GET", `${id}/site`)).status).toBe(404);
    w.later(10 * 60_000);
    expect((await w.site("POST", "/look", { start: START, pictures: false })).json.code).toBe(
      "knowledge_no_container",
    );
  });

  test("the look says what the site says, and only a yes of the last hour starts", async () => {
    const w = await siteWorld();
    const asked = await w.site("POST", "/look", {
      start: "https://WIKI.example.com/doku/#oben",
      pictures: true,
    });
    expect(asked.json).toMatchObject({ start: START, pictures: true, status: "waiting" });
    const { job, batch, end } = await w.take("other");
    expect(job.job).toEqual({ kind: "site-look", parameters: { start: START, pictures: true } });
    // Foreign input: no field nobody knows, nothing of its own making.
    expect(await batch({ ...LOOKED, html: "<b>" })).toBe("batch");
    expect(await end()).toBe("incomplete");
    expect(await batch({ closed: "robots" })).toBe("stored");
    expect(await end()).toBe("ended");
    const { id } = asked.json;
    expect((await w.site("GET", `/look/${id}`)).json).toMatchObject({
      status: "closed",
      closed: { closed: "robots" },
      looked: null,
    });
    expect((await w.site("POST", "/start", { look: id })).json.code).toBe("conflict");
    const queries = await w.look({ ...LOOKED, onlyQueries: true });
    expect((await w.site("POST", "/start", { look: queries })).json.code).toBe("conflict");
    const old = await w.look();
    expect((await w.site("GET", `/look/${old}`)).json).toMatchObject({
      status: "looked",
      looked: LOOKED,
    });
    // One of another source does not count.
    const other = await w.source("Zweites");
    expect((await w.call(w.expert, "POST", `${other.id}/site/start`, { look: old })).status).toBe(
      404,
    );
    w.later(61 * 60_000);
    expect((await w.site("POST", "/start", { look: old })).json.code).toBe("conflict");
  });
});

describe("a reading", () => {
  test("goes through the list, page by page, and makes a tree of the folders", async () => {
    const w = await siteWorld();
    const run = await w.start();
    expect(run.job.job).toEqual({
      kind: "site",
      parameters: {
        start: START,
        pictures: false,
        hasRead: false,
        mediaWiki: null,
        hasList: false,
      },
    });
    expect(await run.next()).toEqual([START]);
    expect(
      await run.batch({
        ...NOTHING,
        pages: [read(START)],
        found: [
          `${START}einkauf/bestellung`,
          `${START}einkauf/#x`,
          `${START}lager.html`,
          `${START}lager.html#y`,
        ],
      }),
    ).toBe("stored");
    expect(await w.progress()).toMatchObject({ status: "reading", left: 3, start: START });
    const next = await run.next();
    expect(next).toEqual([`${START}einkauf/bestellung`, `${START}einkauf/`, `${START}lager.html`]);
    expect(await run.batch({ ...NOTHING, pages: next.slice(0, 2).map((one) => read(one)) })).toBe(
      "stored",
    );
    // Not before the list is empty.
    expect(await run.end()).toBe("incomplete");
    expect(await run.batch({ ...NOTHING, unread: [{ listed: next[2], code: "too-large" }] })).toBe(
      "stored",
    );
    expect(await run.next()).toEqual([]);
    expect(await run.end()).toBe("ended");
    expect(await w.state()).toMatchObject({
      status: "complete",
      pages: 3,
      report: { added: 3, unread: { "too-large": 1 } },
    });
    expect(await w.server.db.$count(knowledgeSitePages)).toBe(0);
    await w.use(w.id);
    const top = (await w.call(w.viewer, "GET", `${w.id}/pages`)).json.pages;
    expect(top.map(({ title }: { title: string }) => title)).toEqual(["Seite "]);
    const below = (await w.call(w.viewer, "GET", `${w.id}/pages?parent=${top[0].key}`)).json.pages;
    expect(below.map(({ title }: { title: string }) => title)).toEqual(["Seite einkauf/"]);
    expect(await w.titles(w.id, `?parent=${below[0].key}`)).toEqual(["Seite einkauf/bestellung"]);
  });

  test("takes nothing it did not ask for, and nothing from elsewhere", async () => {
    const w = await siteWorld();
    const run = await w.start();
    const refused = [
      { ...NOTHING, pages: [read(`${START}nie-genannt`)] },
      { ...NOTHING, unread: [{ listed: `${START}nie-genannt`, code: "limit" }] },
      { ...NOTHING, pages: [read(START, {}, "https://evil.example/")] },
      { ...NOTHING, pages: [read(START, {}, "https://wiki.example.com/anderes/")] },
      { ...NOTHING, pages: [read(START, {}, `${START}a?b=c`)] },
      {
        ...NOTHING,
        pages: [read(START, { original: { kind: "web", url: "https://evil.example/" } })],
      },
      { ...NOTHING, pages: [read(START, { parent: START })] },
      { ...NOTHING, pages: [read(START), read(START)] },
      { ...NOTHING, extra: 1 },
    ];
    for (const [at, body] of refused.entries())
      expect(await run.batch(body), String(at)).toBe("batch");
    // What leads elsewhere, to a form or a file, or is asked with a question mark, does not get onto the list.
    const found = [
      "https://evil.example/doku/a",
      "https://wiki.example.com/",
      `${START}a?b=c`,
      `${START}login`,
      `${START}a/edit`,
      `${START}b.pdf`,
      "javascript:x",
      "x",
      `${START}gut`,
    ];
    expect(await run.batch({ ...NOTHING, pages: [read(START)], found })).toBe("stored");
    expect(await run.next()).toEqual([`${START}gut`]);
  });

  test("two addresses that lead to one page make one page", async () => {
    const w = await siteWorld();
    const run = await w.start();
    await run.batch({
      ...NOTHING,
      pages: [read(START)],
      found: [`${START}a`, `${START}b`, `${START}b/`],
    });
    const body = { ...NOTHING, pages: [read(`${START}a`, {}, `${START}b`)] };
    expect(await run.batch(body)).toBe("stored");
    // Sent once more, after an answer that got lost.
    expect(await run.batch(body, 1)).toBe("stored");
    // `/b` has been read with it, `/b/` is another one until the site says otherwise.
    expect(await run.next()).toEqual([`${START}b/`]);
    expect(await run.batch({ ...NOTHING, pages: [read(`${START}b/`, {}, `${START}b`)] })).toBe(
      "stored",
    );
    expect(await run.end()).toBe("ended");
    expect(await w.state()).toMatchObject({ pages: 2, status: "complete" });
  });

  test("pictures come in before their page", async () => {
    const w = await siteWorld();
    const run = await w.start(true);
    const { hash } = await run.picture(Buffer.from(files.png, "base64"));
    expect(await run.picture(Buffer.from("kein Bild"))).toEqual({ lost: "type" });
    expect(
      await run.batch({ ...NOTHING, pages: [read(START, { text: `![x](picture:${hash})` })] }),
    ).toBe("stored");
    await run.end();
    expect(await w.state()).toMatchObject({ status: "complete", pages: 1 });
  });

  test("one at a time in the whole install; the other source hears of it", async () => {
    const w = await siteWorld();
    const other = await w.source("Zweites");
    await w.start();
    const { status, json } = await w.call(w.expert, "POST", `${other.id}/site/look`, {
      start: START,
      pictures: false,
    });
    expect(status).toBe(201);
    const { batch, end } = await w.take("other");
    await batch(LOOKED);
    await end();
    const started = await w.call(w.expert, "POST", `${other.id}/site/start`, { look: json.id });
    expect(started.json.code).toBe("knowledge_site_busy");
    // Nothing of it stays behind.
    expect(await w.server.db.$count(knowledgeStates)).toBe(1);
  });

  test("a limit ends it, and what is there can be used as incomplete", async () => {
    const w = await siteWorld({ limits: { pages: 2 } });
    const run = await w.start();
    await run.batch({ ...NOTHING, pages: [read(START)], found: [`${START}a`, `${START}b`] });
    expect(await run.batch({ ...NOTHING, pages: [read(`${START}a`), read(`${START}b`)] })).toBe(
      "limit",
    );
    expect(await w.state()).toMatchObject({ status: "stopped", reason: "limit-pages", pages: 1 });
    expect(await w.progress()).toBeNull();
    expect((await w.use(w.id)).status).toBe(200);
  });

  test("a limit in the middle leaves the tree in order and no list behind", async () => {
    const w = await siteWorld({ limits: { pages: 3 } });
    const run = await w.start();
    const [a, b, c] = ["a", "a/b", "c"].map((path) => `${START}${path}`) as [
      string,
      string,
      string,
    ];
    await run.batch({ ...NOTHING, found: [a, b, c] });
    await run.batch({ ...NOTHING, pages: [read(START), read(a), read(b)] });
    expect(await run.batch({ ...NOTHING, pages: [read(c)] })).toBe("limit");
    const rows = await w.server.db.select().from(knowledgeStatePages);
    const below = (address: string) => rows.find(({ key }) => key === pageKey(address))?.below;
    expect([below(START), below(a), below(b)]).toEqual([null, pageKey(START), pageKey(a)]);
    expect(await w.server.db.$count(knowledgeSitePages)).toBe(0);
  });

  test("without a single page there is nothing to use", async () => {
    const w = await siteWorld();
    const run = await w.start();
    await run.batch({ ...NOTHING, unread: [{ listed: START, code: "not-found" }] });
    expect(await run.end()).toBe("ended");
    expect((await w.call(w.expert, "GET", `${w.id}/state`)).status).toBe(404);
  });
});

describe("stopping and going on", () => {
  test("a person stops it and lets it go on where it was", async () => {
    const w = await siteWorld();
    const first = await w.start();
    await first.batch({ ...NOTHING, pages: [read(START)], found: [`${START}a`, `${START}b`] });
    expect((await w.site("POST", "/pause")).json.progress).toMatchObject({
      status: "paused",
      byPerson: true,
      left: 2,
    });
    // The run hears of it with whatever it sends next, and nothing more is stored.
    expect(await first.batch({ ...NOTHING, pages: [read(`${START}a`)] })).toBe("lease-lost");
    expect((await first.nextRaw()).json).toEqual({ refused: "lease-lost" });
    expect((await w.site("POST", "/continue")).json.progress).toMatchObject({
      status: "reading",
      byPerson: false,
      left: 2,
    });
    const second = await w.take("wiki");
    expect(second.job).toMatchObject({ next: 1, job: { parameters: { hasRead: true } } });
    expect(await second.next()).toEqual([`${START}a`, `${START}b`]);
    expect(await second.batch({ ...NOTHING, pages: [read(`${START}a`), read(`${START}b`)] })).toBe(
      "stored",
    );
    expect(await second.end()).toBe("ended");
    expect(await w.state()).toMatchObject({ status: "complete", pages: 3 });
    expect((await w.site("POST", "/continue")).status).toBe(404);
  });

  test("a site that closes ends the run with its reason; what was read stays", async () => {
    const w = await siteWorld();
    const run = await w.start();
    const closed = { closed: "bot-check" };
    await run.batch({ ...NOTHING, pages: [read(START)], found: [`${START}a`] });
    expect(await run.batch({ ...NOTHING, closed })).toBe("stored");
    expect(await run.end()).toBe("ended");
    expect(await w.progress()).toMatchObject({
      status: "paused",
      byPerson: false,
      closed,
      left: 1,
    });
    expect(await w.state()).toMatchObject({ status: "filling", pages: 1 });
    // Going on asks the site again; the old reason is over.
    expect((await w.site("POST", "/continue")).json.progress).toMatchObject({
      status: "reading",
      closed: null,
    });
  });

  test('a run that begins anew after a stored page goes on; one after a "closed" can still end', async () => {
    const w = await siteWorld();
    const run = await w.start();
    expect(run.job.job.parameters).toMatchObject({ hasRead: false });
    await run.batch({ ...NOTHING, found: [`${START}a`] });
    await run.batch({ ...NOTHING, pages: [read(START)] });
    await run.batch({ ...NOTHING, closed: { closed: "unreachable" } });
    // The container goes away before it could end the run.
    await run.end({ outcome: "failed", reason: "error" });
    const again = await w.take("wiki");
    expect(again.job.job.parameters).toMatchObject({ hasRead: true });
    expect(await again.batch({ ...NOTHING, pages: [read(`${START}a`)] })).toBe("stored");
    expect(await again.end()).toBe("ended");
    expect(await w.state()).toMatchObject({ status: "complete", pages: 2 });
  });

  test("a source that is deleted ends its job, and another one can be read at once", async () => {
    const w = await siteWorld();
    const run = await w.start();
    const other = await w.source("Zweites");
    expect((await w.call(w.expert, "DELETE", w.id)).status).toBe(204);
    expect((await run.nextRaw()).json).toEqual({ refused: "lease-lost" });
    const asked = await w.call(w.expert, "POST", `${other.id}/site/look`, {
      start: START,
      pictures: false,
    });
    const { batch, end } = await w.take("other");
    await batch(LOOKED);
    await end();
    expect(
      (await w.call(w.expert, "POST", `${other.id}/site/start`, { look: asked.json.id })).status,
    ).toBe(200);
  });

  test("three failures in a row pause it, too", async () => {
    const w = await siteWorld();
    await w.start().then((run) => run.end({ outcome: "failed", reason: "error" }));
    for (let round = 0; round < 2; round++)
      await (await w.take("wiki")).end({ outcome: "failed", reason: "error" });
    expect(await w.progress()).toMatchObject({ status: "paused", byPerson: false, closed: null });
  });

  test("a refused state ends its job; a paused one that nobody touches goes after 30 days", async () => {
    const w = await siteWorld();
    const run = await w.start();
    const { id } = await w.state();
    await w.call(w.expert, "POST", `${w.id}/state/refuse`, { state: id });
    expect(await run.batch({ ...NOTHING, pages: [read(START)] })).toBe("lease-lost");
    await w.start();
    await w.site("POST", "/pause");
    const status = async () =>
      (
        await w.server.db
          .select()
          .from(knowledgeStates)
          .where(eq(knowledgeStates.status, "filling"))
      ).length;
    expect(await status()).toBe(1);
    w.later(31 * 24 * 60 * 60_000);
    await new KnowledgeTidy({
      db: w.server.db,
      pictures: { drop: async () => {} },
      held: () => w.server.app.knowledgeJobs.heldSubjects(),
      now: w.now,
    }).run();
    expect(await status()).toBe(0);
    expect(await w.server.db.$count(knowledgeSites)).toBe(0);
  });

  test("the audit log says who read which source from the internet, never what", async () => {
    const w = await siteWorld();
    await w.start();
    await w.site("POST", "/pause");
    await w.site("POST", "/continue");
    const admin = await sessionFor(w.server, [{ role: "admin" }]);
    const audit = JSON.stringify((await w.call(admin, "GET", "/api/v1/admin/audit?limit=50")).json);
    expect(audit.match(/"read-site"/g)).toHaveLength(2);
    expect(audit).not.toContain("wiki.example.com");
  });
});

describe("a MediaWiki over its interface", () => {
  const WIKI = {
    way: "interface" as const,
    language: "de",
    home: "https://wiki.example.com/wiki/Hauptseite",
    interface: "https://wiki.example.com/w/api.php",
    articles: "https://wiki.example.com/wiki/$1",
  };
  const MAIN = "https://wiki.example.com/wiki/Hauptseite";
  const FOUND: KnowledgeSiteLooked = {
    ...LOOKED,
    mediaWiki: {
      ...WIKI,
      nameSpaces: [
        {
          ...{ id: 0, name: "", isContent: true, count: 3 },
          languages: [{ code: "en", count: 2 }],
        },
        { id: 12, name: "Hilfe", isContent: false, count: 9, languages: [] },
      ],
      isWhole: true,
      licence: { name: "CC BY-SA 4.0", address: "https://licence.example.com/by-sa" },
    },
  };
  const CHOICE = { nameSpaces: [0], languages: ["en"], coversPictures: false };
  const at = (title: string) => `https://wiki.example.com/wiki/${title}`;
  type Named = readonly [title: string, pageId: number, revision: number];
  const listed = (...[title, pageId, revision]: Named) => ({
    ...{ address: at(title), pageId, revision: String(revision) },
  });
  const article = (...[title, pageId, revision]: Named) => {
    const { listed: address, page: one } = read(at(title));
    return { listed: address, page: { ...one, title, pageId, revision: String(revision) } };
  };

  /** Starts a reading; `onlyChanged` as an update will set it (#663). */
  const begin = async (w: Awaited<ReturnType<typeof siteWorld>>, onlyChanged = false) => {
    const look = await w.look(FOUND, MAIN);
    const started = await w.site("POST", "/start", { look, mediaWiki: CHOICE });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    if (onlyChanged) await w.server.db.update(knowledgeSites).set({ onlyChanged });
    return w.take("wiki");
  };

  test("starts with a choice out of what the look found, and with nothing else", async () => {
    const w = await siteWorld();
    const look = await w.look(FOUND, MAIN);
    const start = (mediaWiki?: object) => w.site("POST", "/start", { look, mediaWiki });
    expect((await start()).status).toBe(409);
    expect((await start({ ...CHOICE, nameSpaces: [2] })).status).toBe(409);
    expect((await start({ ...CHOICE, languages: ["fr"] })).status).toBe(409);
    expect((await start({ ...CHOICE, interface: "https://evil.example/api.php" })).status).toBe(
      400,
    );
    expect((await start(CHOICE)).status).toBe(200);
    const { job } = await w.take("wiki");
    expect(job.job.parameters).toEqual({
      ...{ start: MAIN, pictures: false, hasRead: false, hasList: false },
      mediaWiki: { ...WIKI, nameSpaces: [0], languages: ["en"], coveredBy: null },
    });
    // The licence of that day stays with the reading, for the next one to compare.
    const [row] = await w.server.db.select().from(knowledgeSites);
    expect(row?.licence).toEqual({
      ...{ name: "CC BY-SA 4.0", address: "https://licence.example.com/by-sa" },
    });
  });

  test("with pictures: the word of a person that the licence of the wiki covers them goes along, but only where there is one", async () => {
    const w = await siteWorld();
    const wish = { ...CHOICE, coversPictures: true };
    // As the person saw it: another licence of the wiki covers nothing.
    const coveredBy = { name: "CC BY-SA 4.0", address: "https://licence.example.com/by-sa" };
    const lookedAt = async (found: KnowledgeSiteLooked) => {
      const asked = await w.site("POST", "/look", { start: MAIN, pictures: true });
      const { batch, end } = await w.take("other");
      expect(await batch(found)).toBe("stored");
      expect(await end()).toBe("ended");
      return asked.json.id as string;
    };
    const none = {
      ...FOUND,
      mediaWiki: { ...FOUND.mediaWiki, licence: null },
    } as KnowledgeSiteLooked;
    const without = await lookedAt(none);
    expect((await w.site("POST", "/start", { look: without, mediaWiki: wish })).status).toBe(409);
    const look = await lookedAt(FOUND);
    expect((await w.site("POST", "/start", { look, mediaWiki: wish })).status).toBe(200);
    const { job } = await w.take("wiki");
    expect(job.job.parameters).toMatchObject({ pictures: true, mediaWiki: { ...WIKI, coveredBy } });
    // An update without a person begins with the same word (#663); after a stop it still counts.
    await w.site("POST", "/pause");
    await w.site("POST", "/continue");
    expect((await w.take("wiki")).job.job.parameters).toMatchObject({
      mediaWiki: { coveredBy },
      pictures: true,
    });
  });

  test("reads what its list names, by number, and ends only when the list is whole", async () => {
    const w = await siteWorld();
    const run = await begin(w);
    expect(await run.next()).toEqual([]);
    expect(await run.end()).toBe("incomplete");
    const articles = [listed("Hauptseite", 1, 10), listed("Bestellung", 2, 20)];
    // One that is no article of this wiki is left aside; a link never adds one.
    const foreign = { address: "https://wiki.example.com/shop/x", pageId: 9, revision: "1" };
    expect(await run.batch({ ...NOTHING, articles: [...articles, foreign] })).toBe("stored");
    expect(await run.batch({ ...NOTHING, found: [at("Falsch")] })).toBe("batch");
    expect((await run.nextRaw()).json).toEqual({
      addresses: [at("Hauptseite"), at("Bestellung")],
      pageIds: [1, 2],
      kept: [],
      before: [],
    });
    // Stopped in the middle of the list, it begins the list again.
    await w.site("POST", "/pause");
    await w.site("POST", "/continue");
    const second = await w.take("wiki");
    expect(second.job.job.parameters).toMatchObject({ hasRead: false, hasList: false });
    const more = [...articles, listed("Bestellung/de", 3, 30)];
    expect(await second.batch({ ...NOTHING, articles: more, isListed: true })).toBe("stored");
    // Its number is that of the list.
    expect(await second.batch({ ...NOTHING, pages: [article("Hauptseite", 2, 10)] })).toBe("batch");
    expect(
      await second.batch({
        ...NOTHING,
        pages: [
          article("Hauptseite", 1, 10),
          article("Bestellung", 2, 20),
          article("Bestellung/de", 3, 30),
        ],
      }),
    ).toBe("stored");
    expect(await second.end()).toBe("ended");
    expect(await w.state()).toMatchObject({ status: "complete", pages: 3 });
    const rows = await w.server.db.select().from(knowledgeStatePages);
    const below = (title: string) => rows.find(({ key }) => key === pageKey(at(title)))?.below;
    expect([below("Hauptseite"), below("Bestellung"), below("Bestellung/de")]).toEqual([
      null,
      pageKey(at("Hauptseite")),
      pageKey(at("Bestellung")),
    ]);
  });

  test("an update asks only for articles with another revision; all else stays, and what is off the list is gone", async () => {
    const w = await siteWorld();
    const first = await begin(w);
    const before: Named[] = [
      ["Hauptseite", 1, 10],
      ["Bestellung", 2, 20],
      ["Rechnung", 3, 30],
    ];
    await first.batch({
      ...NOTHING,
      articles: before.map((one) => listed(...one)),
      isListed: true,
    });
    await first.batch({ ...NOTHING, pages: before.map((one) => article(...one)) });
    await first.end();
    expect((await w.use(w.id)).status).toBe(200);

    const update = await begin(w, true);
    const now = [listed("Hauptseite", 1, 10), listed("Bestellung", 2, 21), listed("Neu", 4, 40)];
    expect(await update.batch({ ...NOTHING, articles: now })).toBe("stored");
    // The same list again, after a restart: what stays is not counted twice.
    await w.site("POST", "/pause");
    await w.site("POST", "/continue");
    const again = await w.take("wiki");
    expect(again.job.job.parameters).toMatchObject({ hasList: false });
    expect(await again.batch({ ...NOTHING, articles: now, isListed: true })).toBe("stored");
    expect(await again.next()).toEqual([at("Bestellung"), at("Neu")]);
    await again.batch({
      ...NOTHING,
      pages: [
        {
          ...article("Bestellung", 2, 21),
          page: { ...article("Bestellung", 2, 21).page, text: "Anders" },
        },
        article("Neu", 4, 40),
      ],
    });
    expect(await again.end()).toBe("ended");
    expect((await w.state()).report).toMatchObject({ added: 1, changed: 1, same: 1, gone: 1 });
  });

  test("what has changed while the list was told, or since a stop, is seen: only the whole list is compared", async () => {
    const w = await siteWorld();
    const first = await begin(w);
    const before: Named[] = [
      ["Hauptseite", 1, 10],
      ["Bestellung", 2, 20],
      ["Rechnung", 3, 30],
    ];
    await first.batch({
      ...NOTHING,
      articles: before.map((one) => listed(...one)),
      isListed: true,
    });
    await first.batch({ ...NOTHING, pages: before.map((one) => article(...one)) });
    await first.end();
    await w.use(w.id);
    const update = await begin(w, true);
    await update.batch({
      ...NOTHING,
      beginsList: true,
      articles: before.map((one) => listed(...one)),
    });
    await w.site("POST", "/pause");
    await w.site("POST", "/continue");
    // Meanwhile one was changed and one deleted.
    const again = await w.take("wiki");
    const now = [listed("Hauptseite", 1, 11), listed("Rechnung", 3, 30)];
    await again.batch({ ...NOTHING, beginsList: true, articles: now });
    await again.batch({ ...NOTHING, isListed: true });
    expect(await again.next()).toEqual([at("Hauptseite")]);
    // The list that is whole counts, whatever is told after it.
    await again.batch({ ...NOTHING, beginsList: true, articles: [listed("Bestellung", 2, 20)] });
    await again.batch({ ...NOTHING, isListed: true });
    expect(await again.next()).toEqual([at("Hauptseite")]);
    const changed = article("Hauptseite", 1, 11);
    await again.batch({
      ...NOTHING,
      pages: [{ ...changed, page: { ...changed.page, text: "Neu" } }],
    });
    expect(await again.end()).toBe("ended");
    expect((await w.state()).report).toMatchObject({ added: 0, changed: 1, same: 1, gone: 1 });
  });

  describe("the licences of pictures that are there already (#822)", () => {
    const file = (name: string) => at(`Datei:${name}`);
    const shows = (hash: string, name: string, licence = "CC BY 4.0") =>
      `![Maske](picture:${hash})\\\n[${licence}](${file(name).replaceAll("(", "%28").replaceAll(")", "%29")})`;

    /** Two articles with pictures and one without are in use; an update is told the same list. */
    const updateOf = async (later?: readonly Named[]) => {
      const w = await siteWorld();
      const first = await begin(w);
      const named: Named[] = [
        ["Hauptseite", 1, 10],
        ["Bestellung", 2, 20],
        ["Rechnung", 3, 30],
      ];
      const articles = named.map((one) => listed(...one));
      await first.batch({ ...NOTHING, articles, isListed: true });
      const hashes: string[] = [];
      for (const one of [files.png, files.pngPalette])
        hashes.push((await first.picture(Buffer.from(one, "base64"))).hash);
      const [red = "", blue = ""] = hashes;
      const texts = [
        "Text",
        `${shows(red, "A_(1).png")}\n\n${shows(blue, "B.png")}`,
        shows(red, "A_(1).png"),
      ];
      const page = (which: number, text = texts[which] as string) => {
        const one = article(...(named[which] as Named));
        return { ...one, page: { ...one.page, text } };
      };
      expect(await first.batch({ ...NOTHING, pages: [page(0), page(1), page(2)] })).toBe("stored");
      await first.end();
      expect((await w.use(w.id)).status).toBe(200);
      // An update is another day: what it found unchanged is told by that.
      w.later(60_000);
      const update = await begin(w, true);
      const now = later?.map((one) => listed(...one)) ?? articles;
      await update.batch({ ...NOTHING, articles: now });
      await update.batch({ ...NOTHING, isListed: true });
      return { w, update, page, red, blue };
    };

    test("an article with pictures does not stay before they were asked for, and the container hears under which licences they stand", async () => {
      const { w, update } = await updateOf();
      const { addresses, kept } = (await update.nextRaw()).json;
      expect(addresses).toEqual([at("Bestellung"), at("Rechnung")]);
      const a = { text: "CC BY 4.0", address: file("A_%281%29.png") };
      expect(kept).toEqual([
        { address: at("Bestellung"), credits: [a, { ...a, address: file("B.png") }] },
        { address: at("Rechnung"), credits: [a] },
      ]);
      // One question is enough for both.
      expect(await w.progress()).toMatchObject({ left: 2, questions: 1 });
      // Only what was given out as unchanged can stay.
      expect(await update.batch({ ...NOTHING, stays: [at("Hauptseite")] })).toBe("batch");
      expect(await update.batch({ ...NOTHING, stays: addresses })).toBe("stored");
      expect(await update.end()).toBe("ended");
      expect((await w.state()).report).toMatchObject({ same: 3, changed: 0, picturesGone: 0 });
    });

    test("a moved article that could not be read has its old address again two updates later (#935)", async () => {
      const w = await siteWorld();
      const others: Named[] = [
        ["Hauptseite", 1, 10],
        ["Rechnung", 3, 30],
      ];
      /** A reading with this list, of which these are read; the others are as before, or cannot be read. */
      const update = async (
        named: readonly Named[],
        readNow: readonly Named[],
        unread?: string,
      ) => {
        w.later(60_000);
        const run = await begin(w, named.length === 3 && readNow.length < 3);
        const articles = named.map((one) => listed(...one));
        await run.batch({ ...NOTHING, articles });
        await run.batch({ ...NOTHING, isListed: true });
        const missing =
          unread === undefined ? [] : [{ listed: at(unread), code: "unreadable" as const }];
        const pages = readNow.map((one) => article(...one));
        expect(await run.batch({ ...NOTHING, pages, unread: missing })).toBe("stored");
        await run.end();
        expect((await w.use(w.id)).status).toBe(200);
      };
      const first: Named[] = [...others, ["Bestellung", 2, 20]];
      await update(first, first);
      const moved: Named[] = [...others, ["Bestellung_neu", 2, 21]];
      await update(moved, [], "Bestellung_neu");
      const old = `${w.id}/pages/${pageKey(at("Bestellung"))}`;
      expect((await w.call(w.expert, "GET", old)).status).toBe(410);
      // Nothing is left of the list but the one that waits.
      expect(await w.server.db.$count(knowledgeSitePages)).toBe(1);
      await update(moved, [], "Bestellung_neu");
      await update(moved, [["Bestellung_neu", 2, 21]]);
      const { json } = await w.call(w.expert, "GET", old);
      expect(json.original.url).toBe(at("Bestellung_neu"));
    });

    test("one that an Expert takes out for good meanwhile costs the others nothing", async () => {
      const { w, update } = await updateOf();
      const { addresses } = (await update.nextRaw()).json;
      const key = await w.addressOf(w.id, at("Rechnung"));
      expect((await w.call(w.expert, "DELETE", `${w.id}/pages/${key}`)).status).toBe(204);
      expect(await update.batch({ ...NOTHING, stays: addresses })).toBe("stored");
      expect(await update.end()).toBe("ended");
      expect((await w.state()).report).toMatchObject({ same: 2, removed: 1 });
    });

    test("an article that could not be read keeps its text and its other pictures, without the one that is not free any more (#902)", async () => {
      const { w, update, page, red, blue } = await updateOf();
      const [one, other] = [at("Bestellung"), at("Rechnung")];
      const out = [{ address: file("A_%281%29.png"), code: "picture-not-free" }];
      // Only for what was given out as unchanged.
      const foreign = { listed: at("Hauptseite"), files: out };
      expect(await update.batch({ ...NOTHING, without: foreign })).toBe("batch");
      expect(await update.batch({ ...NOTHING, without: { listed: one, files: out } })).toBe(
        "stored",
      );
      expect(await update.batch({ ...NOTHING, stays: [other] })).toBe("stored");
      expect(await update.end()).toBe("ended");
      const original = { kind: "web", url: one };
      expect((await w.state()).report).toMatchObject({
        ...{ same: 2, changed: 1, gone: 0, unread: {}, lost: { "picture-not-free": 1 } },
        ...{ picturesGone: 1, picturesGoneFrom: [{ key: pageKey(one), original }] },
      });
      const before = await w.addressOf(w.id, one);
      expect((await w.use(w.id)).status).toBe(200);
      expect(await w.addressOf(w.id, one)).toBe(before);
      const [row] = await w.server.db
        .select()
        .from(knowledgePages)
        .innerJoin(knowledgeStatePages, eq(knowledgeStatePages.page, knowledgePages.id))
        .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeStatePages.state))
        .where(and(eq(knowledgeStates.status, "live"), eq(knowledgePages.reference, one)));
      const { text, pictures, revision, lost, title, pageId } = row?.knowledge_pages ?? {};
      expect(text).toBe(shows(blue, "B.png"));
      expect({ pictures, revision, title, pageId, lost }).toEqual({
        ...{ pictures: [blue], revision: "20", title: "Bestellung", pageId: 2 },
        lost: [{ code: "picture-not-free", count: 1 }],
      });
      expect(page(2).page.text).toContain(red);

      // The next update asks for the licence of the picture that is left, and that one goes the same way.
      const again = async () => {
        w.later(60_000);
        const next = await begin(w, true);
        await next.batch({
          ...NOTHING,
          articles: [
            listed("Hauptseite", 1, 10),
            listed("Bestellung", 2, 20),
            listed("Rechnung", 3, 30),
          ],
        });
        await next.batch({ ...NOTHING, isListed: true });
        return next;
      };
      const second = await again();
      expect((await second.nextRaw()).json.kept[0]).toEqual({
        address: one,
        credits: [{ text: "CC BY 4.0", address: file("B.png") }],
      });
      const rest = [{ address: file("B.png"), code: "picture-no-licence" }];
      expect(await second.batch({ ...NOTHING, without: { listed: one, files: rest } })).toBe(
        "stored",
      );
      // One whose text shows no such picture stays as it is, and one an Expert has taken out meanwhile costs nothing.
      const key = await w.addressOf(w.id, other);
      expect((await w.call(w.expert, "DELETE", `${w.id}/pages/${key}`)).status).toBe(204);
      expect(await second.batch({ ...NOTHING, without: { listed: other, files: rest } })).toBe(
        "stored",
      );
      expect(await second.end()).toBe("ended");
      expect((await w.state()).report).toMatchObject({
        same: 1,
        changed: 1,
        removed: 1,
        picturesGone: 1,
      });
      await w.use(w.id);
      // Without a picture there is nothing left to ask for; the one that was taken out is only on the list of the wiki.
      expect(await (await again()).next()).toEqual([other]);
    });

    test("one that has changed and was not read keeps its old text and day, counts as not read, and loses the same pictures (#911)", async () => {
      const { w, update, blue } = await updateOf([
        ["Hauptseite", 1, 11],
        ["Bestellung", 2, 21],
        ["Rechnung", 3, 31],
      ]);
      const [one, other] = [at("Bestellung"), at("Rechnung")];
      const { kept, before } = (await update.nextRaw()).json;
      expect(kept).toEqual([]);
      const a = { text: "CC BY 4.0", address: file("A_%281%29.png") };
      expect(before).toEqual(
        expect.arrayContaining([
          { address: one, credits: [a, { ...a, address: file("B.png") }] },
          { address: other, credits: [a] },
        ]),
      );
      const out = [{ address: a.address, code: "picture-not-free" }];
      const without = { listed: one, files: out, unread: "unreadable" };
      expect(await update.batch({ ...NOTHING, without })).toBe("stored");
      // One the wiki does not have any more goes, whatever else is said of it.
      const gone = { listed: other, files: out, unread: "not-found" };
      expect(await update.batch({ ...NOTHING, without: gone })).toBe("stored");
      expect(await update.batch({ ...NOTHING, pages: [article("Hauptseite", 1, 11)] })).toBe(
        "stored",
      );
      expect(await update.end()).toBe("ended");
      const state = await w.state();
      expect(state.report).toMatchObject({
        ...{ unread: { unreadable: 1, "not-found": 1 }, same: 0, changed: 2, gone: 1 },
        ...{ picturesGone: 1, lost: { "picture-not-free": 1 } },
        unreadExamples: [{ reference: one }, { reference: other }],
      });
      const rows = await w.server.db
        .select()
        .from(knowledgeStatePages)
        .innerJoin(knowledgePages, eq(knowledgePages.id, knowledgeStatePages.page))
        .where(eq(knowledgePages.reference, one));
      expect(rows).toHaveLength(2);
      const [old, cut] = rows.sort((x, y) => x.knowledge_pages.id - y.knowledge_pages.id);
      expect(cut?.knowledge_pages).toMatchObject({
        ...{ text: shows(blue, "B.png"), pictures: [blue], revision: "20" },
      });
      expect(cut?.knowledge_state_pages).toMatchObject({
        readAt: old?.knowledge_state_pages.readAt,
        address: old?.knowledge_state_pages.address,
      });
      // Taken out for good meanwhile, it is missing from nothing any more.
      const key = await w.addressOf(w.id, one);
      expect((await w.call(w.expert, "DELETE", `${w.id}/pages/${key}`)).status).toBe(204);
      expect((await w.state()).report).toMatchObject({ changed: 1 });
      expect((await w.state()).report.unread).toEqual({ "not-found": 1 });
    });

    test("one that lacks pictures only for today is read once more by the next update, and not for ever (#924)", async () => {
      const w = await siteWorld();
      const one = at("Bestellung");
      const said = async (revision: number, onlyChanged = true) => {
        w.later(60_000);
        const run = await begin(w, onlyChanged);
        const articles = [listed("Hauptseite", 1, 10), listed("Bestellung", 2, revision)];
        await run.batch({ ...NOTHING, articles });
        await run.batch({ ...NOTHING, isListed: true });
        return run;
      };
      type Run = Awaited<ReturnType<typeof said>>;
      const finish = async (run: Run, more: object) => {
        expect(await run.batch({ ...NOTHING, ...more })).toBe("stored");
        expect(await run.end()).toBe("ended");
        const { report } = await w.state();
        expect((await w.use(w.id)).status).toBe(200);
        return report;
      };
      const first = await said(20, false);
      const { hash } = await first.picture(Buffer.from(files.png, "base64"));
      const lacks = (revision: number, text = shows(hash, "A.png")) => {
        const page = article("Bestellung", 2, revision);
        return { ...page, page: { ...page.page, text }, isOpen: true };
      };
      await finish(first, { pages: [article("Hauptseite", 1, 10), lacks(20)] });

      // Read once more, but it keeps what it has: the container is told so.
      const credits = [{ text: "CC BY 4.0", address: file("A.png") }];
      const second = await said(20);
      expect((await second.nextRaw()).json).toMatchObject({
        addresses: [one],
        kept: [{ address: one, credits, isOpen: true }],
        before: [],
      });
      expect(await w.progress()).toMatchObject({ left: 1, questions: 1 });
      // Read with its pictures in an update that comes to nothing, it is still open for the next one.
      const whole = lacks(20, `${shows(hash, "A.png")}\n\n${shows(hash, "B.png")}`);
      expect((await second.picture(Buffer.from(files.png, "base64"))).hash).toBe(hash);
      expect(await second.batch({ ...NOTHING, pages: [{ ...whole, isOpen: undefined }] })).toBe(
        "stored",
      );
      expect(await second.end()).toBe("ended");
      const refused = (await w.state()).id;
      expect(
        (await w.call(w.expert, "POST", `${w.id}/state/refuse`, { state: refused })).status,
      ).toBeLessThan(300);
      const retry = await said(20);
      expect((await retry.nextRaw()).json.kept).toMatchObject([{ address: one, isOpen: true }]);
      // The others did not come this time either. Nothing has changed by that, and now it rests.
      expect(await finish(retry, { pages: [lacks(20)] })).toMatchObject({ same: 2, changed: 0 });
      const third = await said(20);
      expect((await third.nextRaw()).json.kept).toEqual([{ address: one, credits }]);
      await finish(third, { stays: [one] });

      // With a change it gets the chance anew; it stays as it is when those it has would not come.
      await finish(await said(21), { pages: [lacks(21, `Neu\n\n${shows(hash, "A.png")}`)] });
      const fifth = await said(21);
      expect((await fifth.nextRaw()).json.kept).toMatchObject([{ isOpen: true }]);
      expect(await finish(fifth, { stays: [one] })).toMatchObject({ same: 2, changed: 0 });
      const sixth = await said(21);
      expect((await sixth.nextRaw()).json.kept).toEqual([{ address: one, credits }]);
      await finish(sixth, { stays: [one] });

      // Who has everything read again gives it the chance anew, also when nothing else has changed.
      const all = await said(21, false);
      expect((await all.picture(Buffer.from(files.png, "base64"))).hash).toBe(hash);
      const same = [article("Hauptseite", 1, 10), lacks(21, `Neu\n\n${shows(hash, "A.png")}`)];
      expect(await finish(all, { pages: same })).toMatchObject({ same: 2, changed: 0 });
      expect((await (await said(21)).nextRaw()).json.kept).toMatchObject([{ isOpen: true }]);
    });

    test("an open one that was not read stays open, also when one of its pictures has to go", async () => {
      const w = await siteWorld();
      const one = at("Bestellung");
      const first = await begin(w);
      await first.batch({ ...NOTHING, articles: [listed("Bestellung", 2, 20)], isListed: true });
      const { hash } = await first.picture(Buffer.from(files.png, "base64"));
      const page = article("Bestellung", 2, 20);
      const text = `${shows(hash, "A.png")}\n\n${shows(hash, "B.png")}`;
      await first.batch({
        ...NOTHING,
        pages: [{ ...page, page: { ...page.page, text }, isOpen: true }],
      });
      await first.end();
      await w.use(w.id);
      w.later(60_000);
      const next = await begin(w, true);
      await next.batch({ ...NOTHING, articles: [listed("Bestellung", 2, 20)] });
      await next.batch({ ...NOTHING, isListed: true });
      const out = [{ address: file("A.png"), code: "picture-not-free" }];
      const without = { listed: one, files: out, unread: "unreadable" };
      expect(await next.batch({ ...NOTHING, without })).toBe("stored");
      await next.end();
      const rows = await w.server.db.select().from(knowledgePages);
      expect(rows.map(({ revision, text }) => [revision, text.includes("A.png")])).toEqual([
        ["20+", true],
        ["20+", false],
      ]);
    });

    test("what its licence keeps out by now is counted with its page, for the update and once it is in use", async () => {
      const { w, update, page, blue } = await updateOf();
      const { page: one, listed: address } = page(1, shows(blue, "B.png"));
      const lost = [{ code: "picture-not-free", count: 2 }];
      // Of two that stay out only one was there before.
      const barred = [file("A_(1).png"), file("Neu.png")];
      expect(await update.picture(Buffer.from(files.pngPalette, "base64"))).toEqual({ hash: blue });
      const pages = [{ listed: address, page: { ...one, lost }, barred }];
      expect(await update.batch({ ...NOTHING, pages, stays: [at("Rechnung")] })).toBe("stored");
      await update.end();
      const original = { kind: "web", url: address };
      const from = [{ key: pageKey(address), original, title: "Bestellung" }];
      const gone = { picturesGone: 1, picturesGoneFrom: from };
      expect((await w.state()).report).toMatchObject({ same: 2, changed: 1, ...gone });
      const updates = async () => (await w.call(w.expert, "GET", `${w.id}/updates`)).json;
      expect((await updates()).picturesGone).toBeNull();
      await w.use(w.id);
      expect((await updates()).picturesGone).toEqual(gone);
    });
  });

  test("a look that speaks for another host is refused", async () => {
    const w = await siteWorld();
    for (const change of [
      { articles: "https://evil.example/x/$1" },
      { interface: "https://evil.example/api.php" },
      { home: "https://wiki.example.com:8443/wiki/A" },
    ]) {
      const asked = await w.site("POST", "/look", { start: MAIN, pictures: false });
      expect(asked.status).toBe(201);
      const { batch, end } = await w.take("other");
      expect(await batch({ ...FOUND, mediaWiki: { ...FOUND.mediaWiki, ...change } })).toBe("batch");
      await end({ outcome: "failed", reason: "error" });
      await w.server.app.knowledgeJobs.endAll();
    }
  });

  test("without that wish everything is read again", async () => {
    const w = await siteWorld();
    const first = await begin(w);
    await first.batch({ ...NOTHING, articles: [listed("Hauptseite", 1, 10)], isListed: true });
    await first.batch({ ...NOTHING, pages: [article("Hauptseite", 1, 10)] });
    await first.end();
    await w.use(w.id);
    const second = await begin(w);
    await second.batch({ ...NOTHING, articles: [listed("Hauptseite", 1, 10)], isListed: true });
    expect(await second.next()).toEqual([at("Hauptseite")]);
  });

  test("page by page: what is no article is done without a word, and none hides behind the title of another", async () => {
    const w = await siteWorld();
    const pages = { way: "pages", articles: WIKI.articles, language: "de", home: MAIN } as const;
    const found = { ...LOOKED, licences: ["https://licence.example.com/x"], mediaWiki: pages };
    const look = await w.look(found, MAIN);
    expect((await w.site("POST", "/start", { look, mediaWiki: CHOICE })).status).toBe(409);
    expect((await w.site("POST", "/start", { look })).status).toBe(200);
    const run = await w.take("wiki");
    expect(run.job.job.parameters).toMatchObject({ mediaWiki: pages });
    const others = ["bestellung", "Bestellung", "Diskussion:X", "Falsch", "Echt"].map(at);
    await run.batch({ ...NOTHING, pages: [article("Hauptseite", 1, 10)], found: others });
    const as = (title: string, asked: string, pageId: number) => ({
      ...article(title, pageId, 1),
      listed: at(asked),
    });
    // Asked for under another spelling it is one page; the other spelling is read as well, and is the same.
    await run.batch({
      ...NOTHING,
      pages: [as("Bestellung", "bestellung", 2)],
      skipped: [at("Diskussion:X")],
    });
    expect(await run.next()).toEqual(["Bestellung", "Falsch", "Echt"].map(at));
    await run.batch({
      ...NOTHING,
      pages: [as("Bestellung", "Bestellung", 2), as("Echt", "Falsch", 3)],
    });
    // The real one comes later and finds its address taken: it is counted.
    await run.batch({ ...NOTHING, pages: [as("Echt", "Echt", 4)] });
    expect(await run.end()).toBe("ended");
    expect(await w.state()).toMatchObject({ pages: 3, report: { unread: { unreadable: 1 } } });
    const [row] = await w.server.db.select().from(knowledgeSites);
    expect(row?.licence).toEqual({ name: null, address: "https://licence.example.com/x" });
  });

  test("page by page a link over a redirect leads to the article, whichever of the two came first (#836)", async () => {
    const w = await siteWorld();
    const mediaWiki = {
      way: "pages" as const,
      articles: WIKI.articles,
      language: "de",
      home: MAIN,
    };
    const look = await w.look({ ...LOOKED, mediaWiki }, MAIN);
    expect((await w.site("POST", "/start", { look })).status).toBe(200);
    const run = await w.take("wiki");
    const named = ["Order", "Auftrag", "Bestellung", "Fehlt"];
    const text = named.map((title) => `[dort](page:${pageKey(at(title))})`).join(" ");
    const main = article("Hauptseite", 1, 10);
    await run.batch({
      ...NOTHING,
      pages: [{ ...main, page: { ...main.page, text } }],
      found: named.slice(0, 3).map(at),
    });
    // The first brings the article under its own address, the others lead to one that is there.
    const order = article("Bestellung", 2, 20);
    for (const title of named.slice(0, 3))
      expect(await run.batch({ ...NOTHING, pages: [{ ...order, listed: at(title) }] })).toBe(
        "stored",
      );
    expect(await run.end()).toBe("ended");
    expect((await w.use(w.id)).status).toBe(200);
    const { json } = await w.call(w.expert, "GET", `${w.id}/pages/${pageKey(MAIN)}`);
    const links = json.links.map((one: { page: string; key: string }) => [one.page, one.key]);
    expect(new Map(links)).toEqual(
      new Map(named.slice(0, 3).map((title) => [pageKey(at(title)), pageKey(at("Bestellung"))])),
    );
    // Only the redirects are left of the list.
    const left = await w.server.db.select().from(knowledgeSitePages);
    expect(left.map(({ address }) => address).sort()).toEqual([at("Auftrag"), at("Order")]);
  });

  test("two articles with one title: the second keeps the address it was asked for under", async () => {
    const w = await siteWorld();
    const pages = { way: "pages", articles: WIKI.articles, language: "de", home: MAIN } as const;
    const look = await w.look({ ...LOOKED, mediaWiki: pages }, MAIN);
    await w.site("POST", "/start", { look });
    const run = await w.take("wiki");
    await run.batch({
      ...NOTHING,
      pages: [article("Hauptseite", 1, 10)],
      found: [at("Eins"), at("Zwei")],
    });
    const both = [2, 3].map((pageId, one) => ({
      ...article("Gleich", pageId, 1),
      listed: at(one === 0 ? "Eins" : "Zwei"),
    }));
    await run.batch({ ...NOTHING, pages: both });
    await run.end();
    const keys = (await w.server.db.select().from(knowledgeStatePages)).map(({ key }) => key);
    expect(keys.sort()).toEqual([at("Hauptseite"), at("Gleich"), at("Zwei")].map(pageKey).sort());
  });

  test("a site that is none cannot bring such a list", async () => {
    const w = await siteWorld();
    const run = await w.start();
    expect(await run.batch({ ...NOTHING, articles: [listed("Hauptseite", 1, 10)] })).toBe("batch");
  });
});

describe("for an update without a person (#663)", () => {
  const licence = { name: null, address: "https://licence.example.com/x" };

  /** The class as the schedule will use it, on the database and jobs of the server. */
  async function scheduled(hosts = ["wiki.example.com:443"]) {
    const w = await siteWorld();
    const rests: string[] = [];
    const { app, db } = w.server;
    const sites = new KnowledgeSites({
      ...{ db, entrance: app.knowledgeEntrance, jobs: app.knowledgeJobs, mostPages: 1000 },
      ...{ hosts: hosts as never, isConnected: async () => true, recordAudit: async () => {} },
      onRest: async (_state, how) => {
        rests.push(how);
        throw new Error("its own matter");
      },
    });
    return { ...w, sites, rests };
  }

  test("begins as the state in use was read, with nobody's name, and keeps the licence of this run", async () => {
    const w = await scheduled();
    expect(await w.sites.lastReading(w.id)).toBeNull();
    const first = await w.start();
    await first.batch({ ...NOTHING, licence });
    await first.batch({ ...NOTHING, pages: [read(START)] });
    await first.end();
    await w.use(w.id);
    const last = await w.sites.lastReading(w.id);
    expect(last).toMatchObject({
      start: START,
      pictures: false,
      pause: 1,
      licence,
      onlyChanged: false,
    });
    if (last === null) throw new Error("no reading");
    const state = await w.sites.begin(w.id, { kind: "schedule" }, { ...last, onlyChanged: true });
    const run = await w.take("wiki");
    expect(await run.next()).toEqual([START]);
    // It names none any more, and that is told from one that was not asked for.
    await run.batch({ ...NOTHING, licence: null });
    const [row] = await w.server.db
      .select()
      .from(knowledgeSites)
      .where(eq(knowledgeSites.state, state));
    expect(row).toMatchObject({ licence: null, onlyChanged: true });
    expect(await w.state()).toMatchObject({ preparedKind: "schedule", preparedBy: null });
  });

  test("not from a host that is allowed no more", async () => {
    const w = await scheduled(["other.example.com:443"]);
    const reading = {
      start: START,
      pictures: false,
      pause: 1,
      mediaWiki: null,
      licence: null,
      onlyChanged: false,
    };
    await expect(w.sites.begin(w.id, { kind: "schedule" }, reading)).rejects.toMatchObject({
      code: "knowledge_host_not_allowed",
    });
  });

  test("hears when a reading comes to rest, and what it does then changes nothing", async () => {
    const w = await scheduled();
    const rests: string[] = [];
    const { db, app } = w.server;
    const job = siteJob(db, app.knowledgeEntrance, async (_state, how) => {
      rests.push(how);
      throw new Error("its own matter");
    });
    const held = async () => {
      const [row] = await db
        .select()
        .from(knowledgeJobs)
        .where(and(eq(knowledgeJobs.kind, "site"), eq(knowledgeJobs.status, "running")));
      return row as NonNullable<typeof row>;
    };
    const run = await w.start();
    await run.batch({ ...NOTHING, pages: [read(START)] });
    expect(await job.end(await held(), "complete", async () => {})).toBe(true);
    await w.sites.pause(w.id).catch(() => {});
    expect(rests).toEqual(["complete"]);
    await app.knowledgeJobs.endAll();
    const { id } = await w.state();
    await w.call(w.expert, "POST", `${w.id}/state/refuse`, { state: id });
    const second = await w.start();
    await second.batch({ ...NOTHING, closed: { closed: "robots" } });
    expect(await job.end(await held(), "complete", async () => {})).toBe(true);
    expect(await job.end(await held(), "failed", async () => {})).toBe(true);
    expect(rests).toEqual(["complete", "closed", "failed"]);
    await w.sites.pause(w.id);
    expect(w.rests).toEqual(["stopped"]);
  });
});

test("a page stands below the nearest folder that is a page, however that is written", () => {
  const start = "https://a.example/d/";
  const tree = (...paths: string[]) => {
    const all = [start, ...paths.map((path) => start + path)].map((reference) => ({
      key: reference,
      reference,
    }));
    return Object.fromEntries(
      [...parentsByAddress(start, all)].map(([key, up]) => [
        key.slice(start.length),
        up?.slice(start.length) ?? null,
      ]),
    );
  };
  expect(
    tree("a", "a/b", "a/b/c/d", "e/", "e/f/", "g/index.html", "g/h.html", "i.html", "i/j", "k/l"),
  ).toEqual({
    "": null,
    a: "",
    "a/b": "a",
    "a/b/c/d": "a/b",
    "e/": "",
    "e/f/": "e/",
    "g/index.html": "",
    "g/h.html": "g/index.html",
    "i.html": "",
    "i/j": "i.html",
    "k/l": "",
  });
});

test("an address with hundreds of folders costs no more than others: fifty of them are looked at", () => {
  // Without that limit five thousand such addresses took half a minute. No clock here: a busy machine says nothing about it.
  const start = "https://a.example/d/";
  const top = `${start}top`;
  const below = (folders: number) => `${top}/${"x/".repeat(folders - 1)}page`;
  const [near, far] = [below(50), below(51)];
  const tree = parentsByAddress(
    start,
    [start, top, near, far, below(480)].map((reference) => ({ key: reference, reference })),
  );
  expect(tree.get(near)).toBe(top);
  expect(tree.get(far)).toBe(start);
  expect(tree.get(below(480))).toBe(start);
});
