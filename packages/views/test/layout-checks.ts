/**
 * Checks of a laid-out view graph, shared by the layout tests: label boxes beside their routes,
 * routes that stay between their endpoints, element cards as wide as their
 * text, group lanes as wide as their label row, badges clear of the card titles
 * and of the headings of nested capabilities, routes clear of the text in
 * compound card headers and of the labels of group lanes.
 */

import {
  ELK_LAYOUT_OPTIONS,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewGroup,
  type ViewNode,
  type ViewPoint,
} from "@c4visual/views";
import { expect } from "vitest";
import { drawnEnds } from "../src/bundle-edges";
import {
  bucketTextWidth,
  cardContentWidth,
  cardHeight,
  compoundHeaderBoxes,
  laneLabelBox,
  laneRowContentWidth,
  type TileBucket,
  textWidth,
  titleLineWidth,
} from "../src/layout/sizes";

/** ELK's gap between a label and its edge, plus 1 px rounding of the box and of the route. */
const LABEL_GAP = Number(ELK_LAYOUT_OPTIONS["elk.spacing.edgeLabel"]) + 2;

/** Shortest distance from a box to an orthogonal route (0 when they touch or cross). */
function distanceToRoute(box: ViewBox, points: readonly ViewPoint[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a === undefined || b === undefined) continue;
    const dx = Math.max(0, box.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - (box.x + box.width));
    const dy = Math.max(0, box.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - (box.y + box.height));
    best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
}

export function overlaps(a: ViewBox, b: ViewBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/**
 * Edges the canvas draws a label row for: a label (unless it shows on hover or selection only,
 * `labelOnDemand`), journey step chips or badges.
 */
function labeledEdges(graph: ViewGraph): ViewEdge[] {
  const badged = new Set(graph.badges.map((badge) => badge.target));
  return graph.edges.filter(
    (edge) =>
      (edge.label !== undefined && !edge.labelOnDemand) ||
      (edge.details.steps ?? []).length > 0 ||
      badged.has(edge.id),
  );
}

/**
 * Every edge with a label row has a label box in absolute coordinates: inside the graph, next to
 * its own route, clear of the other labels and of the leaf nodes. Returns the boxes by edge id.
 */
export function expectLabelsBesideRoutes(graph: ViewGraph): Map<string, ViewBox> {
  const labels = new Map<string, ViewBox>();
  const rows = new Set(labeledEdges(graph).map((edge) => edge.id));
  for (const edge of graph.edges) {
    if (!rows.has(edge.id)) {
      expect(edge.layout?.label, edge.id).toBeUndefined();
      continue;
    }
    const box = edge.layout?.label;
    expect(box, edge.id).toBeDefined();
    if (box === undefined) continue;
    expect(box.x === 0 && box.y === 0, edge.id).toBe(false);
    expect(box.x, edge.id).toBeGreaterThanOrEqual(0);
    expect(box.y, edge.id).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, edge.id).toBeLessThanOrEqual(graph.layout?.width ?? 0);
    expect(box.y + box.height, edge.id).toBeLessThanOrEqual(graph.layout?.height ?? 0);
    expect(distanceToRoute(box, edge.layout?.points ?? []), edge.id).toBeLessThanOrEqual(LABEL_GAP);
    labels.set(edge.id, box);
  }
  const parents = new Set(graph.nodes.map((node) => node.parent));
  const leaves = graph.nodes.filter((node) => !parents.has(node.id));
  const entries = [...labels];
  for (const [i, [id, box]] of entries.entries()) {
    for (const [other, otherBox] of entries.slice(i + 1)) {
      expect(overlaps(box, otherBox), `${id} / ${other}`).toBe(false);
    }
    for (const leaf of leaves) {
      if (leaf.layout !== undefined)
        expect(overlaps(box, leaf.layout), `${id} / ${leaf.id}`).toBe(false);
    }
  }
  return labels;
}

/** How far a route may run above or below both of its endpoints: one bend beside a node. */
const ROUTE_SLACK = Number(ELK_LAYOUT_OPTIONS["elk.layered.spacing.edgeNodeBetweenLayers"]);

