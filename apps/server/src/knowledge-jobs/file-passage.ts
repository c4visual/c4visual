import type { Readable } from "node:stream";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { FileJobParameters, KnowledgeContainerState } from "@c4visual/api-contract";
import { ApiProblem } from "../errors.ts";
import type { KnowledgeJobs } from "./service.ts";

/** How long a promised place is kept for a file that does not come. */
export const FILE_PLACE_MS = 30_000;
/** How long the container may take to ask for the file. */
export const FILE_FETCH_MS = 60_000;
/** How long either side may be silent. */
export const FILE_IDLE_MS = 30_000;
/** The least a sender has to send on average, beside that silence: 100 MB in less than half an hour. */
export const FILE_MIN_RATE = 64 * 1024;
/** How often a file on its way counts as progress of its job. */
const PROGRESS_MS = 15_000;

const isSame = (one: readonly string[] | undefined, other: readonly string[] | undefined) =>
  one !== undefined && one.length === other?.length && one.every((it, at) => it === other[at]);

/** Why there is no place for a file. */
export type NoPlace = "no-container" | "busy" | "too-large";

/** Who has a file and for what. */
export interface FilePlace {
  /** What the container learns about the file, its exact length included. */
  readonly parameters: FileJobParameters;
  /** Bytes this upload allows. */
  readonly maxBytes: number;
  /**
   * The prepared state the file fills: its id, or what opens one when the file begins to come. What that throws is the answer of the
   * upload, and no job begins.
   */
  readonly subject?: string | (() => Promise<string>);
  /** Runs when nothing speaks against the place any more, and before anybody has it: when it fails, there is none, and the next one need not wait. */
  readonly before?: () => Promise<unknown>;
  /** The person, whose place nobody else can use. */
  readonly by: string | null;
  /** What it is for, as {@link FilePassages.release} names it: the state and the file. */
  readonly of?: readonly string[];
}

interface Passage extends FilePlace {
  /** The job's id, once the file has begun to come; `null` when there is no job after all. */
  job?: Promise<string | null>;
  /** Gives the container the file; `undefined` until the file is here and after it was fetched. */
  fetch?: ((receiver: (file: Readable) => Promise<void>) => Promise<void>) | undefined;
  /** Ends everything about it. */
  readonly cut: AbortController;
  timer?: NodeJS.Timeout;
}

export interface FilePassagesOptions {
  readonly jobs: KnowledgeJobs;
  readonly state: () => Promise<{ readonly state: KnowledgeContainerState }>;
  readonly closing: AbortSignal;
  /** Tests shorten the waits. */
  readonly times?: {
    readonly place?: number;
    readonly fetch?: number;
    readonly idle?: number;
    /** Bytes a second. */
    readonly rate?: number;
  };
}

/**
 * Files on their way through the server into the container (ADR-0053 §8): never in memory as a whole, never in `/tmp`,
 * never in the database. One at a time in the whole install.
 *
 * Whoever has a file asks for a place first, in a small request. A refusal of the large one would not arrive: a proxy
 * collects a whole upload before it passes any of it on, and a browser that is still sending may show a broken
 * connection instead of the answer.
 */
export class FilePassages {
  readonly #options: FilePassagesOptions;
  readonly #times: Required<NonNullable<FilePassagesOptions["times"]>>;
  #passage: { readonly id: string; readonly at: Passage } | null = null;

  constructor(options: FilePassagesOptions) {
    this.#options = options;
    this.#times = {
      place: FILE_PLACE_MS,
      fetch: FILE_FETCH_MS,
      idle: FILE_IDLE_MS,
      rate: FILE_MIN_RATE,
      ...options.times,
    };
    options.closing.addEventListener("abort", () => this.#passage?.at.cut.abort(), { once: true });
  }

