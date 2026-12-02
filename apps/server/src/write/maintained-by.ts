import type { AppliedOperations } from "@c4visual/engine";
import {
  type CompanyModel,
  type EditOperationOf,
  type FileSet,
  fieldHolderDepartments,
  fieldOperationDepartments,
  type InterviewOperation,
  KEYUSER_ADD_FIELD,
  KEYUSER_SET_FIELD,
  type KeyUserFieldOperation,
  keyUserFieldOperation,
  parseElementKey,
} from "@c4visual/model";
import type { MaintainedByChange } from "../auth/permissions.ts";
import type { ApplyOperationsFunction } from "../model/model-service.ts";

// The ADR-0026 and ADR-0041 exceptions, from the server's side: which catalog files a batch of
// edit operations changes through `setMaintainedBy` and key-user field operations alone, and for
// which departments. `authorizeChange` takes the answer as `ChangeRequest.maintainedBy`; only the
// code here builds it, from the server's own plan of a request's operations (`previewEdits`,
// `commitEdits`, `proposeOperations`, the interview's submit) or from the replay of a proposal's
// stored operations (`ProposalService.append`, `refresh`). Uploads, the editor, MCP
// `propose_change` and git pushes send files, never operations, so they get none.

type SetMaintainedBy = EditOperationOf<"setMaintainedBy">;

/** A key-user field operation of ADR-0041: `addField`, or `setElementField` on a field. */
export type FieldOperation = KeyUserFieldOperation;

// The rules themselves live in `@c4visual/model` (`key-user-fields.ts`), shared with the
// interview's draft tools; these names stay the server's.
export { KEYUSER_ADD_FIELD, KEYUSER_SET_FIELD };
/** {@link keyUserFieldOperation}: the operation as a key-user field operation, else `undefined`. */
export const fieldOperation = keyUserFieldOperation;
/** {@link fieldHolderDepartments}: the department ids whose data a field holder is. */
export const holderDepartments = fieldHolderDepartments;
/** {@link fieldOperationDepartments}: the department ids whose data an operation's target is. */
export const fieldDepartments = fieldOperationDepartments;

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A workspace path under `catalog/`. */
function isCatalogPath(path: string): boolean {
  const [root, ...rest] = path.split("/");
  return root === "catalog" && rest.length > 0;
}

/** The department id of a department's org key (`org:vertrieb` → `vertrieb`). */
function departmentId(key: string): string | null {
  const parsed = parseElementKey(key);
  return parsed?.namespace === "org" && parsed.segments.length === 1
    ? (parsed.segments[0] ?? null)
    : null;
}

/** The department ids the `setMaintainedBy` operations of a batch name, sorted, each once. */
export function maintainedDepartments(operations: readonly InterviewOperation[]): string[] {
  const ids = new Set<string>();
  for (const operation of operations) {
    if (operation.op !== "setMaintainedBy") continue;
    const id = departmentId(operation.department);
    if (id !== null) ids.add(id);
  }
  return [...ids].sort(compareStrings);
}

/** What {@link maintainedByOfPlan} reads field operations on. */
export interface FieldContext {
  /**
   * The compile of the files the batch is planned on (the target's head, the merge base of a
   * replay): which groups a department maintains and which records its steps write. Without it no
   * field operation counts.
   */
  readonly model?: CompanyModel | undefined;
  /**
   * Where a field that `model` lacks is declared (on a change proposal: its head, where an
   * earlier save added it): only the field's group or object comes from there, whose data it is
   * is read on `model` (`fieldOperationDepartments`' `declaredOn`).
   */
  readonly declaredOn?: CompanyModel | undefined;
}

/**
 * The department lists of the field operations among `by` on the context's model, sorted and
 * each once, or `null` when one of `by` is neither a `setMaintainedBy` nor a key-user field
 * operation on a department's data.
 */
function fieldListsOf(
  by: readonly InterviewOperation[],
  context: FieldContext,
): (readonly string[])[] | null {
  const lists = new Map<string, readonly string[]>();
  for (const operation of by) {
    if (operation.op === "setMaintainedBy") continue;
    const field = fieldOperation(operation);
    if (field === undefined || context.model === undefined) return null;
    const departments = fieldDepartments(context.model, field, context.declaredOn);
    if (departments.length === 0) return null;
    lists.set(departments.join(","), departments);
  }
  return [...lists.keys()].sort(compareStrings).map((key) => lists.get(key) as readonly string[]);
}

