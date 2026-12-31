import {
  type AiDataNotice,
  INTERVIEW_NOTICE_VERSION,
  INTERVIEW_STREAM_LIMITS,
  type InterviewFocus,
  type InterviewInvitation,
  type InterviewWriter,
  ROUTES,
} from "@c4visual/api-contract";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "../../components/ui/dialog";
import {
  ApiRequestError,
  callApi,
  isOutcomeUnknown,
  sessionQuery,
  useSession,
} from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { AnswerComposer, LiveAnswer } from "./answer-composer";
import { useAnswerExit } from "./answer-exit";
import { AssistantMarkdown } from "./assistant-markdown";
import { InterviewChatWorkspace } from "./chat-workspace";
import { ConversationLog } from "./conversation-log";
import { ParticipantDocuments, useDocumentChoice } from "./interview-documents";
import {
  participantKey,
  participantMetadataQuery,
  participantSessionQuery,
} from "./participant-queries";
import { ParticipantSubmissionRecovery } from "./submission-recovery";
import { useInterviewAnswer } from "./use-answer";

/** The server no longer accepts this tab's writer token (or the person's access). */
function writerRefused(error: unknown): boolean {
  if (isForbidden(error)) return true;
  if (!(error instanceof ApiRequestError) || error.code !== "conflict") return false;
  const reason =
    error.details !== null && typeof error.details === "object"
      ? Reflect.get(error.details, "reason")
      : undefined;
  return reason === "writer_lost" || reason === "not_active";
}

/** The writer was replaced (`writer_lost`): another tab took the interview over or paused it. */
function writerReplaced(error: unknown): boolean {
  return (
    error instanceof ApiRequestError &&
    error.code === "conflict" &&
    error.details !== null &&
    typeof error.details === "object" &&
    Reflect.get(error.details, "reason") === "writer_lost"
  );
}

/** Lifecycle refusals never imply duplicate creation or rollback of an earlier accepted step. */
function participantActionProblem(error: unknown) {
  if (isOutcomeUnknown(error)) return "interview.participant.actionUnknown" as const;
  if (error instanceof ApiRequestError) {
    if (error.code === "forbidden") return "interview.participant.accessLost" as const;
    if (error.code === "service_unavailable")
      return "interview.participant.actionUnavailable" as const;
    if (error.code === "conflict") {
      const reason =
        error.details !== null && typeof error.details === "object" && "reason" in error.details
          ? error.details.reason
          : undefined;
      if (reason === "turn_running" || reason === "replan_running")
        return "interview.participant.busy" as const;
      if (reason === "notice_changed") return "interview.participant.noticeChanged" as const;
      return "interview.participant.stateChanged" as const;
    }
  }
  return "interview.participant.actionFailed" as const;
}

/**
 * Saved server notice, not a claim that opening the page calls the provider. Plain language
 * (ADR-0017, 2026-11-17): what goes to Anthropic, that a briefing and the focus guide the
 * questions, when an answer is sent, that nothing enters the model without the participant's
 * confirmation and a review, and the configured retention.
 */
