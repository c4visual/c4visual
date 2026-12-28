// Who opens the routes of the knowledge container (ADR-0053 §3), what they take, and what an admin sees.
import { createHash } from "node:crypto";
import {
  ROUTES as API,
  KNOWLEDGE_JOBS_PATHS,
  KNOWLEDGE_JOBS_PREFIX,
  KNOWLEDGE_LEASE_HEADER,
  KNOWLEDGE_VERSION_HEADER,
  KnowledgeContainerResponse,
  KnowledgeJobOffer,
  type SelfTestParameters,
} from "@c4visual/api-contract";
import type { InjectOptions } from "fastify";
import { describe, expect, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { KNOWLEDGE_GONE_MS } from "../src/knowledge-jobs/presence.ts";
import { addRoute, ROUTES } from "../src/routes/descriptors.ts";
import { buildInfo } from "../src/version.ts";
import { png } from "./fixtures/pictures.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";
import { eventually } from "./waiting.ts";

const startServer = useTestServer({ warm: true });
const TOKEN = "knowledge-test-credential-0123456789";
const VERSION = buildInfo().version;
const PAGE = API.knowledgeContainer.path;
const SELF_TEST = API.startKnowledgeSelfTest.path;
const NO_JOB = "11111111-1111-4111-8111-111111111111";

const withContainer = (deps: Parameters<typeof startServer>[0] = {}) =>
  startServer({ ...deps, config: { knowledge: { token: TOKEN }, ...deps?.config } });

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

const jobRoutes = Object.values(KNOWLEDGE_JOBS_PATHS);

describe("the credential", () => {
  test("opens no other route, whatever way it is sent", async () => {
    const server = await withContainer();
    const others = [
      ...Object.values(API).map((route) => ({ ...route, url: route.path })),
      ...Object.values(ROUTES),
    ].filter((route) => route.role !== "public" && !("credential" in route));
    expect(others.length).toBeGreaterThan(100);
    for (const route of others) {
      const url = route.url.replace(/:[A-Za-z]+/g, "1").replace("*", "x");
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
      { authorization: `Bearer ${TOKEN}x` },
      { authorization: `Bearer ${TOKEN.toUpperCase()}` },
      { authorization: `Basic ${Buffer.from(`git:${TOKEN}`).toString("base64")}` },
      { authorization: TOKEN },
    ];
    for (const path of jobRoutes) {
      for (const headers of attempts) {
        const response = await server.app.inject({
          method: "POST",
          url: at(path),
          headers: { [KNOWLEDGE_VERSION_HEADER]: VERSION, ...headers },
          payload: {},
        });
        expect(response.statusCode, path).toBe(401);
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
    // One picture belongs to a self-test, and that was it.
    expect((await picture(Buffer.from(png, "base64"))).json()).toEqual({ refused: "limit" });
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
    // `inject` starts with its first `then`: these four go first.
    const waiting = [1, 2, 3, 4].map(() => wait(server).then((response) => response));
    await eventually(async () => (await wait(server)).statusCode === 429);
    await server.app.close();
    for (const response of await Promise.all(waiting)) expect(response.statusCode).toBe(204);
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
