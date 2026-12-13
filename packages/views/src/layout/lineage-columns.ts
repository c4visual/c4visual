import { compareStrings } from "../compare";
import { lineageGroupId } from "../lineage/derive-lineage";
import {
  LINEAGE_STAGES,
  type ViewBadge,
  type ViewBox,
  type ViewEdge,
  type ViewGraph,
  type ViewNode,
  type ViewPoint,
} from "../types";
import { simplified } from "./geometry";
import {
  CARD_MAX_WIDTH,
  edgeLabelSize,
  GROUP_LABEL_ROOM,
  type LabelText,
  laneMinWidth,
  nodeSize,
  type Size,
} from "./sizes";

/**
 * The lineage diagram's layout: four lanes left
 * to right, Quelltabellen → DWH-Tabellen → Kennzahlen → Berichte, each as tall as the tallest, the
 * cards of a lane equally wide and in the derived order (`ViewLineage.order`). A pure arithmetic
 * layout, as the capability map's columns: the lanes are fixed, so no ELK layering
 * is needed, and the same graph gives the same boxes (core invariant 2).
 *
 * - **Vertical places:** the DWH tables stand one below the other from the top, and so do the
 *   KPIs of a report; the source tables stand beside what they load; the focus KPI at the middle
 *   of its tables; the report at the middle of its KPIs (a KPI's reports at the middle of it). A
 *   card never moves above the one before it in its lane.
 * - **Lines:** orthogonal, out of a card's right side into the next lane's left side. Lines into
 *   one card join, and so do lines out of one card: a load's label sits on the line into its DWH
 *   table (one label for the loads into a table that read the same), a KPI's columns on the line
 *   out of its table (the table's columns joined, one label per table), each in a label column in
 *   the middle of the gap between two lanes; where a line must change height it does so in a
 *   channel of its source (left of the labels) or its target (right of them), one per card. A load
 *   between two DWH tables runs on the left of the lane's cards, without a label. Direct
 *   source-to-KPI lines use their own channels and cross below the cards.
 * - **Gaps** are as wide as their labels and channels need, at least `LINEAGE_MIN_GAP`.
 */

/** The drawing's padding on every side, as the other views'. */
export const LINEAGE_PADDING = 24;
/** A lane's padding beside and below its cards. */
export const LINEAGE_LANE_INSET = 16;
/** Between two cards of a lane: room for a finding badge on the lower one's top edge. */
export const LINEAGE_CARD_GAP = 24;
/** The narrowest gap between two lanes. */
export const LINEAGE_MIN_GAP = 64;
/**
 * The collapsed card of the untraced KPIs: its title on two lines (14px on 18px), then
 * the names on the meta line (12px on 16px), with the card's 8px padding.
 */
export const LINEAGE_COLLAPSED_HEIGHT = 68;
/** Between the gap's edge and its first channel, and between the parts of a gap. */
const GAP_MARGIN = 12;
/** Between two channels. */
const CHANNEL_STEP = 8;
/** Between two label rows of one card, and at least between two label rows of a gap. */
const LABEL_ROW_STEP = 36;
/** At least between the label boxes of two rows. */
const LABEL_ROW_GAP = 8;

export interface LineageLayoutOptions {
  readonly labelText?: LabelText;
}

/** A card's box while it is placed. */
interface Card {
  readonly node: ViewNode;
  readonly stage: number;
  width: number;
  readonly height: number;
  x: number;
  y: number;
}

/** The lines of one gap that share a label (or a card, without one). */
interface LineGroup {
  /** The card the group's label row follows: the load's target, else the line's source. */
  readonly anchor: string;
  readonly edges: ViewEdge[];
  readonly size: Size | undefined;
  /** The label row's y, set once the cards stand. */
  row: number;
}

