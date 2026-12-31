import { randomUUID } from "node:crypto";
import {
  ProposalComment,
  ProposalDetail,
  ProposalReview,
  ProposalsResponse,
  REPEAT_HEADER,
  ROUTES,
} from "@c4visual/api-contract";
import { eq } from "drizzle-orm";
import { afterEach, expect, test, vi } from "vitest";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { createApiToken } from "../src/auth/api-tokens.ts";
import {
  authorizeChange,
  type Principal,
  principalFromAuth,
  TOKEN_SCOPES,
  TRANSPORTS,
} from "../src/auth/permissions.ts";
import { endUserSessions } from "../src/auth/sessions.ts";
import {
  auditEvents,
  interviewSessions,
  interviews,
  proposalComments,
  proposals,
  sessions,
} from "../src/db/schema.ts";
import { judgePush } from "../src/git/push-policy.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import { useSeededRepository, writeCommit } from "./git-seed.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { filesBody, UPLOAD_TIMEOUT } from "./model-fixtures.ts";

vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
afterEach(() => vi.restoreAllMocks());
const startServer = useTestServer({ warm: true, compiles: true });
const FILE = "departments/vertrieb/department.c4v";
const base = {
  "c4visual.json": '{"dslVersion":"0"}',
  [FILE]: 'department vertrieb "Vertrieb" {}',
  "departments/einkauf/department.c4v": 'department einkauf "Private other department" {}',
};
const seeded = useSeededRepository([
  { ref: "main", parent: null, files: base },
  ...[1, 2, 3, 4].map((n) => ({
    ref: `proposal/${n}`,
    parent: 0,
    files: { [FILE]: `department vertrieb "Interview ${n}" {}` },
  })),
]);
const route = (id: string, suffix = "") => `/api/v1/interviews/${id}/proposal${suffix}`;
async function setup() {
  let now = new Date();
  const copy = seeded();
  const { repoPath, workspace } = await copy.copy();
  const server = await startServer({ config: { repoPath }, deps: { workspace, now: () => now } });
  const owner = await sessionFor(server, []);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const other = await sessionFor(server, []);
  async function bind(
    number: number,
    user = owner,
    status: "submitted" | "submitting" = "submitted",
    origin: "interview" | "git" = "interview",
  ) {
    const id = randomUUID();
    await server.db.insert(interviews).values({
      id,
      userId: user.userId,
      department: "vertrieb",
      status,
      createdAt: now,
      updatedAt: now,
      expiresAt: new Date(now.getTime() - 86400000),
    });
    await server.db.insert(interviewSessions).values({
      interviewId: id,
      firstStartedAt: now,
      lastParticipantActivityAt: now,
      deadlineKind: "idle",
      noticeVersion: "8",
      noticeAcceptedAt: now,
      proposalNumber: number,
      content: {
        ...emptySessionContent(),
        providerHistory: [{ secret: "provider-only content" }],
      },
    });
    await insertProposal(server.db, {
      number,
      title: `Proposal ${number}`,
      targetRef: "main",
      ref: `proposal/${number}`,
      baseCommit: copy.commits[0] as string,
      headCommit: copy.commits[number] as string,
      origin,
      originRef: id,
      departments: ["vertrieb"],
      createdBy: user.userId,
    });
    await insertEvent(server.db, {
      number,
      type: "created",
      actor: user.userId,
      data: { commit: copy.commits[number] },
    });
    return id;
  }
  const id = await bind(1);
  const get = (url: string, cookie = owner.cookie, headers: Record<string, string> = {}) =>
    server.app.inject({ method: "GET", url, headers: { cookie, ...headers } });
  const post = (url: string, payload?: Record<string, unknown>, cookie = owner.cookie) =>
    server.app.inject({
      method: "POST",
      url,
      headers: { cookie },
      ...(payload === undefined ? {} : { payload }),
    });
  return {
    server,
    workspace,
    owner,
    other,
    expert,
    id,
    bind,
    get,
    post,
    setNow: (value: Date) => {
      now = value;
    },
  };
}

