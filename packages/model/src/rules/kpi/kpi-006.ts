import { compareDiagnostics } from "../../diagnostic";
import { measureFact } from "../../measure-data";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-006 (warning): a measure over a periodic snapshot without `overTime` (spec §12, spec
 * 1.1). The records of a snapshot (`snapshot periodic`: a stock at each month's end) are never
 * summed over time: three month-end stocks are no quarter's stock. Without `overTime` (`last`,
 * `first` or `average`) nobody knows which number a quarter or a year shows. The fact is the
 * transactionData of the measure's `from` field, or the one `from` names.
 *
 * Params: `measure` and `data` (the snapshot).
 */
export const kpi006: Rule = {
  code: "C4V-KPI-006",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) => {
        if (measure.overTime !== undefined) return [];
        const fact = measureFact(model, measure);
        if (fact?.snapshot !== "periodic") return [];
        return [finding(kpi006, measure, { measure: measure.key, data: fact.key })];
      })
      .sort(compareDiagnostics);
  },
};
