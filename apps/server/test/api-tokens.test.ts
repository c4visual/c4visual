import { randomBytes } from "node:crypto";
import { ROLE_TOKEN_SCOPES, ROUTES, TOKEN_SCOPES, type TokenScope } from "@c4visual/api-contract";
import { eq, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import * as tokens from "../src/auth/api-tokens.ts";
import { resolveApiToken } from "../src/auth/api-tokens.ts";
import { endUserSessions, hashToken } from "../src/auth/sessions.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { apiTokens, roleAssignments } from "../src/db/schema.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import {
  databaseBefore,
  insertUserBefore,
  login,
  sessionFor,
  type TestDatabase,
  type TestServer,
  useTestServer,
} from "./helpers.ts";

const startServer = useTestServer();
afterEach(() => vi.restoreAllMocks());
const DAY = 24 * 60 * 60 * 1000;

async function createToken(
  server: TestServer,
  headers: Record<string, string>,
  payload: object = { name: "CLI on build server" },
) {
  return server.app.inject({ method: "POST", url: "/api/v1/api-tokens", headers, payload });
}

async function tokenFor(
  server: TestServer,
  cookie: string,
  scopes?: readonly TokenScope[],
): Promise<string> {
  const payload = { name: "CLI on build server", ...(scopes ? { scopes } : {}) };
  const response = await createToken(server, { cookie }, payload);
  expect(response.statusCode).toBe(201);
  return response.json().token as string;
}

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** Every non-empty subset of the scopes, in `TOKEN_SCOPES` order. */
const SCOPE_SETS: readonly (readonly TokenScope[])[] = [1, 2, 3, 4, 5, 6, 7].map((bits) =>
  TOKEN_SCOPES.filter((_, index) => (bits >> index) & 1),
);

describe("POST /api/v1/api-tokens", () => {
  test("creates a token, shows it once and stores only its hash", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const before = Date.now();
    const response = await createToken(server, { cookie });

    expect(response.statusCode).toBe(201);
    const body = response.json();
    // The answer is what the contract promises: a UUID id, ISO dates, a well-formed secret.
    expect(ROUTES.createApiToken.response.parse(body)).toEqual(body);
    expect(body).toEqual({
      id: expect.any(String),
      name: "CLI on build server",
      // ADR-0024: least privilege by default.
      scopes: ["read"],
      token: expect.stringMatching(/^c4v_[A-Za-z0-9_-]{43}$/),
      createdAt: expect.any(String),
      expiresAt: expect.any(String),
      lastUsedAt: null,
    });
    const expires = Date.parse(body.expiresAt);
    expect(expires).toBeGreaterThanOrEqual(before + 90 * DAY);
    expect(expires).toBeLessThan(Date.now() + 90 * DAY + 1000);

    const [stored] = await server.db.select().from(apiTokens);
    expect(stored).toMatchObject({
      userId,
      tokenHash: hashToken(body.token),
      scopes: ["read"],
    });
    expect(JSON.stringify(stored)).not.toContain(body.token);

    const list = await server.app.inject({
      method: "GET",
      url: "/api/v1/api-tokens",
      headers: { cookie },
    });
    expect(ROUTES.listApiTokens.response.parse(list.json())).toEqual(list.json());
    expect(list.json()).toEqual({ tokens: [{ ...body, token: undefined }] });
    expect(list.body).not.toContain(body.token);
  });

  test("takes an expiry of 1 to 365 days", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    const ok = await createToken(server, { cookie }, { name: "short", expiresInDays: 1 });
    expect(Date.parse(ok.json().expiresAt) - Date.now()).toBeLessThan(DAY + 1000);
    for (const payload of [
      { name: "too long", expiresInDays: 366 },
      { name: "zero", expiresInDays: 0 },
      { name: "fraction", expiresInDays: 1.5 },
      { name: "   " },
      { name: "x".repeat(101) },
      {},
    ]) {
      const response = await createToken(server, { cookie }, payload);
      expect(response.statusCode, JSON.stringify(payload)).toBe(400);
      expect(response.json()).toMatchObject({ code: "bad_request" });
    }
  });

  // ADR-0024: viewer read; keyuser read, propose; expert and admin all three.
  test("every role creates tokens with the scopes its role allows, and no others", async () => {
    const server = await startServer();
    for (const role of ["viewer", "keyuser", "expert", "admin"] as const) {
      const grant = role === "keyuser" ? { role, department: "einkauf" } : { role };
      const { cookie } = await sessionFor(server, [grant]);
      for (const scopes of SCOPE_SETS) {
        const label = `${role} [${scopes.join(", ")}]`;
        const response = await createToken(server, { cookie }, { name: label, scopes });
        const allowed = scopes.every((scope) => ROLE_TOKEN_SCOPES[role].includes(scope));
        if (allowed) {
          expect(response.statusCode, label).toBe(201);
          expect(response.json().scopes, label).toEqual(scopes);
        } else {
          expect(response.statusCode, label).toBe(400);
          const above = scopes.filter((scope) => !ROLE_TOKEN_SCOPES[role].includes(scope));
          expect(response.json(), label).toEqual({
            code: "bad_request",
            message: "A scope exceeds your role",
            details: {
              issues: above.map((scope) => ({
                path: ["scopes", scopes.indexOf(scope)],
                message: `Scope ${scope} exceeds role ${role}`,
              })),
              allowed: ROLE_TOKEN_SCOPES[role],
            },
          });
        }
      }
    }
    // 1 + 3 + 7 + 7 tokens were created.
    expect(await server.db.select().from(apiTokens)).toHaveLength(18);
  });

  test("stores scopes once each in a fixed order and refuses unknown or empty lists", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const ok = await createToken(server, { cookie }, { name: "x", scopes: ["commit", "read"] });
    expect(ok.json().scopes).toEqual(["read", "commit"]);
    for (const scopes of [[], ["merge"], ["read", "read"], "read", [null], ["none"]]) {
      const response = await createToken(server, { cookie }, { name: "bad", scopes });
      expect(response.statusCode, JSON.stringify(scopes)).toBe(400);
      expect(response.json()).toMatchObject({ code: "bad_request" });
    }
  });

  test("a login that ended while its token was stored gives no token", async () => {
    const events: AuditEvent[] = [];
    const server = await startServer({
      deps: { recordAudit: async (event) => void events.push(event) },
    });
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const store = tokens.createApiToken;
    const create = vi.spyOn(tokens, "createApiToken").mockImplementationOnce(async (...args) => {
      // The offboarding ends the sessions and revokes the tokens just before this one is stored.
      await endUserSessions(server.db, userId);
      return store(...args);
    });
    const response = await createToken(server, { cookie });
    expect(create).toHaveBeenCalledTimes(1);
    expect([response.statusCode, response.json().code]).toEqual([401, "unauthenticated"]);
    expect(await server.db.select().from(apiTokens)).toEqual([]);
    expect(events).toEqual([]);
  });

  test("a user without a role creates none", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, []);
    const response = await createToken(server, { cookie });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden" });
  });
});

