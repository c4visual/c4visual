import { factAvailableIn, measureFacts } from "../../analysis/semantic-model";
import { systemOf } from "../../analysis/system-of";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { compareElementKeys, type DataKey, type LandscapeKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { tableRole, tableSystem } from "../../table-roles";
import { finding, type Rule } from "../rule";

/**
 * C4V-KPI-012 (warning): a report's tool (`system`) gets the records of a fact its KPIs are
 * computed from neither through an interface nor by creating them (spec §12, spec 1.1, ADR-0040
 * §7). The facts of a KPI are its own and, through `formula`, those of its operands. An interface
 * delivers a fact if it `carries` the fact or one of its `partOf` headers (a header's interface
 * carries its lines) and reaches the tool's system as its target, as the source of a bidirectional
 * interface or as its middleware (as master-data lineage reads an interface); manual interfaces
 * count. A tool that is the fact's origin (its own, or its header's) needs no interface
 * (`factAvailableIn`), nor does a tool whose system has a DWH fact table that `holds` the fact
 * directly (spec 1.2, ADR-0042: the data warehouse on the tool already covers it; a schema's
 * container counts as its system; a header is not covered by its lines' fact table). A report
 * without a resolving `system` and KPIs without a fact are not checked.
 *
 * Params: `report`, `system` (the tool as declared) and `data` (the fact). One finding per report
 * and fact.
 */
export const kpi012: Rule = {
  code: "C4V-KPI-012",
  severity: "warning",
  check(model) {
    const interfaces = elementsOfKind(model, "interface");
    const covered = factTablesBySystem(model);
    const found: Diagnostic[] = [];
    for (const report of elementsOfKind(model, "report")) {
      const tool = report.system;
      if (tool === undefined || model.elements[tool] === undefined) continue;
      const system = systemOf(model, tool);
      const facts = new Set<DataKey>();
      for (const key of report.measures) {
        const measure = model.elements[key];
        if (measure?.kind === "measure")
          for (const fact of measureFacts(model, measure)) facts.add(fact);
      }
      for (const fact of [...facts].sort(compareElementKeys)) {
        if (covered.get(system)?.has(fact) === true) continue;
        if (factAvailableIn(model, interfaces, fact, system)) continue;
        found.push(finding(kpi012, report, { report: report.key, system: tool, data: fact }));
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/** The transaction data the DWH fact tables of each system hold directly (`tableRole` `fact`). */
function factTablesBySystem(model: CompanyModel): Map<LandscapeKey, Set<DataKey>> {
  const bySystem = new Map<LandscapeKey, Set<DataKey>>();
  for (const table of elementsOfKind(model, "table")) {
    if (tableRole(model, table) !== "fact") continue;
    const system = tableSystem(model, table);
    if (system === undefined) continue;
    let facts = bySystem.get(system);
    if (facts === undefined) {
      facts = new Set();
      bySystem.set(system, facts);
    }
    for (const key of table.holds) {
      if (model.elements[key]?.kind === "transactionData") facts.add(key);
    }
  }
  return bySystem;
}
