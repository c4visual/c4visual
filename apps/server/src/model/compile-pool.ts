import { existsSync } from "node:fs";
import { availableParallelism } from "node:os";
import { parentPort, Worker } from "node:worker_threads";
import type { CompilePoolStats } from "@c4visual/api-contract";
import type {
  ApplyOptions,
  ApplyResult,
  CompileResult,
  PlannedDeclarations,
  ProcessDraftOptions,
  ProcessDraftResult,
} from "@c4visual/engine";
import type {
  DocumentList,
  EditOperation,
  InterviewOperation,
  OrgKey,
  ProcessDescription,
  ProcessKey,
} from "@c4visual/model";
import type { FileSet } from "@c4visual/workspace";
import type { TranslateDemoFunction } from "../demo/demo-exchange.ts";
import type { CompareDiagramPair, CompareDiagramsFunction } from "./compare-diagrams.ts";
import type { DiagramBranchesFunction, DiagramNodesFunction } from "./diagram-nodes.ts";
import type { ApplyOperationsFunction, CompileFunction } from "./model-service.ts";

// Both ends of the compile workers: `CompilePool` on the server's thread, `serveCompiles` in each
// worker (src/model/compile-worker.ts). A worker compiles `FileSet`s and plans edit operations
// (the engine's `applyOperations`). Only Node built-ins and type imports here, so a worker
// runs this file without the resolve hooks (the test workers in test/fixtures do).

/** The compile worker's bundle next to `server.mjs` (vite.config.ts `COMPILE_WORKER_FILE`). */
export const COMPILE_WORKER_BUNDLE = "compile-worker.mjs";

/** The default pool size never exceeds this: each worker keeps a compiler in memory. */
export const MAX_DEFAULT_COMPILE_WORKERS = 4;

/** One worker per CPU but one (the server's own thread), at least 1, at most 4. */
export function defaultCompileWorkers(cpus: number = availableParallelism()): number {
  return Math.min(MAX_DEFAULT_COMPILE_WORKERS, Math.max(1, cpus - 1));
}

/**
 * The compile worker: the bundle next to the running module (`dist/` of `pnpm build`, `/app` in
 * the Docker image), else the TypeScript sources through `compile-worker-source.ts`, which
 * registers the resolve hooks first (`pnpm dev`, `pnpm start`, tests).
 */
export function compileWorkerUrl(): URL {
  const bundled = new URL(`./${COMPILE_WORKER_BUNDLE}`, import.meta.url);
  return existsSync(bundled) ? bundled : new URL("./compile-worker-source.ts", import.meta.url);
}

/**
 * A thrown value as it crosses to the server's thread. Structured clone keeps neither the class of
 * an error nor its own properties (`code`), so they travel as data.
 */
interface ThrownError {
  readonly name: string;
  readonly message: string;
  readonly stack: string | undefined;
  /** Own enumerable properties with primitive values (`code`, `statusCode`). */
  readonly properties: Readonly<Record<string, string | number | boolean | null>>;
}

/**
 * What the pool posts to a worker: a `FileSet` to compile, or edit operations to plan on one.
 * Every part survives structured clone (`files` is a `Map`; `options.base` carries only the
 * diagnostics `applyOperations` reads).
 */
export type WorkerRequest =
  | { readonly kind: "compareDiagrams"; readonly pairs: readonly CompareDiagramPair[] }
  | { readonly kind: "diagramNodes"; readonly xml: string }
  | { readonly kind: "diagramBranches"; readonly xml: string }
  | {
      readonly kind: "translateDemo";
      readonly steps: Parameters<TranslateDemoFunction>[0];
      readonly translation: Parameters<TranslateDemoFunction>[1];
    }
  | { readonly kind: "compile"; readonly files: FileSet; readonly documents?: DocumentList }
  | {
      readonly kind: "apply";
      readonly files: FileSet;
      readonly operations: readonly EditOperation[];
      readonly options: ApplyOptions;
    }
  | {
      readonly kind: "interviewApply";
      readonly files: FileSet;
      readonly operations: readonly InterviewOperation[];
      readonly options: ApplyOptions;
    }
  | {
      readonly kind: "interviewDeclarations";
      readonly files: FileSet;
      readonly operations: readonly InterviewOperation[];
      readonly options: Pick<ApplyOptions, "interview">;
    }
  | {
      readonly kind: "interviewReplay";
      readonly files: FileSet;
      readonly operations: readonly InterviewOperation[];
      readonly options: ApplyOptions;
    }
  | {
      readonly kind: "processDraft";
      readonly files: FileSet;
      readonly description: ProcessDescription;
      readonly options: ProcessDraftOptions;
    }
  | {
      readonly kind: "processDiagram";
      readonly files: FileSet;
      readonly process: ProcessKey;
      readonly options: ProcessDraftOptions;
    };