describe("token routes are session only (ADR-0024)", () => {
  test("a token never creates, lists or revokes tokens, whatever its scopes", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    const token = await tokenFor(server, cookie, TOKEN_SCOPES);
    const created = (await createToken(server, { cookie })).json();
    const calls = [
      { method: "POST", url: "/api/v1/api-tokens", payload: { name: "minted" } },
      { method: "GET", url: "/api/v1/api-tokens" },
      { method: "DELETE", url: `/api/v1/api-tokens/${created.id}` },
    ] as const;
    for (const call of calls) {
      const response = await server.app.inject({ ...call, headers: bearer(token) });
      expect(response.statusCode, call.method).toBe(403);
      expect(response.json(), call.method).toMatchObject({ code: "session_required" });
    }
    expect(await server.db.select().from(apiTokens)).toHaveLength(2);
  });
});

describe("Authorization: Bearer", () => {
  test("a role drop removes rights at once; a role rise adds no scope", async () => {
    const server = await startServer();
    const { cookie, userId } = await sessionFor(server, [{ role: "expert" }]);
    const token = await tokenFor(server, cookie, TOKEN_SCOPES);
    const session = () =>
      server.app.inject({ method: "GET", url: "/api/v1/session", headers: bearer(token) });
    // A commit route: admitted, then the handler finds no staged upload (no git involved).
    const commit = () =>
      server.app.inject({
        method: "POST",
        url: "/api/v1/refs/main/uploads/u_9f2c4e1a7b3d/commit",
        headers: bearer(token),
        payload: {},
      });
    expect((await session()).json()).toMatchObject({ user: { id: userId }, role: "expert" });
    expect((await commit()).json()).toMatchObject({ code: "upload_not_found" });

    // Demoted to viewer: the token keeps reading, with the lower role, on the next request.
    await server.db
      .update(roleAssignments)
      .set({ role: "viewer" })
      .where(eq(roleAssignments.userId, userId));
    expect((await session()).json()).toMatchObject({ role: "viewer" });
    const refused = await commit();
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ code: "forbidden", message: "Requires role expert" });

    // No role left: nothing.
    await server.db.delete(roleAssignments).where(eq(roleAssignments.userId, userId));
    expect((await session()).statusCode).toBe(403);

    // A read token of a user promoted to expert still only reads.
    const reader = await sessionFor(server, [{ role: "viewer" }]);
    const readToken = await tokenFor(server, reader.cookie);
    await server.db
      .update(roleAssignments)
      .set({ role: "expert" })
      .where(eq(roleAssignments.userId, reader.userId));
    const promoted = await server.app.inject({
      method: "POST",
      url: "/api/v1/refs/main/uploads/u_9f2c4e1a7b3d/commit",
      headers: bearer(readToken),
      payload: {},
    });
    expect(promoted.statusCode).toBe(403);
    expect(promoted.json()).toMatchObject({ code: "forbidden", details: { scope: "commit" } });
  });

  test("records when a token was last used", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const token = await tokenFor(server, cookie);
    await server.app.inject({ method: "GET", url: "/api/v1/session", headers: bearer(token) });
    const [stored] = await server.db.select({ lastUsedAt: apiTokens.lastUsedAt }).from(apiTokens);
    expect(stored?.lastUsedAt?.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });

  test.each([
    ["an unknown token", `c4v_${"A".repeat(43)}`],
    ["a malformed token", "not-a-token"],
    ["an empty bearer", ""],
  ])("rejects %s with 401", async (_case, token) => {
    const server = await startServer();
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: bearer(token),
    });
    expect(response.statusCode).toBe(401);
    expect(response.headers["www-authenticate"]).toBe(
      'Bearer realm="C4visual", error="invalid_token"',
    );
  });

  test("rejects other authorization schemes, also next to a valid session cookie", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "admin" }]);
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { cookie, authorization: "Basic YWRtaW46YWRtaW4=" },
    });
    expect(response.statusCode).toBe(401);
  });

  test("rejects an expired token", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const token = await tokenFor(server, cookie);
    await server.db.update(apiTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    const response = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: bearer(token),
    });
    expect(response.statusCode).toBe(401);
  });
});

