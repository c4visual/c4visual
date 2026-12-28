import { Link } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { Chip, Panel } from "../views/ui/panel";
import { useInterviewLaneNames } from "./bpmn-lanes";
import { InterviewDraftCards } from "./draft-cards";
import { InterviewDraftFindings } from "./draft-findings";
import { interviewPreviewNames } from "./draft-names";
import { InterviewDocumentPlaces } from "./interview-documents";
import {
  InterviewPoints,
  interviewEvidenceLabels,
  interviewOperationText,
} from "./interview-evidence-text";
import { interviewSummaryConsequence } from "./summary-consequences";
import { summaryLines } from "./summary-lines";
import { type InterviewReviewState, interviewReviewProblem } from "./use-review";

export function InterviewSubmissionStatus({
  review,
  id,
}: {
  readonly review: InterviewReviewState;
  readonly id: string;
}) {
  const { t } = useTranslation();
  const result = review.submission;
  if (!result && !review.uncertain && !review.error) return null;
  return (
    <div className="space-y-3" role="status" aria-live="polite">
      {review.error !== undefined && (
        <DialogNote>{t(interviewReviewProblem(review.error))}</DialogNote>
      )}
      {result?.state === "reconfirmation_required" && (
        <DialogNote>{t("interview.confirmation.reconfirmed")}</DialogNote>
      )}
      {result?.state === "refused" && (
        <DialogNote>{t("interview.confirmation.refused")}</DialogNote>
      )}
      {(review.uncertain || result?.state === "submitting" || result?.state === "unresolved") && (
        <Panel title={t("interview.confirmation.checking")}>
          <div className="space-y-3 p-[18px]">
            <p className="text-sm text-text-2">
              {t(
                result?.state === "unresolved"
                  ? "interview.confirmation.unresolved"
                  : review.uncertain
                    ? "interview.confirmation.unknown"
                    : "interview.confirmation.pending",
              )}
            </p>
            {!review.busy && (
              <Button onClick={() => void review.check()}>
                {t("interview.confirmation.check")}
              </Button>
            )}
          </div>
        </Panel>
      )}
      {result?.state === "submitted" && (
        <Panel title={t("interview.confirmation.sent")}>
          <div className="space-y-3 p-[18px]">
            <p className="text-sm">
              {t("interview.confirmation.proposal", { number: result.proposalNumber })}
            </p>
            <Button asChild>
              <Link to="/interviews/$id/proposal" params={{ id }}>
                {t("interview.confirmation.open")}
              </Link>
            </Button>
          </div>
        </Panel>
      )}
    </div>
  );
}
/** Why this tab cannot write right now, with its „Fortsetzen“ (and „Hier übernehmen“). */
export interface InterviewReadOnly {
  /** Another tab owns the interview (a takeover or pause there), not just this tab's lease. */
  readonly otherTab: boolean;
  readonly actions: ReactNode;
}

