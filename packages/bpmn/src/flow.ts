import type { StepFlow } from "@c4visual/model";
import { compareIds } from "./compare";
import { linkEdges } from "./link-events";
import type { BpmnDocument, BpmnFlowNode } from "./types";

/**
 * The flow graph of a BPMN document (all pools), for the reachability of spec §13 (ADR-0030): what
 * the handovers, C4V-PR-003 and C4V-PR-005 follow. The engine passes it on in the process's
 * `StepSequence.flow`; `flowReaches` in `@c4visual/model` answers "does `W` reach `S`" over it.
 *
 * - **`successors`**, the edges: the sequence flows (loop flows included), an activity to its
 *   boundary events, a throwing link event to the catching link events of the same name in its
 *   process or sub-process (`linkEdges`), an expanded sub-process to the nodes directly
 *   inside it that nothing leads to (its start events and other nodes without an incoming flow;
 *   every node directly inside when there are none), every node inside it (at any depth) to its boundary events, the nodes where it completes
 *   (those directly inside that lead on by no flow, a sub-process inside through where that one
 *   completes) to its flow targets, and not the sub-process itself to them (so no edge
 *   passes a write inside it), and every node of the process or sub-process an event sub-process sits in
 *   (at any depth, the event sub-process's own contents excepted) to the event sub-process, and the
 *   message flows between pools. A message flow's end on a pool's border (a participant
 *   showing a process) stands for every node of that process, and a source on an expanded
 *   sub-process's border for the sub-process and every node inside it, because the drawing does not
 *   say which of them sends or receives. A black-box pool has no nodes, so its message flows add no
 *   edge and nothing passes through it; a message flow inside one process (not valid BPMN) adds
 *   none either. Edges to unknown ids and from a node to itself are left out.
 * - **Connectors.** Where a set of nodes stands for its members (every node of a pool or inside a
 *   sub-process, where a sub-process completes, the event sub-processes of one process or
 *   sub-process) and both the set and what it leads to have more than one member, the edges pass
 *   through a connector instead of being written out pairwise, so the graph grows with the file,
 *   not with the product of two node sets or with the nesting depth. The one exception, still
 *   open (#148): link events, whose throws each lead to every catch of their name (`linkEdges`),
 *   so several catches of one name (not valid BPMN) add throws × catches edges. A connector is a
 *   `successors` key that is no flow node (not in `pools`); its id starts with `#` (repeated until
 *   no flow-node id starts with it), then its kind and the id of its pool's process or
 *   sub-process. It never writes or reads, so every path and every reaching definition is the
 *   same as with the edges written out pairwise.
 * - **`pools`**: the BPMN process of every flow node.
 * - **`unreached`**: the nodes that no start event at the top level of their process reaches along
 *   these edges without the message flows (fragments, every node of a drawing without flows). A
 *   message flow only adds paths: it never takes a node out of `unreached`.
 *
 * Deterministic and independent of the layout: no DI input, every list and record in id order.
 * No recursion: no nesting depth reaches the call stack.
 */
