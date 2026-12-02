/**
 * The centred arrangement of a context view (`LayoutViewOptions.arrangement: "centred"`, chosen
 * for system contexts only by
 * `contextArrangement`): the view's focus (a department or site at L1, a system at L2) in the
 * middle of the drawing, its neighbours around it, each in its own group or level as in the layered
 * layout, instead of strict top-to-bottom layers. The rules in words are in
 * `notes/cleaner-lines.md` ("Centred context views").
 *
 * - **Units and blocks.** Every card outside a card (with its children) and every collapsed group
 *   is a unit, laid out on its own by the layered layout (`layout`), so cards, headers and lines
 *   inside it look as there. A group lane is a block of its units side by side (at most `ROW_MAX`
 *   in a row), facing the focus; where lines come in from above, its units start after its label
 *   row. A unit outside any lane is a block of its own.
 * - **The focus block.** A focused card in a lane stands in the middle of its lane, its lane
 *   mates in a column left and right of it; a focused lane shows its units in rows (ordered, a few
 *   sweeps, by where their lines go); a focused card outside any lane stands alone.
 * - **Balanced sides.** Every neighbour (block, or mate of the focus card) has a preference: the
 *   share of its lines that run into the focus (positive) or come from it (negative). They are
 *   sorted by it and split into two halves as equal as their number allows (the odd one goes where
 *   its preference points): the half whose lines run into the focus above it (mates: left), the
 *   other below (mates: right). Around a focused lane, or a focused card among mates, the blocks
 *   take only the rows above and below (beyond `ROW_MAX` the last of a row go beside); around a
 *   lone focused card a half of three or more hands its weakest third to the side, the upper
 *   half's to the left, the lower half's to the right.
 * - **Order.** Along a row the blocks follow where their lines meet the focus (x above and below,
 *   y beside), then their preference and id; in a lane, its units the same way; a column of mates
 *   follows whether their other lines go up or down.
 * - **Centre.** The drawing extends as far on each side of the focus as on the other, so the focus
 *   sits in its middle also where one side holds more than the other (or nothing).
 * - **Lines** between units: a line leaves and enters the focus on the side that faces its
 *   neighbour; a neighbour's end takes the side that faces the focus, else one that faces the
 *   other end (`OFF_SIDE` more). The sides are chosen first (`gridRoute` from each side's middle),
 *   then the ends spread along each side in the order that keeps them apart, then the lines are
 *   laid: straight across a gap next to the focus in a channel of their own (`channels`), along a
 *   lane's far side as nested arcs (`arcs`), the others by `gridRoute` on the grid of the
 *   drawing's own lines and the gaps' lanes; never through a card, a lane that holds neither end,
 *   header text or a lane label row. Laid twice (the second time ordered by the first), the one
 *   that crosses less stands.
 * - **Labels** are placed on their lines as in the layered layout (`placeLabels`), keeping
 *   `LABEL_CLEARANCE` from every card, lane border and other label. Where a label finds no such
 *   place or a line no free way, every gap grows by `GROW` (at most `ATTEMPTS` times) and the
 *   drawing is laid again; the attempt with the fewest such problems stands.
 *
 * Deterministic: units, sides and lines are sorted by stable keys; the work is counted
 * (`GRID_BUDGET` per line), never timed (root invariant 2).
 */

import { drawnEnds } from "../bundle-edges";
import { compareStrings } from "../compare";
import type { ViewBox, ViewEdge, ViewGraph, ViewGroup, ViewNode, ViewPoint } from "../types";
import { grown, overlap, ROUTE_GAP, type Segment, segmentsOf, through } from "./geometry";
import { GRID_BUDGET, type GridRoute, gridRoute, type Port, type Side } from "./grid-route";
import type { ElkRoute } from "./header-detours";
import { placeLabels } from "./labels";
import {
  compoundHeaderBoxes,
  edgeLabelSize,
  GROUP_INSET,
  GROUP_LABEL_ROOM,
  hasEdgeLabel,
  type LabelText,
  laneLabelBox,
  laneMinWidth,
  nodeSize,
} from "./sizes";

/** The least gap between the focus and a row or column of neighbours. */
const GAP = 64;
/** Between blocks on one side, between units in a lane, between mates in a column. */
const SPACING = 40;
/** The least gap between the focus card and a column of its lane mates. */
const MATE_GAP = 56;
/** The drawing's padding (as `elk.padding`). */
const PADDING = 24;
/** A row holds at most this many blocks, a lane at most this many units side by side. */
const ROW_MAX = 6;
/** Ports on one side of a card keep this far from its corners. */
const PORT_INSET = 12;
/** A line keeps this far from the boxes it passes (`gridRoute`'s clearance). */
const CLEARANCE = 16;
/** The lanes of a gap next to the focus lie this far apart. */
const LANE = 12;
/** Room under a lane's label row for the lines that come in from above and pass it. */
const UNDER_LABEL = 2 * CLEARANCE + LANE;
/** A label keeps this far from every card, lane border and other label. */
export const LABEL_CLEARANCE = 6;
/** A line's end on a side that does not face the other end costs this much more. */
const OFF_SIDE = 160;
/** Laid again with every gap this much wider while a label or a line has no free place. */
const GROW = 32;
const ATTEMPTS = 3;
/** A focus card with more lines than this stays layered (they would crowd into one bundle). */
const MAX_FOCUS_LINES = 30;
/** A view of more units than this stays layered (`LARGE_VIEW_ITEMS`'s counterpart). */
const MAX_UNITS = 64;
/** The expansions all ways of one view may take (`gridRoute`'s work), over every attempt. */
const CENTRED_WORK = 1_500_000;
/** The focus lane's order is swept at most this many times (by where its lines go). */
const SWEEPS = 4;

/** An item laid out on its own: a card with its children, or a collapsed group. */
interface Unit {
  readonly id: string;
  /** The laid-out sub-view of the unit alone. */
  readonly graph: ViewGraph;
  /** The unit's own box in its sub-view. */
  readonly box: ViewBox;
}

/** A block arranged: its box and its units' places, relative to the block's top left corner. */
interface Arranged {
  readonly width: number;
  readonly height: number;
  readonly units: ReadonlyMap<string, ViewPoint>;
  /** The band along the far side for the lines between units that are not side by side. */
  readonly band?: { readonly from: number; readonly to: number; readonly far: Side };
}

type Gaps = Readonly<Record<Side | "mateLeft" | "mateRight" | "spacing", number>>;

/** The centred pass's own work (`LayoutWork`): the ways' expansions and the label places weighed. */
export interface CentredWork {
  gridWork: number;
  labelWork: number;
}

/**
 * The view laid out centred on its focus, or undefined when it has none or nothing around it
 * (then the layered layout stands). `layout` lays out one unit as the layered layout does (and
 * counts its own work); the centred pass adds its own to `work`.
 */