export type InterviewApplyOperationsFunction = (
  files: FileSet,
  operations: readonly InterviewOperation[],
  options?: ApplyOptions,
) => Promise<ApplyResult>;
/** One bounded task: compile the pinned base, then apply all trusted intent against it. */
export interface InterviewReplayResult {
  readonly base: CompileResult;
  readonly applied: ApplyResult;
}
export interface InterviewWorkerFunctions {
  readonly apply: InterviewApplyOperationsFunction;
  /** The engine's `plannedDeclarations`: the keys each operation of a batch adds. */
  readonly declarations?: (
    files: FileSet,
    operations: readonly InterviewOperation[],
    options: Pick<ApplyOptions, "interview">,
  ) => Promise<PlannedDeclarations>;
  readonly processDraft?: (
    files: FileSet,
    description: ProcessDescription,
    options: ProcessDraftOptions,
  ) => Promise<ProcessDraftResult>;
  readonly processDiagram?: (
    files: FileSet,
    process: ProcessKey,
    options: ProcessDraftOptions,
  ) => Promise<ProcessDraftResult>;
}

/** A worker's answer to one request: a `CompileResult` or an `ApplyResult`, or what it threw. */
type WorkerReply = { readonly result: unknown } | { readonly error: ThrownError };

function thrownError(error: unknown): ThrownError {
  if (!(error instanceof Error)) {
    return { name: "Error", message: String(error), stack: undefined, properties: {} };
  }
  const properties: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(error)) {
    if (value === null || ["string", "number", "boolean"].includes(typeof value)) {
      properties[key] = value as string | number | boolean | null;
    }
  }
  return { name: error.name, message: error.message, stack: error.stack, properties };
}

/** The `Error` the compile function would have thrown on the server's thread. */
function rethrown(thrown: ThrownError): Error {
  const error = new Error(thrown.message);
  Object.assign(error, thrown.properties);
  error.name = thrown.name;
  if (thrown.stack !== undefined) error.stack = thrown.stack;
  return error;
}

function closedError(): CompilePoolError {
  return new CompilePoolError("closed");
}

/**
 * Runs in a compile worker: answers every request the pool posts, a `FileSet` with `compile`'s
 * result and edit operations with `applyOperations`'s, or with what it threw. Without
 * `applyOperations`, a plan request answers an error. The pool posts the next request only after
 * the answer.
 */
export function serveCompiles(
  compile: CompileFunction,
  applyOperations?: ApplyOperationsFunction,
  interview?: InterviewWorkerFunctions,
  compareDiagrams?: CompareDiagramsFunction,
  diagramNodes?: DiagramNodesFunction,
  diagramBranches?: DiagramBranchesFunction,
  translateDemo?: TranslateDemoFunction,
): void {
  const port = parentPort;
  if (port === null) throw new Error("serveCompiles() runs in a worker thread");
  const run = async (request: WorkerRequest): Promise<unknown> => {
    if (request.kind === "compareDiagrams") {
      if (compareDiagrams === undefined) throw new Error("this worker does not compare diagrams");
      return compareDiagrams(request.pairs);
    }
    if (request.kind === "diagramNodes") {
      if (diagramNodes === undefined) throw new Error("this worker does not read diagrams");
      return diagramNodes(request.xml);
    }
    if (request.kind === "diagramBranches") {
      if (diagramBranches === undefined) throw new Error("this worker does not read diagrams");
      return diagramBranches(request.xml);
    }
    if (request.kind === "translateDemo") {
      if (translateDemo === undefined) throw new Error("this worker does not translate the demo");
      return translateDemo(request.steps, request.translation);
    }
    if (request.kind === "compile") return compile(request.files, request.documents);
    if (request.kind === "interviewApply" || request.kind === "interviewReplay") {
      if (interview === undefined)
        throw new Error("this worker does not plan trusted interview operations");
      if (request.kind === "interviewReplay") {
        const base = await compile(request.files, request.options.documents);
        return {
          base,
          applied: await interview.apply(request.files, request.operations, {
            ...request.options,
            base,
          }),
        } satisfies InterviewReplayResult;
      }
      return interview.apply(request.files, request.operations, request.options);
    }
    if (request.kind === "interviewDeclarations") {
      if (interview?.declarations === undefined)
        throw new Error("this worker does not plan interview declarations");
      return interview.declarations(request.files, request.operations, request.options);
    }
    if (request.kind === "processDraft") {
      if (interview?.processDraft === undefined)
        throw new Error("this worker does not plan interview processes");
      return interview.processDraft(request.files, request.description, request.options);
    }
    if (request.kind === "processDiagram") {
      if (interview?.processDiagram === undefined)
        throw new Error("this worker does not plan process diagrams");
      return interview.processDiagram(request.files, request.process, request.options);
    }
    if (applyOperations === undefined)
      throw new Error("this compile worker does not plan edit operations");
    return applyOperations(request.files, request.operations, request.options);
  };
  port.on("message", (request: WorkerRequest) => {
    void (async () => {
      let reply: WorkerReply;
      try {
        reply = { result: await run(request) };
      } catch (error) {
        reply = { error: thrownError(error) };
      }
      try {
        port.postMessage(reply);
      } catch (error) {
        // A result structured clone cannot copy (DataCloneError).
        port.postMessage({ error: thrownError(error) } satisfies WorkerReply);
      }
    })();
  });
}

