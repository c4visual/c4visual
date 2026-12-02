import { compareDiagnostics } from "../../diagnostic";
import { compareElementKeys, type SchemaKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { tableDirectLoadSources } from "../../table-roles";
import { type CycleGraph, componentCycles, cyclicComponents } from "../cycles";
import { finding, type Rule } from "../rule";

/** Each table's direct load sources (without itself), sorted by key; tables in key order. */
type LoadGraph = CycleGraph<SchemaKey>;

/**
 * C4V-SRC-006 (error, spec §8, spec 1.2, ADR-0042 §7): a cycle of two or more tables in their
 * `loadsFrom`. A table that loads, directly or through the tables it loads from, from a table
 * that loads from it has no first load: its data would come from itself. A self-load (`loadsFrom`
 * the table itself, an incremental load) is allowed and is no cycle. Every table on a cycle gets
 * a finding whose `cycle` is a shortest cycle through it, starting and ending with it
 * (`["schema:a.t", "schema:a.u", "schema:a.t"]`), like C4V-KPI-005 for formulas. A table that only
 * loads from a cycle is not on it and gets none; a target that is no table (C4V-REF-001/002) ends
 * a path.
 *
 * The cycles are the strongly connected components of the load graph (`cyclicComponents`), and the
 * cycle through a table is a breadth-first search inside its component (`componentCycles`): no
 * walk recurses, so neither a long chain of loads nor a deep one depends on the stack size.
 * Sources are visited by key, so the result is the same in every runtime. A cycle is reported by at
 * most `MAX_CYCLE_KEYS` keys and the searches are bounded, so a long ring of loads costs linear
 * time and output.
 */
export const src006: Rule = {
  code: "C4V-SRC-006",
  severity: "error",
  check(model) {
    const graph = loadGraph(model);
    return cyclicComponents(graph)
      .flatMap((component) => {
        const cycles = componentCycles(graph, component);
        return component.flatMap((key) => {
          const table = model.elements[key];
          const cycle = cycles.get(key);
          return cycle === undefined || table?.kind !== "table"
            ? []
            : [finding(src006, table, { cycle })];
        });
      })
      .sort(compareDiagnostics);
  },
};

function loadGraph(model: CompanyModel): LoadGraph {
  const tables = [...elementsOfKind(model, "table")].sort((a, b) =>
    compareElementKeys(a.key, b.key),
  );
  return new Map(tables.map((table) => [table.key, tableDirectLoadSources(model, table)]));
}
