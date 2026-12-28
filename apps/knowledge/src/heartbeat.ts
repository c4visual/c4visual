import { renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Where the program says that it is alive and `health.mjs` looks: in memory (`/tmp`), never on a volume. */
export const HEARTBEAT_FILE = join(tmpdir(), "c4visual-knowledge-heartbeat.json");
/** How often it is written, and how old it may be. */
export const HEARTBEAT_MS = 10_000;
export const HEARTBEAT_MAX_AGE_MS = 45_000;

export interface Heartbeat {
  readonly at: number;
  /** Why the container is not healthy; `null`: it is. */
  readonly problem: string | null;
}

/** Whether every loop gave its sign of life in time. */
export class Pulse {
  readonly #due = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number = () => performance.now()) {
    this.#now = now;
  }

  /** The loop `name` gives its next sign of life within `ms`. */
  alive(name: string, ms: number): void {
    this.#due.set(name, this.#now() + ms);
  }

  problem(): string | null {
    const now = this.#now();
    const late = [...this.#due].filter(([, due]) => due < now).map(([name]) => name);
    return late.length === 0 ? null : `stands still: ${late.join(", ")}`;
  }
}

/** Written beside and renamed, so a check never reads half a file. */
export function writeHeartbeat(beat: Heartbeat, file = HEARTBEAT_FILE): void {
  writeFileSync(`${file}.new`, JSON.stringify(beat));
  renameSync(`${file}.new`, file);
}
