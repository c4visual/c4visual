import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { insertAuditEvent } from "../src/audit/store.ts";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import { pushedMergeUpdates } from "../src/documents/pushed-merges.ts";
import type { RefUpdateEvent } from "../src/write/audit.ts";
import { databaseBefore, type TestDatabase } from "./helpers.ts";

// Migration 0065: `pushed_merges` starts with the updates the audit log still holds, in their order.

let database: TestDatabase;
beforeAll(async () => {
  database = await databaseBefore("0065_pushed_merges");
});
afterAll(async () => {
  await database?.client.close();
});

const commit = (n: number) => n.toString(16).padStart(40, "0");

test("the migration takes over every update of `main` and the scenarios, the first of each commit", async () => {
  const { db } = database;
  const actor = { userId: crypto.randomUUID(), tokenId: null, transport: "git" } as const;
  const update = { type: "ref-update", actor, origin: "git", ref: "main", paths: [] } as const;
  const events: RefUpdateEvent[] = [
    { ...update, ref: "scenario/erp-2027", old: null, new: commit(9) },
    { ...update, old: commit(1), new: commit(3) },
    // The same commit on a second branch: the first counts.
    { ...update, ref: "scenario/erp-2027", old: commit(9), new: commit(3) },
    { ...update, origin: "merge", proposal: 7, old: commit(3), new: commit(2) },
    { ...update, origin: "editor", old: commit(2), new: commit(4) },
    { ...update, origin: "merge", ref: "scenario/erp-2027", old: commit(3), new: commit(5) },
    // A proposal's branch, a deleted branch.
    { ...update, ref: "proposal/7", old: commit(1), new: commit(6) },
    { ...update, ref: "scenario/erp-2027", old: commit(5), new: null },
  ];
  for (const event of events) await insertAuditEvent(db, event);

  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });

  expect(await pushedMergeUpdates(db)).toEqual([
    { from: null, to: commit(9) },
    { from: commit(1), to: commit(3) },
    { from: commit(3), to: commit(2) },
    { from: commit(2), to: commit(4) },
    { from: commit(3), to: commit(5) },
  ]);
});
