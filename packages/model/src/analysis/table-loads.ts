/**
 * The loads of the physical tables and the interfaces that cover them (spec 1.2, ADR-0042 §7,
 * §8): one entry per direct load (`loadsFrom`, a self-load adds nothing), the
 * attribute groups it carries and, for a load between two systems, the interfaces that bring that
 * data from the source table's system to the loading table's. The load rhythm is the covering
 * interface's `trigger` (tables have none, ADR-0042 §7). The reading of C4V-SRC-005, which reports
 * the `uncovered` groups: one source of truth for the check, the loads table of the Architektur
 * tab and later readers.
 *
 * - **What a load carries** (`loadedGroups`): the groups both tables hold (`tableHeldGroups`). A
 *   load whose tables share no group carries nothing the model knows: no interface, nothing
 *   uncovered.
 * - **Covering interfaces:** only for a load whose two tables' systems (`tableSystem`, at system
 *   level) resolve and differ. An interface counts when it leads from the source table's system to
 *   the loading table's (source to target or middleware, target to source of a bidirectional one,
 *   endpoints at system level, `systemOf`; manual ones count) and carries one of the load's
 *   groups: the group or its object, for transaction data the data or one of its `partOf`
 *   headers (a header carries its lines).
 *
 * Pure and deterministic: loads by loading table, then source table; every list by key. The
 * interfaces are indexed once per call by the pair of systems and the data they carry, so loads
 * and interfaces never multiply.
 */

import { ancestorsOf } from "../field-paths";
import {
  compareElementKeys,
  type DataKey,
  type InterfaceKey,
  type LandscapeKey,
  type SchemaKey,
} from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { tableHeldGroups } from "../schema-mappings";
import { tableDirectLoadSources, tableSystem } from "../table-roles";
import type { PhysicalTable } from "../types/schema";
import { systemOf } from "./system-of";

/** One direct load of a table (`loadsFrom`). */
export interface TableLoad {
  /** The loading table. */
  readonly table: SchemaKey;
  /** The table it loads from. */
  readonly from: SchemaKey;
  /** The loading table's system (`tableSystem`); absent if none resolves. */
  readonly system?: LandscapeKey;
  /** The source table's system (`tableSystem`); absent if none resolves. */
  readonly fromSystem?: LandscapeKey;
  /** The attribute groups the load carries (`loadedGroups`), by key. */
  readonly data: readonly DataKey[];
  /**
   * The interfaces that bring some of `data` from `fromSystem` to `system`, by key. Empty for a
   * load within one system or with a system that does not resolve.
   */
  readonly interfaces: readonly InterfaceKey[];
  /**
   * The groups of `data` no interface brings (C4V-SRC-005), by key. Empty for a load within one
   * system or with a system that does not resolve: those are not checked.
   */
  readonly uncovered: readonly DataKey[];
}

/** The interfaces per pair of systems (`pairKey`) and per data they carry. */
type CarriedBy = ReadonlyMap<string, ReadonlyMap<DataKey, ReadonlySet<InterfaceKey>>>;

/** Every direct load of every table, by loading table, then source table. */
export function tableLoads(model: CompanyModel): TableLoad[] {
  const carriedBy = interfacesByPair(model);
  const held = new Map<SchemaKey, readonly DataKey[]>();
  const loads: TableLoad[] = [];
  for (const table of elementsOfKind(model, "table")) {
    const system = tableSystem(model, table);
    for (const key of tableDirectLoadSources(model, table)) {
      const source = model.elements[key];
      if (source?.kind !== "table") continue;
      const fromSystem = tableSystem(model, source);
      const data = loadedGroups(model, held, table, source).sort(compareElementKeys);
      const checked = system !== undefined && fromSystem !== undefined && system !== fromSystem;
      const between = checked ? carriedBy.get(pairKey(fromSystem, system)) : undefined;
      const interfaces = new Set<InterfaceKey>();
      const uncovered: DataKey[] = [];
      for (const group of checked ? data : []) {
        const covering = carriersOf(model, between, group);
        if (covering.length === 0) uncovered.push(group);
        for (const iface of covering) interfaces.add(iface);
      }
      loads.push({
        table: table.key,
        from: source.key,
        ...(system === undefined ? {} : { system }),
        ...(fromSystem === undefined ? {} : { fromSystem }),
        data,
        interfaces: [...interfaces].sort(compareElementKeys),
        uncovered,
      });
    }
  }
  return loads;
}

