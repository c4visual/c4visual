// `addSite`, `addCapability` and `supportCapability` (ADR-0022, ADR-0032 update 2026-11-14): what
// an inventory from zero needs besides systems. The import's systems sheet declares the sites it
// names in the company block; its capabilities sheet declares the capability map (nested by
// `parent`) and writes "supported by" as the `supports` of the systems and modules. Each is one
// insertion that moves no other text.

import type { AddCapability, AddSite, SupportCapability } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { elementKeyOf, referenceKey, scopingDepartment } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { childrenOf, type DeclarationMatch, statementsOf } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { addListItem, type InsertAnchor, insertStatement } from "../primitives.js";
import { blockSnippet, type Snippet } from "../snippet.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { catalogInsertion, catalogPlace, newId } from "./add-catalog.js";
import { descriptionLine } from "./add-local.js";
import { checkedReference } from "./reference.js";
import { declarationToEdit } from "./target.js";

type Workspace = Pick<LinkedWorkspace, "files">;

/**
 * Declares `site <id> "<name>"` (with `city` in a block) in the workspace's one `company` block
 * (spec §6): after its last site, else after its last legal entity, else as the block's last
 * child. The id is `operation.id`, else `suggestId(name)` (prefix `site`); taken are the ids of
 * the `org` namespace (company, legal entities, sites, departments): `id_taken`, `invalid_id`.
 *
 * Refusals: `not_found` (`{ element: "company" }`) for a workspace without a company and
 * `duplicate_declaration` (`{ element }`: the second company) for one with several (C4V-ORG-002):
 * there is no block to choose. Not idempotent.
 */
export function planAddSite(linked: Workspace, operation: AddSite): PlanResult {
  const companies: DeclarationMatch<ast.Company>[] = [];
  for (const { file, ast: root } of linked.files) {
    for (const node of root.declarations) if (ast.isCompany(node)) companies.push({ file, node });
  }
  const [company, second] = companies;
  if (company === undefined) return editFailure("not_found", { element: "company" });
  if (second !== undefined) {
    return editFailure("duplicate_declaration", {
      element: elementKeyOf(second.node) ?? "company",
    });
  }
  const id = newId(linked, "org", operation, "site");
  if (isEditFailure(id)) return id;
  const header = `site ${id} ${stringLiteral(operation.name)}`;
  const snippet: Snippet =
    operation.city === undefined
      ? header
      : blockSnippet(`${header} {`, [`city ${stringLiteral(operation.city)}`]);
  const last = company.node.sites.at(-1) ?? company.node.legalEntities.at(-1);
  const anchor: InsertAnchor = last === undefined ? "end" : { after: last };
  return createWorkspaceEdit({
    files: [
      {
        file: company.file,
        edits: insertStatement(company.node, snippet, anchor, { multilineBlock: true }),
      },
    ],
  });
}

/**
 * Declares `capability <id> "<name>"` (spec §10; with a `description` in a block):
 *
 * - **With `parent`:** inside the parent's block, after its last child capability, else as its
 *   last child; a brace-less parent gets a block.
 * - **Without:** at the top level of the catalog file with the most top-level capabilities (else
 *   `catalog/capabilities.c4v`, created when missing), beside its id neighbour among them.
 *
 * The id is `operation.id`, else `suggestId(name)` (prefix `capability`); capability ids are
 * global, so every capability's id is taken, nested ones too: `id_taken` (`{ id, element,
 * suggestion }`), `invalid_id`. `parent` must be a declared capability (`not_found`,
 * `wrong_kind` `{ element }`). Not idempotent.
 */
export function planAddCapability(linked: Workspace, operation: AddCapability): PlanResult {
  const id = newId(linked, "capability", operation, "capability");
  if (isEditFailure(id)) return id;
  const header = `capability ${id} ${stringLiteral(operation.name)}`;
  const description = descriptionLine(operation.description);
  const snippet: Snippet =
    description === undefined ? header : blockSnippet(`${header} {`, [description]);
  if (operation.parent === undefined) {
    return catalogInsertion(
      catalogPlace(linked, "capability"),
      { type: "Capability", id },
      snippet,
    );
  }
  const parent = declarationToEdit(linked, operation.parent);
  if (parent === undefined) return editFailure("not_found", { element: operation.parent });
  const { file, node } = parent;
  if (!ast.isCapability(node)) return editFailure("wrong_kind", { element: operation.parent });
  const last = node.children.at(-1);
  const anchor: InsertAnchor = last === undefined ? "end" : { after: last };
  return createWorkspaceEdit({
    files: [{ file, edits: insertStatement(node, snippet, anchor, { multilineBlock: true }) }],
  });
}

/** What the example writes before a system's `supports` (spec §7); a module has `description`. */
const BEFORE_SUPPORTS: readonly ((node: unknown) => boolean)[] = [
  ast.isDescriptionStatement,
  ast.isExternalStatement,
  ast.isCategoryStatement,
  ast.isVendorStatement,
  ast.isOwnerStatement,
  ast.isLevelStatement,
  ast.isSitesStatement,
];

/**
 * Adds `capability` to the `supports` of the catalog system or module `element` (spec §7, §10):
 * appended to its first `supports` statement (the author's separator), else a new `supports`
 * after the last of `description`, `external`, `category`, `vendor`, `owner`, `level` and
 * `sites`, else first in the block (a brace-less module gets a block). No edit when a `supports`
 * of the element names the capability already.
 *
 * Refusals: `not_found` (`{ element }`) for an undeclared element or capability, `wrong_kind`
 * (`{ element }`) for an element that is no system or module, for a department's `local` system
 * or its module (the catalog import does not write department files) and for a target that is no
 * capability. Idempotent.
 */
export function planSupportCapability(linked: Workspace, operation: SupportCapability): PlanResult {
  const match = declarationToEdit(linked, operation.element);
  if (match === undefined) return editFailure("not_found", { element: operation.element });
  const { file, node } = match;
  if (!(ast.isSystem(node) || ast.isModule(node)) || scopingDepartment(node) !== undefined) {
    return editFailure("wrong_kind", { element: operation.element });
  }
  const text = checkedReference(
    linked,
    { node },
    operation.capability,
    statementPosition("SupportsStatement"),
  );
  if (isEditFailure(text)) return text;
  const statements = statementsOf(node, ast.isSupportsStatement);
  const supported = statements.some((statement) =>
    statement.targets.some((reference) => referenceKey(reference) === operation.capability),
  );
  if (supported) return createWorkspaceEdit();
  const [first] = statements;
  if (first !== undefined) {
    return createWorkspaceEdit({ files: [{ file, edits: addListItem(first, "targets", text) }] });
  }
  const earlier = childrenOf(node)
    .filter((child) => BEFORE_SUPPORTS.some((guard) => guard(child)))
    .at(-1);
  const anchor: InsertAnchor = earlier === undefined ? "start" : { after: earlier };
  return createWorkspaceEdit({
    files: [{ file, edits: insertStatement(node, `supports ${text}`, anchor) }],
  });
}
