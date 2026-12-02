// `addMasterData` and `addMasterDataGroup` (ADR-0022, ADR-0032): the import's Stammdaten
// matrix (and later forms) declares catalog master-data objects and their attribute groups. A new
// object goes into the catalog file `promoteLocal` would choose for data (`catalogFileFor`), in
// id order among its `masterData` declarations (`catalogDeclarationEdits`; at the end of
// a file without one); a group goes into its object, as a `group` block or, for the implicit
// group, as object-level statements (spec §8). Each is one insertion.

import type {
  AddMasterData,
  AddMasterDataGroup,
  DataKey,
  EditFailure,
  LandscapeKey,
  OrgKey,
} from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import { findDeclaration } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { type InsertAnchor, insertStatement, statementAnchor } from "../primitives.js";
import { reservedWords } from "../rename.js";
import { blockSnippet, type Snippet, type SnippetLine } from "../snippet.js";
import { suggestId } from "../suggest-id.js";
import { createWorkspaceEdit } from "../text-edit.js";
import {
  catalogInsertion,
  catalogPlace,
  catalogReference,
  catalogReferences,
  newId,
} from "./add-catalog.js";

/**
 * Declares `masterData <id> "<name>" { … }` in the catalog (spec §8) with `key` and `owner` in the
 * example's order (`{}` without them), in the catalog file with the most master and transaction
 * data (else `catalog/masterdata.c4v`, created when missing), beside its id neighbour among the
 * file's `masterData` declarations (at the end of a file without one). Its groups follow with
 * `addMasterDataGroup`; until one lands the object has no leading system (C4V-MD-001, the gate's).
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `data`); taken are the top-level ids
 * of the `data` namespace. A taken `id` fails with `id_taken` (`{ id, element, suggestion }`), a
 * malformed or reserved one with `invalid_id` (`{ id, suggestion }`). `owner` must be a
 * department (`not_found`, `wrong_kind` `{ element }`).
 */
export function planAddMasterData(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddMasterData,
): PlanResult {
  const place = catalogPlace(linked, "data");
  const id = newId(linked, "data", operation, "data");
  if (isEditFailure(id)) return id;

  const body: Snippet[] = [];
  if (operation.key !== undefined) body.push(`key ${stringLiteral(operation.key)}`);
  if (operation.owner !== undefined) {
    const owner = catalogReference(linked, place.site, operation.owner, "OwnerStatement");
    if (isEditFailure(owner)) return owner;
    body.push(`owner ${owner}`);
  }

  const header = `masterData ${id} ${stringLiteral(operation.name)}`;
  return catalogInsertion(
    place,
    { type: "MasterData", id },
    body.length === 0 ? `${header} {}` : blockSnippet(`${header} {`, body),
  );
}

/**
 * Adds an attribute group with its one `leading` system (ADR-0005) to the catalog master-data
 * object `object`, with `maintainedBy`, `consumers` and `attributes` in the example's order:
 *
 * - **With `name`:** `group <id> "<name>" { … }` after the object's last group, else before its
 *   first object-level `consumers` or `attributes` (where the example keeps them), else after its
 *   last statement. The id is `operation.id`, else `suggestId(name)` (prefix `group`); taken are
 *   the object's group ids (`id_taken` `{ id, element, suggestion }`, `invalid_id` as for
 *   `addMasterData`).
 * - **Without `name`:** the object's implicit group, as object-level statements after the
 *   object's last statement. An object whose implicit group has a `leading` already is
 *   `id_taken` (`{ id, element: object }`): the group exists, and a second `leading` would be
 *   C4V-MD-002.
 *
 * An object has either named groups or the implicit group (C4V-MD-005): a named group on an
 * object with object-level `leading` or `maintainedBy` is `wrong_kind` (`{ element: object,
 * groups: "implicit" }`), the implicit group on an object with groups `wrong_kind` (`{ element:
 * object, groups: "named" }`), `groups` naming the style the object has. An `id` without a `name`
 * is `name_required` (`{ id }`).
 *
 * `object` must be a catalog `masterData` (`not_found`, `wrong_kind` `{ element }` for transaction
 * data or a group). References are written from the object (spec §16 kinds): `leading` a system
 * or module, `consumers` systems, modules, containers or assets, `maintainedBy` departments; a
 * `leading` or consumer that is department-scoped (a `local` element or its part) is
 * `depends_on_local` (`{ element: <group key>, local }`), as for `addInterface`. Lists are written
 * each item once. Not idempotent.
 */
