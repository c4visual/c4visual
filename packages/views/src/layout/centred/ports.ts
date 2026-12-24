/**
 * Where the lines of a centred view end (`centred.ts`, "Lines"): the sides an end may take, and
 * its place along the side it takes.
 */

import { compareStrings } from "../../compare";
import type { ViewBox, ViewPoint } from "../../types";
import type { Port, Side } from "../grid-route";
import { LANE } from "./context";
import { isFocusEnd, type Line, type Scene } from "./scene";
import { SIDES } from "./sides";

/** Ports on one side of a card keep this far from its corners. */
const PORT_INSET = 12;
/** A line's end on a side that does not face the other end costs this much more. */
const OFF_SIDE = 160;

export type End = "from" | "to";
/** The side each end of a line takes. */
export type EndSides = Readonly<Record<End, Side>>;
/** The ports of the lines' ends, by `portKey`. */
export type Ports = ReadonlyMap<string, Port>;

const OPPOSITE: Readonly<Record<Side, Side>> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

const OTHER: Readonly<Record<End, End>> = { from: "to", to: "from" };

function portKey(line: Line, end: End): string {
  return `${line.edge.id}|${end}`;
}

export function portOf(ports: Ports, line: Line, end: End): Port {
  return ports.get(portKey(line, end)) as Port;
}

/** The ports an end may take while the sides are chosen: the middle of each candidate side. */
export function candidatePorts(scene: Scene, line: Line, end: End): Port[] {
  const box = boxOf(scene, line[end]);
  return candidateSides(scene, line, end).map(({ side, cost }) =>
    portAt(box, side, sideLength(box, side) / 2, cost),
  );
}

/** The sides an end may take: the focus's facing side only; else every side, at a cost. */
function candidateSides(scene: Scene, line: Line, end: End): { side: Side; cost: number }[] {
  const { context, sides } = scene.plan;
  const { unitOfEnd, blockOf, inFocus, focusUnit } = context;
  const inLane = scene.placement.innerSides.get(line.edge.id);
  if (inLane !== undefined) return [{ side: end === "from" ? inLane[0] : inLane[1], cost: 0 }];
  const unit = unitOfEnd(line[end]);
  const other = unitOfEnd(line[OTHER[end]]);
  if (isFocusEnd(context, line[end])) {
    // The side of the focus that faces the other end, where the arrangement says so.
    const side = sides.mateSide.get(other) ?? sides.sideOfBlock.get(blockOf(other));
    if (side !== undefined) return [{ side, cost: 0 }];
  }
  const toward = sidesTowards(boxOf(scene, line[end]), boxOf(scene, line[OTHER[end]]));
  // A neighbour's line to the focus leaves by the side that faces the focus, where it can.
  const placedOn = !inFocus.has(other)
    ? undefined
    : ((other === focusUnit ? sides.mateSide.get(unit) : undefined) ??
      sides.sideOfBlock.get(blockOf(unit)));
  if (placedOn === undefined)
    return SIDES.map((side) => ({ side, cost: toward.has(side) ? 0 : OFF_SIDE }));
  return SIDES.map((side) => ({
    side,
    cost: side === OPPOSITE[placedOn] ? 0 : toward.has(side) ? OFF_SIDE : 2 * OFF_SIDE,
  }));
}

/** The sides of `own` beyond which the middle of `there` lies; at least one. */
function sidesTowards(own: ViewBox, there: ViewBox): ReadonlySet<Side> {
  const toward = new Set<Side>();
  const centre = middleOfBox(there);
  if (centre.y < own.y) toward.add("top");
  if (centre.y > own.y + own.height) toward.add("bottom");
  if (centre.x < own.x) toward.add("left");
  if (centre.x > own.x + own.width) toward.add("right");
  if (toward.size === 0) toward.add(centre.y >= middleOfBox(own).y ? "bottom" : "top");
  return toward;
}

/** The ends on one side of a card. */
interface SideEnds {
  readonly id: string;
  readonly side: Side;
  readonly ends: { readonly line: Line; readonly end: End; readonly key: readonly number[] }[];
}

/**
 * The ports of every line's ends on the sides `chosen` for them, ordered by the lines as `sketch`
 * draws them: spread along each side of a card, straight across where a line has two facing sides
 * to itself, and on a lane's border across from the other end.
 */