/**
 * Every route stays in the band between its endpoints. ELK leads an edge out of a compound
 * at the bottom and into one at the top, so an edge between compounds that points up could loop
 * below the drawing, around it and back in from the top. Returns the number of routes checked.
 */
export function expectRoutesBetweenEndpoints(graph: ViewGraph): number {
  const boxes = new Map<string, ViewBox>();
  for (const item of [...graph.nodes, ...graph.groups]) {
    if (item.layout !== undefined) boxes.set(item.id, item.layout);
  }
  let routes = 0;
  for (const edge of graph.edges) {
    const source = boxes.get(edge.source);
    const target = boxes.get(edge.target);
    const ys = (edge.layout?.points ?? []).map((point) => point.y);
    if (source === undefined || target === undefined || ys.length === 0) continue;
    routes++;
    const top = Math.min(source.y, target.y) - ROUTE_SLACK;
    const bottom = Math.max(source.y + source.height, target.y + target.height) + ROUTE_SLACK;
    expect(Math.min(...ys), edge.id).toBeGreaterThanOrEqual(top);
    expect(Math.max(...ys), edge.id).toBeLessThanOrEqual(bottom);
  }
  return routes;
}

/**
 * Every route is exactly orthogonal in whole px: each segment keeps its x or its y (rounding
 * ELK's points on their own left 1 px diagonal jogs). Returns the number of segments checked.
 */
export function expectOrthogonalRoutes(graph: ViewGraph): number {
  let segments = 0;
  for (const edge of graph.edges) {
    const points = edge.layout?.points ?? [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      if (a === undefined || b === undefined) continue;
      segments++;
      expect(a.x === b.x || a.y === b.y, `${edge.id} ${JSON.stringify([a, b])}`).toBe(true);
    }
  }
  return segments;
}

/**
 * Every element card is as wide as its title (14px semibold) and its meta line (12px) need, so
 * neither truncates: the laid-out box against the estimate (`cardContentWidth`, which
 * test/i18n.test.ts checks against the German and English labels). Compound cards too: their
 * header shows the same row. Capability tiles have their own check (test/layout-room.test.ts).
 * Returns the number of cards checked.
 */
export function expectCardsFitText(graph: ViewGraph): number {
  let cards = 0;
  for (const node of graph.nodes) {
    if (node.kind === "capability") continue;
    const box = node.layout;
    expect(box, node.id).toBeDefined();
    if (box === undefined) continue;
    cards++;
    const needed = Math.ceil(cardContentWidth(node));
    expect(box.width, `${node.id} "${node.label}" (${node.kind})`).toBeGreaterThanOrEqual(needed);
  }
  return cards;
}

/**
 * The label row of a group lane as `diagram-ui` draws it (`GroupNode`), so the check below does
 * not take the layout's word for it (`laneMinWidth`): inside the lane's border (1.5px on each
 * side with a severity or the focus, none otherwise) and its `left-4 right-4` insets.
 */
export function laneRowWidth(group: ViewGroup, lane: ViewBox): number {
  const border = group.severity !== undefined || group.emphasis === "focus" ? 1.5 : 0;
  return lane.width - 2 * border - 2 * 16;
}

/**
 * Every group lane, with members or without, draws a label row (`laneRowWidth`) as wide as its
 * content (`laneRowContentWidth`: the uppercase label with its letter spacing, the change chip
 * and the badges), so the label never truncates. Returns the number of lanes checked.
 */
export function expectLaneLabelsFit(graph: ViewGraph): number {
  for (const group of graph.groups) {
    const box = group.layout;
    expect(box, group.id).toBeDefined();
    if (box === undefined) continue;
    // A collapsed group's badges sit on its count line, below the label row.
    const badges =
      group.collapsed === undefined
        ? graph.badges.filter((badge) => badge.target === group.id)
        : [];
    const label = "text" in group.label ? group.label.text : group.label.key;
    expect(laneRowWidth(group, box), `${group.id} "${label}"`).toBeGreaterThanOrEqual(
      laneRowContentWidth(group, badges),
    );
  }
  return graph.groups.length;
}

