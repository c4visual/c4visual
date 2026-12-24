/** A job of the server that runs now and on a timer; see {@link schedule}. */
export interface Schedule {
  /** One run now; while one runs, its promise. Never rejects: a failure goes to `onError`. */
  run(): Promise<void>;
  /** Starts the timer (`unref`'d, so it never keeps the process alive); a second call does nothing. */
  start(): void;
  /** Stops the timer and waits for a running job. */
  stop(): Promise<void>;
}

/**
 * Runs `job` every `intervalMs` once started, never two at once: a tick during a run shares it.
 * `start` alone runs nothing at once (the app awaits `run` first where the startup needs it); with
 * `startDelayMs` the first run comes that long after it, the interval follows from there.
 */
export function schedule(options: {
  readonly job: () => Promise<void>;
  readonly intervalMs: number;
  readonly startDelayMs?: number | undefined;
  readonly onError: (error: unknown) => void;
}): Schedule {
  let running: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const once = async () => {
    try {
      await options.job();
    } catch (error) {
      options.onError(error);
    }
  };

  const run = () => {
    running ??= once().finally(() => {
      running = undefined;
    });
    return running;
  };

  const repeat = () => {
    timer = setInterval(() => void run(), options.intervalMs);
    timer.unref();
  };

  return {
    run,
    start() {
      if (timer !== undefined) return;
      if (options.startDelayMs === undefined) return repeat();
      timer = setTimeout(() => {
        void run();
        repeat();
      }, options.startDelayMs);
      timer.unref();
    },
    async stop() {
      clearTimeout(timer);
      timer = undefined;
      await running;
    },
  };
}
