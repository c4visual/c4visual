// The local admin login's throttle (one password check at a time, a short queue, a failure
// limit per client address) and the collapse of failed sign-ins into one audit event a minute.
// The modules alone, no server: the routes are in auth.test.ts.

import { LOGIN_FAILURE_WINDOW_SECONDS, LOGIN_MAX_FAILURES } from "@c4visual/api-contract";
import { describe, expect, test, vi } from "vitest";
import { createFailedLoginAudit, LOGIN_FAILED_AUDIT_MS } from "../src/auth/login-audit.ts";
import {
  createLoginThrottle,
  LOGIN_BUSY_RETRY_SECONDS,
  LOGIN_MAX_WAITING,
  type LoginAttempt,
} from "../src/auth/login-throttle.ts";
import { loginAuditClock } from "./login-audit-clock.ts";
import { eventually } from "./waiting.ts";

const wrong = async () => false;
const right = async () => true;

/** A clock the test moves. */
function clock(start = Date.UTC(2026, 10, 14, 9)) {
  let time = start;
  return {
    now: () => new Date(time),
    advance(seconds: number) {
      time += seconds * 1000;
    },
  };
}

/** A password check that stays open until the test releases it, and counts how many run at once. */
function heldChecks() {
  const release: Array<(ok: boolean) => void> = [];
  let running = 0;
  let most = 0;
  let started = 0;
  return {
    verify: () =>
      new Promise<boolean>((resolve) => {
        started += 1;
        running += 1;
        most = Math.max(most, running);
        release.push((ok) => {
          running -= 1;
          resolve(ok);
        });
      }),
    /** Ends the oldest open check. */
    finish(ok = false) {
      const next = release.shift();
      if (next === undefined) throw new Error("no check is open");
      next(ok);
    },
    get open() {
      return release.length;
    },
    get started() {
      return started;
    },
    get most() {
      return most;
    },
  };
}

describe("failures per client address", () => {
  test("the limit is 10 failures in 10 minutes", () => {
    expect([LOGIN_MAX_FAILURES, LOGIN_FAILURE_WINDOW_SECONDS]).toEqual([10, 600]);
  });

  test("after the last allowed failure the address is refused without a check, until the window ends", async () => {
    const time = clock();
    const throttle = createLoginThrottle({ now: time.now });
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      expect(await throttle.attempt("203.0.113.7", wrong)).toEqual({ kind: "failed" });
      time.advance(1);
    }
    let checked = 0;
    const counted = async () => {
      checked += 1;
      return true;
    };
    // The window started with the first failure, ten seconds ago.
    expect(await throttle.attempt("203.0.113.7", counted)).toEqual({
      kind: "limited",
      retryAfterSeconds: LOGIN_FAILURE_WINDOW_SECONDS - LOGIN_MAX_FAILURES,
    });
    time.advance(LOGIN_FAILURE_WINDOW_SECONDS - LOGIN_MAX_FAILURES - 1);
    expect(await throttle.attempt("203.0.113.7", counted)).toEqual({
      kind: "limited",
      retryAfterSeconds: 1,
    });
    expect(checked).toBe(0);
    time.advance(1);
    expect(await throttle.attempt("203.0.113.7", counted)).toEqual({ kind: "ok" });
    expect(checked).toBe(1);
  });

  test("another address is not affected, and a success does not reset its address", async () => {
    const throttle = createLoginThrottle({ now: clock().now });
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await throttle.attempt("203.0.113.7", wrong);
    expect((await throttle.attempt("203.0.113.7", right)).kind).toBe("limited");
    expect(await throttle.attempt("198.51.100.4", right)).toEqual({ kind: "ok" });

    for (let i = 0; i < LOGIN_MAX_FAILURES - 1; i++) await throttle.attempt("198.51.100.9", wrong);
    expect(await throttle.attempt("198.51.100.9", right)).toEqual({ kind: "ok" });
    // The success left the nine failures: the tenth is checked, the one after it is refused.
    expect(await throttle.attempt("198.51.100.9", wrong)).toEqual({ kind: "failed" });
    let checked = 0;
    const counted = async () => {
      checked += 1;
      return true;
    };
    expect((await throttle.attempt("198.51.100.9", wrong)).kind).toBe("limited");
    expect((await throttle.attempt("198.51.100.9", counted)).kind).toBe("limited");
    expect(checked).toBe(0);
  });

  test("the window is fixed: it ends ten minutes after its first failure, then the count starts anew", async () => {
    const time = clock();
    const throttle = createLoginThrottle({ now: time.now });
    await throttle.attempt("203.0.113.7", wrong);
    time.advance(LOGIN_FAILURE_WINDOW_SECONDS - 1);
    for (let i = 1; i < LOGIN_MAX_FAILURES; i++) await throttle.attempt("203.0.113.7", wrong);
    expect(await throttle.attempt("203.0.113.7", wrong)).toEqual({
      kind: "limited",
      retryAfterSeconds: 1,
    });
    time.advance(1);
    expect(await throttle.attempt("203.0.113.7", wrong)).toEqual({ kind: "failed" });
  });

  test("remembers a bounded number of addresses: ended windows go first, then the oldest", async () => {
    const time = clock();
    const throttle = createLoginThrottle({ now: time.now, maxFailures: 1, maxAddresses: 2 });
    await throttle.attempt("a", wrong);
    time.advance(1);
    await throttle.attempt("b", wrong);
    expect((await throttle.attempt("a", wrong)).kind).toBe("limited");
    // A third address: the oldest window (a) goes, b stays.
    await throttle.attempt("c", wrong);
    expect((await throttle.attempt("a", right)).kind).toBe("ok");
    expect((await throttle.attempt("b", right)).kind).toBe("limited");
    expect((await throttle.attempt("c", right)).kind).toBe("limited");
  });
});

