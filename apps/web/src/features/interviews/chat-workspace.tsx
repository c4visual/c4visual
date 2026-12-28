import {
  type InterviewSessionResponse,
  type InterviewWriter,
  ROUTES,
} from "@c4visual/api-contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  type CSSProperties,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { ApiRequestError, callApi } from "../../lib/api";
import { Panel, PanelMessage } from "../views/ui/panel";
import {
  InterviewConfirmationPanel,
  type InterviewReadOnly,
  InterviewSubmissionStatus,
} from "./confirmation-panel";
import { InterviewDraftCards } from "./draft-cards";
import { DraftCorrection, type DraftCorrectionSelection } from "./draft-correction";
import { InterviewDraftFindings } from "./draft-findings";
import { interviewPreviewNames } from "./draft-names";
import { InterviewDocumentPlaces } from "./interview-documents";
import { InterviewPoints } from "./interview-evidence-text";
import { participantKey } from "./participant-queries";
import { usePaneHeight } from "./use-pane-height";
import { interviewReviewProblem, useInterviewReview } from "./use-review";

type Pane = "conversation" | "draft" | "points";
const PANES: readonly Pane[] = ["conversation", "draft", "points"];
/** The wait before the one retry of a retryable preview refusal. */
export const PREVIEW_RETRY_DELAY_MS = 500;

/** The compile pool's admission refusals: the participant did nothing wrong. */
const PREVIEW_RETRY_REASONS: ReadonlySet<unknown> = new Set([
  "overloaded",
  "queue_timeout",
  "session_busy",
]);

/**
 * A 503 whose details say `retryable: true` and name one of the compile pool's admission refusals
 * (`overloaded`, `queue_timeout`, `session_busy`) is retried once after a short wait: the
 * participant did nothing wrong. An `execution_timeout` is not retried (the compile already used
 * its whole budget once), and every other failure (401/403 included) shows at once.
 */
