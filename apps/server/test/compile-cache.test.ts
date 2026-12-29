import type { CompileResult } from "@c4visual/engine";
import { and, eq } from "drizzle-orm";
import { describe, expect, test } from "vitest";
import { compiledModels } from "../src/db/schema.ts";
import { CompileCache } from "../src/model/compile-cache.ts";
import { useTestDatabases } from "./helpers.ts";

const newDatabase = useTestDatabases();

const SHA = (digit: string) => digit.repeat(40);

/** A result whose keys are deliberately not in sorted order. */
function result(name: string): CompileResult {
  return {
    model: { elements: { "org:zeta": { name }, "element:alpha": { name } } },
    diagnostics: [],
    stepSequences: {},
    bpmnCoverage: [],
    stats: { files: {}, elements: 2, diagnostics: { error: 0, warning: 0, info: 0 } },
  } as unknown as CompileResult;
}

function counter(name = "x") {
  let calls = 0;
  const compile = async () => {
    calls++;
    await new Promise((resolve) => setTimeout(resolve, 5));
    return result(name);
  };
  return { compile, calls: () => calls };
}

const warnings: unknown[] = [];
const log = { warn: (object: object) => void warnings.push(object) };

function cacheOn(
  db: Awaited<ReturnType<typeof newDatabase>>["db"],
  options: Partial<{ capacity: number; engineVersion: string; now: () => Date }> = {},
) {
  return new CompileCache({
    db,
    engineVersion: options.engineVersion ?? "v1",
    capacity: options.capacity ?? 4,
    log,
    ...(options.now ? { now: options.now } : {}),
  });
}

