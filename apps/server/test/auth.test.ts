import {
  AuditEventsResponse,
  LOGIN_FAILURE_WINDOW_SECONDS,
  LOGIN_MAX_FAILURES,
  ROUTES,
} from "@c4visual/api-contract";
import { count, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { describe, expect, test } from "vitest";
import type { LocalAdmin } from "../src/auth/local-admin.ts";
import { LOGIN_MAX_WAITING } from "../src/auth/login-throttle.ts";
import { hashPassword } from "../src/auth/password.ts";
import { createSession, hashToken } from "../src/auth/sessions.ts";
import { apiTokens, auditEvents, roleAssignments, sessions, users } from "../src/db/schema.ts";
import { buildInfo } from "../src/version.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import {
  ADMIN,
  eventually,
  FAST_SCRYPT,
  login,
  type TestServer,
  useInflight,
  userWith,
  useTestServer,
} from "./helpers.ts";

import { loginAuditClock } from "./login-audit-clock.ts";

const startServer = useTestServer();
const track = useInflight();
const HOUR = 60 * 60 * 1000;

/** Creates an API token from a login session; returns the plain token. */
async function apiTokenFor(server: TestServer, cookie: string, name: string): Promise<string> {
  const response = await server.app.inject({
    method: "POST",
    url: "/api/v1/api-tokens",
    headers: { cookie },
    payload: { name },
  });
  expect(response.statusCode).toBe(201);
  return response.json().token as string;
}

async function bearerStatus(server: TestServer, token: string): Promise<number> {
  const response = await server.app.inject({
    method: "GET",
    url: "/api/v1/session",
    headers: { authorization: `Bearer ${token}` },
  });
  return response.statusCode;
}

/** The parsed log lines of revoked API tokens. */
function revokedTokenLogs(server: TestServer): Array<Record<string, unknown>> {
  return server.logs
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.msg === "api token revoked: sign-in provider no longer configured");
}

function tokenOf(cookieHeader: string): string {
  // `name=<token>.<signature>`
  const value = cookieHeader.slice(cookieHeader.indexOf("=") + 1);
  return value.slice(0, value.lastIndexOf("."));
}

describe("POST /api/v1/auth/login", () => {
  test("logs the local admin in with an HttpOnly, SameSite=Lax session cookie", async () => {
    const { app, db } = await startServer();
    const before = Date.now();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: ADMIN,
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body).toEqual({
      user: { id: expect.any(String), displayName: "admin" },
      build: buildInfo(),
      role: "admin",
      departments: [],
      aiAvailable: false,
      aiUses: { documentDrafts: false, processDrafts: false },
      gitHttp: true,
      mcpOAuth: true,
    });
    expect(response.cookies).toHaveLength(1);
    const [cookie] = response.cookies;
    expect(cookie).toMatchObject({
      name: "c4v_session",
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
    });
    expect(cookie?.secure).toBeFalsy();
    const expires = cookie?.expires?.getTime() ?? 0;
    expect(expires).toBeGreaterThan(before + 12 * HOUR - 60_000);
    expect(expires).toBeLessThan(Date.now() + 12 * HOUR + 1000);

    const stored = await db.select().from(sessions);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.userId).toBe(body.user.id);
    // Only the token's hash is stored, never the token itself.
    expect(stored[0]?.tokenHash).toBe(hashToken(tokenOf(`c=${cookie?.value}`)));
  });

  test("sets a Secure __Host- cookie when the public URL is https", async () => {
    const { app } = await startServer({ config: { publicUrl: "https://c4visual.example.com" } });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: ADMIN,
    });
    expect(response.cookies[0]).toMatchObject({ name: "__Host-c4v_session", secure: true });
  });

  test("uses the configured session lifetime", async () => {
    const { app } = await startServer({
      config: { session: { secret: "x".repeat(32), ttlHours: 1 } },
    });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: ADMIN,
    });
    const expires = response.cookies[0]?.expires?.getTime() ?? 0;
    expect(Math.abs(expires - Date.now() - HOUR)).toBeLessThan(60_000);
  });

  test("accepts C4V_ADMIN_PASSWORD_HASH instead of a plain password", async () => {
    const passwordHash = await hashPassword("another long password", FAST_SCRYPT);
    const { app } = await startServer({
      config: { localAdmin: { username: "root", passwordHash } },
    });
    await login(app, { username: "root", password: "another long password" });
    const wrong = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "root", password: ADMIN.password },
    });
    expect(wrong.statusCode).toBe(401);
  });

  test.each([
    ["a wrong password", { username: ADMIN.username, password: "wrong password!!" }],
    ["an unknown user", { username: "root", password: ADMIN.password }],
  ])("rejects %s with 401 and no cookie", async (_case, payload) => {
    const { app, db } = await startServer();
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      code: "invalid_credentials",
      message: "Unknown user or wrong password",
    });
    expect(response.cookies).toHaveLength(0);
    expect(await db.select().from(sessions)).toHaveLength(0);
  });

  test("rejects every login when the local admin is disabled", async () => {
    const { app } = await startServer({ config: { localAdmin: null } });
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: ADMIN,
    });
    expect(response.statusCode).toBe(401);
  });

  test.each([
    ["no body", undefined],
    ["a missing password", { username: "admin" }],
    ["a non-string password", { username: "admin", password: 42 }],
  ])("answers 400 to %s", async (_case, payload) => {
    const { app } = await startServer();
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "bad_request" });
  });

  test("answers 400 with the error shape to an unparsable JSON body", async () => {
    const { app } = await startServer();
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      headers: { "content-type": "application/json" },
      payload: "{not json",
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "bad_request", message: expect.any(String) });
  });

  test("creates the admin user and grant once, and replaces the previous session", async () => {
    const { app, db } = await startServer();
    const first = await login(app);
    const second = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: ADMIN,
      headers: { cookie: first },
    });
    expect(second.statusCode).toBe(200);

    const [userCount] = await db.select({ n: count() }).from(users);
    const [grantCount] = await db.select({ n: count() }).from(roleAssignments);
    expect([userCount?.n, grantCount?.n]).toEqual([1, 1]);
    const remaining = await db.select({ tokenHash: sessions.tokenHash }).from(sessions);
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.tokenHash).not.toBe(hashToken(tokenOf(first)));

    const old = await app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie: first },
    });
    expect(old.statusCode).toBe(401);
  });
});

