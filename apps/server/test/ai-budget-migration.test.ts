import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { aiBudgetCalls, aiInterviewUsage, aiMonthlyUsage, aiSettings } from "../src/db/schema.ts";
import { databaseBefore, type TestDatabase } from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0014_budget_reservations");
});
afterAll(async () => {
  await database?.client.close();
});
test("budget migration preserves configured policy and existing monthly consumption", async () => {
  const { db } = database;
  const settings = {
    ...defaultAiSettings("claude-existing-selection"),
    enabled: true,
    monthlyTokenLimit: 1000000,
  };
  await db.insert(aiSettings).values({ id: 1, settings });
  await db
    .insert(aiMonthlyUsage)
    .values({ month: "2026-11", consumedTokens: 444, reservedTokens: 123 });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect(await readAiSettings(db)).toEqual(settings);
  expect(await db.select().from(aiMonthlyUsage)).toEqual([
    { month: "2026-11", consumedTokens: 444, reservedTokens: 123 },
  ]);
  expect(await db.select().from(aiInterviewUsage)).toEqual([]);
  expect(await db.select().from(aiBudgetCalls)).toEqual([]);
});
