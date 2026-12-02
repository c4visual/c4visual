import { Writable } from "node:stream";
import {
  INTERVIEW_STREAM_LIMITS,
  INTERVIEW_STREAM_TOOLS,
  type InterviewStreamEvent,
  type InterviewTurnStop,
} from "@c4visual/api-contract";
import { INTERVIEW_DRAFT_TOOL_NAMES } from "@c4visual/mcp";
import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import type { InterviewAgentStop } from "../src/ai/interview-agent.ts";
import { InterviewEventWriter, interviewTextChunks } from "../src/ai/interview-event-writer.ts";

const id = "00000000-0000-4000-8000-000000000001";
const event = { type: "started" as const, interviewId: id, requestId: id, turnId: id, revision: 1 };
const latch = () => {
  let resolve = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
afterEach(() => vi.useRealTimers());
test("public safe enums exactly cover the private provider stop/tool names", () => {
  expectTypeOf<InterviewAgentStop>().toEqualTypeOf<InterviewTurnStop>();
  expect(INTERVIEW_STREAM_TOOLS.filter((name) => name !== "unknown")).toEqual(
    INTERVIEW_DRAFT_TOOL_NAMES,
  );
});
test("JSON-cost/Unicode chunks remain bounded, reconstruct exactly and resist newline frame injection", async () => {
  const text = '😀ä\n\u0000"\\'.repeat(2_000);
  const frames: string[] = [];
  const output = new Writable({
    write(chunk, _, done) {
      frames.push(chunk.toString());
      done();
    },
  });
  const writer = new InterviewEventWriter({
    output,
    signal: new AbortController().signal,
    guard: async () => ({ revision: 7 }),
  });
  for (const chunk of interviewTextChunks(text))
    await writer.send({ ...event, type: "text", text: chunk });
  const values = frames.map((frame) => {
    expect(Buffer.byteLength(frame)).toBeLessThanOrEqual(INTERVIEW_STREAM_LIMITS.frameBytes);
    expect(frame.split("\n\n")).toHaveLength(2);
    return JSON.parse(frame.split("data: ")[1]?.trim() ?? "") as Extract<
      InterviewStreamEvent,
      { type: "text" }
    >;
  });
  expect(values.map((value) => value.text).join("")).toBe(text);
  expect(values.every((value) => value.revision === 7 && value.text.isWellFormed())).toBe(true);
  expect(values.map((value) => value.sequence)).toEqual(values.map((_, index) => index));
});
test.each(["abort", "deadline", "closed"] as const)(
  "a %s during asynchronous authorization cannot emit after that await",
  async (kind) => {
    vi.useFakeTimers();
    const guard = latch(),
      entered = latch(),
      frames: string[] = [];
    const controller = new AbortController();
    const output = new Writable({
      write(chunk, _, done) {
        frames.push(chunk.toString());
        done();
      },
    });
    const writer = new InterviewEventWriter({
      output,
      signal: controller.signal,
      timeoutMs: 20,
      guard: async () => {
        entered.resolve();
        await guard.promise;
        return { revision: 9 };
      },
    });
    const pending = writer.send(event).then(
      () => "sent",
      () => "refused",
    );
    await entered.promise;
    if (kind === "abort") controller.abort();
    else if (kind === "closed") output.destroy();
    else await vi.advanceTimersByTimeAsync(20);
    guard.resolve();
    expect(await pending).toBe("refused");
    expect(frames).toEqual([]);
  },
);
test("slow drain obeys delivery cancellation and removes event listeners", async () => {
  let flush: () => void = () => {};
  const entered = latch(),
    delivery = new AbortController(),
    connection = new AbortController();
  const output = new Writable({
    highWaterMark: 1,
    write(_chunk, _, done) {
      flush = done;
      entered.resolve();
    },
  });
  const writer = new InterviewEventWriter({
    output,
    signal: connection.signal,
    guard: async () => ({ revision: 1 }),
  });
  const pending = writer.send(event, delivery.signal).then(
    () => "sent",
    () => "refused",
  );
  await entered.promise;
  delivery.abort();
  expect(await pending).toBe("refused");
  expect(connection.signal.aborted).toBe(false);
  expect(output.listenerCount("drain")).toBe(0);
  flush();
  output.destroy();
});
test("finite per-response event and byte limits refuse rather than queue unbounded data", async () => {
  const frames: string[] = [];
  const output = new Writable({
    write(chunk, _, done) {
      frames.push(chunk.toString());
      done();
    },
  });
  const writer = new InterviewEventWriter({
    output,
    signal: new AbortController().signal,
    maximumEvents: 1,
    guard: async () => ({ revision: 1 }),
  });
  await writer.send(event);
  await expect(writer.send(event)).rejects.toThrow("Stream limit");
  expect(frames).toHaveLength(1);
  const bounded = new InterviewEventWriter({
    output,
    signal: new AbortController().signal,
    maximumBytes: 1,
    guard: async () => ({ revision: 1 }),
  });
  await expect(bounded.send(event)).rejects.toThrow("Stream limit");
  expect(frames).toHaveLength(1);
});

test("a guard synchronously cancelling and rejecting never leaves an unhandled losing promise", async () => {
  const controller = new AbortController(),
    unhandled: unknown[] = [];
  const listener = (error: unknown) => {
    unhandled.push(error);
  };
  process.on("unhandledRejection", listener);
  try {
    const output = new Writable({
      write(_chunk, _, done) {
        done();
      },
    });
    const writer = new InterviewEventWriter({
      output,
      signal: controller.signal,
      guard: async () => {
        controller.abort();
        throw new Error("GUARD_FAILURE_CANARY");
      },
    });
    await expect(writer.send(event)).rejects.toThrow("Stream ended");
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(unhandled).toEqual([]);
  } finally {
    process.off("unhandledRejection", listener);
  }
});
