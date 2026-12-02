/** How often the server prunes the audit log after the prune at startup: daily. */
export const AUDIT_PRUNE_INTERVAL_MS = 24 * 60 * 60_000;

interface Logger {
  info(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface AuditPruneScheduleOptions {
  /** One prune, e.g. `pruneAuditEvents(db, retentionDays)`: how many events it deleted. */
  readonly prune: () => Promise<number>;
  readonly intervalMs: number;
  readonly log: Logger;
}

/** Runs the audit log prune now and on a timer; see {@link scheduleAuditPrune}. */
export interface AuditPruneSchedule {
  /**
   * One prune now; while one runs, its promise. Never rejects: a failure is logged at error
   * (`audit log: prune failed`), since the retention is a promise to the company's people.
   */
  run(): Promise<void>;
  /** Starts the timer (`unref`'d, so it never keeps the process alive); a second call does nothing. */
  start(): void;
  /** Stops the timer and waits for a running prune. */
  stop(): Promise<void>;
}

/**
 * The audit log's prune schedule (`C4V_AUDIT_RETENTION_DAYS`): the app runs it once when ready,
 * then every `intervalMs`. Prunes never overlap. A prune that deleted events logs `audit log
 * pruned` with the count.
 */
export function scheduleAuditPrune(options: AuditPruneScheduleOptions): AuditPruneSchedule {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const once = async () => {
    try {
      const deleted = await options.prune();
      if (deleted > 0) options.log.info({ deleted }, "audit log pruned");
    } catch (error) {
      options.log.error({ err: error }, "audit log: prune failed");
    }
  };

  const run = () => {
    running ??= once().finally(() => {
      running = undefined;
    });
    return running;
  };

  return {
    run,
    start() {
      if (timer !== undefined) return;
      timer = setInterval(() => void run(), options.intervalMs);
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await running;
    },
  };
}
