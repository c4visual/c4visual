import { type Schedule, schedule } from "../schedule.ts";

/** A minute may pass before durable unknown classification; pending reserves remain occupied meanwhile. */
export const BUDGET_EXPIRY_INTERVAL_MS = 60_000;
export function scheduleBudgetExpiry(options: {
  readonly expire: () => Promise<number>;
  readonly log: {
    info(details: object, message: string): void;
    error(details: object, message: string): void;
  };
  readonly intervalMs?: number;
}): Schedule {
  return schedule({
    job: async () => {
      const expired = await options.expire();
      if (expired > 0) options.log.info({ expired }, "AI budget reservations charged as unknown");
    },
    intervalMs: options.intervalMs ?? BUDGET_EXPIRY_INTERVAL_MS,
    onError: (error) => options.log.error({ err: error }, "AI budget reservation expiry failed"),
  });
}