describe("DELETE /api/v1/api-tokens/:id", () => {
  test("revokes a token", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const created = (await createToken(server, { cookie })).json();
    const response = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/api-tokens/${created.id}`,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(204);
    expect(response.body).toBe("");
    const after = await server.app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: bearer(created.token),
    });
    expect(after.statusCode).toBe(401);
  });

  test("lets an admin manage only their own tokens", async () => {
    const server = await startServer();
    const owner = await sessionFor(server, [{ role: "expert" }]);
    const created = (await createToken(server, { cookie: owner.cookie })).json();
    const admin = await login(server.app);

    const list = await server.app.inject({
      method: "GET",
      url: "/api/v1/api-tokens",
      headers: { cookie: admin },
    });
    expect(list.json()).toEqual({ tokens: [] });
    const revoke = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/api-tokens/${created.id}`,
      headers: { cookie: admin },
    });
    expect(revoke.statusCode).toBe(404);
    expect(await server.db.select().from(apiTokens)).toHaveLength(1);
  });

  test("answers 404 for an id that is not a UUID", async () => {
    const server = await startServer();
    const { cookie } = await sessionFor(server, [{ role: "expert" }]);
    const response = await server.app.inject({
      method: "DELETE",
      url: "/api/v1/api-tokens/not-a-uuid",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(404);
  });
});

describe("tokens from before scopes (migration 0003_api_token_scopes)", () => {
  // Migrated up to 0002 in test/database.setup.ts, not here: initdb and the migrations take
  // seconds on a loaded machine. It boots before the test, which then runs one migration
  // run and a few queries: a PGlite boot alone took seconds on a loaded machine too.
  let before: TestDatabase | undefined;
  beforeAll(async () => {
    before = await databaseBefore("0003_api_token_scopes");
  });
  afterAll(() => before?.client.close());

  test("an expert's existing token gets all three scopes and keeps working", async () => {
    const { db } = before as TestDatabase;
    const userId = await insertUserBefore(db, { provider: "test", subject: "m1-expert" });
    await db.insert(roleAssignments).values({ userId, role: "expert", department: null });
    const token = `c4v_${randomBytes(32).toString("base64url")}`;
    await db.execute(
      sql`insert into api_tokens (user_id, name, token_hash, expires_at)
          values (${userId}, 'm1 token', ${hashToken(token)}, now() + interval '1 day')`,
    );
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    const [stored] = await db.select({ scopes: apiTokens.scopes }).from(apiTokens);
    expect(stored?.scopes).toEqual(["read", "propose", "commit"]);
    // The column keeps no default: new tokens always name their scopes.
    await expect(
      db.execute(sql`insert into api_tokens (user_id, name, token_hash)
                     values (${userId}, 'no scopes', 'h')`),
    ).rejects.toThrow();

    // It keeps working: access control resolves it to its owner with the role and every scope, so
    // the routes admit it as before scopes existed (a commit route needs `commit`). Checked on the migrated
    // database without a server on it, whose boot took seconds on a loaded machine; the
    // tests above send tokens through access control.
    expect(await resolveApiToken(db, token)).toEqual({
      userId,
      role: "expert",
      departments: [],
      via: "token",
      tokenId: expect.any(String),
      scopes: ["read", "propose", "commit"],
    });
  });
});

test("never logs API tokens", async () => {
  const server = await startServer();
  const { cookie } = await sessionFor(server, [{ role: "expert" }]);
  const token = await tokenFor(server, cookie);
  await server.app.inject({ method: "GET", url: "/api/v1/session", headers: bearer(token) });
  await server.app.inject({ method: "GET", url: "/api/v1/session", headers: bearer(`${token}x`) });
  expect(server.logs.join("")).not.toContain(token);
  expect(server.logs.join("")).toContain("api token created");
});
