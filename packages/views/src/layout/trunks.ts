/**
 * Trunks (lines round two): several lines that end on
 * the same side of the same box came in side by side, four or five strands a line spacing apart
 * into the top of the CRM or the ERP. Lines of one look that end on one side of one box now run
 * as one trunk: they join as far from the box as they all head straight for it, run on as one line
 * and reach the box at one point, with one head where their heads were; they split where they
 * come from different directions, close to their other ends. The same for lines that leave a box
 * on one side.
 *
 * Only lines that look the same join (the drawn look: tone, dashes, a removed comparison line)
 * and only lines with a head at that end or none (`TrunkEnds`): a trunk never mixes a head with a
 * line that has none. A line of another kind that ends between two members on the same side
 * splits them into neighbouring groups. The join lies on the grid (`STEP`) between `MIN_TRUNK`
 * from the box and as far as every member comes steadily towards the box on its way (no turn back
 * away from it); the farthest free join is taken. Free: the run across where they join and the
 * trunk pass no card (other than the box and the cards that hold it), no header text or lane label
 * row, run along no box's border and no other line closer than `ROUTE_GAP`, cross no more lines
 * than the strands they replace, and every member with a label keeps a stretch of its own long
 * enough for the label on its line (`labels.ts` places it there). The trunk lies on one of the
 * members' own runs: the one that crosses the fewest lines, then the one nearest their middle.
 * The work is a count (`TRUNK_BUDGET`), never time (root invariant 2).
 */

import type { ViewBox, ViewPoint } from "../types";
import {
  alongside,
  ancestors,
  crosses,
  grown,
  type Parents,
  type Segment,
  segmentsOf,
  simplified,
  through,
} from "./geometry";
import type { ElkRoute } from "./header-detours";

/** The candidate joins one `joinTrunks` call may weigh at most. */
export const TRUNK_BUDGET = 20_000;

/** A trunk runs at least this long from the box to where its lines join. */
const MIN_TRUNK = 16;
/**
 * Lines whose ends lie at most this far apart run side by side (the line spacing is 14–16 px);
 * lines farther apart come from different directions and stay apart.
 */
const STRAND_GAP = 24;
/** Where a member turned shortly before the join, it runs at least this far down to it. */
const MIN_JOG = 12;
/** Joins lie on this grid, counted from the box. */
const STEP = 8;
/** At most this many heights are weighed per group, the farthest first. */
const HEIGHTS = 48;
/** A label on a stretch of its own keeps this far from where the stretch ends (and its head). */
const LABEL_MARGIN = 16;
/** Header text and lane label rows: the new runs keep this far away. */
const HEADING_GAP = 6;
/** The run across where lines join keeps this far from a box's top or bottom border. */
const BORDER_GAP = 6;

/** How a route looks at its two ends. */
export interface TrunkEnds {
  /** The drawn look: lines of different looks never join. */
  readonly look: string;
  /** A head where the route's points start (`points[0]`). */
  readonly startHead: boolean;
  /** A head where the route's points end. */
  readonly endHead: boolean;
}

export interface TrunkSurroundings {
  readonly boxes: ReadonlyMap<string, ViewBox>;
  readonly solid: ReadonlySet<string>;
  readonly keepOut: readonly ViewBox[];
  readonly parents: Parents;
  /** The look and heads of every route, by id; a route without is left alone. */
  readonly ends: ReadonlyMap<string, TrunkEnds>;
  /** The label row size of every route with one, by id: it keeps room on a stretch of its own. */
  readonly labels: ReadonlyMap<string, { readonly width: number; readonly height: number }>;
}

export interface Trunks {
  readonly routes: ElkRoute[];
  /** The candidate joins weighed. */
  readonly work: number;
}

/** One end of a route on a box's top or bottom. */
interface End {
  readonly route: number;
  /** `start`: the route's first point; `end`: its last. */
  readonly at: "start" | "end";
  readonly box: string;
  /** -1: the box's top (the route lies above), 1: its bottom. */
  readonly side: -1 | 1;
  readonly x: number;
  /** The y of the side. */
  readonly edge: number;
  readonly key: string;
}

/** The routes with the lines that end on one side of one box joined into trunks. */
export function joinTrunks(
  routes: readonly ElkRoute[],
  around: TrunkSurroundings,
  budget: number = TRUNK_BUDGET,
): Trunks {
  const current = routes.map((route) => ({ ...route, points: [...route.points] }));
  const ends = current.flatMap((route, index) => endsOf(route, index, around));
  // By box and side; within those, neighbours of one look and head.
  const sides = new Map<string, End[]>();
  for (const end of ends) {
    const key = `${end.box}|${end.side}`;
    sides.set(key, [...(sides.get(key) ?? []), end]);
  }
  const work = { done: 0, budget };
  for (const key of [...sides.keys()].sort()) {
    const all = (sides.get(key) ?? []).slice().sort((a, b) => a.x - b.x || a.route - b.route);
    let group: End[] = [];
    const flush = () => {
      if (new Set(group.map((end) => end.x)).size > 1) join(group, current, around, work);
      group = [];
    };
    for (const end of all) {
      const last = group[group.length - 1];
      if (last !== undefined && (last.key !== end.key || end.x - last.x > STRAND_GAP)) flush();
      group.push(end);
    }
    flush();
  }
  return { routes: current, work: work.done };
}

