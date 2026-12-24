import { INTERVIEW_STREAM_LIMITS, type InterviewBudgetState } from "@c4visual/api-contract";
import { type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { Chip } from "../views/ui/panel";
import { AssistantMarkdown } from "./assistant-markdown";
import type { InterviewAnswerState } from "./use-answer";

const WHITESPACE = /\s/;
/**
 * Where `saved` ends when it continues `stream` at `from`, comparing all but whitespace (the
 * server joins a call's text blocks with a line break the stream does not carry, and the live
 * text separates the calls with a blank line); `null` when it does not continue there. A stream
 * that ends inside `saved` is covered by it: a poll can read a saved reply before the slower
 * stream has delivered all of it.
 */
function continues(stream: string, from: number, saved: string): number | null {
  let position = from;
  for (const char of saved) {
    if (WHITESPACE.test(char)) continue;
    while (position < stream.length && WHITESPACE.test(stream[position] ?? "")) position++;
    if (position >= stream.length) return stream.length;
    if (!stream.startsWith(char, position)) return null;
    position += char.length;
  }
  return position;
}

/**
 * The part of the streamed text the saved conversation does not hold yet. The server saves each
 * provider call's text as an assistant entry as soon as the call ends, while the stream carries
 * every call of the turn: the entries after this turn's user entry (after none for the opening,
 * whose conversation was empty) are cut from the front of the stream, in order, also where the
 * stream has delivered only the start of a saved entry.
 */
export function unsavedStreamText(
  streamText: string,
  transcript: readonly { readonly id: string; readonly role: string; readonly text: string }[],
  turnId: string | undefined,
  opening: boolean,
): string {
  const user = transcript.findIndex((entry) => entry.role === "user" && entry.id === turnId);
  if (user === -1 && !opening) return streamText;
  let position = 0;
  for (const entry of transcript.slice(user + 1)) {
    if (entry.role !== "assistant") continue;
    const end = continues(streamText, position, entry.text);
    if (end === null) break;
    position = end;
  }
  return position === 0 ? streamText : streamText.slice(position).trimStart();
}

/**
 * The answer in flight in the conversation log. While it runs it is drawn as InterviewStates A
 * ("Aktive Antwort"): the sent text as the user's row (`userLabel`, the participant's name as
 * the Interview designs draw the log's user rows), until the saved conversation holds it, and at
 * once the assistant row with the "Antwort wird erstellt" chip, the streamed text and the
 * incomplete line. When the turn ends the user row goes; a text the server recorded comes back as
 * its transcript entry, and an F/H recovery puts it back in the field. Assistant text the turn
 * has already saved shows as its transcript entry only (`unsavedStreamText`).
 */
export function LiveAnswer({
  answer,
  transcript,
  userLabel,
}: {
  readonly answer: InterviewAnswerState;
  readonly transcript: readonly {
    readonly id: string;
    readonly role: "user" | "assistant";
    readonly text: string;
  }[];
  /** The log's user label; the saved user rows carry the same one. */
  readonly userLabel: string;
}) {
  const { t } = useTranslation();
  if (!answer.attempt) return null;
  const live = unsavedStreamText(answer.streamText, transcript, answer.turnId, answer.opening);
  if (!answer.pending)
    return live ? (
      <article className="space-y-1">
        <h3 className="font-semibold text-[13px]">{t("interview.participant.assistant")}</h3>
        <AssistantMarkdown text={live} />
        <p className="text-text-3 text-xs">{t("interview.answer.provisional")}</p>
      </article>
    ) : null;
  const recorded = transcript.some((entry) => entry.role === "user" && entry.id === answer.turnId);
  return (
    <>
      {!recorded && answer.attempt.text !== undefined && (
        <article className="space-y-1">
          <h3 className="font-semibold text-[13px]">{userLabel}</h3>
          <p className="whitespace-pre-wrap break-words text-sm leading-6">{answer.attempt.text}</p>
        </article>
      )}
      <article className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-2">
          <h3 className="font-semibold text-[13px]">{t("interview.participant.assistant")}</h3>
          <Chip>{t("interview.answer.preparingChip")}</Chip>
        </div>
        {live && <AssistantMarkdown text={live} />}
        <p className="text-text-3 text-xs">{t("interview.answer.notComplete")}</p>
      </article>
    </>
  );
}

/**
 * The InterviewStates design's recovery states of a sent answer (docs/design/interview.md,
 * "Recovery and unavailable states"). F (`draft_unavailable`) and G (`draft_queue_timeout`, the
 * turn-start queue wait ran out) are not attempts any more: `draftStop` draws them.
 * `changed` and `budget` have no design state and keep their sentence.
 */
type Recovery =
  | "incomplete" // B
  | "usage" // C
  | "interviewLimit" // D
  | "monthLimit" // E
  | "checking" // H: the attempt's end is not confirmed; "Erneut versuchen" repeats it
  | "ended" // I: the server confirmed the attempt ended
  | "changed"
  | "budget";
const CHANGED = new Set(["revision_changed", "request_changed", "writer_lost", "not_ready"]);
function recoveryOf(answer: InterviewAnswerState): Recovery {
  if (answer.refusal) return answer.refusal === "turn_running" ? "checking" : "changed";
  const event = answer.terminal;
  // A lost connection or Stop: the client cannot tell H from I until the server answers.
  if (answer.failed || !event) return "checking";
  if (event.type === "error")
    return event.reason === "turn_running"
      ? "checking"
      : CHANGED.has(event.reason)
        ? "changed"
        : "ended";
  switch (event.reason) {
    case undefined:
    case "request_in_progress":
      // A completed result whose text the read-back has not confirmed yet, or a duplicate of a
      // request that is still running: repeating the same request settles it.
      return "checking";
    case "budget_exhausted":
      return event.budgetScope === "month"
        ? "monthLimit"
        : event.budgetScope === "interview"
          ? "interviewLimit"
          : "budget";
    case "count_failed":
      return "usage";
    case "timeout":
    case "request_not_completed":
    // The provider's rate limit, overload or a lost connection outlasted the server's retries:
    // the attempt ended and the same answer can be sent again, as after a timeout. The
    // person reads nothing of the provider; the class is on the admin's settings page.
    case "rate_limited":
    case "provider_unavailable":
    case "network":
      return "ended";
    default:
      return "incomplete";
  }
}
const BOARD = {
  incomplete: { action: "interview.answer.edit", pause: true },
  usage: { action: "interview.answer.checkAgain", pause: true },
  interviewLimit: { action: "interview.answer.viewDraft", pause: true },
  monthLimit: { action: "interview.answer.viewDraft", pause: true },
  checking: { action: "interview.answer.tryAgain", pause: false },
  ended: { action: "interview.answer.tryAgain", pause: true },
} as const;
type BoardRecovery = keyof typeof BOARD;
/** The i18n key stem of F, G and a declined answer: `<stem>Title`, `<stem>Chip`, notice `<stem>`. */
const DRAFT_STOP = {
  queueFull: "draftUnavailable",
  waitEnded: "draftWaitEnded",
  notTaken: "answerNotTaken",
} as const;
const onBoard = (value: Recovery): value is BoardRecovery => value in BOARD;
/** From this share of its limit on the participant reads "Budget fast aufgebraucht". */
export const BUDGET_WARNING_PERCENT = 80;

function RecoveryHead(props: {
  readonly id: string;
  readonly title: string;
  readonly chip: string;
  readonly notice: string;
  readonly meta?: string;
}) {
  return (
    <section aria-labelledby={props.id} className="space-y-2">
      <div className="flex flex-wrap items-center gap-3">
        <h3 id={props.id} className="font-semibold text-[13px]">
          {props.title}
        </h3>
        <Chip>{props.chip}</Chip>
      </div>
      <DialogNote role="status">{props.notice}</DialogNote>
      {props.meta && <p className="text-text-3 text-xs">{props.meta}</p>}
    </section>
  );
}

export function AnswerComposer(props: {
  readonly answer: InterviewAnswerState;
  readonly enabled: boolean;
  readonly turnRunning: boolean;
  readonly explanation: RefObject<HTMLDivElement | null>;
  /** The page's pause flow (with its confirmation while local text is unverified); absent while
   * the page offers no pause. */
  readonly onPause?: (opener: HTMLElement) => void;
  readonly pausePending?: boolean;
  /** Brings the draft into view (the Draft tab at narrow widths). */
  readonly onShowDraft?: () => void;
  /** The interview's token use; left out by older servers. */
  readonly budget?: InterviewBudgetState;
}) {
  const { answer } = props;
  const { t } = useTranslation();
  const field = useId();
  const heading = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const lockLine = useRef<HTMLParagraphElement>(null);
  const previousEnabled = useRef(props.enabled);
  const [discard, setDiscard] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const busy = answer.pending || props.turnRunning || answer.checking;
  const editable = props.enabled && !busy && answer.attempt === null;
  const waiting = answer.attempt !== null && !answer.pending;
  // InterviewStates F and G: the text was never published, so it stays editable and "Try again"
  // (F) or "Check again" (G) sends it as a new request; no discard dialog and no "check saved
  // state" step apply.
  const draftStop = answer.attempt === null && !answer.pending ? answer.draftStop : null;
  // The keyboard hint sits beside "Senden" in the actions row, as the Interview designs draw it;
  // the InterviewStates design draws no hint beside its recovery actions, nor while a turn
  // runs, here or elsewhere (its running state names only the lock).
  // The budget refuses the next answer before anything is sent (InterviewStates D/E without an
  // attempt): the server's admission refused it, or the session's estimate says it cannot fit.
  const blockedScope =
    answer.attempt === null && !answer.pending
      ? (answer.budgetStop ?? props.budget?.blocked ?? null)
      : null;
  const nearLimit =
    blockedScope === null &&
    props.budget !== undefined &&
    props.budget.usedTokens * 100 >= props.budget.limitTokens * BUDGET_WARNING_PERCENT;
  const offersSend =
    answer.attempt === null && draftStop === null && blockedScope === null && !props.turnRunning;
  const recovery = waiting ? recoveryOf(answer) : null;
  const board = recovery !== null && onBoard(recovery) ? recovery : null;
  // InterviewStates A ("Aktive Antwort"): while this tab's answer is created, or another
  // tab's turn runs, the field is disabled with the design's placeholder and lock line, and the
  // actions row draws a disabled "Senden" before "Antwort anhalten" (this tab's turn only).
  // A recovery state of this tab's attempt keeps its own design state.
  const locked = answer.pending || (props.turnRunning && answer.attempt === null && !draftStop);
  const previousLocked = useRef(locked);
  // Whether the focus was in the composer while it was locked: the lock's own elements unmount
  // when it ends, so the focus is given back to the composer then.
  const lockHeldFocus = useRef(false);
  // A disabled field or button drops the focus. Before the browser moves it to the page, a focus in
  // the composer (or, right after this tab's own send, none) moves to "Antwort anhalten", or to the
  // lock line while another tab's turn runs. A composer that is no longer enabled leaves the focus
  // to the takeover/revocation rule below (the explanatory state). When the lock ends, a focus it
  // held (now on the page) returns to the field if it is editable, otherwise to the first enabled
  // action (a recovery state's), and to the explanatory state when the composer was disabled.
  useLayoutEffect(() => {
    const focus = document.activeElement;
    const onPage = !focus || focus === document.body;
    if (locked && !previousLocked.current) {
      if (props.enabled && (form.current?.contains(focus) || (answer.pending && onPage))) {
        (stopButton.current ?? lockLine.current)?.focus();
        lockHeldFocus.current = true;
      }
    } else if (!locked && previousLocked.current) {
      if (lockHeldFocus.current && (onPage || form.current?.contains(focus))) {
        if (!props.enabled) props.explanation.current?.focus();
        else if (editable) textarea.current?.focus();
        else
          (
            form.current?.querySelector<HTMLElement>("button:not(:disabled)") ?? textarea.current
          )?.focus();
      }
      lockHeldFocus.current = false;
    }
    previousLocked.current = locked;
  }, [locked, answer.pending, props.enabled, props.explanation, editable]);
  useEffect(() => {
    if (previousEnabled.current && !props.enabled && document.activeElement === textarea.current)
      props.explanation.current?.focus();
    previousEnabled.current = props.enabled;
  }, [props.enabled, props.explanation]);
  // A saved answer frees the composer for the next one; an unverified copy is only discarded
  // after the existing confirmation.
  const revise = (from: HTMLElement) => {
    if (answer.recorded) {
      answer.clear();
      requestAnimationFrame(() => textarea.current?.focus());
    } else {
      opener.current = from;
      setDiscard(true);
    }
  };
  // B and I: the server may already hold an answer whose automatic read-back failed, so the saved
  // state is read again before anything is discarded; a failed read keeps the panel as it is.
  const reviseChecked = (from: HTMLElement) => {
    if (answer.recorded || answer.checked) {
      revise(from);
      return;
    }
    void answer.reload().then((saved) => {
      if (saved === null) return;
      if (saved) {
        answer.clear();
        requestAnimationFrame(() => textarea.current?.focus());
      } else {
        opener.current = from;
        setDiscard(true);
      }
    });
  };
  const act = (from: HTMLElement) => {
    switch (board) {
      case "incomplete":
      case "ended":
        reviseChecked(from);
        return;
      case "usage":
        void answer.reload().then((saved) => {
          if (!saved) return;
          answer.clear();
          requestAnimationFrame(() => textarea.current?.focus());
        });
        return;
      case "interviewLimit":
      case "monthLimit":
        props.onShowDraft?.();
        return;
    }
  };
  const pause = (shown: boolean) =>
    shown &&
    props.onPause && (
      <Button
        disabled={props.pausePending}
        onClick={(event) => props.onPause?.(event.currentTarget)}
      >
        {t("interview.participant.pause")}
      </Button>
    );
  // The facts the design's notice lacks follow it as further sentences (docs/design/interview.md).
  const notice = (state: BoardRecovery) =>
    [
      t(`interview.answer.recovery.${state}.notice`),
      state === "usage" ? t("interview.answer.countSent") : "",
      state === "interviewLimit" ? t("interview.budget.raise") : "",
      state === "monthLimit" ? t("interview.budget.raiseMonth") : "",
      state === "checking" ? t("interview.answer.sameRequest") : "",
      t(answer.recorded ? "interview.answer.saved" : "interview.answer.unverified"),
    ]
      .filter(Boolean)
      .join(" ");
  return (
    <div className="space-y-3 border-border border-t p-[18px]">
      {/* InterviewStates A draws no status line above the form: the running answer shows in the
          log (LiveAnswer). The polite live text stays for screen readers. */}
      <p role="status" aria-live="polite" className="sr-only">
        {answer.pending
          ? t(answer.tool ? "interview.answer.updating" : "interview.answer.preparing")
          : props.turnRunning
            ? t("interview.answer.runningElsewhere")
            : ""}
      </p>
      {blockedScope && (
        <RecoveryHead
          id={heading}
          title={t(
            `interview.answer.recovery.${blockedScope === "month" ? "monthLimit" : "interviewLimit"}.title`,
          )}
          chip={t(
            `interview.answer.recovery.${blockedScope === "month" ? "monthLimit" : "interviewLimit"}.chip`,
          )}
          notice={[
            t(
              `interview.answer.recovery.${blockedScope === "month" ? "monthLimit" : "interviewLimit"}.notice`,
            ),
            t(blockedScope === "month" ? "interview.budget.raiseMonth" : "interview.budget.raise"),
            answer.text ? t("interview.budget.textKept") : "",
          ]
            .filter(Boolean)
            .join(" ")}
        />
      )}
      {nearLimit && props.budget && (
        <DialogNote role="status">
          <strong>{t("interview.budget.nearTitle")}</strong>{" "}
          {t("interview.budget.near", {
            percent: Math.min(
              100,
              Math.floor((props.budget.usedTokens * 100) / props.budget.limitTokens),
            ),
          })}
        </DialogNote>
      )}
      {answer.openingFailed && answer.attempt === null && !answer.pending && (
        <DialogNote role="status">{t("interview.answer.openingFailed")}</DialogNote>
      )}
      {draftStop && (
        <RecoveryHead
          id={heading}
          title={t(`interview.answer.${DRAFT_STOP[draftStop]}Title`)}
          chip={t(`interview.answer.${DRAFT_STOP[draftStop]}Chip`)}
          notice={t(`interview.answer.${DRAFT_STOP[draftStop]}`)}
        />
      )}
      {board && (
        <RecoveryHead
          id={heading}
          title={t(`interview.answer.recovery.${board}.title`)}
          chip={t(`interview.answer.recovery.${board}.chip`)}
          notice={notice(board)}
          {...(board === "checking" || board === "ended"
            ? { meta: t(`interview.answer.recovery.${board}.meta`) }
            : {})}
        />
      )}
      {(recovery === "changed" || recovery === "budget") && (
        <DialogNote role="status">
          {t(
            recovery === "changed"
              ? "interview.answer.stateChanged"
              : "interview.answer.budgetLimit",
          )}{" "}
          {t(answer.recorded ? "interview.answer.recorded" : "interview.answer.unverified")}
        </DialogNote>
      )}
      <form
        ref={form}
        onFocus={() => {
          if (locked) lockHeldFocus.current = true;
        }}
        onSubmit={(event) => {
          event.preventDefault();
          answer.send();
        }}
        aria-label={t("interview.answer.label")}
        className="space-y-3"
      >
        <label htmlFor={field} className="block font-medium text-[13px]">
          {t("interview.answer.label")}
        </label>
        <textarea
          ref={textarea}
          id={field}
          rows={4}
          // InterviewStates A: the sent text shows as the log's user row, so the locked field is
          // empty and shows its placeholder; a recovery state shows the text again.
          value={answer.pending ? "" : answer.text}
          disabled={!props.enabled || locked}
          readOnly={!editable}
          aria-invalid={answer.fieldError !== null}
          aria-describedby={[
            locked ? `${field}-lock` : `${field}-hint`,
            offersSend ? `${field}-keys` : "",
            answer.fieldError ? `${field}-error` : "",
          ]
            .filter(Boolean)
            .join(" ")}
          className="box-border w-full resize-y rounded-lg border border-border-input bg-surface px-2.5 py-2 text-sm text-text leading-5 placeholder:text-text-muted disabled:opacity-60"
          placeholder={t(
            locked ? "interview.answer.lockedPlaceholder" : "interview.answer.placeholder",
          )}
          onChange={(event) => answer.change(event.target.value)}
          onKeyDown={(event) => {
            if (
              (event.ctrlKey || event.metaKey) &&
              event.key === "Enter" &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              answer.send();
            }
          }}
        />
        {/* InterviewStates A draws the lock line, and no paste hint or size, under the field. */}
        {locked ? (
          <p id={`${field}-lock`} ref={lockLine} tabIndex={-1} className="text-text-3 text-xs">
            {t("interview.answer.locked")}
          </p>
        ) : (
          <div id={`${field}-hint`} className="space-y-1 text-text-3 text-xs">
            <p>{t("interview.answer.hint")}</p>
            <p>
              {t("interview.answer.size", {
                bytes: answer.bytes,
                limit: INTERVIEW_STREAM_LIMITS.answerBytes,
              })}
            </p>
          </div>
        )}
        {answer.fieldError && (
          <p id={`${field}-error`} role="alert" className="text-[13px] text-text-2">
            {t(
              answer.fieldError === "limit"
                ? "interview.answer.limitRejected"
                : "interview.answer.invalid",
            )}
          </p>
        )}
        {/* Desktop (Interview design): the hint grows left of the buttons. Narrow (InterviewNarrow
            design): the short hint is a line above a full-width "Senden". The hidden variant is
            display:none, so the textarea's description reads only the visible one. */}
        <div className="flex flex-col gap-3 lg:flex-row lg:flex-wrap lg:items-center lg:justify-end lg:gap-2">
          {offersSend && (
            <p id={`${field}-keys`} className="text-text-muted text-xs leading-[18px] lg:grow">
              <span className="lg:hidden">{t("interview.answer.keyboardShort")}</span>
              <span className="hidden lg:inline">{t("interview.answer.keyboard")}</span>
            </p>
          )}
          {locked ? (
            <>
              <Button type="submit" variant="primary" disabled>
                {t("interview.answer.send")}
              </Button>
              {answer.pending && (
                <Button ref={stopButton} onClick={answer.stop}>
                  {t("interview.answer.stop")}
                </Button>
              )}
            </>
          ) : answer.attempt === null ? (
            <>
              <Button
                type="submit"
                variant="primary"
                disabled={
                  !editable ||
                  !answer.text.trim() ||
                  answer.fieldError !== null ||
                  blockedScope !== null
                }
              >
                {t(
                  draftStop === "queueFull"
                    ? "interview.answer.tryAgain"
                    : draftStop === "waitEnded"
                      ? "interview.answer.checkAgain"
                      : "interview.answer.send",
                )}
              </Button>
              {pause(draftStop !== null || blockedScope !== null)}
            </>
          ) : board === "checking" ? (
            // H: the same request ID again; the server answers with the attempt's actual end.
            <Button type="submit" variant="primary" disabled={!props.enabled || busy}>
              {t(BOARD.checking.action)}
            </Button>
          ) : board ? (
            <>
              <Button
                variant="primary"
                disabled={!props.enabled || busy}
                onClick={(event) => act(event.currentTarget)}
              >
                {t(BOARD[board].action)}
              </Button>
              {pause(BOARD[board].pause)}
            </>
          ) : (
            waiting && (
              <>
                <Button
                  disabled={answer.checking || answer.pending}
                  onClick={() => void answer.reload()}
                >
                  {t("interview.answer.check")}
                </Button>
                {answer.checked && !busy && props.enabled && (
                  <Button onClick={(event) => revise(event.currentTarget)}>
                    {t("interview.answer.another")}
                  </Button>
                )}
              </>
            )
          )}
        </div>
      </form>
      <Dialog open={discard} onOpenChange={setDiscard}>
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (opener.current?.isConnected) opener.current.focus();
            else textarea.current?.focus();
          }}
        >
          <div className="space-y-2 border-border border-b px-[18px] py-4">
            <DialogTitle>{t("interview.answer.discardTitle")}</DialogTitle>
            <DialogDescription>{t("interview.answer.discardNote")}</DialogDescription>
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            <Button onClick={() => setDiscard(false)}>{t("interview.participant.cancel")}</Button>
            <Button
              variant="primary"
              onClick={() => {
                answer.clear();
                setDiscard(false);
              }}
            >
              {t("interview.answer.discard")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