test("a comment told again by the memory of saves, and the question how it ended, stay out of every cache (#1002)", async () => {
  const f = await setup();
  const id = await f.bind(2, f.expert);
  const key = randomUUID();
  const send = () =>
    f.server.app.inject({
      method: "POST",
      url: route(id, "/comments"),
      headers: { cookie: f.expert.cookie, [REPEAT_HEADER]: key },
      payload: { body: "Test comment" },
    });
  const [first, again] = [await send(), await send()];
  const asked = await f.get(`/api/v1/requests/${key}`, f.expert.cookie);
  expect([first, again, asked].map((one) => one.statusCode)).toEqual([201, 201, 200]);
  expect(again.json()).toEqual(first.json());
  expect(asked.json().body).toEqual(first.json());
  for (const one of [first, again, asked]) expect(one.headers["cache-control"]).toBe("no-store");
});

test("role-less invitee reads only the canonical submitted open proposal, with no workspace grant or AI requirement", async () => {
  const f = await setup();
  const foreign = await f.bind(2, f.other);
  const detail = await f.get(route(f.id));
  expect(detail.statusCode, detail.body).toBe(200);
  expect(ProposalDetail.parse(detail.json()).number).toBe(1);
  expect(detail.headers["cache-control"]).toBe("no-store");
  expect(detail.body).not.toContain("provider-only content");
  expect((await f.get(route(foreign))).statusCode).toBe(403);
  const list = await f.get(ROUTES.myInterviewProposals.path);
  expect(ProposalsResponse.parse(list.json()).proposals.map((p) => p.number)).toEqual([1]);
  expect(await invitationGrantSource(f.server.db)(f.owner.userId)).toEqual([]);
  const principal = principalFromAuth(
    { userId: f.owner.userId, role: null, departments: [], scopes: TOKEN_SCOPES },
    "interview",
  );
  for (const action of ["read", "propose", "commit", "merge"] as const)
    expect(
      authorizeChange(principal, { action, target: "main", paths: [], transport: "interview" })
        .allowed,
    ).toBe(false);
  for (const url of [
    ROUTES.model.path.replace(":ref", "main"),
    ROUTES.workspace.path.replace(":ref", "main"),
    "/api/v1/refs",
    "/api/v1/proposals",
    "/api/v1/proposals/1",
    "/api/v1/session",
  ])
    expect((await f.get(url)).statusCode, url).toBe(403);
});

test("canonical owner/number/origin/creator/status are independent checks, never authority from a marker", async () => {
  const f = await setup();
  await f.bind(2, f.owner, "submitted", "git");
  const forged = await f.get(ROUTES.myInterviewProposals.path);
  expect(ProposalsResponse.parse(forged.json()).proposals.map((p) => p.number)).toEqual([1]);
  for (const values of [
    { origin: "git" as const },
    { originRef: randomUUID() },
    { createdBy: f.other.userId },
    { targetRef: "scenario/other" },
  ]) {
    const [original] = await f.server.db.select().from(proposals).where(eq(proposals.number, 1));
    if (!original) throw Error("Missing fixture");
    await f.server.db.update(proposals).set(values).where(eq(proposals.number, 1));
    expect((await f.get(route(f.id))).statusCode).toBe(403);
    await f.server.db.update(proposals).set(original).where(eq(proposals.number, 1));
  }
  await f.server.db
    .update(interviewSessions)
    .set({ proposalNumber: 2 })
    .where(eq(interviewSessions.interviewId, f.id));
  expect((await f.get(route(f.id))).statusCode).toBe(403);
  await f.server.db
    .update(interviewSessions)
    .set({ proposalNumber: 1 })
    .where(eq(interviewSessions.interviewId, f.id));
  for (const status of [
    "invited",
    "active",
    "paused",
    "confirmed",
    "submitting",
    "cancelled",
    "expired",
    "abandoned",
  ] as const) {
    await f.server.db.update(interviews).set({ status }).where(eq(interviews.id, f.id));
    expect((await f.get(route(f.id))).statusCode, status).toBe(403);
    expect(
      (await f.post(route(f.id, "/comments"), { body: "No completed association" })).statusCode,
      status,
    ).toBe(403);
  }
});

