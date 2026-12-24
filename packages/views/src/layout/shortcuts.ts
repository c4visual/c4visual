/**
 * The short way (cleaner lines): ELK leads an edge
 * between items in different groups or levels through ports on the groups' borders, and where a
 * group lies in the way it runs around the group's outside, often far around (the ERP to the MES
 * around the right end of the level-4 band; a department's line down the band's side). Groups and
 * lanes are backgrounds: a line may cross their empty area (never their label row, nor a card's
 * header text). `shortcutRoutes` replaces such a route by the shortest of a few
 * plain shapes that keeps its ends on the same sides of the same boxes:
 *
 * - one straight run, where the two ends face each other (a drop from the source's bottom straight
 *   into the target's top, anywhere both sides overlap);
 * - out, across and in (`V-H-V` or `H-V-H`) from the route's own ends, the run across at any
 *   height (width) between them;
 * - out and in with one bend, where the route leaves along one axis and arrives along the other.
 *
 * A shape is taken only where it runs through no card (other than the route's own ends and the
 * cards that hold them), no header text or lane label row, along no other route closer than
 * `ROUTE_GAP` (labels are no obstacle: `labels.ts` puts every label on its line afterwards); of those the
 * one with the lowest score (`length + BEND × bends + CROSSING × crossings`). It replaces the route
 * only when that score is at least `MIN_GAIN` lower: a shape may cross more routes where it saves
 * more than `CROSSING` per crossing (lines round two, 2026-11-16; before, it crossed no more).
 * The routes are taken in id order, each against the routes as they run by then, and the
 * pass weighs at most `budget` candidates (`SHORTCUT_BUDGET`): a count, never time, so the layout
 * stays deterministic (root invariant 2).
 */

import { compareStrings } from "../compare";
import type { ViewBox, ViewPoint } from "../types";
import {
  alongside,
  ancestors,
  crosses,
  grown,
  length,
  overlap,
  type Parents,
  type Segment,
  segmentsOf,
  through,
} from "./geometry";
import type { ElkRoute } from "./header-detours";
import { freePlaceOnLine } from "./labels";

/** Candidate shapes one `shortcutRoutes` call may weigh at most (each checked against the view). */
export const SHORTCUT_BUDGET = 60_000;

/** A bend costs this much length: a route with fewer bends is preferred at equal length. */
const BEND = 24;
/** A shortcut must save at least this much (`length + BEND × bends + CROSSING × crossings`). */
const MIN_GAIN = 32;
/**
 * A crossing of another route costs this much length (lines round two, 2026-11-16): a line that
 * runs far around a band takes the short way across it even where that crosses a line or two
 * (the line from the external group down into the level-4 band, not around the band's outside).
 */
const CROSSING = 160;
/** Running through another route's label counts as this many crossings. */
const LABEL_CROSSINGS = 1;
/** Cards, labels and keep-out boxes are passed at least this far away. */
const CLEARANCE = 6;
/** The first and the last run of a shape are at least this long (out of and into a box). */
const MIN_LEG = 14;
/** Candidate positions of a run across, and of a straight drop, lie on this grid. */
const STEP = 8;
/** Positions along a box's side a shortcut may leave or enter it at, besides ELK's own. */
const SIDE_POSITIONS = 16;
/** Heights of each run across a five-run shape may take (`levels`). */
const LEVELS = 4;
/** How far beyond its ends a five-run shape may run on (`columnsAround`). */
const SPREAD = 160;
/** Passes over the routes: the second gives the routes another try that found every way taken. */
const PASSES = 2;

export interface ShortcutSurroundings {
  /** Every drawn node and group box by id (compound cards as drawn). */
  readonly boxes: ReadonlyMap<string, ViewBox>;
  /** The ids of the boxes a route may not cross (nodes; collapsed groups). */
  readonly solid: ReadonlySet<string>;
  /** Header text and badge boxes, lane label rows: no route crosses them. */
  readonly keepOut: readonly ViewBox[];
  /** The label box of every edge that has one, by edge id. */
  readonly labels: ReadonlyMap<string, ViewBox>;
  /** How far a label lies beside its route (ELK's `elk.spacing.edgeLabel`). */
  readonly labelGap: number;
  readonly parents: Parents;
  /** The drawing's size: a moved label stays inside it. */
  readonly bounds: { readonly width: number; readonly height: number };
}

