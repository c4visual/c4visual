import type { ViewBox, ViewEdge, ViewPoint } from "../types";
import { simplified } from "./geometry";

/**
 * The process map's lines (ADR-0043 §9, #267). The canvas draws the lines of the selected process
 * only: the lines to its declared predecessors and follow-ups, and a hint's line while the
 * pointer rests on the hint's card. So the lines that show together are those of one card, and
 * each of them gets a track of its own:
 *
 * - **Routes:** a line to the right runs along the source's row into the target from above or
 *   below (`row`), down or up the source's column into the target's left side (`column`), or
 *   through the gap before the target's column (`gap`, straight across between cards at the same
 *   height). Where every one of those would cross a card, it runs up or down the gap after the
 *   source's column to the boundary of the target's row, along it, and into the target from above
 *   or below (`channel`) or through the gap before its column (`channelSide`). Within a column a
 *   line runs from card to card (`stack`), else through the gap on the column's left (`side`).
 *   Back to the left it runs through the gap before the source's column (`back`), else along the
 *   target's row boundary (`backChannel`). A line takes the first of its routes that runs
 *   through no other card. Column gaps and row boundaries hold no card.
 * - **Ports:** a card's side hands each of its lines a point of its own: spread evenly along a
 *   left or right side, `PROCESS_MAP_LINE_ENTRY` from the left edge and then
 *   `PROCESS_MAP_PORT_STEP` apart on the top or bottom (clear of the tags on the right). They are
 *   ordered by where the line goes, so lines at one side do not cross there. A side's hints share
 *   one port: only one hint's line shows at a time.
 * - **Tracks:** a line's stretches between its first and its last (in a column gap or along a row
 *   boundary) stand `PROCESS_MAP_TRACK_STEP` apart (`PROCESS_MAP_ROW_TRACK_STEP` along a row
 *   boundary) from those of the card's other lines that run in the same channel, centred on it.
 * - **Room:** a column gap is 20px wide, so three lines in it stand clearly apart. A left or right
 *   side takes at most as many lines as fit `PROCESS_MAP_PORT_MIN` apart (three on a one-line
 *   card): their arrowheads (6.4px) never touch. The lines over that enter or leave over the
 *   card's top or bottom instead, along the row boundary.
 *
 * Pure arithmetic over the laid-out boxes: the same boxes give the same lines (core invariant 2).
 */

/** Where a line enters or leaves a card's top or bottom, from the card's left edge. */
export const PROCESS_MAP_LINE_ENTRY = 16;
/** Between two ports on a card's top or bottom. */
export const PROCESS_MAP_PORT_STEP = 10;
/**
 * A card's distance from its column's edges; two cards side by side stand twice that apart, and a
 * column gap's middle is this far left of a card (#267: room for three lines).
 */
export const PROCESS_MAP_CARD_INSET = 10;
const INSET = PROCESS_MAP_CARD_INSET;
/** Between two lines in one column gap, and along one row boundary (12px free either side). */
export const PROCESS_MAP_TRACK_STEP = 5;
export const PROCESS_MAP_ROW_TRACK_STEP = 4;
/** The least distance between two ports on a card's left or right side. */
export const PROCESS_MAP_PORT_MIN = 8.5;
/** How far a straight line keeps from a card's corner and from another line's port. */
const STRAIGHT_MARGIN = 5;
/** The room a card's top or bottom keeps free of ports on the right, for its tags. */
const TAG_ROOM = 40;
/**
 * The tracks of one channel, in order (in steps): a column gap is 20px wide,
 * a row boundary has 12px free on either side.
 */
const GAP_TRACKS = [0, -1, 1] as const;
const ROW_TRACKS = [0, -1, 1, -2, 2] as const;

type Side = "left" | "right" | "top" | "bottom";
type RouteKind =
  | "gap"
  | "row"
  | "column"
  | "channel"
  | "channelSide"
  | "stack"
  | "side"
  | "back"
  | "backChannel";

interface Plan {
  readonly kind: RouteKind;
  readonly from: Side;
  readonly to: Side;
  /** The row boundary a channel route runs along. */
  readonly level?: number;
}