export function InterviewConfirmationPanel(props: {
  readonly review: InterviewReviewState;
  readonly writable: boolean;
  readonly revision: number;
  /** The page's read-only state: said beside the consent box, where the participant is (#394). */
  readonly readOnly?: InterviewReadOnly | null;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const [accepted, setAccepted] = useState(false);
  const field = useId();
  const sendHint = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const frozen = props.review.confirmation;
  const hash = frozen?.confirmationHash;
  const drawnLanes = useInterviewLaneNames(frozen?.preview);
  useEffect(() => {
    setAccepted(false);
    if (hash) heading.current?.focus();
  }, [hash]);
  if (!frozen) return null;
  const names = interviewPreviewNames(frozen.preview);
  const labels = interviewEvidenceLabels(names, "keyuser", t);
  const lines = summaryLines(
    frozen.summaries,
    (summary) => {
      const consequence = interviewSummaryConsequence(summary, frozen.preview, labels, t);
      return {
        text: interviewOperationText(
          summary,
          names,
          "keyuser",
          t,
          locale,
          frozen.processSummaries,
          frozen.preview.previousNames,
          drawnLanes,
        ),
        ...(consequence === undefined ? {} : { consequence }),
      };
    },
    t,
  );
  const locked =
    props.review.busy ||
    props.review.uncertain ||
    !props.writable ||
    frozen.revision !== props.revision;
  const attempted =
    props.review.submission !== null &&
    !["reconfirmation_required", "refused"].includes(props.review.submission.state);
  return (
    <div className="space-y-4">
      <h2 ref={heading} tabIndex={-1} className="font-semibold text-xl outline-none">
        {t("interview.confirmation.title")}
      </h2>
      <Panel title={t("interview.confirmation.summary")}>
        <div className="space-y-3 p-[18px]">
          <ul className="list-disc space-y-2 pl-5 text-sm">
            {lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the lines' order is immutable within its frozen confirmation hash.
              <li key={`${frozen.confirmationHash}-${index}`}>
                {line.text}
                {line.consequence !== undefined && (
                  <span className="block text-[13px] text-text-2">{line.consequence}</span>
                )}
              </li>
            ))}
          </ul>
          <p className="text-text-3 text-xs">{t("interview.confirmation.source")}</p>
          <Chip tone="ok">{t("interview.confirmation.gate")}</Chip>
          <p className="text-[13px] text-text-2">{t("interview.confirmation.gateNote")}</p>
        </div>
      </Panel>
      <InterviewDocumentPlaces preview={frozen.preview} />
      <InterviewDraftFindings preview={frozen.preview} />
      <div className="grid min-w-0 gap-4 lg:grid-cols-2">
        <InterviewDraftCards preview={frozen.preview} summaries={frozen.summaries} disabled />
        <div className="space-y-4">
          <Panel title={t("interview.chat.points")}>
            <div className="p-[18px]">
              <InterviewPoints
                points={frozen.openPoints}
                summaries={frozen.processSummaries}
                names={names}
                audience="keyuser"
              />
            </div>
          </Panel>
          {frozen.freeText.map(({ operationIndex, operation }) => (
            <Panel key={operationIndex} title={t("interview.confirmation.freeText")}>
              <div className="space-y-3 p-[18px]">
                <p className="text-[13px] text-text-2">
                  {t("interview.confirmation.freeTextNote")}
                </p>
                <details>
                  <summary className="cursor-pointer text-[13px] text-accent">
                    {t("interview.confirmation.showFreeText")}
                  </summary>
                  <pre className="mt-3 max-h-[360px] overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border bg-surface-subtle p-3 font-mono text-xs">
                    {operation.text}
                  </pre>
                </details>
              </div>
            </Panel>
          ))}
        </div>
      </div>
      {!attempted && (
        <>
          <p className="text-[13px] text-text-2">{t("interview.confirmation.endsEditing")}</p>
          {/* The consent and both actions stay at the foot of the window while the summary
              scrolls under them (#394); a read-only reason stands right above the box. */}
          <section
            aria-label={t("interview.confirmation.sendBar")}
            data-interview-send-bar=""
            className="sticky bottom-0 z-10 rounded-xl border border-border bg-surface shadow-[0_-8px_24px_var(--c4v-shadow)]"
          >
            {props.readOnly && (
              <div className="space-y-3 border-border border-b px-[18px] py-3">
                <DialogNote role="status">
                  {t(
                    props.readOnly.otherTab
                      ? "interview.participant.otherTab"
                      : "interview.confirmation.readonly",
                  )}
                </DialogNote>
                <div className="flex flex-wrap gap-2">{props.readOnly.actions}</div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-[18px] py-3">
              <label
                htmlFor={field}
                className="flex min-w-0 flex-1 basis-80 items-start gap-3 text-[13px]"
              >
                <input
                  id={field}
                  type="checkbox"
                  checked={accepted}
                  disabled={locked}
                  onChange={(event) => setAccepted(event.currentTarget.checked)}
                  className="mt-1 accent-accent"
                />
                {t("interview.confirmation.consent")}
              </label>
              <div className="flex flex-wrap items-center justify-end gap-2">
                {!accepted && !locked && (
                  <span id={sendHint} className="text-[13px] text-text-2">
                    {t("interview.confirmation.consentFirst")}
                  </span>
                )}
                <Button
                  disabled={locked}
                  onClick={() => void props.review.back()}
                  className="whitespace-normal"
                >
                  {t("interview.confirmation.back")}
                </Button>
                <Button
                  variant="primary"
                  disabled={locked || !accepted}
                  aria-describedby={!accepted && !locked ? sendHint : undefined}
                  onClick={() => void props.review.send()}
                  className="whitespace-normal"
                >
                  {t(
                    props.review.busy
                      ? "interview.confirmation.sending"
                      : "interview.confirmation.send",
                  )}
                </Button>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