test("SQL canonical filtering precedes page limits and does not expose unrelated later-numbered proposals", async () => {
  const f = await setup();
  await f.bind(2, f.other);
  await f.bind(3, f.owner);
  const first = ProposalsResponse.parse(
    (await f.get(`${ROUTES.myInterviewProposals.path}?limit=1`)).json(),
  );
  expect(first.proposals.map((p) => p.number)).toEqual([3]);
  expect(first.nextCursor).toBe("3");
  // The counts follow the same canonical filter as the page: the owner's #1 and #3 only,
  // never #2 of the other participant, on every page alike.
  const ownTotals = { open: 2, merged: 0, declined: 0, withdrawn: 0 };
  expect(first.totals).toEqual(ownTotals);
  const second = ProposalsResponse.parse(
    (await f.get(`${ROUTES.myInterviewProposals.path}?limit=1&cursor=${first.nextCursor}`)).json(),
  );
  expect(second.proposals.map((p) => p.number)).toEqual([1]);
  expect(second.nextCursor).toBeNull();
  expect(second.totals).toEqual(ownTotals);
});

test("the real author reply clears Rückfrage; it cannot ask one, append files, merge, withdraw or revive chat", async () => {
  const f = await setup();
  const question = await f.post(
    "/api/v1/proposals/1/comments",
    { body: "Please clarify", requestsChanges: true },
    f.expert.cookie,
  );
  expect(question.statusCode, question.body).toBe(201);
  const response = await f.post(route(f.id, "/comments"), { body: "Here is the clarification." });
  expect(response.statusCode, response.body).toBe(201);
  expect(ProposalComment.parse(response.json()).author.id).toBe(f.owner.userId);
  const [proposal] = await f.server.db.select().from(proposals).where(eq(proposals.number, 1));
  expect(proposal?.reviewState).toBeNull();
  expect(
    (await f.post(route(f.id, "/comments"), { body: "A request", requestsChanges: true }))
      .statusCode,
  ).toBe(400);
  for (const url of [
    "/api/v1/proposals/1/commits",
    "/api/v1/proposals/1/merge",
    "/api/v1/proposals/1/withdraw",
    `/api/v1/interviews/${f.id}/resume`,
  ])
    expect((await f.post(url, {})).statusCode, url).toBe(403);
  const unrelatedKeyUser = await sessionFor(f.server, [
    { role: "keyuser", department: "vertrieb" },
  ]);
  expect(
    (
      await f.post(
        "/api/v1/proposals/1/commits",
        {
          source: "changes",
          expectedHead: proposal?.headCommit,
          changes: {
            upsert: [{ path: FILE, content: 'department vertrieb "Unrelated" {}' }],
            delete: [],
          },
          origin: "form",
        },
        unrelatedKeyUser.cookie,
      )
    ).statusCode,
  ).toBe(403);
  if (!proposal) throw Error("Missing original proposal");
  const separate = await f.post(
    ROUTES.createProposal.path,
    {
      source: "operations",
      title: "Separate departmental form",
      target: "main",
      base: proposal.baseCommit,
      operations: [
        {
          op: "addRole",
          department: "org:vertrieb",
          id: "separate_role",
          name: "Separate form role",
        },
      ],
    },
    unrelatedKeyUser.cookie,
  );
  expect(separate.statusCode, separate.body).toBe(201);
  expect(separate.json()).toMatchObject({
    origin: "form",
    createdBy: { id: unrelatedKeyUser.userId },
  });
  expect(separate.json().number).not.toBe(1);
  expect(
    (await f.server.db.select().from(proposals).where(eq(proposals.number, 1)))[0]?.headCommit,
  ).toBe(proposal.headCommit);
});

