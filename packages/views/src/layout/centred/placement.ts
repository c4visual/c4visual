/**
 * Where the units of a centred view stand (`centred.ts`, "Units and blocks", "The focus block"
 * and "Order"): the focus block around (0, 0), every other block arranged on its side of it.
 */

import { compareStrings } from "../../compare";
import type { ViewBox, ViewEdge, ViewGroup, ViewPoint } from "../../types";
import type { Side } from "../grid-route";
import { GROUP_INSET, GROUP_LABEL_ROOM, laneMinWidth } from "../sizes";
import {
  type CentredContext,
  CLEARANCE,
  channelHeight,
  LANE,
  otherEnd,
  ROW_MAX,
  SPACING,
} from "./context";
import type { BalancedSides, Gaps } from "./sides";
import type { Unit } from "./units";

/** Room under a lane's label row for the lines that come in from above and pass it. */
const UNDER_LABEL = 2 * CLEARANCE + LANE;
/** The focus lane's order is swept at most this many times (by where its lines go). */
const SWEEPS = 4;

/** What a centred view is laid out from; the same for every attempt. */
export interface CentredPlan {
  readonly context: CentredContext;
  readonly units: ReadonlyMap<string, Unit>;
  readonly laneOrder: ReadonlyMap<string, ReadonlyMap<string, number>>;
  readonly sides: BalancedSides;
}

/** The band along a lane's far side for the lines between units that are not side by side. */
export interface Band {
  readonly lane: string;
  readonly from: number;
  readonly to: number;
  readonly far: Side;
}

/** The sides of the lines between two units of one lane, by line: [from's side, to's side]. */
type InnerSides = ReadonlyMap<string, readonly [Side, Side]>;

/** Every unit, lane and block placed. */
export interface Placement {
  /** The top left corner of every unit's box. */
  readonly at: ReadonlyMap<string, ViewPoint>;
  readonly laneBoxes: ReadonlyMap<string, ViewBox>;
  readonly focusBox: ViewBox;
  /** The box of every outer block. */
  readonly blockBoxes: ReadonlyMap<string, ViewBox>;
  /** The extent, top to bottom, of the focus with the blocks beside it. */
  readonly top: number;
  readonly bottom: number;
  readonly bands: readonly Band[];
  readonly innerSides: InnerSides;
}

/** A block arranged: its box and its units' places, relative to the block's top left corner. */
interface Arranged {
  readonly width: number;
  readonly height: number;
  readonly units: ReadonlyMap<string, ViewPoint>;
  readonly band?: Omit<Band, "lane">;
  readonly innerSides: InnerSides;
}

/** The focus block placed: its units, its box and the point its neighbours are centred on. */
interface PlacedFocus {
  readonly at: ReadonlyMap<string, ViewPoint>;
  readonly box: ViewBox;
  readonly centre: ViewPoint;
  readonly band?: Omit<Band, "lane">;
  readonly innerSides: InnerSides;
}

/**
 * Every unit placed. A focused lane's units stand in the layered layout's order, then (sweeps) by
 * where the units they have lines with stand, so that those lines cross as little as the order
 * allows.
 */
export function placeUnits(plan: CentredPlan, gaps: Gaps): Placement {
  const { focusBlock, focusUnit } = plan.context;
  if (focusUnit !== undefined)
    return placeAround(plan, gaps, placedFocusCard(plan, gaps, focusUnit));
  let order: readonly string[] = [...(plan.laneOrder.get(focusBlock)?.keys() ?? [])];
  let placement = placeAround(plan, gaps, placedFocusLane(plan, gaps, order));
  for (let sweep = 0; sweep < SWEEPS; sweep++) {
    const swept = sweptOrder(plan, placement, order);
    if (swept.every((id, i) => id === order[i])) break;
    order = swept;
    placement = placeAround(plan, gaps, placedFocusLane(plan, gaps, order));
  }
  return placement;
}

/** The focus lane's units by the mean place (across) of the outer units they have lines with. */
function sweptOrder(
  plan: CentredPlan,
  placement: Placement,
  order: readonly string[],
): readonly string[] {
  const { between, inFocus } = plan.context;
  const index = new Map(order.map((id, i) => [id, i]));
  const centreX = (id: string) => {
    const box = unitBox(plan, placement.at, id);
    return box.x + box.width / 2;
  };
  const barycentre = (id: string) => {
    const xs: number[] = [];
    for (const edge of between) {
      const other = otherEnd(plan.context, edge, (unit) => unit === id);
      if (other !== undefined && !inFocus.has(other)) xs.push(centreX(other));
    }
    return xs.length === 0 ? centreX(id) : xs.reduce((sum, x) => sum + x, 0) / xs.length;
  };
  return [...order].sort(
    (a, b) => barycentre(a) - barycentre(b) || (index.get(a) as number) - (index.get(b) as number),
  );
}

