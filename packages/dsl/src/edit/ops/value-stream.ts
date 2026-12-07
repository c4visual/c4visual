// The value stream operations (ADR-0043, spec 1.3; ADR-0022 update 2026-12-05): a catalog value
// stream with its stages, a stage added to one, a process's place on a stream and its hand-offs
// (`triggers`, `notTriggers`). Each is the smallest targeted edit (root invariant 4).

import type {
  AddFollowUp,
  AddStage,
  AddValueStream,
  DeclineHandOff,
  EditFailure,
  ProcessKey,
  RemoveFollowUp,
  SetProcessStage,
  ValueStreamKey,
} from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier, referenceKey } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { childrenOf, type DeclarationMatch, findDeclaration } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import {
  addListItem,
  type InsertAnchor,
  insertStatement,
  removeListItems,
  removeNodes,
  replaceNode,
  replaceNodes,
} from "../primitives.js";
import { reservedWords } from "../rename.js";
import { blockSnippet } from "../snippet.js";
import { sourceTextOf, spanOf } from "../source-text.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit, type TextEdit } from "../text-edit.js";
import { catalogInsertion, catalogPlace, newId } from "./add-catalog.js";
import { descriptionLine } from "./add-local.js";
import { processTarget } from "./metadata.js";
import { checkedReference } from "./reference.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/** A stage id: `id`, else suggested from `name` (prefix `stage`), unique among `taken`. */
function stageId(
  operation: { readonly id?: string; readonly name: string },
  taken: Set<string>,
): string | EditFailure {
  const isTaken = (candidate: string) => taken.has(candidate);
  const id = operation.id ?? suggestId(operation.name, isTaken, "stage");
  if (!isIdentifier(id) || reservedWords().has(id)) {
    return editFailure("invalid_id", { id, suggestion: suggestId(id, isTaken, "stage") });
  }
  if (isTaken(id)) {
    return editFailure("id_taken", { id, suggestion: suggestId(id, isTaken, "stage") });
  }
  taken.add(id);
  return id;
}

/**
 * Declares `valueStream <id> "<name>" { … }` (spec §13, spec 1.3) with its `description` and
 * stages in the given order, in the catalog file with the most value streams (else
 * `catalog/value-streams.c4v`, created when missing), beside its id neighbour. The id is
 * `operation.id`, else `suggestId(name)` (prefix `value_stream`): `id_taken`, `invalid_id`; a
 * stage id twice is `id_taken`. Not idempotent.
 */
export function planAddValueStream(linked: Workspace, operation: AddValueStream): PlanResult {
  const id = newId(linked, "valueStream", operation, "value_stream");
  if (isEditFailure(id)) return id;
  const taken = new Set<string>();
  const stages: string[] = [];
  for (const stage of operation.stages ?? []) {
    const sid = stageId(stage, taken);
    if (isEditFailure(sid)) return sid;
    stages.push(`stage ${sid} ${stringLiteral(stage.name)}`);
  }
  const description = descriptionLine(operation.description);
  const header = `valueStream ${id} ${stringLiteral(operation.name)}`;
  const body = [...(description === undefined ? [] : [description]), ...stages];
  const snippet = body.length === 0 ? `${header} {}` : blockSnippet(`${header} {`, body);
  return catalogInsertion(
    catalogPlace(linked, "valueStream"),
    { type: "ValueStream", id },
    snippet,
  );
}

/** The value stream declaration of `key`, or `not_found` / `wrong_kind`. */
function valueStreamToEdit(
  linked: Workspace,
  key: ValueStreamKey,
): DeclarationMatch<ast.ValueStream> | EditFailure {
  const match = declarationToEdit(linked, key);
  if (match === undefined) return editFailure("not_found", { element: key });
  if (!ast.isValueStream(match.node)) return editFailure("wrong_kind", { element: key });
  return { file: match.file, node: match.node };
}

/**
 * Adds `stage <id> "<name>"` to a value stream (spec 1.3): before `before` (a stage of the same
 * stream: `not_found` when it is undeclared, `wrong_kind` when it is another stream's), else
 * after the stream's last stage, else at the end of its block. The id is unique in the stream
 * (`id_taken`, `invalid_id`). Not idempotent.
 */