/** The route's ends that lie on a box's top or bottom with a vertical end run. */
function endsOf(route: ElkRoute, index: number, around: TrunkSurroundings): End[] {
  const looks = around.ends.get(route.id);
  const points = route.points;
  if (looks === undefined || points.length < 2) return [];
  const result: End[] = [];
  const add = (at: "start" | "end", id: string, p: ViewPoint, q: ViewPoint, head: boolean) => {
    const box = around.boxes.get(id);
    if (box === undefined || p.x !== q.x) return;
    const side = p.y === box.y ? -1 : p.y === box.y + box.height ? 1 : 0;
    if (side === 0 || Math.sign(q.y - p.y) !== side) return;
    result.push({
      route: index,
      at,
      box: id,
      side,
      x: p.x,
      edge: p.y,
      key: `${looks.look}|${head}`,
    });
  };
  const [p0, p1] = points;
  const [pm, pn] = points.slice(-2);
  if (p0 && p1) add("start", route.source, p0, p1, looks.startHead);
  if (pm && pn) add("end", route.target, pn, pm, looks.endHead);
  return result;
}

/** The route's points from the far end to the box's end (`end` as is, `start` reversed). */
function towards(points: readonly ViewPoint[], at: "start" | "end"): ViewPoint[] {
  return at === "end" ? [...points] : [...points].reverse();
}

/**
 * Where a route heading for the box (`points` towards it) crosses height `y` on its way, and the
 * points before that: undefined where it does not come steadily towards the box from there on
 * (a turn back away from it) or meets that height on a run across.
 */
function crossing(
  points: readonly ViewPoint[],
  y: number,
  side: -1 | 1,
): { readonly before: ViewPoint[]; readonly at: ViewPoint } | undefined {
  // Towards the box is towards smaller y on the bottom (`side` 1), larger y on the top.
  const ahead = (from: number, to: number) => (to - from) * -side >= 0;
  for (let i = points.length - 1; i > 0; i--) {
    const a = points[i - 1] as ViewPoint;
    const b = points[i] as ViewPoint;
    if (!ahead(a.y, b.y)) return undefined;
    if (a.y === b.y) {
      if (a.y === y) return undefined;
      continue;
    }
    if ((a.y - y) * (b.y - y) <= 0 && y !== b.y) {
      return { before: points.slice(0, i), at: { x: a.x, y } };
    }
  }
  return undefined;
}

