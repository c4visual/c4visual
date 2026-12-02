import type {
  HeatmapColorBy,
  ViewElementRefs,
  ViewHeatmapBucket,
  ViewLabel,
  ViewNode,
} from "../types";

/** What a line under a capability tile's name lists (diagram-ui styles it by this). */
export type TileLineKind = "bucket" | "systems" | "processes";

/**
 * A line under a capability tile's name: a generated label, then display names, ", " apart
 * after a space ("2 Systeme: CAD, PLM", "Prozess: Order-to-Cash"). A `bucket` line has only its
 * label; a `systems` line of one system only its names ("ERP · Vertrieb").
 */
export interface TileLine {
  readonly kind: TileLineKind;
  readonly label?: ViewLabel;
  /** Display names from `heatmap.refs`, in key order: a part as "<system> · <part>". */
  readonly names?: readonly string[];
}

/**
 * What a capability tile without children shows under its name, from the approved designs
 * `Capabilities` and `CapabilitiesLocal` (docs/design/README.md): the second line 13px, the
 * third 12px. Coloured by coverage, the second line names the supporting systems (one system:
 * its name; several: "2 Systeme:" and their names; none: "Lücke: kein System") and the third the
 * processes ("Prozess: Order-to-Cash"). Coloured by anything else, the second line is the
 * bucket's label and the third names the supporting systems. The canvas draws these lines and the
 * layout sizes the tile for them (`tileMinWidth`, `tileHeight`), so both read them here.
 */
export interface TileText {
  readonly second: TileLine;
  readonly third?: TileLine;
}

/**
 * The lines of a capability tile without children: its own supporting elements and processes
 * (`details.supportedBy`, `details.processes`) named through `refs` (`graph.heatmap.refs`).
 * Without `refs` (a graph without heatmap data) the second line is the bucket's label (the
 * coverage gap: `views.heatmap.tile.gap`). Display names only, in every audience; names are
 * listed in key order.
 */
export function tileText(
  node: Pick<ViewNode, "details">,
  colorBy: HeatmapColorBy,
  bucket: Pick<ViewHeatmapBucket, "value" | "label">,
  refs: ViewElementRefs | undefined,
): TileText {
  const supportedBy = (node.details.supportedBy ?? []).filter((key) => refs?.[key] !== undefined);
  const systems = supportedBy.map((key) => refName(key, refs as ViewElementRefs));
  const processes = (node.details.processes ?? [])
    .filter((key) => refs?.[key] !== undefined)
    .map((key) => refName(key, refs as ViewElementRefs));
  const bucketLine: TileLine = { kind: "bucket", label: bucket.label };
  const systemsLine = (label?: ViewLabel): TileLine =>
    label === undefined
      ? { kind: "systems", names: systems }
      : { kind: "systems", label, names: systems };

  if (colorBy !== "coverage") {
    return systems.length === 0
      ? { second: bucketLine }
      : { second: bucketLine, third: systemsLine() };
  }
  const second: TileLine =
    bucket.value === "gap"
      ? { kind: "bucket", label: { key: "views.heatmap.tile.gap" } }
      : systems.length === 0
        ? bucketLine
        : bucket.value === "overlap"
          ? systemsLine({
              key: "views.heatmap.tile.systems",
              params: { count: systemCount(supportedBy, refs as ViewElementRefs) },
            })
          : systemsLine();
  if (processes.length === 0) return { second };
  return {
    second,
    third: {
      kind: "processes",
      label: { key: "views.heatmap.tile.processes", params: { count: processes.length } },
      names: processes,
    },
  };
}

/** An element's display name; a module, container or component after its system's. */
function refName(key: string, refs: ViewElementRefs): string {
  const ref = refs[key];
  if (ref === undefined) return key;
  const system = ref.system === undefined ? undefined : refs[ref.system];
  return system === undefined ? ref.name : `${system.name} · ${ref.name}`;
}

/** Distinct systems among the supporting elements: a part counts as its system (coverage). */
function systemCount(keys: readonly string[], refs: ViewElementRefs): number {
  return new Set(keys.map((key) => refs[key]?.system ?? key)).size;
}