/**
 * The catalog files of an applied batch whose change comes from `setMaintainedBy` and key-user
 * field operations alone (ADR-0026 "Only that statement", ADR-0041 "Only those statements"):
 * every operation whose plan edits the file is a `setMaintainedBy` or a field operation that
 * sets only a key user's attributes (`fieldOperation`) on the data of a department on
 * `context.model`, none creates or deletes the file, and no `extraChanges` path is it. Each with
 * the departments the `setMaintainedBy` operations name and the department lists of the field
 * operations (`MaintainedByChange.fields`), sorted by path. A file that another operation also
 * edits is left out, so `authorizeChange` judges it by its path and refuses it below the role
 * `expert`.
 */
export function maintainedByOfPlan(
  operations: readonly InterviewOperation[],
  applied: Pick<AppliedOperations, "edits" | "files">,
  extraPaths: readonly string[] = [],
  context: FieldContext = {},
): MaintainedByChange[] {
  const touching = new Map<string, InterviewOperation[]>();
  const excluded = new Set(extraPaths);
  for (const [index, edit] of applied.edits.entries()) {
    const operation = operations[index];
    if (operation === undefined) continue;
    for (const { file } of edit.files) {
      const list = touching.get(file) ?? [];
      list.push(operation);
      touching.set(file, list);
    }
    for (const { file } of edit.creates) excluded.add(file);
    for (const file of edit.deletes) excluded.add(file);
  }
  const changes: MaintainedByChange[] = [];
  for (const path of [...applied.files.keys()].sort(compareStrings)) {
    if (!isCatalogPath(path) || excluded.has(path)) continue;
    const by = touching.get(path) ?? [];
    if (by.length === 0) continue;
    const fields = fieldListsOf(by, context);
    if (fields === null) continue;
    const departments = maintainedDepartments(by);
    if (departments.length === 0 && fields.length === 0) continue;
    changes.push(fields.length === 0 ? { path, departments } : { path, departments, fields });
  }
  return changes;
}

/**
 * The department lists of the field operations that `changes` counted
 * (`MaintainedByChange.fields` of every change), each once, sorted: the one department of a
 * KeyUser's proposal must be in each (`requireOneDepartment`).
 */
export function fieldListsOfChanges(changes: readonly MaintainedByChange[]): string[][] {
  const lists = new Map<string, string[]>();
  for (const change of changes)
    for (const ids of change.fields ?? []) lists.set(ids.join(","), [...ids]);
  return [...lists.keys()].sort(compareStrings).map((key) => lists.get(key) as string[]);
}

/**
 * The department lists of a proposal's stored key-user field operations on `model` (ADR-0041): for
 * each one, the departments whose data its target is. Operations whose target is nobody's give
 * no list. Sorted, each list once.
 */
export function fieldOperationLists(
  operations: readonly InterviewOperation[],
  model: CompanyModel,
): string[][] {
  const lists = new Map<string, string[]>();
  for (const operation of operations) {
    const field = fieldOperation(operation);
    if (field === undefined) continue;
    const ids = fieldDepartments(model, field);
    if (ids.length > 0) lists.set(ids.join(","), ids);
  }
  return [...lists.keys()].sort(compareStrings).map((key) => lists.get(key) as string[]);
}

/**
 * The one department a KeyUser's field operations count for (ADR-0041 "listed under the
 * department the exception counted for it"): the department the paths and `setMaintainedBy`
 * operations name (`named`), else the first of the principal's own (`own`) that is in every list.
 * `undefined` when there is none.
 */
export function chosenFieldDepartment(
  lists: readonly (readonly string[])[],
  named: readonly string[],
  own: ReadonlySet<string>,
): string | undefined {
  const pool = named.length === 0 ? [...(lists[0] ?? [])].filter((id) => own.has(id)) : named;
  return pool.find((id) => lists.every((ids) => ids.includes(id)));
}

/** Whether a stored operation is one the replay of {@link replayMaintainedBy} plans. */
export function isReplayedOperation(operation: InterviewOperation): boolean {
  return operation.op === "setMaintainedBy" || fieldOperation(operation) !== undefined;
}

