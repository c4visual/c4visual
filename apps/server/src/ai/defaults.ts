import { AI_REPORT_TOKEN_DEFAULTS, type AiSettings } from "@c4visual/api-contract";

/** Provider docs verified 2026-11-08; see apps/server/CLAUDE.md. One server default only. */
export const DEFAULT_AI_MODEL = "claude-opus-5-5";
/**
 * Lifecycle periods: implementation choices that the session lifecycle enforces. Token limits:
 * sized from the measured cost of an interview turn (ADR-0017). With one draft step per answer
 * and change sets of the excerpt, a 40-answer interview of a mid-size department is estimated at
 * about 8 million tokens, so it fits about twice and a month holds about 15 of them; the reply
 * allowance is the one the quality evidence was measured with.
 */
export function defaultAiSettings(model: string = DEFAULT_AI_MODEL): AiSettings {
  return {
    enabled: false,
    model,
    effort: "medium",
    interviewTokenLimit: 18_000_000,
    monthlyTokenLimit: 200_000_000,
    maxOutputTokens: 16_000,
    retention: {
      invitationExpiryDays: 14,
      activeInactivityDays: 7,
      pausedInactivityDays: 30,
      activeAbsoluteExpiryDays: 90,
      pausedAbsoluteExpiryDays: 90,
      cancelledCleanupDays: 30,
      expiredCleanupDays: 30,
      abandonedCleanupDays: 30,
      closedProposalTranscriptDays: 90,
    },
    // Value stream reports (ADR-0045): sized from the demo company's value streams.
    ...AI_REPORT_TOKEN_DEFAULTS,
  };
}
