/**
 * The process map's nodes (ADR-0043 §9), as the approved design „Prozesslandkarte –
 * Feinschliff“ draws them, in the app's tokens for light and dark:
 *
 * - **Stage headers:** arrow-shaped column heads on `track`; the focused stage on `accent-fill`
 *   with `on-accent` text. A click focuses the stage (the page decides).
 * - **Rows:** a lane on `lane` with the department's name in the label column, a sub-department
 *   indented with its „Teil von …“ line; „Nicht zugeordnet“ on `surface-subtle`.
 * - **Cards:** 12px semibold names on up to three lines. While a process is selected
 *   (`ProcessRole`): the selection with a 2px `accent-line` border, its predecessors white with a
 *   1.5px `text` border and the tag „← Vorgänger“, its follow-ups on `accent-tint` with a 1.5px
 *   `accent-line` border and „Nachfolger →“, the processes a hint names on `info-card` with
 *   „Hinweis“ (never dashed: dashes are manual transfer's), every other card faded. Lightness and
 *   the tag tell them apart, never colour alone. Without a selection a card with hints shows
 *   their count („1 Hinweis“).
 *
 * The sizes come from the layout (`packages/views/src/layout/process-map-columns.ts`).
 */
import {
  PROCESS_CARD_LINE_HEIGHT,
  PROCESS_CARD_LINES,
  PROCESS_CARD_PADDING_X,
  PROCESS_CARD_SIZE,
  PROCESS_MAP_LABEL_INDENT,
  PROCESS_MAP_LABEL_INSET,
  PROCESS_MAP_LABEL_SIZE,
  PROCESS_MAP_META_SIZE,
} from "@c4visual/views";
import { Handle, type NodeProps, Position } from "@xyflow/react";
import { memo, type ReactNode } from "react";
import { Badges } from "./badges";
import type { ProcessRole } from "./process-map";
import type { ElementFlowNode, GroupFlowNode } from "./to-flow";
import { useTranslate } from "./use-translate";
import { cx, labelText } from "./vocabulary";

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
  selected: "border-2 border-accent-line bg-surface shadow-[0_2px_10px_var(--color-shadow)]",
  predecessor: "border-[1.5px] border-text bg-surface",
  followUp: "border-[1.5px] border-accent-line bg-accent-tint",
  hint: "border border-info-card-border bg-info-card",
  faded: "border border-border-control bg-surface opacity-[0.42]",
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
  const tag =
    role === "predecessor" || role === "followUp" || role === "hint"
      ? { look: TAG_LOOK[role], text: t(`canvas.processMap.tag.${role}`) }
      : role === undefined && (data.hintCount ?? 0) > 0
        ? {
            look: TAG_LOOK.count,
            text: t("views.processMap.hintCount", { count: data.hintCount ?? 0 }),
          }
        : undefined;
  return (
    <div
      className={cx(
        "relative size-full cursor-pointer rounded-lg font-sans text-text transition-opacity",
        CARD_LOOK[look],
      )}
      data-process-role={role}
      data-emphasis={node.emphasis}
      style={{
        padding: `${role === "selected" ? 6 : 7}px ${PROCESS_CARD_PADDING_X - (role === "selected" ? 1 : 0)}px`,
      }}
    >
      <Handles />
      <span
        className="block overflow-hidden break-words font-semibold"
        style={{
          fontSize: PROCESS_CARD_SIZE,
          lineHeight: `${PROCESS_CARD_LINE_HEIGHT}px`,
          display: "-webkit-box",
          WebkitLineClamp: PROCESS_CARD_LINES,
          WebkitBoxOrient: "vertical",
        }}
        title={node.label}
      >
        {node.label}
      </span>
      {tag !== undefined && (
        <span
          className={cx(
            "absolute -top-[9px] right-1.5 whitespace-nowrap rounded px-1.5 font-semibold text-[11px] leading-4",
            tag.look,
          )}
          data-process-tag=""
        >
          {tag.text}
        </span>
      )}
      {badges.length > 0 && <Badges badges={badges} className="absolute -top-2.5 left-2" />}
    </div>
  );
});

/** A stage header: an arrow reaching into the gap after it and back over the one before. */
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
          "absolute inset-y-0 flex cursor-pointer items-center pr-2 pl-5 font-semibold text-[12.5px] leading-tight",
          focus ? "bg-accent-fill text-on-accent" : "bg-track text-text-2",
          group.emphasis === "context" && "opacity-[0.42]",
        )}
        style={{
          left: first ? 0 : -6,
          right: -6,
          clipPath:
            "polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)",
        }}
        data-stage-focus={focus ? "" : undefined}
      >
        <span className="truncate">{labelText(group.label, t)}</span>
      </div>
      {badges.length > 0 && <Badges badges={badges} className="absolute -top-3 left-2" />}
    </div>
  );
});

/** A row: its name in the label column, a sub-department indented under its parent. */
export const ProcessLaneNode = memo(function ProcessLaneNode({
  data,
}: NodeProps<GroupFlowNode>): ReactNode {
  const t = useTranslate();
  const { group, badges } = data;
  const lane = data.lane;
  const depth = lane?.depth ?? 0;
  const name = labelText(group.label, t);
  return (
    <div
      className={cx(
        "relative size-full rounded-lg border border-border font-sans",
        group.kind === "unplaced" ? "bg-surface-subtle" : "bg-lane",
      )}
      data-group-kind={group.kind}
    >
      <Handles />
      <div
        className="absolute top-2.5 flex min-w-0 flex-col"
        style={{
          left: PROCESS_MAP_LABEL_INSET + depth * PROCESS_MAP_LABEL_INDENT,
          width: lane?.labelWidth,
        }}
      >
        <span
          className={cx(
            "truncate leading-5",
            depth > 0 ? "font-medium" : "font-semibold",
            group.kind === "department" ? "text-text" : "text-text-2",
          )}
          style={{ fontSize: PROCESS_MAP_LABEL_SIZE }}
          title={name}
        >
          {name}
        </span>
        {lane?.meta !== undefined && (
          <span
            className="truncate text-text-muted leading-4"
            style={{ fontSize: PROCESS_MAP_META_SIZE }}
          >
            {lane.meta}
          </span>
        )}
        <Badges badges={badges} />
      </div>
    </div>
  );
});
