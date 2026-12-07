import {
  INTERVIEW_STREAM_LIMITS,
  InterviewStreamEvent,
  InterviewTurnRequest,
  ROUTES,
} from "@c4visual/api-contract";
import { expect, test } from "vitest";

const id = "00000000-0000-4000-8000-000000000001";
const body = {
  writer: { token: "a".repeat(43), generation: 1 },
  revision: 0,
  requestId: id,
  locale: "de",
  text: "Answers",
};
const identity = { interviewId: id, requestId: id, turnId: id, revision: 1, sequence: 0 };
test("turn request is bounded well-formed UTF-8 data; no provider/context/operation input", () => {
  for (const text of ["a".repeat(16_000), "ä".repeat(8_000), "😀".repeat(4_000)])
    expect(InterviewTurnRequest.safeParse({ ...body, text }).success).toBe(true);
  for (const text of ["a".repeat(16_001), "ä".repeat(8_001), "😀".repeat(4_001), "\ud800", " \n "])
    expect(InterviewTurnRequest.safeParse({ ...body, text }).success).toBe(false);
  // A NUL character cannot be stored (PostgreSQL `jsonb`); other control characters stay.
  for (const text of ["\u0000", "Notes\u0000from a PDF", "Notes\u0000"])
    expect(InterviewTurnRequest.safeParse({ ...body, text }).success).toBe(false);
  expect(InterviewTurnRequest.safeParse({ ...body, text: "Line\n\tTab\u0001" }).success).toBe(true);
  for (const key of [
    "model",
    "operations",
    "context",
    "department",
    "providerHistory",
    "originRef",
    "apiKey",
  ])
    expect(InterviewTurnRequest.safeParse({ ...body, [key]: "forbidden" }).success, key).toBe(
      false,
    );
  for (const change of [
    { locale: "fr" },
    { revision: -1 },
    { revision: Infinity },
    { requestId: "not-uuid" },
    { writer: { ...body.writer, extra: true } },
  ])
    expect(InterviewTurnRequest.safeParse({ ...body, ...change }).success).toBe(false);
});
test("strict event frames expose safe progress only, including historical turn vs current revision", () => {
  for (const event of [
    { ...identity, type: "started" },
    { ...identity, type: "text", text: "Text\n😀" },
    { ...identity, type: "tool", tool: "draft_process", phase: "refused" },
    { ...identity, type: "draft", stale: false, previewAvailable: true },
    {
      ...identity,
      type: "complete",
      outcome: "duplicate",
      turnRevision: 0,
      reason: "request_in_progress",
    },
    // The repeat of a turn stopped before publication names that stop.
    {
      ...identity,
      type: "complete",
      outcome: "duplicate",
      turnRevision: 0,
      reason: "draft_unavailable",
    },
    // A turn-start preview whose queue wait ran out (InterviewStates G).
    {
      ...identity,
      type: "complete",
      outcome: "stopped",
      turnRevision: 0,
      reason: "draft_queue_timeout",
    },
    { ...identity, turnId: null, type: "error", reason: "unavailable" },
  ])
    expect(InterviewStreamEvent.safeParse(event).success).toBe(true);
  for (const extra of [
    { input: {} },
    { providerHistory: [] },
    { thinking: "secret" },
    { token: "secret" },
    { stack: "secret" },
  ])
    expect(InterviewStreamEvent.safeParse({ ...identity, type: "started", ...extra }).success).toBe(
      false,
    );
  expect(
    InterviewStreamEvent.safeParse({
      ...identity,
      type: "text",
      text: "x".repeat(INTERVIEW_STREAM_LIMITS.textBytes + 1),
    }).success,
  ).toBe(false);
  expect(
    InterviewStreamEvent.safeParse({
      ...identity,
      type: "tool",
      tool: "raw_model_supplied_name",
      phase: "started",
    }).success,
  ).toBe(false);
  expect(
    InterviewStreamEvent.safeParse({ ...identity, type: "error", reason: "UPSTREAM_PRIVATE_SQL" })
      .success,
  ).toBe(false);
});
test("stream descriptor is a session-only interview mutation; history remains the existing owner read", () => {
  expect(ROUTES.interviewTurn).toMatchObject({
    method: "POST",
    path: "/api/v1/interviews/:id/turn",
    role: "viewer",
    tokenScope: "none",
    grantAware: true,
  });
  expect(ROUTES.interviewSession).toMatchObject({
    method: "GET",
    role: "authenticated",
    tokenScope: "none",
  });
});

test("the optional cap carrier belongs only to a budget refusal, never another stop", () => {
  for (const budgetScope of ["interview", "month"])
    expect(
      InterviewStreamEvent.safeParse({
        ...identity,
        type: "complete",
        outcome: "stopped",
        turnRevision: 1,
        reason: "budget_exhausted",
        budgetScope,
      }).success,
    ).toBe(true);
  expect(
    InterviewStreamEvent.safeParse({
      ...identity,
      type: "complete",
      outcome: "stopped",
      turnRevision: 1,
      reason: "refusal",
      budgetScope: "month",
    }).success,
  ).toBe(false);
  expect(
    InterviewStreamEvent.safeParse({
      ...identity,
      type: "complete",
      outcome: "stopped",
      turnRevision: 1,
      reason: "budget_exhausted",
    }).success,
  ).toBe(true);
});
