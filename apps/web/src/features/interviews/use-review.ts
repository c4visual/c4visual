import {
  type InterviewConfirmation,
  type InterviewSubmission,
  type InterviewWriter,
  ROUTES,
} from "@c4visual/api-contract";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError, callApi, sessionQuery } from "../../lib/api";
import { participantKey } from "./participant-queries";

export function interviewReviewProblem(error: unknown) {
  if (!(error instanceof ApiRequestError)) return "interview.confirmation.failed" as const;
  const detail = error.details !== null && typeof error.details === "object" ? error.details : {};
  const reason = Reflect.get(detail, "reason");
  // The assistant was switched off or has no key: the server admits no draft write without it.
  if (error.code === "service_unavailable" && (reason === "disabled" || reason === "missing_key"))
    return "interview.participant.unavailable" as const;
  if (reason === "overloaded" || reason === "session_busy" || reason === "queue_timeout")
    return "interview.confirmation.overloaded" as const;
  if (reason === "execution_timeout") return "interview.confirmation.timeout" as const;
  if (reason === "review_refused") return "interview.confirmation.refused" as const;
  if (reason === "submission_not_started") return "interview.confirmation.notStarted" as const;
  if (reason === "no-changes") return "interview.confirmation.empty" as const;
  if (error.code === "conflict") return "interview.confirmation.changed" as const;
  if (error.code === "network_error" || error.code === "invalid_response")
    return "interview.confirmation.unknown" as const;
  return "interview.confirmation.failed" as const;
}

