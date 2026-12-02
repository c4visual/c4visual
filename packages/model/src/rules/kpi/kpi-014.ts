import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-014 (error, spec §12, spec 1.1): a measure with both `from` and `formula`. The two
 * exclude each other (ADR-0040 §5): a formula measure takes its data from its operands, a `from`
 * measure aggregates the records of its data, and nobody can tell which of the two the number
 * is. Both stay in the model as written, so the other rules still check each of them.
 *
 * Params: `measure` and `from` (the field or object `from` names).
 */
export const kpi014: Rule = {
  code: "C4V-KPI-014",
  severity: "error",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) =>
        measure.from === undefined || measure.formula === undefined
          ? []
          : [finding(kpi014, measure, { measure: measure.key, from: measure.from })],
      )
      .sort(compareDiagnostics);
  },
};
