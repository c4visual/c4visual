// `setProcessBpmn` (ADR-0022, spec §13): the BPMN file of a process, written relative to the
// declaring `.c4v` file.

import { isSafeWorkspacePath, type SetProcessBpmn } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { resolveRelativePath } from "../../model-builder.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { type InsertAnchor, insertStatement, removeNodes, replaceValue } from "../primitives.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { processToEdit } from "./process.js";

/**
 * - **Set** (a workspace path): replaces the value of the first `bpmn` statement (the one the
 *   builder reads; no edit if it already resolves to the path, however it is written), else
 *   inserts `bpmn "…"` after `description` and `category`, before the other statements, lanes and
 *   steps (where the example writes it). The value is relative to the `.c4v` file
 *   (`processes/order-to-cash.bpmn`, `../shared/x.bpmn`).
 * - **Remove** (`null`): removes every `bpmn` statement; steps and lanes stay (their ids then
 *   count as DSL ids).
 *
 * `not_found` (`{ element }`) for an undeclared process, (`{ file }`) for a path that is not a
 * safe workspace path.
 */
export function planSetProcessBpmn(
  linked: Pick<LinkedWorkspace, "files">,
  operation: SetProcessBpmn,
): PlanResult {
  const match = processToEdit(linked, operation.process);
  if (isEditFailure(match)) return match;
  const { file, node: process } = match;
  const statements = process.statements.filter(ast.isBpmnStatement);
  if (operation.bpmn === null) {
    return createWorkspaceEdit({
      files: [{ file, edits: removeNodes(statements) }],
    });
  }
  if (!isSafeWorkspacePath(operation.bpmn))
    return editFailure("not_found", { file: operation.bpmn });
  return createWorkspaceEdit({
    files: [{ file, edits: bpmnEdits(file, process, statements[0], operation.bpmn) }],
  });
}

function bpmnEdits(
  file: string,
  process: ast.Process,
  statement: ast.BpmnStatement | undefined,
  path: string,
): TextEdit[] {
  const literal = stringLiteral(relativePath(file, path));
  if (statement === undefined) {
    return insertStatement(process, `bpmn ${literal}`, bpmnAnchor(process));
  }
  return resolveRelativePath(file, statement.value) === path
    ? []
    : replaceValue(statement, "value", literal);
}

/** After the last `description` or `category`, else before the first statement, lane or step. */
function bpmnAnchor(process: ast.Process): InsertAnchor {
  const leading = (statement: AstNode) =>
    ast.isDescriptionStatement(statement) || ast.isCategoryStatement(statement);
  const after = process.statements.filter(leading).at(-1);
  if (after !== undefined) return { after };
  const [first] = process.statements;
  return first === undefined ? "start" : { before: first };
}

/**
 * The path of the workspace file `path` relative to the directory of the workspace file `file`,
 * the inverse of `resolveRelativePath`: `departments/vertrieb/processes/o2c.bpmn` from
 * `departments/vertrieb/vertrieb.c4v` is `processes/o2c.bpmn`.
 */
export function relativePath(file: string, path: string): string {
  const from = file.split("/").slice(0, -1);
  const to = path.split("/");
  let common = 0;
  while (common < from.length && common < to.length - 1 && from[common] === to[common]) common++;
  return [...from.slice(common).map(() => ".."), ...to.slice(common)].join("/");
}
