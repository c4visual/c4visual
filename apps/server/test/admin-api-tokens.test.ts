import { ROUTES, TOKEN_SCOPES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { apiTokens, users } from "../src/db/schema.ts";
import type { AuditEvent } from "../src/write/audit.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

const startServer = useTestServer();
const URL = "/api/v1/admin/api-tokens";
const DAY = 24 * 60 * 60 * 1000;

const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function createToken(server: TestServer, cookie: string, payload: object) {
  const response = await server.app.inject({
    method: "POST",
    url: "/api/v1/api-tokens",
    headers: { cookie },
    payload,
  });
  expect(response.statusCode).toBe(201);
  return response.json() as { id: string; token: string };
}

function sessionStatus(server: TestServer, token: string) {
  return server.app
    .inject({ method: "GET", url: "/api/v1/session", headers: bearer(token) })
    .then((response) => response.statusCode);
}

/** A server whose audit port collects its events (or fails while `fail.on`). */
async function auditedServer(options: { now?: () => Date } = {}) {
  const events: AuditEvent[] = [];
  const fail = { on: false };
  const server = await startServer({
    deps: {
      recordAudit: async (event) => {
        events.push(event);
        if (fail.on) throw new Error("audit store down");
      },
      ...(options.now ? { now: options.now } : {}),
    },
  });
  return { server, events, fail };
}

async function adminId(server: TestServer): Promise<string> {
  const [admin] = await server.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.subject, "admin"));
  if (!admin) throw new Error("no local admin");
  return admin.id;
}