export function spreadPorts(
  scene: Scene,
  chosen: ReadonlyMap<string, EndSides>,
  sketch: ReadonlyMap<string, readonly ViewPoint[]>,
): Ports {
  const bySide = endsBySide(scene, chosen, sketch);
  const ports = new Map<string, Port>();
  for (const ends of bySide.values()) spreadAlongSide(scene, ends, ports);
  for (const line of scene.lines) {
    const sides = chosen.get(line.edge.id) as EndSides;
    if (OPPOSITE[sides.from] !== sides.to) continue;
    if (bySide.get(`${line.from}|${sides.from}`)?.ends.length !== 1) continue;
    if (bySide.get(`${line.to}|${sides.to}`)?.ends.length !== 1) continue;
    const straight = straightPorts(scene, line, sides);
    if (straight === undefined) continue;
    ports.set(portKey(line, "from"), straight.from);
    ports.set(portKey(line, "to"), straight.to);
  }
  return new Map([...ports, ...borderPorts(scene, chosen, ports)]);
}

/**
 * The ends on every side of a card with their sort keys: those that turn towards the side's start
 * first, then those straight across, then those towards its end. A line to a side that faces this
 * one keeps the order of its other end; one that comes back to a side facing the same way (an arc
 * along a lane's far side) the reverse, so that the longer arc lies outside.
 */
function endsBySide(
  scene: Scene,
  chosen: ReadonlyMap<string, EndSides>,
  sketch: ReadonlyMap<string, readonly ViewPoint[]>,
): ReadonlyMap<string, SideEnds> {
  const bySide = new Map<string, SideEnds>();
  for (const line of scene.lines) {
    const sides = chosen.get(line.edge.id) as EndSides;
    for (const end of ["from", "to"] as const) {
      const id = line[end];
      const side = sides[end];
      if (scene.plan.context.lanes.has(id)) continue;
      const { direction, reach } = headingOf(scene, line, end, side, sketch);
      const entry = bySide.get(`${id}|${side}`) ?? { id, side, ends: [] };
      const key = [direction, sides[OTHER[end]] === side ? -reach : reach];
      entry.ends.push({ line, end, key });
      bySide.set(`${id}|${side}`, entry);
    }
  }
  return bySide;
}

/** Which way along `side` a line turns after leaving it, and how far along the side it reaches. */
function headingOf(
  scene: Scene,
  line: Line,
  end: End,
  side: Side,
  sketch: ReadonlyMap<string, readonly ViewPoint[]>,
): { readonly direction: number; readonly reach: number } {
  const other = alongSide(side, middleOfBox(boxOf(scene, line[OTHER[end]])));
  const own = alongSide(side, middleOfBox(boxOf(scene, line[end])));
  // As sketched (a line around the focus turns away from its other end), else towards its other
  // end.
  const drawn = sketch.get(line.edge.id) ?? [];
  const sketched = turnOf(end === "from" ? drawn : [...drawn].reverse(), side);
  const direction = sketched ?? (Math.abs(other - own) < 1 ? 0 : Math.sign(other - own));
  if (direction === 0 || drawn.length === 0) return { direction, reach: other };
  // A line around the focus reaches beyond its other end.
  const passed = drawn.map((q) => alongSide(side, q));
  const reach = direction < 0 ? Math.min(other, ...passed) : Math.max(other, ...passed);
  return { direction, reach };
}

/** The direction (along the side, -1 or 1) a route turns to after leaving `side`; undefined if straight. */
function turnOf(points: readonly ViewPoint[], side: Side): number | undefined {
  const [start, , next] = points;
  if (start === undefined || next === undefined) return undefined;
  const d = Math.sign(alongSide(side, next) - alongSide(side, start));
  return d === 0 ? undefined : d;
}

/**
 * Spreads the ends of one side over the whole side; where the last end would lie under the
 * card's badges, only up to them.
 */
function spreadAlongSide(
  scene: Scene,
  { id, side, ends }: SideEnds,
  ports: Map<string, Port>,
): void {
  const box = boxOf(scene, id);
  const sorted = [...ends].sort(
    (a, b) => compareKeys(a.key, b.key) || compareStrings(a.line.edge.id, b.line.edge.id),
  );
  const whole = sideLength(box, side) - 2 * PORT_INSET;
  const last = PORT_INSET + (whole * sorted.length) / (sorted.length + 1);
  const free = freeStretch(scene, id, side);
  const length = last <= free ? whole : free - 2 * PORT_INSET;
  for (const [i, { line, end }] of sorted.entries())
    ports.set(
      portKey(line, end),
      portAt(box, side, PORT_INSET + (length * (i + 1)) / (sorted.length + 1)),
    );
}

