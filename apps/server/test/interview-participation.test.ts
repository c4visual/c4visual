import { randomUUID } from "node:crypto";
import {
  InterviewInvitation,
  InterviewInvitationsResponse,
  InterviewSessionResponse,
  ROUTES,
  Session,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { endUserSessions } from "../src/auth/sessions.ts";
import {
  aiSettings,
  interviewSessions,
  interviews,
  proposals,
  roleAssignments,
} from "../src/db/schema.ts";
import { insertProposal } from "../src/proposals/store.ts";
import { writeCommits } from "./git-seed.ts";
import { sessionFor, useSharedRepository, useTestServer } from "./helpers.ts";

const startServer = useTestServer({ warm: true, compiles: true });
const repository = useSharedRepository(async (workspace, path) => {
  await writeCommits(path, [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": '{"dslVersion":"0"}',
        "departments/vertrieb/department.c4v": 'department vertrieb "Vertrieb" {}',
        "departments/einkauf/department.c4v":
          'department einkauf "Foreign confidential department" {}',
      },
    },
  ]);
  return workspace;
});
async function setup(clock: () => Date = () => new Date()) {
  const repo = repository();
  const server = await startServer({
    config: { repoPath: repo.repoPath },
    deps: { workspace: repo.seeded, now: clock },
  });
  const owner = await sessionFor(server, []);
  const other = await sessionFor(server, []);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const now = clock();
  const activity = new Date(now.getTime() - 60_000);
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings: defaultAiSettings() })
    .onConflictDoNothing();
  async function seed(
    user = owner,
    department = "vertrieb",
    status: "expired" | "submitted" = "expired",
  ) {
    const id = randomUUID();
    await server.db.insert(interviews).values({
      id,
      userId: user.userId,
      department,
      status,
      createdAt: activity,
      updatedAt: now,
      expiresAt: activity,
    });
    await server.db.insert(interviewSessions).values({
      interviewId: id,
      firstStartedAt: activity,
      lastParticipantActivityAt: activity,
      deadlineKind: "absolute",
      noticeVersion: "7",
      noticeAcceptedAt: activity,
      content: {
        ...emptySessionContent(),
        transcript: [
          {
            id: randomUUID(),
            role: "user",
            text: "private retained transcript",
            createdAt: activity.toISOString(),
            complete: true,
          },
        ],
        providerHistory: [{ secret: "private provider blocks" }],
      },
    });
    return id;
  }
  const id = await seed();
  await seed(other, "einkauf");
  const get = (url: string, cookie = owner.cookie) =>
    server.app.inject({ method: "GET", url, headers: { cookie } });
  return { server, owner, other, expert, activity, id, seed, get };
}

test("identity bootstrap admits a roleless session without granting workspace, proposals or token transport", async () => {
  const s = await setup();
  const response = await s.get(ROUTES.identitySession.path);
  expect(response.statusCode, response.body).toBe(200);
  expect(Session.parse(response.json())).toMatchObject({
    user: { id: s.owner.userId },
    role: null,
    departments: [],
    aiAvailable: false,
  });
  expect(response.headers["cache-control"]).toBe("no-store");
  expect(response.body).not.toMatch(/sessionHash|tokenHash|idToken/);
  for (const url of [
    ROUTES.session.path,
    "/api/v1/refs",
    "/api/v1/refs/main/model",
    "/api/v1/proposals",
  ])
    expect((await s.get(url)).statusCode, url).toBe(403);
  const anonymous = await s.server.app.inject({ method: "GET", url: ROUTES.identitySession.path });
  expect(anonymous.statusCode).toBe(401);
  const invalid = await s.server.app.inject({
    method: "GET",
    url: ROUTES.identitySession.path,
    headers: { cookie: s.owner.cookie, authorization: "Bearer invalid" },
  });
  expect(invalid.statusCode).toBe(401);
});

test("AI-off own history is identity-only, bounded and uses actual activity without private contents", async () => {
  const s = await setup();
  const response = await s.get("/api/v1/interviews?limit=1");
  expect(response.statusCode, response.body).toBe(200);
  const page = InterviewInvitationsResponse.parse(response.json());
  expect(page.items).toHaveLength(1);
  expect(page.items[0]).toMatchObject({
    id: s.id,
    userId: s.owner.userId,
    status: "expired",
    departmentName: "Vertrieb",
    lastParticipantActivityAt: s.activity.toISOString(),
  });
  expect(response.body).not.toMatch(
    /private retained|private provider|Foreign confidential|providerHistory|operations|leaseHash/,
  );
  const detail = await s.get(`/api/v1/interviews/${s.id}/participation`);
  expect(InterviewInvitation.parse(detail.json()).id).toBe(s.id);
  expect((await s.get(`/api/v1/interviews/${s.id}/participation`, s.other.cookie)).statusCode).toBe(
    404,
  );
  expect((await s.get(`/api/v1/interviews/${s.id}`, s.other.cookie)).statusCode).toBe(404);
  const ended = await s.get(`/api/v1/interviews/${s.id}`);
  expect(ended.statusCode, ended.body).toBe(200);
  expect(InterviewSessionResponse.parse(ended.json()).session).toBeNull();
  expect(ended.body).not.toMatch(/private retained|private provider/);
  const [stored] = await s.server.db
    .select({ content: interviewSessions.content })
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, s.id));
  expect(stored?.content.transcript[0]?.text).toBe("private retained transcript");
  const managed = await s.get("/api/v1/interview-invitations", s.expert.cookie);
  expect(managed.statusCode, managed.body).toBe(200);
  expect(
    InterviewInvitationsResponse.parse(managed.json()).items.find((row) => row.id === s.id)
      ?.lastParticipantActivityAt,
  ).toBe(s.activity.toISOString());
});