/**
 * The title line of an element card as `diagram-ui` draws it (`ElementNode`), without the room it
 * keeps for badges, so the check below does not take the layout's word for it: after the border
 * (1.5px at most, the rightmost start), `px-3`, the 16px icon and `gap-2`, the title (and its
 * change chip, `titleLineWidth`) at its full width, 18px high. A card without children centres
 * its text vertically: the two lines (34px) plus whatever the card is higher than its kind's
 * card (`cardHeight`), since a line added to the text (such as an id line) adds its height to
 * the card as well, so the title starts where it would on the kind's card. A compound card's
 * header starts 8px below the border (`pt-2`, 1px at least, the highest start).
 */
export function cardTitleBox(node: ViewNode, card: ViewBox, compound: boolean): ViewBox {
  const textHeight = 18 + 16 + Math.max(0, card.height - cardHeight(node.kind));
  return {
    x: card.x + 1.5 + 12 + 16 + 8,
    y: compound ? card.y + 1 + 8 : card.y + (card.height - textHeight) / 2,
    width: titleLineWidth(node),
    height: 18,
  };
}

/**
 * The bucket a nested capability with children shows after its name, as the layout reads it:
 * its bucket's label in `graph.heatmap` (else its `details.coverage`), with the system count of a
 * coverage overlap.
 */
function headingBucket(graph: ViewGraph, node: ViewNode): TileBucket | undefined {
  const bucket = graph.heatmap?.buckets.find((candidate) =>
    candidate.capabilities.some((key) => key === node.id),
  );
  const coverage = node.details.coverage;
  const value = bucket?.value ?? (bucket === undefined ? coverage : undefined);
  const label =
    bucket?.label ??
    (coverage === undefined ? undefined : { key: `views.heatmap.coverage.${coverage}` });
  if (label === undefined) return undefined;
  const systems = node.details.supportedBy?.length;
  const overlap = (graph.heatmap?.colorBy ?? "coverage") === "coverage" && value === "overlap";
  return overlap && systems !== undefined ? { label, count: systems } : { label };
}

/**
 * The heading of a nested capability with children as `diagram-ui` draws it (`CapabilityTile`
 * with children), so the check below does not take the layout's word for it: after the border
 * (1.5px at most, the rightmost start) and `px-3`, the name (14px) and, `gap-2` after it, the
 * bucket text (12px) at their full width, one 18px line 8px below the top (`py-2`, the highest
 * start: no border).
 */
export function capabilityHeadingBox(graph: ViewGraph, node: ViewNode, card: ViewBox): ViewBox {
  const bucket = headingBucket(graph, node);
  return {
    x: card.x + 1.5 + 12,
    y: card.y + 8,
    width: textWidth(node.label, 14) + (bucket === undefined ? 0 : 8 + bucketTextWidth(bucket)),
    height: 18,
  };
}

/**
 * No badge covers part of its card's title or of a nested capability's heading:
 * on every element card with badges, the title line at its full width (`cardTitleBox`), and on
 * every nested capability with children and badges, its heading (`capabilityHeadingBox`), and
 * the badge row (`compoundHeaderBoxes`' badge box: 10px above the card to 10px below its top,
 * out to its right edge) do not overlap. Low cards (modules 40px, attribute groups 36px),
 * compound headers and nested capabilities start their text within the badges' reach, so their
 * card must be wide enough for the whole text before the badges: it does not truncate under them
 * either. Capability tiles without children centre their text below the badges' reach; a domain
 * column shows its badges in its heading's row. Returns the number of badged cards checked.
 */
export function expectBadgesClearOfTitles(graph: ViewGraph): number {
  const parents = new Set(graph.nodes.map((node) => node.parent));
  let cards = 0;
  for (const node of graph.nodes) {
    if (node.layout === undefined) continue;
    const compound = parents.has(node.id);
    const capability = node.kind === "capability";
    if (capability && (!compound || node.parent === undefined)) continue;
    const badges = graph.badges.filter((badge) => badge.target === node.id);
    if (badges.length === 0) continue;
    cards++;
    const title = capability
      ? capabilityHeadingBox(graph, node, node.layout)
      : cardTitleBox(node, node.layout, compound);
    const [, row] = compoundHeaderBoxes(node, badges, node.layout);
    const name = `${node.id} "${node.label}" (${node.kind}, ${node.layout.height}px)`;
    expect(row, name).toBeDefined();
    if (row === undefined) continue;
    if (title.y < row.y + row.height) {
      // within the badges' reach: the title ends before the badge row starts
      expect(title.x + title.width, name).toBeLessThanOrEqual(row.x);
    }
    expect(overlaps(title, row), name).toBe(false);
  }
  return cards;
}

