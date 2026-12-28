// The model context of one value stream for its AI review report (#397, ADR-0045): what the AI
// reads to name strengths, weaknesses and ideas, and the only keys a point may refer to. Pure and
// deterministic: the same compile, value stream and locale give the same bytes (invariant 2). It
// holds declared meaning, the derived hand-offs and handovers, the stream's findings and the
// rule-based maturity breakdown of #396; never a record, a sample or a count of data.

import { renderDiagnostic } from "@c4visual/diagnostic-text";
import type { Locale } from "@c4visual/i18n";
import {
  activeProcesses,
  type CompanyModel,
  compareDiagnostics,
  compareElementKeys,
  type DataKey,
  type Diagnostic,
  type ElementKey,
  elementsOfKind,
  handOffHintsOnStream,
  type InterfaceKey,
  isCoreProcess,
  isDocumentFinding,
  type LandscapeKey,
  measureObject,
  type OrgKey,
  type Process,
  type ProcessKey,
  type ProcessRuleContext,
  processHandOffs,
  processJourney,
  type Severity,
  type StageKey,
  sequenceOf,
  stageTarget,
  type ValueStreamKey,
  type ValueStreamMaturity,
  valueStreamMaturity,
  valueStreamsInOrder,
} from "@c4visual/model";
import {
  compact,
  dataEntries,
  interfaceEntries,
  namesIn,
  type ReviewData,
  type ReviewInterface,
  type ReviewSystem,
  sortedKeys,
  systemEntries,
} from "./context-elements";

/** Rises only when a reader of the JSON would break (the prompt version moves with it). */
export const VALUE_STREAM_REVIEW_FORMAT = 1 as const;

/**
 * Caps that keep a hostile or very large workspace from growing the context without bound: the
 * processes of the stream, the steps per process and the findings. What is cut is counted in
 * `truncated`.
 */
export const VALUE_STREAM_REVIEW_LIMITS = {
  processes: 60,
  steps: 80,
  findings: 200,
  measures: 80,
} as const;

/** The compile a context is built from (a `CompileResult` is one). */
export interface ValueStreamReviewInput extends ProcessRuleContext {
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
}

export interface ValueStreamReviewOptions {
  /** The language of the findings' messages. */
  readonly locale: Locale;
}

export interface ReviewStep {
  readonly id: string;
  readonly name?: string;
  readonly performer?: string;
  /** The step's system as written (a system, module, container or asset). */
  readonly system?: LandscapeKey;
  readonly manual?: true;
  readonly reads?: readonly DataKey[];
  readonly writes?: readonly DataKey[];
  readonly via?: readonly InterfaceKey[];
  /**
   * The process that describes the step in full (`calls`, spec 1.5, ADR-0048), of any department:
   * its key, with its name in `names`. It runs inside the step and is no follow-up; one that is
   * not on the value stream is not in `processes`. A `calls` that names no process is left out.
   */
  readonly calls?: ProcessKey;
}

export interface ReviewProcess {
  readonly key: ProcessKey;
  readonly name: string;
  readonly department: OrgKey;
  readonly stage: StageKey;
  /**
   * The other value streams the process stands on, with its stage there. Its follow-ups,
   * declines and steps are global: a change suggested for this stream changes those too.
   */
  readonly otherStreams?: readonly {
    readonly valueStream: ValueStreamKey;
    readonly stage: StageKey;
  }[];
  readonly description?: string;
  readonly category?: string;
  /** Whether a BPMN diagram is drawn; its steps then follow the sequence flow. */
  readonly bpmn: boolean;
  /** The `business_owner` property. */
  readonly owner?: string;
  readonly lifecycle?: string;
  readonly lanes?: readonly { readonly id: string; readonly performer: string }[];
  readonly steps: readonly ReviewStep[];
  /** Steps left out beyond `VALUE_STREAM_REVIEW_LIMITS.steps`. */
  readonly stepsCut?: number;
  readonly followUps?: readonly ProcessKey[];
  readonly predecessors?: readonly ProcessKey[];
  readonly declined?: readonly ProcessKey[];
  /** Open hand-off hints on this stream (C4V-VS-004): who reads data this process writes. */
  readonly hints?: readonly { readonly process: ProcessKey; readonly data: readonly DataKey[] }[];
  /** Data re-typed by hand between two steps' systems (C4V-PR-003). */
  readonly medienbrueche?: readonly {
    readonly fromStep: string;
    readonly toStep: string;
    readonly data: DataKey;
    readonly from: LandscapeKey;
    readonly to: LandscapeKey;
  }[];
}

