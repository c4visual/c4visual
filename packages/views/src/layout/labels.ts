/**
 * Labels on their lines (lines round two): every label
 * row of a line (its text, step chips and badges, the count of a line that stands for several)
 * sits on its own line, centred on it near the middle of the route, so that the line runs into
 * the label and out of it again and no label seems to float beside another line or under a
 * heading. Where nothing is free on the line, it sits right beside it, still near the middle;
 * only where neither is free does it keep the place ELK gave it (or, for a count, the middle of
 * the longest run).
 *
 * Runs after every pass over the routes (the short way, header text and lane labels, trunks), so
 * a label follows its route wherever a pass moved it. A place is free where it overlaps no card
 * (other than the route's own ends and the cards that hold them), no header text or lane label
 * row (with `HEADING_CLEARANCE`), no label placed before it, no other route and no other run of
 * its own route, and lies inside the drawing. Labels are placed in edge id order; the work is a
 * count of the places weighed (`LABEL_BUDGET`), never time (root invariant 2).
 */

import type { ViewBox, ViewPoint } from "../types";
import { ancestors, grown, overlap, type Segment, segmentsOf, through } from "./geometry";
import type { ElkRoute, Parents } from "./header-detours";

/** Places one `placeLabels` call may weigh at most. */
export const LABEL_BUDGET = 60_000;

/** Where nothing is free: another label or a shared stretch counts as this many lines. */
const CROWDED = 8;
/** Labels with at least this many free places count as having room to spare. */
const FREE_CAP = 24;
/** Candidate places lie this far apart along the route. */
const STEP = 8;
/** A label on a run keeps this far from where the run turns. */
const BEND_MARGIN = 8;
/** A label on a run keeps this far from a box the route starts or ends at (room for the head). */
const END_MARGIN = 16;
/** Header text and lane label rows: a label keeps this far away (never over a heading). */
const HEADING_CLEARANCE = 12;
/** Where no place is free: another line along the label counts this many lines across it. */
const ALONG = 3;
/** Other routes pass a label at least this far away (closer, it reads as theirs). */
const ROUTE_CLEARANCE = 8;

export interface LabelSurroundings {
  /** Every drawn node and group box by id (compound cards as drawn). */
  readonly boxes: ReadonlyMap<string, ViewBox>;
  /** The ids of the boxes a label may not overlap (nodes; collapsed groups). */
  readonly solid: ReadonlySet<string>;
  /** Header text and badge boxes, lane label rows. */
  readonly keepOut: readonly ViewBox[];
  /** How far a label beside its route lies from it. */
  readonly gap: number;
  readonly parents: Parents;
  /** The drawing's size: every label stays inside it. */
  readonly bounds: { readonly width: number; readonly height: number };
  /**
   * The centred arrangement (`centred.ts`): a label keeps this far from every card (its own ends
   * included, not the cards that hold it) and from every label placed before; without it 2 px, and
   * a label may touch its own ends.
   */
  readonly clearance?: number;
  /** Boxes whose border a label keeps `clearance` from (the groups): wholly inside or outside. */
  readonly borders?: readonly ViewBox[];
}

export interface PlacedLabels {
  readonly labels: Map<string, ViewBox>;
  /** The places weighed. */
  readonly work: number;
}

/**
 * The label box of every route with a label row (`sizes`), on its line where that is free (see
 * the module comment). `elk` holds the boxes ELK placed, the last resort for those labels.
 */
