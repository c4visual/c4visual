import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { InterviewWriter, ProposalTitle } from "@c4visual/api-contract";
import type { InterviewOperation, ProcessDescription } from "@c4visual/model";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { reserveBudgetCall } from "../src/ai/budget.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import type { InterviewDraftActor } from "../src/ai/interview-drafts.ts";
import {
  readInterviewProposalEvidence,
  readInterviewProposalListEvidence,
} from "../src/ai/interview-proposal-evidence.ts";
import { interviewProposalSummaries } from "../src/ai/interview-proposal-summaries.ts";
import { InterviewSubmissionRecovery } from "../src/ai/interview-submission-recovery.ts";
import { InterviewSubmissionService } from "../src/ai/interview-submit.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { loadAuthContext } from "../src/auth/grants.ts";
import { authorizeChange, principalFromAuth } from "../src/auth/permissions.ts";
import { hashToken, resolveSession } from "../src/auth/sessions.ts";
import {
  aiBudgetCalls,
  aiInterviewUsage,
  aiMonthlyUsage,
  aiSettings,
  auditEvents,
  interviewProposalEvidence,
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  sessions as loginSessions,
  proposalEvents,
  proposalOperations,
  proposals,
  roleAssignments,
  users,
} from "../src/db/schema.ts";
import { CompilePool } from "../src/model/compile-pool.ts";
import { type RepositoryCopy, useSeededRepository, writeCommit } from "./git-seed.ts";
import {
  eventually,
  restoreTables,
  sessionFor,
  snapshotTables,
  type TestServer,
  useInflight,
  useTestServer,
} from "./helpers.ts";
import { draftThroughAgent } from "./interview-agent-draft.ts";

const DSL = "departments/sales/sales.c4v";
const BASE = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/data.c4v": 'transactionData order "Order" {}',
  [DSL]: 'department sales "Sales" { role clerk "Clerk" {} }',
};
// Repeated reads of objects come from memory (git-seed.ts): about a third of the git
// processes of a test, seconds of a loaded CI machine. So do the reads of objects another
// copy ran, and every ref listing: about 10 git processes of a submit test were 30.
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
  followRefs: true,
});
const startServer = useTestServer({ warm: true, compiles: true });
const START = new Date("2026-11-09T00:00:00Z");
const role = (id: string): InterviewOperation => ({
  op: "addRole",
  department: "org:sales",
  id,
  name: id,
});
interface Arranged {
  readonly id: string;
  readonly writer: InterviewWriter;
  readonly admin: { readonly cookie: string; readonly userId: string };
  readonly owner: { readonly cookie: string; readonly userId: string };
  /** The owner's login token, for the actor's principal. */
  readonly token: string;
}
async function serve(repo: RepositoryCopy) {
  const clock = { now: START };
  const server = await startServer({
    config: {
      repoPath: repo.repoPath,
      compileWorkers: 1,
      ai: { apiKey: "fictional-no-provider", defaultModel: "claude-installation" },
    },
    deps: {
      workspace: repo.workspace,
      now: () => clock.now,
    },
  });
  return { server, clock };
}
/** An invited owner who began the interview and holds its writer lease. */
async function arrange(server: TestServer): Promise<Arranged> {
  const admin = await sessionFor(server, [{ role: "admin" }]);
  const owner = await sessionFor(server, []);
  await server.db.update(users).set({ lastLoginAt: START }).where(eq(users.id, owner.userId));
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings("claude-installation"), enabled: true } })
    .onConflictDoUpdate({
      target: aiSettings.id,
      set: { settings: { ...defaultAiSettings("claude-installation"), enabled: true } },
    });
  const invitation = await server.app.inject({
    method: "POST",
    url: "/api/v1/interview-invitations",
    headers: { cookie: admin.cookie },
    payload: { userId: owner.userId, department: "org:sales" },
  });
  expect(invitation.statusCode, invitation.body).toBe(201);
  const id = invitation.json().invitation.id as string;
  const begin = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/begin`,
    headers: { cookie: owner.cookie },
    payload: { noticeVersion: "7" },
  });
  expect(begin.statusCode, begin.body).toBe(200);
  const acquire = await server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${id}/writer`,
    headers: { cookie: owner.cookie },
    payload: { takeover: false },
  });
  expect(acquire.statusCode, acquire.body).toBe(200);
  const writer = InterviewWriter.parse(acquire.json().writer);
  const token = server.app.unsignCookie(owner.cookie.slice(owner.cookie.indexOf("=") + 1)).value;
  if (token === null) throw new Error("Missing fictional login token");
  await server.db
    .update(loginSessions)
    .set({ expiresAt: new Date(START.getTime() + 30 * 86400000) })
    .where(eq(loginSessions.userId, owner.userId));
  return { id, writer, admin, owner, token };
}
function setup(
  { server, clock }: Awaited<ReturnType<typeof serve>>,
  repo: RepositoryCopy,
  { id, writer, admin, owner, token }: Arranged,
) {
  const actor: InterviewDraftActor = {
    userId: owner.userId,
    loginSessionHash: hashToken(token),
    principal: async () => {
      const auth = await resolveSession(server.db, token, clock.now);
      return auth === null
        ? null
        : principalFromAuth(
            {
              ...auth,
              grants: await invitationGrantSource(server.db, () => clock.now)(owner.userId),
            },
            "interview",
          );
    },
  };
  const drafts = server.app.interviewDrafts;
  const store = drafts.options.sessions;
  const current = async () => {
    const [row] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    if (!row) throw new Error("Missing session");
    return row;
  };
  const correction = (
    operations: readonly InterviewOperation[],
    revision: number,
    requestId = randomUUID(),
  ) =>
    server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/draft`,
      headers: { cookie: owner.cookie },
      payload: { writer, revision, requestId, operations },
    });
  const preview = () =>
    server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${id}/draft`,
      headers: { cookie: owner.cookie },
    });
  return {
    server,
    repo,
    owner,
    admin,
    id,
    writer,
    actor,
    drafts,
    review: new InterviewSubmissionService({
      ...drafts.options,
      db: server.db,
      proposals: server.app.proposals,
    }),
    store,
    current,
    correction,
    preview,
    time: (date: Date) => {
      clock.now = date;
    },
  };
}

/** A repository and rows that tests start from, arranged once for the file or a describe. */
interface Arrangement {
  readonly repoPath: string;
  readonly rows: string;
  readonly ids: Arranged;
}
/**
 * Runs `steps` once, through the real requests, on a server of its own (on what `from` arranged,
 * else on an invited owner who holds the writer lease) and keeps the repository and the rows they
 * leave. Each test arranged them again before: most of a short test's time.
 */
async function arrangeOnce(steps: () => Promise<void>, from?: Arrangement): Promise<Arrangement> {
  const repo = await seeded().copy({ forFile: true, ...(from ? { from: from.repoPath } : {}) });
  const served = await serve(repo);
  let ids: Arranged;
  if (from) {
    await served.server.app.ready();
    await restoreTables(served.server.client, from.rows);
    ids = from.ids;
  } else ids = await arrange(served.server);
  s = setup(served, repo, ids);
  await steps();
  const rows = await snapshotTables(served.server.client);
  // Closed before the tests (nothing of it runs on beside them), its database back in the pool
  // for the next arrangement and the first test.
  await startServer.recycle();
  return { repoPath: repo.repoPath, rows, ids };
}
/** A copy of `arrangement` for one test: a repository, a database and an app of its own. */
async function restore(arrangement: Arrangement) {
  const repo = await seeded().copy({ from: arrangement.repoPath });
  const served = await serve(repo);
  await served.server.app.ready();
  await restoreTables(served.server.client, arrangement.rows);
  return setup(served, repo, arrangement.ids);
}

let s: ReturnType<typeof setup>;
const track = useInflight();
// Every test starts from one accepted role (a manual correction), or from what its describe
// arranged on top of that (`startFrom`), or a `confirmedTest` from that role's explicit consent.
let accepted: Arrangement, startFrom: Arrangement | undefined;
let confirmed: Arrangement, confirmedRequest: Awaited<ReturnType<typeof consent>>;
/** The names of the `confirmedTest`s (each once in the file). */
const startsConfirmed = new Set<string>();
beforeAll(async () => {
  accepted = await arrangeOnce(async () => {
    const response = await s.correction([role("accepted")], 0);
    expect(response.statusCode, response.body).toBe(200);
  });
});
// A hook of its own: each has its own timeout.
beforeAll(async () => {
  confirmed = await arrangeOnce(async () => {
    confirmedRequest = await consent();
  }, accepted);
});
beforeEach(async ({ task }) => {
  if (!startsConfirmed.has(task.name)) s = await restore(startFrom ?? accepted);
  else if (startFrom) throw new Error("confirmedTest(): its describe starts from its own state");
  else s = await restore(confirmed);
});
/**
 * A test that starts from the accepted role with its explicit consent (`consent()`), arranged
 * once for the file: sixteen tests ran that prepare and confirm first, a third of a short
 * test's time. `fn` gets the consent's submit request.
 */
function confirmedTest(
  name: string,
  fn: (request: Awaited<ReturnType<typeof consent>>) => Promise<void>,
) {
  if (startsConfirmed.has(name)) throw new Error(`confirmedTest(): "${name}" twice`);
  startsConfirmed.add(name);
  test(name, () => fn(confirmedRequest));
}
/**
 * The tests of a describe start from `steps`, arranged once on top of `accepted`: where
 * each of them ran the same steps (a consent, a submit) in a `beforeEach` of its own before.
 */
function startEachFrom(steps: () => Promise<void>) {
  beforeAll(async () => {
    startFrom = await arrangeOnce(steps, accepted);
  });
  afterAll(() => {
    startFrom = undefined;
  });
}
test("review uses a deterministic scoped snapshot, explicit consent and preserves accepted intent on back-to-edit", async () => {
  const before = await s.current();
  const tasks = s.drafts.options.pool.stats.completed;
  const prepared = await s.review.prepare({
    actor: s.actor,
    id: s.id,
    request: { writer: s.writer, revision: before.revision },
  });
  expect(s.drafts.options.pool.stats.completed - tasks).toBe(1);
  expect(prepared.summaries).toEqual(before.content.summaries);
  expect(prepared.confirmedAt).toBeNull();
  const frozen = await s.current();
  expect(frozen.confirmation?.intent.operations).toEqual(before.content.operations);
  expect(frozen.confirmation?.intent).not.toHaveProperty("providerHistory");
  expect(frozen.confirmation?.intent).not.toHaveProperty("transcript");
  const consent = {
    writer: s.writer,
    revision: prepared.revision,
    confirmationId: prepared.id,
    confirmationHash: prepared.confirmationHash,
    accepted: true,
  };
  await expect(
    s.review.confirm({ actor: s.actor, id: s.id, request: { ...consent, accepted: false } }),
  ).rejects.toMatchObject({ code: "bad_request" });
  await expect(
    s.review.confirm({
      actor: s.actor,
      id: s.id,
      request: { ...consent, confirmationHash: "f".repeat(64) },
    }),
  ).rejects.toMatchObject({ code: "conflict" });
  const confirmed = await s.review.confirm({ actor: s.actor, id: s.id, request: consent });
  expect(confirmed.confirmedAt).toBe(START.toISOString());
  expect(
    (await s.server.db.select().from(interviews).where(eq(interviews.id, s.id)))[0]?.status,
  ).toBe("confirmed");
  await s.review.reopen({
    actor: s.actor,
    id: s.id,
    request: { writer: s.writer, revision: prepared.revision },
  });
  const reopened = await s.current();
  expect(reopened.confirmation).toBeNull();
  expect(reopened.content).toEqual(frozen.content);
  await expect(
    s.review.confirm({ actor: s.actor, id: s.id, request: consent }),
  ).rejects.toMatchObject({ code: "conflict" });
});
test("AI-off and missing-key review writer/prepare/consent do not call provider or budget admission", async () => {
  const policy = { ...defaultAiSettings("claude-installation"), enabled: false };
  await s.server.db.update(aiSettings).set({ settings: policy }).where(eq(aiSettings.id, 1));
  // This independent store has no configured key at all, sharing the same durable interview.
  const { InterviewSessionStore } = await import("../src/ai/session-store.ts");
  const review = new InterviewSubmissionService({
    ...s.drafts.options,
    db: s.server.db,
    proposals: s.server.app.proposals,
    sessions: new InterviewSessionStore({
      db: s.server.db,
      keyConfigured: false,
      now: () => START,
    }),
  });
  const acquired = await review.acquireWriter(s.actor, s.id, { takeover: false, writer: s.writer });
  expect(acquired).toMatchObject({ writable: true, writer: s.writer });
  const prepared = await review.prepare({
    actor: s.actor,
    id: s.id,
    request: { writer: s.writer, revision: (await s.current()).revision },
  });
  const confirmed = await review.confirm({
    actor: s.actor,
    id: s.id,
    request: {
      writer: s.writer,
      revision: prepared.revision,
      confirmationId: prepared.id,
      confirmationHash: prepared.confirmationHash,
      accepted: true,
    },
  });
  expect(confirmed.confirmedAt).toBe(START.toISOString());
  await expect(
    s.store.claimTurn(s.id, s.owner.userId, s.writer, {
      requestId: randomUUID(),
      inputHash: "0".repeat(64),
      revision: prepared.revision,
    }),
  ).rejects.toMatchObject({ code: "service_unavailable" });
});

