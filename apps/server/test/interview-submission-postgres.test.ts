// Opt-in real PostgreSQL + real Git recovery races. Only C4V_TEST_DATABASE_URL is read.
// This file creates/removes only its random database and useSeededRepository's temporary Git copies.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { type InterviewDraftActor, InterviewDraftService } from "../src/ai/interview-drafts.ts";
import { InterviewSubmissionRecovery } from "../src/ai/interview-submission-recovery.ts";
import { InterviewSubmissionService } from "../src/ai/interview-submit.ts";
import { invitationGrantSource } from "../src/ai/invitations.ts";
import { InterviewSessionStore } from "../src/ai/session-store.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { createSession, hashToken, resolveSessionHash } from "../src/auth/sessions.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  aiMonthlyUsage,
  aiSettings,
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  proposalEvents,
  proposalOperations,
  users,
} from "../src/db/schema.ts";
import { CompileCache } from "../src/model/compile-cache.ts";
import { CompilePool } from "../src/model/compile-pool.ts";
import { ModelService } from "../src/model/model-service.ts";
import { ProposalService } from "../src/proposals/proposal-service.ts";
import { useSeededRepository } from "./git-seed.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_submit_${randomBytes(6).toString("hex")}`;
const connections: DatabaseConnection[] = [],
  workers: CompilePool[] = [],
  pids: number[] = [],
  waits: number[][] = [];
let created = false,
  control: Client | undefined,
  observer: Client | undefined;
const controlPids: number[] = [];
const START = new Date("2026-11-09T00:00:00Z"),
  limits = { maxBytes: 20 * 1024 * 1024, maxFiles: 2000 };
