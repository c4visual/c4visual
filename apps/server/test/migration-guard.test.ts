// The downgrade guard (db/migrate.ts): an older build refuses a database that a newer
// build migrated, before drizzle's migrator would start on it without a word.

import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { MIGRATIONS_FOLDER, refuseNewerDatabase } from "../src/db/migrate.ts";
import { databaseBefore, useTestDatabases } from "./helpers.ts";

interface Journal {
  entries: { idx: number; when: number; tag: string }[];
}

const newDatabase = useTestDatabases();
let dir: string;
let full: Journal;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "c4visual-migration-guard-"));
  full = JSON.parse(
    await readFile(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as Journal;
});
afterAll(() => rm(dir, { recursive: true, force: true }));

/** A copy of the migrations folder with the journal entries `keep` picks: another build's. */
async function folderWith(name: string, keep: (journal: Journal) => Journal["entries"]) {
  const folder = join(dir, name);
  await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = { ...full, entries: keep(full) };
  await writeFile(join(folder, "meta", "_journal.json"), JSON.stringify(journal));
  return folder;
}

test("a database this build migrated passes, as often as the server starts", async () => {
  const { db } = await newDatabase();
  await expect(refuseNewerDatabase(db)).resolves.toBeUndefined();
  await expect(refuseNewerDatabase(db)).resolves.toBeUndefined();
});

test("a fresh database, without drizzle's table, passes", async () => {
  // A new PGlite runs initdb, seconds on a loaded runner. The file's migrated database
  // without its schemas is a fresh one to the guard: dropped in a transaction, rolled back after.
  // A build that knows only the first migration would refuse the migrated one: here it passes.
  const { client, db } = await newDatabase();
  const first = await folderWith("first", (journal) => journal.entries.slice(0, 1));
  await client.exec("begin; drop schema drizzle cascade; drop schema public cascade");
  try {
    await expect(refuseNewerDatabase(db, first)).resolves.toBeUndefined();
  } finally {
    await client.exec("rollback");
  }
});

test("a database an older build migrated passes: its migrations are all known here", async () => {
  const database = await databaseBefore("0030_app_commits");
  try {
    await expect(refuseNewerDatabase(database.db)).resolves.toBeUndefined();
  } finally {
    await database.client.close();
  }
});

test("a build with fewer migrations refuses the database, and says what to do", async () => {
  const { db } = await newDatabase();
  const older = await folderWith("older", (journal) => journal.entries.slice(0, -2));
  const newest = full.entries.at(-1)?.when;
  await expect(refuseNewerDatabase(db, older)).rejects.toThrow(
    `The database was migrated by a newer C4visual than this build: 2 of its ${full.entries.length} applied migrations are unknown here (the newest: ${newest}). Start the newer version again, or restore the backup taken before the upgrade`,
  );
  // drizzle's migrator alone says nothing: it applies what is newer and ignores the rest.
  await expect(migrate(db, { migrationsFolder: older })).resolves.toBeUndefined();
});

test("a patch build whose own migration is newer than the database's last one still refuses", async () => {
  // The database has every migration; the build lacks one in the middle and has the newest: its
  // maximum equals the database's, only the sets differ.
  const { db } = await newDatabase();
  const patch = await folderWith("patch", (journal) =>
    journal.entries.filter((entry) => entry.tag !== "0030_app_commits"),
  );
  await expect(refuseNewerDatabase(db, patch)).rejects.toThrow(
    /1 of its \d+ applied migrations are unknown here/,
  );
});

test("the refusal is no transient error: the startup stops at once", async () => {
  const { isTransientDatabaseError } = await import("../src/db/wait.ts");
  const { db } = await newDatabase();
  const older = await folderWith("older-plain", (journal) => journal.entries.slice(0, 1));
  const error = await refuseNewerDatabase(db, older).then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(Error);
  expect((error as Error).constructor).toBe(Error);
  expect(isTransientDatabaseError(error)).toBe(false);
});
