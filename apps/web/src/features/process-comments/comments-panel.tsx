/**
 * „Kommentare“ on the process page (ADR-0044, #450): a tab of the rail beside the Flow panel (`process-rail.tsx`), so a
 * remark is noted without scrolling away from the diagram: the quick entry on top (on the step clicked on the
 * diagram, „Bezug“ switches to the process; else on the process), then the comments with „Offene | Alle“. A step
 * comment names its step as a button that shows that step on the page. Shown on `main` only; the page passes the
 * comments it loaded once for the rail, the step markers and the step details.
 */
import type { ProcessComment } from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { type RefObject, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { PanelMessage, Segmented } from "../views/ui/panel";
import { COMMENT_SELECT, type CommentDraft, CommentEntry } from "./comment-entry";
import { CommentThread } from "./comment-thread";

type Shown = "open" | "all";

export function ProcessCommentsPanel(props: {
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
  /** Holds the typed text while the rail is collapsed. */
  readonly draft: RefObject<CommentDraft>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [shown, setShown] = useState<Shown>("open");
  // The step whose comment the user turned to the process („Bezug“): another step starts on it.
  const [processFor, setProcessFor] = useState<string | undefined>(undefined);
  const comments = props.comments ?? [];
  const listed =
    shown === "open" ? comments.filter((comment) => comment.state === "open") : comments;
  const onStep = props.step !== undefined && processFor !== props.step.id;
  const target = onStep ? props.step : undefined;
  return (
    <div data-process-comments="" className="flex min-h-0 flex-1 flex-col">
      <p className="m-0 border-border border-b px-[18px] py-2.5 text-[13px] text-text-3 leading-[19px]">
        {t("explore.comments.hint")}
      </p>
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
            draft={props.draft}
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
