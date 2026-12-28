import { expect, test } from "vitest";
import {
  AcquireInterviewWriterRequest,
  AiDataNotice,
  BeginInterviewRequest,
  INTERVIEW_NOTICE_VERSION,
  InterviewWriterRequest,
} from "../src/index";

const writer = { token: "a".repeat(43), generation: 1 };
test("session writes accept opaque capability plus generation, never nominated owners, bases or transport", () => {
  expect(InterviewWriterRequest.safeParse({ writer }).success).toBe(true);
  for (const input of [
    { writer: { ...writer, generation: -1 } },
    { writer: { ...writer, token: "guess" } },
    { writer, userId: "other" },
    { writer, transport: "rest" },
    { writer, baseCommit: "a".repeat(40) },
  ])
    expect(InterviewWriterRequest.safeParse(input).success).toBe(false);
  expect(AcquireInterviewWriterRequest.safeParse({ takeover: false }).success).toBe(true);
  expect(AcquireInterviewWriterRequest.safeParse({ takeover: true, writer }).success).toBe(true);
  expect(AcquireInterviewWriterRequest.safeParse({}).success).toBe(false);
});
test("human begin requires the disclosed notice version and cannot provide content or a client main ref", () => {
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "8" }).success).toBe(true);
  for (const input of [
    {},
    { noticeVersion: "old" },
    { noticeVersion: "8", content: {} },
    { noticeVersion: "8", main: "proposal/7" },
  ])
    expect(BeginInterviewRequest.safeParse(input).success).toBe(false);
});
test("the notice naming the texts of the documents an interview starts from is version 8; versions 1 to 7 are no longer accepted (ADR-0017 2026-11-16, 2026-11-28, 2026-11-29, 2026-12-06, 2026-12-12 and 2026-12-28)", () => {
  expect(INTERVIEW_NOTICE_VERSION).toBe("8");
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "7" }).success).toBe(false);
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "6" }).success).toBe(false);
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "5" }).success).toBe(false);
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "1" }).success).toBe(false);
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "4" }).success).toBe(false);
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "3" }).success).toBe(false);
  expect(BeginInterviewRequest.safeParse({ noticeVersion: "2" }).success).toBe(false);
  const retention = {
    invitationExpiryDays: 14,
    activeInactivityDays: 7,
    activeAbsoluteExpiryDays: 90,
    pausedInactivityDays: 30,
    pausedAbsoluteExpiryDays: 90,
    cancelledCleanupDays: 7,
    expiredCleanupDays: 7,
    abandonedCleanupDays: 7,
    closedProposalTranscriptDays: 90,
  };
  const notice = {
    provider: "Anthropic",
    fields: ["answers", "other-department-role-names", "project-briefing"],
    retention,
  };
  expect(AiDataNotice.safeParse({ ...notice, version: "8" }).success).toBe(true);
  expect(AiDataNotice.safeParse({ ...notice, version: "6" }).success).toBe(false);
  expect(AiDataNotice.safeParse({ ...notice, version: "5" }).success).toBe(false);
  expect(AiDataNotice.safeParse({ ...notice, version: "4" }).success).toBe(false);
  expect(AiDataNotice.safeParse({ ...notice, version: "3" }).success).toBe(false);
  expect(AiDataNotice.safeParse({ ...notice, version: "2" }).success).toBe(false);
});
