// What a table holds and what its columns map (spec 1.2, ADR-0042 §2, §5, §6): the identity and
// canonical form of a `maps` path, the objects a table's paths may start at, the groups a table
// holds, the org code column of an org dimension table and the date column of the date dimension.
// The helpers of C4V-SRC-002, -012, -013 and -015 and of the storage checks and joins later
// stories add. Pure.

import { ancestorsOf, fieldPathReach } from "./field-paths";
import { compareElementKeys, type DataKey, type FieldKey, type SchemaKey } from "./keys";
import { allElements, type CompanyModel } from "./model";
import type { DataPath } from "./types/measure";
import type { PhysicalColumn, PhysicalTable } from "./types/schema";

/** What the helpers read from a model, built once per model (models are never changed). */
interface MappingIndex {
  /** The key fields an object declares itself (`key`), by object. */
  readonly keyFields: ReadonlyMap<DataKey, readonly FieldKey[]>;
  /** The master-data objects with explicit attribute groups. */
  readonly grouped: ReadonlySet<DataKey>;
  /** The columns of each table, by key. */
  readonly columns: ReadonlyMap<SchemaKey, readonly PhysicalColumn[]>;
}

const INDEXES = new WeakMap<CompanyModel, MappingIndex>();

function mappingIndex(model: CompanyModel): MappingIndex {
  const known = INDEXES.get(model);
  if (known !== undefined) return known;
  const keyFields = new Map<DataKey, FieldKey[]>();
  const grouped = new Set<DataKey>();
  const columns = new Map<SchemaKey, PhysicalColumn[]>();
  for (const element of allElements(model)) {
    if (element.kind === "field" && element.keyField) {
      keyFields.set(element.parent, [...(keyFields.get(element.parent) ?? []), element.key]);
    } else if (element.kind === "attributeGroup") {
      grouped.add(element.parent);
    } else if (element.kind === "column") {
      columns.set(element.parent, [...(columns.get(element.parent) ?? []), element]);
    }
  }
  const index: MappingIndex = { keyFields, grouped, columns };
  INDEXES.set(model, index);
  return index;
}

/**
 * The key fields of an object's records: its own and those of its `partOf` ancestors (a line's
 * grain is its key fields plus its header's, spec 1.1).
 */
function recordKeyFields(model: CompanyModel, index: MappingIndex, object: DataKey): FieldKey[] {
  return ancestorsOf(model, object).flatMap((key) => index.keyFields.get(key) ?? []);
}

/**
 * The identity of a `maps` path (ADR-0042 §2), which is also its canonical form: the role chain
 * without header hops, then the terminal field. The header segment of `<line>.<header> -> <field>`
 * is already left out of a `DataPath`; a path that ends in the single key field of the object its
 * last hop reaches (`rechnung.kunde -> nummer`, `nummer` the only key field of `kunde`) is the
 * same mapping as the reference field before it (`rechnung.kunde`), so that hop is dropped, again
 * while the new end is such a hop. A hop to a field of the referenced line's header, a key of
 * several fields and a path that does not resolve keep their end.
 */
export function canonicalMapping(model: CompanyModel, path: DataPath): DataPath {
  const index = mappingIndex(model);
  const keys = [...path];
  while (keys.length >= 2) {
    const last = model.elements[keys[keys.length - 1] as FieldKey];
    const before = model.elements[keys[keys.length - 2] as FieldKey];
    if (last?.kind !== "field" || before?.kind !== "field") break;
    if (before.references !== last.parent) break;
    const key = recordKeyFields(model, index, last.parent);
    if (key.length !== 1 || key[0] !== last.key) break;
    keys.pop();
  }
  return keys;
}

/**
 * `true` if a column's `maps` is written in its canonical form (`canonicalMapping`): from a field,
 * not through a line's header, and without a trailing hop to a single key field. `true` without
 * `maps`.
 */
export function isCanonicalMapping(model: CompanyModel, column: PhysicalColumn): boolean {
  if (column.maps === undefined) return true;
  return (
    column.mapsLine === undefined &&
    canonicalMapping(model, column.maps).length === column.maps.length
  );
}

/** The columns of a table, sorted by key. */
export function tableColumns(model: CompanyModel, table: PhysicalTable): readonly PhysicalColumn[] {
  return mappingIndex(model).columns.get(table.key) ?? [];
}

/**
 * The objects a table's `maps` paths may start at (C4V-SRC-002), sorted by key: the object of
 * each `holds` target (a group's master data), and the `partOf` ancestors of the transaction data
 * it holds (a held line's header). A target that names nothing (C4V-REF-001) adds nothing, and
 * `holds site` or `holds legalEntity` names no object.
 */
export function tableHeldObjects(model: CompanyModel, table: PhysicalTable): DataKey[] {
  const objects = new Set<DataKey>();
  for (const key of table.holds) {
    const element = model.elements[key];
    if (element?.kind === "attributeGroup") objects.add(element.parent);
    else if (element?.kind === "masterData") objects.add(element.key);
    else if (element?.kind === "transactionData") {
      for (const ancestor of ancestorsOf(model, element.key)) objects.add(ancestor);
    }
  }
  return [...objects].sort(compareElementKeys);
}