export interface Shortcuts {
  readonly routes: ElkRoute[];
  /** The label boxes, moved with the routes that got a shortcut. */
  readonly labels: Map<string, ViewBox>;
  /** The candidates weighed. */
  readonly work: number;
}

export function shortcutRoutes(
  routes: readonly ElkRoute[],
  around: ShortcutSurroundings,
  budget: number = SHORTCUT_BUDGET,
): Shortcuts {
  const current = routes.map((route) => ({ ...route, points: [...route.points] }));
  const labels = new Map(around.labels);
  let work = 0;
  // The longest detours first (by how much longer than the distance between their ends they
  // run), then by id; a second pass gives the routes that found every way taken another try.
  const excess = (points: readonly ViewPoint[]) => {
    const first = points[0];
    const last = points[points.length - 1];
    if (first === undefined || last === undefined) return 0;
    return cost(points) - Math.abs(last.x - first.x) - Math.abs(last.y - first.y);
  };
  const order = current
    .map((route, index) => ({ id: route.id, index, excess: excess(route.points) }))
    .sort((a, b) => b.excess - a.excess || compareStrings(a.id, b.id));
  for (let pass = 0; pass < PASSES; pass++) {
    let changed = false;
    for (const { index } of order) {
      if (work >= budget) break;
      const route = current[index] as ElkRoute;
      const found = shortcut(route, index, current, labels, around, budget - work);
      work += found.work;
      if (found.points === undefined) continue;
      current[index] = { ...route, points: found.points };
      if (found.label !== undefined) labels.set(route.id, found.label);
      changed = true;
    }
    if (!changed) break;
  }
  return { routes: current, labels, work };
}

