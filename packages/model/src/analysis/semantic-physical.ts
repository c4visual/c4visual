/**
 * The physical layer of the derived business model (spec 1.2, ADR-0042 §2, §7):
 * where the business data is stored and how a KPI's number travels from the source column to the
 * DWH, computed from the schemas, tables and columns, never declared. Part of `semanticModel`
 * (`SemanticModel.physical`); `findSource(model, field)` answers it for one field.
 *
 * - **Storage** per object, group and field: the tables and columns that store it, the tables of
 *   its leading system (master data) or of the system that creates its records (transaction
 *   data) first. A column stores the field its `maps` ends at (`canonicalMapping`); a table stores
 *   what it `holds` (an object its key group) and the groups of the fields its columns map. A
 *   column with `references` maps the role its key stands for, not a value: it is never storage
 *   and never lineage (ADR-0042 §2).
 * - **Table lineage** along `loadsFrom`, read transitively; nothing else makes a load.
 * - **Column lineage:** a DWH column is loaded from the non-`references` columns that store the
 *   same field in the nearest tables its table loads from, preferring the columns with the same
 *   mapping identity (`canonicalMapping`: the role chain and the field, so two roles ending at one
 *   field stay apart), then the tables of the system that leads the field's group, then of the
 *   system that creates its records (the origin), then the tables whose declared `holds` names the
 *   field's object or group. Two or more left are ambiguous (C4V-SRC-016).
 * - **The KPI origin to the column** ("Woher kommt die Zahl?"): a measure's field → its source
 *   columns → its DWH columns, and the tables that store the measure's data.
 * - **Coverage:** KPIs reaching a source column, facts with a fact table, dimensions with a
 *   dimension table.
 *
 * Systems are compared at system level (`systemOf`: a schema's container is its system). Plain
 * JSON, every list sorted, no clock. Hostile files are capped: at most
 * `MAX_TABLES_PER_SCHEMA` tables of a schema and `MAX_COLUMNS_PER_TABLE` columns of a table are
 * read (the first by key), and a lineage walk follows at most `MAX_LINEAGE_DEPTH` loads and visits
 * at most `MAX_LINEAGE_TABLES` tables or columns.
 */

import { fieldPathReach, recordOrigin } from "../field-paths";
import { formulaOperands } from "../formula";
import {
  compareElementKeys,
  type DataKey,
  type FieldKey,
  type LandscapeKey,
  type MeasureKey,
  type SchemaKey,
} from "../keys";
import { measureField, measureObject } from "../measure-data";
import { allElements, type CompanyModel } from "../model";
import { canonicalMapping } from "../schema-mappings";
import { tableDirectLoadSources, tableRole, tableSystem } from "../table-roles";
import type { DataField } from "../types/data";
import type { Measure } from "../types/measure";
import type { PhysicalColumn, PhysicalTable } from "../types/schema";
import type { OrgDimension, TableRole } from "../types/values";
import { masterDataLineage } from "./lineage";
import { systemOf } from "./system-of";

// ---------------------------------------------------------------------------------------------
// Types

/** A table that stores some data. */
export interface StoredTable {
  readonly table: SchemaKey;
  /** The table's system (`tableSystem`, a container counts as its system); absent if none resolves. */
  readonly system?: LandscapeKey;
  /** The table's derived role (`tableRole`). */
  readonly role: TableRole;
  /**
   * The table's system leads the data's attribute group (master data) or creates its records (the
   * origin of transaction data, else its nearest header's), compared at system level.
   */
  readonly leading: boolean;
}

/** A column that stores a field: a non-`references` column whose `maps` ends at it. */
export interface StoredColumn {
  readonly column: SchemaKey;
  readonly table: SchemaKey;
  /** The table's system (`tableSystem`); absent if none resolves. */
  readonly system?: LandscapeKey;
  /** The table's derived role (`tableRole`). */
  readonly role: TableRole;
  /** The table's system leads the field's group or creates its records (`StoredTable.leading`). */
  readonly leading: boolean;
}

