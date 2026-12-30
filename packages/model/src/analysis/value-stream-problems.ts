import { compareElementKeys, type DataKey, type LandscapeKey } from "../keys";
import { type CompanyModel, elementsOfKind } from "../model";
import { activeProcesses } from "../portfolio";
import { pr005 } from "../rules/pr/pr-005";
import type { Process } from "../types/process";
import { type ProcessRuleContext, processJourney, relatedData, sequenceOf } from "./journey";
import { isLocalElement, masterDataLineage } from "./lineage";
import { factChain, factOrigin } from "./semantic-model";
import { systemOf } from "./system-of";

// What the model knows about the work of some processes and is a problem there (#826): data handed over by hand, local tools that wait for a review, and
// data a step needs in a system that nothing brings there. Each with the step where it shows, never how often it happens or what it costs.

/** Data on its way into a system. */
export interface DataWay {
  /** Where the data comes from. Missing when several systems are said to lead it. */
  readonly from?: LandscapeKey;
  readonly data: DataKey;
  readonly to: LandscapeKey;
}

export interface WorkProblem {
  readonly rule: "handover" | "localTool" | "undelivered";
  /** What is behind it: those with the same cause are seen to at once. */
  readonly cause: string;
  readonly process: Process;
  /** Where it shows: the step that reads the data, or the first one in the local tool. */
  readonly step: string;
  /** Missing for a local tool that waits for its review. */
  readonly way?: DataWay;
  /** `undelivered`: what the step reads there; `handover`: what is carried. A whole object can stand for one part of it. */
  readonly reads?: readonly DataKey[];
  /** The local tool it is about; a handover into or out of one is the tool's as well. */
  readonly tool?: LandscapeKey;
  /** `handover`: what else one of its two systems should get and no interface brings (C4V-MD-003), said at the first handover of that system. */
  readonly besides: readonly DataWay[];
  /** What else it rests on. */
  readonly basis: readonly string[];
}

