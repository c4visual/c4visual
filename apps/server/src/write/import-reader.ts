import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import {
  ImportError,
  type ImportFile,
  type ImportReadLimits,
  type ImportWorkbook,
  invalidImport,
  WordFileError,
  type WordReadLimits,
  type WordText,
} from "@c4visual/import";
import { ApiProblem } from "../errors.ts";
import type { CleanPicture } from "../pictures/clean.ts";

// Reads imported spreadsheets (ADR-0032 update 2026-12-24) and Word files (ADR-0049): each file in a worker
// thread of its own (src/write/import-worker.ts), one at a time, with a time and a memory limit. The worker
// ends with the read. Not the compile pool: its queue serves saves and views.

/** Reads one file: `readImportFile`'s workbook, or its `ImportError`. */
export type ReadImportFunction = (
  file: ImportFile,
  limits: ImportReadLimits,
) => Promise<ImportWorkbook>;

/** A picture of a Word file as the picture store would keep it. */
export interface CleanWordPicture extends Omit<CleanPicture, "bytes"> {
  /** `picture:<hash>`, as the text names it. */
  readonly address: string;
  readonly hash: string;
  readonly content: Uint8Array;
}

/** Reads one Word file: `readWordFile`'s text with its pictures cleaned, or its `WordFileError`. */
export type ReadWordFunction = (
  data: Uint8Array,
  limits: WordReadLimits,
) => Promise<WordText<CleanWordPicture>>;

/** What the worker starts with (`workerData`). */
export type ImportWorkerData =
  | { readonly kind: "spreadsheet"; readonly file: ImportFile; readonly limits: ImportReadLimits }
  | { readonly kind: "word"; readonly data: Uint8Array; readonly limits: WordReadLimits };

/** The worker's one message. A refusal crosses as data: a clone keeps no class. */
export type ImportWorkerReply =
  | { readonly workbook: ImportWorkbook }
  | { readonly refused: Pick<ImportError, "code" | "message" | "details"> }
  | { readonly word: WordText<CleanWordPicture> }
  | { readonly refusedWord: Pick<WordFileError, "reason" | "message"> };

/** The worker's bundle next to `server.mjs` (vite.config.ts `IMPORT_WORKER_FILE`). */
export const IMPORT_WORKER_BUNDLE = "import-worker.mjs";

/** The bundle next to the running module, else the sources (as `compileWorkerUrl`). */
export function importWorkerUrl(): URL {
  const bundled = new URL(`./${IMPORT_WORKER_BUNDLE}`, import.meta.url);
  return existsSync(bundled) ? bundled : new URL("./import-worker-source.ts", import.meta.url);
}

/** Files that wait for the one being read; a further one is refused as retryable. */
export const MAX_WAITING_IMPORTS = 4;

const MIB = 1024 * 1024;

/** The heap of a read in MB: 512, and more with a larger upload limit. */
export function importMemoryLimitMb(limits: Pick<ImportReadLimits, "maxBytes">): number {
  return Math.max(512, Math.ceil(limits.maxBytes / MIB) * 16);
}

/** The time of a read in ms, the worker's start included: 30 s, more with a larger limit. */
export function importTimeLimitMs(limits: Pick<ImportReadLimits, "maxBytes">): number {
  return Math.max(30_000, Math.ceil(limits.maxBytes / MIB) * 500);
}

export interface ImportReaderOptions {
  readonly workerUrl?: URL;
  readonly maxWaiting?: number;
  /** Default: {@link importMemoryLimitMb}. */
  readonly memoryLimitMb?: number;
  /** Default: {@link importTimeLimitMs}. */
  readonly timeLimitMs?: number;
}

function unavailable(reason: "overloaded" | "closed"): ApiProblem {
  return new ApiProblem("service_unavailable", "The reader of imported files is unavailable", {
    dependency: "import_reader",
    reason,
    retryable: reason === "overloaded",
  });
}

export class ImportReader {
  private readonly options: ImportReaderOptions;
  private readonly waiting: { start: () => void; refuse: (error: unknown) => void }[] = [];
  private running: Worker | undefined;
  private busy = false;
  private closed = false;