/** The tables that store an object or an attribute group, leading first, then by key. */
export interface DataStorage {
  readonly data: DataKey;
  readonly tables: readonly StoredTable[];
}

/** The columns that store a field, leading first, then by key. */
export interface FieldStorage {
  readonly field: FieldKey;
  readonly columns: readonly StoredColumn[];
}

/** Where the business data is stored, sparse: only stored data, by key. */
export interface SemanticStorage {
  /** Master data and transaction data some table stores (one of its groups). */
  readonly objects: readonly DataStorage[];
  /**
   * Attribute groups some table stores: explicit groups, the object of an implicit group, and
   * transaction data (its own group).
   */
  readonly groups: readonly DataStorage[];
  /** Fields some non-`references` column maps (its canonical end). */
  readonly fields: readonly FieldStorage[];
}

/** A table's loads (`loadsFrom`, ADR-0042 §7). */
export interface TableLineage {
  readonly table: SchemaKey;
  /** The table's system (`tableSystem`); absent if none resolves. */
  readonly system?: LandscapeKey;
  readonly role: TableRole;
  /** The tables it loads from directly, without itself (an incremental load), by key. */
  readonly loadsFrom: readonly SchemaKey[];
  /** The tables it loads from, read transitively (bounded), by key. */
  readonly sources: readonly SchemaKey[];
  /** The tables that load from it directly, by key. */
  readonly loadedBy: readonly SchemaKey[];
}

/** Where a mapped, non-`references` column of a DWH table is loaded from. */
export interface ColumnLineage {
  readonly column: SchemaKey;
  readonly table: SchemaKey;
  /** The field it stores: its `maps` path's canonical end. */
  readonly field: FieldKey;
  /**
   * The columns it is loaded from: those storing the same field in the nearest tables its table
   * loads from, after the preference (leading system, origin, a table holding the data), by key.
   * Empty when none does; two or more when ambiguous.
   */
  readonly sources: readonly SchemaKey[];
  /** `sources` has two or more columns: the lineage cannot be decided (C4V-SRC-016). */
  readonly ambiguous: boolean;
  /** The columns of source tables the value comes from, following `sources` (bounded), by key. */
  readonly origins: readonly SchemaKey[];
}

/** Where a measure's number is stored ("Woher kommt die Zahl?", down to the column). */
export interface MeasurePhysicalOrigin {
  readonly measure: MeasureKey;
  /** The `from` field (`measureField`). */
  readonly field?: FieldKey;
  /** The data whose records it aggregates (`measureObject`). */
  readonly data?: DataKey;
  /** The columns of source tables that store the field, leading first, then by key. */
  readonly sourceColumns: readonly StoredColumn[];
  /** The columns of DWH tables that store the field (`columns` has their lineage). */
  readonly dwhColumns: readonly StoredColumn[];
  /** The source tables that store the data, leading first, then by key. */
  readonly sourceTables: readonly StoredTable[];
  /** The DWH tables that store the data, leading first, then by key. */
  readonly dwhTables: readonly StoredTable[];
}

/** A fact and its DWH fact tables: the tables with role `fact` that hold it. */
export interface FactTables {
  readonly fact: DataKey;
  readonly tables: readonly SchemaKey[];
}

/**
 * A dimension and its DWH dimension tables: the tables with role `dimension` that hold the
 * master data (the object or one of its groups) or the org dimension (`holds site`).
 */
export interface DimensionTables {
  /** A master-data key or an org dimension (`DimensionRef`). */
  readonly dimension: DataKey | OrgDimension;
  readonly tables: readonly SchemaKey[];
}

/** How far the KPIs and the derived model reach the physical layer. */
export interface PhysicalCoverage {
  /**
   * The measures reaching a source column, by key: a field with a source column, a record count
   * whose data a source table stores, a formula whose operands all reach one.
   */
  readonly sourced: readonly MeasureKey[];
  /** Per fact of the derived model, in its order. */
  readonly facts: readonly FactTables[];
  /** Per dimension of the derived model, in its order. */
  readonly dimensions: readonly DimensionTables[];
}

