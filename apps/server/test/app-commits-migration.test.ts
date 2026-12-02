import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { insertAuditEvent } from "../src/audit/store.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { appCommits } from "../src/db/schema.ts";
import { appWrittenCommits } from "../src/model/app-commits.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { databaseBefore, type TestDatabase } from "./helpers.ts";

// Migration 0030: `app_commits` starts with the app's content writes the audit log still
// holds, read as `appWrittenCommits` read them from the audit log before.

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0030_app_commits");
});
afterAll(async () => {
  await database?.client.close();
});

const commit = (n: number) => n.toString(16).padStart(40, "0");

test("the migration records the audit log's app commits, planned as the audit rows say", async () => {
  const { db } = database;
  const actor = { userId: crypto.randomUUID(), tokenId: null, transport: "rest" } as const;
  const update = { type: "ref-update", actor, old: null, paths: ["a.c4v"] } as const;
  const events: RefUpdateEvent[] = [
    { ...update, origin: "form", ref: "main", new: commit(1) },
    { ...update, origin: "review", ref: "scenario/erp-2027", new: commit(2) },
    { ...update, origin: "import", ref: "main", new: commit(3) },
    // A form origin on a proposal ref is a client's change set.
    { ...update, origin: "form", ref: "proposal/3", new: commit(4) },
    { ...update, origin: "editor", ref: "main", new: commit(5) },
    { ...update, origin: "merge", ref: "main", new: commit(6) },
    // Planned once, a client's write once: not planned.
    { ...update, origin: "form", ref: "main", new: commit(7) },
    { ...update, origin: "editor", ref: "main", new: commit(7) },
    // Not the app's: a push, a ref set onto a commit, no content, a deleted branch.
    { ...update, origin: "git", ref: "main", new: commit(8) },
    { ...update, origin: "ref", ref: "scenario/x", new: commit(9), paths: [] },
    { ...update, origin: "form", ref: "main", new: commit(10), paths: [] },
    { ...update, origin: "review", ref: "proposal/3", new: null },
  ];
  for (const event of events) await insertAuditEvent(db, event);

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  const ids = Array.from({ length: 10 }, (_, index) => commit(index + 1));
  const found = await appWrittenCommits(db, ids);
  expect(ids.map((id) => found.get(id))).toEqual([
    true,
    true,
    true,
    false,
    false,
    false,
    false,
    undefined,
    undefined,
    undefined,
  ]);
  expect(await db.select().from(appCommits)).toHaveLength(7);
});
