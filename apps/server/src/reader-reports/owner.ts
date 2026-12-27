import type { CompanyModel, OrgKey } from "@c4visual/model";

/**
 * The department that answers for what is said about `key` (ADR-0052 §2): the one that owns or declares the element, or
 * its parent; `null` for the Experts. Systems with their parts and interfaces are always the Experts', also a `local` one.
 */
export function answeringDepartment(model: CompanyModel, key: string): OrgKey | null {
  const department = (candidate: string | undefined): OrgKey | null =>
    candidate !== undefined && elementAt(model, candidate)?.kind === "department"
      ? (candidate as OrgKey)
      : null;
  // A child's keys lead to its parent; a cycle of broken references must not hang.
  let at: string | undefined = key;
  for (let depth = 0; at !== undefined && depth < 8; depth++) {
    const element = elementAt(model, at);
    if (element === undefined) return null;
    switch (element.kind) {
      case "system":
      case "module":
      case "container":
      case "component":
      case "interface":
        return null;
      case "department":
        return element.key;
      default: {
        const own =
          ("department" in element ? department(element.department) : null) ??
          ("owner" in element ? department(element.owner) : null) ??
          department(element.provenance.department);
        if (own !== null) return own;
        at = "parent" in element ? element.parent : undefined;
      }
    }
  }
  return null;
}

/** The element of `key`, which may be any text. */
export function elementAt(model: CompanyModel, key: string) {
  return Object.hasOwn(model.elements, key)
    ? model.elements[key as keyof typeof model.elements]
    : undefined;
}