export function flowGraph(document: BpmnDocument): StepFlow {
  const byId = new Map<string, BpmnFlowNode>();
  for (const node of document.flowNodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const nodes = [...byId.values()].sort((a, b) => compareIds(a.id, b.id));
  // Connectors are keyed apart from every flow node: no flow-node id starts with `mark`.
  let mark = "#";
  while (nodes.some((node) => node.id.startsWith(mark))) mark += "#";
  const connector = (kind: string, id: string) => `${mark}${kind}:${id}`;

  const edges = new Map<string, Set<string>>();
  const link = (source: string, target: string) => {
    if (source === target) return;
    const targets = edges.get(source);
    if (targets === undefined) edges.set(source, new Set([target]));
    else targets.add(target);
  };
  const addEdge = (source: string, target: string) => {
    if (byId.has(source) && byId.has(target)) link(source, target);
  };

  // Sequence flows, boundary events and link events: where a node leads by itself.
  for (const flow of document.sequenceFlows) addEdge(flow.source, flow.target);
  for (const node of nodes) {
    if (node.attachedTo !== undefined) addEdge(node.attachedTo, node.id);
  }
  for (const [source, target] of linkEdges(nodes)) addEdge(source, target);
  // Which nodes something leads into, and which lead on by a flow (not to a boundary event).
  const entered = new Set<string>();
  const leadsOn = new Set<string>();
  for (const [source, targets] of edges) {
    for (const target of targets) {
      entered.add(target);
      if (byId.get(target)?.attachedTo !== source) leadsOn.add(source);
    }
  }

  // Sub-processes: in to the nodes directly inside that nothing inside leads to, out to
  // its boundary events from every node inside at any depth, and out to its flow targets from
  // where it completes, so no edge passes a write inside it.
  const children = new Map<string, BpmnFlowNode[]>();
  for (const node of nodes) {
    if (node.subProcess === undefined || !byId.has(node.subProcess)) continue;
    const list = children.get(node.subProcess);
    if (list === undefined) children.set(node.subProcess, [node]);
    else list.push(node);
  }
  const descendants = (container: string): string[] => {
    const found: string[] = [];
    const seen = new Set<string>([container]);
    const queue = [container];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const child of children.get(id) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        found.push(child.id);
        queue.push(child.id);
      }
    }
    return found;
  };
  /** Whether `id` is inside `container` at any depth: up its enclosing sub-processes. */
  const isInside = (id: string, container: string): boolean => {
    const seen = new Set<string>();
    for (let at = byId.get(id)?.subProcess; at !== undefined && !seen.has(at); ) {
      if (at === container) return true;
      seen.add(at);
      at = byId.get(at)?.subProcess;
    }
    return false;
  };
  const boundaryOf = new Map<string, readonly string[]>();
  const onwardOf = new Map<string, readonly string[]>();
  for (const container of children.keys()) {
    const targets = [...(edges.get(container) ?? [])].filter(
      (target) => !isInside(target, container),
    );
    const boundary = targets.filter((target) => byId.get(target)?.attachedTo === container);
    const onward = targets.filter((target) => byId.get(target)?.attachedTo !== container);
    if (boundary.length > 0) boundaryOf.set(container, boundary);
    if (onward.length > 0) onwardOf.set(container, onward);
  }
  for (const [container, own] of children) {
    const entries = own.filter((child) => !entered.has(child.id));
    for (const child of entries.length > 0 ? entries : own) addEdge(container, child.id);
    // The sub-process leads on only once it completes: from its last nodes, not from itself.
    for (const target of onwardOf.get(container) ?? []) edges.get(container)?.delete(target);
  }

  // Where a sub-process completes (`done:`): its direct children that lead on by no flow, a child
  // sub-process through its own `done:`; every node inside (`all:`) when none of them does (a cycle).
  const lastOf = (container: string) =>
    (children.get(container) ?? []).filter((child) => !leadsOn.has(child.id));
  const done = new Set<string>(onwardOf.keys());
  const needsAll = new Set<string>();
  const doneQueue = [...done];
  for (let container = doneQueue.pop(); container !== undefined; container = doneQueue.pop()) {
    const last = lastOf(container);
    if (last.length === 0) needsAll.add(container);
    for (const child of last) {
      if (children.has(child.id) && !done.has(child.id)) {
        done.add(child.id);
        doneQueue.push(child.id);
      }
    }
  }

  // Event sub-processes, by the sub-process or (at its top) the process they sit in.
  const eventsInSub = new Map<string, BpmnFlowNode[]>();
  const eventsInProcess = new Map<string, BpmnFlowNode[]>();
  for (const event of nodes) {
    if (event.triggeredByEvent !== true) continue;
    const sub = event.subProcess !== undefined && byId.has(event.subProcess);
    const into = sub ? eventsInSub : eventsInProcess;
    const key = sub ? (event.subProcess as string) : event.process;
    const list = into.get(key);
    if (list === undefined) into.set(key, [event]);
    else list.push(event);
  }

  // Message flows between pools: the pool of each end, and a sub-process's border as a source.
  const processNodes = new Map<string, string[]>();
  for (const node of nodes) {
    const list = processNodes.get(node.process);
    if (list === undefined) processNodes.set(node.process, [node.id]);
    else list.push(node.id);
  }
  const poolProcess = new Map<string, string>();
  for (const participant of document.participants) {
    if (participant.process === undefined || byId.has(participant.id)) continue;
    if (!poolProcess.has(participant.id) && processNodes.has(participant.process)) {
      poolProcess.set(participant.id, participant.process);
    }
  }
  const processOf = (id: string) => poolProcess.get(id) ?? byId.get(id)?.process;
  const messageFlows = document.messageFlows.filter((flow) => {
    const from = processOf(flow.source);
    const to = processOf(flow.target);
    return from !== undefined && to !== undefined && from !== to;
  });

  // Every node inside a sub-process (`all:`): its direct children and the `all:` of each child
  // sub-process, for the sub-processes whose inside stands for its nodes somewhere.
  for (const container of boundaryOf.keys()) needsAll.add(container);
  for (const [container, events] of eventsInSub) {
    for (const child of children.get(container) ?? []) {
      if (children.has(child.id) && (events.length > 1 || child.triggeredByEvent !== true)) {
        needsAll.add(child.id);
      }
    }
  }
  for (const flow of messageFlows) if (children.has(flow.source)) needsAll.add(flow.source);
  for (const queue = [...needsAll]; queue.length > 0; ) {
    for (const child of children.get(queue.pop() as string) ?? []) {
      if (children.has(child.id) && !needsAll.has(child.id)) {
        needsAll.add(child.id);
        queue.push(child.id);
      }
    }
  }
  const all = (container: string) => connector("all", container);
  for (const container of needsAll) {
    for (const child of children.get(container) ?? []) {
      link(child.id, all(container));
      if (needsAll.has(child.id)) link(all(child.id), all(container));
    }
  }
  /** A node, and every node inside it when it is a sub-process. */
  const withInside = (id: string): readonly string[] => (needsAll.has(id) ? [id, all(id)] : [id]);

  for (const [container, boundary] of boundaryOf) {
    for (const target of boundary) link(all(container), target);
  }
  for (const container of done) {
    const last = lastOf(container);
    if (last.length === 0) link(all(container), connector("done", container));
    for (const child of last) {
      const from = done.has(child.id) ? connector("done", child.id) : child.id;
      link(from, connector("done", container));
    }
    for (const target of onwardOf.get(container) ?? []) {
      link(connector("done", container), target);
    }
  }

  // Event sub-processes: reached by every node around them, their own contents excepted. With
  // several in one place, a node of event sub-process i (it or its contents) leads to all others:
  // `upTo:` i leads to the event sub-processes 0..i, `downFrom:` i to i..last, so each node needs
  // two edges instead of one per event sub-process.
  const leadToEvents = (events: readonly BpmnFlowNode[], around: Iterable<Around>) => {
    const last = events.length - 1;
    const chain = (kind: string, i: number, step: 1 | -1): string => {
      const hub = (j: number) => connector(kind, (events[j] as BpmnFlowNode).id);
      for (let j = i; j >= 0 && j <= last && !edges.has(hub(j)); j += step) {
        link(hub(j), (events[j] as BpmnFlowNode).id);
        if (j + step >= 0 && j + step <= last) link(hub(j), hub(j + step));
      }
      return hub(i);
    };
    for (const { sources, group } of around) {
      const targets =
        group === undefined
          ? [last === 0 ? (events[0] as BpmnFlowNode).id : chain("upTo", last, -1)]
          : [
              ...(group > 0 ? [chain("upTo", group - 1, -1)] : []),
              ...(group < last ? [chain("downFrom", group + 1, 1)] : []),
            ];
      for (const source of sources) for (const target of targets) link(source, target);
    }
  };
  // In a sub-process: its direct children, each with what is inside it.
  for (const [container, events] of eventsInSub) {
    const group = new Map(events.map((event, i) => [event.id, i]));
    leadToEvents(
      events,
      (children.get(container) ?? []).map((child) => ({
        sources: withInside(child.id),
        group: group.get(child.id),
      })),
    );
  }
  // At the top of a process: every node of the process, the contents of each event sub-process
  // in its group.
  for (const [process, events] of eventsInProcess) {
    const group = new Map<string, number>();
    events.forEach((event, i) => {
      group.set(event.id, i);
      for (const id of descendants(event.id)) group.set(id, i);
    });
    leadToEvents(
      events,
      (processNodes.get(process) ?? []).map((id) => ({ sources: [id], group: group.get(id) })),
    );
  }

  // Reached from the start events at the top level of each process.
  const reached = new Set<string>();
  const queue = nodes
    .filter((node) => node.type === "bpmn:StartEvent" && node.subProcess === undefined)
    .map((node) => node.id);
  for (const id of queue) reached.add(id);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const target of edges.get(id) ?? []) {
      if (!reached.has(target)) {
        reached.add(target);
        queue.push(target);
      }
    }
  }

  // Message flows, after `reached`: they add paths, never take a node out of `unreached`. A
  // pool's border is one connector each way (`out:`, `in:` and the process).
  const pools = new Set<string>();
  const pool = (kind: "out" | "in", process: string): string => {
    const hub = connector(kind, process);
    if (!pools.has(hub)) {
      pools.add(hub);
      for (const node of processNodes.get(process) ?? []) {
        if (kind === "out") link(node, hub);
        else link(hub, node);
      }
    }
    return hub;
  };
  for (const flow of messageFlows) {
    const fromPool = poolProcess.get(flow.source);
    const toPool = poolProcess.get(flow.target);
    const sources = fromPool !== undefined ? [pool("out", fromPool)] : withInside(flow.source);
    const target = toPool !== undefined ? pool("in", toPool) : flow.target;
    for (const source of sources) link(source, target);
  }

  inlineConnectors(edges, (id) => !byId.has(id));
  return {
    successors: Object.fromEntries(
      [...edges]
        .filter(([, targets]) => targets.size > 0)
        .sort(([a], [b]) => compareIds(a, b))
        .map(([source, targets]) => [source, [...targets].sort(compareIds)]),
    ),
    pools: Object.fromEntries(nodes.map((node) => [node.id, node.process])),
    unreached: nodes.filter((node) => !reached.has(node.id)).map((node) => node.id),
  };
}

