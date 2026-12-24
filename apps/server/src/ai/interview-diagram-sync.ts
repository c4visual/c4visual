import { ProcessDescriptionSchema } from "@c4visual/api-contract";
import {
  allElements,
  type CompanyModel,
  type InterviewOperation,
  isElementKey,
  isProcessDescriptionId,
  type OrgKey,
  type ProcessDescription,
  type ProcessKey,
  type RoleKey,
} from "@c4visual/model";

/**
 * Keeps the diagrams of an interview consistent with its operations (ADR-0017 and ADR-0025,
 * updates 2026-11-17). A process whose diagram the interview generated is held as a structured
 * description: an operation on its steps, lanes or name becomes a change of that description, and
 * the server generates the diagram again, so labels follow step renames and lanes follow
 * performers. A diagram drawn before the interview is never rewritten: what would make the
 * drawing and the DSL disagree is refused with a fixed explanation.
 */
export interface DraftRefusal {
  readonly field: string;
  readonly reason: string;
}
export class DraftRefusalError extends Error {
  readonly refusal: DraftRefusal;
  readonly index: number | undefined;
  constructor(refusal: DraftRefusal, index?: number) {
    super(refusal.reason);
    this.name = "DraftRefusalError";
    this.refusal = refusal;
    this.index = index;
  }
}
type Node = ProcessDescription["nodes"][number];
type Lane = ProcessDescription["lanes"][number];
type Links = NonNullable<Extract<Node, { kind: "task" }>["links"]>;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** The process an operation changes the steps, lanes or name of, if any. */
export function diagramTarget(operation: InterviewOperation): ProcessKey | undefined {
  switch (operation.op) {
    case "linkStep":
    case "setLanePerformer":
    case "removeStep":
    case "renameProcess":
      return operation.process;
    default:
      return undefined;
  }
}

const REDRAFT =
  "To add, reorder or branch steps of a process whose diagram this interview generated, send draft_process again with its whole description";