export interface ReviewMeasure {
  readonly key: ElementKey;
  readonly name: string;
  /** The owning department. */
  readonly department: OrgKey;
  /** The data it aggregates. */
  readonly data?: DataKey;
  readonly unit?: string;
  readonly target?: string;
}

export interface ReviewFinding {
  readonly code: string;
  readonly severity: Severity;
  readonly element: string;
  readonly message: string;
}

/**
 * The value stream's target (spec 1.4): the system categories and systems its steps should run in
 * and avoid, and its guidelines, as the stream states them and as each stage's own `expects` (or
 * its stream's) and the `avoids` and guidelines of both make them (`stageTarget`). Empty lists
 * are left out.
 */
export interface ReviewTargets {
  readonly valueStream?: ReviewTarget;
  readonly stages?: readonly (ReviewTarget & { readonly stage: StageKey })[];
}

export interface ReviewTarget {
  readonly expectsCategories?: readonly string[];
  readonly expectsSystems?: readonly LandscapeKey[];
  readonly avoidsCategories?: readonly string[];
  readonly avoidsSystems?: readonly LandscapeKey[];
  readonly guidelines?: readonly string[];
}

/** The context of one value stream; `undefined` from the builder when there is no such stream. */
export interface ValueStreamReviewContext {
  readonly format: typeof VALUE_STREAM_REVIEW_FORMAT;
  readonly locale: Locale;
  readonly valueStream: {
    readonly key: ValueStreamKey;
    readonly name: string;
    readonly description?: string;
  };
  /** In stage order, each with the stream's processes placed on it. */
  readonly stages: readonly {
    readonly key: StageKey;
    readonly name: string;
    readonly description?: string;
    readonly processes: readonly ProcessKey[];
    /**
     * The stream's processes placed on this stage that the cap left out (`truncated.processes`),
     * so a cut stage never reads as an empty one; absent when none was cut.
     */
    readonly processesCut?: number;
  }[];
  readonly processes: readonly ReviewProcess[];
  readonly systems: readonly ReviewSystem[];
  readonly interfaces: readonly ReviewInterface[];
  readonly data: readonly ReviewData[];
  readonly measures: readonly ReviewMeasure[];
  readonly departments: readonly { readonly key: OrgKey; readonly name: string }[];
  readonly findings: readonly ReviewFinding[];
  /** The rule-based maturity breakdown of #396: the score is the rules', never the AI's. */
  readonly maturity: ValueStreamMaturity;
  /**
   * The value stream's target (spec 1.4, #407): absent when neither the stream nor a stage
   * states `expects`, `avoids` or a guideline. The last section, so the others keep their bytes.
   */
  readonly targets?: ReviewTargets;
  /** What the caps cut. */
  readonly truncated?: {
    readonly processes?: number;
    readonly findings?: number;
    readonly measures?: number;
  };
  /** Every element key above with its display name: the keys a report point may refer to. */
  readonly names: Readonly<Record<string, string>>;
}

/** The targets section (spec 1.4), or nothing when the stream and its stages state none. */
function targetsOf(stream: ReturnType<typeof valueStreamsInOrder>[number]): {
  readonly targets?: ReviewTargets;
} {
  const own = targetLists(stream.valueStream);
  const stages = stream.stages.flatMap((stage) => {
    const lists = targetLists(stageTarget(stream.valueStream, stage));
    return Object.keys(lists).length === 0 ? [] : [{ stage: stage.key, ...lists }];
  });
  const targets = compact<ReviewTargets>({
    valueStream: Object.keys(own).length === 0 ? undefined : own,
    stages,
  });
  return Object.keys(targets).length === 0 ? {} : { targets };
}

function targetLists(target: {
  readonly expectsCategories: readonly string[];
  readonly expectsSystems: readonly LandscapeKey[];
  readonly avoidsCategories: readonly string[];
  readonly avoidsSystems: readonly LandscapeKey[];
  readonly guidelines: readonly string[];
}): ReviewTarget {
  return compact<ReviewTarget>({
    expectsCategories: [...target.expectsCategories],
    expectsSystems: [...target.expectsSystems],
    avoidsCategories: [...target.avoidsCategories],
    avoidsSystems: [...target.avoidsSystems],
    guidelines: [...target.guidelines],
  });
}

