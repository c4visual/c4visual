/**
 * Routes that ELK leads down, across, back up and across again before they go on down:
 * an edge into a group or compound from outside enters it through a port on its top, and where
 * the group's top lies above the layer the route came down to (the source on the group's own
 * layer, L2 of the MES by ISA-95 level, Expert: the Stammdaten objects to the MES), or ELK placed
 * the edge's dummy nodes on both sides of such a port (Stammdaten map of every object, Key user),
 * the route climbs back to that port and comes down again. `withoutBacktracks` cuts such a loop
 * off where the route first turned: it goes on across at that height to where it comes back down.
 *
 * ELK also leads an edge it reversed to break a cycle (CRM → ERP and ERP → CRM, between two
 * children of one parent) out of the far side of its source, a stub away from its target, and
 * past its source the other way; or past its target and back into its near side. When turning
 * the edge for ELK makes the view larger (`settledRun`), `withoutStubs` lets such a route leave
 * or reach the card from its side instead, at half its height.
 */

import type { ViewBox, ViewPoint } from "../types";

/**
 * The route without its loops: wherever it runs along `a → b` vertically, `b → c` across,
 * `c → d` back the other way, `d → e` across and then on from `e` past `b`'s height, it runs
 * across from `b` to `e`'s column at `b`'s height instead. A cut is made only where the new run
 * across passes through none of the `obstacles` (nodes the route does not end in, edge labels).
 * Points on a straight line are merged first. A route without loops is returned as it is.
 */
export function withoutBacktracks(
  points: readonly ViewPoint[],
  obstacles: readonly ViewBox[],
): readonly ViewPoint[] {
  let route = straightened(points);
  let cut = false;
  for (let i = 0; i + 5 < route.length; ) {
    const [a, b, c, d, e, f] = route.slice(i, i + 6) as [
      ViewPoint,
      ViewPoint,
      ViewPoint,
      ViewPoint,
      ViewPoint,
      ViewPoint,
    ];
    const direction = Math.sign(b.y - a.y);
    const loop =
      direction !== 0 &&
      a.x === b.x &&
      b.y === c.y &&
      c.x === d.x &&
      Math.sign(d.y - c.y) === -direction &&
      d.y === e.y &&
      e.x === f.x &&
      Math.sign(f.y - b.y) === direction;
    const across: ViewPoint = { x: e.x, y: b.y };
    if (loop && !obstacles.some((box) => through(b, across, box))) {
      route = straightened([...route.slice(0, i + 2), across, ...route.slice(i + 5)]);
      cut = true;
      continue;
    }
    i++;
  }
  return cut ? route : points;
}

/** What `withoutStubs` needs to know about a route besides its points. */
export interface RouteSurroundings {
  /** The boxes of the route's first and last node, as drawn. */
  readonly source: ViewBox | undefined;
  readonly target: ViewBox | undefined;
  /** What a new part of the route may not run through: other nodes, edge labels. */
  readonly obstacles: readonly ViewBox[];
  /** The route's label, which stays at most `labelGap` beside it. */
  readonly label: ViewBox | undefined;
  readonly labelGap: number;
}

/**
 * The route without a stub at either end: where it leaves its source on one side (top or bottom),
 * runs a short way off, across past the source and then back past the source's other side, it
 * leaves the source's side facing that run instead, at half the source's height; the same for a
 * route that runs past its target, across and back into it. Not where the new part would run
 * through an obstacle or leave the label further than `labelGap` from the route.
 */
export function withoutStubs(
  points: readonly ViewPoint[],
  around: RouteSurroundings,
): readonly ViewPoint[] {
  const start = withoutStartStub(straightened(points), around.source, around) ?? points;
  const end = withoutStartStub(straightened(start).reverse(), around.target, around);
  return end === undefined ? start : end.reverse();
}

function withoutStartStub(
  route: readonly ViewPoint[],
  box: ViewBox | undefined,
  around: RouteSurroundings,
): ViewPoint[] | undefined {
  const [p0, p1, p2, p3] = route;
  if (box === undefined || p0 === undefined || p1 === undefined) return undefined;
  if (p2 === undefined || p3 === undefined) return undefined;
  const away = Math.sign(p1.y - p0.y);
  const shape =
    away !== 0 &&
    p0.x === p1.x &&
    p1.y === p2.y &&
    p2.x === p3.x &&
    Math.sign(p3.y - p2.y) === -away &&
    (away > 0
      ? p1.y > box.y + box.height && p3.y < box.y
      : p1.y < box.y && p3.y > box.y + box.height);
  const left = p2.x < box.x;
  if (!shape || (!left && p2.x <= box.x + box.width)) return undefined;
  const y = Math.round(box.y + box.height / 2);
  const side = { x: left ? box.x : box.x + box.width, y };
  const turn = { x: p2.x, y };
  if (around.obstacles.some((obstacle) => through(side, turn, obstacle))) return undefined;
  const next = straightened([side, turn, ...route.slice(3)]);
  if (around.label !== undefined && distanceToRoute(around.label, next) > around.labelGap)
    return undefined;
  return next;
}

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

/**
 * The route without points in the middle of a straight run one way (or on the point before
 * them); a run that goes back on itself keeps its turn.
 */
function straightened(points: readonly ViewPoint[]): ViewPoint[] {
  const route: ViewPoint[] = [];
  for (const point of points) {
    const last = route[route.length - 1];
    const before = route[route.length - 2];
    if (last !== undefined && last.x === point.x && last.y === point.y) continue;
    if (before !== undefined && last !== undefined && onwards(before, last, point)) route.pop();
    route.push(point);
  }
  return route;
}

/** `b` lies on the straight run from `a` to `c`, which goes one way. */
function onwards(a: ViewPoint, b: ViewPoint, c: ViewPoint): boolean {
  if (a.x === b.x && b.x === c.x) return Math.sign(b.y - a.y) === Math.sign(c.y - b.y);
  if (a.y === b.y && b.y === c.y) return Math.sign(b.x - a.x) === Math.sign(c.x - b.x);
  return false;
}

/** Whether the segment `a → b` runs through the inside of `box` (along its edge is fine). */
function through(a: ViewPoint, b: ViewPoint, box: ViewBox): boolean {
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