function shortcut(
  route: ElkRoute,
  index: number,
  routes: readonly ElkRoute[],
  labels: ReadonlyMap<string, ViewBox>,
  around: ShortcutSurroundings,
  budget: number,
): { points?: ViewPoint[]; label?: ViewBox; work: number } {
  const points = route.points;
  const p0 = points[0];
  const p1 = points[1];
  const pm = points[points.length - 2];
  const pn = points[points.length - 1];
  if (p0 === undefined || p1 === undefined || pm === undefined || pn === undefined)
    return { work: 0 };
  // A route with one bend or two is already the short way between its ends.
  if (points.length < 5) return { work: 0 };
  // Only an orthogonal route is replaced by an orthogonal shape.
  if (segmentsOf(points).some(([a, b]) => a.x !== b.x && a.y !== b.y)) return { work: 0 };
  const oldCost = cost(points);
  // Nothing to gain: no shape is shorter than the distance between the ends.
  if (oldCost - (Math.abs(pn.x - p0.x) + Math.abs(pn.y - p0.y)) < MIN_GAIN) return { work: 0 };

  const source = around.boxes.get(route.source);
  const target = around.boxes.get(route.target);
  if (source === undefined || target === undefined) return { work: 0 };
  const own = new Set([route.source, route.target]);
  const holders = new Set([
    ...ancestors(route.source, around.parents),
    ...ancestors(route.target, around.parents),
  ]);
  const obstacles: ViewBox[] = [];
  for (const [id, box] of around.boxes) {
    if (!around.solid.has(id) || holders.has(id)) continue;
    // The route's own ends: never through their inside (it leaves and enters on their border).
    obstacles.push(own.has(id) ? box : grown(box, CLEARANCE));
  }
  for (const box of around.keepOut) obstacles.push(grown(box, 2));
  const label = labels.get(route.id);
  // Other labels are no hard obstacle (every label is placed on its line afterwards, `labels.ts`),
  // but running through one counts as `LABEL_CROSSINGS` crossings: it may lose its place.
  const otherLabels = [...labels]
    .filter(([id]) => id !== route.id)
    .map(([id, box]) => ({ id, box, near: grown(box, CLEARANCE) }));
  const others = routes.filter((_, i) => i !== index).flatMap((other) => segmentsOf(other.points));
  const labelObstacles = [
    ...[...around.boxes]
      .filter(([id]) => around.solid.has(id) && !holders.has(id))
      .map(([, box]) => box),
    ...around.keepOut,
    ...[...labels].filter(([id]) => id !== route.id).map(([, box]) => box),
  ];

  const vertical = (a: ViewPoint, b: ViewPoint) => a.x === b.x;
  const startV = vertical(p0, p1);
  const endV = vertical(pm, pn);
  const out = startV ? Math.sign(p1.y - p0.y) : Math.sign(p1.x - p0.x);
  const into = endV ? Math.sign(pn.y - pm.y) : Math.sign(pn.x - pm.x);
  if (out === 0 || into === 0) return { work: 0 };

  const crossingsOf = (shape: readonly ViewPoint[]) => {
    let crossings = 0;
    for (const segment of segmentsOf(shape)) {
      for (const other of others) if (crosses(segment, other)) crossings++;
      for (const other of otherLabels)
        if (through(segment, other.near)) crossings += LABEL_CROSSINGS;
    }
    return crossings;
  };
  const free = (segment: Segment) =>
    !obstacles.some((box) => through(segment, box)) &&
    !others.some((other) => alongside(segment, other));
  const oldCrossings = crossingsOf(points);
  let work = 0;
  let best: { points: ViewPoint[]; label?: ViewBox; crossings: number; cost: number } | undefined;
  /**
   * The labels of other routes the shape runs through, each moved to a free place beside its own
   * route; undefined when one of them finds none (the shape would leave it nowhere to go). A check
   * only: the places are not kept, `placeLabels` (`labels.ts`) puts every label on its line
   * after the routes are final.
   */
  const moveLabels = (shape: readonly ViewPoint[]): Map<string, ViewBox> | undefined => {
    const segments = segmentsOf(shape);
    const moved = new Map<string, ViewBox>();
    for (const other of otherLabels) {
      if (!segments.some((segment) => through(segment, other.near))) continue;
      const owner = routes.find((candidate) => candidate.id === other.id);
      if (owner === undefined) return undefined;
      const blocking = [
        ...[...around.boxes].filter(([id]) => around.solid.has(id)).map(([, box]) => box),
        ...around.keepOut,
        ...[...labels].filter(([id]) => id !== other.id).map(([, box]) => box),
        ...moved.values(),
      ];
      const lines = [
        ...routes
          .filter((candidate, i) => i !== index && candidate.id !== other.id)
          .flatMap((candidate) => segmentsOf(candidate.points)),
        ...segments,
      ];
      const place =
        labelBeside(owner.points, other.box, blocking, lines, around) ??
        freePlaceOnLine(owner.points, other.box, blocking, lines, {
          gap: around.labelGap,
          bounds: around.bounds,
        });
      if (place === undefined) return undefined;
      moved.set(other.id, place);
    }
    return moved;
  };
  /** Weighs a shape whose runs are known to be free. */
  const consider = (shape: ViewPoint[]) => {
    const shapeCost = cost(shape);
    if (shapeCost > oldCost - MIN_GAIN) return;
    const crossings = crossingsOf(shape);
    // A crossing more is worth it only where the shape saves more than `CROSSING` for it.
    const score = shapeCost + CROSSING * crossings;
    if (score > oldCost + CROSSING * oldCrossings - MIN_GAIN) return;
    if (best !== undefined && score >= best.cost + CROSSING * best.crossings) return;
    let placed: ViewBox | undefined;
    // The route's own label must still find room beside the new shape.
    if (label !== undefined) {
      placed = labelBeside(shape, label, labelObstacles, others, around);
      if (placed === undefined) return;
    }
    // So must the labels of other routes it runs through.
    if (moveLabels(shape) === undefined) return;
    best = { points: shape, crossings, cost: shapeCost, ...(placed ? { label: placed } : {}) };
  };

  if (startV === endV && out === into) {
    // Out, across and in: along y for a route that leaves and arrives vertically, along x (the
    // same, transposed) for one that leaves and arrives sideways.
    const t = startV ? (point: ViewPoint) => point : swap;
    const [s0, sn, from, to] = [t(p0), t(pn), boxOn(source, startV), boxOn(target, startV)];
    if ((sn.y - s0.y) * out < 2 * MIN_LEG) return { work: 0 };
    const back = (shape: ViewPoint[]) => shape.map(t);
    const freeT = (a: ViewPoint, b: ViewPoint) => {
      work++;
      return free([t(a), t(b)]);
    };
    const starts = positions(from, s0.x);
    const ends = positions(to, sn.x);
    // How far a leg can run from its end: the first y it is blocked at (binary steps on the grid).
    const reach = (x: number, y0: number, direction: number, limit: number): number => {
      let y = y0;
      for (
        let next = y0 + direction * STEP;
        (limit - next) * direction >= 0;
        next += direction * STEP
      ) {
        if (work >= budget) break;
        if (!freeT({ x, y: y0 }, { x, y: next })) break;
        y = next;
      }
      return y;
    };
    const startReach = new Map(starts.map((x) => [x, reach(x, s0.y, out, sn.y)]));
    const endReach = new Map(ends.map((x) => [x, reach(x, sn.y, -out, s0.y)]));
    for (const xs of starts) {
      const down = startReach.get(xs) as number;
      for (const xt of ends) {
        if (work >= budget) break;
        const up = endReach.get(xt) as number;
        if (xs === xt) {
          // One straight run, where both ends face each other: the leg reaches the last grid
          // point before the end (`reach` steps on the grid and never passes it), and the whole
          // run is free.
          if ((sn.y - down) * out < STEP && freeT({ x: xs, y: s0.y }, { x: xs, y: sn.y }))
            consider(
              back([
                { x: xs, y: s0.y },
                { x: xs, y: sn.y },
              ]),
            );
          continue;
        }
        // The run across lies where both legs reach, at least `MIN_LEG` from either end.
        const first = s0.y + out * MIN_LEG;
        const last = sn.y - out * MIN_LEG;
        const lo = out > 0 ? Math.max(first, up) : Math.max(last, down);
        const hi = out > 0 ? Math.min(last, down) : Math.min(first, up);
        // Nearest the target first: a line drops from its source and turns above its target.
        const ys: number[] = [];
        for (let y = out > 0 ? hi : lo; y >= lo && y <= hi; y -= out * STEP) ys.push(y);
        for (const y of ys) {
          if (work >= budget) break;
          if (!freeT({ x: xs, y }, { x: xt, y })) continue;
          if (!freeT({ x: xs, y: s0.y }, { x: xs, y }) || !freeT({ x: xt, y }, { x: xt, y: sn.y }))
            continue;
          consider(
            back([
              { x: xs, y: s0.y },
              { x: xs, y },
              { x: xt, y },
              { x: xt, y: sn.y },
            ]),
          );
          break;
        }
      }
    }
    if (best === undefined) {
      // Out, across, on, across and in, from the route's own ends: where neither leg reaches the
      // other's height, a run on at some x between the farthest each leg reaches.
      const xs = s0.x;
      const xt = sn.x;
      const down = startReach.get(xs) as number;
      const up = endReach.get(xt) as number;
      const firsts = levels(s0.y + out * MIN_LEG, down, -out);
      const lasts = levels(sn.y - out * MIN_LEG, up, out);
      const columns = columnsAround(xs, xt);
      for (const y1 of firsts) {
        for (const y2 of lasts) {
          if ((y2 - y1) * out < MIN_LEG) continue;
          for (const xm of columns) {
            if (work >= budget) break;
            if (xm === xs || xm === xt) continue;
            if (!freeT({ x: xm, y: y1 }, { x: xm, y: y2 })) continue;
            if (!freeT({ x: xs, y: y1 }, { x: xm, y: y1 })) continue;
            if (!freeT({ x: xm, y: y2 }, { x: xt, y: y2 })) continue;
            consider(
              back([
                { x: xs, y: s0.y },
                { x: xs, y: y1 },
                { x: xm, y: y1 },
                { x: xm, y: y2 },
                { x: xt, y: y2 },
                { x: xt, y: sn.y },
              ]),
            );
            break;
          }
        }
      }
    }
  } else if (startV !== endV) {
    // Out and in with one bend.
    const corner = startV ? { x: p0.x, y: pn.y } : { x: pn.x, y: p0.y };
    const away = startV ? Math.sign(corner.y - p0.y) : Math.sign(corner.x - p0.x);
    const towards = startV ? Math.sign(pn.x - corner.x) : Math.sign(pn.y - corner.y);
    work++;
    if (away === out && towards === into && free([p0, corner]) && free([corner, pn]))
      consider([p0, corner, pn]);
  }
  if (best === undefined) return { work };
  return best.label === undefined
    ? { points: best.points, work }
    : { points: best.points, label: best.label, work };
}