export function ParticipantDataNotice({ notice }: { readonly notice: AiDataNotice }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const r = notice.retention;
  return (
    <Panel title={t("interview.participant.retentionTitle")}>
      <div className="space-y-3 p-[18px] text-[13px] text-text-2 leading-5">
        <p>{t("interview.participant.notice")}</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            {t("interview.participant.noticeAnswers", {
              limit: number.format(INTERVIEW_STREAM_LIMITS.answerBytes),
            })}
          </li>
          <li>{t("interview.participant.noticeContext")}</li>
          {/* ADR-0017 (2026-12-12): a process interview's process goes in full. */}
          {notice.fields.includes("process-context") && (
            <li>{t("interview.participant.noticeProcess")}</li>
          )}
          {/* ADR-0017 (2026-12-28): the texts an interview starts from go in full, with every call. */}
          {notice.fields.includes("chosen-documents") && (
            <li>{t("interview.participant.noticeDocuments")}</li>
          )}
        </ul>
        {/* ADR-0017 (2026-11-16): that a briefing guides the questions, never its text. */}
        {notice.fields.includes("project-briefing") && (
          <p>{t("interview.participant.briefingNotice")}</p>
        )}
        <p>{t("interview.dataNotice.counting")}</p>
        <p>{t("interview.participant.noticeConfirm")}</p>
        <h3 className="font-semibold text-text">{t("interview.participant.retentionHeading")}</h3>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            {t("interview.participant.retention", {
              invite: r.invitationExpiryDays,
              closed: r.closedProposalTranscriptDays,
            })}
          </li>
          <li>
            {t("interview.participant.activeRetention", {
              idle: r.activeInactivityDays,
              absolute: r.activeAbsoluteExpiryDays,
            })}
          </li>
          <li>
            {t("interview.participant.pausedRetention", {
              idle: r.pausedInactivityDays,
              absolute: r.pausedAbsoluteExpiryDays,
            })}
          </li>
          <li>
            {t("interview.participant.cleanup", {
              cancelled: r.cancelledCleanupDays,
              expired: r.expiredCleanupDays,
              abandoned: r.abandonedCleanupDays,
            })}
          </li>
        </ul>
      </div>
    </Panel>
  );
}

/**
 * „Interview zum Prozess <Name>“ on the start screen of a process interview, with its two passes
 * (ADR-0017, 2026-12-12); nothing for a department interview.
 */
function ParticipantProcess({ row }: { readonly row: InterviewInvitation }) {
  const { t } = useTranslation();
  if (row.process == null) return null;
  return (
    <section className="flex flex-col gap-2 border-border border-t pt-4">
      <h3 className="font-semibold text-sm" data-interview-process={row.process}>
        {row.processName
          ? t("interview.invitations.processLine", { name: row.processName })
          : t("interview.invitations.unknownProcess")}
      </h3>
      {/* A process main no longer has is not walked: the interview covers the department (#426). */}
      <p className="text-sm text-text-2">
        {t(
          row.processName
            ? "interview.participant.processPasses"
            : "interview.participant.processGone",
        )}
      </p>
    </section>
  );
}

/** „Heute geht es vor allem um …“: the inviter's focus on the start screen; nothing without one. */
function ParticipantFocus({ focus }: { readonly focus: InterviewFocus | null | undefined }) {
  const { t } = useTranslation();
  if (focus == null) return null;
  return (
    <section className="flex flex-col gap-2 border-border border-t pt-4">
      <h3 className="font-semibold text-sm">{t("interview.participant.focusTitle")}</h3>
      {focus.areas.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
          {focus.areas.map((area) => (
            <li key={area}>
              <Chip>{t(`interview.focus.area.${area}`)}</Chip>
            </li>
          ))}
        </ul>
      )}
      {focus.note !== "" && (
        <p className="whitespace-pre-wrap break-words text-sm text-text-2">
          {t("interview.participant.focusNote", { note: focus.note })}
        </p>
      )}
      <p className="text-[13px] text-text-3">{t("interview.participant.focusHint")}</p>
    </section>
  );
}