interface Line {
  readonly edge: ViewEdge;
  readonly a: ViewBox;
  readonly b: ViewBox;
  /** A hand-off hint: its ports and tracks are shared with the other hints. */
  readonly hint: boolean;
  readonly plans: readonly Plan[];
  /** The plan in use: an index into `plans`. */
  plan: number;
}

export interface ProcessMapLineInput {
  readonly edges: readonly ViewEdge[];
  readonly boxes: ReadonlyMap<string, ViewBox>;
  /** The cards a line keeps clear of. */
  readonly cards: readonly { readonly id: string; readonly box: ViewBox }[];
  /**
   * The rows (`ViewProcessMap.lanes`) top to bottom, each below its heading strip: their
   * boundaries hold no card (a row's cards stand 12px inside), so they are channels.
   */
  readonly rows: readonly ViewBox[];
}

/** Every line's points, by edge id; an edge without both boxes has none. */
export function routeProcessMapLines(input: ProcessMapLineInput): Map<string, ViewPoint[]> {
  const { boxes, cards, rows } = input;
  const lines: Line[] = [];
  for (const edge of input.edges) {
    const a = boxes.get(edge.source);
    const b = boxes.get(edge.target);
    if (a === undefined || b === undefined) continue;
    const plans = candidates(a, b, rows);
    const others = othersOf(cards, edge);
    // The first plan with the sides' middles as its ports that runs through no other card.
    const free = plans.findIndex((plan) => !blocked(draft(plan, a, b), others));
    lines.push({ edge, a, b, hint: edge.kind === "handOffHint", plans, plan: Math.max(0, free) });
  }

  relieve(lines, cards);

  // Ports and tracks move a line by a few pixels: a line that then runs through a card takes its
  // next plan, and the ports are handed out again (a few rounds at most).
  let result = new Map<string, ViewPoint[]>();
  for (let round = 0; round < 4; round++) {
    result = place(lines);
    let moved = false;
    for (const line of lines) {
      const others = othersOf(cards, line.edge);
      if (!blocked(result.get(line.edge.id) as ViewPoint[], others)) continue;
      const next = line.plans.findIndex(
        (plan, index) => index > line.plan && !blocked(draft(plan, line.a, line.b), others),
      );
      if (next < 0) continue;
      line.plan = next;
      moved = true;
    }
    if (!moved) break;
  }
  return result;
}

/** How many lines a card's left or right side takes: `PROCESS_MAP_PORT_MIN` apart. */
function capacity(box: ViewBox): number {
  return Math.max(1, Math.floor(box.height / PROCESS_MAP_PORT_MIN) - 1);
}

/**
 * A left or right side with more lines than it has room for: the lines to the cards furthest
 * above or below move to a route that enters or leaves over the card's top or bottom, where one
 * runs through no card and its new side has room.
 */
function relieve(lines: Line[], cards: readonly { readonly id: string; readonly box: ViewBox }[]) {
  const sideOf = (line: Line, end: "from" | "to") => (line.plans[line.plan] as Plan)[end];
  const crowd = (card: string, box: ViewBox, side: Side) => {
    const ends = lines.flatMap((line) => {
      const result: { line: Line; end: "from" | "to" }[] = [];
      if (line.edge.source === card && sideOf(line, "from") === side)
        result.push({ line, end: "from" });
      if (line.edge.target === card && sideOf(line, "to") === side)
        result.push({ line, end: "to" });
      return result;
    });
    const declared = ends.filter((end) => !end.line.hint);
    const slots = declared.length + (declared.length < ends.length ? 1 : 0);
    return { declared, over: slots - (side === "left" || side === "right" ? capacity(box) : 99) };
  };
  for (const card of cards) {
    for (const side of ["left", "right"] as const) {
      const { declared, over } = crowd(card.id, card.box, side);
      if (over <= 0) continue;
      let left = over;
      const centre = card.box.y + card.box.height / 2;
      const far = [...declared].sort((x, y) => {
        const other = (end: { line: Line; end: "from" | "to" }) =>
          end.end === "from" ? end.line.b : end.line.a;
        const distance = (end: { line: Line; end: "from" | "to" }) =>
          Math.abs(other(end).y + other(end).height / 2 - centre);
        return distance(y) - distance(x) || compare(x.line.edge.id, y.line.edge.id);
      });
      for (const end of far) {
        if (left <= 0) break;
        const line = end.line;
        const others = othersOf(cards, line.edge);
        const next = line.plans.findIndex((plan, index) => {
          if (index === line.plan || plan[end.end] === side) return false;
          if (plan[end.end] === "left" || plan[end.end] === "right") return false;
          return !blocked(draft(plan, line.a, line.b), others);
        });
        if (next < 0) continue;
        line.plan = next;
        left--;
      }
    }
  }
}