/** The changed description of a generated process, or why the operation cannot change it. */
export function editGeneratedDescription(
  description: ProcessDescription,
  operation: InterviewOperation,
  model: CompanyModel,
): ProcessDescription | DraftRefusal {
  const nameOf = (key: string) =>
    (isElementKey(key) ? model.elements[key]?.name : undefined) ?? key;
  let lanes: Lane[] = [...description.lanes];
  let nodes: Node[] = [...description.nodes];
  let flows = [...description.flows];
  let name = description.name;
  const laneFor = (performer: RoleKey | OrgKey): string => {
    const existing = lanes.find((lane) => lane.performer === performer);
    if (existing) return existing.id;
    const taken = new Set([
      ...lanes.map((lane) => lane.id),
      ...nodes.map((node) => node.id),
      ...flows.map((flow) => flow.id),
      description.pool.id,
    ]);
    const stem = `Lane_${performer.slice(performer.lastIndexOf(".") + 1).replace(/^[a-z]+:/, "")}`
      .replace(/[^A-Za-z0-9_]/g, "_")
      .slice(0, 90);
    let id = stem;
    for (let n = 2; taken.has(id) || !isProcessDescriptionId(id); n++) id = `${stem}_${n}`;
    lanes = [...lanes, { id, name: nameOf(performer).slice(0, 200), performer }];
    return id;
  };
  switch (operation.op) {
    case "renameProcess":
      name = operation.name;
      break;
    case "setLanePerformer": {
      const index = lanes.findIndex((lane) => lane.id === operation.lane);
      if (index === -1)
        return {
          field: "operation.lane",
          reason:
            `No lane ${operation.lane.slice(0, 100)} in the generated diagram; its lanes are ${lanes.map((lane) => lane.id).join(", ")}`.slice(
              0,
              500,
            ),
        };
      const performer = operation.performer;
      if (performer === null || !/^(role|org):/.test(performer))
        return {
          field: "operation.performer",
          reason:
            "A lane of a generated diagram is performed by a role or by this department (when nobody is known)",
        };
      lanes = lanes.map((lane, at) =>
        at === index
          ? {
              ...lane,
              performer: performer as RoleKey | OrgKey,
              name: nameOf(performer).slice(0, 200),
            }
          : lane,
      );
      break;
    }
    case "linkStep": {
      // Every field is copied below or named here; a new one fails the type check until it is.
      const {
        op: _op,
        process: _process,
        step: _step,
        name: _name,
        system: _system,
        reads: _reads,
        writes: _writes,
        via: _via,
        performer: _performer,
        manual: _manual,
        calls: _calls, // refused before (`refuseCalledProcess`)
        ...unhandled
      } = operation;
      unhandled satisfies Record<string, never>;
      const index = nodes.findIndex((node) => node.kind === "task" && node.id === operation.step);
      const node = nodes[index];
      if (node === undefined || node.kind !== "task")
        return {
          field: "operation.step",
          reason: `${operation.step.slice(0, 100)} is no step of the generated diagram. ${REDRAFT}`,
        };
      const next: Mutable<typeof node> = { ...node };
      if (operation.name === null)
        return { field: "operation.name", reason: "A step of a generated diagram keeps a name" };
      if (operation.name !== undefined) next.name = operation.name;
      const links: Mutable<Links> = { ...(node.links ?? {}) };
      if (operation.system !== undefined) {
        if (operation.system === null) delete links.system;
        else links.system = operation.system;
      }
      for (const field of ["reads", "writes", "via"] as const) {
        const value = operation[field];
        if (value === undefined) continue;
        if (value.length === 0) delete links[field];
        else (links as Record<string, unknown>)[field] = [...value];
      }
      if (operation.manual !== undefined) {
        if (operation.manual) links.manual = true;
        else delete links.manual;
      }
      if (Object.keys(links).length) next.links = links;
      else delete next.links;
      if (operation.performer !== undefined) {
        const performer = operation.performer;
        if (performer === null || !/^(role|org):/.test(performer))
          return {
            field: "operation.performer",
            reason:
              "A step of a generated diagram stays in a lane: name a role, or this department when nobody is known",
          };
        next.lane = laneFor(performer as RoleKey | OrgKey);
      }
      nodes = nodes.map((item, at) => (at === index ? (next as Node) : item));
      break;
    }
    case "removeStep": {
      const node = nodes.find((item) => item.kind === "task" && item.id === operation.step);
      if (node === undefined)
        return {
          field: "operation.step",
          reason: `${operation.step.slice(0, 100)} is no step of the generated diagram`,
        };
      const incoming = flows.filter((flow) => flow.target === node.id);
      const outgoing = flows.filter((flow) => flow.source === node.id);
      const tasks = nodes.filter((item) => item.kind === "task").length;
      const [into] = incoming;
      const [out] = outgoing;
      if (
        incoming.length !== 1 ||
        outgoing.length !== 1 ||
        into === undefined ||
        out === undefined ||
        tasks < 2
      )
        return {
          field: "operation.step",
          reason: `This step cannot be removed on its own. ${REDRAFT}`,
        };
      nodes = nodes.filter((item) => item !== node);
      flows = flows
        .filter((flow) => flow !== out)
        .map((flow) => (flow === into ? { ...flow, target: out.target } : flow));
      break;
    }
    default:
      return description;
  }
  // A lane without any node is not drawn: drop it, keeping at least one.
  const used = new Set(nodes.map((node) => node.lane));
  const kept = lanes.filter((lane) => used.has(lane.id));
  const changed: ProcessDescription = {
    ...description,
    name,
    lanes: kept.length ? kept : lanes.slice(0, 1),
    nodes,
    flows,
  };
  const parsed = ProcessDescriptionSchema.safeParse(changed);
  if (!parsed.success)
    return {
      field: "operation",
      reason: `The generated diagram would not be valid (${(parsed.error.issues[0]?.message ?? "invalid").slice(0, 200)}). ${REDRAFT}`,
    };
  return parsed.data;
}

