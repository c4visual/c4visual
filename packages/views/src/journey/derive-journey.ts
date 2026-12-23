import {
  type CompanyModel,
  compareElementKeys,
  type Diagnostic,
  type ElementKey,
  type InterfaceKey,
  isArchivedProcess,
  type ModelElement,
  type Process,
  type ProcessJourney,
  type ProcessKey,
  parseElementKey,
  processJourney,
  processReviewStatus,
  sequenceOf,
} from "@c4visual/model";
import { AUDIENCE_PRESETS, type AudiencePreset } from "../audience";
import { sortedUnique } from "../compare";
import { ViewRequestError } from "../errors";
import { compact, GraphBuilder } from "../graph-builder";
import { addElementNode, elementRefs, findingSummary } from "../nodes";
import { interfaceDetails, interfaceStatus, nodeDetails } from "../semantics";
import type {
  ProcessJourneyRequest,
  ViewCalledProcess,
  ViewContext,
  ViewGraph,
  ViewJourney,
  ViewJourneyHandover,
  ViewJourneyStep,
  ViewNodeDetails,
} from "../types";

const MEDIENBRUCH = "C4V-PR-003";

/**
 * The process journey (docs/product/views.md, view 2): the landscape reduced to the systems and
 * interfaces the process touches, numbered in step order, from the journey analysis
 * (`processJourney`). `focus` = the process.
 *
 * - **Nodes:** the systems the journey touches (`ProcessJourney.elements`) and every step's
 *   element as written, modules inside their system. `details.steps`: the steps on the node.
 * - **Edges:** one `interface` edge per interface of the journey (step `via` and handovers), and
 *   one `handover` edge per pair of step nodes with a Medienbruch (C4V-PR-003; the finding goes
 *   on the edge). `details.steps`: the `via` steps and the reading steps of the handovers.
 * - **`journey`:** the step list (BPMN ids, systems, performers, data, findings), the handovers and
 *   the processes the steps call. A call (ADR-0048) adds no node, edge or handover.
 *
 * Interfaces are never aggregated and filters are not applied: a journey is small and complete.
 */
export function deriveJourney(
  model: CompanyModel,
  request: ProcessJourneyRequest,
  diagnostics: readonly Diagnostic[],
  context: ViewContext,
): ViewGraph {
  const process = focusProcess(model, request);
  const journey = processJourney(model, process, sequenceOf(context, process.key));
  const preset = AUDIENCE_PRESETS[request.audience];
  return new Journey(model, process, journey, preset, context).derive(diagnostics);
}

function focusProcess(model: CompanyModel, request: ProcessJourneyRequest): Process {
  const key = request.focus;
  if (key === undefined) throw new ViewRequestError("focusRequired");
  const element = model.elements[key];
  if (element === undefined) throw new ViewRequestError("focusNotFound", key);
  if (element.kind !== "process") throw new ViewRequestError("focusKind", key);
  return element;
}

class Journey {
  private readonly graph = new GraphBuilder("processJourney");
  /** Interface key → its edge. */
  private readonly interfaceEdges = new Map<InterfaceKey, string>();
  /** Index in `ProcessJourney.handovers` → its `handover` edge (drawn Medienbrüche only). */
  private readonly handoverEdges = new Map<number, string>();

  constructor(
    private readonly model: CompanyModel,
    private readonly process: Process,
    private readonly journey: ProcessJourney,
    private readonly preset: AudiencePreset,
    private readonly context: ViewContext,
  ) {}

  derive(diagnostics: readonly Diagnostic[]): ViewGraph {
    this.addNodes();
    this.addInterfaceEdges();
    this.addHandoverEdges();
    const graph = this.graph.build({
      diagnostics,
      resolve: (target, diagnostic) => this.resolveFinding(target, diagnostic),
      summarizeFindings: this.preset.summarizeFindings,
      findingDetails: !this.preset.technicalDetails && !this.preset.summarizeFindings,
    });
    return { ...graph, journey: this.journeyData(diagnostics) };
  }

