import { setTimeout as sleep } from "node:timers/promises";

/** One request after the other, with a pause between their starts. */
export class Pace {
  readonly #wait: (ms: number, signal: AbortSignal) => Promise<unknown>;
  readonly #now: () => number;
  readonly #least: number;
  #pauseMs: number;
  #next = 0;
  #started = Number.NEGATIVE_INFINITY;
  #last: Promise<unknown> = Promise.resolve();

  constructor(options: {
    readonly pauseMs: number;
    readonly now?: () => number;
    readonly wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
  }) {
    this.#least = options.pauseMs;
    this.#pauseMs = options.pauseMs;
    this.#now = options.now ?? (() => performance.now());
    this.#wait = options.wait ?? ((ms, signal) => sleep(ms, undefined, { signal }));
  }

  /** The pause the site asks for, from the last request on; never a shorter one than our own. */
  askedFor(pauseMs: number): void {
    this.#pauseMs = Math.max(this.#least, pauseMs);
    this.#next = Math.max(this.#next, this.#started + this.#pauseMs);
  }

  /** Nothing before `ms` from now: after an error, or when the site names a time. */
  rest(ms: number): void {
    this.#next = Math.max(this.#next, this.#now() + ms);
  }

  /** How long the next request has to wait, from the start of the last one. */
  get sinceLast(): number {
    return this.#next - this.#started;
  }

  /** Runs `request` when its turn has come; a stop does not wait for that. */
  run<T>(request: () => Promise<T>, signal: AbortSignal): Promise<T> {
    const turn = this.#last.then(async () => {
      for (let ms = this.#next - this.#now(); ms > 0; ms = this.#next - this.#now()) {
        signal.throwIfAborted();
        await this.#wait(ms, signal);
      }
      signal.throwIfAborted();
      this.#started = this.#now();
      this.#next = this.#started + this.#pauseMs;
      return request();
    });
    this.#last = turn.catch(() => {});
    return turn;
  }
}
