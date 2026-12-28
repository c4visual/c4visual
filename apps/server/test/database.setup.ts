import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import type { TestProject } from "vitest/node";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";

/** A migration a test database can stop before (`TEST_DATABASE.before`). */
export type MigrationBefore = (typeof TEST_DATABASE.before)[number];

declare module "vitest" {
  export interface ProvidedContext {
    /** Absolute path of a migrated PGlite data directory (tarball): test databases boot from it. */
    migratedDatabase: string;
    /**
     * Data directories (tarballs) migrated up to, not including, a migration, by its tag: a test
     * of that migration boots from one (`databaseBefore` in test/helpers.ts).
     */
    databasesBefore: Record<MigrationBefore, string>;
  }
}

/**
 * Where the test databases' PostgreSQL differs from PGlite's default, to boot with less work.
 * A boot unpacks the data directory into PGlite's in-memory file system file by file, then
 * PostgreSQL sets up its shared buffers, so its CPU grows with both. PGlite's defaults give a
 * 41 MB tarball (a 16 MB WAL segment and three databases of 7-8 MB) and 128 MB of buffers; this
 * leaves 15 MB and 16 MB. The tests need no more: their tables hold a few rows, and they use only
 * PGlite's database `postgres` and create no database from a template.
 */
export const TEST_DATABASE = {
  /** initdb's `--wal-segsize` in MB (its least; default 16). */
  walSegmentMb: 1,
  /** `shared_buffers` of every boot (`alter system`, kept in the data directory). */
  sharedBuffers: "16MB",
  /** The template databases, dropped before the migrations. */
  dropped: ["template0", "template1"],
  /**
   * Migrations whose tests start on the schema before them (`databasesBefore`), in journal order:
   * one initdb and one run of the migrations serve them all and the migrated database, instead of
   * an initdb and two migration runs inside the test.
   */
  before: [
    "0003_api_token_scopes",
    "0013_ai_settings",
    "0014_budget_reservations",
    "0015_interview_invitations",
    "0016_interview_sessions",
    "0017_interview_proposal_access",
    "0018_interview_submissions",
    "0019_interview_submission_recovery",
    "0030_app_commits",
    "0040_ai_budget_calls_interview_input",
    "0048_oauth_refresh_history",
    "0065_pushed_merges",
  ],
} as const;

interface Journal {
  entries: { tag: string }[];
}

/**
 * A copy of the migrations folder whose journal ends before `tag`, so drizzle's migrator applies
 * the migrations up to it; on the full folder later, it applies the rest.
 */
async function migrationsBefore(tag: string, into: string): Promise<string> {
  const folder = join(into, `migrations-before-${tag}`);
  await cp(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journalPath = join(folder, "meta", "_journal.json");
  const journal = JSON.parse(await readFile(journalPath, "utf8")) as Journal;
  const index = journal.entries.findIndex((entry) => entry.tag === tag);
  if (index < 1) throw new Error(`TEST_DATABASE.before: no migration after the first is ${tag}`);
  journal.entries = journal.entries.slice(0, index);
  await writeFile(journalPath, JSON.stringify(journal));
  return folder;
}

/** Saves the data directory as it is now, as a boot finds it: at a checkpoint, no WAL to replay. */
async function dump(database: PGlite, file: string): Promise<string> {
  await database.exec("checkpoint");
  const data = await database.dumpDataDir("none");
  await writeFile(file, new Uint8Array(await data.arrayBuffer()));
  return file;
}

/**
 * Runs the migrations once per run on an in-process PostgreSQL (PGlite) and saves its data
 * directory, so `useTestDatabases` (test/helpers.ts) boots every test database from it instead of
 * running initdb and the migrations in each test file. On the way it saves the data directory
 * before each migration of `TEST_DATABASE.before`.
 */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const dir = await mkdtemp(join(tmpdir(), "c4visual-server-db-"));
  const template = new PGlite({
    initDbStartParams: [`--wal-segsize=${TEST_DATABASE.walSegmentMb}`],
  });
  try {
    for (const name of TEST_DATABASE.dropped) {
      // PostgreSQL refuses to drop a template database.
      await template.query("update pg_database set datistemplate = false where datname = $1", [
        name,
      ]);
      await template.exec(`drop database ${name}`);
    }
    await template.exec(`alter system set shared_buffers = '${TEST_DATABASE.sharedBuffers}'`);
    const db = drizzle({ client: template });
    const before = {} as Record<MigrationBefore, string>;
    for (const tag of TEST_DATABASE.before) {
      await migrate(db, { migrationsFolder: await migrationsBefore(tag, dir) });
      before[tag] = await dump(template, join(dir, `before-${tag}.tar`));
    }
    await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
    project.provide("migratedDatabase", await dump(template, join(dir, "migrated.tar")));
    project.provide("databasesBefore", before);
  } catch (error) {
    await rm(dir, { recursive: true, force: true });
    throw error;
  } finally {
    await template.close();
  }
  return () => rm(dir, { recursive: true, force: true });
}