const POLICY = { keepNewest: 100, maxAgeDays: 7 };
const NOW = new Date("2026-11-05T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60_000);
const noRefs = async () => [];

type Db = Awaited<ReturnType<typeof newDatabase>>["db"];

/**
 * Rows of `v1` (unless given) created and last used `days` before {@link NOW}, by commit digit;
 * `[created, used]` sets the two apart.
 */
async function insertRows(
  db: Db,
  rows: Record<string, number | readonly [number, number]>,
  engineVersion = "v1",
) {
  await db.insert(compiledModels).values(
    Object.entries(rows).map(([digit, days]) => {
      const [created, used] = typeof days === "number" ? [days, days] : days;
      return {
        commitSha: SHA(digit),
        engineVersion,
        result: result(digit),
        createdAt: daysAgo(created),
        lastUsedAt: daysAgo(used),
      };
    }),
  );
}

/** `last_used_at` of the `v1` row of a commit digit. */
async function lastUsed(db: Db, digit: string): Promise<Date | undefined> {
  const [row] = await db
    .select({ at: compiledModels.lastUsedAt })
    .from(compiledModels)
    .where(and(eq(compiledModels.commitSha, SHA(digit)), eq(compiledModels.engineVersion, "v1")));
  return row?.at;
}

async function storedCommits(db: Db): Promise<string[]> {
  const rows = await db.select({ commit: compiledModels.commitSha }).from(compiledModels);
  return rows.map((row) => row.commit[0] ?? "").sort();
}

/** A `refCommits` that counts its calls. */
function refs(...digits: string[]) {
  let calls = 0;
  const refCommits = async () => {
    calls++;
    return digits.map(SHA);
  };
  return { refCommits, calls: () => calls };
}

describe("CompileCache", () => {
  test("compiles a commit once, also for concurrent requests", async () => {
    const { db } = await newDatabase();
    const cache = cacheOn(db);
    const { compile, calls } = counter();
    const results = await Promise.all([1, 2, 3].map(() => cache.get(SHA("a"), compile)));
    expect(calls()).toBe(1);
    expect(new Set(results).size).toBe(1);
    await cache.get(SHA("a"), compile);
    expect(calls()).toBe(1);
    expect(cache.stats).toEqual({ memoryHits: 1, databaseHits: 0, compiles: 1 });
  });

  test("a look aside is stored, and neither kept in memory nor pushes anything out of it", async () => {
    const { db } = await newDatabase();
    const cache = cacheOn(db, { capacity: 1 });
    const { compile, calls } = counter();
    await cache.get(SHA("a"), compile);
    await cache.getAside(SHA("b"), compile);
    await cache.getAside(SHA("b"), compile);
    expect(calls()).toBe(2);
    expect([cache.has(SHA("a")), cache.has(SHA("b"))]).toEqual([true, false]);
    expect(cache.stats).toEqual({ memoryHits: 0, databaseHits: 1, compiles: 2 });
    // What is in memory is taken from there.
    await cache.getAside(SHA("a"), compile);
    expect(cache.stats).toEqual({ memoryHits: 1, databaseHits: 1, compiles: 2 });
  });

  test("falls back to the table after the LRU dropped a commit, and after a restart", async () => {
    const { db } = await newDatabase();
    const cache = cacheOn(db, { capacity: 1 });
    const { compile, calls } = counter();
    const first = await cache.get(SHA("a"), compile);
    await cache.get(SHA("b"), compile);
    expect(cache.has(SHA("a"))).toBe(false);
    expect(await cache.get(SHA("a"), compile)).toEqual(first);
    expect(calls()).toBe(2);
    expect(cache.stats).toMatchObject({ databaseHits: 1, compiles: 2 });

    const restarted = cacheOn(db);
    expect(await restarted.get(SHA("b"), compile)).toEqual(result("x"));
    expect(calls()).toBe(2);
  });

  test("keeps the JSON key order through the table (json, not jsonb)", async () => {
    const { db } = await newDatabase();
    await cacheOn(db).get(SHA("a"), counter().compile);
    const loaded = await cacheOn(db).get(SHA("a"), counter().compile);
    expect(Object.keys(loaded.model.elements)).toEqual(["org:zeta", "element:alpha"]);
    expect(Object.keys(loaded)).toEqual(Object.keys(result("x")));
  });

  test("keys by engine version, and prunes the rows of other versions", async () => {
    const { db } = await newDatabase();
    await cacheOn(db, { engineVersion: "v1" }).get(SHA("a"), counter("old").compile);
    const upgraded = cacheOn(db, { engineVersion: "v2" });
    const { compile, calls } = counter("new");
    expect((await upgraded.get(SHA("a"), compile)).model).toEqual(result("new").model);
    expect(calls()).toBe(1);
    const pruned = await upgraded.prune(POLICY, noRefs);
    expect(pruned).toEqual({ otherVersions: 1, expired: 0 });
    const rows = await db.select({ version: compiledModels.engineVersion }).from(compiledModels);
    expect(rows).toEqual([{ version: "v2" }]);
  });

  test("put stores a result computed elsewhere", async () => {
    const { db } = await newDatabase();
    const cache = cacheOn(db);
    await cache.put(SHA("c"), result("staged"));
    const { compile, calls } = counter();
    expect((await cache.get(SHA("c"), compile)).model).toEqual(result("staged").model);
    expect((await cacheOn(db).get(SHA("c"), compile)).model).toEqual(result("staged").model);
    expect(calls()).toBe(0);
  });

  test("still answers when the table is unavailable, and logs a warning", async () => {
    const { db, client } = await newDatabase();
    await client.close();
    warnings.length = 0;
    const cache = cacheOn(db);
    const { compile, calls } = counter();
    expect(await cache.get(SHA("d"), compile)).toEqual(result("x"));
    expect(calls()).toBe(1);
    expect(warnings).toHaveLength(2);
  });

  test("does not cache a failed compile", async () => {
    const { db } = await newDatabase();
    const cache = cacheOn(db);
    await expect(
      cache.get(SHA("e"), async () => {
        throw new Error("boom");
      }),
    ).rejects.toThrow("boom");
    const { compile, calls } = counter();
    await cache.get(SHA("e"), compile);
    expect(calls()).toBe(1);
  });
});

describe("CompileCache.prune", () => {
  test("keeps the newest rows, the young rows and the commits refs point to", async () => {
    const { db } = await newDatabase();
    // a, b: young; c, d: the newest old ones; e, f, g: old; f is a ref's commit.
    await insertRows(db, { a: 0, b: 6, c: 8, d: 9, e: 10, f: 30, g: 400 });
    await insertRows(db, { a: 0, h: 0 }, "v0");
    const { refCommits, calls } = refs("f", "f", "x");
    const pruned = await cacheOn(db).prune({ keepNewest: 4, maxAgeDays: 7 }, refCommits, NOW);
    expect(pruned).toEqual({ otherVersions: 2, expired: 2 });
    expect(await storedCommits(db)).toEqual(["a", "b", "c", "d", "f"]);
    expect(calls()).toBe(1);
  });

  test("keepNewest counts the young rows too, newest first, ties by commit", async () => {
    const { db } = await newDatabase();
    await insertRows(db, { a: 1, b: 1, c: 1, d: 20 });
    expect(await cacheOn(db).prune({ keepNewest: 2, maxAgeDays: 0 }, noRefs, NOW)).toEqual({
      otherVersions: 0,
      expired: 2,
    });
    expect(await storedCommits(db)).toEqual(["b", "c"]);
  });

  test("maxAgeDays 0 keeps only the newest rows; keepNewest 0 only the young ones", async () => {
    const { db } = await newDatabase();
    await insertRows(db, { a: 1, b: 2, c: 3 });
    await cacheOn(db).prune({ keepNewest: 0, maxAgeDays: 2 }, noRefs, NOW);
    expect(await storedCommits(db)).toEqual(["a", "b"]);
    await cacheOn(db).prune({ keepNewest: 0, maxAgeDays: 0 }, refs("b").refCommits, NOW);
    expect(await storedCommits(db)).toEqual(["b"]);
  });

  test("asks for the refs only when a row is outside the policy", async () => {
    const { db } = await newDatabase();
    await insertRows(db, { a: 1, b: 30 });
    const { refCommits, calls } = refs();
    await cacheOn(db).prune({ keepNewest: 2, maxAgeDays: 7 }, refCommits, NOW);
    await cacheOn(db).prune({ keepNewest: 0, maxAgeDays: 60 }, refCommits, NOW);
    expect(calls()).toBe(0);
    expect(await storedCommits(db)).toEqual(["a", "b"]);
  });

  test("a pruned commit is compiled again, its memory entry still answers", async () => {
    const { db } = await newDatabase();
    const cache = cacheOn(db, { capacity: 1 });
    const { compile, calls } = counter();
    await cache.get(SHA("a"), compile);
    await cache.prune({ keepNewest: 0, maxAgeDays: 0 }, noRefs);
    expect(await storedCommits(db)).toEqual([]);
    await cache.get(SHA("a"), compile);
    expect(calls()).toBe(1);
    await cacheOn(db).get(SHA("a"), compile);
    expect(calls()).toBe(2);
  });

  test("has indexes for keepNewest and the age rule", async () => {
    const { client } = await newDatabase();
    const { rows } = await client.query<{ indexdef: string }>(
      "select indexdef from pg_indexes where tablename = 'compiled_models'",
    );
    expect(rows.map((row) => row.indexdef.replace(/^.* USING /, "")).sort()).toEqual([
      "btree (commit_sha, engine_version)",
      "btree (engine_version, created_at)",
      "btree (engine_version, last_used_at)",
    ]);
  });

  test("the age rule counts from the last use: an old commit still opened stays", async () => {
    const { db } = await newDatabase();
    // a: old but used 2 days ago; b, c: old and unused; c is then read (a deep link) from the table.
    await insertRows(db, { a: [30, 2], b: 30, c: 30 });
    expect((await cacheOn(db, { now: () => NOW }).get(SHA("c"), counter().compile)).model).toEqual(
      result("c").model,
    );
    expect(await lastUsed(db, "c")).toEqual(NOW);
    const pruned = await cacheOn(db).prune({ keepNewest: 0, maxAgeDays: 7 }, noRefs, NOW);
    expect(pruned).toEqual({ otherVersions: 0, expired: 1 });
    expect(await storedCommits(db)).toEqual(["a", "c"]);
  });

  test("marks a row used at most once a day, from the table and from memory", async () => {
    const { db } = await newDatabase();
    const HOUR = 60 * 60_000;
    let clock = NOW.getTime();
    const now = () => new Date(clock);
    await insertRows(db, { a: [10, 23 / 24] });
    const { compile, calls } = counter();
    // A table read within a day of the last mark writes nothing.
    const cache = cacheOn(db, { now });
    await cache.get(SHA("a"), compile);
    expect(await lastUsed(db, "a")).toEqual(new Date(clock - 23 * HOUR));
    // A day after the mark, reads from memory mark it, once.
    clock += HOUR;
    await Promise.all([cache.get(SHA("a"), compile), cache.get(SHA("a"), compile)]);
    const marked = now();
    expect(await lastUsed(db, "a")).toEqual(marked);
    clock += 23 * HOUR;
    await cache.get(SHA("a"), compile);
    await cacheOn(db, { now }).get(SHA("a"), compile);
    expect(await lastUsed(db, "a")).toEqual(marked);
    // Another process (a restart) reads it from the table a day later and marks it.
    clock += HOUR;
    await cacheOn(db, { now }).get(SHA("a"), compile);
    expect(await lastUsed(db, "a")).toEqual(now());
    // A compiled commit's row starts used now.
    await cache.get(SHA("b"), compile);
    expect(await lastUsed(db, "b")).toEqual(now());
    expect(calls()).toBe(1);
    expect(cache.stats).toEqual({ memoryHits: 3, databaseHits: 1, compiles: 1 });
  });

  test("throws what refCommits throws and deletes nothing of this version", async () => {
    const { db } = await newDatabase();
    await insertRows(db, { a: 30 });
    await expect(
      cacheOn(db).prune({ keepNewest: 0, maxAgeDays: 7 }, async () => {
        throw new Error("git down");
      }),
    ).rejects.toThrow("git down");
    expect(await storedCommits(db)).toEqual(["a"]);
  });
});

test("asked for aside twice at once, a version is read and compiled once, and does not enter the memory", async () => {
  const { db } = await newDatabase();
  const cache = cacheOn(db);
  const { compile, calls } = counter();
  const [one, two] = await Promise.all([
    cache.getAside(SHA("a"), compile),
    cache.getAside(SHA("a"), compile),
  ]);
  expect(one).toBe(two);
  expect(calls()).toBe(1);
  expect(cache.has(SHA("a"))).toBe(false);
  // One that failed is tried again.
  const broken = () => Promise.reject(new Error("no worker"));
  await expect(cache.getAside(SHA("b"), broken)).rejects.toThrow("no worker");
  await cache.getAside(SHA("b"), compile);
  expect(calls()).toBe(2);
});