/** The size of a unit's box. */
function sizeOf({ units }: CentredPlan, id: string): ViewBox {
  return (units.get(id) as Unit).box;
}

/** A unit's box where `at` places it. */
export function unitBox(
  plan: CentredPlan,
  at: ReadonlyMap<string, ViewPoint>,
  id: string,
): ViewBox {
  const { width, height } = sizeOf(plan, id);
  const { x, y } = at.get(id) as ViewPoint;
  return { x, y, width, height };
}

/** A focused lane, its units in `order`, its top left corner at (0, 0). */
function placedFocusLane(plan: CentredPlan, gaps: Gaps, order: readonly string[]): PlacedFocus {
  const { units, width, height, band, innerSides } = arrangedLane(
    plan,
    gaps,
    plan.context.focusBlock,
    order,
    "middle",
  );
  return {
    at: units,
    box: { x: 0, y: 0, width, height },
    centre: { x: width / 2, y: height / 2 },
    ...(band === undefined ? {} : { band }),
    innerSides,
  };
}

/** A focused card, its top left corner at (0, 0), its lane mates in a column on each side. */
function placedFocusCard(plan: CentredPlan, gaps: Gaps, focusUnit: string): PlacedFocus {
  const { focusBlock } = plan.context;
  const { leftMates, rightMates } = plan.sides;
  const card = sizeOf(plan, focusUnit);
  const centre = { x: card.width / 2, y: card.height / 2 };
  const at = new Map<string, ViewPoint>([[focusUnit, { x: 0, y: 0 }]]);
  const column = (list: readonly string[], x: (id: string) => number) => {
    const height =
      list.reduce((sum, id) => sum + sizeOf(plan, id).height, 0) + gaps.spacing * (list.length - 1);
    let y = centre.y - height / 2;
    for (const id of list) {
      at.set(id, { x: Math.round(x(id)), y: Math.round(y) });
      y += sizeOf(plan, id).height + gaps.spacing;
    }
  };
  column(leftMates, (id) => -gaps.mateLeft - sizeOf(plan, id).width);
  column(rightMates, () => card.width + gaps.mateRight);
  const box =
    focusBlock === focusUnit ? unitBox(plan, at, focusUnit) : laneAroundMates(plan, at, focusUnit);
  return { at, box, centre, innerSides: new Map() };
}

/** The lane around a focused card and its mates, with room for the lines that come from above. */
function laneAroundMates(
  plan: CentredPlan,
  at: ReadonlyMap<string, ViewPoint>,
  focusUnit: string,
): ViewBox {
  const { groups, focusBlock, mates, badgesOf, labelText, between, unitOfEnd, blockOf } =
    plan.context;
  const { blocks, mateSide, sideOfBlock } = plan.sides;
  const inside = [focusUnit, ...mates].map((id) => unitBox(plan, at, id));
  const group = groups.get(focusBlock) as ViewGroup;
  const least = laneMinWidth(group, badgesOf.get(focusBlock) ?? [], labelText);
  // The focus card's lines from above pass no label row: the lane reaches far enough left.
  const minX = Math.min(
    ...inside.map((b) => b.x - GROUP_INSET),
    ...(blocks.top.length > 0 ? [-least] : []),
  );
  const maxX = Math.max(...inside.map((b) => b.x + b.width)) + GROUP_INSET;
  const isAbove = (unit: string) => sideOfBlock.get(blockOf(unit)) === "top";
  const fromAbove = between.some((edge) => {
    const [a, b] = [unitOfEnd(edge.source), unitOfEnd(edge.target)];
    return (mateSide.has(a) && isAbove(b)) || (mateSide.has(b) && isAbove(a));
  });
  const minY =
    Math.min(...inside.map((b) => b.y)) - GROUP_LABEL_ROOM - (fromAbove ? UNDER_LABEL : 0);
  const maxY = Math.max(...inside.map((b) => b.y + b.height)) + GROUP_INSET;
  const widen = Math.max(0, least - (maxX - minX));
  return {
    x: Math.round(minX - widen / 2),
    y: Math.round(minY),
    width: Math.round(maxX - minX + widen),
    height: Math.round(maxY - minY),
  };
}

