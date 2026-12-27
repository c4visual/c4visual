/**
 * Presentation data of the process pages: the BPMN pane's task badges and findings, the
 * findings per step, and the summary of a process (coverage, Medienbrüche, system path).
 */
import type { BpmnCoverage } from "@c4visual/api-contract";
import type { BpmnTaskFinding, BpmnTaskInfoMap } from "@c4visual/diagram-ui";
import {
  type CompanyModel,
  type Diagnostic,
  type Process,
  type ProcessKey,
  processJourney,
  type StepSequences,
  sequenceOf,
} from "@c4visual/model";
import type { ViewElementRefs, ViewGraph, ViewJourney, ViewJourneyStep } from "@c4visual/views";
import type { Compiled } from "../views/compiled";
import { dslPath, type Translate } from "../views/text";
import { calledProcessFindings } from "./called-process-findings";

export const MEDIENBRUCH = "C4V-PR-003";

/** The step ids a process finding is about: `toStep` (Medienbruch), `step`, `bpmnId` (as views). */
function stepIdsOf(diagnostic: Diagnostic): string[] {
  const { toStep, step, bpmnId } = diagnostic.params;
  return [toStep, step, bpmnId].filter((id): id is string => typeof id === "string");
}

/** The findings of one step: diagnostics about the process that name the step. */
export function stepFindings(
  diagnostics: readonly Diagnostic[],
  process: ProcessKey,
  stepId: string,
): Diagnostic[] {
  return diagnostics.filter(
    (diagnostic) => diagnostic.target === process && stepIdsOf(diagnostic).includes(stepId),
  );
}

/**
 * The findings a step shows: those that name it, then what the process it names causes (a loop, an
 * archived process), which stand at the process alone.
 */
export function shownStepFindings(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  process: ProcessKey,
  step: { readonly id: string; readonly calls?: ProcessKey },
): Diagnostic[] {
  return [
    ...stepFindings(diagnostics, process, step.id),
    ...calledProcessFindings(model, diagnostics, process, step.calls),
  ];
}

/** Short chip text of a step finding: what it is (Medienbruch, outside the target), else its severity. */
export function findingChipLabel(t: Translate, diagnostic: Diagnostic): string {
  switch (diagnostic.code) {
    case MEDIENBRUCH:
      return t("explore.journey.chip.medienbruch");
    case "C4V-PR-005":
      return t("explore.journey.chip.dataAccess");
    case "C4V-VS-010":
      return t("explore.journey.chip.target");
    default:
      return t(`diagnostics.severity.${diagnostic.severity}`);
  }
}

/** A referenced element as the audience reads it: "ERP · Vertrieb", or the DSL path for Experts. */
export function refLabel(refs: ViewElementRefs, key: string, technical: boolean): string {
  if (technical) return dslPath(key);
  const ref = refs[key];
  if (ref === undefined) return dslPath(key);
  const system = ref.system === undefined ? undefined : refs[ref.system];
  return system === undefined ? ref.name : `${system.name} · ${ref.name}`;
}

/**
 * A linked process's name (`calls`, ADR-0048), for Experts too: the marker says where the step
 * continues, and the key stands beside the link in the step's details.
 */
export function linkedProcessName(refs: ViewElementRefs, key: string): string {
  return refs[key]?.name ?? dslPath(key);
}

/**
 * Badges and findings per BPMN element id for `<BpmnView tasks>`: the system a step runs on, the
 * data it reads and writes, the process that describes it, and its findings (`shownStepFindings`:
 * C4V-PR-003 on the reading step). Tasks without a step get no entry, so the view marks them as not linked.
 */
export function bpmnTasks(
  journey: ViewJourney,
  { model, diagnostics }: Pick<Compiled, "model" | "diagnostics">,
  t: Translate,
  technical: boolean,
): BpmnTaskInfoMap {
  const tasks: Record<string, BpmnTaskInfoMap[string]> = {};
  for (const step of journey.steps) {
    const findings: BpmnTaskFinding[] = shownStepFindings(
      model,
      diagnostics,
      journey.process,
      step,
    ).map((diagnostic) => ({
      severity: diagnostic.severity,
      label: findingChipLabel(t, diagnostic),
      code: diagnostic.code,
    }));
    tasks[step.id] = {
      systems:
        step.element === undefined
          ? []
          : [{ label: refLabel(journey.refs, step.element, technical) }],
      data: [
        ...step.reads.map((key) => ({
          label: refLabel(journey.refs, key, technical),
          access: "read" as const,
        })),
        ...step.writes.map((key) => ({
          label: refLabel(journey.refs, key, technical),
          access: "write" as const,
        })),
      ],
      mapped: true,
      ...(step.calls === undefined
        ? {}
        : { linkedProcess: { label: linkedProcessName(journey.refs, step.calls) } }),
      ...(findings.length === 0 ? {} : { findings }),
    };
  }
  return tasks;
}

/** The diagram's badges with the number of each step's documents (`BpmnTaskInfo.documents`, ADR-0049). */
export function withDocuments(
  tasks: BpmnTaskInfoMap,
  perStep: ReadonlyMap<string, number>,
): BpmnTaskInfoMap {
  if (perStep.size === 0) return tasks;
  const next = new Map(Object.entries(tasks));
  // No `mapped` without a step's entry, as `withComments`: a drawn task stays unlinked.
  for (const [id, documents] of perStep)
    next.set(id, { ...(next.get(id) ?? { systems: [], data: [] }), documents });
  return Object.fromEntries(next);
}

/** The journey step numbers an item of the journey graph serves (`details.steps`). */
export function stepsOfItem(graph: ViewGraph, id: string): readonly number[] {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  if (node !== undefined) return node.details.steps ?? [];
  const edge = graph.edges.find((candidate) => candidate.id === id);
  return edge?.details.steps ?? [];
}

/** The step with a BPMN (or DSL) id. */
export function stepById(journey: ViewJourney, id: string): ViewJourneyStep | undefined {
  return journey.steps.find((step) => step.id === id);
}

/** What the process list and the journey header say about a process. */
export interface ProcessSummary {
  readonly process: Process;
  /** BPMN tasks with and without a step; absent without a parsed BPMN file. */
  readonly coverage?: { readonly mapped: number; readonly total: number };
  readonly medienbrueche: number;
  readonly findings: number;
  /** The systems of the steps in journey order, consecutive repeats merged. */
  readonly systemPath: readonly string[];
}

export function processSummary(
  model: CompanyModel,
  diagnostics: readonly Diagnostic[],
  context: {
    readonly stepSequences: StepSequences;
    readonly bpmnCoverage: readonly BpmnCoverage[];
  },
  process: Process,
): ProcessSummary {
  const coverage = context.bpmnCoverage.find((entry) => entry.process === process.key);
  const journey = processJourney(model, process, sequenceOf(context, process.key));
  const path: string[] = [];
  for (const step of journey.steps) {
    const element = step.element;
    if (element === undefined) continue;
    if (path.at(-1) !== element) path.push(element);
  }
  const own = diagnostics.filter((diagnostic) => diagnostic.target === process.key);
  return {
    process,
    ...(coverage === undefined
      ? {}
      : { coverage: { mapped: coverage.mapped.length, total: coverage.total } }),
    medienbrueche: own.filter((diagnostic) => diagnostic.code === MEDIENBRUCH).length,
    findings: own.length,
    systemPath: path,
  };
}
