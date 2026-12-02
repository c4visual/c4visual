import { tableLoads } from "../../analysis/table-loads";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-005 (warning, spec §8, spec 1.2, ADR-0042 §7, §8): a table loads data from a table of
 * another system, but no interface from that system to the loading table's system carries it, so
 * the load runs outside every agreed interface (and the load rhythm, which comes from the
 * interface, is unknown). For each direct load (`loadsFrom`) whose two tables' systems differ
 * (`tableSystem`: a schema's container counts as its system) and each group the load carries
 * (`loadedGroups`: both tables hold it), an interface must lead from the source table's system to
 * the loading table's: its source to its target or middleware, or back from the target of a
 * bidirectional one, endpoints compared at system level (`systemOf`, as C4V-KPI-012 reads an
 * interface); manual interfaces count. It must carry the group or its object, or for transaction
 * data the data or one of its `partOf` headers (a header carries its lines). Not checked: a load
 * within one system, a table whose schema names no system that resolves, and a load whose tables
 * share no group.
 *
 * Params: `table` (the loading table), `from` (the table it loads from), `data` (the group) and
 * `fromSystem`, `toSystem` (the two tables' systems, at system level). One finding per load and
 * group, at the loading table. The loads and their covering interfaces are `tableLoads`' (the
 * loads table of the Architektur tab reads the same).
 */
export const src005: Rule = {
  code: "C4V-SRC-005",
  severity: "warning",
  check(model) {
    const found: Diagnostic[] = [];
    for (const load of tableLoads(model)) {
      const table = model.elements[load.table];
      if (table === undefined || load.system === undefined || load.fromSystem === undefined) {
        continue;
      }
      for (const group of load.uncovered) {
        found.push(
          finding(src005, table, {
            table: load.table,
            from: load.from,
            data: group,
            fromSystem: load.fromSystem,
            toSystem: load.system,
          }),
        );
      }
    }
    return found.sort(compareDiagnostics);
  },
};
