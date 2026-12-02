import { randomUUID } from "node:crypto";
import { AuditEventsResponse, ROUTES } from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { upsertPublicDemoVisitor } from "../src/auth/public-demo.ts";
import { createSession } from "../src/auth/sessions.ts";
import { roleAssignments, roleMappings, sessions, users } from "../src/db/schema.ts";
import { login, sessionFor, type TestServer, useTestServer } from "./helpers.ts";

// Direct role assignments (ADR-0008): admins give one person a role, whatever their IdP
// groups, and take it away again when they leave. Every change is one audit event.

const startServer = useTestServer();
const URL = "/api/v1/admin/role-assignments";

async function asAdmin(): Promise<{ server: TestServer; cookie: string; adminId: string }> {
  const server = await startServer();
  const cookie = await login(server.app);
  const [admin] = await server.db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.subject, "admin"));
  if (!admin) throw new Error("no local admin");
  return { server, cookie, adminId: admin.id };
}

/** A signed-in user without any grant, named "Anna Weber". */
async function anna(server: TestServer) {
  const session = await sessionFor(server, []);
  const signedIn = new Date("2026-10-01T08:00:00.000Z");
  await server.db
    .update(users)
    .set({ displayName: "Anna Weber", email: "anna@example.com", lastLoginAt: signedIn })
    .where(eq(users.id, session.userId));
  return { ...session, signedIn };
}

function call(
  server: TestServer,
  cookie: string,
  method: "GET" | "POST" | "DELETE",
  url: string,
  payload?: object,
) {
  return server.app.inject({ method, url, headers: { cookie }, ...(payload ? { payload } : {}) });
}

async function sessionRole(server: TestServer, cookie: string) {
  const response = await server.app.inject({
    method: "GET",
    url: "/api/v1/session",
    headers: { cookie },
  });
  return response.statusCode === 200
    ? (response.json() as { role: string | null; departments: string[] })
    : response.statusCode;
}

