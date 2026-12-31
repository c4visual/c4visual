// Reading a site again, by a click or by a schedule (#663): when it begins, what it waits for, and when it goes live by itself.
import { and, eq, sql } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { knowledgeSites, knowledgeSources, knowledgeStates } from "../src/db/schema.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { NOTHING, read, START, siteWorld } from "./knowledge-site-world.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const DAY = 24 * 60 * 60_000;
const ALL = ["", "a", "b", "c"];

/** A wiki of four pages, read and in use. The clock stays in the past: a session of the tests ends an hour from the real time. */
async function world(licence: string | null = "https://licence.example/by") {
  const w = await siteWorld(startServer, { now: "2024-03-01T08:00:00Z" });
  const updates = w.server.app.knowledgeUpdates;
  type Run = Awaited<ReturnType<typeof w.take>>;
  /** The container reads these pages of the site and ends. */
  const readAll = async (
    run: Run,
    paths: readonly string[] = ALL,
    of: { licence?: string | null; text?: string } = {},
  ) => {
    const named = of.licence === undefined ? licence : of.licence;
    const page = (path: string) => read(START + path, { text: of.text ?? `Text von ${path}` });
    await run.batch({
      ...NOTHING,
      licence: named === null ? null : { name: null, address: named },
      pages: [page("")],
      found: paths.slice(1).map((path) => START + path),
    });
    if (paths.length > 1) await run.batch({ ...NOTHING, pages: paths.slice(1).map(page) });
    return run.end();
  };
  const at = (method: "GET" | "PUT" | "POST", body?: unknown, step = "", who = w.expert) =>
    w.call(who, method, `${w.id}/updates${step}`, body);
  const about = async () => (await at("GET")).json;
  const every = (rhythm: "weekly" | "monthly" | null) => at("PUT", { every: rhythm });
  const click = (all = false) => at("POST", { all }, "/start");
  const states = async () =>
    (
      await w.server.db
        .select({ status: knowledgeStates.status, by: knowledgeStates.preparedKind })
        .from(knowledgeStates)
        .where(eq(knowledgeStates.source, w.id))
        .orderBy(knowledgeStates.createdAt)
    ).map(({ status, by }) => `${status} ${by}`);
  const live = async () =>
    (await w.call(w.expert, "GET", w.id)).json.details.live as { state: string; pages: number };
  const waiting = async () =>
    (await w.call(w.expert, "GET", "/api/v1/refs/main/waiting?for=experts")).json.entries.map(
      ({ why }: { why: string }) => why,
    );
  await readAll(await w.start());
  await w.use(w.id);
  /** Some time goes by, and the container is still there. */
  const later = async (days: number) => {
    w.later(days * DAY);
    await w.connect();
  };
  /** As if the container had read all pages: for what comes after the end alone. */
  const fill = async (state: string) => {
    await w.server.db
      .update(knowledgeSites)
      .set({ licence: licence === null ? null : { name: null, address: licence } })
      .where(eq(knowledgeSites.state, state));
    const pages = ALL.map((path) => read(START + path).page);
    await w.entrance.addBatch(state, 1, { pages, stays: [], unread: [] });
  };
  return {
    ...w,
    fill,
    alone: w.later,
    updates,
    readAll,
    at,
    about,
    every,
    click,
    states,
    live,
    waiting,
    later,
  };
}