export function retryPreviewOnce(failures: number, error: unknown): boolean {
  if (failures >= 1 || !(error instanceof ApiRequestError) || error.status !== 503) return false;
  const details = error.details;
  return (
    details !== null &&
    typeof details === "object" &&
    Reflect.get(details, "retryable") === true &&
    PREVIEW_RETRY_REASONS.has(Reflect.get(details, "reason"))
  );
}
/** Scoped queries only. Participant controls never mount the company workspace or an editor. */
export function InterviewChatWorkspace(props: {
  readonly id: string;
  readonly viewer: string;
  readonly writer: InterviewWriter | null;
  readonly session: NonNullable<InterviewSessionResponse["session"]>;
  readonly writable: boolean;
  readonly unsent: boolean;
  readonly answerPending: boolean;
  /**
   * Draft corrections are admitted only in an active interview while the assistant is available
   * (the server checks both): otherwise the draft offers no Edit actions and says why.
   */
  readonly corrections: boolean;
  /** The conversation pane; `showDraft` brings the draft into view (the Draft tab when narrow). */
  readonly children: (controls: { readonly showDraft: () => void }) => ReactNode;
  readonly onForbidden: () => void;
  readonly onReviewMode: (value: boolean) => void;
  /** Why this tab cannot write, and its „Fortsetzen“: shown again beside the review's consent. */
  readonly readOnly?: InterviewReadOnly | null;
}) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [pane, setPane] = useState<Pane>("conversation");
  const [selected, setSelected] = useState<DraftCorrectionSelection | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const reviewOpener = useRef<HTMLElement | null>(null);
  const wasReview = useRef(false);
  const tabs = useRef<Partial<Record<Pane, HTMLButtonElement | null>>>({});
  const tabId = useId();
  const draftHeading = useRef<HTMLHeadingElement>(null);
  const panes = useRef<HTMLDivElement>(null);
  const height = usePaneHeight(panes);
  const [denied, setDenied] = useState(false);
  const busy = props.session.turnRunning || props.answerPending;
  // While a reply runs its tools move the revision under every draft read, which the server
  // answers with 409 (revision changed): no revision change, draft marker or window focus reads
  // the draft again before the turn has ended. The last accepted one stays on screen meanwhile.
  const preview = useQuery({
    queryKey: [...participantKey(props.viewer, props.id), "draft"],
    queryFn: ({ signal }) =>
      callApi(ROUTES.interviewDraftPreview, { params: { id: props.id }, signal }),
    enabled: !denied,
    refetchOnWindowFocus: !busy,
    retry: retryPreviewOnce,
    retryDelay: PREVIEW_RETRY_DELAY_MS,
    staleTime: 0,
  });
  const forbid = useCallback(() => {
    setDenied(true);
    props.onForbidden();
  }, [props.onForbidden]);
  useEffect(() => {
    if (
      preview.error instanceof ApiRequestError &&
      (preview.error.status === 401 || preview.error.status === 403)
    ) {
      setDenied(true);
      client.removeQueries({ queryKey: [...participantKey(props.viewer, props.id), "draft"] });
      props.onForbidden();
    }
  }, [preview.error, client, props.viewer, props.id, props.onForbidden]);
  useEffect(() => {
    void props.session.revision;
    if (!denied && !busy)
      void client.invalidateQueries(
        { queryKey: [...participantKey(props.viewer, props.id), "draft"] },
        { cancelRefetch: false },
      );
  }, [props.session.revision, props.viewer, props.id, denied, busy, client]);
  const review = useInterviewReview({
    id: props.id,
    viewer: props.viewer,
    writer: props.writer,
    revision: props.session.revision,
    writable: props.writable,
    turnRunning: busy,
    discard: denied,
    onForbidden: forbid,
  });
  const reviewing =
    review.confirmation !== null ||
    review.uncertain ||
    (review.submission !== null && review.submission.state !== "refused");
  const lockConversation = reviewing || review.busy || selected !== null;
  useEffect(() => {
    props.onReviewMode(lockConversation);
    return () => props.onReviewMode(false);
  }, [lockConversation, props.onReviewMode]);
  useEffect(() => {
    if (wasReview.current && !reviewing && reviewOpener.current?.isConnected)
      reviewOpener.current.focus();
    wasReview.current = reviewing;
  }, [reviewing]);
  if (
    denied ||
    (preview.error instanceof ApiRequestError &&
      (preview.error.status === 401 || preview.error.status === 403))
  )
    return null;
  const draft = preview.data?.preview;
  const revisionMatches = preview.data?.revision === props.session.revision;
  // Stale only because main moved on (the replan is ready, nothing refused): the review pins
  // main's head and replays the draft on it, so it stays open; corrections wait for a replan.
  // Without this, any commit on main locked a running interview's review for good, and with AI
  // off (no resume) there was no way out (#421).
  const staleByBaseOnly =
    preview.data?.stale === true &&
    props.session.replanState === "ready" &&
    props.session.replanIssues.length === 0;
  const reviewLocked =
    !props.writable ||
    busy ||
    !revisionMatches ||
    props.session.replanState !== "ready" ||
    (preview.data?.stale === true && !staleByBaseOnly) ||
    preview.isError ||
    review.busy ||
    reviewing;
  const locked = reviewLocked || preview.data?.stale === true;
  const names = draft ? interviewPreviewNames(draft) : { names: {}, parents: {}, steps: {} };
  const closeCorrection = () => {
    setSelected(null);
    requestAnimationFrame(() => {
      if (opener.current?.isConnected) opener.current.focus();
    });
  };
  const reload = () => {
    void preview.refetch();
  };
  const changePane = (next: Pane) => {
    setPane(next);
    tabs.current[next]?.focus();
  };
  const showDraft = () => {
    setPane("draft");
    requestAnimationFrame(() => draftHeading.current?.focus());
  };
  return (
    <div className="space-y-4">
      <DialogNote>{t("interview.chat.draftNotice")}</DialogNote>
      <InterviewSubmissionStatus review={review} id={props.id} />
      {reviewing ? (
        <InterviewConfirmationPanel
          review={review}
          writable={props.writable && !busy}
          revision={props.session.revision}
          readOnly={props.readOnly ?? null}
        />
      ) : (
        <>
          <div
            role="tablist"
            aria-label={t("interview.chat.tabs")}
            className="flex flex-wrap gap-1 rounded-xl bg-track p-1 lg:hidden"
          >
            {PANES.map((value) => (
              <button
                key={value}
                id={`${tabId}-${value}`}
                ref={(element) => {
                  tabs.current[value] = element;
                }}
                type="button"
                role="tab"
                tabIndex={pane === value ? 0 : -1}
                aria-selected={pane === value}
                aria-controls={`${tabId}-${value}-panel`}
                onClick={() => setPane(value)}
                onKeyDown={(event) => {
                  let next: Pane | undefined;
                  const index = PANES.indexOf(value);
                  if (event.key === "ArrowRight") next = PANES[(index + 1) % PANES.length];
                  if (event.key === "ArrowLeft")
                    next = PANES[(index + PANES.length - 1) % PANES.length];
                  if (event.key === "Home") next = PANES[0];
                  if (event.key === "End") next = PANES.at(-1);
                  if (next !== undefined) {
                    event.preventDefault();
                    changePane(next);
                  }
                }}
                className={`min-h-10 rounded-lg px-3 text-[13px] ${pane === value ? "bg-surface-active font-semibold text-accent" : "text-text-2"}`}
              >
                {t(
                  value === "conversation"
                    ? "interview.chat.title"
                    : value === "draft"
                      ? "interview.chat.draft"
                      : "interview.chat.points",
                )}
              </button>
            ))}
          </div>
          {/* Wide: the conversation and the draft side by side, both as tall as the window
              leaves them (`usePaneHeight`), the draft scrolled on its own; from xl on the draft
              takes almost half the width, so its diagrams stay readable. */}
          <div
            ref={panes}
            style={{ "--interview-pane": `${height}px` } as CSSProperties}
            className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_420px] xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]"
          >
            <section
              role="tabpanel"
              id={`${tabId}-conversation-panel`}
              aria-labelledby={`${tabId}-conversation`}
              data-interview-pane="conversation"
              className={`${pane === "conversation" ? "block" : "hidden"} min-h-0 min-w-0 lg:block lg:h-[var(--interview-pane)]`}
            >
              {props.children({ showDraft })}
            </section>
            <div
              data-interview-pane="draft"
              className="min-w-0 space-y-4 lg:h-[var(--interview-pane)] lg:overflow-y-auto lg:pr-1"
            >
              <section
                role="tabpanel"
                id={`${tabId}-draft-panel`}
                aria-labelledby={`${tabId}-draft`}
                className={`${pane === "draft" ? "block" : "hidden"} space-y-4 lg:block`}
              >
                <h2
                  ref={draftHeading}
                  tabIndex={-1}
                  className="font-semibold text-base outline-none"
                >
                  {t("interview.chat.draft")}
                </h2>
                {busy && <DialogNote role="status">{t("interview.chat.busy")}</DialogNote>}
                {(preview.data?.stale || props.session.replanState !== "ready") && (
                  <DialogNote>{t("interview.chat.stale")}</DialogNote>
                )}
                {preview.isError ? (
                  <Panel>
                    <PanelMessage>
                      {t(interviewReviewProblem(preview.error))}{" "}
                      <Button onClick={reload}>{t("interview.chat.retry")}</Button>
                    </PanelMessage>
                  </Panel>
                ) : !draft ? (
                  <Panel>
                    <PanelMessage>{t("interview.chat.loading")}</PanelMessage>
                  </Panel>
                ) : (
                  <>
                    {!props.corrections && (
                      <DialogNote>{t("interview.chat.correctionsNeedAssistant")}</DialogNote>
                    )}
                    <InterviewDocumentPlaces preview={draft} />
                    <InterviewDraftCards
                      preview={draft}
                      summaries={props.session.summaries}
                      disabled={locked}
                      {...(props.corrections
                        ? {
                            onEdit: (selection: DraftCorrectionSelection["selection"]) => {
                              opener.current =
                                document.activeElement instanceof HTMLElement
                                  ? document.activeElement
                                  : null;
                              setSelected({
                                selection,
                                revision: props.session.revision,
                                operationCount: props.session.summaries.length,
                              });
                            },
                          }
                        : {})}
                    />
                    <InterviewDraftFindings preview={draft} />
                  </>
                )}
              </section>
              <section
                role="tabpanel"
                id={`${tabId}-points-panel`}
                aria-labelledby={`${tabId}-points`}
                className={`${pane === "points" ? "block" : "hidden"} lg:block`}
              >
                <Panel title={t("interview.chat.points")}>
                  <div className="p-[18px]">
                    <InterviewPoints
                      points={[...props.session.openPoints, ...props.session.replanIssues]}
                      summaries={
                        preview.data?.processSummaries ?? props.session.processSummaries ?? []
                      }
                      names={names}
                      audience="keyuser"
                    />
                  </div>
                </Panel>
              </section>
              {/* Stays at the foot of the draft column while the cards scroll under it (#394). */}
              <Panel
                title={t("interview.confirmation.review")}
                className="lg:sticky lg:bottom-0 lg:z-10 lg:shadow-[0_-8px_24px_var(--c4v-shadow)]"
                data-interview-review-action=""
              >
                <div className="space-y-3 p-[18px]">
                  <p className="text-[13px] text-text-3">{t("interview.confirmation.source")}</p>
                  {props.unsent && (
                    <p className="text-[13px] text-text-2">{t("interview.chat.unsentReview")}</p>
                  )}
                  <Button
                    variant="primary"
                    disabled={reviewLocked || props.unsent || props.session.summaries.length === 0}
                    onClick={(event) => {
                      reviewOpener.current = event.currentTarget;
                      void review.prepare();
                    }}
                    className="whitespace-normal"
                  >
                    {t(
                      review.busy
                        ? "interview.confirmation.preparing"
                        : "interview.confirmation.review",
                    )}
                  </Button>
                </div>
              </Panel>
            </div>
          </div>
        </>
      )}
      {selected && draft && (
        <DraftCorrection
          key={`${selected.revision}-${JSON.stringify(selected.selection)}`}
          id={props.id}
          selected={selected}
          preview={draft}
          writer={props.writer}
          revision={props.session.revision}
          disabled={
            !props.writable || !props.corrections || busy || props.session.replanState !== "ready"
          }
          onClose={closeCorrection}
          onForbidden={forbid}
          onSaved={async () => {
            await client.invalidateQueries({ queryKey: participantKey(props.viewer, props.id) });
          }}
        />
      )}
    </div>
  );
}