/** Server-side refusal. No draft, user or session text belongs in its message. */
export class CompilePoolError extends Error {
  readonly retryable: boolean;
  readonly reason:
    | "overloaded"
    | "session_busy"
    | "queue_timeout"
    | "execution_timeout"
    | "cancelled"
    | "closed";
  constructor(
    reason:
      | "overloaded"
      | "session_busy"
      | "queue_timeout"
      | "execution_timeout"
      | "cancelled"
      | "closed",
  ) {
    super(reason === "closed" ? "compile pool is closed" : `compile pool: ${reason}`);
    this.name = "CompilePoolError";
    this.reason = reason;
    // The same content runs into the deadline again: only a change of it helps.
    this.retryable =
      reason !== "closed" && reason !== "cancelled" && reason !== "execution_timeout";
  }
}

/** Where the pool reports a compile worker that stopped on its own: the app's logger. */
export interface CompilePoolLog {
  warn(object: object, message: string): void;
}

export interface CompilePoolOptions {
  /** Workers at most; each starts on demand. */
  readonly size: number;
  readonly workerUrl?: URL;
  readonly workerData?: unknown;
  /**
   * Each worker's old-generation heap in MB (`resourceLimits.maxOldGenerationSizeMb`,
   * `C4V_COMPILE_WORKER_MEMORY_MB`). A compile past it ends its worker with
   * `ERR_WORKER_OUT_OF_MEMORY`, which fails that compile only; the server's own heap stays
   * untouched. Default: no limit of its own (the process's heap limit).
   */
  readonly memoryLimitMb?: number;
  /** Warns when a worker stops outside `close` and outside the pool's own terminate. */
  readonly log?: CompilePoolLog;
  /** Total queued + running interview jobs, not a per-caller quota. Default 8. */
  readonly maxInterviewTasks?: number;
  /** Interactive requests waiting for a worker, apart from the running ones. Default 8. */
  readonly maxQueuedInteractive?: number;
  /** Deadline from admission to dispatch, for each task. Default 30 seconds. */
  readonly queueWaitMs?: number;
  /** Deadline from dispatch to reply, including worker startup. Default 60 seconds. */
  readonly executionMs?: number;
  /**
   * Who starts a task: read once, when the task is admitted, in the caller's own
   * context. The app answers the signed-in user of the request the call runs in
   * (`CompileCallers`); `undefined` is work of nobody (a schedule, startup), which is never
   * held back. An opaque key: never logged, never part of `stats`. Default: no caller.
   */
  readonly caller?: () => string | undefined;
  /**
   * Interactive tasks one caller runs at a time; its further ones wait in the queue while other
   * callers' tasks pass them. Default: all workers but one, at least one
   * ({@link defaultRunningPerCaller}).
   */
  readonly maxRunningPerCaller?: number;
}

/**
 * How many workers one caller's interactive tasks may hold at a time: all but one, so one user's
 * slow compiles (hostile uploads, each up to `executionMs`) always leave a worker to everyone
 * else; with one worker there is nothing to share. The same reservation as the interview class's
 * (`size - 1`).
 */
export function defaultRunningPerCaller(size: number): number {
  return Math.max(1, size - 1);
}

/**
 * How an interview task is admitted while another task holds its session key. The
 * writer's trusted tasks `refuse` (`session_busy`). A read-only participant preview `wait`s,
 * FIFO, until the key's current task has settled, or for a cancelled one until its worker has
 * exited; the wait counts against the global interview cap and the task's queue deadline, and at
 * most `MAX_WAITING_PER_SESSION` tasks wait per key (a further one gets `session_busy`).
 */
