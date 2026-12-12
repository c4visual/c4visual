// A process's review status (ADR-0022 update 2026-12-12, #402; ADR-0009 update 2026-12-12): its
// `review_status` property. The smallest targeted edit of the process's `properties` (root
// invariant 4), in its department file.

import type { SetProcessReviewStatus } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { processTarget } from "./metadata.js";
import { propertyEdits } from "./set-element-field.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** The well-known key of the review status. */
const REVIEW_STATUS = "review_status";

/**
 * Sets or removes a process's review status: its first `review_status` entry takes the new value,
 * else one is added to its first `properties` block, else a `properties` block goes after its
 * statements (before its lanes and steps); `null` removes every entry, and a `properties` block
 * left empty with it. The process must be declared in its department's file
 * (`not_department_owned`, `not_found`, `wrong_kind`) and must not be archived: a first
 * `lifecycle` entry `end_of_life` refuses with `archived_process` (`{ process }`). Idempotent.
 */
export function planSetProcessReviewStatus(
  linked: Workspace,
  operation: SetProcessReviewStatus,
): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  const lifecycle = match.node.statements
    .filter(ast.isPropertiesStatement)
    .flatMap((block) => block.entries)
    .find((entry) => entry.key === "lifecycle");
  if (lifecycle?.value === "end_of_life") {
    return editFailure("archived_process", { process: operation.process });
  }
  return createWorkspaceEdit({
    files: [
      { file: match.file, edits: propertyEdits(match.node, REVIEW_STATUS, operation.status) },
    ],
  });
}
