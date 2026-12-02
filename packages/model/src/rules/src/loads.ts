// What the load checks C4V-SRC-003 and C4V-SRC-005 share (spec §8, spec 1.2, ADR-0042 §7, §8):
// the attribute groups a load carries and the data the interfaces carry, compared at system level
// (`systemOf`). Pure; each index is built once per check, so a hostile file with many loads and many
// interfaces costs their sum, never their product.

import { systemOf } from "../../analysis/system-of";
import { carriedNames } from "../../analysis/table-loads";
import type { DataKey, LandscapeKey } from "../../keys";
import { type CompanyModel, elementsOfKind } from "../../model";

/** The data the interfaces carry, by the systems they reach (at system level). */
export interface CarriedData {
  /** What reaches a system: as target, as the source of a bidirectional interface, as middleware. */
  readonly to: ReadonlyMap<LandscapeKey, ReadonlySet<DataKey>>;
}

/**
 * Every interface's `carries`, by the systems it reaches; manual ones count. What travels from one
 * system to another, per interface, is `tableLoads`' (`analysis/table-loads.ts`, C4V-SRC-005).
 */
export function carriedData(model: CompanyModel): CarriedData {
  const to = new Map<LandscapeKey, Set<DataKey>>();
  const add = (map: Map<string, Set<DataKey>>, key: string, data: readonly DataKey[]): void => {
    let set = map.get(key);
    if (set === undefined) {
      set = new Set();
      map.set(key, set);
    }
    for (const item of data) set.add(item);
  };
  for (const iface of elementsOfKind(model, "interface")) {
    const source = systemOf(model, iface.source);
    const target = systemOf(model, iface.target);
    const middleware =
      iface.middleware === undefined ? undefined : systemOf(model, iface.middleware);
    const receivers = [target, iface.bidirectional ? source : undefined, middleware];
    for (const system of receivers) if (system !== undefined) add(to, system, iface.carries);
  }
  return { to };
}

/**
 * `true` if `carried` names the group: the group itself or its object (an interface carrying the
 * object carries every group), and for transaction data the data or one of its `partOf` headers
 * (a header carries its lines).
 */
export function carriesGroup(
  model: CompanyModel,
  carried: ReadonlySet<DataKey> | undefined,
  group: DataKey,
): boolean {
  if (carried === undefined) return false;
  return carriedNames(model, group).some((name) => carried.has(name));
}