describe("one password check at a time", () => {
  test("eight logins wait in order, any further one is refused at once without a check", async () => {
    const checks = heldChecks();
    const throttle = createLoginThrottle({ now: clock().now });
    const attempts: Array<Promise<LoginAttempt>> = [];
    for (let i = 0; i < 1 + LOGIN_MAX_WAITING; i++) {
      attempts.push(throttle.attempt(`198.51.100.${i}`, checks.verify));
    }
    await eventually(() => checks.open === 1);
    // The tenth and eleventh: nothing runs for them.
    for (const address of ["203.0.113.1", "203.0.113.2"]) {
      expect(await throttle.attempt(address, checks.verify)).toEqual({
        kind: "busy",
        retryAfterSeconds: LOGIN_BUSY_RETRY_SECONDS,
      });
    }
    expect(checks.started).toBe(1);

    for (let i = 0; i < 1 + LOGIN_MAX_WAITING; i++) {
      await eventually(() => checks.open === 1);
      checks.finish(false);
      expect(await attempts[i]).toEqual({ kind: "failed" });
    }
    expect(checks.started).toBe(1 + LOGIN_MAX_WAITING);
    expect(checks.most).toBe(1);
    // The slot is free again.
    expect(await throttle.attempt("203.0.113.1", right)).toEqual({ kind: "ok" });
  });

  test("a check that throws frees the slot", async () => {
    const throttle = createLoginThrottle({ now: clock().now });
    await expect(
      throttle.attempt("203.0.113.7", async () => {
        throw new Error("scrypt failed");
      }),
    ).rejects.toThrow("scrypt failed");
    expect(await throttle.attempt("203.0.113.7", right)).toEqual({ kind: "ok" });
  });

  test("logins of one address that waited do not run past the limit", async () => {
    const checks = heldChecks();
    const throttle = createLoginThrottle({ now: clock().now, maxFailures: 2 });
    const attempts = [1, 2, 3, 4].map(() => throttle.attempt("203.0.113.7", checks.verify));
    for (let i = 0; i < 2; i++) {
      await eventually(() => checks.open === 1);
      checks.finish(false);
    }
    expect(await Promise.all(attempts)).toEqual([
      { kind: "failed" },
      { kind: "failed" },
      { kind: "limited", retryAfterSeconds: LOGIN_FAILURE_WINDOW_SECONDS },
      { kind: "limited", retryAfterSeconds: LOGIN_FAILURE_WINDOW_SECONDS },
    ]);
    expect(checks.started).toBe(2);
  });
});

