import { describe, expect, test } from "vitest";
import { KeyedLock, KeyWaitTimeout } from "../src/proposals/keyed-lock.ts";

/** A task that runs until `release` is called. */
function holder(): { readonly task: () => Promise<void>; readonly release: () => void } {
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { task: () => held, release };
}

describe("KeyedLock: a bounded wait", () => {
  test("a free key runs the task at once, also with a wait of 0 ms", async () => {
    const lock = new KeyedLock();
    expect(await lock.run("k", async () => "ran", { waitMs: 0 })).toBe("ran");
    await expect(
      lock.run("k", () => Promise.reject(new Error("boom")), { waitMs: 0 }),
    ).rejects.toThrow("boom");
  });

  test("a key held past the wait rejects with KeyWaitTimeout; the task never runs and holds no one up", async () => {
    const lock = new KeyedLock();
    const first = holder();
    const holding = lock.run("k", first.task);
    let ran = false;
    const waited = lock.run(
      "k",
      async () => {
        ran = true;
      },
      { waitMs: 20 },
    );
    await expect(waited).rejects.toEqual(new KeyWaitTimeout("k", 20));
    await expect(waited).rejects.toMatchObject({ key: "k", waitMs: 20 });
    // Another key is not held.
    expect(await lock.run("other", async () => 1, { waitMs: 20 })).toBe(1);
    // A task queued after the one that gave up runs once the holder is done.
    const after = lock.run("k", async () => "after");
    first.release();
    await holding;
    expect(await after).toBe("after");
    expect(ran).toBe(false);
    // The key is dropped once its last tail settled, a turn after the last task.
    await new Promise((resolve) => setImmediate(resolve));
    expect(lock.size).toBe(0);
  });

  test("a turn that comes within the wait runs the task", async () => {
    const lock = new KeyedLock();
    const first = holder();
    const holding = lock.run("k", first.task);
    const waited = lock.run("k", async () => "ran", { waitMs: 5_000 });
    first.release();
    await holding;
    expect(await waited).toBe("ran");
  });
});