describe("the schedule", () => {
  test("is off until an Expert sets it, and begins on its day by itself what was read before", async () => {
    const w = await world();
    const off = {
      every: null,
      dueAt: null,
      waitsFor: null,
      haltedSince: null,
      open: null,
      held: null,
      picturesGone: null,
    };
    expect(await w.about()).toEqual({ canUpdate: true, byRevision: false, ...off });
    expect((await w.at("PUT", { every: "weekly" }, "", w.viewer)).status).toBe(403);
    expect((await w.at("PUT", { every: "daily" })).status).toBe(400);
    expect((await w.every("weekly")).json.dueAt).toBe("2024-03-08T08:00:00.000Z");
    // The same choice again does not move the day.
    await w.later(3);
    expect((await w.every("weekly")).json.dueAt).toBe("2024-03-08T08:00:00.000Z");
    await w.updates.run();
    expect(await w.states()).toEqual(["live person"]);

    await w.later(4);
    await w.updates.run();
    expect(await w.states()).toEqual(["live person", "filling schedule"]);
    const run = await w.take("wiki");
    expect(run.job.job.parameters).toMatchObject({ start: START, hasRead: false });
    expect((await w.about()).dueAt).toBe("2024-03-15T08:00:00.000Z");
    const before = (await w.live()).state;
    await w.readAll(run, [...ALL, "d"]);
    expect(await w.states()).toEqual(["gone person", "live schedule"]);
    const { state, pages } = await w.live();
    expect([state === before, pages]).toEqual([false, 5]);

    expect((await w.every(null)).json).toMatchObject(off);
    await w.later(30);
    await w.updates.run();
    expect(await w.states()).toHaveLength(2);
    const admin = await sessionFor(w.server, [{ role: "admin" }]);
    const { events } = (await w.call(admin, "GET", "/api/v1/admin/audit?limit=50")).json;
    const told = events
      .filter(({ type }: { type: string }) => type === "knowledge-source")
      .map((event: { knowledgeSource: { action: string }; actor: unknown }) => [
        event.knowledgeSource.action,
        event.actor === null ? "nobody" : "a person",
      ])
      .slice(0, 5);
    expect(told).toEqual([
      ["schedule", "a person"],
      ["use", "nobody"],
      ["update-site", "nobody"],
      ["schedule", "a person"],
      ["use", "a person"],
    ]);
  });

  test("what is due waits for the container, and runs once afterwards, however long that took", async () => {
    const w = await world();
    await w.every("weekly");
    w.alone(23 * DAY);
    await w.updates.run();
    expect(await w.about()).toMatchObject({ waitsFor: "container" });
    expect(await w.states()).toEqual(["live person"]);
    expect(await w.waiting()).toEqual(["due"]);
    await w.connect();
    expect(await w.about()).toMatchObject({ waitsFor: "look" });
    await w.updates.run();
    await w.readAll(await w.take("wiki"));
    await w.updates.run();
    expect(await w.states()).toEqual(["gone person", "live schedule"]);
    // Three weeks were missed; the next one counts from today.
    expect(await w.about()).toMatchObject({ waitsFor: null, dueAt: "2024-03-31T08:00:00.000Z" });
    expect(await w.waiting()).toEqual([]);
  });

  test("it waits for a prepared state and for another site, the longest due first", async () => {
    const w = await world();
    await w.every("weekly");
    const open = await w.entrance.open(w.id, w.by(), { uploaded: false });
    await w.later(8);
    await w.updates.run();
    expect(await w.about()).toMatchObject({ waitsFor: "state" });
    await w.call(w.expert, "POST", `${w.id}/state/refuse`, { state: open });

    // Two are due at once: the longer one goes first, the other after it.
    const second = (await w.source("Zweites")).id;
    const [first] = await w.server.db.select().from(knowledgeSites);
    const other = await w.prepare(second, [{ pages: [read(START).page], stays: [], unread: [] }]);
    if (first === undefined) throw new Error("no reading");
    await w.server.db.insert(knowledgeSites).values({ ...first, state: other });
    await w.use(second);
    const dueAt = new Date("2024-03-02T00:00:00Z");
    await w.server.db
      .update(knowledgeSources)
      .set({ updateEvery: "monthly", updateDueAt: dueAt })
      .where(eq(knowledgeSources.id, second));
    await w.updates.run();
    expect(await w.about()).toMatchObject({ waitsFor: "busy" });
    const reads = await w.take("wiki");
    await w.readAll(reads, [""]);
    await w.updates.run();
    expect(await w.states()).toContain("filling schedule");
    await w.readAll(await w.take("wiki"));
    expect((await w.about()).waitsFor).toBeNull();
  });

  test("a host the admin does not allow any more is not asked", async () => {
    const w = await world();
    await w.every("weekly");
    await w.server.db
      .update(knowledgeSites)
      .set({ start: "https://andere.example/" })
      .where(eq(knowledgeSites.state, (await w.live()).state));
    await w.later(8);
    await w.updates.run();
    expect(await w.about()).toMatchObject({ waitsFor: "host" });
    expect((await w.click()).json.code).toBe("knowledge_host_not_allowed");
  });

  test("a source that has ended, or whose pages came in differently, has none", async () => {
    const w = await world();
    await w.every("monthly");
    const facts = { ...w.FACTS, name: "Wiki" };
    await w.call(w.expert, "PUT", w.id, { ...facts, ended: true });
    await w.later(40);
    await w.updates.run();
    expect(await w.states()).toEqual(["live person"]);
    expect(await w.about()).toMatchObject({ canUpdate: false });
    expect([(await w.every("weekly")).json.code, (await w.click()).json.code]).toEqual([
      "conflict",
      "conflict",
    ]);
    const { id } = await w.source("Dateien", "element:erp", "files");
    expect((await w.call(w.expert, "GET", `${id}/updates`)).status).toBe(404);
  });

  test("a reading that the site ended waits for an Expert, until the next day begins anew", async () => {
    const w = await world();
    await w.every("weekly");
    await w.later(8);
    await w.updates.run();
    const run = await w.take("wiki");
    await run.batch({ ...NOTHING, closed: { closed: "robots" } });
    await run.end();
    expect(await w.waiting()).toEqual(["halted"]);
    await w.updates.run();
    expect(await w.states()).toEqual(["live person", "filling schedule"]);
    await w.later(8);
    await w.updates.run();
    expect(await w.states()).toEqual(["live person", "gone schedule", "filling schedule"]);
    // The site said no, and an Expert has not seen to it: that stays to be read while the next attempt runs.
    expect(await w.waiting()).toEqual(["halted"]);
    expect((await w.about()).haltedSince).toBe("2024-03-09T08:00:00.000Z");
    await w.readAll(await w.take("wiki"));
    expect((await w.states()).at(-1)).toBe("live schedule");
    expect([await w.waiting(), (await w.about()).haltedSince]).toEqual([[], null]);
  });

  test.each(["click", "schedule"])("what came to nothing goes with a: %s", async (act) => {
    const w = await world();
    await w.every("weekly");
    await w.server.db
      .update(knowledgeSources)
      .set({ updateHaltedAt: new Date("2024-02-01T00:00:00Z") })
      .where(eq(knowledgeSources.id, w.id));
    expect(await w.waiting()).toEqual(["halted"]);
    await (act === "click" ? w.click() : w.every(null));
    expect(await w.waiting()).toEqual([]);
  });

  test("a reading that a person let go on stays theirs when it stops again", async () => {
    const w = await world();
    await w.every("weekly");
    await w.later(8);
    await w.updates.run();
    const stop = async () => {
      const run = await w.take("wiki");
      await run.batch({ ...NOTHING, closed: { closed: "unreachable" } });
      await run.end();
    };
    await stop();
    expect((await w.site("POST", "/continue")).status).toBe(200);
    await stop();
    await w.later(8);
    await w.updates.run();
    expect(await w.states()).toEqual(["live person", "filling schedule"]);
    expect(await w.about()).toMatchObject({ waitsFor: "state" });
  });

  test("asks a MediaWiki only for what has changed, but for „Alles neu lesen“", async () => {
    const w = await world();
    const mediaWiki = {
      ...{ way: "interface" as const, interface: "https://wiki.example.com/api.php", home: null },
      ...{ articles: "https://wiki.example.com/doku/$1", language: "de" },
      ...{ nameSpaces: [0], languages: [], coveredBy: null },
    };
    await w.server.db.update(knowledgeSites).set({ mediaWiki });
    expect((await w.about()).byRevision).toBe(true);
    const onlyChanged = async () => {
      const state = await w.state();
      const [row] = await w.server.db
        .select({ onlyChanged: knowledgeSites.onlyChanged })
        .from(knowledgeSites)
        .where(eq(knowledgeSites.state, state.id));
      await w.server.app.knowledgeJobs.endAll();
      await w.call(w.expert, "POST", `${w.id}/state/refuse`, { state: state.id });
      return row?.onlyChanged;
    };
    expect((await w.click(true)).status).toBe(200);
    expect(await onlyChanged()).toBe(false);
    await w.click();
    expect(await onlyChanged()).toBe(true);
    await w.every("weekly");
    await w.later(8);
    await w.updates.run();
    expect(await onlyChanged()).toBe(true);
  });

  test("a reading that a person has stopped stays theirs", async () => {
    const w = await world();
    await w.every("weekly");
    await w.later(8);
    await w.updates.run();
    await w.site("POST", "/pause");
    await w.later(8);
    await w.updates.run();
    expect(await w.about()).toMatchObject({ waitsFor: "state" });
    expect((await w.states()).at(-1)).toBe("filling schedule");
    expect(await w.waiting()).toEqual(["halted"]);
  });
});

