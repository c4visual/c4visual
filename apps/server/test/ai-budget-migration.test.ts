import { AI_DRAFT_TOKEN_DEFAULTS, AI_REPORT_TOKEN_DEFAULTS } from "@c4visual/api-contract";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { readAiSettings } from "../src/ai/settings.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { aiBudgetCalls, aiInterviewUsage, aiMonthlyUsage } from "../src/db/schema.ts";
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
  // Saved before the value stream reports (ADR-0045) and the drafts (#577): without their fields.
  const {
    reportTokenLimit: _,
    reportMonthlyTokenLimit: __,
    documentDraftsEnabled: _a,
    processDraftsEnabled: _b,
    draftTokenLimit: _c,
    draftMonthlyTokenLimit: _d,
    ...settings
  } = {
    ...defaultAiSettings("claude-existing-selection"),
    enabled: true,
    monthlyTokenLimit: 1000000,
  };
  await db.execute(
    sql`insert into ai_settings (id, settings) values (1, ${JSON.stringify(settings)}::jsonb)`,
  );
  // The columns of this migration's time (the report counters came later).
  await db.execute(
    sql`insert into ai_monthly_usage (month, consumed_tokens, reserved_tokens) values ('2026-11', 444, 123)`,
  );
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  // Every newer limit reads as its default and every newer AI use as off, with AI itself on.
  expect(await readAiSettings(db)).toEqual({
    ...settings,
    ...AI_REPORT_TOKEN_DEFAULTS,
    ...AI_DRAFT_TOKEN_DEFAULTS,
    documentDraftsEnabled: false,
    processDraftsEnabled: false,
  });
  expect(await db.select().from(aiMonthlyUsage)).toEqual([
    {
      month: "2026-11",
      consumedTokens: 444,
      reservedTokens: 123,
      reportConsumedTokens: 0,
      reportReservedTokens: 0,
      draftConsumedTokens: 0,
      draftReservedTokens: 0,
    },
  ]);
  expect(await db.select().from(aiInterviewUsage)).toEqual([]);
  expect(await db.select().from(aiBudgetCalls)).toEqual([]);
});
