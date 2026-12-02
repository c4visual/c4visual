import {
  type CapabilityCoverage,
  type CapabilityKey,
  type CompanyModel,
  capabilityCoverage,
  compareElementKeys,
  compareSourceLocations,
  type Diagnostic,
  type ElementKey,
  propertyScaleOf,
  wellKnownProperty,
  wellKnownValue,
} from "@c4visual/model";
import { AUDIENCE_PRESETS } from "../audience";
import { compareStrings } from "../compare";
import { ViewRequestError } from "../errors";
import { compact, GraphBuilder } from "../graph-builder";
import { elementRefs } from "../nodes";
import { elementStatus, nodeDetails } from "../semantics";
import {
  type CapabilityHeatmapRequest,
  HEATMAP_GRADES,
  HEATMAP_LOCAL_SHARES,
  type HeatmapGrade,
  type HeatmapLocalShare,
  type ViewGraph,
  type ViewHeatmap,
  type ViewHeatmapBucket,
  type ViewLabel,
} from "../types";

const COVERAGE_ORDER = ["gap", "single", "overlap"] as const;

/**
 * The capability heatmap (docs/product/views.md, view 4) from the coverage analysis
 * (`capabilityCoverage`): one `capability` node (tile) per capability, children nested in their
 * parent (L1 → L2 → …), with `details.coverage` (aggregated over the subtree),
 * `details.supportedBy` and `details.processes` (the capability's own). With a `focus`
 * capability only its subtree is drawn. `heatmap` says what the tiles are coloured by (coverage,
 * local share, the capability's own property or its supporting systems' property) and puts every
 * tile in one bucket; a property with a declared order (`propertyScale`) grades its values.
 * `heatmap.order` lists the tiles in the declared order, the map's value chain. No edges;
 * C4V-CAP-001 findings go on their tile.
 */
export function deriveHeatmap(
  model: CompanyModel,
  request: CapabilityHeatmapRequest,
  diagnostics: readonly Diagnostic[],
): ViewGraph {
  const colorBy = request.colorBy ?? "coverage";
  const property = request.property;
  const byProperty = colorBy === "property" || colorBy === "systemProperty";
  if (byProperty && (property === undefined || property === "")) {
    throw new ViewRequestError("propertyRequired");
  }
  const preset = AUDIENCE_PRESETS[request.audience];
  const coverage = new Map(capabilityCoverage(model).map((c) => [c.capability, c]));
  const shown = subtreeOf(model, coverage, request.focus);

  const graph = new GraphBuilder("capabilityHeatmap");
  for (const key of shown) {
    const capability = model.elements[key];
    const entry = coverage.get(key);
    if (capability === undefined || entry === undefined) continue;
    graph.addNode(
      compact({
        id: key,
        element: key,
        kind: capability.kind,
        label: capability.name,
        parent:
          entry.parent !== undefined && shown.includes(entry.parent) ? entry.parent : undefined,
        status: elementStatus(capability),
        emphasis: key === request.focus ? ("focus" as const) : undefined,
        details: compact({
          ...nodeDetails(capability, preset),
          coverage: entry.status,
          supportedBy: entry.supportedBy.length > 0 ? entry.supportedBy : undefined,
          processes: entry.processes.length > 0 ? entry.processes : undefined,
        }),
      }),
    );
  }
  const built = graph.build({
    diagnostics,
    resolve: (target) => graph.resolve(model, target),
    summarizeFindings: preset.summarizeFindings,
    findingDetails: !preset.technicalDetails && !preset.summarizeFindings,
  });

  const tiles = built.nodes.flatMap((node) => coverage.get(node.element as CapabilityKey) ?? []);
  const referenced: ElementKey[] = tiles.flatMap((tile) => [
    ...tile.supportedBy,
    ...tile.processes,
  ]);
  const scale = byProperty ? propertyScaleOf(model, property as string)?.values : undefined;
  const heatmap: ViewHeatmap = compact({
    colorBy,
    property: byProperty ? property : undefined,
    scale: scale === undefined ? undefined : [...scale],
    buckets:
      colorBy === "coverage"
        ? coverageBuckets(tiles)
        : colorBy === "local"
          ? localBuckets(model, tiles)
          : colorBy === "property"
            ? propertyBuckets(model, tiles, property as string, scale)
            : systemPropertyBuckets(model, tiles, property as string, scale),
    refs: elementRefs(model, referenced.sort(compareElementKeys)),
    order: declaredOrder(model, tiles),
  });
  return { ...built, heatmap };
}