/** The laid-out lineage diagram (`layoutView` of a `lineage` graph). */
export function layoutLineage(graph: ViewGraph, options: LineageLayoutOptions = {}): ViewGraph {
  const { labelText } = options;
  const badges = new Map<string, ViewBadge[]>();
  for (const badge of graph.badges)
    badges.set(badge.target, [...(badges.get(badge.target) ?? [])].concat(badge));
  const rank = new Map((graph.lineage?.order ?? []).map((id, index) => [id, index]));
  const byRank = (a: ViewNode, b: ViewNode) =>
    (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
    compareStrings(a.id, b.id);

  // Lanes and their cards, equally wide within a lane.
  const lanes = LINEAGE_STAGES.map((stage, index) => {
    const id = lineageGroupId(stage);
    const group = graph.groups.find((candidate) => candidate.id === id);
    const members = graph.nodes.filter((node) => node.parent === id).sort(byRank);
    const cards = members.map((node): Card => {
      const size = nodeSize(node, badges.get(node.id) ?? [], labelText);
      const collapsed = graph.lineage?.collapsed === node.id;
      return {
        node,
        stage: index,
        width: collapsed ? Math.min(size.width, CARD_MAX_WIDTH) : size.width,
        height: collapsed ? LINEAGE_COLLAPSED_HEIGHT : size.height,
        x: 0,
        y: 0,
      };
    });
    const labelWidth =
      group === undefined ? 0 : laneMinWidth(group, badges.get(id) ?? [], labelText);
    const inner = Math.max(
      ...cards.map((card) => card.width),
      labelWidth - 2 * LINEAGE_LANE_INSET,
      0,
    );
    for (const card of cards) card.width = inner;
    return { id, cards, inner };
  });
  const cards = new Map(lanes.flatMap((lane) => lane.cards.map((card) => [card.node.id, card])));

  // Vertical places.
  const top = LINEAGE_PADDING + GROUP_LABEL_ROOM;
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  for (const edge of graph.edges) {
    incoming.set(edge.target, [...(incoming.get(edge.target) ?? []), edge.source]);
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge.target]);
  }
  const centre = (id: string) => {
    const card = cards.get(id);
    return card === undefined ? undefined : card.y + card.height / 2;
  };
  /** The middle of the cards a card is joined to in the lane `stage` (none: no wish). */
  const middleOf = (ids: readonly string[] | undefined, stage: number): number | undefined => {
    const centres = (ids ?? [])
      .filter((id) => cards.get(id)?.stage === stage)
      .map(centre)
      .filter((value): value is number => value !== undefined);
    if (centres.length === 0) return undefined;
    return (Math.min(...centres) + Math.max(...centres)) / 2;
  };
  const [source, dwh, measure, report] = lanes;
  const focusIsReport = graph.nodes.some(
    (node) => node.id === graph.lineage?.focus && node.kind === "report",
  );
  if (source === undefined || dwh === undefined || measure === undefined || report === undefined)
    throw new Error("The lineage diagram has four lanes");
  place(dwh.cards, top, () => undefined);
  place(source.cards, top, (card) => middleOf(outgoing.get(card.node.id), 1));
  if (focusIsReport) place(measure.cards, top, () => undefined);
  else
    place(
      measure.cards,
      top,
      (card) => middleOf(incoming.get(card.node.id), 1) ?? middleOf(incoming.get(card.node.id), 0),
    );
  place(report.cards, top, (card) => middleOf(incoming.get(card.node.id), 2));
  // A card that wished to stand higher than the top (a report taller than its one KPI) moved
  // the drawing down instead of being held at the top, so the line between them stays straight.
  const highest = Math.min(top, ...[...cards.values()].map((card) => card.y));
  for (const card of cards.values()) card.y += top - highest;

  // The lines of each gap, grouped by their label.
  const gaps = [0, 1, 2].map((gap) => lineGroups(graph.edges, cards, gap, gap + 1, labelText));
  let bottom = Math.max(
    top,
    ...[...cards.values()].map((card) => card.y + card.height),
    ...gaps.flatMap((groups) => groups.map((group) => group.row + (group.size?.height ?? 0) / 2)),
  );

  const direct = lineGroups(graph.edges, cards, 0, 2, labelText);
  const targetIds = [
    ...new Set(direct.flatMap((group) => group.edges.map((edge) => edge.target))),
  ].sort(compareStrings);
  const targetChannels = new Map(targetIds.map((id, index) => [id, index]));
  const sourceReserve = direct.length === 0 ? 0 : GAP_MARGIN + direct.length * CHANNEL_STEP;
  const targetReserve = targetIds.length === 0 ? 0 : GAP_MARGIN + targetIds.length * CHANNEL_STEP;
  for (const group of direct) {
    const height = group.size?.height ?? 0;
    group.row = Math.ceil(bottom + GAP_MARGIN + height / 2);
    bottom = group.row + height / 2;
  }
  const directLabelWidth = Math.max(0, ...direct.map((group) => group.size?.width ?? 0));

  // Horizontal places: lanes and the gaps between them.
  const plans = gaps.map((groups) => gapPlan(groups, cards));
  let x = LINEAGE_PADDING;
  const laneBoxes: ViewBox[] = [];
  for (const [index, lane] of lanes.entries()) {
    const box = {
      x,
      y: LINEAGE_PADDING,
      width: lane.inner + 2 * LINEAGE_LANE_INSET,
      height: bottom + LINEAGE_LANE_INSET - LINEAGE_PADDING,
    };
    laneBoxes.push(box);
    for (const card of lane.cards) card.x = box.x + LINEAGE_LANE_INSET;
    const gapWidth = plans[index]?.width ?? 0;
    if (index === 0) x += sourceReserve + Math.max(gapWidth, directLabelWidth);
    else x += gapWidth + (index === 1 ? targetReserve : 0);
    x += box.width;
  }

  // Routes and label boxes.
  const routes = new Map<string, ViewPoint[]>();
  const labels = new Map<string, ViewBox>();
  for (const [gap, groups] of gaps.entries()) {
    const plan = plans[gap];
    const left = laneBoxes[gap];
    if (plan === undefined || left === undefined) continue;
    const start = left.x + left.width + (gap === 0 ? sourceReserve : 0);
    const sourceX = (id: string) =>
      start + GAP_MARGIN + (plan.sources.indexOf(id) + 0.5) * CHANNEL_STEP;
    const labelLeft =
      start + GAP_MARGIN + plan.sources.length * CHANNEL_STEP + GAP_MARGIN / 2 + plan.slack / 2;
    const targetX = (id: string) =>
      labelLeft + plan.labels + GAP_MARGIN / 2 + (plan.targets.indexOf(id) + 0.5) * CHANNEL_STEP;
    for (const group of groups) {
      // The group's last line carries the label box: drawn after the others, nothing runs over it.
      const owner = group.edges[group.edges.length - 1];
      if (group.size !== undefined && owner !== undefined)
        labels.set(owner.id, {
          x: Math.round(labelLeft + (plan.labels - group.size.width) / 2),
          y: Math.round(group.row - group.size.height / 2),
          width: group.size.width,
          height: group.size.height,
        });
      for (const edge of group.edges) {
        const s = cards.get(edge.source);
        const t = cards.get(edge.target);
        if (s === undefined || t === undefined) continue;
        const sy = mid(s);
        const ty = mid(t);
        const points: ViewPoint[] = [{ x: s.x + s.width, y: sy }];
        if (sy !== group.row)
          points.push({ x: sourceX(s.node.id), y: sy }, { x: sourceX(s.node.id), y: group.row });
        if (ty !== group.row)
          points.push({ x: targetX(t.node.id), y: group.row }, { x: targetX(t.node.id), y: ty });
        points.push({ x: t.x, y: ty });
        routes.set(edge.id, rounded(points));
      }
    }
  }
  const sourceBox = laneBoxes[0];
  const measureBox = laneBoxes[2];
  if (sourceBox !== undefined && measureBox !== undefined) {
    const left = sourceBox.x + sourceBox.width;
    const right = measureBox.x;
    const labelMid = (left + sourceReserve + right - targetReserve) / 2;
    for (const [index, group] of direct.entries()) {
      const owner = group.edges[group.edges.length - 1];
      if (group.size !== undefined && owner !== undefined)
        labels.set(owner.id, {
          x: Math.round(labelMid - group.size.width / 2),
          y: Math.round(group.row - group.size.height / 2),
          width: group.size.width,
          height: group.size.height,
        });
      const sx = left + GAP_MARGIN + (index + 0.5) * CHANNEL_STEP;
      for (const edge of group.edges) {
        const s = cards.get(edge.source);
        const t = cards.get(edge.target);
        const channel = targetChannels.get(edge.target);
        if (s === undefined || t === undefined || channel === undefined) continue;
        const tx = right - GAP_MARGIN - (channel + 0.5) * CHANNEL_STEP;
        routes.set(
          edge.id,
          rounded([
            { x: s.x + s.width, y: mid(s) },
            { x: sx, y: mid(s) },
            { x: sx, y: group.row },
            { x: tx, y: group.row },
            { x: tx, y: mid(t) },
            { x: t.x, y: mid(t) },
          ]),
        );
      }
    }
  }

  // A load between two DWH tables: on the left of the lane's cards.
  for (const edge of graph.edges) {
    if (routes.has(edge.id)) continue;
    const s = cards.get(edge.source);
    const t = cards.get(edge.target);
    if (s === undefined || t === undefined) continue;
    const sy = mid(s);
    const ty = mid(t);
    const side = Math.min(s.x, t.x) - LINEAGE_LANE_INSET / 2;
    routes.set(
      edge.id,
      rounded(
        s.stage === t.stage
          ? [
              { x: s.x, y: sy },
              { x: side, y: sy },
              { x: side, y: ty },
              { x: t.x, y: ty },
            ]
          : [
              { x: s.x + s.width, y: sy },
              { x: (s.x + s.width + t.x) / 2, y: sy },
              { x: (s.x + s.width + t.x) / 2, y: ty },
              { x: t.x, y: ty },
            ],
      ),
    );
  }

  const last = laneBoxes[laneBoxes.length - 1];
  const width = Math.ceil((last === undefined ? 0 : last.x + last.width) + LINEAGE_PADDING);
  const height = Math.ceil(bottom + LINEAGE_LANE_INSET + LINEAGE_PADDING);
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const card = cards.get(node.id);
      return card === undefined
        ? node
        : {
            ...node,
            layout: {
              x: Math.round(card.x),
              y: Math.round(card.y),
              width: Math.round(card.width),
              height: Math.round(card.height),
            },
          };
    }),
    groups: graph.groups.map((group) => {
      const index = lanes.findIndex((lane) => lane.id === group.id);
      const box = laneBoxes[index];
      return box === undefined
        ? group
        : {
            ...group,
            layout: {
              x: Math.round(box.x),
              y: Math.round(box.y),
              width: Math.round(box.width),
              height: Math.round(box.height),
            },
          };
    }),
    edges: graph.edges.map((edge) => {
      const points = routes.get(edge.id);
      if (points === undefined) return edge;
      const label = labels.get(edge.id);
      return { ...edge, layout: { points, ...(label === undefined ? {} : { label }) } };
    }),
    layout: { width, height },
  };
}