/** The physical layer of the derived business model (`SemanticModel.physical`). */
export interface SemanticPhysical {
  readonly storage: SemanticStorage;
  /** Every table read (see the caps), by key. */
  readonly tables: readonly TableLineage[];
  /** Every mapped, non-`references` column of a DWH table, by key. */
  readonly columns: readonly ColumnLineage[];
  /** Per measure, by key. */
  readonly measures: readonly MeasurePhysicalOrigin[];
  readonly coverage: PhysicalCoverage;
}

/** Where a field is stored and loaded (`findSource`, for MCP). */
export interface FieldSource {
  readonly field: FieldKey;
  /** The columns of source tables that store it, leading first, then by key. */
  readonly sources: readonly StoredColumn[];
  /** The columns of DWH tables that store it, leading first, then by key. */
  readonly dwh: readonly StoredColumn[];
  /** The lineage of each of `dwh`, by column. */
  readonly lineage: readonly ColumnLineage[];
}

// ---------------------------------------------------------------------------------------------
// Caps against hostile files

/** The most tables of one schema the analysis reads, the first by key. */
export const MAX_TABLES_PER_SCHEMA = 1000;

/** The most columns of one table the analysis reads, the first by key (SQL Server's limit). */
export const MAX_COLUMNS_PER_TABLE = 1024;

/** The most loads a lineage walk follows from a table or a column. */
export const MAX_LINEAGE_DEPTH = 16;

/** The most tables (or columns) one lineage walk visits. */
export const MAX_LINEAGE_TABLES = 256;

// ---------------------------------------------------------------------------------------------
// The physical analysis, once per model

interface PhysicalIndex {
  readonly storage: SemanticStorage;
  readonly tables: readonly TableLineage[];
  readonly columns: readonly ColumnLineage[];
  /** The storage of each field, object and group, by key. */
  readonly fieldStorage: ReadonlyMap<FieldKey, readonly StoredColumn[]>;
  readonly dataStorage: ReadonlyMap<DataKey, readonly StoredTable[]>;
  readonly lineage: ReadonlyMap<SchemaKey, ColumnLineage>;
  /** The tables read, by key. */
  readonly tableByKey: ReadonlyMap<SchemaKey, PhysicalTable>;
  /** The tables read with their system, role and the columns read (`physicalTables`). */
  readonly read: readonly PhysicalTableRead[];
}

/** A table the analysis reads (its caps applied), with its system, role and columns. */
export interface PhysicalTableRead {
  readonly table: PhysicalTable;
  /** `tableSystem`; absent if none resolves. */
  readonly system?: LandscapeKey;
  readonly role: TableRole;
  /** The columns read, by key. */
  readonly columns: readonly PhysicalColumn[];
}

const INDEXES = new WeakMap<CompanyModel, PhysicalIndex>();

function physicalIndex(model: CompanyModel): PhysicalIndex {
  const known = INDEXES.get(model);
  if (known !== undefined) return known;
  const index = buildIndex(model);
  INDEXES.set(model, index);
  return index;
}

/** A table read by the analysis, with what it is looked up by. */
interface TableEntry {
  readonly table: PhysicalTable;
  readonly system?: LandscapeKey;
  readonly role: TableRole;
  /** Its non-`references` columns with a `maps` that resolves, and the field each stores. */
  readonly stored: readonly StoredMapping[];
}

/** A column that stores a field, with its mapping's identity (its canonical path, as text). */
interface StoredMapping {
  readonly column: PhysicalColumn;
  readonly field: FieldKey;
  readonly identity: string;
}

