import { attributeGroups } from "../../analysis/lineage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

/**
 * C4V-MD-001 (spec §8): an attribute group has no leading system. Checks explicit groups and the
 * implicit group of an object without groups; an object with groups needs no leading system of
 * its own.
 */
export const md001: Rule = {
  code: "C4V-MD-001",
  severity: "error",
  check(model: CompanyModel): readonly Diagnostic[] {
    return attributeGroups(model)
      .filter((group) => group.leadingSystems.length === 0)
      .map(
        (group): Diagnostic => ({
          code: md001.code,
          severity: md001.severity,
          params: { data: group.key },
          target: group.key,
          source: selectionOf(group.provenance),
        }),
      )
      .sort(compareDiagnostics);
  },
};