/** What {@link replayMaintainedBy} compares. */
export interface MaintainedByReplay {
  /** The files at the proposal's merge base with its target. */
  readonly base: FileSet;
  /** The files at the proposal's head. */
  readonly head: FileSet;
  /** `changedPaths(mergeBase, head)`: what the proposal changes. */
  readonly paths: readonly string[];
  /** The proposal's stored operations, in their stored order (`loadProposalOperations`). */
  readonly operations: readonly InterviewOperation[];
  /** The planner: `ModelService.applyOperations`, in the app the compile pool's. */
  readonly apply: ApplyOperationsFunction;
  /**
   * The compile of `base` (ADR-0041: which groups a department maintains and which records its
   * steps write, at the merge base). Without it the stored field operations count for nobody, so
   * their file is judged by its path.
   */
  readonly baseModel?: CompanyModel | undefined;
  /**
   * The compile of `head`: where a field that an earlier save of the proposal added is declared
   * ({@link FieldContext.declaredOn}); its group's maintainers are still read on `baseModel`.
   */
  readonly headModel?: CompanyModel | undefined;
}

/**
 * The proposal-scope replay of ADR-0026 and ADR-0041: the stored `setMaintainedBy` and key-user
 * field operations ({@link isReplayedOperation}), in their stored order, planned on the merge
 * base. A changed catalog path is such a change when the replay edits it and gives exactly the
 * file at the head; it comes with the departments of the operations that edit it, those of the
 * field operations read on `baseModel`. When the replay fails (a group or department is gone) or gives another
 * file (an Expert changed more there, main changed the same statement and an Expert resolved the
 * conflict), the path is left out and `authorizeChange` judges it by its path alone.
 *
 * The replay plans with `input.apply` (`ModelService.applyOperations`: the engine's
 * `applyOperations` in the compile pool, like `planEdits`), which compiles the result once;
 * callers run it only when a principal below `expert` meets a changed catalog path and the
 * proposal has stored `setMaintainedBy` or key-user field operations.
 */
export async function replayMaintainedBy(input: MaintainedByReplay): Promise<MaintainedByChange[]> {
  const catalog = input.paths.filter(isCatalogPath);
  // Field operations on department-local data need no exception (ADR-0041): they are not
  // replayed, so one failing local target cannot drop the catalog exception.
  const stored = input.operations.filter(
    (operation): operation is SetMaintainedBy | FieldOperation => {
      if (operation.op === "setMaintainedBy") return true;
      const field = fieldOperation(operation);
      return (
        field !== undefined &&
        input.baseModel !== undefined &&
        fieldDepartments(input.baseModel, field, input.headModel).length > 0
      );
    },
  );
  if (catalog.length === 0 || stored.length === 0) return [];
  // The base's findings are not needed: an empty `base` skips compiling the input.
  const applied = await input.apply(input.base, stored, { base: { diagnostics: [] } });
  if (!applied.ok) return [];
  const planned = new Map(
    maintainedByOfPlan(stored, applied, [], {
      model: input.baseModel,
      declaredOn: input.headModel,
    }).map((change) => [change.path, change]),
  );
  return catalog.flatMap((path) => {
    const change = planned.get(path);
    const replayed = applied.files.get(path);
    const head = input.head.get(path);
    return change !== undefined && head !== undefined && replayed === head ? [change] : [];
  });
}

/**
 * The `maintainedBy` of one question about a proposal's own change (`own`, judged by the replay)
 * together with a new change (`added`, judged by its plan; none for files): a path that one of
 * them changes keeps the exception only when every side that changes it has it, with the
 * departments and field lists of both.
 */
export function combineMaintainedBy(
  own: { readonly paths: readonly string[]; readonly changes: readonly MaintainedByChange[] },
  added: { readonly paths: readonly string[]; readonly changes: readonly MaintainedByChange[] },
): MaintainedByChange[] {
  const ownPaths = new Set(own.paths);
  const addedPaths = new Set(added.paths);
  const ownChanges = new Map(own.changes.map((change) => [change.path, change]));
  const addedChanges = new Map(added.changes.map((change) => [change.path, change]));
  const paths = [...new Set([...ownChanges.keys(), ...addedChanges.keys()])].sort(compareStrings);
  return paths.flatMap((path) => {
    const mine = ownChanges.get(path);
    const theirs = addedChanges.get(path);
    if (ownPaths.has(path) && mine === undefined) return [];
    if (addedPaths.has(path) && theirs === undefined) return [];
    const departments = [
      ...new Set([...(mine?.departments ?? []), ...(theirs?.departments ?? [])]),
    ].sort(compareStrings);
    const fields = fieldListsOfChanges([mine, theirs].filter((side) => side !== undefined));
    return [fields.length === 0 ? { path, departments } : { path, departments, fields }];
  });
}
