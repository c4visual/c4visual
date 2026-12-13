import { compareIds } from "./compare";
import type {
  BpmnDocument,
  BpmnFlowNode,
  BpmnLane,
  BpmnMessageFlow,
  BpmnSequenceFlow,
} from "./types";

/** A flow node or lane whose name changed. A side without a name has no `before` or `after`. */
export interface BpmnRename {
  readonly id: string;
  readonly before?: string;
  readonly after?: string;
}

/** A flow node of another BPMN type (`bpmn:Task` → `bpmn:UserTask`, via the replace menu). */
export interface BpmnRetype {
  readonly id: string;
  readonly before: string;
  readonly after: string;
}

/** A flow node in another innermost lane. A side outside every lane has no `before` or `after`. */
export interface BpmnLaneMove {
  readonly id: string;
  readonly before?: string;
  readonly after?: string;
}

/** The two ends of a sequence flow (flow node ids) or a message flow (also participant ids). */
export interface BpmnFlowEnds {
  readonly source: string;
  readonly target: string;
}

/**
 * A sequence or message flow that kept its id but connects other ends (bpmn-js keeps the id when
 * an end is dragged).
 */
export interface BpmnReconnect {
  readonly id: string;
  readonly before: BpmnFlowEnds;
  readonly after: BpmnFlowEnds;
}

export interface BpmnFlowNodeDiff {
  /** Ids only in `after`, as in `after`. */
  readonly added: readonly BpmnFlowNode[];
  /** Ids only in `before`, as in `before`. */
  readonly removed: readonly BpmnFlowNode[];
  readonly renamed: readonly BpmnRename[];
  readonly retyped: readonly BpmnRetype[];
  /** Moved between lanes, also into or out of every lane. */
  readonly moved: readonly BpmnLaneMove[];
}

export interface BpmnLaneDiff {
  readonly added: readonly BpmnLane[];
  readonly removed: readonly BpmnLane[];
  readonly renamed: readonly BpmnRename[];
}

export interface BpmnSequenceFlowDiff {
  readonly added: readonly BpmnSequenceFlow[];
  readonly removed: readonly BpmnSequenceFlow[];
  readonly reconnected: readonly BpmnReconnect[];
}

/**
 * Message flows between pools. They are reachability edges (spec §13, ADR-0030), so one
 * drawn, deleted or reconnected can change handovers and findings: never "only the layout".
 */
export interface BpmnMessageFlowDiff {
  readonly added: readonly BpmnMessageFlow[];
  readonly removed: readonly BpmnMessageFlow[];
  readonly reconnected: readonly BpmnReconnect[];
}

/**
 * The structural diff of two BPMN documents. Every list is sorted by id; equal documents give only
 * empty lists.
 */
export interface BpmnDiff {
  readonly flowNodes: BpmnFlowNodeDiff;
  readonly lanes: BpmnLaneDiff;
  readonly sequenceFlows: BpmnSequenceFlowDiff;
  readonly messageFlows: BpmnMessageFlowDiff;
}

/**
 * What a diagram change did to its flow nodes, lanes, sequence flows and message flows, matched by
 * BPMN id: an id change is a removal plus an addition. Pure and deterministic; every list is sorted
 * by id in code-unit order. Shapes moved on the canvas (DI), pools, sub-process nesting, boundary
 * attachments and flow names are not compared.
 */
export function diffBpmn(before: BpmnDocument, after: BpmnDocument): BpmnDiff {
  const nodes = match(before.flowNodes, after.flowNodes);
  const lanes = match(before.lanes, after.lanes);
  const flows = match(before.sequenceFlows, after.sequenceFlows);
  const messages = match(before.messageFlows, after.messageFlows);
  return {
    flowNodes: {
      added: nodes.added,
      removed: nodes.removed,
      renamed: renames(nodes.kept),
      retyped: nodes.kept
        .filter(([old, next]) => old.type !== next.type)
        .map(([old, next]) => ({ id: next.id, before: old.type, after: next.type })),
      moved: nodes.kept
        .filter(([old, next]) => old.lane !== next.lane)
        .map(([old, next]) => ({
          id: next.id,
          ...(old.lane === undefined ? {} : { before: old.lane }),
          ...(next.lane === undefined ? {} : { after: next.lane }),
        })),
    },
    lanes: { added: lanes.added, removed: lanes.removed, renamed: renames(lanes.kept) },
    sequenceFlows: {
      added: flows.added,
      removed: flows.removed,
      reconnected: reconnects(flows.kept),
    },
    messageFlows: {
      added: messages.added,
      removed: messages.removed,
      reconnected: reconnects(messages.kept),
    },
  };
}

