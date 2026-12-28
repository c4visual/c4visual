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
 * A node stands on a branch when no path from a start leads to it without that branch. So the nodes behind the point where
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
  const found = [
    ...choices.map((flow) => ({
      at: flow.source,
      to: flow.target,
      branch: branchWith(flow.id, "choice", flow.source, flow.name, label(flow.target)),
    })),
    ...events.map(({ id, name, attachedTo }) => {
      const start = document.flowNodes.find(
        ({ type, subProcess }) => type === "bpmn:StartEvent" && subProcess === id,
      );
      return {
        at: attachedTo ?? id,
        to: id,
        branch: branchWith(id, "event", attachedTo, name ?? start?.name, undefined),
      };
    }),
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
 * The closest node every path to a node passes (its immediate dominator), after Cooper, Harvey and Kennedy, "A Simple, Fast
 * Dominance Algorithm". Paths begin at `starts`; what those do not reach begins where nothing leads to it, then at the
 * first of `all` that is left. `sorted` has every dominator before what it dominates.
 */
function dominators(
  successors: Readonly<Record<string, readonly string[]>>,
  starts: readonly string[],
  all: readonly string[],
): { readonly sorted: readonly string[]; readonly dominator: ReadonlyMap<string, string> } {
  const next = (id: string) => (Object.hasOwn(successors, id) ? (successors[id] ?? []) : []);
  const entered = new Set(Object.values(successors).flat());
  const roots: string[] = [];
  const seen = new Set<string>();
  const finished: string[] = [];
  for (const root of [...starts, ...all.filter((id) => !entered.has(id)), ...all]) {
    if (seen.has(root)) continue;
    roots.push(root);
    seen.add(root);
    const stack = [{ id: root, at: 0 }];
    for (let top = stack.at(-1); top !== undefined; top = stack.at(-1)) {
      const target = next(top.id)[top.at++];
      if (target === undefined) {
        finished.push(top.id);
        stack.pop();
      } else if (!seen.has(target)) {
        seen.add(target);
        stack.push({ id: target, at: 0 });
      }
    }
  }
  const sorted = finished.reverse();
  // Place 0 is what lies before all roots.
  const place = new Map(sorted.map((id, index) => [id, index + 1]));
  const before: number[][] = [[], ...sorted.map(() => [])];
  for (const root of roots) before[place.get(root) as number]?.push(0);
  for (const id of sorted)
    for (const target of next(id))
      before[place.get(target) as number]?.push(place.get(id) as number);
  const closest: (number | undefined)[] = [0];
  const common = (one: number, other: number): number => {
    let a = one;
    let b = other;
    while (a !== b) {
      while (a > b) a = closest[a] as number;
      while (b > a) b = closest[b] as number;
    }
    return a;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (let at = 1; at < before.length; at++) {
      let found: number | undefined;
      for (const from of before[at] ?? [])
        if (closest[from] !== undefined) found = found === undefined ? from : common(from, found);
      if (found !== closest[at]) {
        closest[at] = found;
        changed = true;
      }
    }
  }
  return {
    sorted,
    dominator: new Map(
      sorted.flatMap((id, index): [string, string][] => {
        const above = closest[index + 1];
        return above === undefined || above === 0 ? [] : [[id, sorted[above - 1] as string]];
      }),
    ),
  };
}
