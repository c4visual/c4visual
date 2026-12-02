import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { type GrantSource, livePrincipalOf } from "../src/auth/access.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import * as authGrants from "../src/auth/grants.ts";
import type { Transport } from "../src/auth/permissions.ts";
import {
  createSession,
  deleteSession,
  endUserSessions,
  hashToken,
  resolveSession,
  resolveSessionHash,
} from "../src/auth/sessions.ts";
import type { Database } from "../src/db/client.ts";
import { roleAssignments, sessions, users } from "../src/db/schema.ts";
import { addRoute } from "../src/routes/descriptors.ts";
import { sessionFor, useTestDatabases, useTestServer } from "./helpers.ts";

const startServer = useTestServer();
const newDatabase = useTestDatabases();
afterEach(() => vi.restoreAllMocks());

async function probe(
  grants: GrantSource = async () => [],
  now: () => Date = () => new Date(),
  transport: Transport = "rest",
) {
  let db: Database | undefined;
  const server = await startServer({
    routes(app) {
      addRoute(
        app,
        {
          method: "GET",
          url: "/api/v1/test/live-login",
          role: "viewer",
          tokenScope: "read",
          transport,
        },
        async (request) => {
          if (db === undefined) throw new Error("Probe database not initialized");
          return { principal: await livePrincipalOf(request, db, grants, now) };
        },
      );
    },
  });
  db = server.db;
  return server;
}

async function identity(db: Database) {
  const [user] = await db
    .insert(users)
    .values({ provider: "test", subject: "live-login" })
    .returning();
  if (!user) throw new Error("Missing fixture user");
  await db.insert(roleAssignments).values({ userId: user.id, role: "viewer" });
  return user.id;
}

test("exact-login lookup binds only its hash internally; a second login never replaces an ended one", async () => {
  const { db } = await newDatabase();
  const userId = await identity(db);
  const first = await createSession(db, { userId, ttlHours: 1 });
  const second = await createSession(db, { userId, ttlHours: 1 });
  expect(await resolveSession(db, first.token)).toMatchObject({
    userId,
    role: "viewer",
    sessionHash: hashToken(first.token),
  });
  expect(await resolveSessionHash(db, hashToken(first.token))).toMatchObject({
    userId,
    role: "viewer",
  });
  expect(await resolveSessionHash(db, first.token)).toBeNull();
  await deleteSession(db, first.token);
  expect(await resolveSessionHash(db, hashToken(first.token))).toBeNull();
  expect(await resolveSessionHash(db, hashToken(second.token))).toMatchObject({ userId });
});

test("a login deleted while its real role query was awaited is refused", async () => {
  const { db } = await newDatabase();
  const userId = await identity(db);
  const login = await createSession(db, { userId, ttlHours: 1 });
  const loadActual = authGrants.loadAuthContext;
  vi.spyOn(authGrants, "loadAuthContext").mockImplementationOnce(async (...args) => {
    const auth = await loadActual(...args);
    await deleteSession(db, login.token);
    return auth;
  });
  expect(await resolveSessionHash(db, hashToken(login.token))).toBeNull();
});

test("an expired exact login is refused at its boundary", async () => {
  const { db } = await newDatabase();
  const userId = await identity(db);
  const now = new Date("2026-11-09T00:00:00Z");
  const login = await createSession(db, { userId, ttlHours: 1 }, now);
  expect(
    await resolveSessionHash(db, hashToken(login.token), new Date(login.expiresAt.getTime() - 1)),
  ).not.toBeNull();
  expect(await resolveSessionHash(db, hashToken(login.token), login.expiresAt)).toBeNull();
});

test.each(["logout", "offboarding", "expiry"] as const)(
  "%s during the grant await invalidates the exact authenticated login",
  async (cause) => {
    let change = async () => {};
    let clock = new Date();
    const source = vi.fn(async () => {
      await change();
      return [];
    });
    const server = await probe(source, () => clock);
    const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
    change = async () => {
      if (cause === "logout") {
        const response = await server.app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          headers: { cookie },
        });
        expect(response.statusCode).toBe(204);
      } else if (cause === "offboarding") {
        expect(await endUserSessions(server.db, userId)).toBe(1);
      } else {
        const [row] = await server.db.select().from(sessions).where(eq(sessions.userId, userId));
        if (!row) throw new Error("Missing fixture login");
        clock = row.expiresAt;
      }
    };
    const result = await server.app.inject({
      method: "GET",
      url: "/api/v1/test/live-login",
      headers: { cookie },
    });
    expect(result.statusCode).toBe(200);
    expect(result.json()).toEqual({ principal: null });
    expect(source).toHaveBeenCalledTimes(1);
  },
);

