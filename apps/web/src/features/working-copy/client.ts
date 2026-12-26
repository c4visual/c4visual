/**
 * The page side of the working-copy worker. `load(files, render)` replaces the working copy,
 * `update(change)` changes it; both return the version they were sent as, and listeners receive
 * the worker's answers. `apply(operations, change)` applies edit operations in the worker and
 * resolves with its answer. Without a `Worker` (jsdom tests, very old browsers) the same handler runs
 * on the main thread, loaded on demand.
 *
 * The client keeps its own copy of the working-copy files, so a crashed worker is replaced by a
 * new one that loads them again; nothing typed is lost. A worker that keeps crashing (more than
 * `MAX_RESTARTS` times within `RESTART_WINDOW_MS`, say its script cannot be fetched) is not
 * started again until the next `load`: every later change and apply is answered `error`
 * `failed`, so the page shows the check as unavailable instead of waiting for it.
 *
 * The worker's language server speaks JSON-RPC on the same channel: `languageServer(listener)`
 * hands the editor's language client a port to it (`jsonRpcPort`), a new one for every new worker.
 */
import type { DocumentList, EditOperation, FileSet } from "@c4visual/model";
import { conflictingPaths } from "./worker/changes";
import type { WorkingCopyHandler } from "./worker/handler";
import { jsonRpcPort } from "./worker/json-rpc-port";
import {
  isJsonRpcMessage,
  type RenderSettings,
  type WorkingCopyChange,
  type WorkingCopyRequest,
  type WorkingCopyResponse,
} from "./worker/protocol";

/** Creates the worker; `undefined` where Web Workers are not available. */
export type WorkerFactory = () => Worker | undefined;

/** How often a crashed worker is replaced within `RESTART_WINDOW_MS` before the client gives up. */
export const MAX_RESTARTS = 3;
/** The window, in ms, in which `MAX_RESTARTS` crashes are counted. */
export const RESTART_WINDOW_MS = 60_000;

const FAILED = "working-copy worker failed";
const UNAVAILABLE = "working-copy worker unavailable";

function defaultWorker(): Worker | undefined {
  if (typeof Worker === "undefined") return undefined;
  return new Worker(new URL("./worker/working-copy.worker.ts", import.meta.url), {
    type: "module",
    name: "c4v-working-copy",
  });
}

export type WorkingCopyListener = (response: WorkingCopyResponse) => void;

/**
 * The answer to an `apply`: the worker's (`applied`, `refused` or `error`), or `dropped` when a
 * `load` replaced the working copy (or a crashed worker was replaced) before it was answered.
 */
export type WorkingCopyApplyAnswer =
  | Extract<WorkingCopyResponse, { type: "applied" | "refused" | "error" }>
  | { readonly type: "dropped"; readonly version: number };

/**
 * Receives the JSON-RPC port of the worker's language server (for `BrowserMessageReader` and
 * `BrowserMessageWriter`), or `undefined` when that worker stopped.
 */
export type LanguageServerListener = (port: MessagePort | undefined) => void;

export interface WorkingCopyClient {
  /**
   * Replaces the working copy and compiles it, with the workspace's documents (their paths and content
   * ids, `documentList`) if it has any; returns the version of the load.
   */
  load(files: FileSet, render: RenderSettings, documents?: DocumentList): number;
  /** Changes the working copy (debounced in the worker); returns the version of the change. */
  update(change: WorkingCopyChange): number;
  /**
   * Applies edit operations in the worker (`apply`), after everything sent before; `change` is
   * written first, in the same step. Before the first `load` it waits for it (settings from
   * `setRender` alone do not start the working copy). Listeners also receive the answer.
   */
  apply(
    operations: readonly EditOperation[],
    change?: WorkingCopyChange,
  ): Promise<WorkingCopyApplyAnswer>;
  /** New locale or audience: the last result comes again with re-rendered messages. */
  setRender(render: RenderSettings): void;
  /**
   * The working-copy files as of the last version sent (load plus accepted changes and applied
   * batches; a late `applied` answer never overwrites a path a newer change wrote).
   */
  files(): FileSet;
  /** The documents as of the last version sent; `undefined` when none were ever given. */
  documents(): DocumentList | undefined;
  /**
   * Answers from now on, oldest first. Answers to versions before the last `load` are dropped:
   * they belong to the working copy the load replaced.
   */
  subscribe(listener: WorkingCopyListener): () => void;
  /**
   * The language server of the running worker: `listener` gets its port now (while a worker runs)
   * and again for every new worker (a crash, a `load` after `terminate`), and `undefined` when the
   * worker stops. Without `Worker` there is no language server and no call.
   */
  languageServer(listener: LanguageServerListener): () => void;
  /** Stops the worker; a later `load` starts a new one. */
  terminate(): void;
}

