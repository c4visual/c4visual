// Opt-in real PostgreSQL ownership/fence checks through independent production-driver pools.
// C4V_TEST_DATABASE_URL explicitly selects a disposable test server. Only this file's random
// database is created/dropped; no app environment, provider, SDK or local cancellation map is used.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { fenceInterviewSession } from "../src/ai/session-fence.ts";
import { InterviewSessionStore, type SessionWriter } from "../src/ai/session-store.ts";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import {
  aiBudgetCalls,
  aiInterviewUsage,
  aiMonthlyUsage,
  aiSettings,
  interviewSessions,
  interviews,
  interviewTurns,
  users,
} from "../src/db/schema.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_session_${randomBytes(6).toString("hex")}`;
const connections: DatabaseConnection[] = [];
const backendPids: number[] = [];
const lockWaits: { minimum: number; pids: number[] }[] = [];
let created = false;
let control: Client | undefined;
let observer: Client | undefined;
const START = new Date("2026-11-08T12:00:00Z");
const BASE = "a".repeat(40);
const HASH = "1".repeat(64);
function connection(index = 0) {
  const found = connections[index];
  if (!found) throw Error("No opt-in PostgreSQL pool");
  return found;
}
async function admin(statement: string) {
  if (!/^c4v_session_[0-9a-f]{12}$/.test(name)) throw Error("Invalid disposable database name");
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
async function waitForBlockedBackends(minimum: number) {
  let pids: number[] = [];
  // No deadline but the test's own timeout.
  await eventually(async () => {
    if (!observer) throw Error("No observer connection");
    const result = await observer.query<{ pid: number }>(
      "select pid from pg_stat_activity where datname = $1 and application_name like 'c4visual-session-1008-pool-%' and wait_event_type = 'Lock' order by pid",
      [name],
    );
    pids = result.rows.map(({ pid }) => pid);
    return pids.length >= minimum;
  });
  for (const pid of pids) expect(backendPids).toContain(pid);
  lockWaits.push({ minimum, pids });
}
/** Control owns the identity row first; observer must see the independent driver backends wait. */
async function holding<T>(
  id: string,
  start: () => readonly Promise<T>[],
  minimum: number,
  beforeRelease?: () => void | Promise<void>,
) {
  if (!control) throw Error("No control connection");
  await control.query("BEGIN");
  let tasks: readonly Promise<T>[] = [];
  try {
    await control.query("select id from interviews where id = $1 for update", [id]);
    tasks = start();
    await waitForBlockedBackends(minimum);
    await beforeRelease?.();
    await control.query("COMMIT");
    return await Promise.all(tasks);
  } finally {
    await control.query("ROLLBACK");
    await Promise.allSettled(tasks);
  }
}
async function ledger() {
  const db = connection(2).db;
  return {
    calls: await db.select().from(aiBudgetCalls),
    interviews: await db.select().from(aiInterviewUsage),
    months: await db.select().from(aiMonthlyUsage),
  };
}
function writerOf(result: Awaited<ReturnType<InterviewSessionStore["acquire"]>>): SessionWriter {
  if (!result.writable || !result.writer) throw Error("Expected a writable lease");
  return result.writer;
}
async function fixture(firstStart = START) {
  const db = connection().db;
  let now = firstStart;
  const id = randomUUID();
  const owner = randomUUID();
  await db
    .insert(users)
    .values({ id: owner, provider: "oidc", subject: owner, lastLoginAt: firstStart });
  await db.insert(interviews).values({
    id,
    userId: owner,
    department: "vertrieb",
    invitedBy: owner,
    createdAt: firstStart,
    updatedAt: firstStart,
    expiresAt: new Date(firstStart.getTime() + 14 * 86400000),
  });
  // No cancelLocal callback: only the persisted SQL fence can stop the other pool's late result.
  const stores = connections.map(
    ({ db: pool }) => new InterviewSessionStore({ db: pool, keyConfigured: true, now: () => now }),
  );
  const store = (index: number) => {
    const found = stores[index];
    if (!found) throw Error("Missing session store");
    return found;
  };
  await store(0).begin(id, owner, "7", BASE);
  now = START;
  const content = {
    ...emptySessionContent(),
    operations: [
      {
        op: "writeDepartmentText" as const,
        path: "departments/vertrieb/interview.c4v",
        mode: "create" as const,
        text: "Fictional unresolved detail kept across durable fences",
      },
    ],
    generatedBpmn: [
      { path: "departments/vertrieb/processes/interview.bpmn", content: "<definitions/>" },
    ],
    transcript: [
      {
        id: randomUUID(),
        role: "user" as const,
        text: "Fictional interview answer",
        createdAt: START.toISOString(),
        complete: true,
      },
    ],
  };
  await db.update(interviewSessions).set({ content }).where(eq(interviewSessions.interviewId, id));
  await db
    .insert(aiInterviewUsage)
    .values({ interviewId: id, consumedTokens: 25, reservedTokens: 7 });
  await db
    .insert(aiMonthlyUsage)
    .values({ month: "2026-11", consumedTokens: 25, reservedTokens: 7 });
  const policy = defaultAiSettings();
  await db.insert(aiBudgetCalls).values({
    id: randomUUID(),
    interviewId: id,
    month: "2026-11",
    model: policy.model,
    requestHash: HASH,
    estimatedInputTokens: 22,
    maximumOutputTokens: 3,
    reservedTokens: 25,
    interviewLimit: policy.interviewTokenLimit,
    monthlyLimit: policy.monthlyTokenLimit,
    state: "settled",
    chargedTokens: 25,
    createdAt: START,
    expiresAt: new Date(START.getTime() + 60000),
  });
  const accounting = await ledger();
  const preserved = async () => {
    const [session] = await connection(2)
      .db.select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, id));
    expect(session).toMatchObject({
      content,
      originalBaseCommit: BASE,
      acceptedBaseCommit: BASE,
      revision: 0,
      firstStartedAt: firstStart,
    });
    expect(await ledger()).toEqual(accounting);
    return session;
  };
  return {
    id,
    owner,
    store,
    preserved,
    time: (value: Date) => {
      now = value;
    },
  };
}

beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  created = true;
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  for (let index = 0; index < 3; index++) {
    url.searchParams.set("application_name", `c4visual-session-1008-pool-${index}`);
    connections.push(connectDatabase(url.toString()));
  }
  await migrateDatabase(connection().db);
  url.searchParams.set("application_name", "c4visual-session-1008-control");
  control = new Client({ connectionString: url.toString() });
  url.searchParams.set("application_name", "c4visual-session-1008-observer");
  observer = new Client({ connectionString: url.toString() });
  await control.connect();
  await observer.connect();
  const pids = await Promise.all(
    connections.map(async ({ db }) => {
      const result = await db.execute(
        sql`select pg_backend_pid() as pid, current_database() as name`,
      );
      expect(result.rows[0]?.name).toBe(name);
      const pid = result.rows[0]?.pid;
      if (typeof pid !== "number") throw Error("Expected a PostgreSQL backend PID");
      return pid;
    }),
  );
  expect(new Set(pids).size).toBe(3);
  backendPids.push(...pids);
  const others = await Promise.all([
    control.query<{ pid: number }>("select pg_backend_pid() as pid"),
    observer.query<{ pid: number }>("select pg_backend_pid() as pid"),
  ]);
  expect(new Set([...pids, ...others.flatMap(({ rows }) => rows.map(({ pid }) => pid))]).size).toBe(
    5,
  );
});
beforeEach(async () => {
  if (!adminUrl) return;
  await connection().db.execute(
    sql`truncate interview_turns, interview_sessions, interviews, users, ai_budget_calls, ai_interview_usage, ai_monthly_usage, ai_settings cascade`,
  );
  await connection()
    .db.insert(aiSettings)
    .values({ id: 1, settings: { ...defaultAiSettings(), enabled: true } });
});
afterAll(async () => {
  if (!adminUrl || !created) return;
  console.info(`SESSION_PG_EVIDENCE=${JSON.stringify({ backendPids, lockWaits })}`);
  await Promise.allSettled([
    control?.end(),
    observer?.end(),
    ...connections.map(({ close }) => close()),
  ]);
  await dropOwnedPostgresDatabase(adminUrl, name);
});

