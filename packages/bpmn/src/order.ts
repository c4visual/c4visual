import { compareIds } from "./compare";
import { connectLinks, connectorPrefix } from "./link-events";
import type { BpmnDocument, BpmnFlowNode, BpmnProcess } from "./types";

/**
 * The step order of a BPMN document: flow node ids (tasks, events, gateways, sub-processes), each
 * exactly once. Process analyses (journey, Medienbruch) walk the mapped steps in this order.
 *
 * - **Per process.** With `processId` (a process or participant id) only that process; an unknown
 *   id gives `[]`. Without it, every process in pool order: by the participant's DI position
 *   (top to bottom, then left to right), processes without a pool shape after them, ties by
 *   process id. Message flows between pools do not affect the order (a handover along one
 *   counts whatever the pool order).
 * - **Along sequence flows from the start events.** A node comes after every node that leads to
 *   it, so a join follows all its branches. Among the nodes that are ready, the one further left
 *   comes first (horizontal centre of its DI shape), then the lower id. Without DI only the id
 *   decides; nodes without a shape follow those with one.
 * - **Loops are visited once:** flows back into a node already on the current path (found by a
 *   depth-first walk in the same tie-break order) are ignored.
 * - **Boundary events** follow the activity they are attached to, as if a flow led there.
 * - **Link events:** a catching link event follows the throwing link events of the same name in
 *   its process or sub-process, as if a flow led there.
 * - **Expanded sub-processes** are followed directly by their own contents, ordered the same way.
 * - **Unreachable nodes** (no start event leads to them: event sub-processes, fragments) come last,
 *   starting each time from the leftmost remaining node that has no remaining predecessor.
 */
export function stepOrder(document: BpmnDocument, processId?: string): readonly string[] {
  const containers = new Map<string, BpmnFlowNode[]>();
  for (const node of document.flowNodes) {
    const key = containerKey(node.process, node.subProcess);
    const nodes = containers.get(key);
    if (nodes === undefined) containers.set(key, [node]);
    else nodes.push(node);
  }
  const successorIds = new Map<string, string[]>();
  const addEdge = (source: string, target: string) => {
    const targets = successorIds.get(source);
    if (targets === undefined) successorIds.set(source, [target]);
    else targets.push(target);
  };
  for (const flow of document.sequenceFlows) addEdge(flow.source, flow.target);
  for (const node of document.flowNodes) {
    if (node.attachedTo !== undefined) addEdge(node.attachedTo, node.id);
  }
  const internal = new Set<string>();
  const prefix = connectorPrefix(document.flowNodes);
  connectLinks(document.flowNodes, addEdge, (node) => {
    const id = `${prefix}link:${node.id}`;
    internal.add(id);
    containers.get(containerKey(node.process, node.subProcess))?.push({
      ...node,
      id,
      type: "linkConnector",
      task: false,
    });
    return id;
  });

  const order: string[] = [];
  const appendContainer = (key: string) => {
    for (const node of orderContainer(containers.get(key) ?? [], successorIds, internal)) {
      if (internal.has(node.id)) continue;
      order.push(node.id);
      if (node.category === "activity" && containers.has(containerKey(node.process, node.id))) {
        appendContainer(containerKey(node.process, node.id));
      }
    }
  };
  for (const process of selectProcesses(document, processId)) {
    appendContainer(containerKey(process.id, undefined));
  }
  return order;
}

function containerKey(process: string, subProcess: string | undefined): string {
  return subProcess === undefined ? `process\u0000${process}` : `sub\u0000${subProcess}`;
}

function selectProcesses(document: BpmnDocument, processId: string | undefined): BpmnProcess[] {
  if (processId !== undefined) {
    const process =
      document.processes.find((candidate) => candidate.id === processId) ??
      document.processes.find(
        (candidate) =>
          candidate.id ===
          document.participants.find((participant) => participant.id === processId)?.process,
      );
    return process === undefined ? [] : [process];
  }
  const poolBounds = (process: BpmnProcess) =>
    document.participants.find((participant) => participant.id === process.participant)?.bounds;
  return [...document.processes].sort((a, b) => {
    const boundsA = poolBounds(a);
    const boundsB = poolBounds(b);
    if (boundsA !== undefined && boundsB !== undefined) {
      const byPosition = boundsA.y - boundsB.y || boundsA.x - boundsB.x;
      if (byPosition !== 0) return byPosition;
    } else if (boundsA !== boundsB) {
      return boundsA === undefined ? 1 : -1;
    }
    return compareIds(a.id, b.id);
  });
}

/** Leftmost first (horizontal centre of the DI shape), nodes without a shape last, then by id. */
function compareNodes(a: BpmnFlowNode, b: BpmnFlowNode): number {
  const xA = a.bounds === undefined ? undefined : a.bounds.x + a.bounds.width / 2;
  const xB = b.bounds === undefined ? undefined : b.bounds.x + b.bounds.width / 2;
  if (xA !== undefined && xB !== undefined) {
    if (xA !== xB) return xA - xB;
  } else if (xA !== xB) {
    return xA === undefined ? 1 : -1;
  }
  return compareIds(a.id, b.id);
}