  /** A place for one file, kept for a short time, or why there is none. */
  async place(file: FilePlace): Promise<{ readonly place: string } | { readonly none: NoPlace }> {
    if (file.parameters.bytes > file.maxBytes) return { none: "too-large" };
    const held = this.#passage;
    // The same person asks for the same file again, for example because they chose another one of its name: they do not wait for a place of their own.
    if (held?.at.job === undefined && held?.at.by === file.by && isSame(held.at.of, file.of))
      this.#leave(held.id);
    if (this.#passage !== null || this.#options.closing.aborted) return { none: "busy" };
    const at: Passage = { ...file, cut: new AbortController() };
    // Taken before anything is awaited: two requests at once must not both get it.
    const passage = { id: crypto.randomUUID(), at };
    this.#passage = passage;
    try {
      const { state } = await this.#options.state();
      const none =
        state !== "connected"
          ? "no-container"
          : (await this.#options.jobs.isOpen("file"))
            ? "busy"
            : null;
      if (none !== null) {
        this.#leave(passage.id);
        return { none };
      }
      await file.before?.();
    } catch (error) {
      this.#leave(passage.id);
      throw error;
    }
    at.timer = setTimeout(() => this.#leave(passage.id), this.#times.place);
    at.timer.unref();
    return { place: passage.id };
  }

  /**
   * Lets go of a place for this file or state while nothing has come: it is not wanted any more, and the next one, whoever has it, would wait for the end of
   * its time. What refuses a file that comes all the same is its `subject`, never this.
   */
  release(of: string): void {
    const passage = this.#passage;
    if (passage?.at.of?.includes(of) && passage.at.job === undefined) this.#leave(passage.id);
  }

  /** What the one place is given out for now, as {@link FilePlace.of} names it, and whether its file has begun to come. */
  get taken(): { readonly of: readonly string[]; readonly hasBegun: boolean } | undefined {
    const { at } = this.#passage ?? {};
    return at?.of && { of: at.of, hasBegun: at.job !== undefined };
  }

  /**
   * Passes `file` to the container and answers once the container has its last byte; reading goes on as the job. `lost`: it did
   * not arrive whole, and the job has ended with that. `null`: there is no such place (any more), and `file` was not touched.
   */
  async send(
    place: string,
    by: string | null,
    file: Readable,
  ): Promise<{ readonly job: string; readonly lost: boolean } | null> {
    const passage = this.#passage;
    if (passage === null || passage.id !== place || passage.at.by !== by) return null;
    const { at } = passage;
    if (at.job !== undefined) return null;
    clearTimeout(at.timer);
    // The container may ask for the file before the row's id is back here, so it waits for this.
    const named = Promise.withResolvers<string | null>();
    at.job = named.promise;
    const { jobs } = this.#options;
    const done = Promise.withResolvers<void>();
    done.promise.catch(() => {});
    at.fetch = async (receiver) => {
      at.fetch = undefined;
      clearTimeout(at.timer);
      try {
        await receiver(file);
        done.resolve();
      } catch (error) {
        done.reject(error as Error);
        throw error;
      }
    };
    const stop = () => done.reject(new Error("cut off"));
    // What has happened already says nothing any more.
    if (at.cut.signal.aborted || file.destroyed) stop();
    at.cut.signal.addEventListener("abort", stop, { once: true });
    // The sender may leave while nobody has begun to read.
    file.once("close", () => {
      if (!file.readableEnded) stop();
    });
    file.once("error", stop);
    let job = "";
    // From here on the place is held for this time at most, whatever hangs. What still comes afterwards ends as lost.
    at.timer = setTimeout(() => {
      stop();
      this.#leave(place);
    }, this.#times.fetch);
    at.timer.unref();
    try {
      const subject = typeof at.subject === "function" ? await at.subject() : at.subject;
      job = await jobs.add({
        kind: "file",
        parameters: at.parameters,
        ...(subject === undefined ? {} : { subject }),
        createdBy: at.by,
      });
      named.resolve(job);
      clearTimeout(at.timer);
      at.timer = setTimeout(stop, this.#times.fetch);
      at.timer.unref();
      await done.promise;
      return { job, lost: false };
    } catch (error) {
      if (job === "") throw error;
      at.cut.abort();
      await jobs.cutOff(job);
      return { job, lost: true };
    } finally {
      named.resolve(null);
      clearTimeout(at.timer);
      this.#leave(place);
    }
  }

  /**
   * The container fetches the file of `job`, once. `receiver` gets a stream of exactly the promised bytes, or one that fails, and
   * ends at once with `cut`.
   * `false`: there is none.
   */
  async fetch(
    job: string,
    receiver: (file: Readable, cut: AbortSignal) => Promise<void>,
  ): Promise<boolean> {
    const at = this.#passage?.at;
    if (at?.job === undefined || (await at.job) !== job || at.fetch === undefined) return false;
    await at.fetch(async (file) => {
      const counted = this.#counted(job, at);
      let tail: NodeJS.Timeout | undefined;
      const passed = pipeline(file, counted, { signal: at.cut.signal }).then(() => {
        // All of it is on its way. A container that stops reading now must not keep the only place.
        tail = setTimeout(() => at.cut.abort(), this.#times.idle);
      });
      try {
        await Promise.all([passed, receiver(counted, at.cut.signal)]);
      } finally {
        clearTimeout(tail);
      }
    });
    return true;
  }

  /** Lets exactly the promised bytes through, ends when either side is silent, and says that the job gets on. */
  #counted(job: string, at: Passage): Transform {
    let bytes = 0;
    const started = performance.now();
    let progress = started;
    const idle = () => counted.destroy(new Error("silent"));
    let timer = setTimeout(idle, this.#times.idle);
    const counted = new Transform({
      transform: (chunk: Buffer, _encoding, done) => {
        clearTimeout(timer);
        timer = setTimeout(idle, this.#times.idle);
        bytes += chunk.length;
        // One byte now and then would keep the place for ever.
        const seconds = (performance.now() - started - this.#times.idle) / 1000;
        if (seconds > bytes / this.#times.rate) return done(new Error("too slow"));
        if (performance.now() - progress > PROGRESS_MS) {
          progress = performance.now();
          void this.#options.jobs.progressed(job).catch(() => {});
        }
        if (bytes > at.parameters.bytes) done(new Error("longer than promised"));
        else done(null, chunk);
      },
      flush: (done) =>
        done(bytes === at.parameters.bytes ? null : new Error("shorter than promised")),
      destroy: (error, done) => {
        clearTimeout(timer);
        done(error);
      },
    });
    return counted;
  }

  #leave(id: string): void {
    if (this.#passage?.id !== id) return;
    clearTimeout(this.#passage.at.timer);
    this.#passage = null;
  }
}

/**
 * A place for a file somebody uploads, for the small request before it.
 *
 * @throws ApiProblem `knowledge_no_container`; `knowledge_busy`; `payload_too_large` with the limit in bytes
 */
export async function requirePlace(files: FilePassages, file: FilePlace): Promise<string> {
  const answer = await files.place(file);
  if ("place" in answer) return answer.place;
  switch (answer.none) {
    case "no-container":
      throw new ApiProblem("knowledge_no_container", "The knowledge container is not connected");
    case "busy":
      throw new ApiProblem("knowledge_busy", "Another file is on its way or being read");
    case "too-large":
      throw new ApiProblem("payload_too_large", "The file is too large", {
        maxBytes: file.maxBytes,
      });
  }
}