export function planAddMasterDataGroup(
  linked: Pick<LinkedWorkspace, "files">,
  operation: AddMasterDataGroup,
): PlanResult {
  const match = findDeclaration(linked, operation.object);
  if (match === undefined) return editFailure("not_found", { element: operation.object });
  const { file, node } = match;
  if (!ast.isMasterData(node)) return editFailure("wrong_kind", { element: operation.object });

  const named = operation.name !== undefined;
  if (!named && operation.id !== undefined) {
    return editFailure("name_required", { id: operation.id });
  }
  const implicitGroup = node.statements.some(
    (statement) => ast.isLeadingStatement(statement) || ast.isMaintainedByStatement(statement),
  );
  if (named && implicitGroup) {
    return editFailure("wrong_kind", { element: operation.object, groups: "implicit" });
  }
  if (!named && node.groups.length > 0) {
    return editFailure("wrong_kind", { element: operation.object, groups: "named" });
  }
  if (!named && node.statements.some(ast.isLeadingStatement)) {
    return editFailure("id_taken", { id: node.name, element: operation.object });
  }

  const id = named ? groupId(node, operation) : undefined;
  if (isEditFailure(id)) return id;
  const group: DataKey = id === undefined ? operation.object : `${operation.object}.${id}`;

  const lines = groupLines(linked, node, operation, group);
  if (isEditFailure(lines)) return lines;

  if (id === undefined) {
    const snippet: SnippetLine[] = lines.map((text) => ({ depth: 0, text }));
    const edits = insertStatement(node, snippet, statementAnchor(node), { multilineBlock: true });
    return createWorkspaceEdit({ files: [{ file, edits }] });
  }
  const snippet = blockSnippet(`group ${id} ${stringLiteral(operation.name ?? "")} {`, lines);
  const edits = insertStatement(node, snippet, groupAnchor(node), { multilineBlock: true });
  return createWorkspaceEdit({ files: [{ file, edits }] });
}

/** The group's statements: `leading`, `maintainedBy`, `consumers`, `attributes` (spec §8). */
function groupLines(
  linked: Pick<LinkedWorkspace, "files">,
  object: ast.MasterData,
  operation: AddMasterDataGroup,
  group: DataKey,
): string[] | EditFailure {
  const lines: string[] = [];
  const leading = catalogReference(linked, object, operation.leading, "LeadingStatement", group);
  if (isEditFailure(leading)) return leading;
  lines.push(`leading ${leading}`);
  const maintainedBy = catalogReferences(
    linked,
    object,
    operation.maintainedBy ?? ([] satisfies OrgKey[]),
    "MaintainedByStatement",
  );
  if (isEditFailure(maintainedBy)) return maintainedBy;
  if (maintainedBy.length > 0) lines.push(`maintainedBy ${maintainedBy.join(", ")}`);
  const consumers = catalogReferences(
    linked,
    object,
    operation.consumers ?? ([] satisfies LandscapeKey[]),
    "ConsumersStatement",
    group,
  );
  if (isEditFailure(consumers)) return consumers;
  if (consumers.length > 0) lines.push(`consumers ${consumers.join(", ")}`);
  const attributes = [...new Set(operation.attributes ?? [])];
  if (attributes.length > 0) lines.push(`attributes ${attributes.map(stringLiteral).join(", ")}`);
  return lines;
}

/** The named group's id: `operation.id` if it is free in the object, else `suggestId(name)`. */
function groupId(object: ast.MasterData, operation: AddMasterDataGroup): string | EditFailure {
  const taken = new Set(object.groups.map((group) => group.name));
  const id = operation.id ?? suggestId(operation.name ?? "", taken, "group");
  const invalid = !isIdentifier(id) || reservedWords().has(id);
  if (!invalid && !taken.has(id)) return id;
  return editFailure(invalid ? "invalid_id" : "id_taken", {
    id,
    ...(invalid ? {} : { element: `${operation.object}.${id}` }),
    suggestion: suggestId(id, taken, "group"),
  });
}

/**
 * Where a new `group` block goes: after the object's last group, else before its first
 * object-level `consumers` or `attributes`, else after its last statement.
 */
function groupAnchor(object: ast.MasterData): InsertAnchor {
  const last = object.groups.at(-1);
  if (last !== undefined) return { after: last };
  const later = object.statements.find(
    (statement) => ast.isConsumersStatement(statement) || ast.isAttributesStatement(statement),
  );
  return later === undefined ? statementAnchor(object) : { before: later };
}
