// Opt-in real PostgreSQL proof: two actual ProposalService instances use independent driver pools.
// Only a random disposable database and this file's own temporary Git repository are touched.
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { GitWorkspace } from "@c4visual/workspace";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import {
  type InterviewProposalAccess,
  revokeInterviewProposalAccess,
} from "../src/ai/proposal-access.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { principalFromAuth } from "../src/auth/permissions.ts";
import { hashToken } from "../src/auth/sessions.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  interviewSessions,
  interviews,
  proposalComments,
  proposals,
  roleAssignments,
  sessions,
  users,
} from "../src/db/schema.ts";
import { CompileCache } from "../src/model/compile-cache.ts";
import { ModelService } from "../src/model/model-service.ts";
import { ProposalService } from "../src/proposals/proposal-service.ts";
import { insertEvent, insertProposal } from "../src/proposals/store.ts";
import { unflushed, writeCommits } from "./git-seed.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_proposal_access_${randomBytes(6).toString("hex")}`;
const pools: DatabaseConnection[] = [];
const pids: number[] = [];
const waits: { minimum: number; pids: number[] }[] = [];
let control: Client | undefined, observer: Client | undefined;
let created = false;
let repoPath: string | undefined;
let workspace: GitWorkspace | undefined;
let mainCommit: string | undefined;
let sequence = 0;
const at = new Date("2026-11-09T00:00:00Z");
function connection(index: number) {
  const value = pools[index];
  if (!value) throw Error("Missing independent pool");
  return value;
}
async function admin(statement: string) {
  if (!/^c4v_proposal_access_[0-9a-f]{12}$/.test(name)) throw Error("Invalid owned database name");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
async function capture<T>(task: Promise<T>) {
  try {
    return { ok: true as const, value: await task };
  } catch (error) {
    return { ok: false as const, error };
  }
}
async function blocked(minimum: number) {
  let blockedPids: number[] = [];
  // No deadline but the test's own timeout.
  await eventually(async () => {
    if (!observer) throw Error("No observer");
    const result = await observer.query<{ pid: number }>(
      "select pid from pg_stat_activity where datname=$1 and application_name like 'c4visual-proposal-547-pool-%' and wait_event_type='Lock' order by pid",
      [name],
    );
    blockedPids = result.rows.map(({ pid }) => pid);
    return blockedPids.length >= minimum;
  });
  for (const pid of blockedPids) expect(pids).toContain(pid);
  waits.push({ minimum, pids: blockedPids });
}
async function fixture() {
  const db = connection(0).db;
  let now = at;
  const number = ++sequence;
  const owner = randomUUID(),
    expert = randomUUID(),
    id = randomUUID();
  const loginSessionHash = hashToken(randomUUID());
  const expertLoginHash = hashToken(randomUUID());
  await db.insert(users).values([
    { id: owner, provider: "pg-test", subject: owner },
    { id: expert, provider: "pg-test", subject: expert },
  ]);
  await db.insert(sessions).values({
    tokenHash: loginSessionHash,
    userId: owner,
    expiresAt: new Date(Math.max(at.getTime(), Date.now()) + 86400000),
  });
  await db.insert(sessions).values({
    tokenHash: expertLoginHash,
    userId: expert,
    expiresAt: new Date(Math.max(at.getTime(), Date.now()) + 86400000),
  });
  await db.insert(roleAssignments).values({ userId: expert, role: "expert" });
  await db.insert(interviews).values({
    id,
    userId: owner,
    department: "vertrieb",
    status: "submitted",
    expiresAt: new Date(0),
  });
  await db.insert(interviewSessions).values({
    interviewId: id,
    firstStartedAt: at,
    lastParticipantActivityAt: at,
    deadlineKind: "idle",
    noticeVersion: "7",
    noticeAcceptedAt: at,
    proposalNumber: number,
    content: { ...emptySessionContent(), providerHistory: [{ retained: "private" }] },
  });
  if (!repoPath || !workspace) throw Error("No owned repository");
  const baseCommit = mainCommit;
  if (!baseCommit) throw Error("Missing immutable main fixture");
  const [headCommit] = await writeCommits(repoPath, [
    {
      ref: `proposal/${number}`,
      parent: baseCommit,
      files: { "departments/vertrieb/department.c4v": 'department vertrieb "Updated" {}' },
    },
  ]);
  if (!baseCommit || !headCommit) throw Error("No real Git commits");
  await insertProposal(db, {
    number,
    title: `Fictional ${number}`,
    targetRef: "main",
    ref: `proposal/${number}`,
    baseCommit,
    headCommit,
    createdBy: owner,
    origin: "interview",
    originRef: id,
    departments: ["vertrieb"],
  });
  await insertEvent(db, { number, type: "created", actor: owner, data: { commit: headCommit } });
  const actualWorkspace = workspace;
  const services = pools.map(
    ({ db }) =>
      new ProposalService({
        db,
        now: () => now,
        workspace: async () => actualWorkspace,
        models: new ModelService({
          workspace: async () => actualWorkspace,
          cache: new CompileCache({
            db,
            engineVersion: "proposal-access-pg-547",
            capacity: 2,
            log: { warn: () => {} },
          }),
          compile: async () => {
            throw Error("Unanchored comments/decline must not compile");
          },
          applyOperations: async () => {
            throw Error("Conversation capability must not plan files");
          },
        }),
        log: { info: () => {}, warn: () => {}, error: () => {} },
      }),
  );
  const access: InterviewProposalAccess = {
    kind: "interview-proposal",
    interviewId: id,
    loginSessionHash,
  };
  const principal = principalFromAuth({ userId: owner, role: null, departments: [] }, "interview");
  const expertPrincipal = principalFromAuth(
    { userId: expert, role: "expert", departments: [] },
    "rest",
  );
  const service = (index: number) => {
    const value = services[index];
    if (!value) throw Error("Missing service");
    return value;
  };
  return {
    id,
    owner,
    expert,
    expertLoginHash,
    time: (value: Date) => {
      now = value;
    },
    number,
    loginSessionHash,
    access,
    service,
    comment: (index = 0) =>
      service(index).addComment({
        principal,
        transport: "interview",
        proposalAccess: access,
        number,
        body: "Actual proposal reply",
      }),
    close: (index = 1) =>
      service(index).decline({
        principal: expertPrincipal,
        transport: "rest",
        number,
        reason: "Actual independent close",
      }),
  };
}
beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  created = true;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  for (let i = 0; i < 2; i++) {
    url.searchParams.set("application_name", `c4visual-proposal-547-pool-${i}`);
    pools.push(connectDatabase(url.toString()));
  }
  await migrateDatabase(connection(0).db);
  url.searchParams.set("application_name", "c4visual-proposal-547-control");
  control = new Client({ connectionString: url.toString() });
  url.searchParams.set("application_name", "c4visual-proposal-547-observer");
  observer = new Client({ connectionString: url.toString() });
  await control.connect();
  await observer.connect();
  for (const { db } of pools) {
    const result = await db.execute(
      sql`select pg_backend_pid() as pid, current_database() as name`,
    );
    expect(result.rows[0]?.name).toBe(name);
    const pid = result.rows[0]?.pid;
    if (typeof pid !== "number") throw Error("No PID");
    pids.push(pid);
  }
  expect(new Set(pids).size).toBe(2);
  const otherPids = await Promise.all([
    control.query<{ pid: number }>("select pg_backend_pid() as pid"),
    observer.query<{ pid: number }>("select pg_backend_pid() as pid"),
  ]);
  expect(
    new Set([...pids, ...otherPids.flatMap(({ rows }) => rows.map(({ pid }) => pid))]).size,
  ).toBe(4);
  repoPath = await mkdtemp(join(tmpdir(), "c4v-proposal-access-547-"));
  workspace = await GitWorkspace.init(repoPath, { runner: unflushed() });
  [mainCommit] = await writeCommits(repoPath, [
    {
      ref: "main",
      parent: null,
      files: {
        "c4visual.json": '{"dslVersion":"0"}',
        "departments/vertrieb/department.c4v": 'department vertrieb "Vertrieb" {}',
      },
    },
  ]);
});
beforeEach(async () => {
  if (adminUrl)
    await connection(0).db.execute(
      sql`truncate users, interviews, interview_sessions, proposal_comments, proposal_events, proposals cascade`,
    );
});
afterAll(async () => {
  if (!adminUrl) return;
  console.info(`PROPOSAL_ACCESS_PG_EVIDENCE=${JSON.stringify({ pids, waits })}`);
  await Promise.allSettled([control?.end(), observer?.end(), ...pools.map(({ close }) => close())]);
  if (created) await dropOwnedPostgresDatabase(adminUrl, name);
  if (repoPath) {
    const target = resolve(repoPath);
    if (
      dirname(target) !== resolve(tmpdir()) ||
      !/^c4v-proposal-access-547-/.test(basename(target))
    )
      throw Error("Unsafe repository cleanup path");
    await rm(target, { recursive: true, force: true });
  }
});

