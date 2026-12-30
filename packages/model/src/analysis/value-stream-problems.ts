import { compareElementKeys, type DataKey, type LandscapeKey } from "../keys";
import type { CompanyModel } from "../model";
import { pr005 } from "../rules/pr/pr-005";
import type { Process } from "../types/process";
import { type ProcessRuleContext, processJourney, relatedData, sequenceOf } from "./journey";
import { isLocalElement, masterDataLineage } from "./lineage";
import { factOrigin } from "./semantic-model";
import { systemOf } from "./system-of";

// What the model knows about the work of some processes and is a problem there (#826): data handed over by hand, local tools that wait for a review, and
// data a step needs in a system that nothing brings there. Each with the step where it shows, never how often it happens or what it costs.

/** Data on its way into a system. */
export interface DataWay {
  /** Where the data comes from. Missing when no single system is known to hold it. */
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

  // The same handovers as C4V-PR-003 reports.
  const byHand = journeys.flatMap(({ process, handovers }) =>
    handovers
      .filter(({ medienbruch }) => medienbruch)
      .map((one): WorkProblem => {
        const { fromSystem: from, toSystem: to, data } = one;
        const tool = localOf(from, to);
        return {
          ...{ rule: "handover", process, step: one.toStep, way: { from, data, to } },
          cause: tool ?? `${from} ${to}`,
          ...(tool === undefined ? {} : { tool }),
          besides: [],
          basis: [one.fromStep, ...one.interfaces],
        };
      }),
  );

  // Data carried by hand into or out of a local tool is that tool's problem already.
  const told = new Set(byHand.flatMap(({ tool }) => tool ?? []));
  const localTools = journeys.flatMap(({ process, steps }) =>
    [...new Set(steps.flatMap(({ system }) => system ?? []))]
      .filter((system) => isLocalElement(model, system) && !told.has(system))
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

  const related = relatedData(model);
  const isHandedOver = (process: Process, step: string, data: DataKey) =>
    byHand.some((one) => one.process === process && one.step === step && one.way?.data === data);
  const lineages = masterDataLineage(model);
  const receives = (system: LandscapeKey, data: DataKey) =>
    lineages.some(({ receivers }) =>
      receivers.some(
        (one) => one.system === system && one.carries.some((key) => related(data).includes(key)),
      ),
    );
  const gaps = lineages.flatMap((one) => one.gaps);
  // C4V-PR-005 also reports a system that gets master data and is only not named as its user: there nothing is missing but the entry.
  const unexplained = new Set(
    pr005
      .check(model, context)
      .filter(({ params }) => !receives(params.system as LandscapeKey, params.data as DataKey))
      .map(({ params }) => `${params.process} ${params.step} ${params.data}`),
  );
  // C4V-MD-003 where the work shows it: a step reads the data in the system that never gets it.
  const isGap = (system: LandscapeKey, data: DataKey) =>
    gaps.some(
      (gap) => systemOf(model, gap.consumer) === system && related(data).includes(gap.data),
    );
  const undelivered = journeys.flatMap(({ process, steps }) =>
    steps.flatMap(({ id: step, system: to, reads }) =>
      // What a local tool lacks is part of its review.
      to === undefined || isLocalElement(model, to)
        ? []
        : [...new Set(reads)]
            .filter(
              (data) =>
                (unexplained.has(`${process.key} ${step} ${data}`) || isGap(to, data)) &&
                !isHandedOver(process, step, data),
            )
            .map((data): WorkProblem => {
              const from = homeOf(model, lineages, data);
              return {
                ...{
                  rule: "undelivered",
                  cause: `into ${to}`,
                  process,
                  step,
                  besides: [],
                  basis: [],
                },
                way: { ...(from === undefined ? {} : { from }), data, to },
              };
            }),
    ),
  );

  // What a system never gets is said where somebody carries data into or out of it by hand anyway, once, and not again where a step of its own says it.
  const said = new Set(
    [...byHand, ...undelivered].flatMap(({ way }) =>
      way === undefined ? [] : related(way.data).map((data) => `${data} ${way.to}`),
    ),
  );
  const handovers = byHand.map((one): WorkProblem => {
    const besides = gaps.flatMap(({ data, consumer }): DataWay[] => {
      const to = systemOf(model, consumer);
      const key = `${data} ${to}`;
      if ((to !== one.way?.from && to !== one.way?.to) || said.has(key)) return [];
      said.add(key);
      return [{ data, to }];
    });
    return { ...one, besides, basis: [...one.basis, ...besides.map(({ data }) => data)] };
  });
  return [...handovers, ...localTools, ...undelivered];
}

/** The one system that leads or creates the data. */
function homeOf(
  model: CompanyModel,
  lineages: ReturnType<typeof masterDataLineage>,
  data: DataKey,
): LandscapeKey | undefined {
  const origin = model.elements[data]?.kind === "transactionData" && factOrigin(model, data);
  if (origin) return systemOf(model, origin);
  const leading = lineages
    .flatMap(({ object, groups }) =>
      object === data ? groups : groups.filter((g) => g.data === data),
    )
    .flatMap((group) => group.leading.map(({ system }) => system));
  const [home, ...others] = [...new Set(leading)].sort(compareElementKeys);
  return others.length === 0 ? home : undefined;
}
