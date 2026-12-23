// The maturity of a value stream (#396, phase 1 of the value stream assessment): a score from 1.0
// to 10.0, computed by fixed rules from the model, with the dimensions it is made of, the counts
// behind each and the elements that lost points. Pure and deterministic: same model, same score;
// every list is sorted by stable keys. Not a diagnostic: it adds no finding and changes none.
// Archived processes (`isArchivedProcess`) are left out, as everywhere for value streams.

import { compareDiagnostics, type Diagnostic, type DiagnosticCode } from "../diagnostic";
import { formulaOperands } from "../formula";
import {
  compareElementKeys,
  type DataKey,
  type ElementKey,
  type LandscapeKey,
  type OrgKey,
  type ProcessKey,
  type ValueStreamKey,
} from "../keys";
import { measureObject } from "../measure-data";
import { type CompanyModel, elementsOfKind } from "../model";
import { activeProcesses, isApprovedProcess, isArchivedProcess } from "../portfolio";
import { vs001 } from "../rules/vs/vs-001";
import { vs002 } from "../rules/vs/vs-002";
import { vs003 } from "../rules/vs/vs-003";
import { vs007 } from "../rules/vs/vs-007";
import { vs008 } from "../rules/vs/vs-008";
import type { DataField } from "../types/data";
import type { Measure } from "../types/measure";
import type { Process } from "../types/process";
import { type ProcessRuleContext, processJourney, sequenceOf } from "./journey";
import { type ProcessCaller, processCallers } from "./process-calls";
import {
  handOffHintsOnStream,
  isCoreProcess,
  type OrderedValueStream,
  type ProcessHandOffs,
  placedThroughCaller,
  processHandOffs,
  valueStreamsInOrder,
} from "./process-handoffs";
import { systemOf } from "./system-of";
import {
  declaresTarget,
  stageTarget,
  targetFit,
  valueStreamHasTarget,
} from "./value-stream-targets";

/**
 * The dimensions in the order every reader shows them, each with its fixed weight and its
 * criteria. A dimension's score is the mean of its criteria that count anything (`met / total`);
 * the score of the value stream is `1 + 9 ×` the weighted mean of the dimensions present, to one
 * decimal. The first six are always present and their weights add up to 100. The seventh,
 * `targetFit` („Zielbild“, spec 1.4), is present only on a value stream that declares a target
 * (`expects` or `avoids`, on the stream or a stage: `onlyWithTarget`); then it weighs 15 beside
 * the 100 of the others, so every other dimension's share shrinks by the same factor (100 / 115)
 * and a stream without a target scores exactly as before. A new criterion is one more id here and
 * one more counter in `COUNTERS`; weights are fixed (making them configurable is a later idea).
 */
export const MATURITY_DIMENSIONS = [
  {
    dimension: "coverage",
    weight: 20,
    criteria: [
      "stagesWithProcess",
      "coreProcessesPlaced",
      "processesWithBpmn",
      "processesApproved",
    ],
  },
  {
    dimension: "flow",
    weight: 20,
    criteria: ["handOffsResolved", "processesConnected", "followUpsActive"],
  },
  {
    dimension: "systemSupport",
    weight: 20,
    criteria: ["stepsWithSystem", "handoversWithoutMedienbruch", "systemsNotLocal"],
  },
  {
    dimension: "data",
    weight: 15,
    criteria: ["dataReadLater", "groupsWithOneLeadingSystem", "fieldsDescribed"],
  },
  {
    dimension: "steering",
    weight: 10,
    criteria: ["dataWithMeasure", "processesWithOwner", "processesWithLifecycle"],
  },
  { dimension: "consistency", weight: 15, criteria: ["withoutFindings"] },
  { dimension: "targetFit", weight: 15, criteria: ["stepsOnTarget"], onlyWithTarget: true },
] as const satisfies readonly {
  readonly dimension: string;
  readonly weight: number;
  readonly criteria: readonly string[];
  readonly onlyWithTarget?: true;
}[];

export type MaturityDimensionId = (typeof MATURITY_DIMENSIONS)[number]["dimension"];
export type MaturityCriterionId = (typeof MATURITY_DIMENSIONS)[number]["criteria"][number];

