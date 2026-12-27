/**
 * The working-copy worker's message handling, without the Worker global, so tests drive it
 * directly and the client runs it on the main thread where there is no Worker (jsdom).
 * `working-copy.worker.ts` wires it to `self`.
 *
 * One incremental compiler (`createCompiler`) holds the working copy. A `load` replaces it and
 * compiles at once. Updates wait `debounceMs` for the next one; the updates that arrive meanwhile,
 * or while a compile runs, are folded into one `update` of the compiler (`PendingChanges`), and
 * only the newest version is answered. Compiles run one after another, in arrival order.
 *
 * An `apply` runs `applyOperations` on the working copy's files (the compiler's), after the
 * loads and updates before it: an update still waiting for its debounce is compiled first. Its
 * `base` is the last compile when that is of exactly the files it plans on, so the findings
 * delta needs no compile of its own. An applied batch becomes an update of the compiler (the
 * session the language server links stays the working copy) and is answered with that compile.
 */
import {
  applyOperations,
  type CompileResult,
  type Compiler,
  type CompilerChange,
  createCompiler,
} from "@c4visual/engine";
import type { DocumentList, FileSet } from "@c4visual/model";
import { conflictingPaths, PendingChanges } from "./changes";
import {
  type RenderSettings,
  UPDATE_DEBOUNCE_MS,
  type WorkingCopyChange,
  type WorkingCopyRequest,
  type WorkingCopyResponse,
} from "./protocol";
import { renderDiagnostics } from "./render";

export interface WorkingCopyHandlerOptions {
  /** How long an update waits for the next one (default `UPDATE_DEBOUNCE_MS`). */
  readonly debounceMs?: number;
  /** The compiler of the working copy (default: a new one with a session of its own). */
  readonly compiler?: Compiler;
}

export interface WorkingCopyHandler {
  /** Handles one message; answers through the `post` the handler was created with. */
  handle(message: WorkingCopyRequest): void;
  /**
   * A change the worker makes itself, without a version of its own: the text of a document the
   * language client opened or changed, a file it reported deleted. Debounced and folded like an
   * update and answered with the newest version the page sent. A conflicting change is dropped.
   */
  change(change: WorkingCopyChange): void;
  /** Resolves once no update waits for its debounce and nothing compiles. */
  idle(): Promise<void>;
  /** The working copy's compiler; its `session` is where a language server links. */
  readonly compiler: Compiler;
  /** Drops waiting updates and stops the debounce timer. */
  dispose(): void;
}

interface Pending {
  version: number;
  readonly changes: PendingChanges;
}

type ApplyRequest = Extract<WorkingCopyRequest, { type: "apply" }>;

/** What waits for its turn behind a running compile: updates done waiting, and applies. */
type Step =
  | { readonly kind: "update"; readonly version: number; readonly changes: PendingChanges }
  | { readonly kind: "apply"; readonly request: ApplyRequest };

/**
 * The part of `change` that changes `files`: upserts of new content, deletes of present paths. A list of
 * documents counts as a change.
 */
function effectiveChange(files: FileSet, change: WorkingCopyChange | undefined): WorkingCopyChange {
  return {
    upsert: (change?.upsert ?? []).filter(([path, content]) => files.get(path) !== content),
    delete: (change?.delete ?? []).filter((path) => files.has(path)),
    ...(change?.documents === undefined ? {} : { documents: change.documents }),
  };
}

