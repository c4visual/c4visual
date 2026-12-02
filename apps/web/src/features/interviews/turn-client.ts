import {
  ApiError,
  INTERVIEW_STREAM_LIMITS,
  InterviewStreamEvent,
  InterviewTurnRequest,
  ROUTES,
  routeUrl,
} from "@c4visual/api-contract";
import { ApiRequestError } from "../../lib/api";

type Terminal = Extract<InterviewStreamEvent, { type: "complete" | "error" }>;
const bytes = (text: string) => new TextEncoder().encode(text).byteLength;
const invalid = () => new ApiRequestError("invalid_response", 200, "Invalid interview stream");

/** One bounded POST connection; GET history, not token replay, is authoritative on reconnect. */
export async function streamInterviewTurn(input: {
  readonly id: string;
  readonly body: InterviewTurnRequest;
  readonly signal: AbortSignal;
  readonly onEvent: (event: InterviewStreamEvent) => void;
}): Promise<Terminal> {
  const body = InterviewTurnRequest.parse(input.body);
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), 600_000);
  const signal = AbortSignal.any([input.signal, deadline.signal]);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let ended = false;
  try {
    const response = await fetch(routeUrl(ROUTES.interviewTurn, { params: { id: input.id } }), {
      method: ROUTES.interviewTurn.method,
      credentials: "same-origin",
      headers: { accept: "text/event-stream", "content-type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.body) throw invalid();
    reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let received = 0;
    let pending = "";
    let sequence = 0;
    let revision = body.revision;
    let turnId: string | undefined;
    let terminal: Terminal | undefined;
    const maximum = response.ok
      ? INTERVIEW_STREAM_LIMITS.connectionBytes
      : INTERVIEW_STREAM_LIMITS.frameBytes;
    if (
      response.ok &&
      response.headers.get("content-type")?.split(";")[0]?.trim() !== "text/event-stream"
    )
      throw invalid();
    for (;;) {
      const chunk = await reader.read();
      if (signal.aborted) throw new DOMException("Stream ended", "AbortError");
      if (chunk.done) {
        pending += decoder.decode();
        ended = true;
        break;
      }
      received += chunk.value.byteLength;
      if (received > maximum) throw invalid();
      pending += decoder.decode(chunk.value, { stream: true });
      if (!response.ok) continue;
      pending = pending.replaceAll("\r\n", "\n");
      let boundary = pending.indexOf("\n\n");
      while (boundary >= 0) {
        const frame = pending.slice(0, boundary);
        pending = pending.slice(boundary + 2);
        if (
          terminal ||
          bytes(`${frame}\n\n`) > INTERVIEW_STREAM_LIMITS.frameBytes ||
          sequence >= INTERVIEW_STREAM_LIMITS.events
        )
          throw invalid();
        const lines = frame.split("\n");
        if (
          lines.length !== 2 ||
          !lines[0]?.startsWith("event: ") ||
          !lines[1]?.startsWith("data: ")
        )
          throw invalid();
        let payload: unknown;
        try {
          payload = JSON.parse(lines[1].slice(6));
        } catch {
          throw invalid();
        }
        const parsed = InterviewStreamEvent.safeParse(payload);
        if (!parsed.success) throw invalid();
        const event = parsed.data;
        if (
          event.type !== lines[0].slice(7) ||
          event.interviewId !== input.id ||
          event.requestId !== body.requestId ||
          event.sequence !== sequence++ ||
          event.revision < revision ||
          (turnId !== undefined && event.turnId !== turnId)
        )
          throw invalid();
        if (event.turnId !== null) turnId = event.turnId;
        revision = event.revision;
        if (signal.aborted) throw new DOMException("Stream ended", "AbortError");
        input.onEvent(event);
        if (event.type === "complete" || event.type === "error") terminal = event;
        boundary = pending.indexOf("\n\n");
      }
      if (bytes(pending) > INTERVIEW_STREAM_LIMITS.frameBytes) throw invalid();
    }
    if (!response.ok) {
      let payload: unknown;
      try {
        payload = JSON.parse(pending);
      } catch {
        throw new ApiRequestError(
          "invalid_response",
          response.status,
          "Invalid interview response",
        );
      }
      const error = ApiError.safeParse(payload);
      if (!error.success)
        throw new ApiRequestError(
          "invalid_response",
          response.status,
          "Invalid interview response",
        );
      throw new ApiRequestError(
        error.data.code,
        response.status,
        "Interview request refused",
        error.data.details,
      );
    }
    if (pending.trim() || !terminal) throw invalid();
    return terminal;
  } catch (error) {
    if (input.signal.aborted) throw new DOMException("Stream ended", "AbortError");
    if (error instanceof ApiRequestError) throw error;
    throw new ApiRequestError("network_error", 0, "Interview connection interrupted");
  } finally {
    clearTimeout(timer);
    deadline.abort();
    if (reader) {
      if (!ended) void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}
