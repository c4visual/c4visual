import { renderDiagnostic } from "@c4visual/diagnostic-text";
import type { CompileResult } from "@c4visual/engine";
import type { Locale } from "@c4visual/i18n";
import {
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  isElementKey,
  type Process,
  type ProcessKey,
  processHandOffs,
  processJourney,
  type Severity,
  sequenceOf,
  valueStreamMaturities,
} from "@c4visual/model";

/**
 * The process of a process interview as the interview sees it (ADR-0017, update 2026-12-12): the
 * process in full as `main` held it when the interview began, so the interviewer walks it with the
 * people who run it (first validate, then enrich). Built once from the compiled model of the
 * session's base commit and frozen in the prompt prefix with the briefing; the department's own
 * draft state still travels in every user message (`currentDepartment`). Pure and deterministic.
 * Of other departments it holds what the notice already names: the names of roles, processes and
 * departments a step, lane, follow-up or finding refers to.
 */
export interface InterviewProcessContext {
  readonly key: ProcessKey;
  /** `false`: `main` no longer has the process (deleted or archived since the invitation). */
  readonly found: boolean;
  readonly name?: string;
  readonly description?: string;
  readonly category?: string;
  /**
   * `drawn`: a BPMN diagram drawn before the interview, whose steps the interview never renames,
   * adds, removes or reorders (ADR-0025); `none`: DSL steps only.
   */
  readonly diagram?: "drawn" | "none";
  /** Steps follow the diagram's sequence flow, or the written order. */
  readonly order?: "bpmn" | "written";
  readonly lanes?: readonly { readonly id: string; readonly performer: string }[];
  readonly steps?: readonly InterviewProcessStep[];
  /** Steps on no system that are not marked manual: what the enrich pass asks about first. */
  readonly unlinkedSteps?: readonly string[];
  /** Ids of BPMN tasks without a step (C4V-PR-004). */
  readonly unmappedTasks?: readonly string[];
  /** Data re-typed by hand between two steps' systems (C4V-PR-003), in step order. */
  readonly medienbrueche?: readonly {
    readonly step: string;
    readonly fromStep: string;
    readonly data: string;
    readonly from: string;
    readonly to: string;
  }[];
  /** Its places on the value streams, in their order. */
  readonly stages?: readonly { readonly valueStream: string; readonly stage: string }[];
  readonly followUps?: readonly string[];
  readonly predecessors?: readonly string[];
  readonly declined?: readonly string[];
  /** Open hand-off hints (C4V-VS-004): processes that read data this one writes. */
  readonly hints?: readonly { readonly process: string; readonly data: readonly string[] }[];
  /** The compile's findings about the process, in its order, as the participant's locale words them. */
  readonly findings?: readonly {
    readonly code: string;
    readonly severity: Severity;
    readonly message: string;
  }[];
  /** The points the value stream maturity score takes off this process (#396); left out without any. */
  readonly scorePoints?: readonly InterviewProcessScorePoint[];
  /** The name of every key above, by key. */
  readonly names?: Readonly<Record<string, string>>;
}

export interface InterviewProcessStep {
  /** 1-based place in the step order. */
  readonly n: number;
  readonly id: string;
  readonly name?: string;
  /** The BPMN lane the step is drawn in. */
  readonly lane?: string;
  readonly performer?: string;
  readonly system?: string;
  readonly reads?: readonly string[];
  readonly writes?: readonly string[];
  readonly via?: readonly string[];
  readonly manual?: true;
}

/**
 * One point the value stream maturity score (#396) takes off the process: the value stream, the
 * dimension, the reason code, the process's key and, for a step's loss, the step.
 */
export interface InterviewProcessScorePoint {
  readonly valueStream?: string;
  readonly dimension: string;
  readonly reason: string;
  readonly key: string;
  readonly step?: string;
}

/**
 * The maturity score's points against `process` (#396): every loss whose element is the process,
 * on each assessable value stream it counts on, in the streams' and the dimensions' order. A loss
 * beyond a dimension's listed `MAX_MATURITY_LOSSES` is not among them.
 */
export function processScorePoints(
  compiled: Pick<CompileResult, "model" | "stepSequences">,
  process: ProcessKey,
): readonly InterviewProcessScorePoint[] {
  const points: InterviewProcessScorePoint[] = [];
  for (const maturity of valueStreamMaturities(compiled.model, compiled)) {
    if (!maturity.assessable) continue;
    for (const dimension of maturity.dimensions)
      for (const loss of dimension.losses)
        if (loss.key === process)
          points.push({
            valueStream: maturity.valueStream,
            dimension: dimension.dimension,
            reason: loss.reason,
            key: loss.key,
            ...(loss.step === undefined ? {} : { step: loss.step }),
          });
  }
  return points;
}

/** Whether a diagnostic is about `process`: its target, or a hint whose follow-up it is. */
function concerns(diagnostic: Diagnostic, process: ProcessKey): boolean {
  if (diagnostic.target === process) return true;
  return diagnostic.code === "C4V-VS-004" && diagnostic.params.followUp === process;
}