/**
 * The ports of a line alone on two sides that face each other: opposite each other in the middle
 * of the common stretch (where an end would lie under badges, of the stretch left of them);
 * undefined where the sides have none.
 */
function straightPorts(
  scene: Scene,
  line: Line,
  sides: EndSides,
): Readonly<Record<End, Port>> | undefined {
  const a = boxOf(scene, line.from);
  const b = boxOf(scene, line.to);
  const startA = alongSide(sides.from, a);
  const startB = alongSide(sides.to, b);
  const freeA = freeStretch(scene, line.from, sides.from);
  const freeB = freeStretch(scene, line.to, sides.to);
  const low = Math.max(startA, startB) + PORT_INSET;
  const whole =
    Math.min(startA + sideLength(a, sides.from), startB + sideLength(b, sides.to)) - PORT_INSET;
  const middle = Math.round((low + whole) / 2);
  const clear = middle - startA <= freeA && middle - startB <= freeB;
  const high = clear ? whole : Math.min(startA + freeA, startB + freeB) - PORT_INSET;
  if (low > high) return undefined;
  const at = Math.round((low + high) / 2);
  return { from: portAt(a, sides.from, at - startA), to: portAt(b, sides.to, at - startB) };
}

/**
 * The ports of the ends on a lane's border (a department or site that is itself an end): across
 * from the other end where the border reaches, so that the line needs no turn, and `LANE` apart.
 */
function borderPorts(
  scene: Scene,
  chosen: ReadonlyMap<string, EndSides>,
  ports: Ports,
): Map<string, Port> {
  const wanted = scene.lines.flatMap((line) =>
    (["from", "to"] as const)
      .filter((end) => scene.plan.context.lanes.has(line[end]))
      .map((end) => {
        const id = line[end];
        const side = (chosen.get(line.edge.id) as EndSides)[end];
        const box = boxOf(scene, id);
        const there =
          ports.get(portKey(line, OTHER[end]))?.point ??
          middleOfBox(boxOf(scene, line[OTHER[end]]));
        const start = alongSide(side, box);
        const low = start + PORT_INSET;
        const high = start + sideLength(box, side) - PORT_INSET;
        const at = Math.min(high, Math.max(low, alongSide(side, there))) - start;
        return { line, end, id, side, box, at };
      }),
  );
  wanted.sort(
    (a, b) =>
      compareStrings(a.id, b.id) ||
      compareStrings(a.side, b.side) ||
      a.at - b.at ||
      compareStrings(a.line.edge.id, b.line.edge.id),
  );
  const result = new Map<string, Port>();
  let previous: { id: string; side: Side; at: number } | undefined;
  for (const { line, end, id, side, box, at: want } of wanted) {
    const at =
      previous?.id === id && previous.side === side ? Math.max(want, previous.at + LANE) : want;
    previous = { id, side, at };
    result.set(portKey(line, end), portAt(box, side, at));
  }
  return result;
}

/**
 * How far along a card's side, from its start, the stretch reaches that lines may end on: a
 * compound card's top only up to its badges (their box reaches above the card, and the line's
 * last stub runs straight out of the port), as a route the header detours end on a card's top
 * (`endX`); else the whole side. The ends keep a port's inset from either end of it.
 */
function freeStretch(scene: Scene, id: string, side: Side): number {
  const box = boxOf(scene, id);
  const size = sideLength(box, side);
  const badges = side === "top" ? scene.badgeBoxes.get(id) : undefined;
  if (badges === undefined) return size;
  return Math.max(2 * PORT_INSET, Math.min(size, badges.x - box.x));
}

function boxOf(scene: Scene, id: string): ViewBox {
  return scene.items.boxes.get(id) as ViewBox;
}

function sideLength(box: ViewBox, side: Side): number {
  return side === "top" || side === "bottom" ? box.width : box.height;
}

function alongSide(side: Side, p: ViewPoint): number {
  return side === "top" || side === "bottom" ? p.x : p.y;
}

function middleOfBox(box: ViewBox): ViewPoint {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

function compareKeys(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const d = (a[i] as number) - (b[i] as number);
    if (d !== 0) return d;
  }
  return a.length - b.length;
}

function portAt(box: ViewBox, side: Side, offset: number, cost = 0): Port {
  return {
    point:
      side === "top"
        ? { x: Math.round(box.x + offset), y: box.y }
        : side === "bottom"
          ? { x: Math.round(box.x + offset), y: box.y + box.height }
          : side === "left"
            ? { x: box.x, y: Math.round(box.y + offset) }
            : { x: box.x + box.width, y: Math.round(box.y + offset) },
    side,
    cost,
  };
}
