import { compareDiagnostics } from "../../diagnostic";
import { type CompanyModel, elementsOfKind } from "../../model";
import type { Department } from "../../types/org";
import { chainCycles, rotation } from "../cycles";
import { finding, type Rule } from "../rule";

/**
 * C4V-ORG-001 (error): cycle in the `partOf` hierarchy (spec §12). Every department on a cycle
 * gets a finding whose `cycle` starts and ends with that department
 * (`["org:a", "org:b", "org:a"]`; a department that is `partOf` itself gives `["org:a", "org:a"]`).
 * Departments that only lead into a cycle are not on it and get none; a dangling or wrongly typed
 * `partOf` is a REF error, not a cycle.
 *
 * Each `partOf` chain is walked once (`chainCycles`), so a long chain of departments costs linear
 * time, and a cycle is reported by at most `MAX_CYCLE_KEYS` keys (`rotation`).
 */
export const org001: Rule = {
  code: "C4V-ORG-001",
  severity: "error",
  check(model) {
    return chainCycles(elementsOfKind(model, "department"), (department) =>
      parentOf(model, department),
    )
      .flatMap((cycle) => {
        const keys = cycle.map(({ key }) => key);
        return cycle.map((department, index) =>
          finding(org001, department, { cycle: rotation(keys, index) }),
        );
      })
      .sort(compareDiagnostics);
  },
};

/** The department `partOf` names, or `undefined` (none, dangling or another kind). */
function parentOf(model: CompanyModel, department: Department): Department | undefined {
  if (department.partOf === undefined) return undefined;
  const parent = model.elements[department.partOf];
  return parent?.kind === "department" ? parent : undefined;
}
