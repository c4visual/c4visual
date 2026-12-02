import { attributeGroups, distinctSorted } from "../../analysis/lineage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

/**
 * C4V-MD-002 (spec §8): an attribute group has more than one leading system. Repeating the same
 * `leading` reference is no conflict; a system and one of its modules are two leading systems.
 * `systems` lists the distinct leading references by key.
 */
export const md002: Rule = {
  code: "C4V-MD-002",
  severity: "error",
  check(model: CompanyModel): readonly Diagnostic[] {
    return attributeGroups(model)
      .flatMap((group): Diagnostic[] => {
        const systems = distinctSorted(group.leadingSystems);
        if (systems.length < 2) return [];
        return [
          {
            code: md002.code,
            severity: md002.severity,
            params: { data: group.key, systems },
            target: group.key,
            source: selectionOf(group.provenance),
          },
        ];
      })
      .sort(compareDiagnostics);
  },
};
