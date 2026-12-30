// Who opens the routes of the knowledge container (ADR-0053 §3), what they take, and what an admin sees.
import { createHash } from "node:crypto";
import { connect } from "node:net";
import {
  ROUTES as API,
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_JOBS_PREFIX,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_TIMES,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeContainerResponse,
  KnowledgeJobOffer,
  type SelfTestParameters,
} from "@c4visual/api-contract";
import type { InjectOptions } from "fastify";
import { describe, expect, test, vi } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { knowledgeContainer, knowledgeJobs } from "../src/db/schema.ts";
import { KNOWLEDGE_MAX_WAITING } from "../src/knowledge-jobs/guard.ts";
import {
  ContainerPresence,
  KNOWLEDGE_AWAITED_MS,
  KNOWLEDGE_GONE_MS,
  KNOWLEDGE_QUIET_MS,
} from "../src/knowledge-jobs/presence.ts";
import { addRoute, ROUTES } from "../src/routes/descriptors.ts";
import { buildInfo } from "../src/version.ts";
import { png } from "./fixtures/pictures.ts";
import { ADMIN, sessionFor, type TestServer, testConfig, useTestServer } from "./helpers.ts";
import { eventually } from "./waiting.ts";

const startServer = useTestServer({ warm: true });
const TOKEN = "knowledge-test-credential-0123456789";
const VERSION = buildInfo().version;
/** One for each request that may wait at once. */
const EACH_PLACE = Array.from({ length: KNOWLEDGE_MAX_WAITING }, (_, at) => at);
const PAGE = API.knowledgeContainer.path;
const SELF_TEST = API.startKnowledgeSelfTest.path;
const NO_JOB = "11111111-1111-4111-8111-111111111111";

const withContainer = (deps: Parameters<typeof startServer>[0] = {}) =>
  startServer({
    ...deps,
    config: { knowledgeContainer: { token: TOKEN, hosts: [] }, ...deps?.config },
  });

const at = (path: string, id = NO_JOB, number = 1) =>
  path.replace(":id", id).replace(":number", String(number));

/** A request as the container sends it. */
function ask(
  server: TestServer,
  url: string,
  payload: InjectOptions["payload"],
  headers: Record<string, string> = {},
) {
  return server.app.inject({
    method: "POST",
    url,
    headers: {
      authorization: `Bearer ${TOKEN}`,
      [KNOWLEDGE_VERSION_HEADER]: VERSION,
      ...headers,
    },
    ...(payload === undefined ? {} : { payload }),
  });
}

const wait = (server: TestServer) => ask(server, KNOWLEDGE_JOBS_PATHS.wait, { lane: "other" });

async function admin(server: TestServer) {
  const { cookie } = await sessionFor(server, [{ role: "admin" }]);
  const page = async () => {
    const response = await server.app.inject({ method: "GET", url: PAGE, headers: { cookie } });
    expect(response.statusCode, response.body).toBe(200);
    return KnowledgeContainerResponse.parse(response.json());
  };
  const start = () => server.app.inject({ method: "POST", url: SELF_TEST, headers: { cookie } });
  return { cookie, page, start };
}

test("the self-test started twice at once runs once (#979)", async () => {
  const server = await withContainer();
  const { page, start } = await admin(server);
  const waiting = wait(server);
  await eventually(async () => (await page()).state === "connected");
  const both = await Promise.all([start(), start()]);
  expect(both.map((answer) => answer.statusCode)).toEqual([200, 200]);
  expect(await server.db.$count(knowledgeJobs)).toBe(1);
  await waiting;
});

/** Connects, starts a self-test and takes its job. */
async function heldSelfTest(server: TestServer) {
  const { page, start } = await admin(server);
  const waiting = wait(server);
  await eventually(async () => (await page()).state === "connected");
  expect((await start()).statusCode).toBe(200);
  const offer = KnowledgeJobOffer.parse((await waiting).json());
  const lease = { [KNOWLEDGE_LEASE_HEADER]: offer.lease };
  const { challenge } = offer.job.parameters as SelfTestParameters;
  return {
    offer,
    lease,
    page,
    picture: (bytes: Buffer) =>
      ask(server, at(KNOWLEDGE_JOBS_PATHS.picture, offer.id), bytes, {
        ...lease,
        "content-type": "application/octet-stream",
      }),
    batch: (number: number, picture: string | null) =>
      ask(
        server,
        at(KNOWLEDGE_JOBS_PATHS.batch, offer.id, number),
        {
          answer: createHash("sha256").update(`${challenge}:${number}`).digest("hex"),
          picture,
        },
        lease,
      ),
    end: (body: object) => ask(server, at(KNOWLEDGE_JOBS_PATHS.end, offer.id), body, lease),
  };
}