test("a self-started KeyUser creator comments but adds no commits; an Expert amends the files", async () => {
  // ADR-0017: after submit the participant reads and comments only, also as a KeyUser of the
  // department; authorship of the interview proposal grants no append right on any channel.
  const f = await setup();
  const keyuser = await sessionFor(f.server, [{ role: "keyuser", department: "vertrieb" }]);
  await f.bind(2, keyuser);
  const [row] = await f.server.db.select().from(proposals).where(eq(proposals.number, 2));
  const head = row?.headCommit as string;
  const changes = (name: string) => ({
    upsert: [{ path: FILE, content: `department vertrieb "${name}" {}` }],
    delete: [],
  });
  const refused = [
    await f.post(
      "/api/v1/proposals/2/commits",
      { source: "changes", expectedHead: head, changes: changes("After submit"), origin: "form" },
      keyuser.cookie,
    ),
    await f.post(
      "/api/v1/proposals/2/commits",
      {
        source: "operations",
        expectedHead: head,
        operations: [
          { op: "addRole", department: "org:vertrieb", id: "late_role", name: "Late role" },
        ],
      },
      keyuser.cookie,
    ),
    await f.post(
      `/api/v1/refs/${encodeURIComponent("proposal/2")}/uploads`,
      filesBody({ [FILE]: 'department vertrieb "Uploaded after submit" {}' }),
      keyuser.cookie,
    ),
    await f.post(
      "/api/v1/proposals/2/refresh",
      { expectedHead: head, expectedTargetHead: row?.baseCommit },
      keyuser.cookie,
    ),
  ];
  for (const response of refused) {
    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden", details: { reason: "role" } });
  }
  expect(await f.server.app.models.readFile("proposal/2", FILE)).toBe(
    'department vertrieb "Interview 2" {}',
  );
  const comment = await f.post(
    "/api/v1/proposals/2/comments",
    { body: "Still reads and comments" },
    keyuser.cookie,
  );
  expect(comment.statusCode, comment.body).toBe(201);
  const amended = await f.post(
    "/api/v1/proposals/2/commits",
    { source: "changes", expectedHead: head, changes: changes("Amended"), origin: "editor" },
    f.expert.cookie,
  );
  expect(amended.statusCode, amended.body).toBe(200);
  expect(await f.server.app.models.readFile("proposal/2", FILE)).toBe(
    'department vertrieb "Amended" {}',
  );
});