describe("role assignment routes", () => {
  test("an admin assigns a role, it applies at the next request, and removes it again", async () => {
    const { server, cookie, adminId } = await asAdmin();
    const user = await anna(server);
    // Without a role, she has no access.
    expect(await sessionRole(server, user.cookie)).toBe(403);

    const created = await call(server, cookie, "POST", URL, {
      userId: user.userId,
      role: "keyuser",
      department: "vertrieb",
    });
    expect(created.statusCode, created.body).toBe(201);
    expect(ROUTES.createRoleAssignment.response.parse(created.json())).toEqual(created.json());
    const annaOut = {
      id: user.userId,
      displayName: "Anna Weber",
      email: "anna@example.com",
      lastLoginAt: user.signedIn.toISOString(),
      local: false,
    };
    expect(created.json()).toEqual({
      id: expect.any(String),
      user: annaOut,
      role: "keyuser",
      department: "vertrieb",
      createdAt: expect.any(String),
    });
    // From her next request on, also in an open session.
    expect(await sessionRole(server, user.cookie)).toMatchObject({
      role: "keyuser",
      departments: ["org:vertrieb"],
    });

    const list = await call(server, cookie, "GET", URL);
    expect(list.statusCode).toBe(200);
    expect(ROUTES.listRoleAssignments.response.parse(list.json())).toEqual(list.json());
    const { assignments, users: known } = list.json() as {
      assignments: { id: string; user: { id: string; local: boolean }; role: string }[];
      users: { id: string; local: boolean }[];
    };
    // The local admin's own assignment is listed too, marked as the local admin's.
    expect(assignments.map((a) => [a.user.id, a.role, a.user.local]).sort()).toEqual(
      [
        [adminId, "admin", true],
        [user.userId, "keyuser", false],
      ].sort(),
    );
    // Every known user, for the create dialog: the local admin and Anna (oldest first).
    expect(known.map((u) => u.id)).toEqual([adminId, user.userId]);
    expect(known[1]).toEqual(annaOut);

    const id = (created.json() as { id: string }).id;
    const deleted = await call(server, cookie, "DELETE", `${URL}/${id}`);
    expect(deleted.statusCode).toBe(204);
    expect(deleted.body).toBe("");
    expect(await sessionRole(server, user.cookie)).toBe(403);
    expect((await call(server, cookie, "DELETE", `${URL}/${id}`)).statusCode).toBe(404);
  });

  test("a removed role also stops the person's API tokens at their next request", async () => {
    const { server, cookie } = await asAdmin();
    const user = await sessionFor(server, [{ role: "expert" }]);
    const token = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie: user.cookie },
      payload: { name: "Laptop" },
    });
    const secret = (token.json() as { token: string }).token;
    const [assignment] = await server.db
      .select({ id: roleAssignments.id })
      .from(roleAssignments)
      .where(eq(roleAssignments.userId, user.userId));
    const model = () =>
      server.app.inject({
        method: "GET",
        url: "/api/v1/refs",
        headers: { authorization: `Bearer ${secret}` },
      });
    expect((await model()).statusCode).not.toBe(403);
    expect((await call(server, cookie, "DELETE", `${URL}/${assignment?.id}`)).statusCode).toBe(204);
    const refused = await model();
    expect([refused.statusCode, refused.json().code]).toEqual([403, "forbidden"]);
  });

  test("a duplicate is 409, an unknown user 404, and neither is recorded", async () => {
    const { server, cookie } = await asAdmin();
    const user = await anna(server);
    const body = { userId: user.userId, role: "expert" };
    expect((await call(server, cookie, "POST", URL, body)).statusCode).toBe(201);
    const duplicate = await call(server, cookie, "POST", URL, body);
    expect([duplicate.statusCode, duplicate.json().code]).toEqual([409, "conflict"]);
    // The same role for another department is another assignment.
    const vertrieb = { userId: user.userId, role: "keyuser", department: "vertrieb" };
    const einkauf = { ...vertrieb, department: "einkauf" };
    expect((await call(server, cookie, "POST", URL, vertrieb)).statusCode).toBe(201);
    expect((await call(server, cookie, "POST", URL, einkauf)).statusCode).toBe(201);
    const unknown = await call(server, cookie, "POST", URL, {
      userId: randomUUID(),
      role: "admin",
    });
    expect([unknown.statusCode, unknown.json().code]).toEqual([404, "not_found"]);
    for (const id of [randomUUID(), "not-a-uuid"]) {
      const response = await call(server, cookie, "DELETE", `${URL}/${id}`);
      expect([response.statusCode, response.json().code], id).toEqual([404, "not_found"]);
    }
    const log = await call(server, cookie, "GET", "/api/v1/admin/audit?kind=role-assignments");
    expect(
      AuditEventsResponse.parse(log.json()).events.map((event) => event.roleAssignment?.role),
    ).toEqual(["keyuser", "keyuser", "expert"]);
  });

  test.each([
    ["a keyuser without a department", { role: "keyuser" }],
    ["a department on an expert", { role: "expert", department: "einkauf" }],
    ["an invalid department id", { role: "keyuser", department: "../catalog" }],
    ["an unknown role", { role: "root" }],
    ["a user id that is no UUID", { role: "viewer", userId: "anna" }],
  ])("rejects %s with 400", async (_case, payload) => {
    const { server, cookie } = await asAdmin();
    const user = await anna(server);
    const response = await call(server, cookie, "POST", URL, { userId: user.userId, ...payload });
    expect([response.statusCode, response.json().code]).toEqual([400, "bad_request"]);
    expect(
      await server.db.select().from(roleAssignments).where(eq(roleAssignments.userId, user.userId)),
    ).toEqual([]);
  });

  test("refused below admin, for any token and without a session", async () => {
    const server = await startServer();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const created = await server.app.inject({
      method: "POST",
      url: "/api/v1/api-tokens",
      headers: { cookie: admin.cookie },
      payload: { name: "all", scopes: ["read", "propose", "commit"] },
    });
    const { token } = created.json() as { token: string };
    const calls = [
      { method: "GET", url: URL },
      { method: "POST", url: URL, payload: { userId: expert.userId, role: "admin" } },
      { method: "DELETE", url: `${URL}/${randomUUID()}` },
    ] as const;
    for (const request of calls) {
      const asExpert = await server.app.inject({ ...request, headers: { cookie: expert.cookie } });
      expect([asExpert.statusCode, asExpert.json().code], request.method).toEqual([
        403,
        "forbidden",
      ]);
      const asToken = await server.app.inject({
        ...request,
        headers: { authorization: `Bearer ${token}` },
      });
      expect([asToken.statusCode, asToken.json().code], request.method).toEqual([
        403,
        "session_required",
      ]);
      expect((await server.app.inject(request)).statusCode, request.method).toBe(401);
    }
    expect(await sessionRole(server, expert.cookie)).toMatchObject({ role: "expert" });
  });
});

