// `removeDeclaration` (ADR-0022): removes a role or a `local` declaration of a department.

import type { RemoveDeclaration } from "@c4visual/model";
import type { AstNode } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { scopingDepartment } from "../../names.js";
import { findDeclarations } from "../declarations.js";
import { editFailure, type PlanResult } from "../failure.js";
import { removeNodes } from "../primitives.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { isDepartmentFile } from "./department.js";

/**
 * Removes the role or `local` declaration with everything inside it (parts, statements, inner
 * comments), its own-line comments directly above (its doc comment) and a trailing comment on its
 * last line; one adjacent blank line goes with it, so no two blank lines stay in a row
 * (`RemoveOptions.blankLines`). Every copy of a duplicated id goes (C4V-ID-001), so the element is
 * gone; copies in one file go together (`removeNodes`), so copies on one line or next to each
 * other never give overlapping edits.
 *
 * References to it are left as they are: they no longer resolve (C4V-REF-001), so the "no new
 * errors" gate (ADR-0021) refuses a removal that breaks something, and the preview names it.
 *
 * Fails with `not_found`, `not_department_owned` for a catalog element (or a department block
 * outside its folder) and `wrong_kind` for anything else of a department (a part of a local
 * element, a process, the department itself).
 */
export function planRemoveDeclaration(
  linked: Pick<LinkedWorkspace, "files">,
  operation: RemoveDeclaration,
): PlanResult {
  const { element } = operation;
  const matches = findDeclarations(linked, element);
  if (matches.length === 0) return editFailure("not_found", { element });
  const nodes = new Map<string, AstNode[]>();
  for (const { file, node } of matches) {
    const department = scopingDepartment(node);
    if (department === undefined || !isDepartmentFile(file, department.name)) {
      return editFailure(
        ast.isDepartment(node) || ast.isProcess(node) ? "wrong_kind" : "not_department_owned",
        { element },
      );
    }
    const isLocal = node.$container === department && node.$containerProperty === "locals";
    if (!ast.isRole(node) && !isLocal) return editFailure("wrong_kind", { element });
    nodes.set(file, [...(nodes.get(file) ?? []), node]);
  }
  const options = { leadingComments: true, blankLines: "collapse" } as const;
  const files = [...nodes].map(([file, copies]) => ({ file, edits: removeNodes(copies, options) }));
  return createWorkspaceEdit({ files });
}
