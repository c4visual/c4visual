// `addUsage` and `removeUsage` (ADR-0022): "Wer nutzt was", the `uses` of a department or one of
// its roles (spec §12).

import type { AddUsage, RemoveUsage } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import {
  addListItem,
  insertAfterValue,
  insertStatement,
  removeListItems,
  statementAnchor,
} from "../primitives.js";
import { createWorkspaceEdit, type FileEdits } from "../text-edit.js";
import { isUsageOf, type UsesHolder, usageTargetText, usesHolder } from "./department.js";

/** A `uses` statement of the holder and the file it is in. */
interface UsesMatch {
  readonly file: string;
  readonly statement: ast.UsesStatement;
}

/**
 * Adds `target` to the `uses` of a department (any of its files) or a role. Idempotent:
 * - **Used already:** no edit when a statement with the same purpose has the target; without a
 *   `purpose`, when any statement has it.
 * - **Gets a purpose:** a statement without purpose that has the target gets the purpose when the
 *   target is all it has (`uses dms` → `uses dms "Verträge"`); else the target moves from it to
 *   the purpose's statement.
 * - **Else** the target is appended to the first statement with the same purpose (the author's
 *   separator), or a new `uses` goes after the holder's last `uses` (in whichever of the
 *   department's files), else after the last statement of the role or the department's
 *   declaration (a brace-less role is expanded).
 *
 * The target must be a system, module, container or asset (`wrong_kind`, spec §16), written with
 * `referenceText`. `not_found` for an undeclared holder or target; department files only.
 */
export function planAddUsage(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddUsage,
): PlanResult {
  const holder = usesHolder(linked, operation.by);
  if (isEditFailure(holder)) return holder;
  const site = holder.target.node as ast.Department | ast.Role;
  const text = usageTargetText(linked, site, operation.target);
  if (isEditFailure(text)) return text;
  const { purpose, target } = operation;
  const statements = usesOf(holder.blocks);
  const hasTarget = ({ statement }: UsesMatch) =>
    statement.targets.some((reference) => isUsageOf(reference, target));

  const files: FileEdits[] = [];
  if (purpose === undefined) {
    if (statements.some(hasTarget)) return createWorkspaceEdit();
  } else {
    if (statements.some((match) => match.statement.purpose === purpose && hasTarget(match))) {
      return createWorkspaceEdit();
    }
    const bare = statements.find(
      (match) => match.statement.purpose === undefined && hasTarget(match),
    );
    if (bare !== undefined) {
      const { file, statement } = bare;
      const indexes = statement.targets.flatMap((reference, index) =>
        isUsageOf(reference, target) ? [index] : [],
      );
      if (indexes.length === statement.targets.length) {
        const edits = insertAfterValue(statement, "targets", stringLiteral(purpose));
        return createWorkspaceEdit({ files: [{ file, edits }] });
      }
      files.push({ file, edits: removeListItems(statement, "targets", indexes) });
    }
  }

  files.push(usageAddition(holder, text, purpose));
  return createWorkspaceEdit({ files });
}

/**
 * The edit that adds the reference text `text` to the holder's `uses` with `purpose`, for a
 * target none of its statements with that purpose has: appended to the first statement with the
 * same purpose (the author's separator), else a new `uses` after the holder's last `uses` (in
 * whichever of the department's files), else after the last statement of the role or the
 * department's declaration (a brace-less role is expanded). `addLocalSystem` writes its `usedBy`
 * with it.
 */
export function usageAddition(
  holder: UsesHolder,
  text: string,
  purpose: string | undefined,
): FileEdits {
  const statements = usesOf(holder.blocks);
  const same = statements.find((match) => match.statement.purpose === purpose);
  if (same !== undefined) {
    return { file: same.file, edits: addListItem(same.statement, "targets", text) };
  }
  const line = `uses ${text}${purpose === undefined ? "" : ` ${stringLiteral(purpose)}`}`;
  const last = statements.at(-1);
  if (last !== undefined) {
    const block = last.statement.$container;
    return { file: last.file, edits: insertStatement(block, line, { after: last.statement }) };
  }
  const { file, node } = holder.target;
  return { file, edits: insertStatement(node, line, statementAnchor(node)) };
}

/**
 * Removes `target` from every `uses` of a department (all its files, not its roles) or a role:
 * the item with its separator, or the whole statement when it was the only target (with its
 * trailing comment). `not_found` (`{ element, target }`) if no statement has the target.
 */
export function planRemoveUsage(
  linked: Pick<LinkedWorkspace, "files">,
  operation: RemoveUsage,
): PlanResult {
  const holder = usesHolder(linked, operation.by);
  if (isEditFailure(holder)) return holder;
  const files: FileEdits[] = [];
  for (const { file, statement } of usesOf(holder.blocks)) {
    const indexes = statement.targets.flatMap((reference, index) =>
      isUsageOf(reference, operation.target) ? [index] : [],
    );
    if (indexes.length > 0)
      files.push({ file, edits: removeListItems(statement, "targets", indexes) });
  }
  if (files.length === 0) {
    return editFailure("not_found", { element: operation.by, target: operation.target });
  }
  return createWorkspaceEdit({ files });
}

/** The `uses` statements of the holder's blocks, block by block in source order. */
function usesOf(blocks: readonly DeclarationMatch[]): UsesMatch[] {
  return blocks.flatMap(({ file, node }) =>
    statementsOf(node, ast.isUsesStatement).map((statement) => ({ file, statement })),
  );
}
