// The loads of physical tables and the roles derived from them (spec 1.2, ADR-0042 §2, §7): the
// tables a table loads from, read transitively, and whether a table is a source, a fact, a
// dimension or another DWH table. Roles are derived, never declared (ADR-0015, ADR-0040 §7). The
// helpers of C4V-SRC-006, -012, -017, -018 and -019 and of the storage checks, the joins and the
// exports later stories add. Pure.

import { systemOf } from "./analysis/system-of";
import { compareElementKeys, type LandscapeKey, type SchemaKey } from "./keys";
import { allElements, type CompanyModel } from "./model";
import type { PhysicalTable } from "./types/schema";
import type { TableRole } from "./types/values";

/** What the helpers read from a model, built once per model (models are never changed). */
interface LoadIndex {
  /** The tables each table loads from directly, without itself, each once and sorted by key. */
  readonly sources: ReadonlyMap<SchemaKey, readonly SchemaKey[]>;
  /** The tables another table loads from. */
  readonly loaded: ReadonlySet<SchemaKey>;
  /** The units (`loadUnit`) that hold a table that loads from a table, itself included. */
  readonly loadingUnits: ReadonlySet<string>;
}

const INDEXES = new WeakMap<CompanyModel, LoadIndex>();

function loadIndex(model: CompanyModel): LoadIndex {
  const known = INDEXES.get(model);
  if (known !== undefined) return known;
  const sources = new Map<SchemaKey, SchemaKey[]>();
  const loaded = new Set<SchemaKey>();
  const loadingUnits = new Set<string>();
  for (const element of allElements(model)) {
    if (element.kind !== "table") continue;
    const targets = element.loadsFrom.filter((key) => model.elements[key]?.kind === "table");
    if (targets.length === 0) continue;
    loadingUnits.add(loadUnit(model, element));
    const others = [...new Set(targets)].filter((key) => key !== element.key);
    for (const key of others) loaded.add(key);
    sources.set(element.key, others.sort(compareElementKeys));
  }
  const index: LoadIndex = { sources, loaded, loadingUnits };
  INDEXES.set(model, index);
  return index;
}

/**
 * The system of a table's schema, at system level (`systemOf`: a container counts as its
 * system); `undefined` when the schema names no system that resolves.
 */
export function tableSystem(model: CompanyModel, table: PhysicalTable): LandscapeKey | undefined {
  const schema = model.elements[table.parent];
  if (schema?.kind !== "schema" || schema.system === undefined) return undefined;
  if (model.elements[schema.system] === undefined) return undefined;
  return systemOf(model, schema.system);
}

/** Where a table's loads count: its system (`tableSystem`), else its schema. */
function loadUnit(model: CompanyModel, table: PhysicalTable): string {
  return tableSystem(model, table) ?? table.parent;
}

/**
 * The tables a table loads from directly (`loadsFrom`), without itself (an incremental load adds
 * nothing), each once and sorted by key. A target that is no table (C4V-REF-001/002) is left out.
 */
export function tableDirectLoadSources(
  model: CompanyModel,
  table: PhysicalTable,
): readonly SchemaKey[] {
  return loadIndex(model).sources.get(table.key) ?? [];
}

/**
 * The tables a table loads from, read transitively (ADR-0042 §7): the tables of its `loadsFrom`,
 * theirs and so on, without the table itself (also on a cycle, C4V-SRC-006), sorted by key. A
 * walk with a queue and no recursion, so a long chain of loads never depends on the stack size.
 *
 */
export function tableLoadSources(model: CompanyModel, table: PhysicalTable): SchemaKey[] {
  const { sources } = loadIndex(model);
  const seen = new Set<SchemaKey>([table.key]);
  const queue: SchemaKey[] = [table.key];
  for (let at = 0; at < queue.length; at++) {
    for (const source of sources.get(queue[at] as SchemaKey) ?? []) {
      if (seen.has(source)) continue;
      seen.add(source);
      queue.push(source);
    }
  }
  return queue.slice(1).sort(compareElementKeys);
}

/**
 * `true` if a table is a DWH table: it loads from a table (`loadsFrom`, also only from itself),
 * or it loads from none, no other table loads from it, its schema has no `landing` and another
 * table of its system loads (a date dimension beside the facts of a DWH). Every other table is a
 * source table: one without `loadsFrom` in a system without loads (ADR-0042 §2), and, in a system
 * whose reporting tables load from its own, one without `loadsFrom` that another table loads from
 * or whose schema says where its loads land (`landing` is a source schema's, ADR-0042 §9). A
 * schema whose `system` does not resolve counts as a system of its own.
 */
export function isDwhTable(model: CompanyModel, table: PhysicalTable): boolean {
  const index = loadIndex(model);
  if (table.loadsFrom.some((key) => model.elements[key]?.kind === "table")) return true;
  if (index.loaded.has(table.key)) return false;
  const schema = model.elements[table.parent];
  if (schema?.kind === "schema" && schema.landing !== undefined) return false;
  return index.loadingUnits.has(loadUnit(model, table));
}

/**
 * The role of a table, derived (ADR-0042 §2): `source` unless it is a DWH table (`isDwhTable`);
 * a DWH table that holds transaction data is a `fact`, one that holds master data (an object or a
 * group), an org dimension (`holds site | legalEntity`) or is the date dimension (`kind date`) a
 * `dimension`, any other `dwh`. A `holds` target that does not resolve (C4V-REF-001) counts for
 * nothing.
 */
export function tableRole(model: CompanyModel, table: PhysicalTable): TableRole {
  if (!isDwhTable(model, table)) return "source";
  const held = table.holds.map((key) => model.elements[key]?.kind);
  if (held.includes("transactionData")) return "fact";
  if (
    held.includes("masterData") ||
    held.includes("attributeGroup") ||
    table.holdsOrg.length > 0 ||
    table.tableKind === "date"
  ) {
    return "dimension";
  }
  return "dwh";
}

/**
 * The DWH systems of a model (ADR-0042 §11): the systems (`tableSystem`, a container
 * counts as its system) that hold a DWH table (`isDwhTable`), each once and sorted by key. They
 * are the targets the dbt export offers; a DWH table whose schema names no system that resolves
 * adds none.
 */
export function dwhSystems(model: CompanyModel): LandscapeKey[] {
  const systems = new Set<LandscapeKey>();
  for (const element of allElements(model)) {
    if (element.kind !== "table" || !isDwhTable(model, element)) continue;
    const system = tableSystem(model, element);
    if (system !== undefined) systems.add(system);
  }
  return [...systems].sort(compareElementKeys);
}
