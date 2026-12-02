import type { CompileCachePruneResult } from "./compile-cache.ts";

/** How often the server prunes `compiled_models` after the prune at startup. */
export const COMPILE_CACHE_PRUNE_INTERVAL_MS = 60 * 60_000;

interface Logger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
}

export interface CachePruneScheduleOptions {
  /** One prune, e.g. `ModelService.pruneCache(policy)`. */
  readonly prune: () => Promise<CompileCachePruneResult>;
  readonly intervalMs: number;
  readonly log: Logger;
}

/** Runs the compile cache prune now and on a timer; see {@link scheduleCachePrune}. */
export interface CachePruneSchedule {
  /**
   * One prune now; while one runs, its promise. Never rejects: a failure is logged as a warning
   * (`compile cache: prune failed`), since the table is a cache.
   */
  run(): Promise<void>;
  /** Starts the timer (`unref`'d, so it never keeps the process alive); a second call does nothing. */
  start(): void;
  /** Stops the timer and waits for a running prune. */
  stop(): Promise<void>;
}

/**
 * The compile cache's prune schedule: the app runs it once when ready, then every
 * `intervalMs`. Prunes never overlap. A prune that deleted rows logs `compile cache pruned` with
 * the counts.
 */
export function scheduleCachePrune(options: CachePruneScheduleOptions): CachePruneSchedule {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;

  const once = async () => {
    try {
      const result = await options.prune();
      if (result.otherVersions + result.expired > 0) {
        options.log.info({ ...result }, "compile cache pruned");
      }
    } catch (error) {
      options.log.warn({ err: error }, "compile cache: prune failed");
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