export async function centredLayout(
  graph: ViewGraph,
  layout: (part: ViewGraph) => Promise<ViewGraph>,
  labelText: LabelText | undefined,
  work?: CentredWork,
): Promise<ViewGraph | undefined> {
  const groups = new Map(graph.groups.map((group) => [group.id, group]));
  const parents = new Map<string, string>();
  for (const node of graph.nodes) if (node.parent !== undefined) parents.set(node.id, node.parent);
  const lineage = (id: string): string[] => {
    const result = [id];
    for (let at = parents.get(id); at !== undefined; at = parents.get(at)) result.push(at);
    return result;
  };
  const focus =
    graph.nodes.find((node) => node.emphasis === "focus") ??
    graph.groups.find((group) => group.emphasis === "focus");
  if (focus === undefined) return undefined;
  const focusId = focus.id;

  // Lanes (groups drawn open, with cards) are blocks of their units.
  const lanes = new Set(
    graph.groups
      .filter(
        (group) =>
          group.collapsed === undefined && graph.nodes.some((node) => node.parent === group.id),
      )
      .map((group) => group.id),
  );
  const unitOf = (id: string): string => {
    const chain = lineage(id);
    return lanes.has(chain.at(-1) as string) && chain.length >= 2
      ? (chain.at(-2) as string)
      : (chain.at(-1) as string);
  };
  const memberUnit = new Map<string, string>();
  for (const node of graph.nodes) memberUnit.set(node.id, unitOf(node.id));
  for (const group of graph.groups) if (!lanes.has(group.id)) memberUnit.set(group.id, group.id);
  const unitIds = [...new Set(memberUnit.values())].sort(compareStrings);
  const blockOf = (unit: string): string => {
    const parent = parents.get(unit);
    return parent !== undefined && lanes.has(parent) ? parent : unit;
  };
  const blockIds = [...new Set(unitIds.map(blockOf))].sort(compareStrings);
  if (blockIds.length < 2 && unitIds.length < 2) return undefined;
  const unitsIn = (block: string) => unitIds.filter((unit) => blockOf(unit) === block);
  const focusBlock = lanes.has(focusId) ? focusId : blockOf(unitOf(focusId));
  /** The focused card's unit, unless a lane is focused. */
  const focusUnit = lanes.has(focusId) ? undefined : unitOf(focusId);
  const mates =
    focusUnit !== undefined && focusBlock !== focusUnit
      ? unitsIn(focusBlock).filter((unit) => unit !== focusUnit)
      : [];
  const mode: "card" | "mates" | "lane" =
    focusUnit === undefined ? "lane" : focusBlock === focusUnit ? "card" : "mates";
  const outer = blockIds.filter((block) => block !== focusBlock);
  if (outer.length === 0 && mates.length === 0) return undefined;
  // A large view stays layered: the ways around so many cards would take too long.
  if (unitIds.length > MAX_UNITS) return undefined;

  // The units and their own sub-views.
  const ends = drawnEnds(graph);
  /** The unit a line's end belongs to (a lane drawn as an end stands for itself). */
  const unitOfEnd = (id: string) => memberUnit.get(id) ?? id;
  const inner = (edge: ViewEdge) => unitOfEnd(edge.source) === unitOfEnd(edge.target);
  const between = graph.edges
    .filter((edge) => !inner(edge))
    .sort((a, b) => compareStrings(a.id, b.id));
  // A focus card with more than `MAX_FOCUS_LINES` lines stays layered: centred, its lines would
  // crowd into one bundle on its sides (the ERP of a company with forty neighbours). A count, not
  // the card's size, so that colouring a view (a taller card) never switches its arrangement.
  const crowded =
    focusUnit !== undefined &&
    between.filter(
      (edge) => unitOfEnd(edge.source) === focusUnit || unitOfEnd(edge.target) === focusUnit,
    ).length > MAX_FOCUS_LINES;
  if (crowded) return undefined;
  const units = new Map<string, Unit>();
  for (const id of unitIds) {
    const members = new Set(
      [...memberUnit].filter(([, unit]) => unit === id).map(([member]) => member),
    );
    const edges = graph.edges.filter((edge) => inner(edge) && members.has(edge.source));
    const ids = new Set([...members, ...edges.map((edge) => edge.id)]);
    const part: ViewGraph = {
      ...graph,
      nodes: graph.nodes
        .filter((node) => members.has(node.id))
        .map((node) => (node.id === id ? withoutParent(node) : node)),
      groups: graph.groups.filter((group) => members.has(group.id)),
      edges,
      badges: graph.badges.filter((badge) => ids.has(badge.target)),
    };
    // A card without children is as large as its content: no layout run needed.
    const single = part.nodes.length === 1 && part.groups.length === 0 ? part.nodes[0] : undefined;
    const laid =
      single !== undefined && single.kind !== "capability"
        ? {
            ...part,
            nodes: [
              {
                ...single,
                layout: { x: 0, y: 0, ...nodeSize(single, part.badges, labelText) },
              },
            ],
          }
        : await layout(part);
    const own = (groups.has(id) ? laid.groups : laid.nodes).find((item) => item.id === id);
    if (own?.layout === undefined) return undefined;
    units.set(id, { id, graph: laid, box: own.layout });
  }
  /** The lines between two units of one lane, and the lane's order of its units. */
  const laneOrder = new Map<string, Map<string, number>>();
  for (const lane of [...lanes].sort(compareStrings)) {
    const inLane = new Set(unitsIn(lane));
    const lines = between.filter(
      (edge) => inLane.has(unitOfEnd(edge.source)) && inLane.has(unitOfEnd(edge.target)),
    );
    let order = [...inLane].sort(compareStrings);
    if (lines.length > 0 && inLane.size > 2) {
      // The layered layout's order of the lane's units (by layer, then across).
      const members = new Set([...memberUnit].filter(([, u]) => inLane.has(u)).map(([m]) => m));
      const laid = await layout({
        ...graph,
        nodes: graph.nodes.filter((node) => members.has(node.id)),
        groups: graph.groups.filter((group) => group.id === lane),
        edges: graph.edges.filter((edge) => members.has(edge.source) && members.has(edge.target)),
        badges: [],
      });
      const at = new Map(laid.nodes.map((node) => [node.id, node.layout]));
      order = [...inLane].sort((a, b) => {
        const pa = at.get(a);
        const pb = at.get(b);
        return (pa?.y ?? 0) - (pb?.y ?? 0) || (pa?.x ?? 0) - (pb?.x ?? 0) || compareStrings(a, b);
      });
    }
    laneOrder.set(lane, new Map(order.map((unit, i) => [unit, i])));
  }

  // How each neighbour pulls on the focus.
  const inFocus = new Set([...unitsIn(focusBlock), ...(lanes.has(focusBlock) ? [focusBlock] : [])]);
  const pulls = new Map<string, { into: number; from: number }>();
  const pull = (id: string, of: (unit: string) => boolean, towards: (unit: string) => boolean) => {
    for (const edge of between) {
      const source = unitOfEnd(edge.source);
      const target = unitOfEnd(edge.target);
      const entry = pulls.get(id) ?? { into: 0, from: 0 };
      if (of(source) && towards(target)) entry.into += weightOf(edge);
      else if (of(target) && towards(source)) entry.from += weightOf(edge);
      else continue;
      pulls.set(id, entry);
    }
  };
  for (const mate of mates)
    pull(
      mate,
      (unit) => unit === mate,
      (unit) => unit === focusUnit,
    );
  for (const block of outer)
    pull(
      block,
      (unit) => blockOf(unit) === block,
      (unit) => inFocus.has(unit),
    );
  const preference = (id: string) => {
    const entry = pulls.get(id) ?? { into: 0, from: 0 };
    const total = entry.into + entry.from;
    return total === 0 ? 0 : (entry.into - entry.from) / total;
  };
  const weight = (id: string) => {
    const entry = pulls.get(id) ?? { into: 0, from: 0 };
    return entry.into + entry.from;
  };
  /** Sorted by preference (most into the focus first), then weight and id; split in halves. */
  const halves = (ids: readonly string[]): [string[], string[]] => {
    const sorted = [...ids].sort(
      (a, b) => preference(b) - preference(a) || weight(b) - weight(a) || compareStrings(a, b),
    );
    const leaning = sorted.filter((id) => preference(id) > 0).length;
    const k = Math.min(
      Math.ceil(sorted.length / 2),
      Math.max(Math.floor(sorted.length / 2), leaning),
    );
    return [sorted.slice(0, k), sorted.slice(k)];
  };

  // Sides of the outer blocks.
  const sides: Record<Side, string[]> = { top: [], bottom: [], left: [], right: [] };
  {
    const [upper, lower] = halves(outer);
    const aside = (half: readonly string[]) =>
      Math.max(
        mode === "card" && half.length >= 3 ? Math.floor(half.length / 3) : 0,
        half.length - ROW_MAX,
      );
    const up = aside(upper);
    const down = aside(lower);
    sides.top = upper.slice(0, upper.length - up);
    sides.left = upper.slice(upper.length - up);
    sides.bottom = lower.slice(0, lower.length - down);
    sides.right = lower.slice(lower.length - down);
  }
  const sideOfBlock = new Map<string, Side>();
  for (const side of ["top", "bottom", "left", "right"] as const)
    for (const id of sides[side]) sideOfBlock.set(id, side);

  // The mates beside the focus card: left (into it) and right (from it), ordered by whether their
  // other lines go up (first) or down.
  const [leftMates, rightMates] = halves(mates);
  const tendency = (id: string) => {
    let sum = 0;
    let count = 0;
    for (const edge of between) {
      const source = unitOfEnd(edge.source);
      const target = unitOfEnd(edge.target);
      const other = source === id ? target : target === id ? source : undefined;
      const side = other === undefined ? undefined : sideOfBlock.get(blockOf(other));
      if (side === undefined) continue;
      sum += side === "top" ? -1 : side === "bottom" ? 1 : 0;
      count++;
    }
    return count === 0 ? 0 : sum / count;
  };
  for (const column of [leftMates, rightMates])
    column.sort((a, b) => tendency(a) - tendency(b) || compareStrings(a, b));
  const mateSide = new Map<string, Side>([
    ...leftMates.map((id) => [id, "left"] as const),
    ...rightMates.map((id) => [id, "right"] as const),
  ]);

  // Label sizes (for the gaps' room and the placement).
  const badgesOf = new Map<string, typeof graph.badges>();
  for (const badge of graph.badges)
    badgesOf.set(badge.target, [...(badgesOf.get(badge.target) ?? []), badge]);
  const sizes = new Map<string, { width: number; height: number }>();
  for (const edge of graph.edges) {
    const own = badgesOf.get(edge.id) ?? [];
    const steps = edge.details.steps ?? [];
    const content =
      edge.label === undefined || edge.labelOnDemand
        ? { steps, badges: own }
        : { label: edge.label, steps, badges: own };
    if (hasEdgeLabel(content)) sizes.set(edge.id, edgeLabelSize(content, labelText));
  }
  /** The height a line's channel takes in a band: a lane, or its label with clearance around. */
  const channelOf = (id: string) => {
    const size = sizes.get(id);
    return size === undefined ? LANE : Math.max(LANE, size.height + 2 * LABEL_CLEARANCE + 4);
  };
  const labelRoom = (lines: readonly ViewEdge[], across: "width" | "height") => {
    const room = Math.max(0, ...lines.map((edge) => sizes.get(edge.id)?.[across] ?? 0));
    return room > 0 ? room + 2 * LABEL_CLEARANCE : 0;
  };
  /** A gap as wide as the lanes of the lines that cross it and the room of their labels. */
  const gapFor = (least: number, ids: readonly string[], across: "width" | "height") => {
    const set = new Set(ids);
    const lines = between.filter(
      (edge) => set.has(unitOfEnd(edge.source)) !== set.has(unitOfEnd(edge.target)),
    );
    return Math.max(least, 2 * CLEARANCE + LANE * (lines.length + 1) + labelRoom(lines, across));
  };
  const allUnits = (blocks: readonly string[]) => blocks.flatMap(unitsIn);
  const baseGaps: Gaps = {
    top: gapFor(GAP, allUnits(sides.top), "height"),
    bottom: gapFor(GAP, allUnits(sides.bottom), "height"),
    left: gapFor(GAP, allUnits(sides.left), "width"),
    right: gapFor(GAP, allUnits(sides.right), "width"),
    mateLeft: gapFor(MATE_GAP, leftMates, "width"),
    mateRight: gapFor(MATE_GAP, rightMates, "width"),
    spacing: SPACING,
  };

  /** The expansions the ways have taken so far (`CENTRED_WORK` at most, then plain shapes). */
  let spent = 0;
  /** The label places weighed so far, over every attempt. */
  let labelWork = 0;
  let best: { graph: ViewGraph; problems: number } | undefined;
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const more = attempt * GROW;
    const gaps = Object.fromEntries(
      Object.entries(baseGaps).map(([key, value]) => [key, value + more]),
    ) as unknown as Gaps;
    const result = arrange(gaps);
    if (best === undefined || result.problems < best.problems) best = result;
    if (result.problems === 0 || spent >= CENTRED_WORK) break;
  }
  if (work !== undefined) {
    work.gridWork += spent;
    work.labelWork += labelWork;
  }
  return best?.graph;

  function arrange(gaps: Gaps): { graph: ViewGraph; problems: number } {
    const sizeOf = (id: string) => (units.get(id) as Unit).box;
    /** The sides of a line between two units of one lane: [from's side, to's side]. */
    const innerSides = new Map<string, [Side, Side]>();

    /** A lane's units in rows, facing `side`, and the lane's box around them. */
    const arrangeLane = (
      lane: string,
      order: readonly string[],
      side: Side | "middle",
    ): Arranged => {
      const inLane = new Set(order);
      const innerLines = between.filter(
        (edge) => inLane.has(unitOfEnd(edge.source)) && inLane.has(unitOfEnd(edge.target)),
      );
      const rows: string[][] = [];
      for (let i = 0; i < order.length; i += ROW_MAX) rows.push(order.slice(i, i + ROW_MAX));
      const rowOf = new Map(
        rows.flatMap((row, r) => row.map((unit, i) => [unit, [r, i]] as const)),
      );
      // A line between two units side by side without a label runs straight between them; the
      // others along the lane's far side (away from the focus), in a band of their own.
      const far: Side = side === "top" ? "top" : "bottom";
      const around = innerLines.filter((edge) => {
        const [ra, ia] = rowOf.get(unitOfEnd(edge.source)) ?? [0, 0];
        const [rb, ib] = rowOf.get(unitOfEnd(edge.target)) ?? [0, 0];
        const next = ra === rb && Math.abs(ia - ib) === 1 && !sizes.has(edge.id);
        innerSides.set(
          edge.id,
          next ? (ia < ib ? ["right", "left"] : ["left", "right"]) : [far, far],
        );
        return !next;
      });
      const room =
        around.length === 0
          ? 0
          : 2 * CLEARANCE + around.reduce((sum, edge) => sum + channelOf(edge.id), 0);
      const top = GROUP_LABEL_ROOM + (far === "top" ? room : 0);
      const bottom = GROUP_INSET + (far === "top" ? 0 : room);
      const widths = rows.map(
        (row) =>
          row.reduce((sum, id) => sum + sizeOf(id).width, 0) + gaps.spacing * (row.length - 1),
      );
      const heights = rows.map((row) => Math.max(...row.map((id) => sizeOf(id).height)));
      const group = groups.get(lane) as ViewGroup;
      const label = laneMinWidth(group, badgesOf.get(lane) ?? [], labelText);
      // Lines come in from above: the units start after the lane's label row, not under it.
      const start = side === "top" ? GROUP_INSET : Math.max(GROUP_INSET, label);
      const width = Math.max(Math.max(...widths) + start + GROUP_INSET, label);
      const places = new Map<string, ViewPoint>();
      let y = top;
      for (const [r, row] of rows.entries()) {
        let x = start + (width - start - GROUP_INSET - (widths[r] as number)) / 2;
        const height = heights[r] as number;
        for (const id of row) {
          const size = sizeOf(id);
          const dy = side === "top" ? height - size.height : 0;
          places.set(id, { x: Math.round(x), y: Math.round(y + dy) });
          x += size.width + gaps.spacing;
        }
        y += height + gaps.spacing;
      }
      const height = Math.round(y - gaps.spacing + bottom);
      const band =
        room === 0
          ? undefined
          : far === "top"
            ? { from: GROUP_LABEL_ROOM, to: top }
            : { from: Math.round(y - gaps.spacing), to: height };
      return {
        width: Math.round(width),
        height,
        units: places,
        ...(band ? { band: { ...band, far } } : {}),
      };
    };

    /** Every unit, lane and block placed, the focus lane's units in `focusOrder`. */
    const placeAll = (focusOrder: readonly string[]) => {
      /** Where each unit's box goes (its top left corner). */
      const at = new Map<string, ViewPoint>();
      const laneBoxes = new Map<string, ViewBox>();
      const unitBoxOf = (id: string): ViewBox => {
        const p = at.get(id) as ViewPoint;
        const size = sizeOf(id);
        return { x: p.x, y: p.y, width: size.width, height: size.height };
      };
      // The focus block at (0, 0).
      let focusBox: ViewBox;
      let centre: ViewPoint;
      const bands: { lane: string; from: number; to: number; far: Side }[] = [];
      if (mode === "lane") {
        const own = arrangeLane(focusBlock, focusOrder, "middle");
        for (const [id, p] of own.units) at.set(id, p);
        focusBox = { x: 0, y: 0, width: own.width, height: own.height };
        laneBoxes.set(focusBlock, focusBox);
        if (own.band !== undefined) bands.push({ lane: focusBlock, ...own.band });
        centre = { x: own.width / 2, y: own.height / 2 };
      } else {
        const card = sizeOf(focusUnit as string);
        at.set(focusUnit as string, { x: 0, y: 0 });
        const middle = { x: card.width / 2, y: card.height / 2 };
        centre = middle;
        const column = (list: readonly string[], x: (id: string) => number) => {
          const height =
            list.reduce((sum, id) => sum + sizeOf(id).height, 0) + gaps.spacing * (list.length - 1);
          let y = middle.y - height / 2;
          for (const id of list) {
            at.set(id, { x: Math.round(x(id)), y: Math.round(y) });
            y += sizeOf(id).height + gaps.spacing;
          }
        };
        column(leftMates, (id) => -gaps.mateLeft - sizeOf(id).width);
        column(rightMates, () => card.width + gaps.mateRight);
        if (mode === "mates") {
          const inside = [focusUnit as string, ...mates].map(unitBoxOf);
          const group = groups.get(focusBlock) as ViewGroup;
          const least = laneMinWidth(group, badgesOf.get(focusBlock) ?? [], labelText);
          // The focus card's lines from above pass no label row: the lane reaches far enough left.
          const minX = Math.min(
            ...inside.map((b) => b.x - GROUP_INSET),
            ...(sides.top.length > 0 ? [-least] : []),
          );
          const maxX = Math.max(...inside.map((b) => b.x + b.width)) + GROUP_INSET;
          const fromAbove = between.some((edge) => {
            const [a, b] = [unitOfEnd(edge.source), unitOfEnd(edge.target)];
            return (
              ((leftMates.includes(a) || rightMates.includes(a)) &&
                sideOfBlock.get(blockOf(b)) === "top") ||
              ((leftMates.includes(b) || rightMates.includes(b)) &&
                sideOfBlock.get(blockOf(a)) === "top")
            );
          });
          const minY =
            Math.min(...inside.map((b) => b.y)) - GROUP_LABEL_ROOM - (fromAbove ? UNDER_LABEL : 0);
          const maxY = Math.max(...inside.map((b) => b.y + b.height)) + GROUP_INSET;
          const widen = Math.max(0, least - (maxX - minX));
          focusBox = {
            x: Math.round(minX - widen / 2),
            y: Math.round(minY),
            width: Math.round(maxX - minX + widen),
            height: Math.round(maxY - minY),
          };
          laneBoxes.set(focusBlock, focusBox);
        } else focusBox = unitBoxOf(focusUnit as string);
      }

      // Where a unit's lines meet the focus block (for the order along a side).
      const anchorOf = (ids: readonly string[]): ViewPoint | undefined => {
        const set = new Set(ids);
        const points: ViewPoint[] = [];
        for (const edge of between) {
          const source = unitOfEnd(edge.source);
          const target = unitOfEnd(edge.target);
          const other = set.has(source) ? target : set.has(target) ? source : undefined;
          if (other === undefined || !inFocus.has(other) || !at.has(other)) continue;
          const box = unitBoxOf(other);
          points.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
        }
        if (points.length === 0) return undefined;
        return {
          x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
          y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
        };
      };
      // The outer blocks, arranged (a lane's units by their anchors, then in the lane's order).
      const arranged = new Map<string, Arranged>();
      for (const block of outer) {
        const side = sideOfBlock.get(block) as Side;
        if (!lanes.has(block)) {
          const size = sizeOf(block);
          arranged.set(block, {
            width: size.width,
            height: size.height,
            units: new Map([[block, { x: 0, y: 0 }]]),
          });
          continue;
        }
        const axis = side === "top" || side === "bottom" ? "x" : "y";
        const elk = laneOrder.get(block) as Map<string, number>;
        const order = [...elk.keys()].sort((a, b) => {
          const pa = anchorOf([a])?.[axis] ?? Number.POSITIVE_INFINITY;
          const pb = anchorOf([b])?.[axis] ?? Number.POSITIVE_INFINITY;
          return pa - pb || (elk.get(a) as number) - (elk.get(b) as number);
        });
        arranged.set(block, arrangeLane(block, order, side));
      }
      const sizeOfBlock = (block: string) => arranged.get(block) as Arranged;
      const blockAt = new Map<string, ViewPoint>();
      const ordered = (list: readonly string[], axis: "x" | "y") =>
        [...list].sort(
          (a, b) =>
            (anchorOf(unitsIn(a))?.[axis] ?? centre[axis]) -
              (anchorOf(unitsIn(b))?.[axis] ?? centre[axis]) ||
            preference(b) - preference(a) ||
            compareStrings(a, b),
        );
      const stack = (list: readonly string[], x: (id: string) => number) => {
        const height =
          list.reduce((sum, id) => sum + sizeOfBlock(id).height, 0) + SPACING * (list.length - 1);
        let y = centre.y - height / 2;
        for (const id of list) {
          blockAt.set(id, { x: Math.round(x(id)), y: Math.round(y) });
          y += sizeOfBlock(id).height + SPACING;
        }
      };
      stack(ordered(sides.left, "y"), (id) => focusBox.x - gaps.left - sizeOfBlock(id).width);
      stack(ordered(sides.right, "y"), () => focusBox.x + focusBox.width + gaps.right);
      const blockBox = (id: string): ViewBox => ({
        ...(blockAt.get(id) as ViewPoint),
        width: sizeOfBlock(id).width,
        height: sizeOfBlock(id).height,
      });
      const besides = [focusBox, ...[...sides.left, ...sides.right].map(blockBox)];
      const top = Math.min(...besides.map((b) => b.y));
      const bottom = Math.max(...besides.map((b) => b.y + b.height));
      const row = (list: readonly string[], y: (id: string) => number) => {
        const width =
          list.reduce((sum, id) => sum + sizeOfBlock(id).width, 0) + SPACING * (list.length - 1);
        let x = centre.x - width / 2;
        for (const id of list) {
          blockAt.set(id, { x: Math.round(x), y: Math.round(y(id)) });
          x += sizeOfBlock(id).width + SPACING;
        }
      };
      row(ordered(sides.top, "x"), (id) => top - gaps.top - sizeOfBlock(id).height);
      row(ordered(sides.bottom, "x"), () => bottom + gaps.bottom);
      for (const [block, origin] of blockAt) {
        const own = sizeOfBlock(block);
        for (const [unit, p] of own.units) at.set(unit, { x: origin.x + p.x, y: origin.y + p.y });
        if (lanes.has(block))
          laneBoxes.set(block, { x: origin.x, y: origin.y, width: own.width, height: own.height });
        if (own.band !== undefined)
          bands.push({
            lane: block,
            far: own.band.far,
            from: origin.y + own.band.from,
            to: origin.y + own.band.to,
          });
      }
      return { at, laneBoxes, focusBox, blockBox, top, bottom, bands, unitBoxOf };
    };

    // The focus lane's units in the layered layout's order, then (sweeps) by where the units
    // they have lines with stand, so that those lines cross as little as the order allows.
    let focusOrder = mode === "lane" ? [...(laneOrder.get(focusBlock)?.keys() ?? [])] : [];
    let placement = placeAll(focusOrder);
    for (let sweep = 0; mode === "lane" && sweep < SWEEPS; sweep++) {
      const first = placement;
      const index = new Map(focusOrder.map((id, i) => [id, i]));
      const centreX = (id: string) => {
        const box = first.unitBoxOf(id);
        return box.x + box.width / 2;
      };
      const barycentre = (id: string) => {
        const xs: number[] = [];
        for (const edge of between) {
          const source = unitOfEnd(edge.source);
          const target = unitOfEnd(edge.target);
          const other = source === id ? target : target === id ? source : undefined;
          if (other !== undefined && !inFocus.has(other)) xs.push(centreX(other));
        }
        return xs.length === 0 ? centreX(id) : xs.reduce((sum, x) => sum + x, 0) / xs.length;
      };
      const swept = [...focusOrder].sort(
        (a, b) =>
          barycentre(a) - barycentre(b) || (index.get(a) as number) - (index.get(b) as number),
      );
      if (swept.every((id, i) => id === focusOrder[i])) break;
      focusOrder = swept;
      placement = placeAll(focusOrder);
    }
    const { at, laneBoxes, focusBox, blockBox, top, bottom, bands, unitBoxOf } = placement;

    // Every item of a unit moved with it.
    const boxes = new Map<string, ViewBox>();
    const points = new Map<string, ViewPoint[]>();
    const elkLabels = new Map<string, ViewBox>();
    for (const [id, origin] of at) {
      const unit = units.get(id) as Unit;
      const dx = origin.x - unit.box.x;
      const dy = origin.y - unit.box.y;
      const move = (box: ViewBox): ViewBox => ({ ...box, x: box.x + dx, y: box.y + dy });
      for (const item of [...unit.graph.nodes, ...unit.graph.groups])
        if (item.layout !== undefined) boxes.set(item.id, move(item.layout));
      for (const edge of unit.graph.edges) {
        if (edge.layout === undefined) continue;
        points.set(
          edge.id,
          edge.layout.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
        );
        if (edge.layout.label !== undefined) elkLabels.set(edge.id, move(edge.layout.label));
      }
    }
    for (const [lane, box] of laneBoxes) boxes.set(lane, box);

    // Keep-out: card header text and lane label rows, as the layered layout keeps them.
    const withMembers = new Set(parents.values());
    const keepOut: ViewBox[] = [];
    // A compound card's badge box, which reaches above its top edge: no line ends below it.
    const badgeBoxes = new Map<string, ViewBox>();
    for (const node of graph.nodes) {
      const box = boxes.get(node.id);
      if (box !== undefined && withMembers.has(node.id) && node.kind !== "capability") {
        const header = compoundHeaderBoxes(node, badgesOf.get(node.id) ?? [], box, labelText);
        keepOut.push(...header);
        const badges = header[1];
        if (badges !== undefined) badgeBoxes.set(node.id, badges);
      }
    }
    /**
     * How far along a card's side, from its start, the stretch reaches that lines may end on: a
     * compound card's top only up to its badges (their box reaches above the card, and the line's
     * last stub runs straight out of the port), else the whole side. The ends keep a port's inset
     * from either end of it.
     */
    const stretchOf = (id: string, box: ViewBox, side: Side): number => {
      const size = side === "top" || side === "bottom" ? box.width : box.height;
      const badges = side === "top" ? badgeBoxes.get(id) : undefined;
      if (badges === undefined) return size;
      return Math.max(2 * PORT_INSET, Math.min(size, badges.x - box.x));
    };
    /**
     * Whether an end `offset` along a card's side lies clear of its badges: at most where their
     * box starts (as a route the header detours end on a card's top, `endX`).
     */
    const clearOfBadges = (id: string, box: ViewBox, side: Side, offset: number): boolean =>
      offset <= stretchOf(id, box, side);
    for (const group of graph.groups) {
      const box = boxes.get(group.id);
      if (box !== undefined)
        keepOut.push(
          laneLabelBox(
            group,
            group.collapsed === undefined ? (badgesOf.get(group.id) ?? []) : [],
            box,
            labelText,
          ),
        );
    }
    const solid = new Set([
      ...graph.nodes.map((node) => node.id),
      ...graph.groups.filter((group) => group.collapsed !== undefined).map((group) => group.id),
    ]);
    const open = graph.groups.filter((group) => group.collapsed === undefined);

    // The lanes of the gaps around the focus (and around the focus card among its mates).
    const laneXs: number[] = [];
    const laneYs: number[] = [];
    const fill = (into: number[], from: number, to: number) => {
      for (let v = from + CLEARANCE; v <= to - CLEARANCE; v += LANE) into.push(Math.round(v));
    };
    const extreme = (ids: readonly string[], pick: (box: ViewBox) => number, max: boolean) => {
      const values = ids.map((id) => pick(blockBox(id)));
      return max ? Math.max(...values) : Math.min(...values);
    };
    if (sides.top.length > 0)
      fill(
        laneYs,
        extreme(sides.top, (b) => b.y + b.height, true),
        top,
      );
    if (sides.bottom.length > 0)
      fill(
        laneYs,
        bottom,
        extreme(sides.bottom, (b) => b.y, false),
      );
    if (sides.left.length > 0)
      fill(
        laneXs,
        extreme(sides.left, (b) => b.x + b.width, true),
        focusBox.x,
      );
    if (sides.right.length > 0)
      fill(
        laneXs,
        focusBox.x + focusBox.width,
        extreme(sides.right, (b) => b.x, false),
      );
    for (const band of bands) fill(laneYs, band.from, band.to);
    if (focusUnit !== undefined) {
      const card = unitBoxOf(focusUnit);
      const columnEdge = (ids: readonly string[], pick: (box: ViewBox) => number) =>
        ids.map((id) => pick(unitBoxOf(id)));
      if (leftMates.length > 0)
        fill(laneXs, Math.max(...columnEdge(leftMates, (b) => b.x + b.width)), card.x);
      if (rightMates.length > 0)
        fill(laneXs, card.x + card.width, Math.min(...columnEdge(rightMates, (b) => b.x)));
      if (mode === "mates") {
        fill(laneYs, focusBox.y + GROUP_LABEL_ROOM, card.y);
        fill(laneYs, card.y + card.height, focusBox.y + focusBox.height);
      }
    }

    // The lines between units: ends, sides and ports.
    interface Line {
      readonly edge: ViewEdge;
      readonly from: string;
      readonly to: string;
      readonly holders: ReadonlySet<string>;
    }
    const lines: Line[] = between.flatMap((edge) => {
      const drawn = ends(edge);
      if (!boxes.has(drawn.source) || !boxes.has(drawn.target)) return [];
      return [
        {
          edge,
          from: drawn.source,
          to: drawn.target,
          holders: new Set([...lineage(drawn.source), ...lineage(drawn.target)]),
        },
      ];
    });
    const isFocusEnd = (id: string) =>
      mode === "lane" ? inFocus.has(unitOfEnd(id)) : unitOfEnd(id) === focusUnit;
    /** The side of the focus that faces the unit `other`, where the arrangement says so. */
    const focusSide = (other: string): Side | undefined =>
      mateSide.get(other) ?? sideOfBlock.get(blockOf(other));
    /** The sides an end may take: the focus's facing side only; else those facing the other end. */
    const sidesFor = (line: Line, end: "from" | "to"): { side: Side; cost: number }[] => {
      const id = line[end];
      const other = end === "from" ? line.to : line.from;
      const own = boxes.get(id) as ViewBox;
      const there = boxes.get(other) as ViewBox;
      const inLane = innerSides.get(line.edge.id);
      if (inLane !== undefined) return [{ side: end === "from" ? inLane[0] : inLane[1], cost: 0 }];
      if (isFocusEnd(id)) {
        const side = focusSide(unitOfEnd(other));
        if (side !== undefined) return [{ side, cost: 0 }];
      }
      const toward = new Set<Side>();
      const centreOf = { x: there.x + there.width / 2, y: there.y + there.height / 2 };
      if (centreOf.y < own.y) toward.add("top");
      if (centreOf.y > own.y + own.height) toward.add("bottom");
      if (centreOf.x < own.x) toward.add("left");
      if (centreOf.x > own.x + own.width) toward.add("right");
      if (toward.size === 0) toward.add(verticalTowards(own, there));
      // A neighbour's line to the focus leaves by the side that faces the focus, where it can.
      const unit = unitOfEnd(id);
      const placedOn = !inFocus.has(unitOfEnd(other))
        ? undefined
        : unitOfEnd(other) === focusUnit
          ? (mateSide.get(unit) ?? sideOfBlock.get(blockOf(unit)))
          : sideOfBlock.get(blockOf(unit));
      const toFocus = placedOn === undefined ? undefined : OPPOSITE[placedOn];
      return (["top", "bottom", "left", "right"] as const).map((side) => ({
        side,
        cost:
          toFocus === undefined
            ? toward.has(side)
              ? 0
              : OFF_SIDE
            : side === toFocus
              ? 0
              : toward.has(side)
                ? OFF_SIDE
                : 2 * OFF_SIDE,
      }));
    };
    const cardsFor = (line: Line) => [
      ...graph.nodes
        .filter((node) => !line.holders.has(node.id))
        .map((node) => boxes.get(node.id))
        .filter((box): box is ViewBox => box !== undefined),
      ...graph.groups
        .filter((group) => group.collapsed !== undefined && !line.holders.has(group.id))
        .map((group) => boxes.get(group.id))
        .filter((box): box is ViewBox => box !== undefined),
    ];
    const wallsFor = (line: Line) =>
      open
        .filter((group) => !line.holders.has(group.id))
        .map((group) => boxes.get(group.id))
        .filter((box): box is ViewBox => box !== undefined);
    const innerRoutes = [...points.values()].flatMap((route) => segmentsOf(route));
    const route = (line: Line, from: Port[], to: Port[], laid: Segment[]): GridRoute => {
      const result = gridRoute(
        from,
        to,
        {
          cards: cardsFor(line),
          keepOut,
          routes: laid,
          walls: wallsFor(line),
          lanes: { xs: laneXs, ys: laneYs },
        },
        Math.max(0, Math.min(GRID_BUDGET, CENTRED_WORK - spent)),
      );
      spent += result.work;
      return result;
    };
    const distanceOf = (line: Line): number => {
      const a = boxes.get(line.from) as ViewBox;
      const b = boxes.get(line.to) as ViewBox;
      return (
        Math.abs(a.x + a.width / 2 - b.x - b.width / 2) +
        Math.abs(a.y + a.height / 2 - b.y - b.height / 2)
      );
    };
    // The focus's lines first (nearest first), then the others (nearest first), then by id.
    const order = [...lines].sort((a, b) => {
      const fa = isFocusEnd(a.from) || isFocusEnd(a.to) ? 0 : 1;
      const fb = isFocusEnd(b.from) || isFocusEnd(b.to) ? 0 : 1;
      return fa - fb || distanceOf(a) - distanceOf(b) || compareStrings(a.edge.id, b.edge.id);
    });
    // First pass: the sides, from the middle of each candidate side, each line on its own (the
    // lines of a side would share its middle).
    const chosen = new Map<string, { from: Side; to: Side }>();
    const sketch = new Map<string, ViewPoint[]>();
    {
      const laid = [...innerRoutes];
      const candidates = (line: Line, end: "from" | "to") =>
        sidesFor(line, end).map(({ side, cost }) => {
          const box = boxes.get(line[end]) as ViewBox;
          return portAt(box, side, middleOf(box, side), cost);
        });
      for (const line of order) {
        const result = route(line, candidates(line, "from"), candidates(line, "to"), laid);
        chosen.set(line.edge.id, { from: result.from.side, to: result.to.side });
        sketch.set(line.edge.id, result.points);
      }
    }
    const layLines = (sketch: ReadonlyMap<string, readonly ViewPoint[]>): number => {
      // Second pass: the ends spread along each side, those that turn towards the side's start
      // first, then those straight across, then those towards its end. A line to a side that faces
      // this one keeps the order of its other end; one that comes back to a side facing the same way
      // (an arc along a lane's far side) the reverse, so that the longer arc lies outside. A line's
      // end on a lane's border (a department or site that is itself an end) lies across from its
      // other end where the border reaches, so that it needs no turn.
      const onSide = new Map<
        string,
        { line: Line; end: "from" | "to"; key: readonly number[] }[]
      >();
      const laneEnds: { line: Line; end: "from" | "to"; side: Side }[] = [];
      for (const line of lines) {
        const sidesOf = chosen.get(line.edge.id) as { from: Side; to: Side };
        for (const end of ["from", "to"] as const) {
          const other = end === "from" ? "to" : "from";
          const side = sidesOf[end];
          if (lanes.has(line[end])) {
            laneEnds.push({ line, end, side });
            continue;
          }
          const own = boxes.get(line[end]) as ViewBox;
          const there = boxes.get(line[other]) as ViewBox;
          const o = alongSide(side, middleOfBox(there));
          const m = alongSide(side, middleOfBox(own));
          // Which way the line turns after leaving: as sketched (a line around the focus turns away
          // from its other end), else towards its other end.
          const drawn = sketch.get(line.edge.id) ?? [];
          const sketched = turnOf(end === "from" ? drawn : [...drawn].reverse(), side);
          const direction = sketched ?? (Math.abs(o - m) < 1 ? 0 : Math.sign(o - m));
          // How far along the side the line reaches (a line around the focus reaches beyond it).
          const reach =
            direction === 0 || drawn.length === 0
              ? o
              : direction < 0
                ? Math.min(o, ...drawn.map((q) => alongSide(side, q)))
                : Math.max(o, ...drawn.map((q) => alongSide(side, q)));
          const key = `${line[end]}|${side}`;
          onSide.set(key, [
            ...(onSide.get(key) ?? []),
            { line, end, key: [direction, sidesOf[other] === side ? -reach : reach] },
          ]);
        }
      }
      const ports = new Map<string, Port>();
      for (const [key, list] of onSide) {
        const [id, side] = key.split("|") as [string, Side];
        const box = boxes.get(id) as ViewBox;
        list.sort(
          (a, b) => compareKeys(a.key, b.key) || compareStrings(a.line.edge.id, b.line.edge.id),
        );
        // Spread over the whole side; where the last end would lie under the badges, only up to
        // them.
        const size = side === "top" || side === "bottom" ? box.width : box.height;
        const whole = size - 2 * PORT_INSET;
        const last = PORT_INSET + (whole * list.length) / (list.length + 1);
        const length = clearOfBadges(id, box, side, last)
          ? whole
          : stretchOf(id, box, side) - 2 * PORT_INSET;
        for (const [i, entry] of list.entries())
          ports.set(
            `${entry.line.edge.id}|${entry.end}`,
            portAt(box, side, PORT_INSET + (length * (i + 1)) / (list.length + 1)),
          );
      }
      // A line alone on two sides that face each other across a common stretch runs straight.
      for (const line of lines) {
        const sidesOf = chosen.get(line.edge.id) as { from: Side; to: Side };
        if (OPPOSITE[sidesOf.from] !== sidesOf.to) continue;
        if (onSide.get(`${line.from}|${sidesOf.from}`)?.length !== 1) continue;
        if (onSide.get(`${line.to}|${sidesOf.to}`)?.length !== 1) continue;
        const a = boxes.get(line.from) as ViewBox;
        const b = boxes.get(line.to) as ViewBox;
        const across = sidesOf.from === "top" || sidesOf.from === "bottom";
        const low = Math.max(alongSide(sidesOf.from, a), alongSide(sidesOf.from, b)) + PORT_INSET;
        const whole =
          Math.min(
            alongSide(sidesOf.from, a) + (across ? a.width : a.height),
            alongSide(sidesOf.from, b) + (across ? b.width : b.height),
          ) - PORT_INSET;
        // The middle of the common stretch; where an end would lie under badges, of the stretch
        // left of them.
        const middle = Math.round((low + whole) / 2);
        const clear =
          clearOfBadges(line.from, a, sidesOf.from, middle - alongSide(sidesOf.from, a)) &&
          clearOfBadges(line.to, b, sidesOf.to, middle - alongSide(sidesOf.to, b));
        const high = clear
          ? whole
          : Math.min(
              alongSide(sidesOf.from, a) + stretchOf(line.from, a, sidesOf.from),
              alongSide(sidesOf.to, b) + stretchOf(line.to, b, sidesOf.to),
            ) - PORT_INSET;
        if (low > high) continue;
        const at = Math.round((low + high) / 2);
        ports.set(`${line.edge.id}|from`, portAt(a, sidesOf.from, at - alongSide(sidesOf.from, a)));
        ports.set(`${line.edge.id}|to`, portAt(b, sidesOf.to, at - alongSide(sidesOf.to, b)));
      }
      {
        const wanted = laneEnds.map((entry) => {
          const box = boxes.get(entry.line[entry.end]) as ViewBox;
          const other = entry.end === "from" ? "to" : "from";
          const there =
            ports.get(`${entry.line.edge.id}|${other}`)?.point ??
            middleOfBox(boxes.get(entry.line[other]) as ViewBox);
          const start = alongSide(entry.side, box);
          const size = entry.side === "top" || entry.side === "bottom" ? box.width : box.height;
          const low = start + PORT_INSET;
          const high = start + size - PORT_INSET;
          const at = Math.min(high, Math.max(low, alongSide(entry.side, there)));
          return { entry, box, at: at - start };
        });
        wanted.sort(
          (a, b) =>
            compareStrings(a.entry.line[a.entry.end], b.entry.line[b.entry.end]) ||
            compareStrings(a.entry.side, b.entry.side) ||
            a.at - b.at ||
            compareStrings(a.entry.line.edge.id, b.entry.line.edge.id),
        );
        let previous: { id: string; side: Side; at: number } | undefined;
        for (const want of wanted) {
          const id = want.entry.line[want.entry.end];
          let at = want.at;
          if (previous?.id === id && previous.side === want.entry.side)
            at = Math.max(at, previous.at + LANE);
          previous = { id, side: want.entry.side, at };
          ports.set(
            `${want.entry.line.edge.id}|${want.entry.end}`,
            portAt(want.box, want.entry.side, at),
          );
        }
      }
      let problems = 0;
      {
        const laid = [...innerRoutes];
        // The lines straight across a gap next to the focus: one channel each, in the order that
        // keeps them from crossing (`channels`), where that way is free.
        const blockSideOf = (id: string): Side | "focus" | undefined => {
          const unit = unitOfEnd(id);
          if (inFocus.has(unit)) return "focus";
          return sideOfBlock.get(blockOf(unit));
        };
        const lo = (pick: (box: ViewBox) => number, ids: readonly string[], max: boolean) =>
          ids.length === 0 ? undefined : extreme(ids, pick, max);
        const strips: Strip[] = [];
        const topEdge = lo((b) => b.y + b.height, sides.top, true);
        if (topEdge !== undefined)
          strips.push({ axis: "y", lo: topEdge, hi: top, near: "top", out: "bottom", into: "top" });
        const bottomEdge = lo((b) => b.y, sides.bottom, false);
        if (bottomEdge !== undefined)
          strips.push({
            axis: "y",
            lo: bottom,
            hi: bottomEdge,
            near: "focus",
            out: "bottom",
            into: "top",
            far: "bottom",
          });
        const leftEdge = lo((b) => b.x + b.width, sides.left, true);
        if (leftEdge !== undefined)
          strips.push({
            axis: "x",
            lo: leftEdge,
            hi: focusBox.x,
            near: "left",
            out: "right",
            into: "left",
          });
        const rightEdge = lo((b) => b.x, sides.right, false);
        if (rightEdge !== undefined)
          strips.push({
            axis: "x",
            lo: focusBox.x + focusBox.width,
            hi: rightEdge,
            near: "focus",
            out: "right",
            into: "left",
            far: "right",
          });
        const routed = new Set<string>();
        const take = (id: string, route: ViewPoint[]) => {
          const line = lines.find((l) => l.edge.id === id) as Line;
          const blocked = [...cardsFor(line), ...wallsFor(line), ...keepOut];
          const segments = segmentsOf(route);
          if (segments.some((segment) => blocked.some((box) => through(segment, box)))) return;
          if (segments.some((segment) => laid.some((other) => along(segment, other)))) return;
          routed.add(id);
          points.set(id, route);
          laid.push(...segments);
        };
        // The lines along a lane's far side: arcs, the shorter ones inside (`arcs`).
        for (const band of bands) {
          const members: Channelled[] = [];
          for (const line of order) {
            const sidesOf = innerSides.get(line.edge.id);
            if (sidesOf === undefined || sidesOf[0] !== band.far || sidesOf[1] !== band.far)
              continue;
            if (blockOf(unitOfEnd(line.from)) !== band.lane) continue;
            const from = ports.get(`${line.edge.id}|from`) as Port;
            const to = ports.get(`${line.edge.id}|to`) as Port;
            members.push({ id: line.edge.id, a: from, b: to, forward: true });
          }
          for (const [id, route] of arcs(members, band, channelOf)) take(id, route);
        }
        for (const strip of strips) {
          const members: Channelled[] = [];
          for (const line of order) {
            const from = ports.get(`${line.edge.id}|from`) as Port;
            const to = ports.get(`${line.edge.id}|to`) as Port;
            const at = { from: blockSideOf(line.from), to: blockSideOf(line.to) };
            const nearSide = strip.near;
            const farSide = strip.far ?? "focus";
            const forward =
              at.from === nearSide &&
              at.to === farSide &&
              from.side === strip.out &&
              to.side === strip.into;
            const backward =
              at.to === nearSide &&
              at.from === farSide &&
              to.side === strip.out &&
              from.side === strip.into;
            if (!forward && !backward) continue;
            members.push({
              id: line.edge.id,
              a: forward ? from : to,
              b: forward ? to : from,
              forward,
            });
          }
          for (const [id, route] of channels(members, strip)) if (!routed.has(id)) take(id, route);
        }
        for (const line of order) {
          if (routed.has(line.edge.id)) continue;
          const result = route(
            line,
            [ports.get(`${line.edge.id}|from`) as Port],
            [ports.get(`${line.edge.id}|to`) as Port],
            laid,
          );
          if (result.fallback) problems++;
          points.set(line.edge.id, result.points);
          laid.push(...segmentsOf(result.points));
        }
      }
      return problems;
    };
    // Laid twice: the second time the ends are ordered by the lines as laid the first time (a
    // line around the focus may take the other way than sketched); the one that crosses less
    // stands.
    let problems = layLines(sketch);
    const first = new Map(lines.map((line) => [line.edge.id, points.get(line.edge.id) ?? []]));
    const firstProblems = problems;
    const firstCrossings = crossingsOf([...points.values()]);
    problems = layLines(first);
    if (crossingsOf([...points.values()]) > firstCrossings) {
      for (const [id, routeOf] of first) points.set(id, routeOf);
      problems = firstProblems;
    }
    // A line through a card or lane that holds neither end is a problem (only a fallback does).
    for (const line of lines) {
      const segments = segmentsOf(points.get(line.edge.id) ?? []);
      const blocked = [...cardsFor(line), ...wallsFor(line)];
      if (segments.some((segment) => blocked.some((box) => through(segment, box)))) problems++;
    }

    // The drawing as far on each side of the focus as on the other.
    const shown = boxes.get(focusId) ?? focusBox;
    const middle = { x: shown.x + shown.width / 2, y: shown.y + shown.height / 2 };
    const all: ViewBox[] = [...boxes.values()];
    for (const routeOf of points.values())
      for (const p of routeOf) all.push({ x: p.x, y: p.y, width: 0, height: 0 });
    const reachX = Math.ceil(
      Math.max(...all.map((b) => Math.max(middle.x - b.x, b.x + b.width - middle.x))),
    );
    const reachY = Math.ceil(
      Math.max(...all.map((b) => Math.max(middle.y - b.y, b.y + b.height - middle.y))),
    );
    const dx = Math.round(PADDING + reachX - middle.x);
    const dy = Math.round(PADDING + reachY - middle.y);
    const width = 2 * (reachX + PADDING);
    const height = 2 * (reachY + PADDING);
    const shift = (box: ViewBox): ViewBox => ({ ...box, x: box.x + dx, y: box.y + dy });
    for (const [id, box] of boxes) boxes.set(id, shift(box));
    for (const [id, routeOf] of points)
      points.set(
        id,
        routeOf.map((p) => ({ x: p.x + dx, y: p.y + dy })),
      );
    for (const [id, box] of elkLabels) elkLabels.set(id, shift(box));

    // Labels on their lines, clear of every card, lane border and other label.
    const routes: ElkRoute[] = graph.edges
      .filter((edge) => points.has(edge.id))
      .map((edge) => {
        const drawn = ends(edge);
        return {
          id: edge.id,
          source: drawn.source,
          target: drawn.target,
          points: points.get(edge.id) as ViewPoint[],
        };
      });
    const borders = open
      .map((group) => boxes.get(group.id))
      .filter((box): box is ViewBox => box !== undefined);
    const labelled = placeLabels(routes, sizes, elkLabels, {
      boxes,
      solid,
      keepOut: keepOut.map(shift),
      gap: 4,
      parents,
      bounds: { width, height },
      clearance: LABEL_CLEARANCE,
      borders,
    });
    labelWork += labelled.work;
    // A label that still touches a card, a lane's border or another label is a problem.
    const placedLabels = [...labelled.labels].sort(([a], [b]) => compareStrings(a, b));
    for (const [i, [id, box]] of placedLabels.entries()) {
      const room = grown(box, LABEL_CLEARANCE - 1);
      const routeOf = routes.find((r) => r.id === id);
      const holders = new Set(
        routeOf === undefined
          ? []
          : [...lineage(routeOf.source).slice(1), ...lineage(routeOf.target).slice(1)],
      );
      const touches =
        [...solid].some((other) => {
          const b = boxes.get(other);
          return b !== undefined && !holders.has(other) && overlap(room, b);
        }) ||
        borders.some((b) => overlap(room, b) && !within(room, b)) ||
        placedLabels.slice(i + 1).some(([, other]) => overlap(room, other));
      if (touches) problems++;
    }

    const withBox = <T extends ViewNode | ViewGroup>(item: T): T => {
      const box = boxes.get(item.id);
      return box === undefined ? item : { ...item, layout: box };
    };
    const uncleared = [
      ...new Set([...units.values()].flatMap((unit) => unit.graph.layout?.uncleared ?? [])),
    ].sort(compareStrings);
    return {
      problems,
      graph: {
        ...graph,
        nodes: graph.nodes.map(withBox),
        groups: graph.groups.map(withBox),
        edges: graph.edges.map((edge) => {
          const routeOf = points.get(edge.id);
          if (routeOf === undefined) return edge;
          const label = labelled.labels.get(edge.id);
          return {
            ...edge,
            layout: label === undefined ? { points: routeOf } : { points: routeOf, label },
          };
        }),
        layout: { width, height, ...(uncleared.length === 0 ? {} : { uncleared }) },
      },
    };
  }
}