/**
 * Up to `LEVELS` heights of a run across, from `reach` (as far as a leg gets) back towards `from`
 * (`direction`), on the grid; none when the leg does not get `from` far.
 */
function levels(from: number, reach: number, direction: number): number[] {
  const result: number[] = [];
  for (let y = reach; (y - from) * direction <= 0 && result.length < LEVELS; y += direction * STEP)
    result.push(y);
  return result;
}

/**
 * The x of a run on between two runs across: between the two ends first (nearest the middle),
 * then outwards on both sides, up to `SPREAD` beyond them, on the grid.
 */
function columnsAround(a: number, b: number): number[] {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const middle = Math.round((lo + hi) / 2 / STEP) * STEP;
  const result: number[] = [];
  for (let d = 0; middle - d >= lo - SPREAD || middle + d <= hi + SPREAD; d += STEP) {
    if (middle - d >= lo - SPREAD) result.push(middle - d);
    if (d > 0 && middle + d <= hi + SPREAD) result.push(middle + d);
  }
  return result;
}

/** The point with x and y swapped (a sideways route, handled as a vertical one). */
function swap(point: ViewPoint): ViewPoint {
  return { x: point.y, y: point.x };
}

/** The box, transposed when the route leaves it sideways (`vertical` false). */
function boxOn(box: ViewBox, vertical: boolean): ViewBox {
  return vertical ? box : { x: box.y, y: box.x, width: box.height, height: box.width };
}

