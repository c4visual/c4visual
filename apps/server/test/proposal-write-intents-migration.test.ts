import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { proposals } from "../src/db/schema.ts";
import { insertWriteIntent, loadWriteIntents } from "../src/proposals/store.ts";
import { databaseBefore, type TestDatabase } from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0040_ai_budget_calls_interview_input");
});
afterAll(async () => {
  await database?.client.close();
});

test("upgrading from 0039 preserves a proposal and lets it record its pending write", async () => {
  const { db } = database;
  const author = "42d4a0ce-735c-4544-a4e0-f3a6cd75f7a2";
  const parent = "a".repeat(40);
  const commit = "b".repeat(40);
  await db.execute(
    sql`insert into users (id, provider, subject) values (${author}, 'test', 'author')`,
  );
  await db.execute(sql`
    insert into proposals (number, title, target_ref, ref, base_commit, head_commit, origin, created_by)
    values (1, 'Existing', 'main', 'proposal/1', ${parent}, ${parent}, 'form', ${author})
  `);

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect(await db.select().from(proposals)).toMatchObject([
    { number: 1, title: "Existing", headCommit: parent },
  ]);
  await insertWriteIntent(db, { number: 1, kind: "append", parent, commit, actor: author });
  expect(await loadWriteIntents(db, 1)).toMatchObject([
    { number: 1, kind: "append", parent, commit },
  ]);
});