test("roles are reread after the grant await and only the route transport's grants are retained", async () => {
  let change = async () => {};
  const server = await probe(
    async () => {
      await change();
      return [
        {
          transport: "interview",
          department: "vertrieb",
          originRef: "fictional-interview",
          actions: ["read", "propose"],
        },
        { transport: "rest", department: "einkauf", actions: ["read"] },
      ];
    },
    undefined,
    "interview",
  );
  const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
  change = async () => {
    await server.db.delete(roleAssignments).where(eq(roleAssignments.userId, userId));
  };
  const response = await server.app.inject({
    method: "GET",
    url: "/api/v1/test/live-login",
    headers: { cookie },
  });
  expect(response.statusCode).toBe(200);
  expect(response.json().principal).toEqual({
    userId,
    role: null,
    departments: [],
    scopes: ["read", "propose", "commit"],
    tokenId: null,
    grants: [
      {
        transport: "interview",
        department: "vertrieb",
        originRef: "fictional-interview",
        actions: ["read", "propose"],
      },
    ],
  });
});

test("an interview grant is not carried into a REST principal; the internal binding never appears in DTOs or logs", async () => {
  const server = await probe(async () => [
    { transport: "interview", department: "vertrieb", actions: ["read", "propose"] },
  ]);
  const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
  const [row] = await server.db.select().from(sessions).where(eq(sessions.userId, userId));
  if (!row) throw new Error("Missing fixture login");
  const probeResponse = await server.app.inject({
    method: "GET",
    url: "/api/v1/test/live-login",
    headers: { cookie },
  });
  expect(probeResponse.json().principal.grants).toEqual([]);
  const sessionResponse = await server.app.inject({
    method: "GET",
    url: "/api/v1/session",
    headers: { cookie },
  });
  expect(sessionResponse.statusCode).toBe(200);
  for (const text of [probeResponse.body, sessionResponse.body, server.logs.join("\n")]) {
    expect(text).not.toContain(row.tokenHash);
    expect(text).not.toContain("sessionHash");
  }
});

test("API tokens never qualify and an invalid authorization header never falls back to a valid cookie", async () => {
  const source = vi.fn(async () => []);
  const server = await probe(source);
  const { cookie, userId } = await sessionFor(server, [{ role: "viewer" }]);
  const token = await createApiToken(server.db, {
    userId,
    name: "live-login-fixture",
    scopes: ["read"],
    expiresInDays: 1,
  });
  const result = await server.app.inject({
    method: "GET",
    url: "/api/v1/test/live-login",
    headers: { authorization: `Bearer ${token.token}` },
  });
  expect(result.statusCode).toBe(200);
  expect(result.json()).toEqual({ principal: null });
  expect(source).not.toHaveBeenCalled();
  const invalid = await server.app.inject({
    method: "GET",
    url: "/api/v1/test/live-login",
    headers: { cookie, authorization: "Bearer invalid-token" },
  });
  expect(invalid.statusCode).toBe(401);
  expect(invalid.json().code).toBe("unauthenticated");
  expect(source).not.toHaveBeenCalled();
});

test("a live clock is checked after the real role lookup, not captured before the await", async () => {
  const { db } = await newDatabase();
  const userId = await identity(db);
  let clock = new Date("2026-11-09T00:00:00Z");
  const login = await createSession(db, { userId, ttlHours: 1 }, clock);
  const loadActual = authGrants.loadAuthContext;
  vi.spyOn(authGrants, "loadAuthContext").mockImplementationOnce(async (...args) => {
    const auth = await loadActual(...args);
    clock = login.expiresAt;
    return auth;
  });
  expect(await resolveSessionHash(db, hashToken(login.token), () => clock)).toBeNull();
});
