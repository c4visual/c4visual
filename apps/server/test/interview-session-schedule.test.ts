import { afterEach, expect, test, vi } from "vitest";
import { scheduleInterviewMaintenance } from "../src/ai/session-maintenance.ts";

afterEach(() => {
  vi.useRealTimers();
});
test("daily cleanup never overlaps, retries after failure and stops awaiting current work", async () => {
  vi.useFakeTimers();
  let finish!: (count: number) => void;
  const work = vi
    .fn()
    .mockImplementationOnce(
      () =>
        new Promise<number>((resolve) => {
          finish = resolve;
        }),
    )
    .mockRejectedValueOnce(new Error("cleanup probe"))
    .mockResolvedValue(2);
  const log = { info: vi.fn(), error: vi.fn() };
  const schedule = scheduleInterviewMaintenance({ run: work, log, intervalMs: 1000 });
  const first = schedule.run();
  schedule.start();
  schedule.start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(work).toHaveBeenCalledTimes(1);
  expect(schedule.run()).toBe(first);
  finish(1);
  await first;
  await vi.advanceTimersByTimeAsync(1000);
  expect(log.error).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(work).toHaveBeenCalledTimes(3);
  expect(log.info).toHaveBeenCalledWith({ pruned: 2 }, "Interview sensitive contents pruned");
  await schedule.stop();
  await vi.advanceTimersByTimeAsync(3000);
  expect(work).toHaveBeenCalledTimes(3);
});
