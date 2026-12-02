/**
 * The page side of the view worker. `derive(compiled, request)` sends the commit's data once,
 * then requests, and resolves with the laid-out graph. Without a `Worker` (jsdom tests, very old
 * browsers) it derives on the main thread with the same pure function.
 *
 * The worker computes one view at a time, and the client hands it one request at a time:
 * the others wait here, in order. So a request nobody waits for any more (its `AbortSignal`
 * fired: the page left, the filters changed) is dropped before the worker sees it, and when it is
 * the one being computed, the worker is stopped and a new one takes the next request. A large
 * landscape that takes seconds no longer holds back the view asked for after it.
 */
import type { ViewGraph, ViewRequest } from "@c4visual/views";
import type { DeriveInput, DeriveOptions } from "./derive";
import {
  type ViewWorkerError,
  type ViewWorkerErrorCode,
  type ViewWorkerRequest,
  type ViewWorkerResponse,
  WORKER_COMMITS,
} from "./protocol";

/** A failed derivation, with the protocol's error code (`focusNotFound`, `failed`, …). */
export class ViewDeriveError extends Error {
  override readonly name = "ViewDeriveError";
  readonly code: ViewWorkerErrorCode;
  readonly focus: string | undefined;

  constructor(error: ViewWorkerError) {
    super(error.message);
    this.code = error.code;
    this.focus = error.focus;
  }
}

/** The data of one compiled commit, as the page holds it. */
export interface DeriveSource extends DeriveInput {
  readonly commit: string;
}

export interface ViewWorkerClient {
  /**
   * With `changes`, the change overlay (landscape, process journey, Stammdaten map;
   * `ViewChanges`: a diff, its base model and the base's step order); with `locale`, generated
   * labels sized by their text in that language; with `deriveOnly`, the graph without its
   * layout. With `signal`, the request can be given up: when it fires, the promise
   * rejects with the signal's reason, a waiting request is dropped and a running one stops the
   * worker (the next request starts a new one).
   */
  derive(
    source: DeriveSource,
    request: ViewRequest,
    options?: DeriveOptions,
    signal?: AbortSignal,
  ): Promise<ViewGraph>;
  /** Stops the worker; later calls start a new one. */
  terminate(): void;
}

/** Creates the worker; `undefined` where Web Workers are not available. */
export type WorkerFactory = () => Worker | undefined;

function defaultWorker(): Worker | undefined {
  if (typeof Worker === "undefined") return undefined;
  return new Worker(new URL("./view.worker.ts", import.meta.url), {
    type: "module",
    name: "c4v-views",
  });
}

/** A request: waiting for the worker, or the one it computes. */
interface Job {
  readonly id: number;
  readonly source: DeriveSource;
  readonly request: ViewRequest;
  readonly options: DeriveOptions;
  readonly resolve: (graph: ViewGraph) => void;
  readonly reject: (error: unknown) => void;
  /** Stops listening to the request's signal. */
  readonly forget: () => void;
}

