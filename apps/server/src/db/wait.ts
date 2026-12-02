// The server's first database connection, retried while PostgreSQL is not up yet: on a
// fresh volume the postgres image first runs a temporary server for initdb that answers only on
// its Unix socket, then shuts it down and starts the real one. A server that connects in that
// window gets ECONNREFUSED or "the database system is starting up / shutting down". compose.yaml's
// healthcheck asks over TCP, which that temporary server does not answer; this covers every other
// way to start the server (another orchestrator, a database that restarts at the same time).

import { isTransientDatabaseError } from "./errors.ts";

export { isTransientDatabaseError };

/**
 * The pauses between the attempts: a bounded backoff, 11 attempts in about 33 seconds. Long
 * enough for initdb and the restart of a fresh volume, short enough that a wrong DATABASE_URL
 * host still stops the server soon. A host that does not answer at all (a firewall that drops
 * packets, a paused VM) adds the pool's connect timeout to every attempt (5 s,
 * `DATABASE_TIMEOUTS.connectMs`): about a minute and a half altogether.
 */
export const DATABASE_RETRY_DELAYS_MS: readonly number[] = [
  250, 500, 1000, 2000, 4000, 5000, 5000, 5000, 5000, 5000,
];

export interface WaitForDatabaseOptions {
  /** Pauses between the attempts (default DATABASE_RETRY_DELAYS_MS); one attempt more than pauses. */
  readonly delaysMs?: readonly number[];
  /** Waits `ms` milliseconds (tests pass a fake). */
  readonly sleep?: (ms: number) => Promise<void>;
  /** Called before each pause, e.g. to log the retry. */
  readonly onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `probe` (the server's first database work: the migration, main.ts) until it succeeds. A
 * transient error (isTransientDatabaseError) is retried after the next pause; any other error,
 * or a transient one after the last pause, is thrown. `probe` must be safe to repeat.
 */
export async function waitForDatabase(
  probe: () => Promise<unknown>,
  { delaysMs = DATABASE_RETRY_DELAYS_MS, sleep = wait, onRetry }: WaitForDatabaseOptions = {},
): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await probe();
      return;
    } catch (error) {
      const delayMs = delaysMs[attempt - 1];
      if (delayMs === undefined || !isTransientDatabaseError(error)) throw error;
      onRetry?.(error, attempt, delayMs);
      await sleep(delayMs);
    }
  }
}