/**
 * Where a route may leave or enter a box's side: its own point first, then the grid along the
 * side (`STEP`, `MIN_LEG` in from the corners), at most `SIDE_POSITIONS` evenly spread.
 */
function positions(box: ViewBox, own: number): number[] {
  const from = box.x + MIN_LEG;
  const to = box.x + box.width - MIN_LEG;
  const all: number[] = [];
  for (let x = Math.ceil(from / STEP) * STEP; x <= to; x += STEP) all.push(x);
  const every = Math.max(1, Math.ceil(all.length / SIDE_POSITIONS));
  return [own, ...all.filter((x, i) => i % every === 0 && x !== own)];
}

/**
 * A free place for `label` beside a run of `shape`, the longest run first, its middle first, else
 * undefined. A place is free where it overlaps no obstacle and no other route runs through it.
 */
function labelBeside(
  shape: readonly ViewPoint[],
  label: ViewBox,
  obstacles: readonly ViewBox[],
  routes: readonly Segment[],
  around: Pick<ShortcutSurroundings, "labelGap" | "bounds">,
): ViewBox | undefined {
  const gap = around.labelGap;
  const { width, height } = around.bounds;
  const runs = segmentsOf(shape).sort((a, b) => length(b) - length(a));
  for (const [a, b] of runs) {
    const places: ViewBox[] = [];
    if (a.x === b.x) {
      const top = Math.min(a.y, b.y);
      const bottom = Math.max(a.y, b.y);
      if (bottom - top < label.height) continue;
      for (const y of along(top, bottom, label.height)) {
        places.push({ ...label, x: a.x + gap, y });
        places.push({ ...label, x: a.x - gap - label.width, y });
      }
    } else {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      if (right - left < label.width) continue;
      for (const x of along(left, right, label.width)) {
        places.push({ ...label, x, y: a.y - gap - label.height });
        places.push({ ...label, x, y: a.y + gap });
      }
    }
    for (const place of places) {
      if (place.x < 0 || place.y < 0) continue;
      if (place.x + place.width > width || place.y + place.height > height) continue;
      if (obstacles.some((box) => overlap(place, box))) continue;
      if (routes.some((segment) => through(segment, grown(place, CLEARANCE)))) continue;
      return place;
    }
  }
  return undefined;
}

/**
 * Where a box `size` long lies along a run from `from` to `to`: the middle first, then a step
 * at a time towards both ends, alternately (`STEP` × 2).
 */
function along(from: number, to: number, size: number): number[] {
  const middle = Math.round((from + to - size) / 2);
  const result = [middle];
  for (let d = STEP * 2; middle - d >= from || middle + d + size <= to; d += STEP * 2) {
    if (middle - d >= from) result.push(middle - d);
    if (middle + d + size <= to) result.push(middle + d);
  }
  return result;
}

/** A route's length plus `BEND` per bend. */
function cost(points: readonly ViewPoint[]): number {
  const segments = segmentsOf(points);
  return segments.reduce((sum, segment) => sum + length(segment), 0) + BEND * (segments.length - 1);
}
