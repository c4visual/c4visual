import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { aiMonthlyUsage, aiSettings, auditEvents, interviews, users } from "../src/db/schema.ts";
import { databaseBefore, insertUserBefore, type TestDatabase } from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0015_interview_invitations");
});
afterAll(async () => {
  await database?.client.close();
});
test("invitation migration preserves identities, settings, audit and usage, and enforces one open person/department", async () => {
  const { db } = database;
  const user = {
    id: await insertUserBefore(db, {
      provider: "oidc-fixture",
      subject: "known",
      lastLoginAt: new Date("2026-11-08Z"),
    }),
  };
  const settings = defaultAiSettings("claude-installation");
  await db.insert(aiSettings).values({ id: 1, settings });
  // The columns of this migration's time (ADR-0044's report counters came later).
  await db.execute(
    sql`insert into ai_monthly_usage (month, consumed_tokens, reserved_tokens) values ('2026-11', 111, 222)`,
  );
  await db
    .insert(auditEvents)
    .values({ type: "ai-settings-change", actorId: user.id, details: {} });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect((await db.select().from(users))[0]?.id).toBe(user.id);
  expect((await db.select().from(aiSettings))[0]?.settings).toEqual(settings);
  expect((await db.select().from(aiMonthlyUsage))[0]).toMatchObject({
    consumedTokens: 111,
    reservedTokens: 222,
  });
  expect(await db.select().from(auditEvents)).toHaveLength(1);
  expect(await db.select().from(interviews)).toEqual([]);
  const input = { userId: user.id, department: "vertrieb", expiresAt: new Date("2026-11-22Z") };
  await db.insert(interviews).values(input);
  await expect(db.insert(interviews).values({ ...input, status: "paused" })).rejects.toThrow();
  await db.insert(interviews).values({ ...input, status: "cancelled" });
  await db.insert(interviews).values({ ...input, department: "einkauf" });
  await expect(
    db.insert(interviews).values({ ...input, department: "../unsafe" }),
  ).rejects.toThrow();
});