/** A node around event sub-processes: what stands for it, and which of them it is part of. */
interface Around {
  readonly sources: readonly string[];
  /** The index of the event sub-process the node is or is inside of; absent for any other. */
  readonly group: number | undefined;
}

/**
 * Replaces every connector with one edge in or one edge out (or none) by the edges through it,
 * which are then no more than before, so only connectors that save edges stay. A connector that
 * nothing leads to or that leads nowhere goes with its edges. In connector id order, then as the
 * neighbours change: the same edges give the same result.
 */
function inlineConnectors(
  edges: Map<string, Set<string>>,
  isConnector: (id: string) => boolean,
): void {
  const predecessors = new Map<string, Set<string>>();
  for (const [source, targets] of edges) {
    for (const target of targets) {
      if (!isConnector(target)) continue;
      const list = predecessors.get(target);
      if (list === undefined) predecessors.set(target, new Set([source]));
      else list.add(source);
    }
  }
  const connectors = [...new Set([...edges.keys(), ...predecessors.keys()])]
    .filter(isConnector)
    .sort(compareIds);
  const queued = new Set(connectors);
  for (let i = 0; i < connectors.length; i++) {
    const hub = connectors[i] as string;
    queued.delete(hub);
    const into = predecessors.get(hub) ?? new Set<string>();
    const out = edges.get(hub) ?? new Set<string>();
    if (into.size > 1 && out.size > 1) continue;
    edges.delete(hub);
    predecessors.delete(hub);
    const touched = new Set<string>();
    for (const source of into) {
      const targets = edges.get(source);
      if (targets === undefined) continue;
      targets.delete(hub);
      for (const target of out) {
        if (target === source) continue;
        targets.add(target);
        if (isConnector(target)) predecessors.get(target)?.add(source);
      }
      if (isConnector(source)) touched.add(source);
    }
    for (const target of out) {
      if (!isConnector(target)) continue;
      predecessors.get(target)?.delete(hub);
      touched.add(target);
    }
    for (const id of [...touched].sort(compareIds)) {
      if (queued.has(id) || !edges.has(id)) continue;
      queued.add(id);
      connectors.push(id);
    }
  }
}
