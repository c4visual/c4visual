// `removeProcess` (ADR-0022 update 2026-12-06): deletes a department's process, its BPMN file and,
// on request, the own department's references to it.

import { isSafeWorkspacePath, type ProcessKey, type RemoveProcess } from "@c4visual/model";
import { type AstNode, AstUtils } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { resolveRelativePath } from "../../model-builder.js";
import { referenceKey } from "../../names.js";
import { findDeclarations } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { removeListItems, removeNodes } from "../primitives.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { isDepartmentFile } from "./department.js";
import { lostLines, REMOVE_WHOLE, unusedTexts } from "./document-lines.js";
import type { PlanHints } from "./index.js";
import { processTarget } from "./metadata.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * Removes the process declaration with everything inside it (steps, lanes, statements, inner
 * comments), its doc comment and a trailing comment, and one adjacent blank line
 * (`removeNodes` with `leadingComments` and `blankLines: "collapse"`, as `removeDeclaration`);
 * every copy of a duplicated id goes (C4V-ID-001), so the process is gone.
 *
 * The `.bpmn` file the process links (its first `bpmn` statement, as the builder reads it) is
 * deleted when `hints.workspacePaths` holds it and no other process links it: the interview's or
 * the process editor's generated diagram, and a drawn one, which the preview and the review list
 * as a deleted file. A path that is not a safe workspace path to a `.bpmn` file is never deleted.
 *
 * References to the process (other processes' `triggers` and `notTriggers`, the `calls` of their
 * steps) stay and break (C4V-REF-001), so the "no new errors" gate refuses the delete, unless
 * `removeReferences`: then the process leaves the `triggers` and `notTriggers` of every other
 * process in its department's folder (`removeListItems`; a statement it empties goes) and every
 * `calls` naming it goes from their steps (the step stays, also without a statement left). Another
 * department's references stay: that department removes them itself.
 *
 * Fails with `not_found` for an undeclared process, `not_department_owned` for one outside its
 * department's folder, `file_has_errors` as every planner. Not idempotent (`not_found` the
 * second time).
 */
export function planRemoveProcess(
  linked: Workspace,
  operation: RemoveProcess,
  hints: PlanHints,
): PlanResult {
  const key = operation.process;
  const first = processTarget(linked, key);
  if (isEditFailure(first)) return first;
  const copies: { readonly file: string; readonly node: ast.Process }[] = [];
  for (const match of findDeclarations(linked, key)) {
    if (!ast.isProcess(match.node)) continue;
    const department = match.node.$container;
    if (!ast.isDepartment(department) || !isDepartmentFile(match.file, department.name)) {
      return editFailure("not_department_owned", { element: key });
    }
    copies.push({ file: match.file, node: match.node });
  }
  const removed = new Set<AstNode>(copies.map(({ node }) => node));
  const edits = new Map<string, TextEdit[]>();
  const add = (file: string, more: readonly TextEdit[]) => {
    if (more.length > 0) edits.set(file, [...(edits.get(file) ?? []), ...more]);
  };
  const department = (first.node.$container as ast.Department).name;
  const lost = lostLines(linked, department, key, undefined, operation);
  if (isEditFailure(lost)) return lost;
  // Together: a document stands directly after its process, and two removals must not touch.
  const whole = [...copies, ...lost.removed];
  for (const file of new Set(whole.map((copy) => copy.file))) {
    const nodes = whole.filter((copy) => copy.file === file).map(({ node }) => node);
    add(file, removeNodes(nodes, REMOVE_WHOLE));
  }
  for (const [file, lines] of lost.lines) add(file, removeNodes(lines));
  if (operation.removeReferences === true) {
    for (const { file, ast: root } of linked.files) {
      if (isDepartmentFile(file, department)) add(file, referenceEdits(root, key, removed));
    }
  }
  return createWorkspaceEdit({
    files: [...edits].map(([file, fileEdits]) => ({ file, edits: fileEdits })),
    deletes: [
      ...bpmnDeletes(linked, copies, removed, hints),
      ...unusedTexts(linked, lost.removed, hints),
    ],
  });
}

/**
 * The edits that take `key` out of the `triggers` and `notTriggers` of the file's processes and
 * out of their steps' `calls`.
 */
function referenceEdits(root: AstNode, key: ProcessKey, removed: ReadonlySet<AstNode>): TextEdit[] {
  const edits: TextEdit[] = [];
  const emptied: AstNode[] = [];
  for (const node of AstUtils.streamAst(root)) {
    if (!ast.isProcess(node) || removed.has(node)) continue;
    for (const statement of node.statements) {
      if (!ast.isTriggersStatement(statement) && !ast.isNotTriggersStatement(statement)) continue;
      const indices = statement.targets.flatMap((target, index) =>
        referenceKey(target) === key ? [index] : [],
      );
      if (indices.length === 0) continue;
      if (indices.length === statement.targets.length) emptied.push(statement);
      else edits.push(...removeListItems(statement, "targets", indices));
    }
    for (const step of node.steps) {
      for (const statement of step.statements) {
        if (!ast.isCallsStatement(statement)) continue;
        // The parser recovers an unfinished `calls` without its target, whatever the type says.
        const target: ast.CallsStatement["target"] | undefined = statement.target;
        if (target !== undefined && referenceKey(target) === key) emptied.push(statement);
      }
    }
  }
  return [...edits, ...removeNodes(emptied)];
}

/**
 * The `.bpmn` files of the removed copies that the workspace holds and no remaining process
 * links.
 */
function bpmnDeletes(
  linked: Workspace,
  copies: readonly { readonly file: string; readonly node: ast.Process }[],
  removed: ReadonlySet<AstNode>,
  hints: PlanHints,
): string[] {
  const paths = hints.workspacePaths;
  if (paths === undefined) return [];
  const candidates = new Set<string>();
  for (const { file, node } of copies) {
    const path = bpmnPath(file, node);
    if (path !== undefined && paths.has(path)) candidates.add(path);
  }
  if (candidates.size === 0) return [];
  for (const { file, ast: root } of linked.files) {
    for (const node of AstUtils.streamAst(root)) {
      if (!ast.isProcess(node) || removed.has(node)) continue;
      const path = bpmnPath(file, node);
      if (path !== undefined) candidates.delete(path);
    }
  }
  return [...candidates];
}

/** The workspace path of the process's `.bpmn` file, if it names a safe one. */
function bpmnPath(file: string, process: ast.Process): string | undefined {
  const statement = process.statements.find(ast.isBpmnStatement);
  if (statement === undefined) return undefined;
  const path = resolveRelativePath(file, statement.value);
  return isSafeWorkspacePath(path) && path.endsWith(".bpmn") ? path : undefined;
}