test("a push to the interview proposal of a self-started KeyUser is refused by the push rules; an Expert's is accepted", async () => {
  // Git takes tokens of experts and admins only (ADR-0024, test/git-push.test.ts), so this pins
  // the push rules on their own, as test/maintained-by-scope.test.ts does: the stored
  // proposal's origin reaches `isAuthorOrReviewer`, and the same KeyUser's push to their own
  // proposal of another origin is accepted.
  const f = await setup();
  const keyuser = await sessionFor(f.server, [{ role: "keyuser", department: "vertrieb" }]);
  await f.bind(2, keyuser);
  await f.bind(3, keyuser, "submitted", "git");
  const judge = async (number: number, principal: Principal) => {
    const [row] = await f.server.db.select().from(proposals).where(eq(proposals.number, number));
    const head = row?.headCommit as string;
    // On the proposal's head, its department's file alone, on no ref (a push's objects before
    // its ref update).
    const pushed = await writeCommit(f.server.repoPath, {
      ref: null,
      parent: head,
      files: { [FILE]: 'department vertrieb "Pushed" {}' },
      author: { name: "Key User", email: "key@example.invalid" },
      message: "Vertrieb",
    });
    const update = { ref: `refs/heads/proposal/${number}`, old: head, new: pushed };
    return {
      update,
      verdict: await judgePush([update], {
        reader: f.workspace,
        principal,
        limits: { maxBytes: 1_000_000, maxFiles: 100 },
        compileOverlay: (base, changes) => f.server.app.models.compileOverlay(base, changes),
        proposals: f.server.app.proposals,
      }),
    };
  };
  const overGit = principalFromAuth(
    { userId: keyuser.userId, role: "keyuser", departments: ["vertrieb"] },
    "git",
  );
  // Each refusal has its own rule, whose text names who may push to the proposal; `role`
  // speaks of main and scenarios.
  const interview = await judge(2, overGit);
  expect(interview.verdict).toEqual({
    accepted: false,
    refusals: [{ ref: interview.update.ref, rule: "interview-proposal-role", number: 2 }],
  });
  expect((await judge(3, overGit)).verdict).toMatchObject({
    accepted: true,
    updates: [{ kind: "proposal", branch: "proposal/3", paths: [FILE] }],
  });
  // Another KeyUser of the department, neither its author nor a reviewer.
  const colleague = await sessionFor(f.server, [{ role: "keyuser", department: "vertrieb" }]);
  const foreign = await judge(
    3,
    principalFromAuth(
      { userId: colleague.userId, role: "keyuser", departments: ["vertrieb"] },
      "git",
    ),
  );
  expect(foreign.verdict).toEqual({
    accepted: false,
    refusals: [{ ref: foreign.update.ref, rule: "proposal-role", number: 3 }],
  });
  const expert = principalFromAuth(
    { userId: f.expert.userId, role: "expert", departments: [] },
    "git",
  );
  expect((await judge(2, expert)).verdict).toMatchObject({
    accepted: true,
    updates: [{ kind: "proposal", branch: "proposal/2", paths: [FILE] }],
  });
});

test("nobody withdraws an interview proposal, also its KeyUser or Expert creator on any transport; an Expert declines it", async () => {
  // ADR-0017: after submit the participant reads and comments only, and withdrawing ends the
  // review the submit started (a change of state, not a comment), so only reviewers close an
  // interview proposal, by declining it with a reason. An ordinary proposal's author still
  // withdraws it.
  const f = await setup();
  const keyuser = await sessionFor(f.server, [{ role: "keyuser", department: "vertrieb" }]);
  await f.bind(2, keyuser);
  await f.bind(3, keyuser, "submitted", "git");
  await f.bind(4, f.expert);
  const token = await createApiToken(f.server.db, {
    userId: keyuser.userId,
    name: "fictional test",
    scopes: ["read", "propose"],
    expiresInDays: 1,
  });
  const expertToken = await createApiToken(f.server.db, {
    userId: f.expert.userId,
    name: "fictional test",
    scopes: ["read", "propose", "commit"],
    expiresInDays: 1,
  });
  const withdraw = (number: number, headers: Record<string, string>) =>
    f.server.app.inject({ method: "POST", url: `/api/v1/proposals/${number}/withdraw`, headers });
  const refused = [
    await withdraw(2, { cookie: keyuser.cookie }),
    await withdraw(2, { authorization: `Bearer ${token.token}` }),
    await withdraw(4, { cookie: f.expert.cookie }),
    await withdraw(4, { authorization: `Bearer ${expertToken.token}` }),
  ];
  for (const response of refused) {
    expect(response.statusCode, response.body).toBe(403);
    expect(response.json()).toMatchObject({ code: "forbidden", details: { reason: "role" } });
  }
  // The service refuses it for whatever transport a caller came by, with every scope.
  for (const transport of TRANSPORTS) {
    for (const [number, creator] of [
      [2, { userId: keyuser.userId, role: "keyuser" as const, departments: ["vertrieb"] }],
      [4, { userId: f.expert.userId, role: "expert" as const, departments: [] }],
    ] as const) {
      await expect(
        f.server.app.proposals.withdraw({
          principal: principalFromAuth(creator, transport),
          transport,
          number,
        }),
        `${transport} #${number}`,
      ).rejects.toMatchObject({ code: "forbidden", details: { reason: "role" } });
    }
  }
  const status = async (number: number) =>
    (await f.server.db.select().from(proposals).where(eq(proposals.number, number)))[0]?.status;
  expect(await status(2)).toBe("open");
  expect(await status(4)).toBe("open");
  expect(await f.server.app.models.readFile("proposal/2", FILE)).toBe(
    'department vertrieb "Interview 2" {}',
  );
  const declined = await f.post(
    "/api/v1/proposals/2/decline",
    { reason: "Asked to close it in a comment" },
    f.expert.cookie,
  );
  expect(declined.statusCode, declined.body).toBe(200);
  expect(await status(2)).toBe("declined");
  const ordinary = await withdraw(3, { cookie: keyuser.cookie });
  expect(ordinary.statusCode, ordinary.body).toBe(200);
  expect(await status(3)).toBe("withdrawn");
});

