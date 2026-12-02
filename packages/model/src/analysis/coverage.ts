/**
 * Capability coverage ([spec §10](../../../../docs/reference/language-specification.md#10-capabilities)): which systems
 * and modules support each capability (`supports`), which processes realize it (`capabilities`),
 * and whether it is a gap, singly supported or an overlap. Parent capabilities aggregate their
 * children. Feeds the capability heatmap and C4V-CAP-001.
 */

import {
  type CapabilityKey,
  compareElementKeys,
  type LandscapeKey,
  type ProcessKey,
} from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { systemOf } from "./system-of";

/** By the number of distinct supporting systems: none, one, or two and more. */
export type CoverageStatus = "gap" | "single" | "overlap";

export interface CapabilityCoverage {
  readonly capability: CapabilityKey;
  readonly parent?: CapabilityKey;
  /** Direct children, sorted by key. */
  readonly children: readonly CapabilityKey[];
  /** Systems and modules whose `supports` names this capability itself, sorted by key. */
  readonly supportedBy: readonly LandscapeKey[];
  /** Processes whose `capabilities` name this capability itself, sorted by key. */
  readonly processes: readonly ProcessKey[];
  /** `supportedBy` of this capability and all its descendants, sorted by key. */
  readonly aggregatedSupportedBy: readonly LandscapeKey[];
  /** `processes` of this capability and all its descendants, sorted by key. */
  readonly aggregatedProcesses: readonly ProcessKey[];
  /** `aggregatedSupportedBy` collapsed to systems (`systemOf`), sorted: what `status` counts. */
  readonly systems: readonly LandscapeKey[];
  readonly status: CoverageStatus;
  /** Leaf capabilities of this subtree without support (C4V-CAP-001), sorted by key. */
  readonly gaps: readonly CapabilityKey[];
}

/**
 * Coverage of every capability, sorted by capability key. A leaf counts its own support; a parent
 * aggregates its own and its descendants' support, so it is a gap only if nothing below it is
 * supported either. Modules count for the capability and, for `systems` and `status`, as their
 * system: ERP Vertrieb plus the ERP itself is a single system.
 */
export function capabilityCoverage(model: CompanyModel): readonly CapabilityCoverage[] {
  const capabilities = elementsOfKind(model, "capability");
  const children = new Map<CapabilityKey, CapabilityKey[]>();
  const supportedBy = new Map<CapabilityKey, LandscapeKey[]>();
  const processes = new Map<CapabilityKey, ProcessKey[]>();
  for (const capability of capabilities) {
    if (capability.parent !== undefined) push(children, capability.parent, capability.key);
  }
  for (const element of elementsOfKind(model, "system", "module")) {
    for (const capability of new Set(element.supports)) push(supportedBy, capability, element.key);
  }
  for (const process of elementsOfKind(model, "process")) {
    for (const capability of new Set(process.capabilities)) {
      push(processes, capability, process.key);
    }
  }

  return capabilities.map((capability): CapabilityCoverage => {
    const keys = subtree(children, capability.key);
    const aggregatedSupportedBy = sorted(keys.flatMap((key) => supportedBy.get(key) ?? []));
    const systems = sorted(aggregatedSupportedBy.map((key) => systemOf(model, key)));
    const gaps = keys.filter(
      (key) => (children.get(key) ?? []).length === 0 && (supportedBy.get(key) ?? []).length === 0,
    );
    return {
      capability: capability.key,
      ...(capability.parent === undefined ? {} : { parent: capability.parent }),
      children: sorted(children.get(capability.key) ?? []),
      supportedBy: sorted(supportedBy.get(capability.key) ?? []),
      processes: sorted(processes.get(capability.key) ?? []),
      aggregatedSupportedBy,
      aggregatedProcesses: sorted(keys.flatMap((key) => processes.get(key) ?? [])),
      systems,
      status: systems.length === 0 ? "gap" : systems.length === 1 ? "single" : "overlap",
      gaps: sorted(gaps),
    };
  });
}

/** `root` and all its descendants, each once (also in a cyclic hand-built model). */
function subtree(
  children: ReadonlyMap<CapabilityKey, readonly CapabilityKey[]>,
  root: CapabilityKey,
): readonly CapabilityKey[] {
  const keys = [root];
  const seen = new Set(keys);
  for (let i = 0; i < keys.length; i++) {
    for (const child of children.get(keys[i] as CapabilityKey) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      keys.push(child);
    }
  }
  return keys;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

function sorted<K extends CapabilityKey | LandscapeKey | ProcessKey>(keys: readonly K[]): K[] {
  return [...new Set(keys)].sort(compareElementKeys);
}
