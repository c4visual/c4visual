import {
  INTERVIEW_STREAM_LIMITS,
  type InterviewStreamEvent,
  type InterviewTurnRequest,
  type InterviewWriter,
} from "@c4visual/api-contract";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, sessionQuery } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { participantMetadataQuery, participantSessionQuery } from "./participant-queries";
import { streamInterviewTurn } from "./turn-client";

type Attempt = Readonly<Omit<InterviewTurnRequest, "writer">>;
type Terminal = Extract<InterviewStreamEvent, { type: "complete" | "error" }>;
/**
 * How an unpublished answer stopped: the turn-start draft check (InterviewStates F or G), or the
 * provider declined the answer at once (`notTaken`: the server kept nothing of it).
 */
export type DraftStop = "queueFull" | "waitEnded" | "notTaken";
type Refusal =
  | "revision_changed"
  | "writer_lost"
  | "not_ready"
  | "request_changed"
  | "turn_running";
function conflictRefusal(error: unknown): Refusal | undefined {
  if (
    !(error instanceof ApiRequestError) ||
    error.code !== "conflict" ||
    typeof error.details !== "object" ||
    error.details === null
  )
    return undefined;
  const reason: unknown = Reflect.get(error.details, "reason");
  return reason === "revision_changed" ||
    reason === "writer_lost" ||
    reason === "not_ready" ||
    reason === "request_changed" ||
    reason === "turn_running"
    ? reason
    : undefined;
}

const accessEnded = (error: unknown) =>
  isForbidden(error) || (error instanceof ApiRequestError && error.status === 401);