/** The direction (along the side, -1 or 1) a route turns to after leaving `side`; undefined if straight. */
function turnOf(points: readonly ViewPoint[], side: Side): number | undefined {
  const [start, , next] = points;
  if (start === undefined || next === undefined) return undefined;
  const d = Math.sign(alongSide(side, next) - alongSide(side, start));
  return d === 0 ? undefined : d;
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

const OPPOSITE: Readonly<Record<Side, Side>> = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
};

/** A gap next to the focus that lines cross straight (`axis`: the coordinate of their channel). */
interface Strip {
  readonly axis: "x" | "y";
  /** The gap's extent along `axis`: from the near side's edge to the far side's. */
  readonly lo: number;
  readonly hi: number;
  /** Where the line ends at `lo` and at `hi` stand: a side of the focus, or the focus. */
  readonly near: Side | "focus";
  readonly far?: Side | "focus";
  /** The side of the near end's card the line leaves by, and of the far end's it enters by. */
  readonly out: Side;
  readonly into: Side;
}

interface Channelled {
  readonly id: string;
  /** The end at the gap's `lo` side and the one at its `hi` side. */
  readonly a: Port;
  readonly b: Port;
  /** Whether the line runs from `a` to `b`. */
  readonly forward: boolean;
}

/**
 * The lines across a gap, out of the near side, along a channel of their own and into the far
 * side: the lines that move towards the start of the gap's sides first (the first of them nearest
 * the near side), then those that move towards their end (the last of them nearest it), so that
 * no two of them cross; channels `LANE` apart (closer where the gap is narrow), centred in it.
 */