describe.skipIf(!adminUrl)("real PostgreSQL interview session ownership and durable fences", () => {
  test("two independent acquire waiters observe one writer and one read-only tab", async () => {
    const s = await fixture();
    const results = await holding(
      s.id,
      () => [
        s.store(0).acquire(s.id, s.owner, { takeover: false }),
        s.store(1).acquire(s.id, s.owner, { takeover: false }),
      ],
      2,
    );
    expect(results.filter(({ writable }) => writable)).toHaveLength(1);
    expect(results.filter(({ writable }) => !writable)).toHaveLength(1);
    const winner = results.find(({ writable }) => writable);
    if (!winner) throw Error("Missing writer");
    const writer = writerOf(winner);
    expect(writer.generation).toBe(1);
    expect(results.find(({ writable }) => !writable)).toMatchObject({
      writable: false,
      writer: null,
    });
    const session = await s.preserved();
    expect(session?.leaseHash).toMatch(/^[a-f0-9]{64}$/);
    expect(session?.leaseHash).not.toBe(writer.token);
    expect(session?.generation).toBe(writer.generation);
  });

  test("two independent turn claim waiters launch once and retain durable request identity", async () => {
    const s = await fixture();
    const writer = writerOf(await s.store(0).acquire(s.id, s.owner, { takeover: false }));
    const results = await holding(
      s.id,
      () => [
        capture(
          s.store(0).claimTurn(s.id, s.owner, writer, {
            requestId: randomUUID(),
            inputHash: HASH,
            revision: 0,
          }),
        ),
        capture(
          s.store(1).claimTurn(s.id, s.owner, writer, {
            requestId: randomUUID(),
            inputHash: HASH,
            revision: 0,
          }),
        ),
      ],
      2,
    );
    expect(results.filter((result) => result.ok && result.value.launch)).toHaveLength(1);
    const lost = results.find((result) => !result.ok);
    if (!lost || lost.ok) throw Error("Expected a refused second turn");
    expect(lost.error).toMatchObject({ code: "conflict", details: { reason: "turn_running" } });
    const won = results.find((result) => result.ok && result.value.launch);
    if (!won?.ok || !won.value.fence) throw Error("Missing winning turn");
    expect(
      await s.store(2).claimTurn(s.id, s.owner, writer, {
        requestId: won.value.turn.requestId,
        inputHash: HASH,
        revision: 0,
      }),
    ).toMatchObject({ launch: false, fence: null, turn: { id: won.value.turn.id } });
    expect(await connection(2).db.select().from(interviewTurns)).toHaveLength(1);
    expect((await s.preserved())?.activeTurnId).toBe(won.value.turn.id);
  });

  test("another pool's takeover fences old publication and completion without local cancellation", async () => {
    const s = await fixture();
    const writer = writerOf(await s.store(0).acquire(s.id, s.owner, { takeover: false }));
    const old = await s
      .store(0)
      .claimTurn(s.id, s.owner, writer, { requestId: randomUUID(), inputHash: HASH, revision: 0 });
    if (!old.fence) throw Error("Missing old fence");
    const taken = writerOf(await s.store(2).acquire(s.id, s.owner, { takeover: true }));
    const fresh = await s
      .store(2)
      .claimTurn(s.id, s.owner, taken, { requestId: randomUUID(), inputHash: HASH, revision: 0 });
    if (!fresh.fence) throw Error("Missing fresh fence");
    await expect(s.store(1).publishTurn(old.fence, emptySessionContent())).rejects.toMatchObject({
      code: "conflict",
      details: { reason: "writer_lost" },
    });
    expect(await s.store(1).finishTurn(old.fence, "aborted")).toBe(false);
    expect(taken.generation).toBe(writer.generation + 1);
    expect(await s.preserved()).toMatchObject({
      generation: taken.generation,
      activeTurnId: fresh.fence.turnId,
    });
    expect(
      (await connection(2).db.select().from(interviewTurns)).find(
        ({ id }) => id === old.fence?.turnId,
      )?.status,
    ).toBe("aborted");
  });

  test("after a lapsed lease the old writer's renewal and another tab's acquisition race to one writer (#394)", async () => {
    const s = await fixture();
    const writer = writerOf(await s.store(0).acquire(s.id, s.owner, { takeover: false }));
    const turn = await s
      .store(0)
      .claimTurn(s.id, s.owner, writer, { requestId: randomUUID(), inputHash: HASH, revision: 0 });
    if (!turn.fence) throw Error("Missing turn");
    s.time(new Date(START.getTime() + 120_000));
    // Both wait behind the identity lock; whichever commits first decides the writer.
    const started: {
      renewal?: ReturnType<typeof capture<{ leaseExpiresAt: Date }>>;
      other?: ReturnType<InterviewSessionStore["acquire"]>;
    } = {};
    await holding<unknown>(
      s.id,
      () => {
        started.renewal = capture(s.store(1).heartbeat(s.id, s.owner, writer));
        started.other = s.store(2).acquire(s.id, s.owner, { takeover: false });
        return [started.renewal, started.other];
      },
      2,
    );
    if (!started.renewal || !started.other) throw Error("Missing waiters");
    const renewed = await started.renewal;
    const acquired = await started.other;
    const session = await s.preserved();
    if (renewed.ok) {
      // The renewal came first: the lapse's turn stays aborted, the other tab only reads.
      expect(acquired).toMatchObject({ writable: false, writer: null });
      expect(session).toMatchObject({ generation: writer.generation, activeTurnId: null });
    } else {
      expect(renewed.error).toMatchObject({ details: { reason: "writer_lost" } });
      expect(session?.generation).toBe(writerOf(acquired).generation);
      expect(writerOf(acquired).generation).toBe(writer.generation + 1);
    }
    expect(await s.store(0).finishTurn(turn.fence, "complete")).toBe(false);
    expect(
      (await connection(2).db.select().from(interviewTurns)).find(
        ({ id }) => id === turn.fence?.turnId,
      )?.status,
    ).toBe("aborted");
  });

  test("the production cancellation fence committed by another pool rejects a late publication", async () => {
    const s = await fixture();
    const writer = writerOf(await s.store(0).acquire(s.id, s.owner, { takeover: false }));
    const turn = await s
      .store(0)
      .claimTurn(s.id, s.owner, writer, { requestId: randomUUID(), inputHash: HASH, revision: 0 });
    if (!turn.fence) throw Error("Missing turn fence");
    await connection(2).db.transaction(async (tx) => {
      await tx.select().from(interviews).where(eq(interviews.id, s.id)).for("update");
      await fenceInterviewSession(tx, s.id, START, START);
      await tx
        .update(interviews)
        .set({ status: "cancelled", updatedAt: START })
        .where(eq(interviews.id, s.id));
    });
    await expect(s.store(1).publishTurn(turn.fence, emptySessionContent())).rejects.toMatchObject({
      code: "conflict",
      details: { reason: "not_active" },
    });
    expect(await s.store(1).finishTurn(turn.fence, "complete")).toBe(false);
    expect(await s.preserved()).toMatchObject({
      generation: writer.generation + 1,
      activeTurnId: null,
      leaseHash: null,
      terminalAt: START,
    });
    expect((await connection(2).db.select().from(interviewTurns))[0]?.status).toBe("aborted");
  });

  test("policy and clock are captured after the identity wait, refusing a now-expired publication", async () => {
    const first = new Date(START.getTime() - 86400000 + 30000);
    const deadline = new Date(START.getTime() + 30000);
    const s = await fixture(first);
    const writer = writerOf(await s.store(0).acquire(s.id, s.owner, { takeover: false }));
    const turn = await s
      .store(0)
      .claimTurn(s.id, s.owner, writer, { requestId: randomUUID(), inputHash: HASH, revision: 0 });
    if (!turn.fence) throw Error("Missing turn fence");
    const results = await holding(
      s.id,
      () => [capture(s.store(1).publishTurn(turn.fence, emptySessionContent()))],
      1,
      async () => {
        const policy = defaultAiSettings();
        await connection(2)
          .db.update(aiSettings)
          .set({
            settings: {
              ...policy,
              enabled: true,
              retention: { ...policy.retention, activeAbsoluteExpiryDays: 1 },
            },
          })
          .where(eq(aiSettings.id, 1));
        // The original lease lasts 60 seconds. Only the new absolute policy expires at 30 seconds;
        // a stale before-wait clock or policy would wrongly accept this result.
        s.time(deadline);
      },
    );
    expect(results[0]).toMatchObject({ ok: false, error: { code: "conflict" } });
    expect(await s.preserved()).toMatchObject({
      generation: writer.generation + 1,
      terminalAt: deadline,
      activeTurnId: null,
      leaseHash: null,
    });
    const [identity] = await connection(2)
      .db.select()
      .from(interviews)
      .where(eq(interviews.id, s.id));
    expect(identity).toMatchObject({ status: "expired", updatedAt: deadline, expiresAt: deadline });
  });
});
