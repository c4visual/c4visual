import { factOrigin, semanticIndex } from "../../analysis/semantic-model";
import { systemOf } from "../../analysis/system-of";
import { compareDiagnostics, type Diagnostic } from "../../diagnostic";
import { fieldPathReach, measurePaths } from "../../field-paths";
import { compareElementKeys, type DataKey, type FieldKey, type LandscapeKey } from "../../keys";
import { measureField } from "../../measure-data";
import { type CompanyModel, elementsOfKind } from "../../model";
import { canonicalMapping } from "../../schema-mappings";
import { tableSystem } from "../../table-roles";
import type { DataField } from "../../types/data";
import type { Measure } from "../../types/measure";
import { finding, type Rule } from "../rule";

/**
 * C4V-SRC-009 (info, spec §8, spec 1.2, ADR-0042 §8): a field a KPI uses has no column in the
 * system the Datenhoheit names for it, though that system already stores its object in a table.
 * The fields a measure uses are its `from` field and every field on its `time`, `by`, `where` and
 * `unit` paths (a path that does not resolve adds none). The system named for a field is the
 * leading system of its attribute group (master data; a field beside groups, C4V-MD-006, has
 * none) or the system that creates its object's records (transaction data: its `origin`, else its
 * header's), compared at system level (`systemOf`). Only where a table of that system already
 * stores the field's object (it `holds` the object or one of its groups, or a column stores one of
 * the object's fields) and no column of a table of that system stores the field (a
 * non-`references` column whose `maps` ends at it, canonically): the physical model of the object
 * is there, and the field is missing from it. A field whose object no table of its system stores
 * is not reported (the object is not modelled physically yet).
 *
 * Params: `data` (the field's object), `field` and `measure` (the KPI that uses it; interview
 * parity leaves the finding out with the department's KPI). One finding per measure and field, at
 * the object.
 */
export const src009: Rule = {
  code: "C4V-SRC-009",
  severity: "info",
  check(model) {
    const storage = storageBySystem(model);
    const claims = claimsOf(model);
    const found: Diagnostic[] = [];
    for (const measure of elementsOfKind(model, "measure")) {
      for (const field of usedFields(model, measure)) {
        const systems = claims(field);
        if (![...systems].some((s) => storage.objects.get(field.parent)?.has(s))) continue;
        if ([...systems].some((s) => storage.fields.get(field.key)?.has(s))) continue;
        const object = model.elements[field.parent];
        if (object === undefined) continue;
        found.push(
          finding(src009, object, { data: field.parent, field: field.key, measure: measure.key }),
        );
      }
    }
    return found.sort(compareDiagnostics);
  },
};

/** The systems whose tables store each object and each field, at system level. */
interface StorageBySystem {
  readonly objects: ReadonlyMap<DataKey, ReadonlySet<LandscapeKey>>;
  readonly fields: ReadonlyMap<FieldKey, ReadonlySet<LandscapeKey>>;
}

/**
 * Where each object and field is stored, read from every table (rules are not capped): a table
 * stores the objects it `holds` (a group's object), and each non-`references` column whose `maps`
 * resolves stores its canonical end field and with it that field's object.
 */
function storageBySystem(model: CompanyModel): StorageBySystem {
  const objects = new Map<DataKey, Set<LandscapeKey>>();
  const fields = new Map<FieldKey, Set<LandscapeKey>>();
  const systems = new Map<string, LandscapeKey | undefined>();
  for (const table of elementsOfKind(model, "table")) {
    const system = tableSystem(model, table);
    systems.set(table.key, system);
    if (system === undefined) continue;
    for (const key of table.holds) {
      const element = model.elements[key];
      if (element?.kind === "attributeGroup") add(objects, element.parent, system);
      else if (element?.kind === "masterData" || element?.kind === "transactionData") {
        add(objects, element.key, system);
      }
    }
  }
  for (const column of elementsOfKind(model, "column")) {
    const system = systems.get(column.parent);
    if (system === undefined || column.references !== undefined || column.maps === undefined) {
      continue;
    }
    if (fieldPathReach(model, column.maps) === undefined) continue;
    const end = canonicalMapping(model, column.maps).at(-1);
    const field = end === undefined ? undefined : model.elements[end];
    if (field?.kind !== "field") continue;
    add(fields, field.key, system);
    add(objects, field.parent, system);
  }
  return { objects, fields };
}

/**
 * The systems the Datenhoheit names for a field, at system level: the leading systems of its
 * attribute group (master data), or the origin of its object (transaction data, else its
 * header's). Empty when it names none.
 */
function claimsOf(model: CompanyModel): (field: DataField) => ReadonlySet<LandscapeKey> {
  const index = semanticIndex(model);
  return (field) => {
    const object = model.elements[field.parent];
    if (object?.kind === "transactionData") {
      const origin = factOrigin(model, object.key);
      return new Set(origin === undefined ? [] : [systemOf(model, origin)]);
    }
    if (object?.kind !== "masterData") return new Set();
    // A field beside groups (C4V-MD-006) has no group: the object's key names a group only when
    // the object has none (its implicit group).
    const lineage = index.groups.get(field.group ?? object.key);
    return new Set(lineage?.leading.map((l) => l.system) ?? []);
  };
}

/**
 * The fields a measure uses, each once and by key: its `from` field and every field of its
 * `time`, `by`, `where` and `unit` paths that resolve.
 */
function usedFields(model: CompanyModel, measure: Measure): DataField[] {
  const used = new Map<FieldKey, DataField>();
  const from = measureField(model, measure);
  if (from !== undefined) used.set(from.key, from);
  for (const { path } of measurePaths(measure)) {
    for (const field of fieldPathReach(model, path)?.fields ?? []) used.set(field.key, field);
  }
  return [...used.values()].sort((a, b) => compareElementKeys(a.key, b.key));
}

function add<K>(map: Map<K, Set<LandscapeKey>>, key: K, system: LandscapeKey): void {
  const set = map.get(key);
  if (set === undefined) map.set(key, new Set([system]));
  else set.add(system);
}
