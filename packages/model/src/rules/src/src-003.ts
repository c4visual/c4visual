import { factOrigin, type SemanticIndex, semanticIndex } from "../../analysis/semantic-model";
import { systemOf } from "../../analysis/system-of";
import { loadedGroups } from "../../analysis/table-loads";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import type { DataKey, LandscapeKey, SchemaKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { tableDirectLoadSources, tableRole, tableSystem } from "../../table-roles";
import { finding, type Rule } from "../rule";
import { type CarriedData, carriedData, carriesGroup } from "./loads";

/**
 * C4V-SRC-003 (warning, info for a copy; spec §8, spec 1.2, ADR-0042 §7, §8, ADR-0005): a DWH
 * table loads an attribute group from a system that has no say in it by the Datenhoheit. For each
 * load of a DWH table (`tableRole` other than `source`) from a source table (`loadsFrom`, direct; a
 * load from another DWH table is judged at that table's own loads) and each group the load carries
 * (`loadedGroups`: both tables hold it), the source table's system must lead the group (master
 * data) or create its records (transaction data: its `origin`, else its header's). A system that
 * only receives the group through an interface (`receivers` of the master-data lineage; an
 * interface carrying the transaction data or one of its `partOf` headers) is a copy, not the
 * leading system: an **info**. Any other system neither leads nor receives it: a **warning**.
 * Everything compares at system level (`systemOf`). Not checked: a table whose schema names no
 * system that resolves, a group without a leading system (C4V-MD-001) and transaction data without
 * an origin (as C4V-SRC-001); a `leading` or `origin` that does not resolve (C4V-REF-001) names
 * no one.
 *
 * Params: `table` (the DWH table), `from` (the source table it loads from), `data` (the group: an
 * attribute group, the object of an object without groups, or transaction data) and `system` (the
 * source table's system, at system level). One finding per load and group, at the DWH table.
 */
export const src003: Rule = {
  code: "C4V-SRC-003",
  severity: "warning",
  check(model) {
    const index = semanticIndex(model);
    const carried = carriedData(model);
    const held = new Map<SchemaKey, readonly DataKey[]>();
    const found: Diagnostic[] = [];
    for (const table of elementsOfKind(model, "table")) {
      if (tableRole(model, table) === "source") continue;
      for (const key of tableDirectLoadSources(model, table)) {
        const source = model.elements[key];
        if (source?.kind !== "table" || tableRole(model, source) !== "source") continue;
        const system = tableSystem(model, source);
        if (system === undefined) continue;
        for (const group of loadedGroups(model, held, table, source)) {
          const say = authority(model, index, carried, group, system);
          if (say === "leads") continue;
          const rule =
            say === "receives" ? { code: src003.code, severity: "info" as const } : src003;
          found.push(
            finding(rule, table, { table: table.key, from: source.key, data: group, system }),
          );
        }
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/**
 * What `system` is for `group` by the Datenhoheit: it `leads` it (or the Datenhoheit names no one,
 * so nothing is checked), `receives` it through an interface, or has `none` of it.
 */
function authority(
  model: CompanyModel,
  index: SemanticIndex,
  carried: CarriedData,
  group: DataKey,
  system: LandscapeKey,
): "leads" | "receives" | "none" {
  if (model.elements[group]?.kind === "transactionData") {
    const origin = factOrigin(model, group);
    if (origin === undefined || model.elements[origin] === undefined) return "leads";
    if (systemOf(model, origin) === system) return "leads";
    return carriesGroup(model, carried.to.get(system), group) ? "receives" : "none";
  }
  const lineage = index.groups.get(group);
  if (lineage === undefined) return "leads";
  if (!lineage.leading.some((leading) => model.elements[leading.element] !== undefined)) {
    return "leads";
  }
  if (lineage.leading.some((l) => l.system === system)) return "leads";
  return lineage.receivers.some((r) => r.system === system) ? "receives" : "none";
}
