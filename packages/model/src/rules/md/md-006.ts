import { compareDiagnostics } from "../../diagnostic";
import { elementsOfKind } from "../../model";
import { finding, type Rule } from "../rule";

/**
 * C4V-MD-006 (spec §8, spec 1.1): a master-data object has `group` blocks and a `field` at object
 * level. With groups every field belongs to one of them (its containment and its leading-system
 * context, ADR-0040), so an object-level field has no leading system; move it into a group. The
 * finding is at the field (`field`), with its object (`data`). A field of transaction data and one
 * of an object without groups (its implicit group) are never reported.
 */
export const md006: Rule = {
  code: "C4V-MD-006",
  severity: "error",
  check(model) {
    const grouped = new Set(elementsOfKind(model, "attributeGroup").map((group) => group.parent));
    return elementsOfKind(model, "field")
      .flatMap((field) => {
        if (field.group !== undefined || !grouped.has(field.parent)) return [];
        if (model.elements[field.parent]?.kind !== "masterData") return [];
        return [finding(md006, field, { field: field.key, data: field.parent })];
      })
      .sort(compareDiagnostics);
  },
};
