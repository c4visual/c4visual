/**
 * The comments on the process page (ADR-0044): one query per process on `main`, the open counts
 * per step for the BPMN markers and the step list, „Kommentar zum Schritt“ in the step details and
 * „Kommentar“ in the presentation bar. On another ref the page shows none: comments belong to
 * `main`'s processes.
 */

import type { ProcessComment } from "@c4visual/api-contract";
import type { BpmnTaskInfoMap } from "@c4visual/diagram-ui";
import type { ProcessKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { MessageSquarePlusIcon } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover";
import { useSession } from "../../lib/api";
import { useAreasOnArrival } from "../../lib/areas-on-arrival";
import { COMMENT_SELECT, CommentEntry, useCommentDraft } from "./comment-entry";
import {
  COMMENTS_REF,
  mayComment,
  openCommentsPerStep,
  processCommentsQuery,
} from "./comments-data";

export interface JourneyComments {
  /** The page shows comments: `main`, a session with a role, and the area is on. */
  readonly shown: boolean;
  readonly mayWrite: boolean;
  readonly comments: readonly ProcessComment[] | undefined;
  readonly failed: boolean;
  /** Open comments per step id. */
  readonly perStep: Readonly<Record<string, number>>;
}

const NONE: Readonly<Record<string, number>> = Object.freeze(Object.create(null));

export function useJourneyComments(currentRef: string, process: ProcessKey): JourneyComments {
  const session = useSession().data;
  // A comment somebody is writing stays while the area is switched off elsewhere (ADR-0055).
  const isOn = useAreasOnArrival(currentRef).isOn("processComments");
  const shown =
    isOn && currentRef === COMMENTS_REF && session !== undefined && session.role !== null;
  const query = useQuery({ ...processCommentsQuery(process), enabled: shown });
  const comments = shown ? query.data?.comments : undefined;
  const perStep = useMemo(
    () => (comments === undefined ? NONE : openCommentsPerStep(comments)),
    [comments],
  );
  return {
    shown,
    mayWrite: shown && mayComment(session),
    comments,
    failed: shown && query.isError,
    perStep,
  };
}

/** The BPMN pane's badges with each step's open comments (`BpmnTaskInfo.comments`). */
export function withComments(
  tasks: BpmnTaskInfoMap,
  perStep: Readonly<Record<string, number>>,
): BpmnTaskInfoMap {
  const ids = Object.keys(perStep);
  if (ids.length === 0) return tasks;
  const next: Record<string, BpmnTaskInfoMap[string]> = { ...tasks };
  for (const id of ids) {
    const info = Object.hasOwn(tasks, id) ? tasks[id] : undefined;
    // No `mapped` without a step's entry: the view marks a task unmapped, never an event (#425).
    next[id] = { ...(info ?? { systems: [], data: [] }), comments: perStep[id] };
  }
  return next;
}

/** The step comment's entry in the page's one-form host: typed text is not dropped unasked. */
const STEP_COMMENT_FORM = "step-comment";

/**
 * The step details' comments: the open count and „Kommentar zum Schritt“, which opens the quick
 * entry for that step in place.
 */
export function StepComments(props: {
  readonly process: ProcessKey;
  readonly step: string;
  readonly stepName: string;
  readonly open: number;
  readonly mayWrite: boolean;
}) {
  const { t } = useTranslation();
  const [writing, setWriting] = useState(false);
  return (
    <div className="flex flex-col gap-2" data-step-comments={props.step}>
      <div className="flex flex-wrap items-center gap-2">
        {props.open > 0 && (
          <span className="text-[13px] text-text-3">
            {t("explore.comments.openCount", { count: props.open })}
          </span>
        )}
        {props.mayWrite && !writing && (
          <Button type="button" className="min-h-9" onClick={() => setWriting(true)}>
            <MessageSquarePlusIcon aria-hidden="true" className="size-4" />
            {t("explore.comments.stepButton")}
          </Button>
        )}
      </div>
      {writing && (
        <CommentEntry
          process={props.process}
          step={props.step}
          label={t("explore.comments.entry.labelStep", { step: props.stepName })}
          autoFocus
          onCancel={() => setWriting(false)}
          openForm={{ id: STEP_COMMENT_FORM, close: () => setWriting(false) }}
        />
      )}
    </div>
  );
}

/**
 * „Kommentar“ in the presentation bar: the quick entry in a popover, for the process or the step
 * chosen on the diagram, so a remark is noted without leaving the presentation.
 */
export function PresentationComment(props: {
  readonly process: ProcessKey;
  /** The step chosen on the diagram, if any. */
  readonly step?: { readonly id: string; readonly name: string };
}) {
  const { t } = useTranslation();
  const id = useId();
  const [open, setOpen] = useState(false);
  // The step whose comment was turned to the process („Bezug“): another step starts on it.
  const [processFor, setProcessFor] = useState<string | undefined>(undefined);
  // „Anleitung“ beside it closes the popover: the typed text and its „Bezug“ wait (#561).
  const draft = useCommentDraft();
  const onStep = props.step !== undefined && processFor !== props.step.id;
  const step = onStep ? props.step : undefined;
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) return;
        draft.seen();
        if (draft.text.trim() === "") setProcessFor(undefined);
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" className="min-h-9" data-present-comment="">
          <MessageSquarePlusIcon aria-hidden="true" className="size-4" />
          {t("explore.comments.presentButton")}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t("explore.comments.presentButton")}
        className="flex w-[360px] max-w-[calc(100vw-2rem)] flex-col gap-3 p-4"
      >
        {props.step !== undefined && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-target`} className="text-[13px] text-text-3">
              {t("explore.comments.target")}
            </label>
            <select
              id={`${id}-target`}
              value={onStep ? "step" : "process"}
              onChange={(event) =>
                setProcessFor(event.currentTarget.value === "step" ? undefined : props.step?.id)
              }
              className={COMMENT_SELECT}
            >
              <option value="step">
                {t("explore.comments.onStep", { step: props.step.name })}
              </option>
              <option value="process">{t("explore.comments.onProcess")}</option>
            </select>
          </div>
        )}
        {/* No key per target: changing „Bezug“ keeps the text and kind typed so far (#425). */}
        <CommentEntry
          process={props.process}
          draft={draft}
          {...(step === undefined ? {} : { step: step.id })}
          label={
            step === undefined
              ? t("explore.comments.entry.label")
              : t("explore.comments.entry.labelStep", { step: step.name })
          }
          autoFocus
          onCancel={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
