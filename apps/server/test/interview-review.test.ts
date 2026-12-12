import { randomUUID } from "node:crypto";
import { InterviewWriter } from "@c4visual/api-contract";
import type { InterviewOperation, ProcessDescription } from "@c4visual/model";
import { eq, sql } from "drizzle-orm";
import { beforeAll, beforeEach, expect, test, vi } from "vitest";

import { defaultAiSettings } from "../src/ai/defaults.ts";
import { draftIntentHash } from "../src/ai/interview-draft-plan.ts";
import type { InterviewDraftActor } from "../src/ai/interview-drafts.ts";
import { InterviewSubmissionService } from "../src/ai/interview-submit.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { hashToken, resolveSession } from "../src/auth/sessions.ts";
import {
  aiSettings,
  interviewProposalEvidence,
  interviewSessions,
  interviewSubmissionAttempts,
  sessions as loginSessions,
  proposalEvents,
  proposals,
  roleAssignments,
  users,
} from "../src/db/schema.ts";
import { type RepositoryCopy, useSeededRepository } from "./git-seed.ts";
import {
  restoreTables,
  sessionFor,
  snapshotTables,
  type TestServer,
  useTestServer,
} from "./helpers.ts";
import { draftThroughAgent } from "./interview-agent-draft.ts";

const DSL = "departments/sales/sales.c4v";
const BASE = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/data.c4v": 'transactionData order "Order" {} masterData customer "Customer" {}',
  [DSL]:
    'department sales "Sales" { role clerk "Clerk" {} process anfrage "Anfrage bearbeiten" { step a "A" { manual } } }',
};
const seeded = useSeededRepository([{ ref: "main", parent: null, files: BASE }], {
  answerRepeats: true,
  followRefs: true,
});
const startServer = useTestServer({ warm: true, compiles: true });
const START = new Date("2026-11-09T00:00:00Z");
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
    payload: {
      userId: owner.userId,
      department: "org:sales",
      focus: { areas: ["process-review"], note: "Angebote zuerst" },
      process: "process:anfrage",
    },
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

let s: ReturnType<typeof setup>;
let number: number;
let arranged: { readonly repoPath: string; readonly rows: string; readonly ids: Arranged };
const TEXT = "// Author's free-text note\n";
const MESSAGE = "Private fictional transcript";
const SHIP = "Versand: Zuständigkeit klären";
const INDEPENDENT_BPMN = "departments/sales/processes/independent.bpmn";
const LANE_NAMES = [
  { id: "Lane", name: "Vertriebsinnendienst" },
  { id: "Ship", name: SHIP },
];
/** The lane labels the evidence of a process carries. */
function laneNamesOf(
  data: { evidence: { processSummaries: { process: string }[] } },
  process: string,
) {
  return (
    data.evidence.processSummaries.find((summary) => summary.process === process) as
      | { laneNames?: unknown }
      | undefined
  )?.laneNames;
}
// Every test starts from one submitted interview proposal: arranged once through the real drafts
// and submit, then copied into each test's own repository and database. Arranging it in
// every test took most of the test's 5 s on a loaded machine. One step per hook, on one server:
// the invited owner, the two drafted processes, the agent's free text with the
// transcript, then the submit. As one hook they took 7.0–8.6 s of its 10 s beside two other runs.
let ids: Arranged;
beforeAll(async () => {
  const repo = await seeded().copy({ forFile: true });
  const served = await serve(repo);
  ids = await arrange(served.server);
  s = setup(served, repo, ids);
});
beforeAll(async () => {
  const drafted = await s.drafts.correct({
    actor: s.actor,
    id: s.id,
    writer: s.writer,
    revision: 0,
    requestId: randomUUID(),
    change: { description: choiceDescription },
  });
  // Every reaching writer hands over: the drafted XOR is not approximate.
  expect(drafted.processSummaries[0]?.approximate).toBe(false);
  const independent = await s.drafts.correct({
    actor: s.actor,
    id: s.id,
    writer: s.writer,
    revision: (await s.current()).revision,
    requestId: randomUUID(),
    change: {
      description: {
        ...choiceDescription,
        id: "independent",
        name: "Independent groups",
        openPoints: [],
        // Two named lanes, as in a recorded lifecycle capture.
        lanes: [
          { id: "Lane", name: "Vertriebsinnendienst", performer: "role:sales.clerk" },
          { id: "Ship", name: SHIP, performer: "org:sales" },
        ],
        nodes: choiceDescription.nodes.map((node) =>
          node.id === "B" && node.kind === "task"
            ? { ...node, links: { manual: true, writes: ["data:customer"] } }
            : node.id === "Read" || node.id === "End"
              ? { ...node, lane: "Ship" }
              : node,
        ),
      },
    },
  });
  expect(
    independent.processSummaries.find((summary) => summary.process === "process:independent")
      ?.approximate,
  ).toBe(false);
});
beforeAll(async () => {
  const fallback = await draftThroughAgent(
    s,
    [
      {
        op: "writeDepartmentText",
        path: "departments/sales/notes.c4v",
        mode: "create",
        text: TEXT,
      },
    ],
    (await s.current()).revision,
  );
  expect(fallback).toMatchObject([{ ok: true }]);
  const current = await s.current();
  await s.server.db
    .update(interviewSessions)
    .set({
      content: {
        ...current.content,
        transcript: [
          {
            id: randomUUID(),
            role: "user",
            text: MESSAGE,
            createdAt: START.toISOString(),
            complete: true,
          },
        ],
        providerHistory: ["PRIVATE_PROVIDER_HISTORY"],
      },
    })
    .where(eq(interviewSessions.interviewId, s.id));
});
beforeAll(async () => {
  const result = await s.review.submit({ actor: s.actor, id: s.id, request: await consent() });
  if (result.state !== "submitted") throw new Error(JSON.stringify(result));
  number = result.proposalNumber;
  await s.server.db
    .update(loginSessions)
    .set({ expiresAt: new Date(START.getTime() + 180 * 86400000) });
  arranged = { repoPath: s.repo.repoPath, rows: await snapshotTables(s.server.client), ids };
  // Closed before the tests (nothing of it runs on beside them), its database back in the pool
  // for the first test.
  await startServer.recycle();
});
beforeEach(async () => {
  const repo = await seeded().copy({ from: arranged.repoPath });
  const served = await serve(repo);
  await served.server.app.ready();
  await restoreTables(served.server.client, arranged.rows);
  s = setup(served, repo, arranged.ids);
});
const read = (cookie: string) =>
  s.server.app.inject({ url: `/api/v1/proposals/${number}/interview`, headers: { cookie } });