/**
 * Places a lane's cards from `top` down in their order: each at the height `wish` gives its
 * middle (cards one after the other with the same wish centred together as a block), never above
 * the one before it, `LINEAGE_CARD_GAP` apart. A first card that stands alone with its wish may
 * stand above `top` (a card taller than the one it is centred on, #448): the caller then moves
 * the drawing down, so their line stays straight. A block of several cards keeps the top.
 */
function place(cards: readonly Card[], top: number, wish: (card: Card) => number | undefined) {
  let cursor: number | undefined;
  for (let index = 0; index < cards.length; ) {
    const first = cards[index] as Card;
    const middle = wish(first);
    let end = index + 1;
    while (end < cards.length && middle !== undefined && wish(cards[end] as Card) === middle) end++;
    const block = cards.slice(index, end);
    const height =
      block.reduce((sum, card) => sum + card.height, 0) + LINEAGE_CARD_GAP * (block.length - 1);
    const wished = middle === undefined ? undefined : Math.round(middle - height / 2);
    // Only a card on its own may stand above the top: a block of several keeps the top.
    const floor = cursor ?? (block.length === 1 ? wished : undefined) ?? top;
    let y = wished === undefined ? floor : Math.max(floor, wished);
    for (const card of block) {
      card.y = y;
      y += card.height + LINEAGE_CARD_GAP;
    }
    cursor = y;
    index = end;
  }
}

