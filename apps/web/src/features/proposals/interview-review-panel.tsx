import type { InterviewProposalReview } from "@c4visual/api-contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { useSession } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { useAudience } from "../../preferences/audience-provider";
import { AssistantMarkdown } from "../interviews/assistant-markdown";
import { InterviewPoints, interviewOperationText } from "../interviews/interview-evidence-text";
import { FocusSummary } from "../interviews/interview-focus";
import { outsideInterviewProcess } from "../interviews/process-scope";
import { summaryLines } from "../interviews/summary-lines";
import { interviewReviewQuery, interviewReviewQueryKey } from "./description-text";
import { ReviewPanel } from "./proposal-review-page";

/** Viewer-bound, no-store private evidence. A failed refetch never renders the older transcript. */
interface InterviewReviewPanelProps {
  readonly number: number;
  readonly scoped?: boolean;
  readonly onAccessLost?: (focused: HTMLElement | null) => void;
}
export function InterviewReviewPanel(props: InterviewReviewPanelProps) {
  const viewer = useSession().data?.user.id ?? "";
  return (
    <ViewerInterviewReviewPanel key={`${viewer}:${props.number}`} {...props} viewer={viewer} />
  );
}
function ViewerInterviewReviewPanel(
  props: InterviewReviewPanelProps & { readonly viewer: string },
) {
  const { t } = useTranslation();
  const viewer = props.viewer;
  const client = useQueryClient();
  const [denied, setDenied] = useState(false);
  const focused = useRef<HTMLElement | null>(null);
  const explanation = useRef<HTMLParagraphElement>(null);
  const query = useQuery({
    ...interviewReviewQuery(props.number, viewer),
    enabled: viewer !== "" && !denied,
    refetchInterval: 5000,
  });
  const forbidden = isForbidden(query.error);
  useEffect(() => {
    if (!forbidden) return;
    client.removeQueries({ queryKey: interviewReviewQueryKey(props.number, viewer) });
    setDenied(true);
    if (focused.current && !focused.current.isConnected && document.activeElement === document.body)
      explanation.current?.focus();
    props.onAccessLost?.(focused.current);
  }, [forbidden, client, props.number, props.onAccessLost, viewer]);
  return (
    <ReviewPanel title={t("proposals.interview.title")}>
      <div
        className="space-y-4 p-4"
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLElement) focused.current = event.target;
        }}
      >
        {denied || query.isError ? (
          <p
            ref={explanation}
            tabIndex={-1}
            role="alert"
            className="text-[13px] text-text-3 outline-none"
          >
            {t(
              denied || forbidden
                ? "proposals.interview.unavailable"
                : "proposals.interview.failed",
            )}
          </p>
        ) : query.data ? (
          <InterviewReviewContent data={query.data} scoped={props.scoped} />
        ) : (
          <p role="status" className="text-[13px] text-text-3">
            {t("proposals.interview.loading")}
          </p>
        )}
      </div>
    </ReviewPanel>
  );
}
/** Shared by the ordinary review and the one-proposal participant conversation. */
export function InterviewReviewContent(props: {
  readonly data: InterviewProposalReview;
  readonly scoped?: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience: preference } = useAudience();
  const audience = props.scoped ? "keyuser" : preference;
  const { data } = props;
  const evidence = data.evidence;
  return (
    <>
      <p className="text-[13px] leading-5 text-text-3">{t("proposals.interview.initial")}</p>
      {data.process != null && (
        <p className="font-semibold text-sm" data-interview-process={data.process}>
          {data.names[data.process]
            ? t("interview.invitations.processLine", { name: data.names[data.process] })
            : t("interview.invitations.unknownProcess")}
        </p>
      )}
      {data.focus && (
        <section className="flex flex-col gap-1.5">
          <h3 className="font-semibold text-sm">{t("interview.focus.reviewTitle")}</h3>
          <FocusSummary focus={data.focus} />
        </section>
      )}
      {evidence === null || "state" in evidence ? (
        <p role="status" className="text-[13px] text-text-3">
          {t("proposals.interview.evidenceUnavailable")}
        </p>
      ) : (
        <>
          <h3 className="font-semibold text-sm">{t("proposals.interview.summary")}</h3>
          <ol className="list-decimal space-y-1 break-words pl-5 text-[13px]">
            {summaryLines(
              evidence.summaries,
              (summary) => {
                const text = interviewOperationText(
                  summary,
                  data,
                  audience,
                  t,
                  locale,
                  evidence.processSummaries,
                );
                // A process interview's operation on another process (ADR-0017, 2026-12-12).
                return {
                  text: outsideInterviewProcess(summary, data.process)
                    ? `${text} (${t("interview.evidence.outsideProcess")})`
                    : text,
                };
              },
              t,
            ).map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: stored operation order is identity and may repeat.
              <li key={index}>{line.text}</li>
            ))}
          </ol>
          <h3 className="font-semibold text-sm">{t("proposals.interview.points")}</h3>
          <InterviewPoints
            points={evidence.openPoints}
            summaries={evidence.processSummaries}
            names={data}
            audience={audience}
          />
        </>
      )}
      {data.freeTextFiles.map((file, index) => (
        <details key={file.path} className="rounded-lg border border-border p-3">
          <summary className="cursor-pointer break-words font-semibold text-[13px]">
            {audience === "expert" ? (
              <>
                {t("proposals.interview.freeText")} · {file.path}
              </>
            ) : data.freeTextFiles.length > 1 ? (
              t("proposals.interview.freeTextSection", { number: index + 1 })
            ) : (
              t("proposals.interview.freeText")
            )}
          </summary>
          <p className="my-2 text-[13px] text-text-3">{t("proposals.interview.fileSnapshot")}</p>
          {file.text === null ? (
            <p className="text-sm">{t("proposals.interview.fileUnavailable")}</p>
          ) : (
            <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-subtle p-3 font-mono text-xs">
              {file.text}
            </pre>
          )}
          {file.truncated && (
            <p role="status" className="mt-2 text-[13px]">
              {t("proposals.interview.truncated")}
            </p>
          )}
        </details>
      ))}
      <details className="rounded-lg border border-border p-3">
        <summary className="cursor-pointer font-semibold text-[13px]">
          {t("proposals.interview.transcript")}
        </summary>
        <p className="my-2 text-[13px] text-text-3">{t("proposals.interview.private")}</p>
        {data.transcript.state !== "available" ? (
          <p role="status" className="text-[13px]">
            {t(`proposals.interview.transcriptState.${data.transcript.state}`)}
          </p>
        ) : (
          <>
            <ol
              className="max-h-96 space-y-4 overflow-auto"
              aria-label={t("proposals.interview.transcript")}
            >
              {data.transcript.messages.map((message) => (
                <li key={message.id} className="space-y-1 break-words">
                  <b className="text-[13px]">{t(`proposals.interview.speaker.${message.role}`)}</b>
                  {message.role === "assistant" ? (
                    <AssistantMarkdown text={message.text} className="text-[13px] leading-5" />
                  ) : (
                    <p className="whitespace-pre-wrap text-[13px] leading-5">{message.text}</p>
                  )}
                  {!message.complete && (
                    <p className="text-xs text-text-3">{t("proposals.interview.incomplete")}</p>
                  )}
                  {message.truncated && (
                    <p className="text-xs text-text-3">{t("proposals.interview.truncated")}</p>
                  )}
                </li>
              ))}
            </ol>
            {data.transcript.omitted > 0 && (
              <p role="status" className="mt-2 text-[13px]">
                {t("proposals.interview.omitted", { count: data.transcript.omitted })}
              </p>
            )}
          </>
        )}
      </details>
    </>
  );
}