async function consent() {
  const prepared = await s.review.prepare({
    actor: s.actor,
    id: s.id,
    request: { writer: s.writer, revision: (await s.current()).revision },
  });
  await s.review.confirm({
    actor: s.actor,
    id: s.id,
    request: {
      writer: s.writer,
      revision: prepared.revision,
      confirmationId: prepared.id,
      confirmationHash: prepared.confirmationHash,
      accepted: true,
    },
  });
  return {
    writer: s.writer,
    revision: prepared.revision,
    confirmationId: prepared.id,
    confirmationHash: prepared.confirmationHash,
  };
}
confirmedTest(
  "confirmed AI-off submission makes exactly one real attributed proposal commit and a canonical SQL receipt",
  async (request) => {
    const frozen = (await s.current()).confirmation;
    const base = await s.server.app.models.resolve("main");
    await s.server.db
      .update(aiSettings)
      .set({ settings: { ...defaultAiSettings("claude-installation"), enabled: false } })
      .where(eq(aiSettings.id, 1));
    const completedBefore = s.drafts.options.pool.stats.completed;
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    expect(result.state).toBe("submitted");
    if (result.state !== "submitted") throw new Error(JSON.stringify(result));
    expect(s.drafts.options.pool.stats.completed - completedBefore).toBe(1);
    const commit = await s.repo.workspace.readCommit(result.commit);
    expect(commit?.parents).toEqual([base]);
    expect(commit?.author.name).toContain("C4visual AI on behalf of");
    expect(commit?.message).toContain(`C4visual-Interview: ${s.id}`);
    expect(commit?.message).toContain(`C4visual-Interview-Attempt: ${result.attemptId}`);
    expect(await s.server.app.models.resolve("main")).toBe(base);
    expect(await s.server.db.select().from(proposals)).toMatchObject([
      {
        number: result.proposalNumber,
        title: "Interview: Sales",
        origin: "interview",
        originRef: s.id,
        createdBy: s.owner.userId,
        headCommit: result.commit,
      },
    ]);
    expect(await s.server.db.select().from(proposalOperations)).toMatchObject([
      {
        commit: result.commit,
        operations: frozen?.intent.operations,
        summaries: frozen?.intent.summaries,
      },
    ]);
    expect(await s.server.db.select().from(proposalEvents)).toMatchObject([
      { type: "created", actor: s.owner.userId },
    ]);
    expect(
      (await s.server.db.select().from(auditEvents)).filter(
        (event) => event.type === "ref-update" && event.origin === "interview",
      ),
    ).toHaveLength(1);
    expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
      { id: result.attemptId, state: "completed", proposalCommit: result.commit },
    ]);
    expect((await s.current()).proposalNumber).toBe(result.proposalNumber);
    expect(await invitationGrantSource(s.server.db, () => START)(s.owner.userId)).toEqual([]);
    expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
    expect(await s.server.db.select().from(proposals)).toHaveLength(1);
  },
);
confirmedTest(
  "concurrent submits share one durable attempt and do not make duplicate proposals",
  async (request) => {
    const results = await Promise.all([
      s.review.submit({ actor: s.actor, id: s.id, request }),
      s.review.submit({ actor: s.actor, id: s.id, request }),
    ]);
    expect(results.map((result) => result.state)).toContain("submitted");
    const attempts = await s.server.db.select().from(interviewSubmissionAttempts);
    expect(attempts).toHaveLength(1);
    for (const result of results) {
      expect(result.state).toMatch(/^(submitting|submitted)$/);
      if (result.state === "submitting" || result.state === "submitted")
        expect(result.attemptId).toBe(attempts[0]?.id);
    }
    expect(await s.server.db.select().from(proposals)).toHaveLength(1);
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
  },
);
confirmedTest(
  "an author name ending in a character git strips is frozen as git stores it and verifies",
  async (request) => {
    await s.server.db
      .update(users)
      .set({ displayName: 'Bob "The Builder"' })
      .where(eq(users.id, s.actor.userId));
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    expect(result.state).toBe("submitted");
    const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
    expect(attempt?.state).toBe("completed");
    expect(attempt?.intent?.author.name).toBe('C4visual AI on behalf of Bob "The Builder');
  },
);
confirmedTest(
  "a post-claim Git failure preserves the exact private attempt/row/base branch for recovery",
  async (request) => {
    const failed = vi
      .spyOn(s.server.app.models, "commitFiles")
      .mockRejectedValueOnce(new Error("Fictional Git interruption"));
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    failed.mockRestore();
    expect(result.state).toBe("submitting");
    const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
    expect(attempt).toMatchObject({ state: "pending", intent: expect.any(Object) });
    if (!attempt?.proposalNumber) throw new Error("No reserved proposal");
    expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBe(
      attempt.baseCommit,
    );
    const principal = await s.actor.principal();
    if (!principal) throw new Error("No principal");
    await expect(
      s.server.app.proposals.requireReadable(attempt.proposalNumber, {
        principal,
        transport: "interview",
      }),
    ).rejects.toMatchObject({ code: "proposal_not_found" });
    await expect(
      s.server.app.proposals.pushedProposal(`proposal/${attempt.proposalNumber}`),
    ).rejects.toMatchObject({ code: "proposal_not_found" });
    expect(await s.server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    expect(await s.server.db.select().from(proposals)).toHaveLength(1);
    expect((await s.current()).proposalNumber).toBeNull();
    expect((await s.server.db.select().from(interviews))[0]?.status).toBe("submitting");
    expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
  },
);
confirmedTest(
  "a changed valid current-main result requires a new explicit confirmation",
  async (request) => {
    const main = await s.server.app.models.resolve("main");
    if (!main) throw new Error("No main");
    await writeCommit(s.repo.repoPath, {
      ref: "main",
      parent: main,
      files: {
        [DSL]:
          'department sales "Sales" { description "Changed by colleague" role clerk "Clerk" {} }',
      },
    });
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    expect(result.state).toBe("reconfirmation_required");
    if (result.state !== "reconfirmation_required") throw new Error(JSON.stringify(result));
    expect(result.confirmation.id).not.toBe(request.confirmationId);
    expect(result.confirmation.confirmedAt).toBeNull();
    expect(await s.server.db.select().from(interviewSubmissionAttempts)).toHaveLength(0);
    expect((await s.current()).content.operations).toEqual([role("accepted")]);
    await expect(s.review.submit({ actor: s.actor, id: s.id, request })).rejects.toMatchObject({
      code: "conflict",
    });
  },
);
test("a valid multiline department name becomes bounded one-line metadata before durable submit and replay", async () => {
  const displayName = ["Sales", "Support".repeat(22)].join("\n");
  const main = await s.server.app.models.resolve("main");
  if (main === null) throw new Error("Missing main");
  const source = BASE[DSL].replace('"Sales"', JSON.stringify(displayName));
  await writeCommit(s.repo.repoPath, { ref: "main", parent: main, files: { [DSL]: source } });
  const compiled = await s.server.app.models.getCompiled("main");
  expect(compiled?.result.model.elements["org:sales"]?.name).toBe(displayName);
  expect(
    compiled?.result.diagnostics.filter((diagnostic) => diagnostic.severity === "error"),
  ).toEqual([]);
  const request = await consent();
  const frozen = (await s.current()).confirmation;
  const result = await s.review.submit({ actor: s.actor, id: s.id, request });
  expect(result.state).toBe("submitted");
  if (result.state !== "submitted") throw new Error("Missing submitted proposal");
  const expectedTitle = `Interview: ${displayName.replace(/\s+/gu, " ").trim()}`.slice(0, 120);
  const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
  const [proposal] = await s.server.db.select().from(proposals);
  expect(attempt).toMatchObject({
    state: "completed",
    intent: { title: expectedTitle, confirmation: { intent: frozen?.intent } },
  });
  expect(proposal?.title).toBe(expectedTitle);
  expect(ProposalTitle.parse(proposal?.title)).toHaveLength(120);
  expect(proposal?.title).not.toMatch(/[\r\n]/u);
  expect(
    (await s.server.app.models.getCompiled(`proposal/${result.proposalNumber}`))?.result.model
      .elements["org:sales"]?.name,
  ).toBe(displayName);
  expect(await s.server.app.models.readFile("main", DSL)).toBe(source);
  expect((await s.server.db.select().from(proposalOperations))[0]?.summaries).toEqual(
    frozen?.intent.summaries,
  );
  expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
  expect(await s.server.db.select().from(proposals)).toHaveLength(1);
});

const choiceDescription: ProcessDescription = {
  id: "choice",
  name: "Choice",
  department: "org:sales",
  pool: { id: "Pool" },
  lanes: [{ id: "Lane", name: "Clerk", performer: "role:sales.clerk" }],
  nodes: [
    { id: "Start", kind: "noneStart", lane: "Lane" },
    {
      id: "Choose",
      kind: "xorSplit",
      name: "Which path?",
      lane: "Lane",
      pairedJoin: "Join",
      branches: [
        { flow: "Fa", label: "First" },
        { flow: "Fb", label: "Second" },
      ],
    },
    {
      id: "A",
      kind: "task",
      name: "First writer",
      lane: "Lane",
      links: { manual: true, writes: ["data:order"] },
    },
    {
      id: "B",
      kind: "task",
      name: "Second writer",
      lane: "Lane",
      links: { manual: true, writes: ["data:order"] },
    },
    { id: "Join", kind: "xorJoin", split: "Choose", lane: "Lane" },
    {
      id: "Read",
      kind: "task",
      name: "Read",
      lane: "Lane",
      links: { manual: true, reads: ["data:order"] },
    },
    { id: "End", kind: "noneEnd", lane: "Lane" },
  ],
  flows: [
    { id: "Fstart", source: "Start", target: "Choose" },
    { id: "Fa", source: "Choose", target: "A" },
    { id: "Fb", source: "Choose", target: "B" },
    { id: "Faj", source: "A", target: "Join" },
    { id: "Fbj", source: "B", target: "Join" },
    { id: "Fread", source: "Join", target: "Read" },
    { id: "Fend", source: "Read", target: "End" },
  ],
  openPoints: [{ reason: "loop", statement: "Repeat after approval" }],
};
test("real same-data XOR writers carry their exact process summary through consent and durable submit", async () => {
  const description = choiceDescription;

  const current = await s.current();
  const drafted = await s.drafts.correct({
    actor: s.actor,
    id: s.id,
    writer: s.writer,
    revision: current.revision,
    requestId: randomUUID(),
    change: { description },
  });
  // Every reaching writer hands over (ADR-0030 amended 2026-11-16): nothing approximate.
  expect(drafted.processSummaries[0]).toMatchObject({
    approximate: false,
    openPoints: [{ kind: "unsupported", reason: "loop", statement: "Repeat after approval" }],
  });
  const request = await consent(),
    confirmed = (await s.current()).confirmation;
  expect(confirmed?.intent.draft?.processSummaries).toEqual(drafted.processSummaries);
  const result = await s.review.submit({ actor: s.actor, id: s.id, request });
  expect(result.state).toBe("submitted");
  const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
  expect(attempt?.intent?.confirmation.intent.draft?.processSummaries).toEqual(
    drafted.processSummaries,
  );
  expect(attempt?.intent?.plan.intent.draft?.processSummaries).toEqual(drafted.processSummaries);
  expect(attempt?.intent?.plan.intent.openPoints).toEqual(confirmed?.intent.openPoints);
  if (result.state !== "submitted") throw new Error("Missing submitted proposal");
  const originalBatches = await s.server.db.select().from(proposalOperations);
  const listed = await s.server.app.proposals.list();
  const retained = (
    await readInterviewProposalListEvidence(s.server.db, [result.proposalNumber])
  ).get(result.proposalNumber);
  if (retained === undefined) throw new Error("Missing verified list evidence");
  const projected = interviewProposalSummaries(
    retained.evidence.summaries,
    retained.evidence.findings?.names ?? {},
    retained.evidence.processSummaries,
  );
  expect(
    listed.proposals.find((proposal) => proposal.number === result.proposalNumber)?.changeSummary,
  ).toEqual({ summaries: projected.slice(0, 2), count: projected.length });
  const line = projected.find((summary) => summary.op === "setLanePerformer");
  expect(line).toMatchObject({
    params: {
      process: "process:choice",
      lane: "Lane",
      processName: "Choice",
      laneName: "Clerk",
    },
  });
  expect(await s.server.db.select().from(proposalOperations)).toEqual(originalBatches);
  expect(await readInterviewProposalEvidence(s.server.db, result.proposalNumber)).not.toBeNull();
  expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
});

confirmedTest(
  "a changed intent, revision, base commit or writer seen by the submit's fence probe stops it before the claim (#1306)",
  async (request) => {
    const before = await s.current();
    const restore = () =>
      s.server.db
        .update(interviewSessions)
        .set(before)
        .where(eq(interviewSessions.interviewId, s.id));
    const cases: readonly [Partial<typeof before>, string][] = [
      [{ content: { ...before.content, planHash: "f".repeat(64) } }, "revision_changed"],
      [{ revision: before.revision + 1 }, "revision_changed"],
      [{ acceptedBaseCommit: "0".repeat(40) }, "revision_changed"],
      [{ originalBaseCommit: "0".repeat(40) }, "revision_changed"],
      [{ generation: before.generation + 1 }, "writer_lost"],
    ];
    const probe = s.store.probeReview.bind(s.store);
    for (const [changed, reason] of cases) {
      // The change commits while the submit plans: after its locked review read, before the
      // probe at the worker's admission.
      const probes = vi.spyOn(s.store, "probeReview").mockImplementationOnce(async (...args) => {
        await s.server.db
          .update(interviewSessions)
          .set(changed)
          .where(eq(interviewSessions.interviewId, s.id));
        return probe(...args);
      });
      const completed = s.drafts.options.pool.stats.completed;
      try {
        await expect(s.review.submit({ actor: s.actor, id: s.id, request })).rejects.toMatchObject({
          code: "conflict",
          details: { reason },
        });
        expect(probes).toHaveBeenCalledOnce();
        // Refused at the worker's admission: the worker never ran.
        expect(s.drafts.options.pool.stats.completed).toBe(completed);
      } finally {
        probes.mockRestore();
        await restore();
      }
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toHaveLength(0);
      expect(await s.server.db.select().from(proposals)).toHaveLength(0);
    }
  },
);

describe("a real 200-operation accepted draft", () => {
  // Arranged once for both tests: four corrections of up to 50 operations each took more than
  // half of a test's 5 s on a loaded machine.
  beforeAll(async () => {
    startFrom = await arrangeOnce(async () => {
      const details: InterviewOperation[] = Array.from({ length: 199 }, (_, index) => ({
        op: "setDescription",
        element: "role:sales.accepted",
        description: `Reviewed detail ${index}`,
      }));
      // A manual correction carries at most 50 operations; the history reaches 200 in four.
      for (let start = 0; start < details.length; start += 50) {
        const correction = await s.correction(
          details.slice(start, start + 50),
          (await s.current()).revision,
        );
        expect(correction.statusCode, correction.body).toBe(200);
      }
      expect((await s.current()).content.operations).toHaveLength(200);
    }, accepted);
  });
  afterAll(() => {
    startFrom = undefined;
  });
  test("submits the entire batch as one commit without create-plus-append", async () => {
    const request = await consent(),
      tasks = s.drafts.options.pool.stats.completed;
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    expect(result.state).toBe("submitted");
    expect(s.drafts.options.pool.stats.completed - tasks).toBe(1);
    expect(await s.server.db.select().from(proposals)).toHaveLength(1);
    const batches = await s.server.db.select().from(proposalOperations);
    expect(batches).toHaveLength(1);
    expect(batches[0]?.operations).toHaveLength(200);
    expect(await s.server.db.select().from(proposalEvents)).toMatchObject([{ type: "created" }]);
  });
  test("refuses operation201 before modifying accepted intent", async () => {
    const before = await s.current(),
      response = await s.correction([role("too_many")], before.revision);
    expect(response.statusCode, response.body).toBe(413);
    const after = await s.current();
    expect(after.content).toEqual(before.content);
    expect(after.revision).toBe(before.revision);
    expect(await s.server.db.select().from(interviewSubmissionAttempts)).toHaveLength(0);
  });
});

describe("independent real worker schedulers sharing only durable SQL", () => {
  let peers: CompilePool[], gates: Int32Array[], request: Awaited<ReturnType<typeof consent>>;
  // The two peer workers start and load the compiler once, before the test: in its beforeEach
  // they took more than half of its 5 s on a loaded machine.
  beforeAll(async () => {
    gates = [new Int32Array(new SharedArrayBuffer(8)), new Int32Array(new SharedArrayBuffer(8))];
    peers = gates.map(
      (gate) =>
        new CompilePool({
          size: 1,
          workerUrl: new URL("./fixtures/interview-gated-worker.ts", import.meta.url),
          workerData: { gate: gate.buffer },
        }),
    );
    await Promise.all(peers.map((pool) => pool.compile(new Map(Object.entries(BASE)))));
  });
  beforeEach(async () => {
    request = await consent();
  });
  afterEach(() => {
    for (const gate of gates ?? []) {
      Atomics.store(gate, 1, 0);
      Atomics.store(gate, 0, 0);
      Atomics.notify(gate, 0);
    }
  });
  afterAll(async () => {
    await Promise.all((peers ?? []).map((pool) => pool.close()));
  });
  test("two fully planned independent-worker submits still claim one SQL attempt and one proposal", async () => {
    const reviews = peers.map(
      (pool) =>
        new InterviewSubmissionService({
          ...s.drafts.options,
          db: s.server.db,
          proposals: s.server.app.proposals,
          pool,
        }),
    );
    const before = peers.map((pool) => pool.stats.completed);
    for (const gate of gates) Atomics.store(gate, 0, 1);
    const pending = reviews.map((review) =>
      track(review.submit({ actor: s.actor, id: s.id, request })),
    );
    try {
      await eventually(() => gates.every((gate) => Atomics.load(gate, 1) === 1));
    } finally {
      for (const gate of gates) {
        Atomics.store(gate, 0, 0);
        Atomics.notify(gate, 0);
      }
    }
    const results = await Promise.all(pending);
    expect(results.map((result) => result.state)).toContain("submitted");
    const attempts = await s.server.db.select().from(interviewSubmissionAttempts);
    expect(attempts).toHaveLength(1);
    for (const result of results) {
      expect(result.state).toMatch(/^(submitting|submitted)$/);
      if (result.state === "submitting" || result.state === "submitted")
        expect(result.attemptId).toBe(attempts[0]?.id);
    }
    for (const [index, pool] of peers.entries())
      expect(pool.stats.completed - (before[index] ?? 0)).toBe(1);
    expect(await s.server.db.select().from(proposals)).toHaveLength(1);
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
  });
});

describe("a confirmed new department file whose path a colleague then created on main", () => {
  const path = "departments/sales/new_notes.c4v";
  let request: Awaited<ReturnType<typeof consent>>;
  // Arranged once, in a hook of its own: the agent's draft of the file, its consent and
  // the colleague's commit (one `git fast-import`) were two thirds of the test's time, which took
  // its whole 5 s beside other CI jobs. The test keeps the submit and what it leaves.
  startEachFrom(async () => {
    const accepted = await draftThroughAgent(
      s,
      [
        {
          op: "writeDepartmentText",
          path,
          mode: "create",
          text: "// Accepted own interview notes\n",
        },
      ],
      (await s.current()).revision,
    );
    expect(accepted).toMatchObject([{ ok: true }]);
    request = await consent();
    const main = await s.server.app.models.resolve("main");
    if (!main) throw new Error("No main");
    await writeCommit(s.repo.repoPath, {
      ref: "main",
      parent: main,
      files: { [path]: "// Colleague-owned new path\n" },
    });
  });
  test("a moved-main original-path collision becomes a retained open point without losing accepted intent", async () => {
    const before = await s.current();
    // The consent is still the one given before main moved.
    expect(before.confirmation).toMatchObject({ id: request.confirmationId });
    expect(before.acceptedBaseCommit).not.toBe(await s.server.app.models.resolve("main"));
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    expect(result.state).toBe("refused");
    const after = await s.current();
    expect(after.content).toEqual(before.content);
    expect(after.confirmation).toBeNull();
    expect(after.replanIssues).not.toHaveLength(0);
    expect((await s.server.db.select().from(interviews))[0]?.status).toBe("active");
    expect(await s.server.db.select().from(interviewSubmissionAttempts)).toHaveLength(0);
    const preview = await s.preview();
    expect(preview.statusCode, preview.body).toBe(200);
    expect(preview.json().stale).toBe(true);
    expect(await s.server.app.models.readFile("main", path)).toBe("// Colleague-owned new path\n");
  });
});

test.each(["interview", "month"] as const)(
  "deterministic confirmation/submission succeeds after actual %s budget refusal without charging tokens",
  async (scope) => {
    const settings = {
      ...defaultAiSettings("claude-installation"),
      enabled: true,
      maxOutputTokens: 100,
      interviewTokenLimit: 1000,
      monthlyTokenLimit: 2000,
    };
    await s.server.db.update(aiSettings).set({ settings }).where(eq(aiSettings.id, 1));
    await s.server.db
      .insert(aiInterviewUsage)
      .values({ interviewId: s.id, consumedTokens: scope === "interview" ? 1000 : 0 });
    await s.server.db
      .insert(aiMonthlyUsage)
      .values({ month: "2026-11", consumedTokens: scope === "month" ? 2000 : 0 });
    const admission = await reserveBudgetCall(s.server.db, {
      interviewId: s.id,
      callId: randomUUID(),
      request: {
        model: "claude-installation",
        max_tokens: 100,
        messages: [{ role: "user", content: "Fictional budget control" }],
      },
      count: async () => 1,
      now: () => START,
    });
    expect(admission).toEqual({ kind: "budget_exhausted", scope });
    const before = {
      interview: await s.server.db.select().from(aiInterviewUsage),
      month: await s.server.db.select().from(aiMonthlyUsage),
      calls: await s.server.db.select().from(aiBudgetCalls),
    };
    const request = await consent(),
      result = await s.review.submit({ actor: s.actor, id: s.id, request });
    expect(result.state).toBe("submitted");
    expect({
      interview: await s.server.db.select().from(aiInterviewUsage),
      month: await s.server.db.select().from(aiMonthlyUsage),
      calls: await s.server.db.select().from(aiBudgetCalls),
    }).toEqual(before);
  },
);

test.each(["logout", "lifetime"] as const)(
  "%s committed while actual base-branch creation awaits prevents the later content commit",
  async (kind) => {
    if (kind === "lifetime")
      await s.server.db.insert(roleAssignments).values({ userId: s.owner.userId, role: "expert" });
    const request = await consent();
    let entered: () => void = () => {},
      release: () => void = () => {};
    const atBranch = new Promise<void>((resolve) => {
        entered = resolve;
      }),
      held = new Promise<void>((resolve) => {
        release = resolve;
      });
    const create = s.repo.workspace.createBranch.bind(s.repo.workspace);
    const barrier = vi
      .spyOn(s.repo.workspace, "createBranch")
      .mockImplementation(async (ref, base) => {
        const result = await create(ref, base);
        if (ref.startsWith("proposal/")) {
          expect(result.status).toBe("created");
          entered();
          await held;
        }
        return result;
      });
    const pending = track(s.review.submit({ actor: s.actor, id: s.id, request })).then(
      (value) => ({ kind: "resolved", value }),
      (error) => ({ kind: "rejected", error }),
    );
    try {
      await atBranch;
      if (kind === "logout") {
        const logout = await s.server.app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          headers: { cookie: s.owner.cookie },
        });
        expect(logout.statusCode, logout.body).toBe(204);
        expect(await s.actor.principal()).toBeNull();
      } else {
        s.time(new Date(START.getTime() + 8 * 86400000));
        const [login] = await s.server.db
          .select()
          .from(loginSessions)
          .where(eq(loginSessions.userId, s.owner.userId));
        expect(login?.expiresAt.getTime()).toBeGreaterThan(START.getTime() + 8 * 86400000);
        const stillAuthorized = await s.actor.principal();
        if (stillAuthorized === null) throw new Error("Expert login should remain live");
        expect(
          authorizeChange(stillAuthorized, {
            action: "propose",
            target: "main",
            paths: [DSL],
            transport: "interview",
          }).allowed,
        ).toBe(true);
      }
    } finally {
      release();
    }
    const result = await pending;
    barrier.mockRestore();
    const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
    if (!attempt?.proposalNumber) throw new Error("No actual reserved base branch");
    const head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
    expect(
      head,
      "No content commit may follow completed logout/expiry during the awaited actual branch creation",
    ).toBe(attempt.baseCommit);
    if (kind === "logout")
      expect(result).toMatchObject({ kind: "rejected", error: { code: "forbidden" } });
    else expect(result).toMatchObject({ kind: "resolved", value: { state: "submitting" } });
    expect(attempt.state).toBe("pending");
    expect((await s.current()).proposalNumber).toBeNull();
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
  },
);

