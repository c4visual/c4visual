import { Buffer } from "node:buffer";
import type { Writable } from "node:stream";
import { INTERVIEW_STREAM_LIMITS, InterviewStreamEvent } from "@c4visual/api-contract";

type EventInput<T = InterviewStreamEvent> = T extends unknown ? Omit<T, "sequence"> : never;
/** Split by encoded JSON cost as well as UTF-8; quotes/control characters cannot enlarge a frame unboundedly. */
export function* interviewTextChunks(text: string): Generator<string> {
  if (!text.isWellFormed()) throw new Error("Invalid stream text");
  let chunk = "",
    bytes = 0;
  for (const char of text) {
    const cost = Buffer.byteLength(JSON.stringify(char), "utf8") - 2;
    if (bytes + cost > INTERVIEW_STREAM_LIMITS.textBytes && chunk) {
      yield chunk;
      chunk = "";
      bytes = 0;
    }
    chunk += char;
    bytes += cost;
  }
  if (chunk) yield chunk;
}
function check(signal: AbortSignal, output: Writable): void {
  if (signal.aborted || output.destroyed || output.writableEnded) throw new Error("Stream ended");
}
async function abortable<T>(run: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) throw new Error("Stream ended");
  let abort = () => {};
  try {
    return await Promise.race([
      // Attach losing-promise handlers before invoking a guard that can synchronously abort.
      Promise.resolve().then(() => {
        if (signal.aborted) throw new Error("Stream ended");
        return run();
      }),
      new Promise<never>((_, reject) => {
        abort = () => reject(new Error("Stream ended"));
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      }),
    ]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
function drained(output: Writable, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      output.off("drain", drain);
      output.off("close", ended);
      output.off("error", ended);
      signal.removeEventListener("abort", ended);
    };
    const drain = () => {
      cleanup();
      resolve();
    };
    const ended = () => {
      cleanup();
      reject(new Error("Stream ended"));
    };
    output.once("drain", drain);
    output.once("close", ended);
    output.once("error", ended);
    signal.addEventListener("abort", ended, { once: true });
    if (signal.aborted || output.destroyed) ended();
  });
}
interface Options {
  readonly output: Writable;
  readonly signal: AbortSignal;
  readonly guard: (event: EventInput) => Promise<{ readonly revision: number }>;
  /** Lower-only fixture bounds, never installation/client settings. */
  readonly timeoutMs?: number;
  readonly maximumBytes?: number;
  readonly maximumEvents?: number;
}
/** One serialized sink per HTTP response. The guard's last SQL read supplies current revision. */
export class InterviewEventWriter {
  private sequence = 0;
  private bytes = 0;
  private busy = false;
  private readonly options: Options;
  constructor(options: Options) {
    this.options = options;
    for (const [actual, maximum] of [
      [options.timeoutMs ?? 5000, 5000],
      [
        options.maximumBytes ?? INTERVIEW_STREAM_LIMITS.connectionBytes,
        INTERVIEW_STREAM_LIMITS.connectionBytes,
      ],
      [options.maximumEvents ?? INTERVIEW_STREAM_LIMITS.events, INTERVIEW_STREAM_LIMITS.events],
    ] as const)
      if (!Number.isSafeInteger(actual) || actual < 1 || actual > maximum)
        throw new Error("Invalid stream bound");
  }
  async send(event: EventInput, deliverySignal = this.options.signal): Promise<void> {
    if (this.busy) throw new Error("Concurrent stream delivery");
    this.busy = true;
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), this.options.timeoutMs ?? 5000);
    const signal = AbortSignal.any([this.options.signal, deliverySignal, deadline.signal]);
    try {
      check(signal, this.options.output);
      if (this.sequence >= (this.options.maximumEvents ?? INTERVIEW_STREAM_LIMITS.events))
        throw new Error("Stream limit");
      // Validate/bound before asynchronous work. Only this explicit DTO can enter the wire.
      const data = InterviewStreamEvent.parse({ ...event, sequence: this.sequence });
      const current = await abortable(() => this.options.guard(event), signal);
      check(signal, this.options.output); // The caller's per-delivery signal can expire during SQL/drain waits.
      data.revision = current.revision;
      const frame = `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
      const bytes = Buffer.byteLength(frame, "utf8");
      if (
        bytes > INTERVIEW_STREAM_LIMITS.frameBytes ||
        this.bytes + bytes > (this.options.maximumBytes ?? INTERVIEW_STREAM_LIMITS.connectionBytes)
      )
        throw new Error("Stream limit");
      this.sequence++;
      this.bytes += bytes;
      if (!this.options.output.write(frame, "utf8")) await drained(this.options.output, signal);
      check(signal, this.options.output);
    } finally {
      clearTimeout(timer);
      deadline.abort();
      this.busy = false;
    }
  }
}
