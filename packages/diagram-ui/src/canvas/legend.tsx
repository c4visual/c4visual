/// <reference path="./css.d.ts" />
/**
 * Legend of the line and card styles a graph uses (`graph.legend`: only values that occur, labels
 * as i18n keys `views.legend.<facet>.<value>`), then the buckets of a capability heatmap
 * (`graph.heatmap`, whatever it is coloured by), which explain the tile looks. Each entry pairs a
 * sample with its text; the change facet of a comparison shows the cards' looks: the `accent-tint`
 * card ("neu"), the chip "Geändert" ("geändert") and the ghost ("entfernt").
 */
import "./view-canvas.css";
import {
  type LegendEntry,
  LINEAGE_LEGEND_WITHOUT_INTERFACE,
  type ViewHeatmap,
  type ViewLabel,
  type ViewProcessMap,
  type ViewPropertyColoring,
} from "@c4visual/views";
import { colouredProperty, propertyLegendRows } from "@c4visual/views/export";
import { memo, type ReactNode } from "react";
import { SEVERITY_CHIP, SeverityIcon } from "../shared/severity";
import { type EdgeFacts, edgeArrows, edgeKindStyle, edgeTone } from "./edge-styles";
import { EdgeSwatch } from "./edges";
import { bucketKey, type HeatmapTile, heatmapBuckets, TILE_SURFACE, tileOf } from "./heatmap";
import { KindIcon } from "./icons";
import { ChangeChip } from "./nodes";
import {
  facetColour,
  PALETTE_CLASSES,
  type PaletteColour,
  useValueColours,
  type ValueColours,
} from "./palette";
import { useTranslate } from "./use-translate";
import { cx, labelText, type Translate } from "./vocabulary";

/** An edge kind's sample: catalog status, no findings, one direction. */
const PLAIN_EDGE: EdgeFacts = { status: [], bidirectional: false, details: {} };

const CARD = "inline-block h-3.5 w-[22px] shrink-0 rounded";

/** A bucket's legend row before its sample: a colour profile's colour, if any. */
interface BucketItem {
  readonly key: string;
  readonly bucket: HeatmapTile;
  readonly palette: PaletteColour | undefined;
}

/** A legend row: its `data-legend` key, sample and label. */
interface LegendItem {
  readonly key: string;
  readonly sample: ReactNode;
  readonly label: ViewLabel;
}

/** Card samples per facet value; `undefined` = no sample. */
const CARD_SWATCH: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  category: {
    isa4: "border border-border-control bg-surface",
    isa3: "border border-border-control bg-surface",
    ot: "border border-card-ot-border bg-surface",
    external: "border border-card-external-border bg-card-external",
  },
  status: { local: "border-[1.5px] border-dashed border-local-border bg-local-bg" },
  emphasis: {
    focus: "border-[1.5px] border-emphasis bg-surface",
    context: "border border-border-control bg-surface-subtle",
  },
  change: {
    added: "border border-border-control bg-accent-tint",
    removed: "border-[1.5px] border-dashed border-connector bg-track",
  },
};

function Swatch({ entry, t }: { readonly entry: LegendEntry; readonly t: Translate }): ReactNode {
  const { facet, value } = entry;
  if (facet === "step") {
    return (
      <span
        aria-hidden="true"
        className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full border border-border-control bg-surface px-1 font-semibold text-text-2 text-xs tabular-nums"
      >
        1
      </span>
    );
  }
  // The lineage diagram's load without an interface: the dashed warning line.
  if (facet === "edge" && value === LINEAGE_LEGEND_WITHOUT_INTERFACE) {
    return <EdgeSwatch tone="warning" arrow />;
  }
  if (facet === "edge") {
    const style = edgeKindStyle(value);
    const arrows = edgeArrows(PLAIN_EDGE, style);
    return <EdgeSwatch tone={edgeTone(PLAIN_EDGE, style)} arrow={arrows.end || arrows.start} />;
  }
  if (facet === "status" && value === "manual") return <EdgeSwatch tone="info" arrow />;
  if (facet === "kind") return <KindIcon kind={value} className="text-text-3" />;
  if (facet === "change" && value === "changed") {
    return (
      <span className="inline-flex" aria-hidden="true">
        <ChangeChip change="changed" t={t} />
      </span>
    );
  }
  if (facet === "severity" && (value === "error" || value === "warning" || value === "info")) {
    return (
      <span
        className={cx(
          "inline-flex size-[18px] items-center justify-center rounded border",
          SEVERITY_CHIP[value],
        )}
      >
        <SeverityIcon severity={value} />
      </span>
    );
  }
  const card = CARD_SWATCH[facet]?.[value];
  return card ? <span className={cx(CARD, card)} aria-hidden="true" /> : null;
}

