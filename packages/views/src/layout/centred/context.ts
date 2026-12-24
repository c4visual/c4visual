/**
 * What a centred view is made of (`centred.ts`), before anything has a place: its lanes, blocks
 * and units, what is focused, and the lines between units. Read once from the graph and the same
 * for every attempt.
 */

import { drawnEnds } from "../../bundle-edges";
import { compareStrings } from "../../compare";
import type { ViewBadge, ViewEdge, ViewGraph, ViewGroup } from "../../types";
import { ancestors, type Parents } from "../geometry";
import { edgeLabelSize, hasEdgeLabel, type LabelText } from "../sizes";

/** Between blocks on one side, between units in a lane, between mates in a column. */
export const SPACING = 40;
/** A row holds at most this many blocks, a lane at most this many units side by side. */
export const ROW_MAX = 6;
/** A line keeps this far from the boxes it passes (`gridRoute`'s clearance). */
export const CLEARANCE = 16;
/** The lanes of a gap next to the focus lie this far apart. */
export const LANE = 12;
/** A label keeps this far from every card, lane border and other label. */
export const LABEL_CLEARANCE = 6;
/** A focus card with more lines than this stays layered (they would crowd into one bundle). */
const MAX_FOCUS_LINES = 30;
/** A view of more units than this stays layered (`LARGE_VIEW_ITEMS`'s counterpart). */
const MAX_UNITS = 64;

/** The view's structure around its focus. */
export interface CentredContext {
  readonly graph: ViewGraph;
  readonly labelText: LabelText | undefined;
  readonly groups: ReadonlyMap<string, ViewGroup>;
  readonly parents: Parents;
  /** The groups drawn open, with cards: blocks of their units. */
  readonly lanes: ReadonlySet<string>;
  /** Every unit, sorted by id. */
  readonly unitIds: readonly string[];
  /** The unit every card and collapsed group belongs to. */
  readonly memberUnit: ReadonlyMap<string, string>;
  /** The focused card or group. */
  readonly focusId: string;
  readonly focusBlock: string;
  /** The focused card's unit; undefined where a lane is focused. */
  readonly focusUnit: string | undefined;
  /** The other units of the focused card's lane, sorted by id. */
  readonly mates: readonly string[];
  /** Every block but the focus's, sorted by id. */
  readonly outer: readonly string[];
  /** The units of the focus block, and the block itself where it is a lane. */
  readonly inFocus: ReadonlySet<string>;
  /** The lines between two units, sorted by id. */
  readonly between: readonly ViewEdge[];
  readonly badgesOf: ReadonlyMap<string, readonly ViewBadge[]>;
  /** The label size of every edge that has a label row. */
  readonly labelSizes: ReadonlyMap<string, { readonly width: number; readonly height: number }>;
  /** The unit a line's end belongs to (a lane drawn as an end stands for itself). */
  readonly unitOfEnd: (id: string) => string;
  /** The block of a unit: its lane, else the unit itself. */
  readonly blockOf: (unit: string) => string;
  readonly unitsIn: (block: string) => string[];
  /** The items a line is drawn between (`drawnEnds`). */
  readonly ends: ReturnType<typeof drawnEnds>;
}

/**
 * The structure of `graph` around its focus, or undefined where the view stays layered: no focus,
 * nothing around it, more than `MAX_UNITS` units or a focus card with more than `MAX_FOCUS_LINES`
 * lines.
 */
export function centredContext(
  graph: ViewGraph,
  labelText: LabelText | undefined,
): CentredContext | undefined {
  const focus =
    graph.nodes.find((node) => node.emphasis === "focus") ??
    graph.groups.find((group) => group.emphasis === "focus");
  if (focus === undefined) return undefined;
  const parents = new Map<string, string>();
  for (const node of graph.nodes) if (node.parent !== undefined) parents.set(node.id, node.parent);
  const lanes = new Set(
    graph.groups
      .filter(
        (group) =>
          group.collapsed === undefined && graph.nodes.some((node) => node.parent === group.id),
      )
      .map((group) => group.id),
  );
  const unitOf = (id: string): string => {
    const chain = [id, ...ancestors(id, parents)];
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
  const unitsIn = (block: string) => unitIds.filter((unit) => blockOf(unit) === block);
  const focusUnit = lanes.has(focus.id) ? undefined : unitOf(focus.id);
  const focusBlock = focusUnit === undefined ? focus.id : blockOf(focusUnit);
  const mates =
    focusUnit !== undefined && focusBlock !== focusUnit
      ? unitsIn(focusBlock).filter((unit) => unit !== focusUnit)
      : [];
  const outer = blockIds.filter((block) => block !== focusBlock);
  if (outer.length === 0 && mates.length === 0) return undefined;
  // A large view stays layered: the ways around so many cards would take too long.
  if (unitIds.length > MAX_UNITS) return undefined;

  const unitOfEnd = (id: string) => memberUnit.get(id) ?? id;
  const between = graph.edges
    .filter((edge) => unitOfEnd(edge.source) !== unitOfEnd(edge.target))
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

  const badgesOf = new Map<string, ViewBadge[]>();
  for (const badge of graph.badges)
    badgesOf.set(badge.target, [...(badgesOf.get(badge.target) ?? []), badge]);
  return {
    graph,
    labelText,
    groups: new Map(graph.groups.map((group) => [group.id, group])),
    parents,
    lanes,
    unitIds,
    memberUnit,
    focusId: focus.id,
    focusBlock,
    focusUnit,
    mates,
    outer,
    inFocus: new Set([...unitsIn(focusBlock), ...(lanes.has(focusBlock) ? [focusBlock] : [])]),
    between,
    badgesOf,
    labelSizes: labelSizesOf(graph.edges, badgesOf, labelText),
    unitOfEnd,
    blockOf,
    unitsIn,
    ends: drawnEnds(graph),
  };
}

function labelSizesOf(
  edges: readonly ViewEdge[],
  badgesOf: ReadonlyMap<string, readonly ViewBadge[]>,
  labelText: LabelText | undefined,
): Map<string, { width: number; height: number }> {
  const sizes = new Map<string, { width: number; height: number }>();
  for (const edge of edges) {
    const badges = badgesOf.get(edge.id) ?? [];
    const steps = edge.details.steps ?? [];
    const content =
      edge.label === undefined || edge.labelOnDemand
        ? { steps, badges }
        : { label: edge.label, steps, badges };
    if (hasEdgeLabel(content)) sizes.set(edge.id, edgeLabelSize(content, labelText));
  }
  return sizes;
}

/** The unit at the other end of a line of which `own` holds one end; undefined where it holds none. */
export function otherEnd(
  { unitOfEnd }: CentredContext,
  edge: ViewEdge,
  own: (unit: string) => boolean,
): string | undefined {
  const source = unitOfEnd(edge.source);
  const target = unitOfEnd(edge.target);
  return own(source) ? target : own(target) ? source : undefined;
}

/** The height a line's channel takes in a band: a lane, or its label with clearance around. */
export function channelHeight({ labelSizes }: CentredContext, line: string): number {
  const size = labelSizes.get(line);
  return size === undefined ? LANE : Math.max(LANE, size.height + 2 * LABEL_CLEARANCE + 4);
}
