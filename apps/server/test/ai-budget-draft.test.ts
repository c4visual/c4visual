import { randomUUID } from "node:crypto";
import { describe, expect, test } from "vitest";
import {
  BUDGET_RESERVATION_TTL_MS,
  expireBudgetReservations,
  reserveBudgetCall,
  settleBudgetCall,
} from "../src/ai/budget.ts";
import { blockedBudget } from "../src/ai/budget-state.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { aiBudgetCalls, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";

// The drafts of documents and test cases on the shared ledger (#577, #578): `purpose: "draft"`,
// with a switch, a limit per draft and a month of their own, within the install's month.

const database = useTestDatabases();
const NOW = new Date("2026-12-28T12:00:00Z");
const RESERVE = 466; // 100 counted input + 10 % + 256 + 100 output allowance.
const LEAST = 356; // The same without any input.

async function setup(change: Partial<ReturnType<typeof defaultAiSettings>> = {}) {
  const { db } = await database();
  const settings = {
    ...defaultAiSettings(),
    enabled: true,
    documentDraftsEnabled: true,
    maxOutputTokens: 100,
    interviewTokenLimit: 100,
    monthlyTokenLimit: 10_000,
    draftTokenLimit: 1000,
    draftMonthlyTokenLimit: 5000,
    ...change,
  };
  await db.insert(aiSettings).values({ id: 1, settings });
  return { db, settings };
}
const draft = (count: () => Promise<number> = async () => 100) => ({
  callId: randomUUID(),
  interviewId: randomUUID(),
  purpose: "draft" as const,
  request: { model: defaultAiSettings().model, max_tokens: 100, messages: [] },
  count,
  now: () => NOW,
});

describe("draft token budgeting", () => {
  test("a draft reserves and settles on the month and the drafts' month, not on the reports'", async () => {
    const { db } = await setup();
    const admitted = await reserveBudgetCall(db, draft());
    if (admitted.kind !== "admitted") throw new Error(admitted.kind);
    expect(admitted.call).toMatchObject({ purpose: "draft", interviewLimit: 1000 });
    expect(await db.select().from(aiMonthlyUsage)).toMatchObject([
      { reservedTokens: RESERVE, draftReservedTokens: RESERVE, reportReservedTokens: 0 },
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
        draftConsumedTokens: 140,
        draftReservedTokens: 0,
        reportConsumedTokens: 0,
      },
    ]);
  });

  test("an expired draft reservation stays charged on the drafts' month", async () => {
    const { db } = await setup();
    await reserveBudgetCall(db, draft());
    await expireBudgetReservations(db, new Date(NOW.getTime() + BUDGET_RESERVATION_TTL_MS));
    expect(await db.select().from(aiMonthlyUsage)).toMatchObject([
      { consumedTokens: RESERVE, draftConsumedTokens: RESERVE, draftReservedTokens: 0 },
    ]);
  });

  test("with the drafts' switch off nothing is counted or reserved, though AI is on", async () => {
    const { db } = await setup({ documentDraftsEnabled: false });
    const count = async () => {
      throw new Error("must not count");
    };
    expect(await reserveBudgetCall(db, draft(count))).toEqual({ kind: "ai_disabled" });
    expect(await db.select().from(aiBudgetCalls)).toEqual([]);
  });

  test("the switch going off while the tokens are counted refuses the call", async () => {
    const { db, settings } = await setup();
    const count = async () => {
      await db.update(aiSettings).set({ settings: { ...settings, documentDraftsEnabled: false } });
      return 100;
    };
    expect(await reserveBudgetCall(db, draft(count))).toEqual({ kind: "ai_disabled" });
  });

  test.each([
    ["draft", { draftTokenLimit: RESERVE - 1 }],
    ["draft_month", { draftMonthlyTokenLimit: RESERVE - 1 }],
    ["month", { monthlyTokenLimit: RESERVE - 1 }],
  ] as const)("the limit %s refuses the call", async (scope, change) => {
    const { db } = await setup(change);
    expect(await reserveBudgetCall(db, draft())).toEqual({ kind: "budget_exhausted", scope });
  });

  test("a limit that refuses even the smallest draft is known without a request", async () => {
    const { db, settings } = await setup();
    const blocked = (change: Partial<typeof settings>) =>
      blockedBudget(db, { ...settings, ...change }, "draft", NOW);
    expect(await blocked({})).toBeNull();
    expect(await blocked({ draftTokenLimit: LEAST - 1 })).toBe("draft");
    await reserveBudgetCall(db, draft());
    expect(await blocked({ draftMonthlyTokenLimit: RESERVE + LEAST })).toBeNull();
    expect(await blocked({ draftMonthlyTokenLimit: RESERVE + LEAST - 1 })).toBe("draft_month");
    expect(await blocked({ monthlyTokenLimit: RESERVE + LEAST - 1 })).toBe("month");
    // Another use of the month counts against the install's limit only.
    expect(await blockedBudget(db, settings, "report", NOW)).toBeNull();
  });
});
