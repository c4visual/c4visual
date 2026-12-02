import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-002 (info): a measure linked to no data (spec §12, spec 1.1): no `from` and no
 * `formula` yet. The coverage finding of the KPIs: a measure is valid before its data is modelled
 * (a KPI first, its data later), so this is no warning, but the list shows which KPIs nobody can
 * trace to a field or to other KPIs yet. A `from` or an operand that names nothing is
 * C4V-REF-001's finding, not this one.
 */
export const kpi002: Rule = {
  code: "C4V-KPI-002",
  severity: "info",
  check(model) {
    return elementsOfKind(model, "measure")
      .filter((measure) => measure.from === undefined && measure.formula === undefined)
      .map((measure) => finding(kpi002, measure, { measure: measure.key }))
      .sort(compareDiagnostics);
  },
};
