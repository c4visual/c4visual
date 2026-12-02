import { type CompanyModel, compareElementKeys } from "@c4visual/model";
import { compareStrings } from "./compare";
import { compact, legendOf, maxSeverity } from "./graph-builder";
import { bundleChange, bundleStatus, findingsBadge } from "./landscape/collapse";
import type { ViewBadge, ViewEdge, ViewGraph, ViewNode } from "./types";

/**
 * Cleaner lines: where a line is drawn, and which lines
 * become one. Two rules, the same for every view with edges:
 *
 * - **Lines end at the system's border** (`drawnEnds`): an edge to a part of a system (a module, a
 *   container, a component, drawn inside the system's card) from outside that card is drawn to the
 *   outermost system card that holds the part and not the other end, never through the card behind
 *   its parts. The edge keeps the part as its end (its details and element panel name the part).
 *   Parts of the view's focus (`emphasis: "focus"`, a system's L3) keep their lines: they are what
 *   the view shows.
 * - **Several relations between the same two boxes are one line** (`bundleEdges`): edges whose
 *   drawn ends are the same two items, in either direction, and that look the same (kind, manual
 *   transfer, finding tone, change) become one bundled edge, as the edges of collapsed groups do:
 *   its label is the count, its `elements` every element behind it. Edges that carry
 *   journey steps keep their own line (their step chips are their look).
 */
export function drawnEnds(
  graph: Pick<ViewGraph, "nodes">,
): (edge: Pick<ViewEdge, "source" | "target">) => { source: string; target: string } {
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  /** The node ancestors of `id`, nearest first. */
  const ancestors = (id: string): ViewNode[] => {
    const result: ViewNode[] = [];
    const seen = new Set([id]);
    for (let parent = nodes.get(id)?.parent; parent !== undefined && !seen.has(parent); ) {
      const node = nodes.get(parent);
      if (node === undefined) break;
      seen.add(parent);
      result.push(node);
      parent = node.parent;
    }
    return result;
  };
  const end = (id: string, other: string): string => {
    const holdsOther = new Set([other, ...ancestors(other).map((node) => node.id)]);
    let drawn = id;
    for (const ancestor of ancestors(id)) {
      if (holdsOther.has(ancestor.id)) break;
      if (ancestor.kind === "system") drawn = ancestor.id;
    }
    if (drawn === id) return id;
    // The parts of the view's focus are what it shows: their lines reach them.
    return nodes.get(drawn)?.emphasis === "focus" ? id : drawn;
  };
  return (edge) => ({
    source: end(edge.source, edge.target),
    target: end(edge.target, edge.source),
  });
}

/** What an edge looks like besides its ends: edges that look different are never one line. */
function lookOf(edge: ViewEdge): string {
  const tone =
    edge.severity === "error"
      ? "error"
      : edge.severity === "warning"
        ? "warning"
        : edge.status.includes("manual")
          ? "manual"
          : "";
  return [edge.kind, tone, edge.change ?? ""].join(":");
}

/**
 * The graph with the edges between the same two drawn boxes of the same look bundled into one
 * (`drawnEnds` above). A bundle keeps the id of the first of its edges (by id) and names them all
 * (`bundle.edges`); its `bundle.count` is the interfaces of an
 * `interface` bundle, else the edges (a bundle of collapsed groups counts as its count). It points
 * from the end most of its edges start at, is `bidirectional` when they run both ways, has a status
 * only when every interface (edge) behind it has it, the highest severity and one `findings` badge
 * of its edges, their common change, and no details. A single edge stays as it is.
 */
export function bundleEdges(graph: ViewGraph, model: CompanyModel): ViewGraph {
  if (graph.edges.length < 2) return graph;
  const ends = drawnEnds(graph);
  const groups = new Map<string, { first: string; second: string; edges: ViewEdge[] }>();
  for (const edge of graph.edges) {
    if ((edge.details.steps ?? []).length > 0) continue;
    const { source, target } = ends(edge);
    if (source === target) continue;
    const [first, second] = [source, target].sort(compareStrings) as [string, string];
    const key = `${lookOf(edge)}\n${first}\n${second}`;
    const group = groups.get(key) ?? { first, second, edges: [] };
    group.edges.push(edge);
    groups.set(key, group);
  }
  const bundles = [...groups.values()].filter((group) => group.edges.length > 1);
  if (bundles.length === 0) return graph;

  const replaced = new Set(bundles.flatMap((group) => group.edges.map((edge) => edge.id)));
  const badgesOf = new Map<string, ViewBadge[]>();
  for (const badge of graph.badges) {
    badgesOf.set(badge.target, [...(badgesOf.get(badge.target) ?? []), badge]);
  }
  const badges: ViewBadge[] = graph.badges.filter((badge) => !replaced.has(badge.target));
  const bundled: ViewEdge[] = [];
  for (const { first, second, edges } of bundles) {
    const sample = edges[0] as ViewEdge;
    // The first of its edges (by id) lends the line its id: a selection of that edge, or a link
    // to it, finds the line; the others find it through `bundle.edges` (`drawnItem`).
    const id = sample.id;
    const forward = edges.filter((edge) => ends(edge).source === first).length;
    const [source, target] = forward * 2 >= edges.length ? [first, second] : [second, first];
    const elements = [...new Set(edges.flatMap((edge) => edge.elements))].sort(compareElementKeys);
    const count =
      sample.kind === "interface"
        ? elements.filter((key) => model.elements[key]?.kind === "interface").length || edges.length
        : edges.reduce((sum, edge) => sum + (edge.bundle?.count ?? 1), 0);
    const findings = findingsBadge(
      id,
      edges.flatMap((edge) => badgesOf.get(edge.id) ?? []),
    );
    if (findings !== undefined) badges.push(findings);
    bundled.push(
      compact({
        id,
        kind: sample.kind,
        source,
        target,
        elements,
        label: { text: String(count) },
        bidirectional:
          edges.some((edge) => edge.bidirectional) || (forward > 0 && forward < edges.length),
        status: bundleStatus(model, sample.kind, edges, elements),
        severity: maxSeverity(
          edges.flatMap((edge) => (edge.severity === undefined ? [] : [edge.severity])),
        ),
        change: bundleChange(edges),
        details: {},
        bundle: {
          count,
          edges: edges.flatMap((edge) => edge.bundle?.edges ?? [edge.id]).sort(compareStrings),
        },
      }),
    );
  }
  const edges = [...graph.edges.filter((edge) => !replaced.has(edge.id)), ...bundled].sort(byId);
  return {
    ...graph,
    edges,
    badges: badges.sort(byId),
    legend: legendOf(graph.nodes, edges, graph.groups),
  };
}

function byId(a: { readonly id: string }, b: { readonly id: string }): number {
  return compareStrings(a.id, b.id);
}
