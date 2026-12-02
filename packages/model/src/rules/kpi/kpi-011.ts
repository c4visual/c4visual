import {
  factOrigin,
  groupAvailableIn,
  keyGroupsOf,
  semanticIndex,
} from "../../analysis/semantic-model";
import { systemOf } from "../../analysis/system-of";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-011 (warning): a field of transaction data `references` master data, and the system
 * that creates the records (its `origin`, or its header's, spec 1.1) neither leads, consumes nor
 * receives through an interface the attribute group that holds the master data's key field (ADR-0040
 * §7, ADR-0005). The records name a customer or an article whose number the system cannot know:
 * the dimension does not conform, the facts cannot be joined to it. Declare the system as a
 * consumer of the group and the interface that delivers it. Transaction data without origin (or
 * whose origin, its own or its header's, does not resolve: C4V-REF-001), master data without key
 * field and a key field beside groups (C4V-MD-006) are not checked.
 *
 * Params: `field` (the referencing field), `data` (its transaction data), `group` (the key group:
 * an attribute group, or the object of an object without groups) and `system` (the origin as
 * declared, the header's for a line without one). One finding per field and key group.
 */
export const kpi011: Rule = {
  code: "C4V-KPI-011",
  severity: "warning",
  check(model) {
    const index = semanticIndex(model);
    const found: Diagnostic[] = [];
    for (const fact of index.facts) {
      const origin = factOrigin(model, fact.key);
      // An origin that does not resolve (C4V-REF-001) is no origin.
      if (origin === undefined || model.elements[origin] === undefined) continue;
      const system = systemOf(model, origin);
      for (const field of index.fieldsByObject.get(fact.key) ?? []) {
        const object =
          field.references === undefined ? undefined : model.elements[field.references];
        if (object?.kind !== "masterData") continue;
        for (const group of keyGroupsOf(index, object)) {
          if (groupAvailableIn(index, group, system)) continue;
          found.push(
            finding(kpi011, field, { field: field.key, data: fact.key, group, system: origin }),
          );
        }
      }
    }
    return found.sort(compareDiagnostics);
  },
};
