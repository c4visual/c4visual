import { compareStrings } from "../compare";
import type { ViewBox, ViewPoint } from "../types";
import { BADGE_OVERHANG, GROUP_INSET, GROUP_LABEL_ROOM } from "./sizes";

/**
 * Routes into a compound element card keep its header text free.
 *
 * ELK leads an edge from outside into a child of a compound card through the card's top, straight
 * down through the header to the child; ELK 0.12 has no option against it (ports on the card's
 * sides crash or scatter the layout, see packages/views/CLAUDE.md). A route may cross the empty
 * part of a header, never what the header shows: icon, title and meta line, and the badges at its
 * top right (`compoundHeaderBoxes` in `sizes.ts`, the card's `text`). Routes that miss it stay as
 * ELK laid them out; a route that would cross it takes a short jog:
 *
 * - **Shift:** its drop through the header moves sideways, past the text, to where the route
 *   still ends on its target's top or reaches its turn below the text: its horizontal arrival
 *   above the card ends there instead, or it jogs sideways a lane above the card. Only where no
 *   node, label, header text or other route lies in the way and its own label stays beside it;
 *   of those shifts, the one that crosses the fewest other routes.
 * - **Detour:** a route that cannot shift (its child lies below the text) goes around the header:
 *   from above along the top of the card (a "hook"), down beside it (a "corridor"), into the card
 *   below its header (a "lane") and down into the child. Detours need room: ELK lays the card out
 *   larger than it is drawn, by `detourRoom` on the left and the right and the room for the hooks
 *   on top, which ELK keeps clear of everything else, and `laneRoom` between the header and the
 *   children. `clearHeaders` reports the detour levels each card needs; `layoutView` runs ELK
 *   again with that room. The detours are split between the card's left and right side and nested
 *   (the outermost child takes the outermost corridor), so they never cross each other.
 * - **Ends beside them**: a route that ends on a card's top (a leading or interface edge)
 *   and arrives horizontally above it moves its way down along the top, past a shifted drop or a
 *   hook that now crosses it, where that crosses fewer routes; it gains no bend.
 *
 * Group lanes keep their label row free the same way (`laneLabelBox` in `sizes.ts`): a
 * route through it shifts beside it, or runs under it on a level of its own between the label and
 * the lane's members (`underLabel`); lanes get those levels from ELK in a further run
 * (`lanePadding`), never detour room.
 */

/** Distance between parallel detour segments, and from a detour to the card. */
export const ROUTE_LANE = 8;

/**
 * How many candidate ways `clearHeaders` weighs in one call: every shifted drop, way under
 * a lane label and moved end it checks against the nodes, labels, header text and other routes
 * counts one. A wide lane offers a route a drop every 8 px (`ROUTE_LANE`) on every level above it:
 * tens of thousands of ways for one route, a million for the landscape of a company of 70
 * systems. The count is the pass's own work, never time, so the same graph gets the same layout
 * on every machine (root invariant 2). When it is spent, the routes not yet looked at stay as ELK
 * laid them out and ask for no room, and the cards and lanes whose text one of them crosses are
 * named in `HeaderClearance.crossed` (`layout.uncleared`).
 *
 * A budget that is a count, never time: the example's views weigh at most about 10 000 ways in a
 * call, the landscape of 70 systems up to 110 000, so both are cleared whole; a call that spends
 * it all takes about half a second. From about 100 systems a landscape spends it all and keeps 1
 * to 8 cards or lanes uncleared (the numbers and what twice the budget would buy are in
 * packages/views/CLAUDE.md, "The pass's cost").
 */
export const DETOUR_BUDGET = 120_000;

/** Padding of a compound element card on the left, right and bottom. */
const CARD_INSET = 12;

/** Detour levels of a card that `detours` routes go around: one per route on each side. */
export function detourLevels(detours: number): number {
  return Math.ceil(detours / 2);
}

/**
 * Which children of a compound card lie below its header text however ELK places them, so
 * that the routes into them cannot come down beside the text and go around the header:
 *
 * - `every`: the children fit side by side, `spacing` apart, within the card's minimum width
 *   (`width`; ELK then keeps the card that wide), and the text (`text` wide, from the card's left
 *   edge) reaches the card's right inset;
 * - `first`: else, when each child would lie below the text as the leftmost one (ELK lays the
 *   leftmost child out at the card's inset), the leftmost child, whichever it is;
 * - `undefined`: neither.
 *
 * `children`: the widths of the card's children, none of which has members of its own.
 * `layoutView` gives such a card the detour room for those routes in the same ELK run instead of
 * a further one.
 */
export function childrenBelowText(
  width: number,
  text: number,
  children: readonly number[],
  spacing: number,
): "every" | "first" | undefined {
  if (children.length === 0) return undefined;
  const row = children.reduce((sum, child) => sum + child, 0) + spacing * (children.length - 1);
  if (text >= width - CARD_INSET && row <= width - 2 * CARD_INSET) return "every";
  return children.every((child) => CARD_INSET + child <= text) ? "first" : undefined;
}

/** Room on the left and right of a card for the corridors (0 without detours). */
export function detourRoom(levels: number): number {
  return levels === 0 ? 0 : ROUTE_LANE * (levels + 1);
}

/**
 * How far above a card the hook of a detour at `level` runs: a lane per level, one more above a
 * card with badges (they reach 10px above it, `BADGE_OVERHANG`).
 */
function hookOffset(level: number, badges: boolean): number {
  return ROUTE_LANE * (level + 1 + (badges ? 1 : 0));
}

/** Room above a card for the hooks (0 without detours): one lane above the topmost hook. */
function topRoom(levels: number, badges: boolean): number {
  return levels === 0 ? 0 : hookOffset(levels, badges);
}

/** Room between a card's header and its children for the lanes (0 without detours). */
export function laneRoom(levels: number): number {
  return levels === 0 ? 0 : ROUTE_LANE * (levels + 1);
}

/**
 * ELK padding of a compound element card (`badges`: whether it has any; `header`: its header's
 * height, `compoundHeaderHeight`): the room for hooks, the header, the lanes and a child's finding
 * badge (10px above it) above the children; 12px on the other sides plus the room for corridors.
 */
export function compoundPadding(levels: number, badges: boolean, header: number): string {
  const top = topRoom(levels, badges) + header + laneRoom(levels) + BADGE_OVERHANG;
  const side = CARD_INSET + detourRoom(levels);
  return `[top=${top},left=${side},bottom=${CARD_INSET},right=${side}]`;
}

/**
 * ELK padding of a group lane: its label row and, below the label, `room` levels for the routes
 * that run under it (`underLabel`); `GROUP_INSET` on the other sides.
 */
export function lanePadding(room: number): string {
  const top = GROUP_LABEL_ROOM + ROUTE_LANE * room;
  return `[top=${top},left=${GROUP_INSET},bottom=${GROUP_INSET},right=${GROUP_INSET}]`;
}

/** The drawn card inside the box ELK laid out for it (the detour room on the left, right, top). */
export function cardBox(outer: ViewBox, levels: number, badges: boolean): ViewBox {
  const side = detourRoom(levels);
  const top = topRoom(levels, badges);
  return {
    x: outer.x + side,
    y: outer.y + top,
    width: outer.width - 2 * side,
    height: outer.height - top,
  };
}

/** An edge as ELK routes it: from `source` to `target`, with absolute whole-px points. */
export interface ElkRoute {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly points: readonly ViewPoint[];
}

/** The enclosing item of every item that has one (a node's parent node or group). */
export type Parents = ReadonlyMap<string, string>;