export type SessionAdmission = "refuse" | "wait";
/**
 * Waiting tasks per session key at most: two tabs plus a refetch right after a cancel.
 * A further `wait` arrival gets the retryable `session_busy`, so one session's previews never
 * fill the global interview cap and refuse the writer's turn or another session with `overloaded`.
 */
export const MAX_WAITING_PER_SESSION = 2;

type TaskClass = "interactive" | "interview";
interface Task {
  readonly request: WorkerRequest;
  readonly taskClass: TaskClass;
  readonly sessionId: string | undefined;
  /** Who started it (`CompilePoolOptions.caller`); `undefined`: nobody, never held back. */
  readonly caller: string | undefined;
  readonly admittedAt: number;
  readonly signal: AbortSignal | undefined;
  readonly resolve: (result: unknown) => void;
  readonly reject: (error: unknown) => void;
  startedAt: number | undefined;
  queueTimer: ReturnType<typeof setTimeout> | undefined;
  executionTimer: ReturnType<typeof setTimeout> | undefined;
  abort: (() => void) | undefined;
  settled: boolean;
  retiring: boolean;
}
interface Slot {
  readonly worker: Worker;
  task: Task | undefined;
  /** Dead/terminating workers never receive another task, even before their exit arrives. */
  alive: boolean;
  /** The pool terminated it (cancel, timeout, an uncopyable message): its exit is no crash. */
  retired: boolean;
  /** What the worker's `error` event carried before it exited (an uncaught error, an OOM). */
  error: unknown;
}

/** The `code` of an error (`ERR_WORKER_OUT_OF_MEMORY`), else null: no message, no stack. */
function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

function positive(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > 2_147_483_647) {
    throw new RangeError(`${name} must be a positive integer no greater than 2147483647`);
  }
  return value;
}
function sentOptions(options: ApplyOptions): ApplyOptions {
  const { base, documents, extraChanges } = options;
  return {
    ...(base === undefined ? {} : { base: { diagnostics: base.diagnostics } }),
    ...(documents === undefined ? {} : { documents }),
    ...(extraChanges === undefined ? {} : { extraChanges }),
  };
}

/**
 * Server-only admission and scheduling around the pure engine. Existing calls are interactive.
 * Interactive jobs precede queued interview jobs (FIFO within each class). With one worker a
 * view/save waits behind at most the current interview; with multiple workers at least one
 * slot is reserved for interactive work. No running task is preempted for priority.
 *
 * One caller's interactive tasks hold at most `maxRunningPerCaller` workers: a further
 * one stays queued, within its queue deadline, while the tasks of other callers behind it are
 * dispatched. Nothing is refused for it, so a client sees at most a longer wait.
 *
 * Interview entry points are trusted server calls, not authorization. Callers must check the
 * live grant/generation before admission and application, and abort on revocation/expiry.
 * Shared cached compiles stay interactive and independent of an interview's lifetime.
 */
export class CompilePool {
  readonly size: number;
  private readonly url: URL;
  private readonly data: unknown;
  private readonly maxInterviewTasks: number;
  private readonly maxQueuedInteractive: number;
  private readonly maxInterviewRunning: number;
  private readonly caller: () => string | undefined;
  private readonly maxRunningPerCaller: number;
  private readonly queueWaitMs: number;
  private readonly executionMs: number;
  private readonly memoryLimitMb: number | undefined;
  private readonly log: CompilePoolLog | undefined;
  private readonly slots = new Set<Slot>();
  private readonly queues: Record<TaskClass, Task[]> = { interactive: [], interview: [] };
  private readonly interviews = new Map<string, Task>();
  /** Admitted `wait` tasks whose session key another task holds, FIFO per key. */
  private readonly waiting = new Map<string, Task[]>();
  private readonly counts = {
    completed: 0,
    failed: 0,
    overloaded: 0,
    cancelled: 0,
    queueTimeouts: 0,
    executionTimeouts: 0,
    /** Workers that stopped on their own: exit, uncaught error, out of memory. */
    crashes: 0,
  };
  private readonly latency = {
    started: 0,
    finished: 0,
    queueWaitMsTotal: 0,
    queueWaitMsMax: 0,
    executionMsTotal: 0,
    executionMsMax: 0,
  };
  private closed = false;
  private closing: Promise<void> | undefined;

