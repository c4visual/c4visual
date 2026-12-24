/**
 * The lines between the units of a centred view (`centred.ts`, "Lines"): the sides they end on,
 * then their ways: arcs along a lane's far side, channels straight across the gaps next to the
 * focus, and `gridRoute` for the others.
 */

import { compareStrings } from "../../compare";
import type { ViewBox, ViewPoint } from "../../types";
import { alongside, crosses, type Segment, segmentsOf, through } from "../geometry";
import { GRID_BUDGET, type GridRoute, gridRoute, type Port, type Side } from "../grid-route";
import { CLEARANCE, channelHeight, LANE } from "./context";
import type { Band } from "./placement";
import { candidatePorts, type EndSides, type Ports, portOf, spreadPorts } from "./ports";
import { cardsBeside, type Line, type Scene, wallsBeside } from "./scene";
import { SIDES } from "./sides";

/** The expansions all ways of one view may take (`gridRoute`'s work), over every attempt. */
const CENTRED_WORK = 1_500_000;

/** The expansions the ways of one view have taken so far (`CENTRED_WORK` at most, then plain shapes). */
export interface WayWork {
  spent: number;
}

export function spentOut(work: WayWork): boolean {
  return work.spent >= CENTRED_WORK;
}

type Routes = ReadonlyMap<string, ViewPoint[]>;

/** The lines between units, laid. */
export interface LaidLines {
  readonly routes: Routes;
  /** The lines that found no way within the budget (they took a plain shape). */
  readonly problems: number;
}

/**
 * The lines between units on their ways. Laid twice: the second time the ends are ordered by the
 * lines as laid the first time (a line around the focus may take the other way than sketched); the
 * one that crosses less stands.
 */
export function linesOnTheirWays(scene: Scene, work: WayWork): LaidLines {
  const { chosen, sketch } = chosenSides(scene, work);
  const first = laidLines(scene, spreadPorts(scene, chosen, sketch), work);
  const second = laidLines(scene, spreadPorts(scene, chosen, first.routes), work);
  return crossingsWith(scene, second.routes) > crossingsWith(scene, first.routes) ? first : second;
}

/**
 * The sides each line leaves and enters by, from the middle of each candidate side, each line on
 * its own (the lines of a side would share its middle), and the way it took.
 */
function chosenSides(
  scene: Scene,
  work: WayWork,
): { readonly chosen: ReadonlyMap<string, EndSides>; readonly sketch: Routes } {
  const chosen = new Map<string, EndSides>();
  const sketch = new Map<string, ViewPoint[]>();
  for (const line of scene.order) {
    const from = candidatePorts(scene, line, "from");
    const to = candidatePorts(scene, line, "to");
    const way = wayOf(scene, line, from, to, scene.innerSegments, work);
    chosen.set(line.edge.id, { from: way.from.side, to: way.to.side });
    sketch.set(line.edge.id, way.points);
  }
  return { chosen, sketch };
}

/** The way of one line on the grid, past the routes already `laid`. */
function wayOf(
  scene: Scene,
  line: Line,
  from: readonly Port[],
  to: readonly Port[],
  laid: readonly Segment[],
  work: WayWork,
): GridRoute {
  const way = gridRoute(
    from,
    to,
    {
      cards: cardsBeside(scene, line),
      keepOut: scene.keepOut,
      routes: laid,
      walls: wallsBeside(scene, line),
      lanes: scene.lanes,
    },
    Math.max(0, Math.min(GRID_BUDGET, CENTRED_WORK - work.spent)),
  );
  work.spent += way.work;
  return way;
}

/**
 * Every line laid between its ports: first the arcs along the lanes' far sides and the lines
 * straight across a gap next to the focus, where their way is free, then the others on the grid.
 */
function laidLines(scene: Scene, ports: Ports, work: WayWork): LaidLines {
  const byId = new Map(scene.lines.map((line) => [line.edge.id, line]));
  const routes = new Map<string, ViewPoint[]>();
  const laid = [...scene.innerSegments];
  const layWhereFree = (ways: Routes) => {
    for (const [id, way] of ways) {
      const segments = segmentsOf(way);
      if (routes.has(id) || !isFree(scene, byId.get(id) as Line, segments, laid)) continue;
      routes.set(id, way);
      laid.push(...segments);
    }
  };
  for (const band of scene.placement.bands)
    layWhereFree(
      arcs(arcsAlong(scene, ports, band), band, (id) => channelHeight(scene.plan.context, id)),
    );
  for (const strip of stripsOf(scene))
    layWhereFree(channels(linesAcross(scene, ports, strip), strip));
  let problems = 0;
  for (const line of scene.order) {
    if (routes.has(line.edge.id)) continue;
    const from = portOf(ports, line, "from");
    const to = portOf(ports, line, "to");
    const way = wayOf(scene, line, [from], [to], laid, work);
    if (way.fallback) problems++;
    routes.set(line.edge.id, way.points);
    laid.push(...segmentsOf(way.points));
  }
  return { routes, problems };
}

