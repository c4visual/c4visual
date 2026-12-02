import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { readAiSettings } from "../src/ai/settings.ts";
import { insertAuditEvent } from "../src/audit/store.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { auditEvents, users } from "../src/db/schema.ts";
import { databaseBefore, insertUserBefore, type TestDatabase } from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0013_ai_settings");
});
afterAll(async () => {
  await database?.client.close();
});
test("AI migration preserves existing users/audit and adds nonsecret policy plus the audit event", async () => {
  const { db, client } = database;
  const user = {
    id: await insertUserBefore(db, {
      provider: "test",
      subject: "before-ai",
      displayName: "Existing",
    }),
  };
  await client.exec("insert into audit_events (type, details) values ('sessions-end', '{}')");
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect(await db.select({ name: users.displayName }).from(users)).toEqual([{ name: "Existing" }]);
  expect(await db.select({ type: auditEvents.type }).from(auditEvents)).toEqual([
    { type: "sessions-end" },
  ]);
  expect(await readAiSettings(db)).toMatchObject({
    enabled: false,
    retention: { invitationExpiryDays: 14, closedProposalTranscriptDays: 90 },
  });
  await insertAuditEvent(db, {
    type: "ai-settings-change",
    actor: { userId: user.id, tokenId: null, transport: "rest" },
  });
  expect(await db.select().from(auditEvents)).toHaveLength(2);
});