const jobRoutes = Object.values(ROUTES).filter((route) => "credential" in route);

describe("the credential", () => {
  test("opens no other route, whatever way it is sent", async () => {
    const server = await withContainer();
    const others = [
      ...Object.values(API).map((route) => ({ ...route, url: route.path })),
      ...Object.values(ROUTES),
    ].filter((route) => route.role !== "public" && !("credential" in route));
    expect(others.length).toBeGreaterThan(100);
    for (const route of others) {
      const url = route.url.replace(/:[A-Za-z]+/g, "1").replaceAll("*", "x");
      for (const headers of [
        { authorization: `Bearer ${TOKEN}` },
        { authorization: `Basic ${Buffer.from(`git:${TOKEN}`).toString("base64")}` },
        { cookie: `c4v_session=${TOKEN}` },
      ]) {
        const response = await server.app.inject({ method: route.method, url, headers });
        expect(response.statusCode, `${route.method} ${route.url}`).toBe(401);
      }
    }
  });

  test("nothing else opens its routes: no session, API token or wrong credential", async () => {
    const server = await withContainer();
    const { cookie, userId } = await sessionFor(server, [{ role: "admin" }]);
    const { token } = await createApiToken(server.db, {
      userId,
      name: "all",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const attempts: Record<string, string>[] = [
      {},
      { cookie },
      { authorization: `Bearer ${token}` },
      // The access token of an MCP connection is refused by its form alone, whether it is known or not.
      { authorization: `Bearer c4va_${"a".repeat(43)}` },
      { authorization: `Bearer ${TOKEN}x` },
      { authorization: `Bearer ${TOKEN.toUpperCase()}` },
      { authorization: `Basic ${Buffer.from(`git:${TOKEN}`).toString("base64")}` },
      { authorization: TOKEN },
    ];
    expect(jobRoutes.map(({ url }) => url).sort()).toEqual(
      Object.values(KNOWLEDGE_JOBS_PATHS).sort(),
    );
    for (const { method, url } of jobRoutes) {
      for (const headers of attempts) {
        const response = await server.app.inject({
          method,
          url: at(url),
          headers: { [KNOWLEDGE_VERSION_HEADER]: VERSION, ...headers },
          ...(method === "GET" ? {} : { payload: {} }),
        });
        expect(response.statusCode, url).toBe(401);
        expect(response.json()).toEqual({ refused: "credential" });
      }
    }
    expect(server.logs.join("\n")).not.toContain(TOKEN);
  });

  test("a server without one refuses every request and tells the admin that somebody asked", async () => {
    const server = await startServer();
    const { page, start } = await admin(server);
    expect(await page()).toMatchObject({ state: "off", refusedAt: null, jobs: [] });
    const response = await wait(server);
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ refused: "not-set-up" });
    expect((await page()).refusedAt).not.toBeNull();
    expect((await start()).statusCode).toBe(409);
    expect(server.logs.join("\n")).toContain("C4V_KNOWLEDGE_TOKEN is not set on the server");
  });

  test("a route below the prefix without the mark stops the start, and so does the mark elsewhere", async () => {
    const base = { method: "GET", role: "public", tokenScope: "none" } as const;
    const never = async () => ({});
    for (const route of [
      { ...base, url: `${KNOWLEDGE_JOBS_PREFIX}/more` },
      { ...base, url: "/Internal/Knowledge/more" },
      { ...base, url: "/api/v1/more", credential: "knowledge" as const },
    ]) {
      await expect(withContainer({ routes: (app) => addRoute(app, route, never) })).rejects.toThrow(
        "are the knowledge container's",
      );
    }
  });
});