/** Orders the nodes of one process or sub-process (see `stepOrder`). */
function orderContainer(
  nodes: readonly BpmnFlowNode[],
  successorIds: ReadonlyMap<string, readonly string[]>,
  internal: ReadonlySet<string>,
): BpmnFlowNode[] {
  // Process a ready connector before choosing the next visible node. Its catches then
  // participate in the usual layout-based tie-break.
  const compare = (a: BpmnFlowNode, b: BpmnFlowNode) =>
    Number(internal.has(b.id)) - Number(internal.has(a.id)) || compareNodes(a, b);
  // The parser never yields duplicate ids; guard anyway, the loop below relies on it.
  const byId = new Map<string, BpmnFlowNode>();
  for (const node of nodes) if (!byId.has(node.id)) byId.set(node.id, node);
  const unique = [...byId.values()];
  // Edges inside the container only, sorted by the tie-break and without duplicates.
  const successors = new Map<string, readonly BpmnFlowNode[]>();
  const predecessors = new Map<string, BpmnFlowNode[]>();
  for (const node of unique) {
    const targets = [...new Set(successorIds.get(node.id) ?? [])]
      .map((id) => byId.get(id))
      .filter((target) => target !== undefined)
      .sort(compare);
    successors.set(node.id, targets);
    for (const target of targets) {
      const list = predecessors.get(target.id);
      if (list === undefined) predecessors.set(target.id, [node]);
      else list.push(node);
    }
  }

  const sorted = unique.sort(compare);
  const visited = new Set<string>();
  const order: BpmnFlowNode[] = [];

  /** Visits everything reachable from `roots` that is not visited yet. */
  const visitFrom = (roots: readonly BpmnFlowNode[]) => {
    // 1. Depth-first walk: the reachable nodes, and the flows that close a loop.
    const reached = new Set<string>();
    const loopEdges = new Set<string>();
    const onPath = new Set<string>();
    for (const root of roots) {
      if (visited.has(root.id) || reached.has(root.id)) continue;
      const stack: { node: BpmnFlowNode; next: number }[] = [{ node: root, next: 0 }];
      reached.add(root.id);
      onPath.add(root.id);
      while (stack.length > 0) {
        const frame = stack[stack.length - 1] as { node: BpmnFlowNode; next: number };
        const targets = successors.get(frame.node.id) ?? [];
        const target = targets[frame.next++];
        if (target === undefined) {
          onPath.delete(frame.node.id);
          stack.pop();
        } else if (onPath.has(target.id)) {
          loopEdges.add(edgeKey(frame.node.id, target.id));
        } else if (!visited.has(target.id) && !reached.has(target.id)) {
          reached.add(target.id);
          onPath.add(target.id);
          stack.push({ node: target, next: 0 });
        }
      }
    }

    // 2. Without the loop flows the reached nodes form a DAG: emit it in topological order,
    //    always taking the leftmost ready node.
    const isEdge = (source: string, target: string) =>
      reached.has(target) && !loopEdges.has(edgeKey(source, target));
    const waiting = new Map<string, number>();
    for (const id of reached) {
      for (const target of successors.get(id) ?? []) {
        if (isEdge(id, target.id)) waiting.set(target.id, (waiting.get(target.id) ?? 0) + 1);
      }
    }
    const ready = sorted.filter((node) => reached.has(node.id) && !waiting.has(node.id));
    while (ready.length > 0) {
      const node = ready.shift() as BpmnFlowNode;
      visited.add(node.id);
      order.push(node);
      for (const target of successors.get(node.id) ?? []) {
        if (!isEdge(node.id, target.id)) continue;
        const count = (waiting.get(target.id) ?? 0) - 1;
        waiting.set(target.id, count);
        if (count === 0) insertSorted(ready, target, compare);
      }
    }
  };

  const starts = sorted.filter((node) => node.type === "bpmn:StartEvent");
  visitFrom(starts.length > 0 ? starts : sorted.filter((node) => !predecessors.has(node.id)));
  while (visited.size < sorted.length) {
    const remaining = sorted.filter((node) => !visited.has(node.id));
    const free = remaining.find((node) =>
      (predecessors.get(node.id) ?? []).every((predecessor) => visited.has(predecessor.id)),
    );
    visitFrom([free ?? (remaining[0] as BpmnFlowNode)]);
    // A round always emits its root (flows back into it close a loop). Should that ever break,
    // keep the order complete and terminate instead of hanging the compile.
    if (visited.size === sorted.length - remaining.length) {
      order.push(...remaining);
      break;
    }
  }
  return order;
}

function edgeKey(source: string, target: string): string {
  return `${source}\u0000${target}`;
}

function insertSorted(
  list: BpmnFlowNode[],
  node: BpmnFlowNode,
  compare: (a: BpmnFlowNode, b: BpmnFlowNode) => number,
): void {
  let i = 0;
  while (i < list.length && compare(list[i] as BpmnFlowNode, node) <= 0) i++;
  list.splice(i, 0, node);
}
