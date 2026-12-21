import { LOGIN_FAILURE_WINDOW_SECONDS, LOGIN_MAX_FAILURES } from "@c4visual/api-contract";

/** Logins that wait for the one verification in flight; one more is refused. */
export const LOGIN_MAX_WAITING = 8;

/** `Retry-After` of a login refused because {@link LOGIN_MAX_WAITING} others wait already. */
export const LOGIN_BUSY_RETRY_SECONDS = 1;

/** Client addresses the throttle remembers at most; beyond that the oldest window goes. */
export const LOGIN_MAX_ADDRESSES = 10_000;

/**
 * What a login attempt came to: the credentials were checked (`ok`, `failed`), or nothing was
 * checked and the caller may try again after `retryAfterSeconds` (`limited`: the address has too
 * many failures; `busy`: too many logins wait).
 */
export type LoginAttempt =
  | { readonly kind: "ok" }
  | { readonly kind: "failed" }
  | { readonly kind: "limited" | "busy"; readonly retryAfterSeconds: number };

export type PasswordWork<T> =
  | { readonly kind: "done"; readonly value: T }
  | { readonly kind: "busy"; readonly retryAfterSeconds: number };

export interface LoginThrottle {
  /** New-password hashing uses the same one-worker, bounded queue without counting failures. */
  run<T>(work: () => Promise<T>): Promise<PasswordWork<T>>;
  /**
   * Runs `verify` for a login from `address` when the throttle admits it, and counts its result.
   * A refused attempt (`limited`, `busy`) never calls `verify`.
   */
  attempt(address: string, verify: () => Promise<boolean>): Promise<LoginAttempt>;
}

export interface LoginThrottleOptions {
  /** Clock of the failure windows. Default: the system clock. */
  readonly now?: () => Date;
  /** Default: {@link LOGIN_MAX_FAILURES}. */
  readonly maxFailures?: number;
  /** Default: {@link LOGIN_FAILURE_WINDOW_SECONDS}. */
  readonly windowSeconds?: number;
  /** Default: {@link LOGIN_MAX_WAITING}. */
  readonly maxWaiting?: number;
  /** Default: {@link LOGIN_MAX_ADDRESSES}. */
  readonly maxAddresses?: number;
}

interface FailureWindow {
  count: number;
  /** Epoch milliseconds at which the window ends and the address starts anew. */
  readonly ends: number;
}

/**
 * The local password throttle, in memory, two bounds:
 *
 * - **One verification at a time.** A password check is a scrypt run on libuv's thread pool (four
 *   threads, shared with file reads, compression and DNS). Unthrottled, a few anonymous
 *   connections occupied every thread and the web app stalled for everyone. One check runs,
 *   {@link LOGIN_MAX_WAITING} wait in order, any further one is `busy` at once. This is also the
 *   global bound on password guessing, whatever the addresses.
 * - **Failures per client address.** After `maxFailures` failed checks within `windowSeconds`
 *   (a fixed window from the first failure) the address is `limited` until the window ends. A
 *   success does not reset the window: the window is the address's, and with local
 *   accounts (ADR-0038) one's own correct password would otherwise clear the count of guesses at
 *   another account, the admin's included. Checked before the wait and again when the turn comes,
 *   so the logins of one address that waited do not run past the limit. No growing delays and no
 *   lockout of an account: a username lockout would let anyone block another person or the
 *   break-glass login.
 *
 * The address is the caller's `clientKey` (auth/client-key.ts) of Fastify's `request.ip`: an IPv6
 * client counts by its /64. `request.ip` honours `C4V_TRUST_PROXY`; without it every client
 * behind a reverse proxy shares the proxy's address, and the limit is per install. The map is
 * bounded ({@link LOGIN_MAX_ADDRESSES}): ended windows go first, then the oldest.
 */
export function createLoginThrottle(options: LoginThrottleOptions = {}): LoginThrottle {
  const now = options.now ?? (() => new Date());
  const maxFailures = options.maxFailures ?? LOGIN_MAX_FAILURES;
  const windowMs = (options.windowSeconds ?? LOGIN_FAILURE_WINDOW_SECONDS) * 1000;
  const maxWaiting = options.maxWaiting ?? LOGIN_MAX_WAITING;
  const maxAddresses = options.maxAddresses ?? LOGIN_MAX_ADDRESSES;
  const failures = new Map<string, FailureWindow>();
  const waiting: Array<() => void> = [];
  let verifying = false;

  /** Seconds until `address` may try again, `null` if it may now. */
  const limitedFor = (address: string): number | null => {
    const window = failures.get(address);
    if (window === undefined) return null;
    const left = window.ends - now().getTime();
    if (left <= 0) {
      failures.delete(address);
      return null;
    }
    return window.count >= maxFailures ? Math.ceil(left / 1000) : null;
  };

  const countFailure = (address: string): void => {
    const time = now().getTime();
    const window = failures.get(address);
    if (window !== undefined && window.ends > time) {
      window.count += 1;
      return;
    }
    failures.delete(address);
    if (failures.size >= maxAddresses) {
      for (const [known, other] of failures) if (other.ends <= time) failures.delete(known);
    }
    while (failures.size >= maxAddresses) {
      // A Map iterates in insertion order: the first key is the oldest window.
      const oldest = failures.keys().next().value;
      if (oldest === undefined) break;
      failures.delete(oldest);
    }
    failures.set(address, { count: 1, ends: time + windowMs });
  };

  /** Takes the one verification slot, in order; `false` when too many wait already. */
  const acquire = async (): Promise<boolean> => {
    if (!verifying) {
      verifying = true;
      return true;
    }
    if (waiting.length >= maxWaiting) return false;
    // The slot is handed over by `release`: `verifying` stays true in between.
    await new Promise<void>((resolve) => waiting.push(resolve));
    return true;
  };

  const release = (): void => {
    const next = waiting.shift();
    if (next === undefined) verifying = false;
    else next();
  };

  return {
    async run(work) {
      if (!(await acquire())) return { kind: "busy", retryAfterSeconds: LOGIN_BUSY_RETRY_SECONDS };
      try {
        return { kind: "done", value: await work() };
      } finally {
        release();
      }
    },
    async attempt(address, verify) {
      const limited = limitedFor(address);
      if (limited !== null) return { kind: "limited", retryAfterSeconds: limited };
      if (!(await acquire())) return { kind: "busy", retryAfterSeconds: LOGIN_BUSY_RETRY_SECONDS };
      try {
        // Other logins of this address may have failed while this one waited.
        const limitedNow = limitedFor(address);
        if (limitedNow !== null) return { kind: "limited", retryAfterSeconds: limitedNow };
        // A success leaves the window alone: it belongs to the address, not to the account
        // whose password matched, so one's own password must not reset the guesses at another's.
        if (await verify()) return { kind: "ok" };
        countFailure(address);
        return { kind: "failed" };
      } finally {
        release();
      }
    },
  };
}