describe("the audit of role assignments", () => {
  test("one event per create and delete, naming the user; the kind filter finds them", async () => {
    const { server, cookie, adminId } = await asAdmin();
    const user = await anna(server);
    const created = await call(server, cookie, "POST", URL, {
      userId: user.userId,
      role: "keyuser",
      department: "vertrieb",
    });
    const id = (created.json() as { id: string }).id;
    expect((await call(server, cookie, "DELETE", `${URL}/${id}`)).statusCode).toBe(204);

    const read = async (query: string) => {
      const response = await call(server, cookie, "GET", `/api/v1/admin/audit${query}`);
      expect(response.statusCode, response.body).toBe(200);
      return AuditEventsResponse.parse(response.json()).events;
    };
    const assignment = {
      id,
      user: { id: user.userId, displayName: "Anna Weber", deleted: false },
      role: "keyuser",
      department: "vertrieb",
    };
    const events = await read("?kind=role-assignments");
    expect(
      events.map(({ type, actor, transport, origin, roleAssignment, roleMapping, apiToken }) => ({
        type,
        actor,
        transport,
        origin,
        roleAssignment,
        roleMapping,
        apiToken,
      })),
    ).toEqual(
      (["role-assignment-delete", "role-assignment-create"] as const).map((type) => ({
        type,
        actor: { id: adminId, displayName: "admin", deleted: false },
        transport: "rest",
        origin: null,
        roleAssignment: assignment,
        roleMapping: null,
        apiToken: null,
      })),
    );
    expect(await read("?kind=role-mappings")).toEqual([]);

    // A deleted user stays in the log, as deleted (the assignment went with them).
    await server.db.delete(users).where(eq(users.id, user.userId));
    const [latest] = await read("?type=role-assignment-delete");
    expect(latest?.roleAssignment?.user).toEqual({
      id: user.userId,
      displayName: null,
      deleted: true,
    });
  });
});

describe("the public demo's visitor in the admin's lists", () => {
  test("is marked as the visitor, so the app names it in the admin's language; nobody else is", async () => {
    const { server, cookie, adminId } = await asAdmin();
    const user = await anna(server);
    const visitorId = await upsertPublicDemoVisitor(server.db);

    const listed = await call(server, cookie, "GET", URL);
    expect(listed.statusCode, listed.body).toBe(200);
    const { assignments, users: people } = ROUTES.listRoleAssignments.response.parse(listed.json());
    const marked = (list: readonly { readonly id: string; readonly visitor?: true }[]) =>
      list.filter((person) => person.visitor === true).map((person) => person.id);
    expect(marked(people)).toEqual([visitorId]);
    expect(people.map((person) => person.id).sort()).toEqual(
      [adminId, user.userId, visitorId].sort(),
    );
    // The key is left out for everyone else.
    expect(people.filter((person) => "visitor" in person).map((person) => person.id)).toEqual([
      visitorId,
    ]);
    expect(marked(assignments.map((assignment) => assignment.user))).toEqual([visitorId]);

    // The audit log marks it too: in the PERSON filter and in an event about it.
    const ended = await call(server, cookie, "DELETE", `/api/v1/admin/users/${visitorId}/sessions`);
    expect(ended.statusCode, ended.body).toBe(200);
    const log = await call(server, cookie, "GET", "/api/v1/admin/audit?kind=sessions");
    const [event] = AuditEventsResponse.parse(log.json()).events;
    expect(event?.sessions?.user).toEqual({
      id: visitorId,
      displayName: "Public demo visitor",
      deleted: false,
      visitor: true,
    });
    expect(event?.actor).toEqual({ id: adminId, displayName: "admin", deleted: false });
    const filter = await call(server, cookie, "GET", ROUTES.listAuditUsers.path);
    const audited = ROUTES.listAuditUsers.response.parse(filter.json()).users;
    expect(audited.filter((person) => "visitor" in person)).toEqual([
      { id: visitorId, displayName: "Public demo visitor", deleted: false, visitor: true },
    ]);
  });
});

