import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { compareElementKeys } from "../../keys";
import { elementsOfKind } from "../../model";
import { tableSystem } from "../../table-roles";
import { finding, type Rule } from "../rule";

/** A dbt node name (ADR-0042 §9): an identifier start, then identifier characters. */
const DBT_NODE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * C4V-SRC-018 (warning, spec §8, spec 1.2, ADR-0042 §9): a table's `dbt` name is no valid dbt
 * node name (`[A-Za-z_][A-Za-z0-9_]*`), or another table of the same system has the same one. The
 * dbt export names a table's model, semantic models and `ref()` by it, so it must be a name dbt
 * accepts and unique in the target system. The systems compare at system level (`tableSystem`: a
 * container counts as its system); the tables of a schema whose `system` does not resolve count
 * as a system of their own. Names compare exactly. Of a name used twice, each table after the
 * first by key gets the finding; an invalid name is not compared.
 *
 * Params: `table`, `dbt` (the name as written) and `dbtProblem`, `invalid` or `duplicate` (an
 * enum param labelled with `enums:dbtNameProblem`).
 */
export const src018: Rule = {
  code: "C4V-SRC-018",
  severity: "warning",
  check(model) {
    const findings: Diagnostic[] = [];
    const named = new Map<string, Set<string>>();
    const tables = [...elementsOfKind(model, "table")].sort((a, b) =>
      compareElementKeys(a.key, b.key),
    );
    for (const table of tables) {
      if (table.dbt === undefined) continue;
      const params = { table: table.key, dbt: table.dbt };
      if (!DBT_NODE_NAME.test(table.dbt)) {
        findings.push(finding(src018, table, { ...params, dbtProblem: "invalid" }));
        continue;
      }
      const unit = tableSystem(model, table) ?? table.parent;
      const names = named.get(unit) ?? new Set<string>();
      named.set(unit, names);
      if (names.has(table.dbt)) {
        findings.push(finding(src018, table, { ...params, dbtProblem: "duplicate" }));
      }
      names.add(table.dbt);
    }
    return findings.sort(compareDiagnostics);
  },
};
