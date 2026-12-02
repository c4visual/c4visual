import { type TileText, tileText } from "../capabilities/tile-text";
import { compareStrings } from "../compare";
import type { ViewBadge, ViewBox, ViewGraph, ViewHeatmapBucket, ViewNode } from "../types";
import {
  CAPABILITY_INSET,
  capabilityMinWidth,
  type LabelText,
  type TileBucket,
  tileHeight,
  tileMinWidth,
} from "./sizes";

/**
 * The capability map in value-chain columns: the
 * top-level capabilities (domains) in the declared order (`ViewHeatmap.order`: the capability
 * blocks' order, files in path order, then position) flow into columns in that order, a short
 * domain below another, each starting right below the one above it (no rows, so no gaps), the
 * column heights balanced. The column count is the one whose drawing fits the canvas it is drawn
 * in (width and height) at the largest zoom, so the map uses both: a wide, short canvas may get
 * every domain in one row, a narrower or taller one fewer columns. Every column is equally wide
 * and fills its share of the width at that zoom; every card fills its column, a nested
 * capability's cards its content. A pure arithmetic layout: no ELK, the same graph and canvas give
 * the same boxes (core invariant 2).
 */

/** The map's padding on every side, as the other views' (`ELK_LAYOUT_OPTIONS`). */
export const CAPABILITY_MAP_PADDING = 24;
/** Between two columns, and between two domains in one column. */
export const CAPABILITY_COLUMN_GAP = 32;
/** Between two cards in a capability. */
export const CAPABILITY_TILE_GAP = 12;
/**
 * The smallest zoom a fitted map is readable at ("the text is readable at it"), as
 * diagram-ui's `READABLE_ZOOM`, which its tests hold equal. A map that fits its canvas whole at
 * no column count from this zoom on takes as many columns as fit the width at it instead, and is
 * panned down to.
 */
export const CAPABILITY_READABLE_ZOOM = 0.8;

/** The largest zoom a fitted map is drawn at (diagram-ui's `FIT_MAX_ZOOM`: the design's sizes). */
const CAPABILITY_MAX_ZOOM = 1;

/**
 * The canvas a map is laid out for when the caller names none (`LayoutViewOptions.width` and
 * `height`): the CLI, the VS Code preview and the editor's live preview, which draw it without a
 * screen of known size. The column count then follows the aspect of Full HD (one of the windows
 * the layout is checked at), and the columns keep their narrowest width.
 */
export const CAPABILITY_MAP_WIDTH = 1920;
export const CAPABILITY_MAP_HEIGHT = 1080;

export interface CapabilityMapOptions {
  /**
   * The canvas to fill, in px at zoom 1 (apps/web: the panel's width and the height the window
   * leaves it, each without the fit's padding): the column count whose drawing fits it at the
   * largest zoom (at most 1), the columns widened to fill the width at that zoom. With a width
   * and no height, as many columns as fit the width at `CAPABILITY_READABLE_ZOOM`. Without
   * either, the aspect of `CAPABILITY_MAP_WIDTH` × `CAPABILITY_MAP_HEIGHT`, the columns at their
   * narrowest.
   */
  readonly width?: number;
  readonly height?: number;
  readonly labelText?: LabelText;
}

/** A capability with what its width and height follow from. */
interface Item {
  readonly node: ViewNode;
  /** The narrowest it may be: a tile by its text, a compound by its heading. */
  readonly minWidth: number;
  /** Its children in the declared order. */
  readonly children: readonly Item[];
  readonly text: TileText | undefined;
}

