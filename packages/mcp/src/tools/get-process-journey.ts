import {
  type CompanyModel,
  compareElementKeys,
  type DataKey,
  type Handover,
  type InterfaceKey,
  type LandscapeKey,
  type Process,
  type ProcessJourney,
  type ProcessKey,
  processHandOffs,
  processJourney,
  processReviewStatus,
  sequenceOf,
  systemOf,
} from "@c4visual/model";
import { z } from "zod";
import { diagnosticOutput } from "../format/diagnostics";
import { appPage, DocumentsOutputSchema, documentsOutput } from "../format/documents";
import { HandOffsOutputSchema, handOffsOutput } from "../format/hand-offs";
import { namesOf } from "../format/names";
import { resolveElement } from "../search";
import * as out from "./output";
import { DOCUMENT_STATE_NOTE, defineTool, refArgument, refOf } from "./tool";

const handoverFlow = z.strictObject({
  type: z.literal("handover"),
  step: z.string().describe("The reading step (BPMN element id or DSL step id)."),
  fromStep: z
    .string()
    .describe(
      "The step that wrote the data: an earlier step, or a step of another pool that reaches the reading step along a message flow (it can have a higher n).",
    ),
  from: out.key,
  to: out.key,
  data: out.keys,
  interfaces: out.keys.describe(
    "Interfaces carrying the data from `from` to `to`, protocol `manual` ones included; when none of them is automated, also the chain of automated interfaces through intermediate systems (an integration hub) that carries it.",
  ),
  medienbruch: out.flag.describe(
    "True when no interface other than a protocol `manual` one carries the data: re-typed by hand (C4V-PR-003). `interfaces` then lists the manual interfaces that document it.",
  ),
});

const viaFlow = z.strictObject({
  type: z.literal("via"),
  step: z.string(),
  from: out.key,
  middleware: out.key.optional(),
  to: out.key,
  interfaces: out.keys,
});

/** The successful get_process_journey result, also registered as its MCP output schema. */
export const GetProcessJourneyOutputSchema = z.strictObject({
  ...out.refFields,
  process: z.strictObject({
    key: out.key,
    department: out.key,
    bpmnFile: z.string().optional(),
    order: z
      .enum(["bpmn", "written"])
      .describe("Steps follow the BPMN sequence flow, or the written order."),
  }),
  systems: out.keys.describe(
    "Systems in the order the journey first reaches them; the intermediate systems of a handover's interface chain (an integration hub) stand between its `from` and `to`.",
  ),
  interfaces: out.keys.describe("Interfaces in the order the journey first uses them."),
  steps: z.array(
    z.strictObject({
      n: out.count.describe("1-based position in the journey."),
      id: z.string(),
      name: z.string().optional(),
      system: out.key.optional(),
      element: out.key.optional().describe("The module of `system` the step runs on."),
      performer: out.key.optional(),
      reads: out.keys.optional(),
      writes: out.keys.optional(),
      via: out.keys.optional(),
      calls: z
        .strictObject({ process: out.key, department: out.key.optional() })
        .optional()
        .describe(
          "The process that describes this step in full (`calls`, spec 1.5), with its department; no `department` when the reference names no process. The step's own system, reads, writes and via say what it hands over and needs back; its data is not checked against the called process.",
        ),
      manual: out.flag,
      documents: out.keys
        .optional()
        .describe("Documents that describe this step; their state is in the answer's `documents`."),
    }),
  ),
  flows: z
    .array(z.discriminatedUnion("type", [handoverFlow, viaFlow]))
    .describe("What crosses system borders, in step order."),
  unplacedSteps: z
    .array(z.string())
    .optional()
    .describe("Ids of DSL steps the BPMN sequence flow does not reach (C4V-PR-002)."),
  handOffs: HandOffsOutputSchema,
  reviewStatus: z
    .string()
    .optional()
    .describe(
      "For a process: its review status (`review_status`: draft, in_review, approved, rework); absent: no status, never approved.",
    ),
  documents: DocumentsOutputSchema.describe(
    "Every document of the process and of its steps; absent: it has none.",
  ),
  page: appPage.describe("The process's page in the app; only with `documents`."),
  diagnostics: out.diagnostics,
  names: out.names,
});

export type GetProcessJourneyOutput = z.infer<typeof GetProcessJourneyOutputSchema>;

