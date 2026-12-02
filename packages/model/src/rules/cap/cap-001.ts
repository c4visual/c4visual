/**
 * C4V-CAP-001 (spec §10, §15): a leaf capability that no system or module supports (a gap).
 * Parent capabilities are not reported: they aggregate their children, whose gaps are reported
 * themselves. Found by the capability coverage analysis.
 */

import { capabilityCoverage } from "../../analysis/coverage";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { CompanyModel } from "../../model";
import { selectionOf } from "../../source";
import type { Rule } from "../rule";

export const cap001: Rule = {
  code: "C4V-CAP-001",
  severity: "info",
  check(model: CompanyModel): readonly Diagnostic[] {
    const diagnostics: Diagnostic[] = [];
    for (const coverage of capabilityCoverage(model)) {
      const capability = model.elements[coverage.capability];
      if (capability === undefined) continue;
      if (coverage.children.length > 0 || coverage.supportedBy.length > 0) continue;
      diagnostics.push({
        code: cap001.code,
        severity: cap001.severity,
        params: { capability: coverage.capability },
        target: coverage.capability,
        source: selectionOf(capability.provenance),
      });
    }
    return diagnostics.sort(compareDiagnostics);
  },
};