/** The laid-out capability map (`layoutView` of a `capabilityHeatmap`). */
export function layoutCapabilityMap(
  graph: ViewGraph,
  options: CapabilityMapOptions = {},
): ViewGraph {
  const { labelText } = options;
  const ids = new Set(graph.nodes.map((node) => node.id));
  const rank = declaredRanks(graph);
  const byRank = (a: ViewNode, b: ViewNode) =>
    (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
    compareStrings(a.id, b.id);
  const children = new Map<string | undefined, ViewNode[]>();
  for (const node of graph.nodes) {
    const parent = node.parent !== undefined && ids.has(node.parent) ? node.parent : undefined;
    children.set(parent, [...(children.get(parent) ?? []), node]);
  }
  const buckets = tileBuckets(graph);
  const texts = tileTexts(graph);
  const badges = new Map<string, ViewBadge[]>();
  for (const badge of graph.badges)
    badges.set(badge.target, [...(badges.get(badge.target) ?? []), badge]);

  const item = (node: ViewNode, topLevel: boolean): Item => {
    const members = [...(children.get(node.id) ?? [])].sort(byRank);
    const text = texts.get(node.id);
    const minWidth =
      members.length === 0
        ? tileMinWidth(node.label, text, labelText)
        : capabilityMinWidth(
            node.label,
            topLevel,
            buckets.get(node.id),
            badges.get(node.id) ?? [],
            labelText,
          );
    return { node, minWidth, text, children: members.map((member) => item(member, false)) };
  };
  const domains = [...(children.get(undefined) ?? [])].sort(byRank).map((node) => item(node, true));

  const columnMin = Math.max(0, ...domains.map(neededWidth));
  const width = given(options.width);
  const height = given(options.height);
  /** As many columns as fit the width at the readable zoom, the rest panned down to. */
  const acrossOnly = (room: number) => {
    const count = capabilityColumnCount(
      domains.length,
      columnMin,
      Math.floor(room / CAPABILITY_READABLE_ZOOM) - 2 * CAPABILITY_MAP_PADDING,
    );
    return { count, zoom: Math.min(CAPABILITY_MAX_ZOOM, room / mapWidth(count, columnMin)) };
  };
  const plan = (): { readonly count: number; readonly zoom: number } => {
    if (domains.length === 0) return { count: 0, zoom: 1 };
    if (width !== undefined && height === undefined) return acrossOnly(width);
    /**
     * The domains' heights in columns at their narrowest, and the drawing's size with `count`: its
     * tallest column for every count from one table (`tallestColumns`), not one flow per count.
     */
    const narrowest = domains.map((domain) => heightOf(domain, columnMin));
    const { tallest } = tallestColumns(narrowest, CAPABILITY_COLUMN_GAP);
    const sizeAt = (count: number) => ({
      width: mapWidth(count, columnMin),
      height: 2 * CAPABILITY_MAP_PADDING + (tallest[Math.min(count, narrowest.length) - 1] ?? 0),
    });
    const best = capabilityColumnPlan(domains.length, sizeAt, {
      width: width ?? CAPABILITY_MAP_WIDTH,
      height: height ?? CAPABILITY_MAP_HEIGHT,
    });
    if (width !== undefined && best.zoom < CAPABILITY_READABLE_ZOOM) return acrossOnly(width);
    return { count: best.count, zoom: Math.min(CAPABILITY_MAX_ZOOM, best.zoom) };
  };
  const { count, zoom } = plan();
  // Given a canvas, the columns widen to fill its width at the zoom the map is fitted at.
  const columnWidth =
    width === undefined || count === 0
      ? columnMin
      : Math.max(
          columnMin,
          Math.floor(
            (Math.floor(width / zoom) -
              2 * CAPABILITY_MAP_PADDING -
              (count - 1) * CAPABILITY_COLUMN_GAP) /
              count,
          ),
        );
  const heights = domains.map((domain) => heightOf(domain, columnWidth));
  const columns = flowColumns(heights, count, CAPABILITY_COLUMN_GAP);

  const boxes = new Map<string, ViewBox>();
  const place = (current: Item, box: ViewBox) => {
    boxes.set(current.node.id, box);
    const inner = box.width - 2 * CAPABILITY_INSET.side;
    let y = box.y + CAPABILITY_INSET.top;
    for (const child of current.children) {
      const height = heightOf(child, inner);
      place(child, { x: box.x + CAPABILITY_INSET.side, y, width: inner, height });
      y += height + CAPABILITY_TILE_GAP;
    }
  };
  let bottom = 0;
  for (const [index, column] of columns.entries()) {
    const x = CAPABILITY_MAP_PADDING + index * (columnWidth + CAPABILITY_COLUMN_GAP);
    let y = CAPABILITY_MAP_PADDING;
    for (const position of column) {
      const domain = domains[position] as Item;
      const height = heights[position] as number;
      place(domain, { x, y, width: columnWidth, height });
      bottom = Math.max(bottom, y + height);
      y += height + CAPABILITY_COLUMN_GAP;
    }
  }
  const layout = {
    width:
      2 * CAPABILITY_MAP_PADDING +
      columns.length * (columnWidth + CAPABILITY_COLUMN_GAP) -
      (columns.length > 0 ? CAPABILITY_COLUMN_GAP : 0),
    height: columns.length > 0 ? bottom + CAPABILITY_MAP_PADDING : 2 * CAPABILITY_MAP_PADDING,
  };
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const box = boxes.get(node.id);
      return box === undefined ? node : { ...node, layout: box };
    }),
    layout,
  };
}

