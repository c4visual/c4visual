import {
  INTERVIEW_STREAM_LIMITS,
  type InterviewStreamEvent,
  type InterviewTurnRequest,
} from "@c4visual/api-contract";
import { afterEach, expect, test, vi } from "vitest";
import { streamInterviewTurn } from "../src/features/interviews/turn-client";

const ID = "00000000-0000-4000-8000-000000000001";
const REQUEST = "00000000-0000-4000-8000-000000000002";
const TURN = "00000000-0000-4000-8000-000000000003";
const OTHER = "00000000-0000-4000-8000-000000000004";
const BODY: InterviewTurnRequest = {
  writer: { token: "A".repeat(43), generation: 1 },
  revision: 0,
  requestId: REQUEST,
  locale: "de",
  text: "Notizen: Auftrag prüfen.\nRückfrage 🧭",
};
const base = { interviewId: ID, requestId: REQUEST, turnId: TURN, revision: 1 };
const started: InterviewStreamEvent = { ...base, sequence: 0, type: "started" };
const complete: InterviewStreamEvent = {
  ...base,
  sequence: 1,
  type: "complete",
  outcome: "complete",
  turnRevision: 1,
};
const frame = (event: InterviewStreamEvent) =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
function response(wire: string, singleBytes = false) {
  const encoded = new TextEncoder().encode(wire);
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        if (singleBytes)
          for (let i = 0; i < encoded.length; i++) controller.enqueue(encoded.slice(i, i + 1));
        else controller.enqueue(encoded);
        controller.close();
      },
    }),
    { headers: { "content-type": "text/event-stream; charset=utf-8" } },
  );
}
function run(onEvent: (event: InterviewStreamEvent) => void = () => {}) {
  return streamInterviewTurn({ id: ID, body: BODY, signal: new AbortController().signal, onEvent });
}
afterEach(() => vi.unstubAllGlobals());

test("real UTF-8 byte fragments preserve multiline text and the typed same-origin POST body", async () => {
  const text: InterviewStreamEvent = { ...base, sequence: 1, type: "text", text: "Rückfrage\n🧭" };
  const end = { ...complete, sequence: 2 };
  const fetcher = vi
    .fn()
    .mockResolvedValue(response(frame(started) + frame(text) + frame(end), true));
  vi.stubGlobal("fetch", fetcher);
  const events: InterviewStreamEvent[] = [];
  expect(await run((event) => events.push(event))).toEqual(end);
  expect(events).toEqual([started, text, end]);
  const [url, input] = fetcher.mock.calls[0] ?? [];
  expect(url).toBe(`/api/v1/interviews/${ID}/turn`);
  expect(input).toMatchObject({
    method: "POST",
    credentials: "same-origin",
    headers: { accept: "text/event-stream" },
  });
  expect(JSON.parse(input.body)).toEqual(BODY);
  expect(url).not.toContain(BODY.writer.token);
});

test.each([
  ["foreign interview", { ...started, interviewId: OTHER }],
  ["foreign request", { ...started, requestId: OTHER }],
  ["out-of-order sequence", { ...started, sequence: 1 }],
  ["extra raw provider fields", { ...started, providerHistory: "PRIVATE_CANARY" }],
])("rejects %s before a UI callback", async (_, event) => {
  const callback = vi.fn();
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(frame(event as InterviewStreamEvent))));
  await expect(run(callback)).rejects.toMatchObject({ code: "invalid_response" });
  expect(callback).not.toHaveBeenCalled();
});

test("a new turn ID, regressed revision or extra event after completion never reaches its callback", async () => {
  for (const wrong of [
    { ...complete, turnId: OTHER },
    { ...complete, revision: 0 },
  ]) {
    const callback = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(frame(started) + frame(wrong))));
    await expect(run(callback)).rejects.toMatchObject({ code: "invalid_response" });
    expect(callback).toHaveBeenCalledExactlyOnceWith(started);
  }
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValue(
        response(frame(started) + frame(complete) + frame({ ...started, sequence: 2 })),
      ),
  );
  const callback = vi.fn();
  await expect(run(callback)).rejects.toMatchObject({ code: "invalid_response" });
  expect(callback.mock.calls.map(([event]) => event.type)).toEqual(["started", "complete"]);
});

test("a partial stream without a final result is recoverable, never silently completed", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(frame(started))));
  await expect(run()).rejects.toMatchObject({ code: "invalid_response" });
});

test("both the pending frame and whole connection are bounded before decoding/parsing", async () => {
  for (const size of [
    INTERVIEW_STREAM_LIMITS.frameBytes + 1,
    INTERVIEW_STREAM_LIMITS.connectionBytes + 1,
  ]) {
    const callback = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(size).fill(65));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(stream, { headers: { "content-type": "text/event-stream" } }),
        ),
    );
    await expect(run(callback)).rejects.toMatchObject({ code: "invalid_response" });
    expect(callback).not.toHaveBeenCalled();
  }
});

test("HTTP auth failures expose typed codes without arbitrary server error text", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code: "forbidden", message: "PRIVATE_STACK_CANARY" }), {
        status: 403,
      }),
    ),
  );
  await expect(run()).rejects.toMatchObject({
    code: "forbidden",
    status: 403,
    message: "Interview request refused",
  });
});

test("an aborted fetch body cannot publish later bytes", async () => {
  const controller = new AbortController();
  const callback = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(
      (_url, input: RequestInit) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(stream) {
              stream.enqueue(new TextEncoder().encode(frame(started)));
              input.signal?.addEventListener(
                "abort",
                () => stream.error(new DOMException("Closed", "AbortError")),
                { once: true },
              );
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        ),
    ),
  );
  const result = streamInterviewTurn({
    id: ID,
    body: BODY,
    signal: controller.signal,
    onEvent: (event) => {
      callback(event);
      controller.abort();
    },
  });
  await expect(result).rejects.toMatchObject({ name: "AbortError" });
  expect(callback).toHaveBeenCalledExactlyOnceWith(started);
});

test("oversized Unicode or an unadvertised input channel is refused before fetch", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  for (const body of [
    { ...BODY, text: "ä".repeat(8001) },
    { ...BODY, provider: "other", notes: "unadvertised channel" },
  ]) {
    await expect(
      streamInterviewTurn({
        id: ID,
        body,
        signal: new AbortController().signal,
        onEvent: () => {},
      }),
    ).rejects.toThrow();
  }
  expect(fetcher).not.toHaveBeenCalled();
});
