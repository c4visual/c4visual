import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { defaultAiSettings } from "../src/ai/defaults.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import {
  aiInterviewUsage,
  aiMonthlyUsage,
  aiSettings,
  auditEvents,
  interviewSessions,
  interviews,
  interviewTurns,
  users,
} from "../src/db/schema.ts";
import {
  databaseBefore,
  insertInterviewBefore,
  insertUserBefore,
  type TestDatabase,
} from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0016_interview_sessions");
});
afterAll(async () => {
  await database?.client.close();
});
test("session migration preserves existing invitations, users, policy, audit and token charges", async () => {
  const { db } = database;
  const user = {
    id: await insertUserBefore(db, {
      provider: "migration",
      subject: "known",
      lastLoginAt: new Date("2026-11-08Z"),
    }),
  };
  const invitation = {
    userId: user.id,
    department: "vertrieb",
    expiresAt: new Date("2026-11-22Z"),
  };
  const identity = { id: await insertInterviewBefore(db, invitation), ...invitation };
  const policy = defaultAiSettings("installation-selected-model");
  await db.insert(aiSettings).values({ id: 1, settings: policy });
  await db
    .insert(aiInterviewUsage)
    .values({ interviewId: identity.id, consumedTokens: 123, reservedTokens: 45 });
  // The columns of this migration's time (ADR-0044's report counters came later).
  await db.execute(
    sql`insert into ai_monthly_usage (month, consumed_tokens, reserved_tokens) values ('2026-11', 123, 45)`,
  );
  await db
    .insert(auditEvents)
    .values({ type: "interview-invite", actorId: user.id, details: { interviewId: identity.id } });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect((await db.select().from(users))[0]?.id).toBe(user.id);
  expect((await db.select().from(interviews))[0]).toMatchObject({
    ...identity,
    status: "invited",
    invitedBy: null,
  });
  expect((await db.select().from(aiSettings))[0]?.settings).toEqual(policy);
  expect((await db.select().from(aiInterviewUsage))[0]).toMatchObject({
    consumedTokens: 123,
    reservedTokens: 45,
  });
  expect((await db.select().from(aiMonthlyUsage))[0]).toMatchObject({
    consumedTokens: 123,
    reservedTokens: 45,
  });
  expect(await db.select().from(auditEvents)).toHaveLength(1);
  expect(await db.select().from(interviewSessions)).toEqual([]);
  expect(await db.select().from(interviewTurns)).toEqual([]);
});
