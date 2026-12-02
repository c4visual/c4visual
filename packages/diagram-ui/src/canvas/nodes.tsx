/**
 * Node components: element cards, capability tiles and group lanes. Styles follow
 * docs/design/README.md (Diagrams): white cards with a 1px `border-control` border and radius 8,
 * 14px bold title and 12px meta; 1.5px `emphasis` border for the focus; local elements dashed on
 * `local-bg`; findings as a 1.5px severity border plus a badge with icon and text. A comparison
 * (the change overlay, `node.change`): added cards on `accent-tint` with the chip "Neu", changed
 * ones with the neutral chip "Geändert", removed ones as ghosts (`track`, 1.5px dashed
 * `connector`, `text-3`, meta line "entfernt · <Abteilung>", none of their former look).
 */
import {
  capabilityBadgeRoom,
  compoundHeaderHeight,
  type TileLine,
  type TileText,
  titleBadgeRoom,
  type ViewChange,
  type ViewGroup,
  type ViewNode,
} from "@c4visual/views";
import { Handle, type NodeProps, Position } from "@xyflow/react";
import { memo, type ReactNode } from "react";
import { ChevronButton, OpenButton } from "./actions";
import { Badges } from "./badges";
import {
  type HeatmapTile,
  TILE_SURFACE,
  TILE_TEXT,
  TILE_THIRD_TEXT,
  tileLineText,
} from "./heatmap";
import { KindIcon } from "./icons";
import { facetColour, PALETTE_CLASSES, type PaletteColour, useCanvasColours } from "./palette";
import { propertyFill, propertyText, propertyTextClass } from "./property";
import type { ElementFlowNode, ElementNodeData, GroupFlowNode } from "./to-flow";
import { useTranslate } from "./use-translate";
import {
  cx,
  kindLabel,
  labelText,
  nodeCoverage,
  nodeTitle,
  supportedByCount,
  type Translate,
} from "./vocabulary";

/** Invisible connection points; edges follow the layout's routes, React Flow needs the handles. */
function Handles(): ReactNode {
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </>
  );
}

const SELECTED = "ring-2 ring-accent ring-offset-1 ring-offset-surface";

/** Border colour of a node with findings (red only for errors). */
const SEVERITY_BORDER = {
  error: "border-error-line",
  warning: "border-warning-line",
  info: "border-info-line",
} as const;

/** A ghost of a removed element: `track` fill, dashed `connector` border, nothing of its look. */
const GHOST_SURFACE = "border-[1.5px] border-dashed border-connector bg-track";

/** The change chip after the title (an added or changed element; groups too). */
const CHANGE_CHIP = {
  added: "bg-surface text-accent",
  changed: "bg-track text-text-2",
} as const;

/**
 * The chip "Neu" / "Geändert" of an added or changed element (12px, `px-1.5`, never shrinks);
 * nothing for other nodes. The layout leaves room for it (`titleLineWidth` in
 * packages/views/src/layout/sizes.ts: change both together).
 */
export function ChangeChip({
  change,
  t,
}: {
  readonly change: ViewChange | undefined;
  readonly t: Translate;
}): ReactNode {
  if (change !== "added" && change !== "changed") return null;
  return (
    <span
      className={cx("shrink-0 rounded px-1.5 font-normal text-xs leading-4", CHANGE_CHIP[change])}
      data-change-chip={change}
    >
      {t(`canvas.change.${change}`)}
    </span>
  );
}

/**
 * Background and border of an element card. Exactly one class per property (no class merging).
 * `palette`: the colour profile's colour of the card's property value (ADR-0039), its background.
 */