test.each(["merged", "declined", "withdrawn"] as const)(
  "%s ends scoped reads/replies while independent ordinary role reads remain",
  async (status) => {
    const f = await setup();
    await f.server.db.update(proposals).set({ status }).where(eq(proposals.number, 1));
    expect((await f.get(route(f.id))).statusCode).toBe(403);
    expect((await f.post(route(f.id, "/comments"), { body: "Too late" })).statusCode).toBe(403);
    expect(
      ProposalsResponse.parse((await f.get(ROUTES.myInterviewProposals.path)).json()).proposals,
    ).toEqual([]);
    expect((await f.get("/api/v1/proposals/1", f.expert.cookie)).statusCode).toBe(200);
  },
);

test("separate owner/Expert revocation is idempotent, audited without content, and preserves receipt/content/status", async () => {
  const f = await setup();
  const [before] = await f.server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, f.id));
  const url = `/api/v1/interviews/${f.id}/proposal-access/revoke`;
  expect((await f.post(url, undefined, f.other.cookie)).statusCode).toBe(404);
  const first = await f.post(url);
  expect(first.statusCode, first.body).toBe(200);
  expect((await f.post(url, undefined, f.expert.cookie)).json()).toEqual(first.json());
  const [after] = await f.server.db
    .select()
    .from(interviewSessions)
    .where(eq(interviewSessions.interviewId, f.id));
  expect(after?.content).toEqual(before?.content);
  expect(after?.proposalNumber).toBe(1);
  expect(
    (await f.server.db.select().from(interviews).where(eq(interviews.id, f.id)))[0]?.status,
  ).toBe("submitted");
  const events = await f.server.db
    .select()
    .from(auditEvents)
    .where(eq(auditEvents.type, "interview-proposal-revoke"));
  expect(events).toHaveLength(1);
  expect(events[0]?.details).toEqual({
    interviewId: f.id,
    ownerId: f.owner.userId,
    department: "vertrieb",
  });
  expect((await f.get(route(f.id))).statusCode).toBe(403);
});

test("API tokens never reach the capability, and an invalid bearer header never falls back to a valid cookie", async () => {
  const f = await setup();
  const token = await createApiToken(f.server.db, {
    userId: f.expert.userId,
    name: "fictional test",
    scopes: ["read", "propose", "commit"],
    expiresInDays: 1,
  });
  const source = vi.spyOn(f.server.app.proposals, "requireReadable");
  for (const url of [route(f.id), route(f.id, "/comments"), ROUTES.myInterviewProposals.path]) {
    const response = await f.get(url, f.owner.cookie, { authorization: `Bearer ${token.token}` });
    expect(response.statusCode, response.body).toBe(403);
    expect(response.json().code).toBe("session_required");
  }
  expect(source).not.toHaveBeenCalled();
  const invalid = await f.get(route(f.id), f.owner.cookie, { authorization: "Bearer invalid" });
  expect(invalid.statusCode).toBe(401);
  expect(invalid.headers["www-authenticate"]).toContain("invalid_token");
});

