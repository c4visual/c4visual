import { masterDataObjects } from "../../analysis/lineage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

/**
 * C4V-MD-005 (spec §8): a master-data object has `group` blocks and object-level `leading` or
 * `maintainedBy` statements. Object-level `consumers` are allowed next to groups.
 */
export const md005: Rule = {
  code: "C4V-MD-005",
  severity: "error",
  check(model: CompanyModel): readonly Diagnostic[] {
    return masterDataObjects(model)
      .filter(
        ({ object, groups }) =>
          groups.length > 0 && (object.leadingSystems.length > 0 || object.maintainedBy.length > 0),
      )
      .map(
        ({ object }): Diagnostic => ({
          code: md005.code,
          severity: md005.severity,
          params: { data: object.key },
          target: object.key,
          source: selectionOf(object.provenance),
        }),
      )
      .sort(compareDiagnostics);
  },
};