describe.skipIf(!adminUrl)("real PostgreSQL proposal-only comment linearization", () => {
  test("an Expert losing their real role while waiting cannot revoke another owner's conversation", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let pending: ReturnType<typeof capture> | undefined;
    try {
      await control.query(
        "select interview_id from interview_sessions where interview_id=$1 for update",
        [f.id],
      );
      pending = capture(
        revokeInterviewProposalAccess(
          connection(0).db,
          f.id,
          f.expert,
          f.expertLoginHash,
          () => at,
        ),
      );
      await blocked(1);
      await control.query("delete from role_assignments where user_id=$1", [f.expert]);
      await control.query("COMMIT");
      expect(await pending).toMatchObject({ ok: false, error: { code: "not_found" } });
      expect(
        (await connection(1).db.select().from(interviewSessions))[0]?.proposalAccessRevokedAt,
      ).toBeNull();
    } finally {
      await control.query("ROLLBACK");
      await pending;
    }
  });

  test("comment timestamps are captured after real SQL lock waits, preserving update order", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let pending: ReturnType<typeof capture> | undefined;
    const advanced = new Date(Date.now() + 600000);
    try {
      await control.query("select number from proposals where number=$1 for update", [f.number]);
      pending = capture(f.comment());
      await blocked(1);
      await control.query("update proposals set updated_at=$2 where number=$1", [
        f.number,
        advanced,
      ]);
      f.time(advanced);
      await control.query("COMMIT");
      expect(await pending).toMatchObject({ ok: true });
      const [stored] = await connection(1)
        .db.select({ updatedAt: proposals.updatedAt })
        .from(proposals)
        .where(eq(proposals.number, f.number));
      expect(stored?.updatedAt).toBeInstanceOf(Date);
      expect(stored?.updatedAt).toEqual(advanced);
    } finally {
      await control.query("ROLLBACK");
      await pending;
    }
  });

  test("revocation commits while a real comment waits on the canonical identity; no comment survives", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let pending: ReturnType<typeof capture> | undefined;
    try {
      await control.query("select id from interviews where id=$1 for update", [f.id]);
      pending = capture(f.comment());
      await blocked(1);
      await control.query(
        "update interview_sessions set proposal_access_revoked_at=$2 where interview_id=$1",
        [f.id, at],
      );
      await control.query("COMMIT");
      expect(await pending).toMatchObject({ ok: false, error: { code: "forbidden" } });
      expect(await connection(1).db.select().from(proposalComments)).toEqual([]);
      expect((await connection(1).db.select().from(interviewSessions))[0]?.proposalNumber).toBe(
        f.number,
      );
    } finally {
      await control.query("ROLLBACK");
      await pending;
    }
  });
  test("an ordinary close queued first wins over a separately instantiated comment, without a local shared lock", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let closing: ReturnType<typeof capture> | undefined,
      commenting: ReturnType<typeof capture> | undefined;
    try {
      await control.query("select number from proposals where number=$1 for update", [f.number]);
      closing = capture(f.close());
      await blocked(1);
      commenting = capture(f.comment());
      await blocked(2);
      await control.query("COMMIT");
      expect(await closing).toMatchObject({ ok: true, value: { status: "declined" } });
      expect(await commenting).toMatchObject({ ok: false, error: { code: "forbidden" } });
      expect(await connection(1).db.select().from(proposalComments)).toEqual([]);
    } finally {
      await control.query("ROLLBACK");
      await Promise.all([closing, commenting]);
    }
  });
  test("a comment queued first commits before an ordinary close; a final forbidden response does not pretend rollback", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let closing: ReturnType<typeof capture> | undefined,
      commenting: ReturnType<typeof capture> | undefined;
    try {
      await control.query("select number from proposals where number=$1 for update", [f.number]);
      commenting = capture(f.comment());
      await blocked(1);
      closing = capture(f.close());
      await blocked(2);
      await control.query("COMMIT");
      const reply = await commenting;
      expect(
        reply?.ok || (!reply?.ok && (reply?.error as { code?: string })?.code === "forbidden"),
      ).toBe(true);
      expect(await closing).toMatchObject({ ok: true, value: { status: "declined" } });
      expect(await connection(1).db.select().from(proposalComments)).toHaveLength(1);
    } finally {
      await control.query("ROLLBACK");
      await Promise.all([closing, commenting]);
    }
  });
  test("logout wins a wait on the actual login row and blocks a comment at its SQL write boundary", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let pending: ReturnType<typeof capture> | undefined;
    try {
      await control.query("select token_hash from sessions where token_hash=$1 for update", [
        f.loginSessionHash,
      ]);
      pending = capture(f.comment());
      await blocked(1);
      await control.query("delete from sessions where token_hash=$1", [f.loginSessionHash]);
      await control.query("COMMIT");
      expect(await pending).toMatchObject({ ok: false, error: { code: "forbidden" } });
      expect(await connection(1).db.select().from(proposalComments)).toEqual([]);
    } finally {
      await control.query("ROLLBACK");
      await pending;
    }
  });
  test("a separately running revoker waits for an admitted comment instead of racing its transaction", async () => {
    const f = await fixture();
    if (!control) throw Error("No control");
    await control.query("BEGIN");
    let commenting: ReturnType<typeof capture> | undefined,
      revoking: ReturnType<typeof capture> | undefined;
    try {
      await control.query("select number from proposals where number=$1 for update", [f.number]);
      commenting = capture(f.comment());
      await blocked(1);
      revoking = capture(
        revokeInterviewProposalAccess(
          connection(1).db,
          f.id,
          f.owner,
          f.loginSessionHash,
          () => at,
        ),
      );
      await blocked(2);
      await control.query("COMMIT");
      await commenting;
      expect(await revoking).toMatchObject({ ok: true, value: { changed: true } });
      expect(await connection(1).db.select().from(proposalComments)).toHaveLength(1);
      expect(
        (await connection(1).db.select().from(interviewSessions))[0]?.proposalAccessRevokedAt,
      ).toEqual(at);
    } finally {
      await control.query("ROLLBACK");
      await Promise.all([commenting, revoking]);
    }
  });
});
