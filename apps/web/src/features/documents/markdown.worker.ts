/// <reference lib="webworker" />
import { readMarkdown } from "@c4visual/markdown/parse";
import type { AskedText } from "./parse-markdown";

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.addEventListener("message", ({ data }: MessageEvent<AskedText>) => {
  scope.postMessage({
    tree: typeof data === "string" ? readMarkdown(data) : readMarkdown(data.text, data),
  });
});
// Loaded: from now on the text's time counts, not the network's.
scope.postMessage("ready");
