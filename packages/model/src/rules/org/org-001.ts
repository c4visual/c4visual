import { compareDiagnostics } from "../../diagnostic";
import type { OrgKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import type { Department } from "../../types/org";
import { finding, type Rule } from "../rule";

/**
 * C4V-ORG-001 (error): cycle in the `partOf` hierarchy (spec §12). Every department on a cycle
 * gets a finding whose `cycle` starts and ends with that department
 * (`["org:a", "org:b", "org:a"]`; a department that is `partOf` itself gives `["org:a", "org:a"]`).
 * Departments that only lead into a cycle are not on it and get none.
 */
export const org001: Rule = {
  code: "C4V-ORG-001",
  severity: "error",
  check(model) {
    return elementsOfKind(model, "department")
      .flatMap((department) => {
        const cycle = cycleThrough(model, department);
        return cycle === undefined ? [] : [finding(org001, department, { cycle })];
      })
      .sort(compareDiagnostics);
  },
};

/** The `partOf` chain from `start` back to `start`, or `undefined` if it never returns. */
function cycleThrough(model: CompanyModel, start: Department): readonly OrgKey[] | undefined {
  const path: OrgKey[] = [start.key];
  const seen = new Set<OrgKey>(path);
  let current = start;
  while (current.partOf !== undefined) {
    const parent = model.elements[current.partOf];
    // A dangling or wrongly typed `partOf` is a REF error, not a cycle.
    if (parent?.kind !== "department") return undefined;
    path.push(parent.key);
    if (parent.key === start.key) return path;
    // A cycle further up that does not pass through `start`.
    if (seen.has(parent.key)) return undefined;
    seen.add(parent.key);
    current = parent;
  }
  return undefined;
}