test("real generated XOR, exact authored unsupported statement and committed fallback are visible with separately scoped transcript", async () => {
  const response = await read(s.owner.cookie);
  expect(response.statusCode, response.body).toBe(200);
  const data = response.json();
  // The inviter's focus shows how the conversation was steered (ADR-0017, 2026-11-17).
  expect(data.focus).toEqual({ areas: ["process-review"], note: "Angebote zuerst" });
  // A process interview's process, named from the initial commit (ADR-0017, 2026-12-12).
  expect(data.process).toBe("process:anfrage");
  expect(data.names["process:anfrage"]).toBe("Anfrage bearbeiten");
  expect(data.evidence.processSummaries[0]).toMatchObject({
    approximate: false,
    openPoints: [{ kind: "unsupported", reason: "loop", statement: "Repeat after approval" }],
  });
  expect(
    data.evidence.processSummaries.find(
      (item: { process: string }) => item.process === "process:independent",
    ).approximate,
  ).toBe(false);
  expect(data.names["process:choice"]).toBe("Choice");
  expect(data.steps["process:choice"].A).toBe("First writer");
  expect(data.freeTextFiles).toEqual([
    { path: "departments/sales/notes.c4v", text: TEXT, truncated: false },
  ]);
  expect(data.transcript.messages[0].text).toBe(MESSAGE);
  expect(response.headers["cache-control"]).toBe("no-store");
  for (const key of [
    "providerHistory",
    "PRIVATE_PROVIDER_HISTORY",
    "leaseHash",
    "generatedBpmn",
    "operationsHash",
  ])
    expect(response.body).not.toContain(key);
  for (const role of ["viewer", "keyuser"] as const) {
    const other = await sessionFor(
      s.server,
      role === "keyuser" ? [{ role, department: "sales" }] : [{ role }],
    );
    const result = await read(other.cookie);
    expect(result.statusCode, result.body).toBe(200);
    expect(result.json().transcript).toEqual({ state: "restricted" });
    expect(result.body).not.toContain(MESSAGE);
  }
  const stranger = await sessionFor(s.server, []);
  expect((await read(stranger.cookie)).statusCode).toBe(403);
  expect(
    (await s.server.app.inject({ url: "/api/v1/refs", headers: { cookie: s.owner.cookie } }))
      .statusCode,
  ).toBe(403);
});

