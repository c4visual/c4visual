/**
 * An orthogonal route on a grid of the drawing's own lines (the centred arrangement, proposed on
 * 2026-11-16, `centred.ts`): the lines run along the edges of the boxes, a clearance away, and
 * through the middle of the gaps between them. A* over that grid with a cost for every bend, for
 * crossing a route laid before and much more for running along one, from a port on one box's
 * side to a port on another's. Deterministic: the grid is sorted, ties break by position and
 * direction, and the work is a count (`GRID_BUDGET`, root invariant 2).
 */

import type { ViewBox, ViewPoint } from "../types";
import { type Segment, simplified, through } from "./geometry";

/** Expansions one `gridRoute` call may make at most. */
export const GRID_BUDGET = 40_000;
/** The distance still to go weighs this much more than the way so far (weighted A*: a good way
 * soon rather than the cheapest after a long search). */
const GREED = 1.5;

/** A route keeps this far from every box it passes. */
const CLEARANCE = 16;
/** Running closer to a card than `CLEARANCE` costs this much per px. */
const NEAR = 4;
/** A bend costs this much length. */
const BEND = 40;
/** Crossing a route laid before costs this much length. */
const CROSSING = 80;
/** Running along a route laid before (closer than `ALONG_GAP`) costs this much per px. */
const ALONG = 6;
const ALONG_GAP = 8;

/** Which side of a box a route leaves or enters by. */
export type Side = "top" | "bottom" | "left" | "right";

export interface Port {
  readonly point: ViewPoint;
  readonly side: Side;
  /** What leaving or entering here costs beyond the way (a side that does not face the other end). */
  readonly cost?: number;
}

export interface GridSurroundings {
  /** Cards: no route runs through them or closer than `CLEARANCE`. */
  readonly cards: readonly ViewBox[];
  /** Header text and lane label rows: no route runs through them. */
  readonly keepOut: readonly ViewBox[];
  /** Routes laid before: crossing one costs `CROSSING`, running along one costs more. */
  readonly routes: readonly Segment[];
  /** Groups that hold neither end: no route runs through them (their edges are grid lines). */
  readonly walls?: readonly ViewBox[];
  /** Further grid lines: the lanes of the gaps between the items (`x` and `y` values). */
  readonly lanes?: { readonly xs: readonly number[]; readonly ys: readonly number[] };
}

export interface GridRoute {
  readonly points: ViewPoint[];
  /** The expansions made. */
  readonly work: number;
  /** The ports the route leaves and enters by (of the candidates). */
  readonly from: Port;
  readonly to: Port;
  /** No way was found within the budget: the plain out-across-in shape (it may cross a card). */
  readonly fallback: boolean;
}

