import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { SEVERITY_CHIP, SeverityIcon } from "../shared/severity";
import { BPMN_CHANGE_KINDS, type BpmnElementKind, type BpmnTaskOverlay } from "./overlay-model";
import type { BpmnChangeKind, BpmnFindingSeverity, BpmnTaskFinding } from "./types";

/** System badge: accent chip, 12px, 4px radius (docs/design/README.md). */
export const systemChipClass =
  "inline-block max-w-full whitespace-normal [overflow-wrap:anywhere] rounded-sm bg-accent-tint px-1.5 text-xs leading-4 font-semibold text-accent";

/** Size and layout of the BPMN chips (16px rows); the colours come from `SEVERITY_CHIP`. */
const chipClass = "items-center gap-1 rounded-sm border px-1.5 text-xs leading-4 font-semibold";

/** "Not linked" marker: info chip with an icon and text, never colour alone (C4V-PR-004 is info). */
export const unmappedChipClass = `inline-flex shrink-0 ${chipClass} ${SEVERITY_CHIP.info}`;

/**
 * Finding chips: icon and text in the severity's chip colours (`SEVERITY_CHIP`, shared with the
 * canvas badges). Long labels truncate; the full text is in the task's description.
 */
export const findingChipClass: Readonly<Record<BpmnFindingSeverity, string>> = {
  error: `inline-flex min-w-0 ${chipClass} ${SEVERITY_CHIP.error}`,
  warning: `inline-flex min-w-0 ${chipClass} ${SEVERITY_CHIP.warning}`,
  info: `inline-flex min-w-0 ${chipClass} ${SEVERITY_CHIP.info}`,
};

/**
 * Change chips (the proposal review, ProcessReview design): neutral `track` / `text-2`, without a
 * border and never shrinking, so a change is never cut off; changes are not findings.
 */
export const changeChipClass =
  "inline-flex shrink-0 items-center rounded-sm bg-track px-1.5 text-xs leading-4 font-semibold text-text-2";

/**
 * The chip words of the change kinds ("neu", "umbenannt", "Typ geändert", "verschoben", "neu
 * verknüpft").
 */
const CHANGE_KEY = {
  added: "bpmn.change.added",
  renamed: "bpmn.change.renamed",
  retyped: "bpmn.change.retyped",
  moved: "bpmn.change.moved",
  relinked: "bpmn.change.relinked",
} as const satisfies Record<BpmnChangeKind, string>;

/**
 * The open-comment chip (ADR-0044): neutral like a change chip, a speech bubble and the count.
 * `data-export-skip`: comments are app data, an export shows the model only.
 */
export const commentChipClass =
  "inline-flex shrink-0 items-center gap-0.5 rounded-sm border border-border-control bg-surface px-1 text-xs leading-4 font-semibold text-text-2";

/** Speech bubble: open comments on the step. */
export function CommentIcon(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      className={iconClass}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2Z" />
    </svg>
  );
}

/** The translated severity words (shared `diagnostics.severity.*`). */
const SEVERITY_KEY = {
  error: "diagnostics.severity.error",
  warning: "diagnostics.severity.warning",
  info: "diagnostics.severity.info",
} as const satisfies Record<BpmnFindingSeverity, string>;

/** The element kinds the modeler states in a focus button's description. */
const KIND_KEY = {
  task: "bpmn.kind.task",
  subProcess: "bpmn.kind.subProcess",
  event: "bpmn.kind.event",
  gateway: "bpmn.kind.gateway",
  pool: "bpmn.kind.pool",
  lane: "bpmn.kind.lane",
} as const satisfies Record<BpmnElementKind, string>;

/** Names of unnamed elements in the modeler; an unnamed task stays an "unnamed step". */
const UNNAMED_KEY = {
  task: "bpmn.unnamed",
  subProcess: "bpmn.unnamedKind.subProcess",
  event: "bpmn.unnamedKind.event",
  gateway: "bpmn.unnamedKind.gateway",
  pool: "bpmn.unnamedKind.pool",
  lane: "bpmn.unnamedKind.lane",
} as const satisfies Record<BpmnElementKind, string>;

const iconClass = "size-3 shrink-0";

/** Allow a small overhang beyond the task on both badge groups. */
const rowWidth = "max-w-[calc(100%+1.5rem)]";

/** Changes, findings and the unmapped marker share one compact row above the systems. */
const rowClass = "flex max-w-full items-center gap-1 overflow-hidden whitespace-nowrap";

/** Wrap whole chips and allow individual names to span lines within the task width. */
const systemsClass = "flex min-w-0 max-w-full flex-wrap items-start gap-x-1 gap-y-0.5";

