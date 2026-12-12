/**
 * „Kommentare“ on the process page (ADR-0044): the comments on the process and its steps, the
 * count of open ones in the header, „Offene | Alle“, and the quick entry for the process as a
 * whole. A step comment names its step as a button that shows that step on the page. Shown on
 * `main` only; the page passes the comments it loaded once for the panel, the step markers and
 * the step details.
 */
import type { ProcessComment } from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Chip, Panel, PanelMessage, Segmented } from "../views/ui/panel";
import { CommentEntry } from "./comment-entry";
import { CommentThread } from "./comment-thread";

type Shown = "open" | "all";

export function ProcessCommentsPanel(props: {
  readonly process: ProcessKey;
  readonly comments: readonly ProcessComment[] | undefined;
  readonly failed: boolean;
  /** The step's display name, for a step comment's anchor. */
  readonly stepName: (step: string) => string | undefined;
  /** Shows the step on the page (its details and highlight); absent: the anchor is text. */
  readonly onSelectStep?: (step: string) => void;
  readonly mayWrite: boolean;
}) {
  const { t } = useTranslation();
  const [shown, setShown] = useState<Shown>("open");
  const comments = props.comments ?? [];
  const open = comments.filter((comment) => comment.state === "open");
  const listed = shown === "open" ? open : comments;

  return (
    <Panel
      aria-label={t("explore.comments.title")}
      title={t("explore.comments.title")}
      lead={
        <Chip tone={open.length > 0 ? "accent" : "neutral"}>
          <span data-open-comments={open.length}>
            {t("explore.comments.openCount", { count: open.length })}
          </span>
        </Chip>
      }
      hint={t("explore.comments.hint")}
      actions={
        <Segmented<Shown>
          label={t("explore.comments.show.label")}
          options={[
            { value: "open", label: t("explore.comments.show.open") },
            { value: "all", label: t("explore.comments.show.all") },
          ]}
          value={shown}
          onChange={setShown}
        />
      }
      data-process-comments=""
    >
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
      {props.mayWrite && (
        <div className="border-border border-t px-[18px] py-3">
          <CommentEntry process={props.process} label={t("explore.comments.entry.label")} />
        </div>
      )}
    </Panel>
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
      className="cursor-pointer border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover"
      onClick={() => select(step)}
    >
      {text}
    </button>
  );
}
