import {
  AI_DRAFT_TOKEN_DEFAULTS,
  AI_REPORT_TOKEN_DEFAULTS,
  type AiRecommendedModel,
  type AiSettings,
} from "@c4visual/api-contract";

/**
 * Provider docs verified 2026-12-25; see apps/server/CLAUDE.md. One server default only. A new one
 * is measured first (docs/operate/ai-assistant.md), and the old one joins the list below.
 */
export const DEFAULT_AI_MODEL = "claude-opus-5-6";
/** What the provider asks for beyond the earlier defaults: Claude Opus 5.6 keeps requests 30 days. */
const DEFAULT_AI_MODEL_RETENTION_DAYS = 30;
/** The defaults of earlier releases: an install that stored one hears of the new one. */
const EARLIER_DEFAULT_AI_MODELS: ReadonlySet<string> = new Set(["claude-opus-5-5"]);
/**
 * The model to recommend to an install that stored `model`: an upgrade never changes a stored
 * model, so its admins are told instead. None for a model the company chose, in the app or with
 * `C4V_AI_MODEL` (`defaultModel`).
 */
export function recommendedAiModel(
  model: string,
  defaultModel: string = DEFAULT_AI_MODEL,
): AiRecommendedModel | undefined {
  if (defaultModel !== DEFAULT_AI_MODEL || !EARLIER_DEFAULT_AI_MODELS.has(model)) return undefined;
  return { model: DEFAULT_AI_MODEL, providerRetentionDays: DEFAULT_AI_MODEL_RETENTION_DAYS };
}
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
    // Each use with a switch of its own is off until an admin turns it on (#577, #579).
    documentDraftsEnabled: false,
    processDraftsEnabled: false,
    ...AI_DRAFT_TOKEN_DEFAULTS,
  };
}
