// The test databases of test/helpers.ts: an instance is reused by the next test of the file,
// so it must come back as the migrations left it, without rows. The tests run in order and check
// each other's leftovers on purpose. The file boots three instances (the first in `beforeAll`), the
// least that shows two databases in one test and the replacement of a closed one, and one of the
// data directory before a migration; a boot is cheap since test/database.setup.ts keeps the
// data directory small.

import type { PGlite } from "@electric-sql/pglite";
import { describe, expect, test } from "vitest";
import { apiTokens, compiledModels, roleMappings, sessions } from "../src/db/schema.ts";
import { TEST_DATABASE } from "./database.setup.ts";
import { databaseBefore, userWith, useTestDatabases } from "./helpers.ts";

const newDatabase = useTestDatabases();

/** Rows per table of the app schema. */
async function rowCounts(client: PGlite): Promise<Record<string, number>> {
  const { rows } = await client.query<{ name: string }>(
    "select table_name as name from information_schema.tables where table_schema = 'public'",
  );
  const counts: Record<string, number> = {};
  for (const { name } of rows) {
    const { rows: count } = await client.query<{ n: number }>(
      `select count(*)::int as n from "${name}"`,
    );
    counts[name] = count[0]?.n ?? -1;
  }
  return counts;
}

function expectEmpty(counts: Record<string, number>) {
  expect(Object.keys(counts)).toContain("users");
  expect(Object.entries(counts).filter(([, count]) => count !== 0)).toEqual([]);
}

describe("useTestDatabases", () => {
  let first: PGlite | undefined;
  let second: PGlite | undefined;

  test("a test fills two databases of its own", async () => {
    const one = await newDatabase();
    const two = await newDatabase();
    expect(two.client).not.toBe(one.client);
    expectEmpty(await rowCounts(one.client));
    const userId = await userWith(one, [{ role: "admin" }, { role: "keyuser", department: "a" }]);
    await one.db.insert(sessions).values({
      tokenHash: "x".repeat(64),
      userId,
      expiresAt: new Date(Date.now() + 60_000),
    });
    await one.db
      .insert(apiTokens)
      .values({ userId, name: "t", tokenHash: "y".repeat(64), scopes: ["read"] });
    await one.db.insert(roleMappings).values({ idpGroup: "g", role: "viewer" });
    await one.db
      .insert(compiledModels)
      .values({ commitSha: "a".repeat(40), engineVersion: "v", result: {} as never });
    await userWith(two, []);
    expect(await rowCounts(one.client)).toMatchObject({
      users: 1,
      role_assignments: 2,
      sessions: 1,
      api_tokens: 1,
      role_mappings: 1,
      compiled_models: 1,
    });
    expect(await rowCounts(two.client)).toMatchObject({ users: 1 });
    first = one.client;
    second = two.client;
  });

  test("the next test gets the same instances back, without rows", async () => {
    const one = await newDatabase();
    const two = await newDatabase();
    expect(new Set([one.client, two.client])).toEqual(new Set([first, second]));
    expectEmpty(await rowCounts(one.client));
    expectEmpty(await rowCounts(two.client));
    await one.client.close();
  });

  test("a database the test closed is replaced by a new one", async () => {
    const one = await newDatabase();
    const two = await newDatabase();
    expect(one.client.closed).toBe(false);
    expect(two.client.closed).toBe(false);
    expect([first, second]).toContain(one.client);
    expect([first, second]).not.toContain(two.client);
    expectEmpty(await rowCounts(two.client));
  });
});

/** The small data directory: WAL segments, buffers, only the database `postgres`. */
async function expectSmall(client: PGlite) {
  const setting = async (name: string) => {
    const { rows } = await client.query<{ value: string }>("select current_setting($1) as value", [
      name,
    ]);
    return rows[0]?.value;
  };
  expect(await setting("wal_segment_size")).toBe(`${TEST_DATABASE.walSegmentMb}MB`);
  expect(await setting("shared_buffers")).toBe(TEST_DATABASE.sharedBuffers);
  const { rows } = await client.query<{ name: string }>(
    "select datname as name from pg_database order by 1",
  );
  expect(rows.map((row) => row.name)).toEqual(["postgres"]);
  expect((await client.query("select current_database() as name")).rows).toEqual([
    { name: "postgres" },
  ]);
}

describe("the migrated data directory", () => {
  test("boots with small WAL segments and buffers and no template databases", async () => {
    const { client } = await newDatabase();
    await expectSmall(client);
  });
});

describe("the data directories before a migration", () => {
  test("stop before 0003_api_token_scopes and boot as small", async () => {
    const { client } = await databaseBefore("0003_api_token_scopes");
    try {
      await expectSmall(client);
      // drizzle's journal: 0000 to 0002 applied.
      const applied = await client.query<{ n: number }>(
        "select count(*)::int as n from drizzle.__drizzle_migrations",
      );
      expect(applied.rows).toEqual([{ n: 3 }]);
      const columns = await client.query<{ name: string }>(
        "select column_name as name from information_schema.columns where table_name = 'api_tokens'",
      );
      expect(columns.rows.map((row) => row.name)).not.toContain("scopes");
      expect(columns.rows.map((row) => row.name)).toContain("token_hash");
    } finally {
      await client.close();
    }
  });
});
