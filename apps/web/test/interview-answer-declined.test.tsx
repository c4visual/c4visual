// A declined answer (a turn stopped with `refusal`) is offered again as editable, unsent text
// only when the saved state was read and confirms the answer is not in the conversation. When that
// read fails, a tool may already have changed the draft: the generic recovery keeps the attempt
// and reads the state again before anything is offered for sending.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { I18nextProvider } from "react-i18next";
import { beforeEach, expect, test, vi } from "vitest";
import { streamInterviewTurn } from "../src/features/interviews/turn-client";
import { useInterviewAnswer } from "../src/features/interviews/use-answer";
import { createI18n } from "../src/i18n";

vi.mock("../src/features/interviews/turn-client", () => ({ streamInterviewTurn: vi.fn() }));

const ID = "00000000-0000-4000-8000-000000000001";
const TURN = "00000000-0000-4000-8000-000000000002";
beforeEach(() => {
  vi.mocked(streamInterviewTurn).mockImplementation(async (input) => {
    const identity = { interviewId: ID, requestId: input.body.requestId, turnId: TURN };
    input.onEvent({ ...identity, type: "started", revision: 3, sequence: 0 });
    return {
      ...identity,
      type: "complete",
      revision: 3,
      turnRevision: 3,
      outcome: "stopped",
      reason: "refusal",
      sequence: 1,
    };
  });
});

function answerHook(read: "unsaved" | "failed") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.spyOn(client, "fetchQuery").mockImplementation((async (options: {
    queryKey: readonly unknown[];
  }) => {
    if (read === "failed") throw new Error("Unavailable");
    return options.queryKey.includes("session") ? { session: { transcript: [] } } : {};
  }) as never);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nextProvider i18n={createI18n("de")}>{children}</I18nextProvider>
    </QueryClientProvider>
  );
  return renderHook(
    () =>
      useInterviewAnswer({
        id: ID,
        viewer: "user",
        writer: { token: "a".repeat(43), generation: 2 },
        revision: 3,
        enabled: true,
        turnRunning: false,
        discard: false,
        onForbidden: vi.fn(),
        onWriterLost: vi.fn(),
      }),
    { wrapper },
  );
}
async function sendDeclined(read: "unsaved" | "failed") {
  const { result } = answerHook(read);
  act(() => result.current.change("Notizen"));
  act(() => result.current.send());
  await waitFor(() => expect(result.current.terminal?.type).toBe("complete"));
  await waitFor(() => expect(result.current.pending).toBe(false));
  return result;
}

test("a declined answer the read confirms unsaved stays editable as unsent text", async () => {
  const result = await sendDeclined("unsaved");
  await waitFor(() => expect(result.current.draftStop).toBe("notTaken"));
  expect(result.current.attempt).toBeNull();
  expect(result.current.text).toBe("Notizen");
});

test("a declined answer whose state read failed keeps its attempt for the generic recovery", async () => {
  const result = await sendDeclined("failed");
  // Settled: the read failed and nothing turned the attempt into unsent text.
  await waitFor(() => expect(result.current.checked).toBe(false));
  expect(result.current.draftStop).toBeNull();
  expect(result.current.attempt).not.toBeNull();
  expect(result.current.recorded).toBe(false);
});

test("a retry after a lost refusal response unlocks the answer for a fresh request", async () => {
  const stream = vi.mocked(streamInterviewTurn);
  stream
    .mockRejectedValueOnce(new Error("Connection lost"))
    .mockImplementationOnce(async (input) => {
      const terminal = {
        type: "complete",
        interviewId: ID,
        requestId: input.body.requestId,
        turnId: TURN,
        revision: 3,
        turnRevision: 3,
        outcome: "duplicate",
        reason: "refusal",
        sequence: 0,
      } as const;
      input.onEvent(terminal);
      return terminal;
    });
  const { result } = answerHook("unsaved");
  act(() => result.current.change("Notizen"));
  act(() => result.current.send());
  await waitFor(() => {
    expect(result.current.failed).toBe(true);
    expect(result.current.pending).toBe(false);
  });
  const originalId = result.current.attempt?.requestId;
  expect(originalId).toBeDefined();
  act(() => result.current.send());
  await waitFor(() => {
    expect(result.current.draftStop).toBe("notTaken");
    expect(result.current.pending).toBe(false);
  });
  expect(stream.mock.calls.at(-1)?.[0].body.requestId).toBe(originalId);
  expect(result.current.attempt).toBeNull();
  expect(result.current.text).toBe("Notizen");
  act(() => result.current.change("Ergänzte Notizen"));
  act(() => result.current.send());
  await waitFor(() => {
    const body = stream.mock.calls.at(-1)?.[0].body;
    expect(body?.requestId).not.toBe(originalId);
    expect(body?.text).toBe("Ergänzte Notizen");
    expect(result.current.pending).toBe(false);
  });
});
