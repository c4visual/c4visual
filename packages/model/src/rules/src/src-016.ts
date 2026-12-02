import { physicalColumnLineage } from "../../analysis/semantic-physical";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-016 (warning, spec §8, spec 1.2, ADR-0042 §7): the column lineage of a
 * DWH column cannot be decided. The derived model's column lineage (`semantic-physical.ts`) loads
 * a mapped, non-`references` column of a DWH table from the columns that store the same field in
 * the nearest tables its table loads from (`loadsFrom`, a chain through a staging table is no
 * ambiguity), preferring the tables of the system that leads the field's group, then of the system
 * that creates its records (the origin), then a table whose `holds` names the field's object or
 * group; two or more columns left (`ColumnLineage.ambiguous`) are this finding: the value may come
 * from either, so "Woher kommt die Zahl?" has no single answer. The analysis's caps apply (at most
 * 1,000 tables per schema, 1,024 columns per table, 256 candidates per column).
 *
 * Params: `column` (the DWH column), `field` (the field it stores, its `maps` path's canonical end)
 * and `columns` (the columns it may be loaded from, by key). One finding per column, at the column.
 */
export const src016: Rule = {
  code: "C4V-SRC-016",
  severity: "warning",
  check(model) {
    const found: Diagnostic[] = [];
    for (const lineage of physicalColumnLineage(model)) {
      if (!lineage.ambiguous) continue;
      const column = model.elements[lineage.column];
      if (column?.kind !== "column") continue;
      found.push(
        finding(src016, column, {
          column: column.key,
          field: lineage.field,
          columns: [...lineage.sources],
        }),
      );
    }
    return found.sort(compareDiagnostics);
  },
};
