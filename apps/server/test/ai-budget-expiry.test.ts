import { expect, test, vi } from "vitest";
import { scheduleBudgetExpiry } from "../src/ai/budget-expiry.ts";

test("the expiry logs the reservations it charged, and a failure at error", async () => {
  const log = { info: vi.fn(), error: vi.fn() };
  const failure = new Error("database unavailable");
  const expire = vi
    .fn<() => Promise<number>>()
    .mockResolvedValueOnce(2)
    .mockResolvedValueOnce(0)
    .mockRejectedValueOnce(failure);
  const schedule = scheduleBudgetExpiry({ expire, log, intervalMs: 1000 });
  for (let run = 0; run < 3; run++) await schedule.run();
  expect(log.info.mock.calls).toEqual([
    [{ expired: 2 }, "AI budget reservations charged as unknown"],
  ]);
  expect(log.error.mock.calls).toEqual([[{ err: failure }, "AI budget reservation expiry failed"]]);
});
