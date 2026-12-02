import {
  allElements,
  type CompanyModel,
  type FileChangeSet,
  type FileSet,
  type InterviewOperation,
  type OrgKey,
} from "@c4visual/model";
import type { InterviewApplyOperationsFunction } from "../../model/compile-pool.ts";
import { normalizedName } from "./score-matching.ts";
import type { DeclaredTarget } from "./score-operations.ts";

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

/**
 * The keys the planner gave the batch's declarations without an explicit `id` (and the ids of an
 * `addProcess`'s steps without one), by operation index: the batch's prefixes before and after
 * the declaration are planned on `base` with the batch's own options, and the one key of the
 * declaration's kind that the operation added is its key. A later rename (`updateRole`,
 * `renameProcess`, `linkStep`) or removal in the same batch does not change it,
 * where a name looked up in the final model would no longer match. An index whose prefix is
 * refused or whose added key is not unique is left out (the scorer then matches by name).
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
  const models = new Map<number, CompanyModel>([[0, input.baseModel]]);
  for (const length of lengths) {
    await input.between?.();
    const applied = await input.apply(input.base, input.operations.slice(0, length), {
      interview: { department: input.department },
      // The input's findings are not needed: an empty `base` skips compiling it.
      base: { diagnostics: [] },
      ...(input.extraChanges === undefined ? {} : { extraChanges: input.extraChanges }),
    });
    if (applied.ok) models.set(length, applied.result.model);
  }
  const targets = new Map<number, DeclaredTarget>();
  for (const { declaration, index } of wanted) {
    const before = models.get(index);
    const after = models.get(index + 1);
    if (before === undefined || after === undefined) continue;
    const known = declaredKeys(before, declaration, input.department);
    const added = [...declaredKeys(after, declaration, input.department)].filter(
      (key) => !known.has(key),
    );
    const key = added.length === 1 ? added[0] : undefined;
    if (key === undefined) continue;
    if (declaration.op !== "addProcess" || declaration.steps === undefined) {
      targets.set(index, { key });
      continue;
    }
    const process = after.elements[key as keyof typeof after.elements];
    const steps = declaration.steps.map((step) => {
      if (step.id !== undefined) return step.id;
      if (process?.kind !== "process") return undefined;
      const matches = process.steps.filter(
        (s) => normalizedName(s.name ?? "") === normalizedName(step.name),
      );
      return matches.length === 1 ? matches[0]?.id : undefined;
    });
    targets.set(index, { key, steps });
  }
  return targets;
}
