import { type BpmnFiles, type BpmnParseResult, parseBpmn, stepOrder } from "@c4visual/bpmn";
import {
  applyWorkspaceEdit,
  buildPartialModel,
  createWorkspaceSession,
  isEditFailure,
  type LinkedWorkspace,
  type ParsedFile,
  type PlanHints,
  planKeepingDocuments,
  planOperation,
  type WorkspaceEdit,
  type WorkspaceSession,
} from "@c4visual/dsl";
import {
  compareStrings,
  type Diagnostic,
  type DocumentList,
  diagnosticsDelta,
  documentFileOf,
  documentList,
  type EditFailure,
  elementsOfKind,
  type FileChangeSet,
  type FileSet,
  type InterviewOperation,
  isDocumentPath,
  merge,
  movedPathsOf,
  type OperationSummary,
  type OrgKey,
  type PartialModel,
  type ProcessKey,
  type RenamedKeys,
} from "@c4visual/model";
import { classifyFile, WORKSPACE_CONFIG_FILE } from "./classify";
import { type CompileResult, classifyFiles, compileLinked, unsupportedVersion } from "./compile";
import { summarizeOperation } from "./operation-summary";
import { planHashOf } from "./plan-hash";
import { checkDslVersion } from "./workspace-config";

export interface ApplyOptions {
  /** Trusted session scope, never client input. Replay all draft operations against original files. */
  readonly interview?: { readonly department: OrgKey };
  /**
   * The compile of the input `files`, e.g. the server's cached compile of the head: the "before"
   * of the findings delta. Only its `diagnostics` are read. Without it, `applyOperations`
   * compiles the input itself; the result is the same.
   */
  readonly base?: Pick<CompileResult, "diagnostics">;
  /**
   * Files that come with the operations, applied after them (ADR-0022: generated files such as
   * the interview's BPMN draft), for files the operations do not plan: upserts replace a
   * file, deletes of missing paths are skipped. A path both upserted and deleted, or one an
   * operation edits, creates or deletes, rejects the call (throws).
   */
  readonly extraChanges?: FileChangeSet;
  /**
   * The Markdown files of the workspace (spec 1.6), as `compile` takes them: for both compiles. An
   * operation may delete one (`removeDocument`), `extraChanges` may write or delete one, by its text. Without
   * the list no operation deletes a text.
   */
  readonly documents?: DocumentList;
}

/** The operations applied: the changed files, what each operation did, and their compile. */
export interface AppliedOperations {
  readonly ok: true;
  /**
   * The files the batch writes, new or with changed content (operations and `extraChanges`), by
   * path. A file that ends up as it was is not listed.
   */
  readonly files: FileSet;
  /** The input files the batch deletes, sorted. With `files`, the batch's `FileChanges`. */
  readonly deleted: readonly string[];
  /** Each operation's plan, in operation order, on the files as the operations before left them. */
  readonly edits: readonly WorkspaceEdit[];
  /**
   * Keys the batch renames, from the key in the input to the key in the result (composed across
   * the operations; a key renamed back is left out), sorted by old key.
   */
  readonly renamedKeys: RenamedKeys;
  /** One summary per operation, in operation order. */
  readonly summaries: readonly OperationSummary[];
  /**
   * The operations as they were planned, in order: the given ones, in an interview (`ApplyOptions.interview`) with the
   * answer "it stays" for each document that lost its last `describes` line, since nobody can be asked there
   * (ADR-0049 §3). Whoever stores the intent stores these.
   */
  readonly operations: readonly InterviewOperation[];
  /** Stable hash of the batch's `FileChanges` (`files`, `deleted` and what the deleted ones held), 64 hex digits. */
  readonly planHash: string;
  /** The compile of the resulting workspace: `compile(files after the batch)`. */
  readonly result: CompileResult;
  /** Findings the batch adds: `diagnosticsDelta` with `renamedKeys` and the moved paths. */
  readonly introduced: readonly Diagnostic[];
  /** Findings of the input the batch removes. */
  readonly resolved: readonly Diagnostic[];
}