/** The routes of a line between two cards, in the order they are tried. */
function candidates(a: ViewBox, b: ViewBox, rows: readonly ViewBox[]): Plan[] {
  const ay = a.y + a.height / 2;
  const by = b.y + b.height / 2;
  const row = rows.find((entry) => b.y >= entry.y && b.y < entry.y + entry.height);
  // The boundary of the target's row on the source's side (its top for a line in its own row).
  const level =
    row === undefined
      ? undefined
      : by < ay && a.y >= row.y + row.height
        ? row.y + row.height
        : row.y;
  const levels = level === undefined ? [] : [level];
  if (b.x > a.x + a.width / 2) {
    const down = by > ay;
    const plans: Plan[] = [
      { kind: "row", from: "right", to: down ? "top" : "bottom" },
      { kind: "column", from: down ? "bottom" : "top", to: "left" },
      { kind: "gap", from: "right", to: "left" },
    ];
    if (Math.abs(by - ay) < 2) plans.unshift(plans.pop() as Plan);
    for (const y of levels) {
      plans.push({ kind: "channel", from: "right", to: y <= b.y ? "top" : "bottom", level: y });
      plans.push({ kind: "channelSide", from: "right", to: "left", level: y });
    }
    return plans;
  }
  if (Math.abs(b.x - a.x) < 1) {
    const down = b.y > a.y;
    return [
      { kind: "stack", from: down ? "bottom" : "top", to: down ? "top" : "bottom" },
      { kind: "side", from: "left", to: "left" },
    ];
  }
  return [
    { kind: "back", from: "left", to: "right" },
    ...levels.map(
      (y): Plan => ({
        kind: "backChannel",
        from: "left",
        to: "right",
        level: y,
      }),
    ),
  ];
}

/** A side's one port: the middle of a left or right side, `LINE_ENTRY` in on the top or bottom. */
function middle(box: ViewBox, side: Side): number {
  return side === "left" || side === "right"
    ? box.y + box.height / 2
    : box.x + PROCESS_MAP_LINE_ENTRY;
}

/** A plan's line with the sides' middles as its ports and no tracks: to test a plan. */
function draft(plan: Plan, a: ViewBox, b: ViewBox): ViewPoint[] {
  return finish(raw(plan, a, b, middle(a, plan.from), middle(b, plan.to)));
}

/**
 * A line's points before its tracks: `pa` and `pb` are its ports on the source's and the
 * target's side (a y on a left or right side, an x on a top or bottom).
 */
