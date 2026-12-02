// `removeStep` (ADR-0022, spec §13): removes a step declaration, the fix of C4V-PR-002 (a step
// whose BPMN id is not in the BPMN file).

import type { RemoveStep } from "@c4visual/model";
import type { LinkedWorkspace } from "../../link.js";
import { isEditFailure, type PlanResult } from "../failure.js";
import { removeNodes } from "../primitives.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { processToEdit } from "./process.js";

/**
 * Removes every step of the process with the id (so no repeat takes over), each with its comment
 * lines directly above; nothing to do without one. `not_found` (`{ element }`) for an undeclared
 * process.
 */
export function planRemoveStep(
  linked: Pick<LinkedWorkspace, "files">,
  operation: RemoveStep,
): PlanResult {
  const match = processToEdit(linked, operation.process);
  if (isEditFailure(match)) return match;
  const { file, node: process } = match;
  const steps = process.steps.filter((step) => step.name === operation.step);
  const edits = removeNodes(steps, { leadingComments: true });
  return createWorkspaceEdit({ files: [{ file, edits }] });
}
