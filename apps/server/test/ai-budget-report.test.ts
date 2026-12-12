import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  BUDGET_RESERVATION_TTL_MS,
  expireBudgetReservations,
  reserveBudgetCall,
  settleBudgetCall,
} from "../src/ai/budget.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { aiBudgetCalls, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";

// The value stream reports on the interview's ledger (ADR-0045): `purpose: "report"`, the report's
// id as the accounting id, its own limit per report and per month, within the install's month.

const database = useTestDatabases();
const MODEL = defaultAiSettings().model;
const NOW = new Date("2026-12-12T12:00:00Z");
const REQUEST = {
  model: MODEL,
  max_tokens: 100,
  system: "Policy",
  messages: [{ role: "user", content: "A value stream" }],
};
const RESERVE = 466; // 100 counted input + 10 % + 256 + 100 output allowance.

async function setup(limits: { report?: number; reportMonth?: number; month?: number } = {}) {
  const fixture = await database();
  await fixture.db.insert(aiSettings).values({
    id: 1,
    settings: {
      ...defaultAiSettings(),
      enabled: true,
      maxOutputTokens: 100,
      interviewTokenLimit: 1000,
      monthlyTokenLimit: limits.month ?? 10_000,
      reportTokenLimit: limits.report ?? 1000,
      reportMonthlyTokenLimit: limits.reportMonth ?? 5000,
    },
  });
  return fixture;
}
const report = (reportId = randomUUID()) => ({
  callId: randomUUID(),
  interviewId: reportId,
  purpose: "report" as const,
  request: REQUEST,
  count: async () => 100,
  now: () => NOW,
});

describe("report token budgeting", () => {
  test("a report call reserves on the month and the reports' month, and settles both", async () => {
    const { db } = await setup();
    const admitted = await reserveBudgetCall(db, report());
    expect(admitted.kind).toBe("admitted");
    if (admitted.kind !== "admitted") return;
    expect(admitted.call).toMatchObject({ purpose: "report", interviewLimit: 1000 });
    expect(await db.select().from(aiMonthlyUsage)).toMatchObject([
      { reservedTokens: RESERVE, reportReservedTokens: RESERVE, reportConsumedTokens: 0 },
    ]);
    await settleBudgetCall(
      db,
      admitted.call.id,
      { inputTokens: 90, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, outputTokens: 50 },
      NOW,
    );
    expect(await db.select().from(aiMonthlyUsage)).toMatchObject([
      {
        consumedTokens: 140,
        reservedTokens: 0,
        reportConsumedTokens: 140,
        reportReservedTokens: 0,
      },
    ]);
  });

  test("an interview call leaves the reports' counters alone", async () => {
    const { db } = await setup();
    const admitted = await reserveBudgetCall(db, { ...report(), purpose: "interview" });
    expect(admitted.kind).toBe("admitted");
    expect(await db.select().from(aiMonthlyUsage)).toMatchObject([
      { reservedTokens: RESERVE, reportReservedTokens: 0 },
    ]);
  });

  test("the per-report limit refuses before generation", async () => {
    const { db } = await setup({ report: RESERVE - 1 });
    expect(await reserveBudgetCall(db, report())).toEqual({
      kind: "budget_exhausted",
      scope: "report",
    });
    expect(await db.select().from(aiBudgetCalls)).toEqual([]);
  });

  test("the reports' monthly limit refuses once the month's reports used it", async () => {
    const { db } = await setup({ reportMonth: RESERVE * 2 });
    expect((await reserveBudgetCall(db, report())).kind).toBe("admitted");
    expect((await reserveBudgetCall(db, report())).kind).toBe("admitted");
    expect(await reserveBudgetCall(db, report())).toEqual({
      kind: "budget_exhausted",
      scope: "report_month",
    });
  });

  test("the install's monthly limit counts reports too", async () => {
    const { db } = await setup({ month: RESERVE, report: 10_000 });
    expect((await reserveBudgetCall(db, report())).kind).toBe("admitted");
    expect(await reserveBudgetCall(db, report())).toEqual({
      kind: "budget_exhausted",
      scope: "month",
    });
  });

  test("an expired report reservation stays charged on the reports' counters", async () => {
    const { db } = await setup();
    expect((await reserveBudgetCall(db, report())).kind).toBe("admitted");
    await expireBudgetReservations(db, new Date(NOW.getTime() + BUDGET_RESERVATION_TTL_MS));
    expect(await db.select().from(aiMonthlyUsage)).toMatchObject([
      {
        consumedTokens: RESERVE,
        reservedTokens: 0,
        reportConsumedTokens: RESERVE,
        reportReservedTokens: 0,
      },
    ]);
  });
});
