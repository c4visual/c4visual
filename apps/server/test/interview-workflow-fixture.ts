import { randomUUID } from "node:crypto";
import { InterviewWriter } from "@c4visual/api-contract";
import type { InterviewOperation, ProcessDescription } from "@c4visual/model";
import { eq } from "drizzle-orm";
import { beforeAll, expect } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { InterviewWorkflowEvaluator } from "../src/ai/eval/interview-workflow.ts";
import { aiSettings, interviewSessions, users } from "../src/db/schema.ts";
import { type RepositoryCopy, useSeededRepository } from "./git-seed.ts";
import {
  restoreTables,
  sessionFor,
  snapshotTables,
  type TestServer,
  useTestServer,
} from "./helpers.ts";
export const EVAL_DSL = "departments/sales/sales.c4v";
export const EVAL_BASE = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "catalog/systems.c4v": 'system crm "CRM" {owner sales}',
  "catalog/data.c4v": 'masterData customer "Customer" {leading crm}',
  [EVAL_DSL]: 'department sales "Sales" {role clerk "Clerk" {}}',
  "departments/other/other.c4v": 'department other "Other" {}',
};
/** Independent authored expectation: never copied from the actual commit or simulated merge. */
export const EVAL_EXPECTED = new Map(
  Object.entries({
    ...EVAL_BASE,
    "catalog/data.c4v": 'masterData customer "Customer" {leading crm maintainedBy sales}',
    [EVAL_DSL]:
      'department sales "Sales" {role clerk "Clerk" {} role assistant "Assistant" {count 2 uses crm "Capture orders"}}',
  }),
);
// Repeated reads of objects and every ref listing come from memory (git-seed.ts):
// about 20 git processes of a test, where there were 90 to 130: seconds of a loaded CI machine.
const seeded = useSeededRepository([{ ref: "main", parent: null, files: EVAL_BASE }], {
  answerRepeats: true,
  followRefs: true,
});
const startServer = useTestServer({ warm: true, compiles: true });
export const EVAL_START = new Date("2026-11-09T00:00:00Z");
interface Arranged {
  readonly id: string;
  readonly writer: InterviewWriter;
  readonly admin: { readonly cookie: string; readonly userId: string };
  readonly owner: { readonly cookie: string; readonly userId: string };
}
async function serve(repo: RepositoryCopy, clock: { now: Date }) {
  return startServer({
    config: {
      repoPath: repo.repoPath,
      compileWorkers: 1,
      ai: { apiKey: "fictional-not-called", defaultModel: "fictional-model" },
    },
    deps: { workspace: repo.workspace, now: () => clock.now },
  });
}
/** An invited owner who began the interview and holds its writer lease. */
async function arrange(server: TestServer): Promise<Arranged> {
  const admin = await sessionFor(server, [{ role: "admin" }]),
    owner = await sessionFor(server, []);
  await server.db.update(users).set({ lastLoginAt: EVAL_START }).where(eq(users.id, owner.userId));
  await server.db
    .insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings("fictional-model"), enabled: true } })
    .onConflictDoUpdate({
      target: aiSettings.id,
      set: { settings: { ...defaultAiSettings("fictional-model"), enabled: true } },
    });
  const invited = await server.app.inject({
    method: "POST",
    url: "/api/v1/interview-invitations",
    headers: { cookie: admin.cookie },
    payload: { userId: owner.userId, department: "org:sales" },
  });
  expect(invited.statusCode, invited.body).toBe(201);
  const id = invited.json().invitation.id as string;
  const post = (suffix: string, payload: object) =>
    server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/${suffix}`,
      headers: { cookie: owner.cookie },
      payload,
    });
  expect((await post("begin", { noticeVersion: "6" })).statusCode).toBe(200);
  const lease = await post("writer", { takeover: false });
  expect(lease.statusCode, lease.body).toBe(200);
  return { id, writer: InterviewWriter.parse(lease.json().writer), admin, owner };
}
// The owner who holds the writer lease is arranged once for the file and restored into each
// test's own database: arranging it took about a second of every test on a loaded
// machine. Arranging writes nothing to git.
let arranged: { readonly rows: string; readonly ids: Arranged } | undefined;
beforeAll(async () => {
  const server = await serve(await seeded().copy({ forFile: true }), { now: EVAL_START });
  const ids = await arrange(server);
  arranged = { rows: await snapshotTables(server.client), ids };
  // Closed before the tests (nothing of it runs on beside them), its database back in the pool
  // for the first test.
  await startServer.recycle();
});
export async function workflowFixture() {
  if (!arranged) throw new Error("workflowFixture(): call inside a test");
  const repo = await seeded().copy();
  const clock = { now: EVAL_START };
  const server = await serve(repo, clock);
  // Its startup revokes the sessions of test-provider logins: restored after it.
  await server.app.ready();
  await restoreTables(server.client, arranged.rows);
  const { id, writer, admin, owner } = arranged.ids;
  const post = (suffix: string, payload: object) =>
    server.app.inject({
      method: "POST",
      url: `/api/v1/interviews/${id}/${suffix}`,
      headers: { cookie: owner.cookie },
      payload,
    });
  const current = async () => {
    const [row] = await server.db
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    if (!row) throw new Error("Missing fixture session");
    return row;
  };
  const correct = async (operations: readonly InterviewOperation[]) =>
    post("draft", {
      writer,
      revision: (await current()).revision,
      requestId: randomUUID(),
      operations,
    });
  const process = async (description: ProcessDescription) =>
    post("draft/process", {
      writer,
      revision: (await current()).revision,
      requestId: randomUUID(),
      description,
    });
  const submit = async () => {
    const prepared = await post("confirmation/prepare", {
      writer,
      revision: (await current()).revision,
    });
    expect(prepared.statusCode, prepared.body).toBe(200);
    const version = prepared.json(),
      consent = {
        writer,
        revision: version.revision,
        confirmationId: version.id,
        confirmationHash: version.confirmationHash,
      };
    const confirmed = await post("confirmation", { ...consent, accepted: true });
    expect(confirmed.statusCode, confirmed.body).toBe(200);
    const submitted = await post("submit", consent);
    expect(submitted.statusCode, submitted.body).toBe(200);
    expect(submitted.json().state).toBe("submitted");
    return submitted.json() as {
      state: "submitted";
      attemptId: string;
      proposalNumber: number;
      commit: string;
    };
  };
  const evaluator = new InterviewWorkflowEvaluator({
    db: server.db,
    workspace: repo.workspace,
    pool: server.app.interviewDrafts.options.pool,
    proposals: server.app.proposals,
    limits: server.app.interviewDrafts.options.limits,
  });
  const evaluate = (expectedFiles = EVAL_EXPECTED) =>
    evaluator.evaluate({
      interviewId: id,
      ownerId: owner.userId,
      department: "org:sales",
      expectedFiles,
    });
  return {
    repo,
    server,
    owner,
    admin,
    id,
    writer,
    current,
    correct,
    process,
    submit,
    post,
    evaluator,
    evaluate,
    time: (date: Date) => {
      clock.now = date;
    },
  };
}