/** Lane labels of a generated description that still show a role's old name. */
export function renameLaneLabels(
  description: ProcessDescription,
  role: RoleKey,
  before: string,
  after: string,
): ProcessDescription | undefined {
  if (!description.lanes.some((lane) => lane.performer === role && lane.name === before))
    return undefined;
  return {
    ...description,
    lanes: description.lanes.map((lane) =>
      lane.performer === role && lane.name === before ? { ...lane, name: after } : lane,
    ),
  };
}

const DRAWN = (process: ProcessKey) =>
  `${process} has a diagram drawn before the interview, which the interview does not redraw`;
/**
 * Why an operation would let a drawn diagram and the DSL disagree: a renamed, new or removed
 * step. Links and performers of its existing steps and lanes are DSL facts and stay allowed, and
 * so are the links of a drawn task that has no step yet (`unmapped`, C4V-PR-004): its `linkStep`
 * creates the step at the task, the drawing unchanged, as long as it names no step (#426).
 */
export function drawnDiagramRefusal(
  operation: InterviewOperation,
  model: CompanyModel,
  unmapped: (process: ProcessKey) => readonly string[] = () => [],
): DraftRefusal | undefined {
  const process = diagramTarget(operation);
  if (process === undefined || operation.op === "renameProcess") return undefined;
  const element = model.elements[process];
  if (element?.kind !== "process" || element.bpmnFile === undefined) return undefined;
  const note =
    "Keep the drawn steps and record the change with note_open_point (reason drawn_diagram) for the Expert who maintains the drawing";
  if (operation.op === "removeStep")
    return { field: "operation.step", reason: `${DRAWN(process)}: its steps stay. ${note}` };
  if (operation.op !== "linkStep") return undefined;
  const step = element.steps.find((item) => item.id === operation.step);
  if (
    step === undefined &&
    operation.name === undefined &&
    unmapped(process).includes(operation.step)
  )
    return undefined;
  if (step === undefined)
    return {
      field: "operation.step",
      reason:
        `${DRAWN(process)}: ${operation.step.slice(0, 100)} is none of its steps (${element.steps.map((item) => item.id).join(", ")})`.slice(
          0,
          400,
        ) + `. ${note}`,
    };
  if (operation.name !== undefined && operation.name !== step.name)
    return {
      field: "operation.name",
      reason: `${DRAWN(process)}: its step names are the drawn labels. ${note}`,
    };
  return undefined;
}

/** What still refers to a role as performer, or `undefined` when it can be removed. */
export function roleReferences(
  model: CompanyModel,
  role: RoleKey,
  department: OrgKey,
): DraftRefusal | undefined {
  const own: string[] = [];
  let foreign = 0;
  for (const element of allElements(model)) {
    if (element.kind !== "process") continue;
    const places = [
      ...element.lanes.filter((lane) => lane.performer === role).map((lane) => `lane ${lane.id}`),
      ...element.steps.filter((step) => step.performer === role).map((step) => `step ${step.id}`),
    ];
    if (element.department === department)
      own.push(...places.map((place) => `${element.key} ${place}`));
    else foreign += places.length;
  }
  if (own.length === 0 && foreign === 0) return undefined;
  const parts: string[] = [];
  // Other departments first: then nothing of the own list can push it out of the bounded reason.
  if (foreign)
    parts.push(
      `it performs ${foreign} steps or lanes in other departments' processes, which the interview cannot change: keep it (count 0 is allowed) and note its removal with note_open_point`,
    );
  if (own.length)
    parts.push(
      `here it performs ${own.slice(0, 3).join(", ")}${own.length > 3 ? ` and ${own.length - 3} more` : ""}: reassign them first (linkStep performer, setLanePerformer) in the same draft_operations call`,
    );
  return {
    field: "operation.element",
    reason: `${role} cannot be removed yet; ${parts.join("; ")}`.slice(0, 500),
  };
}
