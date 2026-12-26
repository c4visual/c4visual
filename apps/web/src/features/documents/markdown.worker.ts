/// <reference lib="webworker" />
import { parseMarkdown } from "./markdown-tree";

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.addEventListener("message", (event: MessageEvent<string>) => {
  scope.postMessage(parseMarkdown(event.data));
});
