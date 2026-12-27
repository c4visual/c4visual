// Whatever deletes from a Word import while a save of it starts (#621), in a real PostgreSQL: the database of the other tests
// runs one transaction after the other and cannot show it. Skipped unless C4V_TEST_DATABASE_URL points at a server (as
// test/postgres.test.ts). Each run creates and drops its own database.
import { randomBytes, randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, beforeAll, expect, test } from "vitest";
import { users, wordImportFiles, wordImports } from "../src/db/schema.ts";
import { connectDatabase, type DatabaseConnection, migrateDatabase } from "../src/index.ts";
import { WordImportService } from "../src/word-imports/service.ts";
import { dropOwnedPostgresDatabase } from "./owned-postgres.ts";
import { eventually } from "./waiting.ts";

const adminUrl = process.env.C4V_TEST_DATABASE_URL;
const name = `c4v_test_${randomBytes(6).toString("hex")}`;
let connection: DatabaseConnection | undefined;

beforeAll(async () => {
  if (!adminUrl) return;
  const client = new Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query(`create database ${name}`);
  } finally {
    await client.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  connection = connectDatabase(url.toString());
  await migrateDatabase(connection.db);
});

afterAll(async () => {
  if (!adminUrl) return;
  await connection?.close();
  await dropOwnedPostgresDatabase(adminUrl, name);
});

const HOUR = 60 * 60 * 1000;

test
  .skipIf(!adminUrl)
  .each(["removing a file", "discarding it", "a fourth import", "the prune"] as const)(
  "a save that starts at the same time as %s loses nothing",
  async (what) => {
    const { db } = connection as DatabaseConnection;
    const start = Date.now();
    let now = start;
    const imports = new WordImportService({
      db,
      readWord: () => Promise.reject(new Error("not read here")),
      pictures: { addCleaned: async () => new Set(), refusedOf: async () => new Set() },
      uploads: { maxBytes: 1000, maxFiles: 1 },
      pictureLimits: { maxBytes: 1000 },
      now: () => new Date(now),
    });
    const person = { userId: randomUUID() };
    await db.insert(users).values({ id: person.userId, provider: "local", subject: person.userId });
    const { id } = await imports.create(person);
    const file = { import: id, name: "a.docx", bytes: 1, content: new Uint8Array(1) };
    const stored = await db
      .insert(wordImportFiles)
      .values([1, 2].map(() => ({ ...file, markdown: "x\n", lost: [] })))
      .returning({ id: wordImportFiles.id });
    if (what === "a fourth import") {
      now += 1;
      for (let count = 0; count < 2; count++) await imports.create(person);
    }
    const remove = {
      "removing a file": () => imports.removeFile(person, id, stored[0]?.id as string),
      "discarding it": () => imports.discard(person, id),
      "a fourth import": () => imports.create(person),
      "the prune": () => imports.prune(),
    }[what];

    const isWaiting = async () => {
      const { rows } = await db.execute(
        sql`select 1 from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`,
      );
      return rows.length > 0;
    };
    let removal: Promise<unknown> | undefined;
    let save: Promise<string[]> | undefined;
    await db.transaction(async (tx) => {
      await tx.select().from(wordImports).where(eq(wordImports.id, id)).for("update");
      // It has found the import free, and waits for the row.
      if (what === "the prune") now = start + 24 * HOUR;
      removal = remove().then(
        () => "done",
        (error: { code?: string }) => error.code,
      );
      await eventually(isWaiting);
      now = start;
      save = imports.save(person, id, async ({ files }) => {
        await removal;
        expect((await imports.get(person, id)).files).toHaveLength(2);
        return files.map((one) => one.id);
      });
    });
    expect(await save).toEqual(stored.map((one) => one.id));
    const isRefused = what === "removing a file" || what === "discarding it";
    expect(await removal).toBe(isRefused ? "conflict" : "done");
  },
);
