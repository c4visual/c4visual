import { randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import {
  InterviewInvitationResponse,
  InterviewInvitationsResponse,
  InterviewSessionResponse,
  ROUTES,
} from "@c4visual/api-contract";
import { and, eq, getTableName, sql, type Table } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import type { AppDependencies } from "../src/app.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import { authorizeChange, principalFromAuth, TOKEN_SCOPES } from "../src/auth/permissions.ts";
import {
  aiSettings,
  auditEvents,
  interviewSessions,
  interviews,
  sessions,
  users,
} from "../src/db/schema.ts";
import { CompilePool } from "../src/model/compile-pool.ts";
import { writeCommits } from "./git-seed.ts";
import {
  eventually,
  login,
  sessionFor,
  type TestServer,
  useSharedRepository,
  useTestServer,
} from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const repository = useSharedRepository(async (workspace, repoPath) => {
  await writeCommits(repoPath, [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": '{"dslVersion":"0"}',
        "departments/vertrieb/department.c4v": [
          'department vertrieb "Vertrieb" {',
          '  process angebot "Angebot erstellen" { step pruefen "Anfrage prüfen" { manual } }',
          '  process fax "Auftrag per Fax" { properties { lifecycle "end_of_life" } step x "X" { manual } }',
          "}",
        ].join("\n"),
        "departments/einkauf/department.c4v":
          'department einkauf "Einkauf" { process bestellung "Bestellung" { step b "B" { manual } } }',
      },
    },
  ]);
  return workspace;
});
const NOW = new Date("2026-11-08T12:00:00Z");
async function setup(now: () => Date = () => NOW, deps: Partial<AppDependencies> = {}) {
  const repo = repository();
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      ai: { apiKey: "fictional-key-no-provider", defaultModel: "claude-installation" },
    },
    deps: { workspace: repo.seeded, now, ...deps },
  });
  const admin = await login(server.app);
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings("claude-installation"), enabled: true } })
    .onConflictDoUpdate({
      target: aiSettings.id,
      set: { settings: { ...defaultAiSettings("claude-installation"), enabled: true } },
    });
  return { server, admin };
}
async function person(server: TestServer, grants: Parameters<typeof sessionFor>[1] = []) {
  const result = await sessionFor(server, grants);
  await server.db
    .update(users)
    .set({ displayName: "Anna Weber", lastLoginAt: NOW })
    .where(eq(users.id, result.userId));
  return result;
}
const invite = (server: TestServer, cookie: string, userId: string, department = "org:vertrieb") =>
  server.app.inject({
    method: "POST",
    url: ROUTES.createInterviewInvitation.path,
    headers: { cookie },
    payload: { userId, department },
  });
const mine = (server: TestServer, cookie: string) =>
  server.app.inject({ method: "GET", url: ROUTES.myInterviews.path, headers: { cookie } });