export function cardSurface(node: ViewNode, palette?: PaletteColour): string {
  if (node.change === "removed") return GHOST_SURFACE;
  const local = node.status.includes("local");
  const focus = node.emphasis === "focus";
  const severity = node.severity ? SEVERITY_BORDER[node.severity] : undefined;
  const colour =
    severity ??
    (local
      ? "border-local-border"
      : focus
        ? "border-emphasis"
        : node.category === "external"
          ? "border-card-external-border"
          : node.category === "ot"
            ? "border-card-ot-border"
            : "border-border-control");
  const background =
    node.change === "added"
      ? "bg-accent-tint"
      : local
        ? "bg-local-bg"
        : node.propertyFacet !== undefined
          ? propertyFill(node.propertyFacet, palette)
          : node.category === "external"
            ? "bg-card-external"
            : node.emphasis === "context"
              ? "bg-surface-subtle"
              : "bg-surface";
  return cx(
    local || focus || severity ? "border-[1.5px]" : "border",
    local ? "border-dashed" : "border-solid",
    colour,
    background,
  );
}

/**
 * The meta line: local marker and category (or kind), `·`-separated; a ghost's starts with
 * "entfernt" and names the department that declared it instead of the category; a summary node's
 * names where opening it leads ("Datenhoheitsmatrix"); a record of the data model its grain
 * („Eine Zeile je Rechnungsposition“) in place of the kind. The Expert id has a line of its own
 * below (`IdLine`). The layout makes the card wide enough for both (`metaLineWidth`,
 * `idLineWidth` in packages/views/src/layout/sizes.ts): change them together.
 */
function metaOf(node: ViewNode, t: Translate): ReactNode[] {
  if (node.summary !== undefined) return [<span key="summary">{t("views.matrix.title")}</span>];
  const { details } = node;
  // The lineage diagram's generated meta line.
  if (details.meta !== undefined) return [<span key="meta">{labelText(details.meta, t)}</span>];
  const ghost = node.change === "removed";
  const parts: { readonly key: string; readonly content: ReactNode }[] = [];
  if (ghost) {
    parts.push({ key: "removed", content: t("canvas.change.removed") });
  } else if (node.status.includes("local")) {
    parts.push({
      key: "local",
      content: <span className="text-warning-text">{t("canvas.status.local")}</span>,
    });
  }
  // A record of the data model shows its grain in place of the kind.
  const category = details.grain
    ? details.grain
    : details.systemCategory
      ? t(`systemCategory.${details.systemCategory}`, {
          ns: "enums",
          defaultValue: details.systemCategory,
        })
      : details.assetKind
        ? t(`assetKind.${details.assetKind}`, { ns: "enums", defaultValue: details.assetKind })
        : (details.technology ?? kindLabel(node.kind, t));
  parts.push({
    key: "category",
    content: ghost && details.declaredIn !== undefined ? details.declaredIn : category,
  });
  return parts.map(({ key, content }, index) => (
    <span key={key}>
      {index > 0 && " · "}
      {content}
    </span>
  ));
}

/**
 * The Expert id on a line of its own under the meta line (12px on 16px, Plex Mono): the
 * card is `ID_LINE_HEIGHT` higher for it (packages/views/src/layout/sizes.ts). Nothing for a node
 * without an id (Management and Key users).
 */
function IdLine({ node }: { readonly node: ViewNode }): ReactNode {
  if (!node.details.id) return null;
  return (
    <div
      className={cx(
        "truncate font-mono text-xs leading-4",
        node.change === "removed" ? "text-text-3" : "text-text-muted",
      )}
      data-id-line=""
    >
      {node.details.id}
    </div>
  );
}

/**
 * Systems, modules, containers, components, actors, roles, assets, zones, data and the rest. A
 * compound card (other nodes drawn inside) shows icon, title, meta line and the Expert id as its
 * header, in exactly the height the layout keeps free above the children
 * (`compoundHeaderHeight`). On a low card and in a compound header the title row keeps the
 * badges' width free at its end (`titleBadgeRoom`), so a title the card is too narrow for
 * truncates before the badges. A card with a deeper view (`data.openable`) shows the open
 * button at the right end of its title row, over the title's end, on hover, focus or selection.
 */