describe("what the container sends", () => {
  test("a self-test travels the whole way: job, picture, batches, end", async () => {
    const server = await withContainer();
    const { offer, page, picture, batch, end } = await heldSelfTest(server);
    expect((await page()).jobs).toMatchObject([{ id: offer.id, status: "running", batches: 0 }]);
    // With a comment that must not survive, so the address is the cleaned picture's, not the sent one's.
    const sent = Buffer.concat([Buffer.from(png, "base64"), Buffer.from("left behind")]);
    const { hash } = (await picture(sent)).json() as { hash: string };
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toBe(createHash("sha256").update(sent).digest("hex"));
    expect((await batch(1, null)).statusCode).toBe(200);
    expect((await end({ outcome: "done" })).json()).toEqual({ refused: "incomplete" });
    expect((await batch(2, null)).statusCode).toBe(200);
    expect((await batch(3, "0".repeat(64))).json()).toEqual({ refused: "batch" });
    expect((await batch(3, hash)).statusCode).toBe(200);
    expect((await batch(3, hash)).statusCode).toBe(200);
    expect((await end({ outcome: "done" })).statusCode).toBe(200);
    expect(await page()).toMatchObject({
      state: "connected",
      version: VERSION,
      jobs: [],
      selfTest: { status: "done", batches: 3, reason: null },
    });
  });

  test("bodies of another form are refused with a code, never with a text", async () => {
    const server = await withContainer();
    const { offer, lease, picture, batch, end } = await heldSelfTest(server);
    const to = (path: string, payload: InjectOptions["payload"], headers = {}) =>
      ask(server, at(path, offer.id), payload, { ...lease, ...headers });
    expect((await to(KNOWLEDGE_JOBS_PATHS.batch, { answer: "x", more: 1 })).json()).toEqual({
      refused: "batch",
    });
    expect((await end({ outcome: "failed", reason: "<b>because</b>" })).json()).toEqual({
      refused: "batch",
    });
    expect((await to(KNOWLEDGE_JOBS_PATHS.picture, { bytes: "x" })).json()).toEqual({
      refused: "batch",
    });
    expect((await picture(Buffer.from("no picture"))).json()).toEqual({ lost: "type" });
    // One belongs to a self-test. Its answer may get lost, so it can come again, but not for ever.
    const answers = [];
    for (let i = 0; i < 5; i++)
      answers.push((await picture(Buffer.from(png, "base64"))).json() as object);
    expect(answers.slice(0, 4).every((answer) => "hash" in answer)).toBe(true);
    expect(answers[4]).toEqual({ refused: "limit" });
    expect((await batch(1, null)).statusCode).toBe(200);
  });

  test("without a job nothing is read, however large", async () => {
    const server = await withContainer({
      config: { pictures: { maxBytes: 1024 * 1024, maxTotalBytes: 1024 * 1024 } },
    });
    const { offer, lease } = await heldSelfTest(server);
    const octets = { "content-type": "application/octet-stream" };
    const large = Buffer.alloc(2 * 1024 * 1024);
    // Refused by the lease before the size counts.
    for (const headers of [octets, { ...octets, [KNOWLEDGE_LEASE_HEADER]: NO_JOB }]) {
      const response = await ask(
        server,
        at(KNOWLEDGE_JOBS_PATHS.picture, offer.id),
        large,
        headers,
      );
      expect(response.json()).toEqual({ refused: "lease-lost" });
    }
    const response = await ask(server, at(KNOWLEDGE_JOBS_PATHS.picture, offer.id), large, {
      ...octets,
      ...lease,
    });
    expect(response.statusCode).toBe(413);
  });

  test("too many requests at once are turned away", async () => {
    const server = await withContainer();
    // `inject` starts with its first `then`: these go first, as many as may wait.
    const waiting = EACH_PLACE.map(() => wait(server).then((response) => response));
    await eventually(async () => (await wait(server)).statusCode === 429);
    await server.app.close();
    for (const response of await Promise.all(waiting)) expect(response.statusCode).toBe(204);
  });
});