/** In the order of `processes`, within one along its steps. */
export function workProblems(
  model: CompanyModel,
  processes: readonly Process[],
  context: ProcessRuleContext,
): WorkProblem[] {
  const journeys = processes.map((process) => {
    const { handovers, steps } = processJourney(model, process, sequenceOf(context, process.key));
    return { process, handovers, steps };
  });
  const localOf = (...systems: readonly LandscapeKey[]) =>
    systems.find((system) => isLocalElement(model, system));

  const related = relatedData(model);
  const isObject = (data: DataKey) => model.elements[data]?.kind === "masterData";
  // The same handovers as C4V-PR-003 reports. Carried is what is read; of a whole object the parts that are written where it comes from.
  const byHand = journeys.flatMap(({ process, handovers, steps }) =>
    handovers
      .filter(({ medienbruch }) => medienbruch)
      .map((one): WorkProblem => {
        const { fromSystem: from, toSystem: to, data } = one;
        const tool = localOf(from, to);
        const written = steps.flatMap(({ system, writes }) => (system === from ? writes : []));
        const carried = isObject(data)
          ? written.filter((key) => related(data).includes(key))
          : [data];
        return {
          ...{ rule: "handover", process, step: one.toStep, way: { from, data, to } },
          cause: tool ?? `${from} ${to}`,
          ...(tool === undefined ? {} : { tool }),
          reads: [...new Set(carried)],
          besides: [],
          basis: [one.fromStep, ...one.interfaces],
        };
      }),
  );

  // Data carried by hand into or out of a local tool is that tool's problem already.
  const carriedTools = new Set(byHand.flatMap(({ tool }) => tool ?? []));
  const localTools = journeys.flatMap(({ process, steps }) =>
    [...new Set(steps.flatMap(({ system }) => system ?? []))]
      .filter((system) => isLocalElement(model, system) && !carriedTools.has(system))
      .map((tool): WorkProblem => {
        const step = steps.find(({ system }) => system === tool)?.id ?? "";
        return {
          rule: "localTool",
          cause: "localTool",
          process,
          step,
          tool,
          besides: [],
          basis: [],
        };
      }),
  );

  // Everything below asks by process or by system, thousands of times in a large company: looked up, never searched for.
  const byHandOf = grouped(byHand.map((one) => [one.process, one] as const));
  // At this very step, or a line with its header anywhere in the process.
  const isHandedOver = (process: Process, step: string, data: DataKey, to: LandscapeKey) =>
    (byHandOf.get(process) ?? []).some(
      ({ step: at, way }) =>
        way !== undefined &&
        ((at === step && way.data === data) ||
          (way.to === to && factChain(model, data).slice(1).includes(way.data))),
    );
  const lineages = masterDataLineage(model);
  const homes = homesIn(model, lineages);
  const received = bySystem(
    lineages.flatMap(({ receivers }) =>
      receivers.flatMap(({ system, carries }) => carries.map((data) => [system, data] as const)),
    ),
  );
  const receives = (system: LandscapeKey, data: DataKey) => {
    const arrives = received.get(system);
    return arrives !== undefined && related(data).some((key) => arrives.has(key));
  };
  const gapsInto = grouped(
    lineages
      .flatMap((one) => one.gaps)
      .map(({ data, consumer }, at) => [systemOf(model, consumer), { data, at }] as const),
  );
  // C4V-PR-005 also reports a system that gets master data and is only not named as its user: there nothing is missing but the entry. Any part answers a whole
  // object here: which other part the system needs is said nowhere.
  const unexplained = new Set(
    pr005
      .check(model, context)
      .filter(({ params }) => !receives(params.system as LandscapeKey, params.data as DataKey))
      .map(({ params }) => `${params.process} ${params.step} ${params.data}`),
  );
  // C4V-MD-003 where the work shows it: a step reads the data, or a part of it, in the system that never gets it.
  const gapsAt = (system: LandscapeKey, data: DataKey) =>
    (gapsInto.get(system) ?? [])
      .filter((gap) => related(data).includes(gap.data))
      .map((gap) => gap.data);
  /**
   * Whether what is `written` in a system answers `data` there: itself, or the object of a part, never another part of it; for a whole object any part, as an
   * object-level consumer needs at least one; for a line also its header, with which it comes.
   */
  const answers = (written: ReadonlySet<DataKey> | undefined, data: DataKey) =>
    written !== undefined &&
    [...related(data), ...factChain(model, data)].some((key) => written.has(key));
  const carriedByHand = byHand.flatMap(({ way, reads = [] }) =>
    way === undefined ? [] : reads.map((data) => [way.to, data] as const),
  );
  const carriedInto = bySystem(carriedByHand);
  // The systems an interface leads into without saying what it carries.
  const isUnsaid = new Set(
    elementsOfKind(model, "interface").flatMap(
      ({ carries, source, target, middleware, bidirectional }) =>
        carries.length > 0
          ? []
          : [target, middleware, bidirectional ? source : undefined].flatMap((end) =>
              end === undefined ? [] : systemOf(model, end),
            ),
    ),
  );
  /**
   * A part of master data that a step reads in a system which neither leads nor gets it (#938). Where the system is entered as a user of the whole object and
   * has another part, the lineage and C4V-PR-005 are content. Not what somebody carries there by hand, which that step says; and never while an interface
   * into the system does not say what it carries.
   */
  const isPartMissing = (system: LandscapeKey, data: DataKey) =>
    model.elements[data]?.kind === "attributeGroup" &&
    !homes(data).includes(system) &&
    !receives(system, data) &&
    !answers(carriedInto.get(system), data) &&
    !isUnsaid.has(system);
  // Both look at one process alone: what a step of any process enters in the system is there.
  const entered = bySystem(
    activeProcesses(model).flatMap(({ steps }) =>
      steps.flatMap(({ system, writes }) =>
        system === undefined ? [] : writes.map((data) => [systemOf(model, system), data] as const),
      ),
    ),
  );
  const undelivered = journeys.flatMap(({ process, steps }) =>
    steps.flatMap(({ id: step, system: to, reads }) => {
      // What a local tool lacks is part of its review.
      if (to === undefined || isLocalElement(model, to)) return [];
      const missing = new Map<DataKey, DataKey[]>();
      for (const data of new Set(reads)) {
        if (isHandedOver(process, step, data, to)) continue;
        // Each part that is known to be missing by itself: that another one is entered there does not bring it.
        const parts = gapsAt(to, data);
        const open =
          parts.length === 0 &&
          (unexplained.has(`${process.key} ${step} ${data}`) || isPartMissing(to, data))
            ? [data]
            : parts;
        // Whoever reads one part needs that one, also where the system is entered as a user of the whole object.
        for (const one of open)
          if (!answers(entered.get(to), isObject(data) ? one : data))
            missing.set(one, [...(missing.get(one) ?? []), data]);
      }
      return [...missing].flatMap(([data, reads]): WorkProblem[] => {
        const [from, ...others] = homes(data);
        // Where nobody has entered where the data is kept, that is what is missing, and it may well be here.
        if (from === undefined) return [];
        return [
          {
            ...{ rule: "undelivered", cause: `into ${to}`, process, step, besides: [], basis: [] },
            way: { ...(others.length > 0 ? {} : { from }), data, to },
            reads,
          },
        ];
      });
    }),
  );

  // What a system never gets is said where somebody carries data into or out of it by hand anyway, once, and not again where a step of its own says it.
  const said = bySystem([
    ...carriedByHand,
    ...undelivered.flatMap(({ way }) => (way === undefined ? [] : [[way.to, way.data] as const])),
  ]);
  const told = new Set<string>();
  const handovers = byHand.map((one): WorkProblem => {
    const ends = [...new Set([one.way?.from, one.way?.to])].flatMap((end) => end ?? []);
    const besides = ends
      .flatMap((to) => (gapsInto.get(to) ?? []).map((gap) => ({ ...gap, to })))
      // In the order of the data, whichever of the two systems lacks it.
      .sort((a, b) => a.at - b.at)
      .flatMap(({ data, to }): DataWay[] => {
        const key = `${data} ${to}`;
        if (told.has(key)) return [];
        if (answers(said.get(to), data) || answers(entered.get(to), data)) return [];
        told.add(key);
        return [{ data, to }];
      });
    // Not part of what it rests on: it moves to another handover when an earlier one comes or goes.
    return { ...one, besides };
  });
  return [...handovers, ...localTools, ...undelivered];
}

