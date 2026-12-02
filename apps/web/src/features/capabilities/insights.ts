/**
 * "Was auffällt" under the capability map (Capabilities design): the gaps, the capabilities several
 * systems support, and the system that carries the most capabilities. Counted on the leaf
 * capabilities, as the summary bar counts them; all from `capabilityCoverage` of
 * `@c4visual/model`, nothing here is a rule of its own. No React.
 *
 * Following the Capabilities design, which draws one card of each kind:
 * gaps first (info look), then overlaps, then the system with the most capabilities (neutral);
 * the dependency card only for a system that carries at least two.
 */
import {
  type CapabilityKey,
  type CompanyModel,
  capabilityCoverage,
  type LandscapeKey,
  type ProcessKey,
} from "@c4visual/model";

export type CapabilityInsight =
  | {
      readonly kind: "gap";
      readonly capability: CapabilityKey;
      /** Processes that name the capability: a gap with a process is worked by hand. */
      readonly processes: readonly ProcessKey[];
    }
  | {
      readonly kind: "overlap";
      readonly capability: CapabilityKey;
      /** The supporting systems, sorted by key (at least two). */
      readonly systems: readonly LandscapeKey[];
    }
  | {
      readonly kind: "dependency";
      readonly system: LandscapeKey;
      /** Leaf capabilities the system supports, and all leaf capabilities. */
      readonly count: number;
      readonly total: number;
    };

/** The most gap and overlap cards; the dependency card comes on top of them. */
export const MAX_COVERAGE_CARDS = 5;

export interface CapabilityInsights {
  readonly insights: readonly CapabilityInsight[];
  /** Gaps and overlaps beyond the limit: the map shows them. */
  readonly hidden: number;
}

export function capabilityInsights(
  model: CompanyModel,
  limit = MAX_COVERAGE_CARDS,
): CapabilityInsights {
  const leaves = capabilityCoverage(model).filter((entry) => entry.children.length === 0);
  const coverage: CapabilityInsight[] = [
    ...leaves
      .filter((entry) => entry.status === "gap")
      .map((entry) => ({
        kind: "gap" as const,
        capability: entry.capability,
        processes: entry.aggregatedProcesses,
      })),
    ...leaves
      .filter((entry) => entry.status === "overlap")
      .map((entry) => ({
        kind: "overlap" as const,
        capability: entry.capability,
        systems: entry.systems,
      })),
  ];

  const counts = new Map<LandscapeKey, number>();
  for (const entry of leaves) {
    for (const system of entry.systems) counts.set(system, (counts.get(system) ?? 0) + 1);
  }
  // The most capabilities; on a tie the first system by key (`capabilityCoverage` sorts them).
  let top: { system: LandscapeKey; count: number } | undefined;
  for (const [system, count] of [...counts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (top === undefined || count > top.count) top = { system, count };
  }
  const dependency: CapabilityInsight[] =
    top === undefined || top.count < 2
      ? []
      : [{ kind: "dependency", system: top.system, count: top.count, total: leaves.length }];

  return {
    insights: [...coverage.slice(0, limit), ...dependency],
    hidden: Math.max(0, coverage.length - limit),
  };
}
