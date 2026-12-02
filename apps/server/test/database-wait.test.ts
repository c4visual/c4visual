// The server's first database connection retries while PostgreSQL is not up yet (db/wait.ts):
// bounded, only for "not reachable yet" errors.

import { expect, test } from "vitest";
import {
  DATABASE_RETRY_DELAYS_MS,
  isTransientDatabaseError,
  waitForDatabase,
} from "../src/db/wait.ts";

const withCode = (code: string, message = code) => Object.assign(new Error(message), { code });

/** A probe that fails with `errors` in turn, then succeeds; counts its calls. */
function probeFailing(...errors: unknown[]) {
  let calls = 0;
  return {
    probe: async () => {
      const error = errors[calls++];
      if (error !== undefined) throw error;
      return "migrated";
    },
    calls: () => calls,
  };
}

/** Records the pauses instead of waiting. */
function fakeSleep() {
  const pauses: number[] = [];
  return { sleep: async (ms: number) => void pauses.push(ms), pauses };
}

test("the backoff is bounded: 11 attempts in about half a minute", () => {
  expect(DATABASE_RETRY_DELAYS_MS.length).toBe(10);
  const total = DATABASE_RETRY_DELAYS_MS.reduce((sum, ms) => sum + ms, 0);
  expect(total).toBeGreaterThanOrEqual(20_000);
  expect(total).toBeLessThanOrEqual(60_000);
  // Never shrinking, so a quick start costs little and a slow one is not hammered.
  for (let i = 1; i < DATABASE_RETRY_DELAYS_MS.length; i++) {
    expect(DATABASE_RETRY_DELAYS_MS[i]).toBeGreaterThanOrEqual(
      DATABASE_RETRY_DELAYS_MS[i - 1] ?? 0,
    );
  }
});

test("transient: refused, reset, unresolved, and a server starting up or shutting down", () => {
  for (const code of ["ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN"]) {
    expect(isTransientDatabaseError(withCode(code)), code).toBe(true);
  }
  // SQLSTATE 57P03 cannot_connect_now: what pg_restore and the migration saw in CI.
  expect(isTransientDatabaseError(withCode("57P03", "the database system is shutting down"))).toBe(
    true,
  );
  // Drizzle wraps the driver's error; node-postgres tries every address of a host.
  expect(
    isTransientDatabaseError(new Error("Failed query", { cause: withCode("ECONNREFUSED") })),
  ).toBe(true);
  expect(isTransientDatabaseError(new AggregateError([withCode("ECONNREFUSED")]))).toBe(true);
});

test("not transient: a wrong password, a missing database, anything without a code", () => {
  expect(isTransientDatabaseError(withCode("28P01", "password authentication failed"))).toBe(false);
  expect(isTransientDatabaseError(withCode("3D000", 'database "c4visual" does not exist'))).toBe(
    false,
  );
  expect(isTransientDatabaseError(new Error("no migrations folder"))).toBe(false);
  expect(isTransientDatabaseError("ECONNREFUSED")).toBe(false);
  expect(isTransientDatabaseError(undefined)).toBe(false);
  const loop: Error & { cause?: unknown } = new Error("loop");
  loop.cause = loop;
  expect(isTransientDatabaseError(loop)).toBe(false);
});

test("retries transient errors with the backoff until the probe succeeds", async () => {
  const { probe, calls } = probeFailing(
    withCode("ECONNREFUSED"),
    withCode("57P03", "the database system is starting up"),
  );
  const { sleep, pauses } = fakeSleep();
  const retries: [string, number, number][] = [];
  await waitForDatabase(probe, {
    sleep,
    onRetry: (error, attempt, delayMs) =>
      retries.push([(error as { code: string }).code, attempt, delayMs]),
  });
  expect(calls()).toBe(3);
  expect(pauses).toEqual(DATABASE_RETRY_DELAYS_MS.slice(0, 2));
  expect(retries).toEqual([
    ["ECONNREFUSED", 1, DATABASE_RETRY_DELAYS_MS[0]],
    ["57P03", 2, DATABASE_RETRY_DELAYS_MS[1]],
  ]);
});

test("a non-transient error fails at once", async () => {
  const wrongPassword = withCode("28P01", "password authentication failed");
  const { probe, calls } = probeFailing(wrongPassword);
  const { sleep, pauses } = fakeSleep();
  await expect(waitForDatabase(probe, { sleep })).rejects.toBe(wrongPassword);
  expect(calls()).toBe(1);
  expect(pauses).toEqual([]);
});

test("gives up after the last pause with the last error", async () => {
  const refused = Array.from({ length: 4 }, (_, i) => withCode("ECONNREFUSED", `refused ${i}`));
  const { probe, calls } = probeFailing(...refused);
  const { sleep, pauses } = fakeSleep();
  await expect(waitForDatabase(probe, { sleep, delaysMs: [1, 2, 3] })).rejects.toBe(refused[3]);
  expect(calls()).toBe(4);
  expect(pauses).toEqual([1, 2, 3]);
});