/** A lane's units in rows, facing `side`, and the lane's box around them. */
function arrangedLane(
  plan: CentredPlan,
  gaps: Gaps,
  lane: string,
  order: readonly string[],
  side: Side | "middle",
): Arranged {
  const { context } = plan;
  const rows: string[][] = [];
  for (let i = 0; i < order.length; i += ROW_MAX) rows.push(order.slice(i, i + ROW_MAX));
  const far = side === "top" ? "top" : "bottom";
  const { innerSides, around } = innerLines(context, rows, far);
  const room =
    around.length === 0
      ? 0
      : 2 * CLEARANCE + around.reduce((sum, edge) => sum + channelHeight(context, edge.id), 0);
  const top = GROUP_LABEL_ROOM + (far === "top" ? room : 0);
  const bottom = GROUP_INSET + (far === "top" ? 0 : room);
  const widths = rows.map(
    (row) =>
      row.reduce((sum, id) => sum + sizeOf(plan, id).width, 0) + gaps.spacing * (row.length - 1),
  );
  const heights = rows.map((row) => Math.max(...row.map((id) => sizeOf(plan, id).height)));
  const group = context.groups.get(lane) as ViewGroup;
  const label = laneMinWidth(group, context.badgesOf.get(lane) ?? [], context.labelText);
  // Lines come in from above: the units start after the lane's label row, not under it.
  const start = side === "top" ? GROUP_INSET : Math.max(GROUP_INSET, label);
  const width = Math.max(Math.max(...widths) + start + GROUP_INSET, label);
  const units = new Map<string, ViewPoint>();
  let y = top;
  for (const [r, row] of rows.entries()) {
    let x = start + (width - start - GROUP_INSET - (widths[r] as number)) / 2;
    const height = heights[r] as number;
    for (const id of row) {
      const size = sizeOf(plan, id);
      const dy = side === "top" ? height - size.height : 0;
      units.set(id, { x: Math.round(x), y: Math.round(y + dy) });
      x += size.width + gaps.spacing;
    }
    y += height + gaps.spacing;
  }
  const height = Math.round(y - gaps.spacing + bottom);
  const extent =
    far === "top"
      ? { from: GROUP_LABEL_ROOM, to: top }
      : { from: Math.round(y - gaps.spacing), to: height };
  return {
    width: Math.round(width),
    height,
    units,
    ...(room === 0 ? {} : { band: { ...extent, far } }),
    innerSides,
  };
}

/**
 * The lines between two units of a lane's `rows`: one between two units side by side without a
 * label runs straight between them; the others (`around`) along the lane's far side (away from
 * the focus), in a band of their own.
 */
function innerLines(
  { between, unitOfEnd, labelSizes }: CentredContext,
  rows: readonly (readonly string[])[],
  far: Side,
): { readonly innerSides: InnerSides; readonly around: readonly ViewEdge[] } {
  const placeOf = new Map(
    rows.flatMap((row, r) => row.map((unit, i) => [unit, [r, i] as const] as const)),
  );
  const innerSides = new Map<string, readonly [Side, Side]>();
  const around: ViewEdge[] = [];
  for (const edge of between) {
    const source = placeOf.get(unitOfEnd(edge.source));
    const target = placeOf.get(unitOfEnd(edge.target));
    if (source === undefined || target === undefined) continue;
    const [ra, ia] = source;
    const [rb, ib] = target;
    if (ra === rb && Math.abs(ia - ib) === 1 && !labelSizes.has(edge.id)) {
      innerSides.set(edge.id, ia < ib ? ["right", "left"] : ["left", "right"]);
    } else {
      innerSides.set(edge.id, [far, far]);
      around.push(edge);
    }
  }
  return { innerSides, around };
}

/** Every outer block arranged and placed on its side of the placed focus. */
function placeAround(plan: CentredPlan, gaps: Gaps, focus: PlacedFocus): Placement {
  const { lanes, focusBlock, outer } = plan.context;
  const arranged = new Map(outer.map((block) => [block, arrangedBlock(plan, gaps, focus, block)]));
  const { blockBoxes, top, bottom } = placedBlocks(plan, gaps, focus, arranged);
  const at = new Map(focus.at);
  const laneBoxes = new Map<string, ViewBox>();
  if (lanes.has(focusBlock)) laneBoxes.set(focusBlock, focus.box);
  const bands: Band[] = [];
  if (focus.band !== undefined) bands.push({ lane: focusBlock, ...focus.band });
  const innerSides = new Map(focus.innerSides);
  for (const [block, box] of blockBoxes) {
    const own = arranged.get(block) as Arranged;
    for (const [unit, p] of own.units) at.set(unit, { x: box.x + p.x, y: box.y + p.y });
    if (lanes.has(block)) laneBoxes.set(block, box);
    for (const [line, sides] of own.innerSides) innerSides.set(line, sides);
    if (own.band !== undefined)
      bands.push({
        lane: block,
        far: own.band.far,
        from: box.y + own.band.from,
        to: box.y + own.band.to,
      });
  }
  return { at, laneBoxes, focusBox: focus.box, blockBoxes, top, bottom, bands, innerSides };
}

