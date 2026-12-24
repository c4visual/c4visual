/**
 * Which neighbour of the focus goes on which side of it (`centred.ts`, "Balanced sides"), and how
 * wide the gaps between them have to be for the lines that cross them.
 */

import { compareStrings } from "../../compare";
import type { ViewEdge } from "../../types";
import type { Side } from "../grid-route";
import {
  type CentredContext,
  CLEARANCE,
  LABEL_CLEARANCE,
  LANE,
  otherEnd,
  ROW_MAX,
  SPACING,
} from "./context";

/** The least gap between the focus and a row or column of neighbours. */
const GAP = 64;
/** The least gap between the focus card and a column of its lane mates. */
const MATE_GAP = 56;

export const SIDES = ["top", "bottom", "left", "right"] as const satisfies readonly Side[];

/** The sides of the focus its neighbours take. */
export interface BalancedSides {
  /** The outer blocks on each side, the strongest preference first. */
  readonly blocks: Readonly<Record<Side, readonly string[]>>;
  /** The side of every outer block. */
  readonly sideOfBlock: ReadonlyMap<string, Side>;
  /** The focus card's lane mates left and right of it, from top to bottom. */
  readonly leftMates: readonly string[];
  readonly rightMates: readonly string[];
  /** The side of every mate. */
  readonly mateSide: ReadonlyMap<string, Side>;
  /** A neighbour's preference: 1 where all its lines run into the focus, -1 where all come from it. */
  readonly preference: (id: string) => number;
}

export type Gaps = Readonly<Record<Side | "mateLeft" | "mateRight" | "spacing", number>>;

/** How much a neighbour's lines run into the focus and come from it. */
interface Pull {
  readonly into: number;
  readonly from: number;
}

export function balancedSides(context: CentredContext): BalancedSides {
  const pulls = pullsOf(context);
  const preference = (id: string) => {
    const { into, from } = pulls.get(id) ?? NO_PULL;
    return into + from === 0 ? 0 : (into - from) / (into + from);
  };
  const [upper, lower] = halves(context.outer, pulls, preference);
  const blocks = sidesOfHalves(upper, lower, context);
  const sideOfBlock = new Map(SIDES.flatMap((side) => blocks[side].map((id) => [id, side])));
  const [left, right] = halves(context.mates, pulls, preference);
  const leftMates = byTendency(left, context, sideOfBlock);
  const rightMates = byTendency(right, context, sideOfBlock);
  return {
    blocks,
    sideOfBlock,
    leftMates,
    rightMates,
    mateSide: new Map<string, Side>([
      ...leftMates.map((id) => [id, "left"] as const),
      ...rightMates.map((id) => [id, "right"] as const),
    ]),
    preference,
  };
}

const NO_PULL: Pull = { into: 0, from: 0 };

/** How each neighbour (a mate, or an outer block) pulls on the focus. */
function pullsOf(context: CentredContext): ReadonlyMap<string, Pull> {
  const { between, unitOfEnd, blockOf, mates, outer, focusUnit, inFocus } = context;
  const pullOf = (of: (unit: string) => boolean, towards: (unit: string) => boolean): Pull => {
    let into = 0;
    let from = 0;
    for (const edge of between) {
      const source = unitOfEnd(edge.source);
      const target = unitOfEnd(edge.target);
      if (of(source) && towards(target)) into += weightOf(edge);
      else if (of(target) && towards(source)) from += weightOf(edge);
    }
    return { into, from };
  };
  const pulls = new Map<string, Pull>();
  for (const mate of mates)
    pulls.set(
      mate,
      pullOf(
        (unit) => unit === mate,
        (unit) => unit === focusUnit,
      ),
    );
  for (const block of outer)
    pulls.set(
      block,
      pullOf(
        (unit) => blockOf(unit) === block,
        (unit) => inFocus.has(unit),
      ),
    );
  return pulls;
}

/** A bundle counts its edges. */
function weightOf(edge: ViewEdge): number {
  return edge.bundle?.count ?? 1;
}

