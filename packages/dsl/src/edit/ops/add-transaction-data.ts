// `addTransactionData` and `setOrigin` (ADR-0022, ADR-0032 update 2026-11-14): the import's
// Stammdaten sheet (and later forms) declares catalog transaction data (Bewegungsdaten) and sets
// the system where its records are created. A new object goes into the catalog file
// `promoteLocal` would choose for data (`catalogFileFor`), in id order among its
// `transactionData` declarations (`catalogDeclarationEdits`; at the end of a file without
// one); `origin` replaces the first `origin` statement or is inserted. Each is one edit.

import type { AddTransactionData, SetOrigin } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { referenceKey } from "../../names.js";
import { statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import type { InsertAnchor } from "../primitives.js";
import { blockSnippet } from "../snippet.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { catalogInsertion, catalogPlace, catalogReference, newId } from "./add-catalog.js";
import { scalar } from "./metadata.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * Declares `transactionData <id> "<name>" { origin <system> }` in the catalog (spec §8; `{}`
 * without an origin), in the catalog file with the most master and transaction data (else
 * `catalog/masterdata.c4v`, created when missing), beside its id neighbour among the file's
 * `transactionData` declarations (at the end of a file without one).
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `data`); taken are the top-level ids
 * of the `data` namespace. A taken `id` fails with `id_taken` (`{ id, element, suggestion }`), a
 * malformed or reserved one with `invalid_id` (`{ id, suggestion }`). `origin` must be a system
 * or module (`not_found`, `wrong_kind` `{ element }`); a department-scoped one (a `local` element
 * or its part) is `depends_on_local` (`{ element, local }`). Not idempotent.
 */
export function planAddTransactionData(
  linked: Workspace,
  operation: AddTransactionData,
): PlanResult {
  const place = catalogPlace(linked, "data");
  const id = newId(linked, "data", operation, "data");
  if (isEditFailure(id)) return id;
  const header = `transactionData ${id} ${stringLiteral(operation.name)}`;
  const declaration = { type: "TransactionData", id } as const;
  if (operation.origin === undefined) return catalogInsertion(place, declaration, `${header} {}`);
  const origin = catalogReference(
    linked,
    place.site,
    operation.origin,
    "OriginStatement",
    `data:${id}`,
  );
  if (isEditFailure(origin)) return origin;
  return catalogInsertion(place, declaration, blockSnippet(`${header} {`, [`origin ${origin}`]));
}

/**
 * Sets the `origin` of the catalog transaction data `data`: the first `origin` statement (the one
 * the builder reads; repeated ones stay) gets the new system, else `origin` goes after the
 * object's `description`, else first in its block (a brace-less declaration gets a block). No
 * edit when it already names the system, however it is written.
 *
 * Refusals: `not_found` (`{ element }`) for an undeclared key, `wrong_kind` (`{ element }`) for a
 * declaration of another kind (master data); `origin` as for `addTransactionData`. Idempotent.
 */
export function planSetOrigin(linked: Workspace, operation: SetOrigin): PlanResult {
  const match = declarationToEdit(linked, operation.data);
  if (match === undefined) return editFailure("not_found", { element: operation.data });
  const { file, node } = match;
  if (!ast.isTransactionData(node)) return editFailure("wrong_kind", { element: operation.data });
  const text = catalogReference(linked, node, operation.origin, "OriginStatement", operation.data);
  if (isEditFailure(text)) return text;
  const statements = statementsOf(node, ast.isOriginStatement);
  const current = statements[0]?.target;
  const edits = scalar(
    node,
    statements,
    "target",
    text,
    "origin",
    current !== undefined && referenceKey(current) === operation.origin,
    originAnchor(node),
  );
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/** Where a new `origin` goes: after the last `description`, else first in the block. */
function originAnchor(node: ast.TransactionData): InsertAnchor {
  const description = statementsOf(node, ast.isDescriptionStatement).at(-1);
  return description === undefined ? "start" : { after: description };
}
