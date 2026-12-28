import type { InterviewSessionResponse } from "@c4visual/api-contract";

// Fictional, provider-free lifecycle DTOs shared by unit and transport-intercepted browser checks.
const FIXTURE_TIME = "2026-11-08T12:00:00.000Z";
const FIXTURE_ID = "00000000-0000-4000-8000-000000000010";
export const INTERVIEW_NOTICE: InterviewSessionResponse["dataNotice"] = {
  version: "8",
  provider: "Anthropic",
  fields: [
    "answers",
    "pasted-notes",
    "department-excerpt",
    "catalog-summary",
    "project-briefing",
    "process-context",
    "chosen-documents",
  ],
  retention: {
    invitationExpiryDays: 12,
    activeInactivityDays: 7,
    activeAbsoluteExpiryDays: 90,
    pausedInactivityDays: 30,
    pausedAbsoluteExpiryDays: 90,
    cancelledCleanupDays: 8,
    expiredCleanupDays: 9,
    abandonedCleanupDays: 10,
    closedProposalTranscriptDays: 47,
  },
};
export const INTERVIEW_STARTED: NonNullable<InterviewSessionResponse["session"]> = {
  firstStartedAt: FIXTURE_TIME,
  lastParticipantActivityAt: FIXTURE_TIME,
  revision: 0,
  generation: 1,
  leaseExpiresAt: null,
  turnRunning: false,
  replanState: "ready",
  needsReconfirmation: false,
  noticeAccepted: true,
  originalBaseCommit: "a".repeat(40),
  acceptedBaseCommit: "a".repeat(40),
  candidateMainCommit: null,
  contentPrunedAt: null,
  transcript: [
    {
      id: FIXTURE_ID,
      role: "user",
      text: "Nur meine gespeicherten Antworten",
      createdAt: FIXTURE_TIME,
      complete: true,
    },
  ],
  summaries: [],
  openPoints: [],
  replanIssues: [],
};
