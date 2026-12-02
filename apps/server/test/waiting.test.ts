import { expect, test } from "vitest";
import { awaitedLater } from "./waiting.ts";

// The helpers of test/waiting.ts that the opt-in PostgreSQL tests use without a server.

test("awaitedLater: a rejection before the later await is not unhandled, and the await still gets it", async () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown) => {
    unhandled.push(reason);
  };
  process.on("unhandledRejection", record);
  try {
    const failure = new Error("Rejected before the test awaits it");
    const pending = awaitedLater(Promise.reject(failure));
    // Node reports a rejection nobody handles once the microtasks of its turn ran: the next turn
    // of the event loop is past that.
    await new Promise((resolve) => setImmediate(resolve));
    expect(unhandled).toEqual([]);
    await expect(pending).rejects.toBe(failure);
    // A value passes through unchanged.
    const value = { state: "submitted" };
    expect(await awaitedLater(Promise.resolve(value))).toBe(value);
  } finally {
    process.off("unhandledRejection", record);
  }
});