export function placeLabels(
  routes: readonly ElkRoute[],
  sizes: ReadonlyMap<string, { readonly width: number; readonly height: number }>,
  elk: ReadonlyMap<string, ViewBox>,
  around: LabelSurroundings,
  budget: number = LABEL_BUDGET,
): PlacedLabels {
  const labels = new Map<string, ViewBox>();
  let work = 0;
  const sorted = [...routes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const segments = new Map(sorted.map((route) => [route.id, segmentsOf(route.points)]));
  /** The cost of a place for the route's label against what is placed so far. */
  const costOf = (route: ElkRoute, relaxed = false) => {
    const own = segments.get(route.id) ?? [];
    const holders = new Set([
      ...ancestors(route.source, around.parents),
      ...ancestors(route.target, around.parents),
    ]);
    const ends = new Set([route.source, route.target]);
    const obstacles: ViewBox[] = [];
    const clearance = around.clearance;
    for (const [id, box] of around.boxes) {
      if (!around.solid.has(id) || holders.has(id)) continue;
      obstacles.push(
        clearance !== undefined ? grown(box, clearance) : ends.has(id) ? box : grown(box, 2),
      );
    }
    for (const box of around.keepOut) obstacles.push(grown(box, HEADING_CLEARANCE));
    const placedLabels = [...labels.values()].map((box) => grown(box, clearance ?? 2));
    const borders = clearance === undefined ? [] : (around.borders ?? []);
    if (!relaxed) obstacles.push(...placedLabels);
    const others: Segment[] = [];
    for (const [id, list] of segments) if (id !== route.id) others.push(...list);
    /** How many other routes run through the place; undefined where it is taken. */
    const cost = (place: ViewBox, run: Segment, beside: boolean): number | undefined => {
      work++;
      if (place.x < 0 || place.y < 0) return undefined;
      if (place.x + place.width > around.bounds.width) return undefined;
      if (place.y + place.height > around.bounds.height) return undefined;
      if (obstacles.some((box) => overlap(place, box))) return undefined;
      if (borders.length > 0) {
        const room = grown(place, clearance ?? 0);
        if (borders.some((box) => overlap(room, box) && !within(room, box))) return undefined;
      }
      // Never on or beside a stretch another route shares (a trunk): it would name them all.
      const shared = others.filter((segment) => shares(segment, run, place)).length;
      if (shared > 0 && !relaxed) return undefined;
      // Relaxed (nothing else is free): another label or a shared stretch weighs most.
      const crowded = relaxed
        ? (shared + placedLabels.filter((box) => overlap(place, box)).length) * CROWDED
        : 0;
      // Its own route runs through it only along the run it sits on (beside: not at all).
      const inner = grown(place, beside ? 0 : 2);
      if (own.some((segment) => (beside || segment !== run) && through(segment, inner)))
        return undefined;
      // A line along the label reads as its owner: it weighs more than one that crosses it.
      const near = grown(place, ROUTE_CLEARANCE);
      const along = (segment: Segment) =>
        (segment[0].x === segment[1].x) === (run[0].x === run[1].x);
      return others
        .filter((segment) => through(segment, near))
        .reduce((sum, segment) => sum + (along(segment) ? ALONG : 1), crowded);
    };
    return { own, cost };
  };
  // The labels with the fewest free places go first (counted before any label is placed), so a
  // label with room to spare never takes the one place another had (then by edge id).
  const order = sorted
    .filter((route) => sizes.has(route.id))
    .map((route) => {
      const { own, cost } = costOf(route);
      const size = sizes.get(route.id) as { width: number; height: number };
      const free = countFree(own, size, around.gap, cost, () => work < budget);
      return { route, free };
    })
    .sort((a, b) => a.free - b.free);
  for (const { route } of order) {
    const size = sizes.get(route.id) as { width: number; height: number };
    const { own, cost } = costOf(route);
    const found = onTheLine(own, size, around.gap, cost, () => work < budget);
    // Nothing free on the line: ELK's own place, where it still lies free beside the route.
    const elkBox = elk.get(route.id);
    const elkRun =
      elkBox === undefined
        ? undefined
        : own.find((segment) => distance(elkBox, segment) <= around.gap + 2);
    const elkFree =
      found?.cost !== 0 &&
      elkBox !== undefined &&
      elkRun !== undefined &&
      cost(elkBox, elkRun, true) === 0;
    const placed = found?.cost === 0 ? found.place : elkFree ? elkBox : found?.place;
    const fallback = (): ViewBox | undefined => {
      // Nothing but cards and headings in the way: the least crowded place on the line.
      const relaxed = costOf(route, true);
      const least = onTheLine(own, size, around.gap, relaxed.cost, () => work < budget);
      if (least !== undefined) return least.place;
      if (elkBox !== undefined && elkRun !== undefined) return elkBox;
      const [a, b] = [...own].sort((x, y) => runLength(y) - runLength(x))[0] ?? [];
      if (a === undefined || b === undefined) return undefined;
      return {
        x: Math.round((a.x + b.x - size.width) / 2),
        y: Math.round((a.y + b.y - size.height) / 2),
        width: size.width,
        height: size.height,
      };
    };
    const box = placed ?? fallback();
    if (box !== undefined) labels.set(route.id, box);
  }
  return { labels, work };
}

/**
 * The first free place for a label of `size` on the route `segments`: centred on the line, then
 * beside it, first within the middle half of the route (by length), then anywhere; the places
 * nearest the route's middle first. Where no place is free, the first of those that the fewest
 * other routes run through (a label over a line rather than over a card or another label).
 */
function onTheLine(
  segments: readonly Segment[],
  size: { readonly width: number; readonly height: number },
  gap: number,
  cost: (place: ViewBox, run: Segment, beside: boolean) => number | undefined,
  more: () => boolean,
): { readonly place: ViewBox; readonly cost: number } | undefined {
  let least: { place: ViewBox; cost: number } | undefined;
  const total = segments.reduce((sum, segment) => sum + runLength(segment), 0);
  if (total === 0) return undefined;
  const middle = total / 2;
  // Arc positions from the middle outwards.
  const positions: number[] = [Math.round(middle)];
  for (let d = STEP; d <= middle; d += STEP) {
    positions.push(Math.round(middle + d));
    positions.push(Math.round(middle - d));
  }
  const inMiddleHalf = (p: number) => Math.abs(p - middle) <= total / 4;
  const phases: [(p: number) => boolean, boolean][] = [
    [inMiddleHalf, false],
    [inMiddleHalf, true],
    [(p) => !inMiddleHalf(p), false],
    [(p) => !inMiddleHalf(p), true],
  ];
  for (const [within, beside] of phases) {
    for (const p of positions) {
      if (!more()) return least;
      if (!within(p)) continue;
      const at = pointAt(segments, p);
      if (at === undefined) continue;
      const { run, index, point } = at;
      const first = index === 0;
      const last = index === segments.length - 1;
      for (const place of placesAt(run, point, size, gap, first, last, beside)) {
        const through = cost(place, run, beside);
        if (through === 0) return { place, cost: 0 };
        if (through !== undefined && (least === undefined || through < least.cost))
          least = { place, cost: through };
      }
    }
  }
  return least;
}

/** How many free places `onTheLine` would find (at most `FREE_CAP`). */
function countFree(
  segments: readonly Segment[],
  size: { readonly width: number; readonly height: number },
  gap: number,
  cost: (place: ViewBox, run: Segment, beside: boolean) => number | undefined,
  more: () => boolean,
): number {
  const total = segments.reduce((sum, segment) => sum + runLength(segment), 0);
  let free = 0;
  for (let p = 0; p <= total && free < FREE_CAP; p += STEP) {
    if (!more()) break;
    const at = pointAt(segments, p);
    if (at === undefined) continue;
    const { run, index, point } = at;
    for (const beside of [false, true]) {
      const places = placesAt(
        run,
        point,
        size,
        gap,
        index === 0,
        index === segments.length - 1,
        beside,
      );
      for (const place of places) if (cost(place, run, beside) === 0) free++;
    }
  }
  return free;
}

/** Shortest distance from a box to a segment (0 when they touch or cross). */
function distance(box: ViewBox, [a, b]: Segment): number {
  const dx = Math.max(0, box.x - Math.max(a.x, b.x), Math.min(a.x, b.x) - (box.x + box.width));
  const dy = Math.max(0, box.y - Math.max(a.y, b.y), Math.min(a.y, b.y) - (box.y + box.height));
  return Math.hypot(dx, dy);
}

/** The run at arc length `p` along the route, its index and the point there. */
function pointAt(
  segments: readonly Segment[],
  p: number,
): { run: Segment; index: number; point: ViewPoint } | undefined {
  let start = 0;
  for (const [index, run] of segments.entries()) {
    const l = runLength(run);
    if (p <= start + l) {
      const [a, b] = run;
      const t = l === 0 ? 0 : (p - start) / l;
      return {
        run,
        index,
        point: { x: Math.round(a.x + (b.x - a.x) * t), y: Math.round(a.y + (b.y - a.y) * t) },
      };
    }
    start += l;
  }
  return undefined;
}

/**
 * The places of a label centred at `point` on `run` (`beside` false), or right beside the run on
 * either side (`beside` true), where the label fits within the run, `BEND_MARGIN` from its turns
 * and `END_MARGIN` from the route's own ends.
 */
function placesAt(
  run: Segment,
  point: ViewPoint,
  size: { readonly width: number; readonly height: number },
  gap: number,
  first: boolean,
  last: boolean,
  beside: boolean,
): ViewBox[] {
  const [a, b] = run;
  const vertical = a.x === b.x;
  const extent = vertical ? size.height : size.width;
  const from = vertical ? Math.min(a.y, b.y) : Math.min(a.x, b.x);
  const to = vertical ? Math.max(a.y, b.y) : Math.max(a.x, b.x);
  // The margins at the run's two ends, by which end of the route they are.
  const startsAtFrom = vertical ? a.y <= b.y : a.x <= b.x;
  const marginFrom = (startsAtFrom ? first : last) ? END_MARGIN : BEND_MARGIN;
  const marginTo = (startsAtFrom ? last : first) ? END_MARGIN : BEND_MARGIN;
  const centre = vertical ? point.y : point.x;
  const lo = Math.round(centre - extent / 2);
  if (lo < from + marginFrom || lo + extent > to - marginTo) return [];
  if (vertical) {
    const y = lo;
    if (!beside) return [{ x: Math.round(a.x - size.width / 2), y, ...size }];
    return [
      { x: a.x + gap, y, ...size },
      { x: a.x - gap - size.width, y, ...size },
    ];
  }
  const x = lo;
  if (!beside) return [{ x, y: Math.round(a.y - size.height / 2), ...size }];
  return [
    { x, y: a.y - gap - size.height, ...size },
    { x, y: a.y + gap, ...size },
  ];
}

/** Whether `other` runs along `run` (on its line) within the extent of `place` along it. */
function shares(other: Segment, run: Segment, place: ViewBox): boolean {
  const [a, b] = run;
  const [c, d] = other;
  if (a.x === b.x) {
    if (c.x !== d.x || c.x !== a.x) return false;
    return Math.min(c.y, d.y) < place.y + place.height && place.y < Math.max(c.y, d.y);
  }
  if (c.y !== d.y || c.y !== a.y) return false;
  return Math.min(c.x, d.x) < place.x + place.width && place.x < Math.max(c.x, d.x);
}

function runLength([a, b]: Segment): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/**
 * Whether a label of `size` finds a free place on (or beside) the line `points`, as
 * `placeLabels` looks for one, against `obstacles` (cards, headings, other labels) and the
 * `others` routes' segments: a pass that moves a route through another route's label checks that
 * the label still has somewhere to go (`labels.ts` places it after every pass).
 */
export function freePlaceOnLine(
  points: readonly ViewPoint[],
  size: { readonly width: number; readonly height: number },
  obstacles: readonly ViewBox[],
  others: readonly Segment[],
  around: Pick<LabelSurroundings, "gap" | "bounds">,
): ViewBox | undefined {
  const own = segmentsOf(points);
  const cost = (place: ViewBox, run: Segment, beside: boolean): number | undefined => {
    if (place.x < 0 || place.y < 0) return undefined;
    if (place.x + place.width > around.bounds.width) return undefined;
    if (place.y + place.height > around.bounds.height) return undefined;
    if (obstacles.some((box) => overlap(place, box))) return undefined;
    if (others.some((segment) => shares(segment, run, place))) return undefined;
    const inner = grown(place, beside ? 0 : 2);
    if (own.some((segment) => (beside || segment !== run) && through(segment, inner)))
      return undefined;
    const near = grown(place, ROUTE_CLEARANCE);
    return others.some((segment) => through(segment, near)) ? 1 : 0;
  };
  const found = onTheLine(own, size, around.gap, cost, () => true);
  return found?.cost === 0 ? found.place : undefined;
}

/** Whether `inner` lies wholly inside `outer`. */
function within(inner: ViewBox, outer: ViewBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