/** One explicit human consent; a lost write response only offers a read of the SAME attempt. */
export function useInterviewReview(input: {
  readonly id: string;
  readonly viewer: string;
  readonly writer: InterviewWriter | null;
  readonly revision: number;
  readonly writable: boolean;
  readonly turnRunning: boolean;
  readonly discard: boolean;
  readonly onForbidden: () => void;
}) {
  const client = useQueryClient();
  const [confirmation, setConfirmation] = useState<InterviewConfirmation | null>(null);
  const [submission, setSubmission] = useState<InterviewSubmission | null>(null);
  const [error, setError] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const busyRef = useRef(false);
  const epoch = useRef(0);
  const alive = useRef(true);
  const current = useRef(input);
  current.current = input;
  const ownership = useRef(input.writer);
  // Once a send went through the interview's grant is gone: a draft read would answer 403 and turn
  // the sent page into „Zugriff geändert“, so the refresh then leaves the draft alone (#421).
  const sent = useRef(false);
  const refresh = useCallback(
    () =>
      client.invalidateQueries({
        queryKey: participantKey(input.viewer, input.id),
        ...(sent.current ? { predicate: (query) => query.queryKey.at(-1) !== "draft" } : {}),
      }),
    [client, input.viewer, input.id],
  );
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      epoch.current++;
    };
  }, []);
  useEffect(() => {
    if (input.discard) {
      epoch.current++;
      setConfirmation(null);
      setSubmission(null);
      setError(undefined);
      setUncertain(false);
    }
  }, [input.discard]);
  useEffect(() => {
    const previous = ownership.current;
    // A writer lost to another tab (null) keeps the frozen review on screen, locked, with the
    // panel's „Ein anderes Fenster bearbeitet …“ and „Hier übernehmen“; only a writer of this
    // tab's own, different from the one the review was made with, drops it (#421).
    if (input.writer === null) return;
    ownership.current = input.writer;
    if (
      previous !== null &&
      (input.writer.token !== previous.token || input.writer.generation !== previous.generation)
    ) {
      epoch.current++;
      setConfirmation(null);
      // A submission that waited for this writer's renewed consent goes with the confirmation:
      // without it the workspace would show neither the review nor the conversation. An
      // uncertain or running write still requires canonical GET status, even after ownership
      // changes.
      setSubmission((value) =>
        value?.state === "reconfirmation_required" || value?.state === "refused" ? null : value,
      );
      setError(undefined);
    }
  }, [input.writer]);
  // The draft moved on under a kept review (a resume replanned on a newer main): the frozen
  // summary no longer matches, so it goes, with the reason, instead of a locked panel (#421).
  useEffect(() => {
    if (busyRef.current || uncertain || !confirmation || input.revision <= confirmation.revision)
      return;
    if (submission !== null && submission.state !== "reconfirmation_required") return;
    epoch.current++;
    setConfirmation(null);
    setSubmission(null);
    setError(new ApiRequestError("conflict", 409, "The draft changed", {}));
  }, [input.revision, confirmation, submission, uncertain]);
  const valid = (token: number) =>
    alive.current && epoch.current === token && !current.current.discard;
  const run = async (operation: (token: number) => Promise<void>) => {
    if (busyRef.current || input.discard) return;
    busyRef.current = true;
    setBusy(true);
    setError(undefined);
    const token = epoch.current;
    try {
      await operation(token);
    } catch (failure) {
      if (valid(token)) {
        setError(failure);
        if (
          failure instanceof ApiRequestError &&
          (failure.status === 401 || failure.status === 403)
        ) {
          epoch.current++;
          setConfirmation(null);
          setSubmission(null);
          input.onForbidden();
          void client.invalidateQueries({ queryKey: sessionQuery.queryKey });
        }
      }
    } finally {
      // Canonical metadata may replace this workspace with the pending-outcome screen. Do not
      // briefly enable its old status button while that read is still changing the component.
      try {
        await refresh();
      } finally {
        busyRef.current = false;
        if (alive.current) setBusy(false);
      }
    }
  };
  const acceptResult = (result: InterviewSubmission, token: number) => {
    if (!valid(token)) return;
    setUncertain(false);
    if (result.state === "submitted" || result.state === "submitting") sent.current = true;
    setSubmission(result);
    if (result.state === "reconfirmation_required") setConfirmation(result.confirmation);
    else if (result.state === "refused") setConfirmation(null);
  };
  const prepare = () =>
    run(async (token) => {
      if (!input.writer || !input.writable || input.turnRunning || uncertain) return;
      const result = await callApi(ROUTES.prepareInterviewConfirmation, {
        params: { id: input.id },
        body: { writer: input.writer, revision: input.revision },
      });
      if (!valid(token)) return;
      setConfirmation(result);
      setSubmission(null);
    });
  const send = () =>
    run(async (token) => {
      const frozen = confirmation,
        writer = input.writer;
      if (
        !frozen ||
        !writer ||
        !input.writable ||
        input.turnRunning ||
        uncertain ||
        (submission !== null &&
          submission.state !== "reconfirmation_required" &&
          submission.state !== "refused")
      )
        return;
      const request = {
        writer: { ...writer },
        revision: frozen.revision,
        confirmationId: frozen.id,
        confirmationHash: frozen.confirmationHash,
      };
      // Set before the first write: even a missing confirm response is ambiguous to the browser.
      setUncertain(true);
      const confirmed = await callApi(ROUTES.confirmInterview, {
        params: { id: input.id },
        body: { ...request, accepted: true },
      });
      if (
        !valid(token) ||
        !current.current.writable ||
        current.current.writer?.generation !== writer.generation ||
        current.current.writer.token !== writer.token
      )
        return;
      setConfirmation(confirmed);
      const result = await callApi(ROUTES.submitInterview, {
        params: { id: input.id },
        body: {
          ...request,
          revision: confirmed.revision,
          confirmationId: confirmed.id,
          confirmationHash: confirmed.confirmationHash,
        },
      });
      acceptResult(result, token);
    });
  const check = () =>
    run(async (token) => {
      try {
        acceptResult(
          await callApi(ROUTES.interviewSubmission, { params: { id: input.id } }),
          token,
        );
      } catch (failure) {
        if (failure instanceof ApiRequestError && failure.status === 404 && valid(token)) {
          // No canonical attempt: require another explicit review/consent; never automatically POST.
          setUncertain(false);
          setConfirmation(null);
          setSubmission(null);
          throw new ApiRequestError("not_found", 404, "No submission attempt", {
            reason: "submission_not_started",
          });
        }
        throw failure;
      }
    });
  const back = () =>
    run(async (token) => {
      if (
        !input.writer ||
        !input.writable ||
        input.turnRunning ||
        uncertain ||
        (submission !== null &&
          submission.state !== "reconfirmation_required" &&
          submission.state !== "refused")
      )
        return;
      await callApi(ROUTES.reopenInterview, {
        params: { id: input.id },
        body: { writer: input.writer, revision: confirmation?.revision ?? input.revision },
      });
      if (!valid(token)) return;
      setConfirmation(null);
      setSubmission(null);
    });
  return { confirmation, submission, error, busy, uncertain, prepare, send, check, back };
}
export type InterviewReviewState = ReturnType<typeof useInterviewReview>;