function buildIndex(model: CompanyModel): PhysicalIndex {
  // The tables and columns read: per schema and per table the first by key (allElements sorts).
  const tablesPerSchema = new Map<SchemaKey, number>();
  const read: PhysicalTable[] = [];
  const columnsOf = new Map<SchemaKey, PhysicalColumn[]>();
  const fields = new Map<FieldKey, DataField>();
  const grouped = new Set<DataKey>();
  const keyFields = new Map<DataKey, DataField[]>();
  const columns: PhysicalColumn[] = [];
  const transactions: DataKey[] = [];
  for (const element of allElements(model)) {
    if (element.kind === "table") {
      const count = tablesPerSchema.get(element.parent) ?? 0;
      tablesPerSchema.set(element.parent, count + 1);
      if (count < MAX_TABLES_PER_SCHEMA) {
        read.push(element);
        columnsOf.set(element.key, []);
      }
    } else if (element.kind === "column") {
      columns.push(element);
    } else if (element.kind === "field") {
      fields.set(element.key, element);
      if (element.keyField) push(keyFields, element.parent, element);
    } else if (element.kind === "attributeGroup") {
      grouped.add(element.parent);
    } else if (element.kind === "transactionData") {
      transactions.push(element.key);
    }
  }
  for (const column of columns) {
    const list = columnsOf.get(column.parent);
    if (list !== undefined && list.length < MAX_COLUMNS_PER_TABLE) list.push(column);
  }

  const authority = authorities(model, transactions);
  /** The group a field's value belongs to: its group, an implicit group's object, else none. */
  const groupOf = (field: DataField): DataKey | undefined =>
    field.group ?? (grouped.has(field.parent) ? undefined : field.parent);
  const fieldAuthority = (field: DataField): ReadonlySet<LandscapeKey> => {
    const group = groupOf(field);
    return group === undefined ? EMPTY : (authority.get(group) ?? EMPTY);
  };

  const entries = new Map<SchemaKey, TableEntry>();
  for (const table of read) {
    const stored: StoredMapping[] = [];
    for (const column of columnsOf.get(table.key) ?? []) {
      if (column.references !== undefined || column.maps === undefined) continue;
      if (fieldPathReach(model, column.maps) === undefined) continue;
      const canonical = canonicalMapping(model, column.maps);
      const end = canonical.at(-1);
      if (end !== undefined && fields.has(end)) {
        stored.push({ column, field: end, identity: canonical.join(" ") });
      }
    }
    const system = tableSystem(model, table);
    entries.set(table.key, {
      table,
      ...(system === undefined ? {} : { system }),
      role: tableRole(model, table),
      stored,
    });
  }

  // Storage.
  const fieldStorage = new Map<FieldKey, StoredColumn[]>();
  const groupStorage = new Map<DataKey, Map<SchemaKey, StoredTable>>();
  const objectStorage = new Map<DataKey, Map<SchemaKey, StoredTable>>();
  const storeData = (
    into: Map<DataKey, Map<SchemaKey, StoredTable>>,
    data: DataKey,
    entry: TableEntry,
  ): void => {
    let tables = into.get(data);
    if (tables === undefined) {
      tables = new Map();
      into.set(data, tables);
    }
    if (tables.has(entry.table.key)) return;
    const leading = entry.system !== undefined && authority.get(data)?.has(entry.system) === true;
    tables.set(entry.table.key, storedTable(entry, leading));
  };
  for (const entry of entries.values()) {
    const groups = new Set<DataKey>();
    const objects = new Set<DataKey>();
    for (const key of entry.table.holds) {
      const element = model.elements[key];
      if (element?.kind === "attributeGroup") {
        groups.add(element.key);
        objects.add(element.parent);
      } else if (element?.kind === "transactionData") {
        groups.add(element.key);
        objects.add(element.key);
      } else if (element?.kind === "masterData") {
        objects.add(element.key);
        // An object holds its key group (ADR-0042 §2).
        if (!grouped.has(element.key)) groups.add(element.key);
        else {
          for (const field of keyFields.get(element.key) ?? []) {
            const group = groupOf(field);
            if (group !== undefined) groups.add(group);
          }
        }
      }
    }
    for (const { column, field: key } of entry.stored) {
      const field = fields.get(key) as DataField;
      const group = groupOf(field);
      if (group !== undefined) groups.add(group);
      objects.add(field.parent);
      const leading = entry.system !== undefined && fieldAuthority(field).has(entry.system);
      push(fieldStorage, key, {
        column: column.key,
        table: entry.table.key,
        ...(entry.system === undefined ? {} : { system: entry.system }),
        role: entry.role,
        leading,
      });
    }
    for (const group of groups) storeData(groupStorage, group, entry);
    for (const object of objects) storeData(objectStorage, object, entry);
  }
  for (const list of fieldStorage.values()) list.sort(leadingFirst((c) => c.column));
  const dataLists = (into: Map<DataKey, Map<SchemaKey, StoredTable>>): DataStorage[] =>
    [...into.entries()]
      .sort(([a], [b]) => compareElementKeys(a, b))
      .map(([data, tables]) => ({
        data,
        tables: [...tables.values()].sort(leadingFirst((t) => t.table)),
      }));
  const storage: SemanticStorage = {
    objects: dataLists(objectStorage),
    groups: dataLists(groupStorage),
    fields: [...fieldStorage.entries()]
      .sort(([a], [b]) => compareElementKeys(a, b))
      .map(([field, list]) => ({ field, columns: list })),
  };
  const dataStorage = new Map<DataKey, readonly StoredTable[]>();
  for (const { data, tables } of storage.objects) dataStorage.set(data, tables);
  for (const { data, tables } of storage.groups) {
    if (!dataStorage.has(data)) dataStorage.set(data, tables);
  }

  // Table lineage.
  const direct = new Map<SchemaKey, readonly SchemaKey[]>();
  const loadedBy = new Map<SchemaKey, SchemaKey[]>();
  for (const entry of entries.values()) {
    const sources = tableDirectLoadSources(model, entry.table).filter((key) => entries.has(key));
    direct.set(entry.table.key, sources);
    for (const source of sources) push(loadedBy, source, entry.table.key);
  }
  const levels = new Map<SchemaKey, readonly (readonly SchemaKey[])[]>();
  const tables: TableLineage[] = [];
  for (const entry of entries.values()) {
    const key = entry.table.key;
    const byLevel = loadLevels(key, direct);
    levels.set(key, byLevel);
    tables.push({
      table: key,
      ...(entry.system === undefined ? {} : { system: entry.system }),
      role: entry.role,
      loadsFrom: direct.get(key) ?? [],
      sources: byLevel.flat().sort(compareElementKeys),
      loadedBy: (loadedBy.get(key) ?? []).sort(compareElementKeys),
    });
  }

  // Column lineage: the nearest level of load sources with a column storing the same field.
  const holdsData = (entry: TableEntry, field: DataField): boolean => {
    const group = groupOf(field);
    return entry.table.holds.some((key) => key === field.parent || key === group);
  };
  const byTableField = new Map<SchemaKey, Map<FieldKey, StoredMapping[]>>();
  for (const entry of entries.values()) {
    const map = new Map<FieldKey, StoredMapping[]>();
    for (const stored of entry.stored) push(map, stored.field, stored);
    byTableField.set(entry.table.key, map);
  }
  type Candidate = { readonly stored: StoredMapping; readonly entry: TableEntry };
  const sourcesOf = new Map<SchemaKey, { field: FieldKey; sources: SchemaKey[] }>();
  for (const entry of entries.values()) {
    if (entry.role === "source") continue;
    for (const { column, field: key, identity } of entry.stored) {
      const field = fields.get(key) as DataField;
      let candidates: Candidate[] = [];
      for (const level of levels.get(entry.table.key) ?? []) {
        for (const table of level) {
          for (const found of byTableField.get(table)?.get(key) ?? []) {
            // The candidates are bounded too.
            if (candidates.length >= MAX_LINEAGE_TABLES) break;
            candidates.push({ stored: found, entry: entries.get(table) as TableEntry });
          }
        }
        if (candidates.length > 0) break;
      }
      // The same mapping (role chain and field), then the leading system (master data), then
      // the origin (transaction data), then a holding table.
      const claims = fieldAuthority(field);
      const master = model.elements[field.parent]?.kind === "masterData";
      const preferences: ((c: Candidate) => boolean)[] = [
        (c) => c.stored.identity === identity,
        (c) => master && c.entry.system !== undefined && claims.has(c.entry.system),
        (c) => !master && c.entry.system !== undefined && claims.has(c.entry.system),
        (c) => holdsData(c.entry, field),
      ];
      for (const prefer of preferences) {
        if (candidates.length < 2) break;
        const preferred = candidates.filter(prefer);
        if (preferred.length > 0) candidates = preferred;
      }
      sourcesOf.set(column.key, {
        field: key,
        sources: candidates.map((c) => c.stored.column.key).sort(compareElementKeys),
      });
    }
  }
  const lineage = new Map<SchemaKey, ColumnLineage>();
  for (const [column, { field, sources }] of [...sourcesOf].sort(([a], [b]) =>
    compareElementKeys(a, b),
  )) {
    const table = (model.elements[column] as PhysicalColumn).parent;
    lineage.set(column, {
      column,
      table,
      field,
      sources,
      ambiguous: sources.length > 1,
      origins: originColumns(sources, sourcesOf, (key) => {
        const parent = (model.elements[key] as PhysicalColumn).parent;
        return entries.get(parent)?.role === "source";
      }),
    });
  }

  return {
    storage,
    tables,
    columns: [...lineage.values()],
    fieldStorage,
    dataStorage,
    lineage,
    tableByKey: new Map(read.map((table) => [table.key, table])),
    read: [...entries.values()].map((entry) => ({
      table: entry.table,
      ...(entry.system === undefined ? {} : { system: entry.system }),
      role: entry.role,
      columns: columnsOf.get(entry.table.key) ?? [],
    })),
  };
}