describe("GET and DELETE /api/v1/admin/api-tokens (ADR-0024)", () => {
  test("an admin lists every token with its owner and revokes any of them", async () => {
    const { server, events } = await auditedServer();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const signedIn = new Date("2026-10-01T08:00:00.000Z");
    await server.db
      .update(users)
      .set({ displayName: "Erika Muster", email: "erika@example.com", lastLoginAt: signedIn })
      .where(eq(users.id, expert.userId));
    const viewer = await sessionFor(server, [{ role: "viewer" }]);
    const mcp = await createToken(server, expert.cookie, {
      name: "Claude Code",
      scopes: ["read", "propose"],
      expiresInDays: 365,
    });
    const reader = await createToken(server, viewer.cookie, { name: "Reader" });
    const cookie = await login(server.app);

    const list = await server.app.inject({ method: "GET", url: URL, headers: { cookie } });
    expect(list.statusCode).toBe(200);
    expect(ROUTES.listAllApiTokens.response.parse(list.json())).toEqual(list.json());
    const { tokens } = list.json();
    // Oldest first, never the secret.
    expect(tokens.map((token: { id: string }) => token.id)).toEqual([mcp.id, reader.id]);
    expect(list.body).not.toContain(mcp.token);
    expect(tokens[0]).toEqual({
      id: mcp.id,
      name: "Claude Code",
      scopes: ["read", "propose"],
      createdAt: expect.any(String),
      expiresAt: expect.any(String),
      lastUsedAt: null,
      owner: {
        id: expert.userId,
        displayName: "Erika Muster",
        email: "erika@example.com",
        lastLoginAt: signedIn.toISOString(),
      },
    });
    expect(tokens[1].owner).toEqual({
      id: viewer.userId,
      displayName: null,
      email: null,
      lastLoginAt: null,
    });

    // Works until the admin revokes it; then 401 on its next request.
    expect(await sessionStatus(server, mcp.token)).toBe(200);
    const revoked = await server.app.inject({
      method: "DELETE",
      url: `${URL}/${mcp.id}`,
      headers: { cookie },
    });
    expect(revoked.statusCode).toBe(204);
    expect(revoked.body).toBe("");
    expect(await sessionStatus(server, mcp.token)).toBe(401);
    expect(await sessionStatus(server, reader.token)).toBe(200);
    expect(events.filter((event) => event.type === "token-revoke")).toEqual([
      {
        type: "token-revoke",
        actor: { userId: await adminId(server), tokenId: null, transport: "rest" },
        tokenId: mcp.id,
        tokenName: "Claude Code",
        ownerId: expert.userId,
      },
    ]);

    const after = await server.app.inject({ method: "GET", url: URL, headers: { cookie } });
    expect(after.json().tokens.map((token: { id: string }) => token.id)).toEqual([reader.id]);
    // The owner's own list no longer shows it either.
    const own = await server.app.inject({
      method: "GET",
      url: "/api/v1/api-tokens",
      headers: { cookie: expert.cookie },
    });
    expect(own.json()).toEqual({ tokens: [] });
  });

  test("an unknown or malformed id is 404 and audits nothing", async () => {
    const { server, events } = await auditedServer();
    const cookie = await login(server.app);
    for (const id of ["4a1f0c52-8d7e-4c1b-9f2a-3e5d6c7b8a90", "not-a-uuid"]) {
      const response = await server.app.inject({
        method: "DELETE",
        url: `${URL}/${id}`,
        headers: { cookie },
      });
      expect(response.statusCode, id).toBe(404);
      expect(response.json(), id).toMatchObject({ code: "not_found" });
    }
    expect(events).toEqual([]);
  });

  test("refused for an expert, for any token and without a session", async () => {
    const server = await startServer();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const target = await createToken(server, expert.cookie, { name: "target" });
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const adminToken = await createToken(server, admin.cookie, {
      name: "all scopes",
      scopes: TOKEN_SCOPES,
    });
    const calls = [
      { method: "GET", url: URL },
      { method: "DELETE", url: `${URL}/${target.id}` },
    ] as const;
    for (const call of calls) {
      const asExpert = await server.app.inject({ ...call, headers: { cookie: expert.cookie } });
      expect(asExpert.statusCode, call.method).toBe(403);
      expect(asExpert.json(), call.method).toEqual({
        code: "forbidden",
        message: "Requires role admin",
      });
      // Also an admin's token with every scope: these routes are session only.
      const asToken = await server.app.inject({ ...call, headers: bearer(adminToken.token) });
      expect(asToken.statusCode, call.method).toBe(403);
      expect(asToken.json(), call.method).toMatchObject({ code: "session_required" });
      const anonymous = await server.app.inject(call);
      expect(anonymous.statusCode, call.method).toBe(401);
    }
    expect(await server.db.select().from(apiTokens)).toHaveLength(2);
  });

  test("the owner's own revoke calls the audit port too", async () => {
    const { server, events } = await auditedServer();
    const owner = await sessionFor(server, [{ role: "viewer" }]);
    const created = await createToken(server, owner.cookie, { name: "Reader" });
    const response = await server.app.inject({
      method: "DELETE",
      url: `/api/v1/api-tokens/${created.id}`,
      headers: { cookie: owner.cookie },
    });
    expect(response.statusCode).toBe(204);
    expect(events.filter((event) => event.type === "token-revoke")).toEqual([
      {
        type: "token-revoke",
        actor: { userId: owner.userId, tokenId: null, transport: "rest" },
        tokenId: created.id,
        tokenName: "Reader",
        ownerId: owner.userId,
      },
    ]);
  });

  test("a failed audit record is logged at error and the revoke stands", async () => {
    const { server, events, fail } = await auditedServer();
    const owner = await sessionFor(server, [{ role: "viewer" }]);
    const created = await createToken(server, owner.cookie, { name: "Reader" });
    const cookie = await login(server.app);
    fail.on = true;
    const response = await server.app.inject({
      method: "DELETE",
      url: `${URL}/${created.id}`,
      headers: { cookie },
    });
    expect(response.statusCode).toBe(204);
    expect(events.filter((event) => event.type === "token-revoke")).toHaveLength(1);
    expect(await sessionStatus(server, created.token)).toBe(401);
    const failed = server.logs
      .map((line) => JSON.parse(line) as { level: number; msg: string; tokenId?: string })
      .filter((line) => line.msg === "audit record failed");
    expect(failed).toEqual([expect.objectContaining({ level: 50, tokenId: created.id })]);
  });
});

