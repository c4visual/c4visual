import type { Block } from "./markdown-tree";

/**
 * How long a text may take. A long instruction of an ordinary kind needs well under a second; some texts are written
 * so that every parser of Markdown needs minutes for them.
 */
export const PARSE_LIMIT_MS = 5000;

/**
 * The tree of a text, read in a worker of its own so that no text holds up the page; `null` when it takes longer than
 * {@link PARSE_LIMIT_MS} or cannot be read. Tests without `Worker` use the same parser.
 */
export function parseInWorker(text: string, signal: AbortSignal): Promise<Block[] | null> {
  if (typeof Worker === "undefined")
    return import("./markdown-tree").then(({ parseMarkdown }) => parseMarkdown(text));
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./markdown.worker.ts", import.meta.url), { type: "module" });
    const finish = (tree: Block[] | null) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      worker.terminate();
      resolve(tree);
    };
    const abort = () => finish(null);
    const timer = setTimeout(abort, PARSE_LIMIT_MS);
    signal.addEventListener("abort", abort, { once: true });
    worker.addEventListener("message", (event: MessageEvent<Block[]>) => finish(event.data));
    worker.addEventListener("error", abort);
    worker.addEventListener("messageerror", abort);
    if (signal.aborted) abort();
    else worker.postMessage(text);
  });
}
