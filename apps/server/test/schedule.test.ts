// The one timer of the server's recurring jobs (src/schedule.ts): the prunes, the budget expiry, the
// interview and repository maintenance and the value stream reports. What a job logs is tested
// beside the job.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { schedule } from "../src/schedule.ts";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** A job whose runs end when the test says so. */
function heldJob() {
  const ends: (() => void)[] = [];
  const job = vi.fn(() => new Promise<void>((resolve) => ends.push(resolve)));
  return { job, end: () => ends.shift()?.() };
}

test("runs on the timer once started, a second start adds no timer", async () => {
  const job = vi.fn(async () => {});
  const jobs = schedule({ job, intervalMs: 1000, onError: () => {} });
  await vi.advanceTimersByTimeAsync(5000);
  expect(job).not.toHaveBeenCalled();
  jobs.start();
  jobs.start();
  await vi.advanceTimersByTimeAsync(999);
  expect(job).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(job).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(2000);
  expect(job).toHaveBeenCalledTimes(3);
  await jobs.stop();
  await vi.advanceTimersByTimeAsync(5000);
  expect(job).toHaveBeenCalledTimes(3);
});

test("never two at once: a call and a tick during a run share it", async () => {
  const { job, end } = heldJob();
  const jobs = schedule({ job, intervalMs: 1000, onError: () => {} });
  const first = jobs.run();
  expect(jobs.run()).toBe(first);
  jobs.start();
  await vi.advanceTimersByTimeAsync(3000);
  expect(job).toHaveBeenCalledTimes(1);
  end();
  await first;
  await vi.advanceTimersByTimeAsync(1000);
  expect(job).toHaveBeenCalledTimes(2);
  end();
  await jobs.stop();
});

test("a failure goes to onError, never rejects, and the next tick runs again", async () => {
  const failure = new Error("database down");
  const job = vi.fn(async () => {}).mockRejectedValueOnce(failure);
  const onError = vi.fn();
  const jobs = schedule({ job, intervalMs: 1000, onError });
  await expect(jobs.run()).resolves.toBeUndefined();
  expect(onError.mock.calls).toEqual([[failure]]);
  jobs.start();
  await vi.advanceTimersByTimeAsync(1000);
  expect(job).toHaveBeenCalledTimes(2);
  expect(onError).toHaveBeenCalledTimes(1);
  await jobs.stop();
});

test("stop waits for the run in flight", async () => {
  const { job, end } = heldJob();
  const jobs = schedule({ job, intervalMs: 1000, onError: () => {} });
  void jobs.run();
  const stopped = vi.fn();
  const stopping = jobs.stop().then(stopped);
  await vi.advanceTimersByTimeAsync(5000);
  expect(stopped).not.toHaveBeenCalled();
  end();
  await stopping;
  expect(stopped).toHaveBeenCalledTimes(1);
  expect(job).toHaveBeenCalledTimes(1);
});

test("with a start delay the first run comes after it, then one per interval; stop ends the wait", async () => {
  const job = vi.fn(async () => {});
  const options = { job, intervalMs: 1000, startDelayMs: 100, onError: () => {} };
  const jobs = schedule(options);
  jobs.start();
  jobs.start();
  await vi.advanceTimersByTimeAsync(99);
  expect(job).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(job).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(999);
  expect(job).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(job).toHaveBeenCalledTimes(2);
  await jobs.stop();

  const early = schedule(options);
  early.start();
  await vi.advanceTimersByTimeAsync(50);
  await early.stop();
  await vi.advanceTimersByTimeAsync(5000);
  expect(job).toHaveBeenCalledTimes(2);
});