const cancel = (server: TestServer, cookie: string, id: string) =>
  server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/cancel`,
    headers: { cookie },
  });

test("an Expert invites a known role-less account with fourteen-day expiry and live production grants only", async () => {
  const { server } = await setup();
  const expert = await person(server, [{ role: "expert" }]);
  const invitee = await person(server);
  expect((await mine(server, invitee.cookie)).statusCode).toBe(200);
  const created = await invite(server, expert.cookie, invitee.userId);
  expect(created.statusCode, created.body).toBe(201);
  const body = InterviewInvitationResponse.parse(created.json());
  expect(body.invitation).toMatchObject({
    userId: invitee.userId,
    department: "org:vertrieb",
    status: "invited",
    invitedBy: expert.userId,
    expiresAt: "2026-11-22T12:00:00.000Z",
  });
  expect(body.otherOpenInterviews).toBe(0);
  const response = await mine(server, invitee.cookie);
  expect(response.statusCode, response.body).toBe(200);
  expect(InterviewInvitationsResponse.parse(response.json()).items.map((row) => row.id)).toEqual([
    body.invitation.id,
  ]);
  const grants = await invitationGrantSource(server.db, () => NOW)(invitee.userId);
  expect(grants).toEqual([
    {
      transport: "interview",
      actions: ["read", "propose"],
      department: "vertrieb",
      originRef: body.invitation.id,
    },
  ]);
  const source = {
    userId: invitee.userId,
    role: null,
    departments: [],
    scopes: TOKEN_SCOPES,
    grants,
  } as const;
  for (const transport of ["rest", "mcp", "git", "interview"] as const) {
    const allowed = authorizeChange(principalFromAuth(source, transport), {
      action: "propose",
      target: "main",
      paths: ["departments/vertrieb/a.c4v"],
      transport,
    }).allowed;
    expect(allowed).toBe(transport === "interview");
  }
  expect(
    authorizeChange(principalFromAuth(source, "interview"), {
      action: "propose",
      target: "main",
      paths: ["departments/einkauf/a.c4v"],
      transport: "interview",
    }).allowed,
  ).toBe(false);
  for (const url of [
    "/api/v1/refs",
    "/api/v1/refs/main/model",
    "/api/v1/proposals",
    ROUTES.listInterviewKnownUsers.path,
    ROUTES.listInterviewInvitations.path,
  ]) {
    expect(
      (await server.app.inject({ method: "GET", url, headers: { cookie: invitee.cookie } }))
        .statusCode,
      url,
    ).toBe(403);
  }
  expect(
    (await server.db.select().from(users).where(eq(users.id, invitee.userId)))[0]?.groups,
  ).toEqual([]);
});

test("only Experts/Admins invite; KeyUsers self-start only their department and resume without duplicate audit", async () => {
  const { server } = await setup();
  const keyuser = await person(server, [{ role: "keyuser", department: "vertrieb" }]);
  const target = await person(server);
  expect((await invite(server, keyuser.cookie, target.userId)).statusCode).toBe(403);
  const start = (department: string, extra = {}) =>
    server.app.inject({
      method: "POST",
      url: ROUTES.startOwnInterview.path,
      headers: { cookie: keyuser.cookie },
      payload: { department, ...extra },
    });
  expect((await start("org:einkauf")).statusCode).toBe(403);
  expect((await start("org:vertrieb", { userId: target.userId })).statusCode).toBe(400);
  const first = await start("org:vertrieb");
  const second = await start("org:vertrieb");
  expect(first.statusCode, first.body).toBe(200);
  expect(first.json().created).toBe(true);
  expect(second.json()).toMatchObject({
    created: false,
    invitation: { id: first.json().invitation.id },
  });
  const rows = await server.db.select().from(interviews);
  expect(rows).toHaveLength(1);
  expect(rows[0]?.userId).toBe(keyuser.userId);
});

test("concurrent creates keep one open interview while another person's same-department input is allowed with notice", async () => {
  const { server, admin } = await setup();
  const first = await person(server);
  const second = await person(server);
  const results = await Promise.all([
    invite(server, admin, first.userId),
    invite(server, admin, first.userId),
  ]);
  expect(results.map((item) => item.statusCode).sort()).toEqual([201, 409]);
  expect(await server.db.select().from(interviews)).toHaveLength(1);
  const duplicate = results.find((item) => item.statusCode === 409);
  expect(duplicate?.json()).toMatchObject({
    code: "conflict",
    details: { interviewId: expect.any(String) },
  });
  const other = await invite(server, admin, second.userId);
  expect(other.statusCode, other.body).toBe(201);
  expect(other.json().otherOpenInterviews).toBe(1);
  expect(JSON.stringify(other.json())).not.toContain(first.userId);
  expect((await mine(server, first.cookie)).json().items).toHaveLength(1);
  expect((await mine(server, second.cookie)).json().items).toHaveLength(1);
  // Independent database constraint, including writers that do not use the service lock.
  await expect(
    server.db
      .insert(interviews)
      .values({ userId: first.userId, department: "vertrieb", expiresAt: new Date("2026-12-01Z") }),
  ).rejects.toThrow();
});

test("cancellation is owner/Expert-only, removes live grants at the next request and keeps an audit receipt", async () => {
  const { server, admin } = await setup();
  const owner = await person(server);
  const stranger = await person(server, [{ role: "keyuser", department: "vertrieb" }]);
  const created = (await invite(server, admin, owner.userId)).json().invitation;
  expect((await cancel(server, stranger.cookie, created.id)).statusCode).toBe(404);
  expect((await cancel(server, owner.cookie, created.id)).json().status).toBe("cancelled");
  expect(await invitationGrantSource(server.db, () => NOW)(owner.userId)).toEqual([]);
  expect((await mine(server, owner.cookie)).statusCode).toBe(200);
  // A replay by an Expert is harmless and does not add a second cancellation event.
  expect((await cancel(server, admin, created.id)).statusCode).toBe(200);
  const audit = await server.app.inject({
    method: "GET",
    url: "/api/v1/admin/audit?kind=interviews",
    headers: { cookie: admin },
  });
  expect(audit.statusCode, audit.body).toBe(200);
  expect(audit.json().events.map((row: { type: string }) => row.type)).toEqual([
    "interview-cancel",
    "interview-invite",
  ]);
  expect(audit.json().events[0]).toMatchObject({
    actor: { id: owner.userId },
    interview: { id: created.id, user: { id: owner.userId }, department: "vertrieb" },
    transport: "interview",
  });
});

test("expiry is live at its exact boundary; listing materializes it and a new invitation can follow", async () => {
  let clock = NOW;
  const { server, admin } = await setup(() => clock);
  const owner = await person(server);
  const first = (await invite(server, admin, owner.userId)).json().invitation;
  // This test advances the interview clock fourteen days. Keep both fixture logins
  // valid independently; an expired cookie must not stand in for expired interview rights.
  const loginExpiry = new Date(new Date(first.expiresAt).getTime() + 60 * 60 * 1000);
  const logins = await server.db
    .update(sessions)
    .set({ expiresAt: loginExpiry })
    .returning({ expiresAt: sessions.expiresAt });
  expect(logins).toHaveLength(2);
  clock = new Date(first.expiresAt);
  expect(logins.every((row) => row.expiresAt > clock)).toBe(true);
  expect(await invitationGrantSource(server.db, () => clock)(owner.userId)).toEqual([]);
  expect((await mine(server, owner.cookie)).statusCode).toBe(200);
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listInterviewInvitations.path,
    headers: { cookie: admin },
  });
  expect(listed.json().items[0].status).toBe("expired");
  const second = await invite(server, admin, owner.userId);
  expect(second.statusCode, second.body).toBe(201);
  expect(second.json().invitation.id).not.toBe(first.id);
  expect((await mine(server, owner.cookie)).statusCode).toBe(200);
  // Owner history needs a live login even when a replacement invitation is open.
  await server.db
    .update(sessions)
    .set({ expiresAt: clock })
    .where(eq(sessions.userId, owner.userId));
  expect((await mine(server, owner.cookie)).statusCode).toBe(401);
});

test("cancel materializes only its own expiry: the refusal commits it and another invitation stays untouched", async () => {
  let clock = NOW;
  const { server, admin } = await setup(() => clock);
  const owner = await person(server);
  const other = await person(server);
  const first = (await invite(server, admin, owner.userId)).json().invitation;
  const second = (await invite(server, admin, other.userId)).json().invitation;
  await server.db
    .update(sessions)
    .set({ expiresAt: new Date(new Date(first.expiresAt).getTime() + 60 * 60 * 1000) });
  clock = new Date(first.expiresAt);
  const response = await cancel(server, admin, first.id);
  expect(response.statusCode, response.body).toBe(409);
  const status = async (id: string) =>
    (await server.db.select().from(interviews).where(eq(interviews.id, id)))[0]?.status;
  expect(await status(first.id)).toBe("expired");
  // No global update: another person's lapsed invitation waits for an access of its own.
  expect(await status(second.id)).toBe("invited");
  expect(
    await server.db.select().from(auditEvents).where(eq(auditEvents.type, "interview-cancel")),
  ).toHaveLength(0);
});

test("invitation responses carry the contract's fields only, never the participant's mail consent", async () => {
  const { server, admin } = await setup();
  const owner = await person(server);
  const created = (await invite(server, admin, owner.userId)).json().invitation;
  await server.db
    .update(interviews)
    .set({ mailNotifications: true })
    .where(eq(interviews.id, created.id));
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listInterviewInvitations.path,
    headers: { cookie: admin },
  });
  expect(listed.statusCode, listed.body).toBe(200);
  const cancelled = await cancel(server, admin, created.id);
  expect(cancelled.statusCode, cancelled.body).toBe(200);
  for (const item of [listed.json().items[0], cancelled.json()]) {
    expect(item.id).toBe(created.id);
    expect(item).not.toHaveProperty("mailNotifications");
    expect(item).not.toHaveProperty("focusAreas");
    expect(item).not.toHaveProperty("focusNote");
  }
});

test("API tokens never use invite, own-start, listing or cancellation even with an admin cookie", async () => {
  const { server, admin } = await setup();
  const expert = await person(server, [{ role: "expert" }]);
  const target = await person(server);
  const id = (await invite(server, admin, target.userId)).json().invitation.id;
  const token = await createApiToken(server.db, {
    userId: expert.userId,
    name: "test",
    scopes: ["read", "propose", "commit"],
    expiresInDays: 1,
  });
  for (const [method, url, payload] of [
    [
      "POST",
      ROUTES.createInterviewInvitation.path,
      { userId: target.userId, department: "org:vertrieb" },
    ],
    ["POST", ROUTES.startOwnInterview.path, { department: "org:vertrieb" }],
    ["GET", ROUTES.myInterviews.path],
    ["GET", ROUTES.listInterviewInvitations.path],
    ["GET", ROUTES.listInterviewKnownUsers.path],
    ["POST", `/api/v1/interviews/${id}/cancel`],
  ] as const) {
    const response = await server.app.inject({
      method,
      url,
      headers: { cookie: admin, authorization: `Bearer ${token.token}` },
      ...(payload ? { payload } : {}),
    });
    expect(response.statusCode, url).toBe(403);
    expect(response.json().code, url).toBe("session_required");
  }
});

test("known-account picker excludes unsigned-in records, pages honestly, and email-only or unknown identities cannot be invited", async () => {
  const { server, admin } = await setup();
  const known = await person(server);
  const [unsigned] = await server.db
    .insert(users)
    .values({ provider: "test", subject: randomUUID(), displayName: "Never signed in" })
    .returning();
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listInterviewKnownUsers.path,
    headers: { cookie: admin },
  });
  expect(listed.statusCode, listed.body).toBe(200);
  expect(listed.json().users.map((row: { id: string }) => row.id)).toContain(known.userId);
  expect(listed.json().users.map((row: { id: string }) => row.id)).not.toContain(unsigned?.id);
  for (const userId of [randomUUID(), unsigned?.id ?? ""])
    expect((await invite(server, admin, userId)).statusCode).toBe(404);
  // Every row carries a human disambiguator or none, never an id (2026-11-17): the email of a
  // company login, else nothing for an opaque OIDC subject.
  const [mailed, opaque] = await server.db
    .insert(users)
    .values([
      {
        provider: "https://login.example",
        subject: randomUUID(),
        displayName: "Markus Becker",
        email: "m.becker@example.com",
        lastLoginAt: NOW,
      },
      {
        provider: "https://login.example",
        subject: "opaque-subject-1",
        displayName: "Markus Becker",
        lastLoginAt: NOW,
      },
    ])
    .returning();
  const again = await server.app.inject({
    method: "GET",
    url: ROUTES.listInterviewKnownUsers.path,
    headers: { cookie: admin },
  });
  const rows = again.json().users as Array<{ id: string; login: string | null }>;
  expect(rows.find((row) => row.id === mailed?.id)?.login).toBe("m.becker@example.com");
  expect(rows.find((row) => row.id === opaque?.id)?.login).toBeNull();
  for (const row of rows) expect(row.login ?? "").not.toBe(row.id);
  const malformed = await server.app.inject({
    method: "POST",
    url: ROUTES.createInterviewInvitation.path,
    headers: { cookie: admin },
    payload: { email: "anna@example.test", department: "org:vertrieb" },
  });
  expect(malformed.statusCode).toBe(400);
  expect((await invite(server, admin, known.userId, "org:missing")).statusCode).toBe(404);
  const page = await server.app.inject({
    method: "GET",
    url: `${ROUTES.listInterviewKnownUsers.path}?limit=1`,
    headers: { cookie: admin },
  });
  expect(page.json().users).toHaveLength(1);
  expect(page.json().nextCursor).toBe(page.json().users[0].id);
  const next = await server.app.inject({
    method: "GET",
    url: `${ROUTES.listInterviewKnownUsers.path}?cursor=${page.json().nextCursor}`,
    headers: { cookie: admin },
  });
  expect(next.json().users.map((row: { id: string }) => row.id)).not.toContain(
    page.json().users[0].id,
  );
});

test("AI-off blocks new invitations without hiding management/cancel; ordinary roles remain independent", async () => {
  const { server, admin } = await setup();
  const owner = await person(server, [{ role: "viewer" }]);
  const created = (await invite(server, admin, owner.userId)).json().invitation;
  await server.db
    .update(aiSettings)
    .set({ settings: defaultAiSettings() })
    .where(eq(aiSettings.id, 1));
  const response = await invite(server, admin, owner.userId, "org:einkauf");
  expect(response.statusCode).toBe(503);
  expect(response.json()).toMatchObject({ details: { reason: "disabled" } });
  expect((await mine(server, owner.cookie)).statusCode).toBe(200);
  expect((await cancel(server, admin, created.id)).statusCode).toBe(200);
  expect(
    (
      await server.app.inject({
        method: "GET",
        url: "/api/v1/refs",
        headers: { cookie: owner.cookie },
      })
    ).statusCode,
  ).toBe(200);
  expect(
    await server.db
      .select()
      .from(interviews)
      .where(and(eq(interviews.userId, owner.userId), eq(interviews.status, "invited"))),
  ).toHaveLength(0);
});

test.each([false, true])(
  "admission rechecks enablement/retention after waiting for the model (enabled=%s)",
  async (enabled) => {
    const { server, admin } = await setup();
    const owner = await person(server);
    const compiled = await server.app.models.getCompiled("main");
    let release: (() => void) | undefined;
    let entered: (() => void) | undefined;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const spy = vi.spyOn(server.app.models, "getCompiled").mockImplementation(async () => {
      entered?.();
      await waiting;
      return compiled;
    });
    try {
      const pending = invite(server, admin, owner.userId);
      await blocked;
      const settings = defaultAiSettings("claude-installation");
      await server.db
        .update(aiSettings)
        .set({
          settings: {
            ...settings,
            enabled,
            retention: { ...settings.retention, invitationExpiryDays: 1 },
          },
        })
        .where(eq(aiSettings.id, 1));
      release?.();
      const result = await pending;
      expect(result.statusCode, result.body).toBe(enabled ? 201 : 503);
      if (enabled) expect(result.json().invitation.expiresAt).toBe("2026-11-09T12:00:00.000Z");
      else expect(await server.db.select().from(interviews)).toEqual([]);
    } finally {
      release?.();
      spy.mockRestore();
    }
  },
);

test("a failed notice query rolls back admission; retry creates one audited invitation", async () => {
  const { server, admin } = await setup();
  const owner = await person(server);
  const original = server.client.query.bind(server.client);
  const originalTransaction = server.client.transaction.bind(server.client);
  const transactionSpy = vi.spyOn(server.client, "transaction");
  transactionSpy.mockImplementation((async (callback: Parameters<typeof originalTransaction>[0]) =>
    originalTransaction(async (tx) => {
      const txQuery = tx.query.bind(tx);
      const txSpy = vi.spyOn(tx, "query");
      txSpy.mockImplementation((async (...args: Parameters<typeof txQuery>) => {
        if (/count\(\*\).*from "interviews"/s.test(args[0]))
          throw new Error("Injected notice query failure");
        return txQuery(...args);
      }) as typeof txQuery);
      try {
        return await callback(tx);
      } finally {
        txSpy.mockRestore();
      }
    })) as typeof originalTransaction);
  const spy = vi.spyOn(server.client, "query");
  spy.mockImplementation((async (...args: Parameters<typeof original>) => {
    if (/count\(\*\).*from "interviews"/s.test(args[0]))
      throw new Error("Injected notice query failure");
    return original(...args);
  }) as typeof original);
  try {
    const failed = await invite(server, admin, owner.userId);
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toMatchObject({
      code: "service_unavailable",
      details: { dependency: "interview_storage" },
    });
  } finally {
    spy.mockRestore();
    transactionSpy.mockRestore();
  }
  expect(await server.db.select().from(interviews)).toEqual([]);
  expect(await invitationGrantSource(server.db, () => NOW)(owner.userId)).toEqual([]);
  const retry = await invite(server, admin, owner.userId);
  expect(retry.statusCode, retry.body).toBe(201);
  const audit = await server.app.inject({
    method: "GET",
    url: "/api/v1/admin/audit?kind=interviews",
    headers: { cookie: admin },
  });
  expect(audit.json().events).toHaveLength(1);
});

test("the session response reads its budget before the final disclosure read, which no SQL follows", async () => {
  const { server, admin } = await setup();
  const invitee = await person(server);
  const id = (await invite(server, admin, invitee.userId)).json().invitation.id;
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: invitee.cookie },
    payload: { noticeVersion: "7" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  // Calls through: only counts the statements started after the disclosure read.
  const selects = vi.spyOn(server.db, "select");
  let atDisclosure: number | undefined;
  const read = InterviewSessionStore.prototype.readForAuthenticatedParticipant;
  const disclosure = vi
    .spyOn(InterviewSessionStore.prototype, "readForAuthenticatedParticipant")
    .mockImplementation(async function (this: InterviewSessionStore, ...args) {
      const result = await read.apply(this, args);
      atDisclosure = selects.mock.calls.length;
      return result;
    });
  try {
    const response = await server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${id}`,
      headers: { cookie: invitee.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(atDisclosure).toBeDefined();
    expect(selects.mock.calls.length).toBe(atDisclosure);
    expect(InterviewSessionResponse.parse(response.json()).session?.budget).toBeDefined();
  } finally {
    disclosure.mockRestore();
    selects.mockRestore();
  }
});