function ancestorsOf(id: string, parents: Parents): string[] {
  const ancestors: string[] = [];
  for (let parent = parents.get(id); parent !== undefined; parent = parents.get(parent)) {
    ancestors.push(parent);
  }
  return ancestors;
}

/**
 * The compounds an edge enters from outside: the `compounds` among the target's ancestors that do
 * not also contain the source (nearest first).
 */
function enteredCompounds(
  route: Pick<ElkRoute, "source" | "target">,
  parents: Parents,
  compounds: ReadonlySet<string>,
): string[] {
  const around = new Set([route.source, ...ancestorsOf(route.source, parents)]);
  const entered: string[] = [];
  for (const ancestor of ancestorsOf(route.target, parents)) {
    if (around.has(ancestor)) break;
    if (compounds.has(ancestor)) entered.push(ancestor);
  }
  return entered;
}

/**
 * A compound element card: the box ELK laid out, the card drawn inside it, its detour levels
 * (room for detours, 0 without) and what its header shows. Or a group lane (`lane`): its
 * box, no levels, and its label row as the text.
 */
export interface DetourCard {
  readonly id: string;
  /**
   * A group lane: routes shift past its label or run under it, never around it (lanes get no
   * detour levels).
   */
  readonly lane?: boolean;
  /** A lane's levels below its label for routes that run under it (`underLabel`). */
  readonly room?: number;
  readonly outer: ViewBox;
  readonly card: ViewBox;
  readonly levels: number;
  /** The header's height (`compoundHeaderHeight`): the lanes run below it. */
  readonly header: number;
  /** The header's text box and badge box (`compoundHeaderBoxes`): no route may cross them. */
  readonly text: readonly ViewBox[];
}

/** What else is drawn, so that a moved route segment never runs through it. */
export interface Surroundings {
  /** The drawn nodes by id (groups left out: routes cross their borders anyway). */
  readonly nodes: ReadonlyMap<string, ViewBox>;
  /** The label box of every edge that has one, by edge id. */
  readonly labels: ReadonlyMap<string, ViewBox>;
  /** How far a label box may lie from its route (ELK's `elk.spacing.edgeLabel` plus rounding). */
  readonly labelGap: number;
  /** Every route as ELK laid it out. */
  readonly routes: readonly ElkRoute[];
  readonly parents: Parents;
}

type Segment = readonly [ViewPoint, ViewPoint];

function segmentsOf(points: readonly ViewPoint[]): Segment[] {
  const segments: Segment[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    if (a !== undefined && b !== undefined) segments.push([a, b]);
  }
  return segments;
}

