/**
 * Capability heatmap tiles: which bucket of `graph.heatmap` a tile is in, and how that bucket
 * looks. Every bucket of every `colorBy` (coverage, local share, the capability's property, the
 * supporting systems' property) maps to one tile look:
 * a border and a pattern plus the bucket's label as text, never colour alone. The looks are the
 * card styles the diagrams already use (docs/design/README.md): the plain card, the 1.5px
 * `card-overlap-border` of several systems (the colour of the `Capabilities` designs), the
 * hatched gap, the dashed local element and the `surface-subtle` card of context elements; the
 * graded steps of a property with a declared order use the `info` tints the gap's hatch
 * and border come from.
 */
import type {
  HeatmapColorBy,
  HeatmapGrade,
  TileLine,
  ViewGraph,
  ViewHeatmap,
  ViewHeatmapBucket,
  ViewLabel,
} from "@c4visual/views";
import { labelText, type Translate } from "./vocabulary";

/**
 * Tile looks: `plain` card · `strong` (1.5px `card-overlap-border`) · `gap` (hatched, dashed info
 * border: no system) · `localSome` (dashed local border) · `localAll` (the local element: dashed
 * local border on `local-bg`) · `unset` (`surface-subtle`: the property is not set) · `grade1` to
 * `grade3` (a value of a declared order, lowest to highest: `info-card`, `info-bg`, then
 * `info-card-border` as fill with a 1.5px `info-line` border).
 */
export const TILE_LOOKS = [
  "plain",
  "strong",
  "gap",
  "localSome",
  "localAll",
  "unset",
  "grade1",
  "grade2",
  "grade3",
] as const;
export type TileLook = (typeof TILE_LOOKS)[number];

/** A capability tile's bucket: what the heatmap colours by, the bucket's value, label and look. */
export interface HeatmapTile {
  readonly colorBy: HeatmapColorBy;
  /** The bucket's value; absent for the "mixed" and "not set" buckets of the property facets. */
  readonly value?: string;
  /** `systemProperty`: the supporting systems set different values (no `value`). */
  readonly mixed?: true;
  /** The value's step on the graded scale of a property with a declared order. */
  readonly grade?: HeatmapGrade;
  readonly label: ViewLabel;
  readonly look: TileLook;
}

const COVERAGE_LOOK: Readonly<Record<string, TileLook>> = {
  gap: "gap",
  single: "plain",
  overlap: "strong",
};

/** `unsupported` (no system) is the coverage gap, drawn the same way. */
const LOCAL_LOOK: Readonly<Record<string, TileLook>> = {
  none: "plain",
  some: "localSome",
  all: "localAll",
  unsupported: "gap",
};

const GRADE_LOOK: Readonly<Record<HeatmapGrade, TileLook>> = {
  1: "grade1",
  2: "grade2",
  3: "grade3",
};

/**
 * The look of a bucket. A property value with a `grade` (its property declares the order of its
 * values) gets the look of its step; every other set value and "mixed" is a plain card and its
 * label tells them apart; "not set" is `unset`.
 */
export function tileLook(
  colorBy: HeatmapColorBy,
  value: string | undefined,
  mixed?: boolean,
  grade?: HeatmapGrade,
): TileLook {
  if (colorBy === "property" || colorBy === "systemProperty") {
    if (grade !== undefined && Object.hasOwn(GRADE_LOOK, grade)) return GRADE_LOOK[grade];
    return value === undefined && mixed !== true ? "unset" : "plain";
  }
  const looks = colorBy === "local" ? LOCAL_LOOK : COVERAGE_LOOK;
  return (value !== undefined && Object.hasOwn(looks, value) ? looks[value] : undefined) ?? "plain";
}

/** The heatmap's buckets in legend order, with their looks. */
export function heatmapBuckets(heatmap: ViewHeatmap | undefined): readonly HeatmapTile[] {
  if (heatmap === undefined) return [];
  return heatmap.buckets.map((bucket) => tileOf(heatmap.colorBy, bucket));
}

/**
 * The bucket of every capability tile, by node id: from `graph.heatmap`, else (a graph without
 * heatmap data) from the node's `details.coverage` as a coverage bucket.
 */
