import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import type { CheckedPage, PageTexts } from "./check-page.ts";

// Checks pages from outside in one worker thread, which lives on between batches. A page that takes too long or too much memory ends the
// worker and nothing else; the next page gets a new one.

/** How long one page may take: a long one of an ordinary kind needs far less than a second. */
export const PAGE_LIMIT_MS = 5000;

/** The worker's bundle next to `server.mjs` (vite.config.ts `PAGE_WORKER_FILE`). */
export const PAGE_WORKER_BUNDLE = "page-worker.mjs";

function pageWorkerUrl(): URL {
  const bundled = new URL(`./${PAGE_WORKER_BUNDLE}`, import.meta.url);
  return existsSync(bundled) ? bundled : new URL("./page-worker-source.ts", import.meta.url);
}

export class PageChecker {
  private readonly limitMs: number;
  private readonly workerUrl: URL;
  private worker: Promise<Worker> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;

  constructor(options: { readonly limitMs?: number; readonly workerUrl?: URL } = {}) {
    this.limitMs = options.limitMs ?? PAGE_LIMIT_MS;
    this.workerUrl = options.workerUrl ?? pageWorkerUrl();
  }

  /**
   * The pages in their order, one at a time; `null` for one that took too long. Ends with the first page that has a problem, and with the
   * `slowest`-th that took too long: the answer is shorter then. Batches wait for each other.
   */
  check(
    pages: readonly PageTexts[],
    slowest = Number.POSITIVE_INFINITY,
  ): Promise<(CheckedPage | null)[]> {
    const run = this.queue.then(async () => {
      const found: (CheckedPage | null)[] = [];
      let slow = 0;
      for (const page of pages) {
        const checked = await this.one(page);
        found.push(checked);
        if (checked === null) slow++;
        if (slow >= slowest || checked?.problem !== undefined) break;
      }
      return found;
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async close(): Promise<void> {
    this.closed = true;
    const worker = await this.worker?.catch(() => undefined);
    await worker?.terminate();
  }

  private async one(page: PageTexts): Promise<CheckedPage | null> {
    if (this.closed) throw new Error("the page checker is closed");
    this.worker ??= this.start();
    const worker = await this.worker;
    return new Promise((resolve, reject) => {
      const end = () => {
        clearTimeout(timer);
        worker.off("message", answer);
        worker.off("error", fail);
        worker.off("exit", gone);
      };
      const answer = (checked: CheckedPage) => {
        end();
        resolve(checked);
      };
      const fail = (error: Error & { code?: unknown }) => {
        end();
        this.worker = undefined;
        if (error.code === "ERR_WORKER_OUT_OF_MEMORY") resolve(null);
        else reject(error);
      };
      const gone = () => {
        end();
        this.worker = undefined;
        reject(new Error("the page checker stopped"));
      };
      const timer = setTimeout(() => {
        end();
        this.worker = undefined;
        // Waited for, so that two never hold their memory together.
        void worker.terminate().then(() => resolve(null), reject);
      }, this.limitMs);
      worker.on("message", answer);
      worker.on("error", fail);
      worker.on("exit", gone);
      worker.postMessage(page);
    });
  }

  private start(): Promise<Worker> {
    const starting = new Promise<Worker>((resolve, reject) => {
      const worker = new Worker(this.workerUrl, {
        name: "knowledge-pages",
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      });
      // As long as it lives, also between two pages: an error nobody listens to would end the server, and one that is gone must not be asked.
      worker.on("error", reject);
      worker.on("exit", () => {
        if (this.worker === starting) this.worker = undefined;
        reject(new Error("the page checker stopped"));
      });
      worker.once("message", () => {
        // It waits for pages between batches and must not keep the process alive.
        worker.unref();
        resolve(worker);
      });
    });
    return starting;
  }
}