const OUT: Readonly<Record<Side, ViewPoint>> = {
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

/**
 * The point a clearance out of the port, where the route meets the grid; nearer where a heading
 * or another card lies closer in front of the port (a card right below a lane's label row).
 */
function stub(port: Port, boxes: readonly ViewBox[]): ViewPoint {
  const d = OUT[port.side];
  let reach = CLEARANCE;
  for (const box of boxes) {
    const { x, y } = port.point;
    const ahead =
      d.y !== 0
        ? box.x - 2 < x && x < box.x + box.width + 2
          ? d.y < 0
            ? y - (box.y + box.height + 2)
            : box.y - 2 - y
          : -1
        : box.y - 2 < y && y < box.y + box.height + 2
          ? d.x < 0
            ? x - (box.x + box.width + 2)
            : box.x - 2 - x
          : -1;
    if (ahead > 0 && ahead <= CLEARANCE) reach = Math.min(reach, Math.max(2, ahead - 2));
  }
  return { x: port.point.x + d.x * reach, y: port.point.y + d.y * reach };
}

/**
 * The cheapest orthogonal route from one of the ports `from` to one of the ports `to` on the grid
 * of `around`'s boxes (their edges a clearance out, the middle of every gap, the lanes), or a
 * plain out-across-in shape between the first ports when the budget runs out or no way is free.
 * The points run from the chosen `from` port to the chosen `to` port.
 */
export function gridRoute(
  fromPorts: Port | readonly Port[],
  toPorts: Port | readonly Port[],
  around: GridSurroundings,
  budget: number = GRID_BUDGET,
): GridRoute {
  const froms: readonly Port[] = isPort(fromPorts) ? [fromPorts] : fromPorts;
  const tos: readonly Port[] = isPort(toPorts) ? [toPorts] : toPorts;
  const walls = around.walls ?? [];
  const obstacles = [...around.cards, ...around.keepOut];
  const starts = froms.map((port) => stub(port, obstacles));
  const ends = tos.map((port) => stub(port, obstacles));
  const xsSet = new Set<number>([...starts, ...ends].map((p) => p.x));
  const ysSet = new Set<number>([...starts, ...ends].map((p) => p.y));
  for (const box of [...around.cards, ...walls]) {
    xsSet.add(box.x - CLEARANCE);
    xsSet.add(box.x + box.width + CLEARANCE);
    ysSet.add(box.y - CLEARANCE);
    ysSet.add(box.y + box.height + CLEARANCE);
  }
  for (const box of around.keepOut) {
    xsSet.add(box.x - 4);
    xsSet.add(box.x + box.width + 4);
    ysSet.add(box.y - 4);
    ysSet.add(box.y + box.height + 4);
  }
  for (const x of around.lanes?.xs ?? []) xsSet.add(x);
  for (const y of around.lanes?.ys ?? []) ysSet.add(y);
  const middles = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b);
    const result = new Set(sorted);
    for (let i = 1; i < sorted.length; i++) {
      const gap = (sorted[i] as number) - (sorted[i - 1] as number);
      if (gap > 2 * CLEARANCE)
        result.add(Math.round(((sorted[i] as number) + (sorted[i - 1] as number)) / 2));
    }
    return [...result].sort((a, b) => a - b);
  };
  const xs = middles([...xsSet]);
  const ys = middles([...ysSet]);
  const grow = (box: ViewBox, by: number) => ({
    x: box.x - by,
    y: box.y - by,
    width: box.width + 2 * by,
    height: box.height + 2 * by,
  });
  // Through a card, a heading or a wall never; closer to a card than `CLEARANCE` only at a cost.
  const blocked = [
    ...around.cards.map((box) => grow(box, 2)),
    ...around.keepOut.map((box) => grow(box, 2)),
    ...walls.map((box) => grow(box, 2)),
  ];
  const near = [...around.cards, ...walls].map((box) => grow(box, CLEARANCE - 1));
  // What a step along one grid line can meet, gathered once per line (row `y` or column `x`):
  // the blocked and near boxes it may run through, the routes it may cross or run along.
  interface Line {
    readonly blocked: readonly ViewBox[];
    readonly near: readonly ViewBox[];
    readonly routes: readonly Segment[];
  }
  const rows = new Map<number, Line>();
  const columns = new Map<number, Line>();
  const lineAt = (horizontal: boolean, at: number): Line => {
    const cache = horizontal ? rows : columns;
    const known = cache.get(at);
    if (known !== undefined) return known;
    const spans = (box: ViewBox) =>
      horizontal ? box.y < at && at < box.y + box.height : box.x < at && at < box.x + box.width;
    const line = {
      blocked: blocked.filter(spans),
      near: near.filter(spans),
      routes: around.routes.filter(([a, b]) => {
        const vertical = a.x === b.x;
        if (horizontal === !vertical) return Math.abs((horizontal ? a.y : a.x) - at) < ALONG_GAP;
        return horizontal
          ? Math.min(a.y, b.y) < at && at < Math.max(a.y, b.y)
          : Math.min(a.x, b.x) < at && at < Math.max(a.x, b.x);
      }),
    };
    cache.set(at, line);
    return line;
  };
  const inside = (p: ViewPoint) =>
    lineAt(true, p.y).blocked.some((b) => b.x < p.x && p.x < b.x + b.width);
  const free = (a: ViewPoint, b: ViewPoint, line: Line) =>
    !line.blocked.some((box) => through([a, b], box));
  const ix = new Map(xs.map((x, i) => [x, i]));
  const iy = new Map(ys.map((y, i) => [y, i]));
  const dirs = [OUT.top, OUT.bottom, OUT.left, OUT.right];
  const key = (x: number, y: number, d: number) => (y * xs.length + x) * 4 + d;
  const cellOf = (p: ViewPoint) => (iy.get(p.y) as number) * xs.length + (ix.get(p.x) as number);
  // The end cells: a route reaches one moving in any direction but away from its box.
  const endAt = new Map<number, number[]>();
  for (const [i, end] of ends.entries()) {
    const cell = cellOf(end);
    endAt.set(cell, [...(endAt.get(cell) ?? []), i]);
  }
  const g = new Map<number, number>();
  const previous = new Map<number, number>();
  const heap: HeapItem[] = [];
  const push = (f: number, x: number, y: number, d: number) => {
    const item: HeapItem = [f, y, x, d, key(x, y, d)];
    heap.push(item);
    let i = heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (!less(heap[i] as HeapItem, heap[parent] as HeapItem)) break;
      [heap[i], heap[parent]] = [heap[parent] as HeapItem, heap[i] as HeapItem];
      i = parent;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop();
    if (heap.length > 0 && last !== undefined) {
      heap[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < heap.length && less(heap[l] as HeapItem, heap[m] as HeapItem)) m = l;
        if (r < heap.length && less(heap[r] as HeapItem, heap[m] as HeapItem)) m = r;
        if (m === i) break;
        [heap[i], heap[m]] = [heap[m] as HeapItem, heap[i] as HeapItem];
        i = m;
      }
    }
    return top;
  };
  const h = (x: number, y: number) => {
    let best = Number.POSITIVE_INFINITY;
    for (const [i, end] of ends.entries()) {
      const d =
        Math.abs((xs[x] as number) - end.x) +
        Math.abs((ys[y] as number) - end.y) +
        ((tos[i] as Port).cost ?? 0);
      if (d < best) best = d;
    }
    return best;
  };
  const startOf = new Map<number, number>();
  for (const [i, start] of starts.entries()) {
    const sx = ix.get(start.x) as number;
    const sy = iy.get(start.y) as number;
    const d = dirs.indexOf(OUT[(froms[i] as Port).side]);
    const k = key(sx, sy, d);
    const cost = (froms[i] as Port).cost ?? 0;
    if (cost >= (g.get(k) ?? Number.POSITIVE_INFINITY)) continue;
    g.set(k, cost);
    startOf.set(k, i);
    push(cost + GREED * h(sx, sy), sx, sy, d);
  }
  let work = 0;
  let found: { key: number; end: number } | undefined;
  while (heap.length > 0 && work < budget) {
    const item = pop();
    if (item === undefined) break;
    const [f, y, x, d, k] = item;
    const cost = g.get(k) as number;
    if (f > cost + GREED * h(x, y)) continue;
    work++;
    const arrived = (endAt.get(y * xs.length + x) ?? []).find(
      (i) => d !== dirs.indexOf(OUT[(tos[i] as Port).side]),
    );
    if (arrived !== undefined) {
      found = { key: k, end: arrived };
      break;
    }
    const here = { x: xs[x] as number, y: ys[y] as number };
    for (let nd = 0; nd < 4; nd++) {
      const dir = dirs[nd] as ViewPoint;
      // Never straight back.
      if (dir.x === -(dirs[d] as ViewPoint).x && dir.y === -(dirs[d] as ViewPoint).y) continue;
      const nx = x + dir.x;
      const ny = y + dir.y;
      if (nx < 0 || ny < 0 || nx >= xs.length || ny >= ys.length) continue;
      const there = { x: xs[nx] as number, y: ys[ny] as number };
      const ending = endAt.get(ny * xs.length + nx);
      if (ending === undefined && inside(there)) continue;
      const line = dir.y === 0 ? lineAt(true, here.y) : lineAt(false, here.x);
      if (!free(here, there, line)) continue;
      const step = Math.abs(there.x - here.x) + Math.abs(there.y - here.y);
      let extra = nd === d ? 0 : BEND;
      for (const box of line.near) extra += NEAR * overlapLength([here, there], box);
      for (const other of line.routes) {
        if (crossesInside([here, there], other)) extra += CROSSING;
        extra += ALONG * alongLength([here, there], other);
      }
      // Arriving at an end costs that port's own cost (the cheapest port of the cell).
      if (ending !== undefined) extra += Math.min(...ending.map((i) => (tos[i] as Port).cost ?? 0));
      const next = cost + step + extra;
      const nk = key(nx, ny, nd);
      if (next < (g.get(nk) ?? Number.POSITIVE_INFINITY)) {
        g.set(nk, next);
        previous.set(nk, k);
        push(next + GREED * h(nx, ny), nx, ny, nd);
      }
    }
  }
  const round = (p: ViewPoint) => ({ x: Math.round(p.x), y: Math.round(p.y) });
  if (found === undefined) {
    // No way found within the budget: out, across and in, between the first ports.
    const from = froms[0] as Port;
    const to = tos[0] as Port;
    const start = starts[0] as ViewPoint;
    const end = ends[0] as ViewPoint;
    const vertical = from.side === "top" || from.side === "bottom";
    const middle = vertical
      ? { a: { x: start.x, y: (start.y + end.y) / 2 }, b: { x: end.x, y: (start.y + end.y) / 2 } }
      : { a: { x: (start.x + end.x) / 2, y: start.y }, b: { x: (start.x + end.x) / 2, y: end.y } };
    return {
      points: simplified([from.point, start, round(middle.a), round(middle.b), end, to.point]),
      work,
      from,
      to,
      fallback: true,
    };
  }
  const path: ViewPoint[] = [];
  let first = found.key;
  for (let k: number | undefined = found.key; k !== undefined; k = previous.get(k)) {
    const cell = Math.floor(k / 4);
    path.push({ x: xs[cell % xs.length] as number, y: ys[Math.floor(cell / xs.length)] as number });
    first = k;
  }
  path.reverse();
  const from = froms[startOf.get(first) ?? 0] as Port;
  const to = tos[found.end] as Port;
  return { points: simplified([from.point, ...path, to.point]), work, from, to, fallback: false };
}