confirmedTest(
  "ordinary append paused after its real empty pending lookup cannot enter a newly reserved partial proposal",
  async (request) => {
    const base = await s.server.app.models.resolve("main");
    if (!base) throw new Error("No main");
    expect(await s.server.db.select().from(proposals)).toHaveLength(0);
    let pendingEntered: () => void = () => {},
      pendingRelease: () => void = () => {},
      branchEntered: () => void = () => {},
      branchRelease: () => void = () => {};
    const atPending = new Promise<void>((resolve) => {
        pendingEntered = resolve;
      }),
      holdPending = new Promise<void>((resolve) => {
        pendingRelease = resolve;
      }),
      atBranch = new Promise<void>((resolve) => {
        branchEntered = resolve;
      }),
      holdBranch = new Promise<void>((resolve) => {
        branchRelease = resolve;
      });
    let held = false;
    const query = s.server.client.query.bind(s.server.client);
    const queryBarrier = vi
      .spyOn(s.server.client, "query")
      .mockImplementation(async (text, params, options) => {
        const result = await query(text, params, options);
        if (!held && text.startsWith('select "id" from "interview_submission_attempts"')) {
          held = true;
          expect(result.rows).toEqual([]);
          pendingEntered();
          await holdPending;
        }
        return result;
      });
    const create = s.repo.workspace.createBranch.bind(s.repo.workspace);
    const branchBarrier = vi
      .spyOn(s.repo.workspace, "createBranch")
      .mockImplementation(async (ref, parent) => {
        const result = await create(ref, parent);
        if (ref === "proposal/1") {
          expect(result.status).toBe("created");
          branchEntered();
          await holdBranch;
        }
        return result;
      });
    const append = track(
      s.server.app.inject({
        method: "POST",
        url: "/api/v1/proposals/1/commits",
        headers: { cookie: s.admin.cookie },
        payload: {
          source: "changes",
          expectedHead: base,
          origin: "editor",
          changes: {
            upsert: [
              {
                path: "departments/sales/ordinary_attempt.c4v",
                content: "// Must never enter pending interview\n",
              },
            ],
            delete: [],
          },
        },
      }),
    );
    let submission: ReturnType<typeof s.review.submit> | undefined;
    try {
      await atPending;
      submission = track(s.review.submit({ actor: s.actor, id: s.id, request }));
      await atBranch;
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      expect(attempt).toMatchObject({ proposalNumber: 1, state: "pending" });
      pendingRelease();
      const response = await append;
      expect(response.statusCode, response.body).toBe(404);
      expect(
        await s.repo.workspace.resolve("proposal/1"),
        "An ordinary append cannot mutate a durable pending interview branch",
      ).toBe(base);
      expect(
        await s.server.app.models.readFile("proposal/1", "departments/sales/ordinary_attempt.c4v"),
      ).toBeNull();
    } finally {
      pendingRelease();
      branchRelease();
      await append;
      await submission;
      queryBarrier.mockRestore();
      branchBarrier.mockRestore();
    }
  },
);

test("confirmed CRLF fallback retains raw consent and verifies the repository's actual LF content", async () => {
  const path = "departments/sales/windows_notes.c4v",
    raw = "// Authored Windows notes\r\n// Second line\r\n";
  const accepted = await draftThroughAgent(
    s,
    [{ op: "writeDepartmentText", path, mode: "create", text: raw }],
    (await s.current()).revision,
  );
  expect(accepted).toMatchObject([{ ok: true }]);
  const request = await consent(),
    confirmed = (await s.current()).confirmation;
  expect(
    confirmed?.intent.operations.find((operation) => operation.op === "writeDepartmentText")?.text,
  ).toBe(raw);
  const result = await s.review.submit({ actor: s.actor, id: s.id, request });
  const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
  if (!attempt?.proposalNumber) throw new Error("No actual proposal was written");
  expect(await s.server.app.models.readFile(`proposal/${attempt.proposalNumber}`, path)).toBe(
    raw.replaceAll("\r\n", "\n"),
  );
  expect(
    attempt.intent?.plan.intent.operations.find(
      (operation) => operation.op === "writeDepartmentText",
    )?.text,
  ).toBe(raw);
  expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
  expect(await s.server.db.select().from(proposalEvents)).toMatchObject([{ type: "created" }]);
  expect(result.state).toBe("submitted");
});

