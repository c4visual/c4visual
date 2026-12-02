// A planner's refusal (ADR-0022): an `EditFailure` of `@c4visual/model` instead of a plan.

import type { EditFailure, EditFailureReason, EditParams } from "@c4visual/model";
import type { WorkspaceEdit } from "./text-edit.js";

/** What a planner returns: a complete plan or a refusal, never partial edits. */
export type PlanResult = WorkspaceEdit | EditFailure;

/** An `EditFailure` with its params (element keys, paths and plain values, no prose). */
export function editFailure(reason: EditFailureReason, params: EditParams = {}): EditFailure {
  return { reason, params };
}

/** `true` for a refusal, `false` for a plan (or a reference text). */
export function isEditFailure(result: unknown): result is EditFailure {
  return (
    typeof result === "object" &&
    result !== null &&
    "reason" in result &&
    typeof result.reason === "string" &&
    "params" in result
  );
}