  constructor(options: CompilePoolOptions) {
    this.size = positive(options.size, "compile pool size");
    this.url = options.workerUrl ?? compileWorkerUrl();
    this.data = options.workerData;
    this.maxInterviewTasks = positive(options.maxInterviewTasks ?? 8, "maxInterviewTasks");
    this.maxQueuedInteractive = positive(options.maxQueuedInteractive ?? 8, "maxQueuedInteractive");
    this.maxInterviewRunning = Math.max(1, this.size - 1);
    this.caller = options.caller ?? (() => undefined);
    this.maxRunningPerCaller = positive(
      options.maxRunningPerCaller ?? defaultRunningPerCaller(this.size),
      "maxRunningPerCaller",
    );
    this.queueWaitMs = positive(options.queueWaitMs ?? 30_000, "queueWaitMs");
    this.executionMs = positive(options.executionMs ?? 60_000, "executionMs");
    this.memoryLimitMb =
      options.memoryLimitMb === undefined
        ? undefined
        : positive(options.memoryLimitMb, "memoryLimitMb");
    this.log = options.log;
  }

  /** Interactive default, including caller-independent single-flight cache compiles. */
  readonly compile: CompileFunction = (files, documents) =>
    this.run({
      kind: "compile",
      files,
      ...(documents === undefined ? {} : { documents }),
    }) as Promise<CompileResult>;
  /** One interactive task under the same caller, queue, deadline and worker heap safeguards. */
  readonly compareDiagrams: CompareDiagramsFunction = (pairs) =>
    this.run({ kind: "compareDiagrams", pairs }) as ReturnType<CompareDiagramsFunction>;
  /** The flow nodes of one BPMN file: an interactive task like a comparison. */
  readonly diagramNodes: DiagramNodesFunction = (xml) =>
    this.run({ kind: "diagramNodes", xml }) as ReturnType<DiagramNodesFunction>;
  /** The branches of one BPMN file, in the same way. */
  readonly diagramBranches: DiagramBranchesFunction = (xml) =>
    this.run({ kind: "diagramBranches", xml }) as ReturnType<DiagramBranchesFunction>;
  /** The demo company with other texts (#1027), in the same way. */
  readonly translateDemo: TranslateDemoFunction = (steps, translation) =>
    this.run({ kind: "translateDemo", steps, translation }) as ReturnType<TranslateDemoFunction>;
  readonly applyOperations: ApplyOperationsFunction = (files, operations, options = {}) =>
    this.run({
      kind: "apply",
      files,
      operations,
      options: sentOptions(options),
    }) as Promise<ApplyResult>;

