import type { Block } from "./markdown-tree";
import type { SettledText } from "./write-markdown";

/**
 * How long a text may take. A long instruction of an ordinary kind needs well under a second; some texts are written
 * so that every parser of Markdown needs minutes for them.
 */
export const PARSE_LIMIT_MS = 5000;

/** How long the worker's file may take to arrive, on a poor connection in the hall. */
export const LOAD_LIMIT_MS = 60_000;

/**
 * The tree of a text, read in a worker of its own so that no text holds up the page; `null` when it takes longer than
 * {@link PARSE_LIMIT_MS}, is more than a page can draw, or cannot be read. Tests without `Worker` use the same
 * parser.
 */
export async function parseInWorker(text: string, signal: AbortSignal): Promise<Block[] | null> {
  if (typeof Worker === "undefined")
    return import("./markdown-tree").then(({ readMarkdown }) => readMarkdown(text));
  const answer = await askWorker<{ readonly tree: Block[] | null }>(
    new Worker(new URL("./markdown.worker.ts", import.meta.url), { type: "module" }),
    text,
    signal,
  );
  return answer?.tree ?? null;
}

/**
 * The tree of a text and the text as the app writes it (`write-markdown.ts`), under the same limits. `null` also for a
 * text that would not say the same afterwards: such a one is edited as Markdown only, and saved as it is.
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

/** Sends `text` to a worker that is `ready` and ends it with its answer; `null` when that takes too long. */
function askWorker<T>(worker: Worker, text: string, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    const finish = (answer: T | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.terminate();
      resolve(answer);
    };
    const abort = () => finish(null);
    let timer = setTimeout(abort, LOAD_LIMIT_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.addEventListener("message", ({ data }: MessageEvent<"ready" | T | null>) => {
      if (data !== "ready") return finish(data);
      clearTimeout(timer);
      timer = setTimeout(abort, PARSE_LIMIT_MS);
      worker.postMessage(text);
    });
    worker.addEventListener("error", abort);
    worker.addEventListener("messageerror", abort);
    if (signal.aborted) abort();
  });
}
