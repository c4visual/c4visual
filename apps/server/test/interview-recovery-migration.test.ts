import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { interviewProposalEvidence, interviewSubmissionAttempts } from "../src/db/schema.ts";
import {
  databaseBefore,
  insertInterviewBefore,
  insertUserBefore,
  type TestDatabase,
} from "./helpers.ts";

let database: TestDatabase;
const now = new Date("2026-11-09T00:00:00Z"),
  hash = "a".repeat(64),
  base = "b".repeat(40),
  commit = "c".repeat(40);
beforeAll(async () => {
  database = await databaseBefore("0019_interview_submission_recovery");
});
afterAll(async () => {
  await database?.client.close();
});
test("0019/0020 preserve old pending/completed input and receipts without manufacturing carrier proof", async () => {
  const { db } = database,
    owner = randomUUID(),
    pending = randomUUID(),
    completed = randomUUID();
  await insertUserBefore(db, { id: owner, provider: "migration", subject: owner });
  const intent = { preserved: "Fictional historical recovery input" },
    content = {
      ...emptySessionContent(),
      transcript: [{ role: "user", text: "Fictional transcript" }],
    };
  for (const [id, status, department] of [
    [pending, "submitting", "sales"],
    [completed, "submitted", "buying"],
  ] as const) {
    await insertInterviewBefore(db, { id, userId: owner, department, status, expiresAt: now });
    await db.execute(
      sql`insert into interview_sessions (interview_id,first_started_at,last_participant_activity_at,deadline_kind,notice_version,notice_accepted_at,content) values (${id},${now},${now},'idle','1',${now},${JSON.stringify(content)}::jsonb)`,
    );
    await db.execute(
      sql`insert into interview_submission_attempts (interview_id,confirmation_id,revision,generation,confirmation_hash,base_commit,plan_hash,result_hash,content_hash,intent,state,proposal_number,proposal_commit,created_at,updated_at,completed_at) values (${id},${randomUUID()},0,0,${hash},${base},${hash},${hash},${hash},${JSON.stringify(intent)}::jsonb,${status === "submitted" ? "completed" : "pending"},${status === "submitted" ? 41 : null},${status === "submitted" ? commit : null},${now},${now},${status === "submitted" ? now : null})`,
    );
  }
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  const attempts = await db.select().from(interviewSubmissionAttempts);
  expect(attempts).toHaveLength(2);
  for (const row of attempts)
    expect(row).toMatchObject({
      intent,
      confirmationHash: hash,
      baseCommit: base,
      planHash: hash,
      resultHash: hash,
      contentHash: hash,
      executionVersion: 0,
      executionTokenHash: null,
      executionExpiresAt: null,
      proposalNumber: row.interviewId === completed ? 41 : null,
      proposalCommit: row.interviewId === completed ? commit : null,
    });
  expect(await db.select().from(interviewProposalEvidence)).toEqual([]);
  // Quarantine has the same enduring per-interview uniqueness as pending/completed outcomes.
  await expect(
    db.execute(
      sql`insert into interview_submission_attempts (interview_id,confirmation_id,revision,generation,confirmation_hash,base_commit,plan_hash,result_hash,content_hash,state,created_at,updated_at) values (${pending},${randomUUID()},0,0,${hash},${base},${hash},${hash},${hash},'quarantined',${now},${now})`,
    ),
  ).rejects.toThrow();
  expect(await db.select().from(interviewSubmissionAttempts)).toHaveLength(2);
});
