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
  const participants = new Map(document.participants.map((pool) => [pool.id, pool]));
  const poolBounds = ({ participant }: BpmnProcess) =>
    participant === undefined ? undefined : participants.get(participant)?.bounds;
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
  const sorted = unique.sort(compare);
  // Every node by its place in the tie-break order: comparing two nodes is comparing two numbers.
  const rankOf = new Map(sorted.map((node, rank) => [node.id, rank]));
  // Edges inside the container only, sorted by the tie-break and without duplicates.
  const successors: (readonly number[])[] = sorted.map((node) =>
    [...new Set(successorIds.get(node.id) ?? [])]
      .map((id) => rankOf.get(id))
      .filter((target) => target !== undefined)
      .sort((a, b) => a - b),
  );
  /** How many predecessors of a node are not visited yet, itself included in a self-loop. */
  const pending = new Array<number>(sorted.length).fill(0);
  for (const targets of successors) for (const target of targets) add(pending, target, 1);
  const free = new Heap();
  const starts: number[] = [];
  for (const [rank, node] of sorted.entries()) {
    if (pending[rank] === 0) free.push(rank);
    if (node.type === "bpmn:StartEvent") starts.push(rank);
  }

  const visited = new Array<boolean>(sorted.length).fill(false);
  const order: BpmnFlowNode[] = [];

  /** Visits everything reachable from `roots` that is not visited yet. */
  const visitFrom = (roots: readonly number[]) => {
    // 1. Depth-first walk: the reachable nodes, and the flows that close a loop.
    const reached = new Set<number>();
    const loopEdges = new Set<string>();
    const onPath = new Set<number>();
    for (const root of roots) {
      if (visited[root] || reached.has(root)) continue;
      const stack: { node: number; next: number }[] = [{ node: root, next: 0 }];
      reached.add(root);
      onPath.add(root);
      while (stack.length > 0) {
        const frame = stack[stack.length - 1] as { node: number; next: number };
        const target = successors[frame.node]?.[frame.next++];
        if (target === undefined) {
          onPath.delete(frame.node);
          stack.pop();
        } else if (onPath.has(target)) {
          loopEdges.add(edgeKey(frame.node, target));
        } else if (!visited[target] && !reached.has(target)) {
          reached.add(target);
          onPath.add(target);
          stack.push({ node: target, next: 0 });
        }
      }
    }

    // 2. Without the loop flows the reached nodes form a DAG: emit it in topological order,
    //    always taking the leftmost ready node.
    const isEdge = (source: number, target: number) =>
      reached.has(target) && !loopEdges.has(edgeKey(source, target));
    const waiting = new Map<number, number>();
    for (const source of reached) {
      for (const target of successors[source] ?? []) {
        if (isEdge(source, target)) waiting.set(target, (waiting.get(target) ?? 0) + 1);
      }
    }
    const ready = new Heap();
    for (const rank of reached) if (!waiting.has(rank)) ready.push(rank);
    for (let rank = ready.pop(); rank !== undefined; rank = ready.pop()) {
      visited[rank] = true;
      order.push(sorted[rank] as BpmnFlowNode);
      for (const target of successors[rank] ?? []) {
        if (add(pending, target, -1) === 0) free.push(target);
        if (!isEdge(rank, target)) continue;
        const count = (waiting.get(target) ?? 0) - 1;
        waiting.set(target, count);
        if (count === 0) ready.push(target);
      }
    }
  };

  // Nodes nothing leads to are the ones free before any visit.
  visitFrom(starts.length > 0 ? starts : pending.flatMap((count, rank) => (count ? [] : [rank])));
  // The rest, a fragment at a time: from the first node without a predecessor to wait for, else
  // the first one left (`next` only moves on, since a visited node stays visited).
  let next = 0;
  while (order.length < sorted.length) {
    while (visited[next]) next++;
    let root = free.pop();
    while (root !== undefined && visited[root]) root = free.pop();
    const before = order.length;
    visitFrom([root ?? next]);
    // A round always emits its root (flows back into it close a loop). Should that ever break,
    // keep the order complete and terminate instead of hanging the compile.
    if (order.length === before) {
      order.push(...sorted.filter((_, rank) => !visited[rank]));
      break;
    }
  }
  return order;
}

function edgeKey(source: number, target: number): string {
  return `${source}>${target}`;
}

/** Adds `value` to the count of `rank`; returns the new count. */
function add(counts: number[], rank: number, value: number): number {
  const count = (counts[rank] ?? 0) + value;
  counts[rank] = count;
  return count;
}

/** A binary heap of ranks: `pop` takes the lowest. */
class Heap {
  private readonly items: number[] = [];

  push(rank: number): void {
    const { items } = this;
    let at = items.push(rank) - 1;
    while (at > 0) {
      const parent = (at - 1) >> 1;
      const above = items[parent] as number;
      if (above <= rank) break;
      items[at] = above;
      at = parent;
    }
    items[at] = rank;
  }

  pop(): number | undefined {
    const { items } = this;
    const lowest = items[0];
    const last = items.pop();
    if (last === undefined || items.length === 0) return lowest;
    let at = 0;
    for (;;) {
      let child = 2 * at + 1;
      if (child >= items.length) break;
      if (child + 1 < items.length && (items[child + 1] as number) < (items[child] as number))
        child++;
      const below = items[child] as number;
      if (below >= last) break;
      items[at] = below;
      at = child;
    }
    items[at] = last;
    return lowest;
  }
}
