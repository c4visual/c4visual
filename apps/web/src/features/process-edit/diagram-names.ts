/**
 * The names in the sentences under a diagram change, pure: the save dialog's
 * ÄNDERUNGEN AM DIAGRAMM (`diagramChanges` in save.ts) and the review's line under the diagram
 * (`processChanges` in proposals/process-changes.ts) carry the changed sequence flows
 * (`changedFlows`) and name each by its ends ("Auftrag prüfen → Auftrag bestätigen", "(neu)" for a
 * drawn flow, "(entfernt)" for a deleted one), and so the changed message flows between pools
 * (`changedMessageFlows`: an end can be a pool); the review also names each other element (an
 * event, a gateway, a new lane) with its change. A sentence names at most `NAMED_LIMIT` items, then
 * "und n weitere" (`namedList`). Type names are the modeler's (`bpmn.modeler.element.*`,
 * `typeName`). Each name passes through a `NameWriter`: as is, or in Expert mode a marker that
 * `diagram-sentence.tsx` renders as the name with its BPMN id.
 */
import type { BpmnDiff, BpmnDocument, BpmnFlowNode } from "@c4visual/bpmn";
import type { Translate } from "../views/names";

/** The most names one sentence lists; the rest are "und n weitere" (docs/design/README.md). */
export const NAMED_LIMIT = 5;

/**
 * One end of a sequence or message flow: its flow node (name, BPMN type), for a message flow also
 * a pool (`pool`, its name); only the id without either.
 */
export interface FlowEnd {
  readonly id: string;
  readonly name?: string;
  /** The BPMN type (`bpmn:EndEvent`); absent when neither side has a flow node of the id. */
  readonly type?: string;
  readonly task: boolean;
  /** A message flow's end on a pool's border (a participant), also a black-box pool. */
  readonly pool?: true;
}

/**
 * A sequence flow or a message flow drawn, deleted or reconnected to another
 * source or target.
 */