describe("sessions", () => {
  test("GET /api/v1/session returns the logged-in admin", async () => {
    const { app } = await startServer();
    const cookie = await login(app);
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ user: { displayName: "admin" }, role: "admin" });
  });

  test("reports C4V_GIT_HTTP as gitHttp in the login, session and identity answers", async () => {
    const { app } = await startServer({ config: { gitHttp: false } });
    const loggedIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: ADMIN.username, password: ADMIN.password },
    });
    expect(loggedIn.json()).toMatchObject({ gitHttp: false });
    const cookie = `${loggedIn.cookies[0]?.name}=${loggedIn.cookies[0]?.value}`;
    for (const url of [ROUTES.session.path, ROUTES.identitySession.path]) {
      const response = await app.inject({ method: "GET", url, headers: { cookie } });
      expect(response.statusCode, url).toBe(200);
      expect(response.json(), url).toMatchObject({ gitHttp: false });
    }
  });

  test.each([
    ["https://c4visual.example.com/", "https://c4visual.example.com"],
    // What only this server can open is no address for a sheet of paper.
    ["http://localhost:3000", undefined],
  ])("names C4V_PUBLIC_URL %s in the session as %s", async (publicUrl, expected) => {
    const { app } = await startServer({ config: { publicUrl } });
    const loggedIn = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: ADMIN.username, password: ADMIN.password },
    });
    expect(loggedIn.json().publicUrl).toBe(expected);
    const cookie = `${loggedIn.cookies[0]?.name}=${loggedIn.cookies[0]?.value}`;
    for (const url of [ROUTES.session.path, ROUTES.identitySession.path]) {
      const response = await app.inject({ method: "GET", url, headers: { cookie } });
      expect(response.json().publicUrl, url).toBe(expected);
    }
  });

  test("rejects an expired session and clears its cookie", async () => {
    const { app, db } = await startServer();
    const cookie = await login(app);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    const response = await app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(401);
    expect(response.cookies[0]).toMatchObject({ name: "c4v_session", value: "" });
  });

  test("checks session expiry on the access control's injected clock, as API token expiry", async () => {
    // Long past on the system clock: a session that expired an hour after it on the system clock
    // holds while the injected clock stands before its expiry, and not after.
    let now = new Date("2026-01-05T08:00:00Z");
    const server = await startServer({ deps: { now: () => now } });
    await server.app.ready();
    const userId = await userWith(server, [{ role: "viewer" }]);
    const { token } = await createSession(server.db, { userId, ttlHours: 1 }, now);
    const cookie = `c4v_session=${server.app.signCookie(token)}`;
    const read = () =>
      server.app.inject({ method: "GET", url: "/api/v1/session", headers: { cookie } });
    expect((await read()).statusCode).toBe(200);
    now = new Date(now.getTime() + HOUR - 1);
    expect((await read()).statusCode).toBe(200);
    now = new Date(now.getTime() + 1);
    const expired = await read();
    expect(expired.statusCode).toBe(401);
    expect(expired.cookies[0]).toMatchObject({ name: "c4v_session", value: "" });
    // A login starts its session on the same clock: it expires `ttlHours` after the injected time.
    const login12h = await login(server.app);
    const [fresh] = await server.db.select().from(sessions);
    expect(fresh?.expiresAt.getTime()).toBe(now.getTime() + 12 * HOUR);
    now = new Date(now.getTime() + 12 * HOUR - 1);
    const held = await server.app.inject({ url: "/api/v1/session", headers: { cookie: login12h } });
    expect(held.statusCode).toBe(200);
    // The identity route rechecks the login after its reads on the same clock.
    const identity = await server.app.inject({
      url: ROUTES.identitySession.path,
      headers: { cookie: login12h },
    });
    expect(identity.statusCode).toBe(200);
  });

  test("purges expired sessions at the next login", async () => {
    const { app, db } = await startServer();
    await login(app);
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    await login(app);
    expect(await db.select().from(sessions)).toHaveLength(1);
  });

  test("rejects a cookie with a forged signature", async () => {
    const { app } = await startServer();
    const cookie = await login(app);
    const forged = `c4v_session=${tokenOf(cookie)}.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`;
    const unsigned = `c4v_session=${tokenOf(cookie)}`;
    for (const header of [forged, unsigned]) {
      const response = await app.inject({
        method: "GET",
        url: "/api/v1/session",
        headers: { cookie: header },
      });
      expect(response.statusCode).toBe(401);
    }
  });

  test("rejects a session cookie signed with another secret", async () => {
    const server = await startServer();
    // Same database, so the session exists: only the signature can make it fail.
    const other = await startServer({
      database: { db: server.db, client: server.client },
      config: { session: { secret: "a-different-secret-0123456789abcdef", ttlHours: 12 } },
    });
    const cookie = await login(other.app);
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(401);
    expect(await server.db.select().from(sessions)).toHaveLength(1);
  });
});