/** A size given by the caller: a positive, finite number, else none. */
function given(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : undefined;
}

/** The width of a map of `count` columns `columnWidth` px wide, its padding included. */
function mapWidth(count: number, columnWidth: number): number {
  return (
    2 * CAPABILITY_MAP_PADDING +
    count * columnWidth +
    Math.max(0, count - 1) * CAPABILITY_COLUMN_GAP
  );
}

/**
 * The column count (1 to `domains`) whose drawing (`sizeAt`) fits `canvas` at the largest zoom,
 * the one whose shape matches the canvas's best; a tie goes to more columns. The zoom is
 * not capped here.
 */
export function capabilityColumnPlan(
  domains: number,
  sizeAt: (count: number) => { readonly width: number; readonly height: number },
  canvas: { readonly width: number; readonly height: number },
): { readonly count: number; readonly zoom: number } {
  let best = { count: 0, zoom: 0 };
  for (let count = domains; count >= 1; count--) {
    const size = sizeAt(count);
    const zoom = Math.min(canvas.width / size.width, canvas.height / size.height);
    if (zoom > best.zoom) best = { count, zoom };
  }
  return best;
}

/**
 * How many columns of `columnWidth` px fit side by side in `room` px, `CAPABILITY_COLUMN_GAP`
 * apart: at least one, at most one per domain (`domains`); none without domains.
 */
export function capabilityColumnCount(domains: number, columnWidth: number, room: number): number {
  if (domains <= 0) return 0;
  const fit = Math.floor((room + CAPABILITY_COLUMN_GAP) / (columnWidth + CAPABILITY_COLUMN_GAP));
  return Math.min(domains, Math.max(1, fit));
}

/**
 * The domains (their `heights`, in the declared order) flowed into `count` columns, `gap` apart
 * in a column: each column takes the next domains in order, split where the tallest column is
 * lowest, the earlier columns taking as many as that allows. Every column gets at least one
 * domain. The positions of the domains per column, left to right.
 */
export function flowColumns(heights: readonly number[], count: number, gap: number): number[][] {
  const n = heights.length;
  if (n === 0 || count <= 0) return [];
  const columns = Math.min(count, n);
  const { best, span } = lowestTallest(heights, columns, gap);
  const tallest = (best[n] as number[])[columns] as number;
  const result: number[][] = [];
  let current: number[] = [];
  for (let i = 0; i < n; i++) {
    const after = current.length === 0 ? heights[i] : span(current[0] as number, i + 1);
    const later = columns - result.length - 1;
    if (current.length > 0 && ((after as number) > tallest || n - i <= later)) {
      result.push(current);
      current = [];
    }
    current.push(i);
  }
  result.push(current);
  return result;
}

/**
 * The lowest tallest column of the first i domains (`heights`) in j columns, `gap` apart in a
 * column, for every i and j up to `columns` (`best[i][j]`), a linear partition: O(columns · n²)
 * steps (`steps`, the inner loop's), so the table for every count at once costs what one count's
 * flow costs, n³/6.
 */
function lowestTallest(
  heights: readonly number[],
  columns: number,
  gap: number,
): {
  readonly best: number[][];
  readonly span: (from: number, to: number) => number;
  readonly steps: number;
} {
  const n = heights.length;
  const before = [0];
  for (const height of heights) before.push((before[before.length - 1] as number) + height);
  /** The height of the domains `from` up to `to` (excluded) in one column. */
  const span = (from: number, to: number) =>
    (before[to] as number) - (before[from] as number) + (to - from - 1) * gap;
  const best: number[][] = Array.from({ length: n + 1 }, () =>
    Array<number>(columns + 1).fill(Number.POSITIVE_INFINITY),
  );
  (best[0] as number[])[0] = 0;
  let steps = 0;
  for (let j = 1; j <= columns; j++) {
    for (let i = j; i <= n; i++) {
      let lowest = Number.POSITIVE_INFINITY;
      for (let k = j - 1; k < i; k++) {
        steps++;
        lowest = Math.min(lowest, Math.max((best[k] as number[])[j - 1] as number, span(k, i)));
      }
      (best[i] as number[])[j] = lowest;
    }
  }
  return { best, span, steps };
}