export const getProcessJourneyTool = defineTool({
  name: "get_process_journey",
  title: "Get process journey",
  description: [
    "Follows a business process step by step through the IT landscape: which system each step runs on, who performs it, which data moves between systems and through which interfaces, and where data is handed over by hand (Medienbruch, media discontinuity).",
    "`process` is a process key or id, e.g. 'process:o2c' or 'o2c' (find processes with search_elements kinds=['process']). Steps follow the BPMN sequence flow when the process has a BPMN file, else the written order.",
    "Returns { ref, commit?, process: { key, department, bpmnFile?, order: 'bpmn'|'written' }, systems, interfaces, steps, flows, unplacedSteps?, handOffs, reviewStatus?, documents?, page?, diagnostics?, names }:",
    "systems / interfaces = keys in the order the journey first reaches them; steps = [{ n, id, name?, system?, element?, performer?, reads?, writes?, via?, calls?, manual?, documents? }] (element = the module the step runs on when it is a part of `system`; calls = { process, department } the process that describes the step in full (spec 1.5): it runs inside this step, read it with another get_process_journey; the step's data is not checked against the called process, and `systems` and `flows` do not follow into it); flows = what crosses system borders, in step order: { type: 'handover', step, fromStep, from, to, data, interfaces, medienbruch? } when a step reads data another step wrote on another system, from every step whose write reaches it along the flows: after a join one per branch, and over a loop flow or from another pool along a message flow the writer can have a higher n (medienbruch: true when no interface other than a protocol `manual` one carries the data, finding C4V-PR-003; `interfaces` then lists the manual interfaces that document it; a step without a system, done by hand, is passed through, and `interfaces` can be a chain through an integration hub, whose systems `systems` lists between `from` and `to`), and { type: 'via', step, from, to, interfaces } for an interface a step calls; handOffs = the process's place on each value stream and its hand-offs: { stages: [{ valueStream, stage }], followUps, predecessors, declined?, hints: [{ process, data }] } (get_process_map draws a whole stream); reviewStatus = its review status (draft, in_review, approved, rework), absent without one; documents = the work instructions and test cases of the process and its steps: [{ document, kind?, steps?, whole?, state, changed?, url?, page? }] (a step's `documents` names its own; get_document gives the text; for those of a step's system or module call get_element with it, for those of a called process get_process_journey); diagnostics = findings about the process with localized messages; names = display name per key.",
    DOCUMENT_STATE_NOTE,
    'Example: get_process_journey {"process":"o2c"} -> {"process":{"key":"process:o2c","order":"bpmn",…},"systems":["element:crm","element:erp","element:wms","element:speditionsportal","element:dms"],"interfaces":["interface:erp_wms","interface:wms_spedition","interface:wms_erp","interface:erp_dms_belege"],"flows":[{"type":"handover","step":"Task_Auftrag","fromStep":"Task_Angebot","from":"element:crm","to":"element:erp","data":["data:angebot"],"interfaces":[],"medienbruch":true},…],"diagnostics":[{"code":"C4V-PR-003",…}],…}',
  ].join("\n"),
  input: {
    ref: refArgument,
    process: z
      .string()
      .trim()
      .min(1)
      .max(300)
      .describe("Process key or id, e.g. 'process:o2c' or 'o2c'."),
  },
  output: GetProcessJourneyOutputSchema,
  permission: "read",
  readsRef: true,
  async run(args, call) {
    const compiled = await call.compiled();
    const { model, diagnostics } = compiled.result;
    const process = resolveElement(model, args.process, { namespaces: ["process"] }) as Process;
    const sequence = sequenceOf(compiled.result, process.key);
    const journey = processJourney(model, process, sequence);
    const placed = placedFlows(model, journey);
    const flows = placed.map(({ flow }) => flow);
    const route = routeOf(model, journey, placed);
    const findings = diagnostics
      .filter((diagnostic) => diagnostic.target === process.key)
      .map((diagnostic) => diagnosticOutput(diagnostic, model, call.ctx.locale));
    const documents = await documentsOutput(call, compiled, process, "get_process_journey");
    const page =
      documents === undefined ? undefined : call.ctx.appPage?.(compiled.ref, process.key);
    const ofStep = Map.groupBy(
      (documents ?? []).flatMap(({ document, steps }) =>
        (steps ?? []).map((step) => ({ document, step })),
      ),
      ({ step }) => step,
    );
    const body = {
      process: {
        key: process.key,
        department: process.department,
        ...(process.bpmnFile === undefined ? {} : { bpmnFile: process.bpmnFile }),
        order: sequence === undefined ? ("written" as const) : ("bpmn" as const),
      },
      systems: route.systems,
      interfaces: route.interfaces,
      steps: journey.steps.map((step, index) => ({
        n: index + 1,
        id: step.id,
        ...(step.name === undefined ? {} : { name: step.name }),
        ...(step.system === undefined ? {} : { system: step.system }),
        ...(step.element === undefined || step.element === step.system
          ? {}
          : { element: step.element }),
        ...(step.performer === undefined ? {} : { performer: step.performer }),
        ...(step.reads.length === 0 ? {} : { reads: step.reads }),
        ...(step.writes.length === 0 ? {} : { writes: step.writes }),
        ...(step.via.length === 0 ? {} : { via: step.via }),
        ...(step.calls === undefined ? {} : { calls: calledProcess(model, step.calls) }),
        ...(step.manual ? { manual: true as const } : {}),
        ...(ofStep.has(step.id)
          ? { documents: ofStep.get(step.id)?.map(({ document }) => document) }
          : {}),
      })),
      flows,
      ...(journey.unplacedSteps.length === 0 ? {} : { unplacedSteps: journey.unplacedSteps }),
      handOffs: handOffsOutput(processHandOffs(model)[process.key]),
      ...(processReviewStatus(model, process) === undefined
        ? {}
        : { reviewStatus: processReviewStatus(model, process) }),
      ...(documents === undefined ? {} : { documents }),
      ...(page === undefined ? {} : { page }),
      ...(findings.length === 0 ? {} : { diagnostics: findings }),
    };
    return { ...refOf(compiled), ...body, names: namesOf(model, body) };
  },
});