test("metadata carries only canonical completed proposal outcomes and never revives a closed/revoked capability", async () => {
  const s = await setup();
  const id = await s.seed(s.owner, "vertrieb", "submitted");
  await insertProposal(s.server.db, {
    number: 1,
    title: "private proposal title",
    targetRef: "main",
    ref: "proposal/1",
    baseCommit: "a".repeat(40),
    headCommit: "b".repeat(40),
    origin: "interview",
    originRef: id,
    departments: ["vertrieb"],
    createdBy: s.owner.userId,
  });
  await s.server.db
    .update(interviewSessions)
    .set({ proposalNumber: 1 })
    .where(eq(interviewSessions.interviewId, id));
  let result = await s.get(`/api/v1/interviews/${id}/participation`);
  expect(result.json().proposal).toEqual({
    number: 1,
    status: "open",
    changesRequested: false,
    canRead: true,
  });
  expect(result.body).not.toMatch(/private proposal title|private retained|provider/);
  await s.server.db
    .update(interviewSessions)
    .set({ proposalAccessRevokedAt: new Date() })
    .where(eq(interviewSessions.interviewId, id));
  result = await s.get(`/api/v1/interviews/${id}/participation`);
  expect(result.json().proposal.canRead).toBe(false);
  await s.server.db.update(proposals).set({ status: "merged" }).where(eq(proposals.number, 1));
  expect((await s.get(`/api/v1/interviews/${id}/participation`)).json().proposal).toEqual({
    number: 1,
    status: "merged",
    changesRequested: false,
    canRead: false,
  });
  await s.server.db
    .update(proposals)
    .set({ originRef: randomUUID() })
    .where(eq(proposals.number, 1));
  expect((await s.get(`/api/v1/interviews/${id}/participation`)).json().proposal).toBeNull();
});

test("logout during the awaited department-name lookup suppresses even own metadata", async () => {
  const s = await setup();
  const original = s.server.app.models.getCompiled.bind(s.server.app.models);
  const spy = vi
    .spyOn(s.server.app.models, "getCompiled")
    .mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      await endUserSessions(s.server.db, s.owner.userId);
      return result;
    });
  try {
    const response = await s.get("/api/v1/interviews");
    expect(response.statusCode, response.body).toBe(401);
    expect(response.body).not.toContain("Vertrieb");
  } finally {
    spy.mockRestore();
  }
});

test("Expert role withdrawal during the name lookup withholds the complete invitation roster", async () => {
  const s = await setup();
  const original = s.server.app.models.getCompiled.bind(s.server.app.models);
  const spy = vi
    .spyOn(s.server.app.models, "getCompiled")
    .mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      await s.server.db.delete(roleAssignments).where(eq(roleAssignments.userId, s.expert.userId));
      return result;
    });
  try {
    const response = await s.get("/api/v1/interview-invitations", s.expert.cookie);
    expect(response.statusCode, response.body).toBe(403);
    expect(response.body).not.toContain("Vertrieb");
  } finally {
    spy.mockRestore();
  }
});

test("cancellation during the name lookup returns the latest durable status and expiry", async () => {
  const s = await setup();
  const original = s.server.app.models.getCompiled.bind(s.server.app.models);
  const latest = new Date();
  await s.server.db
    .update(interviews)
    .set({ status: "active", expiresAt: new Date(latest.getTime() + 86_400_000) })
    .where(eq(interviews.id, s.id));
  const spy = vi
    .spyOn(s.server.app.models, "getCompiled")
    .mockImplementationOnce(async (...args) => {
      const result = await original(...args);
      await s.server.db
        .update(interviews)
        .set({ status: "cancelled", updatedAt: latest, expiresAt: latest })
        .where(eq(interviews.id, s.id));
      return result;
    });
  try {
    const response = await s.get(`/api/v1/interviews/${s.id}/participation`);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json()).toMatchObject({
      status: "cancelled",
      updatedAt: latest.toISOString(),
      expiresAt: latest.toISOString(),
    });
  } finally {
    spy.mockRestore();
  }
});

test.each(["invited", "active"] as const)(
  "deadline crossed during name lookup returns canonical terminal metadata (%s)",
  async (status) => {
    let at = new Date();
    const start = at;
    const deadline = new Date(start.getTime() + 30_000);
    const s = await setup(() => at);
    await s.server.db
      .update(interviews)
      .set({
        status,
        createdAt: new Date(start.getTime() - 14 * 86_400_000 + 30_000),
        expiresAt: deadline,
      })
      .where(eq(interviews.id, s.id));
    if (status === "invited")
      await s.server.db.delete(interviewSessions).where(eq(interviewSessions.interviewId, s.id));
    else
      await s.server.db
        .update(interviewSessions)
        .set({
          firstStartedAt: new Date(start.getTime() - 8 * 86_400_000),
          lastParticipantActivityAt: new Date(start.getTime() - 7 * 86_400_000 + 30_000),
          deadlineKind: "idle",
        })
        .where(eq(interviewSessions.interviewId, s.id));
    const original = s.server.app.models.getCompiled.bind(s.server.app.models);
    const spy = vi
      .spyOn(s.server.app.models, "getCompiled")
      .mockImplementationOnce(async (...args) => {
        const result = await original(...args);
        at = deadline;
        return result;
      });
    try {
      const response = await s.get(`/api/v1/interviews/${s.id}/participation`);
      expect(response.statusCode, response.body).toBe(200);
      expect(response.json().status).toBe(status === "invited" ? "expired" : "abandoned");
      const [stored] = await s.server.db
        .select({ status: interviews.status })
        .from(interviews)
        .where(eq(interviews.id, s.id));
      expect(stored?.status).toBe(status === "invited" ? "expired" : "abandoned");
    } finally {
      spy.mockRestore();
    }
  },
);