/**
 * The process map's legend (the approved design): what a selection marks, the hint and the
 * hand-off line, with the cards' and tags' own looks, then the graph's other entries.
 */
function processMapItems(map: ViewProcessMap): readonly LegendItem[] {
  const card = (look: string) => <span className={cx(CARD, look)} aria-hidden="true" />;
  const items: LegendItem[] = [
    {
      key: "processMap:selected",
      sample: card("border-2 border-accent-line bg-surface"),
      label: { key: "canvas.processMap.legend.selected" },
    },
    {
      key: "processMap:predecessor",
      sample: card("border-[1.5px] border-text bg-surface"),
      label: { key: "canvas.processMap.tag.predecessor" },
    },
    {
      key: "processMap:followUp",
      sample: card("border-[1.5px] border-accent-line bg-accent-tint"),
      label: { key: "canvas.processMap.tag.followUp" },
    },
  ];
  if (map.hints)
    items.push({
      key: "processMap:hint",
      sample: card("border border-info-card-border bg-info-card"),
      label: { key: "views.legend.edge.handOffHint" },
    });
  const style = edgeKindStyle("followUp");
  items.push({
    key: "processMap:handOff",
    sample: <EdgeSwatch tone={edgeTone(PLAIN_EDGE, style)} arrow />,
    label: { key: "views.legend.edge.followUp" },
  });
  return items;
}

export interface ViewLegendProps {
  readonly entries: readonly LegendEntry[];
  /** `graph.processMap`: the selection's looks come first, the graph's hint entry is theirs. */
  readonly processMap?: ViewProcessMap;
  /** `graph.heatmap`: its buckets follow the entries, each with its tile look as sample. */
  readonly heatmap?: ViewHeatmap;
  readonly propertyColoring?: ViewPropertyColoring;
  readonly className?: string;
  /**
   * The legend can be hidden: its title is a button that hides and shows the entries
   * (`collapsed`), the canvas's legend row. Without it the title is plain text (the presentation's
   * overlay, which has its own button).
   */
  readonly onToggle?: () => void;
  /** Only the title shows (with `onToggle`). */
  readonly collapsed?: boolean;
  /**
   * Draw the title (default `true`). Without it the row holds the entries only: the page's
   * filter row holds the show/hide button (`LegendToggle`).
   */
  readonly title?: boolean;
}

/**
 * The legend's show/hide button: „Legende“ with a chevron, `aria-expanded`. In the legend row's
 * title, or at the right end of a diagram's filter row (apps/web's `DiagramPanel`).
 */
export function LegendToggle(props: {
  readonly collapsed: boolean;
  readonly onToggle: () => void;
  /** The colouring's name after the title („Legende · Lebenszyklus“). */
  readonly suffix?: string;
  readonly className?: string;
}): ReactNode {
  const t = useTranslate();
  return (
    <button
      type="button"
      onClick={props.onToggle}
      aria-expanded={!props.collapsed}
      title={t(props.collapsed ? "canvas.legend.show" : "canvas.legend.hide")}
      className={cx(
        "inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 font-sans font-semibold text-[13px] text-text hover:bg-surface-subtle",
        props.className,
      )}
      data-legend-toggle=""
    >
      <svg
        viewBox="0 0 16 16"
        aria-hidden="true"
        className={cx("size-3.5 transition-transform", props.collapsed && "-rotate-90")}
      >
        <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" />
      </svg>
      {t("canvas.legend.title")}
      {props.suffix !== undefined && ` · ${props.suffix}`}
    </button>
  );
}

