/// <reference lib="webworker" />
import { settledText } from "./write-markdown";

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.addEventListener("message", (event: MessageEvent<string>) => {
  scope.postMessage(settledText(event.data));
});
// Loaded: from now on the text's time counts, not the network's.
scope.postMessage("ready");