export const ElementNode = memo(function ElementNode({
  data,
  selected,
}: NodeProps<ElementFlowNode>): ReactNode {
  const t = useTranslate();
  const { node, badges, container, openable, toggles } = data;
  const ghost = node.change === "removed";
  const title = nodeTitle(node, t);
  // The lineage diagram's collapsed card of the untraced KPIs: its title on two
  // lines, the names after it whole on hover, its open button always shown.
  const wraps = toggles === "collapsed";
  const meta = metaOf(node, t);
  const canvasColours = useCanvasColours();
  const colour =
    node.propertyFacet === undefined || ghost
      ? undefined
      : facetColour(node.propertyFacet, canvasColours);
  // The badges as this language shows them: the room the layout gave them (`layoutView` with
  // `labelText`), at most what it gave them without (nominal lengths).
  const badgeRoom = titleBadgeRoom(node.kind, badges, container, (label) => labelText(label, t));
  const content = (
    <>
      {toggles === undefined ? (
        <KindIcon kind={node.kind} className="text-text-3" />
      ) : (
        // In the kind icon's place: the card keeps its size (the layout's `nodeSize`).
        <ChevronButton
          id={node.id}
          name={title}
          collapsed={toggles === "collapsed"}
          className="size-4 shrink-0"
        />
      )}
      <div className="min-w-0 flex-1">
        <div
          className="relative flex min-w-0 items-center gap-1.5"
          style={
            badgeRoom > 0 || wraps ? { paddingRight: badgeRoom + (wraps ? 32 : 0) } : undefined
          }
          data-title-row=""
        >
          <div
            className={cx(
              "min-w-0 font-semibold text-sm leading-[18px]",
              wraps ? "line-clamp-2 break-words" : "truncate",
            )}
            title={title}
          >
            {title}
          </div>
          <ChangeChip change={node.change} t={t} />
          {openable && (
            // Over the end of the title row, before the badges' room: the card keeps its size.
            <OpenButton
              id={node.id}
              name={title}
              active={data.active === true || selected === true}
              selected={selected === true}
              always={wraps}
              className="absolute top-1/2 -translate-y-1/2"
              style={{ right: badgeRoom }}
            />
          )}
        </div>
        <div
          className={cx("truncate text-xs leading-4", ghost ? "text-text-3" : "text-text-muted")}
          title={
            wraps && node.details.meta !== undefined ? labelText(node.details.meta, t) : undefined
          }
        >
          {meta}
        </div>
        <IdLine node={node} />
        {node.propertyFacet !== undefined && (
          <div
            className={cx(
              "truncate text-xs leading-4",
              ghost ? "text-text-3" : propertyTextClass(colour),
            )}
            data-property-facet={
              node.propertyFacet.value ?? (node.propertyFacet.mixed ? "mixed" : "unset")
            }
            data-palette={colour}
            title={propertyText(node.propertyFacet, t)}
          >
            {propertyText(node.propertyFacet, t)}
          </div>
        )}
      </div>
    </>
  );
  return (
    <div
      className={cx(
        "relative size-full min-w-0 rounded-lg font-sans",
        !container && "flex items-center gap-2 px-3 py-1.5",
        ghost || node.emphasis === "context" ? "text-text-3" : "text-text",
        cardSurface(node, colour),
        selected && SELECTED,
      )}
      data-kind={node.kind}
      data-change={node.change}
      data-summary={node.summary?.kind}
      data-palette={colour}
    >
      <Handles />
      {container ? (
        <div
          className="flex min-w-0 items-start gap-2 overflow-hidden px-3 pt-2"
          style={{ height: compoundHeaderHeight(node) }}
          data-compound-header=""
        >
          {content}
        </div>
      ) : (
        content
      )}
      <Badges badges={badges} className="absolute -top-2.5 right-2" />
    </div>
  );
});

/** The text of a tile's bucket; several systems also say how many. */
export function bucketText(tile: HeatmapTile, node: ViewNode, t: Translate): string {
  const text = labelText(tile.label, t);
  const systems = supportedByCount(node);
  return tile.colorBy === "coverage" && tile.value === "overlap" && systems !== undefined
    ? `${text} (${systems})`
    : text;
}

