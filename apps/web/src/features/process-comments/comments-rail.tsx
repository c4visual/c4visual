/**
 * „Kommentare“ on the process page (ADR-0044, #450): a rail beside the Flow panel, so a remark is
 * noted without scrolling away from the diagram. Open, it shows „Kommentare (n)“ (n open), the
 * quick entry on top (on the step clicked on the diagram, „Bezug“ switches to the process; else on
 * the process), then the comments with „Offene | Alle“. A step comment names its step as a button
 * that shows that step on the page. Collapsed, it is a narrow strip with the open count and the
 * button that opens it; it starts so, and the diagram fits on first view, until this browser
 * opened it (`c4v.processComments.rail`, the last choice wins). In a
 * window narrower than 1280px the rail wraps below the Flow panel (`CommentsRow`).
 * Shown on `main` only; the page passes the comments it loaded once for the rail, the step
 * markers and the step details.
 */
import type { ProcessComment } from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { MessageSquareIcon, PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readPreference, writePreference } from "../../preferences/storage";
import { PanelMessage, Segmented } from "../views/ui/panel";
import { COMMENT_SELECT, CommentEntry } from "./comment-entry";
import { CommentThread } from "./comment-thread";

type Shown = "open" | "all";

/**
 * The rail's preference key (`c4v.processComments.rail`), per browser: collapsed unless opened,
 * so the diagram has the Flow panel's whole width on first view (owner, #450).
 */
const RAIL_PREFERENCE = "processComments.rail";
const COLLAPSED = "collapsed";
const OPEN = "open";

/** Whether the rail starts open: only once this browser opened it (and left it open). */
export function loadCommentsRailOpen(): boolean {
  return readPreference(RAIL_PREFERENCE) === OPEN;
}

export function saveCommentsRailOpen(open: boolean): void {
  writePreference(RAIL_PREFERENCE, open ? OPEN : COLLAPSED);
}

/**
 * The Flow panel and the rail side by side from a window width of 80rem (1280px: beside the
 * expanded navigation the diagram keeps about 600px next to the 360px rail), the rail below the
 * Flow panel in a narrower window. A media query, not a container query: a query container
 * would contain the presented diagram, which is `position: fixed` over the whole screen.
 */
export function CommentsRow(props: { readonly flow: ReactNode; readonly rail: ReactNode }) {
  return (
    <div
      data-comments-row=""
      className="flex flex-col gap-[inherit] min-[80rem]:flex-row min-[80rem]:items-stretch"
    >
      <div className="flex min-w-0 flex-col min-[80rem]:flex-1">{props.flow}</div>
      {props.rail}
    </div>
  );
}

const RAIL_BUTTON =
  "inline-flex size-8 flex-none cursor-pointer items-center justify-center rounded-lg border border-border-control bg-surface text-text-2 hover:bg-surface-subtle";

