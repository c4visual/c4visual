import { afterEach, expect, test, vi } from "vitest";
import { scheduleBudgetExpiry } from "../src/ai/budget-expiry.ts";

afterEach(() => vi.useRealTimers());
test("expiry schedule runs immediately only when requested, never overlaps, stops and reports failure", async () => {
  vi.useFakeTimers();
  let release: () => void = () => {};
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const log = { info: vi.fn(), error: vi.fn() };
  const expire = vi.fn(async () => {
    await pending;
    return 2;
  });
  const schedule = scheduleBudgetExpiry({ expire, log, intervalMs: 1000 });
  schedule.start();
  schedule.start();
  const first = schedule.run();
  await vi.advanceTimersByTimeAsync(3000);
  expect(expire).toHaveBeenCalledTimes(1);
  release();
  await first;
  expect(log.info).toHaveBeenCalledWith(
    { expired: 2 },
    "AI budget reservations charged as unknown",
  );
  await schedule.stop();
  await vi.advanceTimersByTimeAsync(10000);
  expect(expire).toHaveBeenCalledTimes(1);
  const failed = scheduleBudgetExpiry({
    expire: async () => {
      throw new Error("database unavailable");
    },
    log,
  });
  await expect(failed.run()).resolves.toBeUndefined();
  expect(log.error).toHaveBeenCalledTimes(1);
  await failed.stop();
});
