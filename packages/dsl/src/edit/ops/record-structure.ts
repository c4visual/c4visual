// `setGrain`, `setPartOf` and `setSnapshot` (ADR-0022 update 2026-11-28, spec §8, spec 1.1): the
// record structure of transaction data, in the catalog or a department's `local` data. Each
// replaces the first statement (the one the builder reads; a repeated one is C4V-SYN-002 and
// stays), inserts one in the example's order, or (`null`) removes every statement of its keyword.

import {
  type DataKey,
  type EditFailure,
  type SetGrain,
  type SetPartOf,
  type SetSnapshot,
  SNAPSHOT_KINDS,
} from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { anchorUpTo, recordReference, TRANSACTION_ORDER } from "./field.js";
import { scalar } from "./metadata.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * Sets the `grain` label of the transaction data `data` (`grain "Eine Zeile je …"`): the first
 * `grain` gets the new text, else one goes after `origin`, `partOf`, `snapshot`, `aliases` and
 * `caveat`, before the fields (the example's order), else first in the block (a brace-less
 * declaration gets a block); `null` removes every `grain`. No edit for the same text. Refusals:
 * `not_found`, `wrong_kind` (`{ element }`: master data, a group). Idempotent.
 */
export function planSetGrain(linked: Workspace, operation: SetGrain): PlanResult {
  const match = transactionData(linked, operation.data);
  if (isEditFailure(match)) return match;
  const { file, node } = match;
  const statements = statementsOf(node, ast.isGrainStatement);
  const edits = scalar(
    node,
    statements,
    "value",
    operation.grain === null ? null : stringLiteral(operation.grain),
    "grain",
    statements[0]?.value === operation.grain,
    anchorUpTo(node, TRANSACTION_ORDER, ast.isGrainStatement),
  );
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/**
 * Sets the `partOf` header of the transaction data `data`: the first `partOf` names the header,
 * else one goes after `origin` (the example's order); `null` removes every `partOf`. The header is
 * written from the declaration (`checkedReference`: `not_found`, `wrong_kind` for no transaction
 * data, `shadowed_reference`); in the catalog, a header that is department-scoped is
 * `depends_on_local` (`{ element, local }`). The data itself as its header is `wrong_kind`
 * (`{ element: partOf }`); a longer cycle is C4V-MD-007, the gate's. No edit when it names the
 * header already, however it is written. Idempotent.
 */
export function planSetPartOf(linked: Workspace, operation: SetPartOf): PlanResult {
  const match = transactionData(linked, operation.data);
  if (isEditFailure(match)) return match;
  const { file, node } = match;
  const statements = statementsOf(node, ast.isHeaderStatement);
  const header = operation.partOf;
  if (header === operation.data) return editFailure("wrong_kind", { element: header });
  const text =
    header === null
      ? null
      : recordReference(linked, node, header, operation.data, "HeaderStatement");
  if (text !== null && isEditFailure(text)) return text;
  const current = statements[0]?.target;
  const edits = scalar(
    node,
    statements,
    "target",
    text,
    "partOf",
    current !== undefined && referenceKey(current) === header,
    anchorUpTo(node, TRANSACTION_ORDER, ast.isHeaderStatement),
  );
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/**
 * Sets `snapshot <kind>` of the transaction data `data` (spec 1.1: `periodic`): the first
 * `snapshot` gets the kind, else one goes after `origin` and `partOf` (the example's order);
 * `null` removes every `snapshot`. `wrong_kind` (`{ snapshot }`) for a kind outside
 * `SNAPSHOT_KINDS`; refusals of the target as `setGrain`. Idempotent.
 */
export function planSetSnapshot(linked: Workspace, operation: SetSnapshot): PlanResult {
  const snapshot = operation.snapshot;
  if (snapshot !== null && !(SNAPSHOT_KINDS as readonly string[]).includes(snapshot)) {
    return editFailure("wrong_kind", { snapshot });
  }
  const match = transactionData(linked, operation.data);
  if (isEditFailure(match)) return match;
  const { file, node } = match;
  const statements = statementsOf(node, ast.isSnapshotStatement);
  const edits = scalar(
    node,
    statements,
    "value",
    snapshot,
    "snapshot",
    statements[0]?.value === snapshot,
    anchorUpTo(node, TRANSACTION_ORDER, ast.isSnapshotStatement),
  );
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/** The transaction data `key` names: `not_found` or `wrong_kind` (`{ element }`). */
function transactionData(
  linked: Workspace,
  key: DataKey,
): DeclarationMatch<ast.TransactionData> | EditFailure {
  const match = declarationToEdit(linked, key);
  if (match === undefined) return editFailure("not_found", { element: key });
  if (!ast.isTransactionData(match.node)) return editFailure("wrong_kind", { element: key });
  return { file: match.file, node: match.node };
}