/** An outer block arranged: a lane's units by where their lines meet the focus, then its order. */
function arrangedBlock(plan: CentredPlan, gaps: Gaps, focus: PlacedFocus, block: string): Arranged {
  if (!plan.context.lanes.has(block)) {
    const { width, height } = sizeOf(plan, block);
    return { width, height, units: new Map([[block, { x: 0, y: 0 }]]), innerSides: new Map() };
  }
  const side = plan.sides.sideOfBlock.get(block) as Side;
  const axis = side === "top" || side === "bottom" ? "x" : "y";
  const inLane = plan.laneOrder.get(block) as ReadonlyMap<string, number>;
  const order = [...inLane.keys()].sort((a, b) => {
    const pa = anchorOf(plan, focus, [a])?.[axis] ?? Number.POSITIVE_INFINITY;
    const pb = anchorOf(plan, focus, [b])?.[axis] ?? Number.POSITIVE_INFINITY;
    return pa - pb || (inLane.get(a) as number) - (inLane.get(b) as number);
  });
  return arrangedLane(plan, gaps, block, order, side);
}

/** Where the lines of `ids` meet the focus block, on average (for the order along a side). */
function anchorOf(
  plan: CentredPlan,
  focus: PlacedFocus,
  ids: readonly string[],
): ViewPoint | undefined {
  const { between } = plan.context;
  const set = new Set(ids);
  const points: ViewPoint[] = [];
  for (const edge of between) {
    const other = otherEnd(plan.context, edge, (unit) => set.has(unit));
    if (other === undefined || !focus.at.has(other)) continue;
    const box = unitBox(plan, focus.at, other);
    points.push({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }
  if (points.length === 0) return undefined;
  return {
    x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
    y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
  };
}

/**
 * The boxes of the outer blocks: the columns left and right of the focus, then the rows above and
 * below all of them, each ordered by where its lines meet the focus and centred on it.
 */
function placedBlocks(
  plan: CentredPlan,
  gaps: Gaps,
  focus: PlacedFocus,
  arranged: ReadonlyMap<string, Arranged>,
): Pick<Placement, "blockBoxes" | "top" | "bottom"> {
  const { box: focusBox, centre } = focus;
  const { unitsIn } = plan.context;
  const { blocks, preference } = plan.sides;
  const sizeOfBlock = (block: string) => arranged.get(block) as Arranged;
  const blockBoxes = new Map<string, ViewBox>();
  const place = (id: string, x: number, y: number) => {
    const { width, height } = sizeOfBlock(id);
    blockBoxes.set(id, { x: Math.round(x), y: Math.round(y), width, height });
  };
  const ordered = (list: readonly string[], axis: "x" | "y") =>
    [...list].sort(
      (a, b) =>
        (anchorOf(plan, focus, unitsIn(a))?.[axis] ?? centre[axis]) -
          (anchorOf(plan, focus, unitsIn(b))?.[axis] ?? centre[axis]) ||
        preference(b) - preference(a) ||
        compareStrings(a, b),
    );
  const column = (list: readonly string[], x: (id: string) => number) => {
    const height =
      list.reduce((sum, id) => sum + sizeOfBlock(id).height, 0) + SPACING * (list.length - 1);
    let y = centre.y - height / 2;
    for (const id of ordered(list, "y")) {
      place(id, x(id), y);
      y += sizeOfBlock(id).height + SPACING;
    }
  };
  const row = (list: readonly string[], y: (id: string) => number) => {
    const width =
      list.reduce((sum, id) => sum + sizeOfBlock(id).width, 0) + SPACING * (list.length - 1);
    let x = centre.x - width / 2;
    for (const id of ordered(list, "x")) {
      place(id, x, y(id));
      x += sizeOfBlock(id).width + SPACING;
    }
  };
  column(blocks.left, (id) => focusBox.x - gaps.left - sizeOfBlock(id).width);
  column(blocks.right, () => focusBox.x + focusBox.width + gaps.right);
  const besides = [focusBox, ...blockBoxes.values()];
  const top = Math.min(...besides.map((b) => b.y));
  const bottom = Math.max(...besides.map((b) => b.y + b.height));
  row(blocks.top, (id) => top - gaps.top - sizeOfBlock(id).height);
  row(blocks.bottom, () => bottom + gaps.bottom);
  return { blockBoxes, top, bottom };
}