describe("POST /api/v1/auth/logout", () => {
  test("deletes the session and clears the cookie", async () => {
    const { app, db } = await startServer();
    const cookie = await login(app);
    const response = await app.inject({
      method: "POST",
      url: "/api/v1/auth/logout",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(204);
    expect(response.cookies[0]).toMatchObject({ name: "c4v_session", value: "" });
    expect(await db.select().from(sessions)).toHaveLength(0);

    const after = await app.inject({ method: "GET", url: "/api/v1/session", headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  test("succeeds without a session", async () => {
    const { app } = await startServer();
    const response = await app.inject({ method: "POST", url: "/api/v1/auth/logout" });
    expect(response.statusCode).toBe(204);
  });
});

describe("startup", () => {
  test("revokes sessions of a local admin that is no longer configured", async () => {
    const first = await startServer();
    const cookie = await login(first.app);
    const database = { db: first.db, client: first.client };

    const renamed = await startServer({
      database,
      config: { localAdmin: { username: "root", password: ADMIN.password } },
    });
    const response = await renamed.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(401);
    expect(await first.db.select().from(sessions)).toHaveLength(0);
  });

  test("keeps sessions of the configured local admin across restarts", async () => {
    const first = await startServer();
    const cookie = await login(first.app);
    const restarted = await startServer({ database: { db: first.db, client: first.client } });
    const response = await restarted.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
  });

  test("revokes all local sessions when the local admin is disabled", async () => {
    const first = await startServer();
    await login(first.app);
    const disabled = await startServer({
      database: { db: first.db, client: first.client },
      config: { localAdmin: null },
    });
    await disabled.app.ready();
    const local = await first.db
      .select()
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId));
    expect(local).toHaveLength(0);
  });

  test("revokes the API tokens of a local admin that is no longer configured, one log line each", async () => {
    const first = await startServer();
    const cookie = await login(first.app);
    const ci = await apiTokenFor(first, cookie, "CI on build server");
    const mcp = await apiTokenFor(first, cookie, "MCP laptop");
    const [admin] = await first.db.select({ id: users.id }).from(users);
    const database = { db: first.db, client: first.client };

    const restarted = await startServer({ database });
    expect(await bearerStatus(restarted, ci)).toBe(200);
    expect(revokedTokenLogs(restarted)).toEqual([]);

    const renamed = await startServer({
      database,
      config: { localAdmin: { username: "root", password: ADMIN.password } },
    });
    expect(await bearerStatus(renamed, ci)).toBe(401);
    expect(await bearerStatus(renamed, mcp)).toBe(401);
    expect(await first.db.select().from(apiTokens)).toHaveLength(0);
    const logged = revokedTokenLogs(renamed);
    expect(
      logged.map(({ userId, tokenName, provider, level }) => ({
        userId,
        tokenName,
        provider,
        level,
      })),
    ).toEqual([
      { userId: admin?.id, tokenName: "CI on build server", provider: "local", level: 40 },
      { userId: admin?.id, tokenName: "MCP laptop", provider: "local", level: 40 },
    ]);
    const output = renamed.logs.join("");
    for (const token of [ci, mcp]) expect(output).not.toContain(token);
    expect(output).not.toContain(hashToken(ci));

    // Revoked for good: the old username coming back restores nothing.
    const back = await startServer({ database });
    expect(await bearerStatus(back, ci)).toBe(401);
  });

  test("keeps the configured local admin's tokens while revoking the others", async () => {
    const first = await startServer();
    const old = await apiTokenFor(first, await login(first.app), "old admin");
    const database = { db: first.db, client: first.client };
    const root = { username: "root", password: ADMIN.password };
    const renamed = await startServer({ database, config: { localAdmin: root } });
    const current = await apiTokenFor(renamed, await login(renamed.app, root), "new admin");

    const restarted = await startServer({ database, config: { localAdmin: root } });
    expect(await bearerStatus(restarted, current)).toBe(200);
    expect(await bearerStatus(restarted, old)).toBe(401);
    expect(revokedTokenLogs(restarted)).toEqual([]);
  });

  test("revokes every local user's tokens when the local admin is disabled", async () => {
    const first = await startServer();
    const token = await apiTokenFor(first, await login(first.app), "CLI");
    const disabled = await startServer({
      database: { db: first.db, client: first.client },
      config: { localAdmin: null },
    });
    await disabled.app.ready();
    expect(await bearerStatus(disabled, token)).toBe(401);
    expect(revokedTokenLogs(disabled).map((line) => line.provider)).toEqual(["local"]);
  });
});

/** A local login from `address` (the peer's, as without `C4V_TRUST_PROXY`). */
function loginFrom(
  app: FastifyInstance,
  address: string,
  password: string = ADMIN.password,
  headers: Record<string, string> = {},
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/auth/login",
    remoteAddress: address,
    headers,
    payload: { username: ADMIN.username, password },
  });
}

/** The local admin with a credential check the test counts. */
function countedAdmin(): LocalAdmin & { readonly checks: () => number } {
  let checks = 0;
  return {
    username: ADMIN.username,
    async verify(username, password) {
      checks += 1;
      return username === ADMIN.username && password === ADMIN.password;
    },
    checks: () => checks,
  };
}

function logged(server: TestServer, message: string): Array<Record<string, unknown>> {
  return server.logs
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.msg === message);
}

// The local login is throttled per address, so anonymous connections cannot keep every
// libuv thread busy with scrypt or guess a password without end.
describe("local login throttle", () => {
  test("the 11th failure from one address is 429 with Retry-After and checks no password; it passes again after the window", async () => {
    let clock = Date.UTC(2026, 10, 14, 9);
    const admin = countedAdmin();
    const server = await startServer({
      deps: { localAdmin: admin, now: () => new Date(clock) },
    });
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      const failed = await loginFrom(server.app, "203.0.113.7", `wrong-password-${i}`);
      expect([failed.statusCode, failed.json().code]).toEqual([401, "invalid_credentials"]);
      expect(failed.headers["retry-after"]).toBeUndefined();
    }
    expect(admin.checks()).toBe(LOGIN_MAX_FAILURES);

    // The right password too: nothing is checked while the address is refused.
    for (const password of ["wrong-password-11", ADMIN.password]) {
      const refused = await loginFrom(server.app, "203.0.113.7", password);
      expect(refused.statusCode).toBe(429);
      expect(refused.headers["retry-after"]).toBe(String(LOGIN_FAILURE_WINDOW_SECONDS));
      expect(ROUTES.login.errors).toContain("too_many_attempts");
      expect(refused.json()).toEqual({
        code: "too_many_attempts",
        message: "Too many sign-in attempts",
        details: { retryAfterSeconds: LOGIN_FAILURE_WINDOW_SECONDS },
      });
      expect(refused.cookies).toEqual([]);
    }
    expect(admin.checks()).toBe(LOGIN_MAX_FAILURES);
    expect(logged(server, "local login throttled")).toHaveLength(2);
    expect(logged(server, "local login throttled")[0]).toMatchObject({
      level: 40,
      clientAddress: "203.0.113.7",
      reason: "limited",
      retryAfterSeconds: LOGIN_FAILURE_WINDOW_SECONDS,
    });
    // The failed line names the client address (the audit log never does).
    expect(logged(server, "local login failed")[0]).toMatchObject({
      level: 40,
      clientAddress: "203.0.113.7",
    });

    clock += (LOGIN_FAILURE_WINDOW_SECONDS - 1) * 1000;
    const stillRefused = await loginFrom(server.app, "203.0.113.7");
    expect([stillRefused.statusCode, stillRefused.headers["retry-after"]]).toEqual([429, "1"]);
    clock += 1000;
    expect((await loginFrom(server.app, "203.0.113.7")).statusCode).toBe(200);
  });

  test("a correct login still works after failures from another address, and a success does not reset its address", async () => {
    const server = await startServer();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      await loginFrom(server.app, "203.0.113.7", "wrong-password");
    }
    expect((await loginFrom(server.app, "203.0.113.7")).statusCode).toBe(429);
    expect((await loginFrom(server.app, "198.51.100.4")).statusCode).toBe(200);

    // One below the limit, a success, then the window's tenth failure: the next one is refused.
    for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) {
      expect((await loginFrom(server.app, "198.51.100.9", "wrong-password")).statusCode).toBe(401);
    }
    expect((await loginFrom(server.app, "198.51.100.9")).statusCode).toBe(200);
    expect((await loginFrom(server.app, "198.51.100.9", "wrong-password")).statusCode).toBe(401);
    expect((await loginFrom(server.app, "198.51.100.9", "wrong-password")).statusCode).toBe(429);
  });

  test("behind a trusted proxy the limit counts per client, not per proxy (C4V_TRUST_PROXY)", async () => {
    const server = await startServer({ config: { trustProxy: ["172.18.0.1"] } });
    const through = (client: string, password?: string) =>
      loginFrom(server.app, "172.18.0.1", password, { "x-forwarded-for": client });
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await through("203.0.113.7", "wrong-password");
    expect((await through("203.0.113.7")).statusCode).toBe(429);
    expect((await through("198.51.100.4")).statusCode).toBe(200);
  });

  test("many logins at once: one password check at a time, eight wait, the rest get 429 at once", async () => {
    const open: Array<() => void> = [];
    let started = 0;
    let running = 0;
    let most = 0;
    const held: LocalAdmin = {
      username: ADMIN.username,
      verify: () =>
        new Promise<boolean>((resolve) => {
          started += 1;
          running += 1;
          most = Math.max(most, running);
          open.push(() => {
            running -= 1;
            resolve(false);
          });
        }),
    };
    const server = await startServer({ deps: { localAdmin: held } });
    const answers: number[] = [];
    const retryAfter: Array<string | undefined> = [];
    const total = 1 + LOGIN_MAX_WAITING + 4;
    const requests = Array.from({ length: total }, (_unused, i) =>
      track(
        loginFrom(server.app, `198.51.100.${i}`, "wrong-password").then((response) => {
          answers.push(response.statusCode);
          if (response.statusCode === 429) retryAfter.push(String(response.headers["retry-after"]));
          return response;
        }),
      ),
    );
    // The overflow is answered while the first check is still open.
    await eventually(() => answers.length === 4);
    expect(answers).toEqual([429, 429, 429, 429]);
    expect(retryAfter).toEqual(["1", "1", "1", "1"]);
    expect(started).toBe(1);
    expect(logged(server, "local login throttled")[0]).toMatchObject({ reason: "busy" });

    for (let i = 0; i < 1 + LOGIN_MAX_WAITING; i++) {
      await eventually(() => open.length === 1);
      open.shift()?.();
    }
    const statuses = (await Promise.all(requests)).map((response) => response.statusCode);
    expect(statuses.filter((status) => status === 401)).toHaveLength(1 + LOGIN_MAX_WAITING);
    expect(statuses.filter((status) => status === 429)).toHaveLength(4);
    expect(started).toBe(1 + LOGIN_MAX_WAITING);
    expect(most).toBe(1);
  });

  test("no local password login: 401 without a check or a count, however often", async () => {
    const server = await startServer({
      config: { localAdmin: null, localAccounts: { setting: "false", enabled: false } },
    });
    for (let i = 0; i < LOGIN_MAX_FAILURES + 2; i++) {
      expect((await loginFrom(server.app, "203.0.113.7")).statusCode).toBe(401);
    }
  });
});

