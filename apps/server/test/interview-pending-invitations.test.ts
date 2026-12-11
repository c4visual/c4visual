// Invitations that wait for a person's first sign-in (ADR-0017, update 2026-12-10): an Expert
// invites an address, the person's first single sign-on with that `email` claim binds it.
import {
  InterviewInvitationsResponse,
  PendingInterviewInvitationResponse,
  PendingInterviewInvitationsResponse,
  ROUTES,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import {
  deleteExpiredPendingInvitations,
  listPendingInvitations,
} from "../src/ai/pending-invitations.ts";
import {
  aiSettings,
  auditEvents,
  interviewPendingInvitations,
  interviews,
  users,
} from "../src/db/schema.ts";
import { writeCommits } from "./git-seed.ts";
import { sessionFor, type TestServer, useSharedRepository, useTestServer } from "./helpers.ts";
import { MockOidcProvider } from "./mock-oidc-provider.ts";
import { oidcLogin } from "./oidc-login.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const repository = useSharedRepository(async (workspace, repoPath) => {
  await writeCommits(repoPath, [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": '{"dslVersion":"0"}',
        "departments/vertrieb/department.c4v": 'department vertrieb "Vertrieb" {}',
        "departments/einkauf/department.c4v": 'department einkauf "Einkauf" {}',
      },
    },
  ]);
  return workspace;
});

let provider: MockOidcProvider;
beforeAll(async () => {
  provider = await MockOidcProvider.start();
});
afterAll(() => provider.close());
beforeEach(() => provider.reset());

const NOW = new Date("2026-12-10T12:00:00Z");
const DAY = 86_400_000;
let clock = NOW;

async function setup(options: { readonly aiEnabled?: boolean } = {}) {
  clock = NOW;
  const repo = repository();
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      oidc: provider.config(),
      ai: { apiKey: "fictional-key-no-provider", defaultModel: "claude-installation" },
    },
    deps: { workspace: repo.seeded, now: () => clock },
  });
  const settings = {
    ...defaultAiSettings("claude-installation"),
    enabled: options.aiEnabled ?? true,
  };
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings })
    .onConflictDoUpdate({ target: aiSettings.id, set: { settings } });
  const expert = await sessionFor(server, [{ role: "expert" }]);
  return { server, expert };
}

const invite = (
  server: TestServer,
  cookie: string,
  payload: { email: string; department?: string; focus?: unknown },
) =>
  server.app.inject({
    method: "POST",
    url: ROUTES.createPendingInterviewInvitation.path,
    headers: { cookie },
    payload: { department: "org:vertrieb", ...payload },
  });
const pendingList = async (server: TestServer, cookie: string) => {
  const response = await server.app.inject({
    method: "GET",
    url: ROUTES.listPendingInterviewInvitations.path,
    headers: { cookie },
  });
  expect(response.statusCode, response.body).toBe(200);
  return PendingInterviewInvitationsResponse.parse(response.json()).items;
};
const mine = async (server: TestServer, cookie: string | null) => {
  const response = await server.app.inject({
    method: "GET",
    url: ROUTES.myInterviews.path,
    headers: { cookie: cookie ?? "" },
  });
  expect(response.statusCode, response.body).toBe(200);
  return InterviewInvitationsResponse.parse(response.json()).items;
};
const pendingAudit = async (server: TestServer) =>
  (await server.db.select().from(auditEvents).where(eq(auditEvents.type, "interview-pending"))).map(
    (row) => row.details as Record<string, unknown>,
  );

test("an Expert invites an address; the first single sign-on with that email binds it", async () => {
  const { server, expert } = await setup();
  const created = await invite(server, expert.cookie, {
    email: "  Anna.Berg@Example.TEST ",
    focus: { areas: ["process-review", "value-stream"], note: "Der Serviceauftrag, bitte" },
  });
  expect(created.statusCode, created.body).toBe(201);
  const { invitation } = PendingInterviewInvitationResponse.parse(created.json());
  expect(invitation).toMatchObject({
    email: "anna.berg@example.test",
    department: "org:vertrieb",
    departmentName: "Vertrieb",
    invitedBy: expert.userId,
    expiresAt: new Date(NOW.getTime() + 14 * DAY).toISOString(),
    focus: { areas: ["process-review", "value-stream"], note: "Der Serviceauftrag, bitte" },
  });
  expect(await pendingList(server, expert.cookie)).toEqual([invitation]);

  provider.user = { sub: "anna", name: "Anna Berg", email: "ANNA.BERG@example.test", groups: [] };
  const signIn = await oidcLogin(server.app);
  expect(signIn.cookie).not.toBeNull();
  const [bound, ...more] = await mine(server, signIn.cookie);
  expect(more).toEqual([]);
  expect(bound).toMatchObject({
    department: "org:vertrieb",
    status: "invited",
    invitedBy: expert.userId,
    focus: { areas: ["process-review", "value-stream"], note: "Der Serviceauftrag, bitte" },
  });
  expect(await pendingList(server, expert.cookie)).toEqual([]);

  // A second sign-in finds nothing left to bind.
  await oidcLogin(server.app);
  expect(await server.db.select().from(interviews)).toHaveLength(1);

  // The audit log names the department and, on the bind, the person; never the address.
  const events = await pendingAudit(server);
  expect(events.map((details) => details.action)).toEqual(["create", "bind"]);
  expect(events[1]).toMatchObject({
    pendingId: invitation.id,
    department: "vertrieb",
    ownerId: bound?.userId,
    interviewId: bound?.id,
  });
  expect(JSON.stringify(events)).not.toContain("anna");
});