/** The capability's bucket as data attributes (tests, styling hooks). */
function capabilityAttributes(node: ViewNode, tile: HeatmapTile | undefined) {
  return {
    "data-kind": node.kind,
    "data-coverage": nodeCoverage(node),
    "data-color-by": tile?.colorBy,
    "data-bucket": tile?.value,
    "data-mixed": tile?.mixed === true ? "true" : undefined,
  };
}

/**
 * Capabilities: a top-level capability with children is a domain column (the capability map's
 * columns); every other one is a tile with its heatmap bucket (`data.tile`) as look and text.
 */
export const CapabilityNode = memo(function CapabilityNode({
  data,
  selected,
}: NodeProps<ElementFlowNode>): ReactNode {
  const t = useTranslate();
  return data.container && data.node.parent === undefined ? (
    <DomainColumn data={data} selected={selected} />
  ) : (
    <CapabilityTile data={data} selected={selected} t={t} />
  );
});

interface CapabilityProps {
  readonly data: ElementNodeData;
  readonly selected: boolean;
}

/**
 * A capability tile: its name and the lines under it (`data.tileText`, the designs
 * `Capabilities` and `CapabilitiesLocal`), with the bucket's border and pattern (a warning or
 * error finding replaces them with its border; the text stays). A property bucket's colour
 * (Standard's default or the colour profile's, ADR-0039) replaces the look's border and
 * fill with the palette's, and the bucket line's text style with the palette's text colour, as on
 * the landscape's cards; the name and the systems line keep theirs. Tiles with children put name and
 * bucket text on one line at the top, with the badges' width kept free after it
 * (`capabilityBadgeRoom`), so a heading the tile is too narrow for truncates before the
 * badges. The lines never shrink below their line height (no clipped descenders when the layout's
 * box is tight; the centred content takes from the padding instead).
 */
function CapabilityTile({
  data,
  selected,
  t,
}: CapabilityProps & { readonly t: Translate }): ReactNode {
  const { node, badges, container, tile, tileText } = data;
  const look = tile?.look ?? "plain";
  const severe = node.severity === "error" || node.severity === "warning";
  const canvasColours = useCanvasColours();
  const palette =
    severe ||
    tile === undefined ||
    (tile.colorBy !== "property" && tile.colorBy !== "systemProperty")
      ? undefined
      : facetColour(tile, canvasColours);
  const bucketTextClass = palette === undefined ? TILE_TEXT[look] : PALETTE_CLASSES[palette].text;
  // On a palette tint the third line is `text-muted` (contrast-tested on every tint).
  const thirdTextClass = palette === undefined ? TILE_THIRD_TEXT[look] : "text-text-muted";
  // A tile's name wraps to two lines rather than being cut (the layout's
  // `tileHeight` gives it the room); a nested capability's heading keeps its one line.
  const name = (
    <span
      className={cx(
        "font-semibold text-sm leading-[18px]",
        container ? "truncate" : "line-clamp-2 shrink-0 break-words",
      )}
      title={node.label}
      data-tile-name=""
    >
      {node.label}
    </span>
  );
  const text = container
    ? tile && (
        <span className={cx("truncate text-xs leading-4", bucketTextClass)} data-bucket-text="">
          {bucketText(tile, node, t)}
        </span>
      )
    : tileText && (
        <TileLines
          text={tileText}
          bucketClass={bucketTextClass}
          thirdClass={thirdTextClass}
          t={t}
        />
      );
  // The badges' width as this language shows them (`capabilityBadgeRoom`), after `px-3` on the
  // right of the heading.
  const badgeRoom = container ? capabilityBadgeRoom(badges, (label) => labelText(label, t)) : 0;
  return (
    <div
      className={cx(
        "relative flex size-full min-w-0 rounded-lg px-3 font-sans text-text",
        container ? "items-baseline gap-2 py-2" : "flex-col justify-center py-1.5",
        severe
          ? cardSurface(node)
          : palette === undefined
            ? TILE_SURFACE[look]
            : cx(
                "border border-solid",
                PALETTE_CLASSES[palette].border,
                PALETTE_CLASSES[palette].fill,
              ),
        selected && SELECTED,
      )}
      style={badgeRoom > 0 ? { paddingRight: 12 + badgeRoom } : undefined}
      {...capabilityAttributes(node, tile)}
      data-tile={look}
      data-palette={palette}
    >
      <Handles />
      {name}
      {text}
      <Badges badges={badges} className="absolute -top-2.5 right-2" />
    </div>
  );
}

