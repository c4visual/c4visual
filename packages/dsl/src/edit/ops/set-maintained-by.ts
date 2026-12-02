// `setMaintainedBy` (ADR-0026): a department records that it maintains a Stammdaten group
// (Pflegeverantwortung, spec §8), one item in a group's `maintainedBy`.

import type { EditFailure, OrgKey, SetMaintainedBy } from "@c4visual/model";
import { parseElementKey } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { findDeclaration, findDeclarations, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import {
  addListItem,
  type InsertAnchor,
  insertStatement,
  removeListItems,
  statementAnchor,
} from "../primitives.js";
import { referenceText } from "../reference-text.js";
import { createWorkspaceEdit, type FileEdits } from "../text-edit.js";

/** The block whose statements describe the group, and the file it is in. */
interface GroupBlock {
  readonly file: string;
  /** An attribute group, or a master-data object without groups (its implicit group). */
  readonly node: ast.AttributeGroup | ast.MasterData;
}

/**
 * Adds (`maintains: true`) or removes (`false`) the department in the group's `maintainedBy`.
 * Idempotent, and it touches nothing but that one item:
 * - **Add:** no edit if a `maintainedBy` of the group names the department already. Else it joins
 *   the group's first `maintainedBy` (`addListItem`, the author's separator), or a new
 *   `maintainedBy <department>` goes after the group's last `leading`, else before its first
 *   `consumers` or `attributes` (the order of spec §8), else after its last statement (a
 *   brace-less group is expanded). The department is written with `referenceText`.
 * - **Remove:** the department leaves every `maintainedBy` of the group (`removeListItems`; the
 *   whole statement with its trailing comment when it was the only item); no edit if none names
 *   it. Only resolved items count: the department is declared, so its name resolves.
 *
 * The group is an attribute group or a master-data object without `group` blocks (its implicit
 * group), anywhere: in the catalog or a department's `local masterData` (authorization decides
 * who may edit which file, ADR-0026). Duplicates: the first declaration, the one the merge keeps.
 * Fails with `not_found` (`{ element }`) for an undeclared group or department, `wrong_kind` for a
 * data key that is no group (transaction data, an object with groups) or an org key that is no
 * department, and `shadowed_reference` as `referenceText`.
 */
export function planSetMaintainedBy(
  linked: Pick<LinkedWorkspace, "files">,
  operation: SetMaintainedBy,
): PlanResult {
  const group = groupBlock(linked, operation);
  if (isEditFailure(group)) return group;
  const department = checkDepartment(linked, operation.department);
  if (department !== undefined) return department;
  const { file, node } = group;
  // A `maintainedBy` without items is a syntax error: `planOperation` refuses the file.
  const statements = statementsOf(node, ast.isMaintainedByStatement).filter(
    (statement) => statement.targets.length > 0,
  );
  const names = (statement: ast.MaintainedByStatement) =>
    statement.targets.flatMap((reference, index) =>
      referenceKey(reference) === operation.department ? [index] : [],
    );

  if (!operation.maintains) {
    const files: FileEdits[] = statements.map((statement) => ({
      file,
      edits: removeListItems(statement, "targets", names(statement)),
    }));
    return createWorkspaceEdit({ files });
  }

  if (statements.some((statement) => names(statement).length > 0)) return createWorkspaceEdit();
  const text = referenceText(linked, { node, type: "OrgElement" }, operation.department);
  if (isEditFailure(text)) return text;
  const [first] = statements;
  const edits =
    first === undefined
      ? insertStatement(node, `maintainedBy ${text}`, newStatementAnchor(node))
      : addListItem(first, "targets", text);
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/** The group's block, or why the key names none. */
function groupBlock(
  linked: Pick<LinkedWorkspace, "files">,
  { group }: SetMaintainedBy,
): GroupBlock | EditFailure {
  const match = findDeclaration(linked, group);
  if (match === undefined) return editFailure("not_found", { element: group });
  const { file, node } = match;
  if (ast.isAttributeGroup(node)) return { file, node };
  if (ast.isMasterData(node) && node.groups.length === 0) return { file, node };
  return editFailure("wrong_kind", { element: group });
}

/** `undefined` for a declared department, else the failure. */
function checkDepartment(
  linked: Pick<LinkedWorkspace, "files">,
  key: OrgKey,
): EditFailure | undefined {
  const parsed = parseElementKey(key);
  if (parsed?.namespace !== "org" || parsed.segments.length !== 1) {
    return editFailure("wrong_kind", { element: key });
  }
  const matches = findDeclarations(linked, key);
  if (matches.length === 0) return editFailure("not_found", { element: key });
  return matches.some(({ node }) => ast.isDepartment(node))
    ? undefined
    : editFailure("wrong_kind", { element: key });
}

/** Where a new `maintainedBy` goes: after `leading`, before `consumers`/`attributes`, else last. */
function newStatementAnchor(node: AstNode & { readonly statements: readonly AstNode[] }) {
  const leading = node.statements.filter(ast.isLeadingStatement).at(-1);
  if (leading !== undefined) return { after: leading } satisfies InsertAnchor;
  const later = node.statements.find(
    (statement) => ast.isConsumersStatement(statement) || ast.isAttributesStatement(statement),
  );
  return later === undefined ? statementAnchor(node) : ({ before: later } satisfies InsertAnchor);
}