/** Why an element lost points, one reason per kind of gap (the i18n texts are keyed by them). */
export const MATURITY_LOSS_REASONS = [
  "stageWithoutProcess",
  "processOffStream",
  "processWithoutBpmn",
  "processNotApproved",
  "openHandOffHint",
  "processWithoutPredecessor",
  "processWithoutFollowUp",
  "archivedFollowUp",
  "stepWithoutSystem",
  "medienbruch",
  "localSystem",
  "localInterface",
  "dataNotReadLater",
  "groupWithoutLeadingSystem",
  "groupWithSeveralLeadingSystems",
  "dataWithoutFields",
  "fieldWithoutDescription",
  "dataWithoutMeasure",
  "processWithoutOwner",
  "processWithoutLifecycle",
  "finding",
  "stepOutsideTarget",
  "stepOnAvoidedSystem",
  "stepOnLocalSystem",
] as const;

export type MaturityLossReason = (typeof MATURITY_LOSS_REASONS)[number];

/** Why a value stream gets no score yet. */
export type MaturityNotAssessableReason = "noStages" | "noProcesses";

/** At most this many losses per dimension are listed; `lossCount` counts them all. */
export const MAX_MATURITY_LOSSES = 100;

/** The property a process's owner is read from (free text, as on systems). */
const OWNER_PROPERTY = "business_owner";

/** The value-stream findings the consistency dimension counts. */
const CONSISTENCY_RULES = [vs001, vs002, vs003, vs007, vs008] as const;

/** What one criterion counted: `met` of `total` units; `total` 0 counts nothing. */
export interface MaturityCriterionCount {
  readonly criterion: MaturityCriterionId;
  readonly met: number;
  readonly total: number;
}

/** An element that lost points. */
export interface MaturityLoss {
  readonly reason: MaturityLossReason;
  /** The element: a stage, process, data, field, system, interface or the value stream. */
  readonly key: ElementKey;
  /**
   * The step of the process `key` (`stepWithoutSystem`, `medienbruch`: the reading step; the
   * target fit's losses: the step that misses).
   */
  readonly step?: string;
  /**
   * What else the loss names: `openHandOffHint` the reading process, then the data;
   * `archivedFollowUp` the archived process; `medienbruch` the data, then the writing and the
   * reading system; `groupWithSeveralLeadingSystems` the leading systems. The target fit's
   * losses: the step's stage, then its system, then (`stepOutsideTarget`) the expected systems or
   * (`stepOnAvoidedSystem`) the avoided system it matches.
   */
  readonly related?: readonly ElementKey[];
  /**
   * The target fit's losses: `stepOutsideTarget` the expected categories, `stepOnAvoidedSystem`
   * the avoided category the system matches; as written, in the target's order.
   */
  readonly categories?: readonly string[];
  /** `finding`: the diagnostic's code (C4V-VS-001, -002, -003, -007, -008). */
  readonly code?: DiagnosticCode;
}

export interface MaturityDimension {
  readonly dimension: MaturityDimensionId;
  readonly weight: number;
  /** 0 to 1, rounded to three decimals: the mean of the criteria that count anything. */
  readonly score: number;
  /** No criterion counts anything: nothing on the stream supports it yet, so it scores 0. */
  readonly empty: boolean;
  /** One per criterion of `MATURITY_DIMENSIONS`, in its order. */
  readonly criteria: readonly MaturityCriterionCount[];
  /** The first `MAX_MATURITY_LOSSES` losses: by criterion, then key, step and related keys. */
  readonly losses: readonly MaturityLoss[];
  /** Every loss, also those beyond `losses`. */
  readonly lossCount: number;
}

/**
 * A dimension's score in whole percent, from its criteria's counts: `score` is rounded to three
 * decimals, and rounding that again can be one off (13 of 23 is 56.52 %, but 0.565 × 100 rounds
 * to 56), so every reader takes the percent from here (#422).
 */
export function maturityDimensionPercent(
  dimension: Pick<MaturityDimension, "score" | "criteria">,
): number {
  const counting = dimension.criteria.filter((entry) => entry.total > 0);
  if (counting.length === 0) return Math.round(dimension.score * 100);
  const mean = counting.reduce((sum, entry) => sum + entry.met / entry.total, 0) / counting.length;
  return Math.round(mean * 100);
}