export function planAddStage(linked: Workspace, operation: AddStage): PlanResult {
  const stream = valueStreamToEdit(linked, operation.valueStream);
  if (isEditFailure(stream)) return stream;
  const taken = new Set(
    stream.node.stages.map((stage) => stage.name).filter((name) => typeof name === "string"),
  );
  const id = stageId(operation, taken);
  if (isEditFailure(id)) return id;
  let anchor: InsertAnchor;
  if (operation.before !== undefined) {
    const before = findDeclaration(linked, operation.before);
    if (before === undefined) return editFailure("not_found", { element: operation.before });
    if (!ast.isStage(before.node) || before.node.$container !== stream.node) {
      return editFailure("wrong_kind", { element: operation.before });
    }
    anchor = { before: before.node };
  } else {
    const last = stream.node.stages.at(-1);
    anchor = last === undefined ? "end" : { after: last };
  }
  const snippet = `stage ${id} ${stringLiteral(operation.name)}`;
  return createWorkspaceEdit({
    files: [
      {
        file: stream.file,
        edits: insertStatement(stream.node, snippet, anchor, { multilineBlock: true }),
      },
    ],
  });
}

/** The statements a process writes before its hand-offs (spec §13): new ones go after them. */
const BEFORE_HAND_OFFS: readonly ((node: unknown) => boolean)[] = [
  ast.isDescriptionStatement,
  ast.isCategoryStatement,
  ast.isBpmnStatement,
  ast.isCapabilitiesStatement,
  ast.isStageStatement,
  ast.isTriggersStatement,
  ast.isNotTriggersStatement,
];

/** After the process's last statement of `kinds`, else first in its block. */
function anchorAfter(
  process: ast.Process,
  kinds: readonly ((node: unknown) => boolean)[],
): InsertAnchor {
  const last = process.statements.filter((s) => kinds.some((guard) => guard(s))).at(-1);
  return last === undefined ? "start" : { after: last };
}

/**
 * Sets or clears a process's place on one value stream (spec 1.3). Its `stage` lines naming a
 * stage of that stream (also an unresolved one written `<stream>.<stage>`) become one line with
 * the given stage, written where the first of them was (else after `category`, `bpmn`,
 * `capabilities` and the other `stage` lines), or are removed (`stage: null`). The process must
 * be declared in a department file (`not_department_owned`); `stage` must be a stage of
 * `valueStream` (`not_found`, `wrong_kind`). Idempotent.
 */
export function planSetProcessStage(linked: Workspace, operation: SetProcessStage): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  const stream = valueStreamToEdit(linked, operation.valueStream);
  if (isEditFailure(stream)) return stream;
  const streamId = stream.node.name;
  const ofStream = match.node.statements.filter(ast.isStageStatement).filter((statement) => {
    const key = referenceKey(statement.target);
    if (key !== undefined) return key.startsWith(`stage:${streamId}.`);
    return statement.target.$refText.startsWith(`${streamId}.`);
  });
  const edit = (edits: TextEdit[]) => createWorkspaceEdit({ files: [{ file: match.file, edits }] });
  if (operation.stage === null) return edit(removeNodes(ofStream));
  const stage = findDeclaration(linked, operation.stage);
  if (stage === undefined) return editFailure("not_found", { element: operation.stage });
  if (!ast.isStage(stage.node) || stage.node.$container !== stream.node) {
    return editFailure("wrong_kind", { element: operation.stage });
  }
  const text = checkedReference(
    linked,
    { node: match.node, type: "Stage" },
    operation.stage,
    statementPosition("StageStatement"),
  );
  if (isEditFailure(text)) return text;
  const [first, ...rest] = ofStream;
  if (first === undefined) {
    return edit(
      insertStatement(
        match.node,
        `stage ${text}`,
        anchorAfter(match.node, BEFORE_HAND_OFFS.slice(0, 5)),
      ),
    );
  }
  if (rest.length === 0 && referenceKey(first.target) === operation.stage) return edit([]);
  const replaced =
    referenceKey(first.target) === operation.stage ? [] : replaceNode(first, `stage ${text}`);
  return edit([...replaced, ...removeNodes(rest)]);
}

type HandOffStatement = ast.TriggersStatement | ast.NotTriggersStatement;

/**
 * Taking `key` out of every statement of `statements`: the edits of the lists that keep an item
 * (`listEdits`) and the statements that go whole, each one whose every item is `key` (`emptied`,
 * for `removeNodes` or `replaceNodes`).
 */