/** An operation a planner refused: nothing is applied (all or nothing). */
export interface RefusedOperation {
  readonly ok: false;
  /** The index of the refused operation in `operations`. */
  readonly index: number;
  readonly failure: EditFailure;
}

export type ApplyResult = AppliedOperations | RefusedOperation;

/**
 * Applies a batch of edit operations to a workspace (ADR-0022), all or nothing:
 *
 * 1. Links the `.c4v` files once (a `dsl` workspace session).
 * 2. Plans each operation in order with `planOperation` (`dsl`) on the workspace as the
 *    operations before left it, passing the BPMN step order of every process whose `.bpmn` file
 *    parses as the hint (the `.bpmn` files as they will be, `extraChanges` included, so a step
 *    linked on a generated BPMN draft lands in its order; computed only when a planner reads it),
 *    applies the plan and has the changed files parsed again. A reference is linked when a planner
 *    reads it, to what it names at that moment (`updateUnlinked` of the session, #870). The first
 *    refusal returns its index and `EditFailure`.
 * 3. Applies `extraChanges`, links everything and compiles the result once.
 * 4. Compares the findings with those of the input (`options.base`, or the input's compile)
 *    through `diagnosticsDelta`, mapping them through the batch's renamed keys and moved paths.
 *
 * The engine orchestrates only: plans come from `dsl`, findings from the compile. Pure and
 * deterministic: the result depends on the content of `files`, not on the order of its entries.
 * A planner bug (overlapping edits, an edit of a missing file) throws instead of landing.
 */
export async function applyOperations(
  files: FileSet,
  operations: readonly InterviewOperation[],
  options: ApplyOptions = {},
): Promise<ApplyResult> {
  const extra = extraChangesOf(options.extraChanges);
  const pipeline = new Pipeline(files, extra, options.documents);
  const session = createWorkspaceSession();
  try {
    let linked = (await session.load([...files].filter(([path]) => isSourceFile(path)))).linked;
    const before = options.base ?? (await pipeline.compile(files, linked));

    const edits: WorkspaceEdit[] = [];
    let renamedKeys: RenamedKeys = {};
    const inputKeys = pipeline.declaredKeys(linked);
    const planned = await planInOrder(
      session,
      pipeline,
      files,
      linked,
      operations,
      options,
      (plan) => {
        edits.push(plan);
        renamedKeys = composeRenames(renamedKeys, plan.renamedKeys, inputKeys);
      },
    );
    if (!planned.ok) return planned;
    let { current } = planned;

    let next = current;
    if (extra !== undefined) {
      rejectPlannedPaths(extra, edits);
      const changed = new Map(current);
      for (const path of extra.delete) changed.delete(path);
      for (const [path, content] of extra.upsert) changed.set(path, content);
      next = changed;
    }
    // Also without a change: the operations left files unlinked.
    linked = (await session.update(changeBetween(current, next))).linked;
    current = next;

    const documents = documentsAfter(options.documents, extra, planned.deletedTexts);
    const changes = fileChanges(files, current, documents);
    const result = await pipeline.compile(current, linked, documents.list);
    const delta = diagnosticsDelta(before.diagnostics, result.diagnostics, {
      renamedKeys,
      movedPaths: movedPathsOf(changes, files),
    });
    return {
      ok: true,
      files: new Map(changes.upsert.map(({ path, content }) => [path, content])),
      deleted: changes.delete,
      edits,
      renamedKeys,
      summaries: planned.operations.map(summarizeOperation),
      operations: planned.operations,
      planHash: planHashOf(changes, { files, documents: options.documents }),
      result,
      introduced: delta.introduced,
      resolved: delta.resolved,
    };
  } finally {
    // Hints a planner did not read are not computed after the batch, on a relinked workspace.
    pipeline.retireHints();
    session.dispose();
  }
}

/**
 * The keys each operation of a batch declares, as the planners allocate them, and the first
 * refusal if there is one. Without an `id`, a planner derives one from the name over the ids
 * taken in the workspace as the operations before left it (`suggestId`); this answers the keys it
 * chose.
 */
