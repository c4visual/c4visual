import type { AppliedOperations } from "@c4visual/engine";
import {
  allElements,
  type CompanyModel,
  type FileChangeSet,
  type FileSet,
  type InterviewOperation,
  type OrgKey,
} from "@c4visual/model";
import type { InterviewApplyOperationsFunction } from "../../model/compile-pool.ts";
import { type DeclaredTarget, plannedStepIds } from "./score-operations.ts";

type Declaration = Extract<
  InterviewOperation,
  {
    op:
      | "addRole"
      | "addLocalSystem"
      | "addLocalInterface"
      | "addProcess"
      | "addMeasure"
      | "addReport";
  }
>;

function declarationOf(operation: InterviewOperation): Declaration | undefined {
  switch (operation.op) {
    case "addRole":
    case "addLocalSystem":
    case "addLocalInterface":
    case "addProcess":
    case "addMeasure":
    case "addReport":
      return operation;
    default:
      return undefined;
  }
}

/** Whether the planner chose a key or a step id of the declaration. */
function needsReplay(operation: Declaration): boolean {
  return (
    operation.id === undefined ||
    (operation.op === "addProcess" && (operation.steps ?? []).some((step) => step.id === undefined))
  );
}

/** The keys of the declarations of the operation's kind in the department. */
function declaredKeys(model: CompanyModel, operation: Declaration, department: OrgKey) {
  const kind = {
    addRole: "role",
    addLocalSystem: "system",
    addLocalInterface: "interface",
    addProcess: "process",
    addMeasure: "measure",
    addReport: "report",
  }[operation.op];
  return new Set(
    allElements(model)
      .filter((e) => {
        if (e.kind !== kind) return false;
        if (e.kind === "system" || e.kind === "interface")
          return e.provenance.local && e.provenance.department === department;
        return (
          (e.kind === "role" ||
            e.kind === "process" ||
            e.kind === "measure" ||
            e.kind === "report") &&
          e.department === department
        );
      })
      .map((e) => e.key),
  );
}

/** What the replay compares. */
export interface DeclaredTargetsReplay {
  /** The files the batch was planned on. */
  readonly base: FileSet;
  /** The compile of `base`. */
  readonly baseModel: CompanyModel;
  /** The batch's operations, in their stored order. */
  readonly operations: readonly InterviewOperation[];
  readonly department: OrgKey;
  /** The generated files that came with the batch (its BPMN drafts). */
  readonly extraChanges?: FileChangeSet;
  /** The planner: the compile pool's interview apply, or the engine's `applyOperations`. */
  readonly apply: InterviewApplyOperationsFunction;
  /** Runs before each apply (the evaluator's association check); a throw stops the replay. */
  readonly between?: () => Promise<void>;
}

/** `files` as `applied` leaves them. */
function overlay(files: FileSet, applied: AppliedOperations): FileSet {
  const next = new Map([...files, ...applied.files]);
  for (const path of applied.deleted) next.delete(path);
  return next;
}

/**
 * The keys the planner gave the batch's declarations without an explicit `id` (and the ids of an
 * `addProcess`'s steps without one), by operation index. The batch is planned once, in chunks
 * that end before and after each such declaration, each chunk on the files the chunks before
 * left (the batch's generated diagrams laid over `base` first); the one key of the
 * declaration's kind that its chunk added is its key, and a step's id is the one the planner
 * gives it (`plannedStepIds`) when the new process has it. A later rename (`updateRole`,
 * `renameProcess`, `linkStep`) or removal in the same batch does not change them, where a name
 * looked up in the final model would no longer match. A chunk the planner refuses on the files
 * before it (a `writeDepartmentText` `create` of a file an earlier chunk created, which the
 * batch allows) is planned once more as the whole prefix from the start. An index whose chunk
 * stays refused, or whose added key is not unique, is left out (the scorer then matches by name).
 */
export async function replayDeclaredTargets(
  input: DeclaredTargetsReplay,
): Promise<Map<number, DeclaredTarget>> {
  const wanted = input.operations.flatMap((operation, index) => {
    const declaration = declarationOf(operation);
    return declaration !== undefined && needsReplay(declaration) ? [{ declaration, index }] : [];
  });
  const lengths = [
    ...new Set(wanted.flatMap(({ index }) => [index, index + 1]).filter((length) => length > 0)),
  ].sort((a, b) => a - b);
  const endingAt = new Map(wanted.map(({ declaration, index }) => [index + 1, declaration]));
  const targets = new Map<number, DeclaredTarget>();
  const start = new Map(input.base);
  for (const { path, content } of input.extraChanges?.upsert ?? []) start.set(path, content);
  for (const path of input.extraChanges?.delete ?? []) start.delete(path);
  const plan = async (files: FileSet, from: number, to: number) => {
    await input.between?.();
    const applied = await input.apply(files, input.operations.slice(from, to), {
      interview: { department: input.department },
      // The input's findings are not needed: an empty `base` skips compiling it.
      base: { diagnostics: [] },
    });
    return applied.ok ? { files: overlay(files, applied), applied } : undefined;
  };
  let files: FileSet = start;
  let previous = input.baseModel;
  let done = 0;
  for (const length of lengths) {
    let next = await plan(files, done, length);
    if (next === undefined && done > 0) next = await plan(start, 0, length);
    if (next === undefined) break;
    const current = next.applied.result.model;
    const declaration = endingAt.get(length);
    if (declaration !== undefined) {
      const known = declaredKeys(previous, declaration, input.department);
      const added = [...declaredKeys(current, declaration, input.department)].filter(
        (key) => !known.has(key),
      );
      const key = added.length === 1 ? added[0] : undefined;
      if (key !== undefined) {
        const process = current.elements[key];
        if (
          declaration.op === "addProcess" &&
          declaration.steps !== undefined &&
          process?.kind === "process"
        ) {
          const present = new Set(process.steps.map((step) => step.id));
          const steps = plannedStepIds(declaration.steps).map((id) =>
            present.has(id) ? id : undefined,
          );
          targets.set(length - 1, { key, steps });
        } else {
          targets.set(length - 1, { key });
        }
      }
    }
    files = next.files;
    previous = current;
    done = length;
  }
  return targets;
}