test("stored lane summaries name each lane by its original label, in ordinary and scoped review", async () => {
  for (const reader of [s.admin, s.owner]) {
    const response = await read(reader.cookie);
    expect(response.statusCode, response.body).toBe(200);
    const data = response.json();
    expect(
      data.evidence.summaries
        .filter(
          (summary: { op: string; params: { process?: string } }) =>
            summary.op === "setLanePerformer" && summary.params.process === "process:independent",
        )
        .map((summary: { params: { lane: string } }) => summary.params.lane),
    ).toEqual(["Lane", "Ship"]);
    expect(laneNamesOf(data, "process:independent")).toEqual(LANE_NAMES);
    expect(laneNamesOf(data, "process:choice")).toEqual([{ id: "Lane", name: "Clerk" }]);
    expect(response.body).not.toContain("bpmn:lane");
  }
});

test("evidence stored before lane labels still verifies and names no lane", async () => {
  const [carrier] = await s.server.db.select().from(interviewProposalEvidence);
  if (!carrier || "state" in carrier.evidence) throw new Error("No real verified carrier");
  const { findings, ...rest } = carrier.evidence;
  const legacy = {
    ...rest,
    processSummaries: rest.processSummaries.map(({ laneNames: _, ...summary }) => summary),
    ...(findings === undefined ? {} : { findings }),
  };
  const resultHash = draftIntentHash({
    planHash: legacy.planHash,
    summaries: legacy.summaries,
    openPoints: legacy.openPoints,
    processSummaries: legacy.processSummaries,
    ...(findings === undefined ? {} : { findings }),
  });
  await s.server.db
    .update(interviewProposalEvidence)
    .set({ evidence: { ...legacy, resultHash } })
    .where(eq(interviewProposalEvidence.proposalNumber, number));
  await s.server.db
    .update(interviewSubmissionAttempts)
    .set({ resultHash })
    .where(eq(interviewSubmissionAttempts.proposalNumber, number));
  const response = await read(s.owner.cookie);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().evidence).toEqual({ ...legacy, resultHash });
  expect(laneNamesOf(response.json(), "process:independent")).toBeUndefined();
});

// The amendment and the merge are tests of their own: each runs a gated commit, about a second of
// an idle machine.
test("Rückfrage grants only replies; owner cannot append files, Expert can amend", async () => {
  const ask = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/comments`,
    headers: { cookie: s.admin.cookie },
    payload: { body: "Please clarify", requestsChanges: true },
  });
  expect(ask.statusCode, ask.body).toBe(201);
  const reply = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/interviews/${s.id}/proposal/comments`,
    headers: { cookie: s.owner.cookie },
    payload: { body: "Clarification" },
  });
  expect(reply.statusCode, reply.body).toBe(201);
  const [proposal] = await s.server.db.select().from(proposals);
  if (!proposal) throw new Error("No actual proposal");
  const drawn = (await s.server.app.models.readCompiled(proposal.headCommit)).files.get(
    INDEPENDENT_BPMN,
  );
  if (drawn === undefined || !drawn.includes('name="Vertriebsinnendienst"'))
    throw new Error("No drawn lane label");
  const relabelled = drawn.replace('name="Vertriebsinnendienst"', 'name="Geänderter Innendienst"');
  const refused = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/commits`,
    headers: { cookie: s.owner.cookie },
    payload: {
      source: "changes",
      origin: "editor",
      expectedHead: proposal.headCommit,
      changes: {
        upsert: [{ path: "departments/sales/unauthorized.c4v", content: "// no" }],
        delete: [],
      },
    },
  });
  expect(refused.statusCode, refused.body).toBe(403);
  const amend = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/commits`,
    headers: { cookie: s.admin.cookie },
    payload: {
      source: "changes",
      origin: "editor",
      expectedHead: proposal.headCommit,
      changes: {
        upsert: [
          { path: "departments/sales/reviewer.c4v", content: "// Expert amendment" },
          // The Expert relabels the drawn lanes; the evidence keeps the original labels.
          { path: INDEPENDENT_BPMN, content: relabelled },
        ],
        delete: [],
      },
    },
  });
  expect(amend.statusCode, amend.body).toBe(200);
  const [amended] = await s.server.db.select().from(proposals);
  if (!amended) throw new Error("No amended proposal");
  expect(amended.headCommit).not.toBe(proposal.headCommit);
  expect(
    (await s.server.app.models.readCompiled(amended.headCommit)).files.get(INDEPENDENT_BPMN),
  ).toContain("Geänderter Innendienst");
  const evidence = (await read(s.admin.cookie)).json();
  expect(evidence.initialCommit).toBe(proposal.headCommit);
  expect(evidence.freeTextFiles[0].text).toBe(TEXT);
  expect(laneNamesOf(evidence, "process:independent")).toEqual(LANE_NAMES);
});

