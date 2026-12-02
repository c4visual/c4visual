/**
 * Measures of a laid-out context view, for the centred arrangement (proposed on 2026-11-16,
 * `src/layout/centred.ts`) and its comparison with the layered layout: size, crossings, bends,
 * where the focus sits in the drawing, how many line ends each side of the focus carries, labels
 * that touch a card, a group's border or another label, and lines through a card or group they do
 * not connect.
 */

import type { ViewBox, ViewGraph, ViewPoint } from "@c4visual/views";

type Side = "top" | "bottom" | "left" | "right";
type Segment = readonly [ViewPoint, ViewPoint];

export interface ArrangementMeasure {
  readonly width: number;
  readonly height: number;
  readonly crossings: number;
  readonly bends: number;
  /** The focus's centre against the drawing's, as a share of its width and height (0: centred). */
  readonly focusOffset: { readonly x: number; readonly y: number };
  /** Line ends on each side of the focus (a focused group: of its members). */
  readonly sides: Readonly<Record<Side, number>>;
  /** Labels closer than `LABEL_CLEARANCE` to a card, a group's border or another label. */
  readonly labelTouches: readonly string[];
  /** Lines through a card or a group that holds neither of their ends. */
  readonly through: readonly string[];
}

/** The room a label keeps from a box or another label. */
export const LABEL_CLEARANCE = 6;

function segmentsOf(points: readonly ViewPoint[]): Segment[] {
  const result: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as ViewPoint;
    const b = points[i] as ViewPoint;
    if (a.x !== b.x || a.y !== b.y) result.push([a, b]);
  }
  return result;
}

function crosses([a, b]: Segment, [c, d]: Segment): boolean {
  const vertical = a.x === b.x;
  if (vertical === (c.x === d.x)) return false;
  const [v0, v1, h0, h1] = vertical ? [a, b, c, d] : [c, d, a, b];
  return (
    Math.min(h0.x, h1.x) < v0.x &&
    v0.x < Math.max(h0.x, h1.x) &&
    Math.min(v0.y, v1.y) < h0.y &&
    h0.y < Math.max(v0.y, v1.y)
  );
}

function grown(box: ViewBox, by: number): ViewBox {
  return { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by };
}

function overlap(a: ViewBox, b: ViewBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function inside(inner: ViewBox, outer: ViewBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** Whether the segment runs through the inside of `box` (along its edge is fine). */
function through([a, b]: Segment, box: ViewBox): boolean {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const width = Math.abs(a.x - b.x);
  const height = Math.abs(a.y - b.y);
  const inX =
    width === 0 ? box.x < x && x < box.x + box.width : x < box.x + box.width && box.x < x + width;
  const inY =
    height === 0
      ? box.y < y && y < box.y + box.height
      : y < box.y + box.height && box.y < y + height;
  return inX && inY;
}

function onBorder(point: ViewPoint, box: ViewBox): Side | undefined {
  const within = (v: number, from: number, size: number) => v >= from - 1 && v <= from + size + 1;
  if (within(point.x, box.x, box.width)) {
    if (Math.abs(point.y - box.y) <= 1) return "top";
    if (Math.abs(point.y - (box.y + box.height)) <= 1) return "bottom";
  }
  if (within(point.y, box.y, box.height)) {
    if (Math.abs(point.x - box.x) <= 1) return "left";
    if (Math.abs(point.x - (box.x + box.width)) <= 1) return "right";
  }
  return undefined;
}

export function measureArrangement(graph: ViewGraph): ArrangementMeasure {
  const width = graph.layout?.width ?? 0;
  const height = graph.layout?.height ?? 0;
  const parents = new Map<string, string>();
  for (const node of graph.nodes) if (node.parent !== undefined) parents.set(node.id, node.parent);
  const lineage = (id: string) => {
    const result = new Set([id]);
    for (let at = parents.get(id); at !== undefined; at = parents.get(at)) result.add(at);
    return result;
  };
  const routes = graph.edges
    .filter((edge) => edge.layout !== undefined)
    .map((edge) => ({
      edge,
      segments: segmentsOf(edge.layout?.points ?? []),
      points: edge.layout?.points ?? [],
    }));

  let crossings = 0;
  for (let i = 0; i < routes.length; i++)
    for (let j = i + 1; j < routes.length; j++)
      for (const a of routes[i]?.segments ?? [])
        for (const b of routes[j]?.segments ?? []) if (crosses(a, b)) crossings++;
  const bends = routes.reduce((sum, route) => sum + Math.max(0, route.points.length - 2), 0);

  const focus =
    graph.nodes.find((node) => node.emphasis === "focus") ??
    graph.groups.find((group) => group.emphasis === "focus");
  const focusBox = focus?.layout;
  const focusOffset =
    focusBox === undefined || width === 0 || height === 0
      ? { x: 0, y: 0 }
      : {
          x: (focusBox.x + focusBox.width / 2 - width / 2) / width,
          y: (focusBox.y + focusBox.height / 2 - height / 2) / height,
        };
  const sides: Record<Side, number> = { top: 0, bottom: 0, left: 0, right: 0 };
  if (focus !== undefined) {
    const members = graph.nodes.filter((node) => lineage(node.id).has(focus.id));
    for (const { points } of routes) {
      for (const point of [points[0], points[points.length - 1]]) {
        if (point === undefined) continue;
        for (const member of members) {
          const side = member.layout === undefined ? undefined : onBorder(point, member.layout);
          if (side !== undefined) {
            sides[side]++;
            break;
          }
        }
      }
    }
  }

  const labelTouches: string[] = [];
  const labels = graph.edges
    .filter((edge) => edge.layout?.label !== undefined)
    .map((edge) => ({ id: edge.id, box: edge.layout?.label as ViewBox }));
  for (const [i, { id, box }] of labels.entries()) {
    const room = grown(box, LABEL_CLEARANCE);
    for (const node of graph.nodes) {
      const card = node.layout;
      if (card === undefined || inside(room, card)) continue;
      if (overlap(room, card)) labelTouches.push(`${id} ~ ${node.id}`);
    }
    for (const group of graph.groups) {
      const lane = group.layout;
      if (lane === undefined || inside(room, lane)) continue;
      if (overlap(room, lane)) labelTouches.push(`${id} ~ ${group.id}`);
    }
    for (const other of labels.slice(i + 1))
      if (overlap(room, other.box)) labelTouches.push(`${id} ~ ${other.id}`);
  }

  const through_: string[] = [];
  for (const { edge, segments } of routes) {
    const own = new Set([...lineage(edge.source), ...lineage(edge.target)]);
    for (const item of [...graph.nodes, ...graph.groups]) {
      if (own.has(item.id) || item.layout === undefined) continue;
      const box = item.layout;
      if (segments.some((segment) => through(segment, box)))
        through_.push(`${edge.id} > ${item.id}`);
    }
  }
  return {
    width,
    height,
    crossings,
    bends,
    focusOffset,
    sides,
    labelTouches,
    through: through_,
  };
}
