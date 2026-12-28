/** Milliseconds from one part to the next, and for all of them. */
interface Times {
  readonly time: number;
  readonly whole: number;
}

/** The time a process works, without that in which it waits for its part to be taken. */
export class Clock {
  readonly #limits: Times;
  readonly #over: () => void;
  #left: number;
  #since: number | undefined;
  #timer: NodeJS.Timeout | undefined;
  #isOver = false;

  constructor(limits: Times, over: () => void) {
    this.#limits = limits;
    this.#over = over;
    this.#left = limits.whole;
  }

  /** From now on it works. */
  go(): void {
    if (this.#isOver) return;
    clearTimeout(this.#timer);
    this.#since = performance.now();
    this.#timer = setTimeout(this.#over, Math.min(this.#limits.time, this.#left));
  }

  stop(): void {
    clearTimeout(this.#timer);
    if (this.#since !== undefined) this.#left -= performance.now() - this.#since;
    this.#left = Math.max(0, this.#left);
    this.#since = undefined;
  }

  end(): void {
    this.#isOver = true;
    clearTimeout(this.#timer);
  }
}
