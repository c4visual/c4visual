import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { interviewSessions, interviewSubmissionAttempts, interviews } from "../src/db/schema.ts";
import {
  databaseBefore,
  insertInterviewBefore,
  insertUserBefore,
  type TestDatabase,
} from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0018_interview_submissions");
});
afterAll(async () => {
  await database?.client.close();
});
test("0018 preserves existing confirmed intent and submitted receipts without manufacturing consent or attempts", async () => {
  const { db } = database;
  const owner = randomUUID(),
    active = randomUUID(),
    submitted = randomUUID();
  const now = new Date("2026-11-09T00:00:00Z");
  await insertUserBefore(db, { id: owner, provider: "migration", subject: owner });
  for (const interview of [
    { id: active, userId: owner, department: "sales", status: "confirmed", expiresAt: now },
    { id: submitted, userId: owner, department: "other", status: "submitted", expiresAt: now },
  ])
    await insertInterviewBefore(db, interview);
  const content = {
    ...emptySessionContent(),
    transcript: [{ role: "user", text: "Fictional preserved interview" }],
    providerHistory: [{ preserved: "Fictional private provider block" }],
  };
  // Deliberately use the old schema: its table has no confirmation column.
  for (const [id, proposal] of [
    [active, null],
    [submitted, 41],
  ] as const)
    await db.execute(
      sql`insert into interview_sessions (interview_id,first_started_at,last_participant_activity_at,deadline_kind,notice_version,notice_accepted_at,content,proposal_number,proposal_access_revoked_at) values (${id},${now},${now},'idle','1',${now},${JSON.stringify(content)}::jsonb,${proposal},${proposal === null ? null : now})`,
    );
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  const rows = await db.select().from(interviewSessions);
  expect(rows).toHaveLength(2);
  for (const row of rows)
    expect(row).toMatchObject({
      content,
      confirmation: null,
      proposalNumber: row.interviewId === submitted ? 41 : null,
      proposalAccessRevokedAt: row.interviewId === submitted ? now : null,
    });
  expect(await db.select().from(interviewSubmissionAttempts)).toEqual([]);
  expect((await db.select().from(interviews)).map((row) => row.status).sort()).toEqual([
    "confirmed",
    "submitted",
  ]);
});
