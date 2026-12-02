import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach, fieldPathText } from "../../field-paths";
import { elementsOfKind } from "../../model";
import { canonicalMapping, isCanonicalMapping } from "../../schema-mappings";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-015 (info, spec §8, spec 1.2, ADR-0042 §2): a column's `maps` path is not written in its
 * canonical form: it starts at a line's header (`rechnungsposition.rechnung -> datum`, canonical
 * `rechnung.datum`) or ends with a hop to the single key field of the referenced object
 * (`rechnung.kunde -> nummer`, canonical `rechnung.kunde`). Both forms mean the same mapping
 * (`canonicalMapping`); the canonical one is the one lineage, joins and the exports name. A path
 * that does not resolve (C4V-REF-001) is not checked. Reported at the column.
 *
 * Params: `column` and `canonical` (the canonical path as the DSL writes it).
 */
export const src015: Rule = {
  code: "C4V-SRC-015",
  severity: "info",
  check(model) {
    return elementsOfKind(model, "column")
      .flatMap((column) => {
        if (column.maps === undefined || fieldPathReach(model, column.maps) === undefined) {
          return [];
        }
        if (isCanonicalMapping(model, column)) return [];
        const canonical = fieldPathText(canonicalMapping(model, column.maps));
        return [finding(src015, column, { column: column.key, canonical })];
      })
      .sort(compareDiagnostics);
  },
};
