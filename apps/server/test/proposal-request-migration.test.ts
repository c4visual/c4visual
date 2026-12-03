import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { proposals } from "../src/db/schema.ts";
import { insertProposal } from "../src/proposals/store.ts";
import { databaseBefore, type TestDatabase } from "./helpers.ts";

let database: TestDatabase;
beforeAll(async () => {
  // 0039 is the shared released baseline. Run all later migrations from there.
  database = await databaseBefore("0040_ai_budget_calls_interview_input");
});
afterAll(async () => {
  await database?.client.close();
});

test("existing proposals survive the upgrade and each author can reserve a request ID once", async () => {
  const { db } = database;
  const author = "42d4a0ce-735c-4544-a4e0-f3a6cd75f7a2";
  const requestId = "de10005a-0803-48a5-b79d-9f486ff40dbf";
  const commit = "a".repeat(40);
  await db.execute(
    sql`insert into users (id, provider, subject) values (${author}, 'test', 'author')`,
  );
  await db.execute(sql`
    insert into proposals (number, title, target_ref, ref, base_commit, head_commit, origin, created_by)
    values (1, 'Existing', 'main', 'proposal/1', ${commit}, ${commit}, 'form', ${author})
  `);

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  expect(await db.select().from(proposals)).toMatchObject([
    { number: 1, title: "Existing", requestId: null, requestHash: null },
  ]);
  const row = {
    title: "Proposed",
    targetRef: "main",
    baseCommit: commit,
    headCommit: commit,
    origin: "form",
    createdBy: author,
    requestId,
    requestHash: "hash",
  } as const;
  expect(await insertProposal(db, { ...row, number: 2, ref: "proposal/2" })).toBe(true);
  expect(await insertProposal(db, { ...row, number: 3, ref: "proposal/3" })).toBe(false);
});