function channels(members: readonly Channelled[], strip: Strip): Map<string, ViewPoint[]> {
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

/**
 * The lines along a lane's far side (`band`, its extent across, and which side): each out of its
 * card, along a channel and back into the other card; an arc lies outside every shorter arc it
 * overlaps (by length, then id), `LANE` apart from the cards outwards.
 */
function arcs(
  members: readonly Channelled[],
  band: { readonly from: number; readonly to: number; readonly far: Side },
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

/** Two parallel segments closer than `ROUTE_GAP` that share some of their extent. */
function along([a, b]: Segment, [c, d]: Segment): boolean {
  if (a.x === b.x && c.x === d.x && Math.abs(a.x - c.x) < ROUTE_GAP)
    return (
      Math.min(Math.max(a.y, b.y), Math.max(c.y, d.y)) >
      Math.max(Math.min(a.y, b.y), Math.min(c.y, d.y))
    );
  if (a.y === b.y && c.y === d.y && Math.abs(a.y - c.y) < ROUTE_GAP)
    return (
      Math.min(Math.max(a.x, b.x), Math.max(c.x, d.x)) >
      Math.max(Math.min(a.x, b.x), Math.min(c.x, d.x))
    );
  return false;
}

/** How many times two of `routes` cross. */
function crossingsOf(routes: readonly (readonly ViewPoint[])[]): number {
  const all = routes.map((route) => segmentsOf(route));
  let count = 0;
  for (let i = 0; i < all.length; i++)
    for (let j = i + 1; j < all.length; j++)
      for (const a of all[i] ?? []) for (const b of all[j] ?? []) if (crossing(a, b)) count++;
  return count;
}

function crossing([a, b]: Segment, [c, d]: Segment): boolean {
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

function withoutParent(node: ViewNode): ViewNode {
  const { parent: _parent, ...rest } = node;
  return rest;
}

/** A bundle counts its edges. */
function weightOf(edge: ViewEdge): number {
  return edge.bundle?.count ?? 1;
}

function verticalTowards(own: ViewBox, there: ViewBox): Side {
  return there.y + there.height / 2 >= own.y + own.height / 2 ? "bottom" : "top";
}

function middleOf(box: ViewBox, side: Side): number {
  return (side === "top" || side === "bottom" ? box.width : box.height) / 2;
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

function within(inner: ViewBox, outer: ViewBox): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}