/**
 * The systems that may claim a group's data, at system level: a master-data group's (or implicit
 * group's) leading systems, and transaction data's origin (its own, else its nearest header's).
 */
function authorities(
  model: CompanyModel,
  transactions: readonly DataKey[],
): Map<DataKey, Set<LandscapeKey>> {
  const result = new Map<DataKey, Set<LandscapeKey>>();
  for (const object of masterDataLineage(model)) {
    const all = new Set<LandscapeKey>();
    for (const group of object.groups) {
      const systems = new Set(group.leading.map((l) => l.system));
      result.set(group.data, systems);
      for (const system of systems) all.add(system);
    }
    if (!result.has(object.object)) result.set(object.object, all);
  }
  for (const key of transactions) result.set(key, originSystemsOfObject(model, key));
  return result;
}

/**
 * The system that creates transaction data's records: its origin, else its nearest header's
 * (`recordOrigin`, resolved once per record).
 */
function originSystemsOfObject(model: CompanyModel, object: DataKey): Set<LandscapeKey> {
  const origin = recordOrigin(model, object);
  return origin === undefined ? new Set() : new Set([systemOf(model, origin)]);
}

/**
 * The tables `table` loads from, level by level (the direct ones first), each once and without
 * itself: at most `MAX_LINEAGE_DEPTH` levels and `MAX_LINEAGE_TABLES` tables, each level by key.
 */