function reconnects<T extends { readonly id: string } & BpmnFlowEnds>(
  kept: readonly (readonly [T, T])[],
): BpmnReconnect[] {
  return kept
    .filter(([old, next]) => old.source !== next.source || old.target !== next.target)
    .map(([old, next]) => ({
      id: next.id,
      before: { source: old.source, target: old.target },
      after: { source: next.source, target: next.target },
    }));
}

interface Matched<T> {
  readonly added: T[];
  readonly removed: T[];
  /** Ids on both sides, as `[before, after]`. */
  readonly kept: (readonly [T, T])[];
}

/** Pairs items by id; each list sorted by id (the documents are already, but this does not rely on it). */
function match<T extends { readonly id: string }>(
  before: readonly T[],
  after: readonly T[],
): Matched<T> {
  const old = byId(before);
  const next = byId(after);
  const added: T[] = [];
  const kept: (readonly [T, T])[] = [];
  for (const [id, item] of next) {
    const previous = old.get(id);
    if (previous === undefined) added.push(item);
    else kept.push([previous, item]);
  }
  const removed = [...old].filter(([id]) => !next.has(id)).map(([, item]) => item);
  return { added, removed, kept };
}

function byId<T extends { readonly id: string }>(items: readonly T[]): Map<string, T> {
  return new Map([...items].sort((a, b) => compareIds(a.id, b.id)).map((item) => [item.id, item]));
}

function renames<T extends { readonly id: string; readonly name?: string }>(
  kept: readonly (readonly [T, T])[],
): BpmnRename[] {
  return kept
    .filter(([old, next]) => old.name !== next.name)
    .map(([old, next]) => ({
      id: next.id,
      ...(old.name === undefined ? {} : { before: old.name }),
      ...(next.name === undefined ? {} : { after: next.name }),
    }));
}

/** `value` as JSON with every `bounds` (diagram interchange) left out and object keys sorted. */
function semanticText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(semanticText).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([key, entry]) => key !== "bounds" && entry !== undefined)
      .sort(([a], [b]) => compareIds(a, b));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${semanticText(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Whether two documents mean the same process: equal in everything but the diagram interchange
 * (shapes moved, edges re-routed). The one test of "only the layout changed" for the process
 * editor's save and the proposal review (#436): conservative, so any change of what the file
 * says (a link event's link, a flow's label, a boundary event's activity, a pool) is no layout.
 */
export function bpmnSemanticsEqual(before: BpmnDocument, after: BpmnDocument): boolean {
  return semanticText(before) === semanticText(after);
}

/** The fields of a kept element that `diffBpmn` reports, so `bpmnUnlistedChanges` skips them. */
const LISTED = {
  flowNode: new Set(["id", "name", "type", "category", "task", "lane", "bounds"]),
  sequenceFlow: new Set(["id", "source", "target", "bounds"]),
  messageFlow: new Set(["id", "source", "target", "bounds"]),
  lane: new Set(["id", "name", "flowNodes", "bounds"]),
} as const;

function unlistedIn<T extends { readonly id: string }>(
  before: readonly T[],
  after: readonly T[],
  listed: ReadonlySet<string>,
): boolean {
  const old = new Map(before.map((item) => [item.id, item]));
  const rest = (item: T) =>
    semanticText(Object.fromEntries(Object.entries(item).filter(([key]) => !listed.has(key))));
  return after.some((item) => {
    const previous = old.get(item.id);
    return previous !== undefined && rest(previous) !== rest(item);
  });
}

/**
 * Whether an element both documents have changed in something `diffBpmn` does not list: a link
 * event's link (its name or end), a sequence or message flow's label, a boundary event's activity,
 * an event sub-process, the process or sub-process a node or flow belongs to, a lane's nesting
 * (#436). Screens that list `diffBpmn`'s changes say so in one neutral sentence.
 */
export function bpmnUnlistedChanges(before: BpmnDocument, after: BpmnDocument): boolean {
  return (
    unlistedIn(before.flowNodes, after.flowNodes, LISTED.flowNode) ||
    unlistedIn(before.sequenceFlows, after.sequenceFlows, LISTED.sequenceFlow) ||
    unlistedIn(before.messageFlows, after.messageFlows, LISTED.messageFlow) ||
    unlistedIn(before.lanes, after.lanes, LISTED.lane)
  );
}
