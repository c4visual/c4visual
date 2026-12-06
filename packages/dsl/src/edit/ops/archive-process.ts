// Archiving and restoring a process (ADR-0022 update 2026-12-06, #272; ADR-0009 update
// 2026-12-06): its `lifecycle` property, `end_of_life` an archived process. The smallest targeted
// edit of the process's `properties` (root invariant 4), in its department file.

import type { ArchiveProcess, RestoreProcess } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isEditFailure, type PlanResult } from "../failure.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { processTarget } from "./metadata.js";
import { propertyEdits } from "./set-element-field.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** The well-known key and the value that archives a process. */
const LIFECYCLE = "lifecycle";
const ARCHIVED = "end_of_life";

/**
 * Archives a process: its first `lifecycle` entry becomes `end_of_life`, else one is added to its
 * first `properties` block, else a `properties` block goes after its statements (before its lanes
 * and steps, `statementAnchor`). The process must be declared in its department's file
 * (`not_department_owned`, `not_found`, `wrong_kind`). Idempotent.
 */
export function planArchiveProcess(linked: Workspace, operation: ArchiveProcess): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  return createWorkspaceEdit({
    files: [{ file: match.file, edits: propertyEdits(match.node, LIFECYCLE, ARCHIVED) }],
  });
}

/**
 * Restores an archived process: when its first `lifecycle` entry (the one the builder reads) says
 * `end_of_life`, every `lifecycle` entry goes, and a `properties` block left empty with it; any
 * other process is left as it is (no edit). `lifecycle_until` stays. Failures as
 * `planArchiveProcess`. Idempotent.
 */
export function planRestoreProcess(linked: Workspace, operation: RestoreProcess): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  const first = match.node.statements
    .filter(ast.isPropertiesStatement)
    .flatMap((block) => block.entries)
    .find((entry) => entry.key === LIFECYCLE);
  const edits = first?.value === ARCHIVED ? propertyEdits(match.node, LIFECYCLE, null) : [];
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}
