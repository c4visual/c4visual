import type { Diagnostic } from "../diagnostic";
import type { OrgKey } from "../keys";
import { type CompanyModel, elementsOfKind, type ModelElement } from "../model";

/**
 * The one rule for "the findings of a department": Mein Bereich's "Zu prüfen", the
 * diagnostics API's and `list_diagnostics`' `department` filter. A finding concerns a department
 * when it is
 *
 * - located in the department's folder `departments/<id>/`,
 * - about an element declared there (provenance `department`; the department itself included),
 * - about an element the department owns (`owner`: systems, interfaces, Stammdaten), or
 * - about Stammdaten it maintains: an attribute group whose `maintainedBy` names it (and the
 *   group's object), or a master-data object without groups (its own implicit group) whose
 *   `maintainedBy` names it.
 *
 * Returns a predicate that is true when the finding concerns any of `departments`. The folder
 * matches also for a department the model does not declare (contributions without a declaration
 * are C4V-FILE-003 in that folder). A target that does not resolve matches only by its key
 * (maintained Stammdaten) and by folder.
 */
export function departmentFindingFilter(
  model: CompanyModel,
  departments: readonly OrgKey[],
): (diagnostic: Diagnostic) => boolean {
  const wanted = new Set<string>(departments);
  const folders = [...wanted].map((key) => `departments/${key.slice("org:".length)}/`);
  const maintained = maintainedKeys(model, wanted);
  const elements = model.elements as Readonly<Record<string, ModelElement | undefined>>;
  return (diagnostic) => {
    const file = diagnostic.source?.file;
    if (file !== undefined && folders.some((folder) => file.startsWith(folder))) return true;
    const target = diagnostic.target;
    if (target === undefined) return false;
    if (maintained.has(target)) return true;
    const element = Object.hasOwn(elements, target) ? elements[target] : undefined;
    if (element === undefined) return false;
    const declaredIn = element.provenance.department;
    if (declaredIn !== undefined && wanted.has(declaredIn)) return true;
    const owner = "owner" in element ? element.owner : undefined;
    return owner !== undefined && wanted.has(owner);
  };
}

/** Keys of the attribute groups and objects maintained by any of `departments`. */
function maintainedKeys(model: CompanyModel, departments: ReadonlySet<string>): Set<string> {
  const keys = new Set<string>();
  const groups = elementsOfKind(model, "attributeGroup");
  const grouped = new Set<string>(groups.map((group) => group.parent));
  const names = (maintainedBy: readonly OrgKey[]) =>
    maintainedBy.some((key) => departments.has(key));
  for (const group of groups) {
    if (!names(group.maintainedBy)) continue;
    keys.add(group.key);
    keys.add(group.parent);
  }
  for (const object of elementsOfKind(model, "masterData")) {
    if (!grouped.has(object.key) && names(object.maintainedBy)) keys.add(object.key);
  }
  return keys;
}