type HeapItem = [number, number, number, number, number]; // f, y, x, d, key

function isPort(value: Port | readonly Port[]): value is Port {
  return !Array.isArray(value);
}

function less(a: Readonly<HeapItem>, b: Readonly<HeapItem>): boolean {
  for (let i = 0; i < 4; i++) {
    if ((a[i] as number) !== (b[i] as number)) return (a[i] as number) < (b[i] as number);
  }
  return false;
}

/** A vertical and a horizontal segment that cross inside both. */
function crossesInside([a, b]: Segment, [c, d]: Segment): boolean {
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

/** How long a segment runs inside a box. */
function overlapLength([a, b]: Segment, box: ViewBox): number {
  if (a.x === b.x) {
    if (a.x <= box.x || a.x >= box.x + box.width) return 0;
    return Math.max(
      0,
      Math.min(Math.max(a.y, b.y), box.y + box.height) - Math.max(Math.min(a.y, b.y), box.y),
    );
  }
  if (a.y <= box.y || a.y >= box.y + box.height) return 0;
  return Math.max(
    0,
    Math.min(Math.max(a.x, b.x), box.x + box.width) - Math.max(Math.min(a.x, b.x), box.x),
  );
}

/** How far two parallel segments closer than `ALONG_GAP` run side by side. */
function alongLength([a, b]: Segment, [c, d]: Segment): number {
  if (a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) < ALONG_GAP) {
    return Math.max(
      0,
      Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) -
        Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y)),
    );
  }
  if (a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) < ALONG_GAP) {
    return Math.max(
      0,
      Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) -
        Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x)),
    );
  }
  return 0;
}
