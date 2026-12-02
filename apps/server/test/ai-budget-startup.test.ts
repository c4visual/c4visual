import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { reserveBudgetCall } from "../src/ai/budget.ts";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { aiBudgetCalls, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { useTestDatabases, useTestServer } from "./helpers.ts";

const database = useTestDatabases();
const startServer = useTestServer({ warm: true });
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
    { month: "2026-11", consumedTokens: 466, reservedTokens: 0 },
  ]);
  expect((await fixture.db.select().from(aiBudgetCalls))[0]).toMatchObject({
    state: "unknown",
    chargedTokens: 466,
  });
});
