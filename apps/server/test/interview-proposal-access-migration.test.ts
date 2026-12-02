import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { emptySessionContent } from "../src/ai/session-types.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { auditEvents, interviewSessions, interviews } from "../src/db/schema.ts";
import {
  databaseBefore,
  insertInterviewBefore,
  insertUserBefore,
  type TestDatabase,
} from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0017_interview_proposal_access");
});
afterAll(async () => {
  await database?.client.close();
});
test("upgrading leaves submitted receipts/content/status intact and defaults the separate revocation marker to null", async () => {
  const { db } = database;
  const owner = randomUUID(),
    id = randomUUID();
  const now = new Date("2026-11-09T00:00:00Z");
  await insertUserBefore(db, { id: owner, provider: "migration", subject: owner });
  await insertInterviewBefore(db, {
    id,
    userId: owner,
    department: "vertrieb",
    status: "submitted",
    expiresAt: now,
  });
  const content = {
    ...emptySessionContent(),
    providerHistory: [{ preserved: "private provider content" }],
  };
  // The old table deliberately has no proposal_access_revoked_at column yet.
  await db.execute(
    sql`insert into interview_sessions (interview_id,first_started_at,last_participant_activity_at,deadline_kind,notice_version,notice_accepted_at,content,proposal_number) values (${id},${now},${now},'idle','1',${now},${JSON.stringify(content)}::jsonb,41)`,
  );
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  const [session] = await db.select().from(interviewSessions);
  expect(session).toMatchObject({
    interviewId: id,
    content,
    proposalNumber: 41,
    proposalAccessRevokedAt: null,
  });
  expect((await db.select().from(interviews))[0]?.status).toBe("submitted");
  await db.insert(auditEvents).values({
    type: "interview-proposal-revoke",
    actorId: owner,
    details: { interviewId: id, ownerId: owner, department: "vertrieb" },
  });
  expect(await db.select().from(auditEvents)).toHaveLength(1);
});