describe("what a container that was taken over cannot leave behind", () => {
  test("requests that wait behind one another on a connection that ends give their places back", async () => {
    const server = await withContainer();
    const { port } = new URL(await server.app.listen({ host: "127.0.0.1", port: 0 }));
    const body = JSON.stringify({ lane: "other" });
    const one = [
      `POST ${KNOWLEDGE_JOBS_PATHS.wait} HTTP/1.1`,
      "host: x",
      `authorization: Bearer ${TOKEN}`,
      `${KNOWLEDGE_VERSION_HEADER}: ${VERSION}`,
      "content-type: application/json",
      `content-length: ${body.length}`,
      "",
      body,
    ].join("\r\n");
    const waits = vi.spyOn(server.app.knowledgeJobs, "wait");
    const socket = connect(Number(port), "127.0.0.1");
    socket.on("error", () => {});
    // More than may wait: the others are turned away.
    socket.write(one.repeat(KNOWLEDGE_MAX_WAITING + 2));
    await eventually(() => waits.mock.calls.length === KNOWLEDGE_MAX_WAITING);
    socket.destroy();
    // Every place is free again: as many new requests wait side by side.
    await eventually(async () => {
      const gone = waits.mock.calls.every(([, signal]) => signal.aborted);
      return gone;
    });
    const calls = waits.mock.calls.length;
    const waiting = EACH_PLACE.map(() => wait(server).then((response) => response));
    await eventually(() => waits.mock.calls.length === calls + KNOWLEDGE_MAX_WAITING);
    await server.app.close();
    for (const response of await Promise.all(waiting)) expect(response.statusCode).toBe(204);
  });

  test("neither versions that change nor bad bodies fill the log or the database", async () => {
    const server = await withContainer();
    await server.app.ready();
    const written = vi.spyOn(server.db, "insert");
    const before = server.logs.length;
    for (let i = 0; i < 100; i++) {
      const version = { [KNOWLEDGE_VERSION_HEADER]: i % 2 === 0 ? VERSION : `9.9.${i}` };
      await ask(server, KNOWLEDGE_JOBS_PATHS.wait, { lane: "none" }, version);
    }
    expect(server.logs.length - before).toBeLessThan(5);
    expect(written).toHaveBeenCalledTimes(1);
  });
});

describe("the sign-in page, which the container reaches past the reverse proxy", () => {
  test("an address it invents is not believed, and its failed sign-ins lock out nobody else", async () => {
    // C4V_TRUST_PROXY is empty, as compose.yaml ships it.
    expect(testConfig().trustProxy).toEqual([]);
    const server = await withContainer();
    const signIn = (remoteAddress: string, password: string, invented?: string) =>
      server.app.inject({
        method: "POST",
        url: API.login.path,
        remoteAddress,
        headers: invented === undefined ? {} : { "x-forwarded-for": invented },
        payload: { username: ADMIN.username, password },
      });
    const container = "172.19.0.3";
    for (let i = 1; i <= 10; i++) {
      expect((await signIn(container, "wrong password", `10.0.0.${i}`)).statusCode).toBe(401);
    }
    // Another invented address does not help it, and the right password would not either.
    expect((await signIn(container, ADMIN.password, "10.0.0.99")).statusCode).toBe(429);
    // Neither the proxy's address nor the ones it invented are held responsible.
    for (const other of ["172.18.0.1", "10.0.0.1"]) {
      expect((await signIn(other, ADMIN.password)).statusCode, other).toBe(200);
    }
  });
});

describe("versions", () => {
  test("a container of another version gets no job, and everybody is told", async () => {
    const server = await withContainer();
    const { page, start } = await admin(server);
    const asked = await ask(
      server,
      KNOWLEDGE_JOBS_PATHS.wait,
      { lane: "other" },
      {
        [KNOWLEDGE_VERSION_HEADER]: "0.0.1",
      },
    );
    expect(asked.statusCode).toBe(409);
    expect(asked.json()).toEqual({ refused: "version", server: VERSION });
    expect(await page()).toMatchObject({
      state: "version",
      version: "0.0.1",
      serverVersion: VERSION,
    });
    expect((await start()).statusCode).toBe(409);
    expect(server.logs.join("\n")).toContain("of another version");
  });

  test("a version that is none reaches neither the log nor the page", async () => {
    const server = await withContainer();
    const { page } = await admin(server);
    const asked = await ask(
      server,
      KNOWLEDGE_JOBS_PATHS.wait,
      { lane: "other" },
      {
        [KNOWLEDGE_VERSION_HEADER]: "<script>alert(1)</script>",
      },
    );
    expect(asked.json()).toEqual({ refused: "version", server: VERSION });
    expect((await page()).version).toBeNull();
    expect(server.logs.join("\n")).not.toContain("script");
  });
});