/** The called process of a step; a reference that names no process (C4V-REF-001) has no department. */
function calledProcess(model: CompanyModel, key: ProcessKey) {
  const called = model.elements[key];
  return {
    process: key,
    ...(called?.kind === "process" ? { department: called.department } : {}),
  };
}

type Flow =
  | {
      readonly type: "handover";
      readonly step: string;
      readonly fromStep: string;
      readonly from: LandscapeKey;
      readonly to: LandscapeKey;
      readonly data: readonly DataKey[];
      readonly interfaces: readonly InterfaceKey[];
      readonly medienbruch?: true;
    }
  | {
      readonly type: "via";
      readonly step: string;
      readonly from: LandscapeKey;
      readonly middleware?: LandscapeKey;
      readonly to: LandscapeKey;
      readonly interfaces: readonly InterfaceKey[];
    };

/** A flow with the step position it belongs to, for the route. */
interface PlacedFlow {
  readonly index: number;
  readonly flow: Flow;
}

/**
 * The flows across system borders, in step order: per step, first the handovers into it (one per
 * writing step, system pair and interface set, with its data), then the interfaces it calls
 * (`via`) that no handover into it already uses.
 */
function placedFlows(model: CompanyModel, journey: ProcessJourney): PlacedFlow[] {
  const result: PlacedFlow[] = [];
  journey.steps.forEach((step, index) => {
    const incoming = new Map<string, { handover: Handover; data: DataKey[] }>();
    for (const handover of journey.handovers.filter((h) => h.toIndex === index)) {
      const id = [handover.fromIndex, handover.fromSystem, ...handover.interfaces].join(" ");
      const group = incoming.get(id);
      if (group === undefined) incoming.set(id, { handover, data: [handover.data] });
      else group.data.push(handover.data);
    }
    const used = new Set<InterfaceKey>();
    for (const { handover, data } of [...incoming.values()].sort(
      (a, b) => a.handover.fromIndex - b.handover.fromIndex,
    )) {
      for (const key of handover.interfaces) used.add(key);
      result.push({
        index,
        flow: {
          type: "handover",
          step: handover.toStep,
          fromStep: handover.fromStep,
          from: handover.fromSystem,
          to: handover.toSystem,
          data: [...new Set(data)].sort(compareElementKeys),
          interfaces: handover.interfaces,
          ...(handover.medienbruch ? { medienbruch: true } : {}),
        },
      });
    }
    for (const key of step.via) {
      const element = model.elements[key];
      if (element === undefined || used.has(key)) continue;
      used.add(key);
      result.push({
        index,
        flow: {
          type: "via",
          step: step.id,
          from: systemOf(model, element.source),
          ...(element.middleware === undefined
            ? {}
            : { middleware: systemOf(model, element.middleware) }),
          to: systemOf(model, element.target),
          interfaces: [key],
        },
      });
    }
  });
  return result;
}

