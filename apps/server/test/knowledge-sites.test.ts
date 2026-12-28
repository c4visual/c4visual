// Reading a site on the internet into a prepared state (#662), with this file in the place of the container: what a person may start, what the container is asked
// for, and that nothing it says gets around the list.
import {
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  type KnowledgeJobOffer,
  type KnowledgeSiteLooked,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import {
  knowledgeSitePages,
  knowledgeSites,
  knowledgeStatePages,
  knowledgeStates,
} from "../src/db/schema.ts";
import { pageKey } from "../src/knowledge/entrance.ts";
import { KnowledgeTidy } from "../src/knowledge/tidy.ts";
import { parentsByAddress } from "../src/knowledge/tree.ts";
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
      parameters: { start: START, pictures: false, hasRead: false },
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