describe("DELETE /api/v1/admin/users/:id/sessions (offboarding a leaver)", () => {
  const sessionsOf = (id: string) => `/api/v1/admin/users/${id}/sessions`;

  /** Another session of the same user, as a second browser would hold it. */
  async function secondSession(server: TestServer, userId: string): Promise<string> {
    const { token } = await createSession(server.db, { userId, ttlHours: 1 });
    return `c4v_session=${server.app.signCookie(token)}`;
  }

  test("ends every session of the person at once; their tokens and others' sessions stay", async () => {
    const { server, cookie, adminId } = await asAdmin();
    const leaver = await sessionFor(server, [{ role: "expert" }]);
    const laptop = await secondSession(server, leaver.userId);
    const colleague = await sessionFor(server, [{ role: "viewer" }]);
    const created = await call(server, leaver.cookie, "POST", "/api/v1/api-tokens", {
      name: "Laptop",
    });
    const { token } = created.json() as { token: string };
    expect(await sessionRole(server, laptop)).toMatchObject({ role: "expert" });

    const ended = await call(server, cookie, "DELETE", sessionsOf(leaver.userId));
    expect(ended.statusCode, ended.body).toBe(200);
    expect(ROUTES.endUserSessions.response.parse(ended.json())).toEqual({ ended: 2 });
    // Both browsers are signed out from their next request on.
    expect(await sessionRole(server, leaver.cookie)).toBe(401);
    expect(await sessionRole(server, laptop)).toBe(401);
    // Everyone else stays signed in, the admin too.
    expect(await sessionRole(server, colleague.cookie)).toMatchObject({ role: "viewer" });
    expect(await sessionRole(server, cookie)).toMatchObject({ role: "admin" });
    // The leaver's notification mails are paused until a new sign-in (ADR-0036), nobody else's.
    const paused = await server.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.mailPaused, true));
    expect(paused).toEqual([{ id: leaver.userId }]);
    // Tokens are a step of their own (revokeUserApiTokens).
    const viaToken = await server.app.inject({
      method: "GET",
      url: "/api/v1/refs",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(viaToken.statusCode).toBe(200);
    // Again: nothing left to end, still one event.
    const again = await call(server, cookie, "DELETE", sessionsOf(leaver.userId));
    expect([again.statusCode, again.json()]).toEqual([200, { ended: 0 }]);

    const log = await call(server, cookie, "GET", "/api/v1/admin/audit?kind=sessions");
    expect(log.statusCode, log.body).toBe(200);
    const events = AuditEventsResponse.parse(log.json()).events;
    expect(
      events.map(({ type, actor, transport, origin, sessions, apiToken, roleAssignment }) => ({
        type,
        actor,
        transport,
        origin,
        sessions,
        apiToken,
        roleAssignment,
      })),
    ).toEqual(
      [0, 2].map((count) => ({
        type: "sessions-end",
        actor: { id: adminId, displayName: "admin", deleted: false },
        transport: "rest",
        origin: null,
        sessions: { user: { id: leaver.userId, displayName: null, deleted: false }, count },
        apiToken: null,
        roleAssignment: null,
      })),
    );
    const other = await call(server, cookie, "GET", "/api/v1/admin/audit?kind=role-assignments");
    expect(AuditEventsResponse.parse(other.json()).events).toEqual([]);
  });

  test("an admin who ends their own sessions is signed out too", async () => {
    const { server, cookie, adminId } = await asAdmin();
    const ended = await call(server, cookie, "DELETE", sessionsOf(adminId));
    expect([ended.statusCode, ended.json()]).toEqual([200, { ended: 1 }]);
    expect(await sessionRole(server, cookie)).toBe(401);
  });

  test("an unknown user is 404 and not recorded", async () => {
    const { server, cookie } = await asAdmin();
    for (const id of [randomUUID(), "not-a-uuid"]) {
      const response = await call(server, cookie, "DELETE", sessionsOf(id));
      expect([response.statusCode, response.json().code], id).toEqual([404, "not_found"]);
    }
    const log = await call(server, cookie, "GET", "/api/v1/admin/audit?type=sessions-end");
    expect(AuditEventsResponse.parse(log.json()).events).toEqual([]);
  });

  test("refused below admin, for any token and without a session; nothing ends", async () => {
    const server = await startServer();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const target = await sessionFor(server, [{ role: "viewer" }]);
    const admin = await sessionFor(server, [{ role: "admin" }]);
    const created = await call(server, admin.cookie, "POST", "/api/v1/api-tokens", {
      name: "all",
      scopes: ["read", "propose", "commit"],
    });
    const { token } = created.json() as { token: string };
    const request = { method: "DELETE", url: sessionsOf(target.userId) } as const;

    const asExpert = await server.app.inject({ ...request, headers: { cookie: expert.cookie } });
    expect([asExpert.statusCode, asExpert.json().code]).toEqual([403, "forbidden"]);
    const asToken = await server.app.inject({
      ...request,
      headers: { authorization: `Bearer ${token}` },
    });
    expect([asToken.statusCode, asToken.json().code]).toEqual([403, "session_required"]);
    expect((await server.app.inject(request)).statusCode).toBe(401);
    expect(await sessionRole(server, target.cookie)).toMatchObject({ role: "viewer" });
  });
});