/** The entries of each key, in their order. */
function grouped<K, V>(pairs: readonly (readonly [K, V])[]): ReadonlyMap<K, readonly V[]> {
  const found = new Map<K, V[]>();
  for (const [key, one] of pairs) {
    const known = found.get(key);
    if (known === undefined) found.set(key, [one]);
    else known.push(one);
  }
  return found;
}

/** The data of each system. */
const bySystem = (
  pairs: readonly (readonly [LandscapeKey, DataKey])[],
): ReadonlyMap<LandscapeKey, ReadonlySet<DataKey>> =>
  new Map([...grouped(pairs)].map(([system, all]) => [system, new Set(all)]));

/** The systems that lead the data or create it, by key: with more than one nobody can say where it comes from. */
function homesIn(
  model: CompanyModel,
  lineages: ReturnType<typeof masterDataLineage>,
): (data: DataKey) => readonly LandscapeKey[] {
  const leading = grouped(
    lineages.flatMap(({ object, groups }) =>
      groups.flatMap((group) =>
        // An object without parts is its own only one.
        [...new Set([object, group.data])].flatMap((data) =>
          group.leading.map(({ system }) => [data, system] as const),
        ),
      ),
    ),
  );
  return (data) => {
    if (model.elements[data]?.kind === "transactionData") {
      const origin = factOrigin(model, data);
      return origin === undefined ? [] : [systemOf(model, origin)];
    }
    return [...new Set(leading.get(data))].sort(compareElementKeys);
  };
}
