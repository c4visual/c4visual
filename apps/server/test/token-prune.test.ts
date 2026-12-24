import { asc, eq } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import {
  createApiToken,
  EXPIRED_TOKEN_RETENTION_DAYS,
  pruneExpiredApiTokens,
} from "../src/auth/api-tokens.ts";
import { upsertLocalAdmin } from "../src/auth/local-admin.ts";
import { scheduleTokenPrune } from "../src/auth/token-prune.ts";
import type { Database } from "../src/db/client.ts";
import { apiTokens } from "../src/db/schema.ts";
import { ADMIN, useTestServer } from "./helpers.ts";

// API tokens that expired long ago are deleted at startup and daily, like the compile
// cache and the audit log: `api_tokens` and the admins' overview do not fill up with dead tokens.
const startServer = useTestServer();
const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date("2026-11-14T09:00:00.000Z");

/** A token of `userId` that expires `expiredDaysAgo` days before {@link NOW} (negative: later). */
async function tokenExpired(db: Database, userId: string, name: string, expiredDaysAgo: number) {
  const expiresAt = new Date(NOW.getTime() - expiredDaysAgo * DAY);
  const created = new Date(expiresAt.getTime() - 30 * DAY);
  const { info } = await createApiToken(
    db,
    { userId, name, expiresInDays: 30, scopes: ["read"] },
    created,
  );
  return info.id;
}

const names = async (db: Database) =>
  (await db.select({ name: apiTokens.name }).from(apiTokens).orderBy(asc(apiTokens.name))).map(
    (row) => row.name,
  );

describe("pruneExpiredApiTokens", () => {
  test(`deletes only tokens that expired more than ${EXPIRED_TOKEN_RETENTION_DAYS} days ago`, async () => {
    const { db } = await startServer.newDatabase();
    const userId = await upsertLocalAdmin(db, ADMIN.username);
    await tokenExpired(db, userId, "long gone", 400);
    await tokenExpired(db, userId, "just over", EXPIRED_TOKEN_RETENTION_DAYS + 1 / 24);
    await tokenExpired(db, userId, "exactly 90", EXPIRED_TOKEN_RETENTION_DAYS);
    await tokenExpired(db, userId, "recently expired", 10);
    await tokenExpired(db, userId, "valid", -30);
    // A token from before expiries without an expiry stays.
    const forever = await tokenExpired(db, userId, "no expiry", 1000);
    await db.update(apiTokens).set({ expiresAt: null }).where(eq(apiTokens.id, forever));

    expect(await pruneExpiredApiTokens(db, NOW)).toBe(2);
    expect(await names(db)).toEqual(["exactly 90", "no expiry", "recently expired", "valid"]);
    expect(await pruneExpiredApiTokens(db, NOW)).toBe(0);
  });
});

describe("the app's token prune", () => {
  test("prunes at startup with the app's clock, logs the count, and again on the schedule", async () => {
    let clock = NOW;
    const database = await startServer.newDatabase();
    // The local admin's tokens: the startup revoke of unconfigured sign-ins leaves them alone.
    const userId = await upsertLocalAdmin(database.db, ADMIN.username);
    await tokenExpired(database.db, userId, "long gone", 120);
    await tokenExpired(database.db, userId, "recently expired", 80);
    const server = await startServer({
      database,
      deps: { now: () => clock, tokenPruneIntervalMs: 20 },
    });
    await server.app.ready();
    expect(await names(database.db)).toEqual(["recently expired"]);
    expect(server.logs.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({ level: 30, msg: "expired API tokens pruned", deleted: 1 }),
    );

    // Eleven days later the other one is over the period too: the next run deletes it.
    clock = new Date(NOW.getTime() + 11 * DAY);
    await vi.waitFor(
      async () => {
        expect(await names(database.db)).toEqual([]);
      },
      { timeout: 5000, interval: 20 },
    );
  });
});

test("the schedule logs what a prune deleted; a failure is a warning", async () => {
  const lines: Array<{ level: string; object: object; message: string }> = [];
  const log = {
    info: (object: object, message: string) => void lines.push({ level: "info", object, message }),
    warn: (object: object, message: string) => void lines.push({ level: "warn", object, message }),
  };
  const error = new Error("database down");
  const prune = vi
    .fn<() => Promise<number>>()
    .mockResolvedValueOnce(3)
    .mockRejectedValueOnce(error)
    .mockResolvedValueOnce(0);
  const schedule = scheduleTokenPrune({ prune, intervalMs: 1000, log });
  for (let run = 0; run < 3; run++) await schedule.run();
  expect(lines).toEqual([
    { level: "info", object: { deleted: 3 }, message: "expired API tokens pruned" },
    { level: "warn", object: { err: error }, message: "API tokens: prune failed" },
  ]);
});