function raw(plan: Plan, a: ViewBox, b: ViewBox, pa: number, pb: number): ViewPoint[] {
  const right = (box: ViewBox) => box.x + box.width;
  const bottom = (box: ViewBox) => box.y + box.height;
  const edgeY = (box: ViewBox, side: Side) => (side === "top" ? box.y : bottom(box));
  const level = plan.level ?? 0;
  switch (plan.kind) {
    case "gap": {
      const x = b.x - INSET;
      return [
        { x: right(a), y: pa },
        { x, y: pa },
        { x, y: pb },
        { x: b.x, y: pb },
      ];
    }
    case "row":
      return [
        { x: right(a), y: pa },
        { x: pb, y: pa },
        { x: pb, y: edgeY(b, plan.to) },
      ];
    case "column":
      return [
        { x: pa, y: edgeY(a, plan.from) },
        { x: pa, y: pb },
        { x: b.x, y: pb },
      ];
    case "channel": {
      const x = right(a) + INSET;
      return [
        { x: right(a), y: pa },
        { x, y: pa },
        { x, y: level },
        { x: pb, y: level },
        { x: pb, y: edgeY(b, plan.to) },
      ];
    }
    case "channelSide": {
      const x = right(a) + INSET;
      const gap = b.x - INSET;
      return [
        { x: right(a), y: pa },
        { x, y: pa },
        { x, y: level },
        { x: gap, y: level },
        { x: gap, y: pb },
        { x: b.x, y: pb },
      ];
    }
    case "stack": {
      // Two ports that differ meet halfway between the cards, in the gap between them.
      const from = edgeY(a, plan.from);
      const to = edgeY(b, plan.to);
      const half = (from + to) / 2;
      return [
        { x: pa, y: from },
        { x: pa, y: half },
        { x: pb, y: half },
        { x: pb, y: to },
      ];
    }
    case "side": {
      const x = a.x - INSET;
      return [
        { x: a.x, y: pa },
        { x, y: pa },
        { x, y: pb },
        { x: b.x, y: pb },
      ];
    }
    case "back": {
      const x = a.x - INSET;
      return [
        { x: a.x, y: pa },
        { x, y: pa },
        { x, y: pb },
        { x: right(b), y: pb },
      ];
    }
    case "backChannel": {
      const x = a.x - INSET;
      const gap = right(b) + INSET;
      return [
        { x: a.x, y: pa },
        { x, y: pa },
        { x, y: level },
        { x: gap, y: level },
        { x: gap, y: pb },
        { x: right(b), y: pb },
      ];
    }
  }
}

/** Whole pixels, without the points that bend nowhere. */
function finish(points: readonly ViewPoint[]): ViewPoint[] {
  return simplified(points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })));
}

/** One end of a line on a card's side, waiting for its port. */
interface End {
  readonly line: Line;
  readonly end: "from" | "to";
  readonly box: ViewBox;
  /** The order along the side: ascending is top to bottom, or left to right. */
  readonly order: readonly [number, number];
}

/** Hands out the ports and tracks for the lines' current plans and draws them. */
function place(lines: readonly Line[]): Map<string, ViewPoint[]> {
  const sides = new Map<string, End[]>();
  const add = (card: string, side: Side, end: End) => {
    const key = `${card}|${side}`;
    const list = sides.get(key) ?? [];
    list.push(end);
    sides.set(key, list);
  };
  const centre = (box: ViewBox) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  for (const line of lines) {
    const plan = line.plans[line.plan] as Plan;
    const a = centre(line.a);
    const b = centre(line.b);
    // On a left or right side, a line to a card higher up leaves or enters higher. On a top or
    // bottom, the lines that enter come first (they arrive from the left), the one from further
    // away further right; then the lines that leave (they go to the right), the one to further
    // away further left: so their bends do not cross.
    const along = (side: Side, own: { y: number }, other: { y: number }, end: "from" | "to") =>
      side === "left" || side === "right"
        ? ([0, other.y] as const)
        : end === "to"
          ? ([0, Math.abs(other.y - own.y)] as const)
          : ([1, -Math.abs(other.y - own.y)] as const);
    add(line.edge.source, plan.from, {
      line,
      end: "from",
      box: line.a,
      order: along(plan.from, a, b, "from"),
    });
    add(line.edge.target, plan.to, {
      line,
      end: "to",
      box: line.b,
      order: along(plan.to, b, a, "to"),
    });
  }

  const ports = new Map<Line, { from?: number; to?: number }>();
  for (const [key, ends] of sides) {
    const side = key.slice(key.indexOf("|") + 1) as Side;
    const box = (ends[0] as End).box;
    const declared = ends
      .filter((end) => !end.line.hint)
      .sort(
        (x, y) =>
          x.order[0] - y.order[0] ||
          x.order[1] - y.order[1] ||
          compare(x.line.edge.id, y.line.edge.id),
      );
    const hints = ends.filter((end) => end.line.hint);
    // The side's hints share the last port: only one of them shows at a time.
    const slots = declared.length + (hints.length > 0 ? 1 : 0);
    for (const [index, end] of declared.entries())
      setPort(ports, end, port(box, side, index, slots));
    for (const end of hints) setPort(ports, end, port(box, side, declared.length, slots));
  }

  // A line through the gap before its target, or from card to card within a column, runs
  // straight where its port on the source lies along the target's side and no other line of that
  // side is near.
  for (const line of lines) {
    const plan = line.plans[line.plan] as Plan;
    if (plan.kind !== "gap" && plan.kind !== "stack") continue;
    const own = ports.get(line) ?? {};
    const pa = own.from ?? middle(line.a, plan.from);
    const [low, high] =
      plan.kind === "gap"
        ? [line.b.y + STRAIGHT_MARGIN, line.b.y + line.b.height - STRAIGHT_MARGIN]
        : [line.b.x + STRAIGHT_MARGIN, line.b.x + line.b.width - TAG_ROOM];
    if (pa < low || pa > high) continue;
    const near = (sides.get(`${line.edge.target}|${plan.to}`) ?? []).some(
      (end) =>
        end.line !== line &&
        !(end.line.hint && line.hint) &&
        Math.abs((ports.get(end.line)?.[end.end] ?? middle(line.b, plan.to)) - pa) <
          PROCESS_MAP_PORT_MIN,
    );
    if (!near) ports.set(line, { ...own, to: pa });
  }

  const drafts = new Map<Line, ViewPoint[]>();
  for (const line of lines) {
    const plan = line.plans[line.plan] as Plan;
    const own = ports.get(line) ?? {};
    drafts.set(
      line,
      raw(
        plan,
        line.a,
        line.b,
        own.from ?? middle(line.a, plan.from),
        own.to ?? middle(line.b, plan.to),
      ),
    );
  }
  spreadTracks(lines, drafts);
  const result = new Map<string, ViewPoint[]>();
  for (const line of lines) result.set(line.edge.id, finish(drafts.get(line) as ViewPoint[]));
  return result;
}