function withoutTarget(
  statements: readonly HandOffStatement[],
  key: ProcessKey,
): { readonly listEdits: TextEdit[]; readonly emptied: readonly AstNode[] } {
  const emptied: AstNode[] = [];
  const listEdits: TextEdit[] = [];
  for (const statement of statements) {
    const indices = statement.targets.flatMap((target, index) =>
      referenceKey(target) === key ? [index] : [],
    );
    if (indices.length === 0) continue;
    if (indices.length === statement.targets.length) emptied.push(statement);
    else listEdits.push(...removeListItems(statement, "targets", indices));
  }
  return { listEdits, emptied };
}

/**
 * Adds `followUp` to the process's `keyword` list (its first such statement, else a new one after
 * the process's metadata and hand-offs) and takes it out of the other list, so a hint is answered
 * one way. No edit when it is there already and not in the other list. When the new statement
 * would go first in the block and the first child there is an emptied statement inside a line
 * (`{ triggers q }`), it takes that statement's place (`replaceNodes`): an insertion in front of
 * it would land inside its removal, which takes the spaces before it too.
 */
function planHandOff(
  linked: Workspace,
  operation: { readonly process: ProcessKey; readonly followUp: ProcessKey },
  keyword: "triggers" | "notTriggers",
): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  const position = statementPosition(
    keyword === "triggers" ? "TriggersStatement" : "NotTriggersStatement",
  );
  const text = checkedReference(
    linked,
    { node: match.node, type: "Process" },
    operation.followUp,
    position,
  );
  if (isEditFailure(text)) return text;
  const own: HandOffStatement[] =
    keyword === "triggers"
      ? match.node.statements.filter(ast.isTriggersStatement)
      : match.node.statements.filter(ast.isNotTriggersStatement);
  const other: HandOffStatement[] =
    keyword === "triggers"
      ? match.node.statements.filter(ast.isNotTriggersStatement)
      : match.node.statements.filter(ast.isTriggersStatement);
  const named = own.some((statement) =>
    statement.targets.some((target) => referenceKey(target) === operation.followUp),
  );
  const removals = withoutTarget(other, operation.followUp);
  const edit = (edits: TextEdit[]) => createWorkspaceEdit({ files: [{ file: match.file, edits }] });
  let additions: TextEdit[] = [];
  if (!named) {
    const [first] = own;
    if (first !== undefined) additions = addListItem(first, "targets", text);
    else {
      // After the last statement before the hand-offs that stays, so the insertion never touches
      // a statement the removals take away.
      const staying = match.node.statements.filter(
        (s) => BEFORE_HAND_OFFS.some((guard) => guard(s)) && !removals.emptied.includes(s),
      );
      const last = staying.at(-1);
      // None stays: the insertion goes in front of the block's first child. An emptied one
      // inside a line is replaced instead (see above).
      const firstChild = childrenOf(match.node)[0];
      if (
        last === undefined &&
        firstChild !== undefined &&
        removals.emptied.includes(firstChild) &&
        !sourceTextOf(firstChild).startsLine(spanOf(firstChild).start)
      ) {
        return edit([
          ...removals.listEdits,
          ...replaceNodes(removals.emptied, [`${keyword} ${text}`], firstChild),
        ]);
      }
      additions = insertStatement(
        match.node,
        `${keyword} ${text}`,
        last === undefined ? "start" : { after: last },
      );
    }
  }
  return edit([...additions, ...removals.listEdits, ...removeNodes(removals.emptied)]);
}

/**
 * `addFollowUp` (spec 1.3): names `followUp` in the process's `triggers` and takes it out of its
 * `notTriggers`. `followUp` is any department's process (read-only): `not_found`, `wrong_kind`.
 * Idempotent.
 */
export function planAddFollowUp(linked: Workspace, operation: AddFollowUp): PlanResult {
  return planHandOff(linked, operation, "triggers");
}

/** `declineHandOff` (ADR-0043 §5): `notTriggers`, and out of `triggers`. Idempotent. */
export function planDeclineHandOff(linked: Workspace, operation: DeclineHandOff): PlanResult {
  return planHandOff(linked, operation, "notTriggers");
}

/** `removeFollowUp` (spec 1.3): takes `followUp` out of every `triggers`. Idempotent. */
export function planRemoveFollowUp(linked: Workspace, operation: RemoveFollowUp): PlanResult {
  const match = processTarget(linked, operation.process);
  if (isEditFailure(match)) return match;
  const removals = withoutTarget(
    match.node.statements.filter(ast.isTriggersStatement),
    operation.followUp,
  );
  return createWorkspaceEdit({
    files: [{ file: match.file, edits: [...removals.listEdits, ...removeNodes(removals.emptied)] }],
  });
}