export function ProcessCommentsRail(props: {
  readonly process: ProcessKey;
  readonly comments: readonly ProcessComment[] | undefined;
  readonly failed: boolean;
  /** The step clicked on the diagram or in the step list, if any: the entry's default target. */
  readonly step?: { readonly id: string; readonly name: string };
  /** The step's display name, for a step comment's anchor. */
  readonly stepName: (step: string) => string | undefined;
  /** Shows the step on the page (its details and highlight); absent: the anchor is text. */
  readonly onSelectStep?: (step: string) => void;
  readonly mayWrite: boolean;
  /** After the rail opened or collapsed: the page fits the diagram to its new width. */
  readonly onToggle?: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(loadCommentsRailOpen);
  const [shown, setShown] = useState<Shown>("open");
  // The step whose comment the user turned to the process („Bezug“): another step starts on it.
  const [processFor, setProcessFor] = useState<string | undefined>(undefined);
  // The toggle that replaces the one just pressed takes the focus; on mount nothing does.
  const toggled = useRef(false);
  const toggleButton = useCallback((button: HTMLButtonElement | null) => {
    if (button === null || !toggled.current) return;
    toggled.current = false;
    button.focus();
  }, []);
  const toggle = () => {
    toggled.current = true;
    saveCommentsRailOpen(!open);
    setOpen(!open);
    props.onToggle?.(!open);
  };

  const comments = props.comments ?? [];
  const openComments = comments.filter((comment) => comment.state === "open");
  const count = props.comments === undefined ? undefined : openComments.length;
  const listed = shown === "open" ? openComments : comments;
  const title = t("explore.comments.title");

  if (!open) {
    const label =
      count === undefined
        ? t("explore.comments.rail.expand")
        : t("explore.comments.rail.expandCount", { count });
    return (
      <section
        aria-label={title}
        data-process-comments=""
        data-comments-rail="collapsed"
        className="box-border min-w-0 rounded-xl border border-border bg-surface p-[7px] min-[80rem]:w-12 min-[80rem]:flex-none"
      >
        <button
          ref={toggleButton}
          type="button"
          aria-expanded={false}
          aria-label={label}
          title={label}
          onClick={toggle}
          className="flex w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-text-2 hover:bg-surface-subtle min-[80rem]:flex-col min-[80rem]:px-0"
        >
          <PanelRightOpenIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          <span aria-hidden="true" className="font-semibold text-sm min-[80rem]:hidden">
            {title}
          </span>
          {count !== undefined && (
            <span
              aria-hidden="true"
              data-open-comments={count}
              className={
                count > 0
                  ? "inline-flex items-center gap-1 font-semibold text-accent text-xs"
                  : "inline-flex items-center gap-1 text-text-3 text-xs"
              }
            >
              <MessageSquareIcon className="size-3.5" strokeWidth={1.8} />
              {count}
            </span>
          )}
        </button>
      </section>
    );
  }

  const onStep = props.step !== undefined && processFor !== props.step.id;
  const target = onStep ? props.step : undefined;
  const bodyId = `${id}-body`;
  return (
    <section
      aria-label={title}
      data-process-comments=""
      data-comments-rail="open"
      className="relative box-border min-w-0 rounded-xl border border-border bg-surface min-[80rem]:min-h-[440px] min-[80rem]:w-[360px] min-[80rem]:flex-none"
    >
      <div className="flex flex-col min-[80rem]:absolute min-[80rem]:inset-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-border border-b px-[18px] py-3">
          <h2 className="font-semibold text-base">
            {title}
            {count !== undefined && (
              <>
                {" "}
                <span aria-hidden="true" data-open-comments={count}>
                  ({count})
                </span>
                <span className="sr-only">
                  {", "}
                  {t("explore.comments.openCount", { count })}
                </span>
              </>
            )}
          </h2>
          <span className="flex-1" />
          <button
            ref={toggleButton}
            type="button"
            aria-expanded={true}
            aria-controls={bodyId}
            aria-label={t("explore.comments.rail.collapse")}
            title={t("explore.comments.rail.collapse")}
            onClick={toggle}
            className={RAIL_BUTTON}
          >
            <PanelRightCloseIcon aria-hidden="true" className="size-4" strokeWidth={1.8} />
          </button>
          <p className="m-0 basis-full text-[13px] text-text-3 leading-[19px]">
            {t("explore.comments.hint")}
          </p>
        </div>
        <div id={bodyId} className="flex min-h-0 flex-1 flex-col">
          {props.mayWrite && (
            <div className="flex flex-col gap-2 border-border border-b px-[18px] py-3">
              {props.step !== undefined && (
                <div className="flex flex-wrap items-center gap-2">
                  <label htmlFor={`${id}-target`} className="text-[13px] text-text-3">
                    {t("explore.comments.target")}
                  </label>
                  <select
                    id={`${id}-target`}
                    value={onStep ? "step" : "process"}
                    onChange={(event) => {
                      const step = props.step;
                      if (step === undefined) return;
                      setProcessFor(event.currentTarget.value === "step" ? undefined : step.id);
                    }}
                    className={`${COMMENT_SELECT} min-w-0 max-w-full`}
                  >
                    <option value="step">
                      {t("explore.comments.onStep", { step: props.step.name })}
                    </option>
                    <option value="process">{t("explore.comments.onProcess")}</option>
                  </select>
                </div>
              )}
              {/* No key per target: another step or „Bezug“ keeps the text and kind typed so far. */}
              <CommentEntry
                process={props.process}
                {...(target === undefined ? {} : { step: target.id })}
                label={
                  target === undefined
                    ? t("explore.comments.entry.label")
                    : t("explore.comments.entry.labelStep", { step: target.name })
                }
              />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 border-border border-b px-[18px] py-2.5">
            <Segmented<Shown>
              label={t("explore.comments.show.label")}
              options={[
                { value: "open", label: t("explore.comments.show.open") },
                { value: "all", label: t("explore.comments.show.all") },
              ]}
              value={shown}
              onChange={setShown}
            />
          </div>
          <div className="min-h-0 flex-1 min-[80rem]:overflow-y-auto" data-comments-list="">
            {props.failed ? (
              <PanelMessage>{t("explore.comments.loadError")}</PanelMessage>
            ) : props.comments === undefined ? null : listed.length === 0 ? (
              <PanelMessage>
                {t(shown === "open" ? "explore.comments.emptyOpen" : "explore.comments.empty")}
              </PanelMessage>
            ) : (
              <div className="flex flex-col">
                {listed.map((comment) => (
                  <CommentThread
                    key={comment.id}
                    comment={comment}
                    mayWrite={props.mayWrite}
                    anchor={<StepAnchor comment={comment} {...props} />}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function StepAnchor(props: {
  readonly comment: ProcessComment;
  readonly stepName: (step: string) => string | undefined;
  readonly onSelectStep?: (step: string) => void;
}) {
  const { t } = useTranslation();
  const { step } = props.comment;
  if (step === undefined) {
    return <span className="text-text-3">{t("explore.comments.onProcess")}</span>;
  }
  const name = props.stepName(step);
  const text = t("explore.comments.onStep", { step: name ?? step });
  if (props.onSelectStep === undefined || name === undefined) {
    return <span className="text-text-3">{text}</span>;
  }
  const select = props.onSelectStep;
  return (
    <button
      type="button"
      className="cursor-pointer border-0 bg-transparent p-0 text-left text-[13px] text-accent underline hover:text-accent-hover"
      onClick={() => select(step)}
    >
      {text}
    </button>
  );
}