/**
 * The entries, then the heatmap's buckets in legend order. A property bucket whose value is
 * coloured (`colours`: Standard's default or the profile's, ADR-0039) shows that palette colour's
 * tint and border: the landscape's, and the capability map's property colourings. A
 * system colouring lists the system kinds drawn in their kind's colour, then the systems a profile
 * colours on their own (`propertyLegendRows`).
 */
function legendItems(
  entries: readonly LegendEntry[],
  heatmap: ViewHeatmap | undefined,
  t: Translate,
  propertyColoring?: ViewPropertyColoring,
  colours?: ValueColours,
  heatmapColours?: ValueColours,
): readonly LegendItem[] {
  return [
    ...entries.map((entry) => ({
      key: `${entry.facet}:${entry.value}`,
      sample: <Swatch entry={entry} t={t} />,
      label: entry.label,
    })),
    ...[
      ...heatmapBuckets(heatmap).map(
        (bucket): BucketItem => ({
          key: bucketKey(bucket),
          bucket,
          palette: facetColour(bucket, heatmapColours),
        }),
      ),
      ...propertyLegendRows(propertyColoring, colours).map((row): BucketItem => {
        const bucket = tileOf("property", row.facet);
        return {
          key:
            row.kind === undefined
              ? `landscape:${bucketKey(bucket)}`
              : `landscape:kind:${row.kind}`,
          bucket,
          palette: row.colour,
        };
      }),
    ].map(({ key, bucket, palette }) => {
      return {
        key,
        sample: (
          <span
            className={cx(
              CARD,
              palette === undefined
                ? TILE_SURFACE[bucket.look]
                : cx(
                    "border border-solid",
                    PALETTE_CLASSES[palette].border,
                    PALETTE_CLASSES[palette].fill,
                  ),
            )}
            data-tile={palette === undefined ? bucket.look : undefined}
            data-palette={palette}
            aria-hidden="true"
          />
        ),
        label: bucket.label,
      };
    }),
  ];
}

/** The legend as a wrapping row: title, then one sample and label per entry. */
export const ViewLegend = memo(function ViewLegend({
  entries,
  heatmap,
  propertyColoring,
  processMap,
  className,
  onToggle,
  collapsed = false,
  title: showTitle = true,
}: ViewLegendProps): ReactNode {
  const t = useTranslate();
  const colours = useValueColours(propertyColoring?.property, propertyColoring?.buckets);
  const heatmapColours = useValueColours(
    colouredProperty(heatmap === undefined ? undefined : { heatmap }),
  );
  const shown =
    processMap === undefined
      ? entries
      : entries.filter((entry) => !(entry.facet === "edge" || entry.facet === "kind"));
  const items = [
    ...(processMap === undefined ? [] : processMapItems(processMap)),
    ...legendItems(shown, heatmap, t, propertyColoring, colours, heatmapColours),
  ];
  if (items.length === 0) return null;
  const title = t("canvas.legend.title");
  return (
    <section
      aria-label={title}
      data-view-legend=""
      className={cx(
        "flex flex-wrap items-center gap-x-5 gap-y-2 font-sans text-[13px] text-text-3",
        className,
      )}
    >
      {!showTitle ? (
        // The page's button says "Legende"; the row still names what colours the cards.
        propertyColoring !== undefined && (
          <span className="font-semibold text-text">{labelText(propertyColoring.label, t)}</span>
        )
      ) : onToggle === undefined ? (
        <span className="font-semibold text-text">
          {title}
          {propertyColoring !== undefined && ` · ${labelText(propertyColoring.label, t)}`}
        </span>
      ) : (
        <LegendToggle
          collapsed={collapsed}
          onToggle={onToggle}
          className="-ml-1.5"
          {...(propertyColoring === undefined
            ? {}
            : { suffix: labelText(propertyColoring.label, t) })}
        />
      )}
      {!collapsed && (
        <ul className="contents">
          {items.map((item) => (
            <li key={item.key} className="inline-flex items-center gap-2" data-legend={item.key}>
              {item.sample}
              {labelText(item.label, t)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
});