/** Open eye: the task reads the data. */
export function ReadIcon(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      className={iconClass}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8Z" />
      <circle cx="8" cy="8" r="2" />
    </svg>
  );
}

/** Pencil: the task writes the data. */
export function WriteIcon(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      className={iconClass}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10.5 2.5 13.5 5.5 5.5 13.5H2.5V10.5Z" />
      <path d="M8.5 4.5 11.5 7.5" />
    </svg>
  );
}

function FindingChip({ finding }: { readonly finding: BpmnTaskFinding }): ReactNode {
  return (
    <span
      className={findingChipClass[finding.severity]}
      data-severity={finding.severity}
      data-code={finding.code}
    >
      <SeverityIcon severity={finding.severity} />
      <span className="truncate">{finding.label}</span>
    </span>
  );
}

export interface TaskOverlayProps {
  readonly overlay: BpmnTaskOverlay;
  readonly highlighted: boolean;
  /** Keyboard focus entered the task. */
  readonly onEnter: (id: string) => void;
  /** Keyboard focus left the task. */
  readonly onLeave: (id: string) => void;
  readonly onSelect: (id: string) => void;
  /**
   * The modeler, where every element has a focus button: an unnamed element is named by its kind
   * ("Unnamed lane"), and the description starts with the kind, so lane "Versand" and task
   * "Versand" differ. Default `false` (BpmnView: tasks and DSL steps, "Unnamed step").
   */
  readonly kinds?: boolean;
  /**
   * What the diagram is compared with (`BpmnViewProps.changes.against`), for the description of a
   * changed task; absent without `changes`.
   */
  readonly changesAgainst?: string;
  /**
   * Shows the system chips and the read and write data lines (default `true`). BpmnView leaves
   * them out below `BPMN_DETAIL_MIN_ZOOM`; findings, change chips, the "not linked" marker
   * and the description stay.
   */
  readonly details?: boolean;
  readonly showSystemNames?: boolean | undefined;
}

/**
 * The overlay of one task, rendered into a box of the task's size: change chips, findings and the
 * "not linked" marker and, below them, systems above the task, read and written data below, and a
 * transparent focus target on the task itself. The badges are hidden from assistive technology;
 * the focus target carries the same content as its description. Pointer events pass through to
 * the diagram, which reports hover and click.
 */