/** Whether a way runs through nothing it does not connect, no heading, and along no line laid. */
function isFree(
  scene: Scene,
  line: Line,
  segments: readonly Segment[],
  laid: readonly Segment[],
): boolean {
  const blocked = [...cardsBeside(scene, line), ...wallsBeside(scene, line), ...scene.keepOut];
  return (
    !runThrough(segments, blocked) &&
    !segments.some((segment) => laid.some((other) => alongside(segment, other)))
  );
}

/** How many of the lines run through a card or a lane that holds neither of their ends. */
export function linesThrough(scene: Scene, routes: Routes): number {
  return scene.lines.filter((line) =>
    runThrough(segmentsOf(routes.get(line.edge.id) ?? []), [
      ...cardsBeside(scene, line),
      ...wallsBeside(scene, line),
    ]),
  ).length;
}

function runThrough(segments: readonly Segment[], boxes: readonly ViewBox[]): boolean {
  return segments.some((segment) => boxes.some((box) => through(segment, box)));
}

/** How many times two of the drawing's lines cross, those inside the units included. */
function crossingsWith(scene: Scene, routes: Routes): number {
  const all = [...scene.items.routes.values(), ...routes.values()].map((way) => segmentsOf(way));
  let count = 0;
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++)
      for (const a of all[i] ?? []) for (const b of all[j] ?? []) if (crosses(a, b)) count++;
  return count;
}

/** A line laid along a channel of its own. */
export interface Channelled {
  readonly id: string;
  /** The end at the gap's `lo` side and the one at its `hi` side. */
  readonly a: Port;
  readonly b: Port;
  /** Whether the line runs from `a` to `b`. */
  readonly forward: boolean;
}

/** The lines along a lane's far side: between two of its units, both ends on that side. */
function arcsAlong(scene: Scene, ports: Ports, band: Band): Channelled[] {
  const { blockOf, unitOfEnd } = scene.plan.context;
  return scene.order
    .filter((line) => {
      const sides = scene.placement.innerSides.get(line.edge.id);
      return (
        sides?.[0] === band.far &&
        sides[1] === band.far &&
        blockOf(unitOfEnd(line.from)) === band.lane
      );
    })
    .map((line) => ({
      id: line.edge.id,
      a: portOf(ports, line, "from"),
      b: portOf(ports, line, "to"),
      forward: true,
    }));
}

/**
 * The lines along a lane's far side (`band`, its extent across, and which side): each out of its
 * card, along a channel and back into the other card; an arc lies outside every shorter arc it
 * overlaps (by length, then id), `LANE` apart from the cards outwards.
 */
export function arcs(
  members: readonly Channelled[],
  band: Omit<Band, "lane">,
  room: (id: string) => number,
): Map<string, ViewPoint[]> {
  const span = (m: Channelled) =>
    [Math.min(m.a.point.x, m.b.point.x), Math.max(m.a.point.x, m.b.point.x)] as const;
  const sorted = [...members].sort((m, n) => {
    const [ml, mr] = span(m);
    const [nl, nr] = span(n);
    return mr - ml - (nr - nl) || compareStrings(m.id, n.id);
  });
  const depth = new Map<string, number>();
  for (const [i, m] of sorted.entries()) {
    const [l, r] = span(m);
    let d = 0;
    for (const n of sorted.slice(0, i)) {
      const [nl, nr] = span(n);
      if (nl <= r + LANE / 2 && l - LANE / 2 <= nr) d = Math.max(d, (depth.get(n.id) ?? 0) + 1);
    }
    depth.set(m.id, d);
  }
  // Each depth as high as its widest need: a channel, or a label's height with its clearance.
  const heights: number[] = [];
  for (const m of members) {
    const d = depth.get(m.id) ?? 0;
    heights[d] = Math.max(heights[d] ?? LANE, room(m.id));
  }
  const offset = (d: number) => {
    let sum = 0;
    for (let i = 0; i < d; i++) sum += ((heights[i] ?? LANE) + (heights[i + 1] ?? LANE)) / 2;
    return sum;
  };
  const result = new Map<string, ViewPoint[]>();
  for (const m of members) {
    const d = depth.get(m.id) ?? 0;
    const first = Math.max(CLEARANCE, (heights[0] ?? LANE) / 2);
    const c = Math.round(
      band.far === "top" ? band.to - first - offset(d) : band.from + first + offset(d),
    );
    result.set(m.id, [m.a.point, { x: m.a.point.x, y: c }, { x: m.b.point.x, y: c }, m.b.point]);
  }
  return result;
}

