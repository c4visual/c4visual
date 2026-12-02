import {
  factAvailableIn,
  factOrigin,
  groupAvailableIn,
  type SemanticIndex,
  semanticIndex,
} from "../../analysis/semantic-model";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { DataKey, LandscapeKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { tableHeldGroups } from "../../schema-mappings";
import { tableRole, tableSystem } from "../../table-roles";
import type { Interface } from "../../types/interface";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-001 (warning, spec §8, spec 1.2, ADR-0042 §7, §8, ADR-0005): a source table stores an
 * attribute group its system has no right to by the Datenhoheit. Per group the table holds
 * (`tableHeldGroups`: what it `holds`, an object its key group, plus the groups of the fields its
 * columns map), its system must lead the group, consume it or receive it through an interface
 * (master data: `groupAvailableIn`, as C4V-KPI-011 reads it), or create the records or receive
 * them (transaction data: its `origin`, else its header's, or an interface carrying it or one of
 * its `partOf` headers, `factAvailableIn`: a header carries its lines). Everything compares at
 * system level (`systemOf`): the schema's container and a group's leading, origin or consumer part
 * roll up to their system. Otherwise the data lives in a system that should not hold it, a copy
 * nobody keeps in step.
 *
 * Only source tables (`tableRole` `source`): a DWH table is judged by its loads (C4V-SRC-003,
 * C4V-SRC-005). Not checked: a table whose schema names no system that resolves, a group without
 * a leading system (C4V-MD-001 reports it) and transaction data without an origin (as
 * C4V-KPI-011): the Datenhoheit says nothing to compare with. A `leading` or `origin` that does not
 * resolve (C4V-REF-001) names no one: a group whose leading systems all dangle has none, transaction
 * data whose origin (its own, else its header's) dangles has none.
 *
 * Params: `table`, `data` (the group: an attribute group, the object of an object without groups,
 * or transaction data) and `system` (the table's system, at system level). One finding per table
 * and group, at the table.
 */
export const src001: Rule = {
  code: "C4V-SRC-001",
  severity: "warning",
  check(model) {
    const index = semanticIndex(model);
    const interfaces = elementsOfKind(model, "interface");
    const found: Diagnostic[] = [];
    for (const table of elementsOfKind(model, "table")) {
      if (tableRole(model, table) !== "source") continue;
      const system = tableSystem(model, table);
      if (system === undefined) continue;
      for (const group of tableHeldGroups(model, table)) {
        if (mayHold(model, index, interfaces, group, system)) continue;
        found.push(finding(src001, table, { table: table.key, data: group, system }));
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/** `true` if `system` may store `group` by the Datenhoheit, or the Datenhoheit names no one. */
function mayHold(
  model: CompanyModel,
  index: SemanticIndex,
  interfaces: readonly Interface[],
  group: DataKey,
  system: LandscapeKey,
): boolean {
  if (model.elements[group]?.kind === "transactionData") {
    const origin = factOrigin(model, group);
    return (
      origin === undefined ||
      model.elements[origin] === undefined ||
      factAvailableIn(model, interfaces, group, system)
    );
  }
  const lineage = index.groups.get(group);
  if (lineage === undefined) return true;
  if (!lineage.leading.some((leading) => model.elements[leading.element] !== undefined)) {
    return true;
  }
  return groupAvailableIn(index, group, system);
}