/**
 * How often the routes of different edges cross: a horizontal segment of one and a vertical
 * segment of another, each crossed strictly inside (touching at an end does not count).
 */
export function routeCrossings(graph: ViewGraph): number {
  type Segment = readonly [ViewPoint, ViewPoint];
  const routes = graph.edges.map((edge) => {
    const points = edge.layout?.points ?? [];
    return points.slice(1).map((point, i): Segment => [points[i] as ViewPoint, point]);
  });
  const across = ([a, b]: Segment, [c, d]: Segment) =>
    a.y === b.y &&
    c.x === d.x &&
    Math.min(a.x, b.x) < c.x &&
    c.x < Math.max(a.x, b.x) &&
    Math.min(c.y, d.y) < a.y &&
    a.y < Math.max(c.y, d.y);
  let count = 0;
  for (const [i, route] of routes.entries()) {
    for (const other of routes.slice(i + 1)) {
      for (const s of route) {
        for (const t of other) if (across(s, t) || across(t, s)) count++;
      }
    }
  }
  return count;
}

/** A box no route may run through, named for the failure message. */
export interface KeepOut {
  readonly name: string;
  readonly box: ViewBox;
}

/**
 * No route segment runs through one of the boxes. A route may end on a box's edge or run along
 * it; zero-length segments never count.
 */
export function expectRoutesClearOf(graph: ViewGraph, boxes: readonly KeepOut[]): void {
  const crossings: string[] = [];
  for (const edge of graph.edges) {
    const points = edge.layout?.points ?? [];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      if (a === undefined || b === undefined) continue;
      const segment = {
        x: Math.min(a.x, b.x),
        y: Math.min(a.y, b.y),
        width: Math.abs(a.x - b.x),
        height: Math.abs(a.y - b.y),
      };
      for (const { name, box } of boxes) {
        if (overlaps(segment, box)) {
          crossings.push(`${edge.id} (${a.x},${a.y} → ${b.x},${b.y}) through ${name}`);
        }
      }
    }
  }
  expect(crossings).toEqual([]);
}

/**
 * The text in the headers of a graph's compound element cards: per card its text box
 * (icon, title and meta line) and, with badges, its badge box, as `compoundHeaderBoxes` in
 * src/layout/sizes.ts computes them for the layout.
 */
export function compoundHeaderText(graph: ViewGraph): KeepOut[] {
  return compoundCards(graph).flatMap((card) => {
    const box = card.layout;
    expect(box, card.id).toBeDefined();
    if (box === undefined) return [];
    const badges = graph.badges.filter((badge) => badge.target === card.id);
    return compoundHeaderBoxes(card, badges, box).map((part, i) => ({
      name: `${card.id} ${i === 0 ? "text" : "badges"}`,
      box: part,
    }));
  });
}

/**
 * No route runs through the text in the header of a compound element card: its
 * icon, title and meta line, and its badges (`compoundHeaderText`). Routes may cross the empty
 * part of the header, end on the card's top edge (an edge to the card itself) or run along the
 * outside of its border. Returns the number of compound cards checked.
 */
export function expectRoutesClearOfHeaders(graph: ViewGraph): number {
  expectRoutesClearOf(graph, compoundHeaderText(graph));
  return compoundCards(graph).length;
}

/**
 * The label rows of a graph's group lanes: per lane its label, change chip and badges, as
 * `laneLabelBox` in src/layout/sizes.ts computes them for the layout.
 */
export function laneLabelText(graph: ViewGraph): KeepOut[] {
  return graph.groups.flatMap((group) => {
    const box = group.layout;
    expect(box, group.id).toBeDefined();
    if (box === undefined) return [];
    const badges = graph.badges.filter((badge) => badge.target === group.id);
    return [{ name: `${group.id} label`, box: laneLabelBox(group, badges, box) }];
  });
}

