import type { StopClock } from "../src/stopping.ts";
import { eventually } from "./waiting.ts";

/** The time of a stop that a test moves by itself. */
export class TestClock implements StopClock {
  private time = 0;
  private readonly timers = new Set<{ readonly at: number; readonly then: () => void }>();

  now(): number {
    return this.time;
  }

  after(ms: number, then: () => void): () => void {
    const timer = { at: this.time + ms, then };
    this.timers.add(timer);
    return () => void this.timers.delete(timer);
  }

  /** Whether something waits for the time to pass. */
  get isAwaited(): boolean {
    return this.timers.size > 0;
  }

  /** Goes on to the next moment somebody waits for, but not beyond `until`. */
  async next(until = Infinity): Promise<void> {
    await turns();
    const [first] = [...this.timers].sort((a, b) => a.at - b.at);
    if (first === undefined || first.at > until) {
      if (until !== Infinity) this.time = until;
      return;
    }
    this.time = first.at;
    this.timers.delete(first);
    first.then();
    await turns();
  }

  /** Waits, in real time, until somebody waits for the moment `at`, and goes on to it: for a server whose services take a little real time to stop. */
  async reach(at: number): Promise<void> {
    const wanted = () => [...this.timers].find((timer) => timer.at === at);
    await eventually(async () => wanted() !== undefined);
    const timer = wanted();
    if (timer === undefined) return;
    this.time = at;
    this.timers.delete(timer);
    timer.then();
  }

  /** Goes on until `end` is there, as long as that takes. */
  async until<T>(end: Promise<T>): Promise<T> {
    let isOver = false;
    const over = () => {
      isOver = true;
    };
    end.then(over, over);
    while (!isOver) await this.next();
    return end;
  }
}

/** Lets everything end that needs no time, connections on this machine included. */
async function turns(): Promise<void> {
  for (let turn = 0; turn < 30; turn++) await new Promise((done) => setImmediate(done));
}
