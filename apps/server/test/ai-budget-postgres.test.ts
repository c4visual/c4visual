// Opt-in real PostgreSQL locking checks through separate production-driver pools. Like postgres.test.ts,
// C4V_TEST_DATABASE_URL must point to an explicitly selected disposable test server. This file
// creates/drops its own randomly named database; no app, SDK or provider request is involved.
import { randomBytes, randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { expireBudgetReservations, reserveBudgetCall, settleBudgetCall } from "../src/ai/budget.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { connectDatabase, type DatabaseConnection } from "../src/db/client.ts";
import { migrateDatabase } from "../src/db/migrate.ts";
import { aiBudgetCalls, aiInterviewUsage, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_budget_${randomBytes(6).toString("hex")}`;
const connections: DatabaseConnection[] = [];
let control: Client | undefined;
let observer: Client | undefined;
let backendPids: unknown[] = [];
const observedLockWaits: { minimum: number; actual: number }[] = [];
const NOW = new Date("2026-11-08T12:00:00Z");
const EXPIRED = new Date("2026-11-08T13:00:00Z");
const model = defaultAiSettings().model;
const request = {
  model,
  max_tokens: 100,
  messages: [{ role: "user", content: "fictional locking fixture" }],
};
const RESERVE = 466;
function connection(index = 0) {
  const found = connections[index];
  if (!found) throw new Error("No opt-in PostgreSQL connection");
  return found;
}
async function admin(statement: string) {
  if (!/^c4v_budget_[0-9a-f]{12}$/.test(name)) throw new Error("Invalid disposable database name");
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
function input(interviewId = randomUUID(), callId = randomUUID()) {
  return { interviewId, callId, request, count: async () => 100, now: () => NOW };
}
async function waitForBlockedBackends(minimum: number) {
  let actual = 0;
  await vi.waitFor(
    async () => {
      if (!observer) throw new Error("No observer connection");
      const result = await observer.query<{ count: number }>(
        "select count(*)::int as count from pg_stat_activity where datname = $1 and wait_event_type = 'Lock'",
        [name],
      );
      actual = result.rows[0]?.count ?? 0;
      expect(actual).toBeGreaterThanOrEqual(minimum);
    },
    { timeout: 2500, interval: 20 },
  );
  observedLockWaits.push({ minimum, actual });
}
async function holding<T>(
  statement: string,
  start: () => readonly Promise<T>[],
  blocked: number,
  beforeRelease?: () => void,
): Promise<T[]> {
  if (!control) throw new Error("No control connection");
  await control.query("BEGIN");
  let tasks: readonly Promise<T>[] = [];
  try {
    await control.query(statement);
    tasks = start();
    await waitForBlockedBackends(blocked);
    beforeRelease?.();
    await control.query("COMMIT");
    return await Promise.all(tasks);
  } finally {
    await control.query("ROLLBACK");
    await Promise.allSettled(tasks);
  }
}

beforeAll(async () => {
  if (!adminUrl) return;
  await admin(`create database ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  url.searchParams.set("application_name", "c4visual-budget-1006-test");
  for (let index = 0; index < 4; index++) connections.push(connectDatabase(url.toString()));
  await migrateDatabase(connection().db);
  control = new Client({ connectionString: url.toString() });
  observer = new Client({ connectionString: url.toString() });
  await control.connect();
  await observer.connect();
  const pids = await Promise.all(
    connections.map(async ({ db }) => {
      const result = await db.execute(
        sql`select pg_backend_pid() as pid, current_database() as name`,
      );
      expect(result.rows[0]?.name).toBe(name);
      return result.rows[0]?.pid;
    }),
  );
  expect(new Set(pids).size).toBe(4);
  backendPids = pids;
});
beforeEach(async () => {
  if (!adminUrl) return;
  await connection().db.execute(
    sql`truncate ai_budget_calls, ai_interview_usage, ai_monthly_usage, ai_settings`,
  );
  await connection()
    .db.insert(aiSettings)
    .values({
      id: 1,
      settings: {
        ...defaultAiSettings(),
        enabled: true,
        maxOutputTokens: 100,
        interviewTokenLimit: 700,
        monthlyTokenLimit: 1000,
      },
    });
});
afterAll(async () => {
  if (!adminUrl) return;
  console.info(
    `BUDGET_PG_EVIDENCE=${JSON.stringify({ backendPids, lockWaits: observedLockWaits })}`,
  );
  await Promise.allSettled([
    control?.end(),
    observer?.end(),
    ...connections.map((item) => item.close()),
  ]);
  await dropOwnedPostgresDatabase(adminUrl, name);
});