export function createViewWorkerClient(factory: WorkerFactory = defaultWorker): ViewWorkerClient {
  let worker: Worker | undefined;
  let started = false;
  // The commits the worker holds, oldest first: the same eviction as the worker's (messages
  // arrive in order), so a `derive` never names a commit the worker dropped.
  const loaded = new Set<string>();
  /** The request the worker computes, and those after it, in the order they were asked. */
  let running: Job | undefined;
  const waiting: Job[] = [];
  let nextId = 1;

  function settle(job: Job): void {
    job.forget();
    if (running === job) running = undefined;
    const at = waiting.indexOf(job);
    if (at >= 0) waiting.splice(at, 1);
  }

  function start(): Worker | undefined {
    if (started) return worker;
    started = true;
    const created = factory();
    worker = created;
    created?.addEventListener("message", (event: MessageEvent<ViewWorkerResponse>) => {
      const answer = event.data;
      const job = running;
      // An answer of a worker stopped since, or to a request given up: nobody waits for it.
      if (created !== worker || job === undefined || job.id !== answer.id) return;
      settle(job);
      if (answer.type === "graph") job.resolve(answer.graph);
      else job.reject(new ViewDeriveError(answer.error));
      next();
    });
    created?.addEventListener("error", (event) => {
      // A crashed worker: fail what it was doing; the next request starts a fresh one.
      event.preventDefault();
      if (created !== worker) return;
      const job = running;
      reset();
      if (job !== undefined) {
        settle(job);
        const message = event.message || "view worker failed";
        job.reject(new ViewDeriveError({ code: "failed", message }));
      }
      next();
    });
    return worker;
  }

  function reset(): void {
    worker?.terminate();
    worker = undefined;
    started = false;
    loaded.clear();
  }

  function post(target: Worker, message: ViewWorkerRequest): void {
    target.postMessage(message);
  }

  /** Hands the worker the first waiting request, once it computes none. */
  function next(): void {
    if (running !== undefined) return;
    const job = waiting.shift();
    if (job === undefined) return;
    const target = start();
    if (target === undefined) {
      // No Worker after all (the factory stopped giving one): derive here.
      job.forget();
      deriveHere(job.source, job.request, job.options).then(job.resolve, job.reject);
      next();
      return;
    }
    running = job;
    const { commit, model, diagnostics, stepSequences } = job.source;
    if (!loaded.has(commit)) {
      post(target, { type: "load", commit, input: { model, diagnostics, stepSequences } });
      loaded.add(commit);
      for (const old of loaded) {
        if (loaded.size <= WORKER_COMMITS) break;
        loaded.delete(old);
      }
    }
    const { options } = job;
    post(target, {
      type: "derive",
      id: job.id,
      commit,
      request: job.request,
      ...(options.changes === undefined ? {} : { changes: options.changes }),
      ...(options.locale === undefined ? {} : { locale: options.locale }),
      ...(options.deriveOnly === true ? { deriveOnly: true } : {}),
      ...(options.width === undefined ? {} : { width: options.width }),
      ...(options.height === undefined ? {} : { height: options.height }),
    });
  }

  /** A request nobody waits for any more: dropped, or, when it is being computed, stopped. */
  function giveUp(job: Job, reason: unknown): void {
    const computing = running === job;
    settle(job);
    job.reject(reason);
    if (!computing) return;
    reset();
    next();
  }

  return {
    async derive(source, request, options = {}, signal) {
      signal?.throwIfAborted();
      if (start() === undefined) return deriveHere(source, request, options);
      return new Promise<ViewGraph>((resolve, reject) => {
        const onAbort = () => giveUp(job, signal?.reason);
        const job: Job = {
          id: nextId++,
          source,
          request,
          options,
          resolve,
          reject,
          forget: () => signal?.removeEventListener("abort", onAbort),
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        waiting.push(job);
        next();
      });
    },
    terminate() {
      const jobs = [...(running === undefined ? [] : [running]), ...waiting];
      reset();
      for (const job of jobs) {
        settle(job);
        job.reject(new ViewDeriveError({ code: "failed", message: "view worker stopped" }));
      }
    },
  };
}

/** The fallback without a Worker: the same pure function, loaded on demand. */
async function deriveHere(
  source: DeriveSource,
  request: ViewRequest,
  options: DeriveOptions,
): Promise<ViewGraph> {
  const [{ deriveAndLayout }, { workerError }] = await Promise.all([
    import("./derive"),
    import("./handler"),
  ]);
  try {
    return await deriveAndLayout(source, request, options);
  } catch (error) {
    throw new ViewDeriveError(workerError(error));
  }
}

let shared: ViewWorkerClient | undefined;

/** The app's view worker, started on first use. */
export function viewWorker(): ViewWorkerClient {
  shared ??= createViewWorkerClient();
  return shared;
}
