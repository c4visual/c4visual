/**
 * The page side of the working-copy worker. `load(files, render)` replaces the working copy,
 * `update(change)` changes it; both return the version they were sent as, and listeners receive
 * the worker's answers. `apply(operations, change)` applies edit operations in the worker and
 * resolves with its answer. Without a `Worker` (jsdom tests, very old browsers) the same handler runs
 * on the main thread, loaded on demand.
 *
 * The client keeps its own copy of the working-copy files, so a crashed worker is replaced by a
 * new one that loads them again; nothing typed is lost.
 *
 * The worker's language server speaks JSON-RPC on the same channel: `languageServer(listener)`
 * hands the editor's language client a port to it (`jsonRpcPort`), a new one for every new worker.
 */
import type { EditOperation, FileSet } from "@c4visual/model";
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
  /** Replaces the working copy and compiles it; returns the version of the load. */
  load(files: FileSet, render: RenderSettings): number;
  /** Changes the working copy (debounced in the worker); returns the version of the change. */
  update(change: WorkingCopyChange): number;
  /**
   * Applies edit operations in the worker (`apply`), after everything sent before; `change` is
   * written first, in the same step. Before the first `load` it waits for it. Listeners also
   * receive the answer.
   */
  apply(
    operations: readonly EditOperation[],
    change?: WorkingCopyChange,
  ): Promise<WorkingCopyApplyAnswer>;
  /** New locale or audience: the last result comes again with re-rendered messages. */
  setRender(render: RenderSettings): void;
  /** The working-copy files as of the last version sent (load plus accepted changes). */
  files(): FileSet;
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

export function createWorkingCopyClient(factory: WorkerFactory = defaultWorker): WorkingCopyClient {
  const listeners = new Set<WorkingCopyListener>();
  const servers = new Set<LanguageServerListener>();
  let channel: Channel | undefined;
  let files = new Map<string, string>();
  let render: RenderSettings | undefined;
  let version = 0;
  /** The version of the last load: older answers are dropped. */
  let loaded = 0;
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

  function receive(response: WorkingCopyResponse): void {
    if (response.version < loaded) return;
    if (response.type === "applied") {
      for (const path of response.deleted) files.delete(path);
      for (const [path, content] of response.files) files.set(path, content);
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
            // A crashed worker: report it and start a new one on the files as typed.
            close();
            receive({
              type: "error",
              version,
              code: "failed",
              message: "working-copy worker failed",
            });
            if (render !== undefined) send({ type: "load", ...nextLoad(render) });
          });
    channel = opened;
    if (opened.port !== undefined) announce(opened.port);
    return opened;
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

  function nextLoad(settings: RenderSettings): {
    version: number;
    files: FileSet;
    render: RenderSettings;
  } {
    version += 1;
    loaded = version;
    // Applies not answered yet belonged to the working copy this load replaces.
    drop();
    return { version, files: new Map(files), render: settings };
  }

  return {
    load(next, settings) {
      files = new Map(next);
      render = settings;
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
      }
      if (channel === undefined && render !== undefined && accepted) {
        // No worker since `terminate`: a new one loads the files, this change included.
        const message = nextLoad(render);
        send({ type: "load", ...message });
        return message.version;
      }
      version += 1;
      send({ type: "update", version, change });
      return version;
    },
    apply(operations, change) {
      return new Promise((resolve) => {
        if (render === undefined) {
          waiting.push({ operations, change, resolve });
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