export function createWorkingCopyHandler(
  post: (response: WorkingCopyResponse) => void,
  options: WorkingCopyHandlerOptions = {},
): WorkingCopyHandler {
  const compiler = options.compiler ?? createCompiler();
  const debounceMs = options.debounceMs ?? UPDATE_DEBOUNCE_MS;

  let render: RenderSettings | undefined;
  /** The newest result answered, for a re-render in another locale. */
  let last: { readonly version: number; readonly result: CompileResult } | undefined;
  let nextLoad: Omit<Extract<WorkingCopyRequest, { type: "load" }>, "type" | "render"> | undefined;
  /** The documents of the compiler's current files, as the last load or change listed them. */
  let documents: DocumentList | undefined;
  let pending: Pending | undefined;
  /** Steps in arrival order, run before the pending updates. */
  let queue: Step[] = [];
  /** Whether `last` is the compile of the compiler's current files. */
  let current = false;
  let loaded = false;
  /** The newest version the page sent (a load or an update). */
  let newest = 0;
  /** The pending updates waited their debounce. */
  let due = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let busy = false;
  const waiters: (() => void)[] = [];

  function answer(): void {
    if (last === undefined) return;
    post({
      type: "compiled",
      version: last.version,
      result: last.result,
      diagnostics: renderDiagnostics(last.result, render),
    });
  }

  async function compileAs(version: number, run: () => Promise<CompileResult>): Promise<void> {
    try {
      current = false;
      last = { version, result: await run() };
      current = true;
      answer();
    } catch (error) {
      post({ type: "error", version, code: "failed", message: messageOf(error) });
    }
  }

  /** The compiler's update, which also remembers the documents it now compiles with. */
  function updated(change: CompilerChange): Promise<CompileResult> {
    documents = change.documents ?? documents;
    return compiler.update(change);
  }

  async function runApply({ version, operations, change }: ApplyRequest): Promise<void> {
    try {
      if (!loaded) throw new Error("no working copy is loaded");
      const files = compiler.files();
      const drawn = effectiveChange(files, change);
      const input = new Map(files);
      for (const path of drawn.delete ?? []) input.delete(path);
      for (const [path, content] of drawn.upsert ?? []) input.set(path, content);
      const listed = drawn.documents ?? documents;
      const unchanged =
        drawn.documents === undefined &&
        (drawn.upsert?.length ?? 0) + (drawn.delete?.length ?? 0) === 0;
      const base = unchanged && current && last !== undefined ? last.result : undefined;
      const applied = await applyOperations(input, operations, {
        ...(base === undefined ? {} : { base: { diagnostics: base.diagnostics } }),
        ...(listed === undefined ? {} : { documents: listed }),
      });
      if (!applied.ok) {
        post({ type: "refused", version, failure: applied.failure });
        return;
      }
      const changes = new PendingChanges();
      changes.add(drawn);
      changes.add({ upsert: [...applied.files], delete: applied.deleted });
      // The text of a document that went is no file of the working copy: the list says that it is gone.
      const left = listed?.filter(({ path }) => !applied.deleted.includes(path));
      if (left !== undefined && left.length !== listed?.length) changes.add({ documents: left });
      const step = changes.toCompilerChange();
      current = false;
      const result = await updated(step);
      last = { version, result };
      current = true;
      post({
        type: "applied",
        version,
        files: new Map(step.upsert),
        deleted: [...(step.delete ?? [])].sort(),
        result,
        diagnostics: renderDiagnostics(result, render),
        introduced: applied.introduced,
        resolved: applied.resolved,
      });
    } catch (error) {
      post({ type: "error", version, code: "failed", message: messageOf(error) });
    }
  }

  function settle(): void {
    if (busy || timer !== undefined || nextLoad !== undefined || queue.length > 0) return;
    for (const resolve of waiters.splice(0)) resolve();
  }

  async function pump(): Promise<void> {
    if (busy) return;
    busy = true;
    for (;;) {
      if (nextLoad !== undefined) {
        const { version, files } = nextLoad;
        documents = nextLoad.documents;
        nextLoad = undefined;
        loaded = true;
        await compileAs(version, () => compiler.load(files, documents));
      } else if (queue.length > 0) {
        const [step] = queue.splice(0, 1);
        if (step?.kind === "update") {
          await compileAs(step.version, () => updated(step.changes.toCompilerChange()));
        } else if (step?.kind === "apply") {
          await runApply(step.request);
        }
      } else if (pending !== undefined && due) {
        const { version, changes } = pending;
        pending = undefined;
        due = false;
        await compileAs(version, () => updated(changes.toCompilerChange()));
      } else {
        break;
      }
    }
    busy = false;
    settle();
  }

  function stopTimer(): void {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  /** Answers a conflicting change with `invalidChange`; true when `change` is fine. */
  function accepted(version: number, change: WorkingCopyChange): boolean {
    const conflicts = conflictingPaths(change);
    if (conflicts.length === 0) return true;
    post({
      type: "error",
      version,
      code: "invalidChange",
      message: `upserted and deleted in one change: ${conflicts.join(", ")}`,
    });
    return false;
  }

  function apply(request: ApplyRequest): void {
    if (request.change !== undefined && !accepted(request.version, request.change)) return;
    // The updates before it, done waiting or not, go first.
    stopTimer();
    if (pending !== undefined) {
      queue.push({ kind: "update", version: pending.version, changes: pending.changes });
      pending = undefined;
      due = false;
    }
    queue.push({ kind: "apply", request });
    void pump();
  }

  function update({ version, change }: Extract<WorkingCopyRequest, { type: "update" }>): void {
    if (!accepted(version, change)) return;
    pending ??= { version, changes: new PendingChanges() };
    pending.version = version;
    pending.changes.add(change);
    due = false;
    stopTimer();
    timer = setTimeout(() => {
      timer = undefined;
      due = true;
      void pump();
    }, debounceMs);
  }

  return {
    compiler,
    change(change) {
      if (conflictingPaths(change).length > 0) return;
      update({ type: "update", version: newest, change });
    },
    handle(message) {
      if (message.type !== "locale") newest = Math.max(newest, message.version);
      switch (message.type) {
        case "load":
          // Changes not compiled yet belong to the working copy the load replaces.
          stopTimer();
          pending = undefined;
          queue = [];
          due = false;
          render = message.render;
          nextLoad = message;
          void pump();
          return;
        case "update":
          update(message);
          return;
        case "apply":
          apply(message);
          return;
        case "locale":
          render = message.render;
          answer();
          return;
      }
    },
    idle() {
      return new Promise((resolve) => {
        waiters.push(resolve);
        settle();
      });
    },
    dispose() {
      stopTimer();
      pending = undefined;
      queue = [];
      due = false;
      settle();
    },
  };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
