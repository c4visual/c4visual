import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Database } from "./client.ts";
import { OLDEST_RELEASE } from "./oldest-release.ts";

/**
 * drizzle-kit migrations: `drizzle/` next to the bundle (`pnpm build` copies them to
 * `dist/drizzle`), else `apps/server/drizzle` of the sources.
 */
export const MIGRATIONS_FOLDER = migrationsFolder();

function migrationsFolder(): string {
  const bundled = new URL("./drizzle/", import.meta.url);
  if (existsSync(new URL("meta/_journal.json", bundled))) return fileURLToPath(bundled);
  return fileURLToPath(new URL("../../drizzle", import.meta.url));
}

/** The applied migrations' `created_at`, oldest first; none on a database without drizzle's table. */
async function appliedMigrations(db: Database): Promise<number[]> {
  const table = (await db.execute(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  )) as unknown as { rows: { present: boolean }[] };
  if (table.rows[0]?.present !== true) return [];
  const applied = (await db.execute(
    sql`select created_at::text as at from drizzle.__drizzle_migrations order by created_at`,
  )) as unknown as { rows: { at: string | null }[] };
  return applied.rows.map((row) => Number(row.at));
}

/**
 * Refuses a database whose last migration is older than the last one of `oldest`, the oldest release an
 * upgrade in one step is supported and tested from. A database without an applied migration passes: a
 * fresh one, also after a first start that ended between drizzle's table and its one transaction.
 * Reads only, so the older version still starts on the database.
 *
 * @throws Error naming the release to upgrade to first
 */
export async function refuseTooOldDatabase(
  db: Database,
  oldest: {
    readonly version: string;
    readonly migration: { readonly when: number };
  } = OLDEST_RELEASE,
): Promise<void> {
  const last = (await appliedMigrations(db)).at(-1);
  if (last === undefined || last >= oldest.migration.when) return;
  throw new Error(
    `The database is from a C4visual before ${oldest.version}, and this version upgrades from ${oldest.version} or later. Nothing was changed. Start ${oldest.version} once on this database (C4V_IMAGE=ghcr.io/c4visual/c4visual:${oldest.version}), then this version (docs/operate/install.md, "Upgrade").`,
  );
}

/**
 * Refuses a database that a newer C4visual migrated: drizzle's migrator applies what is
 * newer than the database's last migration and ignores rows it does not know, so an older build
 * would start on a schema it was not written for (a rollback to the previous image without the
 * backup). Compares the applied migrations' `created_at` with the `when` values of this build's
 * journal as sets: a maximum misses a patch build whose own migration is newer than the
 * database's last one, and the hashes change with a reformatted migration file. A database
 * without drizzle's table (a fresh one) passes. Reads only.
 *
 * @throws Error naming how many applied migrations this build does not know, and what to do
 */
export async function refuseNewerDatabase(
  db: Database,
  folder: string = MIGRATIONS_FOLDER,
): Promise<void> {
  const known = new Set(
    readMigrationFiles({ migrationsFolder: folder }).map((migration) => migration.folderMillis),
  );
  const applied = await appliedMigrations(db);
  const unknown = applied.filter((at) => !known.has(at));
  if (unknown.length === 0) return;
  throw new Error(
    `The database was migrated by a newer C4visual than this build: ${unknown.length} of its ${applied.length} applied migrations are unknown here (the newest: ${unknown.at(-1)}). Start the newer version again, or restore the backup taken before the upgrade (docs/operate/install.md, "Upgrade").`,
  );
}

/**
 * Applies pending migrations, after {@link refuseNewerDatabase} and {@link refuseTooOldDatabase}. Run once at startup, before the
 * server listens.
 */
export async function migrateDatabase(db: NodePgDatabase): Promise<void> {
  await refuseNewerDatabase(db);
  await refuseTooOldDatabase(db);
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
