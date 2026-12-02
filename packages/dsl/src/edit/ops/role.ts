// `addRole` and `updateRole` (ADR-0022): a department's roles (spec §12; no personal names).

import type { AddRole, EditFailure, ElementKey, UpdateRole, Usage } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import { findDeclaration, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral, textLiteral } from "../literals.js";
import { insertStatement, removeNodes, replaceValue, statementAnchor } from "../primitives.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, prefixed, type Snippet } from "../snippet.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { departmentDeclarationPlace } from "./declaration-place.js";
import { departmentBlocks, isDepartmentFile, takenRoleIds, usageTargetText } from "./department.js";

/**
 * Declares `role <id> "<name>"` at its same-kind ID neighbour, else the named declaration
 * fallback (`departmentDeclarationPlace`), without moving existing author text. Brace-less without
 * `count`, `description` and `uses`; else a block in the order the example writes it:
 * `description`, `count`, then one `uses` per purpose (first appearance first, a target once per
 * purpose).
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `role`). Taken are the department's
 * roles and `local` ids and the bare names its steps' and lanes' `role` resolve today
 * (`takenRoleIds`); a taken `id` fails with `id_taken`, a malformed or reserved one with
 * `invalid_id` (`{ id, suggestion }`).
 * `not_found` without a department declaration; usage targets fail like `addUsage`.
 */
export function planAddRole(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddRole,
): PlanResult {
  const department = departmentBlocks(linked, operation.department);
  if (isEditFailure(department)) return department;
  const { declaration } = department;
  if (declaration === undefined) {
    return editFailure("not_found", { element: operation.department });
  }
  const taken = takenRoleIds(department);
  const id = operation.id ?? suggestId(operation.name, taken, "role");
  if (taken.has(id) || reservedWords().has(id) || !isIdentifier(id)) {
    return editFailure(!isIdentifier(id) || reservedWords().has(id) ? "invalid_id" : "id_taken", {
      id,
      suggestion: suggestId(id, taken, "role"),
    });
  }

  const body: Snippet[] = [];
  if (operation.description !== undefined) {
    body.push(prefixed("description ", textLiteral(operation.description.replace(/\r\n?/g, "\n"))));
  }
  if (operation.count !== undefined) body.push(`count ${operation.count}`);
  const uses = usesStatements(linked, declaration.node, operation.uses ?? []);
  if (isEditFailure(uses)) return uses;
  body.push(...uses);

  const header = `role ${id} ${stringLiteral(operation.name)}`;
  const snippet = body.length === 0 ? header : blockSnippet(`${header} {`, body);
  const { block, anchor } = departmentDeclarationPlace(department, declaration, "role", id);
  return createWorkspaceEdit({
    files: [
      {
        file: block.file,
        edits: insertStatement(block.node, snippet, anchor, { multilineBlock: true }),
      },
    ],
  });
}

/**
 * Changes the role's display name (`name`) and head count (`count`; `null` removes every
 * `count` statement, so no repeat takes over). The first `count` is the one the builder reads; a
 * missing one is inserted after the role's last `count`, else its last statement, expanding a
 * brace-less role. No edit for the same values. `not_found` if the role is not declared.
 */
export function planUpdateRole(
  linked: Pick<LinkedWorkspace, "files">,
  operation: UpdateRole,
): PlanResult {
  const match = findDeclaration(linked, operation.role);
  if (match === undefined || !ast.isRole(match.node)) {
    return editFailure("not_found", { element: operation.role });
  }
  const role = match.node;
  if (!isDepartmentFile(match.file, role.$container.name)) {
    return editFailure("not_department_owned", { element: operation.role });
  }
  const edits: TextEdit[] = [];
  if (operation.name !== undefined && operation.name !== role.displayName) {
    edits.push(...replaceValue(role, "displayName", stringLiteral(operation.name)));
  }
  if (operation.count !== undefined) edits.push(...countEdits(role, operation.count));
  return createWorkspaceEdit({ files: [{ file: match.file, edits }] });
}

function countEdits(role: ast.Role, count: number | null): TextEdit[] {
  const statements = statementsOf(role, ast.isCountStatement);
  if (count === null) return removeNodes(statements);
  const [first] = statements;
  if (first === undefined) {
    return insertStatement(role, `count ${count}`, statementAnchor(role, ast.isCountStatement));
  }
  return first.value === count ? [] : replaceValue(first, "value", String(count));
}

/**
 * The `uses` lines of a new declaration in `department`: one per purpose, in the order the
 * purposes first appear, each target once per statement.
 */
export function usesStatements(
  linked: Pick<LinkedWorkspace, "files">,
  department: ast.Department,
  usages: readonly Usage[],
): string[] | EditFailure {
  const groups = new Map<string | undefined, ElementKey[]>();
  for (const { target, purpose } of usages) {
    const targets = groups.get(purpose) ?? [];
    if (!targets.includes(target)) targets.push(target);
    groups.set(purpose, targets);
  }
  const lines: string[] = [];
  for (const [purpose, targets] of groups) {
    const texts: string[] = [];
    for (const target of targets) {
      const text = usageTargetText(linked, department, target);
      if (isEditFailure(text)) return text;
      texts.push(text);
    }
    const suffix = purpose === undefined ? "" : ` ${stringLiteral(purpose)}`;
    lines.push(`uses ${texts.join(", ")}${suffix}`);
  }
  return lines;
}