/** Where the client sends its messages: a Worker, or the handler on the main thread. */
interface Channel {
  send(message: WorkingCopyRequest): void;
  close(): void;
  /** The language server's JSON-RPC port (a worker only). */
  readonly port?: MessagePort;
}

function workerChannel(worker: Worker, receive: WorkingCopyListener, crashed: () => void): Channel {
  const rpc = jsonRpcPort(worker);
  worker.addEventListener("message", (event: MessageEvent<WorkingCopyResponse>) => {
    // The worker's language server answers its client over the same channel (JSON-RPC).
    if (isJsonRpcMessage(event.data)) rpc.receive(event);
    else receive(event.data);
  });
  worker.addEventListener("error", (event) => {
    event.preventDefault();
    crashed();
  });
  return {
    send: (message) => worker.postMessage(message),
    close: () => worker.terminate(),
    port: rpc.port,
  };
}

/** The fallback without a Worker: the same handler, imported on demand, messages in order. */
function inProcessChannel(receive: WorkingCopyListener): Channel {
  let closed = false;
  const handler: Promise<WorkingCopyHandler> = import("./worker/handler").then(
    ({ createWorkingCopyHandler }) =>
      createWorkingCopyHandler((response) => {
        if (!closed) receive(response);
      }),
  );
  return {
    send(message) {
      void handler.then((target) => {
        if (!closed) target.handle(message);
      });
    },
    close() {
      closed = true;
      void handler.then((target) => target.dispose());
    },
  };
}

