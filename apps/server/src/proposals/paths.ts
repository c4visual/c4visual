import type { InterviewOperation } from "@c4visual/model";
import { maintainedDepartments } from "../write/maintained-by.ts";

/** What a proposal's changed paths say about it: the departments and the catalog it touches. */
export interface ProposalScope {
  /** Department ids of the `departments/<id>/…` files, sorted, each once. */
  readonly departments: string[];
  /** A file under `catalog/` changes. */
  readonly touchesCatalog: boolean;
}

/** The departments and catalog flag of a set of changed workspace paths. */
export function scopeOf(paths: Iterable<string>): ProposalScope {
  const departments = new Set<string>();
  let touchesCatalog = false;
  for (const path of paths) {
    const [root, department, ...rest] = path.split("/");
    if (root === "catalog" && department !== undefined) touchesCatalog = true;
    if (root === "departments" && department !== undefined && rest.length > 0) {
      departments.add(department);
    }
  }
  return { departments: [...departments].sort(), touchesCatalog };
}

/**
 * The scope a proposal is stored with (`proposals.departments`, `touches_catalog`): {@link scopeOf}
 * its changed paths, plus the departments its stored `setMaintainedBy` operations name
 * (`proposal_operations`, ADR-0026) while it still changes a `catalog/` file. So a KeyUser's
 * proposal that only changes a group's `maintainedBy` in `catalog/masterdata.c4v` is listed under
 * its department (the list's `department` filter), not with `departments: []`. Likewise
 * `fieldLists`, the department lists of its stored key-user field operations (ADR-0041,
 * `fieldOperationLists`): a list that already has a department of the scope adds nothing, else
 * only its departments among `preferred` (the department the exception counted for it: the
 * proposal's stored ones, or the one `chosenFieldDepartment` picked) are added, never the group's
 * other maintainers.
 */
export function proposalScope(
  paths: Iterable<string>,
  operations: readonly InterviewOperation[],
  fieldLists: readonly (readonly string[])[] = [],
  preferred: readonly string[] = [],
): ProposalScope {
  const scope = scopeOf(paths);
  if (!scope.touchesCatalog) return scope;
  const maintained = maintainedDepartments(operations);
  const counted = new Set([...scope.departments, ...maintained]);
  const added = fieldLists.flatMap((ids) =>
    ids.some((id) => counted.has(id)) ? [] : ids.filter((id) => preferred.includes(id)),
  );
  const all = [...maintained, ...added];
  if (all.every((id) => scope.departments.includes(id))) return scope;
  const departments = [...new Set([...scope.departments, ...all])].sort();
  return { departments, touchesCatalog: true };
}
