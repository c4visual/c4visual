import {
  type CompanyModel,
  isProcessDescriptionId,
  type OrgKey,
  type PerformerKey,
  type ProcessDescription,
  type ProcessDescriptionFlow,
  type ProcessDescriptionLane,
  type ProcessDescriptionTask,
  type ProcessKey,
  type RoleKey,
} from "@c4visual/model";
import type { ProcessDraftIssue } from "./process-draft";

/** Rendering of the DSL's existing linear semantics, not inferred decisions, actors or integrations. */
export function descriptionOfDslProcess(
  model: CompanyModel,
  key: ProcessKey,
  department: OrgKey,
):
  | {
      readonly ok: true;
      readonly description: ProcessDescription;
      /**
       * The steps that name the process that describes them (`calls`, ADR-0048), to draw as call
       * activities. Beside the description, which the interview shares: it never sets a call.
       */
      readonly callActivities: ReadonlySet<string>;
    }
  | { readonly ok: false; readonly issues: readonly ProcessDraftIssue[] } {
  const process = model.elements[key];
  if (process?.kind !== "process") return refuse("not_found", key);
  if (process.department !== department) return refuse("department_mismatch", key);
  if (process.bpmnFile !== undefined) return refuse("already_has_bpmn", key);
  if (
    process.steps.length === 0 ||
    process.steps.some((step) => step.name === undefined || step.name.trim() === "")
  )
    return refuse("missing_name", key);
  // Never rename an authored id to satisfy the new-diagram subset.
  if (
    !isProcessDescriptionId(process.id) ||
    process.steps.some((step) => !isProcessDescriptionId(step.id)) ||
    process.lanes.some((lane) => !isProcessDescriptionId(lane.id))
  )
    return refuse("ambiguous_process", key);
  const ids = [
    process.id,
    ...process.steps.map(({ id }) => id),
    ...process.lanes.map(({ id }) => id),
  ];
  if (new Set(ids).size !== ids.length) return refuse("ambiguous_process", key);
  const taken = new Set(ids);
  const allocate = (prefix: string) => {
    const base = prefix.slice(0, 100);
    let id = base;
    for (let suffix = 2; taken.has(id); suffix++) {
      const tail = `_${suffix}`;
      id = `${base.slice(0, 100 - tail.length)}${tail}`;
    }
    taken.add(id);
    return id;
  };
  const lanes: ProcessDescriptionLane[] = [];
  const performerLanes = new Map<string, string>();
  const laneFor = (performer: PerformerKey, id?: string): string | undefined => {
    if (performerLanes.has(performer))
      return id === undefined ? performerLanes.get(performer) : undefined;
    const element = model.elements[performer];
    if (!element) return undefined;
    let performerKey: OrgKey | RoleKey;
    if (performer === department && element.kind === "department") performerKey = department;
    // Another department's existing role gets its own lane, read-only (ADR-0017, 2026-11-11).
    else if (element.kind === "role") performerKey = element.key;
    else return undefined;
    const laneId = id ?? allocate(`Lane_${element.id}`);
    lanes.push({ id: laneId, name: element.name, performer: performerKey });
    performerLanes.set(performer, laneId);
    return laneId;
  };
  for (const lane of process.lanes)
    if (laneFor(lane.performer, lane.id) === undefined)
      return refuse("unsupported_performer", lane.id);
  const taskLanes: string[] = [];
  for (const step of process.steps) {
    // Ownership is not performance: a DSL-only unassigned step is genuinely unknown.
    const performer = step.performer;
    if (performer === undefined) return refuse("unsupported_performer", step.id);
    const lane = performerLanes.get(performer) ?? laneFor(performer);
    if (lane === undefined) return refuse("unsupported_performer", step.id);
    taskLanes.push(lane);
  }
  const firstLane = taskLanes[0];
  const lastLane = taskLanes.at(-1);
  if (firstLane === undefined || lastLane === undefined) return refuse("missing_name", key);
  const start = allocate("Start");
  const end = allocate("End");
  const pool = allocate(`Pool_${process.id}`);
  const chain = [start, ...process.steps.map(({ id }) => id), end];
  const tasks: ProcessDescriptionTask[] = [];
  for (const [index, step] of process.steps.entries()) {
    const lane = taskLanes[index];
    if (lane === undefined || step.name === undefined) return refuse("missing_name", step.id);
    tasks.push({
      kind: "task",
      id: step.id,
      name: step.name,
      lane,
      links: {
        ...(step.system === undefined ? {} : { system: step.system }),
        reads: [...step.reads],
        writes: [...step.writes],
        via: [...step.via],
        manual: step.manual,
      },
    });
  }
  const flows: ProcessDescriptionFlow[] = [];
  for (const [index, source] of chain.entries()) {
    const target = chain[index + 1];
    if (target !== undefined) flows.push({ id: allocate(`Flow_${index + 1}`), source, target });
  }
  return {
    ok: true,
    description: {
      id: process.id,
      name: process.name,
      department,
      pool: { id: pool },
      lanes,
      nodes: [
        { kind: "noneStart", id: start, lane: firstLane },
        ...tasks,
        { kind: "noneEnd", id: end, lane: lastLane },
      ],
      flows,
      openPoints: [],
    },
    callActivities: new Set(
      process.steps.filter((step) => step.calls !== undefined).map(({ id }) => id),
    ),
  };
}
function refuse(reason: ProcessDraftIssue["reason"], path: string) {
  return { ok: false as const, issues: [{ reason, path }] };
}