describe("a finished update", () => {
  test("that an Expert started goes live by itself and moves the day of the schedule", async () => {
    const w = await world();
    await w.every("weekly");
    await w.later(2);
    expect((await w.at("POST", { all: false }, "/start", w.viewer)).status).toBe(403);
    const started = await w.click();
    expect([started.status, started.json.dueAt]).toEqual([200, "2024-03-10T08:00:00.000Z"]);
    expect((await w.click()).json.code).toBe("knowledge_state_open");
    await w.readAll(await w.take("wiki"), ["", "a"]);
    // Half of the pages is not fewer than half.
    expect(await w.states()).toEqual(["gone person", "live person"]);
    expect((await w.live()).pages).toBe(2);
  });

  test("with fewer than half of the pages waits, and nothing in use has changed", async () => {
    const w = await world();
    await w.click();
    const before = await w.live();
    await w.readAll(await w.take("wiki"), [""]);
    // It names the state it is about, so that nobody takes it for the reason of another one (#998).
    expect(await w.about()).toMatchObject({
      ...{ open: (await w.state()).id, settling: false, held: { for: ["fewer-pages"] } },
    });
    expect(await w.live()).toEqual(before);
    expect(await w.waiting()).toEqual(["decide"]);
    // Looked at once: the next look leaves it alone, and an Expert may use it all the same.
    await w.updates.run();
    expect(await w.states()).toEqual(["live person", "complete person"]);
    expect((await w.use(w.id)).status).toBe(200);
    expect((await w.live()).pages).toBe(1);
  });

  test("under another licence asks for the basis again, and the answer holds from then on", async () => {
    const w = await world();
    await w.click();
    await w.readAll(await w.take("wiki"), ALL, { licence: "https://licence.example/nc" });
    expect((await w.about()).held).toEqual({
      isUpdate: true,
      for: ["licence"],
      licenceBefore: { name: null, address: "https://licence.example/by" },
      licenceNow: { name: null, address: "https://licence.example/nc" },
    });
    expect((await w.use(w.id)).json.code).toBe("knowledge_answers_missing");
    const { id: state, changedAt, live } = await w.state();
    const basis = { basis: "consent", text: "Mail vom 1. März" };
    const used = await w.call(w.expert, "POST", `${w.id}/state/use`, {
      ...{ state, changedAt, live, basis },
    });
    expect(used.json.details.maintenance.basis).toMatchObject(basis);
    // The next one compares with this licence. One that is named no more is another one, too.
    await w.click();
    await w.readAll(await w.take("wiki"), ALL, { licence: "https://licence.example/nc" });
    expect((await w.states()).at(-1)).toBe("live person");
    await w.click();
    await w.readAll(await w.take("wiki"), ALL, { licence: null });
    expect((await w.about()).held).toMatchObject({ for: ["licence"], licenceNow: null });
  });

  test("under the licence it had is not used with another basis (#1000)", async () => {
    const w = await world();
    const about = async () => (await w.call(w.expert, "GET", w.id)).json.details;
    const { basis: before } = (await about()).maintenance;
    await w.click();
    // Stopped, so that it waits for an Expert though the licence is the same.
    await w.fill((await w.state()).id);
    await w.entrance.end((await w.state()).id, "stopped");
    await w.updates.run();
    expect((await w.about()).held?.for ?? []).not.toContain("licence");
    const { id: state, changedAt, live } = await w.state();
    const use = (more: object) =>
      w.call(w.expert, "POST", `${w.id}/state/use`, { state, changedAt, live, ...more });
    const refused = await use({ basis: { basis: "consent", text: "Mail vom 1. März" } });
    expect([refused.status, refused.json.code]).toEqual([409, "knowledge_state_changed"]);
    expect((await about()).maintenance).toMatchObject({ basis: before, open: { id: state } });
    expect((await use({})).status).toBe(200);
    expect((await about()).maintenance.basis).toEqual(before);
  });

  test("with new text where a page was once taken out for good waits", async () => {
    const w = await world();
    await w.click();
    const { id, report } = await w.state();
    await w.take("wiki");
    await w.fill(id);
    await w.entrance.end(id, "complete");
    await w.server.db
      .update(knowledgeStates)
      .set({ report: { ...report, samePlace: 1 } })
      .where(eq(knowledgeStates.id, id));
    await w.updates.run();
    expect((await w.about()).held.for).toEqual(["same-place"]);
  });

  test("that a limit ended asks for the basis as well when the licence is another one", async () => {
    const w = await world();
    await w.click();
    const run = await w.take("wiki");
    const licence = { name: null, address: "https://licence.example/nc" };
    await run.batch({ ...NOTHING, licence, pages: [read(START)] });
    const { id } = await w.state();
    await w.entrance.end(id, "stopped", "limit-pages");
    // Also before anybody has looked at it.
    expect((await w.use(w.id)).json.code).toBe("knowledge_answers_missing");
    await w.updates.run();
    expect((await w.about()).held).toMatchObject({ for: ["fewer-pages", "licence"] });
  });

  test("whose site did not tell its licence is not taken for one that told the same", async () => {
    const w = await world();
    await w.click();
    const run = await w.take("wiki");
    const found = ["a", "b", "c"].map((path) => START + path);
    await run.batch({ ...NOTHING, unread: [{ listed: START, code: "not-found" }], found });
    await run.batch({ ...NOTHING, pages: found.map((address) => read(address)) });
    await run.end();
    expect((await w.about()).held).toMatchObject({ for: ["licence"], licenceNow: null });
  });

  test("of a source whose original does not exist any more takes nothing away by itself", async () => {
    const w = await world();
    await w.click();
    await w.call(w.expert, "PUT", w.id, { ...w.FACTS, name: "Wiki", ended: true });
    await w.readAll(await w.take("wiki"), ["", "a"]);
    expect((await w.about()).held).toMatchObject({ for: ["ended"] });
    expect((await w.live()).pages).toBe(4);
  });

  test("that a limit ended is incomplete and waits", async () => {
    const w = await world();
    await w.click();
    const { id } = await w.state();
    await w.take("wiki");
    await w.entrance.end(id, "stopped", "limit-pages");
    await w.updates.run();
    expect(await w.states()).toEqual(["live person", "stopped person"]);
    expect(await w.waiting()).toEqual(["decide"]);
  });

  test("whose end nobody heard is settled by the next look, and a first reading never goes live by itself", async () => {
    const w = await world();
    await w.click();
    const { id } = await w.state();
    await w.take("wiki");
    await w.fill(id);
    // As after a restart between the end and what follows it.
    await w.entrance.end(id, "complete");
    expect(await w.states()).toEqual(["live person", "complete person"]);
    expect(await w.waiting()).toEqual([]);
    // Nobody is asked about it before that, or the reasons to look twice would be missing (#998).
    expect(await w.about()).toMatchObject({ settling: true, held: null });
    // But not for ever, should it never succeed.
    await w.server.db.execute(sql`
      update knowledge_states set ended_at = ended_at - interval '10 minutes' where status = 'complete'`);
    expect(await w.about()).toMatchObject({ settling: false, held: null });
    await w.updates.run();
    expect(await w.states()).toEqual(["gone person", "live person"]);

    await w.server.app.knowledgeJobs.endAll();
    await w.readAll(await w.start());
    await w.updates.run();
    expect((await w.states()).at(-1)).toBe("complete person");
    const isUpdate = eq(knowledgeSites.isUpdate, true);
    const [first] = await w.server.db
      .select({ heldFor: knowledgeSites.heldFor })
      .from(knowledgeSites)
      .innerJoin(knowledgeStates, eq(knowledgeStates.id, knowledgeSites.state))
      .where(and(eq(knowledgeStates.status, "complete"), isUpdate));
    expect(first).toBeUndefined();
  });
});