/**
 * The tallest column of the domains (`heights`) flowed into 1, 2, … up to one column per domain
 * (`flowColumns`): `tallest[count - 1]`, from one table, and the steps it took. The capability
 * map weighs every column count by it.
 */
export function tallestColumns(
  heights: readonly number[],
  gap: number,
): { readonly tallest: readonly number[]; readonly steps: number } {
  const n = heights.length;
  const { best, steps } = lowestTallest(heights, n, gap);
  const last = best[n] ?? [];
  return { tallest: Array.from({ length: n }, (_, i) => last[i + 1] as number), steps };
}

/** The narrowest `item` may be with all it contains: its own minimum, its children's and insets. */
function neededWidth(item: Item): number {
  if (item.children.length === 0) return item.minWidth;
  const inner = Math.max(...item.children.map(neededWidth));
  return Math.max(item.minWidth, inner + 2 * CAPABILITY_INSET.side);
}

/** The height of `item` drawn `width` px wide: a tile by its lines, a compound by its children. */
function heightOf(item: Item, width: number): number {
  if (item.children.length === 0) return tileHeight(item.node.label, item.text, width);
  const inner = width - 2 * CAPABILITY_INSET.side;
  const stacked = item.children.reduce((sum, child) => sum + heightOf(child, inner), 0);
  return (
    CAPABILITY_INSET.top +
    stacked +
    (item.children.length - 1) * CAPABILITY_TILE_GAP +
    CAPABILITY_INSET.bottom
  );
}

/**
 * The position of every capability in the declared order (`ViewHeatmap.order`); a graph without
 * it (a hand-built one) has none, and its capabilities stand in key order.
 */
function declaredRanks(graph: ViewGraph): Map<string, number> {
  return new Map((graph.heatmap?.order ?? []).map((key, index) => [key, index]));
}

/**
 * The bucket text of every capability's heading, as diagram-ui shows it on a nested capability
 * with children: the bucket's label from `graph.heatmap` (else the node's coverage), plus the
 * system count of a coverage overlap.
 */
function tileBuckets(graph: ViewGraph): Map<string, TileBucket> {
  const result = new Map<string, TileBucket>();
  const colorBy = graph.heatmap?.colorBy;
  for (const [node, bucket] of capabilityBuckets(graph)) {
    const systems = node.details.supportedBy?.length;
    result.set(
      node.id,
      colorBy === "coverage" && bucket.value === "overlap" && systems !== undefined
        ? { label: bucket.label, count: systems }
        : { label: bucket.label },
    );
  }
  return result;
}

/** The lines under the name of every capability tile (`tileText`), as diagram-ui draws them. */
function tileTexts(graph: ViewGraph): Map<string, TileText> {
  const result = new Map<string, TileText>();
  const colorBy = graph.heatmap?.colorBy ?? "coverage";
  for (const [node, bucket] of capabilityBuckets(graph)) {
    result.set(node.id, tileText(node, colorBy, bucket, graph.heatmap?.refs));
  }
  return result;
}

/**
 * Every capability node with its bucket: from `graph.heatmap`, else (no heatmap data) its
 * `details.coverage` as a coverage bucket.
 */
function capabilityBuckets(
  graph: ViewGraph,
): [ViewNode, Pick<ViewHeatmapBucket, "value" | "label">][] {
  const result = new Map<string, [ViewNode, Pick<ViewHeatmapBucket, "value" | "label">]>();
  const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
  for (const bucket of graph.heatmap?.buckets ?? []) {
    for (const capability of bucket.capabilities) {
      const node = nodes.get(capability);
      if (node) result.set(node.id, [node, bucket]);
    }
  }
  for (const node of graph.nodes) {
    const coverage = node.details.coverage;
    if (result.has(node.id) || coverage === undefined) continue;
    result.set(node.id, [
      node,
      { value: coverage, label: { key: `views.heatmap.coverage.${coverage}` } },
    ]);
  }
  return [...result.values()];
}
