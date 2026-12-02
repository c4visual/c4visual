import { attributeGroups, distinctSorted, isLocalElement } from "../../analysis/lineage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

/**
 * C4V-MD-004 (spec §8): the leading system of an attribute group is a local (unreviewed) element:
 * a `local` system or a part of one. One finding per local leading reference.
 */
export const md004: Rule = {
  code: "C4V-MD-004",
  severity: "warning",
  check(model: CompanyModel): readonly Diagnostic[] {
    return attributeGroups(model)
      .flatMap((group) =>
        distinctSorted(group.leadingSystems)
          .filter((system) => isLocalElement(model, system))
          .map(
            (system): Diagnostic => ({
              code: md004.code,
              severity: md004.severity,
              params: { data: group.key, system },
              target: group.key,
              source: selectionOf(group.provenance),
            }),
          ),
      )
      .sort(compareDiagnostics);
  },
};