  /**
   * Trusted interview draft only: one running or queued job per session key across both entry
   * points. With `admission` `"refuse"` (default) a second one gets `session_busy`; with `"wait"`
   * it waits FIFO for the key, at most `MAX_WAITING_PER_SESSION` per key.
   */
  applyInterviewOperations(
    sessionId: string,
    files: FileSet,
    operations: readonly InterviewOperation[],
    options: ApplyOptions = {},
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<ApplyResult> {
    const sent: ApplyOptions = {
      ...sentOptions(options),
      ...(options.interview === undefined
        ? {}
        : { interview: { department: options.interview.department } }),
    };
    return this.run(
      { kind: "interviewApply", files, operations, options: sent },
      sessionId,
      signal,
      admission,
    ) as Promise<ApplyResult>;
  }
  /** Confirmation/submit replay is one scheduler task; callers cannot supply its base findings. */
  replayInterviewOperations(
    sessionId: string,
    files: FileSet,
    operations: readonly InterviewOperation[],
    options: ApplyOptions = {},
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<InterviewReplayResult> {
    const sent: ApplyOptions = {
      ...sentOptions({ documents: options.documents, extraChanges: options.extraChanges }),
      ...(options.interview === undefined
        ? {}
        : { interview: { department: options.interview.department } }),
    };
    return this.run(
      { kind: "interviewReplay", files, operations, options: sent },
      sessionId,
      signal,
      admission,
    ) as Promise<InterviewReplayResult>;
  }
  /**
   * The keys each operation of an interview batch adds, as the planners allocate them (the
   * engine's `plannedDeclarations`): the interview tool's scope check reads them. One task under
   * the session's key, like the other interview tasks.
   */
  planInterviewDeclarations(
    sessionId: string,
    files: FileSet,
    operations: readonly InterviewOperation[],
    department: OrgKey,
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<PlannedDeclarations> {
    return this.run(
      {
        kind: "interviewDeclarations",
        files,
        operations,
        options: { interview: { department } },
      },
      sessionId,
      signal,
      admission,
    ) as Promise<PlannedDeclarations>;
  }
  planInterviewProcess(
    sessionId: string,
    files: FileSet,
    description: ProcessDescription,
    options: ProcessDraftOptions,
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<ProcessDraftResult> {
    return this.run(
      {
        kind: "processDraft",
        files,
        description,
        options: {
          department: options.department,
          ...(options.bpmnPath === undefined ? {} : { bpmnPath: options.bpmnPath }),
        },
      },
      sessionId,
      signal,
      admission,
    ) as Promise<ProcessDraftResult>;
  }
  planInterviewProcessDiagram(
    sessionId: string,
    files: FileSet,
    process: ProcessKey,
    options: ProcessDraftOptions,
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<ProcessDraftResult> {
    return this.run(
      {
        kind: "processDiagram",
        files,
        process,
        options: {
          department: options.department,
          ...(options.bpmnPath === undefined ? {} : { bpmnPath: options.bpmnPath }),
        },
      },
      sessionId,
      signal,
      admission,
    ) as Promise<ProcessDraftResult>;
  }
  compileInterview(
    sessionId: string,
    files: FileSet,
    /** `undefined`: the caller does not know them (the offline evaluation). */
    documents: DocumentList | undefined,
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<CompileResult> {
    return this.run(
      { kind: "compile", files, ...(documents === undefined ? {} : { documents }) },
      sessionId,
      signal,
      admission,
    ) as Promise<CompileResult>;
  }

  /** Revoke/expire/cancel the current session generation; future admission still needs authorization. */
  cancelInterviewSession(sessionId: string): boolean {
    // The waiting tasks first, so the held task's release hands its key to none of them.
    const waiting = [...(this.waiting.get(sessionId) ?? [])];
    for (const task of waiting) this.cancel(task, new CompilePoolError("cancelled"));
    const task = this.interviews.get(sessionId);
    if (task !== undefined) this.cancel(task, new CompilePoolError("cancelled"));
    return task !== undefined || waiting.length > 0;
  }

  get workers(): number {
    return this.slots.size;
  }

  /** Aggregate, content-free process-lifetime counters; no paths/session ids or draft text. */
  get stats(): CompilePoolStats {
    const running = { interactive: 0, interview: 0 };
    let terminating = 0;
    for (const slot of this.slots) {
      if (!slot.alive) terminating++;
      if (slot.task !== undefined) running[slot.task.taskClass]++;
    }
    return {
      capacity: this.size,
      workers: this.workers,
      terminating,
      interviewLimit: this.maxInterviewTasks,
      running,
      queued: {
        interactive: this.queues.interactive.length,
        interview: this.queues.interview.length + this.waitingTasks(),
      },
      ...this.counts,
      latency: { ...this.latency },
    };
  }

  close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      for (const tasks of [...this.waiting.values()])
        for (const task of tasks) this.settle(task, { error: closedError() });
      this.waiting.clear();
      for (const queue of Object.values(this.queues)) {
        for (const task of queue.splice(0)) this.settle(task, { error: closedError() });
      }
      this.closing = Promise.all(
        [...this.slots].map((slot) => {
          slot.alive = false;
          const task = slot.task;
          if (task !== undefined) {
            task.retiring = true;
            this.settle(task, { error: closedError() });
          }
          return slot.worker.terminate();
        }),
      ).then(() => undefined);
    }
    return this.closing ?? Promise.resolve();
  }

  private run(
    request: WorkerRequest,
    sessionId?: string,
    signal?: AbortSignal,
    admission: SessionAdmission = "refuse",
  ): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.closed) {
        reject(closedError());
        return;
      }
      if (sessionId !== undefined && (sessionId.trim() === "" || sessionId.length > 256)) {
        reject(new RangeError("interview session id must contain 1–256 characters"));
        return;
      }
      if (signal?.aborted) {
        reject(new CompilePoolError("cancelled"));
        return;
      }
      if (
        sessionId !== undefined &&
        this.interviews.has(sessionId) &&
        (admission === "refuse" ||
          (this.waiting.get(sessionId)?.length ?? 0) >= MAX_WAITING_PER_SESSION)
      ) {
        reject(new CompilePoolError("session_busy"));
        return;
      }
      const caller = this.caller();
      const overloaded =
        sessionId === undefined
          ? this.interactiveQueueFull(caller)
          : this.interviews.size + this.waitingTasks() >= this.maxInterviewTasks;
      if (overloaded) {
        this.counts.overloaded++;
        reject(new CompilePoolError("overloaded"));
        return;
      }
      const task: Task = {
        request,
        sessionId,
        caller,
        signal,
        taskClass: sessionId === undefined ? "interactive" : "interview",
        admittedAt: performance.now(),
        startedAt: undefined,
        resolve,
        reject,
        queueTimer: undefined,
        executionTimer: undefined,
        abort: undefined,
        settled: false,
        retiring: false,
      };
      const waiting = sessionId === undefined ? undefined : this.waiting.get(sessionId);
      if (sessionId !== undefined && this.interviews.has(sessionId)) {
        if (waiting === undefined) this.waiting.set(sessionId, [task]);
        else waiting.push(task);
      } else {
        if (sessionId !== undefined) this.interviews.set(sessionId, task);
        this.queues[task.taskClass].push(task);
      }
      task.queueTimer = setTimeout(
        () => this.cancel(task, new CompilePoolError("queue_timeout")),
        this.queueWaitMs,
      );
      task.queueTimer.unref();
      if (signal !== undefined) {
        task.abort = () => this.cancel(task, new CompilePoolError("cancelled"));
        signal.addEventListener("abort", task.abort, { once: true });
      }
      this.dispatch();
    });
  }

