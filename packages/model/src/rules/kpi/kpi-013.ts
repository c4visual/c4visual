import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { elementsOfKind } from "../../model";
import type { DataField } from "../../types/data";
import { finding, type Rule } from "../rule";

/** The values of a `boolean` field in a `where` filter (spec 1.1). */
const BOOLEAN_VALUES: readonly string[] = ["true", "false"];

/**
 * C4V-KPI-013 (warning): a measure's `where` filter names a value its field does not have (spec
 * §12, spec 1.1): a code outside the field's code list (`value "…"`, spec §8), or anything but
 * `true` and `false` for a `boolean` field. The filter then keeps or drops nothing it promises,
 * often after a typo or a code that was renamed. A field without a code list (a `code` field that
 * `references` its code table, or whose codes are not declared) is not checked, nor is a path that
 * does not resolve (C4V-REF-001). One finding per value.
 *
 * Params: `measure`, `field` (the field the filter's path ends at), `value` (as written) and
 * `codes` (the field's codes in source order, or `true`, `false`).
 */
export const kpi013: Rule = {
  code: "C4V-KPI-013",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "measure")
      .flatMap((measure) =>
        measure.where.flatMap((filter) => {
          const reach = fieldPathReach(model, filter.path);
          const field = reach?.fields.at(-1);
          const codes = field === undefined ? undefined : allowedValues(field);
          if (field === undefined || codes === undefined) return [];
          return filter.values
            .filter((value) => !codes.includes(value))
            .map((value) =>
              finding(kpi013, measure, { measure: measure.key, field: field.key, value, codes }),
            );
        }),
      )
      .sort(compareDiagnostics);
  },
};

/** The values a filter may name: the field's code list, `true` and `false` of a boolean field. */
function allowedValues(field: DataField): readonly string[] | undefined {
  if (field.values.length > 0) return field.values.map(({ code }) => code);
  return field.type === "boolean" ? BOOLEAN_VALUES : undefined;
}
