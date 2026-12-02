// The data a measure is computed from (spec §12, spec 1.1): its object, the object's date fields,
// the default of `time` and the workspace's fiscal year. Pure: no rule reads a date (ADR-0009).

import { compareElementKeys, type DataKey, type FieldKey } from "./keys";
import { type CompanyModel, elementsOfKind } from "./model";
import type { DataField, MasterData, TransactionData } from "./types/data";
import type { Measure } from "./types/measure";
import type { FieldType } from "./types/values";

/** The month the fiscal year starts in when `c4visual.json` names none: January (spec §3). */
export const DEFAULT_FISCAL_YEAR_START = 1;

/**
 * A `fiscalYearStart` setting as its month: a whole JSON number from 1 (January) to 12
 * (December). `undefined` for anything else (`"april"`, `4.5`, `13`).
 */
export function fiscalYearStartMonth(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 12
    ? value
    : undefined;
}

/** The month the workspace's fiscal year starts in: `fiscalYearStart` of `c4visual.json`, else 1. */
export function fiscalYearStartOf(model: Pick<CompanyModel, "fiscalYearStart">): number {
  return model.fiscalYearStart ?? DEFAULT_FISCAL_YEAR_START;
}

/** The field types that are a date: the candidates of a measure's default `time`. */
export const DATE_FIELD_TYPES: readonly FieldType[] = ["date", "datetime"];

/** The field types a `sum`, `average`, `min` or `max` aggregates (C4V-KPI-003). */
export const NUMERIC_FIELD_TYPES: readonly FieldType[] = ["number", "amount", "quantity"];

/**
 * The field a measure is computed `from`, if `from` names a field of the model; `undefined` for
 * an object, a dangling key or no `from`.
 */
export function measureField(model: CompanyModel, measure: Measure): DataField | undefined {
  const from = measure.from;
  if (from === undefined || !from.startsWith("field:")) return undefined;
  const field = model.elements[from as FieldKey];
  return field?.kind === "field" ? field : undefined;
}

/**
 * The object whose records a measure aggregates: the object of its `from` field, or the object
 * `from` names (a transactionData or a masterData). `undefined` without `from`, for a dangling
 * key and for a group (C4V-REF-002).
 */
export function measureObject(
  model: CompanyModel,
  measure: Measure,
): MasterData | TransactionData | undefined {
  const from = measure.from;
  if (from === undefined) return undefined;
  const key = from.startsWith("field:") ? measureField(model, measure)?.parent : (from as DataKey);
  const object = key === undefined ? undefined : model.elements[key];
  return object?.kind === "masterData" || object?.kind === "transactionData" ? object : undefined;
}

/**
 * The fact of a measure: the transactionData whose records it aggregates (`measureObject`), or
 * `undefined` (no `from`, a masterData, a dangling key).
 */
export function measureFact(model: CompanyModel, measure: Measure): TransactionData | undefined {
  const object = measureObject(model, measure);
  return object?.kind === "transactionData" ? object : undefined;
}

/**
 * The date fields (`type date` or `datetime`) an object declares itself, by key. A line's header
 * (`partOf`) has its own: a measure over a line names the header's date with `time`.
 */
export function dateFieldsOf(model: CompanyModel, object: DataKey): DataField[] {
  return elementsOfKind(model, "field")
    .filter((field) => field.parent === object && isDateField(field))
    .sort((a, b) => compareElementKeys(a.key, b.key));
}

/**
 * The model with each measure's default `time` (spec 1.1): a measure without `time` over a fact
 * with exactly one date field gets that field (a path of one field). Every other measure stays as it is: without a fact,
 * with no date field or with several (C4V-KPI-007 asks for `time` then). The engine applies it
 * after the merge, as the fact may be declared in another file. Returns `model` itself when no
 * measure changes.
 */
export function withMeasureTimes(model: CompanyModel): CompanyModel {
  const dates = new Map<DataKey, FieldKey[]>();
  for (const field of elementsOfKind(model, "field")) {
    if (!isDateField(field)) continue;
    const siblings = dates.get(field.parent);
    if (siblings === undefined) dates.set(field.parent, [field.key]);
    else siblings.push(field.key);
  }
  let elements: Record<string, unknown> | undefined;
  for (const measure of elementsOfKind(model, "measure")) {
    if (measure.time !== undefined) continue;
    const fact = measureFact(model, measure);
    const candidates = fact === undefined ? undefined : dates.get(fact.key);
    const [only] = candidates ?? [];
    if (only === undefined || candidates?.length !== 1) continue;
    elements ??= { ...model.elements };
    elements[measure.key] = { ...measure, time: [only] };
  }
  return elements === undefined
    ? model
    : { ...model, elements: elements as CompanyModel["elements"] };
}

function isDateField(field: DataField): boolean {
  return field.type !== undefined && DATE_FIELD_TYPES.includes(field.type);
}