/**
 * Systems and interfaces in the order the journey first reaches them: per step, the handovers into
 * it (source, the hubs of a chain, then target system), the step's own system, then the endpoints
 * of the interfaces it calls.
 */
function routeOf(
  model: CompanyModel,
  journey: ProcessJourney,
  placed: readonly PlacedFlow[],
): { readonly systems: LandscapeKey[]; readonly interfaces: InterfaceKey[] } {
  const systems = new Set<LandscapeKey>();
  const interfaces = new Set<InterfaceKey>();
  journey.steps.forEach((step, index) => {
    const flows = placed.filter((entry) => entry.index === index).map(({ flow }) => flow);
    for (const flow of flows) {
      if (flow.type !== "handover") continue;
      systems.add(flow.from);
      for (const hub of hubSystems(model, flow)) systems.add(hub);
      systems.add(flow.to);
      for (const key of flow.interfaces) interfaces.add(key);
    }
    if (step.system !== undefined) systems.add(step.system);
    for (const flow of flows) {
      if (flow.type !== "via") continue;
      systems.add(flow.from);
      if (flow.middleware !== undefined) systems.add(flow.middleware);
      systems.add(flow.to);
      for (const key of flow.interfaces) interfaces.add(key);
    }
  });
  return { systems: [...systems], interfaces: [...interfaces] };
}

/**
 * The intermediate systems of a handover that only a chain of interfaces resolves (an integration
 * hub modelled as two interfaces), in chain order from `from` to `to`. `[]` for a
 * Medienbruch and for a handover an automated interface carries directly: its middleware is not a
 * stop of the route, as before.
 *
 * `Handover.interfaces` lists the chain sorted by key beside the direct manual interfaces, so the
 * order is found again here: a breadth-first search over the hops of the automated interfaces
 * (source → middleware → target, reversed as well when bidirectional), as `model` chains them.
 */
function hubSystems(
  model: CompanyModel,
  flow: Extract<Flow, { type: "handover" }>,
): readonly LandscapeKey[] {
  if (flow.medienbruch) return [];
  const hops = new Map<LandscapeKey, LandscapeKey[]>();
  const addHop = (source: LandscapeKey, next: LandscapeKey) => {
    const list = hops.get(source);
    if (list === undefined) hops.set(source, [next]);
    else list.push(next);
  };
  for (const key of flow.interfaces) {
    const element = model.elements[key];
    if (element === undefined || element.protocol === "manual") continue;
    const path = [element.source, element.middleware, element.target]
      .filter((end): end is LandscapeKey => end !== undefined)
      .map((end) => systemOf(model, end));
    const directly =
      leadsFromTo(path, flow.from, flow.to) ||
      (element.bidirectional && leadsFromTo(path, flow.to, flow.from));
    if (directly) return [];
    for (let i = 0; i + 1 < path.length; i++) {
      const source = path[i] as LandscapeKey;
      const next = path[i + 1] as LandscapeKey;
      addHop(source, next);
      if (element.bidirectional) addHop(next, source);
    }
  }

  const cameFrom = new Map<LandscapeKey, LandscapeKey>();
  const visited = new Set<LandscapeKey>([flow.from]);
  const queue: LandscapeKey[] = [flow.from];
  for (let head = 0; head < queue.length && !cameFrom.has(flow.to); head++) {
    const system = queue[head] as LandscapeKey;
    for (const next of hops.get(system) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      cameFrom.set(next, system);
      queue.push(next);
    }
  }
  const hubs: LandscapeKey[] = [];
  for (
    let system = cameFrom.get(flow.to);
    system !== undefined && system !== flow.from;
    system = cameFrom.get(system)
  ) {
    hubs.push(system);
  }
  return hubs.reverse();
}

function leadsFromTo(path: readonly LandscapeKey[], from: LandscapeKey, to: LandscapeKey): boolean {
  const start = path.indexOf(from);
  return start >= 0 && path.indexOf(to, start + 1) > start;
}
