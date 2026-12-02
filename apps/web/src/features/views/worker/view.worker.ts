/// <reference lib="webworker" />
/**
 * The view worker (a Vite module worker): view derivation and ELK layout off the main thread.
 *
 * Listens with `addEventListener`, never `self.onmessage`: elkjs' bundled build, which
 * `layoutView` loads on first use, detects the worker scope and assigns `self.onmessage` for its
 * own protocol (messages with a `cmd`, which ours never have), and that would replace ours.
 */
import { createViewWorkerHandler } from "./handler";
import type { ViewWorkerRequest } from "./protocol";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const handle = createViewWorkerHandler((response) => scope.postMessage(response));

scope.addEventListener("message", (event: MessageEvent<ViewWorkerRequest>) => {
  void handle(event.data);
});
