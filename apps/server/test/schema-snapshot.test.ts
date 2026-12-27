// The schema (src/db/schema.ts) and the newest migration say the same. Every test database is built from
// drizzle/*.sql, so a change of the schema without its migration would only show where a test meets it:
// a check constraint, an index or a default would reach installs as a failing write.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { generateDrizzleJson } from "drizzle-kit/api";
import { expect, test } from "vitest";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";
import * as schema from "../src/db/schema.ts";

test("schema.ts has its migration: nothing is left to generate", async () => {
  const meta = join(MIGRATIONS_FOLDER, "meta");
  const newest = (await readdir(meta)).filter((name) => name.endsWith("_snapshot.json")).sort();
  const snapshot = JSON.parse(await readFile(join(meta, newest.at(-1) as string), "utf8"));
  // What drizzle-kit would write as the next snapshot. Compared as a whole and not through
  // `generateMigration`, which asks on the terminal whether a new column is a renamed one.
  const { id: _, prevId: __, ...current } = generateDrizzleJson(schema, snapshot.id);
  const { id: ___, prevId: ____, ...recorded } = snapshot;
  // Different? `pnpm --filter @c4visual/server db:generate`, and commit the new migration.
  expect(JSON.parse(JSON.stringify(current))).toEqual(recorded);
});