/** The box a segment spans (zero wide or high). */
function boxAround(a: ViewPoint, b: ViewPoint): ViewBox {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

function overlaps(a: ViewBox, b: ViewBox): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Whether a route runs through one of the boxes (running along a box's edge is fine). */
function crosses(points: readonly ViewPoint[], boxes: readonly ViewBox[]): boolean {
  return segmentsOf(points).some(([a, b]) => boxes.some((box) => overlaps(boxAround(a, b), box)));
}

/** Whether a node (other than `card` and the items around it) or a label lies in `area`. */
function blocked(area: ViewBox, card: string, around: Surroundings): boolean {
  const skip = new Set([card, ...ancestorsOf(card, around.parents)]);
  for (const [id, box] of around.nodes) {
    if (!skip.has(id) && overlaps(box, area)) return true;
  }
  for (const box of around.labels.values()) {
    if (overlaps(box, area)) return true;
  }
  return false;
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

/** Whether a route's label (if it has one) lies beside the given part of the route. */
function labelBeside(route: string, part: readonly ViewPoint[], around: Surroundings): boolean {
  const label = around.labels.get(route);
  return label === undefined || distanceToRoute(label, part) <= around.labelGap;
}

// --- Shifts ----------------------------------------------------------------------------------

/** Whether two parallel segments run side by side less than a lane apart. */
function alongside([a, b]: Segment, [c, d]: Segment): boolean {
  const spans = (p: number, q: number, r: number, s: number) =>
    Math.max(Math.min(p, q), Math.min(r, s)) < Math.min(Math.max(p, q), Math.max(r, s));
  if (a.x === b.x && c.x === d.x) {
    return Math.abs(a.x - c.x) < ROUTE_LANE && spans(a.y, b.y, c.y, d.y);
  }
  if (a.y === b.y && c.y === d.y) {
    return Math.abs(a.y - c.y) < ROUTE_LANE && spans(a.x, b.x, c.x, d.x);
  }
  return false;
}

/** The candidate ways one `clearHeaders` call has weighed, and how many it may (`DETOUR_BUDGET`). */
interface Work {
  spent: number;
  readonly budget: number;
}

function spentOut(work: Work): boolean {
  return work.spent >= work.budget;
}

/** The width of the columns and the height of the rows of a `Grid`. */
const CELL = 128;

function cellOf(coordinate: number): number {
  return Math.floor(coordinate / CELL);
}

/**
 * Boxes by the columns and rows they reach into: a vertical segment can only run through
 * the boxes of its column, a horizontal one through those of its row, so a candidate way is
 * checked against the few boxes near it and not against everything drawn.
 */
interface Grid<T> {
  readonly all: readonly T[];
  readonly columns: ReadonlyMap<number, readonly T[]>;
  readonly rows: ReadonlyMap<number, readonly T[]>;
}

function gridOf<T>(items: readonly T[], boxOf: (item: T) => ViewBox): Grid<T> {
  const columns = new Map<number, T[]>();
  const rows = new Map<number, T[]>();
  const add = (cells: Map<number, T[]>, from: number, to: number, item: T) => {
    for (let cell = cellOf(from); cell <= cellOf(to); cell++) {
      const list = cells.get(cell);
      if (list === undefined) cells.set(cell, [item]);
      else list.push(item);
    }
  };
  for (const item of items) {
    const box = boxOf(item);
    add(columns, box.x, box.x + box.width, item);
    add(rows, box.y, box.y + box.height, item);
  }
  return { all: items, columns, rows };
}

const NONE: readonly never[] = [];

/** The items of a grid a segment can run through: those of its column or row. */
function along<T>(grid: Grid<T>, [a, b]: Segment): readonly T[] {
  if (a.x === b.x) return grid.columns.get(cellOf(a.x)) ?? NONE;
  if (a.y === b.y) return grid.rows.get(cellOf(a.y)) ?? NONE;
  return grid.all;
}

/** A segment of a route, by the route's id. */
interface RoutePart {
  readonly id: string;
  readonly segment: Segment;
}

/**
 * The segments of every route as it runs now, the vertical ones by the column of their x and the
 * horizontal ones by the row of their y: a candidate way is compared with the segments
 * near it. Before, every candidate was compared with every segment of every route, derived anew
 * each time; that was most of the time a large landscape took.
 */
interface RouteGrid {
  readonly vertical: Map<number, RoutePart[]>;
  readonly horizontal: Map<number, RoutePart[]>;
}

function eachCell(segment: Segment, visit: (cells: keyof RouteGrid, cell: number) => void): void {
  const [a, b] = segment;
  if (a.x === b.x) visit("vertical", cellOf(a.x));
  if (a.y === b.y) visit("horizontal", cellOf(a.y));
}

function addRoute(grid: RouteGrid, id: string, points: readonly ViewPoint[]): void {
  for (const segment of segmentsOf(points)) {
    eachCell(segment, (cells, cell) => {
      const list = grid[cells].get(cell);
      if (list === undefined) grid[cells].set(cell, [{ id, segment }]);
      else list.push({ id, segment });
    });
  }
}

function removeRoute(grid: RouteGrid, id: string, points: readonly ViewPoint[]): void {
  for (const segment of segmentsOf(points)) {
    eachCell(segment, (cells, cell) => {
      const list = grid[cells].get(cell);
      if (list !== undefined) {
        grid[cells].set(
          cell,
          list.filter((part) => part.id !== id),
        );
      }
    });
  }
}

/**
 * The other routes' segments a segment can run alongside: parallel ones less than a lane away,
 * so those in its own column or row and the ones next to it.
 */
function parallelParts(grid: RouteGrid, [a, b]: Segment, visit: (part: RoutePart) => void): void {
  const near = (cells: Map<number, RoutePart[]>, at: number) => {
    for (let cell = cellOf(at - ROUTE_LANE); cell <= cellOf(at + ROUTE_LANE); cell++) {
      for (const part of cells.get(cell) ?? NONE) visit(part);
    }
  };
  if (a.x === b.x) near(grid.vertical, a.x);
  if (a.y === b.y) near(grid.horizontal, a.y);
}

/** The other routes' segments a segment can cross: those at right angles to it within its span. */
function acrossParts(grid: RouteGrid, [a, b]: Segment, visit: (part: RoutePart) => void): void {
  const within = (cells: Map<number, RoutePart[]>, from: number, to: number) => {
    for (let cell = cellOf(Math.min(from, to)); cell <= cellOf(Math.max(from, to)); cell++) {
      for (const part of cells.get(cell) ?? NONE) visit(part);
    }
  };
  if (a.y === b.y) within(grid.vertical, a.x, b.x);
  else if (a.x === b.x) within(grid.horizontal, a.y, b.y);
}

/** What a shifted drop must keep clear of. */
interface ShiftContext {
  readonly around: Surroundings;
  /** The header boxes of every card. */
  readonly text: Grid<ViewBox>;
  /** `around`'s nodes and labels. */
  readonly nodes: Grid<readonly [string, ViewBox]>;
  readonly labels: Grid<ViewBox>;
  /** Every route as it runs now (ELK's, or shifted); changed with `moveRoute` only. */
  readonly current: Map<string, readonly ViewPoint[]>;
  /** The segments of the routes in `current`. */
  readonly parts: RouteGrid;
  /** The ends of every route and the items around them, by route id (`conflicts`). */
  readonly own: Map<string, ReadonlySet<string>>;
  readonly work: Work;
}

function shiftContext(
  around: Surroundings,
  text: readonly ViewBox[],
  routes: readonly ElkRoute[],
  budget: number,
): ShiftContext {
  const parts: RouteGrid = { vertical: new Map(), horizontal: new Map() };
  for (const route of routes) addRoute(parts, route.id, route.points);
  return {
    around,
    text: gridOf(text, (box) => box),
    nodes: gridOf([...around.nodes], ([, box]) => box),
    labels: gridOf([...around.labels.values()], (box) => box),
    current: new Map(routes.map((route) => [route.id, route.points])),
    parts,
    own: new Map(),
    work: { spent: 0, budget },
  };
}

/** A route runs along new points from now on. */
function moveRoute(context: ShiftContext, id: string, points: readonly ViewPoint[]): void {
  const { current } = context;
  const before = current.get(id);
  if (before !== undefined) removeRoute(context.parts, id, before);
  addRoute(context.parts, id, points);
  current.set(id, points);
}

function ownItems(route: ElkRoute, context: ShiftContext): ReadonlySet<string> {
  let own = context.own.get(route.id);
  if (own === undefined) {
    const { parents } = context.around;
    own = new Set([
      route.source,
      route.target,
      ...ancestorsOf(route.source, parents),
      ...ancestorsOf(route.target, parents),
    ]);
    context.own.set(route.id, own);
  }
  return own;
}

/**
 * How much a route's new points from `from` on are in the way, counted until `limit`: through a
 * node other than its ends and the items around them, or through header text, they are unusable
 * (infinite); per segment, each label it runs through and each other route it runs alongside
 * counts one (a label or route touched by two segments counts twice, so a way on top of another
 * route's arrival and drop costs more than one beside them), and their own label left away from
 * them one more.
 */
function conflicts(
  route: ElkRoute,
  points: readonly ViewPoint[],
  from: number,
  context: ShiftContext,
  limit: number,
): number {
  const { around } = context;
  const own = ownItems(route, context);
  let count = 0;
  for (const segment of segmentsOf(points.slice(Math.max(0, from - 1)))) {
    const area = boxAround(...segment);
    for (const [id, box] of along(context.nodes, segment)) {
      if (overlaps(area, box) && !own.has(id)) return Number.POSITIVE_INFINITY;
    }
    if (along(context.text, segment).some((box) => overlaps(area, box)))
      return Number.POSITIVE_INFINITY;
    for (const box of along(context.labels, segment)) {
      if (overlaps(area, box) && ++count >= limit) return count;
    }
    // Each other route it runs alongside, once.
    const beside = new Set<string>();
    parallelParts(context.parts, segment, (part) => {
      if (part.id !== route.id && !beside.has(part.id) && alongside(segment, part.segment))
        beside.add(part.id);
    });
    count += beside.size;
    if (count >= limit) return limit;
  }
  return labelBeside(route.id, points, around) ? count : count + 1;
}

/**
 * Whether a route's new points are free from `from` on: no node other than its ends and the
 * items around them, no label, no header text, no other route alongside; its own label stays
 * beside it.
 */
function freeFrom(
  route: ElkRoute,
  points: readonly ViewPoint[],
  from: number,
  context: ShiftContext,
): boolean {
  return conflicts(route, points, from, context, 1) === 0;
}

/** Whether two orthogonal segments cross (each one's inside, not at an end). */
function crossing([a, b]: Segment, [c, d]: Segment): boolean {
  const across = (h: Segment, v: Segment) =>
    Math.min(h[0].x, h[1].x) < v[0].x &&
    v[0].x < Math.max(h[0].x, h[1].x) &&
    Math.min(v[0].y, v[1].y) < h[0].y &&
    h[0].y < Math.max(v[0].y, v[1].y);
  if (a.y === b.y && c.x === d.x) return across([a, b], [c, d]);
  if (a.x === b.x && c.y === d.y) return across([c, d], [a, b]);
  return false;
}

/** How often a route's points from `from` on cross the other routes. */
function crossings(
  route: ElkRoute,
  points: readonly ViewPoint[],
  from: number,
  context: ShiftContext,
): number {
  let count = 0;
  for (const segment of segmentsOf(points.slice(Math.max(0, from - 1)))) {
    acrossParts(context.parts, segment, (part) => {
      if (part.id !== route.id && crossing(segment, part.segment)) count++;
    });
  }
  return count;
}

/**
 * x where a shifted drop may come down instead of `x`, nearest first: just beside each box it
 * crosses, then a lane further away at a time, within `lo`..`hi`.
 */
function dropCandidates(x: number, lo: number, hi: number, boxes: readonly ViewBox[]): number[] {
  const xs = new Set<number>();
  for (const box of boxes) {
    for (let right = box.x + box.width; right <= hi; right += ROUTE_LANE) {
      if (right >= lo) xs.add(right);
    }
    for (let left = box.x; left >= lo; left -= ROUTE_LANE) {
      if (left <= hi) xs.add(left);
    }
  }
  return [...xs].sort((a, b) => Math.abs(a - x) - Math.abs(b - x) || a - b);
}

/** Whether a card has badges (its header shows a badge box besides the text box). */
function badged(card: DetourCard): boolean {
  return card.text.length > 1;
}

/**
 * Where a shifted route jogs sideways above a card: a lane above it, and above its badges; above
 * a card with detour room at the top of the room, a lane above its hooks.
 */
function jogY(card: DetourCard): number {
  if (card.levels > 0) return card.outer.y;
  let y = card.card.y - ROUTE_LANE;
  while (card.text.some((box) => box.y <= y && y <= box.y + box.height)) y -= ROUTE_LANE;
  return y;
}

/** A shifted route, and the index from which on its points differ from ELK's. */
interface Shift {
  readonly points: ViewPoint[];
  readonly from: number;
  /** A way under a lane's label (`underLabel`). */
  readonly under?: boolean;
}

/**
 * The candidate ways one after the other, built only when `cheapest` weighs them: a route may
 * have tens of thousands, of which the call's work (`DETOUR_BUDGET`) weighs only the first.
 */
function* chain(...parts: readonly Iterable<Shift>[]): Generator<Shift> {
  for (const part of parts) yield* part;
}

/**
 * Of the `shifts`, the first of those that cross the fewest other routes: of the free ones
 * (`strict`), or else of those least in the way (`conflicts`) that keep clear of every node and
 * header text. Undefined if there is none. Every shift it weighs counts against the call's work
 * (`DETOUR_BUDGET`); when that is spent, it is the best of those weighed until then.
 */
function cheapest(
  route: ElkRoute,
  shifts: Iterable<Shift>,
  context: ShiftContext,
  strict: boolean,
): Shift | undefined {
  let found:
    | { readonly shift: Shift; readonly cost: number; readonly crossings: number }
    | undefined;
  for (const shift of shifts) {
    if (spentOut(context.work)) break;
    context.work.spent++;
    const { points, from } = shift;
    const cost = strict
      ? freeFrom(route, points, from, context)
        ? 0
        : Number.POSITIVE_INFINITY
      : conflicts(route, points, from, context, Number.POSITIVE_INFINITY);
    if (cost === Number.POSITIVE_INFINITY || (found !== undefined && cost > found.cost)) continue;
    const count = crossings(route, points, from, context);
    if (found === undefined || cost < found.cost || count < found.crossings) {
      found = { shift, cost, crossings: count };
    }
    if (cost === 0 && count === 0) break;
  }
  return found?.shift;
}

/** A shifted drop (`shiftedDrop`). */
interface DropShift {
  /** The shifted route; undefined if no shift is free. */
  readonly points?: ViewPoint[];
  /**
   * The lane under whose label the route runs (`underLabel`), or would with room for it: no
   * shift keeps its drop beside the label.
   */
  readonly under?: DetourCard;
}

/** At most this many drops beside a lane's label are tried, nearest first (`underLabel`). */
const UNDER_LABEL_DROPS = 24;

/**
 * How far beside a lane a drop under its label may come down (`underLabel`): in a narrow lane
 * the label leaves little room beside it, and the drop may run outside the lane, between it and
 * its neighbours (ELK keeps 32px between top-level items), and enter it from the side.
 */
const UNDER_LABEL_OUTSIDE = 3 * ROUTE_LANE;

/**
 * y of the levels below a lane's label: `room` of them, a lane apart, the first a lane
 * below the label. ELK keeps them free above the lane's members (`lanePadding`).
 */
function underLabelLevels(lane: DetourCard): number[] {
  const label = lane.text[0];
  if (label === undefined) return [];
  const bottom = label.y + label.height;
  return Array.from({ length: lane.room ?? 0 }, (_, level) => bottom + ROUTE_LANE * (level + 1));
}

/**
 * The drops of a route under a lane's label, for a drop through the label that no shift
 * keeps beside it (its target lies below the label): the route comes down beside the label, in
 * the lane or just beside it (`UNDER_LABEL_OUTSIDE`), runs below the label at one of the lane's
 * levels back to where it came down
 * (`turn`'s x) and on down as before. It comes down from its start on the lane's top (`starts`),
 * or from its horizontal arrival above the lane (`arrives`), or jogs sideways above the lane
 * first, a lane above it or higher.
 */
function* underLabel(
  points: readonly ViewPoint[],
  from: number,
  to: number,
  lane: DetourCard,
  how: { readonly starts: boolean; readonly arrives: boolean; readonly jog: number },
): Generator<Shift> {
  const above = points[from];
  const turn = points[to];
  if (above === undefined || turn === undefined) return;
  const { card } = lane;
  const xs = dropCandidates(
    above.x,
    card.x - UNDER_LABEL_OUTSIDE,
    card.x + card.width + UNDER_LABEL_OUTSIDE,
    lane.text,
  ).slice(0, UNDER_LABEL_DROPS);
  const levels = underLabelLevels(lane).filter((y) => y < turn.y);
  const jogs: number[] = [];
  if (!how.starts) {
    for (let level = 0; level < levels.length; level++) {
      const y = how.jog - ROUTE_LANE * level;
      if (y > above.y) jogs.push(y);
    }
  }
  for (const x of xs) {
    for (const y of levels) {
      const tail = [{ x, y }, { x: turn.x, y }, ...points.slice(to)];
      if (how.starts) yield { points: [{ x, y: above.y }, ...tail], from, under: true };
      if (how.arrives) {
        yield { points: [...points.slice(0, from), { x, y: above.y }, ...tail], from, under: true };
      }
      for (const jog of jogs) {
        const head = [...points.slice(0, from + 1), { x: above.x, y: jog }, { x, y: jog }];
        yield { points: [...head, ...tail], from, under: true };
      }
    }
  }
}

/**
 * A route that runs through a lane's label on a vertical segment, under the label instead
 * (`underLabel`): a segment down through it as the route runs, one up through it (a route
 * that climbs into the lane from below) on the route turned around. Undefined if the route runs
 * through no label of the lane; no points if no way under it keeps clear of nodes and header text.
 */
function underLane(
  route: ElkRoute,
  points: readonly ViewPoint[],
  lane: DetourCard,
  context: ShiftContext,
): DropShift | undefined {
  for (const reversed of [false, true]) {
    const way = reversed ? [...points].reverse() : [...points];
    const from = segmentsOf(way).findIndex(
      ([a, b]) => vertical(a, b) && a.y < b.y && crosses([a, b], lane.text),
    );
    const above = way[from];
    if (above === undefined) continue;
    const how = {
      starts: from === 0 && (reversed ? route.target : route.source) === lane.id,
      arrives: way[from - 1]?.y === above.y,
      jog: jogY(lane),
    };
    const found = cheapest(route, underLabel(way, from, from + 1, lane, how), context, true);
    if (found === undefined) return {};
    const under = found.points;
    return { points: simplify(reversed ? [...under].reverse() : under) };
  }
  return undefined;
}

/**
 * The route with the drop that crosses the header text of the `hit` cards shifted sideways, past
 * the text; no points if no shift is free. The drop runs from the last point above the topmost
 * of these cards straight down to where the route turns below the text, or to its end on its
 * target's top (then the drop stays on that top). If the route arrives above the card
 * horizontally, the arrival ends above the new drop (no new bend), else the route jogs sideways
 * above the card. The rest of the route stays as ELK laid it out. A route from a lane to one of
 * its members (a department's `uses` edge) starts on the lane's top, and its start moves with
 * the drop.
 *
 * A route that no detour can take (`last`: it enters none of these cards, it ends on one of them)
 * tries more where no such shift is free: its arrival or its jog higher up, a lane at a
 * time, between where it comes down from and the card; below the label of a topmost lane
 * (`underLabel`); where none of those is free either, of them all the one least in the way
 * that keeps clear of every node and header text.
 */
function shiftedDrop(
  route: ElkRoute,
  hit: readonly DetourCard[],
  context: ShiftContext,
  last: boolean,
): DropShift {
  // ELK splits a route into sections where it enters a compound, so a straight drop may hold
  // points in the middle; the drop starts where the route last turns.
  const points = simplify(route.points);
  const topmost = hit.reduce((a, b) => (b.outer.y < a.outer.y ? b : a));
  const starts =
    topmost.lane === true && route.source === topmost.id && points[0]?.y === topmost.outer.y;
  const from = starts ? 0 : points.findLastIndex((point) => point.y < topmost.outer.y);
  const above = points[from];
  if (above === undefined) return {};
  const boxes = hit.flatMap((card) => card.text);
  const below = Math.max(...boxes.map((box) => box.y + box.height));
  let to = from + 1;
  for (; to < points.length - 1; to++) {
    const turn = points[to];
    if (turn !== undefined && turn.y >= below && points[to + 1]?.y === turn.y) break;
  }
  const turn = points[to];
  // Straight down from above the card to the turn.
  if (turn === undefined || points.slice(from, to + 1).some((p) => !vertical(above, p))) {
    return {};
  }
  const target = context.around.nodes.get(route.target);
  const ends = to === points.length - 1;
  if (ends && (target === undefined || turn.y !== target.y)) return {};
  const span = ends && target !== undefined ? target : topmost.card;
  const xs = dropCandidates(above.x, span.x + ROUTE_LANE, span.x + span.width - ROUTE_LANE, boxes);
  const rest = points.slice(to + 1);
  const before = points[from - 1];
  const jog = jogY(topmost);
  const arrives = !starts && before !== undefined && before.y === above.y;
  const moved = starts
    ? xs.map((x) => ({ points: [{ x, y: above.y }, { x, y: turn.y }, ...rest], from }))
    : [];
  const arrivals = arrives
    ? xs.map((x) => ({
        points: [...points.slice(0, from), { x, y: above.y }, { x, y: turn.y }, ...rest],
        from,
      }))
    : [];
  const jogs =
    !starts && above.y < jog
      ? xs.map((x) => ({
          points: [
            ...points.slice(0, from + 1),
            { x: above.x, y: jog },
            { x, y: jog },
            { x, y: turn.y },
            ...rest,
          ],
          from,
        }))
      : [];
  // The free one that crosses the fewest other routes; of those, an arrival before a jog (one
  // bend less), then the nearest.
  const shifts = [...moved, ...arrivals, ...jogs];
  const lane = topmost.lane ? topmost : undefined;
  const shifted = lane !== undefined && last ? undefined : cheapest(route, shifts, context, true);
  if (shifted !== undefined) return { points: shifted.points };
  if (!last) return {};

  // Higher up, nearest to the card first: an arrival turns off the vertical it comes down
  // on above `before`, a jog off the drop from `above`. Built one at a time as they are weighed:
  // a level every lane times every x is far more than the call's work weighs.
  const start = arrives ? points[from - 2] : above;
  const corner = arrives ? before : above;
  const top = arrives ? above.y : jog;
  const bottom = turn.y;
  function* higher(): Generator<Shift> {
    if (starts || start === undefined || corner === undefined || !vertical(start, corner)) return;
    const kept = points.slice(0, arrives ? from - 1 : from + 1);
    for (let y = top - ROUTE_LANE; y > start.y; y -= ROUTE_LANE) {
      for (const x of xs) {
        yield {
          points: [...kept, { x: corner.x, y }, { x, y }, { x, y: bottom }, ...rest],
          from: arrives ? from - 1 : from,
        };
      }
    }
  }
  if (lane !== undefined) {
    // A lane's label: of the ways beside it and under it, the free one that crosses the
    // fewest other routes. A route that runs under the label needs a level below it, and so does
    // one that finds no free way: until ELK leaves it the room, it takes the way beside the label
    // least in the way.
    const under = underLabel(points, from, to, lane, { starts, arrives, jog });
    const best = cheapest(route, chain(shifts, higher(), under), context, true);
    if (best !== undefined && best.under !== true) return { points: best.points };
    const found = best ?? cheapest(route, chain(shifts, higher()), context, false);
    return { ...(found === undefined ? {} : { points: found.points }), under: lane };
  }
  const found =
    cheapest(route, higher(), context, true) ??
    cheapest(route, chain(shifts, higher()), context, false);
  return { ...(found === undefined ? {} : { points: found.points }) };
}

// --- Detours ---------------------------------------------------------------------------------

/** Where a route enters a card from above and where it leaves the lane zone towards a child. */
export interface Entry {
  readonly route: string;
  readonly card: DetourCard;
  /** The last point before the route crosses the card's top (`points[from]`, above it). */
  readonly from: number;
  /** The first point below the lane zone (`points[to]`); the route goes on from there. */
  readonly to: number;
  /** x of the route where it crosses the card's top, y of the point above it. */
  readonly px: number;
  readonly py: number;
  /** x of the route where it leaves the lane zone towards the child. */
  readonly fx: number;
  /**
   * x where the route comes from when it arrives horizontally at `points[from]`, if its way down
   * may move from there to the card's side it comes from: nothing lies in between and its label
   * stays beside it.
   */
  readonly arrival?: number;
}

/** A vertical segment: the routes are rounded exactly orthogonal. */
function vertical(a: ViewPoint, b: ViewPoint): boolean {
  return a.x === b.x;
}

/** The bottom of a card's lane zone: the lanes run above it, the children start below it. */
function laneBottom(card: DetourCard): number {
  return card.card.y + card.header + laneRoom(card.levels);
}

function findEntry(route: ElkRoute, card: DetourCard, around: Surroundings): Entry | undefined {
  const { points } = route;
  const { outer } = card;
  const from = points.findIndex((a, i) => {
    const b = points[i + 1];
    return (
      b !== undefined &&
      vertical(a, b) &&
      a.y < outer.y &&
      b.y >= outer.y &&
      a.x >= outer.x &&
      a.x <= outer.x + outer.width
    );
  });
  const above = points[from];
  if (above === undefined) return undefined;
  const before = points[from - 1];
  let arrival: number | undefined;
  if (before !== undefined && before.y === above.y) {
    const side = before.x < above.x ? outer.x : outer.x + outer.width;
    const sweep = {
      x: Math.min(side, above.x),
      y: above.y - 1,
      width: Math.abs(side - above.x),
      height: outer.y - above.y + 1,
    };
    // The arrival may grow from `before` towards the side: no other route runs there.
    const along = {
      x: Math.min(side, before.x),
      y: above.y - 1,
      width: Math.abs(side - before.x),
      height: 2,
    };
    const free =
      !blocked(sweep, card.id, around) &&
      !around.routes.some(
        (other) =>
          other.id !== route.id &&
          segmentsOf(other.points).some(
            ([a, b]) => a.y === b.y && overlaps(boxAround(a, b), along),
          ),
      );
    if (free && labelBeside(route.id, points.slice(0, from), around)) arrival = before.x;
  }
  const bottom = laneBottom(card);
  for (let i = from + 1; i < points.length; i++) {
    const c = points[i - 1];
    const d = points[i];
    if (c === undefined || d === undefined) continue;
    if (c.y < bottom && d.y >= bottom) {
      if (!vertical(c, d)) return undefined;
      return {
        route: route.id,
        card,
        from,
        to: i,
        px: above.x,
        py: above.y,
        fx: d.x,
        ...(arrival === undefined ? {} : { arrival }),
      };
    }
  }
  return undefined;
}

/**
 * The detour of one route at its card: the side, the nesting level, and whether it leads its
 * horizontal arrival above the card on into the corridor (`shortcut`) or comes down to a hook
 * first.
 */
export interface Detour {
  readonly entry: Entry;
  readonly left: boolean;
  readonly level: number;
  readonly shortcut: boolean;
}

/** x of the corridor at `level` on one side of a card. */
function corridorX(card: ViewBox, left: boolean, level: number): number {
  const offset = ROUTE_LANE * (level + 1);
  return left ? card.x - offset : card.x + card.width + offset;
}

/** Whether a route arrives horizontally from the detour's side of where it goes down. */
function arrivesFrom(entry: Entry, left: boolean): boolean {
  return (
    entry.arrival !== undefined && (left ? entry.arrival < entry.px : entry.arrival > entry.px)
  );
}

/**
 * How much horizontal route a detour on one side adds: the lane from the side to the child, plus
 * the hook from the route to the side; a route that arrives from that side instead leads its
 * arrival to the side rather than to where it went down.
 */
function detourCost(entry: Entry, left: boolean): number {
  const { card } = entry.card;
  const side = left ? card.x : card.x + card.width;
  const lane = Math.abs(entry.fx - side);
  if (entry.arrival === undefined || !arrivesFrom(entry, left)) {
    return lane + Math.abs(entry.px - side);
  }
  return lane + Math.abs(entry.arrival - side) - Math.abs(entry.arrival - entry.px);
}

/**
 * Splits a card's detours between its left and right side, at most `levels` on each, and nests
 * them so they never cross: by the child's x, the left ones first; on the left the leftmost takes
 * the outermost level, on the right the rightmost. Of the possible splits, the one with the least
 * added route (on a tie, the one with more on the left). From the outermost level inwards, routes
 * that arrive from their side lead their arrival on into the corridor (an inner one only while
 * every outer one does, else it would cross the outer hooks).
 *
 * A card with fewer levels than its routes need (more than two per level) takes only the
 * outermost ones, `levels` on each side, within the room ELK laid out; the routes between them
 * stay as ELK laid them out (the card is then named in `HeaderClearance.crossed`), and the next
 * ELK run gives it the room for all of them.
 *
 * Exported for the tests only.
 */
export function assignDetours(entries: readonly Entry[]): Detour[] {
  const all = [...entries].sort(
    (a, b) => a.fx - b.fx || a.px - b.px || compareStrings(a.route, b.route),
  );
  const first = all[0];
  if (first === undefined) return [];
  const { levels } = first.card;
  if (levels <= 0) return [];
  const sorted = all.length > 2 * levels ? [...all.slice(0, levels), ...all.slice(-levels)] : all;
  const count = sorted.length;
  const cost = (split: number) =>
    sorted.reduce((sum, entry, i) => sum + detourCost(entry, i < split), 0);
  // At most `levels` on each side: the left takes from `count - levels` up to `levels`.
  let split = Math.min(count, levels);
  let least = cost(split);
  for (let candidate = split - 1; candidate >= Math.max(0, count - levels); candidate--) {
    const added = cost(candidate);
    if (added < least) {
      split = candidate;
      least = added;
    }
  }
  const sides = [
    sorted.slice(0, split).map((entry, i) => ({ entry, left: true, level: split - 1 - i })),
    sorted.slice(split).map((entry, i) => ({ entry, left: false, level: i })),
  ];
  return sides.flatMap((side) => {
    let open = true;
    return [...side]
      .sort((a, b) => b.level - a.level)
      .map(({ entry, left, level }) => {
        open &&= arrivesFrom(entry, left);
        return { entry, left, level, shortcut: open };
      });
  });
}

/**
 * The route with a detour: from the point above the card (or, for a shortcut, the arrival) into
 * the corridor, down to the lane, along it above the child and on down from there.
 */
function withDetour(points: readonly ViewPoint[], detour: Detour): ViewPoint[] {
  const { entry, left, level, shortcut } = detour;
  const { card } = entry.card;
  const offset = ROUTE_LANE * (level + 1);
  const hook = card.y - hookOffset(level, badged(entry.card));
  const corridor = corridorX(card, left, level);
  const lane = card.y + entry.card.header + offset;
  const down = [
    { x: corridor, y: lane },
    { x: entry.fx, y: lane },
  ];
  return shortcut
    ? [
        ...points.slice(0, entry.from),
        { x: corridor, y: entry.py },
        ...down,
        ...points.slice(entry.to),
      ]
    : [
        ...points.slice(0, entry.from + 1),
        { x: entry.px, y: hook },
        { x: corridor, y: hook },
        ...down,
        ...points.slice(entry.to),
      ];
}

function atTop(point: ViewPoint | undefined, card: DetourCard): point is ViewPoint {
  return (
    point !== undefined &&
    Math.abs(point.y - card.outer.y) <= 1 &&
    point.x >= card.outer.x &&
    point.x <= card.outer.x + card.outer.width
  );
}

/**
 * Where a route that ends on a card from above may end: on the card, a lane away from its sides,
 * and left of its badges (at most where they start, as a shifted drop does).
 */
function endX(x: number, card: DetourCard): number {
  const { card: box } = card;
  const badges = badged(card) ? card.text[1] : undefined;
  const right = Math.min(box.x + box.width - ROUTE_LANE, badges?.x ?? Number.POSITIVE_INFINITY);
  return Math.min(Math.max(x, box.x + ROUTE_LANE), right);
}

/**
 * A route that climbs beside a card and turns over its top to end on it: the part from where it
 * turns (`points[turn]`, beside the laid-out box) to its end. ELK turns above the laid-out box;
 * the turn moves down to just above the drawn card, below the hooks.
 */
interface Climb {
  readonly turn: number;
  readonly left: boolean;
  /** Where the route turns now: on its climb, just above the drawn card. */
  readonly x: number;
  readonly y: number;
}

function climbOf(points: readonly ViewPoint[], card: DetourCard): Climb | undefined {
  const n = points.length;
  const below = points[n - 4];
  const turn = points[n - 3];
  const over = points[n - 2];
  if (below === undefined || turn === undefined || over === undefined) return undefined;
  const { outer } = card;
  const beside = turn.x < outer.x || turn.x > outer.x + outer.width;
  const climbs = vertical(below, turn) && below.y >= card.card.y && turn.y < outer.y;
  if (!beside || !climbs || turn.y !== over.y) return undefined;
  return { turn: n - 3, left: turn.x < outer.x, x: below.x, y: card.card.y - ROUTE_LANE / 2 };
}

/**
 * The end of a route that ELK attached to the top of a card's laid-out box, led on to the drawn
 * card: straight down, or, if it would end beside the card, with a jog above the hooks; a route
 * that climbs beside the card turns over it just above the drawn card instead (`climb`).
 */
function attached(points: readonly ViewPoint[], card: DetourCard, climb?: Climb): ViewPoint[] {
  const end = points[points.length - 1];
  if (end === undefined) return [...points];
  const x = endX(end.x, card);
  if (climb !== undefined) {
    const { y } = climb;
    return [...points.slice(0, climb.turn), { x: climb.x, y }, { x, y }, { x, y: card.card.y }];
  }
  if (x === end.x) return [...points.slice(0, -1), { x, y: card.card.y }];
  const jog = card.outer.y + ROUTE_LANE / 2;
  return [...points.slice(0, -1), { x: end.x, y: jog }, { x, y: jog }, { x, y: card.card.y }];
}

/** Drops repeated points and points in the middle of a straight run. */
function simplify(points: readonly ViewPoint[]): ViewPoint[] {
  const result: ViewPoint[] = [];
  for (const point of points) {
    const last = result[result.length - 1];
    if (last !== undefined && last.x === point.x && last.y === point.y) continue;
    const before = result[result.length - 2];
    if (
      before !== undefined &&
      last !== undefined &&
      ((before.x === last.x &&
        last.x === point.x &&
        (last.y - before.y) * (point.y - last.y) > 0) ||
        (before.y === last.y && last.y === point.y && (last.x - before.x) * (point.x - last.x) > 0))
    ) {
      result[result.length - 1] = point;
      continue;
    }
    result.push(point);
  }
  return result;
}

// --- Ends beside moved routes ----------------------------------------------------------------

/**
 * The way of a route to its target (or, `reversed`, its source) on a compound card's top, turned
 * to end there, if it comes down onto the card from a horizontal arrival above it.
 */
function topEnd(
  route: ElkRoute,
  points: readonly ViewPoint[],
  cards: ReadonlyMap<string, DetourCard>,
  reversed: boolean,
): { readonly card: DetourCard; readonly way: readonly ViewPoint[] } | undefined {
  const card = cards.get(reversed ? route.source : route.target);
  if (card === undefined || card.lane) return undefined;
  const way = reversed ? [...points].reverse() : points;
  const [before, drop, end] = way.slice(-3);
  if (before === undefined || drop === undefined || end === undefined) return undefined;
  const comesDown = vertical(drop, end) && drop.y < end.y && end.y === card.card.y;
  return comesDown && before.y === drop.y && before.x !== drop.x ? { card, way } : undefined;
}

/**
 * Routes that end on a compound card's top (a leading or interface edge to the ERP or a zone)
 * where a route that `clearHeaders` moved (a drop shifted past the card's text, a detour's hook)
 * now crosses their arrival or way down: their way down moves along the card's top, a
 * lane at a time, to where it crosses the fewest routes (the nearest of those), if that is fewer
 * than now. Only routes that arrive horizontally above the card, so the arrival ends above the
 * new way down and no bend is added; only where nothing lies in the way (`freeFrom`) and the
 * route still ends on the card a lane from its sides and left of its badges (`endX`). Only the
 * header's text stays free, and the shifts look for the fewest crossings: the ends move instead
 * of further detours.
 */
function endsBesideMoved(
  routes: readonly ElkRoute[],
  cards: ReadonlyMap<string, DetourCard>,
  moved: ReadonlySet<string>,
  context: ShiftContext,
): Map<string, ViewPoint[]> {
  const { current } = context;
  const result = new Map<string, ViewPoint[]>();
  for (const route of routes) {
    for (const reversed of [false, true]) {
      if (spentOut(context.work)) return result;
      const top = topEnd(route, current.get(route.id) ?? route.points, cards, reversed);
      if (top === undefined) continue;
      const { card, way } = top;
      const n = way.length;
      const drop = way[n - 2];
      const end = way[n - 1];
      if (drop === undefined || end === undefined) continue;
      // The arrival and the way down, the part that moves.
      const own = segmentsOf(way.slice(-3));
      const crossedByMoved = [...moved].some(
        (id) =>
          id !== route.id &&
          segmentsOf(current.get(id) ?? []).some((part) => own.some((s) => crossing(s, part))),
      );
      if (!crossedByMoved) continue;
      const lo = endX(Number.NEGATIVE_INFINITY, card);
      const hi = endX(Number.POSITIVE_INFINITY, card);
      const xs: number[] = [];
      for (let step = ROUTE_LANE; end.x - step >= lo || end.x + step <= hi; step += ROUTE_LANE) {
        if (end.x - step >= lo) xs.push(end.x - step);
        if (end.x + step <= hi) xs.push(end.x + step);
      }
      const from = n - 2;
      const shifts = xs.map((x) => ({
        points: [...way.slice(0, from), { x, y: drop.y }, { x, y: end.y }],
        from,
      }));
      const now = crossings(route, way, from, context);
      const found = cheapest(route, shifts, context, true)?.points;
      if (found === undefined || crossings(route, found, from, context) >= now) continue;
      const points = simplify(reversed ? [...found].reverse() : found);
      result.set(route.id, points);
      moveRoute(context, route.id, points);
    }
  }
  return result;
}

// --- Both ------------------------------------------------------------------------------------

/** The routes with their headers cleared, and the room the cards need for that. */
export interface HeaderClearance {
  /** The new points of the routes that changed, by id. */
  readonly routes: Map<string, ViewPoint[]>;
  /**
   * The detour levels each card needs for the routes into it that can neither stay nor shift
   * (cards without such routes are left out), and the levels each lane needs below its label
   * for the routes that run under it. A card or lane with fewer levels than it needs
   * keeps those routes as ELK laid them out (or shifted as little in the way as can be):
   * `layoutView` runs ELK again with the room.
   */
  readonly levels: Map<string, number>;
  /**
   * The cards and lanes (ids, in the given order) whose header text or label a route still runs
   * through: one with fewer levels than it needs, one no detour or shift kept clear, or
   * one the call's work ran out before (`DETOUR_BUDGET`).
   */
  readonly crossed: string[];
  /** The candidate ways the call weighed: at most its budget (`DETOUR_BUDGET`). */
  readonly work: number;
}

/**
 * The routes in the order their drops through header text are moved: the routes through no lane
 * label first, as given; then those through one, from left to right by where they cross it, so
 * that the routes moved beside and under one label nest: the leftmost takes the drop
 * nearest to the label and the level right below it.
 */
function byLabelDrop(
  routes: readonly ElkRoute[],
  cards: ReadonlyMap<string, DetourCard>,
  current?: ReadonlyMap<string, readonly ViewPoint[]>,
): ElkRoute[] {
  const labels = [...cards.values()].filter((card) => card.lane).flatMap((card) => card.text);
  const dropX = (route: ElkRoute) => {
    const points = current?.get(route.id) ?? route.points;
    const drop = segmentsOf(points).find(([a, b]) => vertical(a, b) && crosses([a, b], labels));
    return drop?.[0].x;
  };
  const xs = new Map(routes.map((route) => [route.id, dropX(route)]));
  const through = routes.filter((route) => xs.get(route.id) !== undefined);
  return [
    ...routes.filter((route) => xs.get(route.id) === undefined),
    ...through.sort(
      (a, b) => (xs.get(a.id) ?? 0) - (xs.get(b.id) ?? 0) || compareStrings(a.id, b.id),
    ),
  ];
}

/**
 * Keeps the header text of the compound `cards` free of the `routes` (as ELK laid them out):
 * routes that cross it shift past it where they can, else go around the header of a card with
 * detour room; routes attached to such a card end at the drawn card. Deterministic: routes are
 * handled in their given order (ELK's edges, sorted by id). It weighs at most `budget` candidate
 * ways (`DETOUR_BUDGET`); the routes it then has not looked at stay as ELK laid them out
 * and ask for no room.
 */
export function clearHeaders(
  routes: readonly ElkRoute[],
  cards: ReadonlyMap<string, DetourCard>,
  around: Surroundings,
  budget: number = DETOUR_BUDGET,
): HeaderClearance {
  // Only compound element cards can take detours: a route never counts as entering a lane.
  const ids = new Set([...cards.values()].filter((card) => !card.lane).map((card) => card.id));
  const text = [...cards.values()].flatMap((card) => card.text);
  const hitBy = (points: readonly ViewPoint[]) =>
    [...cards.values()].filter((card) => crosses(points, card.text));

  // Shifts first: each one keeps clear of the routes as they run by then.
  const context = shiftContext(around, text, routes, budget);
  const { current, work } = context;
  const shifts = new Map<string, ViewPoint[]>();
  const stuck: ElkRoute[] = [];
  // Per lane, the routes that run under its label or would with room: a level each.
  const underLabels = new Map<string, Set<string>>();
  const goesUnder = (lane: DetourCard, route: string) =>
    underLabels.set(lane.id, new Set([...(underLabels.get(lane.id) ?? []), route]));
  for (const route of byLabelDrop(routes, cards)) {
    if (spentOut(work)) break;
    const hit = hitBy(route.points);
    if (hit.length === 0) continue;
    const entered = new Set(enteredCompounds(route, around.parents, ids));
    const last = !hit.some((card) => entered.has(card.id));
    const { points: shifted, under } = shiftedDrop(route, hit, context, last);
    // Out of work before a way was found: the route stays, and asks for no room.
    if (shifted === undefined && spentOut(work)) break;
    if (under !== undefined) goesUnder(under, route.id);
    if (shifted === undefined) {
      stuck.push(route);
      continue;
    }
    const points = simplify(shifted);
    shifts.set(route.id, points);
    moveRoute(context, route.id, points);
  }

  // Detours for the rest, at the cards they enter whose header text they cross.
  const needed = new Map<string, number>();
  const byCard = new Map<DetourCard, Entry[]>();
  for (const route of stuck) {
    const entered = new Set(enteredCompounds(route, around.parents, ids));
    const entries: Entry[] = [];
    for (const card of hitBy(route.points)) {
      if (!entered.has(card.id)) continue;
      needed.set(card.id, (needed.get(card.id) ?? 0) + 1);
      const entry = card.levels > 0 ? findEntry(route, card, around) : undefined;
      if (entry !== undefined) entries.push(entry);
    }
    for (const entry of entries) {
      // A route into a nested card whose way into the inner card starts within the outer card's
      // detour (one straight drop through both tops) comes down to a hook there: its arrival
      // above the outer card is gone.
      const throughOuter = entries.some(
        (outer) =>
          outer.card.outer.y < entry.card.outer.y &&
          outer.from <= entry.from &&
          entry.from <= outer.to,
      );
      const { arrival: _, ...hooked } = entry;
      byCard.set(entry.card, [...(byCard.get(entry.card) ?? []), throughOuter ? hooked : entry]);
    }
  }
  const byRoute = new Map<string, Detour[]>();
  for (const entries of byCard.values()) {
    for (const detour of assignDetours(entries)) {
      byRoute.set(detour.entry.route, [...(byRoute.get(detour.entry.route) ?? []), detour]);
    }
  }

  // Routes that climb beside a card with detour room to end on it turn just above the drawn
  // card, one per side (two would share that line). Either end of a route may be such an end.
  const roomy = (id: string) => {
    const card = cards.get(id);
    return card !== undefined && card.levels > 0 ? card : undefined;
  };
  const ends = (route: ElkRoute) =>
    [
      { key: `${route.id}>`, card: roomy(route.target), points: route.points },
      { key: `${route.id}<`, card: roomy(route.source), points: [...route.points].reverse() },
    ].filter(({ card, points }) => card !== undefined && atTop(points[points.length - 1], card));
  const climbing = new Set<string>();
  const perSide = new Map<string, string[]>();
  for (const route of routes) {
    for (const { key, card, points } of ends(route)) {
      const climb = card === undefined ? undefined : climbOf(points, card);
      if (card === undefined || climb === undefined) continue;
      const kept = [...points.slice(0, climb.turn), { x: climb.x, y: climb.y }];
      const end = endX(points[points.length - 1]?.x ?? climb.x, card);
      const over = boxAround({ x: climb.x, y: climb.y - 1 }, { x: end, y: climb.y + 1 });
      const across = [
        { x: climb.x, y: climb.y },
        { x: end, y: climb.y },
      ];
      const free = !blocked(over, card.id, around) && !crosses(across, card.text);
      if (!labelBeside(route.id, kept, around) || !free) continue;
      climbing.add(key);
      const side = `${card.id} ${climb.left}`;
      perSide.set(side, [...(perSide.get(side) ?? []), key]);
    }
  }
  for (const shared of perSide.values()) {
    if (shared.length > 1) for (const key of shared) climbing.delete(key);
  }
  const attach = (points: readonly ViewPoint[], card: DetourCard, key: string) =>
    attached(points, card, climbing.has(key) ? climbOf(points, card) : undefined);

  const result = new Map(shifts);
  for (const route of routes) {
    const detours = byRoute.get(route.id) ?? [];
    const sourceCard = roomy(route.source);
    const targetCard = roomy(route.target);
    const attachSource = sourceCard !== undefined && atTop(route.points[0], sourceCard);
    const attachTarget =
      targetCard !== undefined && atTop(route.points[route.points.length - 1], targetCard);
    if (detours.length === 0 && !attachSource && !attachTarget) continue;
    let points = [...(shifts.get(route.id) ?? route.points)];
    // Nested cards enter one after the other along the route; splice from the end.
    const along = (a: Detour, b: Detour) =>
      b.entry.from - a.entry.from || b.entry.card.outer.y - a.entry.card.outer.y;
    for (const detour of [...detours].sort(along)) points = withDetour(points, detour);
    if (attachTarget) points = attach(points, targetCard, `${route.id}>`);
    if (attachSource) points = attach([...points].reverse(), sourceCard, `${route.id}<`).reverse();
    result.set(route.id, simplify(points));
  }

  // A route that still runs through a lane's label (a card's detour from above the lane, a route
  // no shift kept beside it, a route that climbs into the lane) runs under the label.
  const lanes = [...cards.values()].filter((card) => card.lane);
  for (const [id, points] of result) moveRoute(context, id, points);
  for (const route of byLabelDrop(routes, cards, current)) {
    for (const lane of lanes) {
      if (spentOut(work)) break;
      const points = current.get(route.id) ?? route.points;
      const under = underLane(route, points, lane, context);
      if (under === undefined) continue;
      if (under.points === undefined && spentOut(work)) break;
      goesUnder(lane, route.id);
      if (under.points === undefined) continue;
      result.set(route.id, under.points);
      moveRoute(context, route.id, under.points);
    }
  }

  // Routes that end on a card's top, beside the shifted drops and the detours' hooks. Only
  // those: a route merely led on to the drawn card or under a lane label does not trigger it.
  const moved = new Set([...shifts.keys(), ...byRoute.keys()]);
  for (const [id, points] of endsBesideMoved(routes, cards, moved, context)) result.set(id, points);
  return {
    routes: result,
    crossed: [...cards.values()]
      .filter((card) =>
        routes.some((route) => crosses(current.get(route.id) ?? route.points, card.text)),
      )
      .map((card) => card.id),
    levels: new Map([
      ...[...needed].map(([id, count]): [string, number] => [id, detourLevels(count)]),
      ...[...underLabels].map(([id, under]): [string, number] => [id, under.size]),
    ]),
    work: work.spent,
  };
}
