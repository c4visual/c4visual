/**
 * {@link KeyedLock.run} with a `waitMs` gave up: earlier tasks of `key` still held it after
 * `waitMs`. The task never runs.
 */
export class KeyWaitTimeout extends Error {
  readonly key: string;
  readonly waitMs: number;

  constructor(key: string, waitMs: number) {
    super(`${key} stayed held for ${waitMs} ms`);
    this.name = "KeyWaitTimeout";
    this.key = key;
    this.waitMs = waitMs;
  }
}

/** How long {@link KeyedLock.run} waits for its turn. */
export interface KeyWait {
  /**
   * Gives up after this many milliseconds without its turn: rejects with {@link KeyWaitTimeout},
   * and the task never runs. Without it a task waits as long as earlier tasks take.
   */
  readonly waitMs?: number;
}

/**
 * Runs tasks one after another per key, in call order; tasks of different keys run at once. The
 * proposal service serializes the writes of one proposal with it (ADR-0023 "One writer"; one
 * server process per install, ADR-0001), so the head it checks is the head it writes on.
 */
export class KeyedLock {
  private readonly tails = new Map<string, Promise<unknown>>();

  /**
   * Runs `task` after every earlier task of `key` has settled; returns what `task` returns. With
   * `waitMs` it gives up when its turn has not come by then ({@link KeyWait}); later tasks of `key`
   * then wait only for the earlier ones, never for the one that gave up.
   */
  run<T>(key: string, task: () => Promise<T>, wait: KeyWait = {}): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const { waitMs } = wait;
    if (waitMs === undefined) return this.queue(key, previous.then(task, task));
    let timer: ReturnType<typeof setTimeout> | undefined;
    let gaveUp = false;
    const turn = () => {
      clearTimeout(timer);
      // Its caller has its `KeyWaitTimeout` already; nothing awaits this value.
      return gaveUp ? (undefined as T) : task();
    };
    const result = this.queue(key, previous.then(turn, turn));
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        gaveUp = true;
        reject(new KeyWaitTimeout(key, waitMs));
      }, waitMs);
    });
    return Promise.race([result, timeout]);
  }

  /** Makes `result` the tail of `key`: the next task of `key` waits until it has settled. */
  private queue<T>(key: string, result: Promise<T>): Promise<T> {
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return result;
  }

  /**
   * Waits until every earlier task of `key` has settled, then holds the key until the returned
   * release is called (idempotent): for a holder whose work spans several calls, such as a git
   * push from `pre-receive` to the end of `receive-pack`. Later tasks of `key` wait meanwhile.
   */
  acquire(key: string): Promise<() => void> {
    return new Promise((granted) => {
      void this.run(key, () => new Promise<void>((release) => granted(() => release())));
    });
  }

  /** Keys with a running or waiting task (tests). */
  get size(): number {
    return this.tails.size;
  }
}