export type PlannedDeclarations =
  | {
      readonly ok: true;
      /** Per operation, in operation order: the element keys it adds, sorted. */
      readonly declared: readonly (readonly string[])[];
    }
  | (RefusedOperation & {
      /** Per operation before the refused one (`index` entries), as for a planned batch. */
      readonly declared: readonly (readonly string[])[];
    });

/**
 * Plans `operations` in order exactly as `applyOperations` does (the same planners, hints and
 * interview scope) and answers which element keys each one adds, without compiling: what an
 * earlier operation of a batch creates for the later ones to name (the interview's scope check).
 * Renames count as adding their new key. Pure and deterministic like `applyOperations`.
 */
export async function plannedDeclarations(
  files: FileSet,
  operations: readonly InterviewOperation[],
  options: Pick<ApplyOptions, "interview" | "documents"> = {},
): Promise<PlannedDeclarations> {
  const pipeline = new Pipeline(files, undefined);
  const session = createWorkspaceSession();
  try {
    const linked = (await session.load([...files].filter(([path]) => isSourceFile(path)))).linked;
    let keys = pipeline.declaredKeys(linked);
    const declared: string[][] = [];
    const planned = await planInOrder(
      session,
      pipeline,
      files,
      linked,
      operations,
      options,
      (_plan, after) => {
        const next = pipeline.declaredKeys(after);
        declared.push([...next].filter((key) => !keys.has(key)).sort(compareStrings));
        keys = next;
      },
    );
    return planned.ok ? { ok: true, declared } : { ...planned, declared };
  } finally {
    pipeline.retireHints();
    session.dispose();
  }
}

/**
 * Plans each operation in order with `planOperation` (`dsl`) on the workspace as the operations
 * before left it, applies the plan and has the changed files parsed again; `planned` sees each plan
 * and the workspace after it. The first refusal returns its index and `EditFailure`.
 *
 * The files stay unlinked in between (`updateUnlinked`): most operations read few references, and
 * linking every file that refers into the changed one after each of 500 took most of the time.
 * The session is left that way.
 */
async function planInOrder(
  session: WorkspaceSession,
  pipeline: Pipeline,
  files: FileSet,
  linked: LinkedFiles,
  operations: readonly InterviewOperation[],
  options: Pick<ApplyOptions, "interview" | "documents">,
  planned: (plan: WorkspaceEdit, linked: LinkedFiles) => void,
): Promise<
  | {
      readonly ok: true;
      readonly current: ReadonlyMap<string, string>;
      /** The Markdown files of `options.documents` that the plans delete. */
      readonly deletedTexts: ReadonlySet<string>;
      /** See `AppliedOperations.operations`. */
      readonly operations: readonly InterviewOperation[];
    }
  | RefusedOperation
