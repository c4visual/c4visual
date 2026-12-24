/**
 * Plane geometry of orthogonal routes, shared by every pass over the routes (`backtracks.ts`,
 * `header-detours.ts`, `shortcuts.ts`, `trunks.ts`, `labels.ts`), by `layout-view.ts`, which runs
 * them, and by the centred arrangement (`centred.ts`, `grid-route.ts`): segments, boxes and how
 * they meet.
 */

import type { ViewBox, ViewPoint } from "../types";

export type Segment = readonly [ViewPoint, ViewPoint];

/** The enclosing item of every item that has one (a node's parent node or group). */
export type Parents = ReadonlyMap<string, string>;

/** Two parallel runs of different routes stay at least this far apart. */
export const ROUTE_GAP = 10;

/** The items around `id`, the nearest first. */
export function ancestors(id: string, parents: Parents): string[] {
  const result: string[] = [];
  for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) {
    result.push(parent);
  }
  return result;
}

export function grown(box: ViewBox, by: number): ViewBox {
  return { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by };
}

/** The route's segments, without those of no length. */
export function segmentsOf(points: readonly ViewPoint[]): Segment[] {
  const segments: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a !== undefined && b !== undefined && (a.x !== b.x || a.y !== b.y)) segments.push([a, b]);
  }
  return segments;
}

export function length([a, b]: Segment): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Whether the segment runs through the inside of `box` (along its edge is fine). */
export function through([a, b]: Segment, box: ViewBox): boolean {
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

export function overlap(a: ViewBox, b: ViewBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether `inner` lies wholly inside `outer` (their edges may touch). */
export function within(inner: ViewBox, outer: ViewBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

/** Shortest distance from a box to a segment (0 when they touch or cross). */
export function distance(box: ViewBox, [a, b]: Segment): number {
  const dx = Math.max(0, box.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - (box.x + box.width));
  const dy = Math.max(0, box.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - (box.y + box.height));
  return Math.hypot(dx, dy);
}

/** Shortest distance from a box to an orthogonal route (0 when they touch or cross). */
export function distanceToRoute(box: ViewBox, points: readonly ViewPoint[]): number {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a !== undefined && b !== undefined) best = Math.min(best, distance(box, [a, b]));
  }
  return best;
}

/** Two parallel segments closer than `gap` that share some of their extent. */
export function alongside([a, b]: Segment, [c, d]: Segment, gap: number = ROUTE_GAP): boolean {
  if (a.x === b.x && c.x === d.x) {
    if (Math.abs(a.x - c.x) >= gap) return false;
    return Math.min(a.y, b.y) < Math.max(c.y, d.y) && Math.min(c.y, d.y) < Math.max(a.y, b.y);
  }
  if (a.y === b.y && c.y === d.y) {
    if (Math.abs(a.y - c.y) >= gap) return false;
    return Math.min(a.x, b.x) < Math.max(c.x, d.x) && Math.min(c.x, d.x) < Math.max(a.x, b.x);
  }
  return false;
}

/**
 * A vertical and a horizontal segment that cross inside both (touching ends do not count). The
 * inner loop of `gridRoute` calls it for every step beside every route: keep it cheap (no nested
 * arrays, the parallel case first).
 */
export function crosses([a, b]: Segment, [c, d]: Segment): boolean {
  const vertical = a.x === b.x;
  if (vertical === (c.x === d.x)) return false;
  const [v0, v1, h0, h1] = vertical ? [a, b, c, d] : [c, d, a, b];
  if (h0.y !== h1.y) return false;
  return (
    Math.min(h0.x, h1.x) < v0.x &&
    v0.x < Math.max(h0.x, h1.x) &&
    Math.min(v0.y, v1.y) < h0.y &&
    h0.y < Math.max(v0.y, v1.y)
  );
}

/**
 * The route without points of no length and without points in the middle of a straight run
 * (also where it ran on and came back along the same line).
 */
export function simplified(points: readonly ViewPoint[]): ViewPoint[] {
  const result: ViewPoint[] = [];
  for (const point of points) {
    for (;;) {
      const last = result[result.length - 1];
      if (last !== undefined && last.x === point.x && last.y === point.y) {
        result.pop();
        continue;
      }
      const before = result[result.length - 2];
      if (
        before !== undefined &&
        last !== undefined &&
        ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))
      ) {
        result.pop();
        continue;
      }
      break;
    }
    result.push(point);
  }
  return result;
}