test("an Expert closes the proposal: the owner loses access, the transcript stays available", async () => {
  const [proposal] = await s.server.db.select().from(proposals);
  if (!proposal) throw new Error("No actual proposal");
  const targetHead = await s.server.app.models.resolve("main");
  if (!targetHead) throw new Error("No actual merge target");
  const closed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/merge`,
    headers: { cookie: s.admin.cookie },
    payload: { expectedHead: proposal.headCommit, expectedTargetHead: targetHead },
  });
  expect(closed.statusCode, closed.body).toBe(200);
  expect((await read(s.owner.cookie)).statusCode).toBe(403);
  expect((await read(s.admin.cookie)).json().transcript.state).toBe("available");
});

test.each(["logout", "role", "revocation", "close", "prune"] as const)(
  "final disclosure masks %s committed during actual compiler await",
  async (kind) => {
    const reader =
      kind === "role"
        ? await sessionFor(s.server, [{ role: "expert" }, { role: "viewer" }])
        : kind === "prune"
          ? s.admin
          : s.owner;
    let entered: () => void = () => {},
      release: () => void = () => {};
    const ready = new Promise<void>((r) => {
        entered = r;
      }),
      hold = new Promise<void>((r) => {
        release = r;
      });
    const actual = s.server.app.models.readCompiled.bind(s.server.app.models);
    const barrier = vi
      .spyOn(s.server.app.models, "readCompiled")
      .mockImplementationOnce(async (commit) => {
        const result = await actual(commit);
        entered();
        await hold;
        return result;
      });
    const pending = read(reader.cookie);
    try {
      await ready;
      if (kind === "logout")
        await s.server.db.delete(loginSessions).where(eq(loginSessions.userId, reader.userId));
      if (kind === "role")
        await s.server.db
          .delete(roleAssignments)
          .where(
            sql`${roleAssignments.userId}=${reader.userId} and ${roleAssignments.role}='expert'`,
          );
      if (kind === "revocation")
        await s.server.db
          .update(interviewSessions)
          .set({ proposalAccessRevokedAt: START })
          .where(eq(interviewSessions.interviewId, s.id));
      if (kind === "close")
        await s.server.db.insert(proposalEvents).values({
          number,
          type: "close_intent",
          actor: s.admin.userId,
          data: { status: "declined", reason: "Closing" },
        });
      if (kind === "prune")
        await s.server.db
          .update(interviewSessions)
          .set({ contentPrunedAt: START })
          .where(eq(interviewSessions.interviewId, s.id));
    } finally {
      release();
    }
    const response = await pending;
    barrier.mockRestore();
    expect(response.statusCode, response.body).toBe(
      kind === "role" || kind === "prune" ? 200 : 403,
    );
    expect(response.body).not.toContain(MESSAGE);
    if (response.statusCode === 200)
      expect(response.json().transcript.state).toBe(kind === "prune" ? "pruned" : "restricted");
  },
);

test("actual transcript prune retains verified initial evidence and enforces the deadline before maintenance", async () => {
  const closed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/decline`,
    headers: { cookie: s.admin.cookie },
    payload: { reason: "Done" },
  });
  expect(closed.statusCode, closed.body).toBe(200);
  const before = (await read(s.admin.cookie)).json();
  const [closedProposal] = await s.server.db
    .select()
    .from(proposals)
    .where(eq(proposals.number, number));
  if (!closedProposal?.closedAt) throw new Error("Missing actual durable closure timestamp");
  s.time(new Date(closedProposal.closedAt.getTime() + 90 * 86400000));
  expect((await read(s.admin.cookie)).json().transcript.state).toBe("retention_ended");
  expect(await s.store.maintain(s.id, s.owner.userId)).toBe(true);
  const after = await read(s.admin.cookie);
  expect(after.statusCode, after.body).toBe(200);
  expect(after.json().transcript).toEqual({ state: "pruned" });
  expect(after.json().evidence).toEqual(before.evidence);
  expect(after.json().freeTextFiles).toEqual(before.freeTextFiles);
  expect((await s.current()).content.transcript).toEqual([]);
});

