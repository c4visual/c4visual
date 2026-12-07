import type { CompanyModel } from "@c4visual/model";
import { containmentChain } from "../elements";
import { ViewRequestError } from "../errors";
import { legendOf } from "../graph-builder";
import type { LandscapeRequest, ViewGraph } from "../types";

/** A bounded, undirected edge neighbourhood of the finished comparison, before group folding. */
export function neighbourhood(
  graph: ViewGraph,
  model: CompanyModel,
  request: LandscapeRequest,
): ViewGraph {
  const { around } = request;
  if (around === undefined) return graph;
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  // A part represented by its containing card uses that card. A removed comparison ghost can
  // still be the centre even though it is absent from the current model.
  const anchor =
    graph.nodes.find((node) => node.element === around) ??
    containmentChain(model, around)
      .map((item) => byId.get(item.key))
      .find((node) => node !== undefined);
  if (anchor === undefined) throw new ViewRequestError("focusNotFound", around);
  const steps = request.steps === 2 ? 2 : 1;
  const adjacency = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    const add = (a: string, b: string) => {
      const neighbours = adjacency.get(a) ?? new Set<string>();
      neighbours.add(b);
      adjacency.set(a, neighbours);
    };
    add(edge.source, edge.target);
    add(edge.target, edge.source);
  }
  // Lines end on the innermost drawn card, so a centre with drawn parts (a zone's assets, a
  // system's modules) starts from all of them: their lines are the centre's, and they stay drawn.
  const within = (id: string): boolean => {
    const seen = new Set<string>();
    for (let at: string | undefined = id; at !== undefined && !seen.has(at); ) {
      if (at === anchor.id) return true;
      seen.add(at);
      at = byId.get(at)?.parent;
    }
    return false;
  };
  let frontier = graph.nodes.filter((node) => within(node.id)).map((node) => node.id);
  const kept = new Set(frontier);
  for (let hop = 0; hop < steps; hop++) {
    const next: string[] = [];
    for (const id of frontier)
      for (const neighbour of adjacency.get(id) ?? []) {
        if (kept.has(neighbour)) continue;
        kept.add(neighbour);
        next.push(neighbour);
      }
    frontier = next;
  }
  // Retain containers and the groups the selected cards sit in. Shared membership alone does
  // not make another card a neighbour and does not consume a hop.
  for (const id of [...kept]) {
    let parent = byId.get(id)?.parent;
    const seen = new Set<string>();
    while (parent !== undefined && !seen.has(parent)) {
      seen.add(parent);
      kept.add(parent);
      parent = byId.get(parent)?.parent;
    }
  }
  const nodes = graph.nodes
    .filter((node) => kept.has(node.id))
    .map((node) => (node.id === anchor.id ? { ...node, emphasis: "focus" as const } : node));
  const groups = graph.groups.filter((group) => kept.has(group.id));
  const edges = graph.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target));
  const targets = new Set([...nodes, ...groups, ...edges].map((item) => item.id));
  return {
    ...graph,
    nodes,
    groups,
    edges,
    badges: graph.badges.filter((badge) => targets.has(badge.target)),
    legend: legendOf(nodes, edges, groups),
    neighbourhood: { around, steps, hidden: graph.nodes.length - nodes.length },
  };
}