describe("failed sign-ins in the audit log", () => {
  test("one record per window with the number of failures; nothing without a failure", async () => {
    const recorded: number[] = [];
    const clock = loginAuditClock();
    const audit = createFailedLoginAudit(
      async (count) => void recorded.push(count),
      20,
      clock.schedule,
    );
    await audit.flush();
    expect(recorded).toEqual([]);

    for (let i = 0; i < 3; i++) audit.failed();
    expect(clock.windows).toEqual([20]);
    clock.advanceBy(19);
    expect(recorded).toEqual([]);
    clock.advanceBy(1);
    expect(recorded).toEqual([3]);

    // A later failure starts the next window.
    audit.failed();
    expect(clock.windows).toEqual([20, 20]);
    clock.advanceBy(20);
    expect(recorded).toEqual([3, 1]);
  });

  test("the app's close records what was counted at once, and the timer records nothing again", async () => {
    const recorded: number[] = [];
    const clock = loginAuditClock();
    const audit = createFailedLoginAudit(
      async (count) => void recorded.push(count),
      20,
      clock.schedule,
    );
    audit.failed();
    audit.failed();
    await audit.flush();
    expect(recorded).toEqual([2]);
    expect(clock.pending).toBe(0);
    clock.advanceBy(40);
    await audit.flush();
    expect(recorded).toEqual([2]);
  });

  test("a cancelled callback cannot flush a later window", async () => {
    const recorded: number[] = [];
    const callbacks: Array<() => void> = [];
    const audit = createFailedLoginAudit(
      async (count) => void recorded.push(count),
      20,
      (callback) => {
        callbacks.push(callback);
        return () => {};
      },
    );
    audit.failed();
    await audit.flush();
    audit.failed();
    callbacks[0]?.();
    expect(recorded).toEqual([1]);
    callbacks[1]?.();
    await audit.flush();
    expect(recorded).toEqual([1, 1]);
  });

  test("a synchronous scheduler leaves no stale window or duplicate close record", async () => {
    const recorded: number[] = [];
    const cancel = vi.fn();
    const schedule = vi.fn((callback: () => void) => {
      callback();
      return cancel;
    });
    const audit = createFailedLoginAudit(async (count) => void recorded.push(count), 20, schedule);
    audit.failed();
    audit.failed();
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(cancel).toHaveBeenCalledTimes(2);
    await audit.flush();
    expect(recorded).toEqual([1, 1]);
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  test("the native default timer is one minute, unref'd and cancelled by close", async () => {
    const scheduled = vi.spyOn(globalThis, "setTimeout");
    const cancelled = vi.spyOn(globalThis, "clearTimeout");
    const recorded: number[] = [];
    const audit = createFailedLoginAudit(async (count) => void recorded.push(count));
    try {
      audit.failed();
      expect(scheduled).toHaveBeenCalledTimes(1);
      expect(scheduled.mock.calls[0]?.[1]).toBe(LOGIN_FAILED_AUDIT_MS);
      const timer = scheduled.mock.results[0]?.value as NodeJS.Timeout;
      expect(timer.hasRef()).toBe(false);
      await audit.flush();
      expect(cancelled).toHaveBeenCalledWith(timer);
      await audit.flush();
      expect(recorded).toEqual([1]);
      expect(cancelled).toHaveBeenCalledTimes(1);
    } finally {
      await audit.flush();
      scheduled.mockRestore();
      cancelled.mockRestore();
    }
  });
});

describe("new password hashing shares the verification gate", () => {
  test("a held hash blocks verification, queued hashes share the cap, and throwing work releases it", async () => {
    const throttle = createLoginThrottle({ maxWaiting: 1 });
    let release: (() => void) | undefined;
    const first = throttle.run(
      () =>
        new Promise<string>((resolve) => {
          release = () => resolve("hash");
        }),
    );
    await eventually(() => release !== undefined);
    let checks = 0;
    const check = throttle.attempt("address", async () => {
      checks += 1;
      return true;
    });
    expect(await throttle.run(async () => "overflow")).toEqual({
      kind: "busy",
      retryAfterSeconds: 1,
    });
    expect(checks).toBe(0);
    release?.();
    expect(await first).toEqual({ kind: "done", value: "hash" });
    expect(await check).toEqual({ kind: "ok" });
    expect(checks).toBe(1);
    await expect(
      throttle.run(async () => {
        throw new Error("hash failed");
      }),
    ).rejects.toThrow("hash failed");
    expect(await throttle.attempt("address", right)).toEqual({ kind: "ok" });
  });
});