/**
 * The lines under a tile's name (the layout's `tileMinWidth` and `tileHeight` size them,
 * packages/views): the second 13px on 18px, a bucket in its look's text style, systems in
 * `text-3` after a semibold count ("2 Systeme:") in `text`; the third 12px on 16px. A line that
 * lists names truncates where the tile is too narrow; its tooltip keeps it whole.
 */
function TileLines({
  text,
  bucketClass,
  thirdClass,
  t,
}: {
  readonly text: TileText;
  /** The bucket line's text style: the look's, or a colour's palette text. */
  readonly bucketClass: string;
  /** The third line's text style. */
  readonly thirdClass: string;
  readonly t: Translate;
}): ReactNode {
  const { second, third } = text;
  return (
    <>
      {second.kind === "bucket" ? (
        <span
          className={cx("shrink-0 truncate text-[13px] leading-[18px]", bucketClass)}
          data-bucket-text=""
          data-tile-line={second.kind}
        >
          {tileLineText(second, t)}
        </span>
      ) : (
        <span
          className="shrink-0 truncate text-[13px] text-text-3 leading-[18px]"
          title={tileLineText(second, t)}
          data-tile-line={second.kind}
        >
          {second.label && (
            <span className="font-semibold text-text">{labelText(second.label, t)} </span>
          )}
          {namesOf(second)}
        </span>
      )}
      {third && (
        <span
          className={cx("shrink-0 truncate text-xs leading-4", thirdClass)}
          title={tileLineText(third, t)}
          data-tile-line={third.kind}
        >
          {tileLineText(third, t)}
        </span>
      )}
    </>
  );
}

function namesOf(line: TileLine): string {
  return (line.names ?? []).join(", ");
}

/**
 * A domain column (docs/design/README.md, capability map): `lane-capability` background, the name
 * as heading at the top, its tiles inside. Its bucket is in the accessible name only; a finding
 * or the focus adds a 1.5px border, as on lanes.
 */
function DomainColumn({ data, selected }: CapabilityProps): ReactNode {
  const { node, badges, tile } = data;
  const border = node.severity
    ? cx("border-[1.5px] border-solid", SEVERITY_BORDER[node.severity])
    : node.emphasis === "focus"
      ? "border-[1.5px] border-solid border-emphasis"
      : undefined;
  return (
    <div
      className={cx(
        "relative size-full rounded-xl bg-lane-capability font-sans text-text",
        border,
        selected && SELECTED,
      )}
      {...capabilityAttributes(node, tile)}
      data-tile="column"
    >
      <Handles />
      <div className="absolute top-2 right-3.5 left-3.5 flex min-w-0 items-center gap-2">
        <span className="truncate font-semibold text-[15px] leading-5" title={node.label}>
          {node.label}
        </span>
        <Badges badges={badges} />
      </div>
    </div>
  );
}

/** Lane background per group kind; the shop-floor band and the external column have their own. */
const GROUP_LANE: Readonly<Record<string, string>> = {
  department: "bg-lane",
  site: "bg-lane",
  level: "bg-lane",
  companyWide: "bg-lane",
  unowned: "bg-lane",
  external: "bg-lane-external",
};

export function laneOf(group: ViewGroup): string {
  if (group.category === "external") return "bg-lane-external";
  if (group.category === "ot") return "bg-lane-ot";
  return GROUP_LANE[group.kind] ?? "bg-lane";
}

