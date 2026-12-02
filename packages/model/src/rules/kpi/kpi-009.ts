import { compareDiagnostics } from "../../diagnostic";
import { measureField } from "../../measure-data";
import { elementsOfKind } from "../../model";
import type { MeasureAggregation } from "../../types/values";
import { finding, type Rule } from "../rule";

/** The aggregations that add values up: over values of several units the result has none. */
const ADDING_AGGREGATIONS: readonly MeasureAggregation[] = ["sum", "average"];

/**
 * C4V-KPI-009 (warning): a measure `sum`s or `average`s a field whose unit is a field of the
 * record, row by row (`unit waehrung`, spec §8), and no `by` path ends at that unit field (spec
 * §12, spec 1.1). Euros and dollars, pieces and kilograms would be added up into one number: break
 * the measure down by the unit (`by rechnung.waehrung`). A field with a literal unit (`unit
 * "EUR"`) or none is not reported, nor are `count`, `distinct`, `min` and `max`, nor a unit field
 * that does not resolve (C4V-REF-001).
 *
 * Params: `measure`, `aggregation` (as written), `field` (the `from` field) and `unitField` (the
 * field that holds its unit).
 */
export const kpi009: Rule = {
  code: "C4V-KPI-009",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) => {
        const aggregation = measure.aggregation;
        if (aggregation === undefined || !ADDING_AGGREGATIONS.includes(aggregation)) return [];
        const field = measureField(model, measure);
        const unitField = field?.unitField;
        // A unit field that does not resolve is C4V-REF-001's (spec §14), not a unit to break down by.
        if (field === undefined || unitField === undefined) return [];
        if (model.elements[unitField]?.kind !== "field") return [];
        if (measure.by.some((path) => path.at(-1) === unitField)) return [];
        return [
          finding(kpi009, measure, {
            measure: measure.key,
            aggregation,
            field: field.key,
            unitField,
          }),
        ];
      })
      .sort(compareDiagnostics);
  },
};