/**
 * The tiles in the declared order: by where they are declared, the file's path first
 * (code-unit order), then the position in it, so a parent comes before its nested capabilities;
 * the key breaks a tie. That is the author's value chain, never the layout engine's.
 */
function declaredOrder(model: CompanyModel, tiles: readonly CapabilityCoverage[]): CapabilityKey[] {
  const located = tiles.flatMap((tile) => {
    const element = model.elements[tile.capability];
    return element === undefined ? [] : [{ key: tile.capability, at: element.provenance }];
  });
  return located
    .sort((a, b) => compareSourceLocations(a.at, b.at) || compareElementKeys(a.key, b.key))
    .map((entry) => entry.key);
}

/** Every capability, or the focus and its descendants; by key. */
function subtreeOf(
  model: CompanyModel,
  coverage: ReadonlyMap<CapabilityKey, CapabilityCoverage>,
  focus: ElementKey | undefined,
): CapabilityKey[] {
  if (focus === undefined) return [...coverage.keys()];
  const element = model.elements[focus];
  if (element === undefined) throw new ViewRequestError("focusNotFound", focus);
  if (element.kind !== "capability") throw new ViewRequestError("focusKind", focus);
  const keys: CapabilityKey[] = [element.key];
  for (let i = 0; i < keys.length; i++) {
    for (const child of coverage.get(keys[i] as CapabilityKey)?.children ?? []) {
      if (!keys.includes(child)) keys.push(child);
    }
  }
  return keys.sort(compareElementKeys);
}

function coverageBuckets(tiles: readonly CapabilityCoverage[]): ViewHeatmapBucket[] {
  return buckets(
    COVERAGE_ORDER.map((status) => ({
      value: status,
      label: { key: `views.heatmap.coverage.${status}` },
      capabilities: tiles.filter((t) => t.status === status).map((t) => t.capability),
    })),
  );
}

/** By the local share of the supporting systems (`CapabilityCoverage.systems`). */
function localBuckets(
  model: CompanyModel,
  tiles: readonly CapabilityCoverage[],
): ViewHeatmapBucket[] {
  const shareOf = (tile: CapabilityCoverage): HeatmapLocalShare => {
    if (tile.systems.length === 0) return "unsupported";
    const local = tile.systems.filter((key) => model.elements[key]?.provenance.local === true);
    return local.length === 0 ? "none" : local.length === tile.systems.length ? "all" : "some";
  };
  return buckets(
    HEATMAP_LOCAL_SHARES.map((share) => ({
      value: share,
      label: { key: `views.heatmap.local.${share}` },
      capabilities: tiles.filter((t) => shareOf(t) === share).map((t) => t.capability),
    })),
  );
}

/** By the capability's own property value (see `valueBuckets`), then "not set". */
function propertyBuckets(
  model: CompanyModel,
  tiles: readonly CapabilityCoverage[],
  property: string,
  scale: readonly string[] | undefined,
): ViewHeatmapBucket[] {
  return valueBuckets(
    tiles,
    scale,
    (tile) => propertyOf(model, tile.capability, property),
    (value) => propertyLabel(model, property, value, "capability"),
  );
}

/**
 * By the property of the supporting systems (`CapabilityCoverage.systems`, so a module counts as
 * its system, and a parent aggregates its subtree): the value when every system sets the same
 * one, "mixed" when they differ or only some set it, "not set" when none sets it (also without
 * systems). A common value on the property's scale is graded like a capability's own value;
 * "mixed" stays one bucket (no "worst" value is picked).
 */
function systemPropertyBuckets(
  model: CompanyModel,
  tiles: readonly CapabilityCoverage[],
  property: string,
  scale: readonly string[] | undefined,
): ViewHeatmapBucket[] {
  return valueBuckets(
    tiles,
    scale,
    (tile) => {
      const values = new Set(tile.systems.map((key) => propertyOf(model, key, property)));
      if (values.size > 1) return MIXED;
      return values.values().next().value;
    },
    (value) => propertyLabel(model, property, value, "system"),
  );
}