test("a poll before the start and after the end runs no budget query; a started one does", async () => {
  const { server, admin } = await setup();
  const invitee = await person(server);
  const id = (await invite(server, admin, invitee.userId)).json().invitation.id;
  // The tables each `db.select(...).from(table)` reads; the session store's own transactions
  // read through their `tx`, never through `db.select`.
  const tables: string[] = [];
  const select = server.db.select;
  const selects = vi.spyOn(server.db, "select").mockImplementation(function (
    this: typeof server.db,
    ...args: Parameters<typeof server.db.select>
  ) {
    const builder = select.apply(this, args);
    const from = builder.from.bind(builder);
    Object.assign(builder, {
      from: (table: Parameters<typeof from>[0]) => {
        tables.push(getTableName(table as Table));
        return from(table);
      },
    });
    return builder;
  } as typeof server.db.select);
  // The budget's own queries; the month's usage is read by the availability too, so it counts
  // one more read with the budget.
  const BUDGET = ["ai_budget_calls", "ai_interview_usage"];
  const poll = async () => {
    tables.length = 0;
    const response = await server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${id}`,
      headers: { cookie: invitee.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    return {
      budget: InterviewSessionResponse.parse(response.json()).session?.budget,
      queried: tables.filter((table) => BUDGET.includes(table)).sort(),
      months: tables.filter((table) => table === "ai_monthly_usage").length,
    };
  };
  try {
    expect(await poll()).toEqual({ budget: undefined, queried: [], months: 1 });
    const begin = await server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/begin`,
      headers: { cookie: invitee.cookie },
      payload: { noticeVersion: "7" },
    });
    expect(begin.statusCode, begin.body).toBe(200);
    const started = await poll();
    expect(started.budget).toBeDefined();
    expect(started).toMatchObject({ queried: BUDGET, months: 2 });
    expect((await cancel(server, admin, id)).statusCode).toBe(200);
    expect(await poll()).toEqual({ budget: undefined, queried: [], months: 1 });
  } finally {
    selects.mockRestore();
  }
});

