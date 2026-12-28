import type { Block } from "@c4visual/markdown";
import type { SettledText } from "./write-markdown";

/**
 * How long a text may take. A long instruction of an ordinary kind needs well under a second; some texts are written
 * so that every parser of Markdown needs minutes for them.
 */
export const PARSE_LIMIT_MS = 5000;

/** How long the worker's file may take to arrive, on a poor connection in the hall. */
export const LOAD_LIMIT_MS = 60_000;

/** The worker's file did not arrive: a poor connection, or a page that was open while the app was upgraded. It says nothing about the text. */
export class WorkerNotLoaded extends Error {
  constructor() {
    super("The worker for the text did not load");
    this.name = "WorkerNotLoaded";
  }
}

/** What the worker is asked: a text; with `pageLinks` one of a knowledge source, whose pages link to each other. */
export type AskedText = string | { readonly text: string; readonly pageLinks: true };

/**
 * The tree of a text, read in a worker of its own so that no text holds up the page; `null` when it takes longer than
 * {@link PARSE_LIMIT_MS}, is more than a page can draw, or cannot be read. Tests without `Worker` use the same
 * parser.
 *
 * @throws WorkerNotLoaded
 */
export async function parseInWorker(
  text: string,
  signal: AbortSignal,
  pageLinks = false,
): Promise<Block[] | null> {
  if (typeof Worker === "undefined")
    return import("@c4visual/markdown/parse").then(({ readMarkdown }) =>
      readMarkdown(text, { pageLinks }),
    );
  const answer = await askWorker<{ readonly tree: Block[] | null }>(
    new Worker(new URL("./markdown.worker.ts", import.meta.url), { type: "module" }),
    pageLinks ? { text, pageLinks } : text,
    signal,
  );
  return answer?.tree ?? null;
}

/**
 * The tree of a text and the text as the app writes it (`write-markdown.ts`), under the same limits. `null` also for a
 * text that would not say the same afterwards: such a one is edited as Markdown only, and saved as it is.
 *
 * @throws WorkerNotLoaded
 */
export function settleInWorker(text: string, signal: AbortSignal): Promise<SettledText | null> {
  if (typeof Worker === "undefined")
    return import("./write-markdown").then(({ settledText }) => settledText(text));
  return askWorker<SettledText>(
    new Worker(new URL("./settle.worker.ts", import.meta.url), { type: "module" }),
    text,
    signal,
  );
}

/** Sends `asked` to a worker that is `ready` and ends it with its answer; `null` when that takes too long or the text breaks it. */
function askWorker<T>(worker: Worker, asked: AskedText, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve, reject) => {
    let loaded = false;
    const end = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.terminate();
    };
    const finish = (answer: T | null) => {
      end();
      resolve(answer);
    };
    const abort = () => finish(null);
    const fail = () => {
      if (loaded) return finish(null);
      end();
      reject(new WorkerNotLoaded());
    };
    let timer = setTimeout(fail, LOAD_LIMIT_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.addEventListener("message", ({ data }: MessageEvent<"ready" | T | null>) => {
      if (data !== "ready") return finish(data);
      loaded = true;
      clearTimeout(timer);
      timer = setTimeout(fail, PARSE_LIMIT_MS);
      worker.postMessage(asked);
    });
    worker.addEventListener("error", fail);
    worker.addEventListener("messageerror", fail);
    if (signal.aborted) abort();
  });
}
