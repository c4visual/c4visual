// The migration journal's order and the shipped migration files. drizzle's migrator reads
// only the newest applied row and applies a journal entry only when its `when` is later, so a
// migration that sorts before the last applied one is skipped on every existing install, without
// an error, while a fresh database (every test, CI) gets it. Migrations are generated in parallel
// story branches: the one that merges second must be generated again on top of the first.
// The downgrade guard compares the applied rows' `created_at` with the journal's `when` values,
// so a committed entry's `when` is as fixed as its file.

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { MIGRATIONS_FOLDER } from "../src/db/migrate.ts";

const RECORDED = fileURLToPath(new URL("./migration-hashes.json", import.meta.url));

interface JournalEntry {
  readonly idx: number;
  readonly when: number;
  readonly tag: string;
}

async function journal(): Promise<JournalEntry[]> {
  const text = await readFile(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8");
  return (JSON.parse(text) as { entries: JournalEntry[] }).entries;
}

test("the journal's entries are strictly increasing in idx and when", async () => {
  const entries = await journal();
  expect(entries.map((entry) => entry.idx)).toEqual(entries.map((_, index) => index));
  // A migration generated on a branch that merged second: generate it again on `main`
  // (`pnpm --filter @c4visual/server db:generate`), never move its entry by hand.
  const outOfOrder = entries.filter(
    (entry, index) => index > 0 && entry.when <= (entries[index - 1] as JournalEntry).when,
  );
  expect(outOfOrder.map((entry) => entry.tag)).toEqual([]);
  // The tag's number is the entry's position, so the files sort as the journal does.
  expect(entries.map((entry) => Number(entry.tag.slice(0, 4)))).toEqual(
    entries.map((entry) => entry.idx),
  );
});

test("every journal entry has its .sql file and the folder holds no other", async () => {
  const entries = await journal();
  const files = (await readdir(MIGRATIONS_FOLDER)).filter((name) => name.endsWith(".sql")).sort();
  expect(files).toEqual(entries.map((entry) => `${entry.tag}.sql`).sort());
});

test("a committed migration never changes: its hash and its `when` are recorded in test/migration-hashes.json", async () => {
  const recorded = JSON.parse(await readFile(RECORDED, "utf8")) as Record<
    string,
    { when: number; sha256: string }
  >;
  const current: Record<string, { when: number; sha256: string }> = {};
  for (const { tag, when } of await journal()) {
    // The hash drizzle stores in `drizzle.__drizzle_migrations`: SHA-256 of the file's text.
    const text = await readFile(join(MIGRATIONS_FOLDER, `${tag}.sql`));
    current[tag] = { when, sha256: createHash("sha256").update(text).digest("hex") };
  }
  // A new migration adds its entry at the end of the list. A changed hash of an older one means
  // a committed migration was edited: installs that applied it never get the change. A changed
  // `when` (a journal conflict resolved by hand, say) means every install that applied it holds a
  // `created_at` this build no longer knows, and the downgrade guard (`refuseNewerDatabase`)
  // refuses to start on it. Add a new migration instead.
  expect(current).toEqual(recorded);
  expect(Object.keys(recorded)).toEqual(Object.keys(current));
});