test("session lifecycle exposes the notice before start and never exposes a writer secret or provider history on read", async () => {
  const { server, admin } = await setup();
  const invitee = await person(server);
  const created = (await invite(server, admin, invitee.userId)).json();
  const id = created.invitation.id;
  const get = () =>
    server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${id}`,
      headers: { cookie: invitee.cookie },
    });
  let response = await get();
  expect(response.statusCode, response.body).toBe(200);
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(InterviewSessionResponse.parse(response.json())).toMatchObject({
    session: null,
    dataNotice: { provider: "Anthropic", version: "7" },
  });
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: invitee.cookie },
    payload: { noticeVersion: "7" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  const writer = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/writer`,
    headers: { cookie: invitee.cookie },
    payload: { takeover: false },
  });
  expect(writer.statusCode, writer.body).toBe(200);
  expect(writer.headers["cache-control"]).toBe("no-store");
  const token = writer.json().writer.token;
  const readonly = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/writer`,
    headers: { cookie: invitee.cookie },
    payload: { takeover: false },
  });
  expect(readonly.statusCode, readonly.body).toBe(200);
  expect(readonly.json()).toMatchObject({ writable: false, writer: null });
  const beat = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/heartbeat`,
    headers: { cookie: invitee.cookie },
    payload: { writer: writer.json().writer },
  });
  expect(beat.statusCode, beat.body).toBe(200);

  const [row] = await server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  if (!row) throw new Error("Session not persisted");
  await server.db
    .update(interviewSessions)
    .set({
      content: {
        ...row.content,
        providerHistory: [{ privateBlock: "SERVER_ONLY_PROVIDER_HISTORY" }],
      },
    })
    .where(eq(interviewSessions.interviewId, id));
  response = await get();
  expect(response.statusCode, response.body).toBe(200);
  InterviewSessionResponse.parse(response.json());
  expect(response.body).not.toContain(token);
  expect(response.body).not.toContain(row.leaseHash);
  expect(response.body).not.toContain("SERVER_ONLY_PROVIDER_HISTORY");
  const paused = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/pause`,
    headers: { cookie: invitee.cookie },
    payload: { writer: writer.json().writer },
  });
  expect(paused.statusCode, paused.body).toBe(200);
  expect(InterviewSessionResponse.parse(paused.json())).toMatchObject({
    invitation: { status: "paused" },
    session: { leaseExpiresAt: null, firstStartedAt: NOW.toISOString() },
  });
  const stale = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/heartbeat`,
    headers: { cookie: invitee.cookie },
    payload: { writer: writer.json().writer },
  });
  expect(stale.statusCode).toBe(409);
  const other = await person(server, [{ role: "admin" }]);
  const refused = await server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${id}`,
    headers: { cookie: other.cookie },
  });
  expect(refused.statusCode).toBe(404);
});

test("a session that accepted an older notice shows the current notice until begin accepts version 6 (ADR-0017 2026-11-16)", async () => {
  let clock = NOW;
  const { server, admin } = await setup(() => clock);
  const invitee = await person(server);
  const id = (await invite(server, admin, invitee.userId)).json().invitation.id;
  const begin = (noticeVersion: string) =>
    server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/begin`,
      headers: { cookie: invitee.cookie },
      payload: { noticeVersion },
    });
  const started = await begin("7");
  expect(started.statusCode, started.body).toBe(200);
  expect(InterviewSessionResponse.parse(started.json()).session?.noticeAccepted).toBe(true);
  // A participant who began before the project briefing accepted a notice without it.
  await server.db
    .update(interviewSessions)
    .set({ noticeVersion: "2" })
    .where(eq(interviewSessions.interviewId, id));
  const read = await server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${id}`,
    headers: { cookie: invitee.cookie },
  });
  expect(InterviewSessionResponse.parse(read.json())).toMatchObject({
    dataNotice: { version: "7" },
    session: { noticeAccepted: false },
  });
  expect((await begin("2")).statusCode).toBe(400);
  clock = new Date(NOW.getTime() + 3_600_000);
  const accepted = await begin("7");
  expect(accepted.statusCode, accepted.body).toBe(200);
  expect(InterviewSessionResponse.parse(accepted.json())).toMatchObject({
    invitation: { status: "active" },
    session: { noticeAccepted: true, firstStartedAt: NOW.toISOString() },
  });
  const [row] = await server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  expect(row).toMatchObject({ noticeVersion: "7", noticeAcceptedAt: clock, firstStartedAt: NOW });
});

test.each(["cancelled", "expired", "abandoned"] as const)(
  "ordinary roles and another invitation do not expose a %s session's retained transcript",
  async (status) => {
    let clock = NOW;
    const { server, admin } = await setup(() => clock);
    const invitee = await person(server, [{ role: "viewer" }]);
    // This probe expires interview retention, while the exact login intentionally remains live.
    await server.db
      .update(sessions)
      .set({ expiresAt: new Date(NOW.getTime() + 30 * 86400000) })
      .where(eq(sessions.userId, invitee.userId));
    const created = (await invite(server, admin, invitee.userId)).json();
    await invite(server, admin, invitee.userId, "org:einkauf");
    const id = created.invitation.id;
    const begin = await server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/begin`,
      headers: { cookie: invitee.cookie },
      payload: { noticeVersion: "7" },
    });
    expect(begin.statusCode, begin.body).toBe(200);
    const [row] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    if (!row) throw new Error("Missing session");
    await server.db
      .update(interviewSessions)
      .set({
        content: {
          ...row.content,
          transcript: [
            {
              id: randomUUID(),
              role: "user",
              text: "PRIVATE_RETAINED_TRANSCRIPT",
              createdAt: NOW.toISOString(),
              complete: true,
            },
          ],
        },
      })
      .where(eq(interviewSessions.interviewId, id));
    if (status === "cancelled") expect((await cancel(server, admin, id)).statusCode).toBe(200);
    else {
      if (status === "expired")
        await server.db
          .update(aiSettings)
          .set({
            settings: {
              ...defaultAiSettings(),
              enabled: true,
              retention: { ...defaultAiSettings().retention, activeAbsoluteExpiryDays: 1 },
            },
          })
          .where(eq(aiSettings.id, 1));
      clock = new Date(NOW.getTime() + (status === "expired" ? 1 : 7) * 86400000);
    }
    const response = await server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${id}`,
      headers: { cookie: invitee.cookie },
    });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json().invitation.status).toBe(status);
    expect(response.json().session).toBeNull();
    expect(response.body).not.toContain("PRIVATE_RETAINED_TRANSCRIPT");
    // Finite retention is not the same thing as continued participant access.
    const [retained] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    expect(retained?.content.transcript[0]?.text).toBe("PRIVATE_RETAINED_TRANSCRIPT");
  },
);

test("a failed local cancellation still returns the durable revoked status and records its audit", async () => {
  const pool = new CompilePool({ size: 1 });
  const local = vi.spyOn(pool, "cancelInterviewSession").mockImplementation(() => {
    throw new Error("Local cancellation probe");
  });
  const { server, admin } = await setup(() => NOW, { compilePool: pool });
  const invitee = await person(server);
  const created = (await invite(server, admin, invitee.userId)).json();
  const response = await cancel(server, admin, created.invitation.id);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().status).toBe("cancelled");
  expect(local).toHaveBeenCalledWith(created.invitation.id);
  expect(
    await server.db.select().from(auditEvents).where(eq(auditEvents.type, "interview-cancel")),
  ).toHaveLength(1);
});

test("disconnect after a complete request body aborts pending resume and never publishes a late adapter result", async () => {
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let adapterSignal: AbortSignal | undefined;
  const { server, admin } = await setup(() => NOW, {
    interviewReplan: async (input, signal) => {
      adapterSignal = signal;
      entered();
      await new Promise<void>((resolve) => {
        signal.addEventListener("abort", () => resolve(), { once: true });
      });
      return { ok: true, content: { ...input.content, planHash: "MUST_NOT_PUBLISH" } };
    },
  });
  const invitee = await person(server, [{ role: "viewer" }]);
  const id = (await invite(server, admin, invitee.userId)).json().invitation.id;
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: invitee.cookie },
    payload: { noticeVersion: "7" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  const acquired = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/writer`,
    headers: { cookie: invitee.cookie },
    payload: { takeover: false },
  });
  const [row] = await server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  if (!row) throw new Error("No session");
  await server.db
    .update(interviewSessions)
    .set({
      acceptedBaseCommit: "a".repeat(40),
      content: {
        ...row.content,
        generatedBpmn: [{ path: "departments/vertrieb/p.bpmn", content: "<definitions/>" }],
      },
    })
    .where(eq(interviewSessions.interviewId, id));
  const address = await server.app.listen({ host: "127.0.0.1", port: 0 });
  const body = JSON.stringify({ writer: acquired.json().writer });
  const http = httpRequest(`${address}/api/v1/interviews/${id}/resume`, {
    method: "POST",
    headers: {
      cookie: invitee.cookie,
      "content-type": "application/json",
      "content-length": Buffer.byteLength(body),
    },
  });
  http.on("error", () => {}); // Expected client-side socket closure.
  http.end(body);
  await started;
  http.destroy();
  // No deadline but the test's own timeout.
  await eventually(() => adapterSignal?.aborted === true);
  const refused = async () => {
    const [result] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    return result;
  };
  await eventually(async () => (await refused())?.replanState === "refused");
  const result = await refused();
  expect(result?.replanState).toBe("refused");
  expect(result?.replanIssues).toEqual([{ kind: "replan", reason: "interrupted" }]);
  expect(result?.revision).toBe(0);
  expect(result?.content.planHash).toBeNull();
});