/** Sorted by preference (most into the focus first), then weight and id; split in halves. */
function halves(
  ids: readonly string[],
  pulls: ReadonlyMap<string, Pull>,
  preference: (id: string) => number,
): [string[], string[]] {
  const weight = (id: string) => {
    const { into, from } = pulls.get(id) ?? NO_PULL;
    return into + from;
  };
  const sorted = [...ids].sort(
    (a, b) => preference(b) - preference(a) || weight(b) - weight(a) || compareStrings(a, b),
  );
  const leaning = sorted.filter((id) => preference(id) > 0).length;
  const k = Math.min(
    Math.ceil(sorted.length / 2),
    Math.max(Math.floor(sorted.length / 2), leaning),
  );
  return [sorted.slice(0, k), sorted.slice(k)];
}

/**
 * The upper half above the focus, the lower half below it; the last of each beside it (the upper
 * half's left, the lower half's right): a third around a lone focused card, and what a row has no
 * room for.
 */
function sidesOfHalves(
  upper: readonly string[],
  lower: readonly string[],
  { focusUnit, focusBlock }: CentredContext,
): Record<Side, readonly string[]> {
  const aside = (half: readonly string[]) =>
    Math.max(
      focusUnit === focusBlock && half.length >= 3 ? Math.floor(half.length / 3) : 0,
      half.length - ROW_MAX,
    );
  const up = upper.length - aside(upper);
  const down = lower.length - aside(lower);
  return {
    top: upper.slice(0, up),
    left: upper.slice(up),
    bottom: lower.slice(0, down),
    right: lower.slice(down),
  };
}

/** A column of mates, ordered by whether their other lines go up (first) or down. */
function byTendency(
  mates: readonly string[],
  context: CentredContext,
  sideOfBlock: ReadonlyMap<string, Side>,
): string[] {
  const { between, blockOf } = context;
  const tendency = (id: string) => {
    let sum = 0;
    let count = 0;
    for (const edge of between) {
      const other = otherEnd(context, edge, (unit) => unit === id);
      const side = other === undefined ? undefined : sideOfBlock.get(blockOf(other));
      if (side === undefined) continue;
      sum += side === "top" ? -1 : side === "bottom" ? 1 : 0;
      count++;
    }
    return count === 0 ? 0 : sum / count;
  };
  return [...mates].sort((a, b) => tendency(a) - tendency(b) || compareStrings(a, b));
}

/** The gaps of the first attempt: each as wide as the lines that cross it and their labels need. */
export function baseGaps(context: CentredContext, sides: BalancedSides): Gaps {
  const { between, unitOfEnd, unitsIn, labelSizes } = context;
  const gapFor = (least: number, ids: readonly string[], across: "width" | "height") => {
    const set = new Set(ids);
    const lines = between.filter(
      (edge) => set.has(unitOfEnd(edge.source)) !== set.has(unitOfEnd(edge.target)),
    );
    const label = Math.max(0, ...lines.map((edge) => labelSizes.get(edge.id)?.[across] ?? 0));
    const labelRoom = label > 0 ? label + 2 * LABEL_CLEARANCE : 0;
    return Math.max(least, 2 * CLEARANCE + LANE * (lines.length + 1) + labelRoom);
  };
  const { top, bottom, left, right } = sides.blocks;
  return {
    top: gapFor(GAP, top.flatMap(unitsIn), "height"),
    bottom: gapFor(GAP, bottom.flatMap(unitsIn), "height"),
    left: gapFor(GAP, left.flatMap(unitsIn), "width"),
    right: gapFor(GAP, right.flatMap(unitsIn), "width"),
    mateLeft: gapFor(MATE_GAP, sides.leftMates, "width"),
    mateRight: gapFor(MATE_GAP, sides.rightMates, "width"),
    spacing: SPACING,
  };
}

/** Every gap `more` wider. */
export function widened(gaps: Gaps, more: number): Gaps {
  return {
    top: gaps.top + more,
    bottom: gaps.bottom + more,
    left: gaps.left + more,
    right: gaps.right + more,
    mateLeft: gaps.mateLeft + more,
    mateRight: gaps.mateRight + more,
    spacing: gaps.spacing + more,
  };
}