  constructor(options: ImportReaderOptions = {}) {
    this.options = options;
  }

  /**
   * Reads `file` once the files before it are read.
   *
   * @throws ImportError as `readImportFile`, and `unsupported_format` for a file past the time or
   *   memory limit; ApiProblem `service_unavailable` when too many files wait or the server stops
   */
  readonly read: ReadImportFunction = async (file, limits) => {
    const reply = await this.inTurn({ kind: "spreadsheet", file, limits }, (message) =>
      invalidImport("unsupported_format", message),
    );
    if ("workbook" in reply) return reply.workbook;
    if (!("refused" in reply)) throw new Error("import worker answered another question");
    const { code, message, details } = reply.refused;
    throw new ImportError(code, message, details);
  };

  /**
   * Reads a Word file once the files before it are read.
   *
   * @throws WordFileError as `readWordFile`, and `too_complex` for a file past the time or memory
   *   limit; ApiProblem as {@link read}
   */
  readonly readWord: ReadWordFunction = async (data, limits) => {
    const reply = await this.inTurn(
      { kind: "word", data, limits },
      (message) => new WordFileError("too_complex", message),
    );
    if ("word" in reply) return reply.word;
    if (!("refusedWord" in reply)) throw new Error("import worker answered another question");
    throw new WordFileError(reply.refusedWord.reason, reply.refusedWord.message);
  };

  private async inTurn(
    task: ImportWorkerData,
    overLimit: (message: string) => Error,
  ): Promise<ImportWorkerReply> {
    await this.turn();
    try {
      return await this.run(task, overLimit);
    } finally {
      this.busy = false;
      this.waiting.shift()?.start();
    }
  }

  /** Ends the read under way and refuses the waiting ones. */
  async close(): Promise<void> {
    this.closed = true;
    for (const { refuse } of this.waiting.splice(0)) refuse(unavailable("closed"));
    await this.running?.terminate();
  }

  private turn(): Promise<void> {
    if (this.closed) return Promise.reject(unavailable("closed"));
    if (!this.busy) {
      this.busy = true;
      return Promise.resolve();
    }
    if (this.waiting.length >= (this.options.maxWaiting ?? MAX_WAITING_IMPORTS)) {
      return Promise.reject(unavailable("overloaded"));
    }
    return new Promise((resolve, reject) => {
      this.waiting.push({
        start: () => {
          this.busy = true;
          resolve();
        },
        refuse: reject,
      });
    });
  }

  /** Settles once the worker has ended, so two reads never hold their memory together. */
  private run(
    task: ImportWorkerData,
    overLimit: (message: string) => Error,
  ): Promise<ImportWorkerReply> {
    if (this.closed) return Promise.reject(unavailable("closed"));
    return new Promise((resolve, reject) => {
      const worker = new Worker(this.options.workerUrl ?? importWorkerUrl(), {
        name: "import",
        workerData: task,
        resourceLimits: {
          maxOldGenerationSizeMb: this.options.memoryLimitMb ?? importMemoryLimitMb(task.limits),
        },
      });
      this.running = worker;
      let reply: ImportWorkerReply | undefined;
      let failure: unknown;
      const timer = setTimeout(() => {
        failure = overLimit("The file takes too long to read");
        void worker.terminate();
      }, this.options.timeLimitMs ?? importTimeLimitMs(task.limits));
      worker.on("message", (message: ImportWorkerReply) => {
        reply = message;
      });
      worker.on("messageerror", (error) => {
        failure ??= error;
      });
      worker.on("error", (error: Error & { code?: unknown }) => {
        failure ??=
          error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? overLimit("The file needs too much memory to be read")
            : error;
      });
      worker.on("exit", (exitCode) => {
        clearTimeout(timer);
        this.running = undefined;
        if (reply !== undefined) resolve(reply);
        else if (failure !== undefined) reject(failure);
        else if (this.closed) reject(unavailable("closed"));
        else reject(new Error(`import worker stopped with exit code ${exitCode}`));
      });
    });
  }
}