const files = {
  "c4visual.json": '{"dslVersion":"0"}',
  "catalog/org.c4v": 'company demo "Demo" {}',
  "departments/sales/sales.c4v": 'department sales "Sales" {}',
};
// Both contexts write through the one workspace of the test's copy, so its reads of objects and
// refs come from memory (as in the interview tests): 7 to 18 git processes per test instead of
// about 60, for CI. Every ref update, the compare-and-swap included, is
// still a real `git update-ref`.
const seed = useSeededRepository(adminUrl ? [{ ref: "main", parent: null, files }] : [], {
  answerRepeats: true,
  followRefs: true,
});
const log = { info() {}, warn() {}, error() {} };
function connection(index = 0) {
  const value = connections[index];
  if (!value) throw new Error("Missing owned test pool");
  return value;
}
async function admin(statement: string) {
  if (!/^c4v_submit_[0-9a-f]{12}$/.test(name)) throw new Error("Invalid owned database name");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
async function holding<T>(id: string, tasks: () => readonly Promise<T>[]) {
  if (!control || !observer) throw new Error("Missing independent controls");
  await control.query("BEGIN");
  let pending: readonly Promise<T>[] = [];
  try {
    await control.query("select id from interviews where id=$1 for update", [id]);
    pending = tasks();
    let found: number[] = [],
      names: string[] = [];
    // No deadline but the test's own timeout.
    await eventually(async () => {
      if (!observer) throw new Error("Missing observer");
      const result = await observer.query<{ pid: number; application_name: string }>(
        "select pid,application_name from pg_stat_activity where datname=$1 and application_name like 'c4visual-submit-1019-pool-%' and wait_event_type='Lock'",
        [name],
      );
      found = result.rows.map((row) => row.pid);
      names = result.rows.map((row) => row.application_name).sort();
      return found.length >= 2;
    });
    expect(found).toHaveLength(2);
    expect(new Set(found).size).toBe(2);
    expect(names).toEqual(["c4visual-submit-1019-pool-0", "c4visual-submit-1019-pool-1"]);
    // NodePg may open additional connections during real grant reads. Verify the actual
    // independently named waiters rather than assuming its initial PID is its only PID.
    for (const pid of found) {
      expect(controlPids).not.toContain(pid);
      if (!pids.includes(pid)) pids.push(pid);
    }
    waits.push(found);
    await control.query("COMMIT");
    return await Promise.all(pending);
  } finally {
    await control.query("ROLLBACK");
    await Promise.allSettled(pending);
  }
}
beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  created = true;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  for (let i = 0; i < 3; i++) {
    url.searchParams.set("application_name", `c4visual-submit-1019-pool-${i}`);
    connections.push(connectDatabase(url.toString()));
  }
  await migrateDatabase(connection().db);
  url.searchParams.set("application_name", "c4visual-submit-1019-control");
  control = new Client({ connectionString: url.toString() });
  await control.connect();
  url.searchParams.set("application_name", "c4visual-submit-1019-observer");
  observer = new Client({ connectionString: url.toString() });
  await observer.connect();
  for (const { db } of connections) {
    const result = await db.execute(
      sql`select pg_backend_pid() as pid, current_database() as name`,
    );
    expect(result.rows[0]?.name).toBe(name);
    const pid = result.rows[0]?.pid;
    if (typeof pid !== "number") throw new Error("Missing real backend PID");
    pids.push(pid);
  }
  expect(new Set(pids).size).toBe(3);
  for (const client of [control, observer]) {
    const result = await client.query<{ pid: number }>("select pg_backend_pid() as pid");
    const pid = result.rows[0]?.pid;
    if (typeof pid !== "number") throw new Error("Missing control/observer PID");
    controlPids.push(pid);
  }
  expect(new Set([...pids, ...controlPids]).size).toBe(5);
});
beforeAll(async () => {
  if (!adminUrl) return;
  for (let i = 0; i < 2; i++) {
    const pool = new CompilePool({ size: 1 });
    workers.push(pool);
    expect(
      (await pool.compile(new Map(Object.entries(files)))).model.elements["org:sales"],
    ).toBeDefined();
  }
});
afterAll(async () => {
  if (!adminUrl || !created) return;
  console.info(`SUBMISSION_PG_EVIDENCE=${JSON.stringify({ pids, controlPids, waits })}`);
  await Promise.allSettled([
    ...workers.map((pool) => pool.close()),
    control?.end(),
    observer?.end(),
    ...connections.map((pool) => pool.close()),
  ]);
  await dropOwnedPostgresDatabase(adminUrl, name);
});
async function fixture() {
  const repo = await seed().copy();
  let now = START;
  const id = randomUUID(),
    owner = randomUUID();
  await connection()
    .db.insert(users)
    .values({ id: owner, provider: "test", subject: owner, lastLoginAt: START });
  await connection()
    .db.insert(interviews)
    .values({
      id,
      userId: owner,
      department: "sales",
      invitedBy: owner,
      createdAt: START,
      updatedAt: START,
      expiresAt: new Date(START.getTime() + 14 * 86400000),
    });
  const login = await createSession(connection().db, { userId: owner, ttlHours: 24 * 90 }, START),
    loginSessionHash = hashToken(login.token);
  const contexts = workers.map((pool, index) => {
    const db = connection(index).db,
      sessions = new InterviewSessionStore({ db, keyConfigured: true, now: () => now });
    const models = new ModelService({
      workspace: async () => repo.workspace,
      cache: new CompileCache({ db, engineVersion: "submission-pg-1019", capacity: 10, log }),
      compile: pool.compile,
      applyOperations: pool.applyOperations,
      log,
    });
    const proposals = new ProposalService({
      db,
      models,
      workspace: async () => repo.workspace,
      now: () => now,
      log,
    });
    const drafts = new InterviewDraftService({ sessions, models, pool, limits, log });
    const recovery = new InterviewSubmissionRecovery({
      db,
      sessions,
      models,
      pool,
      limits,
      proposals,
      log,
    });
    const review = new InterviewSubmissionService({
      db,
      sessions,
      models,
      pool,
      limits,
      proposals,
      log,
      recovery,
    });
    const actor: InterviewDraftActor = {
      userId: owner,
      loginSessionHash,
      principal: async () => {
        const auth = await resolveSessionHash(db, loginSessionHash, () => now);
        return auth === null
          ? null
          : principalFromAuth(
              { ...auth, grants: await invitationGrantSource(db, () => now)(owner) },
              "interview",
            );
      },
    };
    return { db, sessions, models, proposals, drafts, recovery, review, actor };
  });
  const first = contexts[0];
  if (!first) throw new Error("Missing first context");
  await first.sessions.begin(id, owner, "7", await repo.workspace.resolve("main"));
  const lease = await first.sessions.acquire(id, owner, { takeover: false }, loginSessionHash);
  if (!lease.writer) throw new Error("Missing writer");
  const writer = lease.writer;
  const drafted = await first.drafts.correct({
    actor: first.actor,
    id,
    writer,
    revision: 0,
    requestId: randomUUID(),
    change: {
      operations: [{ op: "addRole", department: "org:sales", id: "accepted", name: "Accepted" }],
    },
  });
  const prepared = await first.review.prepare({
    actor: first.actor,
    id,
    request: { writer, revision: drafted.revision },
  });
  const request = {
    writer,
    revision: prepared.revision,
    confirmationId: prepared.id,
    confirmationHash: prepared.confirmationHash,
  };
  await first.review.confirm({ actor: first.actor, id, request: { ...request, accepted: true } });
  return {
    id,
    owner,
    repo,
    contexts,
    first,
    request,
    time: (value: Date) => {
      now = value;
    },
  };
}
let f: Awaited<ReturnType<typeof fixture>>;
beforeEach(async () => {
  if (!adminUrl) return;
  await connection().db.execute(sql`truncate users, ai_settings, ai_monthly_usage cascade`);
  await connection()
    .db.insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings(), enabled: true } });
  await connection()
    .db.insert(aiMonthlyUsage)
    .values({ month: "2026-11", consumedTokens: 25, reservedTokens: 7 });
  f = await fixture();
});
async function actualPendingContent() {
  const actual = f.first.models.commitFiles.bind(f.first.models);
  const fault = vi.spyOn(f.first.models, "commitFiles").mockImplementation(async (...args) => {
    await actual(...args);
    throw new Error("Fictional post-CAS interruption");
  });
  try {
    expect(
      (await f.first.review.submit({ actor: f.first.actor, id: f.id, request: f.request })).state,
    ).toBe("submitting");
  } finally {
    fault.mockRestore();
  }
  const [attempt] = await connection().db.select().from(interviewSubmissionAttempts);
  if (!attempt?.proposalNumber) throw new Error("No real reserved content");
  expect(await f.repo.workspace.resolve(`proposal/${attempt.proposalNumber}`)).not.toBe(
    attempt.baseCommit,
  );
  expect(await connection().db.select().from(proposalOperations)).toHaveLength(0);
  f.time(new Date(START.getTime() + 60_001));
  return attempt;
}
describe.skipIf(!adminUrl)("independent PostgreSQL/Git submission recovery", () => {
  test("two resumers observed on separate blocked backends complete one commit/batch/event", async () => {
    const attempt = await actualPendingContent(),
      other = f.contexts[1];
    if (!other) throw new Error("Missing peer");
    const ledger = await connection(2).db.select().from(aiMonthlyUsage);
    const results = await holding(f.id, () => [
      f.first.recovery.recover(attempt.id),
      other.recovery.recover(attempt.id),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await connection(2).db.select().from(proposalOperations)).toHaveLength(1);
    expect(await connection(2).db.select().from(proposalEvents)).toHaveLength(1);
    expect((await connection(2).db.select().from(interviewSubmissionAttempts))[0]?.state).toBe(
      "completed",
    );
    expect(await connection(2).db.select().from(aiMonthlyUsage)).toEqual(ledger);
  });
  test("an old producer returning from real CAS cannot outlive a peer recovery generation", async () => {
    const other = f.contexts[1];
    if (!other) throw new Error("Missing peer");
    let entered!: () => void, release!: () => void;
    const reached = new Promise<void>((r) => {
        entered = r;
      }),
      held = new Promise<void>((r) => {
        release = r;
      });
    const actual = f.first.models.commitFiles.bind(f.first.models);
    const fault = vi.spyOn(f.first.models, "commitFiles").mockImplementation(async (...args) => {
      const result = await actual(...args);
      entered();
      await held;
      return result;
    });
    const pending = f.first.review.submit({ actor: f.first.actor, id: f.id, request: f.request });
    try {
      await reached;
      const [attempt] = await connection(2).db.select().from(interviewSubmissionAttempts);
      if (!attempt) throw new Error("No real durable attempt");
      f.time(new Date(START.getTime() + 60_001));
      expect(await other.recovery.recover(attempt.id)).toBe(true);
    } finally {
      release();
      fault.mockRestore();
    }
    expect((await pending).state).toBe("submitted");
    expect(await connection(2).db.select().from(proposalOperations)).toHaveLength(1);
    expect(await connection(2).db.select().from(proposalEvents)).toHaveLength(1);
  });
  test("stale execution claim fails against a newer independent SQL owner", async () => {
    const attempt = await actualPendingContent(),
      other = f.contexts[1];
    if (!other) throw new Error("Missing peer");
    const first = await f.first.sessions.claimSubmissionExecution(f.id, f.owner, attempt.id);
    if (!first) throw new Error("Missing acquired execution");
    f.time(new Date(START.getTime() + 120_002));
    const second = await other.sessions.claimSubmissionExecution(f.id, f.owner, attempt.id);
    if (!second) throw new Error("Missing replacement execution");
    expect(second.version).toBe(first.version + 1);
    await expect(
      f.first.sessions.checkSubmissionExecution(f.id, f.owner, first),
    ).rejects.toMatchObject({ code: "conflict", details: { reason: "submission_execution_lost" } });
    expect((await other.sessions.checkSubmissionExecution(f.id, f.owner, second)).id).toBe(
      attempt.id,
    );
    expect(await connection(2).db.select().from(proposalOperations)).toHaveLength(0);
  });
  test("recovery completion and finite terminal cleanup serialize without reviving access or losing the receipt", async () => {
    const attempt = await actualPendingContent(),
      other = f.contexts[1];
    if (!other) throw new Error("Missing peer");
    await connection()
      .db.update(interviews)
      .set({ status: "cancelled" })
      .where(eq(interviews.id, f.id));
    await connection()
      .db.update(interviewSessions)
      .set({ terminalAt: START })
      .where(eq(interviewSessions.interviewId, f.id));
    f.time(
      new Date(START.getTime() + defaultAiSettings().retention.cancelledCleanupDays * 86400000),
    );
    const ledger = await connection(2).db.select().from(aiMonthlyUsage);
    await holding(f.id, () => [
      f.first.recovery.recover(attempt.id),
      other.sessions.maintain(f.id, f.owner),
    ]);
    await other.sessions.maintain(f.id, f.owner);
    const [settled] = await connection(2).db.select().from(interviewSubmissionAttempts),
      [identity] = await connection(2).db.select().from(interviews),
      [session] = await connection(2).db.select().from(interviewSessions);
    expect(settled).toMatchObject({
      state: "completed",
      intent: null,
      proposalNumber: attempt.proposalNumber,
      proposalCommit: expect.any(String),
    });
    expect(identity?.status).toBe("cancelled");
    expect(session?.contentPrunedAt).not.toBeNull();
    expect(session?.content.operations).toEqual([]);
    expect(await invitationGrantSource(connection(2).db, () => START)(f.owner)).toEqual([]);
    expect(await connection(2).db.select().from(proposalOperations)).toHaveLength(1);
    expect(await connection(2).db.select().from(proposalEvents)).toHaveLength(1);
    expect(await connection(2).db.select().from(aiMonthlyUsage)).toEqual(ledger);
  });
});
