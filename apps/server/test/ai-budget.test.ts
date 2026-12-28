import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import {
  BUDGET_RESERVATION_TTL_MS,
  expireBudgetReservations,
  reserveBudgetCall,
  runBudgetedCall,
  settleBudgetCall,
} from "../src/ai/budget.ts";
import { freezeBudgetRequest, type KnownBudgetUsage } from "../src/ai/budget-request.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import { aiBudgetCalls, aiInterviewUsage, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { useTestDatabases } from "./helpers.ts";

const database = useTestDatabases();
const MODEL = defaultAiSettings().model;
const NOW = new Date("2026-11-08T12:00:00Z");
const AFTER = new Date(NOW.getTime() + BUDGET_RESERVATION_TTL_MS);
const REQUEST = {
  model: MODEL,
  max_tokens: 100,
  system: "Policy",
  messages: [{ role: "user", content: "A precise question" }],
};
const USAGE: KnownBudgetUsage = {
  inputTokens: 5,
  cacheReadInputTokens: 40,
  cacheCreationInputTokens: 20,
  outputTokens: 35,
};
const RESERVE = 466; // 100 estimated input + 10% + 256 fixed margin + 100 complete output/thinking.
async function setup(limits: { interview?: number; monthly?: number } = {}) {
  const fixture = await database();
  const settings = {
    ...defaultAiSettings(),
    enabled: true,
    maxOutputTokens: 100,
    interviewTokenLimit: limits.interview ?? 1000,
    monthlyTokenLimit: limits.monthly ?? 10000,
  };
  await fixture.db.insert(aiSettings).values({ id: 1, settings });
  return { ...fixture, settings };
}
function input(interviewId = randomUUID(), callId = randomUUID()) {
  return { callId, interviewId, request: REQUEST, count: async () => 100, now: () => NOW };
}
async function balances(db: Awaited<ReturnType<typeof setup>>["db"]) {
  return {
    month: await db.select().from(aiMonthlyUsage),
    interview: await db.select().from(aiInterviewUsage),
    calls: await db.select().from(aiBudgetCalls),
  };
}