describe("DELETE /api/v1/admin/users/:id/api-tokens (offboarding a leaver)", () => {
  const allOf = (id: string) => `/api/v1/admin/users/${id}/api-tokens`;

  test("revokes every token of one person at once, each one audited", async () => {
    const { server, events } = await auditedServer();
    const leaver = await sessionFor(server, [{ role: "expert" }]);
    const stays = await sessionFor(server, [{ role: "viewer" }]);
    const laptop = await createToken(server, leaver.cookie, { name: "Laptop" });
    const ci = await createToken(server, leaver.cookie, { name: "CI", scopes: TOKEN_SCOPES });
    const other = await createToken(server, stays.cookie, { name: "Reader" });
    const cookie = await login(server.app);

    const response = await server.app.inject({
      method: "DELETE",
      url: allOf(leaver.userId),
      headers: { cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(ROUTES.revokeUserApiTokens.response.parse(response.json())).toEqual({ revoked: 2 });
    expect(await sessionStatus(server, laptop.token)).toBe(401);
    expect(await sessionStatus(server, ci.token)).toBe(401);
    expect(await sessionStatus(server, other.token)).toBe(200);
    // One `token-revoke` per token, as revoking them one at a time would record (sorted by id).
    const actor = { userId: await adminId(server), tokenId: null, transport: "rest" };
    expect(events.filter((event) => event.type === "token-revoke")).toEqual(
      [
        { id: laptop.id, name: "Laptop" },
        { id: ci.id, name: "CI" },
      ]
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .map((token) => ({
          type: "token-revoke",
          actor,
          tokenId: token.id,
          tokenName: token.name,
          ownerId: leaver.userId,
        })),
    );

    // Nothing left: 0, and nothing more recorded.
    const again = await server.app.inject({
      method: "DELETE",
      url: allOf(leaver.userId),
      headers: { cookie },
    });
    expect([again.statusCode, again.json()]).toEqual([200, { revoked: 0 }]);
    expect(events.filter((event) => event.type === "token-revoke")).toHaveLength(2);
  });

  test("an unknown or malformed user is 404 and revokes nothing", async () => {
    const { server, events } = await auditedServer();
    const owner = await sessionFor(server, [{ role: "viewer" }]);
    await createToken(server, owner.cookie, { name: "Reader" });
    const cookie = await login(server.app);
    for (const id of ["4a1f0c52-8d7e-4c1b-9f2a-3e5d6c7b8a90", "not-a-uuid"]) {
      const response = await server.app.inject({
        method: "DELETE",
        url: allOf(id),
        headers: { cookie },
      });
      expect([response.statusCode, response.json().code], id).toEqual([404, "not_found"]);
    }
    expect(await server.db.select().from(apiTokens)).toHaveLength(1);
    expect(events.filter((event) => event.type === "token-revoke")).toEqual([]);
  });

  test("refused for an expert, for any token and without a session", async () => {
    const server = await startServer();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    await createToken(server, expert.cookie, { name: "target" });
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const adminToken = await createToken(server, admin.cookie, {
      name: "all scopes",
      scopes: TOKEN_SCOPES,
    });
    const call = { method: "DELETE", url: allOf(expert.userId) } as const;
    const asExpert = await server.app.inject({ ...call, headers: { cookie: expert.cookie } });
    expect([asExpert.statusCode, asExpert.json().code]).toEqual([403, "forbidden"]);
    const asToken = await server.app.inject({ ...call, headers: bearer(adminToken.token) });
    expect([asToken.statusCode, asToken.json().code]).toEqual([403, "session_required"]);
    expect((await server.app.inject(call)).statusCode).toBe(401);
    expect(await server.db.select().from(apiTokens)).toHaveLength(2);
  });
});

describe("token expiry (ADR-0024: the owner's choice, no inactivity pause)", () => {
  test("a token works until the expiry its owner chose, however long ago they signed in", async () => {
    let clock = new Date("2026-11-06T09:00:00.000Z");
    const { server } = await auditedServer({ now: () => clock });
    const owner = await sessionFor(server, [{ role: "expert" }]);
    // The owner signed in once, long ago, and never again.
    await server.db
      .update(users)
      .set({ lastLoginAt: new Date("2026-01-01T00:00:00.000Z") })
      .where(eq(users.id, owner.userId));
    const created = clock.getTime();
    const yearly = await createToken(server, owner.cookie, { name: "CI", expiresInDays: 365 });
    const standard = await createToken(server, owner.cookie, { name: "Laptop" });
    const [stored] = await server.db
      .select({ expiresAt: apiTokens.expiresAt })
      .from(apiTokens)
      .where(eq(apiTokens.id, yearly.id));
    expect(stored?.expiresAt?.getTime()).toBe(created + 365 * DAY);

    clock = new Date(created + 90 * DAY - 1000);
    expect(await sessionStatus(server, standard.token)).toBe(200);
    clock = new Date(created + 90 * DAY);
    expect(await sessionStatus(server, standard.token)).toBe(401);

    clock = new Date(created + 365 * DAY - 1000);
    expect(await sessionStatus(server, yearly.token)).toBe(200);
    clock = new Date(created + 365 * DAY);
    expect(await sessionStatus(server, yearly.token)).toBe(401);
    // Expired, not deleted: the admins' overview lists both until someone removes them or the
    // prune deletes them 90 days after their expiry (test/token-prune.test.ts).
    const list = await server.app.inject({
      method: "GET",
      url: URL,
      headers: { cookie: await login(server.app) },
    });
    expect(list.json().tokens).toHaveLength(2);
  });
});
