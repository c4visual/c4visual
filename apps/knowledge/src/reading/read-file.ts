import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { KNOWLEDGE_BATCH_BYTES } from "@c4visual/api-contract";
import { Clock } from "./clock";
import { readingMemory } from "./limits";

/** Why nothing or not everything was read. */
export type ReadingFailure = "file-too-large" | "file-too-slow" | "file-needed-again" | "error";

export class NotRead extends Error {
  readonly reason: ReadingFailure;
  constructor(reason: ReadingFailure) {
    super(reason);
    this.name = "NotRead";
    this.reason = reason;
  }
}

export interface ReadingLimits {
  /** Bytes of the whole process, not only of its JavaScript. */
  readonly memory: number;
  /** Milliseconds from the last byte of the file, or the last part, to the next one. */
  readonly time: number;
  /** Milliseconds for all of it. Both count its own work only, not how long the server takes for a part. */
  readonly whole: number;
  /** Bytes it may hand out. */
  readonly output: number;
  /** Bytes of one part: it stands in the memory of the program itself, which must not be the one that runs out. */
  readonly part: number;
  /** How often its memory is looked at; 0: never, then only the kernel ends it (to try that by hand). */
  readonly lookMs: number;
}

export const readingLimits = (): ReadingLimits => ({
  memory: readingMemory(),
  time: 5 * 60_000,
  whole: 30 * 60_000,
  // Pictures of a whole source as text; each part goes on at once.
  output: 2 * 1024 ** 3,
  part: KNOWLEDGE_BATCH_BYTES,
  lookMs: 50,
});

/** The program beside this one in the image. */
const PROGRAM = fileURLToPath(new URL("./reader.mjs", import.meta.url));

/**
 * Reads one file from outside in a process of its own and hands out its parts, as foreign input: each is one JSON value and
 * nothing more is said about it. The process gets an empty environment, may read its own program file and nothing else, and
 * ends with whatever goes wrong; this one goes on.
 *
 * @throws NotRead
 */
export async function readFileApart(options: {
  readonly file: Readable;
  /** The reader, the length of the file and what else the reader has to know. */
  readonly parameters: { readonly reader: string; readonly bytes: number };
  readonly part: (value: unknown) => Promise<void>;
  readonly signal: AbortSignal;
  readonly limits?: ReadingLimits;
  /** Tests bring a program of their own. */
  readonly program?: string;
}): Promise<void> {
  const { signal } = options;
  const { bytes } = options.parameters;
  const limits = options.limits ?? readingLimits();
  const program = options.program ?? PROGRAM;
  signal.throwIfAborted();
  const child = spawn(
    process.execPath,
    [
      "--permission",
      `--allow-fs-read=${program}`,
      // Its own way to files, which the permission switch does not know.
      "--no-experimental-sqlite",
      "--no-addons",
      "--disable-sigusr1",
      "--disallow-code-generation-from-strings",
      "--disable-proto=delete",
      `--max-old-space-size=${Math.max(64, Math.floor((limits.memory * 0.75) / 2 ** 20))}`,
      program,
      JSON.stringify(options.parameters),
    ],
    // What it says on its error output may quote the file, so nobody reads it.
    { env: {}, stdio: ["pipe", "pipe", "ignore"], windowsHide: true },
  );
  let why: ReadingFailure | null = null;
  const end = (reason: ReadingFailure) => {
    why ??= reason;
    child.kill("SIGKILL");
  };
  const stopped = () => end("error");
  signal.addEventListener("abort", stopped, { once: true });
  const closed = new Promise<{ readonly code: number | null; readonly killed: string | null }>(
    (resolve) => {
      child.once("error", () => resolve({ code: 1, killed: null }));
      child.once("close", (code, killed) => resolve({ code, killed }));
    },
  );
  preferForKill(child.pid);
  const look =
    limits.lookMs === 0
      ? undefined
      : setInterval(() => {
          if (memoryOf(child.pid) > limits.memory) end("file-too-large");
        }, limits.lookMs);
  const clock = new Clock(limits, () => end("file-too-slow"));
  try {
    const sent = send(options.file, child.stdin, bytes).then(
      () => clock.go(),
      // The file broke off, or the process has ended, which says more: its end is waited for below.
      (error: unknown) => {
        if (error instanceof NotRead) end(error.reason);
      },
    );
    const isWhole = await receive(child.stdout, limits, async (value) => {
      clock.stop();
      await options.part(value);
      clock.go();
    }).catch((error) => {
      end("error");
      throw error;
    });
    const { code, killed } = await closed;
    options.file.destroy();
    await sent;
    signal.throwIfAborted();
    // Killed, and not by us: that was the kernel, for memory. V8 ends itself with SIGABRT or 134 at its own limit.
    if (why === null && (killed === "SIGKILL" || killed === "SIGABRT" || code === 134))
      why = "file-too-large";
    if (why !== null) throw new NotRead(why);
    if (code !== 0 || !isWhole) throw new NotRead("error");
  } finally {
    clearInterval(look);
    clock.end();
    signal.removeEventListener("abort", stopped);
    child.kill("SIGKILL");
    options.file.destroy();
    await closed;
  }
}

