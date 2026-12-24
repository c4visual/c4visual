import { type Schedule, schedule } from "../schedule.ts";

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

/**
 * The prune schedule of API tokens that expired long ago: the app runs it once when ready,
 * then every `intervalMs`, like the compile cache and the audit log. A prune that deleted tokens
 * logs `expired API tokens pruned` with the count; a failed one is a warning (`API tokens: prune
 * failed`), since an expired token already answers 401.
 */
export function scheduleTokenPrune(options: TokenPruneScheduleOptions): Schedule {
  return schedule({
    job: async () => {
      const deleted = await options.prune();
      if (deleted > 0) options.log.info({ deleted }, "expired API tokens pruned");
    },
    intervalMs: options.intervalMs,
    onError: (error) => options.log.warn({ err: error }, "API tokens: prune failed"),
  });
}
