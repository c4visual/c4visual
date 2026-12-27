import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { parseSmtpUrl } from "../src/config.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import {
  mailCursor,
  mailOutbox,
  mailScannedEvents,
  roleAssignments,
  users,
} from "../src/db/schema.ts";
import { MailService } from "../src/mail/mail-service.ts";
import { insertEvent } from "../src/proposals/store.ts";
import { databaseBefore, type TestDatabase } from "./helpers.ts";

// Migration 0042 (`mail_scanned_events`): an install upgraded with a cursor keeps it. The events
// at or below it stay read; the ones above it are mailed once, as before the upgrade.

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0040_ai_budget_calls_interview_input");
});
afterAll(async () => {
  await database?.client.close();
});

test("the cursor of an upgraded install still marks what was read", async () => {
  const { db } = database;
  const at = new Date("2026-11-14T08:00:00.000Z");
  // The users table has had every column of today's since migration 0034.
  const [author, expert] = (
    await db
      .insert(users)
      .values([
        { provider: "test", subject: "a", email: "a@example.com" },
        { provider: "test", subject: "e", email: "e@example.com" },
      ])
      .returning({ id: users.id })
  ).map((user) => user.id);
  if (author === undefined || expert === undefined) throw new Error("no users");
  await db.insert(roleAssignments).values({ userId: expert, role: "expert" });
  const events: number[] = [];
  for (const number of [1, 2]) {
    // Seed only the columns already present before these migrations.
    const commit = "a".repeat(40);
    await db.execute(sql`
      insert into proposals (number, title, target_ref, ref, base_commit, head_commit, origin, created_by)
      values (${number}, ${`Vorschlag ${number}`}, 'main', ${`proposal/${number}`}, ${commit}, ${commit}, 'form', ${author})
    `);
    events.push(await insertEvent(db, { number, type: "created", actor: author, at }));
  }
  // Read up to the first event before the upgrade.
  await db.execute(sql`insert into ${mailCursor} (last_event_id) values (${events[0] ?? 0})`);

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  const mail = new MailService({
    config: { smtp: parseSmtpUrl("smtp://mail.example.com:587"), from: "c4v@example.com" },
    publicUrl: "https://c4visual.example.com",
    product: null,
    db,
    log: { info: () => {}, warn: () => {}, error: () => {} },
    recordAudit: async () => {},
    workspaceLocale: async () => undefined,
    transport: async () => {},
    now: () => new Date(at.getTime() + 60_000),
    settleMs: 0,
  });
  // The scan notes the one it had not read; whoever decides on it is told, and nobody of the other.
  await mail.scan();
  expect(await mail.tellDuties()).toBe(1);
  await mail.scan();
  expect(await mail.tellDuties()).toBe(0);
  const queued = await db
    .select({ proposal: mailOutbox.proposal, userId: mailOutbox.userId })
    .from(mailOutbox);
  expect(queued).toEqual([{ proposal: 2, userId: expert }]);
  expect(await db.select().from(mailScannedEvents)).toEqual([]);
  const [cursor] = await db.select().from(mailCursor);
  expect(cursor?.lastEventId).toBe(events[1]);
});
