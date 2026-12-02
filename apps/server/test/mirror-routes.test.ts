import { MirrorStatusResponse, ROUTES } from "@c4visual/api-contract";
import type { MirroredRef, MirrorPushResult } from "@c4visual/workspace";
import { describe, expect, test } from "vitest";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { MIRROR_OFF, type MirrorConfig } from "../src/config.ts";
import { auditEvents } from "../src/db/schema.ts";
import { sessionFor, type TestServer, useTestServer } from "./helpers.ts";

// Administration → "Spiegelung" (ADR-0031): `GET /api/v1/admin/mirror` and
// `POST /api/v1/admin/mirror/sync`. Admins only, session only; each state (off, running, ok,
// failing) as the page reads it; "Jetzt spiegeln" starts a push and writes one `mirror-sync`
// audit row without values; the token is in no answer, log line or audit row. The push itself is
// scripted (the real one is test/mirror.test.ts).

const TOKEN = "glpat-mirror-routes-test-token";
const BASIC = Buffer.from(`x-access-token:${TOKEN}`).toString("base64");
const CONFIG: MirrorConfig = {
  ...MIRROR_OFF,
  url: "https://git.example.com/acme/architektur.git",
  token: TOKEN,
};
const REFS: MirroredRef[] = [
  { name: "main", ref: "refs/heads/main", commit: "a".repeat(40) },
  { name: "snapshot/ist-2026", ref: "refs/tags/snapshot/ist-2026", commit: "b".repeat(40) },
];
const STATUS = ROUTES.mirrorStatus.path;
const SYNC = ROUTES.syncMirror.path;

const startServer = useTestServer({ warm: true });

/** A push that waits until the test answers it; `count` is the pushes started. */
function scriptedPush() {
  const pending: ((result: MirrorPushResult) => void)[] = [];
  let count = 0;
  let started: (() => void) | undefined;
  return {
    push: () =>
      new Promise<MirrorPushResult>((resolve) => {
        count += 1;
        pending.push(resolve);
        started?.();
      }),
    get count() {
      return count;
    },
    /** Resolves once a push waits for its answer. */
    waiting: () =>
      pending.length > 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            started = resolve;
          }),
    answer(result: MirrorPushResult) {
      const next = pending.shift();
      if (next === undefined) throw new Error("no push is running");
      next(result);
    },
  };
}

async function serverWith(config: MirrorConfig, push = scriptedPush()) {
  const server = await startServer({
    config: { mirror: config },
    deps: { mirror: { push: push.push } },
  });
  const { cookie } = await sessionFor(server, [{ role: "admin" }]);
  return { server, cookie, push };
}

async function get(server: TestServer, cookie: string) {
  const response = await server.app.inject({ method: "GET", url: STATUS, headers: { cookie } });
  expect(response.statusCode).toBe(200);
  return MirrorStatusResponse.parse(response.json());
}

/** Everything someone could read: the answers given, the log lines and the audit rows. */
async function readable(server: TestServer, answers: readonly string[]): Promise<string> {
  const rows = await server.db.select().from(auditEvents);
  return JSON.stringify([answers, server.logs, rows]);
}

