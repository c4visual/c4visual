// `setLanePerformer` (ADR-0022, spec §13): who works in a BPMN lane, or the lane link removed.

import type { EditFailure, PerformerKey, SetLanePerformer } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { declarationKeyword, referenceKey } from "../../names.js";
import { type ReferencePosition, statementPosition } from "../../reference-positions.js";
import { findDeclaration } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { insertStatement, removeNode, removeNodes, replaceValue } from "../primitives.js";
import type { ReferenceType } from "../reference-text.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { bpmnIdText, processToEdit } from "./process.js";
import { checkedReference } from "./reference.js";

/** The lane statement for each kind of performer (spec §13: exactly one of them). */
const PERFORMER_STATEMENTS: Readonly<
  Record<
    string,
    {
      readonly keyword: "role" | "actor" | "department";
      readonly type: ReferenceType;
      readonly position: ReferencePosition;
      readonly is: (node: AstNode) => boolean;
    }
  >
> = {
  role: {
    keyword: "role",
    type: "Performer",
    position: statementPosition("RoleStatement", "lane"),
    is: ast.isRoleStatement,
  },
  actor: {
    keyword: "actor",
    type: "ArchitectureElement",
    position: statementPosition("ActorStatement"),
    is: ast.isActorStatement,
  },
  department: {
    keyword: "department",
    type: "OrgElement",
    position: statementPosition("DepartmentStatement"),
    is: ast.isDepartmentStatement,
  },
};

/**
 * - **Set** (a role, actor or department): the lane's statement becomes `role`, `actor` or
 *   `department` with the reference (kept when it already names the key; replaced, or swapped for
 *   the other keyword). A missing lane is declared as `lane <id> { role … }` after the last lane,
 *   else before the first step, else at the end of the process; an id outside the identifier
 *   syntax is written as a string.
 * - **Remove** (`null`): removes every lane with the id and its comment lines above; nothing to
 *   do without one.
 *
 * The first lane with the id is the one edited. `not_found` (`{ element }`) for an undeclared
 * process or performer, `wrong_kind` for another kind than role, actor or department,
 * `shadowed_reference` as `referenceText`.
 */
export function planSetLanePerformer(
  linked: Pick<LinkedWorkspace, "files">,
  operation: SetLanePerformer,
): PlanResult {
  const match = processToEdit(linked, operation.process);
  if (isEditFailure(match)) return match;
  const { file, node: process } = match;
  const lanes = process.lanes.filter((lane) => lane.name === operation.lane);
  if (operation.performer === null) {
    const edits = removeNodes(lanes, { leadingComments: true });
    return createWorkspaceEdit({ files: [{ file, edits }] });
  }
  const edits = performerEdits(linked, process, lanes[0], operation.lane, operation.performer);
  if (isEditFailure(edits)) return edits;
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

function performerEdits(
  linked: Pick<LinkedWorkspace, "files">,
  process: ast.Process,
  lane: ast.Lane | undefined,
  id: string,
  key: PerformerKey,
): TextEdit[] | EditFailure {
  const declaration = findDeclaration(linked, key);
  if (declaration === undefined) return editFailure("not_found", { element: key });
  const keyword = declarationKeyword(declaration.node) ?? "";
  const kind = Object.hasOwn(PERFORMER_STATEMENTS, keyword)
    ? PERFORMER_STATEMENTS[keyword]
    : undefined;
  if (kind === undefined) return editFailure("wrong_kind", { element: key });
  const text = checkedReference(
    linked,
    { node: lane ?? process, type: kind.type },
    key,
    kind.position,
  );
  if (isEditFailure(text)) return text;
  const statement = `${kind.keyword} ${text}`;
  if (lane === undefined) {
    return insertStatement(
      process,
      `lane ${bpmnIdText(id)} { ${statement} }`,
      newLaneAnchor(process),
    );
  }
  const performer = lane.performer;
  if (performer === undefined) return insertStatement(lane, statement, "start");
  if (!kind.is(performer)) {
    return [...removeNode(performer), ...insertStatement(lane, statement, { after: performer })];
  }
  if (performer.target !== undefined && referenceKey(performer.target) === key) return [];
  return replaceValue(performer, "target", text);
}

/** After the last lane, else before the first step, else at the end of the process. */
function newLaneAnchor(process: ast.Process) {
  const lane = process.lanes.at(-1);
  if (lane !== undefined) return { after: lane };
  const step = process.steps[0];
  return step === undefined ? ("end" as const) : { before: step };
}