> {
  let current: ReadonlyMap<string, string> = files;
  // A `FileSet` never holds the texts of documents, so what the plans do to them is kept beside it.
  let texts: ReadonlySet<string> = new Set((options.documents ?? []).map(({ path }) => path));
  const deletedTexts = new Set<string>();
  const answered: InterviewOperation[] = [];
  const basePaths = new Set(files.keys());
  const createdPaths = new Set<string>();
  const interview: PlanHints["interview"] =
    options.interview === undefined
      ? undefined
      : { department: options.interview.department, basePaths, createdPaths };
  await pipeline.parseHintBpmn();
  // The operations are planned as given: the server's interview planner writes `reviewStatus
  // "draft"` into every `addProcess` it accepts (ADR-0017 update 2026-12-12), so a stored
  // intent replays to the plan it was confirmed with, also one stored before that rule (#420).
  for (const [index, operation] of operations.entries()) {
    const hints = pipeline.plannerHints(linked, interview, current, texts);
    const { plan, operation: given } =
      interview === undefined
        ? { plan: planOperation(linked, operation, hints), operation }
        : planKeepingDocuments(linked, operation, hints);
    if (isEditFailure(plan)) return { ok: false, index, failure: plan };
    answered.push(given);
    for (const { file } of plan.creates) if (!basePaths.has(file)) createdPaths.add(file);
    for (const file of plan.deletes) createdPaths.delete(file);
    const gone = plan.deletes.filter((path) => texts.has(path) && !current.has(path));
    if (gone.length > 0) {
      for (const path of gone) deletedTexts.add(path);
      texts = new Set([...texts].filter((path) => !deletedTexts.has(path)));
    }
    const next = applyWorkspaceEdit(current, {
      ...plan,
      deletes: plan.deletes.filter((path) => !deletedTexts.has(path)),
    });
    // A plan that leaves every `.c4v` file as it was (a link the step already has) keeps the
    // workspace with its links, and with it the planner hints of the next operation.
    const change = changeBetween(current, next);
    if (change.upsert.length > 0 || change.delete.length > 0) {
      linked = await session.updateUnlinked(change);
    }
    // A plan without edits, creates or deletes keeps the files, and with them the hints.
    if (plan.files.length > 0 || plan.creates.length > 0 || plan.deletes.length > 0) current = next;
    planned(plan, linked);
  }
  return { ok: true, current, deletedTexts, operations: answered };
}

/** The files a planner reads: linked, or linked when a reference is read (`updateUnlinked`). */
type LinkedFiles = Pick<LinkedWorkspace, "files">;

interface ExtraChanges {
  readonly upsert: ReadonlyMap<string, string>;
  readonly delete: readonly string[];
}

function extraChangesOf(changes: FileChangeSet | undefined): ExtraChanges | undefined {
  if (changes === undefined) return undefined;
  const upsert = new Map(changes.upsert.map(({ path, content }) => [path, content]));
  const deleted = [...new Set(changes.delete)];
  const both = deleted.find((path) => upsert.has(path));
  if (both !== undefined) throw new Error(`${both} is both upserted and deleted`);
  return { upsert, delete: deleted };
}

/** The documents after the extra changes, and what those did not change. */
interface DocumentsAfter {
  /** Absent when the caller gave no list: then nobody knows which texts there are. */
  readonly list: DocumentList | undefined;
  /** Extra texts equal to the ones the workspace has. */
  readonly unchanged: ReadonlySet<string>;
  readonly deleted: readonly string[];
}

/**
 * The Markdown files once the plans' deletions (`planned`) and `extra` are applied: a `FileSet` never holds the
 * ones that were there.
 */
function documentsAfter(
  documents: DocumentList | undefined,
  extra: ExtraChanges | undefined,
  planned: ReadonlySet<string>,
): DocumentsAfter {
  const byPath = new Map((documents ?? []).map((file) => [file.path, file]));
  const deleted = [...planned, ...(extra?.delete ?? [])].filter((path) => byPath.delete(path));
  const unchanged = new Set<string>();
  for (const [path, content] of extra?.upsert ?? []) {
    if (!isDocumentPath(path)) continue;
    const file = documentFileOf(path, content);
    if (file.id !== null && byPath.get(path)?.id === file.id) unchanged.add(path);
    byPath.set(path, file);
  }
  const list = documents === undefined ? undefined : documentList(byPath.values());
  return { list, unchanged, deleted };
}

/**
 * `extraChanges` are for files the operations do not plan (generated ones): an extra change of a
 * path an operation edits, creates or deletes would drop that operation's change while its edit
 * and summary still claim it, so it is a caller bug and throws.
 */
function rejectPlannedPaths(extra: ExtraChanges, edits: readonly WorkspaceEdit[]): void {
  const extraPaths = new Set([...extra.upsert.keys(), ...extra.delete]);
  for (const [index, edit] of edits.entries()) {
    const planned = [
      ...edit.files.map(({ file }) => file),
      ...edit.creates.map(({ file }) => file),
      ...edit.deletes,
    ];
    const path = planned.find((file) => extraPaths.has(file));
    if (path !== undefined) {
      throw new Error(`${path} is planned by operation ${index} and changed by extraChanges`);
    }
  }
}