/**
 * The lines between two lanes, grouped: loads by their DWH table and label (the
 * label on the line into the table), every other line by its source and label (on the line out
 * of it). A card with several groups gets as many label rows, `LABEL_ROW_STEP` apart around its
 * middle. The rows of the gap then keep apart from the top down, those of neighbouring cards too
 * (the cards stand only `LINEAGE_CARD_GAP` apart, whatever number of rows they need): each at
 * least `LABEL_ROW_STEP` below the one above it, and its label box clear of that one's. Sorted by
 * the anchor's height, then the label.
 */
function lineGroups(
  edges: readonly ViewEdge[],
  cards: ReadonlyMap<string, Card>,
  from: number,
  to: number,
  labelText: LabelText | undefined,
): LineGroup[] {
  const groups = new Map<string, LineGroup>();
  for (const edge of edges) {
    const s = cards.get(edge.source);
    const t = cards.get(edge.target);
    if (s === undefined || t === undefined || s.stage !== from || t.stage !== to) continue;
    const anchor = edge.kind === "loadedInto" ? edge.target : edge.source;
    const shown = edge.label !== undefined && edge.labelOnDemand !== true;
    const key = `${anchor}\n${shown ? JSON.stringify(edge.label) : ""}`;
    let group = groups.get(key);
    if (group === undefined) {
      group = {
        anchor,
        edges: [],
        size:
          shown && edge.label !== undefined
            ? edgeLabelSize({ label: edge.label, steps: [], badges: [] }, labelText)
            : undefined,
        row: 0,
      };
      groups.set(key, group);
    }
    group.edges.push(edge);
  }
  const byAnchor = new Map<string, LineGroup[]>();
  for (const [, group] of [...groups].sort(([a], [b]) => compareStrings(a, b)))
    byAnchor.set(group.anchor, [...(byAnchor.get(group.anchor) ?? []), group]);
  const placed: LineGroup[] = [];
  for (const [anchor, list] of byAnchor) {
    const card = cards.get(anchor);
    if (card === undefined) continue;
    const middle = mid(card);
    for (const [index, group] of list.entries()) {
      group.row = Math.round(middle + (index - (list.length - 1) / 2) * LABEL_ROW_STEP);
      placed.push(group);
    }
  }
  // From the top down (`placed` is in key order, so equal rows keep a stable order).
  const sorted = placed
    .map((group, index) => ({ group, index }))
    .sort((a, b) => a.group.row - b.group.row || a.index - b.index)
    .map(({ group }) => group);
  for (const [index, group] of sorted.entries()) {
    const above = sorted[index - 1];
    if (above === undefined) continue;
    const boxes = Math.ceil(((above.size?.height ?? 0) + (group.size?.height ?? 0)) / 2);
    group.row = Math.max(group.row, above.row + Math.max(LABEL_ROW_STEP, boxes + LABEL_ROW_GAP));
  }
  return [...groups.values()].sort((a, b) => a.row - b.row || compareStrings(a.anchor, b.anchor));
}

