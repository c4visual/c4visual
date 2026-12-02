// Where a declaration stands for the review queue's `mapLocal` and `promoteLocal`: a department's
// `local` declaration, or a top-level catalog declaration.

import type { EditFailure, ElementKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { type KeyedDeclaration, pathOwner, scopingDepartment } from "../../names.js";
import { findDeclarations } from "../declarations.js";
import { editFailure } from "../failure.js";

/** A `local` declaration: one of a department block's `locals`. */
export function isLocalDeclaration(
  node: KeyedDeclaration,
): node is ast.System | ast.Interface | ast.MasterData | ast.TransactionData {
  return ast.isDepartment(node.$container) && node.$containerProperty === "locals";
}

/** A top-level declaration outside every department (a part's or a local's path has an owner). */
export function isCatalogDeclaration(node: KeyedDeclaration): boolean {
  return pathOwner(node) === undefined && scopingDepartment(node) === undefined;
}

/**
 * The refusal of a map or promote whose local `key` is declared more than once (C4V-ID-001): the
 * plan would delete or move only the first copy (the one the merge keeps), and the next copy would
 * take over the key with what it declares, so neither plan guesses which copy counts.
 * `duplicate_declaration` with `element` and `file`, the second copy's file; `undefined` for a key
 * declared once.
 */
export function duplicateLocal(
  linked: Pick<LinkedWorkspace, "files">,
  key: ElementKey,
): EditFailure | undefined {
  const second = findDeclarations(linked, key)[1];
  if (second === undefined) return undefined;
  return editFailure("duplicate_declaration", { element: key, file: second.file });
}
