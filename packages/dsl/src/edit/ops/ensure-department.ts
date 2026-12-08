// `ensureDepartment` (ADR-0022): makes sure a department is declared, so a KeyUser's first edit
// of a new department has a file to go to.

import { type EnsureDepartment, isPortablePathSegment, parseElementKey } from "@c4visual/model";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { isIdentifier } from "../../names.js";
import { findDeclaration, findDeclarations } from "../declarations.js";
import { editFailure, isEditFailure, type PlanResult } from "../failure.js";
import { stringLiteral } from "../literals.js";
import { appendDeclaration, insertAfterValue } from "../primitives.js";
import { reservedWords } from "../rename.js";
import { createWorkspaceEdit } from "../text-edit.js";
import { departmentBlocks } from "./department.js";

/**
 * - **Declared** (a block with a display name in `departments/<id>/`): nothing to do; the
 *   declaration keeps its name.
 * - **Missing:** creates `departments/<id>/<id>.c4v` with `department <id> "<name>" {}`.
 * - **Only contributed** (blocks without a display name, C4V-FILE-003): the first block gets the
 *   name, which makes it the declaration. If `<id>.c4v` exists without a block of the department,
 *   the declaration is appended to it.
 *
 * Fails with `not_department_owned` for a department declared outside `departments/<id>/`, with
 * `wrong_kind` for an org key that is no department (`org:werk_a`, a site; a dotted
 * key), `invalid_id` (`{ id }`) for a reserved/malformed id, and `id_taken`
 * (`{ id, element }`, C4V-ID-003) for the id of a top-level element or data object.
 *
 * An id that is a Windows device name (`con`, `prn`, `aux`, `nul`, `com1`-`com9`, `lpt1`-`lpt9`, in
 * any letter case) is `invalid_id` too when the department is not declared yet: its
 * folder `departments/<id>/` could not be checked out on Windows (`isPortablePathSegment`), and
 * the save would refuse the path later. A department that already has such an id stays editable
 * by the other operations.
 */
export function planEnsureDepartment(
  linked: Pick<LinkedWorkspace, "files">,
  operation: EnsureDepartment,
): PlanResult {
  const key = operation.department;
  const candidate = /^org:([^.]+)$/.exec(key)?.[1];
  if (candidate !== undefined && (!isIdentifier(candidate) || reservedWords().has(candidate))) {
    return editFailure("invalid_id", { id: candidate });
  }
  const parsed = parseElementKey(key);
  const id = parsed?.segments.length === 1 ? parsed.segments[0] : undefined;
  if (parsed?.namespace !== "org" || id === undefined || !isIdentifier(id)) {
    return editFailure("wrong_kind", { element: key });
  }
  const existing = findDeclarations(linked, key);
  if (existing.some(({ node }) => !ast.isDepartment(node))) {
    return editFailure("wrong_kind", { element: key });
  }
  const department = departmentBlocks(linked, key);
  if (!isEditFailure(department) && department.declaration !== undefined) {
    return createWorkspaceEdit();
  }
  // Declared outside `departments/<id>/` (C4V-FILE-001/002): a second declaration would only add
  // C4V-FILE-003, so this is refused as for every department operation.
  const declaredElsewhere = existing.some(
    ({ node }) => ast.isDepartment(node) && node.displayName !== undefined,
  );
  if (
    declaredElsewhere ||
    (isEditFailure(department) && department.reason === "not_department_owned")
  ) {
    return editFailure("not_department_owned", { element: key });
  }
  // The department gets the folder `departments/<id>/`, which Windows cannot create for a device
  // name: git refuses the checkout of the whole tree there.
  if (!isPortablePathSegment(id)) return editFailure("invalid_id", { id });
  // A department id must not be a top-level element's or data object's (C4V-ID-003: `<id>.x`
  // paths would clash).
  for (const element of [`element:${id}`, `data:${id}`] as const) {
    if (findDeclaration(linked, element) !== undefined) {
      return editFailure("id_taken", { id, element });
    }
  }

  const name = stringLiteral(operation.name);
  const contribution = isEditFailure(department) ? undefined : department.blocks[0];
  if (contribution !== undefined) {
    return createWorkspaceEdit({
      files: [
        {
          file: contribution.file,
          // No block has a display name (else it would be the declaration).
          edits: insertAfterValue(contribution.node, "name", name),
        },
      ],
    });
  }
  const file = `departments/${id}/${id}.c4v`;
  const declaration = `department ${id} ${name} {}`;
  const parsedFile = linked.files.find((candidate) => candidate.file === file);
  if (parsedFile === undefined) {
    return createWorkspaceEdit({ creates: [{ file, text: `${declaration}\n` }] });
  }
  // The file exists but holds no block of the department: the declaration goes at its end.
  return createWorkspaceEdit({
    files: [{ file, edits: appendDeclaration(parsedFile.ast, declaration) }],
  });
}
