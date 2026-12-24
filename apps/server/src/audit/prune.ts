import { type Schedule, schedule } from "../schedule.ts";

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

/**
 * The audit log's prune schedule (`C4V_AUDIT_RETENTION_DAYS`): the app runs it once when ready,
 * then every `intervalMs`. A prune that deleted events logs `audit log pruned` with the count; a
 * failed one is logged at error (`audit log: prune failed`), since the retention is a promise to
 * the company's people.
 */
export function scheduleAuditPrune(options: AuditPruneScheduleOptions): Schedule {
  return schedule({
    job: async () => {
      const deleted = await options.prune();
      if (deleted > 0) options.log.info({ deleted }, "audit log pruned");
    },
    intervalMs: options.intervalMs,
    onError: (error) => options.log.error({ err: error }, "audit log: prune failed"),
  });
}