describe("Administration · Spiegelung routes", () => {
  test("off: names the missing variables, no URL, and Jetzt spiegeln is a conflict without audit", async () => {
    const { server, cookie } = await serverWith(MIRROR_OFF);
    expect(await get(server, cookie)).toEqual({
      state: "off",
      configured: false,
      credentialConfigured: false,
      url: null,
      missing: ["C4V_MIRROR_URL", "C4V_MIRROR_TOKEN"],
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastError: null,
      refs: [],
    });
    const sync = await server.app.inject({ method: "POST", url: SYNC, headers: { cookie } });
    expect(sync.statusCode).toBe(409);
    expect(sync.json().code).toBe("conflict");
    expect(await server.db.select().from(auditEvents)).toHaveLength(0);

    // A token without a URL: the mirror stays off and the page names only the URL.
    const tokenOnly = await serverWith({ ...MIRROR_OFF, token: TOKEN });
    const status = await get(tokenOnly.server, tokenOnly.cookie);
    expect(status).toMatchObject({
      state: "off",
      configured: false,
      credentialConfigured: true,
      missing: ["C4V_MIRROR_URL"],
    });
    expect(await readable(tokenOnly.server, [JSON.stringify(status)])).not.toContain(TOKEN);
  });

  test("running, then ok with the refs, then failing with the sanitised error and since when", async () => {
    const { server, cookie, push } = await serverWith(CONFIG);
    await push.waiting();
    const running = await get(server, cookie);
    expect(running).toMatchObject({
      state: "running",
      configured: true,
      credentialConfigured: true,
      url: CONFIG.url,
      missing: [],
      lastSuccessAt: null,
      lastError: null,
      refs: [],
    });
    expect(running.lastAttemptAt).not.toBeNull();

    push.answer({ status: "pushed", refs: REFS });
    await server.app.mirror.idle();
    const ok = await get(server, cookie);
    expect(ok.state).toBe("ok");
    expect(ok.lastSuccessAt).not.toBeNull();
    expect(ok.refs).toEqual([
      { name: "main", commit: "a".repeat(40) },
      { name: "snapshot/ist-2026", commit: "b".repeat(40) },
    ]);

    const sync = await server.app.inject({ method: "POST", url: SYNC, headers: { cookie } });
    expect(sync.statusCode).toBe(200);
    expect(MirrorStatusResponse.parse(sync.json()).state).toBe("running");
    await push.waiting();
    push.answer({
      status: "failed",
      reason: "exit",
      exitCode: 128,
      message: "fatal: unable to access 'https://git.example.com/': 503",
    });
    await server.app.mirror.idle();
    const failing = await get(server, cookie);
    expect(failing.state).toBe("failing");
    expect(failing.lastError?.message).toBe(
      "fatal: unable to access 'https://git.example.com/': 503",
    );
    expect(failing.lastError?.since).toBe(failing.lastAttemptAt);
    // The refs of the last success stay.
    expect(failing.refs).toEqual(ok.refs);
    const text = await readable(server, [JSON.stringify([running, ok, failing]), sync.body]);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(BASIC);
  });

  test("with an outbound proxy: no answer, log line or audit row names it", async () => {
    const password = "proxy-routes-secret";
    const proxy = `http://svc-c4v:${password}@proxy.internal.example:3128`;
    const { server, cookie, push } = await serverWith({ ...CONFIG, proxy });
    await push.waiting();
    push.answer({ status: "pushed", refs: REFS });
    await server.app.mirror.idle();
    const ok = await get(server, cookie);
    expect(ok.state).toBe("ok");
    const sync = await server.app.inject({ method: "POST", url: SYNC, headers: { cookie } });
    expect(sync.statusCode).toBe(200);
    await push.waiting();
    push.answer({
      status: "failed",
      reason: "exit",
      exitCode: 128,
      message:
        "fatal: unable to access 'https://git.example.com': CONNECT tunnel failed, response 407",
    });
    await server.app.mirror.idle();
    const failing = await get(server, cookie);
    expect(failing.state).toBe("failing");
    const text = await readable(server, [JSON.stringify([ok, failing]), sync.body]);
    expect(text).toContain("mirror-sync");
    for (const secret of [password, "svc-c4v", "proxy.internal.example"]) {
      expect(text).not.toContain(secret);
    }
  });

  test("Jetzt spiegeln starts a push and writes one mirror-sync audit row without values", async () => {
    const { server, cookie, push } = await serverWith(CONFIG);
    await push.waiting();
    push.answer({ status: "pushed", refs: REFS });
    await server.app.mirror.idle();
    expect(push.count).toBe(1);

    const sync = await server.app.inject({ method: "POST", url: SYNC, headers: { cookie } });
    expect(sync.statusCode).toBe(200);
    await push.waiting();
    expect(push.count).toBe(2);
    push.answer({ status: "pushed", refs: REFS });
    await server.app.mirror.idle();

    const rows = await server.db.select().from(auditEvents);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      type: "mirror-sync",
      tokenId: null,
      transport: "rest",
      ref: null,
      origin: null,
      details: {},
    });
    const log = await server.app.inject({
      method: "GET",
      url: "/api/v1/admin/audit?kind=mirror",
      headers: { cookie },
    });
    expect(log.statusCode).toBe(200);
    expect(log.json().events).toEqual([
      expect.objectContaining({
        type: "mirror-sync",
        actor: expect.objectContaining({ id: expect.any(String) }),
      }),
    ]);
    const text = await readable(server, [sync.body, log.body]);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(BASIC);
    expect(JSON.stringify(rows)).not.toContain("git.example.com");
  });

  test("non-admins and API tokens get 403 on both routes, nothing is audited or pushed", async () => {
    const { server, cookie, push } = await serverWith(CONFIG);
    await push.waiting();
    push.answer({ status: "pushed", refs: REFS });
    await server.app.mirror.idle();
    const { userId } = await sessionFor(server, [{ role: "admin" }]);
    const token = await createApiToken(server.db, {
      userId,
      name: "admin-token",
      expiresInDays: 1,
      scopes: ["read", "propose", "commit"],
    });
    const answers: string[] = [];
    for (const [method, url] of [
      ["GET", STATUS],
      ["POST", SYNC],
    ] as const) {
      const anonymous = await server.app.inject({ method, url });
      expect(anonymous.statusCode, `${method} ${url}`).toBe(401);
      for (const headers of [
        { authorization: `Bearer ${token.token}` },
        { cookie, authorization: `Bearer ${token.token}` },
      ]) {
        const response = await server.app.inject({ method, url, headers });
        expect(response.statusCode, `${method} ${url}`).toBe(403);
        expect(response.json().code).toBe("session_required");
        answers.push(response.body);
      }
      for (const role of ["expert", "keyuser", "viewer"] as const) {
        const other = await sessionFor(server, [
          { role, ...(role === "keyuser" ? { department: "einkauf" } : {}) },
        ]);
        const response = await server.app.inject({
          method,
          url,
          headers: { cookie: other.cookie },
        });
        expect(response.statusCode, `${role} ${method} ${url}`).toBe(403);
        answers.push(response.body);
      }
    }
    expect(push.count).toBe(1);
    expect(await server.db.select().from(auditEvents)).toHaveLength(0);
    const text = await readable(server, answers);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(BASIC);
  });
});