function loadLevels(
  table: SchemaKey,
  direct: ReadonlyMap<SchemaKey, readonly SchemaKey[]>,
): SchemaKey[][] {
  const seen = new Set<SchemaKey>([table]);
  const levels: SchemaKey[][] = [];
  let count = 0;
  for (let frontier = [table]; frontier.length > 0 && levels.length < MAX_LINEAGE_DEPTH; ) {
    const next: SchemaKey[] = [];
    for (const key of frontier) {
      for (const source of direct.get(key) ?? []) {
        if (seen.has(source) || count >= MAX_LINEAGE_TABLES) continue;
        seen.add(source);
        next.push(source);
        count++;
      }
    }
    if (next.length === 0) break;
    levels.push(next.sort(compareElementKeys));
    frontier = next;
  }
  return levels;
}

/**
 * The columns of source tables reached by following `sources` from `start`: at most
 * `MAX_LINEAGE_DEPTH` steps and `MAX_LINEAGE_TABLES` columns, by key.
 */
function originColumns(
  start: readonly SchemaKey[],
  sourcesOf: ReadonlyMap<SchemaKey, { readonly sources: readonly SchemaKey[] }>,
  isSource: (column: SchemaKey) => boolean,
): SchemaKey[] {
  const origins = new Set<SchemaKey>();
  const seen = new Set<SchemaKey>(start);
  let frontier = [...start];
  for (let depth = 0; frontier.length > 0 && depth < MAX_LINEAGE_DEPTH; depth++) {
    const next: SchemaKey[] = [];
    for (const column of frontier) {
      if (isSource(column)) {
        origins.add(column);
        continue;
      }
      for (const source of sourcesOf.get(column)?.sources ?? []) {
        if (seen.has(source) || seen.size >= MAX_LINEAGE_TABLES) continue;
        seen.add(source);
        next.push(source);
      }
    }
    frontier = next;
  }
  return [...origins].sort(compareElementKeys);
}

