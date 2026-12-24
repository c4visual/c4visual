import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import {
  ImportError,
  type ImportFile,
  type ImportReadLimits,
  type ImportWorkbook,
  invalidImport,
} from "@c4visual/import";
import { ApiProblem } from "../errors.ts";

// Reads imported spreadsheets (ADR-0032 update 2026-12-24): each file in a worker thread of its own
// (src/write/import-worker.ts), one at a time, with a time and a memory limit. The worker ends
// with the read. Not the compile pool: its queue serves saves and views.

/** Reads one file: `readImportFile`'s workbook, or its `ImportError`. */
export type ReadImportFunction = (
  file: ImportFile,
  limits: ImportReadLimits,
) => Promise<ImportWorkbook>;

/** What the worker starts with (`workerData`). */
export interface ImportWorkerData {
  readonly file: ImportFile;
  readonly limits: ImportReadLimits;
}

/** The worker's one message. An `ImportError` crosses as data: a clone keeps no class. */
export type ImportWorkerReply =
  | { readonly workbook: ImportWorkbook }
  | { readonly refused: Pick<ImportError, "code" | "message" | "details"> };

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
export function importMemoryLimitMb(limits: ImportReadLimits): number {
  return Math.max(512, Math.ceil(limits.maxBytes / MIB) * 16);
}

/** The time of a read in ms, the worker's start included: 30 s, more with a larger limit. */
export function importTimeLimitMs(limits: ImportReadLimits): number {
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
  return new ApiProblem("service_unavailable", "The spreadsheet reader is unavailable", {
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
    await this.turn();
    try {
      return await this.run(file, limits);
    } finally {
      this.busy = false;
      this.waiting.shift()?.start();
    }
  };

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
  private run(file: ImportFile, limits: ImportReadLimits): Promise<ImportWorkbook> {
    if (this.closed) return Promise.reject(unavailable("closed"));
    return new Promise((resolve, reject) => {
      const worker = new Worker(this.options.workerUrl ?? importWorkerUrl(), {
        name: "import",
        workerData: { file, limits } satisfies ImportWorkerData,
        resourceLimits: {
          maxOldGenerationSizeMb: this.options.memoryLimitMb ?? importMemoryLimitMb(limits),
        },
      });
      this.running = worker;
      let reply: ImportWorkerReply | undefined;
      let failure: unknown;
      const timer = setTimeout(() => {
        failure = invalidImport("unsupported_format", "The file takes too long to read");
        void worker.terminate();
      }, this.options.timeLimitMs ?? importTimeLimitMs(limits));
      worker.on("message", (message: ImportWorkerReply) => {
        reply = message;
      });
      worker.on("messageerror", (error) => {
        failure ??= error;
      });
      worker.on("error", (error: Error & { code?: unknown }) => {
        failure ??=
          error.code === "ERR_WORKER_OUT_OF_MEMORY"
            ? invalidImport("unsupported_format", "The file needs too much memory to be read")
            : error;
      });
      worker.on("exit", (exitCode) => {
        clearTimeout(timer);
        this.running = undefined;
        if (reply !== undefined && "workbook" in reply) resolve(reply.workbook);
        else if (reply !== undefined) {
          const { code, message, details } = reply.refused;
          reject(new ImportError(code, message, details));
        } else if (failure !== undefined) reject(failure);
        else if (this.closed) reject(unavailable("closed"));
        else reject(new Error(`import worker stopped with exit code ${exitCode}`));
      });
    });
  }
}
