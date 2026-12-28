import type { ProcessBranch, ProcessBranches } from "@c4visual/model";
import { compareIds } from "./compare";
import { flowGraph } from "./flow";
import { stepOrder } from "./order";
import type { BpmnDocument, BpmnFlowNode, BpmnSequenceFlow } from "./types";

/**
 * The branches of a drawing and which nodes stand on them (#578), for `testCaseCoverage` in `packages/model`:
 *
 * - **a choice:** each way out of a gateway that has several, unless it is a parallel one (all its ways are taken), and out of
 *   any other node with several of which one has a label;
 * - **an event:** one at the border of an activity, and an event sub-process.
 *
 * A node stands on a branch when no path from a start event leads to it without that branch; a node nothing leads to is no start
 * where the drawing has one. So the nodes behind the point where
 * the ways join again stand on none, and a way back to an earlier step has none of its own. Message flows are no paths here.
 * Deterministic and without the layout; close to linear in the size of the file.
 */
export function processBranches(document: BpmnDocument): ProcessBranches {
  const nodes = new Map(document.flowNodes.map((node) => [node.id, node]));
  const choices = choiceFlows(document, nodes);
  const events = document.flowNodes.filter(
    ({ attachedTo, triggeredByEvent }) =>
      triggeredByEvent === true || (attachedTo !== undefined && nodes.has(attachedTo)),
  );
  if (choices.length === 0 && events.length === 0) return { branches: [], nodes: {} };

  // Each way of a choice becomes a node of its own, so it stands in the graph as the events do.
  const chosen = new Set(choices);
  const inner = (flow: BpmnSequenceFlow): BpmnFlowNode => {
    const { process, subProcess } = nodes.get(flow.source) as BpmnFlowNode;
    return {
      id: flow.id,
      type: "bpmn:IntermediateThrowEvent",
      category: "event",
      task: false,
      process,
      ...(subProcess === undefined ? {} : { subProcess }),
    };
  };
  const { successors } = flowGraph({
    ...document,
    flowNodes: [...document.flowNodes, ...choices.map(inner)],
    sequenceFlows: document.sequenceFlows.flatMap((flow) =>
      chosen.has(flow)
        ? [
            { ...flow, target: flow.id },
            { ...flow, source: flow.id },
          ]
        : [flow],
    ),
    messageFlows: [],
  });

  const order = new Map(stepOrder(document).map((id, index) => [id, index]));
  const place = (id: string) => order.get(id) ?? order.size;
  const starts = document.flowNodes
    .filter(({ type, subProcess }) => type === "bpmn:StartEvent" && subProcess === undefined)
    .map(({ id }) => id)
    .sort(compareIds);
  const all = [...nodes.keys()].sort((a, b) => place(a) - place(b) || compareIds(a, b));
  const { sorted, dominator } = dominators(successors, starts, all);

  const isBranch = new Set([...choices.map(({ id }) => id), ...events.map(({ id }) => id)]);
  const branchOf = new Map<string, string>();
  const within = new Map<string, string>();
  for (const id of sorted) {
    const above = dominator.get(id);
    const outer = above === undefined ? undefined : branchOf.get(above);
    if (isBranch.has(id) && outer !== undefined) within.set(id, outer);
    const branch = isBranch.has(id) ? id : outer;
    if (branch !== undefined) branchOf.set(id, branch);
  }

  const label = (id: string) => nodes.get(id)?.name;
  const startNames = new Map<string, string | undefined>();
  for (const { type, subProcess, name } of document.flowNodes) {
    if (type === "bpmn:StartEvent" && subProcess !== undefined && !startNames.get(subProcess))
      startNames.set(subProcess, name);
  }
  const found = [
    ...choices.map((flow) => ({
      at: flow.source,
      to: flow.target,
      branch: branchWith(flow.id, "choice", flow.source, flow.name, label(flow.target)),
    })),
    ...events.map(({ id, name, attachedTo }) => ({
      at: attachedTo ?? id,
      to: id,
      branch: branchWith(id, "event", attachedTo, name ?? startNames.get(id), undefined),
    })),
  ].sort(
    (a, b) =>
      place(a.at) - place(b.at) ||
      place(a.to) - place(b.to) ||
      compareIds(a.branch.id, b.branch.id),
  );

  function branchWith(
    id: string,
    kind: ProcessBranch["kind"],
    at: string | undefined,
    name: string | undefined,
    to: string | undefined,
  ): ProcessBranch {
    const from = at === undefined ? undefined : label(at);
    const outer = within.get(id);
    return {
      id,
      kind,
      ...(at === undefined
        ? {}
        : { at: { id: at, ...(from === undefined ? {} : { name: from }) } }),
      ...(name === undefined ? {} : { name }),
      ...(to === undefined ? {} : { to }),
      ...(outer === undefined ? {} : { within: outer }),
    };
  }

  return {
    branches: found.map(({ branch }) => branch),
    nodes: Object.fromEntries(
      [...nodes.keys()].sort(compareIds).flatMap((id) => {
        const branch = branchOf.get(id);
        return branch === undefined ? [] : [[id, branch]];
      }),
    ),
  };
}