describe("sign-ins in the audit log", () => {
  test.each(["before", "after"] as const)(
    "failed sign-ins form one complete event when the window ends %s the successful sign-in",
    async (flushWhen) => {
      const events: AuditEvent[] = [];
      const clock = loginAuditClock();
      const server = await startServer({
        signInAudit: true,
        deps: {
          recordAudit: async (event) => void events.push(event),
          failedLoginAuditMs: 20,
          failedLoginAuditSchedule: clock.schedule,
        },
      });
      for (let i = 0; i < 3; i++) {
        expect((await loginFrom(server.app, "203.0.113.7", "wrong-password")).statusCode).toBe(401);
      }
      expect(events).toEqual([]);
      expect(clock.windows).toEqual([20]);
      expect(clock.pending).toBe(1);
      if (flushWhen === "before") clock.advanceBy(20);
      const response = await loginFrom(server.app, "203.0.113.7");
      expect(response.statusCode).toBe(200);
      const userId = response.json().user.id as string;
      if (flushWhen === "after") clock.advanceBy(20);
      const succeeded: AuditEvent = {
        type: "login",
        actor: { userId, tokenId: null, transport: "rest" },
        method: "local",
      };
      const failed: AuditEvent = { type: "login-failed", actor: null, method: "local", count: 3 };
      expect(events).toEqual(flushWhen === "before" ? [failed, succeeded] : [succeeded, failed]);
      expect(clock.pending).toBe(0);
      await server.app.close();
      clock.advanceBy(20);
      expect(events).toEqual(flushWhen === "before" ? [failed, succeeded] : [succeeded, failed]);
    },
  );

  test("the app's close records the failures still counted", async () => {
    const events: AuditEvent[] = [];
    const server = await startServer({
      signInAudit: true,
      deps: { recordAudit: async (event) => void events.push(event) },
    });
    await loginFrom(server.app, "203.0.113.7", "wrong-password");
    await loginFrom(server.app, "203.0.113.7", "wrong-password");
    expect(events).toEqual([]);
    await server.app.close();
    expect(events).toEqual([{ type: "login-failed", actor: null, method: "local", count: 2 }]);
  });

  test("the database closes after the app's close hooks have recorded the failures", async () => {
    const order: string[] = [];
    const server = await startServer({
      signInAudit: true,
      deps: {
        recordAudit: async (event) => void order.push(event.type),
        afterClose: async () => void order.push("database closed"),
      },
    });
    await loginFrom(server.app, "203.0.113.7", "wrong-password");
    expect(order).toEqual([]);
    await server.app.close();
    expect(order).toEqual(["login-failed", "database closed"]);
  });

  test("the audit page lists them under sessions: who signed in how, how many failed, no address", async () => {
    const clock = loginAuditClock();
    const server = await startServer({
      signInAudit: true,
      deps: { failedLoginAuditMs: 20, failedLoginAuditSchedule: clock.schedule },
    });
    await loginFrom(server.app, "203.0.113.7", "wrong-password");
    await loginFrom(server.app, "203.0.113.7", "wrong-password");
    expect(await server.db.select().from(auditEvents)).toEqual([]);
    expect(clock.windows).toEqual([20]);
    expect(clock.pending).toBe(1);
    clock.advanceBy(20);
    await eventually(async () => (await server.db.select().from(auditEvents)).length === 1);
    expect(clock.pending).toBe(0);
    const cookie = await login(server.app);
    const log = await server.app.inject({
      method: "GET",
      url: "/api/v1/admin/audit?kind=sessions",
      headers: { cookie },
    });
    expect(log.statusCode, log.body).toBe(200);
    const listed = AuditEventsResponse.parse(log.json()).events;
    expect(
      listed.map(({ type, actor, transport, login: signIn }) => ({
        type,
        actor: actor?.displayName ?? null,
        transport,
        signIn,
      })),
    ).toEqual([
      { type: "login", actor: "admin", transport: "rest", signIn: { method: "local", count: 1 } },
      { type: "login-failed", actor: null, transport: null, signIn: { method: "local", count: 2 } },
    ]);
    // The rows hold the method and the count only.
    const rows = await server.db.select().from(auditEvents);
    expect(rows.map((row) => row.details)).toEqual([
      { method: "local", count: 2 },
      { method: "local", count: 1 },
    ]);
    expect(JSON.stringify(rows)).not.toContain("203.0.113.7");
    // The type filter finds each; other kinds have none of them.
    for (const [query, types] of [
      ["type=login", ["login"]],
      ["type=login-failed", ["login-failed"]],
      ["kind=api-tokens", []],
    ] as const) {
      const filtered = await server.app.inject({
        method: "GET",
        url: `/api/v1/admin/audit?${query}`,
        headers: { cookie },
      });
      expect(
        AuditEventsResponse.parse(filtered.json()).events.map((event) => event.type),
        query,
      ).toEqual(types);
    }
  });

  test("a failed audit record never fails the sign-in", async () => {
    const server = await startServer({
      signInAudit: true,
      deps: {
        recordAudit: async () => {
          throw new Error("audit store down");
        },
      },
    });
    expect((await loginFrom(server.app, "203.0.113.7")).statusCode).toBe(200);
    expect(logged(server, "audit record failed")[0]).toMatchObject({ auditType: "login" });
  });
});