export function useInterviewAnswer(input: {
  readonly id: string;
  readonly viewer: string;
  readonly writer: InterviewWriter | null;
  readonly revision: number;
  readonly enabled: boolean;
  readonly turnRunning: boolean;
  readonly discard: boolean;
  /** The interview's budget already refuses the next answer: nothing is sent. */
  readonly blocked?: boolean;
  /** When the session (and with it `blocked`) was last read: `dataUpdatedAt` of its query. */
  readonly sessionReadAt?: number;
  readonly onForbidden: () => void;
  readonly onDraft?: () => void;
  readonly onWriterLost: () => void;
}) {
  const { locale } = useLocale();
  const client = useQueryClient();
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<"limit" | "invalid" | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [terminal, setTerminal] = useState<Terminal>();
  const [failed, setFailed] = useState(false);
  const [refusal, setRefusal] = useState<Refusal>();
  const [checked, setChecked] = useState(false);
  const [recorded, setRecorded] = useState(false);
  const [checking, setChecking] = useState(false);
  // The turn-start draft check stopped the turn before the text was published: refused
  // (InterviewStates F) or its queue wait ran out (InterviewStates G).
  const [draftStop, setDraftStop] = useState<DraftStop | null>(null);
  // The budget refused the answer before its text was published (the server's admission check):
  // the text stays editable, the session's budget names the limit.
  const [budgetStop, setBudgetStop] = useState<"interview" | "month" | null>(null);
  // The session read the stop was decided on: a later read whose budget no longer blocks (an
  // administrator raised the limit) ends the stop, so "Senden" is offered again.
  const budgetStopRead = useRef(0);
  // The assistant's opening reply could not be generated: the person simply writes first.
  const [openingFailed, setOpeningFailed] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [tool, setTool] = useState<Extract<InterviewStreamEvent, { type: "tool" }>["tool"]>();
  // The running attempt's turn ID, so the log can tell whether the saved conversation already
  // holds the sent text.
  const [turnId, setTurnId] = useState<string>();
  const current = useRef<AbortController | null>(null);
  const alive = useRef(true);
  const version = useRef(0);
  const turn = useRef<string | undefined>(undefined);
  const textParts = useRef<string[]>([]);
  // A tool ran since the last text: the next provider call's text starts a new paragraph.
  const toolSinceText = useRef(false);
  const paint = useRef<number | undefined>(undefined);
  const attemptRef = useRef<Attempt | null>(null);
  const clear = useCallback(() => {
    version.current++;
    current.current?.abort();
    current.current = null;
    if (paint.current !== undefined) cancelAnimationFrame(paint.current);
    paint.current = undefined;
    textParts.current = [];
    turn.current = undefined;
    setTurnId(undefined);
    attemptRef.current = null;
    setAttempt(null);
    setText("");
    setFieldError(null);
    setStreamText("");
    setTerminal(undefined);
    setFailed(false);
    setRefusal(undefined);
    setChecked(false);
    setRecorded(false);
    setDraftStop(null);
    setBudgetStop(null);
    setTool(undefined);
  }, []);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      version.current++;
      current.current?.abort();
      if (paint.current !== undefined) cancelAnimationFrame(paint.current);
    };
  }, []);
  useEffect(() => {
    if (input.discard) clear();
    else if (!input.enabled) current.current?.abort();
  }, [input.discard, input.enabled, clear]);
  useEffect(() => {
    if (
      budgetStop !== null &&
      input.blocked === false &&
      (input.sessionReadAt ?? 0) > budgetStopRead.current
    )
      setBudgetStop(null);
  }, [budgetStop, input.blocked, input.sessionReadAt]);

  /** Whether the attempt's text is saved in the conversation; `null` when the read failed. */
  const refresh = async (snapshot: Attempt, token: number): Promise<boolean | null> => {
    try {
      const session = participantSessionQuery(input.viewer, input.id);
      const metadata = participantMetadataQuery(input.viewer, input.id);
      // A poll already in flight may have started before the turn ended, and `fetchQuery` would
      // join it: cancel it, so the read-back starts after the turn's last event.
      await Promise.all([
        client.cancelQueries({ queryKey: session.queryKey, exact: true }),
        client.cancelQueries({ queryKey: metadata.queryKey, exact: true }),
      ]);
      const [state] = await Promise.all([
        client.fetchQuery({ ...session, staleTime: 0 }),
        client.fetchQuery({ ...metadata, staleTime: 0 }),
      ]);
      if (!alive.current || version.current !== token) return false;
      const saved =
        turn.current !== undefined &&
        state.session?.transcript.some(
          (entry) =>
            entry.id === turn.current && entry.role === "user" && entry.text === snapshot.text,
        ) === true;
      setChecked(true);
      setRecorded(saved);
      return saved;
    } catch (error) {
      if (alive.current && version.current === token) {
        setChecked(false);
        if (accessEnded(error)) {
          input.onForbidden();
          if (error instanceof ApiRequestError && error.status === 401)
            void client.resetQueries({ queryKey: sessionQuery.queryKey });
        }
      }
      return null;
    }
  };
  const mutation = useMutation({
    mutationFn: async (snapshot: Attempt) => {
      if (!input.writer || !input.enabled) return;
      const token = ++version.current;
      const controller = new AbortController();
      current.current = controller;
      setFailed(false);
      setRefusal(undefined);
      setChecked(false);
      setRecorded(false);
      setDraftStop(null);
      setBudgetStop(null);
      setOpeningFailed(false);
      setTerminal(undefined);
      setStreamText("");
      setTool(undefined);
      textParts.current = [];
      toolSinceText.current = false;
      let result: Terminal | undefined;
      try {
        result = await streamInterviewTurn({
          id: input.id,
          body: { ...snapshot, writer: { ...input.writer } },
          signal: controller.signal,
          onEvent: (event) => {
            if (!alive.current || version.current !== token || controller.signal.aborted) return;
            if (event.turnId !== null) {
              turn.current = event.turnId;
              setTurnId(event.turnId);
            }
            if (event.type === "text") {
              if (toolSinceText.current && textParts.current.length > 0)
                textParts.current.push("\n\n");
              toolSinceText.current = false;
              textParts.current.push(event.text);
              if (paint.current === undefined)
                paint.current = requestAnimationFrame(() => {
                  paint.current = undefined;
                  if (alive.current && version.current === token)
                    setStreamText(textParts.current.join(""));
                });
            }
            if (event.type === "tool") {
              toolSinceText.current = true;
              setTool(event.tool);
            }
            if (event.type === "draft") input.onDraft?.();
          },
        });
      } catch (error) {
        if (alive.current && version.current === token) {
          setFailed(true);
          setRefusal(conflictRefusal(error));
          if (accessEnded(error)) {
            input.onForbidden();
            if (error instanceof ApiRequestError && error.status === 401)
              void client.resetQueries({ queryKey: sessionQuery.queryKey });
          }
          if (error instanceof ApiRequestError && error.code === "conflict") input.onWriterLost();
        }
      } finally {
        if (alive.current && version.current === token) {
          if (paint.current !== undefined) cancelAnimationFrame(paint.current);
          paint.current = undefined;
          setStreamText(textParts.current.join(""));
          setTool(undefined);
          setTerminal(result);
          const saved = await refresh(snapshot, token);
          if (alive.current && version.current === token && snapshot.opening) {
            // The opening reply keeps no attempt: its text is the assistant's, and a failed one
            // leaves the conversation to the person's first answer.
            attemptRef.current = null;
            setAttempt(null);
            setTerminal(undefined);
            setOpeningFailed(result?.type !== "complete" || result.outcome !== "complete");
            current.current = null;
          } else if (alive.current && version.current === token) {
            if (
              saved &&
              result?.type === "complete" &&
              (result.outcome === "complete" ||
                (result.outcome === "duplicate" && result.reason === undefined))
            ) {
              // Only an accepted transcript entry plus completed result clears the composer.
              setText("");
              attemptRef.current = null;
              setAttempt(null);
            } else if (
              !saved &&
              result?.type === "complete" &&
              (result.outcome === "stopped" || result.outcome === "duplicate") &&
              (result.reason === "draft_unavailable" || result.reason === "draft_queue_timeout")
            ) {
              // The server stopped before publishing this text or calling the provider, and the
              // request ID is spent: keep the text editable; "Try again" (F) or "Check again" (G)
              // sends it as a new request. A repeat after a lost first response answers a
              // duplicate naming that stop.
              attemptRef.current = null;
              setAttempt(null);
              setDraftStop(result.reason === "draft_queue_timeout" ? "waitEnded" : "queueFull");
            } else if (
              saved === false &&
              result?.type === "complete" &&
              (result.outcome === "stopped" || result.outcome === "duplicate") &&
              result.reason === "refusal"
            ) {
              // The provider declined the answer before replying, and the server took it out of
              // the conversation: the text stays in the field to change and send as a new answer.
              // Only a read that confirms the answer is not saved says so: after a failed read
              // (`null`) a tool may already have changed the draft, so the generic recovery reads
              // the state again before anything is offered for sending.
              attemptRef.current = null;
              setAttempt(null);
              setDraftStop("notTaken");
            } else if (
              !saved &&
              result?.type === "complete" &&
              result.outcome === "stopped" &&
              result.reason === "budget_exhausted"
            ) {
              // Refused at admission, before the text was published or anything was sent: the
              // text stays editable for when an administrator raised the limit.
              attemptRef.current = null;
              setAttempt(null);
              budgetStopRead.current =
                client.getQueryState(participantSessionQuery(input.viewer, input.id).queryKey)
                  ?.dataUpdatedAt ?? 0;
              setBudgetStop(result.budgetScope ?? "interview");
            }
            current.current = null;
          }
        }
      }
    },
  });
  const send = () => {
    if (
      !input.enabled ||
      !input.writer ||
      input.turnRunning ||
      mutation.isPending ||
      checking ||
      input.blocked ||
      (refusal !== undefined && refusal !== "turn_running")
    )
      return;
    let snapshot = attemptRef.current;
    if (snapshot === null) {
      // A NUL character is refused by the server too (`InterviewTurnRequest`).
      if (!text.trim() || !text.isWellFormed() || text.includes("\u0000")) {
        setFieldError("invalid");
        return;
      }
      if (new TextEncoder().encode(text).byteLength > INTERVIEW_STREAM_LIMITS.answerBytes) {
        setFieldError("limit");
        return;
      }
      snapshot = Object.freeze({
        requestId: crypto.randomUUID(),
        revision: input.revision,
        locale,
        text,
      });
      attemptRef.current = snapshot;
      setAttempt(snapshot);
      turn.current = undefined;
      setTurnId(undefined);
    }
    mutation.mutate(snapshot);
  };
  /** The assistant's opening reply after "Interview beginnen" (the session says `canOpen`). */
  const open = () => {
    if (
      !input.enabled ||
      !input.writer ||
      input.turnRunning ||
      mutation.isPending ||
      checking ||
      input.blocked ||
      attemptRef.current !== null
    )
      return;
    const snapshot: Attempt = Object.freeze({
      requestId: crypto.randomUUID(),
      revision: input.revision,
      locale,
      opening: true as const,
    });
    attemptRef.current = snapshot;
    setAttempt(snapshot);
    turn.current = undefined;
    setTurnId(undefined);
    mutation.mutate(snapshot);
  };
  /** Re-reads the saved state; resolves whether the attempt's text is in the conversation, or
   * `null` when it could not be read (or no read ran). */
  const reload = async (): Promise<boolean | null> => {
    const snapshot = attemptRef.current;
    if (!snapshot || mutation.isPending || checking) return null;
    setChecking(true);
    try {
      return await refresh(snapshot, version.current);
    } finally {
      if (alive.current) setChecking(false);
    }
  };
  return {
    text,
    fieldError,
    attempt,
    terminal,
    failed,
    refusal,
    checked,
    recorded,
    checking,
    draftStop,
    budgetStop,
    openingFailed,
    opening: attempt?.opening === true,
    streamText,
    tool,
    turnId,
    pending: mutation.isPending,
    unsent: !!text && attempt === null,
    unverifiedText: !!text && !recorded,
    bytes: new TextEncoder().encode(text).byteLength,
    send,
    open,
    reload,
    stop: () => current.current?.abort(),
    clear,
    change: (value: string) => {
      if (attemptRef.current || mutation.isPending) return;
      if (
        value.length > INTERVIEW_STREAM_LIMITS.answerBytes ||
        new TextEncoder().encode(value).byteLength > INTERVIEW_STREAM_LIMITS.answerBytes
      ) {
        // Do not truncate or retain an arbitrarily large paste. Existing unsent text is preserved.
        setFieldError("limit");
        return;
      }
      setFieldError(null);
      setText(value);
    },
  };
}
export type InterviewAnswerState = ReturnType<typeof useInterviewAnswer>;