/** `.c4v` files that the pipeline links: those of the catalog and the departments. */
function isSourceFile(path: string): boolean {
  const { kind } = classifyFile(path);
  return kind === "catalog" || kind === "department";
}

/** The session change from one state of the files to the next: changed and deleted `.c4v` files. */
function changeBetween(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>) {
  const upsert: [string, string][] = [];
  for (const [path, content] of after) {
    if (isSourceFile(path) && before.get(path) !== content) upsert.push([path, content]);
  }
  const deleted = [...before.keys()].filter((path) => isSourceFile(path) && !after.has(path));
  return { upsert, delete: deleted };
}

/** The `FileChanges` from `before` to `after`: changed or new files and deleted ones, by path. */
function fileChanges(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
  documents: Pick<DocumentsAfter, "unchanged" | "deleted">,
): FileChangeSet {
  const upsert = [...after]
    .filter(([path, content]) => before.get(path) !== content && !documents.unchanged.has(path))
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => compareStrings(a.path, b.path));
  const deleted = [...before.keys()].filter((path) => !after.has(path));
  return { upsert, delete: [...deleted, ...documents.deleted].sort(compareStrings) };
}

/**
 * `renamed` (input key → current key) followed by `next` (one plan's renames): every input key
 * maps to where `next` takes it, and a key of `next` is added when the input declared it and no
 * earlier operation renamed it away (a key created meanwhile is no rename of the input). A key
 * that ends where it started is left out. Sorted by old key.
 */
export function composeRenames(
  renamed: RenamedKeys,
  next: RenamedKeys,
  inputKeys: ReadonlySet<string>,
): RenamedKeys {
  if (Object.keys(next).length === 0) return renamed;
  const step: Readonly<Record<string, string>> = next;
  const composed = new Map<string, string>();
  for (const [from, to] of Object.entries(renamed)) {
    composed.set(from, Object.hasOwn(step, to) ? (step[to] as string) : to);
  }
  for (const [from, to] of Object.entries(step)) {
    if (inputKeys.has(from) && !composed.has(from)) composed.set(from, to);
  }
  const entries = [...composed]
    .filter(([from, to]) => from !== to)
    .sort(([a], [b]) => compareStrings(a, b));
  return Object.fromEntries(entries) as RenamedKeys;
}

/**
 * Partial models and BPMN parses shared by the hints of every operation and the two compiles: a
 * partial model is built once per `ParsedFile` the session hands out (a file the session relinks
 * gets a new one), a `.bpmn` file parsed once per content and its step order computed once per
 * parse, and the planner hints of a linked workspace created once (an operation that changes no
 * `.c4v` file keeps them).
 *
 * The hints are lazy: `stepOrder` and `drawnTasks` build and merge the partial models and read the
 * drawings only when a planner reads them (`linkStep`, the removals and the document operations do), so the
 * other operations of a batch plan without that work. A planner reads it while its linked workspace is current; once
 * the hints are retired (the next operation's hints are created, or the batch ends), a
 * hint not read yet throws when read.
 */
class Pipeline {
  /** The `.bpmn` files the hints read: the input with the `.bpmn` files of `extraChanges`. */
  readonly #hintBpmn: ReadonlyMap<string, string>;
  /**
   * Those that come with the batch. They count from its start, although they are written at its end: a step linked on a
   * generated draft lands in its order.
   */
  readonly #broughtBpmn: ReadonlySet<string>;
  /** The parse of each `#hintBpmn` file, once `parseHintBpmn` has run. */
  #hintParses: ReadonlyMap<string, BpmnParseResult> = new Map();
  readonly #partials = new WeakMap<ParsedFile, PartialModel>();
  readonly #bpmn = new Map<string, { content: string; result: Promise<BpmnParseResult> }>();
  readonly #stepOrders = new WeakMap<BpmnParseResult, readonly string[]>();
  readonly #tasks = new WeakMap<BpmnParseResult, readonly string[]>();
  #hints:
    | {
        readonly linked: LinkedFiles;
        readonly files: ReadonlyMap<string, string>;
        readonly texts: ReadonlySet<string>;
        readonly lazy: LazyHints;
      }
    | undefined;