function setPort(ports: Map<Line, { from?: number; to?: number }>, end: End, value: number) {
  const own = ports.get(end.line) ?? {};
  ports.set(end.line, end.end === "from" ? { ...own, from: value } : { ...own, to: value });
}

/** The `index`th of `count` ports on a card's side. */
function port(box: ViewBox, side: Side, index: number, count: number): number {
  if (side === "left" || side === "right") return box.y + (box.height * (index + 1)) / (count + 1);
  return Math.min(
    box.x + PROCESS_MAP_LINE_ENTRY + index * PROCESS_MAP_PORT_STEP,
    box.x + box.width - TAG_ROOM,
  );
}

/**
 * Moves the stretches between a line's first and its last (they run in a column gap or along a
 * row boundary) onto tracks: a stretch that lies on a stretch of another line of the same card,
 * in the same channel, takes the next free track. Two hints never show together, so they may
 * share one. The stretches next to it lengthen or shorten: the line stays orthogonal.
 */
function spreadTracks(lines: readonly Line[], drafts: Map<Line, ViewPoint[]>): void {
  interface Stretch {
    readonly line: Line;
    readonly index: number;
    readonly vertical: boolean;
    readonly at: number;
    readonly low: number;
    readonly high: number;
  }
  const stretches: Stretch[] = [];
  for (const line of lines) {
    const points = drafts.get(line) as ViewPoint[];
    for (let index = 1; index < points.length - 2; index++) {
      const from = points[index] as ViewPoint;
      const to = points[index + 1] as ViewPoint;
      const vertical = from.x === to.x;
      if (!vertical && from.y !== to.y) continue;
      const [low, high] = vertical
        ? [Math.min(from.y, to.y), Math.max(from.y, to.y)]
        : [Math.min(from.x, to.x), Math.max(from.x, to.x)];
      if (high - low < 1) continue;
      stretches.push({
        line,
        index,
        vertical,
        at: Math.round(vertical ? from.x : from.y),
        low,
        high,
      });
    }
  }
  stretches.sort(
    (r, s) =>
      Number(r.vertical) - Number(s.vertical) ||
      r.at - s.at ||
      r.low - s.low ||
      r.high - s.high ||
      compare(r.line.edge.id, s.line.edge.id),
  );
  const shares = (l: Line, m: Line) =>
    l.edge.source === m.edge.source ||
    l.edge.source === m.edge.target ||
    l.edge.target === m.edge.source ||
    l.edge.target === m.edge.target;
  const tracks = new Map<Stretch, number>();
  for (const [position, stretch] of stretches.entries()) {
    const taken = new Set<number>();
    for (const other of stretches.slice(0, position)) {
      if (other.vertical !== stretch.vertical || other.at !== stretch.at) continue;
      if (other.high < stretch.low - 1 || other.low > stretch.high + 1) continue;
      if (other.line === stretch.line || !shares(stretch.line, other.line)) continue;
      if (stretch.line.hint && other.line.hint) continue;
      taken.add(tracks.get(other) ?? 0);
    }
    const choices = (stretch.vertical ? GAP_TRACKS : ROW_TRACKS).filter(
      (choice) => !taken.has(choice),
    );
    const points = drafts.get(stretch.line) as ViewPoint[];
    const moved = (track: number) => {
      const shift =
        track * (stretch.vertical ? PROCESS_MAP_TRACK_STEP : PROCESS_MAP_ROW_TRACK_STEP);
      const copy = [...points];
      for (const index of [stretch.index, stretch.index + 1]) {
        const point = copy[index] as ViewPoint;
        copy[index] = stretch.vertical
          ? { x: point.x + shift, y: point.y }
          : { x: point.x, y: point.y + shift };
      }
      return copy;
    };
    // The first free track on which the line keeps clear of every line shown with it.
    const neighbours = lines.filter(
      (other) =>
        other !== stretch.line && shares(stretch.line, other) && !(stretch.line.hint && other.hint),
    );
    const track =
      choices.find((choice) =>
        neighbours.every((other) => clear(moved(choice), drafts.get(other) as ViewPoint[])),
      ) ??
      choices[0] ??
      0;
    tracks.set(stretch, track);
    if (track !== 0) drafts.set(stretch.line, moved(track));
  }
}