test("a cancellation SQL failure cannot log private retained session data through the global handler", async () => {
  const { server, admin } = await setup();
  const invitee = await person(server);
  const id = (await invite(server, admin, invitee.userId)).json().invitation.id;
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: invitee.cookie },
    payload: { noticeVersion: "7" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  const [row] = await server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  if (!row) throw new Error("No session");
  const privateMarker = "PRIVATE_CANCELLATION_LOG_PROBE";
  await server.db
    .update(interviewSessions)
    .set({ content: { ...row.content, planHash: privateMarker } })
    .where(eq(interviewSessions.interviewId, id));
  await server.db.execute(
    sql`alter table interview_sessions add constraint session_fixture_cancel_fault check (generation = 0)`,
  );
  try {
    const response = await cancel(server, admin, id);
    expect(server.logs.join("\n")).not.toContain(privateMarker);
    expect(response.statusCode, response.body).toBe(503);
    expect(response.json()).toMatchObject({
      code: "service_unavailable",
      details: { dependency: "interview_storage" },
    });
    const [identity] = await server.db.select().from(interviews).where(eq(interviews.id, id));
    expect(identity?.status).toBe("active");
    expect(
      await server.db.select().from(auditEvents).where(eq(auditEvents.type, "interview-cancel")),
    ).toHaveLength(0);
  } finally {
    await server.db.execute(
      sql`alter table interview_sessions drop constraint session_fixture_cancel_fault`,
    );
  }
});

