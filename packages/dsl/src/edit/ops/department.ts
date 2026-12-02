// What the department planners share: a department's blocks, the holder of a `uses`, the text of
// a usage target and the ids a new role must not take. KeyUser operations edit department files
// only, never the catalog.

import type { EditFailure, ElementKey, OrgKey, RoleKey } from "@c4visual/model";
import { parseElementKey } from "@c4visual/model";
import { AstUtils, type Reference } from "langium";
import * as ast from "../../generated/ast.js";
import type { LinkedWorkspace } from "../../link.js";
import { declarationKeyword, isIdentifier, referenceKey } from "../../names.js";
import { statementPosition } from "../../reference-positions.js";
import { sourceFileArea } from "../../source-files.js";
import { type DeclarationMatch, findDeclaration, findDeclarations } from "../declarations.js";
import { editFailure, isEditFailure } from "../failure.js";
import { referenceText } from "../reference-text.js";

/** The blocks of one department in its folder (`departments/<id>/`), by file path, then position. */
export interface DepartmentBlocks {
  readonly id: string;
  readonly blocks: readonly DeclarationMatch<ast.Department>[];
  /** The block with the display name (spec §3); `undefined` if there are only contributions. */
  readonly declaration?: DeclarationMatch<ast.Department>;
}

/**
 * The blocks of the department `key`. Fails with `wrong_kind` for an org key that is no
 * department (a site, a legal entity, the company) or a dotted one, `not_found` if no block
 * declares or contributes to it, and `not_department_owned` if every block sits outside its
 * folder (C4V-FILE-001, C4V-FILE-002): KeyUser operations never edit the catalog.
 */
export function departmentBlocks(
  linked: Pick<LinkedWorkspace, "files">,
  key: OrgKey,
): DepartmentBlocks | EditFailure {
  const parsed = parseElementKey(key);
  const id = parsed?.segments.length === 1 ? parsed.segments[0] : undefined;
  if (parsed?.namespace !== "org" || id === undefined)
    return editFailure("wrong_kind", { element: key });
  const matches = findDeclarations(linked, key);
  const departments = matches.filter((match): match is DeclarationMatch<ast.Department> =>
    ast.isDepartment(match.node),
  );
  if (departments.length === 0) {
    return editFailure(matches.length === 0 ? "not_found" : "wrong_kind", { element: key });
  }
  const blocks = departments.filter(({ file }) => isDepartmentFile(file, id));
  if (blocks.length === 0) return editFailure("not_department_owned", { element: key });
  const declaration = blocks.find(({ node }) => node.displayName !== undefined);
  return declaration === undefined ? { id, blocks } : { id, blocks, declaration };
}

/** `true` for a file in the folder of department `id` (spec §3). */
export function isDepartmentFile(file: string, id: string): boolean {
  const area = sourceFileArea(file);
  return area.area === "department" && area.department === id;
}

/** Who a `uses` statement belongs to: a department (all its blocks) or one of its roles. */
export interface UsesHolder {
  /** The blocks whose own `uses` statements count, in the merge's order (spec §14). */
  readonly blocks: readonly DeclarationMatch[];
  /** Where a new `uses` statement goes when there is none to join. */
  readonly target: DeclarationMatch;
}

/**
 * The holder of `uses` for `by`: a role (its first declaration) or a department (its blocks in
 * its folder; a new statement goes into its declaration). `not_found` if `by` is not declared
 * (or a department only contributed), `wrong_kind` for another kind (`departmentBlocks`),
 * `not_department_owned` outside a department folder.
 */
export function usesHolder(
  linked: Pick<LinkedWorkspace, "files">,
  by: OrgKey | RoleKey,
): UsesHolder | EditFailure {
  if (by.startsWith("role:")) {
    const role = findDeclaration(linked, by);
    if (role === undefined || !ast.isRole(role.node))
      return editFailure("not_found", { element: by });
    const department = role.node.$container.name;
    if (!isDepartmentFile(role.file, department)) {
      return editFailure("not_department_owned", { element: by });
    }
    return { blocks: [role], target: role };
  }
  const department = departmentBlocks(linked, by as OrgKey);
  if (isEditFailure(department)) return department;
  if (department.declaration === undefined) return editFailure("not_found", { element: by });
  // The merge appends the contributions' `uses` after the declaration's own (spec §14).
  const blocks = [
    department.declaration,
    ...department.blocks.filter((block) => block !== department.declaration),
  ];
  return { blocks, target: department.declaration };
}

/** The kinds a `uses` accepts (spec §16): system, module, container, asset. */
const USED_KINDS = statementPosition("UsesStatement").accepts;

/**
 * The reference text of a `uses` target at `site` (inside the holder's department). Fails with
 * `not_found`, `wrong_kind` (not a system, module, container or asset) or `shadowed_reference`.
 */
export function usageTargetText(
  linked: Pick<LinkedWorkspace, "files">,
  site: ast.Department | ast.Role,
  target: ElementKey,
): string | EditFailure {
  const declaration = findDeclaration(linked, target);
  if (declaration === undefined) return editFailure("not_found", { element: target });
  if (!USED_KINDS.includes(declarationKeyword(declaration.node) ?? "")) {
    return editFailure("wrong_kind", { element: target });
  }
  return referenceText(linked, { node: site, type: "ArchitectureElement" }, target);
}

/**
 * `true` if a `uses` target is `key`: resolved to it, or unresolved with the dangling key the
 * builder gives it (`element:<text>`), so a form can remove a usage with a typo.
 */
export function isUsageOf(reference: Reference, key: ElementKey): boolean {
  return reference.ref === undefined
    ? `element:${reference.$refText}` === key
    : referenceKey(reference) === key;
}

/**
 * The ids a new role of the department must not take: its roles and `local` declarations (a
 * step's `role` resolves both, department-local first), and the bare names that a step's or
 * lane's `role` in the department resolves today (an actor, a department), which a role of that
 * id would capture.
 */
export function takenRoleIds(department: DepartmentBlocks): Set<string> {
  const taken = new Set<string>();
  for (const { node } of department.blocks) {
    for (const declaration of [...node.roles, ...node.locals]) {
      if (isIdentifier(declaration.name)) taken.add(declaration.name);
    }
    for (const child of AstUtils.streamAst(node)) {
      if (ast.isRoleStatement(child) && child.target.ref !== undefined) {
        const text = child.target.$refText;
        if (isIdentifier(text)) taken.add(text);
      }
    }
  }
  return taken;
}
