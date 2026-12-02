// `setDescription` (ADR-0022): sets or removes the `description` of any keyed declaration.

import type { SetDescription } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { statementsOf } from "../declarations.js";
import { editFailure, type PlanResult } from "../failure.js";
import { textLiteral } from "../literals.js";
import { insertStatement, removeNodes, replaceValue } from "../primitives.js";
import { prefixed } from "../snippet.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { declarationToEdit } from "./target.js";

/**
 * - **Set** (`string`): replaces the value of the first `description` statement (the one the
 *   builder reads; repeated ones stay), or inserts `description …` as the block's first statement
 *   (where the example writes it), expanding a brace-less declaration. A value with line breaks
 *   becomes a `"""` text block. No edit if the value is already the same, however it is written.
 * - **Remove** (`null`): removes every `description` statement of the declaration, so no repeat
 *   takes over; nothing to do without one.
 *
 * Departments: the declaration block (with the display name), never a contribution (spec §3,
 * C4V-FILE-004). Duplicates: the first declaration, the one the merge keeps. `not_found` if the
 * key is not declared.
 */
export function planSetDescription(
  linked: Pick<LinkedWorkspace, "files">,
  operation: SetDescription,
): PlanResult {
  const match = declarationToEdit(linked, operation.element);
  if (match === undefined) return editFailure("not_found", { element: operation.element });
  const { file, node } = match;
  const statements = statementsOf(node, ast.isDescriptionStatement);
  return createWorkspaceEdit({
    files: [{ file, edits: descriptionEdits(node, statements, operation.description) }],
  });
}

/** The edits that set (`string`) or remove (`null`) a description; shared with `setElementField`. */
export function descriptionEdits(
  node: AstNode,
  statements: readonly ast.DescriptionStatement[],
  description: string | null,
): TextEdit[] {
  if (description === null) return removeNodes(statements);
  const value = description.replace(/\r\n?/g, "\n");
  const [first] = statements;
  if (first === undefined) {
    return insertStatement(node, prefixed("description ", textLiteral(value)), "start");
  }
  return first.value === value ? [] : replaceValue(first, "value", textLiteral(value));
}
