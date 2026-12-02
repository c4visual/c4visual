/**
 * The MetricFlow projection of a measure (ADR-0040 §8 and its update of 2026-11-29, ADR-0042
 * §12): the one mapping of the measure language onto MetricFlow's semantic layer.
 * The dbt export (`packages/context-pack`) reads it and names its field paths physically; its
 * parity test holds every exported metric to it. Pure: field paths and measure ids only, no
 * physical name.
 *
 * - `aggregation` → the measure's `agg` (`distinct` → `count_distinct`);
 * - a **record count** (`count` of a whole transactionData or masterData) → `agg: sum`, `expr: 1`
 *   at the fact table's grain; the count of a `partOf` ancestor over a line's table →
 *   `count_distinct` on the ancestor's key field (none for a composite key: skipped);
 * - `overTime last` / `first` → `non_additive_dimension` on the time dimension, `window_choice`
 *   `max` / `min`; `overTime sum` needs none; `overTime average` has no MetricFlow form;
 * - `time` → `agg_time_dimension`; `where` → the metric's `filter`;
 * - `formula` → a `derived` metric with `expr` and its input `metrics`;
 * - `by`, `unit`, `direction`, `target`, `aliases`, `caveat`, the owner → `meta`; the display name
 *   and `description` → `label` and `description`.
 */

import { ancestorsOf, fieldPathText, measureFilterText } from "../field-paths";
import { formulaOperands, formulaText } from "../formula";
import type { DataKey, FieldKey } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import type { DataPath, Measure } from "../types/measure";
import type { MeasureAggregation } from "../types/values";

/** MetricFlow's measure aggregations. */
export type MetricFlowAgg = "sum" | "count" | "count_distinct" | "average" | "min" | "max";

/** A measure of a MetricFlow semantic model, as a simple metric's input. */
export interface MetricFlowMeasure {
  readonly name: string;
  readonly agg: MetricFlowAgg;
  /**
   * What is aggregated: a field path (`rechnungsposition.nettowert`), or `1` for a record count.
   * Absent when the records are counted without a placement on a fact table.
   */
  readonly expr?: string;
  readonly agg_time_dimension?: string;
  readonly non_additive_dimension?: {
    readonly name: string;
    readonly window_choice: "max" | "min";
  };
}

/** A MetricFlow metric. */
export interface MetricFlowMetric {
  readonly name: string;
  readonly label: string;
  readonly description?: string;
  readonly type: "simple" | "derived";
  /** A simple metric's measure. */
  readonly measure?: MetricFlowMeasure;
  /** A derived metric's expression and input metrics. */
  readonly type_params?: { readonly expr: string; readonly metrics: readonly string[] };
  /** The `where` filters, ANDed, as the DSL writes them. */
  readonly filter?: readonly string[];
  readonly meta: Readonly<Record<string, unknown>>;
}

/**
 * Where a measure is exported: the transaction data its fact table holds (the table's grain) and,
 * for a `distinct` over master data, the role of the fact whose key is counted.
 */
export interface MetricFlowPlacement {
  readonly model: CompanyModel;
  /** The transaction data the fact table holds. */
  readonly fact: DataKey;
  /** The role path (`DimensionRole.path`) a `distinct` over master data counts. */
  readonly role?: DataPath;
}

const AGG: Readonly<Record<MeasureAggregation, MetricFlowAgg>> = {
  sum: "sum",
  count: "count",
  distinct: "count_distinct",
  average: "average",
  min: "min",
  max: "max",
};

/**
 * The MetricFlow metric of `measure`, or `undefined` when it has none: not linked to data
 * (C4V-KPI-002), `from` without `aggregation`, `overTime average`, or `overTime last`/`first`
 * without a time dimension (C4V-KPI-007). With a `placement`, the metric as it stands on that
 * fact table: a record count of the fact sums 1, the count of an ancestor counts its distinct key
 * (`undefined` when the key is composite or the data is no ancestor), a `distinct` over master
 * data counts the role's key (`undefined` without a role).
 */
