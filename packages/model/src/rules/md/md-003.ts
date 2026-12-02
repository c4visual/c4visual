import { masterDataLineage } from "../../analysis/lineage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

/**
 * C4V-MD-003 (spec §8): a declared consumer receives no interface carrying the object or group.
 * One finding per gap of `masterDataLineage`, on the group or object that declares the consumer.
 * See there for the matching rules (whole object counts for every group, object-level consumers
 * are served by any group, middleware and bidirectional endpoints receive, system-level
 * comparison). Consumers that do not resolve are left to C4V-REF-001.
 */
export const md003: Rule = {
  code: "C4V-MD-003",
  severity: "warning",
  check(model: CompanyModel): readonly Diagnostic[] {
    return masterDataLineage(model)
      .flatMap((lineage) => lineage.gaps)
      .flatMap((gap): Diagnostic[] => {
        const declaration = model.elements[gap.data];
        if (declaration === undefined || model.elements[gap.consumer] === undefined) return [];
        return [
          {
            code: md003.code,
            severity: md003.severity,
            params: { data: gap.data, consumer: gap.consumer },
            target: gap.data,
            source: selectionOf(declaration.provenance),
          },
        ];
      })
      .sort(compareDiagnostics);
  },
};