describe("GET /api/v1/admin/users/:id/access (one person's access in one place)", () => {
  const accessOf = (id: string) => `/api/v1/admin/users/${id}/access`;

  test("the groups of the last sign-in, the mappings matching them and the open sessions", async () => {
    const { server, cookie } = await asAdmin();
    const user = await anna(server);
    await server.db
      .update(users)
      .set({ groups: ["C4visual.Vertrieb", "Alle", "c4visual.vertrieb", "Alle"] })
      .where(eq(users.id, user.userId));
    await server.db.insert(roleMappings).values([
      { idpGroup: "C4visual.Vertrieb", role: "keyuser", department: "vertrieb" },
      { idpGroup: "Alle", role: "viewer" },
      // Another group, and the same name in another case: matched exactly, so not hers.
      { idpGroup: "C4visual.Admin", role: "admin" },
      { idpGroup: "C4VISUAL.VERTRIEB", role: "expert" },
    ]);
    // A second browser, and one session that has expired already (not open any more).
    await createSession(server.db, { userId: user.userId, ttlHours: 1 });
    await server.db.insert(sessions).values({
      tokenHash: "expired-session",
      userId: user.userId,
      expiresAt: new Date(Date.now() - 1000),
    });

    const response = await call(server, cookie, "GET", accessOf(user.userId));
    expect(response.statusCode, response.body).toBe(200);
    const access = ROUTES.userAccess.response.parse(response.json());
    expect(access).toEqual(response.json());
    expect(access).toEqual({
      user: {
        id: user.userId,
        displayName: "Anna Weber",
        email: "anna@example.com",
        lastLoginAt: user.signedIn.toISOString(),
        local: false,
      },
      groups: ["Alle", "C4visual.Vertrieb", "c4visual.vertrieb"],
      mappings: [
        {
          id: expect.any(String),
          group: "Alle",
          role: "viewer",
          department: null,
          createdAt: expect.any(String),
        },
        {
          id: expect.any(String),
          group: "C4visual.Vertrieb",
          role: "keyuser",
          department: "vertrieb",
          createdAt: expect.any(String),
        },
      ],
      sessions: 2,
    });

    // After "Sitzungen beenden" none is open; the groups and mappings stay (they apply again at
    // the next sign-in, and on the person's API tokens until they are revoked).
    await call(server, cookie, "DELETE", `/api/v1/admin/users/${user.userId}/sessions`);
    const after = await call(server, cookie, "GET", accessOf(user.userId));
    expect(after.json()).toMatchObject({ sessions: 0, groups: access.groups });
    expect((after.json() as { mappings: unknown[] }).mappings).toHaveLength(2);
  });

  test("the local admin: no groups, no mappings, its own open session", async () => {
    const { server, cookie, adminId } = await asAdmin();
    await server.db.insert(roleMappings).values({ idpGroup: "Alle", role: "viewer" });
    const response = await call(server, cookie, "GET", accessOf(adminId));
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      user: { id: adminId, local: true },
      groups: [],
      mappings: [],
      sessions: 1,
    });
  });

  test("an unknown user is 404", async () => {
    const { server, cookie } = await asAdmin();
    for (const id of [randomUUID(), "not-a-uuid"]) {
      const response = await call(server, cookie, "GET", accessOf(id));
      expect([response.statusCode, response.json().code], id).toEqual([404, "not_found"]);
    }
  });

  test("refused below admin and without a session", async () => {
    const server = await startServer();
    const expert = await sessionFor(server, [{ role: "expert" }]);
    const request = { method: "GET", url: accessOf(expert.userId) } as const;
    const asExpert = await server.app.inject({ ...request, headers: { cookie: expert.cookie } });
    expect([asExpert.statusCode, asExpert.json().code]).toEqual([403, "forbidden"]);
    expect((await server.app.inject(request)).statusCode).toBe(401);
  });
});
