import { afterEach } from "vitest";

// Waiting without a wall-clock deadline of its own, in a module of its own: the opt-in PostgreSQL
// tests use it without loading the server through helpers.ts.

/**
 * Resolves once `condition` holds, checked again every few milliseconds. It has no deadline of its
 * own, the test's timeout bounds it: `vi.waitFor` and `expect.poll` give up after one second of
 * wall time, which one step can take on a loaded CI machine.
 */
export async function eventually(condition: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await condition())) await new Promise((resolve) => setTimeout(resolve, 5));
}

/**
 * `started`, its rejection handled from now on: for a promise a test starts and awaits only after
 * other steps (a publication held behind a row lock, then the COMMIT that releases the lock).
 * When it rejects before that `await` attaches (on a loaded machine the held transaction ended
 * before the COMMIT was answered), Node reports an unhandled rejection and vitest fails a run
 * whose tests all passed. A `catch` in the test's `finally` comes too late for that.
 * The later `await` still gets the rejection.
 */
export function awaitedLater<T>(started: Promise<T>): Promise<T> {
  started.catch(() => {});
  return started;
}

/**
 * For promises a test starts and awaits later (a held submit, a request behind a gate): `track`
 * hands each back and settles it after the test, before the app closes and the database is
 * emptied. A failed or timed-out test left such a promise running into that teardown, where it
 * rejected with nothing to handle it ("No such interview"). Call it after `useTestServer`
 * and `useTestDatabases`: vitest runs after-hooks as a stack, so this one runs first.
 */
export function useInflight(): <T>(started: PromiseLike<T>) => Promise<T> {
  const inflight: Promise<unknown>[] = [];
  afterEach(async () => {
    await Promise.all(inflight.splice(0));
  });
  return (started) => {
    const promise = Promise.resolve(started);
    inflight.push(promise.catch(() => {}));
    return promise;
  };
}
