import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import type { DataKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { canonicalMapping, tableColumns, tableHeldObjects } from "../../schema-mappings";
import { tableRole } from "../../table-roles";
import type { PhysicalColumn, PhysicalTable } from "../../types/schema";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-012 (info, spec §8, spec 1.2, ADR-0042 §2): a dimension with a surrogate key and no
 * business-key column. A `surrogate` names one version of a record, but without a column that
 * holds the business key the table's rows cannot be matched to the records of the source
 * systems, and no join by business key can be derived. Not reported for the date dimension (`kind
 * date`), whose date column is its business key (`dateDimensionColumn`).
 *
 * A dimension is a DWH table of the role `dimension` (`tableRole`): it holds master data (an
 * object or a group) or an org dimension (`holds site | legalEntity`) and no transaction data
 * (that makes it a fact); a table with a `holds` target that does not resolve (C4V-REF-001) is not
 * checked, nor is a source table. Its surrogate key is a `key`
 * column with `surrogate`. A business-key column is one without `surrogate` and `references`
 * whose `maps` ends (canonically, `canonicalMapping`) at a key field of an object the table holds,
 * or, in an org dimension, one that maps nothing and has no `history`: the org code. Reported at
 * the table.
 *
 * Params: `table`.
 */
export const src012: Rule = {
  code: "C4V-SRC-012",
  severity: "info",
  check(model) {
    return elementsOfKind(model, "table")
      .flatMap((table) => {
        if (table.tableKind === "date" || !isDimension(model, table)) return [];
        const columns = tableColumns(model, table);
        if (!columns.some((column) => column.keyColumn && column.surrogate)) return [];
        const held = tableHeldObjects(model, table);
        if (columns.some((column) => isBusinessKeyColumn(model, table, held, column))) return [];
        return [finding(src012, table, { table: table.key })];
      })
      .sort(compareDiagnostics);
  },
};

/**
 * `true` if the table is a dimension (`tableRole`) that holds master data or an org dimension,
 * and every `holds` target resolves.
 */
function isDimension(model: CompanyModel, table: PhysicalTable): boolean {
  if (tableRole(model, table) !== "dimension") return false;
  if (table.holds.some((key) => model.elements[key] === undefined)) return false;
  return table.holds.length > 0 || table.holdsOrg.length > 0;
}

/** `true` if `column` holds the business key of what its dimension `table` holds. */
function isBusinessKeyColumn(
  model: CompanyModel,
  table: PhysicalTable,
  held: readonly DataKey[],
  column: PhysicalColumn,
): boolean {
  if (column.surrogate || column.references !== undefined) return false;
  if (column.maps === undefined) return table.holdsOrg.length > 0 && column.history === undefined;
  if (fieldPathReach(model, column.maps) === undefined) return false;
  const end = canonicalMapping(model, column.maps).at(-1);
  const field = end === undefined ? undefined : model.elements[end];
  return field?.kind === "field" && field.keyField && held.includes(field.parent);
}