const OWNER_PROPERTY = "business_owner";
const LIFECYCLE_PROPERTY = "lifecycle";

function property(process: Process, name: string): string | undefined {
  if (!Object.hasOwn(process.properties, name)) return undefined;
  const value = process.properties[name]?.trim();
  return value ? value : undefined;
}

/**
 * The context of `valueStream` on `compiled`, or `undefined` when the model has no such value
 * stream. The processes are the stream's active core processes placed on one of its stages (the
 * processes the maturity score counts), in stage order, then by key.
 */
export function valueStreamReviewContext(
  compiled: ValueStreamReviewInput,
  valueStream: ValueStreamKey,
  options: ValueStreamReviewOptions,
): ValueStreamReviewContext | undefined {
  const { model } = compiled;
  const stream = valueStreamsInOrder(model).find((entry) => entry.valueStream.key === valueStream);
  const maturity = valueStreamMaturity(model, valueStream, compiled);
  if (stream === undefined || maturity === undefined) return undefined;
  const handOffs = processHandOffs(model);
  const stageOrder = new Map(stream.stages.map((stage) => [stage.key, stage.order]));
  const placed: { readonly process: Process; readonly stage: StageKey; readonly order: number }[] =
    [];
  for (const process of activeProcesses(model)) {
    if (!isCoreProcess(process)) continue;
    const place = handOffs[process.key]?.places.find((entry) => entry.valueStream === valueStream);
    if (place === undefined || !stageOrder.has(place.stage)) continue;
    placed.push({ process, stage: place.stage, order: place.order });
  }
  placed.sort((a, b) => a.order - b.order || compareElementKeys(a.process.key, b.process.key));
  const kept = placed.slice(0, VALUE_STREAM_REVIEW_LIMITS.processes);

  const systems = new Set<LandscapeKey>();
  const interfaces = new Set<InterfaceKey>();
  const data = new Set<DataKey>();
  const processes: ReviewProcess[] = kept.map(({ process, stage }) => {
    const journey = processJourney(model, process, sequenceOf(compiled, process.key));
    const own = handOffs[process.key];
    for (const element of journey.elements) systems.add(element);
    for (const key of journey.interfaces) interfaces.add(key);
    const steps = journey.steps.slice(0, VALUE_STREAM_REVIEW_LIMITS.steps).map((step) => {
      if (step.element !== undefined) systems.add(step.element);
      for (const key of [...step.reads, ...step.writes]) data.add(key);
      return compact<ReviewStep>({
        id: step.id,
        name: step.name,
        performer: step.performer,
        system: step.element,
        manual: step.manual ? true : undefined,
        reads: [...step.reads],
        writes: [...step.writes],
        via: [...step.via],
        calls:
          step.calls !== undefined && model.elements[step.calls]?.kind === "process"
            ? step.calls
            : undefined,
      });
    });
    const hints = handOffHintsOnStream(handOffs, process.key, valueStream).map((hint) => ({
      process: hint.process,
      data: [...hint.data],
    }));
    for (const hint of hints) for (const key of hint.data) data.add(key);
    const medienbrueche = journey.handovers
      .filter((handover) => handover.medienbruch)
      .map((handover) => ({
        fromStep: handover.fromStep,
        toStep: handover.toStep,
        data: handover.data,
        from: handover.fromSystem,
        to: handover.toSystem,
      }));
    const cut = journey.steps.length - steps.length;
    return compact<ReviewProcess>({
      key: process.key,
      name: process.name,
      department: process.department,
      stage,
      otherStreams: (own?.places ?? [])
        .filter((place) => place.valueStream !== valueStream)
        .map((place) => ({ valueStream: place.valueStream, stage: place.stage })),
      description: process.description,
      category: process.category,
      bpmn: process.bpmnFile !== undefined,
      owner: property(process, OWNER_PROPERTY),
      lifecycle: property(process, LIFECYCLE_PROPERTY),
      lanes: process.lanes.map((lane) => ({ id: lane.id, performer: lane.performer })),
      steps,
      stepsCut: cut > 0 ? cut : undefined,
      followUps: [...(own?.followUps ?? [])],
      predecessors: [...(own?.predecessors ?? [])],
      declined: [...(own?.declined ?? [])],
      hints,
      medienbrueche,
    });
  });

  // First the interfaces: they add their systems and data.
  const interfaceList = interfaceEntries(model, interfaces, systems, data);
  const systemList = systemEntries(model, systems);
  const dataList = dataEntries(model, data);
  const allMeasures = elementsOfKind(model, "measure")
    .flatMap((measure) => {
      const object = measureObject(model, measure);
      if (object === undefined || !data.has(object.key)) return [];
      return [
        compact<ReviewMeasure>({
          key: measure.key,
          name: measure.name,
          department: measure.department,
          data: object.key,
          unit: measure.unit,
          target: measure.targetValue,
        }),
      ];
    })
    .sort((a, b) => compareElementKeys(a.key, b.key));
  const measures = allMeasures.slice(0, VALUE_STREAM_REVIEW_LIMITS.measures);

  const onStream = new Set<string>([
    valueStream,
    ...stream.stages.map((stage) => stage.key),
    ...placed.map((entry) => entry.process.key),
  ]);
  const allFindings = compiled.diagnostics
    .filter(
      (diagnostic) =>
        // They say nothing about how the stream is built, and no provider gets them (ADR-0049 §8).
        !isDocumentFinding(diagnostic) &&
        ((diagnostic.target !== undefined && onStream.has(diagnostic.target)) ||
          (diagnostic.code === "C4V-VS-004" &&
            typeof diagnostic.params.followUp === "string" &&
            onStream.has(diagnostic.params.followUp))),
    )
    .sort(compareDiagnostics);
  // Over the cap, errors are kept before warnings and warnings before infos; the kept ones stay in
  // the findings' own order.
  const rank: Readonly<Record<string, number>> = { error: 0, warning: 1, info: 2 };
  const keptFindings = new Set(
    allFindings
      .map((diagnostic, index) => ({ diagnostic, index }))
      .sort(
        (a, b) =>
          (rank[a.diagnostic.severity] ?? 3) - (rank[b.diagnostic.severity] ?? 3) ||
          a.index - b.index,
      )
      .slice(0, VALUE_STREAM_REVIEW_LIMITS.findings)
      .map((entry) => entry.diagnostic),
  );
  const findings: ReviewFinding[] = allFindings
    .filter((diagnostic) => keptFindings.has(diagnostic))
    .map((diagnostic) => ({
      code: diagnostic.code,
      severity: diagnostic.severity,
      element: diagnostic.target ?? valueStream,
      message: renderDiagnostic(diagnostic, options.locale, (key) => key),
    }));

  const departments = sortedKeys(processes.map((process) => process.department)).map((key) => ({
    key,
    name: model.elements[key]?.name ?? key,
  }));
  const stages = stream.stages.map((stage) =>
    compact({
      key: stage.key,
      name: stage.name,
      description: stage.description,
      processes: kept
        .filter((entry) => entry.stage === stage.key)
        .map((entry) => entry.process.key),
      processesCut: ((cut) => (cut > 0 ? cut : undefined))(
        placed.slice(kept.length).filter((entry) => entry.stage === stage.key).length,
      ),
    }),
  );
  const truncated = compact({
    processes: placed.length > kept.length ? placed.length - kept.length : undefined,
    findings:
      allFindings.length > findings.length ? allFindings.length - findings.length : undefined,
    measures:
      allMeasures.length > measures.length ? allMeasures.length - measures.length : undefined,
  });
  const body = {
    format: VALUE_STREAM_REVIEW_FORMAT as typeof VALUE_STREAM_REVIEW_FORMAT,
    locale: options.locale,
    valueStream: compact({
      key: valueStream,
      name: stream.valueStream.name,
      description: stream.valueStream.description,
    }),
    stages,
    processes,
    systems: systemList,
    interfaces: interfaceList,
    data: dataList,
    measures,
    departments,
    findings,
    maturity,
    ...(Object.keys(truncated).length > 0 ? { truncated } : {}),
    ...targetsOf(stream),
  };
  return { ...body, names: namesIn(model, body) };
}

/** The keys a report point may name: every element of the context. */
export function valueStreamReviewKeys(context: ValueStreamReviewContext): ReadonlySet<string> {
  return new Set(Object.keys(context.names));
}

/** The context as compact JSON text (no indentation: fewer tokens), what the provider reads. */
export function valueStreamReviewJson(context: ValueStreamReviewContext): string {
  return JSON.stringify(context);
}