export function heatmapTiles(
  graph: Pick<ViewGraph, "nodes" | "heatmap">,
): Map<string, HeatmapTile> {
  const tiles = new Map<string, HeatmapTile>();
  const { heatmap } = graph;
  if (heatmap !== undefined) {
    for (const bucket of heatmap.buckets) {
      const tile = tileOf(heatmap.colorBy, bucket);
      for (const capability of bucket.capabilities) tiles.set(capability, tile);
    }
  }
  for (const node of graph.nodes) {
    const coverage = node.details.coverage;
    if (tiles.has(node.id) || coverage === undefined) continue;
    tiles.set(
      node.id,
      tileOf("coverage", { value: coverage, label: { key: `views.heatmap.coverage.${coverage}` } }),
    );
  }
  return tiles;
}

/** A bucket's tile: its value, label and the Standard look it takes. */
export function tileOf(
  colorBy: HeatmapColorBy,
  bucket: Pick<ViewHeatmapBucket, "value" | "mixed" | "grade" | "label">,
): HeatmapTile {
  const { value, mixed, grade, label } = bucket;
  const look = tileLook(colorBy, value, mixed, grade);
  return {
    colorBy,
    ...(value === undefined ? {} : { value }),
    ...(mixed === true ? { mixed } : {}),
    ...(grade === undefined ? {} : { grade }),
    label,
    look,
  };
}

/**
 * Border and background of each look, the same on tiles and legend samples. Exactly one class per
 * property (no class merging). Tokens only, so both themes work.
 */
export const TILE_SURFACE: Readonly<Record<TileLook, string>> = {
  plain: "border border-solid border-border-control bg-surface",
  strong: "border-[1.5px] border-solid border-card-overlap-border bg-surface",
  gap: "c4v-hatch-info border-[1.5px] border-dashed border-info-line",
  localSome: "border-[1.5px] border-dashed border-local-border bg-surface",
  localAll: "border-[1.5px] border-dashed border-local-border bg-local-bg",
  unset: "border border-solid border-border-control bg-surface-subtle",
  grade1: "border border-solid border-info-card-border bg-info-card",
  grade2: "border border-solid border-info-card-border bg-info-bg",
  grade3: "border-[1.5px] border-solid border-info-line bg-info-card-border",
};

/** The bucket label's text style on a tile. */
export const TILE_TEXT: Readonly<Record<TileLook, string>> = {
  plain: "text-text-3",
  strong: "text-text-3",
  gap: "font-semibold text-info-text",
  localSome: "text-warning-text",
  localAll: "font-semibold text-warning-text",
  unset: "text-text-muted",
  grade1: "text-info-text",
  grade2: "text-info-text",
  grade3: "font-semibold text-info-text",
};

/**
 * The third line's text style on a tile: `text-muted` 12px as on the designs, `text-3` on
 * the strongest graded step, where `text-muted` would fall below 4.5:1.
 */
export const TILE_THIRD_TEXT: Readonly<Record<TileLook, string>> = {
  plain: "text-text-muted",
  strong: "text-text-muted",
  gap: "text-text-muted",
  localSome: "text-text-muted",
  localAll: "text-text-muted",
  unset: "text-text-muted",
  grade1: "text-text-muted",
  grade2: "text-text-muted",
  grade3: "text-text-3",
};

/**
 * `data-legend` of a bucket's legend row: `<colorBy>:<value>`, `<colorBy>/mixed` for "mixed",
 * `<colorBy>` for "not set" (no value can collide with the last two).
 */
export function bucketKey(tile: Pick<HeatmapTile, "colorBy" | "value" | "mixed">): string {
  if (tile.mixed === true) return `${tile.colorBy}/mixed`;
  return tile.value === undefined ? tile.colorBy : `${tile.colorBy}:${tile.value}`;
}

/** The text of a line under a tile's name: its label, a space, its names ", " apart. */
export function tileLineText(line: TileLine, t: Translate): string {
  const names = (line.names ?? []).join(", ");
  if (line.label === undefined) return names;
  const label = labelText(line.label, t);
  return names === "" ? label : `${label} ${names}`;
}