/**
 * The attribute groups a table holds (ADR-0042 §2), sorted by key: an object holds its key group
 * (the groups of its key fields; a master-data object without groups and transaction data are
 * their own implicit group), a named group that group, plus the group of the field each column's
 * `maps` ends at (its canonical end, `canonicalMapping`). A field outside the groups of an object
 * that has groups (C4V-MD-006), a target and a path that name nothing add nothing.
 */
export function tableHeldGroups(model: CompanyModel, table: PhysicalTable): DataKey[] {
  const index = mappingIndex(model);
  const groups = new Set<DataKey>();
  const groupOfField = (key: FieldKey): void => {
    const field = model.elements[key];
    if (field?.kind !== "field") return;
    if (field.group !== undefined) groups.add(field.group);
    else if (!index.grouped.has(field.parent)) groups.add(field.parent);
  };
  for (const key of table.holds) {
    const element = model.elements[key];
    if (element?.kind === "attributeGroup" || element?.kind === "transactionData") {
      groups.add(element.key);
    } else if (element?.kind === "masterData") {
      if (!index.grouped.has(element.key)) groups.add(element.key);
      else for (const field of index.keyFields.get(element.key) ?? []) groupOfField(field);
    }
  }
  for (const column of tableColumns(model, table)) {
    if (column.maps === undefined || fieldPathReach(model, column.maps) === undefined) continue;
    const end = canonicalMapping(model, column.maps).at(-1);
    if (end !== undefined) groupOfField(end);
  }
  return [...groups].sort(compareElementKeys);
}

/**
 * The org code column of an org dimension table (ADR-0042 §5): in a table that `holds site` or
 * `holds legalEntity`, its single `key` column, which maps nothing and is not `surrogate` (the
 * code is the org element's well-known property `code`, ADR-0009); with a `surrogate` key, the one
 * column that is no key and not `surrogate` and has no `maps`, `references` or `history` (the org
 * code C4V-SRC-012 looks for). `undefined` for any other table, for a table with no or several
 * key columns, when that column has `maps`, and beside a surrogate key when no such column, or
 * more than one, exists: a surrogate never stands for the code.
 */
export function orgCodeColumn(
  model: CompanyModel,
  table: PhysicalTable,
): PhysicalColumn | undefined {
  if (table.holdsOrg.length === 0) return undefined;
  const columns = tableColumns(model, table);
  const keys = columns.filter((column) => column.keyColumn);
  if (keys.some((column) => column.surrogate)) {
    const codes = columns.filter(
      (column) =>
        !column.keyColumn &&
        !column.surrogate &&
        column.maps === undefined &&
        column.references === undefined &&
        column.history === undefined,
    );
    return codes.length === 1 ? codes[0] : undefined;
  }
  const [only] = keys;
  return keys.length === 1 && only?.maps === undefined ? only : undefined;
}

/**
 * `true` if a column's `datatype` text names a date type (ADR-0042 §6): its type name (the text
 * before any `(` or blank), compared case-insensitively, is `date`, starts with `datetime`
 * (`DATETIME2`, `DATETIMEOFFSET`), is `smalldatetime` or starts with `timestamp` (`TIMESTAMP_NTZ`,
 * `timestamptz`). The datatype stays text and is never checked; `false` without one.
 */
export function isDateDatatype(datatype: string | undefined): boolean {
  const name = (datatype ?? "").trim().split(/[\s(]/, 1)[0]?.toLowerCase() ?? "";
  return (
    name === "date" ||
    name.startsWith("datetime") ||
    name === "smalldatetime" ||
    name.startsWith("timestamp")
  );
}

/**
 * The date column of the date dimension (ADR-0042 §6): in a `kind date` table, its `key` column
 * with a date datatype (`isDateDatatype`) or, when its key is a `surrogate`, the column that maps
 * nothing, references nothing, is no key and has a date datatype; a fact's date column joins it
 * by that column's value. `undefined` for any other table and when no such column, or more than
 * one, exists.
 */
export function dateDimensionColumn(
  model: CompanyModel,
  table: PhysicalTable,
): PhysicalColumn | undefined {
  if (table.tableKind !== "date") return undefined;
  const columns = tableColumns(model, table);
  const keys = columns.filter((column) => column.keyColumn);
  const datedKeys = keys.filter((column) => isDateDatatype(column.datatype));
  if (datedKeys.length > 0) return datedKeys.length === 1 ? datedKeys[0] : undefined;
  if (!keys.some((column) => column.surrogate)) return undefined;
  const dated = columns.filter(
    (column) =>
      !column.keyColumn &&
      column.maps === undefined &&
      column.references === undefined &&
      isDateDatatype(column.datatype),
  );
  return dated.length === 1 ? dated[0] : undefined;
}