  readonly #documents: DocumentList | undefined;

  constructor(files: FileSet, extra: ExtraChanges | undefined, documents?: DocumentList) {
    this.#documents = documents;
    const bpmn = new Map(classifyFiles(files).bpmnSources);
    for (const path of extra?.delete ?? []) bpmn.delete(path);
    const brought = new Set<string>();
    for (const [path, content] of extra?.upsert ?? []) {
      if (classifyFile(path).kind !== "bpmn") continue;
      bpmn.set(path, content);
      brought.add(path);
    }
    this.#hintBpmn = bpmn;
    this.#broughtBpmn = brought;
  }

  /**
   * Parses the `.bpmn` files the hints read, once before the first operation, so that a planner
   * reading `stepOrder` gets it synchronously. The compiles share these parses.
   */
  async parseHintBpmn(): Promise<void> {
    const paths = [...this.#hintBpmn.keys()];
    const results = await Promise.all(
      paths.map((path) => this.#parse(path, this.#hintBpmn.get(path) ?? "")),
    );
    this.#hintParses = new Map(paths.map((path, i) => [path, results[i] as BpmnParseResult]));
  }

  /**
   * The keys the linked files declare: those of their merged model (`merge` keeps one element per
   * declared key and adds none), without the merge.
   */
  declaredKeys(linked: LinkedFiles): ReadonlySet<string> {
    return new Set(
      this.#partialModels(linked.files).flatMap(({ elements }) => elements.map(({ key }) => key)),
    );
  }

  /**
   * The planner hints on the linked files: `interview` as given, `workspacePaths` the paths of
   * `files` (the workspace as the operations before left it, `.bpmn` files included) and of the documents'
   * `texts`, `stepOrder`, the BPMN step order of every process whose `.bpmn` file parses, and
   * `drawnTasks`, the tasks of its drawing; the last two are computed when first read (see the class).
   */
  plannerHints(
    linked: LinkedFiles,
    interview: PlanHints["interview"],
    files: ReadonlyMap<string, string>,
    texts: ReadonlySet<string>,
  ): PlanHints {
    let current = this.#hints;
    if (current?.linked !== linked || current.files !== files || current.texts !== texts) {
      this.retireHints();
      const paths = new Set([...files.keys(), ...texts]);
      const compute = {
        stepOrder: () => this.#drawingHint(linked, files, (parsed) => this.#stepOrder(parsed)),
        drawnTasks: () => this.#drawingHint(linked, files, (parsed) => this.#tasksOf(parsed)),
      };
      current = { linked, files, texts, lazy: lazyHints(compute, interview, paths) };
      this.#hints = current;
    }
    return current.lazy.hints;
  }

  /**
   * Ends the current hints: the session relinks (the next hints are for another linked
   * workspace) or the batch is over. A hint not read by then can no longer be computed.
   */
  retireHints(): void {
    this.#hints?.lazy.retire();
    this.#hints = undefined;
  }

  /**
   * What `read` finds in the drawing of every process whose `.bpmn` file parses. The merged model of the linked
   * files (no BPMN, no rules) gives each process's file. A drawing that an operation before has deleted is no longer
   * among `files`, and a process pointed at it since then has none (#882); no operation writes one.
   */
  #drawingHint(
    linked: LinkedFiles,
    files: ReadonlyMap<string, string>,
    read: (parsed: ReadBpmn) => readonly string[],
  ): Record<ProcessKey, readonly string[]> {
    const { model } = merge(this.#partialModels(linked.files));
    const found: Record<ProcessKey, readonly string[]> = {};
    for (const process of elementsOfKind(model, "process")) {
      const path = process.bpmnFile;
      if (path === undefined || !(files.has(path) || this.#broughtBpmn.has(path))) continue;
      const parsed = this.#hintParses.get(path);
      if (parsed?.ok === true) found[process.key] = read(parsed);
    }
    return found;
  }

  /** The tasks of a drawing (ADR-0049 §2: what the BPMN coverage counts). */
  #tasksOf(parsed: ReadBpmn): readonly string[] {
    let tasks = this.#tasks.get(parsed);
    if (tasks === undefined) {
      tasks = parsed.document.flowNodes.filter(({ task }) => task).map(({ id }) => id);
      this.#tasks.set(parsed, tasks);
    }
    return tasks;
  }

  #stepOrder(parsed: ReadBpmn): readonly string[] {
    let order = this.#stepOrders.get(parsed);
    if (order === undefined) {
      order = stepOrder(parsed.document);
      this.#stepOrders.set(parsed, order);
    }
    return order;
  }

  /** `compile(files)` on the session's `linked` workspace of those files. */
  async compile(
    files: FileSet,
    linked: LinkedWorkspace,
    documents: DocumentList | undefined = this.#documents,
  ): Promise<CompileResult> {
    const input = classifyFiles(files, documents);
    const versionError = checkDslVersion(files.get(WORKSPACE_CONFIG_FILE));
    if (versionError !== undefined) return unsupportedVersion(versionError, input.fileCounts);
    return compileLinked({
      linked,
      partials: this.#partialModels(linked.files),
      readBpmn: (paths) => this.#readBpmn(input.bpmnSources, paths),
      classified: input,
    });
  }

  #partialModels(files: readonly ParsedFile[]): PartialModel[] {
    return files.map((parsed) => {
      let partial = this.#partials.get(parsed);
      if (partial === undefined) {
        partial = buildPartialModel(parsed);
        this.#partials.set(parsed, partial);
      }
      return partial;
    });
  }

  async #readBpmn(sources: ReadonlyMap<string, string>, paths: readonly string[]) {
    const present = paths.filter((path) => sources.has(path));
    const results = await Promise.all(
      present.map((path) => this.#parse(path, sources.get(path) ?? "")),
    );
    return new Map(present.map((path, i) => [path, results[i] as BpmnParseResult])) as BpmnFiles;
  }

  #parse(path: string, content: string): Promise<BpmnParseResult> {
    const cached = this.#bpmn.get(path);
    if (cached !== undefined && cached.content === content) return cached.result;
    const result = parseBpmn(content);
    this.#bpmn.set(path, { content, result });
    return result;
  }
}

