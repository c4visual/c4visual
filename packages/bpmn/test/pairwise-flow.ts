import type { BpmnDocument, BpmnFlowNode } from "@c4visual/bpmn";
import type { StepFlow } from "@c4visual/model";
import { linkGroups } from "../src/link-events";

const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The test oracle for `flowGraph`'s connectors: the flow graph with every "stands for every node"
 * edge written out pairwise, as `flowGraph` built it before it had connectors. `flowGraph`'s
 * successors, with the connectors passed through (`throughConnectors`), must equal these.
 */
export function pairwiseFlowGraph(document: BpmnDocument): StepFlow {
  const byId = new Map<string, BpmnFlowNode>();
  for (const node of document.flowNodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const nodes = [...byId.values()].sort((a, b) => compareIds(a.id, b.id));

  const edges = new Map<string, Set<string>>();
  const addEdge = (source: string, target: string) => {
    if (source === target || !byId.has(source) || !byId.has(target)) return;
    const targets = edges.get(source);
    if (targets === undefined) edges.set(source, new Set([target]));
    else targets.add(target);
  };

  // Sequence flows, boundary events and link events: where a node leads by itself.
  for (const flow of document.sequenceFlows) addEdge(flow.source, flow.target);
  for (const node of nodes) {
    if (node.attachedTo !== undefined) addEdge(node.attachedTo, node.id);
  }
  for (const { throw: throws, catch: catches } of linkGroups(nodes)) {
    for (const source of throws) {
      for (const target of catches) addEdge(source.id, target.id);
    }
  }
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
  const descendants = (container: string): BpmnFlowNode[] => {
    const found: BpmnFlowNode[] = [];
    const seen = new Set<string>([container]);
    const queue = [container];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      for (const child of children.get(id) ?? []) {
        if (seen.has(child.id)) continue;
        seen.add(child.id);
        found.push(child);
        queue.push(child.id);
      }
    }
    return found;
  };
  /**
   * Where `container` completes: its direct children that lead on by no flow, a child sub-process
   * through where that one completes. Every node inside when none does (a cycle).
   */
  const completes = (container: string, seen = new Set<string>()): string[] => {
    seen.add(container);
    const found = (children.get(container) ?? [])
      .filter((child) => !leadsOn.has(child.id))
      .flatMap((child) =>
        children.has(child.id) && !seen.has(child.id) ? completes(child.id, seen) : [child.id],
      );
    return found.length > 0 ? found : descendants(container).map((node) => node.id);
  };
  const leadsOut = new Map<string, readonly string[]>();
  for (const container of children.keys()) {
    const inside = new Set(descendants(container).map((node) => node.id));
    leadsOut.set(
      container,
      [...(edges.get(container) ?? [])].filter((target) => !inside.has(target)),
    );
  }
  for (const [container, targets] of leadsOut) {
    const own = children.get(container) ?? [];
    const entries = own.filter((child) => !entered.has(child.id));
    for (const child of entries.length > 0 ? entries : own) addEdge(container, child.id);
    const boundary = targets.filter((target) => byId.get(target)?.attachedTo === container);
    const onward = targets.filter((target) => byId.get(target)?.attachedTo !== container);
    for (const inner of descendants(container)) {
      for (const target of boundary) addEdge(inner.id, target);
    }
    // The sub-process leads on only once it completes: from its last nodes, not from itself.
    for (const target of onward) edges.get(container)?.delete(target);
    for (const last of completes(container)) {
      for (const target of onward) addEdge(last, target);
    }
  }

  // Event sub-processes: reached by every node around them.
  for (const event of nodes) {
    if (event.triggeredByEvent !== true) continue;
    const own = new Set(descendants(event.id).map((node) => node.id));
    const around =
      event.subProcess === undefined || !byId.has(event.subProcess)
        ? nodes.filter((node) => node.process === event.process)
        : descendants(event.subProcess);
    for (const node of around) if (!own.has(node.id)) addEdge(node.id, event.id);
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

  // Message flows between pools, after `reached`: they add paths, never take a node out of
  // `unreached`.
  const processNodes = new Map<string, string[]>();
  for (const node of nodes) {
    const list = processNodes.get(node.process);
    if (list === undefined) processNodes.set(node.process, [node.id]);
    else list.push(node.id);
  }
  const poolNodes = new Map<string, readonly string[]>();
  for (const participant of document.participants) {
    if (participant.process === undefined || byId.has(participant.id)) continue;
    if (!poolNodes.has(participant.id)) {
      poolNodes.set(participant.id, processNodes.get(participant.process) ?? []);
    }
  }
  const senders = (id: string): readonly string[] =>
    poolNodes.get(id) ?? (byId.has(id) ? [id, ...descendants(id).map((node) => node.id)] : []);
  const receivers = (id: string): readonly string[] =>
    poolNodes.get(id) ?? (byId.has(id) ? [id] : []);
  for (const flow of document.messageFlows) {
    const targets = receivers(flow.target);
    for (const source of senders(flow.source)) {
      const pool = byId.get(source)?.process;
      for (const target of targets) {
        if (byId.get(target)?.process !== pool) addEdge(source, target);
      }
    }
  }

  return {
    successors: Object.fromEntries(
      nodes
        .filter((node) => (edges.get(node.id)?.size ?? 0) > 0)
        .map((node) => [node.id, [...(edges.get(node.id) ?? [])].sort(compareIds)]),
    ),
    pools: Object.fromEntries(nodes.map((node) => [node.id, node.process])),
    unreached: nodes.filter((node) => !reached.has(node.id)).map((node) => node.id),
  };
}

/**
 * `graph.successors` with the connectors passed through: per flow node, the flow nodes it reaches
 * along a path whose inner keys are all connectors (keys that are no flow node). A node reaching
 * itself that way would be an edge the pairwise graph never has.
 */
export function throughConnectors(graph: StepFlow): Record<string, readonly string[]> {
  const isNode = (id: string) => Object.hasOwn(graph.pools, id);
  const result: Record<string, readonly string[]> = {};
  for (const source of Object.keys(graph.successors).filter(isNode).sort(compareIds)) {
    const found = new Set<string>();
    const seen = new Set<string>();
    const queue = [...(graph.successors[source] ?? [])];
    for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      if (isNode(id)) found.add(id);
      else queue.push(...(graph.successors[id] ?? []));
    }
    if (found.size > 0) result[source] = [...found].sort(compareIds);
  }
  return result;
}

/** The number of edges of a flow graph. */
export function edgeCount(graph: StepFlow): number {
  return Object.values(graph.successors).reduce((sum, targets) => sum + targets.length, 0);
}
