// The two guards of db/migrate.ts: an older build refuses a database that a newer build migrated,
// before drizzle's migrator would start on it without a word, and a build refuses a database older
// than the oldest release it upgrades from in one step (oldest-release.ts).

import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, expect, test } from "vitest";
import { MIGRATIONS_FOLDER, refuseNewerDatabase, refuseTooOldDatabase } from "../src/db/migrate.ts";
import { OLDEST_RELEASE } from "../src/db/oldest-release.ts";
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

test("a database from the oldest supported release or later always passes, an older one never", async () => {
  const oldest = full.entries.findIndex(({ tag }) => tag === OLDEST_RELEASE.migration.tag);
  expect(full.entries[oldest]).toMatchObject(OLDEST_RELEASE.migration);
  const { db, client } = await newDatabase();
  // Every state a database can be in: drizzle applies the pending migrations in one transaction, so its
  // last one is the last of a build, of a release or between two. From the newest back to none.
  await client.exec("begin");
  try {
    const states: { last: string | undefined; passes: boolean }[] = [];
    for (let count = full.entries.length; count >= 0; count--) {
      const next = full.entries[count];
      if (next) {
        await db.execute(
          sql`delete from drizzle.__drizzle_migrations where created_at >= ${next.when}`,
        );
      }
      states.push({
        last: full.entries[count - 1]?.tag,
        passes: await refuseTooOldDatabase(db).then(
          () => true,
          () => false,
        ),
      });
    }
    expect(states).toEqual(
      [...full.entries.map(({ tag }, index) => ({ last: tag, passes: index >= oldest }))]
        .reverse()
        // No applied migration: a fresh database, whose first start stopped before its transaction.
        .concat({ last: undefined as unknown as string, passes: true }),
    );
  } finally {
    await client.exec("rollback");
  }
});

test("the refusal of an older database names the release to start first, and changes nothing", async () => {
  const database = await databaseBefore("0048_oauth_refresh_history");
  try {
    const error = await refuseTooOldDatabase(database.db).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(
      `this version upgrades from ${OLDEST_RELEASE.version} or later. Nothing was changed. Start ${OLDEST_RELEASE.version} once`,
    );
    const { isTransientDatabaseError } = await import("../src/db/wait.ts");
    expect(isTransientDatabaseError(error)).toBe(false);
  } finally {
    await database.client.close();
  }
});