/**
 * A dimension's share of the score in whole percent: its weight over the weights of the
 * dimensions present (100 without the target fit, 115 with it), so the readers show what each
 * dimension counts for: 20 % without a target, 17 % with one.
 */
export function maturityWeightPercent(
  dimensions: readonly Pick<MaturityDimension, "weight">[],
  dimension: Pick<MaturityDimension, "weight">,
): number {
  const total = dimensions.reduce((sum, entry) => sum + entry.weight, 0);
  return total === 0 ? 0 : Math.round((dimension.weight * 100) / total);
}

/** The maturity of one value stream. */
export type ValueStreamMaturity =
  | {
      readonly valueStream: ValueStreamKey;
      readonly assessable: true;
      /** 1.0 to 10.0, one decimal. */
      readonly score: number;
      /**
       * One per dimension of `MATURITY_DIMENSIONS`, in its order; `targetFit` only when the
       * stream or one of its stages declares `expects` or `avoids` (spec 1.4).
       */
      readonly dimensions: readonly MaturityDimension[];
    }
  | {
      readonly valueStream: ValueStreamKey;
      readonly assessable: false;
      /** Without stages, or without a core process placed on one: „not assessable yet“. */
      readonly reason: MaturityNotAssessableReason;
    };

/**
 * The maturity of `valueStream`, or `undefined` when the model has no such value stream. `context`
 * gives the BPMN step order the Medienbrüche follow (a compile result is one); without it the
 * steps count in written order, as in the rules.
 */
export function valueStreamMaturity(
  model: CompanyModel,
  valueStream: ValueStreamKey,
  context: ProcessRuleContext = {},
): ValueStreamMaturity | undefined {
  const stream = valueStreamsInOrder(model).find((entry) => entry.valueStream.key === valueStream);
  return stream === undefined
    ? undefined
    : assess(prepare(model, context), stream, MAX_MATURITY_LOSSES);
}

/** How many losses each dimension lists. */
export interface MaturityOptions {
  /**
   * At most this many losses per dimension; `MAX_MATURITY_LOSSES` by default. A reader that needs
   * one element's every loss (the process interview, #426) passes `Infinity`.
   */
  readonly maxLosses?: number;
}

/** The maturity of every value stream, in their order (`valueStreamsInOrder`). */
export function valueStreamMaturities(
  model: CompanyModel,
  context: ProcessRuleContext = {},
  options: MaturityOptions = {},
): readonly ValueStreamMaturity[] {
  const prepared = prepare(model, context);
  const maxLosses = options.maxLosses ?? MAX_MATURITY_LOSSES;
  return valueStreamsInOrder(model).map((stream) => assess(prepared, stream, maxLosses));
}

/** What every stream's assessment shares, computed once per model. */
interface Prepared {
  readonly model: CompanyModel;
  readonly context: ProcessRuleContext;
  readonly handOffs: Readonly<Record<ProcessKey, ProcessHandOffs>>;
  /** The steps that call each process (`calls`, spec 1.5). */
  readonly callers: Readonly<Record<ProcessKey, readonly ProcessCaller[]>>;
  readonly active: readonly Process[];
  /** The findings the consistency dimension counts, sorted. */
  readonly findings: readonly Diagnostic[];
  /** The data each measure aggregates, its formula's operands' data included. */
  readonly measured: ReadonlySet<DataKey>;
  /** Each transaction data's lines (`partOf`), by header. */
  readonly lines: ReadonlyMap<DataKey, readonly DataKey[]>;
  /** The fields of each object, by key. */
  readonly fields: ReadonlyMap<DataKey, readonly DataField[]>;
}

function prepare(model: CompanyModel, context: ProcessRuleContext): Prepared {
  const lines = new Map<DataKey, DataKey[]>();
  for (const data of elementsOfKind(model, "transactionData")) {
    if (data.partOf === undefined) continue;
    lines.set(data.partOf, [...(lines.get(data.partOf) ?? []), data.key]);
  }
  const fields = new Map<DataKey, DataField[]>();
  for (const field of elementsOfKind(model, "field")) {
    fields.set(field.parent, [...(fields.get(field.parent) ?? []), field]);
  }
  return {
    model,
    context,
    handOffs: processHandOffs(model),
    callers: processCallers(model),
    active: activeProcesses(model),
    findings: CONSISTENCY_RULES.flatMap((rule) => rule.check(model)).sort(compareDiagnostics),
    measured: measuredData(model),
    lines,
    fields,
  };
}