  private dispatch(): void {
    if (this.closed) return;
    while (true) {
      const next = this.nextTask();
      if (next === undefined) return;
      let slot: Slot | undefined;
      try {
        slot = this.idleSlot() ?? (this.slots.size < this.size ? this.spawn() : undefined);
      } catch (error) {
        this.settle(this.dequeue(next), { error });
        continue;
      }
      if (slot === undefined) return;
      const task = this.dequeue(next);
      clearTimeout(task.queueTimer);
      task.queueTimer = undefined;
      slot.task = task;
      task.startedAt = performance.now();
      const wait = task.startedAt - task.admittedAt;
      this.latency.started++;
      this.latency.queueWaitMsTotal += wait;
      this.latency.queueWaitMsMax = Math.max(this.latency.queueWaitMsMax, wait);
      task.executionTimer = setTimeout(
        () => this.cancel(task, new CompilePoolError("execution_timeout")),
        this.executionMs,
      );
      task.executionTimer.unref();
      slot.worker.ref();
      try {
        slot.worker.postMessage(task.request);
      } catch (error) {
        this.release(slot);
        this.settle(task, { error });
      }
    }
  }

  private interactiveQueueFull(caller: string | undefined): boolean {
    if (this.queues.interactive.length < this.maxQueuedInteractive) return false;
    // A caller can fill the queue while waiting for its own running jobs. Another caller can
    // still take the reserved worker immediately, without retaining another queued request.
    const workerAvailable = this.slots.size < this.size || this.idleSlot() !== undefined;
    return !workerAvailable || !this.callerCanRun(caller, this.runningPerCaller());
  }

  private callerCanRun(caller: string | undefined, running: ReadonlyMap<string, number>): boolean {
    return caller === undefined || (running.get(caller) ?? 0) < this.maxRunningPerCaller;
  }

  /**
   * The task the next free worker takes: the first interactive one whose caller is below its
   * limit (FIFO among those), else the first interview one while that class has a worker left.
   * Interactive tasks that only wait for their caller's own running ones hold nothing back.
   */
  private nextTask(): Task | undefined {
    const { interactive, interview } = this.queues;
    if (interactive.length > 0) {
      const running = this.runningPerCaller();
      const task = interactive.find(({ caller }) => this.callerCanRun(caller, running));
      if (task !== undefined) return task;
    }
    if (interview.length === 0 || this.stats.running.interview >= this.maxInterviewRunning)
      return undefined;
    return interview[0];
  }

  /** Takes `task` out of its class queue. */
  private dequeue(task: Task): Task {
    const queue = this.queues[task.taskClass];
    queue.splice(queue.indexOf(task), 1);
    return task;
  }

  /**
   * The interactive tasks each caller holds a worker with. A cancelled or timed-out task counts
   * until its worker has exited: the worker is busy until then.
   */
  private runningPerCaller(): Map<string, number> {
    const running = new Map<string, number>();
    for (const { task } of this.slots) {
      if (task?.caller === undefined || task.taskClass !== "interactive") continue;
      running.set(task.caller, (running.get(task.caller) ?? 0) + 1);
    }
    return running;
  }

  private cancel(task: Task, error: CompilePoolError): void {
    if (task.settled) return;
    const queue = this.queues[task.taskClass];
    const index = queue.indexOf(task);
    if (index !== -1) queue.splice(index, 1);
    this.unwait(task);
    const slot = [...this.slots].find((candidate) => candidate.task === task);
    if (slot !== undefined) {
      // Rejecting the promise alone is insufficient: this worker may be stuck in synchronous
      // compiler code. Keep its slot occupied and dead until exit; never dispatch into it again.
      slot.alive = false;
      slot.retired = true;
      task.retiring = true;
      void slot.worker.terminate().catch(() => {});
    }
    this.settle(task, { error });
    this.dispatch();
  }