/** Every element key in `value`, deep: the keys whose names the context carries. */
function keysIn(value: unknown, into: Set<string>): void {
  if (typeof value === "string") {
    if (isElementKey(value)) into.add(value);
  } else if (Array.isArray(value)) for (const item of value) keysIn(item, into);
  else if (value !== null && typeof value === "object")
    for (const item of Object.values(value)) keysIn(item, into);
}

/**
 * The process context of `process` on `compiled` (the session's base commit). `scorePoints` is
 * `processScorePoints` unless a caller passes them (tests).
 */
export function interviewProcessContext(
  compiled: Pick<CompileResult, "model" | "diagnostics" | "stepSequences" | "bpmnCoverage">,
  process: ProcessKey,
  locale: Locale,
  scorePoints: readonly InterviewProcessScorePoint[] = processScorePoints(compiled, process),
): InterviewProcessContext {
  const { model } = compiled;
  const element = model.elements[process];
  if (element?.kind !== "process") return { key: process, found: false };
  const found: Process = element;
  const sequence = sequenceOf(compiled, process);
  const journey = processJourney(model, found, sequence);
  const steps: InterviewProcessStep[] = journey.steps.map((step, index) => {
    const lane = sequence?.lanes?.[step.id];
    return {
      n: index + 1,
      id: step.id,
      ...(step.name === undefined ? {} : { name: step.name }),
      ...(lane === undefined ? {} : { lane }),
      ...(step.performer === undefined ? {} : { performer: step.performer }),
      ...(step.element === undefined ? {} : { system: step.element }),
      ...(step.reads.length ? { reads: [...step.reads] } : {}),
      ...(step.writes.length ? { writes: [...step.writes] } : {}),
      ...(step.via.length ? { via: [...step.via] } : {}),
      ...(step.manual ? { manual: true as const } : {}),
    };
  });
  const unlinked = journey.steps
    .filter((step) => step.element === undefined && !step.manual)
    .map((step) => step.id);
  const unmapped =
    compiled.bpmnCoverage.find((coverage) => coverage.process === process)?.unmapped ?? [];
  const medienbrueche = journey.handovers
    .filter((handover) => handover.medienbruch)
    .map((handover) => ({
      step: handover.toStep,
      fromStep: handover.fromStep,
      data: handover.data,
      from: handover.fromSystem,
      to: handover.toSystem,
    }));
  const handOffs = processHandOffs(model)[process];
  const nameOf = (key: string) => model.elements[key as keyof typeof model.elements]?.name ?? key;
  const findings = compiled.diagnostics
    .filter((diagnostic) => concerns(diagnostic, process))
    .map((diagnostic) => ({
      code: diagnostic.code,
      severity: diagnostic.severity,
      message: renderDiagnostic(diagnostic, locale, nameOf, {
        resolveStep: (owner, step) => {
          const of = owner === undefined ? undefined : model.elements[owner as ProcessKey];
          return (
            (of?.kind === "process"
              ? of.steps.find((item) => item.id === step)?.name
              : undefined) ?? step
          );
        },
      }),
    }));
  const body = {
    name: found.name,
    ...(found.description ? { description: found.description } : {}),
    ...(found.category === undefined ? {} : { category: found.category }),
    diagram: found.bpmnFile === undefined ? ("none" as const) : ("drawn" as const),
    order: sequence === undefined ? ("written" as const) : ("bpmn" as const),
    ...(found.lanes.length
      ? { lanes: found.lanes.map((lane) => ({ id: lane.id, performer: lane.performer })) }
      : {}),
    steps,
    ...(unlinked.length ? { unlinkedSteps: unlinked } : {}),
    ...(unmapped.length ? { unmappedTasks: [...unmapped] } : {}),
    ...(medienbrueche.length ? { medienbrueche } : {}),
    stages: (handOffs?.places ?? []).map((place) => ({
      valueStream: place.valueStream,
      stage: place.stage,
    })),
    followUps: [...(handOffs?.followUps ?? [])],
    predecessors: [...(handOffs?.predecessors ?? [])],
    ...(handOffs?.declined.length ? { declined: [...handOffs.declined] } : {}),
    hints: (handOffs?.hints ?? []).map((hint) => ({ process: hint.process, data: [...hint.data] })),
    ...(findings.length ? { findings } : {}),
    ...(scorePoints.length ? { scorePoints: [...scorePoints] } : {}),
  };
  const keys = new Set<string>([process]);
  keysIn(body, keys);
  const names = Object.fromEntries(
    [...keys]
      .filter((key) => model.elements[key as keyof typeof model.elements] !== undefined)
      .sort((a, b) => compareElementKeys(a as ProcessKey, b as ProcessKey))
      .map((key) => [key, nameOf(key)]),
  );
  return { key: process, found: true, ...body, names };
}
