/**
 * The drawing the lines of a centred view are laid in: every item with its box, what no line may
 * run through or end below, the lanes of the gaps, and the lines themselves with their ends.
 */

import { compareStrings } from "../../compare";
import type { ViewBox, ViewEdge, ViewPoint } from "../../types";
import { ancestors, type Segment, segmentsOf } from "../geometry";
import type { Side } from "../grid-route";
import { compoundHeaderBoxes, GROUP_LABEL_ROOM, laneLabelBox } from "../sizes";
import { type CentredContext, CLEARANCE, LANE } from "./context";
import { type CentredPlan, type Placement, unitBox } from "./placement";
import { type BalancedSides, SIDES } from "./sides";
import type { Unit } from "./units";

/** A line between two units, with the items it is drawn between. */
export interface Line {
  readonly edge: ViewEdge;
  readonly from: string;
  readonly to: string;
  /** Both ends and the items around them. */
  readonly holders: ReadonlySet<string>;
}

/** Every item and every line inside a unit where the placement puts them. */
export interface PlacedItems {
  readonly boxes: ReadonlyMap<string, ViewBox>;
  /** The routes inside the units, by line. */
  readonly routes: ReadonlyMap<string, readonly ViewPoint[]>;
  /** The labels the units' own layouts placed, by line. */
  readonly labels: ReadonlyMap<string, ViewBox>;
}

export interface Scene {
  readonly plan: CentredPlan;
  readonly placement: Placement;
  readonly items: PlacedItems;
  /** Header text and lane label rows: no line runs through them. */
  readonly keepOut: readonly ViewBox[];
  /** A compound card's badge box, which reaches above its top edge: no line ends below it. */
  readonly badgeBoxes: ReadonlyMap<string, ViewBox>;
  /** The gaps between the focus and its neighbours, from the lower coordinate to the higher. */
  readonly gaps: SceneGaps;
  /** The lanes of the gaps around the focus (and around the focus card among its mates). */
  readonly lanes: { readonly xs: readonly number[]; readonly ys: readonly number[] };
  /** The lines between units, sorted by id. */
  readonly lines: readonly Line[];
  /** The same lines in the order they are laid: the focus's first, then the shortest. */
  readonly order: readonly Line[];
  /** The segments of the routes inside the units. */
  readonly innerSegments: readonly Segment[];
}

type SceneGaps = Readonly<Partial<Record<Side, { readonly lo: number; readonly hi: number }>>>;

export function sceneOf(plan: CentredPlan, placement: Placement): Scene {
  const items = placedItems(plan, placement);
  const gaps = gapsAround(plan.sides, placement);
  const lines = linesBetween(plan.context, items.boxes);
  return {
    plan,
    placement,
    items,
    ...headings(plan.context, items.boxes),
    gaps,
    lanes: gapLanes(plan, placement, gaps),
    lines,
    order: layingOrder(plan.context, lines, items.boxes),
    innerSegments: [...items.routes.values()].flatMap((route) => segmentsOf(route)),
  };
}

/** Every item of a unit, with its routes and labels, moved with it; the lanes around them. */
function placedItems(plan: CentredPlan, placement: Placement): PlacedItems {
  const boxes = new Map<string, ViewBox>();
  const routes = new Map<string, ViewPoint[]>();
  const labels = new Map<string, ViewBox>();
  for (const [id, origin] of placement.at) {
    const unit = plan.units.get(id) as Unit;
    const dx = origin.x - unit.box.x;
    const dy = origin.y - unit.box.y;
    for (const item of [...unit.graph.nodes, ...unit.graph.groups])
      if (item.layout !== undefined) boxes.set(item.id, moved(item.layout, dx, dy));
    for (const { id: line, layout } of unit.graph.edges) {
      if (layout === undefined) continue;
      routes.set(
        line,
        layout.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
      );
      if (layout.label !== undefined) labels.set(line, moved(layout.label, dx, dy));
    }
  }
  for (const [lane, box] of placement.laneBoxes) boxes.set(lane, box);
  return { boxes, routes, labels };
}

export function moved(box: ViewBox, dx: number, dy: number): ViewBox {
  return { ...box, x: box.x + dx, y: box.y + dy };
}

/** Card header text and lane label rows, as the layered layout keeps them, and the badge boxes. */
function headings(
  { graph, parents, badgesOf, labelText }: CentredContext,
  boxes: ReadonlyMap<string, ViewBox>,
): Pick<Scene, "keepOut" | "badgeBoxes"> {
  const withMembers = new Set(parents.values());
  const keepOut: ViewBox[] = [];
  const badgeBoxes = new Map<string, ViewBox>();
  for (const node of graph.nodes) {
    const box = boxes.get(node.id);
    if (box === undefined || !withMembers.has(node.id) || node.kind === "capability") continue;
    const header = compoundHeaderBoxes(node, badgesOf.get(node.id) ?? [], box, labelText);
    keepOut.push(...header);
    const badges = header[1];
    if (badges !== undefined) badgeBoxes.set(node.id, badges);
  }
  for (const group of graph.groups) {
    const box = boxes.get(group.id);
    if (box === undefined) continue;
    const badges = group.collapsed === undefined ? (badgesOf.get(group.id) ?? []) : [];
    keepOut.push(laneLabelBox(group, badges, box, labelText));
  }
  return { keepOut, badgeBoxes };
}