test("refuses a known account's address, a second one for the same department, an unknown department and a KeyUser", async () => {
  const { server, expert } = await setup();
  const known = await sessionFor(server, []);
  await server.db
    .update(users)
    .set({ email: "Known@Example.test", lastLoginAt: NOW })
    .where(eq(users.id, known.userId));
  const knownAddress = await invite(server, expert.cookie, { email: "known@example.test" });
  expect(knownAddress.statusCode, knownAddress.body).toBe(409);
  expect(knownAddress.json().details).toEqual({ reason: "known_account", userId: known.userId });

  expect((await invite(server, expert.cookie, { email: "new@example.test" })).statusCode).toBe(201);
  const twice = await invite(server, expert.cookie, { email: "NEW@example.test" });
  expect(twice.statusCode, twice.body).toBe(409);
  expect(twice.json().details).toEqual({ reason: "pending_exists" });
  // Another department for the same address is a separate invitation.
  expect(
    (await invite(server, expert.cookie, { email: "new@example.test", department: "org:einkauf" }))
      .statusCode,
  ).toBe(201);

  const unknown = await invite(server, expert.cookie, {
    email: "x@example.test",
    department: "org:lager",
  });
  expect(unknown.statusCode, unknown.body).toBe(404);
  const keyuser = await sessionFor(server, [{ role: "keyuser", department: "vertrieb" }]);
  expect((await invite(server, keyuser.cookie, { email: "y@example.test" })).statusCode).toBe(403);
  const listed = await server.app.inject({
    method: "GET",
    url: ROUTES.listPendingInterviewInvitations.path,
    headers: { cookie: keyuser.cookie },
  });
  expect(listed.statusCode).toBe(403);
});

test("an unverified email claim, an expired invitation and another address never bind", async () => {
  const { server, expert } = await setup();
  await invite(server, expert.cookie, { email: "anna.berg@example.test" });
  await invite(server, expert.cookie, { email: "ben.kurz@example.test" });

  provider.user = { sub: "mallory", email: "anna.berg@example.test", email_verified: false };
  expect(await mine(server, (await oidcLogin(server.app)).cookie)).toEqual([]);
  provider.user = { sub: "carla", email: "anna.berg@example.test.evil" };
  expect(await mine(server, (await oidcLogin(server.app)).cookie)).toEqual([]);

  clock = new Date(NOW.getTime() + 15 * DAY);
  provider.user = { sub: "ben", email: "ben.kurz@example.test", email_verified: "true" };
  expect(await mine(server, (await oidcLogin(server.app)).cookie)).toEqual([]);
  // Expired ones are no longer listed (the Expert's session ended with the clock jump).
  expect((await listPendingInvitations(server.db, {}, clock)).rows).toEqual([]);
  // The sweep deletes expired ones, and with them their address.
  expect(await deleteExpiredPendingInvitations(server.db, clock)).toBe(2);
  expect(await server.db.select().from(interviewPendingInvitations)).toEqual([]);
});

test("binds every department at once and drops one the person already has an interview for", async () => {
  const { server, expert } = await setup();
  await invite(server, expert.cookie, { email: "anna.berg@example.test" });
  await invite(server, expert.cookie, {
    email: "anna.berg@example.test",
    department: "org:einkauf",
  });
  provider.user = { sub: "anna", email: "anna.berg@example.test" };
  const first = await oidcLogin(server.app);
  expect((await mine(server, first.cookie)).map((row) => row.department).sort()).toEqual([
    "org:einkauf",
    "org:vertrieb",
  ]);

  // Invited again for Vertrieb while the first is still open: the sign-in drops the duplicate.
  await server.db.insert(interviewPendingInvitations).values({
    email: "anna.berg@example.test",
    department: "vertrieb",
    invitedBy: expert.userId,
    expiresAt: new Date(NOW.getTime() + DAY),
  });
  const again = await oidcLogin(server.app);
  expect(await mine(server, again.cookie)).toHaveLength(2);
  expect(await server.db.select().from(interviewPendingInvitations)).toEqual([]);
});

test("while the assistant is off nothing is created, and a waiting invitation binds later", async () => {
  const { server, expert } = await setup();
  await invite(server, expert.cookie, { email: "anna.berg@example.test" });
  const settings = defaultAiSettings("claude-installation");
  await server.db.update(aiSettings).set({ settings: { ...settings, enabled: false } });
  const refused = await invite(server, expert.cookie, { email: "ben.kurz@example.test" });
  expect(refused.statusCode, refused.body).toBe(503);

  provider.user = { sub: "anna", email: "anna.berg@example.test" };
  expect(await mine(server, (await oidcLogin(server.app)).cookie)).toEqual([]);
  expect(await server.db.select().from(interviewPendingInvitations)).toHaveLength(1);

  await server.db.update(aiSettings).set({ settings: { ...settings, enabled: true } });
  expect(await mine(server, (await oidcLogin(server.app)).cookie)).toHaveLength(1);
});

test("an Expert revokes a pending invitation; the audit keeps no address", async () => {
  const { server, expert } = await setup();
  const created = PendingInterviewInvitationResponse.parse(
    (await invite(server, expert.cookie, { email: "anna.berg@example.test" })).json(),
  ).invitation;
  const revoke = () =>
    server.app.inject({
      method: "DELETE",
      url: `/api/v1/interview-invitations/pending/${created.id}`,
      headers: { cookie: expert.cookie },
    });
  expect((await revoke()).statusCode).toBe(204);
  expect((await revoke()).statusCode).toBe(404);
  expect(await pendingList(server, expert.cookie)).toEqual([]);
  provider.user = { sub: "anna", email: "anna.berg@example.test" };
  expect(await mine(server, (await oidcLogin(server.app)).cookie)).toEqual([]);
  const events = await pendingAudit(server);
  expect(events.map((details) => details.action)).toEqual(["create", "revoke"]);
  expect(JSON.stringify(events)).not.toContain("anna");
});