  /** Touched systems and the step elements as written, with the numbers of their steps. */
  private addNodes(): void {
    const steps = new Map<ElementKey, number[]>();
    this.journey.steps.forEach((step, index) => {
      if (step.element !== undefined) push(steps, step.element, index + 1);
    });
    const details = (element: ModelElement): ViewNodeDetails => {
      const numbers = steps.get(element.key);
      const base = nodeDetails(element, this.preset);
      return numbers === undefined ? base : { ...base, steps: numbers };
    };
    for (const key of [...this.journey.elements, ...steps.keys()]) {
      addElementNode(this.graph, this.model, key, details);
    }
  }

  /** One edge per interface, between the nodes that draw its endpoints; one fact each. */
  private addInterfaceEdges(): void {
    const steps = new Map<InterfaceKey, number[]>();
    this.journey.steps.forEach((step, index) => {
      for (const key of step.via) push(steps, key, index + 1);
    });
    for (const handover of this.journey.handovers) {
      for (const key of handover.interfaces) push(steps, key, handover.toIndex + 1);
    }
    for (const key of this.journey.interfaces) {
      const iface = this.model.elements[key];
      if (iface === undefined) continue;
      const source = this.resolve(iface.source);
      const target = this.resolve(iface.target);
      if (source === undefined || target === undefined || source === target) continue;
      const id = `edge:${key}`;
      const numbers = [...new Set(steps.get(key) ?? [])].sort((a, b) => a - b);
      this.graph.addEdge({
        id,
        kind: "interface",
        source,
        target,
        elements: [key],
        bidirectional: iface.bidirectional,
        status: interfaceStatus(iface),
        label: { text: iface.name },
        details: compact({
          ...interfaceDetails(iface, this.preset),
          steps: numbers.length > 0 ? numbers : undefined,
        }),
      });
      this.interfaceEdges.set(key, id);
    }
  }

  /** Medienbrüche: from the writing step's node to the reading step's, one edge per node pair. */
  private addHandoverEdges(): void {
    this.journey.handovers.forEach((handover, index) => {
      if (!handover.medienbruch) return;
      const from = this.journey.steps[handover.fromIndex]?.element;
      const to = this.journey.steps[handover.toIndex]?.element;
      const source = from === undefined ? undefined : this.resolve(from);
      const target = to === undefined ? undefined : this.resolve(to);
      if (source === undefined || target === undefined || source === target) return;
      const id = `edge:handover:${source}|${target}`;
      this.graph.addEdge({
        id,
        kind: "handover",
        source,
        target,
        elements: [handover.data, this.process.key],
        label: { text: this.nameOf(handover.data) },
        details: { carries: [handover.data], steps: [handover.toIndex + 1] },
      });
      this.handoverEdges.set(index, id);
    });
  }

  /**
   * Findings about the process go to what they are about: a Medienbruch to its `handover` edge,
   * a step finding (C4V-PR-005, C4V-PR-002) to the step's node. Others resolve by their target.
   */
  private resolveFinding(target: ElementKey, diagnostic: Diagnostic): string | undefined {
    if (target !== this.process.key) {
      return this.interfaceEdges.get(target as InterfaceKey) ?? this.resolve(target);
    }
    if (diagnostic.code === MEDIENBRUCH) {
      const index = this.journey.handovers.findIndex(
        (handover) =>
          handover.fromStep === diagnostic.params.fromStep &&
          handover.toStep === diagnostic.params.toStep &&
          handover.data === diagnostic.params.data,
      );
      return this.handoverEdges.get(index);
    }
    const ids = stepIdsOf(diagnostic);
    const step = this.journey.steps.find((s) => ids.includes(s.id));
    return step?.element === undefined ? undefined : this.resolve(step.element);
  }