export interface ChangedFlow {
  readonly id: string;
  readonly change: "added" | "removed" | "reconnected";
  /** The ends on the "to" side; for a deleted flow on the "from" side. */
  readonly source: FlowEnd;
  readonly target: FlowEnd;
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The flows `diffBpmn` reports drawn, deleted or reconnected, sorted by id; a flow only re-routed
 * (its waypoints) is none. Ends come from the side the flow is on, else from the other side.
 */
export function changedFlows(
  diff: BpmnDiff,
  before: BpmnDocument,
  after: BpmnDocument,
): ChangedFlow[] {
  const beforeNodes = new Map(before.flowNodes.map((node) => [node.id, node]));
  const afterNodes = new Map(after.flowNodes.map((node) => [node.id, node]));
  const end = (id: string, side: "before" | "after"): FlowEnd => {
    const [first, second] =
      side === "after" ? [afterNodes, beforeNodes] : [beforeNodes, afterNodes];
    const node: BpmnFlowNode | undefined = first.get(id) ?? second.get(id);
    if (node === undefined) return { id, task: false };
    return {
      id,
      ...(node.name === undefined ? {} : { name: node.name }),
      type: node.type,
      task: node.task,
    };
  };
  return withEnds(diff.sequenceFlows, end);
}

/**
 * The message flows `diffBpmn` reports drawn, deleted or reconnected, sorted by id. They
 * are reachability edges (spec §13), so such a change is never "only the layout". An end is a flow
 * node or a pool (a participant), from the side the flow is on, else from the other side.
 */
export function changedMessageFlows(
  diff: BpmnDiff,
  before: BpmnDocument,
  after: BpmnDocument,
): ChangedFlow[] {
  const sides = {
    before: {
      nodes: new Map(before.flowNodes.map((node) => [node.id, node])),
      pools: new Map(before.participants.map((pool) => [pool.id, pool])),
    },
    after: {
      nodes: new Map(after.flowNodes.map((node) => [node.id, node])),
      pools: new Map(after.participants.map((pool) => [pool.id, pool])),
    },
  };
  const end = (id: string, side: "before" | "after"): FlowEnd => {
    const [first, second] =
      side === "after" ? [sides.after, sides.before] : [sides.before, sides.after];
    for (const { nodes, pools } of [first, second]) {
      const node = nodes.get(id);
      if (node !== undefined) {
        return {
          id,
          ...(node.name === undefined ? {} : { name: node.name }),
          type: node.type,
          task: node.task,
        };
      }
      const pool = pools.get(id);
      if (pool !== undefined) {
        return {
          id,
          ...(pool.name === undefined ? {} : { name: pool.name }),
          task: false,
          pool: true,
        };
      }
    }
    return { id, task: false };
  };
  return withEnds(diff.messageFlows, end);
}

/** The flows of one diff part with their ends, sorted by id. */
function withEnds(
  part: BpmnDiff["sequenceFlows"] | BpmnDiff["messageFlows"],
  end: (id: string, side: "before" | "after") => FlowEnd,
): ChangedFlow[] {
  const flows: ChangedFlow[] = [
    ...part.added.map(
      (flow): ChangedFlow => ({
        id: flow.id,
        change: "added",
        source: end(flow.source, "after"),
        target: end(flow.target, "after"),
      }),
    ),
    ...part.removed.map(
      (flow): ChangedFlow => ({
        id: flow.id,
        change: "removed",
        source: end(flow.source, "before"),
        target: end(flow.target, "before"),
      }),
    ),
    ...part.reconnected.map(
      (flow): ChangedFlow => ({
        id: flow.id,
        change: "reconnected",
        source: end(flow.after.source, "after"),
        target: end(flow.after.target, "after"),
      }),
    ),
  ];
  return flows.sort((a, b) => compareIds(a.id, b.id));
}

/** The modeler's label key (`bpmn.modeler.element.<key>`) per BPMN type. */
const TYPE_KEYS: Readonly<Record<string, string>> = {
  "bpmn:AdHocSubProcess": "adHocSubProcess",
  "bpmn:BoundaryEvent": "boundaryEvent",
  "bpmn:BusinessRuleTask": "businessRuleTask",
  "bpmn:CallActivity": "callActivity",
  "bpmn:ComplexGateway": "complexGateway",
  "bpmn:EndEvent": "endEvent",
  "bpmn:EventBasedGateway": "eventBasedGateway",
  "bpmn:ExclusiveGateway": "exclusiveGateway",
  "bpmn:InclusiveGateway": "inclusiveGateway",
  "bpmn:IntermediateThrowEvent": "intermediateThrowEvent",
  "bpmn:ManualTask": "manualTask",
  "bpmn:ParallelGateway": "parallelGateway",
  "bpmn:ReceiveTask": "receiveTask",
  "bpmn:ScriptTask": "scriptTask",
  "bpmn:SendTask": "sendTask",
  "bpmn:ServiceTask": "serviceTask",
  "bpmn:StartEvent": "startEvent",
  "bpmn:SubProcess": "subProcess",
  "bpmn:Task": "task",
  "bpmn:Transaction": "transaction",
  "bpmn:UserTask": "userTask",
};

/**
 * A BPMN type in words, as the modeler's palette and replace menu name it ("Endereignis",
 * "Exklusives Gateway"); a type the modeler has no label for (an intermediate catch event) gets
 * its kind ("Ereignis", "Gateway", "Aufgabe").
 */
export function typeName(t: Translate, type: string): string {
  const key = TYPE_KEYS[type];
  if (key !== undefined) return t(`bpmn.modeler.element.${key}`);
  if (type.endsWith("Event")) return t("bpmn.kind.event");
  if (type.endsWith("Gateway")) return t("bpmn.kind.gateway");
  if (type.endsWith("SubProcess")) return t("bpmn.kind.subProcess");
  return t("bpmn.kind.task");
}

/**
 * A flow node's name; unnamed, a task is "Aufgabe ohne Namen", anything else its type. A pool (a
 * message flow's end) has its name, unnamed "Unbenannter Pool".
 */
export function nodeName(
  t: Translate,
  node: {
    readonly id: string;
    readonly name?: string;
    readonly type?: string;
    readonly task: boolean;
    readonly pool?: true;
  },
): string {
  if (node.name !== undefined) return node.name;
  if (node.pool === true) return t("bpmn.unnamedKind.pool");
  if (node.type === undefined) return node.id;
  return node.task ? t("processEdit.link.unnamed") : typeName(t, node.type);
}

/** An unnamed lane or pool, by its kind: "Unbenannte Lane", "Unbenannter Pool". */
export function unnamedLane(t: Translate, pool: boolean): string {
  return t(pool ? "bpmn.unnamedKind.pool" : "bpmn.unnamedKind.lane");
}

/** "Lane Versand (neu)": a name with its changes in parentheses. */
export function itemText(t: Translate, name: string, changes: readonly string[]): string {
  return changes.length === 0
    ? name
    : t("processEdit.saveDialog.diagramItem", { name, changes: changes.join(", ") });
}

/**
 * How a sentence writes an element's name (`text`) with its BPMN `id`: as is (`plainName`, Key-User
 * and Management mode), or in Expert mode as a marker for the name with its id (`idMarks` in
 * diagram-sentence.tsx).
 */
export type NameWriter = (id: string, text: string) => string;

/** The name as is: no BPMN id. */
export const plainName: NameWriter = (_id, text) => text;

/** "Start → Auftrag anlegen", "(neu)" when drawn, "(entfernt)" when deleted. */
export function flowText(t: Translate, flow: ChangedFlow, write: NameWriter = plainName): string {
  const text = t("processEdit.saveDialog.diagramFlow", {
    source: write(flow.source.id, nodeName(t, flow.source)),
    target: write(flow.target.id, nodeName(t, flow.target)),
  });
  switch (flow.change) {
    case "added":
      return itemText(t, text, [t("bpmn.change.added")]);
    case "removed":
      return itemText(t, text, [t("processEdit.saveDialog.diagramItemRemoved")]);
    case "reconnected":
      return text;
  }
}

/** The names joined by ", ", at most `NAMED_LIMIT` of them, then "und n weitere". */
export function namedList(t: Translate, names: readonly string[]): string {
  if (names.length <= NAMED_LIMIT) return names.join(", ");
  return t("processEdit.saveDialog.diagramMore", {
    names: names.slice(0, NAMED_LIMIT).join(", "),
    count: names.length - NAMED_LIMIT,
  });
}

/** "Die Verbindungen im Ablauf haben sich geändert (2): A → B, C → D (neu)". */
export function flowsSentence(
  t: Translate,
  flows: readonly ChangedFlow[],
  write: NameWriter = plainName,
): string {
  return t("processEdit.saveDialog.diagramFlows", {
    count: flows.length,
    flows: namedList(
      t,
      flows.map((flow) => flowText(t, flow, write)),
    ),
  });
}

/**
 * "Die Nachrichtenflüsse zwischen den Pools haben sich geändert (1): Bestellen → Lager (neu)":
 * the flow sentence's wording and names for the message flows.
 */
export function messageFlowsSentence(
  t: Translate,
  flows: readonly ChangedFlow[],
  write: NameWriter = plainName,
): string {
  return t("processEdit.saveDialog.diagramMessageFlows", {
    count: flows.length,
    flows: namedList(
      t,
      flows.map((flow) => flowText(t, flow, write)),
    ),
  });
}
