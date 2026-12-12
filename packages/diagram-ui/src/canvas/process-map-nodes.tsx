/**
 * The process map's nodes (ADR-0043 §9), as the approved design „Prozesslandkarte · Matrix“
 * draws them, in the app's tokens for light and dark. One grid, edge to edge:
 *
 * - **Stage heads:** arrows on `track` in the header row, the notch of each over the point of the
 *   one before; the focused stage on `accent-fill` with `on-accent` text. A click focuses the
 *   stage (the page decides). No numbers: the order is the arrows'. Its tooltip is the stage's
 *   name and, when the value stream states one, the stage's target (spec 1.4): what it expects,
 *   what it avoids, its guidelines (`stageTargetTitle`).
 * - **Rows:** a top-level department with sub-departments opens its group with a white heading
 *   strip, as a parent without processes of its own (a heading row); with processes of its own its
 *   row then holds them below the strip, its name there indented. A department row starts with its head, the label column tinted `surface-subtle`
 *   with a divider on its right; its stage columns alternate white and `surface-subtle`, the
 *   focused stage's column `accent-tint`. A top-level department in semibold, a sub-department
 *   (at any depth) one indent in, medium. A line between rows, a stronger one where a group of
 *   departments starts. A parent without processes of its own is a slim white heading row. The
 *   management and support bands are grey (`lane-capability`), „Nicht zugeordnet“
 *   `surface-subtle`, never dashed.
 * - **Cards:** 11.5px semibold names on up to three lines, never hyphenated. While a process is
 *   selected (`ProcessRole`): the selection with a 2px `accent-line` border, its predecessors
 *   white with a 1.5px `text` border and the tag „← Vorgänger“, its follow-ups on `accent-tint`
 *   with a 1.5px `accent-line` border and „Nachfolger →“, the processes a hint names on
 *   `info-card` with „Hinweis“ (never dashed: dashes are manual transfer's), every other card
 *   faded. Lightness and the tag tell them apart, never colour alone. Without a selection a card
 *   with hints shows their count („1 Hinweis“).
 * - **Chips:** a band's management or support process, its name on one line.
 * - **„Einfärben nach“** (#402): a card or chip whose value has a palette colour (the colour
 *   profile's, else Standard's: `useCanvasColours`) takes the palette's tint and border in its
 *   default and faded looks, `data-palette` and the value in its title; the looks of a selection
 *   (selected, predecessor, follow-up, hint) stay as they are, so the colouring never hides them.
 *
 * The sizes come from the layout (`packages/views/src/layout/process-map-columns.ts`).
 */
import {
  PROCESS_CARD_LINE_HEIGHT,
  PROCESS_CARD_LINES,
  PROCESS_CARD_SIZE,
  PROCESS_CHIP_PADDING_X,
  PROCESS_CHIP_SIZE,
  PROCESS_MAP_HEADING_HEIGHT,
  PROCESS_MAP_LABEL_INDENT,
  PROCESS_MAP_LABEL_INSET,
  PROCESS_MAP_LABEL_SIZE,
  PROCESS_MAP_LABEL_TOP,
  PROCESS_MAP_META_SIZE,
  PROCESS_MAP_STAGE_HEIGHT,
  PROCESS_MAP_STAGE_POINT,
  PROCESS_MAP_STAGE_TOP,
  type ViewStageTarget,
} from "@c4visual/views";
import { Handle, type NodeProps, Position } from "@xyflow/react";
import { memo, type ReactNode } from "react";
import { CommentIcon } from "../bpmn/task-overlay";
import { Badges } from "./badges";
import { facetColour, PALETTE_CLASSES, useCanvasColours } from "./palette";
import type { ProcessRole } from "./process-map";
import { propertyText } from "./property";
import type { ElementFlowNode, GroupFlowNode } from "./to-flow";
import { useTranslate } from "./use-translate";
import { cx, labelText, type Translate } from "./vocabulary";

