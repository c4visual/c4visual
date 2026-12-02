import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { elementsOfKind } from "../../model";
import type { FieldType } from "../../types/values";
import { finding, type Rule } from "../rule";

/** The field types a `where` filter works on (ADR-0040 §5): codes and yes/no values. */
const FILTER_FIELD_TYPES: readonly FieldType[] = ["code", "boolean"];

/**
 * C4V-KPI-015 (warning): a measure's `where` filter ends at a field whose `type` is neither `code`
 * nor `boolean` (spec §12, spec 1.2, ADR-0040 §5): an amount, a number, a quantity, a text, a
 * date, a point in time, a site or a legal entity. A filter compares the field with a list of
 * values, so it is meant for codes and yes/no values; on an amount or a date it keeps only the
 * records that hit a value exactly, and on a free text only those spelled alike. A field without
 * `type` is not reported (its type is unknown, not wrong, as for C4V-KPI-003), nor is a path that
 * does not resolve (C4V-REF-001). One finding per `where` line.
 *
 * Params: `measure`, `field` (the field the filter's path ends at) and `fieldType` (its type, an
 * enum param labelled with `enums:fieldType`).
 */
export const kpi015: Rule = {
  code: "C4V-KPI-015",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) =>
        measure.where.flatMap((filter) => {
          const field = fieldPathReach(model, filter.path)?.fields.at(-1);
          const fieldType = field?.type;
          if (field === undefined || fieldType === undefined) return [];
          if (FILTER_FIELD_TYPES.includes(fieldType)) return [];
          return [finding(kpi015, measure, { measure: measure.key, field: field.key, fieldType })];
        }),
      )
      .sort(compareDiagnostics);
  },
};