function ConfirmAction(props: {
  readonly kind: "takeover" | "pause";
  readonly pending: boolean;
  readonly unsent?: boolean;
  readonly onConfirm: () => Promise<void>;
  /** A controlled dialog, also opened from elsewhere (the answer composer's Pausieren). */
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  /** Receives focus on close instead of the trigger, while it is still in the page. */
  readonly restore?: RefObject<HTMLElement | null>;
}) {
  const { t } = useTranslation();
  const [localOpen, setLocalOpen] = useState(false);
  const open = props.open ?? localOpen;
  const setOpen = (value: boolean) => {
    if (value && props.restore) props.restore.current = null;
    (props.onOpenChange ?? setLocalOpen)(value);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button disabled={props.pending}>{t(`interview.participant.${props.kind}`)}</Button>
      </DialogTrigger>
      <DialogContent
        onCloseAutoFocus={(event) => {
          const target = props.restore?.current;
          if (!target?.isConnected) return;
          event.preventDefault();
          target.focus();
        }}
      >
        <div className="space-y-2 border-border border-b px-[18px] py-4">
          <DialogTitle>
            {t(
              props.unsent
                ? "interview.answer.pauseTitle"
                : `interview.participant.${props.kind}Title`,
            )}
          </DialogTitle>
          <DialogDescription>
            {t(
              props.unsent
                ? "interview.answer.pauseNote"
                : `interview.participant.${props.kind}Note`,
            )}
          </DialogDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button disabled={props.pending} onClick={() => setOpen(false)}>
            {t("interview.participant.cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={props.pending}
            onClick={() =>
              void props
                .onConfirm()
                .then(() => setOpen(false))
                .catch(() => {})
            }
          >
            {t(props.unsent ? "interview.answer.pause" : `interview.participant.${props.kind}`)}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const restrictedStatus = (status: InterviewInvitation["status"] | undefined) =>
  status === "submitted" ||
  status === "submitting" ||
  status === "cancelled" ||
  status === "expired" ||
  status === "abandoned";

function ProposalReceipt({ row }: { readonly row: InterviewInvitation }) {
  const { t } = useTranslation();
  if (!row.proposal) return null;
  return (
    <Panel title={t("interview.participant.proposal", { number: row.proposal.number })}>
      <div className="space-y-3 p-[18px]">
        <p className="text-sm text-text-2">{t(`proposals.status.${row.proposal.status}`)}</p>
        {row.proposal.canRead ? (
          <Button asChild>
            <Link to="/interviews/$id/proposal" params={{ id: row.id }}>
              {t(
                row.proposal.changesRequested
                  ? "interview.participant.reply"
                  : "interview.participant.conversation",
              )}
            </Link>
          </Button>
        ) : (
          <p className="text-sm text-text-3">{t("interview.participant.proposalUnavailable")}</p>
        )}
      </div>
    </Panel>
  );
}
function ParticipantOutcome({
  row,
  status,
  focusTarget,
  onRefresh,
  onForbidden,
}: {
  readonly row: InterviewInvitation;
  readonly status: InterviewInvitation["status"];
  readonly focusTarget: RefObject<HTMLDivElement | null>;
  readonly onRefresh: () => Promise<unknown>;
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      <Back />
      <PageHeader
        eyebrow={t("interview.participant.title")}
        title={row.departmentName ?? t("interview.participant.unknownDepartment")}
        subtitle={t(`interview.status.${status}`)}
      />
      <div ref={focusTarget} tabIndex={-1} className="outline-none">
        <Panel
          title={
            status === "submitted" && row.proposal ? t("interview.confirmation.sent") : undefined
          }
        >
          <PanelMessage>
            {t(
              status === "submitting"
                ? "interview.participant.submissionPending"
                : "interview.participant.ended",
            )}
          </PanelMessage>
        </Panel>
      </div>
      {status === "submitting" && (
        <ParticipantSubmissionRecovery
          id={row.id}
          onRefresh={onRefresh}
          onForbidden={onForbidden}
        />
      )}
      <ProposalReceipt row={row} />
    </>
  );
}

/** Scoped participant lifecycle, bounded answer transport and explicit draft/consent workflow. */
export function InterviewParticipantPage({ id }: { readonly id: string }) {
  const { t } = useTranslation();
  const identity = useSession().data;
  const viewer = identity?.user.id ?? "";
  // The log's user rows, the running one included, carry the participant's name as the Interview
  // designs draw them, so a row keeps its label when the saved entry replaces it. A
  // participant without a role and without a display name reads "Sie" / "You", the label the shell
  // avatar gives such an account (the avatar shows the user id for an account with a role).
  const userLabel = identity?.user.displayName ?? t("interview.participant.you");
  const client = useQueryClient();
  const navigate = useNavigate();
  const metadata = useQuery({ ...participantMetadataQuery(viewer, id), enabled: !!identity });
  const state = useQuery({ ...participantSessionQuery(viewer, id), enabled: !!identity });
  const explanation = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const allowLeave = useRef(false);
  const focusedAction = useRef<HTMLElement | null>(null);
  const [denied, setDenied] = useState(false);
  const [writer, setWriter] = useState<InterviewWriter | null>(null);
  const [otherTab, setOtherTab] = useState(false);
  const [lost, setLost] = useState(false);
  const [reviewMode, setReviewMode] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  // ADR-0036: a mail about a Rückfrage is the participant’s own choice beside the notice, off
  // unless they tick it, and offered only while the server sends mails.
  const [mailConsent, setMailConsent] = useState(false);
  // The notice's consent (ADR-0017, 2026-11-17): ticked by the participant, never preset.
  const [noticeConsent, setNoticeConsent] = useState(false);
  const mailConsentHint = useId();
  const mailOffered = identity?.mail === true;
  const pauseOpener = useRef<HTMLElement | null>(null);
  const metadataFailed = metadata.isError && metadata.data === undefined;
  const row = metadataFailed || isForbidden(metadata.error) ? undefined : metadata.data;
  const metadataStatus = row?.status;
  const sessionStatus = state.data?.invitation.status;
  // Either independently authoritative endpoint may already know the lifecycle ended. An older
  // delayed session response must never restore content after newer terminal metadata.
  const restricted = restrictedStatus(metadataStatus) || restrictedStatus(sessionStatus);
  // Otherwise the session's status, polled twice as often, decides, as it decides what the page
  // draws: a session that has begun while the metadata still says invited is live, not ended.
  const status = restrictedStatus(metadataStatus)
    ? metadataStatus
    : restrictedStatus(sessionStatus)
      ? sessionStatus
      : (sessionStatus ?? metadataStatus);
  // A failed poll with an answer before keeps that answer (a short outage, a restart): only a
  // read that never succeeded replaces the interview with the error page (#421).
  const stateFailed = state.isError && state.data === undefined;
  const session = denied || restricted || stateFailed ? null : state.data?.session;
  const writable =
    writer !== null && session?.generation === writer.generation && !lost && !stateFailed;
  const live = ["active", "paused", "confirmed"].includes(status ?? "") && !!session;
  const refresh = useCallback(
    () => client.invalidateQueries({ queryKey: participantKey(viewer, id) }),
    [client, viewer, id],
  );
  // Which of the invitation's documents are read (#579): the person may leave some out before they begin.
  const documentChoice = useDocumentChoice(row?.documents);
  const action = useMutation({
    // "accept" accepts the current notice for a session begun under an older one, then continues.
    mutationFn: async (kind: "begin" | "accept" | "continue" | "takeover" | "pause") => {
      if (kind === "begin" || kind === "accept")
        await callApi(ROUTES.beginInterview, {
          params: { id },
          body: {
            noticeVersion: INTERVIEW_NOTICE_VERSION,
            // The choice is offered at the first start only, and only while the server sends
            // mails (ADR-0036); accepting a changed notice keeps what was chosen then.
            ...(kind === "begin" && mailOffered ? { mailNotifications: mailConsent } : {}),
            ...(kind === "begin" && documentChoice.read !== undefined
              ? { documents: [...documentChoice.read] }
              : {}),
          },
        });
      if (kind === "pause") {
        if (!writer) return;
        await callApi(ROUTES.pauseInterview, { params: { id }, body: { writer } });
        allowLeave.current = true;
        answer.clear();
        setWriter(null);
        try {
          await refresh();
          await navigate({ to: "/interviews" });
        } finally {
          allowLeave.current = false;
        }
        return;
      }
      const humanReview = status === "confirmed" || state.data?.aiAvailable === false;
      const acquired = await callApi(
        humanReview ? ROUTES.acquireInterviewReviewWriter : ROUTES.acquireInterviewWriter,
        {
          params: { id },
          body: { takeover: kind === "takeover", ...(writer === null ? {} : { writer }) },
        },
      );
      setOtherTab(!acquired.writable);
      setWriter(acquired.writer);
      setLost(false);
      if (acquired.writer && kind !== "begin" && !humanReview)
        await callApi(ROUTES.resumeInterview, {
          params: { id },
          body: { writer: acquired.writer },
        });
    },
    onError: (error) => {
      if (isForbidden(error)) setDenied(true);
      // Only a refusal of the token itself ends this tab's ownership. A network error, or a resume
      // refused while a reply or replan runs after the acquire renewed the lease, keeps the token,
      // so the next "Fortsetzen" presents it and renews the lease without a takeover.
      if (writerRefused(error)) setWriter(null);
      setLost(true);
    },
    onSettled: refresh,
  });
  const forbidden = denied || isForbidden(metadata.error) || isForbidden(state.error);
  // The session accepted an older data notice: the current one comes before the next turn.
  const noticeOutdated =
    live && !!session && !session.noticeAccepted && state.data?.aiAvailable === true;
  const answerEnabled =
    writable &&
    !noticeOutdated &&
    state.data?.aiAvailable === true &&
    status === "active" &&
    session?.replanState === "ready" &&
    !action.isPending &&
    !reviewMode;
  const answer = useInterviewAnswer({
    id,
    viewer,
    writer,
    revision: session?.revision ?? 0,
    enabled: answerEnabled,
    turnRunning: session?.turnRunning ?? false,
    discard: forbidden || restricted || !identity,
    blocked: (session?.budget?.blocked ?? null) !== null,
    sessionReadAt: state.dataUpdatedAt,
    onForbidden: () => setDenied(true),
    // The session and metadata only: the draft is read again once the turn has ended (a read
    // during the turn's tools meets a moving revision and is answered with 409).
    onDraft: () => {
      void client.invalidateQueries({
        queryKey: participantKey(viewer, id),
        predicate: (query) => query.queryKey.at(-1) !== "draft",
      });
    },
    onWriterLost: () => {
      setLost(true);
      setOtherTab(false);
    },
  });
  // "Interview beginnen" accepted the data notice: the assistant opens the conversation with a
  // greeting, what the department excerpt holds and its first question, once per empty session
  // (the server refuses a second opening). A failed opening leaves the first word to the person.
  const opened = useRef(false);
  useEffect(() => {
    if (
      opened.current ||
      !answerEnabled ||
      session?.canOpen !== true ||
      session.turnRunning ||
      (session.budget?.blocked ?? null) !== null ||
      answer.pending ||
      answer.attempt !== null ||
      answer.text !== ""
    )
      return;
    opened.current = true;
    answer.open();
  }, [answerEnabled, session, answer]);
  const exit = useAnswerExit({
    answer,
    active: !forbidden && !restricted && !!identity,
    allowLeave,
    fallback: heading,
  });
  // The header's Pausieren and the composer's recovery states share one pause flow: confirm while a
  // response runs or local text is unverified, otherwise pause directly.
  const pauseConfirm = !!session?.turnRunning || answer.pending || answer.unverifiedText;
  const requestPause = (from: HTMLElement) => {
    if (!pauseConfirm) {
      action.mutate("pause");
      return;
    }
    pauseOpener.current = from;
    setPauseOpen(true);
  };
  const withExit = (content: ReactNode) => (
    <>
      {exit}
      {content}
    </>
  );
  // A dialog that unmounted because nothing needs confirming any more must not reopen later.
  const pauseDialog = pauseConfirm && writable;
  useEffect(() => {
    if (!pauseDialog) setPauseOpen(false);
  }, [pauseDialog]);

  useEffect(() => {
    if (
      focusedAction.current &&
      !focusedAction.current.isConnected &&
      document.activeElement === document.body
    ) {
      explanation.current?.focus();
      focusedAction.current = null;
    }
  });
  useEffect(() => {
    if (!forbidden) return;
    setDenied(true);
    setWriter(null);
    client.removeQueries({ queryKey: [...participantKey(viewer, id), "session"] });
    client.removeQueries({ queryKey: [...participantKey(viewer, id), "draft"] });
    void client.invalidateQueries({ queryKey: sessionQuery.queryKey });
  }, [forbidden, client, viewer, id]);
  // A tab never receives another tab's token. Polling generation detects takeover; the server
  // still fences every action. Heartbeat extends only the lease, never participant activity.
  useEffect(() => {
    if (writer && session && session.generation > writer.generation) {
      setWriter(null);
      setOtherTab(true);
    }
  }, [writer, session]);
  // The tab renews its own lease (#394): every 20 s, and at once when it becomes visible again or
  // back online, since a background tab's timers sleep (the server renews a lapsed lease of the
  // same writer). Only a refusal of the writer itself, a takeover or pause in another tab, makes
  // this tab read-only; an outage keeps it writable and the next renewal tries again.
  useEffect(() => {
    if (!writer || !writable) return;
    let active = true;
    const controller = new AbortController();
    const renew = () => {
      void callApi(ROUTES.heartbeatInterviewWriter, {
        params: { id },
        body: { writer },
        signal: controller.signal,
      }).catch((error) => {
        if (!active) return;
        // A 403 here may only mean the interview just ended (a send, its grant gone): like a
        // refused writer, the session and metadata reads then decide between the outcome and a
        // real loss of access (#421).
        if (isForbidden(error) || writerRefused(error)) {
          setLost(true);
          setOtherTab(writerReplaced(error));
          void refresh();
        }
      });
    };
    // At once as well: the effect re-arms after an outage, whose lease may have lapsed (#421).
    renew();
    const visible = () => {
      if (document.visibilityState === "visible") renew();
    };
    const timer = setInterval(renew, 20_000);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", renew);
    return () => {
      active = false;
      controller.abort();
      clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", renew);
    };
  }, [id, writer, writable, refresh]);
  // „Fortsetzen“ (and „Hier übernehmen“ while another tab owns the interview): at the top of the
  // page and, during the review, again beside its consent box (#394).
  const readOnlyActions = (
    <>
      <Button
        variant="primary"
        disabled={action.isPending}
        onClick={() => action.mutate("continue")}
      >
        {t("interview.participant.continue")}
      </Button>
      {otherTab && (
        <ConfirmAction
          kind="takeover"
          pending={action.isPending}
          onConfirm={() => action.mutateAsync("takeover")}
        />
      )}
    </>
  );
  // An ended interview (sent, its grant gone) is the outcome, also after a late 403 of the draft
  // or the heartbeat: the participant reads „Vorschlag gesendet“, not a lost access (#421).
  if (row && restricted)
    return withExit(
      <ParticipantOutcome
        row={row}
        status={status ?? row.status}
        focusTarget={explanation}
        onRefresh={refresh}
        onForbidden={() => setDenied(true)}
      />,
    );
  if (forbidden || metadataFailed || stateFailed)
    return withExit(
      <>
        <Back />
        <div ref={explanation} tabIndex={-1} className="outline-none">
          <PageHeader
            eyebrow={t("interview.participant.title")}
            title={t(
              forbidden ? "interview.participant.accessLost" : "interview.participant.failed",
            )}
          />
        </div>
        <Panel>
          <PanelMessage>
            <span role="alert">{t("interview.participant.failed")}</span>{" "}
            {!forbidden && (
              <Button
                onClick={() => {
                  void metadata.refetch();
                  void state.refetch();
                }}
              >
                {t("interview.invitations.retry")}
              </Button>
            )}
          </PanelMessage>
        </Panel>
      </>,
    );
  if (!row || !state.data)
    return withExit(
      <Panel>
        <PanelMessage>{t("interview.participant.loading")}</PanelMessage>
      </Panel>,
    );
  return withExit(
    <>
      <Back />
      <div ref={heading} tabIndex={-1} className="outline-none">
        <PageHeader
          eyebrow={t("interview.participant.title")}
          title={row.departmentName ?? t("interview.participant.unknownDepartment")}
          subtitle={t(`interview.status.${state.data.invitation.status}`)}
        />
      </div>
      {action.isError && (
        <DialogNote role="alert">{t(participantActionProblem(action.error))}</DialogNote>
      )}
      {!state.data.aiAvailable && state.data.invitation.status !== "invited" && (
        <div ref={explanation} tabIndex={-1} className="outline-none">
          <DialogNote role="status">{t("interview.participant.unavailable")}</DialogNote>
        </div>
      )}
      {state.data.invitation.status === "invited" && !state.data.aiAvailable ? (
        // InterviewAccess design, "AI off … direct interview link": no data notice, no Begin.
        <div ref={explanation} tabIndex={-1} className="outline-none">
          <Panel title={t("interview.participant.unavailableTitle")}>
            <div className="space-y-4 p-[18px]">
              <DialogNote role="status">{t("interview.participant.unavailableInvited")}</DialogNote>
              <Button asChild>
                <Link to="/interviews" className="no-underline">
                  {t("interview.participant.toMine")}
                </Link>
              </Button>
            </div>
          </Panel>
        </div>
      ) : state.data.invitation.status === "invited" || noticeOutdated ? (
        <>
          {noticeOutdated && (
            <div ref={explanation} tabIndex={-1} className="outline-none">
              <DialogNote role="status">{t("interview.participant.noticeChanged")}</DialogNote>
            </div>
          )}
          <Panel title={t("interview.participant.noticeTitle")}>
            <div className="space-y-4 p-[18px]">
              <p className="text-sm text-text-2">{t("interview.participant.purpose")}</p>
              <ParticipantProcess row={row} />
              <ParticipantDocuments
                documents={row.documents}
                choice={noticeOutdated ? undefined : documentChoice}
                disabled={action.isPending}
              />
              <ParticipantFocus focus={state.data.invitation.focus} />
            </div>
          </Panel>
          <ParticipantDataNotice notice={state.data.dataNotice} />
          {mailOffered && !noticeOutdated && (
            <div className="flex flex-col gap-0.5">
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={mailConsent}
                  disabled={action.isPending}
                  aria-describedby={mailConsentHint}
                  onChange={(event) => setMailConsent(event.currentTarget.checked)}
                />
                {t("interview.participant.mailConsent")}
              </label>
              <p id={mailConsentHint} className="pl-[22px] text-[13px] text-text-2">
                {t("interview.participant.mailConsentHint")}
              </p>
            </div>
          )}
          {/* The participant's explicit consent: Begin stays disabled until it is ticked. */}
          <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
            <label className="flex min-h-10 items-center gap-2 font-medium text-sm">
              <input
                type="checkbox"
                checked={noticeConsent}
                disabled={action.isPending}
                onChange={(event) => setNoticeConsent(event.currentTarget.checked)}
              />
              {t("interview.participant.consent")}
            </label>
            <Button
              variant="primary"
              disabled={
                action.isPending ||
                !noticeConsent ||
                (!noticeOutdated && documentChoice.tooLong !== undefined)
              }
              onClick={() => action.mutate(noticeOutdated ? "accept" : "begin")}
            >
              {t("interview.participant.begin")}
            </Button>
          </div>
        </>
      ) : live && session ? (
        <>
          {session.replanState !== "ready" && (
            <DialogNote role="status">
              {t(
                session.replanState === "refused"
                  ? "interview.participant.replanRefused"
                  : "interview.participant.needsReplan",
              )}
            </DialogNote>
          )}
          {!writable && (
            <div ref={explanation} tabIndex={-1} className="outline-none">
              <DialogNote role="status">
                {t(otherTab ? "interview.participant.otherTab" : "interview.participant.readonly")}
              </DialogNote>
            </div>
          )}
          <div
            className="flex flex-wrap gap-2"
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLElement) focusedAction.current = event.target;
            }}
            onBlurCapture={() => {
              if (focusedAction.current?.isConnected) focusedAction.current = null;
            }}
          >
            {!writable && readOnlyActions}
            {writable &&
              (pauseConfirm ? (
                <ConfirmAction
                  kind="pause"
                  unsent={answer.unverifiedText}
                  pending={action.isPending}
                  onConfirm={() => action.mutateAsync("pause")}
                  open={pauseOpen}
                  onOpenChange={setPauseOpen}
                  restore={pauseOpener}
                />
              ) : (
                <Button disabled={action.isPending} onClick={() => action.mutate("pause")}>
                  {t("interview.participant.pause")}
                </Button>
              ))}
          </div>
          <div
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLElement) focusedAction.current = event.target;
            }}
            onBlurCapture={() => {
              if (focusedAction.current?.isConnected) focusedAction.current = null;
            }}
          >
            <InterviewChatWorkspace
              id={id}
              viewer={viewer}
              writer={writer}
              session={session}
              writable={writable && !action.isPending}
              unsent={answer.unverifiedText}
              answerPending={answer.pending}
              corrections={state.data.aiAvailable && status === "active"}
              onForbidden={() => setDenied(true)}
              onReviewMode={setReviewMode}
              readOnly={writable ? null : { otherTab, actions: readOnlyActions }}
            >
              {({ showDraft }) => (
                <Panel
                  title={t("interview.participant.transcript")}
                  className="flex h-full min-h-0 flex-col"
                  bodyClassName="flex min-h-0 flex-1 flex-col"
                >
                  <ConversationLog
                    label={t("interview.participant.transcript")}
                    change={`${session.transcript.length}:${answer.streamText.length}:${answer.pending}`}
                    sent={answer.pending}
                  >
                    {session.transcript.length === 0 && !answer.pending ? (
                      <p className="text-sm text-text-muted">
                        {t("interview.participant.noAnswers")}
                      </p>
                    ) : (
                      session.transcript.map((message) => (
                        <article key={message.id} className="space-y-1">
                          <h3 className="font-semibold text-[13px]">
                            {message.role === "user"
                              ? userLabel
                              : t("interview.participant.assistant")}
                          </h3>
                          {message.role === "assistant" ? (
                            <AssistantMarkdown text={message.text} />
                          ) : (
                            <p className="whitespace-pre-wrap break-words text-sm leading-6">
                              {message.text}
                            </p>
                          )}
                          {message.role === "assistant" && !message.complete && (
                            <p className="text-text-3 text-xs">
                              {t("interview.answer.incomplete")}
                            </p>
                          )}
                        </article>
                      ))
                    )}
                    <LiveAnswer
                      answer={answer}
                      transcript={session.transcript}
                      userLabel={userLabel}
                    />
                  </ConversationLog>
                  <AnswerComposer
                    answer={answer}
                    enabled={answerEnabled}
                    turnRunning={session.turnRunning}
                    explanation={explanation}
                    {...(writable ? { onPause: requestPause } : {})}
                    pausePending={action.isPending}
                    onShowDraft={showDraft}
                    {...(session.budget ? { budget: session.budget } : {})}
                  />
                </Panel>
              )}
            </InterviewChatWorkspace>
          </div>
          <details className="rounded-xl border border-border bg-surface p-4">
            <summary className="cursor-pointer text-[13px]">
              {t("interview.participant.retentionTitle")}
            </summary>
            <div className="mt-4">
              <ParticipantDataNotice notice={state.data.dataNotice} />
            </div>
          </details>
        </>
      ) : (
        <Panel>
          <PanelMessage>{t("interview.participant.ended")}</PanelMessage>
        </Panel>
      )}
      <ProposalReceipt row={row} />
    </>,
  );
}
export function Back() {
  const { t } = useTranslation();
  return (
    <Link to="/interviews" className="self-start text-[13px] text-accent hover:text-accent-hover">
      ← {t("interview.participant.back")}
    </Link>
  );
}
