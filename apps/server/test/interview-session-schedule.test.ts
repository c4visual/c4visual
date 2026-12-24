import { expect, test, vi } from "vitest";
import { scheduleInterviewMaintenance } from "../src/ai/session-maintenance.ts";

test("the daily cleanup logs the contents it pruned, and a failure at error", async () => {
  const log = { info: vi.fn(), error: vi.fn() };
  const failure = new Error("cleanup probe");
  const work = vi
    .fn<() => Promise<number>>()
    .mockResolvedValueOnce(2)
    .mockResolvedValueOnce(0)
    .mockRejectedValueOnce(failure);
  const schedule = scheduleInterviewMaintenance({ run: work, log, intervalMs: 1000 });
  for (let run = 0; run < 3; run++) await schedule.run();
  expect(log.info.mock.calls).toEqual([[{ pruned: 2 }, "Interview sensitive contents pruned"]]);
  expect(log.error.mock.calls).toEqual([
    [{ err: failure }, "Interview lifecycle maintenance failed"],
  ]);
});
