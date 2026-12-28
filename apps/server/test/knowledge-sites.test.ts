// Reading a site on the internet into a prepared state (#662), with this file in the place of the container: what a person may start, what the container is asked
// for, and that nothing it says gets around the list.
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  type KnowledgeJobOffer,
  type KnowledgeSiteLooked,
} from "@c4visual/api-contract";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  knowledgeJobs,
  knowledgeSitePages,
  knowledgeSites,
  knowledgeStatePages,
  knowledgeStates,
} from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { parentsByAddress } from "../src/knowledge/tree.ts";
import { KnowledgeSites, siteJob } from "../src/knowledge-jobs/sites.ts";
import { buildInfo } from "../src/version.ts";
import * as files from "./fixtures/pictures.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { knowledgeWorld, page } from "./knowledge-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const TOKEN = "knowledge-test-credential-0123456789";
const START = "https://wiki.example.com/doku/";
const LOOKED: KnowledgeSiteLooked = {
  title: "Wiki",
  pages: 3,
  onlyQueries: false,
  licences: [],
  pause: 1,
  reservations: true,
  pictureHosts: [],
  mediaWiki: null,
};
const NOTHING = { pages: [], unread: [], found: [] };

const read = (listed: string, change: Parameters<typeof page>[1] = {}, address = listed) => ({
  listed,
  page: {
    ...page(address, {
      original: { kind: "web", url: address },
      title: `Seite ${address.slice(START.length)}`,
    }),
    ...change,
  },
});

async function siteWorld(options: { hosts?: string[]; limits?: { pages: number } } = {}) {
  let now = new Date("2026-12-28T08:00:00Z");
  const w = await knowledgeWorld(startServer, {
    container: TOKEN,
    hosts: options.hosts ?? ["wiki.example.com:443"],
    now: () => now,
    ...(options.limits === undefined ? {} : { limits: options.limits }),
  });
  /** A request as the container sends it. */
  const ask = async (url: string, body: unknown, lease?: string) => {
    const isPicture = Buffer.isBuffer(body);
    const answer = await w.server.app.inject({
      method: "POST",
      url,
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [KNOWLEDGE_VERSION_HEADER]: buildInfo().version,
        "content-type": isPicture ? "application/octet-stream" : "application/json",
        ...(lease === undefined ? {} : { [KNOWLEDGE_LEASE_HEADER]: lease }),
      },
      payload: isPicture ? body : JSON.stringify(body),
    });
    return { status: answer.statusCode, json: answer.body === "" ? undefined : answer.json() };
  };
  const { id } = await w.source();
  const site = (method: "GET" | "POST", step = "", body?: unknown, who = w.expert) =>
    w.call(who, method, `${id}/site${step}`, body);
  /** Connects the container; a job that waits is taken. */
  const take = async (lane: "wiki" | "other") => {
    const job: KnowledgeJobOffer = (await ask(KNOWLEDGE_JOBS_PATHS.wait, { lane })).json;
    const at = (path: string, number = 1) =>
      path.replace(":id", job.id).replace(":number", String(number));
    let number = job.next;
    return {
      job,
      next: async (): Promise<string[]> =>
        (await ask(at(KNOWLEDGE_JOBS_PATHS.next), {}, job.lease)).json.addresses,
      nextRaw: () => ask(at(KNOWLEDGE_JOBS_PATHS.next), {}, job.lease),
      batch: async (body: object, again = 0) => {
        const answer = await ask(at(KNOWLEDGE_JOBS_PATHS.batch, number - again), body, job.lease);
        if (answer.status === 200 && again === 0) number++;
        return answer.status === 200 ? "stored" : answer.json.refused;
      },
      picture: async (bytes: Buffer) =>
        (await ask(at(KNOWLEDGE_JOBS_PATHS.picture), bytes, job.lease)).json,
      end: async (body: object = { outcome: "done" }) => {
        const answer = await ask(at(KNOWLEDGE_JOBS_PATHS.end), body, job.lease);
        return answer.status === 200 ? "ended" : answer.json.refused;
      },
    };
  };
  const connect = async () => {
    // Without a job the request would wait for one.
    await w.server.app.knowledgeJobs.addSelfTest(null);
    const { end } = await take("other");
    await end({ outcome: "failed", reason: "error" });
    await w.server.app.knowledgeJobs.endAll();
  };
  const look = async (body: object = LOOKED, start = START, pictures = false) => {
    const asked = await site("POST", "/look", { start, pictures });
    if (asked.status !== 201) throw new Error(JSON.stringify(asked.json));
    const { batch, end } = await take("other");
    expect([await batch(body), await end()]).toEqual(["stored", "ended"]);
    return asked.json.id as string;
  };
  const start = async (pictures = false) => {
    const started = await site("POST", "/start", { look: await look(LOOKED, START, pictures) });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    return take("wiki");
  };
  await connect();
  return {
    ...{ ...w, id, site, take, look, start },
    progress: async () => (await site("GET")).json.progress,
    state: async () => (await w.call(w.expert, "GET", `${id}/state`)).json,
    now: () => now,
    later: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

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

test("an address with hundreds of folders costs no more than others", () => {
  const deep = Array.from(
    { length: 5000 },
    (_, at) => `https://a.example/d/${at}/${"x/".repeat(480)}`,
  );
  const start = performance.now();
  parentsByAddress(
    "https://a.example/d/",
    deep.map((reference) => ({ key: reference, reference })),
  );
  // Half a minute before there was a limit.
  expect(performance.now() - start).toBeLessThan(3000);
});