/** What a gap needs: the cards with a channel on either side, and its label column's width. */
interface GapPlan {
  /** Sources whose lines change height before the labels, top to bottom. */
  readonly sources: readonly string[];
  /** Targets whose lines change height after the labels, top to bottom. */
  readonly targets: readonly string[];
  /** The widest label. */
  readonly labels: number;
  readonly width: number;
  /** What the gap has beyond its needs: half of it before the labels. */
  readonly slack: number;
}

function gapPlan(groups: readonly LineGroup[], cards: ReadonlyMap<string, Card>): GapPlan {
  const sources = new Set<string>();
  const targets = new Set<string>();
  let labels = 0;
  for (const group of groups) {
    labels = Math.max(labels, group.size?.width ?? 0);
    for (const edge of group.edges) {
      const s = cards.get(edge.source);
      const t = cards.get(edge.target);
      if (s !== undefined && mid(s) !== group.row) sources.add(edge.source);
      if (t !== undefined && mid(t) !== group.row) targets.add(edge.target);
    }
  }
  const byHeight = (ids: Set<string>) =>
    [...ids].sort(
      (a, b) => (cards.get(a)?.y ?? 0) - (cards.get(b)?.y ?? 0) || compareStrings(a, b),
    );
  const needed = Math.ceil(3 * GAP_MARGIN + (sources.size + targets.size) * CHANNEL_STEP + labels);
  const width = Math.max(LINEAGE_MIN_GAP, needed);
  return {
    sources: byHeight(sources),
    targets: byHeight(targets),
    labels,
    width,
    slack: width - needed,
  };
}

/** The height of a card's middle, in whole pixels: where its lines start and end. */
function mid(card: Card): number {
  return Math.round(card.y + card.height / 2);
}

/** Whole pixels, the route kept orthogonal (equal coordinates stay equal), without spare points. */
function rounded(points: readonly ViewPoint[]): ViewPoint[] {
  return simplified(points.map((point) => ({ x: Math.round(point.x), y: Math.round(point.y) })));
}