describe("BOM fallback submission fidelity", () => {
  const path = "departments/sales/bom_notes.c4v";
  const raw = "\uFEFF// Authored Windows notes\r\n// Second line\r\n";
  let request: Awaited<ReturnType<typeof consent>>;
  const recovery = () =>
    new InterviewSubmissionRecovery({
      ...s.drafts.options,
      db: s.server.db,
      proposals: s.server.app.proposals,
      log: s.server.app.log,
    });
  const attempt = async () => {
    const [row] = await s.server.db.select().from(interviewSubmissionAttempts);
    if (!row?.proposalNumber) throw new Error("No actual BOM proposal");
    return { ...row, proposalNumber: row.proposalNumber };
  };
  const blob = (commit: string) =>
    execFileSync("git", ["--git-dir", s.repo.repoPath, "show", `${commit}:${path}`]);
  const exactWrittenBlob = async () => {
    const row = await attempt();
    const commit = await s.repo.workspace.resolve(`proposal/${row.proposalNumber}`);
    if (!commit || commit === row.baseCommit) throw new Error("No actual BOM content commit");
    expect(blob(commit)).toEqual(Buffer.from(raw.replaceAll("\r\n", "\n"), "utf8"));
    expect([...blob(commit).subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(await s.server.app.models.readFile(commit, path)).toBe(
      raw.slice(1).replaceAll("\r\n", "\n"),
    );
    expect(
      row.intent?.plan.intent.operations.find((operation) => operation.op === "writeDepartmentText")
        ?.text,
    ).toBe(raw);
    const format = execFileSync(
      "git",
      ["--git-dir", s.repo.repoPath, "rev-parse", "--show-object-format"],
      { encoding: "utf8" },
    ).trim();
    expect(["sha1", "sha256"]).toContain(format);
    return { row, commit };
  };
  startEachFrom(async () => {
    const accepted = await draftThroughAgent(
      s,
      [{ op: "writeDepartmentText", path, mode: "create", text: raw }],
      (await s.current()).revision,
    );
    expect(accepted).toMatchObject([{ ok: true }]);
    request = await consent();
    expect(
      (await s.current()).confirmation?.intent.operations.find(
        (operation) => operation.op === "writeDepartmentText",
      )?.text,
    ).toBe(raw);
  });
  test("an actual leading-BOM CRLF commit completes once without changing raw consent", async () => {
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    const { row, commit } = await exactWrittenBlob();
    expect(result.state).toBe("submitted");
    expect(row.state).toBe("completed");
    expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
    expect(await s.repo.workspace.resolve(`proposal/${row.proposalNumber}`)).toBe(commit);
    expect(await s.server.db.select().from(proposals)).toHaveLength(1);
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
    expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
  });
  test("an interrupted BOM commit by Dr. Weiß. recovers exactly once with its original bytes", async () => {
    await s.server.db
      .update(users)
      .set({ displayName: "Dr. Weiß." })
      .where(eq(users.id, s.actor.userId));
    const actual = s.server.app.models.commitFiles.bind(s.server.app.models);
    const fault = vi
      .spyOn(s.server.app.models, "commitFiles")
      .mockImplementation(async (...args) => {
        await actual(...args);
        throw new Error("Fictional lost BOM content result");
      });
    try {
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
    } finally {
      fault.mockRestore();
    }
    const { row, commit } = await exactWrittenBlob();
    expect(row.intent?.author.name).toBe("C4visual AI on behalf of Dr. Weiß.");
    s.time(new Date(START.getTime() + 60_001));
    expect(await recovery().recover(row.id)).toBe(true);
    expect(await recovery().recover(row.id)).toBe(false);
    expect((await attempt()).state).toBe("completed");
    expect(await s.repo.workspace.resolve(`proposal/${row.proposalNumber}`)).toBe(commit);
    expect(blob(commit)).toEqual(Buffer.from(raw.replaceAll("\r\n", "\n"), "utf8"));
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
    expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
  });
  test("closed historical BOM evidence backfills from the actual original commit", async () => {
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    if (result.state !== "submitted") throw new Error("No completed real BOM submission");
    const { row, commit } = await exactWrittenBlob();
    const evidence = await readInterviewProposalEvidence(s.server.db, result.proposalNumber);
    expect(evidence).not.toBeNull();
    await s.server.db
      .delete(interviewProposalEvidence)
      .where(eq(interviewProposalEvidence.attemptId, result.attemptId));
    const closed = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/proposals/${result.proposalNumber}/decline`,
      headers: { cookie: s.admin.cookie },
      payload: { reason: "Fictional BOM review complete" },
    });
    expect(closed.statusCode, closed.body).toBe(200);
    expect(await s.repo.workspace.resolve(`proposal/${result.proposalNumber}`)).toBeNull();
    expect(await recovery().backfill(result.attemptId)).toBe(true);
    expect(await readInterviewProposalEvidence(s.server.db, result.proposalNumber)).toEqual(
      evidence,
    );
    expect(blob(commit)).toEqual(Buffer.from(raw.replaceAll("\r\n", "\n"), "utf8"));
    expect((await attempt()).confirmationHash).toBe(row.confirmationHash);
    expect((await attempt()).intent).toEqual(row.intent);
    expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
  });
  test.each(["removed BOM", "different body"] as const)(
    "literal %s is refused even after an actual attributed write",
    async (change) => {
      const actual = s.server.app.models.commitFiles.bind(s.server.app.models);
      let changed = 0;
      const fault = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (input, meta) => {
          const upsert = input.changes.upsert.map((file) => {
            if (file.path !== path) return file;
            changed++;
            return {
              ...file,
              content:
                change === "removed BOM"
                  ? file.content.slice(1)
                  : file.content.replace("Authored", "Different"),
            };
          });
          return actual({ ...input, changes: { ...input.changes, upsert } }, meta);
        });
      let result: Awaited<ReturnType<typeof s.review.submit>>;
      try {
        result = await s.review.submit({ actor: s.actor, id: s.id, request });
      } finally {
        fault.mockRestore();
      }
      expect(changed).toBe(1);
      const row = await attempt();
      const commit = await s.repo.workspace.resolve(`proposal/${row.proposalNumber}`);
      if (!commit || commit === row.baseCommit)
        throw new Error("No actual mismatching content commit");
      const expected = Buffer.from(raw.replaceAll("\r\n", "\n"), "utf8");
      expect(blob(commit)).not.toEqual(expected);
      if (change === "removed BOM") {
        expect([...blob(commit).subarray(0, 3)]).not.toEqual([0xef, 0xbb, 0xbf]);
        // Decoded equality is deliberately insufficient to prove the accepted literal file.
        expect(await s.server.app.models.readFile(commit, path)).toBe(
          raw.slice(1).replaceAll("\r\n", "\n"),
        );
      }
      expect(result.state).toBe("submitting");
      expect(row.state).toBe("pending");
      expect(
        row.intent?.plan.intent.operations.find(
          (operation) => operation.op === "writeDepartmentText",
        )?.text,
      ).toBe(raw);
      s.time(new Date(START.getTime() + 60_001));
      expect(await recovery().recover(row.id)).toBe(false);
      expect((await attempt()).state).toBe("pending");
      expect(await readInterviewProposalEvidence(s.server.db, row.proposalNumber)).toBeNull();
    },
  );
});

describe("the completed submission's minimal receipt", () => {
  let request: Awaited<ReturnType<typeof consent>>;
  beforeEach(async () => {
    request = await consent();
    expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe("submitted");
    await s.server.db
      .update(loginSessions)
      .set({ expiresAt: new Date(START.getTime() + 3600000) })
      .where(eq(loginSessions.userId, s.owner.userId));
  });
  test("login expiry during the actual attempt query withholds even the minimal retry receipt", async () => {
    const actual = s.server.client.transaction.bind(s.server.client);
    let observed = 0;
    const hook = vi.spyOn(s.server.client, "transaction");
    hook.mockImplementation((async (callback: Parameters<typeof actual>[0]) =>
      actual(async (tx) => {
        const query = tx.query.bind(tx),
          queryHook = vi.spyOn(tx, "query");
        queryHook.mockImplementation((async (...args: Parameters<typeof query>) => {
          const result = await query(...args);
          if (args[0].includes('from "interview_submission_attempts"')) {
            observed++;
            s.time(new Date(START.getTime() + 2 * 3600000));
          }
          return result;
        }) as typeof query);
        try {
          return await callback(tx);
        } finally {
          queryHook.mockRestore();
        }
      })) as typeof actual);
    let outcome: unknown;
    try {
      outcome = await s.review.submit({ actor: s.actor, id: s.id, request }).then(
        (value) => ({ kind: "resolved", value }),
        (error) => ({ kind: "rejected", error }),
      );
    } finally {
      hook.mockRestore();
    }
    expect(observed).toBe(1);
    const [identity] = await s.server.db.select().from(interviews).where(eq(interviews.id, s.id));
    expect(identity?.expiresAt.getTime()).toBeGreaterThan(START.getTime() + 2 * 3600000);
    expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
      { state: "completed" },
    ]);
    expect(outcome).toMatchObject({ kind: "rejected", error: { code: "forbidden" } });
  });
});

describe("first submission response after accepted durable work", () => {
  let request: Awaited<ReturnType<typeof consent>>;
  startEachFrom(async () => {
    request = await consent();
    await s.server.db
      .update(loginSessions)
      .set({ expiresAt: new Date(START.getTime() + 3600000) })
      .where(eq(loginSessions.userId, s.owner.userId));
  });
  test.each(["completed logout", "completed expiry", "pending logout"] as const)(
    "%s withholds the first receipt while preserving the actual accepted state",
    async (kind) => {
      let observed = 0;
      const restore: (() => void)[] = [];
      const logout = async () => {
        const response = await s.server.app.inject({
          method: "POST",
          url: "/api/v1/auth/logout",
          headers: { cookie: s.owner.cookie },
        });
        expect(response.statusCode, response.body).toBe(204);
        expect(await s.actor.principal()).toBeNull();
        observed++;
      };
      if (kind === "completed logout") {
        const actual = s.server.app.proposals.verifyInterviewSubmission.bind(
          s.server.app.proposals,
        );
        const hook = vi
          .spyOn(s.server.app.proposals, "verifyInterviewSubmission")
          .mockImplementation(async (...args) => {
            const verified = await actual(...args);
            await logout();
            return verified;
          });
        restore.push(() => hook.mockRestore());
      } else if (kind === "pending logout") {
        const hook = vi
          .spyOn(s.server.app.models, "commitFiles")
          .mockImplementationOnce(async () => {
            await logout();
            throw new Error("Fictional interrupted Git commit after admitted base branch");
          });
        restore.push(() => hook.mockRestore());
      } else {
        const actual = s.server.client.transaction.bind(s.server.client),
          hook = vi.spyOn(s.server.client, "transaction");
        hook.mockImplementation((async (callback: Parameters<typeof actual>[0]) =>
          actual(async (tx) => {
            const query = tx.query.bind(tx),
              queryHook = vi.spyOn(tx, "query");
            queryHook.mockImplementation((async (...args: Parameters<typeof query>) => {
              const result = await query(...args);
              if (
                args[0].startsWith('update "interview_submission_attempts" set ') &&
                args[0].includes('"completed_at"')
              ) {
                observed++;
                s.time(new Date(START.getTime() + 2 * 3600000));
              }
              return result;
            }) as typeof query);
            try {
              return await callback(tx);
            } finally {
              queryHook.mockRestore();
            }
          })) as typeof actual);
        restore.push(() => hook.mockRestore());
      }
      let outcome: unknown;
      try {
        outcome = await s.review.submit({ actor: s.actor, id: s.id, request }).then(
          (value) => ({ kind: "resolved", value }),
          (error) => ({ kind: "rejected", error }),
        );
      } finally {
        for (const reset of restore.reverse()) reset();
      }
      expect(observed).toBe(1);
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      const [identity] = await s.server.db.select().from(interviews).where(eq(interviews.id, s.id));
      if (!attempt?.proposalNumber) throw new Error("No actual admitted proposal/base branch");
      expect(identity?.expiresAt.getTime()).toBeGreaterThan(START.getTime() + 2 * 3600000);
      const head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
      if (kind === "pending logout") {
        expect(attempt.state).toBe("pending");
        expect(head).toBe(attempt.baseCommit);
        expect(identity?.status).toBe("submitting");
        expect((await s.current()).proposalNumber).toBeNull();
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
      } else {
        expect(attempt.state).toBe("completed");
        expect(head).toBe(attempt.proposalCommit);
        expect(head).not.toBe(attempt.baseCommit);
        expect(identity?.status).toBe("submitted");
        expect((await s.current()).proposalNumber).toBe(attempt.proposalNumber);
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
        expect(await s.server.db.select().from(proposalEvents)).toMatchObject([
          { type: "created" },
        ]);
      }
      expect(outcome).toMatchObject({ kind: "rejected", error: { code: "forbidden" } });
    },
  );
});

describe("durable submission recovery", () => {
  function interruptMetadata(stage: "head" | "event") {
    const actual = s.server.client.transaction.bind(s.server.client);
    let hits = 0;
    const hook = vi.spyOn(s.server.client, "transaction");
    hook.mockImplementation((async (callback: Parameters<typeof actual>[0]) =>
      actual(async (tx) => {
        const query = tx.query.bind(tx),
          queryHook = vi.spyOn(tx, "query");
        queryHook.mockImplementation((async (...args: Parameters<typeof query>) => {
          if (
            args[0].startsWith(
              stage === "head" ? 'update "proposals" set ' : 'insert into "proposal_events"',
            )
          ) {
            hits++;
            throw new Error("Fictional metadata transaction interruption");
          }
          return query(...args);
        }) as typeof query);
        try {
          return await callback(tx);
        } finally {
          queryHook.mockRestore();
        }
      })) as typeof actual);
    return {
      restore: () => {
        hook.mockRestore();
        expect(hits).toBe(1);
      },
    };
  }
  const recovery = () =>
    new InterviewSubmissionRecovery({
      ...s.drafts.options,
      db: s.server.db,
      proposals: s.server.app.proposals,
      log: s.server.app.log,
    });
  confirmedTest(
    "an actual content commit interrupted before operation metadata recovers once without its login",
    async (request) => {
      const commit = s.server.app.models.commitFiles.bind(s.server.app.models);
      const fail = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          await commit(...args);
          throw new Error("Fictional post-content interruption");
        });
      const pending = await s.review.submit({ actor: s.actor, id: s.id, request });
      fail.mockRestore();
      expect(pending.state).toBe("submitting");
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("Missing actual reserved proposal");
      const head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
      expect(head).not.toBe(attempt.baseCommit);
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
      expect(await s.server.db.select().from(proposalEvents)).toHaveLength(0);
      await s.server.db.delete(loginSessions).where(eq(loginSessions.userId, s.owner.userId));
      s.time(new Date(START.getTime() + 60_001));
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect(await recovery().recover(attempt.id)).toBe(false);
      expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBe(head);
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
      expect(await s.server.db.select().from(proposalEvents)).toMatchObject([{ type: "created" }]);
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
        { id: attempt.id, state: "completed", proposalCommit: head },
      ]);
      expect(await s.server.db.select().from(interviewProposalEvidence)).toMatchObject([
        {
          attemptId: attempt.id,
          proposalNumber: attempt.proposalNumber,
          commit: head,
          evidence: {
            confirmationHash: attempt.confirmationHash,
            planHash: attempt.planHash,
            resultHash: attempt.resultHash,
          },
        },
      ]);
    },
  );
  /** What `createInterview` threw: the submit itself answers `submitting` and only logs. */
  function refusals() {
    const create = s.server.app.proposals.createInterview.bind(s.server.app.proposals);
    const thrown: unknown[] = [];
    const hook = vi
      .spyOn(s.server.app.proposals, "createInterview")
      .mockImplementation(async (input) => {
        try {
          return await create(input);
        } catch (error) {
          thrown.push(error);
          throw error;
        }
      });
    return { thrown, restore: () => hook.mockRestore() };
  }
  for (const moment of ["before the metadata step", "inside the metadata step"] as const)
    confirmedTest(
      `a lease that expires ${moment}, claimed by nobody else, writes no metadata; recovery finishes the commit once`,
      async (request) => {
        const expire = () => s.time(new Date(START.getTime() + 60_000));
        const refused = refusals();
        const restorers = [refused.restore];
        if (moment === "before the metadata step") {
          const commit = s.server.app.models.commitFiles.bind(s.server.app.models);
          const hook = vi
            .spyOn(s.server.app.models, "commitFiles")
            .mockImplementationOnce(async (...args) => {
              const result = await commit(...args);
              expire();
              return result;
            });
          restorers.push(() => hook.mockRestore());
        } else {
          // The clock is read again after the attempt's row lock and the reads behind it.
          const actual = s.server.client.transaction.bind(s.server.client);
          let hits = 0;
          const hook = vi.spyOn(s.server.client, "transaction");
          hook.mockImplementation((async (callback: Parameters<typeof actual>[0]) =>
            actual(async (tx) => {
              const query = tx.query.bind(tx),
                queryHook = vi.spyOn(tx, "query");
              queryHook.mockImplementation((async (...args: Parameters<typeof query>) => {
                const result = await query(...args);
                if (/^select .* from "proposal_events"/s.test(args[0])) {
                  hits++;
                  expire();
                }
                return result;
              }) as typeof query);
              try {
                return await callback(tx);
              } finally {
                queryHook.mockRestore();
              }
            })) as typeof actual);
          restorers.push(() => {
            hook.mockRestore();
            expect(hits).toBe(1);
          });
        }
        const pending = await s.review.submit({ actor: s.actor, id: s.id, request });
        for (const restore of restorers) restore();
        expect(pending.state).toBe("submitting");
        expect(refused.thrown).toMatchObject([
          {
            code: "conflict",
            message:
              moment === "before the metadata step"
                ? "Interview execution no longer owns metadata"
                : "Interview metadata lease expired",
            details: { reason: "submission_execution_lost" },
          },
        ]);
        const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
        if (!attempt?.proposalNumber) throw new Error("Missing actual reserved proposal");
        const head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
        expect(head).not.toBe(attempt.baseCommit);
        expect(await s.server.db.select().from(proposals)).toMatchObject([
          { headCommit: attempt.baseCommit },
        ]);
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
        expect(await s.server.db.select().from(proposalEvents)).toHaveLength(0);

        expect(await recovery().recover(attempt.id)).toBe(true);
        expect(await s.server.db.select().from(proposals)).toMatchObject([{ headCommit: head }]);
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
        expect(await s.server.db.select().from(proposalEvents)).toMatchObject([
          { type: "created" },
        ]);
      },
    );
  confirmedTest(
    "a submit whose execution was taken over before its number is reserved writes no row and no branch",
    async (request) => {
      const refused = refusals();
      const list = s.repo.workspace.listBranches.bind(s.repo.workspace);
      const hook = vi
        .spyOn(s.repo.workspace, "listBranches")
        .mockImplementationOnce(async (...args) => {
          await s.server.db.update(interviewSubmissionAttempts).set({ executionVersion: 2 });
          return list(...args);
        });
      const pending = await s.review.submit({ actor: s.actor, id: s.id, request });
      hook.mockRestore();
      refused.restore();
      expect(pending.state).toBe("submitting");
      expect(refused.thrown).toMatchObject([
        { code: "conflict", details: { reason: "submission_in_progress" } },
      ]);
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
        { state: "pending", proposalNumber: null },
      ]);
      expect(await s.server.db.select().from(proposals)).toHaveLength(0);
      expect(
        (await s.repo.workspace.listBranches()).filter(({ name }) => name.startsWith("proposal/")),
      ).toEqual([]);
    },
  );
  for (const loss of ["taken over", "expired"] as const)
    confirmedTest(
      `an execution ${loss} while the proposal branch is created writes no content`,
      async (request) => {
        const refused = refusals();
        const create = s.repo.workspace.createBranch.bind(s.repo.workspace);
        const hook = vi
          .spyOn(s.repo.workspace, "createBranch")
          .mockImplementationOnce(async (...args) => {
            const result = await create(...args);
            if (loss === "taken over")
              await s.server.db.update(interviewSubmissionAttempts).set({ executionVersion: 2 });
            else s.time(new Date(START.getTime() + 60_000));
            return result;
          });
        const pending = await s.review.submit({ actor: s.actor, id: s.id, request });
        expect(hook).toHaveBeenCalledTimes(1);
        hook.mockRestore();
        refused.restore();
        expect(pending.state).toBe("submitting");
        expect(refused.thrown).toMatchObject([
          {
            code: "conflict",
            message: "Interview submission no longer permits content writes",
            details: { reason: "submission_requires_recovery" },
          },
        ]);
        const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
        if (!attempt?.proposalNumber) throw new Error("Missing actual reserved proposal");
        expect(attempt.state).toBe("pending");
        expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBe(
          attempt.baseCommit,
        );
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
        expect(await s.server.db.select().from(proposalEvents)).toHaveLength(0);
      },
    );
  for (const evidence of [
    "a changed title",
    "a foreign event",
    "a foreign operation batch",
  ] as const)
    confirmedTest(
      `recovery refuses ${evidence} beside the actual commit and adopts nothing`,
      async (request) => {
        const commit = s.server.app.models.commitFiles.bind(s.server.app.models);
        const fail = vi
          .spyOn(s.server.app.models, "commitFiles")
          .mockImplementation(async (...args) => {
            await commit(...args);
            throw new Error("Fictional post-content interruption");
          });
        await s.review.submit({ actor: s.actor, id: s.id, request });
        fail.mockRestore();
        const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
        if (!attempt?.proposalNumber || !attempt.intent) throw new Error("Missing reservation");
        const number = attempt.proposalNumber;
        const head = await s.repo.workspace.resolve(`proposal/${number}`);
        if (evidence === "a changed title")
          await s.server.db.update(proposals).set({ title: "Fictional other title" });
        else if (evidence === "a foreign event")
          await s.server.db
            .insert(proposalEvents)
            .values({ number, type: "created", actor: s.admin.userId, data: { commit: head } });
        else
          await s.server.db.insert(proposalOperations).values({
            number,
            commit: attempt.baseCommit,
            operations: [...attempt.intent.plan.intent.operations],
            summaries: [...attempt.intent.plan.intent.summaries],
            extraPaths: [],
          });
        const rows = async () => ({
          proposals: await s.server.db.select().from(proposals),
          events: await s.server.db.select().from(proposalEvents),
          operations: await s.server.db.select().from(proposalOperations),
        });
        const before = await rows();
        s.time(new Date(START.getTime() + 60_001));
        expect(await recovery().recover(attempt.id)).toBe(false);
        expect(await rows()).toEqual(before);
        expect(await s.repo.workspace.resolve(`proposal/${number}`)).toBe(head);
        expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
          { state: "pending", proposalNumber: number, proposalCommit: null },
        ]);
      },
    );
  confirmedTest(
    "an actual pre-content interruption returns to fresh review, preserving intent and the reserved number",
    async (request) => {
      const fail = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockRejectedValueOnce(new Error("Fictional pre-content interruption"));
      const pending = await s.review.submit({ actor: s.actor, id: s.id, request });
      fail.mockRestore();
      expect(pending.state).toBe("submitting");
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("Missing actual reservation");
      const content = (await s.current()).content;
      s.time(new Date(START.getTime() + 60_001));
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBeNull();
      expect(await s.server.db.select().from(proposals)).toHaveLength(0);
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
        { id: attempt.id, state: "aborted", proposalNumber: attempt.proposalNumber },
      ]);
      expect((await s.current()).content).toEqual(content);
      expect((await s.current()).confirmation).toBeNull();
      expect((await s.current()).needsReconfirmation).toBe(true);
      expect((await s.server.db.select().from(interviews))[0]?.status).toBe("active");
    },
  );
  confirmedTest(
    "retention also prunes an attempt that becomes aborted after its cancelled session was already pruned",
    async (request) => {
      const fail = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockRejectedValueOnce(new Error("Fictional pre-content interruption"));
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fail.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt) throw new Error("Missing actual attempt");
      // A partial restore/cancellation is deliberately terminal while its pending intent is retained.
      await s.server.db
        .update(interviews)
        .set({ status: "cancelled" })
        .where(eq(interviews.id, s.id));
      await s.server.db
        .update(interviewSessions)
        .set({ terminalAt: START })
        .where(eq(interviewSessions.interviewId, s.id));
      const deadline =
        START.getTime() +
        defaultAiSettings("claude-installation").retention.cancelledCleanupDays * 86400000;
      s.time(new Date(deadline - 1));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
      s.time(new Date(deadline));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
      expect(
        (await s.server.db.select().from(interviewSubmissionAttempts))[0]?.intent,
      ).not.toBeNull();
      const pruned = await s.current();
      expect(await recovery().recover(attempt.id)).toBe(true);
      await s.store.maintain(s.id, s.owner.userId);
      const [aborted] = await s.server.db.select().from(interviewSubmissionAttempts);
      expect(aborted?.state).toBe("aborted");
      expect(aborted?.intent).toBeNull();
      expect(aborted?.confirmationHash).toBe(attempt.confirmationHash);
      expect((await s.current()).generation).toBe(pruned.generation);
      expect((await s.current()).revision).toBe(pruned.revision);
    },
  );
  test.each([
    "row",
    "branch",
    "after branch",
    "after content",
    "head",
    "event",
    "verify",
    "completion",
  ] as const)("crash at %s recovers idempotently to one durable outcome", async (stage) => {
    const request = await consent();
    const insert = s.server.db.insert.bind(s.server.db);
    const restorers: (() => void)[] = [];
    if (stage === "row") {
      const h = vi
        .spyOn(s.server.db, "insert")
        .mockImplementation((...args: Parameters<typeof insert>) => {
          if (args[0] === proposals) throw new Error("Fictional SQL interruption");
          return insert(...args);
        });
      restorers.push(() => h.mockRestore());
    } else if (stage === "head" || stage === "event") {
      const fault = interruptMetadata(stage);
      restorers.push(fault.restore);
    } else if (stage === "branch" || stage === "after branch") {
      const create = s.repo.workspace.createBranch.bind(s.repo.workspace);
      const h = vi.spyOn(s.repo.workspace, "createBranch").mockImplementation(async (...args) => {
        if (stage === "after branch") await create(...args);
        throw new Error("Fictional branch interruption");
      });
      restorers.push(() => h.mockRestore());
    } else if (stage === "after content") {
      const commit = s.server.app.models.commitFiles.bind(s.server.app.models);
      const h = vi.spyOn(s.server.app.models, "commitFiles").mockImplementation(async (...args) => {
        await commit(...args);
        throw new Error("Fictional lost content result");
      });
      restorers.push(() => h.mockRestore());
    } else if (stage === "verify") {
      const h = vi
        .spyOn(s.server.app.proposals, "verifyInterviewSubmission")
        .mockRejectedValue(new Error("Fictional verification interruption"));
      restorers.push(() => h.mockRestore());
    } else {
      const h = vi
        .spyOn(s.store, "completeSubmission")
        .mockRejectedValue(new Error("Fictional completion interruption"));
      restorers.push(() => h.mockRestore());
    }
    const result = await s.review.submit({ actor: s.actor, id: s.id, request });
    for (const restore of restorers) restore();
    expect(result.state).toBe("submitting");
    const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
    if (!attempt) throw new Error("No enduring claim");
    const before =
      attempt.proposalNumber === null
        ? null
        : await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
    const wroteContent = before !== null && before !== attempt.baseCommit;
    expect(wroteContent).toBe(!["row", "branch", "after branch"].includes(stage));
    s.time(new Date(START.getTime() + 60_001));
    expect(await recovery().recover(attempt.id)).toBe(true);
    expect(await recovery().recover(attempt.id)).toBe(false);
    const [settled] = await s.server.db.select().from(interviewSubmissionAttempts);
    expect(settled?.state).toBe(wroteContent ? "completed" : "aborted");
    expect(settled?.proposalNumber).toBe(attempt.proposalNumber);
    expect(await s.server.db.select().from(proposals)).toHaveLength(wroteContent ? 1 : 0);
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(wroteContent ? 1 : 0);
    expect(await s.server.db.select().from(proposalEvents)).toHaveLength(wroteContent ? 1 : 0);
    if (wroteContent && attempt.proposalNumber !== null) {
      expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBe(before);
      expect(
        await readInterviewProposalEvidence(s.server.db, attempt.proposalNumber),
      ).toMatchObject({ planHash: attempt.planHash, resultHash: attempt.resultHash });
    }
  });
  // A periodic tick, a status check or a peer process may run recovery in the instant
  // between the durable claim and the producer's next step. The claim carries the producer's
  // first execution lease, so recovery must leave the live attempt alone.
  confirmedTest(
    "recovery right after the durable claim leaves a live, uncrashed submit alone",
    async (request) => {
      const claim = s.store.claimSubmission.bind(s.store);
      let recovered: boolean | undefined;
      const hook = vi.spyOn(s.store, "claimSubmission").mockImplementationOnce(async (...args) => {
        const claimed = await claim(...args);
        recovered = await recovery().recover(claimed.attempt.id);
        return claimed;
      });
      const result = await s.review.submit({ actor: s.actor, id: s.id, request });
      hook.mockRestore();
      expect(recovered).toBe(false);
      expect(result.state).toBe("submitted");
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
        { state: "completed", executionVersion: 1 },
      ]);
      expect((await s.server.db.select().from(interviews))[0]?.status).toBe("submitted");
      expect(await s.server.db.select().from(proposals)).toHaveLength(1);
      expect((await s.current()).needsReconfirmation).toBe(false);
    },
  );
  confirmedTest(
    "a producer lost right after the durable claim is recoverable once the claim's lease expires",
    async (request) => {
      const lost = vi
        .spyOn(s.server.app.proposals, "createInterview")
        .mockRejectedValueOnce(new Error("Fictional producer loss after the claim"));
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      lost.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt) throw new Error("No enduring claim");
      expect(attempt).toMatchObject({
        state: "pending",
        executionVersion: 1,
        proposalNumber: null,
      });
      expect(attempt.executionExpiresAt).toEqual(new Date(START.getTime() + 60_000));
      s.time(new Date(START.getTime() + 59_999));
      expect(await recovery().recover(attempt.id)).toBe(false);
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.state).toBe(
        "pending",
      );
      s.time(new Date(START.getTime() + 60_001));
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
        { id: attempt.id, state: "aborted", executionVersion: 2, proposalNumber: null },
      ]);
      expect(await s.server.db.select().from(proposals)).toHaveLength(0);
      expect((await s.server.db.select().from(interviews))[0]?.status).toBe("active");
    },
  );
  test.each(["cancelled", "expired", "abandoned"] as const)(
    "already committed content completes after %s cleanup without resurrecting access or transcript",
    async (status) => {
      const request = await consent();
      const actual = s.server.app.models.commitFiles.bind(s.server.app.models);
      const fault = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          await actual(...args);
          throw new Error("Fictional post-content interruption");
        });
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fault.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("No actual content reservation");
      const head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
      expect(head).not.toBe(attempt.baseCommit);
      await s.server.db.update(interviews).set({ status }).where(eq(interviews.id, s.id));
      await s.server.db
        .update(interviewSessions)
        .set({ terminalAt: START })
        .where(eq(interviewSessions.interviewId, s.id));
      const policy = defaultAiSettings("claude-installation").retention;
      const days =
        status === "cancelled"
          ? policy.cancelledCleanupDays
          : status === "expired"
            ? policy.expiredCleanupDays
            : policy.abandonedCleanupDays;
      s.time(new Date(START.getTime() + days * 86400000));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
      const pruned = await s.current();
      expect(pruned.contentPrunedAt).not.toBeNull();
      await s.server.db.delete(loginSessions).where(eq(loginSessions.userId, s.owner.userId));
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect((await s.server.db.select().from(interviews))[0]?.status).toBe(status);
      expect(await invitationGrantSource(s.server.db, () => START)(s.owner.userId)).toEqual([]);
      expect(await s.current()).toMatchObject({
        generation: pruned.generation,
        revision: pruned.revision,
        contentPrunedAt: pruned.contentPrunedAt,
        content: pruned.content,
        proposalNumber: attempt.proposalNumber,
      });
      expect((await s.store.readForParticipant(s.id, s.owner.userId)).session).toBeNull();
      await s.store.maintain(s.id, s.owner.userId);
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]).toMatchObject({
        state: "completed",
        intent: null,
        proposalCommit: head,
      });
      expect(
        await readInterviewProposalEvidence(s.server.db, attempt.proposalNumber),
      ).toMatchObject({ planHash: attempt.planHash, resultHash: attempt.resultHash });
    },
  );
  test("the public deterministic flow remains available AI-off and over budget with roleless own-session authority", async () => {
    s.time(new Date(START.getTime() + 60_001));
    await s.server.db
      .update(aiSettings)
      .set({ settings: { ...defaultAiSettings("claude-installation"), enabled: false } })
      .where(eq(aiSettings.id, 1));
    await s.server.db
      .insert(aiInterviewUsage)
      .values({ interviewId: s.id, consumedTokens: 999999999, reservedTokens: 0 })
      .onConflictDoUpdate({
        target: aiInterviewUsage.interviewId,
        set: { consumedTokens: 999999999 },
      });
    const ledger = await s.server.db.select().from(aiInterviewUsage),
      before = await s.server.app.models.resolve("main");
    const headers = { cookie: s.owner.cookie };
    const lease = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/review/writer`,
      headers,
      payload: { takeover: false },
    });
    expect(lease.statusCode, lease.body).toBe(200);
    const writer = InterviewWriter.parse(lease.json().writer);
    const row = await s.current();
    const prepared = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/confirmation/prepare`,
      headers,
      payload: { writer, revision: row.revision },
    });
    expect(prepared.statusCode, prepared.body).toBe(200);
    expect(prepared.headers["cache-control"]).toBe("no-store");
    const version = prepared.json(),
      consent = {
        writer,
        revision: version.revision,
        confirmationId: version.id,
        confirmationHash: version.confirmationHash,
      };
    const confirmed = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/confirmation`,
      headers,
      payload: { ...consent, accepted: true },
    });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    const malformed = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/submit`,
      headers,
      payload: { ...consent, changes: { upsert: [], delete: [] } },
    });
    expect(malformed.statusCode).toBe(400);
    const submitted = await s.server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${s.id}/submit`,
      headers,
      payload: consent,
    });
    expect(submitted.statusCode, submitted.body).toBe(200);
    expect(submitted.json().state).toBe("submitted");
    const receipt = await s.server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${s.id}/submission`,
      headers,
    });
    expect(receipt.statusCode, receipt.body).toBe(200);
    expect(receipt.json()).toEqual(submitted.json());
    expect(receipt.headers["cache-control"]).toBe("no-store");
    const foreign = await sessionFor(s.server, []);
    const hidden = await s.server.app.inject({
      method: "GET",
      url: `/api/v1/interviews/${s.id}/submission`,
      headers: { cookie: foreign.cookie },
    });
    expect(hidden.statusCode).toBe(404);
    expect(await s.server.app.models.resolve("main")).toBe(before);
    expect(await s.server.db.select().from(aiInterviewUsage)).toEqual(ledger);
  });
  test("a forged newest trailer candidate stays private and becomes a finite unresolved outcome without adopting or deleting it", async () => {
    await s.server.db
      .update(loginSessions)
      .set({ expiresAt: new Date(START.getTime() + 90 * 86400000) })
      .where(eq(loginSessions.userId, s.owner.userId));
    const request = await consent();
    const original = s.server.app.models.commitFiles.bind(s.server.app.models);
    const fault = vi
      .spyOn(s.server.app.models, "commitFiles")
      .mockImplementation(async (...args) => {
        await original(...args);
        throw new Error("Fictional post-CAS interruption");
      });
    expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe("submitting");
    fault.mockRestore();
    const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
    if (!attempt?.proposalNumber || !attempt.intent)
      throw new Error("No actual committed candidate");
    const ref = `proposal/${attempt.proposalNumber}`,
      initial = await s.repo.workspace.resolve(ref);
    if (!initial) throw new Error("No actual content commit");
    const forged = await s.repo.workspace.commit({
      ref,
      expectedParent: initial,
      changes: {
        upsert: new Map([["departments/foreign/forged.c4v", 'department foreign "Foreign" {}']]),
      },
      author: { name: "Fictional other author", email: "fictional@example.invalid", date: START },
      message: `Forged candidate\n\nC4visual-Interview: ${s.id}\nC4visual-Interview-Attempt: ${attempt.id}\nC4visual-Interview-Attempt: ${attempt.id}\n`,
    });
    expect(forged.status).toBe("committed");
    s.time(new Date(START.getTime() + 60_001));
    expect(await recovery().recover(attempt.id)).toBe(false);
    expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.state).toBe(
      "pending",
    );
    const principal = await s.actor.principal();
    if (!principal) throw new Error("No live actor");
    await expect(
      s.server.app.proposals.requireReadable(attempt.proposalNumber, {
        principal,
        transport: "interview",
      }),
    ).rejects.toMatchObject({ code: "proposal_not_found" });
    await s.server.db
      .update(interviews)
      .set({ status: "cancelled" })
      .where(eq(interviews.id, s.id));
    await s.server.db
      .update(interviewSessions)
      .set({ terminalAt: START })
      .where(eq(interviewSessions.interviewId, s.id));
    s.time(
      new Date(
        START.getTime() +
          defaultAiSettings("claude-installation").retention.cancelledCleanupDays * 86400000,
      ),
    );
    expect(await recovery().recover(attempt.id)).toBe(false);
    expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
    const [quarantined] = await s.server.db.select().from(interviewSubmissionAttempts);
    expect(quarantined).toMatchObject({
      id: attempt.id,
      state: "quarantined",
      intent: null,
      proposalNumber: attempt.proposalNumber,
      proposalCommit: null,
    });
    expect(await s.repo.workspace.resolve(ref)).toBe(
      forged.status === "committed" ? forged.commit : null,
    );
    expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
    expect(await s.server.db.select().from(proposalEvents)).toHaveLength(0);
    expect(await s.server.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
    await expect(
      s.server.app.proposals.requireReadable(attempt.proposalNumber, {
        principal,
        transport: "interview",
      }),
    ).rejects.toMatchObject({ code: "proposal_not_found" });
    expect(await s.actor.principal()).not.toBeNull(); // Login is live independently of the terminal interview grant.
    expect(
      await new InterviewSubmissionService({ ...s.review.options, recovery: recovery() }).status(
        s.actor,
        s.id,
      ),
    ).toEqual({
      state: "unresolved",
      attemptId: attempt.id,
      reason: "recovery_evidence_unavailable",
    });
    expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
  });
  confirmedTest(
    "a producer delayed after actual content CAS cannot append duplicate metadata after another execution recovered it",
    async (request) => {
      let entered!: () => void, release!: () => void;
      const reached = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        held = new Promise<void>((resolve) => {
          release = resolve;
        });
      const actual = s.server.app.models.commitFiles.bind(s.server.app.models);
      const fault = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          const result = await actual(...args);
          entered();
          await held;
          return result;
        });
      const submission = track(s.review.submit({ actor: s.actor, id: s.id, request }));
      let head: string | null = null;
      try {
        await reached;
        const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
        if (!attempt?.proposalNumber) throw new Error("No actual content reservation");
        head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
        expect(head).not.toBe(attempt.baseCommit);
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
        s.time(new Date(START.getTime() + 60_001));
        expect(await recovery().recover(attempt.id)).toBe(true);
        expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.state).toBe(
          "completed",
        );
        expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
        expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
      } finally {
        release();
        fault.mockRestore();
      }
      expect((await submission).state).toBe("submitted");
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
      expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
      expect((await s.server.db.select().from(proposals))[0]?.headCommit).toBe(head);
    },
  );
  confirmedTest(
    "the recovery sweep visits pending attempts once across a page boundary",
    async (request) => {
      await s.review.submit({ actor: s.actor, id: s.id, request });
      const [interview] = await s.server.db
        .select()
        .from(interviews)
        .where(eq(interviews.id, s.id));
      const [session] = await s.server.db
        .select()
        .from(interviewSessions)
        .where(eq(interviewSessions.interviewId, s.id));
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!interview || !session || !attempt)
        throw new Error("Missing submitted interview fixture");
      const ids = Array.from({ length: 51 }, () => randomUUID());
      await s.server.db.insert(interviews).values(ids.map((id) => ({ ...interview, id })));
      await s.server.db
        .insert(interviewSessions)
        .values(ids.map((interviewId) => ({ ...session, interviewId })));
      await s.server.db.insert(interviewSubmissionAttempts).values(
        ids.map((id) => ({
          ...attempt,
          id,
          interviewId: id,
          state: "pending" as const,
          proposalNumber: null,
          proposalCommit: null,
          completedAt: null,
        })),
      );
      const sweep = recovery();
      const recover = vi.spyOn(sweep, "recover").mockResolvedValue(false);
      const backfill = vi.spyOn(sweep, "backfill");
      expect(await sweep.run()).toBe(0);
      expect(recover.mock.calls.map(([id]) => id)).toEqual(ids.sort());
      expect(backfill).not.toHaveBeenCalled();
    },
  );
  confirmedTest(
    "completed legacy evidence is backfilled from the real initial commit after closure, then survives intent cleanup and retry",
    async (request) => {
      const result = await s.review.submit({ actor: s.actor, id: s.id, request });
      if (result.state !== "submitted") throw new Error("No actual completed proposal");
      const initial = await readInterviewProposalEvidence(s.server.db, result.proposalNumber);
      expect(initial).not.toBeNull();
      const sweep = recovery();
      const recover = vi.spyOn(sweep, "recover");
      const backfill = vi.spyOn(sweep, "backfill");
      const queries = vi.spyOn(s.server.client, "query");
      expect(await sweep.run()).toBe(0);
      expect(queries).toHaveBeenCalledTimes(1);
      expect(recover).not.toHaveBeenCalled();
      expect(backfill).not.toHaveBeenCalled();
      queries.mockRestore();
      await s.server.db
        .delete(interviewProposalEvidence)
        .where(eq(interviewProposalEvidence.attemptId, result.attemptId));
      const closed = await s.server.app.inject({
        method: "POST",
        url: `/api/v1/proposals/${result.proposalNumber}/decline`,
        headers: { cookie: s.admin.cookie },
        payload: { reason: "Fictional review complete" },
      });
      expect(closed.statusCode, closed.body).toBe(200);
      expect(await s.repo.workspace.resolve(`proposal/${result.proposalNumber}`)).toBeNull();
      expect(await sweep.run()).toBe(1);
      expect(backfill).toHaveBeenCalledTimes(1);
      expect(recover).not.toHaveBeenCalled();
      expect(await sweep.run()).toBe(0);
      expect(backfill).toHaveBeenCalledTimes(1);
      expect(await readInterviewProposalEvidence(s.server.db, result.proposalNumber)).toEqual(
        initial,
      );
      const [proposal] = await s.server.db.select().from(proposals);
      if (!proposal?.closedAt) throw new Error("No actual closure timestamp");
      const deadline =
        proposal.closedAt.getTime() +
        defaultAiSettings("claude-installation").retention.closedProposalTranscriptDays * 86400000;
      await s.server.db
        .update(loginSessions)
        .set({ expiresAt: new Date(deadline + 86400000) })
        .where(eq(loginSessions.userId, s.owner.userId));
      s.time(new Date(deadline - 1));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
      s.time(new Date(deadline));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.intent).toBeNull();
      expect(await readInterviewProposalEvidence(s.server.db, result.proposalNumber)).toEqual(
        initial,
      );
      expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
    },
  );
  confirmedTest(
    "completed legacy evidence is not backfilled when the attempt's base commit is not the plan's",
    async (request) => {
      const result = await s.review.submit({ actor: s.actor, id: s.id, request });
      if (result.state !== "submitted") throw new Error("No actual completed proposal");
      await s.server.db
        .delete(interviewProposalEvidence)
        .where(eq(interviewProposalEvidence.attemptId, result.attemptId));
      await s.server.db
        .update(interviewSubmissionAttempts)
        .set({ baseCommit: "f".repeat(40) })
        .where(eq(interviewSubmissionAttempts.id, result.attemptId));
      expect(await recovery().backfill(result.attemptId)).toBe(false);
      expect(await readInterviewProposalEvidence(s.server.db, result.proposalNumber)).toBeNull();
    },
  );
  confirmedTest(
    "a missing historical proposal row gets finite raw cleanup and a surviving explicit unavailable marker",
    async (request) => {
      const result = await s.review.submit({ actor: s.actor, id: s.id, request });
      if (result.state !== "submitted") throw new Error("No actual completed proposal");
      const [before] = await s.server.db.select().from(interviewSubmissionAttempts);
      await s.server.db
        .delete(interviewProposalEvidence)
        .where(eq(interviewProposalEvidence.attemptId, result.attemptId));
      await s.server.db.delete(proposals).where(eq(proposals.number, result.proposalNumber));
      expect(await recovery().backfill(result.attemptId)).toBe(false);
      const terminal = (await s.current()).terminalAt;
      if (!terminal) throw new Error("No durable submission time");
      const deadline =
        terminal.getTime() +
        defaultAiSettings("claude-installation").retention.closedProposalTranscriptDays * 86400000;
      await s.server.db
        .update(loginSessions)
        .set({ expiresAt: new Date(deadline + 86400000) })
        .where(eq(loginSessions.userId, s.owner.userId));
      s.time(new Date(deadline - 1));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
      s.time(new Date(deadline));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
      const row = await s.current(),
        [after] = await s.server.db.select().from(interviewSubmissionAttempts);
      expect(after).toMatchObject({
        state: "completed",
        intent: null,
        proposalNumber: result.proposalNumber,
        proposalCommit: result.commit,
        confirmationHash: before?.confirmationHash,
        planHash: before?.planHash,
        resultHash: before?.resultHash,
      });
      expect(row.replanIssues).toEqual([
        { kind: "replan", reason: "submission_evidence_unavailable" },
      ]);
      expect(await readInterviewProposalEvidence(s.server.db, result.proposalNumber)).toBeNull();
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
      expect((await s.current()).replanIssues).toEqual(row.replanIssues);
      expect((await s.current()).revision).toBe(row.revision);
      expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
    },
  );
  describe("typed process evidence after transcript retention", () => {
    let accepted: { attemptId: string; proposalNumber: number; commit: string };
    beforeEach(async () => {
      const row = await s.current();
      const drafted = await s.drafts.correct({
        actor: s.actor,
        id: s.id,
        writer: s.writer,
        revision: row.revision,
        requestId: randomUUID(),
        change: { description: choiceDescription },
      });
      expect(drafted.processSummaries[0]).toMatchObject({ approximate: false });
      const request = await consent(),
        result = await s.review.submit({ actor: s.actor, id: s.id, request });
      if (result.state !== "submitted") throw new Error("No actual process proposal");
      accepted = result;
    });
    test("the exact unsupported statement and the real XOR process summary survive closure, prune, and new service reads", async () => {
      const evidence = await readInterviewProposalEvidence(s.server.db, accepted.proposalNumber);
      if (!evidence || "state" in evidence) throw new Error("No verified real-process evidence");
      expect(evidence.processSummaries[0]).toMatchObject({
        process: "process:choice",
        approximate: false,
        openPoints: [{ kind: "unsupported", reason: "loop", statement: "Repeat after approval" }],
      });
      const closed = await s.server.app.inject({
        method: "POST",
        url: `/api/v1/proposals/${accepted.proposalNumber}/decline`,
        headers: { cookie: s.admin.cookie },
        payload: { reason: "Fictional process review" },
      });
      expect(closed.statusCode, closed.body).toBe(200);
      const [proposal] = await s.server.db.select().from(proposals);
      if (!proposal?.closedAt) throw new Error("Missing actual close time");
      s.time(
        new Date(
          proposal.closedAt.getTime() +
            defaultAiSettings("claude-installation").retention.closedProposalTranscriptDays *
              86400000,
        ),
      );
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.intent).toBeNull();
      expect(await recovery().backfill(accepted.attemptId)).toBe(false);
      expect(await readInterviewProposalEvidence(s.server.db, accepted.proposalNumber)).toEqual(
        evidence,
      );
      const listed = await s.server.app.proposals.list();
      const retained = (
        await readInterviewProposalListEvidence(s.server.db, [accepted.proposalNumber])
      ).get(accepted.proposalNumber);
      if (retained === undefined)
        throw new Error("Retained list names disappeared with the transcript");
      const projected = interviewProposalSummaries(
        retained.evidence.summaries,
        retained.evidence.findings?.names ?? {},
        retained.evidence.processSummaries,
      );
      expect(
        listed.proposals.find((proposal) => proposal.number === accepted.proposalNumber)
          ?.changeSummary,
      ).toEqual({ summaries: projected.slice(0, 2), count: projected.length });
      const line = projected.find((summary) => summary.op === "setLanePerformer");
      expect(line).toMatchObject({ params: { processName: "Choice", laneName: "Clerk" } });
      expect(await readInterviewProposalEvidence(s.server.db, accepted.proposalNumber)).toEqual(
        evidence,
      );
    });
    test("a valid-looking fabricated approximation flag cannot replace the hash-bound real process summary", async () => {
      const evidence = await readInterviewProposalEvidence(s.server.db, accepted.proposalNumber);
      if (!evidence || "state" in evidence) throw new Error("No verified real-process evidence");
      await s.server.db
        .update(interviewProposalEvidence)
        .set({
          evidence: {
            ...evidence,
            processSummaries: evidence.processSummaries.map((summary) => ({
              ...summary,
              approximate: !summary.approximate,
            })),
          },
        })
        .where(eq(interviewProposalEvidence.attemptId, accepted.attemptId));
      await expect(
        readInterviewProposalEvidence(s.server.db, accepted.proposalNumber),
      ).rejects.toMatchObject({ code: "conflict", details: { reason: "evidence_unavailable" } });
      expect(
        (await readInterviewProposalListEvidence(s.server.db, [accepted.proposalNumber])).has(
          accepted.proposalNumber,
        ),
      ).toBe(false);
      const listed = await s.server.app.proposals.list();
      const summaries = listed.proposals.find(
        (proposal) => proposal.number === accepted.proposalNumber,
      )?.changeSummary?.summaries;
      expect(summaries).toEqual(evidence.summaries.slice(0, 2));
    });
  });
  describe("background recovery shutdown", () => {
    let peer: Awaited<ReturnType<typeof startServer>>, tick: (() => void) | undefined;
    let pendingId: string, unclaimedId: string, closing!: Promise<void>;
    beforeEach(async () => {
      clock = START;
      const request = await consent(),
        actual = s.server.app.models.commitFiles.bind(s.server.app.models);
      const fault = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          await actual(...args);
          throw new Error("Fictional post-CAS interruption");
        });
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fault.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts),
        row = await s.current();
      if (!attempt?.intent) throw new Error("No real pending intent");
      pendingId = attempt.id;
      const owner = randomUUID(),
        identity = randomUUID();
      unclaimedId = "ffffffff-ffff-4fff-bfff-ffffffffffff";
      // A second durable SQL fixture reuses the actual verified intent; it must never be admitted.
      await s.server.db.insert(users).values({
        id: owner,
        provider: "test",
        subject: owner,
        displayName: attempt.intent.author.name.slice("C4visual AI on behalf of ".length),
        email: attempt.intent.author.email,
      });
      await s.server.db.insert(interviews).values({
        id: identity,
        userId: owner,
        department: "sales",
        status: "submitting",
        invitedBy: s.admin.userId,
        createdAt: START,
        updatedAt: START,
        expiresAt: new Date(START.getTime() + 14 * 86400000),
      });
      await s.server.db.insert(interviewSessions).values({ ...row, interviewId: identity });
      await s.server.db.insert(interviewSubmissionAttempts).values({
        ...attempt,
        id: unclaimedId,
        interviewId: identity,
        proposalNumber: null,
        executionTokenHash: hashToken("fictional-second-execution"),
        executionExpiresAt: new Date(START.getTime() + 60_000),
      });
      expect(pendingId < unclaimedId).toBe(true);
      let enteredClosing!: () => void;
      closing = new Promise<void>((resolve) => {
        enteredClosing = resolve;
      });
      const interval = globalThis.setInterval.bind(globalThis);
      const capture = vi
        .spyOn(globalThis, "setInterval")
        .mockImplementation((...args: Parameters<typeof setInterval>) => {
          if (args[0].toString().includes("recoverSubmissions"))
            tick = () => {
              args[0](undefined);
            };
          return interval(...args);
        });
      try {
        peer = await startServer({
          database: s.server,
          config: {
            repoPath: s.repo.repoPath,
            ai: { apiKey: null, defaultModel: "claude-installation" },
          },
          deps: { workspace: s.repo.workspace, now: () => clock },
          routes: (app) => {
            app.addHook("preClose", async () => {
              enteredClosing();
            });
          },
        });
        await peer.app.ready();
      } finally {
        capture.mockRestore();
      }
      if (!tick) throw new Error("No actual recovery timer captured");
    });
    let clock = START;
    test("preClose stops at the held current replay and leaves the next durable attempt unclaimed", async () => {
      let entered!: () => void, release!: () => void;
      const reached = new Promise<void>((resolve) => {
          entered = resolve;
        }),
        held = new Promise<void>((resolve) => {
          release = resolve;
        });
      const pool = peer.app.interviewDrafts.options.pool,
        actual = pool.replayInterviewOperations.bind(pool);
      const hook = vi
        .spyOn(pool, "replayInterviewOperations")
        .mockImplementation(async (...args) => {
          const result = await actual(...args);
          entered();
          await held;
          return result;
        });
      clock = new Date(START.getTime() + 60_001);
      tick?.();
      let close: Promise<void> | undefined;
      try {
        await reached;
        expect(
          (
            await s.server.db
              .select()
              .from(interviewSubmissionAttempts)
              .where(eq(interviewSubmissionAttempts.id, pendingId))
          )[0]?.executionVersion,
        ).toBe(2);
        expect(
          (
            await s.server.db
              .select()
              .from(interviewSubmissionAttempts)
              .where(eq(interviewSubmissionAttempts.id, unclaimedId))
          )[0]?.executionVersion,
        ).toBe(1);
        close = peer.app.close();
        await closing;
      } finally {
        release();
        hook.mockRestore();
      }
      await close;
      expect(
        (
          await s.server.db
            .select()
            .from(interviewSubmissionAttempts)
            .where(eq(interviewSubmissionAttempts.id, unclaimedId))
        )[0],
      ).toMatchObject({ state: "pending", executionVersion: 1 });
    });
  });
  confirmedTest(
    "interrupted recovery rolls its own metadata back and a fresh service repeats it without another content commit",
    async (request) => {
      const commit = s.server.app.models.commitFiles.bind(s.server.app.models);
      const initial = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          await commit(...args);
          throw new Error("Fictional lost CAS result");
        });
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      initial.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("No actual content candidate");
      const head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
      expect(head).not.toBe(attempt.baseCommit);
      s.time(new Date(START.getTime() + 60_001));
      const fault = interruptMetadata("event");
      expect(await recovery().recover(attempt.id)).toBe(false);
      fault.restore();
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(0);
      expect(await s.server.db.select().from(proposalEvents)).toHaveLength(0);
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.state).toBe(
        "pending",
      );
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect(await recovery().recover(attempt.id)).toBe(false);
      expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBe(head);
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
      expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
    },
  );
  describe("cold startup recovery", () => {
    let attempt: typeof interviewSubmissionAttempts.$inferSelect | undefined;
    let head: string | null;
    let peer: Awaited<ReturnType<typeof startServer>>;
    beforeEach(async () => {
      const request = await consent(),
        actual = s.server.app.models.commitFiles.bind(s.server.app.models);
      const fault = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          await actual(...args);
          throw new Error("Fictional lost CAS result");
        });
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fault.mockRestore();
      [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("No real interrupted proposal");
      head = await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`);
      expect(head).not.toBe(attempt.baseCommit);
      peer = await startServer({
        database: s.server,
        config: {
          repoPath: s.repo.repoPath,
          ai: { apiKey: null, defaultModel: "claude-installation" },
        },
        deps: {
          workspace: s.repo.workspace,
          now: () => new Date(START.getTime() + 60_001),
          // A cold peer: its own pool, not started yet, instead of the file's shared one.
          compilePool: new CompilePool({ size: 1 }),
        },
      });
    });
    test("startup recovers an expired execution before generic reconcile can classify its actual partial proposal", async () => {
      if (!attempt?.proposalNumber) throw new Error("No real interrupted proposal");
      expect(peer.app.interviewDrafts.options.pool.stats.completed).toBe(0);
      expect(peer.app.interviewDrafts.options.pool.stats.workers).toBe(0);
      await peer.app.ready(); // Construction alone deliberately does not execute startup hooks.
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]).toMatchObject({
        id: attempt.id,
        state: "completed",
        proposalCommit: head,
      });
      expect(await s.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).toBe(head);
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
      expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
      expect(await peer.app.proposals.reconcile()).toEqual({ deleted: [], closed: [] });
      await peer.app.close();
    });
  });
  confirmedTest(
    "a completion refuses an operation batch stored for another commit and keeps the attempt pending",
    async (request) => {
      const verify = s.server.app.proposals.verifyInterviewSubmission.bind(s.server.app.proposals);
      const hook = vi
        .spyOn(s.server.app.proposals, "verifyInterviewSubmission")
        .mockImplementationOnce(async (attemptId, commit, execution) => {
          const verified = await verify(attemptId, commit, execution);
          const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
          if (!attempt) throw new Error("No enduring claim");
          // The batch changes between the proof and the completion's transaction.
          await s.server.db.update(proposalOperations).set({ commit: attempt.baseCommit });
          return verified;
        });
      const result = await s.review.submit({ actor: s.actor, id: s.id, request });
      hook.mockRestore();
      expect(result.state).toBe("submitting");
      expect(await s.server.db.select().from(interviewSubmissionAttempts)).toMatchObject([
        { state: "pending", proposalCommit: null },
      ]);
      expect(await s.server.db.select().from(interviewProposalEvidence)).toEqual([]);
    },
  );
  confirmedTest(
    "a missing branch is restored only to its verified existing content commit with exact metadata",
    async (request) => {
      const fault = vi
        .spyOn(s.server.app.proposals, "verifyInterviewSubmission")
        .mockRejectedValueOnce(new Error("Fictional interruption before verification"));
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fault.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts),
        [proposal] = await s.server.db.select().from(proposals);
      if (!attempt?.proposalNumber || !proposal) throw new Error("No actual content/metadata");
      expect(proposal.headCommit).not.toBe(attempt.baseCommit);
      expect((await s.repo.workspace.deleteBranch(proposal.ref, proposal.headCommit)).status).toBe(
        "deleted",
      );
      expect(await s.repo.workspace.readCommit(proposal.headCommit)).not.toBeNull();
      s.time(new Date(START.getTime() + 60_001));
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect(await s.repo.workspace.resolve(proposal.ref)).toBe(proposal.headCommit);
      expect(await s.server.db.select().from(proposalOperations)).toHaveLength(1);
      expect(await s.server.db.select().from(proposalEvents)).toHaveLength(1);
    },
  );
  describe("enduring reserved proposal numbers", () => {
    let reserved: number;
    beforeEach(async () => {
      const request = await consent(),
        fault = vi
          .spyOn(s.server.app.models, "commitFiles")
          .mockRejectedValueOnce(new Error("Fictional pre-content failure"));
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fault.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("No actual reservation");
      reserved = attempt.proposalNumber;
      s.time(new Date(START.getTime() + 60_001));
      expect(await recovery().recover(attempt.id)).toBe(true);
      expect(await s.server.db.select().from(proposals)).toHaveLength(0);
      expect(await s.repo.workspace.resolve(`proposal/${reserved}`)).toBeNull();
      await s.server.db.execute(
        sql`select setval(pg_get_serial_sequence('proposals','number'), ${reserved}, false)`,
      );
    });
    test.each(["ordinary create", "push registration"] as const)(
      "%s skips a consumed number even when its row and branch are absent",
      async (kind) => {
        const base = await s.server.app.models.resolve("main");
        if (!base) throw new Error("No base");
        const text =
          'department sales "Sales" { role clerk "Clerk" {} role ordinary "Ordinary" {} }';
        let number: number;
        if (kind === "ordinary create") {
          const response = await s.server.app.inject({
            method: "POST",
            url: "/api/v1/proposals",
            headers: { cookie: s.admin.cookie },
            payload: {
              title: "Fictional ordinary proposal",
              target: "main",
              baseCommit: base,
              origin: "editor",
              changes: { upsert: [{ path: DSL, content: text }], delete: [] },
            },
          });
          expect(response.statusCode, response.body).toBe(201);
          number = response.json().number;
        } else {
          const branch = "proposal/imported";
          expect((await s.repo.workspace.createBranch(branch, base)).status).toBe("created");
          const written = await s.repo.workspace.commit({
            ref: branch,
            expectedParent: base,
            changes: { upsert: new Map([[DSL, text]]) },
            author: { name: "Fictional pusher", email: "fictional@example.invalid", date: START },
            message: "Fictional imported proposal",
          });
          if (written.status !== "committed")
            throw new Error("Actual pushed-branch fixture did not commit");
          const principal = principalFromAuth(
            await loadAuthContext(s.server.db, s.admin.userId, "session"),
            "git",
          );
          const registered = await s.server.app.proposals.recordPush({
            principal,
            transport: "git",
            plan: {
              branch,
              old: null,
              head: written.commit,
              kind: "create",
              number: null,
              target: "main",
              base,
              paths: [DSL],
              title: "Fictional imported proposal",
              description: "",
            },
          });
          number = registered.number;
        }
        expect(number).toBeGreaterThan(reserved);
        expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]).toMatchObject({
          state: "aborted",
          proposalNumber: reserved,
        });
        expect((await s.server.db.select().from(proposals))[0]?.number).toBe(number);
      },
    );
  });
  describe("receipt lifetime after real proposal closure", () => {
    let result: { state: "submitted"; attemptId: string; proposalNumber: number; commit: string },
      request: Awaited<ReturnType<typeof consent>>;
    startEachFrom(async () => {
      request = await consent();
      const submitted = await s.review.submit({ actor: s.actor, id: s.id, request });
      if (submitted.state !== "submitted") throw new Error("No actual proposal");
      result = submitted;
    });
    // Only reviewers close an interview proposal: a merge or a decline, never the
    // participant's withdrawal.
    test.each(["merged", "declined"] as const)(
      "%s keeps the original receipt and lifetime uniqueness",
      async (status) => {
        let response: { readonly statusCode: number; readonly body: string };
        if (status === "merged") {
          response = await s.server.app.inject({
            method: "POST",
            url: `/api/v1/proposals/${result.proposalNumber}/merge`,
            headers: { cookie: s.admin.cookie },
            payload: {
              expectedHead: result.commit,
              expectedTargetHead: await s.server.app.models.resolve("main"),
            },
          });
        } else {
          response = await s.server.app.inject({
            method: "POST",
            url: `/api/v1/proposals/${result.proposalNumber}/decline`,
            headers: { cookie: s.admin.cookie },
            payload: { reason: "Closed by a reviewer" },
          });
        }
        expect(response.statusCode, response.body).toBe(200);
        expect((await s.server.db.select().from(proposals))[0]?.status).toBe(status);
        expect(await s.review.submit({ actor: s.actor, id: s.id, request })).toEqual(result);
        expect(await s.server.db.select().from(interviewSubmissionAttempts)).toHaveLength(1);
        expect(await s.server.db.select().from(proposals)).toHaveLength(1);
        expect(
          await readInterviewProposalEvidence(s.server.db, result.proposalNumber),
        ).not.toBeNull();
      },
    );
  });
  test.each(["current", "migrated0018"] as const)(
    "logical expiry of an unresolved submitting attempt reaches finite quarantine without an artificial terminal transition (%s)",
    async (kind) => {
      await s.server.db
        .update(loginSessions)
        .set({ expiresAt: new Date(START.getTime() + 180 * 86400000) })
        .where(eq(loginSessions.userId, s.owner.userId));
      const request = await consent(),
        actual = s.server.app.models.commitFiles.bind(s.server.app.models);
      const fault = vi
        .spyOn(s.server.app.models, "commitFiles")
        .mockImplementation(async (...args) => {
          await actual(...args);
          throw new Error("Fictional lost CAS response");
        });
      expect((await s.review.submit({ actor: s.actor, id: s.id, request })).state).toBe(
        "submitting",
      );
      fault.mockRestore();
      const [attempt] = await s.server.db.select().from(interviewSubmissionAttempts);
      if (!attempt?.proposalNumber) throw new Error("No real pending content");
      if (kind === "migrated0018")
        await s.server.db
          .update(interviewSubmissionAttempts)
          .set({ executionVersion: 0, executionTokenHash: null, executionExpiresAt: null })
          .where(eq(interviewSubmissionAttempts.id, attempt.id));
      const ref = `proposal/${attempt.proposalNumber}`,
        head = await s.repo.workspace.resolve(ref);
      if (!head || head === attempt.baseCommit) throw new Error("Actual content was not committed");
      const unverified = await s.repo.workspace.commit({
        ref,
        expectedParent: head,
        changes: {
          upsert: new Map([[DSL, 'department sales "Sales" { role foreign "Unaccepted" {} }']]),
        },
        author: { name: "Fictional other writer", email: "fictional@example.invalid", date: START },
        message: `Unaccepted content\n\nC4visual-Interview: ${s.id}\nC4visual-Interview-Attempt: ${attempt.id}\n`,
      });
      expect(unverified.status).toBe("committed");
      const row = await s.current(),
        retention = defaultAiSettings("claude-installation").retention;
      const expiry = Math.min(
        row.firstStartedAt.getTime() + retention.activeAbsoluteExpiryDays * 86400000,
        row.lastParticipantActivityAt.getTime() + retention.activeInactivityDays * 86400000,
      );
      s.time(new Date(expiry));
      expect(await recovery().recover(attempt.id)).toBe(false);
      expect((await s.server.db.select().from(interviews))[0]?.status).toBe("submitting");
      expect((await s.store.readForParticipant(s.id, s.owner.userId)).session).toBeNull();
      expect(
        (await s.server.db.select().from(interviewSubmissionAttempts))[0]?.executionVersion,
      ).toBe(kind === "migrated0018" ? 1 : 2);
      const deadline = expiry + retention.expiredCleanupDays * 86400000;
      s.time(new Date(deadline - 1));
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(false);
      expect(
        (await s.server.db.select().from(interviewSubmissionAttempts))[0]?.intent,
      ).not.toBeNull();
      s.time(new Date(deadline));
      expect(await s.actor.principal()).not.toBeNull();
      expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
      expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]).toMatchObject({
        state: "quarantined",
        intent: null,
        proposalNumber: attempt.proposalNumber,
        proposalCommit: null,
      });
      expect((await s.server.db.select().from(interviews))[0]?.status).toBe("expired");
      expect((await s.current()).terminalAt).toEqual(new Date(expiry));
      expect(await s.repo.workspace.resolve(ref)).toBe(
        unverified.status === "committed" ? unverified.commit : null,
      );
    },
  );
});

