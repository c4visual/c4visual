/**
 * The MetricFlow shape of a measure (ADR-0040 §8 and its update of 2026-11-29): the projection
 * lives in `src/analysis/metricflow.ts`, which the dbt export reads; this file
 * re-exports it for the tests that import it from here (the model test, the engine's golden
 * and demo-layer tests) and keeps their additivity check.
 */

import { type Measure, measureAdditivity, metricFlowShape } from "@c4visual/model";
import { expect } from "vitest";

export {
  type MetricFlowAgg,
  type MetricFlowMeasure,
  type MetricFlowMetric,
  metricFlowShape,
} from "@c4visual/model";

/**
 * Asserts that the shape of `measure` agrees with its derived additivity (ADR-0040 §6): a
 * derived metric is non-additive, an additive one sums or counts without a window, a
 * semi-additive one with one; without a MetricFlow form the measure has no formula.
 */
export function expectAgreesWithAdditivity(measure: Measure): void {
  const shape = metricFlowShape(measure);
  const additivity = measureAdditivity(measure);
  if (shape === undefined) {
    // Only a measure not linked to data (or without aggregation, `overTime average`, or a
    // window without time).
    expect(measure.formula).toBeUndefined();
    return;
  }
  if (shape.type === "derived") {
    expect(additivity).toBe("nonAdditive");
    return;
  }
  const overTime = shape.measure?.non_additive_dimension !== undefined;
  if (additivity === "additive") {
    expect(["sum", "count"]).toContain(shape.measure?.agg);
    expect(overTime).toBe(false);
  } else if (additivity === "semiAdditive") {
    expect(["sum", "count"]).toContain(shape.measure?.agg);
    expect(overTime).toBe(true);
  } else {
    expect(["count_distinct", "average", "min", "max"]).toContain(shape.measure?.agg);
  }
}