/**
 * A stage head's tooltip: the stage's name, then its target, one line each (spec 1.4): „Erwartet:
 * ERP, CRM“, „Gemieden: Tabellenkalkulation“ (categories by their `enums:systemCategory` label,
 * systems by name), then the guidelines.
 */
export function stageTargetTitle(
  name: string,
  target: ViewStageTarget | undefined,
  t: Translate,
): string {
  if (target === undefined) return name;
  const category = (value: string) =>
    t(`systemCategory.${value}`, { ns: "enums", defaultValue: value });
  const line = (
    key: "expects" | "avoids",
    categories: readonly string[],
    systems: readonly string[],
  ) =>
    categories.length + systems.length === 0
      ? []
      : [
          t(`views.processMap.stageTarget.${key}`, {
            targets: [...categories.map(category), ...systems].join(", "),
          }),
        ];
  return [
    name,
    ...line("expects", target.expectsCategories, target.expectsSystems),
    ...line("avoids", target.avoidsCategories, target.avoidsSystems),
    ...target.guidelines,
  ].join("\n");
}

/** Invisible connection points; the lines follow the layout's routes. */
function Handles(): ReactNode {
  return (
    <>
      <Handle type="target" position={Position.Top} isConnectable={false} />
      <Handle type="source" position={Position.Bottom} isConnectable={false} />
    </>
  );
}

/** A card's look per role; the default is a white card. */
const CARD_LOOK: Readonly<Record<ProcessRole | "default", string>> = {
  default: "border border-border-control bg-surface hover:border-connector",
  selected: "border-2 border-accent-line bg-surface shadow-[0_2px_8px_var(--color-shadow)]",
  predecessor: "border-[1.5px] border-text bg-surface",
  followUp: "border-[1.5px] border-accent-line bg-accent-tint",
  hint: "border border-info-card-border bg-info-card",
  faded: "border border-border-control bg-surface opacity-[0.42]",
};

/** The card's side padding per border width: the name keeps its place in every role. */
const CARD_PADDING: Readonly<Record<ProcessRole | "default", number>> = {
  default: 7,
  selected: 6,
  predecessor: 6.5,
  followUp: 6.5,
  hint: 7,
  faded: 7,
};

/** A tag on the card's top edge: what the card is to the selection, or its hint count. */
const TAG_LOOK = {
  predecessor: "bg-text text-surface",
  followUp: "bg-accent-fill text-on-accent",
  hint: "border border-info-card-border bg-info-card text-info-text",
  count: "border border-info-card-border bg-surface text-info-text",
} as const;