test("new displayed findings require fresh consent even when architecture edits have the same plan hash", async () => {
  const changed = await s.correction(
    [
      {
        op: "addLocalSystem",
        department: "org:sales",
        id: "sheet",
        name: "Shadow Sheet",
        category: "excel",
      },
    ],
    (await s.current()).revision,
  );
  expect(changed.statusCode, changed.body).toBe(200);
  const request = await consent(),
    frozen = (await s.current()).confirmation;
  if (!frozen) throw new Error("Actual consent missing");
  expect(
    frozen.intent.draft?.preview.findings?.current.some(
      (finding) => finding.code === "C4V-LOC-002",
    ),
  ).toBe(false);
  const main = await s.server.app.models.resolve("main");
  if (!main) throw new Error("No actual main");
  await writeCommit(s.repo.repoPath, {
    ref: "main",
    parent: main,
    files: { "catalog/sheet.c4v": 'system sheet_catalog "Shadow Sheet" { owner sales }' },
  });
  const result = await s.review.submit({ actor: s.actor, id: s.id, request });
  expect(result.state).toBe("reconfirmation_required");
  if (result.state !== "reconfirmation_required") throw new Error(JSON.stringify(result));
  expect(result.confirmation.planHash).toBe(frozen.planHash);
  expect(result.confirmation.preview.findings?.current).toEqual(
    expect.arrayContaining([expect.objectContaining({ code: "C4V-LOC-002" })]),
  );
  expect(result.confirmation.confirmationHash).not.toBe(frozen.confirmationHash);
  expect(result.confirmation.confirmedAt).toBeNull();
  expect(await s.server.db.select().from(interviewSubmissionAttempts)).toHaveLength(0);
});