test("pending close intent denies access even before Git and final status complete", async () => {
  const f = await setup();
  await insertEvent(f.server.db, {
    number: 1,
    type: "close_intent",
    actor: f.expert.userId,
    data: { status: "merged" },
  });
  expect((await f.get(route(f.id))).statusCode).toBe(403);
  expect((await f.post(route(f.id, "/comments"), { body: "Too late" })).statusCode).toBe(403);
  expect(
    (
      await f.server.db
        .select()
        .from(interviewSessions)
        .where(eq(interviewSessions.interviewId, f.id))
    )[0]?.proposalNumber,
  ).toBe(1);
});

test.each(["revocation", "close-intent", "logout", "expiry"] as const)(
  "%s while comment prechecks wait is refused at the actual write boundary",
  async (kind) => {
    const f = await setup();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const original = f.server.app.proposals.requireReadable.bind(f.server.app.proposals);
    const hook = vi
      .spyOn(f.server.app.proposals, "requireReadable")
      .mockImplementationOnce(async (...args) => {
        const row = await original(...args);
        entered();
        await gate;
        return row;
      });
    const pending = f
      .post(route(f.id, "/comments"), { body: "Must not be written" })
      .then((response) => response);
    await waiting;
    if (kind === "revocation")
      await f.server.db
        .update(interviewSessions)
        .set({ proposalAccessRevokedAt: new Date() })
        .where(eq(interviewSessions.interviewId, f.id));
    else if (kind === "close-intent")
      await insertEvent(f.server.db, {
        number: 1,
        type: "close_intent",
        actor: f.expert.userId,
        data: { status: "declined" },
      });
    else if (kind === "logout") await endUserSessions(f.server.db, f.owner.userId);
    else
      await f.server.db
        .update(sessions)
        .set({ expiresAt: new Date(0) })
        .where(eq(sessions.userId, f.owner.userId));
    release();
    const response = await pending;
    hook.mockRestore();
    expect(response.statusCode, response.body).toBe(403);
    expect(await f.server.db.select().from(proposalComments)).toEqual([]);
  },
);

test("revocation after awaited review heads refuses a matching cached ETag and discloses no review", async () => {
  const f = await setup();
  const first = await f.get(route(f.id, "/review"));
  expect(first.statusCode, first.body).toBe(200);
  ProposalReview.parse(first.json());
  expect(first.headers["cache-control"]).toBe("no-store");
  const etag = String(first.headers.etag);
  const cached = await f.get(route(f.id, "/review"), f.owner.cookie, { "if-none-match": etag });
  expect(cached.statusCode).toBe(304);
  expect(cached.headers["cache-control"]).toBe("no-store");
  const original = f.server.app.proposals.reviewHeads.bind(f.server.app.proposals);
  vi.spyOn(f.server.app.proposals, "reviewHeads").mockImplementationOnce(async (...args) => {
    const heads = await original(...args);
    await f.server.db
      .update(interviewSessions)
      .set({ proposalAccessRevokedAt: new Date() })
      .where(eq(interviewSessions.interviewId, f.id));
    return heads;
  });
  const response = await f.get(route(f.id, "/review"), f.owner.cookie, { "if-none-match": etag });
  expect(response.statusCode, response.body).toBe(403);
  expect(response.body).not.toContain("addedElements");
});

test("logout during final detail assembly withholds contents and the next request is unauthenticated", async () => {
  const f = await setup();
  const original = f.server.app.proposals.requireReadable.bind(f.server.app.proposals);
  vi.spyOn(f.server.app.proposals, "requireReadable").mockImplementationOnce(async (...args) => {
    const record = await original(...args);
    await endUserSessions(f.server.db, f.owner.userId);
    return record;
  });
  const late = await f.get(route(f.id));
  expect(late.statusCode, late.body).toBe(403);
  expect(late.body).not.toContain("Proposal 1");
  expect((await f.get(route(f.id))).statusCode).toBe(401);
});