export const ProcessCardNode = memo(function ProcessCardNode({
  data,
}: NodeProps<ElementFlowNode>): ReactNode {
  const t = useTranslate();
  const { node, badges } = data;
  const role = data.processRole;
  // A stage focus fades the cards off it, as a selection fades the unrelated ones.
  const look = role ?? (node.emphasis === "context" ? "faded" : "default");
  // „Einfärben nach“ tints only the default and faded looks: a selection's roles keep theirs.
  const canvasColours = useCanvasColours();
  const facet = node.propertyFacet;
  const colour =
    facet === undefined || (look !== "default" && look !== "faded")
      ? undefined
      : facetColour(facet, canvasColours);
  const title = facet === undefined ? node.label : `${node.label} · ${propertyText(facet, t)}`;
  const tag =
    role === "predecessor" || role === "followUp" || role === "hint"
      ? { look: TAG_LOOK[role], text: t(`canvas.processMap.tag.${role}`) }
      : role === undefined && (data.hintCount ?? 0) > 0
        ? {
            look: TAG_LOOK.count,
            text: t("views.processMap.hintCount", { count: data.hintCount ?? 0 }),
          }
        : undefined;
  const chip = data.chip === true;
  return (
    <div
      className={cx(
        "relative flex size-full cursor-pointer items-center rounded-lg font-sans text-text transition-opacity",
        colour === undefined
          ? CARD_LOOK[look]
          : cx(
              "border",
              PALETTE_CLASSES[colour].border,
              PALETTE_CLASSES[colour].fill,
              look === "faded" && "opacity-[0.42]",
            ),
      )}
      data-process-card=""
      data-process-role={role}
      data-palette={colour}
      data-process-chip={chip ? "" : undefined}
      data-emphasis={node.emphasis}
      style={{
        paddingInline: chip
          ? PROCESS_CHIP_PADDING_X - (role === "selected" ? 1 : 0)
          : CARD_PADDING[look],
      }}
    >
      <Handles />
      {chip ? (
        <span
          className="block truncate font-medium"
          style={{ fontSize: PROCESS_CHIP_SIZE }}
          title={title}
        >
          {node.label}
        </span>
      ) : (
        <span
          className="block overflow-hidden font-semibold"
          style={{
            fontSize: PROCESS_CARD_SIZE,
            lineHeight: `${PROCESS_CARD_LINE_HEIGHT}px`,
            display: "-webkit-box",
            WebkitLineClamp: PROCESS_CARD_LINES,
            WebkitBoxOrient: "vertical",
            hyphens: "manual",
          }}
          title={title}
        >
          {node.label}
        </span>
      )}
      {tag !== undefined && (
        <span
          className={cx(
            "absolute -top-2 right-1.5 whitespace-nowrap rounded px-1.5 font-semibold text-[11px] leading-4",
            tag.look,
          )}
          data-process-tag=""
        >
          {tag.text}
        </span>
      )}
      {badges.length > 0 && <Badges badges={badges} className="absolute -top-2.5 left-2" />}
      {(data.commentCount ?? 0) > 0 && (
        // Open comments (ADR-0044) on the bottom edge, away from the tags; the count is also in
        // the card's accessible name.
        <span
          aria-hidden="true"
          className="absolute right-1.5 -bottom-2 inline-flex items-center gap-0.5 rounded border border-border-control bg-surface px-1 font-semibold text-[11px] text-text-2 leading-4"
          data-process-comments=""
        >
          <CommentIcon />
          {data.commentCount}
        </span>
      )}
    </div>
  );
});

/** A stage head: an arrow in the header row, its notch over the point of the one before. */
export const ProcessStageNode = memo(function ProcessStageNode({
  data,
  selected,
}: NodeProps<GroupFlowNode>): ReactNode {
  const t = useTranslate();
  const { group, badges } = data;
  const first = data.stageIndex === 0;
  const focus = group.emphasis === "focus" || selected === true;
  return (
    <div className="relative size-full font-sans" data-group-kind={group.kind}>
      <Handles />
      <div
        className={cx(
          "absolute flex cursor-pointer items-center pr-2 pl-5 font-semibold text-[12.5px] leading-tight",
          focus ? "bg-accent-fill text-on-accent" : "bg-track text-text-2",
          group.emphasis === "context" && "opacity-[0.42]",
        )}
        style={{
          top: data.stageTop ?? PROCESS_MAP_STAGE_TOP,
          height: PROCESS_MAP_STAGE_HEIGHT,
          left: first ? PROCESS_MAP_STAGE_POINT : -2,
          right: data.stageLast === true ? 8 : -PROCESS_MAP_STAGE_POINT,
          clipPath:
            "polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)",
        }}
        data-stage-focus={focus ? "" : undefined}
        data-stage-target={group.stageTarget === undefined ? undefined : ""}
        title={stageTargetTitle(labelText(group.label, t), group.stageTarget, t)}
      >
        <span className="truncate">{labelText(group.label, t)}</span>
      </div>
      {badges.length > 0 && (
        // On the arrow's top edge, as a card's tag: the layout gives the header the room.
        <Badges
          badges={badges}
          className="absolute left-5"
          style={{ top: (data.stageTop ?? PROCESS_MAP_STAGE_TOP) - 14 }}
        />
      )}
    </div>
  );
});

/** A row's surface and its top line, per kind. */
const LANE_LOOK = {
  managementBand: "bg-lane-capability",
  supportBand: "bg-lane-capability",
  unplaced: "bg-surface-subtle",
  department: "bg-surface",
} as const;