  private journeyData(diagnostics: readonly Diagnostic[]): ViewJourney {
    const own = diagnostics.filter((d) => d.target === this.process.key);
    const steps = this.journey.steps.map(
      (step, index): ViewJourneyStep =>
        compact({
          number: index + 1,
          id: step.id,
          name: step.name,
          element: step.element,
          system: step.system,
          node: step.element === undefined ? undefined : this.resolve(step.element),
          performer: step.performer,
          reads: step.reads,
          writes: step.writes,
          via: step.via,
          manual: step.manual,
          calls: this.calledProcess(step.calls)?.key,
          ...findingSummary(own.filter((d) => stepIdsOf(d).includes(step.id))),
        }),
    );
    const handovers = this.journey.handovers.map((handover, index): ViewJourneyHandover => {
      const medienbruch = this.handoverEdges.get(index);
      return {
        data: handover.data,
        from: handover.fromIndex + 1,
        to: handover.toIndex + 1,
        fromSystem: handover.fromSystem,
        toSystem: handover.toSystem,
        interfaces: handover.interfaces,
        medienbruch: handover.medienbruch,
        edges: sortedUnique([
          ...handover.interfaces.flatMap((key) => this.interfaceEdges.get(key) ?? []),
          ...(medienbruch === undefined ? [] : [medienbruch]),
        ]),
      };
    });
    const called = this.calledProcesses();
    const referenced: ElementKey[] = [
      this.process.key,
      ...this.journey.steps.flatMap((step) => [
        ...(step.element === undefined ? [] : [step.element]),
        ...(step.system === undefined ? [] : [step.system]),
        ...(step.performer === undefined ? [] : [step.performer]),
        ...step.reads,
        ...step.writes,
        ...step.via,
      ]),
      ...this.journey.handovers.flatMap((h) => [h.data, h.fromSystem, h.toSystem, ...h.interfaces]),
      ...called.flatMap((entry) => [
        entry.process,
        entry.department,
        ...entry.systems,
        ...entry.reads,
        ...entry.writes,
      ]),
    ];
    return compact({
      process: this.process.key,
      bpmnFile: this.process.bpmnFile,
      steps,
      handovers,
      unplacedSteps: this.journey.unplacedSteps,
      called: called.length === 0 ? undefined : called,
      refs: elementRefs(this.model, referenced.sort(compareElementKeys)),
    });
  }

  /** The process a step's `calls` names, or `undefined` for none or a dangling key. */
  private calledProcess(key: ProcessKey | undefined): Process | undefined {
    const element = key === undefined ? undefined : this.model.elements[key];
    return element?.kind === "process" ? element : undefined;
  }

  /** Every called process once, by key, one level deep: its own `calls` are not followed. */
  private calledProcesses(): ViewCalledProcess[] {
    const keys = this.journey.steps.flatMap((step) => this.calledProcess(step.calls)?.key ?? []);
    return [...new Set(keys)].sort(compareElementKeys).map((key): ViewCalledProcess => {
      const process = this.model.elements[key] as Process;
      const journey = processJourney(this.model, process, sequenceOf(this.context, key));
      return compact({
        process: key,
        department: process.department,
        archived: isArchivedProcess(this.model, process),
        reviewStatus: processReviewStatus(this.model, process),
        systems: journey.elements
          .filter((element) => this.model.elements[element]?.kind !== "actor")
          .sort(compareElementKeys),
        reads: sortedKeys(process.steps.flatMap((step) => step.reads)),
        writes: sortedKeys(process.steps.flatMap((step) => step.writes)),
      });
    });
  }

  private resolve(key: ElementKey): string | undefined {
    return this.graph.resolve(this.model, key);
  }

  private nameOf(key: ElementKey): string {
    return this.model.elements[key]?.name ?? parseElementKey(key)?.path ?? key;
  }
}

/** The step ids a process finding is about: `toStep` (Medienbruch), `step`, `bpmnId`. */
function stepIdsOf(diagnostic: Diagnostic): readonly string[] {
  const { toStep, step, bpmnId } = diagnostic.params;
  return [toStep, step, bpmnId].filter((id): id is string => typeof id === "string");
}

function sortedKeys<K extends ElementKey>(keys: readonly K[]): K[] {
  return [...new Set(keys)].sort(compareElementKeys);
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}
