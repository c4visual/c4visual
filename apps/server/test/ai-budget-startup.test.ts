import { randomUUID } from "node:crypto";
import { expect, test, vi } from "vitest";
import { reserveBudgetCall } from "../src/ai/budget.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { aiBudgetCalls, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { useTestDatabases, useTestServer } from "./helpers.ts";

const database = useTestDatabases();
const startServer = useTestServer({ warm: true });

test.each([
  { elapsed: 10_001, expected: "pending" },
  { elapsed: 5 * 60_000 + 1, expected: "FST_ERR_HOOK_TIMEOUT" },
])("startup recovery after $elapsed ms is $expected", async ({ elapsed, expected }) => {
  const { app } = await startServer();
  const finish = Promise.withResolvers<void>();
  const reconcile = vi.spyOn(app.proposals, "reconcile").mockImplementation(async () => {
    await finish.promise;
    return { closed: [], deleted: [] };
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
  let state = "pending";
  const ready = app.ready().then(
    () => {
      state = "ready";
    },
    (error: Error & { code?: string }) => {
      state = error.code ?? error.message;
    },
  );
  try {
    await vi.waitFor(() => expect(reconcile).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(elapsed);
    expect(state).toBe(expected);
    finish.resolve();
    await ready;
    expect(state).toBe(expected === "pending" ? "ready" : expected);
  } finally {
    finish.resolve();
    await ready;
    vi.useRealTimers();
  }
});

test("startup conservatively charges durable crashed calls even when AI is disabled", async () => {
  const fixture = await database();
  const settings = { ...defaultAiSettings(), enabled: true };
  await fixture.db.insert(aiSettings).values({ id: 1, settings });
  const result = await reserveBudgetCall(fixture.db, {
    callId: randomUUID(),
    interviewId: randomUUID(),
    request: {
      model: settings.model,
      max_tokens: 100,
      messages: [{ role: "user", content: "test only" }],
    },
    count: async () => 100,
    now: () => new Date("2026-11-08T10:00:00Z"),
  });
  expect(result.kind).toBe("admitted");
  await fixture.db.update(aiSettings).set({ settings: { ...settings, enabled: false } });
  const server = await startServer({
    database: fixture,
    deps: { now: () => new Date("2026-11-08T11:00:00Z") },
  });
  await server.app.ready();
  expect(await fixture.db.select().from(aiMonthlyUsage)).toEqual([
    {
      month: "2026-11",
      consumedTokens: 466,
      reservedTokens: 0,
      reportConsumedTokens: 0,
      reportReservedTokens: 0,
      draftConsumedTokens: 0,
      draftReservedTokens: 0,
    },
  ]);
  expect((await fixture.db.select().from(aiBudgetCalls))[0]).toMatchObject({
    state: "unknown",
    chargedTokens: 466,
  });
});
