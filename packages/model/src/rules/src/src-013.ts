import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { elementsOfKind } from "../../model";
import { canonicalMapping } from "../../schema-mappings";
import { compareSourceLocations, selectionOf } from "../../source";
import type { PhysicalColumn } from "../../types/schema";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-013 (warning, spec §8, spec 1.2, ADR-0042 §2): two columns of one table map the same
 * field, compared by the mapping's identity (`canonicalMapping`), so `maps rechnung.kunde` and
 * `maps rechnung.kunde -> nummer` (`nummer` the only key field of `kunde`) are the same mapping,
 * and two roles of one field (`rechnung.kunde -> branche`, `rechnung.lieferant -> branche`) are
 * not. Lineage could not say which of the two holds the value. The first column (by file, then
 * position) keeps the mapping; each later one is reported at its identifier. A path that does not
 * resolve (C4V-REF-001) is not compared. A column with `references` (a surrogate foreign key)
 * maps the role its key stands for, not a value, so it is left out: `DATE_KEY` beside
 * `INVOICE_DATE` maps the same field without a finding (ADR-0042 §2).
 *
 * Params: `column`, `first` (the column that maps it first) and `field` (the field the mapping
 * ends at).
 */
export const src013: Rule = {
  code: "C4V-SRC-013",
  severity: "warning",
  check(model) {
    const columns = [...elementsOfKind(model, "column")].sort((a, b) =>
      compareSourceLocations(selectionOf(a.provenance), selectionOf(b.provenance)),
    );
    const seen = new Map<string, PhysicalColumn>();
    const found: Diagnostic[] = [];
    for (const column of columns) {
      if (column.maps === undefined || column.references !== undefined) continue;
      if (fieldPathReach(model, column.maps) === undefined) continue;
      const identity = canonicalMapping(model, column.maps);
      const field = identity.at(-1);
      if (field === undefined) continue;
      const mapping = [column.parent, ...identity].join("\u0000");
      const first = seen.get(mapping);
      if (first === undefined) seen.set(mapping, column);
      else found.push(finding(src013, column, { column: column.key, first: first.key, field }));
    }
    return found.sort(compareDiagnostics);
  },
};
