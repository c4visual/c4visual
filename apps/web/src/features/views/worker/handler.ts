/**
 * The view worker's message handling, without the Worker global, so tests drive it directly.
 * `view.worker.ts` wires it to `self`.
 */
import { ViewRequestError } from "@c4visual/views";
import { type DeriveInput, deriveAndLayout } from "./derive";
import {
  type ViewWorkerError,
  type ViewWorkerRequest,
  type ViewWorkerResponse,
  WORKER_COMMITS,
} from "./protocol";

/** Handles one message; answers through `post`. Derivations run one after another, in order. */
export function createViewWorkerHandler(
  post: (response: ViewWorkerResponse) => void,
): (message: ViewWorkerRequest) => Promise<void> {
  const loaded = new Map<string, DeriveInput>();
  let queue: Promise<void> = Promise.resolve();

  return (message) => {
    if (message.type === "load") {
      loaded.delete(message.commit);
      loaded.set(message.commit, message.input);
      for (const commit of loaded.keys()) {
        if (loaded.size <= WORKER_COMMITS) break;
        loaded.delete(commit);
      }
      return queue;
    }
    const input = loaded.get(message.commit);
    queue = queue.then(async () => {
      if (input === undefined) {
        post({ type: "error", id: message.id, error: notLoaded(message.commit) });
        return;
      }
      try {
        const { changes, locale, deriveOnly, width, height } = message;
        const graph = await deriveAndLayout(input, message.request, {
          ...(changes === undefined ? {} : { changes }),
          ...(locale === undefined ? {} : { locale }),
          ...(deriveOnly === true ? { deriveOnly } : {}),
          ...(width === undefined ? {} : { width }),
          ...(height === undefined ? {} : { height }),
        });
        post({ type: "graph", id: message.id, graph });
      } catch (error) {
        post({ type: "error", id: message.id, error: workerError(error) });
      }
    });
    return queue;
  };
}

function notLoaded(commit: string): ViewWorkerError {
  return { code: "notLoaded", message: `commit ${commit} was not loaded` };
}

/** A thrown value as protocol data: `ViewRequestError`s keep their code and focus. */
export function workerError(error: unknown): ViewWorkerError {
  if (error instanceof ViewRequestError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.focus === undefined ? {} : { focus: error.focus }),
    };
  }
  return { code: "failed", message: error instanceof Error ? error.message : String(error) };
}