/** The flows that are one of several ways. */
function choiceFlows(
  { sequenceFlows }: BpmnDocument,
  nodes: ReadonlyMap<string, BpmnFlowNode>,
): BpmnSequenceFlow[] {
  const outgoing = new Map<string, BpmnSequenceFlow[]>();
  for (const flow of sequenceFlows) {
    if (!nodes.has(flow.source) || !nodes.has(flow.target)) continue;
    const list = outgoing.get(flow.source);
    if (list === undefined) outgoing.set(flow.source, [flow]);
    else list.push(flow);
  }
  return [...outgoing].flatMap(([source, flows]) => {
    const node = nodes.get(source);
    const choice =
      node?.category === "gateway"
        ? node.type !== "bpmn:ParallelGateway"
        : flows.some(({ name }) => name !== undefined);
    return flows.length > 1 && choice ? flows : [];
  });
}

/**
 * The closest node every path to a node passes (its immediate dominator), after Lengauer and Tarjan, "A Fast Algorithm for
 * Finding Dominators in a Flowgraph" (with path compression, without recursion). Paths begin at `starts`, or without one where
 * nothing leads to. What those do not reach begins where nothing leads to it, then at the first of `all` that is left, and
 * never counts as a way into what they do reach. `sorted` has every dominator before what it dominates.
 */
function dominators(
  successors: Readonly<Record<string, readonly string[]>>,
  starts: readonly string[],
  all: readonly string[],
): { readonly sorted: readonly string[]; readonly dominator: ReadonlyMap<string, string> } {
  const next = (id: string) => (Object.hasOwn(successors, id) ? (successors[id] ?? []) : []);
  const entered = new Set(Object.values(successors).flat());
  const loose = all.filter((id) => !entered.has(id));

  // Place 0 is what lies before every start; the others follow in the order a depth-first search meets them.
  const sorted: string[] = [];
  const place = new Map<string, number>();
  const parent: number[] = [0];
  const visit = (id: string, from: number) => {
    sorted.push(id);
    place.set(id, sorted.length);
    parent.push(from);
    return { id, at: 0 };
  };
  const search = (roots: readonly string[]) => {
    for (const root of roots) {
      if (place.has(root)) continue;
      const stack = [visit(root, 0)];
      for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
        const target = next(top.id)[top.at++];
        if (target === undefined) stack.pop();
        else if (!place.has(target)) stack.push(visit(target, place.get(top.id) as number));
      }
    }
  };
  search(starts.length > 0 ? starts : loose);
  const reached = sorted.length;
  search(loose);
  search(all);

  const before: number[][] = parent.map(() => []);
  for (const id of [...starts, ...loose]) before[place.get(id) as number]?.push(0);
  sorted.forEach((id, index) => {
    if (parent[index + 1] === 0) before[index + 1]?.push(0);
    for (const target of next(id)) {
      const to = place.get(target) as number;
      if (index < reached || to > reached) before[to]?.push(index + 1);
    }
  });

  const semi = parent.map((_, at) => at);
  const label = parent.map((_, at) => at);
  const ancestor = parent.map(() => -1);
  const least = (at: number): number => {
    const path: number[] = [];
    for (let one = at; ancestor[one] !== -1 && ancestor[ancestor[one] as number] !== -1; ) {
      path.push(one);
      one = ancestor[one] as number;
    }
    for (const one of path.reverse()) {
      const above = ancestor[one] as number;
      if (semiOf(above) < semiOf(one)) label[one] = label[above] as number;
      ancestor[one] = ancestor[above] as number;
    }
    return label[at] as number;
  };
  const semiOf = (at: number) => semi[label[at] as number] as number;
  const waiting: number[][] = parent.map(() => []);
  const closest = parent.map(() => 0);
  for (let at = parent.length - 1; at > 0; at--) {
    for (const from of before[at] ?? [])
      semi[at] = Math.min(semi[at] as number, semi[least(from)] as number);
    waiting[semi[at] as number]?.push(at);
    const above = parent[at] as number;
    ancestor[at] = above;
    for (const one of waiting[above]?.splice(0) ?? []) {
      const found = least(one);
      closest[one] = (semi[found] as number) < (semi[one] as number) ? found : above;
    }
  }
  const dominator = new Map<string, string>();
  sorted.forEach((id, index) => {
    const at = index + 1;
    if (closest[at] !== semi[at]) closest[at] = closest[closest[at] as number] as number;
    const above = closest[at] as number;
    if (above > 0) dominator.set(id, sorted[above - 1] as string);
  });
  return { sorted, dominator };
}