describe("atomic interview token budgeting", () => {
  test("budget before configuration initialization stays disabled and cannot overwrite the configured install model", async () => {
    const { db } = await database();
    const count = vi.fn(async () => 100);
    const generate = vi.fn();
    expect(await runBudgetedCall(db, { ...input(), count, generate })).toEqual({
      kind: "ai_disabled",
    });
    expect(count).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(await db.select().from(aiSettings)).toEqual([]);
    expect((await readAiSettings(db, "claude-installation-override")).model).toBe(
      "claude-installation-override",
    );
    expect(await balances(db)).toEqual({ month: [], interview: [], calls: [] });
  });

  test("counts and generates the SAME deep-frozen exact body, while preserving original field/array order", async () => {
    const { db } = await setup();
    const original = {
      messages: [{ content: "Original", role: "user" }],
      max_tokens: 100,
      model: MODEL,
      tools: [{ name: "first" }, { name: "second" }],
      cache_control: { type: "ephemeral" },
    };
    const serialized = JSON.stringify(original);
    let counted: unknown;
    const generated = vi.fn(async (request) => {
      expect(request).toBe(counted);
      expect(JSON.stringify(request)).toBe(serialized);
      return { value: "safe answer", usage: USAGE };
    });
    const result = await runBudgetedCall(db, {
      ...input(),
      request: original,
      count: async (request) => {
        counted = request;
        expect(Object.isFrozen(request)).toBe(true);
        expect(Object.isFrozen(request.messages)).toBe(true);
        const originalMessage = original.messages[0];
        if (!originalMessage) throw new Error("Missing test message");
        originalMessage.content = "Changed after freeze";
        original.tools.reverse();
        return 100;
      },
      generate: generated,
    });
    expect(result).toMatchObject({
      kind: "completed",
      value: "safe answer",
      settlement: { actualTokens: 100, chargedTokens: 100 },
    });
    expect(generated).toHaveBeenCalledTimes(1);
    const stored = (await balances(db)).calls[0];
    expect(stored).toMatchObject({
      model: MODEL,
      requestHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      reservedTokens: RESERVE,
      maximumOutputTokens: 100,
      estimatedInputTokens: 100,
      state: "settled",
      actualUsage: USAGE,
    });
    expect(JSON.stringify(stored)).not.toMatch(/Original|Changed after freeze|safe answer|Policy/);
    expect(freezeBudgetRequest({ model: MODEL, max_tokens: 100, a: 1 }).hash).toBe(
      freezeBudgetRequest({ a: 1, max_tokens: 100, model: MODEL }).hash,
    );
  });

  test("call and interview identity are frozen before any counter await", async () => {
    const { db } = await setup();
    const mutable = input();
    const originalCallId = mutable.callId;
    const originalInterviewId = mutable.interviewId;
    const counter = async () => {
      mutable.callId = randomUUID();
      mutable.interviewId = randomUUID();
      return 100;
    };
    mutable.count = counter;
    expect(await reserveBudgetCall(db, mutable)).toMatchObject({
      kind: "admitted",
      call: { id: originalCallId, interviewId: originalInterviewId },
    });
  });

  test.each(["throw", "negative", "fraction", "nan"] as const)(
    "count failure %s admits no call and never invokes generation",
    async (failure) => {
      const { db } = await setup();
      const generate = vi.fn();
      const result = await runBudgetedCall(db, {
        ...input(),
        count: async () => {
          if (failure === "throw") throw new Error("sensitive provider failure details");
          return failure === "negative" ? -1 : failure === "fraction" ? 1.5 : Number.NaN;
        },
        generate,
      });
      expect(result).toEqual({ kind: "count_failed" });
      expect(generate).not.toHaveBeenCalled();
      expect(await balances(db)).toEqual({ month: [], interview: [], calls: [] });
    },
  );

  test("parallel calls cannot reuse per-interview capacity", async () => {
    const { db } = await setup();
    const interviewId = randomUUID();
    const outcomes = await Promise.all(
      Array.from({ length: 8 }, () => reserveBudgetCall(db, input(interviewId))),
    );
    expect(outcomes.filter((item) => item.kind === "admitted")).toHaveLength(2);
    expect(outcomes.filter((item) => item.kind === "budget_exhausted")).toHaveLength(6);
    const totals = await balances(db);
    expect(totals.month[0]).toMatchObject({ reservedTokens: RESERVE * 2, consumedTokens: 0 });
    expect(totals.interview[0]).toMatchObject({ reservedTokens: RESERVE * 2, consumedTokens: 0 });
    expect(totals.calls).toHaveLength(2);
  });

  test("different interviews compete atomically for one month and denial never generates", async () => {
    const { db } = await setup({ monthly: 1000 });
    const generate = vi.fn(async () => ({ value: "unknown final usage" }));
    const results = await Promise.all(
      Array.from({ length: 8 }, () => runBudgetedCall(db, { ...input(), generate })),
    );
    expect(generate).toHaveBeenCalledTimes(2);
    expect(results.filter((item) => item.kind === "budget_exhausted")).toHaveLength(6);
    expect((await balances(db)).month[0]?.reservedTokens).toBe(RESERVE * 2);
  });

  test("same immutable call id gives one generation only; different request/interview conflicts", async () => {
    const { db } = await setup();
    const call = input();
    const generate = vi.fn(async () => ({ value: "one", usage: USAGE }));
    const results = await Promise.all(
      Array.from({ length: 6 }, () => runBudgetedCall(db, { ...call, generate })),
    );
    expect(generate).toHaveBeenCalledTimes(1);
    expect(results.filter((item) => item.kind === "duplicate")).toHaveLength(5);
    expect((await balances(db)).month[0]).toMatchObject({ consumedTokens: 100, reservedTokens: 0 });
    expect(
      await reserveBudgetCall(db, { ...call, request: { ...REQUEST, system: "Different" } }),
    ).toEqual({ kind: "call_conflict" });
    expect(await reserveBudgetCall(db, { ...call, interviewId: randomUUID() })).toEqual({
      kind: "call_conflict",
    });
  });

  test("an invalid generation clock cannot bypass reservation expiry", async () => {
    const { db } = await setup();
    const generate = vi.fn();
    const now = vi
      .fn()
      .mockReturnValueOnce(NOW)
      .mockReturnValueOnce(NOW)
      .mockReturnValue(new Date(Number.NaN));
    expect(await runBudgetedCall(db, { ...input(), now, generate })).toEqual({
      kind: "reservation_expired",
    });
    expect(generate).not.toHaveBeenCalled();
    expect((await balances(db)).month[0]?.reservedTokens).toBe(RESERVE);
  });

  test("known final usage sums all disjoint cache categories once, frees only known unused capacity", async () => {
    const { db } = await setup();
    const call = input();
    expect((await reserveBudgetCall(db, call)).kind).toBe("admitted");
    expect(await settleBudgetCall(db, call.callId, USAGE, NOW)).toEqual({
      kind: "settled",
      actualTokens: 100,
      chargedTokens: 100,
      overshootTokens: 0,
    });
    expect(await settleBudgetCall(db, call.callId, USAGE, AFTER)).toMatchObject({
      kind: "duplicate",
      chargedTokens: 100,
    });
    expect(await settleBudgetCall(db, call.callId, { ...USAGE, outputTokens: 36 }, NOW)).toEqual({
      kind: "usage_conflict",
    });
    expect((await balances(db)).month[0]).toMatchObject({ consumedTokens: 100, reservedTokens: 0 });
  });

  test("crash/aborted stream reserves remain occupied until unknown expiry, then late usage retains the charge floor", async () => {
    const { db } = await setup();
    const call = input();
    expect(
      await runBudgetedCall(db, {
        ...call,
        generate: async () => {
          throw new Error("aborted stream");
        },
      }),
    ).toEqual({ kind: "generation_failed", callId: call.callId });
    expect(await expireBudgetReservations(db, NOW)).toBe(0);
    expect((await balances(db)).month[0]).toMatchObject({
      consumedTokens: 0,
      reservedTokens: RESERVE,
    });
    expect(await expireBudgetReservations(db, AFTER)).toBe(1);
    expect(await expireBudgetReservations(db, AFTER)).toBe(0);
    expect(await settleBudgetCall(db, call.callId, USAGE, AFTER)).toMatchObject({
      kind: "settled",
      actualTokens: 100,
      chargedTokens: RESERVE,
    });
    expect(await settleBudgetCall(db, call.callId, USAGE, AFTER)).toMatchObject({
      kind: "duplicate",
      chargedTokens: RESERVE,
    });
    expect((await balances(db)).month[0]).toMatchObject({
      consumedTokens: RESERVE,
      reservedTokens: 0,
    });
  });

  test("late settlement and parallel sweep are idempotent even if sweep has not yet marked expiry", async () => {
    const { db } = await setup();
    const call = input();
    await reserveBudgetCall(db, call);
    await Promise.all([
      expireBudgetReservations(db, AFTER),
      expireBudgetReservations(db, AFTER),
      settleBudgetCall(db, call.callId, USAGE, AFTER),
    ]);
    const totals = await balances(db);
    expect(totals.month[0]).toMatchObject({ consumedTokens: RESERVE, reservedTokens: 0 });
    expect(totals.interview[0]).toMatchObject({ consumedTokens: RESERVE, reservedTokens: 0 });
    expect(totals.calls[0]).toMatchObject({
      state: "settled",
      actualUsage: USAGE,
      chargedTokens: RESERVE,
    });
  });

  test.each([false, true])(
    "actual overshoot is stored, reported and blocks future admission (late=%s)",
    async (late) => {
      const { db } = await setup({ interview: 700, monthly: 700 });
      const call = input();
      await reserveBudgetCall(db, call);
      if (late) await expireBudgetReservations(db, AFTER);
      const result = await settleBudgetCall(
        db,
        call.callId,
        { ...USAGE, inputTokens: 705 },
        late ? AFTER : NOW,
      );
      expect(result).toMatchObject({
        chargedTokens: 800,
        actualTokens: 800,
        overshootTokens: 800 - RESERVE,
      });
      expect((await balances(db)).calls[0]).toMatchObject({
        chargedTokens: 800,
        overshootTokens: 800 - RESERVE,
      });
      expect(await reserveBudgetCall(db, input(call.interviewId))).toEqual({
        kind: "budget_exhausted",
        scope: "interview",
      });
      expect(await reserveBudgetCall(db, input())).toEqual({
        kind: "budget_exhausted",
        scope: "month",
      });
      expect((await balances(db)).month[0]).toMatchObject({
        consumedTokens: 800,
        reservedTokens: 0,
      });
    },
  );

  test("month is selected after counting and late settlement retains it across rollover", async () => {
    const { db } = await setup();
    let clock = new Date("2026-10-31T23:59:59Z");
    const call = input();
    const admitted = await reserveBudgetCall(db, {
      ...call,
      now: () => clock,
      count: async () => {
        clock = new Date("2026-11-01T00:00:01Z");
        return 100;
      },
    });
    expect(admitted).toMatchObject({
      kind: "admitted",
      call: { month: "2026-11", createdAt: clock },
    });
    await settleBudgetCall(db, call.callId, USAGE, new Date("2026-12-01T00:00:00Z"));
    const totals = await balances(db);
    expect(totals.month).toEqual([
      {
        month: "2026-11",
        consumedTokens: RESERVE,
        reservedTokens: 0,
        reportConsumedTokens: 0,
        reportReservedTokens: 0,
        draftConsumedTokens: 0,
        draftReservedTokens: 0,
      },
    ]);
  });

  test("a month boundary while waiting for SQL locks retries admission without recounting/mutating", async () => {
    const { db } = await setup();
    const count = vi.fn(async () => 100);
    let tick = 0;
    const result = await reserveBudgetCall(db, {
      ...input(),
      count,
      now: () => new Date(tick++ === 0 ? "2026-10-31T23:59:59Z" : "2026-11-01T00:00:01Z"),
    });
    expect(result).toMatchObject({ kind: "admitted", call: { month: "2026-11" } });
    expect(count).toHaveBeenCalledTimes(1);
    expect((await balances(db)).month.find((row) => row.month === "2026-10")?.reservedTokens).toBe(
      0,
    );
  });

  test.each(["lower-month", "lower-interview", "disable", "model", "output"] as const)(
    "live policy after blocked count wins: %s",
    async (change) => {
      const { db, settings } = await setup();
      const generate = vi.fn();
      const result = await runBudgetedCall(db, {
        ...input(),
        generate,
        count: async () => {
          const updated = {
            ...settings,
            ...(change === "lower-month" ? { monthlyTokenLimit: 200 } : {}),
            ...(change === "lower-interview" ? { interviewTokenLimit: 200 } : {}),
            ...(change === "disable" ? { enabled: false } : {}),
            ...(change === "model" ? { model: "claude-new-selection" } : {}),
            ...(change === "output" ? { maxOutputTokens: 50 } : {}),
          };
          await db.update(aiSettings).set({ settings: updated }).where(eq(aiSettings.id, 1));
          return 100;
        },
      });
      expect(result).toEqual(
        change === "lower-month"
          ? { kind: "budget_exhausted", scope: "month" }
          : change === "lower-interview"
            ? { kind: "budget_exhausted", scope: "interview" }
            : { kind: change === "disable" ? "ai_disabled" : "policy_changed" },
      );
      expect(generate).not.toHaveBeenCalled();
      expect((await balances(db)).calls).toHaveLength(0);
    },
  );

  test("a settlement write failure keeps the complete reservation and can be retried once", async () => {
    const { db, client } = await setup();
    const call = input();
    await reserveBudgetCall(db, call);
    await client.exec(`CREATE FUNCTION fail_budget_settlement() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'injected settlement failure'; END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_budget_settlement BEFORE UPDATE ON ai_interview_usage FOR EACH ROW EXECUTE FUNCTION fail_budget_settlement();`);
    try {
      await expect(settleBudgetCall(db, call.callId, USAGE, NOW)).rejects.toThrow();
      const totals = await balances(db);
      expect(totals.month[0]).toMatchObject({ consumedTokens: 0, reservedTokens: RESERVE });
      expect(totals.interview[0]).toMatchObject({ consumedTokens: 0, reservedTokens: RESERVE });
      expect(totals.calls[0]).toMatchObject({
        state: "reserved",
        chargedTokens: 0,
        actualUsage: null,
      });
    } finally {
      await client.exec(
        "DROP TRIGGER fail_budget_settlement ON ai_interview_usage; DROP FUNCTION fail_budget_settlement();",
      );
    }
    expect(await settleBudgetCall(db, call.callId, USAGE, NOW)).toMatchObject({
      kind: "settled",
      chargedTokens: 100,
    });
    expect((await balances(db)).month[0]).toMatchObject({ consumedTokens: 100, reservedTokens: 0 });
  });

  test("a retry in another month never recounts or changes frozen request identity", async () => {
    const { db, settings } = await setup();
    const call = input();
    await reserveBudgetCall(db, call);
    await db
      .update(aiSettings)
      .set({ settings: { ...settings, model: "claude-changed-after-call", enabled: false } });
    const count = vi.fn(async () => 999);
    const result = await reserveBudgetCall(db, {
      ...call,
      count,
      now: () => new Date("2026-12-01T00:00:00Z"),
    });
    expect(result).toMatchObject({
      kind: "duplicate",
      call: { month: "2026-11", model: MODEL, estimatedInputTokens: 100 },
    });
    expect(count).not.toHaveBeenCalled();
    expect((await balances(db)).month).toHaveLength(1);
  });

  test("missing or invalid final usage remains charged as unknown instead of being released", async () => {
    const { db } = await setup();
    const missing = input();
    expect(
      await runBudgetedCall(db, {
        ...missing,
        generate: async () => ({ value: "interrupted response" }),
      }),
    ).toMatchObject({ kind: "usage_unknown", callId: missing.callId });
    await expect(
      settleBudgetCall(db, missing.callId, { ...USAGE, outputTokens: Number.NaN }, NOW),
    ).rejects.toThrow("Invalid budget usage");
    expect(await expireBudgetReservations(db, AFTER)).toBe(1);
    expect((await balances(db)).month[0]).toMatchObject({
      consumedTokens: RESERVE,
      reservedTokens: 0,
    });
  });

  test("a SQL failure after the month update rolls back both ledgers and the immutable call", async () => {
    const { db, client } = await setup();
    const call = input();
    await client.exec(`CREATE FUNCTION fail_budget_update() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'injected accounting failure'; END; $$ LANGUAGE plpgsql;
      CREATE TRIGGER fail_budget_update BEFORE UPDATE ON ai_interview_usage FOR EACH ROW EXECUTE FUNCTION fail_budget_update();`);
    try {
      await expect(reserveBudgetCall(db, call)).rejects.toThrow();
      expect(await balances(db)).toEqual({ month: [], interview: [], calls: [] });
    } finally {
      await client.exec(
        "DROP TRIGGER fail_budget_update ON ai_interview_usage; DROP FUNCTION fail_budget_update();",
      );
    }
    expect((await reserveBudgetCall(db, call)).kind).toBe("admitted");
  });
});
