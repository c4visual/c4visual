/**
 * The units of a centred view, each laid out on its own by the layered layout, and the order that
 * layout gives the units of a lane.
 */

import { compareStrings } from "../../compare";
import type { ViewBox, ViewEdge, ViewGraph, ViewNode } from "../../types";
import { nodeSize } from "../sizes";
import type { CentredContext } from "./context";

/** An item laid out on its own: a card with its children, or a collapsed group. */
export interface Unit {
  /** The laid-out sub-view of the unit alone. */
  readonly graph: ViewGraph;
  /** The unit's own box in its sub-view. */
  readonly box: ViewBox;
}

/** Lays out a part of the view as the layered layout does. */
export type LayoutPart = (part: ViewGraph) => Promise<ViewGraph>;

/** Every unit laid out, by id; undefined where the layered layout gives one no box. */
export async function laidOutUnits(
  context: CentredContext,
  layout: LayoutPart,
): Promise<ReadonlyMap<string, Unit> | undefined> {
  const { graph, groups, unitIds, unitOfEnd } = context;
  const inner = (edge: ViewEdge) => unitOfEnd(edge.source) === unitOfEnd(edge.target);
  const units = new Map<string, Unit>();
  for (const id of unitIds) {
    const members = membersOf(context, (unit) => unit === id);
    const edges = graph.edges.filter((edge) => inner(edge) && members.has(edge.source));
    const ids = new Set([...members, ...edges.map((edge) => edge.id)]);
    const laid = await laidOutPart(
      {
        ...graph,
        nodes: graph.nodes
          .filter((node) => members.has(node.id))
          .map((node) => (node.id === id ? withoutParent(node) : node)),
        groups: graph.groups.filter((group) => members.has(group.id)),
        edges,
        badges: graph.badges.filter((badge) => ids.has(badge.target)),
      },
      context,
      layout,
    );
    const own = (groups.has(id) ? laid.groups : laid.nodes).find((item) => item.id === id);
    if (own?.layout === undefined) return undefined;
    units.set(id, { graph: laid, box: own.layout });
  }
  return units;
}

/** A card without children is as large as its content: no layout run needed. */
async function laidOutPart(
  part: ViewGraph,
  { labelText }: CentredContext,
  layout: LayoutPart,
): Promise<ViewGraph> {
  const single = part.nodes.length === 1 && part.groups.length === 0 ? part.nodes[0] : undefined;
  if (single === undefined || single.kind === "capability") return layout(part);
  return {
    ...part,
    nodes: [{ ...single, layout: { x: 0, y: 0, ...nodeSize(single, part.badges, labelText) } }],
  };
}

/**
 * Every lane's units with their place in its order: the layered layout's (by layer, then across)
 * where the lane has lines between more than two units, else by id.
 */
export async function laneOrders(
  context: CentredContext,
  layout: LayoutPart,
): Promise<ReadonlyMap<string, ReadonlyMap<string, number>>> {
  const { graph, lanes, unitsIn, between, unitOfEnd } = context;
  const orders = new Map<string, Map<string, number>>();
  for (const lane of [...lanes].sort(compareStrings)) {
    const inLane = new Set(unitsIn(lane));
    const linked = between.some(
      (edge) => inLane.has(unitOfEnd(edge.source)) && inLane.has(unitOfEnd(edge.target)),
    );
    let order = [...inLane].sort(compareStrings);
    if (linked && inLane.size > 2) {
      const members = membersOf(context, (unit) => inLane.has(unit));
      const laid = await layout({
        ...graph,
        nodes: graph.nodes.filter((node) => members.has(node.id)),
        groups: graph.groups.filter((group) => group.id === lane),
        edges: graph.edges.filter((edge) => members.has(edge.source) && members.has(edge.target)),
        badges: [],
      });
      const at = new Map(laid.nodes.map((node) => [node.id, node.layout]));
      order = [...inLane].sort((a, b) => {
        const pa = at.get(a);
        const pb = at.get(b);
        return (pa?.y ?? 0) - (pb?.y ?? 0) || (pa?.x ?? 0) - (pb?.x ?? 0) || compareStrings(a, b);
      });
    }
    orders.set(lane, new Map(order.map((unit, i) => [unit, i])));
  }
  return orders;
}

/** The cards and collapsed groups of the units that `of` picks. */
function membersOf({ memberUnit }: CentredContext, of: (unit: string) => boolean): Set<string> {
  return new Set([...memberUnit].filter(([, unit]) => of(unit)).map(([member]) => member));
}

function withoutParent(node: ViewNode): ViewNode {
  const { parent: _parent, ...rest } = node;
  return rest;
}