export function TaskOverlay({
  overlay,
  highlighted,
  onEnter,
  onLeave,
  onSelect,
  kinds = false,
  changesAgainst,
  details = true,
  showSystemNames,
}: TaskOverlayProps) {
  const { t } = useTranslation("ui");
  const id = useId();
  const kind = kinds ? overlay.kind : undefined;
  const changes = overlay.changes.map((change) => t(CHANGE_KEY[change]));
  const description = [
    kind === undefined ? "" : t(KIND_KEY[kind]),
    changes.length === 0
      ? ""
      : t("bpmn.change.describe", { against: changesAgainst ?? "", changes: changes.join(", ") }),
    ...overlay.findings.map((finding) =>
      t("bpmn.describe.finding", {
        severity: t(SEVERITY_KEY[finding.severity]),
        label: finding.label,
      }),
    ),
    overlay.unmapped ? t("bpmn.unmapped") : "",
    overlay.comments > 0 ? t("bpmn.comments", { count: overlay.comments }) : "",
    showSystemNames === false ? "" : overlay.systems.join(", "),
    overlay.reads.length > 0 ? t("bpmn.describe.reads", { data: overlay.reads.join(", ") }) : "",
    overlay.writes.length > 0 ? t("bpmn.describe.writes", { data: overlay.writes.join(", ") }) : "",
  ].filter((part) => part !== "");
  const systems = (showSystemNames ?? details) ? overlay.systems : [];
  const top =
    overlay.changes.length > 0 ||
    overlay.findings.length > 0 ||
    overlay.unmapped ||
    overlay.comments > 0;
  const reads = details ? overlay.reads : [];
  const writes = details ? overlay.writes : [];

  return (
    <>
      {top || systems.length > 0 ? (
        <div
          aria-hidden="true"
          className={`absolute bottom-full left-0 mb-1 flex w-max ${rowWidth} flex-col items-start gap-0.5`}
        >
          {top ? (
            <div className={rowClass} data-row="findings">
              {overlay.comments > 0 ? (
                <span className={commentChipClass} data-chip="comments" data-export-skip="">
                  <CommentIcon />
                  {overlay.comments}
                </span>
              ) : null}
              {overlay.changes.map((change, index) => (
                <span key={change} className={changeChipClass} data-change={change}>
                  {changes[index]}
                </span>
              ))}
              {overlay.findings.map((finding) => (
                <FindingChip key={`${finding.severity} ${finding.label}`} finding={finding} />
              ))}
              {overlay.unmapped ? (
                // Alone the full info chip; next to a finding or a change chip only its icon, so
                // the row never cuts it off. The text is in the description and the legend.
                <span className={unmappedChipClass} data-chip="unmapped">
                  <SeverityIcon severity="info" />
                  {overlay.findings.length > 0 || overlay.changes.length > 0
                    ? null
                    : t("bpmn.unmapped")}
                </span>
              ) : null}
            </div>
          ) : null}
          {systems.length > 0 ? (
            <div className="max-w-full" data-row="systems">
              <span className={systemsClass} data-chip="systems">
                {systems.map((label, index) => (
                  <span
                    // biome-ignore lint/suspicious/noArrayIndexKey: labels may repeat; the list is static per render
                    key={index}
                    className={systemChipClass}
                  >
                    {label}
                  </span>
                ))}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
      <button
        type="button"
        aria-label={overlay.name ?? t(UNNAMED_KEY[kind ?? "task"])}
        aria-describedby={description.length > 0 ? `${id}-description` : undefined}
        aria-current={highlighted ? "true" : undefined}
        data-bpmn-id={overlay.id}
        className="pointer-events-none absolute inset-0 rounded-[10px] bg-transparent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-line"
        onFocus={() => onEnter(overlay.id)}
        onBlur={() => onLeave(overlay.id)}
        onClick={() => onSelect(overlay.id)}
      />
      {description.length > 0 ? (
        <span id={`${id}-description`} hidden>
          {description.join("; ")}
        </span>
      ) : null}
      {reads.length > 0 || writes.length > 0 ? (
        <div
          aria-hidden="true"
          className={`absolute top-full left-0 mt-1 flex w-max ${rowWidth} flex-col text-xs leading-4 text-text-3`}
          data-lines="data"
        >
          {reads.length > 0 ? <DataLine icon={<ReadIcon />} labels={reads} /> : null}
          {writes.length > 0 ? <DataLine icon={<WriteIcon />} labels={writes} /> : null}
        </div>
      ) : null}
    </>
  );
}

function DataLine(props: { icon: ReactNode; labels: readonly string[] }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      {props.icon}
      <span className="truncate">{props.labels.join(", ")}</span>
    </span>
  );
}

export interface BpmnLegendProps {
  readonly showSystemNames?: boolean | undefined;
  /** Severities of the findings the diagram shows; each gets a sample chip, most severe first. */
  readonly severities: readonly BpmnFindingSeverity[];
  /**
   * What changed elements are compared with (`BpmnViewProps.changes.against`): the legend starts
   * with the change chips and "geändert gegenüber <against>: Chip und dunkler Rand".
   */
  readonly changesAgainst?: string;
  /** Some step has open comments (ADR-0044): the legend names the comment chip. */
  readonly comments?: boolean;
}

/** Legend of the badge and marker styles, shown below the diagram. */
export function BpmnLegend({
  severities,
  changesAgainst,
  showSystemNames = true,
  comments = false,
}: BpmnLegendProps) {
  const { t } = useTranslation("ui");
  return (
    <ul
      aria-label={t("bpmn.legend.label")}
      className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 text-xs leading-4 text-text-3"
    >
      {changesAgainst === undefined ? null : (
        <li className="flex flex-wrap items-center gap-1" data-legend="changes">
          {BPMN_CHANGE_KINDS.map((change) => (
            <span key={change} className={changeChipClass} data-change={change}>
              {t(CHANGE_KEY[change])}
            </span>
          ))}
          <span>{t("bpmn.change.legend", { against: changesAgainst })}</span>
        </li>
      )}
      {showSystemNames && (
        <li>
          <span className={systemChipClass}>{t("bpmn.legend.system")}</span>
        </li>
      )}
      <li className="flex items-center gap-1">
        <ReadIcon />
        {t("bpmn.access.read")}
      </li>
      <li className="flex items-center gap-1">
        <WriteIcon />
        {t("bpmn.access.write")}
      </li>
      <li>
        <span className={unmappedChipClass}>
          <SeverityIcon severity="info" />
          {t("bpmn.unmapped")}
        </span>
      </li>
      {comments ? (
        <li className="flex items-center gap-1" data-legend="comments" data-export-skip="">
          <span className={commentChipClass}>
            <CommentIcon />
          </span>
          {t("bpmn.legend.comments")}
        </li>
      ) : null}
      {severities.map((severity) => (
        <li key={severity}>
          <span className={findingChipClass[severity]} data-severity={severity}>
            <SeverityIcon severity={severity} />
            {t(SEVERITY_KEY[severity])}
          </span>
        </li>
      ))}
    </ul>
  );
}