export function metricFlowShape(
  measure: Measure,
  placement?: MetricFlowPlacement,
): MetricFlowMetric | undefined {
  const id = idOf(measure.key);
  const meta = compact({
    owner: measure.department,
    by: measure.by.length === 0 ? undefined : measure.by.map(fieldPathText),
    unit:
      measure.unit ??
      (measure.unitPath === undefined ? undefined : fieldPathText(measure.unitPath)),
    direction: measure.direction,
    target: measure.targetValue,
    aliases: measure.aliases.length === 0 ? undefined : measure.aliases,
    caveats: measure.caveats.length === 0 ? undefined : measure.caveats,
  });
  const common = {
    name: id,
    label: measure.name,
    ...(measure.description === undefined ? {} : { description: measure.description }),
    ...(measure.where.length === 0 ? {} : { filter: measure.where.map(measureFilterText) }),
    meta,
  };
  if (measure.formula !== undefined) {
    return {
      ...common,
      type: "derived",
      type_params: {
        expr: formulaText(measure.formula),
        metrics: formulaOperands(measure.formula).map(idOf),
      },
    };
  }
  if (measure.from === undefined || measure.aggregation === undefined) return undefined;
  if (measure.overTime === "average") return undefined;
  const time = measure.time === undefined ? undefined : fieldPathText(measure.time);
  const window =
    measure.overTime === "last" ? "max" : measure.overTime === "first" ? "min" : undefined;
  if (window !== undefined && time === undefined) return undefined;
  const aggregated = aggregate(measure, placement);
  if (aggregated === undefined) return undefined;
  return {
    ...common,
    type: "simple",
    measure: compact({
      name: id,
      ...aggregated,
      agg_time_dimension: time,
      non_additive_dimension:
        window === undefined || time === undefined
          ? undefined
          : { name: time, window_choice: window },
    }) as MetricFlowMeasure,
  };
}

/** The `agg` and `expr` of a simple metric's measure (ADR-0040 §8 and its update). */
function aggregate(
  measure: Measure,
  placement: MetricFlowPlacement | undefined,
): { readonly agg: MetricFlowAgg; readonly expr?: string } | undefined {
  const from = measure.from as string;
  const aggregation = measure.aggregation as MeasureAggregation;
  if (from.startsWith("field:")) {
    return { agg: AGG[aggregation], expr: idOf(from) };
  }
  const data = from as DataKey;
  if (placement === undefined) {
    // Without a fact table: a record count sums 1; distinct values have no column yet.
    return aggregation === "count" ? { agg: "sum", expr: "1" } : { agg: AGG[aggregation] };
  }
  const { model, fact } = placement;
  const element = model.elements[data];
  if (aggregation === "distinct" && element?.kind === "masterData") {
    return placement.role === undefined
      ? undefined
      : { agg: "count_distinct", expr: fieldPathText(placement.role) };
  }
  if (aggregation !== "count" && aggregation !== "distinct") return undefined;
  if (element?.kind !== "transactionData") return undefined;
  if (aggregation === "count" && data === fact) return { agg: "sum", expr: "1" };
  // The records of the fact or of one of its `partOf` ancestors: their distinct key.
  if (!ancestorsOf(model, fact).includes(data)) return undefined;
  const [key, ...more] = recordKey(model, data);
  if (key === undefined || more.length > 0) return undefined;
  return { agg: "count_distinct", expr: fieldPathText([key]) };
}

/** The key fields that identify a record of `data`: its own and its headers', by key. */
function recordKey(model: CompanyModel, data: DataKey): FieldKey[] {
  const owners = new Set(ancestorsOf(model, data));
  return elementsOfKind(model, "field")
    .filter((field) => field.keyField && owners.has(field.parent))
    .map((field) => field.key)
    .sort();
}

function idOf(key: string): string {
  return key.slice(key.indexOf(":") + 1);
}

function compact<T extends Record<string, unknown>>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}