export function createWorkingCopyClient(
  factory: WorkerFactory = defaultWorker,
  options: { readonly now?: () => number } = {},
): WorkingCopyClient {
  const now = options.now ?? Date.now;
  const listeners = new Set<WorkingCopyListener>();
  const servers = new Set<LanguageServerListener>();
  let channel: Channel | undefined;
  let files = new Map<string, string>();
  let documents: DocumentList | undefined;
  let render: RenderSettings | undefined;
  let version = 0;
  /** The version of the last load: older answers are dropped. */
  let loaded = 0;
  /** A `load` came: the working copy exists, applies and restarts may go to a worker. */
  let started = false;
  /** The version of the last `update` that wrote each path since the last load. */
  let written = new Map<string, number>();
  /** When the workers since the last load crashed (within `RESTART_WINDOW_MS`). */
  let crashes: number[] = [];
  /** The worker crashed too often: no new one until the next load. */
  let stopped = false;
  /** Applies sent and not answered yet, by version. */
  const applying = new Map<number, (answer: WorkingCopyApplyAnswer) => void>();
  /** Applies asked for before the first load: sent right after it. */
  const waiting: {
    readonly operations: readonly EditOperation[];
    readonly change: WorkingCopyChange | undefined;
    readonly resolve: (answer: WorkingCopyApplyAnswer) => void;
  }[] = [];

  /** Answers every apply not answered yet with `dropped`. */
  function drop(): void {
    for (const [sent, resolve] of [...applying]) resolve({ type: "dropped", version: sent });
    applying.clear();
  }

  /** A change sent after the apply of `answered` wrote `path`: its text stays. */
  function newer(path: string, answered: number): boolean {
    return (written.get(path) ?? 0) > answered;
  }

  function receive(response: WorkingCopyResponse): void {
    if (response.version < loaded) return;
    if (response.type === "applied") {
      for (const path of response.deleted) {
        if (!newer(path, response.version)) files.delete(path);
      }
      for (const [path, content] of response.files) {
        if (!newer(path, response.version)) files.set(path, content);
      }
    }
    for (const listener of [...listeners]) listener(response);
    if (response.type === "applied" || response.type === "refused" || response.type === "error") {
      const resolve = applying.get(response.version);
      applying.delete(response.version);
      resolve?.(response);
    }
  }

  function sendApply(
    operations: readonly EditOperation[],
    change: WorkingCopyChange | undefined,
    resolve: (answer: WorkingCopyApplyAnswer) => void,
  ): void {
    version += 1;
    applying.set(version, resolve);
    send({
      type: "apply",
      version,
      operations,
      ...(change === undefined ? {} : { change }),
    });
  }

  function open(): Channel {
    if (channel !== undefined) return channel;
    const worker = factory();
    const opened =
      worker === undefined
        ? inProcessChannel(receive)
        : workerChannel(worker, receive, () => {
            if (channel !== opened) return;
            close();
            crashed();
          });
    channel = opened;
    if (opened.port !== undefined) announce(opened.port);
    return opened;
  }

  /**
   * A crashed worker: report it and start a new one on the files as typed, unless it crashed
   * more than `MAX_RESTARTS` times within `RESTART_WINDOW_MS`; then stay without one until the
   * next load.
   */
  function crashed(): void {
    const at = now();
    crashes = [...crashes.filter((time) => at - time < RESTART_WINDOW_MS), at];
    receive({ type: "error", version, code: "failed", message: FAILED });
    if (!started || render === undefined) return;
    if (crashes.length > MAX_RESTARTS) {
      stopped = true;
      for (const [sent, resolve] of [...applying]) resolve(failure(sent));
      applying.clear();
      return;
    }
    send({ type: "load", ...nextLoad(render) });
  }

  function failure(answered: number): Extract<WorkingCopyResponse, { type: "error" }> {
    return { type: "error", version: answered, code: "failed", message: UNAVAILABLE };
  }

  /** Without a worker (`stopped`): the next version, answered `error` `failed` at once. */
  function refuse(): Extract<WorkingCopyResponse, { type: "error" }> {
    version += 1;
    const answer = failure(version);
    receive(answer);
    return answer;
  }

  function announce(port: MessagePort | undefined): void {
    for (const listener of [...servers]) listener(port);
  }

  function close(): void {
    const closing = channel;
    channel?.close();
    channel = undefined;
    if (closing?.port !== undefined) announce(undefined);
  }

  function send(message: WorkingCopyRequest): void {
    open().send(message);
  }

  /** Sends an accepted or refused change; returns its version. */
  function sendUpdate(change: WorkingCopyChange, accepted: boolean): number {
    if (stopped) return refuse().version;
    if (channel === undefined && started && render !== undefined && accepted) {
      // No worker since `terminate`: a new one loads the files, this change included.
      const message = nextLoad(render);
      send({ type: "load", ...message });
      return message.version;
    }
    version += 1;
    send({ type: "update", version, change });
    return version;
  }

  function nextLoad(settings: RenderSettings): {
    version: number;
    files: FileSet;
    documents?: DocumentList;
    render: RenderSettings;
  } {
    version += 1;
    loaded = version;
    // Applies not answered yet belonged to the working copy this load replaces.
    drop();
    return {
      version,
      files: new Map(files),
      ...(documents === undefined ? {} : { documents }),
      render: settings,
    };
  }

  return {
    load(next, settings, listed) {
      files = new Map(next);
      documents = listed;
      written = new Map();
      render = settings;
      started = true;
      // A new working copy: a worker that kept crashing gets another chance.
      stopped = false;
      crashes = [];
      const message = nextLoad(settings);
      send({ type: "load", ...message });
      for (const { operations, change, resolve } of waiting.splice(0)) {
        sendApply(operations, change, resolve);
      }
      return message.version;
    },
    update(change) {
      // The worker refuses a conflicting change and answers with an error; so does the copy here.
      const accepted = conflictingPaths(change).length === 0;
      if (accepted) {
        for (const path of change.delete ?? []) files.delete(path);
        for (const [path, content] of change.upsert ?? []) files.set(path, content);
        documents = change.documents ?? documents;
      }
      const sent = sendUpdate(change, accepted);
      if (accepted) {
        for (const path of change.delete ?? []) written.set(path, sent);
        for (const [path] of change.upsert ?? []) written.set(path, sent);
      }
      return sent;
    },
    apply(operations, change) {
      return new Promise((resolve) => {
        if (!started || render === undefined) {
          waiting.push({ operations, change, resolve });
          return;
        }
        if (stopped) {
          resolve(refuse());
          return;
        }
        if (channel === undefined) {
          // No worker since `terminate`: a new one loads the files first.
          send({ type: "load", ...nextLoad(render) });
        }
        sendApply(operations, change, resolve);
      });
    },
    setRender(settings) {
      render = settings;
      channel?.send({ type: "locale", render: settings });
    },
    files: () => new Map(files),
    documents: () => documents,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    languageServer(listener) {
      servers.add(listener);
      if (channel?.port !== undefined) listener(channel.port);
      return () => {
        servers.delete(listener);
      };
    },
    terminate() {
      close();
      drop();
      for (const { resolve } of waiting.splice(0)) resolve({ type: "dropped", version });
    },
  };
}
