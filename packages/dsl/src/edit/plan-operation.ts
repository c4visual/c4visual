// `planOperation` (ADR-0022): one semantic edit operation → a `WorkspaceEdit` of minimal text
// edits, or an `EditFailure`.

import type { EditOperationKind, InterviewOperation } from "@c4visual/model";
import { isSyntaxError } from "../diagnostic.js";
import type { LinkedWorkspace } from "../link.js";
import { editFailure, isEditFailure, type PlanResult } from "./failure.js";
import { type OperationPlanner, PLANNERS, type PlanHints } from "./ops/index.js";
import { planWriteDepartmentText } from "./ops/write-department-text.js";

/**
 * Plans `operation` on the linked workspace (`linkWorkspace` or a workspace session): the planner
 * of its variant in `src/edit/ops/`, which succeeds completely or fails, never with partial edits.
 * Pure and synchronous; the result names the files it edits, creates and deletes and the keys it
 * renames.
 *
 * Fails with `unsupported_operation` (`{ op }`) for a variant without a planner yet, and with
 * `file_has_errors` (`{ file }`) if the plan would edit or delete a file with a syntax error
 * (`isSyntaxError`): its syntax tree is partial, so no edit there is safe. Other reasons come
 * from the planner.
 */
export function planOperation(
  linked: Pick<LinkedWorkspace, "files">,
  operation: InterviewOperation,
  hints: PlanHints = {},
): PlanResult {
  if (operation.op === "writeDepartmentText")
    return planWriteDepartmentText(linked, operation, hints);
  const planner = plannerOf(operation.op);
  if (planner === undefined) return editFailure("unsupported_operation", { op: operation.op });
  const result = planner(linked, operation, hints);
  if (isEditFailure(result)) return result;
  const broken = new Set(
    linked.files
      .filter(({ diagnostics }) => diagnostics.some(({ code }) => isSyntaxError(code)))
      .map(({ file }) => file),
  );
  const touched = [...result.files.map(({ file }) => file), ...result.deletes];
  const file = touched.find((path) => broken.has(path));
  return file === undefined ? result : editFailure("file_has_errors", { file });
}

/** The planner of a variant, typed for it. */
function plannerOf<K extends EditOperationKind>(op: K): OperationPlanner<K> | undefined {
  return PLANNERS[op];
}