/**
 * A row of the grid (see the module comment): a department row with its head and its stage
 * columns, a heading row, a band or „Nicht zugeordnet“.
 */
export const ProcessLaneNode = memo(function ProcessLaneNode({
  data,
}: NodeProps<GroupFlowNode>): ReactNode {
  const t = useTranslate();
  const { group, badges } = data;
  const lane = data.lane;
  const kind = lane?.kind ?? "department";
  const name = labelText(group.label, t);
  const heading = lane?.heading === true;
  const swimlane = kind === "department" && !heading;
  const strong = lane?.groupStart !== false;
  // A titled row: the group's heading strip on top, the department's own swimlane below it.
  const titled = swimlane && lane?.titled === true;
  const head = titled ? PROCESS_MAP_HEADING_HEIGHT : 0;
  const sub = swimlane && ((lane?.depth ?? 0) > 0 || titled);
  return (
    <div
      className={cx(
        "relative size-full overflow-hidden border-t font-sans",
        LANE_LOOK[kind],
        strong ? "border-border-control" : "border-border",
      )}
      data-group-kind={group.kind}
      data-lane-kind={kind}
      data-lane-heading={heading ? "" : undefined}
    >
      <Handles />
      {swimlane &&
        lane?.columns.map((column, index) =>
          index === lane.focus || index % 2 === 1 ? (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: the columns are the stages in order
              key={index}
              aria-hidden="true"
              className={cx(
                "absolute bottom-0",
                index === lane.focus ? "bg-accent-tint" : "bg-surface-subtle",
              )}
              style={{ top: head, left: column.x, width: column.width }}
              data-stage-column={index === lane.focus ? "focus" : ""}
            />
          ) : null,
        )}
      {swimlane && (
        <div
          aria-hidden="true"
          className="absolute bottom-0 left-0 border-border-control border-r bg-surface-subtle"
          style={{ top: head, width: lane?.labelWidth }}
          data-lane-head=""
        />
      )}
      {titled && (
        <div
          className="absolute inset-x-0 top-0 flex items-center border-border border-b bg-surface font-semibold text-text leading-[18px]"
          style={{
            height: head,
            paddingLeft: PROCESS_MAP_LABEL_INSET,
            fontSize: PROCESS_MAP_LABEL_SIZE,
          }}
          data-lane-title=""
        >
          <span className="truncate" style={{ maxWidth: lane?.nameWidth }}>
            {name}
          </span>
        </div>
      )}
      <div
        className={cx(
          "absolute flex min-w-0 flex-col",
          swimlane ? undefined : "inset-y-0 justify-center",
        )}
        style={{
          top: swimlane ? head + PROCESS_MAP_LABEL_TOP : undefined,
          left: PROCESS_MAP_LABEL_INSET + (sub ? PROCESS_MAP_LABEL_INDENT : 0),
          width: lane?.nameWidth,
        }}
      >
        <span
          className={cx(
            "truncate leading-[18px]",
            sub
              ? "font-medium text-text-2"
              : swimlane || heading
                ? "font-semibold text-text"
                : "font-semibold text-text-2",
          )}
          style={{ fontSize: PROCESS_MAP_LABEL_SIZE }}
          title={name}
        >
          {name}
        </span>
        {kind === "unplaced" && lane?.meta !== undefined && (
          <span
            className="truncate text-text-muted leading-4"
            style={{ fontSize: PROCESS_MAP_META_SIZE }}
          >
            {lane.meta}
          </span>
        )}
        <Badges badges={badges} />
      </div>
      {(kind === "managementBand" || kind === "supportBand") && lane?.meta !== undefined && (
        <span
          className="absolute inset-y-0 flex items-center text-text-muted"
          style={{
            left: (lane.columns[0]?.x ?? lane.labelWidth) + 10,
            fontSize: PROCESS_MAP_META_SIZE,
          }}
        >
          {lane.meta}
        </span>
      )}
    </div>
  );
});