test.each(["detail", "list", "empty-list"] as const)(
  "a real delayed %s SQL result crossing login expiry cannot disclose with a pre-await clock",
  async (kind) => {
    const f = await setup();
    const deadline = new Date(Date.now() + 30000);
    await f.server.db
      .update(sessions)
      .set({ expiresAt: deadline })
      .where(eq(sessions.userId, f.owner.userId));
    if (kind === "empty-list")
      await f.server.db
        .update(interviewSessions)
        .set({ proposalAccessRevokedAt: new Date() })
        .where(eq(interviewSessions.interviewId, f.id));
    let matches = 0;
    const actual = f.server.client.query.bind(f.server.client);
    const hook = vi
      .spyOn(f.server.client, "query")
      .mockImplementation(async (text, params, options) => {
        const result = await actual(text, params, options);
        const isCapability =
          text.includes("proposal_access_revoked_at") && text.includes("not exists (select 1");
        const isLogin = text.startsWith('select "token_hash"') && text.includes(' from "sessions"');
        if (
          (kind === "empty-list" ? isLogin : isCapability) &&
          ++matches === (kind === "detail" ? 3 : 2)
        )
          f.setNow(deadline);
        return result;
      });
    const response = await f.get(
      kind === "detail" ? route(f.id) : ROUTES.myInterviewProposals.path,
    );
    hook.mockRestore();
    expect(matches).toBe(kind === "detail" ? 3 : 2);
    expect(response.statusCode, response.body).toBe(403);
  },
);

test("revocation while the real merge compile is awaited withholds the final review payload", async () => {
  const f = await setup();
  const actual = f.server.app.models.compileTree.bind(f.server.app.models);
  const hook = vi
    .spyOn(f.server.app.models, "compileTree")
    .mockImplementationOnce(async (...args) => {
      const compiled = await actual(...args);
      await f.server.db
        .update(interviewSessions)
        .set({ proposalAccessRevokedAt: new Date() })
        .where(eq(interviewSessions.interviewId, f.id));
      return compiled;
    });
  const response = await f.get(route(f.id, "/review"));
  expect(hook).toHaveBeenCalledTimes(1);
  expect(response.statusCode, response.body).toBe(403);
  expect(response.body).not.toContain("addedElements");
});

test("expiry during the actual final close-intent SQL await refuses insertion, not only response disclosure", async () => {
  const f = await setup();
  const deadline = new Date(Date.now() + 30000);
  await f.server.db
    .update(sessions)
    .set({ expiresAt: deadline })
    .where(eq(sessions.userId, f.owner.userId));
  const actualTransaction = f.server.client.transaction.bind(f.server.client);
  let crossed = false;
  const hook = vi.spyOn(f.server.client, "transaction");
  hook.mockImplementation((async (callback: Parameters<typeof actualTransaction>[0]) =>
    actualTransaction(async (tx) => {
      const actualQuery = tx.query.bind(tx);
      const queryHook = vi.spyOn(tx, "query");
      queryHook.mockImplementation((async (...args: Parameters<typeof actualQuery>) => {
        const result = await actualQuery(...args);
        if (
          args[0].startsWith('select "id" from "proposal_events"') &&
          args[1]?.includes("close_intent")
        ) {
          crossed = true;
          f.setNow(deadline);
        }
        return result;
      }) as typeof actualQuery);
      try {
        return await callback(tx);
      } finally {
        queryHook.mockRestore();
      }
    })) as typeof actualTransaction);
  const response = await f.post(route(f.id, "/comments"), {
    body: "Must not survive the expired login",
  });
  hook.mockRestore();
  expect(crossed).toBe(true);
  expect(response.statusCode, response.body).toBe(403);
  expect(await f.server.db.select().from(proposalComments)).toEqual([]);
});
