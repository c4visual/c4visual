import { compareDiagnostics } from "../../diagnostic";
import { dateFieldsOf, measureFact } from "../../measure-data";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-007 (warning): a measure without `time` whose fact has no date field or more than one
 * (spec §12, spec 1.1). A measure's `time` defaults to its fact's only date field (`type date` or
 * `datetime`, `withMeasureTimes`); with none or several nobody knows by which date the number is
 * reported per month or year (Rechnungsdatum or Lieferdatum). The fact is the transactionData of
 * the measure's `from` field, or the one `from` names; a measure over a masterData, or without
 * `from` (C4V-KPI-002), has no fact and no finding. The model needs no compile for it: a hand-made
 * model without the default reads the same.
 *
 * Params: `measure`, `data` (the fact) and `dateFieldCount` (its number of date fields: 0, or 2
 * and more).
 */
export const kpi007: Rule = {
  code: "C4V-KPI-007",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) => {
        if (measure.time !== undefined) return [];
        const fact = measureFact(model, measure);
        if (fact === undefined) return [];
        const dateFieldCount = dateFieldsOf(model, fact.key).length;
        if (dateFieldCount === 1) return [];
        return [finding(kpi007, measure, { measure: measure.key, data: fact.key, dateFieldCount })];
      })
      .sort(compareDiagnostics);
  },
};