/** How close two lines may run side by side, or end before one another, without reading as one. */
const CLEARANCE = 3;

/** Whether no stretch of one line lies on, beside or against a parallel stretch of the other. */
function clear(one: readonly ViewPoint[], other: readonly ViewPoint[]): boolean {
  for (let i = 1; i < one.length; i++) {
    const a = one[i - 1] as ViewPoint;
    const b = one[i] as ViewPoint;
    for (let j = 1; j < other.length; j++) {
      const c = other[j - 1] as ViewPoint;
      const d = other[j] as ViewPoint;
      const vertical = a.x === b.x && c.x === d.x;
      const horizontal = a.y === b.y && c.y === d.y;
      if (!vertical && !horizontal) continue;
      const [at, cat] = vertical ? [a.x, c.x] : [a.y, c.y];
      if (Math.abs(at - cat) >= CLEARANCE) continue;
      const [l1, h1] = vertical
        ? [Math.min(a.y, b.y), Math.max(a.y, b.y)]
        : [Math.min(a.x, b.x), Math.max(a.x, b.x)];
      const [l2, h2] = vertical
        ? [Math.min(c.y, d.y), Math.max(c.y, d.y)]
        : [Math.min(c.x, d.x), Math.max(c.x, d.x)];
      if (Math.max(l1, l2) - Math.min(h1, h2) < CLEARANCE) return false;
    }
  }
  return true;
}

function othersOf(
  cards: readonly { readonly id: string; readonly box: ViewBox }[],
  edge: ViewEdge,
): ViewBox[] {
  return cards
    .filter((card) => card.id !== edge.source && card.id !== edge.target)
    .map((card) => card.box);
}

/** Whether a polyline runs through a card (a box other than its ends, 1px kept clear). */
function blocked(points: readonly ViewPoint[], cards: readonly ViewBox[]): boolean {
  for (let index = 1; index < points.length; index++) {
    const from = points[index - 1] as ViewPoint;
    const to = points[index] as ViewPoint;
    const left = Math.min(from.x, to.x);
    const right = Math.max(from.x, to.x);
    const top = Math.min(from.y, to.y);
    const bottom = Math.max(from.y, to.y);
    for (const card of cards)
      if (
        right > card.x + 1 &&
        left < card.x + card.width - 1 &&
        bottom > card.y + 1 &&
        top < card.y + card.height - 1
      )
        return true;
  }
  return false;
}

function compare(x: string, y: string): number {
  return x < y ? -1 : x > y ? 1 : 0;
}