/**
 * No route runs through the label of a group lane: its text, change chip and badges
 * (`laneLabelText`). Routes may cross the empty rest of the band above the lane's members, as
 * they may cross a compound card's header beside its text. Returns the number of lanes
 * checked.
 */
export function expectRoutesClearOfLaneLabels(graph: ViewGraph): number {
  expectRoutesClearOf(graph, laneLabelText(graph));
  return graph.groups.length;
}

/** Compound element cards: nodes with members, except capabilities. */
function compoundCards(graph: ViewGraph): ViewNode[] {
  const parents = new Set(graph.nodes.map((node) => node.parent));
  return graph.nodes.filter((node) => node.kind !== "capability" && parents.has(node.id));
}

/**
 * Where a line may run (2026-11-16): every edge joins two different items of the view (nodes or
 * groups), and never an item and a group or card that holds it, directly or further out (the line
 * would leave the box and end on the border around it). Every badge sits on an item of the view.
 * `what` names the view in a failure.
 */
export function expectEdgeEndsInView(graph: ViewGraph, what: string): void {
  const parents = new Map<string, string>();
  for (const item of [...graph.nodes, ...graph.groups]) {
    const parent = (item as { readonly parent?: string }).parent;
    if (parent !== undefined) parents.set(item.id, parent);
  }
  const items = new Set([...graph.nodes, ...graph.groups].map((item) => item.id));
  const holds = (outer: string, inner: string): boolean => {
    const seen = new Set<string>();
    for (let id = parents.get(inner); id !== undefined && !seen.has(id); id = parents.get(id)) {
      if (id === outer) return true;
      seen.add(id);
    }
    return false;
  };
  const wrong: string[] = [];
  for (const edge of graph.edges) {
    if (!items.has(edge.source) || !items.has(edge.target)) wrong.push(`${edge.id}: missing end`);
    else if (edge.source === edge.target) wrong.push(`${edge.id}: one end`);
    else if (holds(edge.source, edge.target) || holds(edge.target, edge.source)) {
      wrong.push(`${edge.id}: an end holds the other`);
    }
  }
  const targets = new Set([...items, ...graph.edges.map((edge) => edge.id)]);
  for (const badge of graph.badges) {
    if (!targets.has(badge.target)) wrong.push(`${badge.id}: missing target`);
  }
  expect(wrong, what).toEqual([]);
}

/** How far a route's first or last point may lie from its end's border (rounding). */
const END_TOLERANCE = 2;

/**
 * Every route starts on the border of its source's drawn box and ends on its target's (`drawnEnds`:
 * a line to a system's part ends at the system's card), within `END_TOLERANCE` px: no line ends in
 * nothing, inside a box or on a group's border around its end. Returns the routes checked.
 */
export function expectRoutesEndOnTheirBoxes(graph: ViewGraph): number {
  const boxes = new Map<string, ViewBox>();
  for (const item of [...graph.nodes, ...graph.groups]) {
    if (item.layout !== undefined) boxes.set(item.id, item.layout);
  }
  const onBorder = (point: ViewPoint | undefined, box: ViewBox | undefined): boolean => {
    if (point === undefined || box === undefined) return false;
    const t = END_TOLERANCE;
    const inside =
      point.x >= box.x - t &&
      point.x <= box.x + box.width + t &&
      point.y >= box.y - t &&
      point.y <= box.y + box.height + t;
    const toBorder = Math.min(
      Math.abs(point.x - box.x),
      Math.abs(point.x - (box.x + box.width)),
      Math.abs(point.y - box.y),
      Math.abs(point.y - (box.y + box.height)),
    );
    return inside && toBorder <= t;
  };
  const ends = drawnEnds(graph);
  const wrong: string[] = [];
  let routes = 0;
  for (const edge of graph.edges) {
    const points = edge.layout?.points ?? [];
    if (points.length === 0) continue;
    routes++;
    const { source, target } = ends(edge);
    const first = points[0];
    const last = points[points.length - 1];
    if (!onBorder(first, boxes.get(source)) || !onBorder(last, boxes.get(target))) {
      wrong.push(`${edge.id}: ${JSON.stringify([first, last])}`);
    }
  }
  expect(wrong, "routes that do not end on their boxes").toEqual([]);
  return routes;
}
