/** How often the server deletes long-expired API tokens after the prune at startup: daily. */
export const TOKEN_PRUNE_INTERVAL_MS = 24 * 60 * 60_000;

interface Logger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
}

export interface TokenPruneScheduleOptions {
  /** One prune, e.g. `pruneExpiredApiTokens(db)`: how many tokens it deleted. */
  readonly prune: () => Promise<number>;
  readonly intervalMs: number;
  readonly log: Logger;
}

/** Runs the expired-token prune now and on a timer; see {@link scheduleTokenPrune}. */
export interface TokenPruneSchedule {
  /**
   * One prune now; while one runs, its promise. Never rejects: a failure is logged as a warning
   * (`API tokens: prune failed`), since an expired token already answers 401.
   */
  run(): Promise<void>;
  /** Starts the timer (`unref`'d, so it never keeps the process alive); a second call does nothing. */
  start(): void;
  /** Stops the timer and waits for a running prune. */
  stop(): Promise<void>;
}

/**
 * The prune schedule of API tokens that expired long ago: the app runs it once when ready,
 * then every `intervalMs`, like the compile cache and the audit log. Prunes never overlap. A
 * prune that deleted tokens logs `expired API tokens pruned` with the count.
 */
export function scheduleTokenPrune(options: TokenPruneScheduleOptions): TokenPruneSchedule {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const once = async () => {
    try {
      const deleted = await options.prune();
      if (deleted > 0) options.log.info({ deleted }, "expired API tokens pruned");
    } catch (error) {
      options.log.warn({ err: error }, "API tokens: prune failed");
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
