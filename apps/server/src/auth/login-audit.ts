/** How long failed local admin sign-ins are collected into one audit event. */
export const LOGIN_FAILED_AUDIT_MS = 60_000;

/** Internal timer port: schedule once and return its cancellation; not runtime configuration. */
export type FailedLoginAuditSchedule = (callback: () => void, windowMs: number) => () => void;

const scheduleTimer: FailedLoginAuditSchedule = (callback, windowMs) => {
  const timer = setTimeout(callback, windowMs);
  timer.unref();
  return () => clearTimeout(timer);
};

export interface FailedLoginAudit {
  /** Counts one failed sign-in; the first of a window starts its timer. */
  failed(): void;
  /** Records what was counted now (the app's close); nothing when nothing was. */
  flush(): Promise<void>;
}

/**
 * Collapses the local admin's failed sign-ins into one audit event per minute: the first
 * failure starts a window of `windowMs`, at its end `record` gets how many failed in it. Password
 * guessing then fills the log with one row a minute, not thousands, and a single mistyped
 * password still shows. `record` must not reject (`recordAuditSafely`). The timer never keeps
 * the process alive; the app flushes on close.
 */
export function createFailedLoginAudit(
  record: (count: number) => Promise<void>,
  windowMs = LOGIN_FAILED_AUDIT_MS,
  schedule: FailedLoginAuditSchedule = scheduleTimer,
): FailedLoginAudit {
  let count = 0;
  let pending: { cancel?: () => void } | null = null;
  const flush = async (): Promise<void> => {
    const current = pending;
    pending = null;
    current?.cancel?.();
    if (count === 0) return;
    const failed = count;
    count = 0;
    await record(failed);
  };
  return {
    failed() {
      count += 1;
      if (pending !== null) return;
      // Set the identity before scheduling: an injected scheduler may call back synchronously.
      const current: { cancel?: () => void } = {};
      pending = current;
      const cancel = schedule(() => {
        if (pending === current) void flush();
      }, windowMs);
      current.cancel = cancel;
      if (pending !== current) cancel();
    },
    flush,
  };
}