/** The time a process works, without that in which it waits for its part to be taken. */
class Clock {
  readonly #limits: Pick<ReadingLimits, "time" | "whole">;
  readonly #over: () => void;
  #left: number;
  #since: number | undefined;
  #timer: NodeJS.Timeout | undefined;
  #isOver = false;

  constructor(limits: Pick<ReadingLimits, "time" | "whole">, over: () => void) {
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

/** Passes exactly `bytes` on to the process. */
async function send(file: Readable, to: NodeJS.WritableStream, bytes: number): Promise<void> {
  let seen = 0;
  // The process may end while it is still being fed. Then its end says why, and the file is broken off only by that.
  let isFed = true;
  to.on("error", () => {
    isFed = false;
  });
  let isBroken = false;
  file.once("error", () => {
    isBroken = isFed;
  });
  try {
    await pipeline(
      file,
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          seen += chunk.length;
          if (seen > bytes) throw new NotRead("file-needed-again");
          yield chunk;
        }
        if (seen !== bytes) throw new NotRead("file-needed-again");
      },
      to,
    );
  } catch (error) {
    throw isBroken ? new NotRead("file-needed-again") : error;
  }
}

/** Reads the lines of the process, each a part. Answers whether it said that this was all. */
async function receive(
  from: Readable,
  limits: Pick<ReadingLimits, "output" | "part">,
  part: (value: unknown) => Promise<void>,
): Promise<boolean> {
  let bytes = 0;
  let rest: Buffer[] = [];
  let waiting = 0;
  let isWhole = false;
  for await (const chunk of from as AsyncIterable<Buffer>) {
    bytes += chunk.length;
    if (bytes > limits.output || isWhole) throw new NotRead("error");
    let start = 0;
    for (let stop = chunk.indexOf(10); stop !== -1; stop = chunk.indexOf(10, start)) {
      // Before it is put together: joining and parsing cost a multiple of it.
      if (waiting + stop - start > limits.part) throw new NotRead("error");
      const line = Buffer.concat([...rest, chunk.subarray(start, stop)]).toString("utf8");
      rest = [];
      waiting = 0;
      start = stop + 1;
      if (isWhole) throw new NotRead("error");
      if (line === "end") isWhole = true;
      else await part(parsed(line));
    }
    if (start < chunk.length) rest.push(chunk.subarray(start));
    waiting += chunk.length - start;
    if (waiting > limits.part) throw new NotRead("error");
  }
  return isWhole && rest.length === 0;
}

function parsed(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new NotRead("error");
  }
}

/** When the container's memory is used up, the kernel shall end this process and never the program itself. */
function preferForKill(pid: number | undefined): void {
  try {
    writeFileSync(`/proc/${pid}/oom_score_adj`, "1000");
  } catch {
    // It has ended already, or this is no Linux.
  }
}

/** The memory a process uses, whatever holds it; 0 where the system does not say. */
function memoryOf(pid: number | undefined): number {
  try {
    const kib = /^VmRSS:\s+(\d+) kB$/m.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
    return kib === undefined ? 0 : Number(kib) * 1024;
  } catch {
    return 0;
  }
}