/** Joins one group of ends into a trunk, where that is free (see the module comment). */
function join(
  group: readonly End[],
  routes: ElkRoute[],
  around: TrunkSurroundings,
  work: { done: number; readonly budget: number },
): void {
  // The ends as the routes run now (an earlier trunk may have moved a route's other end).
  const members = group.filter((end) => {
    const points = routes[end.route]?.points ?? [];
    const [p, q] = end.at === "start" ? [points[0], points[1]] : [points.at(-1), points.at(-2)];
    return p !== undefined && q !== undefined && p.x === end.x && p.y === end.edge && q.x === end.x;
  });
  if (new Set(members.map((end) => end.x)).size < 2) return;
  const first = members[0] as End;
  const { side, edge } = first;
  const own = new Set(members.map((end) => end.route));
  const box = around.boxes.get(first.box);
  if (box === undefined) return;
  const holders = new Set([first.box, ...ancestors(first.box, around.parents)]);
  const obstacles: ViewBox[] = [];
  const borders: Segment[] = [];
  for (const [id, other] of around.boxes) {
    if (around.solid.has(id) && !holders.has(id)) obstacles.push(grown(other, 2));
    for (const y of [other.y, other.y + other.height])
      borders.push([
        { x: other.x, y },
        { x: other.x + other.width, y },
      ]);
  }
  for (const keep of around.keepOut) obstacles.push(grown(keep, HEADING_GAP));
  const others = routes
    .map((route, index) => ({ route, index }))
    .filter(({ index }) => !own.has(index));
  const otherSegments: Segment[] = others.flatMap(({ route }) => segmentsOf(route.points));
  const crossingsOf = (segments: readonly Segment[]) =>
    segments.reduce(
      (sum, segment) => sum + otherSegments.filter((other) => crosses(segment, other)).length,
      0,
    );
  // Heights from the farthest every member heads for the box down to `MIN_TRUNK`.
  const paths = members.map((end) => towards(routes[end.route]?.points ?? [], end.at));
  let far = Number.POSITIVE_INFINITY;
  for (const path of paths) {
    let reach = 0;
    for (let i = path.length - 1; i > 0; i--) {
      const a = path[i - 1] as ViewPoint;
      const b = path[i] as ViewPoint;
      if ((b.y - a.y) * -side < 0) break;
      reach = Math.abs(a.y - edge);
    }
    far = Math.min(far, reach);
  }
  const depths: number[] = [];
  for (let d = Math.floor(far / STEP) * STEP; d >= MIN_TRUNK; d -= STEP) depths.push(d);
  // At most `HEIGHTS`, spread over the range, the farthest first.
  const every = Math.max(1, Math.ceil(depths.length / HEIGHTS));
  for (const d of depths.filter((_, i) => i % every === 0)) {
    if (work.done >= work.budget) return;
    const y = edge + side * d;
    const crossings = paths.map((path) => crossing(path, y, side));
    if (crossings.some((found) => found === undefined)) continue;
    const found = crossings as { before: ViewPoint[]; at: ViewPoint }[];
    // No jog of a few px where a member turned just before the join.
    const jogs = found.map(({ before, at }) =>
      Math.abs(at.y - (before[before.length - 1]?.y ?? at.y)),
    );
    if (jogs.some((jog) => jog > 0 && jog < MIN_JOG)) continue;
    const xs = [...new Set(found.map(({ at }) => at.x))].sort((a, b) => a - b);
    if (xs.length < 2) continue;
    const lo = xs[0] as number;
    const hi = xs[xs.length - 1] as number;
    // They join where they all head straight down (up) at the box, within its width, side by
    // side: strands, not lines from different directions.
    if (lo < box.x || hi > box.x + box.width) continue;
    if (xs.some((x, i) => i > 0 && x - (xs[i - 1] as number) > STRAND_GAP)) continue;
    const middle = (lo + hi) / 2;
    const across: Segment = [
      { x: lo, y },
      { x: hi, y },
    ];
    // What the strands crossed between the join and the box.
    const strands = found.flatMap(({ at }, i) => {
      const path = paths[i] as ViewPoint[];
      return segmentsOf([at, ...path.slice(found[i]?.before.length ?? 0)]);
    });
    const before = crossingsOf(strands);
    if (
      obstacles.some((box) => through(across, box)) ||
      otherSegments.some((other) => alongside(across, other)) ||
      borders.some((border) => alongside(across, border, BORDER_GAP))
    ) {
      work.done++;
      continue;
    }
    let best: { x: number; crossings: number } | undefined;
    for (const x of xs) {
      work.done++;
      const trunk: Segment = [
        { x, y },
        { x, y: edge },
      ];
      if (obstacles.some((box) => through(trunk, box))) continue;
      if (otherSegments.some((other) => alongside(trunk, other))) continue;
      const total = crossingsOf([across, trunk]);
      if (total > before) continue;
      if (
        best === undefined ||
        total < best.crossings ||
        (total === best.crossings && Math.abs(x - middle) < Math.abs(best.x - middle))
      )
        best = { x, crossings: total };
    }
    if (best === undefined) continue;
    const trunkX = best.x;
    const joined = members.map((end, i) => {
      const { before: head, at } = found[i] as { before: ViewPoint[]; at: ViewPoint };
      const path = simplified([...head, at, { x: trunkX, y }, { x: trunkX, y: edge }]);
      return end.at === "end" ? path : path.reverse();
    });
    // Every member with a label keeps a stretch of its own for it.
    const routed = routes.map((route, index) => {
      const at = members.findIndex((end) => end.route === index);
      return at < 0 ? route.points : (joined[at] as ViewPoint[]);
    });
    const roomy = members.every((end, i) => {
      const size = around.labels.get(routes[end.route]?.id ?? "");
      if (size === undefined) return true;
      return hasRoom(joined[i] as ViewPoint[], routed, end.route, size);
    });
    if (!roomy) continue;
    for (const [i, end] of members.entries()) {
      const route = routes[end.route] as ElkRoute;
      routes[end.route] = { ...route, points: joined[i] as ViewPoint[] };
    }
    return;
  }
}

/**
 * Whether the route keeps a stretch of its own (no other route runs along it) long enough for a
 * label of `size` on its line, `LABEL_MARGIN` from the stretch's ends.
 */
function hasRoom(
  points: readonly ViewPoint[],
  routes: readonly (readonly ViewPoint[])[],
  index: number,
  size: { readonly width: number; readonly height: number },
): boolean {
  const others = routes.flatMap((other, i) => (i === index ? [] : segmentsOf(other)));
  for (const [a, b] of segmentsOf(points)) {
    const vertical = a.x === b.x;
    const extent = (vertical ? size.height : size.width) + 2 * LABEL_MARGIN;
    const from = vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x);
    const to = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
    // The parts other routes run along, as intervals on this run.
    const taken: [number, number][] = [];
    for (const [c, d] of others) {
      if (vertical ? c.x === d.x && c.x === a.x : c.y === d.y && c.y === a.y)
        taken.push(
          vertical
            ? [Math.min(c.y, d.y), Math.max(c.y, d.y)]
            : [Math.min(c.x, d.x), Math.max(c.x, d.x)],
        );
    }
    taken.sort((p, q) => p[0] - q[0]);
    let start = from;
    for (const [lo, hi] of taken) {
      if (hi <= start || lo >= to) continue;
      if (lo - start >= extent) return true;
      start = Math.max(start, hi);
      if (start >= to) break;
    }
    if (to - start >= extent) return true;
  }
  return false;
}
