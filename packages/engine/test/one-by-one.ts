// The plain way to plan a list of operations (ADR-0022): after every operation the whole workspace is linked again, and
// every hint is worked out at once. `applyOperations` may save work, but its answer has to be this one to the letter
// (test/apply-operations-same.test.ts).
import { type BpmnParseResult, parseBpmn, stepOrder } from "@c4visual/bpmn";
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
} from "@c4visual/dsl";
import {
  type CompanyModel,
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
  type OrgKey,
  type PartialModel,
  type RenamedKeys,
} from "@c4visual/model";
import { type ApplyResult, compile, planHashOf, summarizeOperation } from "../src";
import { composeRenames } from "../src/apply-operations";

export interface OneByOneOptions {
  readonly interview?: { readonly department: OrgKey };
  readonly extraChanges?: FileChangeSet;
  readonly documents?: DocumentList;
}

const isSource = (path: string) => /^(catalog|departments)\/.*\.c4v$/.test(path);
const byPath = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The workspace as the operations tried so far left it. */
export class OneByOne {
  readonly #session = createWorkspaceSession();
  readonly #partials = new WeakMap<ParsedFile, PartialModel>();
  readonly #bpmn = new Map<string, BpmnParseResult>();
  readonly #created = new Set<string>();
  readonly #deletedTexts = new Set<string>();
  readonly #edits: WorkspaceEdit[] = [];
  readonly #answered: InterviewOperation[] = [];
  #renamed: RenamedKeys = {};
  #inputKeys: ReadonlySet<string> = new Set();
  #linked: LinkedWorkspace = { files: [], diagnostics: [] };
  current: ReadonlyMap<string, string>;
  model: CompanyModel = merge([]).model;
  /** Whether an operation met a process whose drawing one before it had deleted (#882). */
  metDeletedDrawing = false;

  readonly files: FileSet;
  readonly options: OneByOneOptions;

  private constructor(files: FileSet, options: OneByOneOptions) {
    this.files = files;
    this.options = options;
    this.current = files;
  }

  static async start(files: FileSet, options: OneByOneOptions = {}): Promise<OneByOne> {
    const run = new OneByOne(files, options);
    const drawings = new Map([...files].filter(([path]) => path.endsWith(".bpmn")));
    for (const path of options.extraChanges?.delete ?? []) drawings.delete(path);
    for (const { path, content } of options.extraChanges?.upsert ?? [])
      if (path.endsWith(".bpmn")) drawings.set(path, content);
    for (const [path, content] of drawings) run.#bpmn.set(path, await parseBpmn(content));
    run.#see((await run.#session.load([...files].filter(([path]) => isSource(path)))).linked);
    run.#inputKeys = new Set(Object.keys(run.model.elements));
    return run;
  }

  #see(linked: LinkedWorkspace): void {
    this.#linked = linked;
    const partials = linked.files.map((parsed) => {
      const known = this.#partials.get(parsed) ?? buildPartialModel(parsed);
      this.#partials.set(parsed, known);
      return known;
    });
    this.model = merge(partials).model;
  }

  #hints(): PlanHints {
    const order: Record<string, readonly string[]> = {};
    const tasks: Record<string, readonly string[]> = {};
    for (const process of elementsOfKind(this.model, "process")) {
      const path = process.bpmnFile ?? "";
      const parsed = this.#bpmn.get(path);
      if (parsed?.ok !== true) continue;
      const brought = this.options.extraChanges?.upsert.some((file) => file.path === path);
      if (!this.current.has(path) && brought !== true) {
        this.metDeletedDrawing = true;
        continue;
      }
      order[process.key] = stepOrder(parsed.document);
      tasks[process.key] = parsed.document.flowNodes.filter(({ task }) => task).map(({ id }) => id);
    }
    const { interview, documents } = this.options;
    const texts = (documents ?? []).map(({ path }) => path);
    return {
      stepOrder: order,
      drawnTasks: tasks,
      workspacePaths: new Set([
        ...this.current.keys(),
        ...texts.filter((path) => !this.#deletedTexts.has(path)),
      ]),
      ...(interview === undefined
        ? {}
        : {
            interview: {
              department: interview.department,
              basePaths: new Set(this.files.keys()),
              createdPaths: this.#created,
            },
          }),
    };
  }

  /** Plans one more operation on the state now, and applies it unless it is refused. */
  async plan(operation: InterviewOperation): Promise<EditFailure | undefined> {
    const hints = this.#hints();
    const { plan, operation: given } =
      this.options.interview === undefined
        ? { plan: planOperation(this.#linked, operation, hints), operation }
        : planKeepingDocuments(this.#linked, operation, hints);
    if (isEditFailure(plan)) return plan;
    const texts = new Set((this.options.documents ?? []).map(({ path }) => path));
    const gone = plan.deletes.filter((path) => texts.has(path) && !this.current.has(path));
    const next = applyWorkspaceEdit(this.current, {
      ...plan,
      deletes: plan.deletes.filter((path) => !gone.includes(path)),
    });
    for (const { file } of plan.creates) if (!this.files.has(file)) this.#created.add(file);
    for (const file of plan.deletes) this.#created.delete(file);
    for (const path of gone) this.#deletedTexts.add(path);
    this.#edits.push(plan);
    this.#answered.push(given);
    this.#renamed = composeRenames(this.#renamed, plan.renamedKeys, this.#inputKeys);
    this.current = next;
    this.#see((await this.#session.load([...next].filter(([path]) => isSource(path)))).linked);
    return undefined;
  }

  /** What `applyOperations` has to answer for the operations planned here. */
  async result(): Promise<ApplyResult> {
    const { extraChanges, documents } = this.options;
    const after = new Map(this.current);
    const texts = new Map((documents ?? []).map((file) => [file.path, file]));
    const same = new Set<string>();
    const deleted = [...this.#deletedTexts, ...(extraChanges?.delete ?? [])].filter((path) =>
      texts.delete(path),
    );
    for (const path of extraChanges?.delete ?? []) after.delete(path);
    for (const { path, content } of extraChanges?.upsert ?? []) {
      after.set(path, content);
      if (!isDocumentPath(path)) continue;
      const file = documentFileOf(path, content);
      if (file.id !== null && texts.get(path)?.id === file.id) same.add(path);
      texts.set(path, file);
    }
    const list = documents === undefined ? undefined : documentList(texts.values());
    const changes: FileChangeSet = {
      upsert: [...after]
        .filter(([path, content]) => this.files.get(path) !== content && !same.has(path))
        .map(([path, content]) => ({ path, content }))
        .sort((a, b) => byPath(a.path, b.path)),
      delete: [...[...this.files.keys()].filter((path) => !after.has(path)), ...deleted].sort(
        byPath,
      ),
    };
    const before = await compile(this.files, documents);
    const result = await compile(after, list);
    const delta = diagnosticsDelta(before.diagnostics, result.diagnostics, {
      renamedKeys: this.#renamed,
      movedPaths: movedPathsOf(changes, this.files),
    });
    return {
      ok: true,
      files: new Map(changes.upsert.map(({ path, content }) => [path, content])),
      deleted: changes.delete,
      edits: this.#edits,
      renamedKeys: this.#renamed,
      summaries: this.#answered.map(summarizeOperation),
      operations: this.#answered,
      planHash: planHashOf(changes, { files: this.files, documents }),
      result,
      introduced: delta.introduced,
      resolved: delta.resolved,
    };
  }
}
