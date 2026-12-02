import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Database } from "./client.ts";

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
  const table = (await db.execute(
    sql`select to_regclass('drizzle.__drizzle_migrations') is not null as present`,
  )) as unknown as { rows: { present: boolean }[] };
  if (table.rows[0]?.present !== true) return;
  const applied = (await db.execute(
    sql`select created_at::text as at from drizzle.__drizzle_migrations order by created_at`,
  )) as unknown as { rows: { at: string | null }[] };
  const unknown = applied.rows.map((row) => Number(row.at)).filter((at) => !known.has(at));
  if (unknown.length === 0) return;
  throw new Error(
    `The database was migrated by a newer C4visual than this build: ${unknown.length} of its ${applied.rows.length} applied migrations are unknown here (the newest: ${unknown.at(-1)}). Start the newer version again, or restore the backup taken before the upgrade (docs/operate/install.md, "Upgrade").`,
  );
}

/**
 * Applies pending migrations, after {@link refuseNewerDatabase}. Run once at startup, before the
 * server listens.
 */
export async function migrateDatabase(db: NodePgDatabase): Promise<void> {
  await refuseNewerDatabase(db);
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