/** A gap next to the focus that lines cross straight (`axis`: the coordinate of their channel). */
export interface Strip {
  readonly axis: "x" | "y";
  /** The gap's extent along `axis`: from the near side's edge to the far side's. */
  readonly lo: number;
  readonly hi: number;
  /** Where the line ends at `lo` and at `hi` stand: a side of the focus, or the focus. */
  readonly near: Side | "focus";
  readonly far: Side | "focus";
  /** The side of the near end's card the line leaves by, and of the far end's it enters by. */
  readonly out: Side;
  readonly into: Side;
}

/** The gaps above and below the focus, then left and right of it, where it has neighbours. */
function stripsOf({ gaps }: Scene): Strip[] {
  return SIDES.flatMap((side): Strip[] => {
    const gap = gaps[side];
    if (gap === undefined) return [];
    const before = side === "top" || side === "left";
    const ends = before
      ? ({ near: side, far: "focus" } as const)
      : ({ near: "focus", far: side } as const);
    return side === "top" || side === "bottom"
      ? [{ axis: "y", ...gap, ...ends, out: "bottom", into: "top" }]
      : [{ axis: "x", ...gap, ...ends, out: "right", into: "left" }];
  });
}

/** The lines that leave one side of a gap straight into it and enter the other side from it. */
function linesAcross(scene: Scene, ports: Ports, strip: Strip): Channelled[] {
  const { blockOf, unitOfEnd, inFocus } = scene.plan.context;
  const placeOf = (id: string): Side | "focus" | undefined => {
    const unit = unitOfEnd(id);
    return inFocus.has(unit) ? "focus" : scene.plan.sides.sideOfBlock.get(blockOf(unit));
  };
  const isAcross = (near: string, far: string, a: Port, b: Port) =>
    placeOf(near) === strip.near &&
    placeOf(far) === strip.far &&
    a.side === strip.out &&
    b.side === strip.into;
  return scene.order.flatMap((line): Channelled[] => {
    const from = portOf(ports, line, "from");
    const to = portOf(ports, line, "to");
    const id = line.edge.id;
    if (isAcross(line.from, line.to, from, to)) return [{ id, a: from, b: to, forward: true }];
    if (isAcross(line.to, line.from, to, from)) return [{ id, a: to, b: from, forward: false }];
    return [];
  });
}

/**
 * The lines across a gap, out of the near side, along a channel of their own and into the far
 * side: the lines that move towards the start of the gap's sides first (the first of them nearest
 * the near side), then those that move towards their end (the last of them nearest it), so that
 * no two of them cross; channels `LANE` apart (closer where the gap is narrow), centred in it.
 */
export function channels(members: readonly Channelled[], strip: Strip): Map<string, ViewPoint[]> {
  const along = (p: ViewPoint) => (strip.axis === "y" ? p.x : p.y);
  const moving = members.filter((m) => along(m.a.point) !== along(m.b.point));
  const back = moving
    .filter((m) => along(m.b.point) < along(m.a.point))
    .sort((m, n) => along(m.a.point) - along(n.a.point) || compareStrings(m.id, n.id));
  const on = moving
    .filter((m) => along(m.b.point) > along(m.a.point))
    .sort((m, n) => along(n.a.point) - along(m.a.point) || compareStrings(m.id, n.id));
  const sequence = [...back, ...on];
  const room = strip.hi - strip.lo - 2 * CLEARANCE;
  const step = sequence.length <= 1 ? 0 : Math.min(LANE, room / (sequence.length - 1));
  const first = (strip.lo + strip.hi) / 2 - (step * (sequence.length - 1)) / 2;
  const result = new Map<string, ViewPoint[]>();
  for (const m of members) {
    const k = sequence.indexOf(m);
    const c = Math.round(k < 0 ? (strip.lo + strip.hi) / 2 : first + step * k);
    const points =
      k < 0
        ? [m.a.point, m.b.point]
        : strip.axis === "y"
          ? [m.a.point, { x: m.a.point.x, y: c }, { x: m.b.point.x, y: c }, m.b.point]
          : [m.a.point, { x: c, y: m.a.point.y }, { x: c, y: m.b.point.y }, m.b.point];
    result.set(m.id, m.forward ? points : [...points].reverse());
  }
  return result;
}
