import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-001 (warning): measure without `description` (spec §12, spec 1.1). The description is
 * the measure's agreed definition; a KPI without one means something different to every reader.
 * A blank description counts as none.
 */
export const kpi001: Rule = {
  code: "C4V-KPI-001",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .filter((measure) => (measure.description ?? "").trim() === "")
      .map((measure) => finding(kpi001, measure, { measure: measure.key }))
      .sort(compareDiagnostics);
  },
};