/** Built-in value words share enums with the element panel; custom scales stay authored text. */
function propertyLabel(
  model: CompanyModel,
  key: string,
  raw: string,
  kind: "system" | "capability",
): ViewLabel {
  const property = wellKnownProperty(key, kind);
  const value = property?.type === "value" ? wellKnownValue(property, raw) : undefined;
  return value === undefined || propertyScaleOf(model, key) !== undefined
    ? { text: raw }
    : { key: `${key}.${value}`, params: { ns: "enums" } };
}

/** "Mixed": the supporting systems do not agree on one value. */
const MIXED = Symbol("mixed");

/**
 * An element's property value; `undefined` when it does not set it. A well-known `value` key on
 * the element's kind gives its built-in value (aliases resolved: `hoch` and `high` are one
 * bucket and agree) while the workspace declares no scale of its own for the key, as
 * `portfolioValue` and the landscape's colouring; else the text as written.
 */
function propertyOf(model: CompanyModel, key: ElementKey, property: string): string | undefined {
  const element = model.elements[key];
  const properties = element?.properties ?? {};
  if (!Object.hasOwn(properties, property)) return undefined;
  const raw = properties[property] as string;
  const known = element === undefined ? undefined : wellKnownProperty(property, element.kind);
  if (known?.type !== "value" || propertyScaleOf(model, property) !== undefined) return raw;
  return wellKnownValue(known, raw) ?? raw;
}

/**
 * One bucket per value, then "mixed", then "not set". With a `scale`, its values come first in
 * its order (lowest first), each with its `grade`; values outside it follow ungraded (C4V-VAL-003
 * reports them). Without one, every value is ungraded, in code-unit order.
 */
function valueBuckets(
  tiles: readonly CapabilityCoverage[],
  scale: readonly string[] | undefined,
  tileValue: (tile: CapabilityCoverage) => string | typeof MIXED | undefined,
  label: (value: string) => ViewLabel,
): ViewHeatmapBucket[] {
  const valueByTile = new Map(tiles.map((tile) => [tile.capability, tileValue(tile)]));
  const rank = (value: string): number => scale?.indexOf(value) ?? -1;
  const values = [...new Set(valueByTile.values())]
    .filter((value): value is string => typeof value === "string")
    .sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra >= 0 || rb >= 0) return ra < 0 ? 1 : rb < 0 ? -1 : ra - rb;
      return compareStrings(a, b);
    });
  const withValue = (value: string | typeof MIXED | undefined) =>
    tiles.filter((t) => valueByTile.get(t.capability) === value).map((t) => t.capability);
  return buckets([
    ...values.map((value) =>
      compact({
        value,
        grade:
          scale !== undefined && rank(value) >= 0
            ? heatmapGrade(rank(value), scale.length)
            : undefined,
        label: label(value),
        capabilities: withValue(value),
      }),
    ),
    {
      mixed: true as const,
      label: { key: "views.heatmap.property.mixed" },
      capabilities: withValue(MIXED),
    },
    { label: { key: "views.heatmap.property.unset" }, capabilities: withValue(undefined) },
  ]);
}

/**
 * The step of the value at `rank` (0 = lowest) of a scale of `length` values: the scale is spread
 * evenly over `HEATMAP_GRADES`, the lowest value on the first step and the highest on the last
 * (`niedrig, mittel, hoch` → 1, 2, 3; two values → 1, 3; one value → the last step). Depends on
 * the whole scale, not on the values shown, so a value keeps its step in every focus.
 */
export function heatmapGrade(rank: number, length: number): HeatmapGrade {
  const steps = HEATMAP_GRADES.length;
  const index = length <= 1 ? steps - 1 : Math.round((rank * (steps - 1)) / (length - 1));
  return HEATMAP_GRADES[Math.min(Math.max(index, 0), steps - 1)] as HeatmapGrade;
}

/** Drops empty buckets. */
function buckets(all: readonly ViewHeatmapBucket[]): ViewHeatmapBucket[] {
  return all.filter((bucket) => bucket.capabilities.length > 0);
}