test("an expired submitting lifetime hides retained contents without blindly changing a recoverable submission", async () => {
  let clock = NOW;
  const { server, admin } = await setup(() => clock);
  const invitee = await person(server, [{ role: "viewer" }]);
  // This probe expires interview retention, while the exact login intentionally remains live.
  await server.db
    .update(sessions)
    .set({ expiresAt: new Date(NOW.getTime() + 30 * 86400000) })
    .where(eq(sessions.userId, invitee.userId));
  const id = (await invite(server, admin, invitee.userId)).json().invitation.id;
  await invite(server, admin, invitee.userId, "org:einkauf");
  const begun = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: invitee.cookie },
    payload: { noticeVersion: "7" },
  });
  expect(begun.statusCode, begun.body).toBe(200);
  const [row] = await server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  if (!row) throw new Error("Missing session");
  const content = {
    ...row.content,
    transcript: [
      {
        id: randomUUID(),
        role: "user" as const,
        text: "PRIVATE_SUBMITTING_RETENTION_PROBE",
        createdAt: NOW.toISOString(),
        complete: true,
      },
    ],
  };
  await server.db.update(interviews).set({ status: "submitting" }).where(eq(interviews.id, id));
  await server.db
    .update(interviewSessions)
    .set({ content })
    .where(eq(interviewSessions.interviewId, id));
  clock = new Date(NOW.getTime() + 7 * 86400000);
  expect(
    (await invitationGrantSource(server.db, () => clock)(invitee.userId)).some(
      (grant) => grant.originRef === id,
    ),
  ).toBe(false);
  const response = await server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${id}`,
    headers: { cookie: invitee.cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().invitation.status).toBe("submitting");
  expect(response.json().session).toBeNull();
  expect(response.body).not.toContain("PRIVATE_SUBMITTING_RETENTION_PROBE");
  const [retained] = await server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, id));
  expect(retained).toMatchObject({
    content,
    generation: row.generation,
    revision: row.revision,
    terminalAt: null,
  });
});

test("an invitation carries the inviter's focus to the list, the participant's session and the interview row (ADR-0017 2026-11-17)", async () => {
  const { server, admin } = await setup();
  const invitee = await person(server);
  const send = (focus: unknown) =>
    server.app.inject({
      method: "POST",
      url: ROUTES.createInterviewInvitation.path,
      headers: { cookie: admin },
      payload: { userId: invitee.userId, department: "org:vertrieb", focus },
    });
  for (const focus of [
    { areas: ["skills"], note: "" },
    { areas: ["systems", "systems"], note: "" },
    { areas: [], note: "x".repeat(501) },
    { areas: [], note: " " },
  ])
    expect((await send(focus)).statusCode, JSON.stringify(focus)).toBe(400);
  const created = await send({
    areas: ["tools-and-spreadsheets", "process-review"],
    note: "Bitte vor allem die Angebotskalkulation",
  });
  expect(created.statusCode, created.body).toBe(201);
  const { invitation } = InterviewInvitationResponse.parse(created.json());
  const focus = {
    areas: ["process-review", "tools-and-spreadsheets"],
    note: "Bitte vor allem die Angebotskalkulation",
  };
  expect(invitation.focus).toEqual(focus);
  const [row] = await server.db.select().from(interviews).where(eq(interviews.id, invitation.id));
  expect(row).toMatchObject({
    focusAreas: ["process-review", "tools-and-spreadsheets"],
    focusNote: "Bitte vor allem die Angebotskalkulation",
  });
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listInterviewInvitations.path,
    headers: { cookie: admin },
  });
  expect(listed.json().items[0].focus).toEqual(focus);
  expect((await mine(server, invitee.cookie)).json().items[0].focus).toEqual(focus);
  const session = await server.app.inject({
    method: "GET",
    url: `/api/v1/interviews/${invitation.id}`,
    headers: { cookie: invitee.cookie },
  });
  expect(InterviewSessionResponse.parse(session.json()).invitation.focus).toEqual(focus);
  // Without a focus: the general interview.
  const other = await person(server);
  const general = await invite(server, admin, other.userId);
  expect(InterviewInvitationResponse.parse(general.json()).invitation.focus).toBeNull();
});

test("a process interview names one process of the department on main, refused for another department's or an archived one (ADR-0017 2026-12-12)", async () => {
  const { server, admin } = await setup();
  const invitee = await person(server);
  const send = (userId: string, process: unknown) =>
    server.app.inject({
      method: "POST",
      url: ROUTES.createInterviewInvitation.path,
      headers: { cookie: admin },
      payload: { userId, department: "org:vertrieb", process },
    });
  for (const [process, reason] of [
    ["process:bestellung", "process_not_in_department"],
    ["process:gibt_es_nicht", "process_not_in_department"],
    ["process:fax", "process_archived"],
  ] as const) {
    const refused = await send(invitee.userId, process);
    expect(refused.statusCode, process).toBe(404);
    expect(refused.json()).toMatchObject({ code: "not_found", details: { reason } });
  }
  expect((await send(invitee.userId, "angebot")).statusCode).toBe(400);
  expect(await server.db.select().from(interviews)).toEqual([]);
  const created = await send(invitee.userId, "process:angebot");
  expect(created.statusCode, created.body).toBe(201);
  const { invitation } = InterviewInvitationResponse.parse(created.json());
  expect(invitation.process).toBe("process:angebot");
  const [row] = await server.db.select().from(interviews).where(eq(interviews.id, invitation.id));
  expect(row?.process).toBe("process:angebot");
  // The lists name the process by its name on main.
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listInterviewInvitations.path,
    headers: { cookie: admin },
  });
  expect(listed.json().items[0]).toMatchObject({
    process: "process:angebot",
    processName: "Angebot erstellen",
  });
  expect((await mine(server, invitee.cookie)).json().items[0]).toMatchObject({
    process: "process:angebot",
    processName: "Angebot erstellen",
  });
  // Without a process: the department interview, and no process name in the list.
  const other = await person(server);
  const general = await invite(server, admin, other.userId);
  expect(InterviewInvitationResponse.parse(general.json()).invitation.process).toBeNull();
  const own = (await mine(server, other.cookie)).json().items[0];
  expect(own.process).toBeNull();
  expect(own).not.toHaveProperty("processName");
});

test("a pending invitation keeps its process and hands it to the invitation (ADR-0017 2026-12-12)", async () => {
  const { server, admin } = await setup();
  const send = (process: unknown) =>
    server.app.inject({
      method: "POST",
      url: ROUTES.createPendingInterviewInvitation.path,
      headers: { cookie: admin },
      payload: { email: "neu@example.test", department: "org:vertrieb", process },
    });
  expect((await send("process:fax")).json()).toMatchObject({
    code: "not_found",
    details: { reason: "process_archived" },
  });
  const created = await send("process:angebot");
  expect(created.statusCode, created.body).toBe(201);
  expect(created.json().invitation).toMatchObject({
    process: "process:angebot",
    processName: "Angebot erstellen",
  });
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listPendingInterviewInvitations.path,
    headers: { cookie: admin },
  });
  expect(listed.json().items[0]).toMatchObject({
    process: "process:angebot",
    processName: "Angebot erstellen",
  });
});