  private settle(task: Task, answer: { result: unknown } | { error: unknown }): void {
    if (task.settled) return;
    task.settled = true;
    clearTimeout(task.queueTimer);
    clearTimeout(task.executionTimer);
    if (task.abort !== undefined) task.signal?.removeEventListener("abort", task.abort);
    if (!task.retiring) this.releaseSession(task);
    if (task.startedAt !== undefined) {
      const duration = performance.now() - task.startedAt;
      this.latency.finished++;
      this.latency.executionMsTotal += duration;
      this.latency.executionMsMax = Math.max(this.latency.executionMsMax, duration);
    }
    if ("error" in answer) {
      this.counts.failed++;
      if (answer.error instanceof CompilePoolError) {
        if (answer.error.reason === "cancelled") this.counts.cancelled++;
        if (answer.error.reason === "queue_timeout") this.counts.queueTimeouts++;
        if (answer.error.reason === "execution_timeout") this.counts.executionTimeouts++;
      }
      task.reject(answer.error);
    } else {
      this.counts.completed++;
      task.resolve(answer.result);
    }
  }

  private idleSlot(): Slot | undefined {
    for (const slot of this.slots) if (slot.alive && slot.task === undefined) return slot;
    return undefined;
  }

  private spawn(): Slot {
    const worker = new Worker(this.url, {
      workerData: this.data,
      name: "compile",
      ...(this.memoryLimitMb === undefined
        ? {}
        : { resourceLimits: { maxOldGenerationSizeMb: this.memoryLimitMb } }),
    });
    const slot: Slot = { worker, task: undefined, alive: true, retired: false, error: undefined };
    this.slots.add(slot);
    worker.on("message", (reply: WorkerReply) => {
      if (!slot.alive) return;
      const task = this.release(slot);
      if (task !== undefined)
        this.settle(task, "error" in reply ? { error: rethrown(reply.error) } : reply);
      this.dispatch();
    });
    worker.on("messageerror", (error) => {
      slot.alive = false;
      slot.retired = true;
      const task = slot.task;
      if (task !== undefined) {
        task.retiring = true;
        this.settle(task, { error });
      }
      void worker.terminate().catch(() => {});
    });
    worker.on("error", (error) => {
      slot.alive = false;
      slot.error = error;
      const task = slot.task;
      if (task !== undefined) {
        task.retiring = true;
        this.settle(task, { error });
      }
    });
    worker.on("exit", (code) => {
      slot.alive = false;
      this.slots.delete(slot);
      if (!this.closed && !slot.retired) this.crashed(slot, code);
      const task = this.release(slot);
      if (task !== undefined) this.releaseSession(task);
      if (task !== undefined)
        this.settle(task, {
          error: this.closed
            ? closedError()
            : new Error(`compile worker stopped with exit code ${code}`),
        });
      if (!this.closed) this.dispatch();
    });
    return slot;
  }

  /**
   * Counts and logs a worker that stopped on its own. Content-free like `stats`: the exit
   * code, the error's code (`ERR_WORKER_OUT_OF_MEMORY`), the class of the task it ran and the
   * memory limit; the request that ran the task logs its error.
   */
  private crashed(slot: Slot, exitCode: number): void {
    this.counts.crashes++;
    const code = errorCode(slot.error);
    this.log?.warn(
      {
        exitCode,
        errorCode: code,
        task: slot.task?.taskClass ?? null,
        memoryLimitMb: this.memoryLimitMb ?? null,
      },
      code === "ERR_WORKER_OUT_OF_MEMORY"
        ? "compile worker ran out of memory"
        : "compile worker stopped unexpectedly",
    );
  }

  private waitingTasks(): number {
    let count = 0;
    for (const tasks of this.waiting.values()) count += tasks.length;
    return count;
  }

  /** Drops a task that waits for its session key; it holds nothing yet. */
  private unwait(task: Task): void {
    if (task.sessionId === undefined) return;
    const tasks = this.waiting.get(task.sessionId);
    const index = tasks?.indexOf(task) ?? -1;
    if (tasks === undefined || index === -1) return;
    tasks.splice(index, 1);
    if (tasks.length === 0) this.waiting.delete(task.sessionId);
  }

  /**
   * Frees the session key `task` holds and hands it to the key's first waiting task, which joins
   * its class queue. The caller dispatches afterwards.
   */
  private releaseSession(task: Task): void {
    const key = task.sessionId;
    if (key === undefined || this.interviews.get(key) !== task) return;
    this.interviews.delete(key);
    if (this.closed) return;
    const tasks = this.waiting.get(key);
    const next = tasks?.shift();
    if (tasks?.length === 0) this.waiting.delete(key);
    if (next === undefined) return;
    this.interviews.set(key, next);
    this.queues[next.taskClass].push(next);
  }

  private release(slot: Slot): Task | undefined {
    const { task } = slot;
    slot.task = undefined;
    slot.worker.unref();
    return task;
  }
}
