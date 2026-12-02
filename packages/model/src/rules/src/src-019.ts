import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { type CompanyModel, elementsOfKind } from "../../model";
import { canonicalMapping } from "../../schema-mappings";
import { tableLoadSources, tableSystem } from "../../table-roles";
import type { PhysicalColumn } from "../../types/schema";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-019 (warning, spec §8, spec 1.2, ADR-0042 §2): a column's `references` (a physical
 * foreign key) points to a column that is not a `key` column of an allowed table. Allowed are the
 * other tables of the same system (the schemas' `system`s compared at system level,
 * `tableSystem`: a container counts as its system), a table the column's table loads into (one
 * that loads from it, directly or transitively, `tableLoadSources`; also in another system) and
 * the column's own table only for a parent-child hierarchy: a column whose `maps` ends
 * (canonically) at a field that references the field's own object (spec 1.1). A join through any
 * other target would be wrong. A target that does not resolve or is no column
 * (C4V-REF-001/002) is not checked, nor is a pair of tables whose schemas do not both name a
 * system that resolves. Reported at the column.
 *
 * Params: `column` and `referenced` (the column it references).
 */
export const src019: Rule = {
  code: "C4V-SRC-019",
  severity: "warning",
  check(model) {
    return elementsOfKind(model, "column")
      .flatMap((column) => {
        if (column.references === undefined) return [];
        const target = model.elements[column.references];
        if (target?.kind !== "column" || isAllowedTarget(model, column, target)) return [];
        return [finding(src019, column, { column: column.key, referenced: target.key })];
      })
      .sort(compareDiagnostics);
  },
};

/** `true` if `target` is a key column `column` may reference, or the check cannot tell. */
function isAllowedTarget(
  model: CompanyModel,
  column: PhysicalColumn,
  target: PhysicalColumn,
): boolean {
  if (!target.keyColumn) return false;
  if (target.parent === column.parent) return isParentChild(model, column);
  const ownTable = model.elements[column.parent];
  const otherTable = model.elements[target.parent];
  if (ownTable?.kind !== "table" || otherTable?.kind !== "table") return true;
  if (tableLoadSources(model, otherTable).includes(ownTable.key)) return true;
  const own = tableSystem(model, ownTable);
  const other = tableSystem(model, otherTable);
  return own === undefined || other === undefined || own === other;
}

/**
 * `true` if `column` stores a parent-child hierarchy: its `maps` ends (canonically) at a field
 * that references the field's own object. A path that does not resolve (C4V-REF-001) counts as
 * one, so the reference error stays the only finding.
 */
function isParentChild(model: CompanyModel, column: PhysicalColumn): boolean {
  if (column.maps === undefined) return false;
  if (fieldPathReach(model, column.maps) === undefined) return true;
  const end = canonicalMapping(model, column.maps).at(-1);
  const field = end === undefined ? undefined : model.elements[end];
  return field?.kind === "field" && field.references === field.parent;
}