/** The data the measures aggregate: `from`'s object, and through a formula its operands'. */
function measuredData(model: CompanyModel): ReadonlySet<DataKey> {
  const measures = new Map<string, Measure>(
    elementsOfKind(model, "measure").map((measure) => [measure.key, measure]),
  );
  const measured = new Set<DataKey>();
  for (const measure of measures.values()) {
    const seen = new Set<string>();
    const queue: Measure[] = [measure];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (seen.has(next.key)) continue;
      seen.add(next.key);
      const object = measureObject(model, next);
      if (object !== undefined) measured.add(object.key);
      if (next.formula === undefined) continue;
      for (const operand of formulaOperands(next.formula)) {
        const found = measures.get(operand);
        if (found !== undefined) queue.push(found);
      }
    }
  }
  return measured;
}

/** One stream under assessment. */
interface Scope extends Prepared {
  readonly stream: OrderedValueStream;
  /** Its active core processes placed on one of its stages, by key. */
  readonly processes: readonly Process[];
  /** Each of those processes' stage order on this stream. */
  readonly order: ReadonlyMap<ProcessKey, number>;
}

interface Counted {
  readonly met: number;
  readonly total: number;
  readonly losses: readonly MaturityLoss[];
}

function assess(
  prepared: Prepared,
  stream: OrderedValueStream,
  maxLosses: number,
): ValueStreamMaturity {
  const valueStream = stream.valueStream.key;
  if (stream.stages.length === 0) return { valueStream, assessable: false, reason: "noStages" };
  const order = new Map<ProcessKey, number>();
  const processes = prepared.active.filter((process) => {
    if (!isCoreProcess(process)) return false;
    const place = prepared.handOffs[process.key]?.places.find(
      (entry) => entry.valueStream === valueStream,
    );
    if (place !== undefined) order.set(process.key, place.order);
    return place !== undefined;
  });
  if (processes.length === 0) return { valueStream, assessable: false, reason: "noProcesses" };
  const scope: Scope = { ...prepared, stream, processes, order };
  const hasTarget = valueStreamHasTarget(stream);

  // The stream's score weighs the unrounded dimension scores; each dimension shows its rounded one.
  let weights = 0;
  let weighted = 0;
  const present = MATURITY_DIMENSIONS.filter(
    (spec) => hasTarget || !("onlyWithTarget" in spec && spec.onlyWithTarget),
  );
  const dimensions = present.map((spec): MaturityDimension => {
    const counted = spec.criteria.map((criterion) => ({
      criterion,
      ...COUNTERS[criterion](scope),
    }));
    const counting = counted.filter((entry) => entry.total > 0);
    const score =
      counting.length === 0
        ? 0
        : counting.reduce((sum, entry) => sum + entry.met / entry.total, 0) / counting.length;
    weights += spec.weight;
    weighted += spec.weight * score;
    const losses = counted.flatMap((entry) => [...entry.losses].sort(compareLosses));
    return {
      dimension: spec.dimension,
      weight: spec.weight,
      score: rounded(score, 3),
      empty: counting.length === 0,
      criteria: counted.map(({ criterion, met, total }) => ({ criterion, met, total })),
      losses: losses.slice(0, maxLosses),
      lossCount: losses.length,
    };
  });
  return {
    valueStream,
    assessable: true,
    score: rounded(1 + (9 * weighted) / weights, 1),
    dimensions,
  };
}