type ReadBpmn = Extract<BpmnParseResult, { ok: true }>;

/** The hints read from the drawings, computed when a planner first reads them. */
type DrawingHints = Required<Pick<PlanHints, "stepOrder" | "drawnTasks">>;

/** Planner hints that stop computing once retired, before the workspace they read changes. */
interface LazyHints {
  readonly hints: PlanHints;
  retire(): void;
}

/**
 * Planner hints whose `stepOrder` and `drawnTasks` are computed on their first read: enumerable getters, so the
 * hints read and compare like a plain `PlanHints` object. Once retired, one that was not read yet throws when
 * read, since the linked files it would read have changed.
 */
function lazyHints(
  compute: { readonly [K in keyof DrawingHints]: () => DrawingHints[K] },
  interview: PlanHints["interview"],
  workspacePaths: ReadonlySet<string>,
): LazyHints {
  const read: { -readonly [K in keyof DrawingHints]?: DrawingHints[K] } = {};
  let retired = false;
  const hints: PlanHints =
    interview === undefined ? { workspacePaths } : { interview, workspacePaths };
  for (const name of ["stepOrder", "drawnTasks"] as const) {
    Object.defineProperty(hints, name, {
      enumerable: true,
      get: () => {
        if (read[name] === undefined) {
          if (retired) throw new Error("planner hints read after their workspace was relinked");
          read[name] = compute[name]();
        }
        return read[name];
      },
    });
  }
  return {
    hints,
    retire: () => {
      retired = true;
    },
  };
}