/**
 * Groups: lanes with the label style (12px, 600, uppercase) at the top left. In a comparison an
 * added or changed org unit's label gets the cards' chip; a group only the base has (holding
 * ghosts) whose org unit was removed says so after its label, in `text-3`. The layout keeps
 * routes out of this label row (`laneLabelBox` in packages/views/src/layout/sizes.ts) and
 * makes the lane as wide as the row (`laneMinWidth`), with the 1.5px border below
 * (`laneBorderWidth`), so the label does not truncate: change both together.
 *
 * Click-through: a group that can collapse (`data.toggles`) has the chevron in its left
 * inset, before the label; an org unit with a deeper view (`data.openable`) the open button after
 * the row's content, which takes no room in the row. A collapsed group (`group.collapsed`) is one
 * card in the lane's look: the same label row, with the open button's room at its end, and below
 * it the count line ("6 Systeme · 2 Anlagen") with the badges (the findings and changes inside),
 * in the size `collapsedGroupSize` gives it: change both together.
 */
export const GroupNode = memo(function GroupNode({
  data,
  selected,
}: NodeProps<GroupFlowNode>): ReactNode {
  const t = useTranslate();
  const { group, badges, selectable, toggles, openable } = data;
  const label = labelText(group.label, t);
  const removed = group.change === "removed";
  const collapsed = group.collapsed;
  const canvasColours = useCanvasColours();
  const colour =
    group.propertyFacet === undefined || removed
      ? undefined
      : facetColour(group.propertyFacet, canvasColours);
  const border = group.severity
    ? cx("border-[1.5px] border-solid", SEVERITY_BORDER[group.severity])
    : group.emphasis === "focus"
      ? "border-[1.5px] border-solid border-emphasis"
      : undefined;
  const open = openable && (
    <OpenButton
      id={group.id}
      name={label}
      active={data.active === true || selected === true}
      selected={selected === true}
      always={collapsed !== undefined}
      className={collapsed === undefined ? "absolute top-1/2 left-full ml-2 -translate-y-1/2" : ""}
    />
  );
  return (
    <div
      className={cx(
        "relative size-full rounded-lg font-sans",
        group.propertyFacet !== undefined && !removed
          ? propertyFill(group.propertyFacet, colour)
          : laneOf(group),
        border,
        (selectable || (collapsed !== undefined && toggles)) && "cursor-pointer",
        selected && SELECTED,
      )}
      data-group-kind={group.kind}
      data-change={group.change}
      data-collapsed={collapsed === undefined ? undefined : ""}
      data-palette={colour}
    >
      <Handles />
      {toggles && <ChevronButton id={group.id} name={label} collapsed={collapsed !== undefined} />}
      <div
        className={cx(
          "absolute top-2.5 right-4 left-4 flex min-w-0 items-center gap-2",
          collapsed !== undefined && "h-4 justify-between",
        )}
        data-lane-row=""
      >
        <span className="relative flex min-w-0 items-center gap-2">
          <span
            className={cx(
              "truncate font-semibold text-xs uppercase leading-4 tracking-[0.04em]",
              removed ? "text-text-3" : "text-text-muted",
            )}
            title={label}
          >
            {removed ? `${label} · ${t("canvas.change.removed")}` : label}
          </span>
          <ChangeChip change={group.change} t={t} />
          {collapsed === undefined && <Badges badges={badges} />}
          {collapsed === undefined && open}
        </span>
        {collapsed !== undefined && open}
      </div>
      {collapsed !== undefined && (
        <div
          className="absolute top-8 right-4 left-4 flex h-5 min-w-0 items-center gap-2"
          data-count-line=""
        >
          {collapsed.counts.length > 0 && (
            <span className="truncate text-text-muted text-xs leading-4">
              {collapsed.counts.map((part) => labelText(part.label, t)).join(" · ")}
            </span>
          )}
          <Badges badges={badges} className="shrink-0" />
        </div>
      )}
      {collapsed !== undefined && group.propertyFacet !== undefined && (
        <div
          className={cx(
            "absolute top-[52px] right-4 left-4 truncate text-xs leading-4",
            propertyTextClass(colour),
          )}
          data-property-facet={
            group.propertyFacet.value ?? (group.propertyFacet.mixed ? "mixed" : "unset")
          }
          title={propertyText(group.propertyFacet, t)}
        >
          {propertyText(group.propertyFacet, t)}
        </div>
      )}
    </div>
  );
});
