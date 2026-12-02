import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { fieldPathReach } from "../../field-paths";
import { compareElementKeys, type DataKey, type FieldKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";
import { canonicalMapping, tableColumns } from "../../schema-mappings";
import { tableDirectLoadSources, tableRole } from "../../table-roles";
import type { PhysicalTable } from "../../types/schema";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-004 (warning, spec §8, spec 1.2, ADR-0042 §2, §7): a dimension loads from two or more
 * tables and one of them has no column for the key of the master data the dimension holds, so its
 * rows cannot be matched to the rows of the others (the same customer arrives twice, or not at
 * all). For a dimension (`tableRole` `dimension`) with two or more direct loads (`loadsFrom`,
 * without itself) and each master-data object it `holds` (the object, or a group's object), each
 * table it loads from needs, for every key field of the object, a column without `references`
 * whose `maps` ends at that field in canonical form (`canonicalMapping`); for an object with a
 * single key field, a column ending at a field that references the object carries the key too
 * (`rechnung.kunde` is the customer's number). An object without key fields, an org dimension
 * (`holds site | legalEntity`) and the date dimension have no business key to compare and are not
 * checked.
 *
 * Params: `table` (the dimension), `from` (the table it loads from), `data` (the object) and
 * `fields` (its key fields without a column there, by key). One finding per load and object, at
 * the dimension.
 */
export const src004: Rule = {
  code: "C4V-SRC-004",
  severity: "warning",
  check(model) {
    const keyFields = keyFieldsByObject(model);
    const found: Diagnostic[] = [];
    for (const table of elementsOfKind(model, "table")) {
      if (tableRole(model, table) !== "dimension") continue;
      const sources = tableDirectLoadSources(model, table);
      if (sources.length < 2) continue;
      const objects = heldObjects(model, table).filter((o) => (keyFields.get(o) ?? []).length > 0);
      if (objects.length === 0) continue;
      for (const key of sources) {
        const source = model.elements[key];
        if (source?.kind !== "table") continue;
        const ends = mappedEnds(model, source);
        for (const object of objects) {
          const fields = keyFields.get(object) ?? [];
          const single = fields.length === 1;
          const missing = fields.filter(
            (field) =>
              !ends.has(field) &&
              !(single && [...ends].some((end) => referencesObject(model, end, object))),
          );
          if (missing.length === 0) continue;
          found.push(
            finding(src004, table, {
              table: table.key,
              from: source.key,
              data: object,
              fields: missing,
            }),
          );
        }
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/** The key fields each master-data object declares (`key`), by key. */
function keyFieldsByObject(model: CompanyModel): Map<DataKey, FieldKey[]> {
  const byObject = new Map<DataKey, FieldKey[]>();
  for (const field of elementsOfKind(model, "field")) {
    if (!field.keyField || model.elements[field.parent]?.kind !== "masterData") continue;
    const list = byObject.get(field.parent);
    if (list === undefined) byObject.set(field.parent, [field.key]);
    else list.push(field.key);
  }
  for (const list of byObject.values()) list.sort(compareElementKeys);
  return byObject;
}

/** The master-data objects a table `holds`: the object, or a group's object, by key. */
function heldObjects(model: CompanyModel, table: PhysicalTable): DataKey[] {
  const objects = new Set<DataKey>();
  for (const key of table.holds) {
    const element = model.elements[key];
    if (element?.kind === "masterData") objects.add(element.key);
    else if (element?.kind === "attributeGroup") objects.add(element.parent);
  }
  return [...objects].sort(compareElementKeys);
}

/** The canonical ends of a table's `maps` without `references` that resolve. */
function mappedEnds(model: CompanyModel, table: PhysicalTable): Set<FieldKey> {
  const ends = new Set<FieldKey>();
  for (const column of tableColumns(model, table)) {
    if (column.references !== undefined || column.maps === undefined) continue;
    if (fieldPathReach(model, column.maps) === undefined) continue;
    const end = canonicalMapping(model, column.maps).at(-1);
    if (end !== undefined) ends.add(end);
  }
  return ends;
}

function referencesObject(model: CompanyModel, field: FieldKey, object: DataKey): boolean {
  const element = model.elements[field];
  // A field of the object itself that references it is a hierarchy (ADR-0042, C4V-SRC-019), not its key.
  return element?.kind === "field" && element.references === object && element.parent !== object;
}
