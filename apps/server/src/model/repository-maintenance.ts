// The repository's maintenance schedule: `git gc --auto` from the server. The app's
// writes leave loose objects, and only a `git push` ever ran `gc --auto` (receive-pack), so an
// install used through the web app alone never packed its repository: about 15 to 20 times the
// packed size on disk, and proposal lists, reviews and merges several times slower after some
// ten thousand commits.

import { type Schedule, schedule } from "../schedule.ts";

/** How long after the server is ready the first maintenance runs. */
export const REPOSITORY_MAINTENANCE_START_DELAY_MS = 60_000;

/** How often the maintenance runs after the first one. */
export const REPOSITORY_MAINTENANCE_INTERVAL_MS = 60 * 60_000;

interface Logger {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
}

export interface RepositoryMaintenanceOptions {
  /** One maintenance, `GitWorkspace.maintain()`: `git gc --auto` in the foreground. */
  readonly maintain: () => Promise<{ readonly packed: boolean }>;
  /** The wait before the first run (default {@link REPOSITORY_MAINTENANCE_START_DELAY_MS}). */
  readonly startDelayMs?: number;
  /** The wait between runs (default {@link REPOSITORY_MAINTENANCE_INTERVAL_MS}). */
  readonly intervalMs?: number;
  readonly log: Logger;
}

/**
 * The schedule of `git gc --auto`: the app starts it when ready; the first run comes
 * `startDelayMs` later (the startup's own work, the migration, the reconcile and the prunes, runs
 * without a `gc` beside it), then one every `intervalMs`. git decides whether there is something
 * to pack (`gc.auto`, `gc.autoPackLimit`); a run that packed logs `repository packed` with its
 * duration, one that had nothing to do logs nothing, a failed one is a warning (`repository
 * maintenance failed`) and the next run tries again. `stop` waits for a running maintenance, so
 * no git process outlives the app.
 */
export function scheduleRepositoryMaintenance(options: RepositoryMaintenanceOptions): Schedule {
  return schedule({
    job: async () => {
      const start = performance.now();
      const { packed } = await options.maintain();
      if (packed) {
        options.log.info(
          { durationMs: Math.round(performance.now() - start) },
          "repository packed",
        );
      }
    },
    startDelayMs: options.startDelayMs ?? REPOSITORY_MAINTENANCE_START_DELAY_MS,
    intervalMs: options.intervalMs ?? REPOSITORY_MAINTENANCE_INTERVAL_MS,
    onError: (error) => options.log.warn({ err: error }, "repository maintenance failed"),
  });
}