describe("a site that a person has read again by „Seiten aus dem Internet lesen“ (#1017)", () => {
  const [BY, NC] = ["https://licence.example/by", "https://licence.example/nc"];
  const named = (address: string | null) => (address === null ? null : { name: null, address });
  const basis = { basis: "consent", text: "Mail vom 1. März" };
  /** What the server asks for, and what the page is told: both by the same rule, or the person is stuck. */
  const use = async (
    w: Awaited<ReturnType<typeof world>>,
    isAsked: boolean,
    why = isAsked ? ["licence"] : [],
  ) => {
    const { held } = await w.about();
    expect(held?.for ?? []).toEqual(why);
    const { id: state, changedAt, live } = await w.state();
    const send = (more: object) =>
      w.call(w.expert, "POST", `${w.id}/state/use`, { state, changedAt, live, ...more });
    const [without, withBasis] = [() => send({}), () => send({ basis })];
    // First what the page would not send.
    const refused = await (isAsked ? without() : withBasis());
    expect([refused.status, refused.json.code]).toEqual(
      isAsked ? [422, "knowledge_answers_missing"] : [409, "knowledge_state_changed"],
    );
    const used = await (isAsked ? withBasis() : without());
    expect(used.status, JSON.stringify(used.json)).toBe(200);
    return { held, basis: used.json.details.maintenance.basis };
  };

  test("asks for the basis under another licence, says both, and the next reading compares with this one", async () => {
    const w = await world(BY);
    await w.readAll(await w.start(), ALL, { licence: NC });
    const { held, basis: now } = await use(w, true);
    expect(held).toEqual({
      ...{ isUpdate: false, for: ["licence"], licenceBefore: named(BY), licenceNow: named(NC) },
    });
    expect(now).toMatchObject(basis);
    await w.readAll(await w.start(), ALL, { licence: NC });
    expect((await use(w, false)).basis).toMatchObject(basis);
    // And an update after it, which goes live by itself.
    await w.click();
    await w.readAll(await w.take("wiki"), ALL, { licence: NC });
    expect((await w.states()).at(-1)).toBe("live person");
  });

  test.each([
    ["none before, one now", null, BY, true],
    ["one before, none now", BY, null, true],
    ["none before and none now", null, null, false],
    ["the same", BY, BY, false],
  ])("%s", async (_, before, now, isAsked) => {
    const w = await world(before);
    await w.readAll(await w.start(), ALL, { licence: now });
    await use(w, isAsked);
  });

  test("a licence that has neither name nor address is none", async () => {
    const w = await world(null);
    await w.readAll(await w.start());
    await w.server.db.update(knowledgeSites).set({ licence: { name: null, address: null } });
    const [live] = await w.server.db
      .select({ state: knowledgeSources.liveState })
      .from(knowledgeSources);
    await w.server.db
      .update(knowledgeSites)
      .set({ licence: null })
      .where(eq(knowledgeSites.state, live?.state as string));
    await use(w, false);
  });

  // Over its interface a MediaWiki names both, page by page only the address.
  const [X, Y] = [BY, NC];
  const site = new URL(START).origin;
  const overInterface = {
    ...{ way: "interface" as const, interface: `${site}/api.php`, articles: `${START}$1` },
    ...{ nameSpaces: [0], languages: [], language: null, home: null, coveredBy: null },
  };
  const told = (name: string | null, address: string | null) => ({
    licence: { name, address },
    mediaWiki: name === null ? null : overInterface,
  });
  const withoutName = (address: string | null) => ({
    ...{ licence: { name: null, address }, mediaWiki: overInterface },
  });
  type Told = ReturnType<typeof told>;
  /** A wiki whose state in use was told this. */
  const inUse = async (before: Told) => {
    const w = await world();
    await w.server.db.update(knowledgeSites).set(before);
    return w;
  };
  const readUnder = async (w: Awaited<ReturnType<typeof world>>, now: Told) => {
    await w.readAll(await w.start());
    const { id } = await w.state();
    await w.server.db.update(knowledgeSites).set(now).where(eq(knowledgeSites.state, id));
  };

  test.each([
    ["page by page the name is missing now", told("A", X), told(null, X), false],
    ["page by page the name was missing before", told(null, X), told("A", X), false],
    ["over the interface it is missing now", told("A", X), withoutName(X), true],
    ["over the interface it was missing before", withoutName(X), told("A", X), true],
    ["missing both ways", withoutName(X), told(null, X), false],
    ["two names at one address", told("A", X), told("B", X), true],
    ["a name on one side, and another address", told("A", X), told(null, Y), true],
    ["one name at two addresses", told("A", X), told("A", Y), true],
    ["the address is missing now", told("A", X), told("A", null), true],
    ["a name without an address, and none now", told("A", null), told(null, null), true],
    ["two names without an address", told("A", null), told("B", null), true],
    ["one name without an address", told("A", null), told("A", null), false],
  ])("%s", async (_, before, now, isAsked) => {
    const w = await inUse(before);
    await readUnder(w, now);
    await use(w, isAsked);
  });

  test("a name that comes back as another one is seen, however often it was missing between", async () => {
    const w = await inUse(told("A", X));
    await readUnder(w, told(null, X));
    await use(w, false);
    // Once more, by itself.
    await w.click();
    await w.readAll(await w.take("wiki"), ALL, { licence: X });
    expect((await w.states()).at(-1)).toBe("live person");
    await readUnder(w, told("B", X));
    expect((await use(w, true)).held).toMatchObject({ licenceBefore: told("A", X).licence });
    // Confirmed with the basis: from here on this one is the last.
    await readUnder(w, told("B", X));
    await use(w, false);
  });

  test("a name goes along with no other licence, and not with a state that was refused", async () => {
    const w = await inUse(told("A", X));
    await readUnder(w, told(null, Y));
    await use(w, true);
    await readUnder(w, told("B", Y));
    const { id: state } = await w.state();
    await w.call(w.expert, "POST", `${w.id}/state/refuse`, { state });
    await readUnder(w, told("C", Y));
    expect((await use(w, false)).held).toBeNull();
  });

  test("one that was not told counts as none, also after a stop at a limit", async () => {
    const w = await world(BY);
    const run = await w.start();
    const found = ["a", "b"].map((path) => START + path);
    await run.batch({ ...NOTHING, unread: [{ listed: START, code: "not-found" }], found });
    await run.batch({ ...NOTHING, pages: found.map((address) => read(address)) });
    await w.entrance.end((await w.state()).id, "stopped", "limit-pages");
    expect((await use(w, true)).held).toMatchObject({ licenceNow: null });
  });

  test("while it is read the page is told nothing yet, and a first reading asks nothing", async () => {
    const w = await world(BY);
    const run = await w.start();
    await run.batch({ ...NOTHING, licence: named(NC), pages: [read(START)], found: [] });
    // An answer from now must not be taken for the last word once the state is complete.
    const open = (await w.state()).id;
    expect(await w.about()).toMatchObject({ open, settling: true, held: null });
    await run.end();
    expect(await w.about()).toMatchObject({ open, settling: false, held: { for: ["licence"] } });
    await use(w, true);

    const other = await siteWorld(startServer);
    const first = await other.start();
    await first.batch({ ...NOTHING, licence: named(BY), pages: [read(START)], found: [] });
    await first.end();
    const about = (await other.call(other.expert, "GET", `${other.id}/updates`)).json;
    expect(about.held).toBeNull();
    expect((await other.use(other.id)).status).toBe(200);
  });

  /** The question for the basis is open, and somebody else gives one for the source meanwhile. */
  async function answered(theirs: object) {
    const w = await world(BY);
    await w.readAll(await w.start(), ALL, { licence: NC });
    const stands = async () => {
      const { basis: now, open } = (await w.call(w.expert, "GET", w.id)).json.details.maintenance;
      return { basis: now && { basis: now.basis, text: now.text }, open: open?.id ?? null };
    };
    const { basis: seen } = await stands();
    const { id: state, changedAt, live } = await w.state();
    expect((await w.call(await w.another(), "PUT", `${w.id}/basis`, theirs)).status).toBe(200);
    const send = async (more: object) => {
      const body = { state, changedAt, live, basis, ...more };
      const { status, json } = await w.call(w.expert, "POST", `${w.id}/state/use`, body);
      return [status, json.code];
    };
    return { seen, state, stands, send };
  }
  const THEIRS = { basis: "contract", text: "Vertrag 12" };

  test("the basis that is typed replaces none that somebody else has given since (#1018)", async () => {
    const { seen, state, stands, send } = await answered(THEIRS);
    expect(await send({ seenBasis: seen })).toEqual([409, "knowledge_answers_changed"]);
    expect(await stands()).toEqual({ basis: THEIRS, open: state });
    // With theirs before one's eyes it is a decision.
    expect(await send({ seenBasis: THEIRS })).toEqual([200, undefined]);
    expect(await stands()).toEqual({ basis, open: null });
  });

  test("the same basis from both stops nothing (#1018)", async () => {
    const { seen, stands, send } = await answered({ ...basis, text: `${basis.text} ` });
    expect(await send({ seenBasis: seen })).toEqual([200, undefined]);
    expect(await stands()).toEqual({ basis, open: null });
  });

  test("a page of 0.6.6 does not say which basis it saw, and is answered as before (#1018)", async () => {
    const { stands, send } = await answered(THEIRS);
    expect(await send({})).toEqual([200, undefined]);
    expect(await stands()).toEqual({ basis, open: null });
  });

  test("pages in use that came in without a site have no licence to compare with", async () => {
    const w = await world(BY);
    await w.readAll(await w.start(), ALL, { licence: NC });
    const [live] = await w.server.db
      .select({ state: knowledgeSources.liveState })
      .from(knowledgeSources);
    await w.server.db.delete(knowledgeSites).where(eq(knowledgeSites.state, live?.state as string));
    await use(w, false);
  });

  test("nothing else holds it: a person has asked for it and looks at it", async () => {
    const w = await world(BY);
    // Fewer than half of the pages, of an original that is said to exist no more: an update would wait for both.
    await w.readAll(await w.start(), [""]);
    await w.call(w.expert, "PUT", w.id, { ...w.FACTS, name: "Wiki", ended: true });
    await use(w, false);
  });

  test("of an update the other reasons stay beside the licence", async () => {
    const w = await world(BY);
    await w.click();
    await w.readAll(await w.take("wiki"), [""], { licence: NC });
    expect((await use(w, true, ["fewer-pages", "licence"])).held).toMatchObject({ isUpdate: true });
  });

  test("an update whose end nobody has looked at yet is told the same as the server asks", async () => {
    const w = await world(BY);
    await w.click();
    const run = await w.take("wiki");
    await w.readAll(run, ALL, { licence: NC });
    // As between the end of the reading and what is written down of it: not all reasons are known, and the page offers nothing yet.
    await w.server.db.update(knowledgeSites).set({ heldFor: null });
    expect(await w.about()).toMatchObject({ settling: true, held: null });
    await w.server.db.execute(sql`
      update knowledge_states set ended_at = ended_at - interval '10 minutes' where status = 'complete'`);
    expect((await use(w, true)).held).toMatchObject({ isUpdate: true });
  });
});