test("forged retained process evidence is unavailable, without inventing summaries", async () => {
  const [carrier] = await s.server.db.select().from(interviewProposalEvidence);
  if (!carrier || "state" in carrier.evidence) throw new Error("No real verified carrier");
  await s.server.db
    .update(interviewProposalEvidence)
    .set({ evidence: { ...carrier.evidence, processSummaries: [] } })
    .where(eq(interviewProposalEvidence.proposalNumber, number));
  const response = await read(s.admin.cookie);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().evidence).toBeNull();
  expect(response.json().freeTextFiles).toEqual([]);
  // The interview's process is still named: its line does not claim main lost it (#426).
  expect(response.json().process).toBe("process:anfrage");
  expect(response.json().names["process:anfrage"]).toBe("Anfrage bearbeiten");
});
test("large transcript is explicitly bounded and copied without private provider fields", async () => {
  const current = await s.current();
  await s.server.db
    .update(interviewSessions)
    .set({
      content: {
        ...current.content,
        transcript: Array.from({ length: 105 }, () => ({
          id: randomUUID(),
          role: "assistant" as const,
          text: "x".repeat(11000),
          createdAt: START.toISOString(),
          complete: false,
        })),
        providerHistory: ["NEVER_EXPOSE"],
      },
    })
    .where(eq(interviewSessions.interviewId, s.id));
  const response = await read(s.admin.cookie);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().transcript.omitted).toBe(5);
  expect(response.json().transcript.messages).toHaveLength(100);
  expect(response.json().transcript.messages[0]).toMatchObject({
    text: "x".repeat(10000),
    truncated: true,
    complete: false,
  });
  expect(response.body).not.toContain("NEVER_EXPOSE");
});

test("legacy origin metadata cannot authorize a private transcript, and ordinary proposals remain separate", async () => {
  await s.server.db
    .delete(interviewProposalEvidence)
    .where(eq(interviewProposalEvidence.proposalNumber, number));
  await s.server.db
    .delete(interviewSubmissionAttempts)
    .where(eq(interviewSubmissionAttempts.proposalNumber, number));
  const legacy = await read(s.admin.cookie);
  expect(legacy.statusCode, legacy.body).toBe(200);
  expect(legacy.json()).toMatchObject({
    initialCommit: null,
    evidence: null,
    freeTextFiles: [],
    transcript: { state: "restricted" },
  });
  expect(legacy.body).not.toContain(MESSAGE);
  expect((await read(s.owner.cookie)).statusCode).toBe(403);
  await s.server.db
    .update(proposals)
    .set({ origin: "form", originRef: null })
    .where(eq(proposals.number, number));
  expect((await read(s.admin.cookie)).statusCode).toBe(404);
});

test("a closed proposal with a missing durable closure timestamp cannot disclose private transcript", async () => {
  const closed = await s.server.app.inject({
    method: "POST",
    url: `/api/v1/proposals/${number}/decline`,
    headers: { cookie: s.admin.cookie },
    payload: { reason: "Fictional restore control" },
  });
  expect(closed.statusCode, closed.body).toBe(200);
  const before = await read(s.admin.cookie);
  expect(before.statusCode, before.body).toBe(200);
  expect(before.json().transcript.state).toBe("available");
  expect(before.body).toContain(MESSAGE);
  const [complete] = await s.server.db.select().from(proposals).where(eq(proposals.number, number));
  expect(complete?.closedAt).toBeInstanceOf(Date);
  expect(complete?.status).toBe("declined");
  await s.server.db.update(proposals).set({ closedAt: null }).where(eq(proposals.number, number));
  const [restored] = await s.server.db.select().from(proposals).where(eq(proposals.number, number));
  expect(restored).toMatchObject({ status: "declined", closedAt: null });
  const response = await read(s.admin.cookie);
  expect(response.statusCode, response.body).toBe(200);
  expect(response.json().transcript).toEqual({ state: "restricted" });
  expect(response.body).not.toContain(MESSAGE);
  expect(response.json().evidence).toEqual(before.json().evidence);
});

test("a roleless caller cannot distinguish another proposal or a non-interview proposal from a missing number", async () => {
  const stranger = await sessionFor(s.server, []);
  const unavailable = await read(stranger.cookie);
  expect(unavailable.statusCode, unavailable.body).toBe(403);
  await s.server.db
    .update(proposals)
    .set({ origin: "form", originRef: null })
    .where(eq(proposals.number, number));
  const ordinary = await read(stranger.cookie);
  const absent = await s.server.app.inject({
    url: "/api/v1/proposals/999999/interview",
    headers: { cookie: stranger.cookie },
  });
  expect(ordinary.statusCode, ordinary.body).toBe(403);
  expect(ordinary.json()).toEqual(absent.json());
});
