// Shared memory between a test and the fixture compile workers (test/fixtures/compile-worker.ts):
// how many compiles started, in every worker of a pool, and a gate that holds them.

const STARTED = 0;
const RELEASED = 1;
/** A held compile gives up after this, so a failed test cannot leave a worker waiting forever. */
const HOLD_LIMIT_MS = 10_000;

export class CompileGate {
  readonly buffer: SharedArrayBuffer;
  private readonly cells: Int32Array;

  constructor(buffer = new SharedArrayBuffer(2 * Int32Array.BYTES_PER_ELEMENT)) {
    this.buffer = buffer;
    this.cells = new Int32Array(buffer);
  }

  /** Compiles started so far. */
  get started(): number {
    return Atomics.load(this.cells, STARTED);
  }

  /** In a worker: counts a compile. */
  count(): void {
    Atomics.add(this.cells, STARTED, 1);
    Atomics.notify(this.cells, STARTED);
  }

  /**
   * In a worker: blocks its thread until {@link release}, as a long compile keeps it busy. On the
   * server's thread this would block the event loop: nothing else could run, the release included.
   */
  hold(): void {
    Atomics.wait(this.cells, RELEASED, 0, HOLD_LIMIT_MS);
  }

  /** Lets every held compile go on, and every later one pass. */
  release(): void {
    Atomics.store(this.cells, RELEASED, 1);
    Atomics.notify(this.cells, RELEASED);
  }

  /** Resolves once `count` compiles have started. */
  async waitForStarted(count: number): Promise<void> {
    for (let seen = this.started; seen < count; seen = this.started) {
      const waiting = Atomics.waitAsync(this.cells, STARTED, seen, HOLD_LIMIT_MS);
      if (waiting.async && (await waiting.value) === "timed-out") {
        throw new Error(`${count} compiles did not start, only ${this.started}`);
      }
    }
  }
}