/** The gap on every side of the focus that has blocks. */
function gapsAround({ blocks }: BalancedSides, placement: Placement): SceneGaps {
  const { focusBox, blockBoxes, top, bottom } = placement;
  const edges = (side: Side, edge: (box: ViewBox) => number) =>
    blocks[side].map((id) => edge(blockBoxes.get(id) as ViewBox));
  return {
    ...(blocks.top.length > 0 && {
      top: { lo: Math.max(...edges("top", (b) => b.y + b.height)), hi: top },
    }),
    ...(blocks.bottom.length > 0 && {
      bottom: { lo: bottom, hi: Math.min(...edges("bottom", (b) => b.y)) },
    }),
    ...(blocks.left.length > 0 && {
      left: { lo: Math.max(...edges("left", (b) => b.x + b.width)), hi: focusBox.x },
    }),
    ...(blocks.right.length > 0 && {
      right: { lo: focusBox.x + focusBox.width, hi: Math.min(...edges("right", (b) => b.x)) },
    }),
  };
}

/** The lanes `LANE` apart in every gap and band, and around the focus card among its mates. */
function gapLanes(plan: CentredPlan, placement: Placement, gaps: SceneGaps): Scene["lanes"] {
  const { focusUnit, focusBlock } = plan.context;
  const { leftMates, rightMates } = plan.sides;
  const { focusBox, bands, at } = placement;
  const xs: number[] = [];
  const ys: number[] = [];
  const fill = (into: number[], from: number, to: number) => {
    for (let v = from + CLEARANCE; v <= to - CLEARANCE; v += LANE) into.push(Math.round(v));
  };
  for (const side of SIDES) {
    const gap = gaps[side];
    if (gap !== undefined) fill(side === "top" || side === "bottom" ? ys : xs, gap.lo, gap.hi);
  }
  for (const band of bands) fill(ys, band.from, band.to);
  if (focusUnit !== undefined) {
    const card = unitBox(plan, at, focusUnit);
    const mateBoxes = (ids: readonly string[]) => ids.map((id) => unitBox(plan, at, id));
    if (leftMates.length > 0)
      fill(xs, Math.max(...mateBoxes(leftMates).map((b) => b.x + b.width)), card.x);
    if (rightMates.length > 0)
      fill(xs, card.x + card.width, Math.min(...mateBoxes(rightMates).map((b) => b.x)));
    if (focusBlock !== focusUnit) {
      fill(ys, focusBox.y + GROUP_LABEL_ROOM, card.y);
      fill(ys, card.y + card.height, focusBox.y + focusBox.height);
    }
  }
  return { xs, ys };
}

function linesBetween(
  { between, ends, parents }: CentredContext,
  boxes: ReadonlyMap<string, ViewBox>,
): Line[] {
  return between.flatMap((edge) => {
    const { source: from, target: to } = ends(edge);
    if (!boxes.has(from) || !boxes.has(to)) return [];
    const holders = new Set([from, ...ancestors(from, parents), to, ...ancestors(to, parents)]);
    return [{ edge, from, to, holders }];
  });
}

/** Whether an item belongs to the focus: the focused card's unit, or the focused lane. */
export function isFocusEnd({ focusUnit, inFocus, unitOfEnd }: CentredContext, id: string): boolean {
  return focusUnit === undefined ? inFocus.has(unitOfEnd(id)) : unitOfEnd(id) === focusUnit;
}

/** The focus's lines first (nearest first), then the others (nearest first), then by id. */
function layingOrder(
  context: CentredContext,
  lines: readonly Line[],
  boxes: ReadonlyMap<string, ViewBox>,
): Line[] {
  const rank = (line: Line) =>
    isFocusEnd(context, line.from) || isFocusEnd(context, line.to) ? 0 : 1;
  const distance = (line: Line): number => {
    const a = boxes.get(line.from) as ViewBox;
    const b = boxes.get(line.to) as ViewBox;
    return (
      Math.abs(a.x + a.width / 2 - b.x - b.width / 2) +
      Math.abs(a.y + a.height / 2 - b.y - b.height / 2)
    );
  };
  return [...lines].sort(
    (a, b) =>
      rank(a) - rank(b) || distance(a) - distance(b) || compareStrings(a.edge.id, b.edge.id),
  );
}

/** The cards and collapsed groups that hold neither end of a line: it never runs through them. */
export function cardsBeside({ plan, items }: Scene, line: Line): ViewBox[] {
  const { nodes, groups } = plan.context.graph;
  return boxesOf(
    [
      ...nodes.map((node) => node.id),
      ...groups.filter((group) => group.collapsed !== undefined).map((group) => group.id),
    ].filter((id) => !line.holders.has(id)),
    items.boxes,
  );
}

/** The groups drawn open that hold neither end of a line: it never runs through them either. */
export function wallsBeside({ plan, items }: Scene, line: Line): ViewBox[] {
  return boxesOf(
    openGroups(plan.context).filter((id) => !line.holders.has(id)),
    items.boxes,
  );
}

/** The ids of the groups drawn open. */
export function openGroups({ graph }: CentredContext): string[] {
  return graph.groups.filter((group) => group.collapsed === undefined).map((group) => group.id);
}

/** The boxes of those `ids` that have one. */
export function boxesOf(ids: readonly string[], boxes: ReadonlyMap<string, ViewBox>): ViewBox[] {
  return ids.map((id) => boxes.get(id)).filter((box): box is ViewBox => box !== undefined);
}