test("new finding evidence remains hash-verified after actual closed-proposal intent pruning", async () => {
  const corrected = await s.correction(
    [
      {
        op: "addLocalSystem",
        department: "org:sales",
        id: "retained_sheet",
        name: "Retained sheet",
        category: "excel",
      },
    ],
    (await s.current()).revision,
  );
  expect(corrected.statusCode, corrected.body).toBe(200);
  const request = await consent(),
    original = (await s.current()).confirmation?.intent.draft?.preview.findings;
  expect(original?.introduced.some((finding) => finding.code === "C4V-LOC-001")).toBe(true);
  const sent = await s.review.submit({ actor: s.actor, id: s.id, request });
  expect(sent.state).toBe("submitted");
  if (sent.state !== "submitted") throw new Error(JSON.stringify(sent));
  expect(await readInterviewProposalEvidence(s.server.db, sent.proposalNumber)).toMatchObject({
    findings: original,
  });
  const closed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${sent.proposalNumber}/decline`,
    headers: { cookie: s.admin.cookie },
    payload: { reason: "Fictional retention control" },
  });
  expect(closed.statusCode, closed.body).toBe(200);
  const [proposal] = await s.server.db
    .select()
    .from(proposals)
    .where(eq(proposals.number, sent.proposalNumber));
  if (!proposal?.closedAt) throw new Error("Actual proposal close timestamp missing");
  s.time(
    new Date(
      proposal.closedAt.getTime() +
        defaultAiSettings("claude-installation").retention.closedProposalTranscriptDays * 86400000,
    ),
  );
  expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
  expect((await s.server.db.select().from(interviewSubmissionAttempts))[0]?.intent).toBeNull();
  expect((await s.current()).contentPrunedAt).not.toBeNull();
  expect(await readInterviewProposalEvidence(s.server.db, sent.proposalNumber)).toMatchObject({
    findings: original,
  });
});
