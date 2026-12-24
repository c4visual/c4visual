import { type Schedule, schedule } from "../schedule.ts";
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

/**
 * The compile cache's prune schedule: the app runs it once when ready, then every
 * `intervalMs`. A prune that deleted rows logs `compile cache pruned` with the counts; a failed
 * one is a warning (`compile cache: prune failed`), since the table is a cache.
 */
export function scheduleCachePrune(options: CachePruneScheduleOptions): Schedule {
  return schedule({
    job: async () => {
      const result = await options.prune();
      if (result.otherVersions + result.expired > 0) {
        options.log.info({ ...result }, "compile cache pruned");
      }
    },
    intervalMs: options.intervalMs,
    onError: (error) => options.log.warn({ err: error }, "compile cache: prune failed"),
  });
}
