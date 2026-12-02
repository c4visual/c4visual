import { compareDiagnostics } from "../../diagnostic";
import { measureField, measureObject, NUMERIC_FIELD_TYPES } from "../../measure-data";
import { elementsOfKind } from "../../model";
import type { FieldType, MeasureAggregation } from "../../types/values";
import { finding, type Rule } from "../rule";

/** The aggregations that compute with the values: they need a number, amount or quantity. */
const NUMERIC_AGGREGATIONS: readonly MeasureAggregation[] = ["sum", "average", "min", "max"];

/**
 * C4V-KPI-003 (error): a measure `sum`s, `average`s or takes the `min` or `max` of something that
 * is no number (spec §12, spec 1.1): a field whose `type` is not `number`, `amount` or `quantity`,
 * or a whole transactionData or masterData (only `count` and `distinct` take an object). The
 * number such a measure promises cannot be computed. A field without `type` is not reported (its
 * type is unknown, not wrong), nor is a `from` that names nothing (C4V-REF-001) or a group
 * (C4V-REF-002).
 *
 * Params: `measure`, `aggregation` (as written) and `from` (the field or the object).
 */
export const kpi003: Rule = {
  code: "C4V-KPI-003",
  severity: "error",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) => {
        const aggregation = measure.aggregation;
        if (aggregation === undefined || !NUMERIC_AGGREGATIONS.includes(aggregation)) return [];
        const field = measureField(model, measure);
        // A field computes when it is numeric or untyped; a whole object never does.
        const source = field ?? measureObject(model, measure);
        if (source === undefined) return [];
        if (field !== undefined && (field.type === undefined || isNumeric(field.type))) return [];
        return [finding(kpi003, measure, { measure: measure.key, aggregation, from: source.key })];
      })
      .sort(compareDiagnostics);
  },
};

function isNumeric(type: FieldType): boolean {
  return NUMERIC_FIELD_TYPES.includes(type);
}