/**
 * Every interface by the pairs of systems it connects (source → target, source → middleware and,
 * for a bidirectional one, target → source) and by each data it carries.
 */
function interfacesByPair(model: CompanyModel): CarriedBy {
  const pairs = new Map<string, Map<DataKey, Set<InterfaceKey>>>();
  for (const iface of elementsOfKind(model, "interface")) {
    const source = systemOf(model, iface.source);
    const target = systemOf(model, iface.target);
    const middleware =
      iface.middleware === undefined ? undefined : systemOf(model, iface.middleware);
    const keys = [
      pairKey(source, target),
      ...(middleware === undefined ? [] : [pairKey(source, middleware)]),
      ...(iface.bidirectional ? [pairKey(target, source)] : []),
    ];
    for (const key of keys) {
      let byData = pairs.get(key);
      if (byData === undefined) {
        byData = new Map();
        pairs.set(key, byData);
      }
      for (const data of iface.carries) {
        let set = byData.get(data);
        if (set === undefined) {
          set = new Set();
          byData.set(data, set);
        }
        set.add(iface.key);
      }
    }
  }
  return pairs;
}

/**
 * The interfaces of one pair that carry `group`: the group itself or its object (an interface
 * carrying the object carries every group), for transaction data the data or one of its `partOf`
 * headers (a header carries its lines), by `carriedNames`, which C4V-SRC-003's `carriesGroup` reads too.
 */
function carriersOf(
  model: CompanyModel,
  between: ReadonlyMap<DataKey, ReadonlySet<InterfaceKey>> | undefined,
  group: DataKey,
): InterfaceKey[] {
  if (between === undefined) return [];
  const names = carriedNames(model, group);
  const found = new Set<InterfaceKey>();
  for (const name of names) for (const iface of between.get(name) ?? []) found.add(iface);
  return [...found];
}

/**
 * The names under which an interface may carry `group`: the group itself and its object (an
 * interface carrying the object carries every group); for transaction data the data and its
 * `partOf` ancestors (a header carries its lines). The one rule behind C4V-SRC-003's
 * `carriesGroup` and `tableLoads`' covering interfaces.
 */
export function carriedNames(model: CompanyModel, group: DataKey): readonly DataKey[] {
  const element = model.elements[group];
  if (element?.kind === "attributeGroup") return [group, element.parent];
  if (element?.kind === "transactionData") return ancestorsOf(model, group);
  return [group];
}

/**
 * The attribute groups a load carries: those both the loading table and the table it loads from
 * hold (`tableHeldGroups`: an object its key group, a group that group, plus the groups of the
 * fields their columns map), by key. A load whose tables share no group carries nothing the model
 * knows. `held` caches the groups per table.
 */
export function loadedGroups(
  model: CompanyModel,
  held: Map<SchemaKey, readonly DataKey[]>,
  table: PhysicalTable,
  source: PhysicalTable,
): DataKey[] {
  const of = (t: PhysicalTable): readonly DataKey[] => {
    let groups = held.get(t.key);
    if (groups === undefined) {
      groups = tableHeldGroups(model, t);
      held.set(t.key, groups);
    }
    return groups;
  };
  const target = new Set(of(table));
  return of(source).filter((group) => target.has(group));
}

/** The pair of systems as one map key (keys contain no blank). */
export function pairKey(from: LandscapeKey, to: LandscapeKey): string {
  return `${from} ${to}`;
}
