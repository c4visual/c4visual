import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-010 (info): a report runs on a `local` system (spec §12, spec 1.1), reporting built in
 * Excel or another tool IT does not know. Not an error: many reports start that way, and the
 * finding shows where the company's reporting lives outside the catalog. `system` is the local
 * system (its own C4V-LOC-001 asks to promote or map it).
 */
export const kpi010: Rule = {
  code: "C4V-KPI-010",
  severity: "info",
  check(model) {
    return elementsOfKind(model, "report")
      .flatMap((report) => {
        const system = report.system === undefined ? undefined : model.elements[report.system];
        if (system?.kind !== "system" || !system.provenance.local) return [];
        return [finding(kpi010, report, { report: report.key, system: system.key })];
      })
      .sort(compareDiagnostics);
  },
};