// ---------------------------------------------------------------------------------------------
// The public analysis

/**
 * The physical layer of the derived business model: storage, table and column lineage, the KPI
 * origin to the column and the coverage. `facts` and `dimensions` are the derived model's, in
 * its order (`semanticModel` passes them).
 */
export function semanticPhysical(
  model: CompanyModel,
  measures: readonly Measure[],
  facts: readonly DataKey[],
  dimensions: readonly (DataKey | OrgDimension)[],
): SemanticPhysical {
  const index = physicalIndex(model);
  const origins = measures.map((measure) => measureOrigin(model, index, measure));
  return {
    storage: index.storage,
    tables: index.tables,
    columns: index.columns,
    measures: origins,
    coverage: physicalCoverage(model, index, measures, origins, facts, dimensions),
  };
}

/**
 * Where a field is stored and loaded (MCP's `find_source`): the columns of source tables that
 * store it, the columns of DWH tables that store it and their lineage. A `references` column is
 * never one of them (ADR-0042 §2). Empty lists for a field no column stores or no field.
 */
export function findSource(model: CompanyModel, field: FieldKey): FieldSource {
  const index = physicalIndex(model);
  const columns = index.fieldStorage.get(field) ?? [];
  const dwh = columns.filter((c) => c.role !== "source");
  return {
    field,
    sources: columns.filter((c) => c.role === "source"),
    dwh,
    lineage: dwh
      .map((c) => index.lineage.get(c.column))
      .filter((l): l is ColumnLineage => l !== undefined)
      .sort((a, b) => compareElementKeys(a.column, b.column)),
  };
}

/**
 * The tables the analysis reads (the caps applied), by key, with their system, role and the
 * columns read: what the join paths (`semantic-joins.ts`) build on. Not public API.
 */
export function physicalTables(model: CompanyModel): readonly PhysicalTableRead[] {
  return physicalIndex(model).read;
}

/**
 * The lineage of every mapped, non-`references` column of a DWH table the analysis reads (the caps
 * applied), by key (`SemanticPhysical.columns`): what C4V-SRC-016 reads. Not public API.
 */
export function physicalColumnLineage(model: CompanyModel): readonly ColumnLineage[] {
  return physicalIndex(model).columns;
}

function measureOrigin(
  model: CompanyModel,
  index: PhysicalIndex,
  measure: Measure,
): MeasurePhysicalOrigin {
  const field = measureField(model, measure);
  const data = measureObject(model, measure);
  const columns = field === undefined ? [] : (index.fieldStorage.get(field.key) ?? []);
  const tables = data === undefined ? [] : (index.dataStorage.get(data.key) ?? []);
  return {
    measure: measure.key,
    ...(field === undefined ? {} : { field: field.key }),
    ...(data === undefined ? {} : { data: data.key }),
    sourceColumns: columns.filter((c) => c.role === "source"),
    dwhColumns: columns.filter((c) => c.role !== "source"),
    sourceTables: tables.filter((t) => t.role === "source"),
    dwhTables: tables.filter((t) => t.role !== "source"),
  };
}

