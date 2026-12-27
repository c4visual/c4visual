// `removeStep` (ADR-0022, spec §13): removes a step declaration, the fix of C4V-PR-002 (a step
// whose BPMN id is not in the BPMN file), with the `describes` lines it leaves behind (ADR-0049 §3).

import type { RemoveStep } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isEditFailure, type PlanResult } from "../failure.js";
import { removeNodes } from "../primitives.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { lostLines, REMOVE_WHOLE, unusedTexts } from "./document-lines.js";
import type { PlanHints } from "./index.js";
import { isDrawn, processToEdit } from "./process.js";

/**
 * Removes every step of the process with the id (so no repeat takes over), each with its comment
 * lines directly above; nothing to do without one. `not_found` (`{ element }`) for an undeclared
 * process.
 *
 * The step is gone when the drawing does not have it either: then the `describes` lines of the department's
 * documents that name it go too, also for a drawn task that never had a `step` and has just left the drawing. While the
 * task is drawn, or the drawing cannot be read, they stay. A document that loses its last line stays or goes as
 * the operation says (`LastLineAnswer`), else `documents_unanswered` (`{ documents }`).
 */
export function planRemoveStep(
  linked: Pick<LinkedWorkspace, "files">,
  operation: RemoveStep,
  hints: PlanHints,
): PlanResult {
  const match = processToEdit(linked, operation.process);
  if (isEditFailure(match)) return match;
  const { file, node: process } = match;
  const steps = process.steps.filter((step) => step.name === operation.step);
  const edits = removeNodes(steps, { leadingComments: true });
  const department = process.$container;
  if (!ast.isDepartment(department) || isDrawn(process, operation.step, hints) !== false) {
    return createWorkspaceEdit({ files: [{ file, edits }] });
  }
  const lost = lostLines(linked, department.name, operation.process, operation.step, operation);
  if (isEditFailure(lost)) return lost;
  return createWorkspaceEdit({
    files: [
      { file, edits },
      ...[...lost.lines].map(([path, lines]) => ({ file: path, edits: removeNodes(lines) })),
      ...lost.removed.map((document) => ({
        file: document.file,
        edits: removeNodes([document.node], REMOVE_WHOLE),
      })),
    ],
    deletes: unusedTexts(linked, lost.removed, hints),
  });
}
