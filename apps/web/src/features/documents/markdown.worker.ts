/// <reference lib="webworker" />
import { readMarkdown } from "./markdown-tree";

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.addEventListener("message", (event: MessageEvent<string>) => {
  scope.postMessage({ tree: readMarkdown(event.data) });
});
// Loaded: from now on the text's time counts, not the network's.
scope.postMessage("ready");