function physicalCoverage(
  model: CompanyModel,
  index: PhysicalIndex,
  measures: readonly Measure[],
  origins: readonly MeasurePhysicalOrigin[],
  facts: readonly DataKey[],
  dimensions: readonly (DataKey | OrgDimension)[],
): PhysicalCoverage {
  const sourced = new Set<MeasureKey>();
  for (const origin of origins) {
    const reaches =
      origin.field !== undefined
        ? origin.sourceColumns.length > 0
        : origin.data !== undefined && origin.sourceTables.length > 0;
    if (reaches) sourced.add(origin.measure);
  }
  // A formula reaches a source column when all its operands do.
  const reached = closeOverFormulas(
    measures,
    (measure) => (measure.formula === undefined ? [] : formulaOperands(measure.formula)),
    sourced,
  );
  const factTables = new Map<DataKey, SchemaKey[]>();
  const dimensionTables = new Map<DataKey | OrgDimension, SchemaKey[]>();
  for (const lineage of index.tables) {
    const table = index.tableByKey.get(lineage.table) as PhysicalTable;
    if (lineage.role === "fact") {
      for (const key of new Set(table.holds)) {
        if (model.elements[key]?.kind === "transactionData") push(factTables, key, table.key);
      }
    } else if (lineage.role === "dimension") {
      const held = new Set<DataKey | OrgDimension>(table.holdsOrg);
      for (const key of table.holds) {
        const element = model.elements[key];
        if (element?.kind === "masterData") held.add(element.key);
        else if (element?.kind === "attributeGroup") held.add(element.parent);
      }
      for (const dimension of held) push(dimensionTables, dimension, table.key);
    }
  }
  return {
    sourced: measures.filter((m) => reached.has(m.key)).map((m) => m.key),
    facts: facts.map((fact) => ({ fact, tables: factTables.get(fact) ?? [] })),
    dimensions: dimensions.map((dimension) => ({
      dimension,
      tables: dimensionTables.get(dimension) ?? [],
    })),
  };
}

/**
 * `base` and every formula measure whose operands are all in the result, transitively (the least
 * such set): how far a property of the measures (a time field, a source column) carries through
 * formulas. A formula without operands, or with one that names no measure, never joins; nor does a
 * formula cycle. A worklist over the operands' dependents, each formula's operands read once:
 * linear in the measures and their operands, whatever the order of a formula chain. Not public
 * API (`semantic-model.ts` uses it too).
 */
export function closeOverFormulas(
  measures: readonly Measure[],
  operandsOf: (measure: Measure) => readonly MeasureKey[],
  base: ReadonlySet<MeasureKey>,
): Set<MeasureKey> {
  const result = new Set(base);
  const waiting = new Map<MeasureKey, number>();
  const dependents = new Map<MeasureKey, MeasureKey[]>();
  const ready: MeasureKey[] = [];
  for (const measure of measures) {
    if (measure.formula === undefined || result.has(measure.key)) continue;
    const operands = new Set(operandsOf(measure));
    if (operands.size === 0) continue;
    let open = 0;
    for (const operand of operands) {
      if (result.has(operand)) continue;
      open++;
      push(dependents, operand, measure.key);
    }
    if (open === 0) ready.push(measure.key);
    else waiting.set(measure.key, open);
  }
  for (let key = ready.pop(); key !== undefined; key = ready.pop()) {
    result.add(key);
    for (const dependent of dependents.get(key) ?? []) {
      const open = (waiting.get(dependent) ?? 0) - 1;
      waiting.set(dependent, open);
      if (open === 0) ready.push(dependent);
    }
  }
  return result;
}

// ---------------------------------------------------------------------------------------------
// Helpers

const EMPTY: ReadonlySet<LandscapeKey> = new Set();

function storedTable(entry: TableEntry, leading: boolean): StoredTable {
  return {
    table: entry.table.key,
    ...(entry.system === undefined ? {} : { system: entry.system }),
    role: entry.role,
    leading,
  };
}

/** Leading first, then by key. */
function leadingFirst<T extends { readonly leading: boolean }>(
  keyOf: (item: T) => SchemaKey,
): (a: T, b: T) => number {
  return (a, b) =>
    (a.leading === b.leading ? 0 : a.leading ? -1 : 1) || compareElementKeys(keyOf(a), keyOf(b));
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
