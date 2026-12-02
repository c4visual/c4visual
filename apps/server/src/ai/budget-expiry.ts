/** A minute may pass before durable unknown classification; pending reserves remain occupied meanwhile. */
export const BUDGET_EXPIRY_INTERVAL_MS = 60_000;
export function scheduleBudgetExpiry(options: {
  readonly expire: () => Promise<number>;
  readonly log: {
    info(details: object, message: string): void;
    error(details: object, message: string): void;
  };
  readonly intervalMs?: number;
}) {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  const run = () => {
    running ??= (async () => {
      try {
        const expired = await options.expire();
        if (expired > 0) options.log.info({ expired }, "AI budget reservations charged as unknown");
      } catch (error) {
        options.log.error({ err: error }, "AI budget reservation expiry failed");
      }
    })().finally(() => {
      running = undefined;
    });
    return running;
  };
  return {
    run,
    start() {
      if (timer !== undefined) return;
      timer = setInterval(() => void run(), options.intervalMs ?? BUDGET_EXPIRY_INTERVAL_MS);
      timer.unref();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await running;
    },
  };
}