describe("the page for admins", () => {
  test("is for admins only", async () => {
    const server = await withContainer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    for (const [method, url] of [
      ["GET", PAGE],
      ["POST", SELF_TEST],
    ] as const) {
      const response = await server.app.inject({ method, url, headers: { cookie } });
      expect(response.statusCode, url).toBe(403);
    }
  });

  test("one that has stopped is not called connected for long, and the search by meaning says the same", async () => {
    let now = Date.parse("2026-12-28T08:00:00Z");
    const server = await withContainer({ deps: { now: () => new Date(now) } });
    const { page } = await admin(server);
    const said = async () => {
      const { state, quiet, meaning } = await page();
      return [state, quiet, meaning];
    };
    expect(await said()).toEqual(["waiting", false, "no-container"]);
    const asks = () => ask(server, KNOWLEDGE_JOBS_PATHS.wait, { lane: "none" });
    await asks();
    expect(await said()).toEqual(["connected", false, "on"]);
    // As long as a restart, or a request that waits: nothing to say.
    now += KNOWLEDGE_QUIET_MS;
    expect(await said()).toEqual(["connected", false, "on"]);
    now += 1000;
    expect(await said()).toEqual(["connected", true, "no-container"]);
    now += KNOWLEDGE_GONE_MS - KNOWLEDGE_QUIET_MS;
    expect(await said()).toEqual(["unreachable", false, "no-container"]);
    await asks();
    expect(await said()).toEqual(["connected", false, "on"]);
  });

  test("one that only renews its job, because the work takes long, stays connected", async () => {
    let now = Date.parse("2026-12-28T08:00:00Z");
    const server = await withContainer({ deps: { now: () => new Date(now) } });
    const { offer, lease, page } = await heldSelfTest(server);
    // Five minutes, less than a job may take for one step.
    for (let minute = 0; minute < 5; minute++) {
      for (let quarter = 0; quarter < 4; quarter++) {
        now += KNOWLEDGE_TIMES.renew;
        const renewed = await ask(server, at(KNOWLEDGE_JOBS_PATHS.renew, offer.id), {}, lease);
        expect(renewed.statusCode).toBeLessThan(300);
      }
      // Even when one renewal gets lost on the way.
      now += KNOWLEDGE_TIMES.renew;
      expect(await page()).toMatchObject({ state: "connected", quiet: false, meaning: "on" });
    }
  });

  test("says since when the container is gone, also after a restart of the server", async () => {
    let now = Date.parse("2026-12-28T08:00:00Z");
    const deps = { now: () => new Date(now) };
    const first = await withContainer({ deps });
    const { page } = await admin(first);
    expect((await page()).state).toBe("waiting");
    const asked = wait(first);
    await eventually(async () => (await page()).state === "connected");
    const contact = (await page()).lastContactAt;
    await first.app.close();
    await asked;
    now += KNOWLEDGE_GONE_MS + 1000;
    const second = await withContainer({ deps, database: first });
    const after = await (await admin(second)).page();
    expect(after).toMatchObject({ state: "unreachable", lastContactAt: contact });
  });

  describe("right after a restart of the server", () => {
    /** An install whose container last asked `ago` before the restart, `never` or in `version`. */
    async function restarted(ago: number | "never", version = VERSION) {
      let now = Date.parse("2026-12-28T08:00:00Z");
      const deps = { now: () => new Date(now) };
      const asks = (server: TestServer, by = VERSION) =>
        ask(
          server,
          KNOWLEDGE_JOBS_PATHS.wait,
          { lane: "none" },
          { [KNOWLEDGE_VERSION_HEADER]: by },
        );
      const first = await withContainer({ deps });
      if (ago !== "never") {
        await asks(first, version);
        await eventually(async () => (await first.db.select().from(knowledgeContainer)).length > 0);
        now += ago;
      }
      await first.app.close();
      const server = await withContainer({ deps, database: first });
      const { page, start } = await admin(server);
      const said = async () => {
        const { state, quiet, awaited, meaning } = await page();
        return awaited ? `awaited, ${meaning}` : `${state}${quiet ? ", quiet" : ""}, ${meaning}`;
      };
      return {
        ...{ server, said, start },
        asks: (by?: string) => asks(server, by),
        advance: (ms: number) => {
          now += ms;
        },
      };
    }

    test.each([
      ["never there", "never", VERSION, "waiting, no-container"],
      ["there a moment ago", 5_000, VERSION, "connected, quiet, no-container"],
      ["there a minute ago", 55_000, VERSION, "connected, quiet, no-container"],
      ["there before a long pause", 600_000, VERSION, "unreachable, no-container"],
      // Both were updated, and it did not come back.
      ["there in the version before", 5_000, "0.0.1", "unreachable, no-container"],
    ] as const)(
      "a container that was %s is awaited for half a minute, then the page says what is known",
      async (_what, ago, version, after) => {
        const r = await restarted(ago, version);
        expect(await r.said()).toBe("awaited, no-container");
        r.advance(KNOWLEDGE_AWAITED_MS - 1);
        expect(await r.said()).toBe("awaited, no-container");
        r.advance(1);
        expect(await r.said()).toBe(after);
        await r.asks();
        expect(await r.said()).toBe("connected, on");
      },
    );

    test("whoever asks ends the wait: the container, one of another version, or somebody with a wrong credential", async () => {
      const r = await restarted(600_000);
      await r.asks("0.0.1");
      expect(await r.said()).toBe("version, no-container");
      await r.asks();
      expect(await r.said()).toBe("connected, on");
      const other = await restarted(600_000);
      await other.server.app.inject({
        method: "POST",
        url: KNOWLEDGE_JOBS_PATHS.wait,
        payload: {},
      });
      expect(await other.said()).toBe("unreachable, no-container");
    });

    test("the half minute begins when the server can be asked, not while it waits for its database", async () => {
      const r = await restarted(600_000);
      r.advance(KNOWLEDGE_AWAITED_MS);
      expect(await r.said()).toBe("unreachable, no-container");
      await r.server.app.listen({ host: "127.0.0.1", port: 0 });
      expect(await r.said()).toBe("awaited, no-container");
      // A clock that is set back does not prolong it.
      r.advance(-3_600_000);
      expect(await r.said()).not.toContain("awaited");
    });

    test("a job starts or is refused as without the wait, and is done once the container asks", async () => {
      const gone = await restarted(600_000);
      expect((await gone.start()).statusCode).toBe(409);
      const r = await restarted(5_000);
      expect((await r.start()).statusCode).toBe(200);
      expect(await r.said()).toBe("awaited, no-container");
      const offer = KnowledgeJobOffer.parse((await wait(r.server)).json());
      expect(offer.job.kind).toBe("self-test");
      expect(await r.said()).toBe("connected, on");
    });
  });

  test("a stranger who asks is mentioned for some minutes, and not once the container has been seen", async () => {
    let now = Date.parse("2026-12-28T08:00:00Z");
    const server = await withContainer({ deps: { now: () => new Date(now) } });
    const { page } = await admin(server);
    const stranger = () =>
      server.app.inject({ method: "POST", url: KNOWLEDGE_JOBS_PATHS.wait, payload: {} });
    await stranger();
    expect((await page()).refusedAt).not.toBeNull();
    now += 11 * 60_000;
    expect((await page()).refusedAt).toBeNull();
    await stranger();
    now += 1000;
    await ask(server, KNOWLEDGE_JOBS_PATHS.wait, { lane: "none" });
    expect(await page()).toMatchObject({ state: "connected", refusedAt: null });
  });

  test("a flood of wrong requests is two lines in the log: when it begins, and how many there were", async () => {
    let now = Date.parse("2026-12-28T08:00:00Z");
    const lines: string[] = [];
    const log = (_details: object, message: string) => lines.push(message);
    const numbers: object[] = [];
    const presence = new ContainerPresence({
      db: (await startServer.newDatabase()).db,
      version: VERSION,
      configured: true,
      now: () => new Date(now),
      log: {
        info: (details, message) => {
          numbers.push(details);
          log(details, message);
        },
        warn: log,
        error: log,
      },
    });
    for (let i = 0; i < 500; i++) {
      presence.refused();
      presence.watch();
      now += 60_000;
    }
    expect(lines).toHaveLength(1);
    now += 10 * 60_000;
    presence.watch();
    presence.watch();
    expect(lines).toEqual([
      expect.stringContaining("with a wrong credential"),
      "no more requests with a wrong credential",
    ]);
    expect(numbers).toEqual([{ requests: 500 }]);
    presence.refused();
    expect(lines).toHaveLength(3);
  });

  test("the health route knows nothing of the container", async () => {
    const server = await withContainer();
    const response = await server.app.inject({ method: "GET", url: API.health.path });
    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain("knowledge");
  });
});

test("the server stops within a moment while the container waits", async () => {
  const server = await withContainer();
  const address = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const waiting = [1, 2].map(() =>
    fetch(`${address}${KNOWLEDGE_JOBS_PATHS.wait}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${TOKEN}`,
        [KNOWLEDGE_VERSION_HEADER]: VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({ lane: "other" }),
    }),
  );
  await eventually(async () => {
    const { rows } = await server.client.query("select 1 from knowledge_container");
    return rows.length === 1;
  });
  const started = performance.now();
  await server.app.close();
  // The issue allows 5 s; nothing here waits for a timer, so far less must do.
  expect(performance.now() - started).toBeLessThan(2000);
  for (const response of await Promise.all(waiting)) expect([204, 503]).toContain(response.status);
});