function rounded(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** By key, then step, then related keys, then code. */
function compareLosses(a: MaturityLoss, b: MaturityLoss): number {
  return (
    compareElementKeys(a.key, b.key) ||
    compareText(a.step ?? "", b.step ?? "") ||
    compareText((a.related ?? []).join(" "), (b.related ?? []).join(" ")) ||
    compareText((a.categories ?? []).join(" "), (b.categories ?? []).join(" ")) ||
    compareText(a.code ?? "", b.code ?? "")
  );
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** `met` of `total` units, the losses the unmet units gave. */
/** One counted unit: met, or not met with the losses it gave. */
interface Unit {
  readonly met: boolean;
  readonly losses?: readonly MaturityLoss[];
}

function tally(units: readonly Unit[]): Counted {
  return {
    met: units.filter((unit) => unit.met).length,
    total: units.length,
    losses: units.flatMap((unit) => unit.losses ?? []),
  };
}

/** A non-blank property value. */
function hasProperty(process: Process, property: string): boolean {
  return Object.hasOwn(process.properties, property) && process.properties[property]?.trim() !== "";
}

const COUNTERS: Readonly<Record<MaturityCriterionId, (scope: Scope) => Counted>> = {
  // Coverage ------------------------------------------------------------------------------------
  /** Stages with at least one process (C4V-VS-005). */
  stagesWithProcess: (scope) =>
    tally(
      scope.stream.stages.map((stage) => {
        const met = scope.processes.some((process) =>
          scope.handOffs[process.key]?.places.some((place) => place.stage === stage.key),
        );
        return { met, losses: met ? [] : [{ reason: "stageWithoutProcess", key: stage.key }] };
      }),
    ),
  /**
   * The core processes of the stream's departments placed on some value stream (C4V-VS-006). One
   * without a place that a placed process calls is no unit: neither placed nor missing (spec 1.5).
   */
  coreProcessesPlaced: (scope) => {
    const departments = new Set<OrgKey>(scope.processes.map((process) => process.department));
    return tally(
      scope.active
        .filter(
          (process) =>
            isCoreProcess(process) &&
            departments.has(process.department) &&
            !placedThroughCaller(scope.handOffs, scope.callers, process.key),
        )
        .map((process) => {
          const met = (scope.handOffs[process.key]?.places.length ?? 0) > 0;
          return { met, losses: met ? [] : [{ reason: "processOffStream", key: process.key }] };
        }),
    );
  },
  /** The stream's processes with a BPMN diagram. */
  processesWithBpmn: (scope) =>
    tally(
      scope.processes.map((process) => {
        const met = process.bpmnFile !== undefined;
        return { met, losses: met ? [] : [{ reason: "processWithoutBpmn", key: process.key }] };
      }),
    ),
  /**
   * The stream's processes whose review status is `approved` (#402, `isApprovedProcess`): a
   * process without a status never counts as approved.
   */
  processesApproved: (scope) =>
    tally(
      scope.processes.map((process) => {
        const met = isApprovedProcess(scope.model, process);
        return { met, losses: met ? [] : [{ reason: "processNotApproved", key: process.key }] };
      }),
    ),

  // Flow continuity -----------------------------------------------------------------------------
  /**
   * Follow-ups declared between the stream's processes and declined hints (`notTriggers`), against
   * the open hand-off hints on the stream (C4V-VS-004). A hint a call answers (spec 1.5) is no
   * longer open and counts as no follow-up either.
   */
  handOffsResolved: (scope) => {
    const onStream = new Set<ProcessKey>(scope.processes.map((process) => process.key));
    const units: Unit[] = [];
    for (const process of scope.processes) {
      const own = scope.handOffs[process.key];
      for (const key of [...(own?.followUps ?? []), ...(own?.declined ?? [])]) {
        if (onStream.has(key)) units.push({ met: true });
      }
      for (const hint of handOffHintsOnStream(
        scope.handOffs,
        process.key,
        scope.stream.valueStream.key,
      )) {
        if (!onStream.has(hint.process)) continue;
        units.push({
          met: false,
          losses: [
            { reason: "openHandOffHint", key: process.key, related: [hint.process, ...hint.data] },
          ],
        });
      }
    }
    return tally(units);
  },
  /**
   * The stream's processes with a predecessor and a follow-up, apart from the first and the last
   * stage that has a process (a process there needs only the other).
   */
  processesConnected: (scope) => {
    const orders = [...scope.order.values()];
    const first = Math.min(...orders);
    const last = Math.max(...orders);
    return tally(
      scope.processes.map((process) => {
        const own = scope.handOffs[process.key];
        const at = scope.order.get(process.key) ?? first;
        const losses: MaturityLoss[] = [];
        if (at > first && (own?.predecessors.length ?? 0) === 0) {
          losses.push({ reason: "processWithoutPredecessor", key: process.key });
        }
        if (at < last && (own?.followUps.length ?? 0) === 0) {
          losses.push({ reason: "processWithoutFollowUp", key: process.key });
        }
        return { met: losses.length === 0, losses };
      }),
    );
  },
  /** The processes the stream's processes name in `triggers` that are not archived (C4V-VS-009). */
  followUpsActive: (scope) =>
    tally(
      scope.processes.flatMap((process) =>
        [...new Set(process.triggers)].flatMap((key) => {
          const followUp = scope.model.elements[key];
          if (followUp?.kind !== "process" || key === process.key) return [];
          const archived = isArchivedProcess(scope.model, followUp);
          return [
            {
              met: !archived,
              losses: archived
                ? [{ reason: "archivedFollowUp" as const, key: process.key, related: [key] }]
                : [],
            },
          ];
        }),
      ),
    ),

  // System support ------------------------------------------------------------------------------
  /** The steps linked to a system; steps marked `manual` (done without IT) are not counted. */
  stepsWithSystem: (scope) =>
    tally(
      scope.processes.flatMap((process) =>
        process.steps
          .filter((step) => !step.manual)
          .map((step) => {
            const met = step.system !== undefined;
            return {
              met,
              losses: met
                ? []
                : [{ reason: "stepWithoutSystem" as const, key: process.key, step: step.id }],
            };
          }),
      ),
    ),
  /** The handovers between systems without a Medienbruch (C4V-PR-003). */
  handoversWithoutMedienbruch: (scope) =>
    tally(
      scope.processes.flatMap((process) =>
        processJourney(scope.model, process, sequenceOf(scope.context, process.key)).handovers.map(
          (handover) => ({
            met: !handover.medienbruch,
            losses: handover.medienbruch
              ? [
                  {
                    reason: "medienbruch" as const,
                    key: process.key,
                    step: handover.toStep,
                    related: [handover.data, handover.fromSystem, handover.toSystem],
                  },
                ]
              : [],
          }),
        ),
      ),
    ),
  /** The systems and interfaces the stream's steps use that are not `local` (shadow IT). */
  systemsNotLocal: (scope) => {
    const systems = new Set<LandscapeKey>();
    const interfaces = new Set<ElementKey>();
    for (const process of scope.processes) {
      for (const step of process.steps) {
        if (step.system !== undefined && scope.model.elements[step.system] !== undefined) {
          systems.add(systemOf(scope.model, step.system));
        }
        for (const key of step.via) {
          if (scope.model.elements[key] !== undefined) interfaces.add(key);
        }
      }
    }
    const used = [
      ...[...systems].map((key) => ({ key, reason: "localSystem" as const })),
      ...[...interfaces].map((key) => ({ key, reason: "localInterface" as const })),
    ];
    return tally(
      used.map(({ key, reason }) => {
        const local = scope.model.elements[key]?.provenance.local === true;
        return { met: !local, losses: local ? [{ reason, key }] : [] };
      }),
    );
  },

  // Data ----------------------------------------------------------------------------------------
  /**
   * The transaction data written on the stream that another of its processes reads at the same or
   * a later stage (a header's lines and a line's header count as the same data). Data written only
   * at the last stage that has a process is not counted: nothing follows it on the stream.
   */
  dataReadLater: (scope) => {
    const written = writtenOnStream(scope);
    const last = Math.max(...scope.order.values());
    const readers = new Map<DataKey, { process: ProcessKey; order: number }[]>();
    for (const process of scope.processes) {
      for (const data of new Set(process.steps.flatMap((step) => step.reads))) {
        const list = readers.get(data) ?? [];
        list.push({ process: process.key, order: scope.order.get(process.key) ?? 0 });
        readers.set(data, list);
      }
    }
    return tally(
      [...written]
        .sort(([a], [b]) => compareElementKeys(a, b))
        .filter(([, writers]) => writers.some((writer) => writer.order < last))
        .map(([data, writers]) => {
          const family = familyOf(scope, data);
          const met = family.some((key) =>
            (readers.get(key) ?? []).some((reader) =>
              writers.some(
                (writer) => writer.process !== reader.process && reader.order >= writer.order,
              ),
            ),
          );
          return { met, losses: met ? [] : [{ reason: "dataNotReadLater" as const, key: data }] };
        }),
    );
  },
  /** The attribute groups of the Stammdaten read on the stream with exactly one leading system. */
  groupsWithOneLeadingSystem: (scope) =>
    tally(
      readGroups(scope).map((key) => {
        const group = scope.model.elements[key];
        const leading =
          group?.kind === "attributeGroup" || group?.kind === "masterData"
            ? group.leadingSystems
            : [];
        const distinct = [...new Set(leading)].sort(compareElementKeys);
        if (distinct.length === 1) return { met: true };
        return {
          met: false,
          losses: [
            distinct.length === 0
              ? { reason: "groupWithoutLeadingSystem" as const, key }
              : { reason: "groupWithSeveralLeadingSystems" as const, key, related: distinct },
          ],
        };
      }),
    ),
  /**
   * The fields of the transaction data written and the Stammdaten read on the stream that have a
   * description; an object without any field counts as one undescribed unit.
   */
  fieldsDescribed: (scope) => {
    const objects = new Set<DataKey>([...writtenOnStream(scope).keys()]);
    for (const key of readGroups(scope)) {
      const element = scope.model.elements[key];
      objects.add(element?.kind === "attributeGroup" ? element.parent : key);
    }
    return tally(
      [...objects].sort(compareElementKeys).flatMap((object): Unit[] => {
        const fields = scope.fields.get(object) ?? [];
        if (fields.length === 0) {
          return [{ met: false, losses: [{ reason: "dataWithoutFields" as const, key: object }] }];
        }
        return fields.map((field) => {
          const met = (field.description ?? "").trim() !== "";
          return {
            met,
            losses: met ? [] : [{ reason: "fieldWithoutDescription" as const, key: field.key }],
          };
        });
      }),
    );
  },

  // Steering ------------------------------------------------------------------------------------
  /** The transaction data written on the stream that a KPI (`measure`) aggregates. */
  dataWithMeasure: (scope) =>
    tally(
      [...writtenOnStream(scope).keys()].sort(compareElementKeys).map((data) => {
        const met = familyOf(scope, data).some((key) => scope.measured.has(key));
        return { met, losses: met ? [] : [{ reason: "dataWithoutMeasure" as const, key: data }] };
      }),
    ),
  /** The stream's processes with an owner (`business_owner`). */
  processesWithOwner: (scope) =>
    tally(
      scope.processes.map((process) => {
        const met = hasProperty(process, OWNER_PROPERTY);
        return { met, losses: met ? [] : [{ reason: "processWithoutOwner", key: process.key }] };
      }),
    ),
  /** The stream's processes with a `lifecycle`. */
  processesWithLifecycle: (scope) =>
    tally(
      scope.processes.map((process) => {
        const met = hasProperty(process, "lifecycle");
        return {
          met,
          losses: met ? [] : [{ reason: "processWithoutLifecycle", key: process.key }],
        };
      }),
    ),

  // Consistency ---------------------------------------------------------------------------------
  /**
   * The stream, its stages and its processes without a warning or error of C4V-VS-001, -002, -003,
   * -007 or -008.
   */
  withoutFindings: (scope) => {
    const stream = scope.stream.valueStream.key;
    const stages = new Set<string>(scope.stream.stages.map((stage) => stage.key));
    const processes = new Set<string>(scope.processes.map((process) => process.key));
    const findings = scope.findings.filter((finding) => {
      const target = finding.target;
      if (target === undefined) return false;
      if (finding.params.valueStream !== undefined) return finding.params.valueStream === stream;
      return target === stream || stages.has(target) || processes.has(target);
    });
    const units = new Set<string>([stream, ...stages, ...processes]);
    const losses = new Map<string, MaturityLoss[]>();
    for (const finding of findings) {
      const target = finding.target as ElementKey;
      units.add(target);
      losses.set(target, [
        ...(losses.get(target) ?? []),
        { reason: "finding", key: target, code: finding.code },
      ]);
    }
    return tally(
      [...units].map((unit) => ({ met: !losses.has(unit), losses: losses.get(unit) ?? [] })),
    );
  },

  // Target fit (spec 1.4) ------------------------------------------------------------------------
  /**
   * The steps with a system of the stream's processes on a stage with a target (`stageTarget`)
   * that run in an expected system or category (or, where the stage expects nothing, in no
   * avoided one). A step on an avoided system or category, outside the expected ones, or on a
   * `local` system misses. Steps on a stage without a target count nothing.
   */
  stepsOnTarget: (scope) => {
    const units: Unit[] = [];
    for (const process of scope.processes) {
      const place = scope.handOffs[process.key]?.places.find(
        (entry) => entry.valueStream === scope.stream.valueStream.key,
      );
      const stage = scope.stream.stages.find((entry) => entry.key === place?.stage);
      if (stage === undefined) continue;
      const target = stageTarget(scope.stream.valueStream, stage);
      if (!declaresTarget(target)) continue;
      for (const step of process.steps) {
        if (step.system === undefined) continue;
        const fit = targetFit(scope.model, target, step.system);
        if (fit === undefined) continue;
        if (fit.fit === "expected" || fit.fit === "free") {
          units.push({ met: true });
          continue;
        }
        const base = { key: process.key, step: step.id };
        const loss: MaturityLoss =
          fit.fit === "avoided"
            ? {
                reason: "stepOnAvoidedSystem",
                ...base,
                related: [stage.key, fit.system, ...fit.avoidedSystems],
                ...categoriesOf(fit.avoidedCategories),
              }
            : fit.fit === "outside"
              ? {
                  reason: "stepOutsideTarget",
                  ...base,
                  related: [stage.key, fit.system, ...target.expectsSystems],
                  ...categoriesOf(target.expectsCategories),
                }
              : { reason: "stepOnLocalSystem", ...base, related: [stage.key, fit.system] };
        units.push({ met: false, losses: [loss] });
      }
    }
    return tally(units);
  },
};

/** A loss's `categories`, left out when there are none. */
function categoriesOf(categories: readonly string[]): Pick<MaturityLoss, "categories"> {
  return categories.length === 0 ? {} : { categories };
}

/** The transaction data the stream's steps write, with each writer's process and stage order. */
function writtenOnStream(
  scope: Scope,
): ReadonlyMap<DataKey, readonly { process: ProcessKey; order: number }[]> {
  const written = new Map<DataKey, { process: ProcessKey; order: number }[]>();
  for (const process of scope.processes) {
    for (const data of new Set(process.steps.flatMap((step) => step.writes))) {
      if (scope.model.elements[data]?.kind !== "transactionData") continue;
      const list = written.get(data) ?? [];
      list.push({ process: process.key, order: scope.order.get(process.key) ?? 0 });
      written.set(data, list);
    }
  }
  return written;
}

/** The data, its lines (transitively) and its header chain (`partOf`), each once. */
function familyOf(scope: Scope, data: DataKey): readonly DataKey[] {
  const family = new Set<DataKey>([data]);
  const queue = [...(scope.lines.get(data) ?? [])];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (family.has(next)) continue;
    family.add(next);
    queue.push(...(scope.lines.get(next) ?? []));
  }
  for (
    let header = headerOf(scope, data);
    header !== undefined && !family.has(header);
    header = headerOf(scope, header)
  ) {
    family.add(header);
  }
  return [...family];
}

function headerOf(scope: Scope, data: DataKey): DataKey | undefined {
  const element = scope.model.elements[data];
  return element?.kind === "transactionData" ? element.partOf : undefined;
}

/**
 * The Stammdaten groups the stream's steps read, by key: a group read; every group of an object
 * read; an object without groups as its own implicit group.
 */
function readGroups(scope: Scope): readonly DataKey[] {
  const groups = new Set<DataKey>();
  const groupsOf = new Map<DataKey, DataKey[]>();
  for (const group of elementsOfKind(scope.model, "attributeGroup")) {
    groupsOf.set(group.parent, [...(groupsOf.get(group.parent) ?? []), group.key]);
  }
  for (const process of scope.processes) {
    for (const step of process.steps) {
      for (const key of step.reads) {
        const element = scope.model.elements[key];
        if (element?.kind === "attributeGroup") groups.add(key);
        else if (element?.kind === "masterData") {
          const own = groupsOf.get(key) ?? [];
          if (own.length === 0) groups.add(key);
          for (const group of own) groups.add(group);
        }
      }
    }
  }
  return [...groups].sort(compareElementKeys);
}
