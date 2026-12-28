import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Clock } from "../src/reading/clock";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const TIMES = { time: 100, whole: 250 };

test("a process that hands out nothing for too long is over", () => {
  const over = vi.fn();
  const clock = new Clock(TIMES, over);
  vi.advanceTimersByTime(1000);
  // Nothing has begun yet: the file is still coming.
  expect(over).not.toHaveBeenCalled();
  clock.go();
  vi.advanceTimersByTime(99);
  expect(over).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(over).toHaveBeenCalledOnce();
});

test("how long the server takes for a part does not count, all of the work together does", () => {
  const over = vi.fn();
  const clock = new Clock(TIMES, over);
  for (let part = 0; part < 3; part++) {
    clock.go();
    vi.advanceTimersByTime(80);
    clock.stop();
    vi.advanceTimersByTime(10_000);
  }
  expect(over).not.toHaveBeenCalled();
  // 240 of 250 are used up.
  clock.go();
  vi.advanceTimersByTime(10);
  expect(over).toHaveBeenCalledOnce();
});

test("after the end nothing starts it again", () => {
  const over = vi.fn();
  const clock = new Clock(TIMES, over);
  clock.go();
  clock.end();
  clock.go();
  vi.advanceTimersByTime(1000);
  expect(over).not.toHaveBeenCalled();
});
