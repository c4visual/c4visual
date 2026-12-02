// Which declaration of a key a planner edits.

import type { ElementKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { type DeclarationMatch, findDeclarations } from "../declarations.js";

/**
 * The declaration whose statements stand for the key's element: the first one by file path, then
 * position (the one the merge keeps, C4V-ID-001); for a department its declaration block, the
 * first block with a display name (contributions may not state `description`, `tags`, …: spec §3,
 * C4V-FILE-004). `undefined` if there is none.
 */
export function declarationToEdit(
  linked: Pick<LinkedWorkspace, "files">,
  key: ElementKey,
): DeclarationMatch | undefined {
  const matches = findDeclarations(linked, key);
  const [first] = matches;
  if (first === undefined || !ast.isDepartment(first.node)) return first;
  return matches.find(({ node }) => ast.isDepartment(node) && node.displayName !== undefined);
}
