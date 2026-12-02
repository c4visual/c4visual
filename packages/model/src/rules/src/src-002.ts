import { compareDiagnostics } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import type { DataKey, SchemaKey } from "../../keys";
import { elementsOfKind } from "../../model";
import { tableHeldObjects } from "../../schema-mappings";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-002 (warning, spec §8, spec 1.2, ADR-0042 §2): a column's `maps` path does not start at
 * what its table holds: neither at an object the table `holds` (a group's object) nor at the
 * header of a line it holds (`tableHeldObjects`). Such a column stores a field of records the
 * table does not say it stores, so nobody can tell which of its rows the value belongs to; a
 * table without `holds` starts nowhere. A path that does not resolve (C4V-REF-001) is not
 * checked, nor is a table with a `holds` target that does not resolve (C4V-REF-001). Reported at the column.
 *
 * Params: `column`, `start` (the object the path starts at) and `table`.
 */
export const src002: Rule = {
  code: "C4V-SRC-002",
  severity: "warning",
  check(model) {
    const starts = new Map<SchemaKey, readonly DataKey[]>(
      elementsOfKind(model, "table").map((table) => [table.key, tableHeldObjects(model, table)]),
    );
    const tables = new Map(elementsOfKind(model, "table").map((table) => [table.key, table]));
    return elementsOfKind(model, "column")
      .flatMap((column) => {
        if (column.maps === undefined) return [];
        const reach = fieldPathReach(model, column.maps);
        const table = tables.get(column.parent);
        if (table === undefined || table.holds.some((key) => model.elements[key] === undefined)) {
          return [];
        }
        const allowed = starts.get(column.parent);
        if (reach === undefined || allowed === undefined || allowed.includes(reach.start)) {
          return [];
        }
        return [
          finding(src002, column, { column: column.key, start: reach.start, table: column.parent }),
        ];
      })
      .sort(compareDiagnostics);
  },
};