describe.skipIf(!adminUrl)("real PostgreSQL independent-connection budget locks", () => {
  test("different interviews cannot spend the same monthly capacity after a real shared-row wait", async () => {
    await connection().db.insert(aiMonthlyUsage).values({ month: "2026-11" });
    const results = await holding(
      "select * from ai_monthly_usage where month = '2026-11' for update",
      () => connections.map(({ db }) => reserveBudgetCall(db, input())),
      4,
    );
    expect(results.filter((item) => item.kind === "admitted")).toHaveLength(2);
    expect(
      results.filter((item) => item.kind === "budget_exhausted" && item.scope === "month"),
    ).toHaveLength(2);
    expect(await connection().db.select().from(aiMonthlyUsage)).toEqual([
      {
        month: "2026-11",
        consumedTokens: 0,
        reservedTokens: RESERVE * 2,
        reportConsumedTokens: 0,
        reportReservedTokens: 0,
        draftConsumedTokens: 0,
        draftReservedTokens: 0,
      },
    ]);
    expect(await connection().db.select().from(aiBudgetCalls)).toHaveLength(2);
  });

  test("one interview remains capped across months and a boundary retry releases the old-month lock", async () => {
    const interviewId = randomUUID();
    await connection().db.insert(aiInterviewUsage).values({ interviewId });
    await connection()
      .db.insert(aiMonthlyUsage)
      .values([{ month: "2026-10" }, { month: "2026-11" }]);
    let clock = new Date("2026-10-31T23:59:59Z");
    const count = vi.fn(async () => 100);
    const results = await holding(
      `select * from ai_interview_usage where interview_id = '${interviewId}' for update`,
      () => [
        reserveBudgetCall(connection(0).db, { ...input(interviewId), count, now: () => clock }),
        reserveBudgetCall(connection(1).db, {
          ...input(interviewId),
          now: () => new Date("2026-11-01T00:00:01Z"),
        }),
      ],
      2,
      () => {
        clock = new Date("2026-11-01T00:00:01Z");
      },
    );
    expect(results[0]).toEqual({ kind: "budget_exhausted", scope: "interview" });
    expect(results[1]).toMatchObject({ kind: "admitted", call: { month: "2026-11" } });
    expect(count).toHaveBeenCalledTimes(1);
    expect(await connection().db.select().from(aiInterviewUsage)).toEqual([
      { interviewId, consumedTokens: 0, reservedTokens: RESERVE },
    ]);
    const monthly = await connection().db.select().from(aiMonthlyUsage);
    expect(monthly.find((item) => item.month === "2026-10")?.reservedTokens).toBe(0);
    expect(monthly.find((item) => item.month === "2026-11")?.reservedTokens).toBe(RESERVE);
  });

  test("duplicate call ids and settlement/expiry races charge once across separate backends", async () => {
    const call = input();
    await connection().db.insert(aiMonthlyUsage).values({ month: "2026-11" });
    const admission = await holding(
      "select * from ai_monthly_usage where month = '2026-11' for update",
      () => [reserveBudgetCall(connection(0).db, call), reserveBudgetCall(connection(1).db, call)],
      2,
    );
    expect(admission.filter((item) => item.kind === "admitted")).toHaveLength(1);
    expect(admission.filter((item) => item.kind === "duplicate")).toHaveLength(1);
    const usage = {
      inputTokens: 705,
      cacheReadInputTokens: 40,
      cacheCreationInputTokens: 20,
      outputTokens: 35,
    };
    await holding<unknown>(
      "select * from ai_monthly_usage where month = '2026-11' for update",
      () => [
        settleBudgetCall(connection(0).db, call.callId, usage, EXPIRED),
        expireBudgetReservations(connection(1).db, EXPIRED),
        expireBudgetReservations(connection(2).db, EXPIRED),
      ],
      3,
    );
    expect(await connection().db.select().from(aiMonthlyUsage)).toEqual([
      {
        month: "2026-11",
        consumedTokens: 800,
        reservedTokens: 0,
        reportConsumedTokens: 0,
        reportReservedTokens: 0,
        draftConsumedTokens: 0,
        draftReservedTokens: 0,
      },
    ]);
    expect(await connection().db.select().from(aiInterviewUsage)).toEqual([
      { interviewId: call.interviewId, consumedTokens: 800, reservedTokens: 0 },
    ]);
    expect((await connection().db.select().from(aiBudgetCalls))[0]).toMatchObject({
      state: "settled",
      chargedTokens: 800,
      overshootTokens: 800 - RESERVE,
    });
    expect(await settleBudgetCall(connection(3).db, call.callId, usage, EXPIRED)).toMatchObject({
      kind: "duplicate",
      chargedTokens: 800,
    });
    expect(await reserveBudgetCall(connection(0).db, input(call.interviewId))).toEqual({
      kind: "budget_exhausted",
      scope: "interview",
    });
  });
});