// With https in C4V_PUBLIC_URL the cookie is Secure, and a browser on plain http (any host
// but this machine) drops it: the login answers 200 and the next request has no session.
describe("a login over plain http beside an https public URL", () => {
  const WARNING =
    "local login over plain http: the browser drops the Secure session cookie; open the app at " +
    "its https address (C4V_PUBLIC_URL)";

  test("warns in the log when the page's origin is plain http on another host", async () => {
    const server = await startServer({ config: { publicUrl: "https://c4visual.example.com" } });
    // The page and the request go to the same host, over plain http.
    const response = await loginFrom(server.app, "192.168.1.20", ADMIN.password, {
      origin: "http://c4visual.lan:3000",
      host: "c4visual.lan:3000",
    });
    expect(response.statusCode).toBe(200);
    expect(logged(server, WARNING)).toHaveLength(1);
    expect(logged(server, WARNING)[0]).toMatchObject({ level: 40 });
  });

  test.each([
    ["the https address", "https://c4visual.example.com", "https://c4visual.example.com"],
    [
      "this machine, which browsers treat as secure",
      "https://c4visual.example.com",
      "http://127.0.0.1:3000",
    ],
    ["no Origin header (curl)", "https://c4visual.example.com", undefined],
    ["an http install", "http://c4visual.lan:3000", "http://c4visual.lan:3000"],
  ])("does not warn for %s", async (_name, publicUrl, origin) => {
    const server = await startServer({ config: { publicUrl } });
    const response = await loginFrom(
      server.app,
      "192.168.1.20",
      ADMIN.password,
      // The request goes to the host of the page that sends it.
      origin === undefined ? {} : { origin, host: new URL(origin).host },
    );
    expect(response.statusCode).toBe(200);
    expect(logged(server, WARNING)).toEqual([]);
  });
});

test.each([true, false] as const)(
  "session and login report configured MCP OAuth availability %s",
  async (mcpOAuth) => {
    const { app } = await startServer({ config: { mcpOAuth } });
    const answer = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: ADMIN.username, password: ADMIN.password },
    });
    expect(answer.statusCode).toBe(200);
    expect(answer.json()).toMatchObject({ mcpOAuth });
    const cookie = `${answer.cookies[0]?.name}=${answer.cookies[0]?.value}`;
    for (const url of [ROUTES.session.path, ROUTES.identitySession.path]) {
      const result = await app.inject({ method: "GET", url, headers: { cookie } });
      expect(result.statusCode).toBe(200);
      expect(result.json()).toMatchObject({ mcpOAuth });
    }
  },
);
