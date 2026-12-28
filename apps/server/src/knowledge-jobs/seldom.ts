/**
 * Lets something happen at most once per `ms` and key: for log lines that a stranger, or somebody who has taken over the
 * container, could cause at will. The keys are fixed words of the caller, so the map stays small.
 */
export class Seldom {
  readonly #ms: number;
  readonly #now: () => number;
  readonly #last = new Map<string, number>();

  constructor(ms: number, now: () => number = () => performance.now()) {
    this.#ms = ms;
    this.#now = now;
  }

  may(key = ""): boolean {
    const now = this.#now();
    const last = this.#last.get(key);
    if (last !== undefined && now - last < this.#ms) return false;
    this.#last.set(key, now);
    return true;
  }
}
