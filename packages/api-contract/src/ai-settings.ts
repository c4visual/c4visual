import { z } from "zod";
import { InterviewStatus } from "./interviews";
import { IsoDateTime } from "./primitives";

/** Nonsecret installation settings only. Secrets are never accepted by these schemas. */
export const AI_EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export const AiEffort = z.enum(AI_EFFORTS);
export type AiEffort = z.infer<typeof AiEffort>;
const days = z.int().min(1).max(3650);
/** Finite deadlines. Absolute expiry is counted from the interview's first start, in every state. */
export const InterviewRetention = z.strictObject({
  invitationExpiryDays: days,
  activeInactivityDays: days,
  pausedInactivityDays: days,
  activeAbsoluteExpiryDays: days,
  pausedAbsoluteExpiryDays: days,
  cancelledCleanupDays: days,
  expiredCleanupDays: days,
  abandonedCleanupDays: days,
  closedProposalTranscriptDays: days,
});
export type InterviewRetention = z.infer<typeof InterviewRetention>;
/**
 * The token limits of the value stream review reports (ADR-0045): per report and per UTC month
 * for all reports together. Sized from a live run on the demo company (2026-12-12): its larger
 * value stream reserved 60,860 tokens and was charged 45,958, so a report may reserve 3.3 times
 * that (room for a stream at the context's caps), and a month holds about 108 such reports. A
 * settings row saved before the reports existed reads them as these defaults.
 */
export const AI_REPORT_TOKEN_DEFAULTS = {
  reportTokenLimit: 200_000,
  reportMonthlyTokenLimit: 5_000_000,
} as const;
/**
 * The AI uses with a switch of their own below the main one (#577, #579): off until an admin turns
 * them on, also in a settings row saved before they existed. `documentDraftsEnabled`: draft or
 * revise a document and draft test cases; `processDraftsEnabled`: draft a process from instructions.
 */
export const AI_USE_SWITCHES = ["documentDraftsEnabled", "processDraftsEnabled"] as const;
export type AiUseSwitch = (typeof AI_USE_SWITCHES)[number];
/**
 * The token limits of document and test case drafts (#577, #578): per draft and per UTC month for
 * all drafts together. The provider reads a PDF page as at most 1,568 image tokens and 1,500 to
 * 3,000 text tokens, so a draft has room for about 55 dense pages or 120 slides beside its output
 * allowance; a month holds 33 drafts of that size.
 */
export const AI_DRAFT_TOKEN_DEFAULTS = {
  draftTokenLimit: 300_000,
  draftMonthlyTokenLimit: 10_000_000,
} as const;
const tokenLimit = z.int().min(1).max(1_000_000_000);
const AI_SETTINGS_FIELDS = {
  enabled: z.boolean(),
  /** Configurable identifier, not an arbitrary URL or provider credential. */
  model: z.string().regex(/^[a-zA-Z][a-zA-Z0-9._:-]{0,127}$/),
  effort: AiEffort,
  /** Tokens, input plus output (including thinking); not currency or request counts. */
  interviewTokenLimit: tokenLimit,
  monthlyTokenLimit: tokenLimit,
  maxOutputTokens: z.int().min(1).max(128_000),
  retention: InterviewRetention,
  /** Tokens one value stream report may use (ADR-0045); its count, margin and output allowance. */
  reportTokenLimit: tokenLimit,
  /** Tokens all value stream reports of a UTC month may use together, within the monthly limit. */
  reportMonthlyTokenLimit: tokenLimit,
  /** „Dokumente mit KI entwerfen“; counts only while `enabled` is on, too. */
  documentDraftsEnabled: z.boolean(),
  /** „Prozesse aus Anleitungen entwerfen“; counts only while `enabled` is on, too. */
  processDraftsEnabled: z.boolean(),
  /** Tokens one draft of a document or of test cases may use. */
  draftTokenLimit: tokenLimit,
  /** Tokens all such drafts of a UTC month may use together, within the monthly limit. */
  draftMonthlyTokenLimit: tokenLimit,
};
const fitsLimits = (value: {
  readonly maxOutputTokens: number;
  readonly interviewTokenLimit: number;
  readonly monthlyTokenLimit: number;
}) =>
  value.maxOutputTokens <= value.interviewTokenLimit &&
  value.maxOutputTokens <= value.monthlyTokenLimit;
const FITS_LIMITS = { message: "Output allowance must fit both token limits" };
/** All switches: what each lets go on leaves the install, so switching off never depends on another value. */
export const AI_SWITCHES = ["enabled", ...AI_USE_SWITCHES] as const;
export type AiSwitch = (typeof AI_SWITCHES)[number];
const StoredAiSettings = z.strictObject({
  ...AI_SETTINGS_FIELDS,
  reportTokenLimit: tokenLimit.default(AI_REPORT_TOKEN_DEFAULTS.reportTokenLimit),
  reportMonthlyTokenLimit: tokenLimit.default(AI_REPORT_TOKEN_DEFAULTS.reportMonthlyTokenLimit),
  documentDraftsEnabled: z.boolean().default(false),
  processDraftsEnabled: z.boolean().default(false),
  draftTokenLimit: tokenLimit.default(AI_DRAFT_TOKEN_DEFAULTS.draftTokenLimit),
  draftMonthlyTokenLimit: tokenLimit.default(AI_DRAFT_TOKEN_DEFAULTS.draftMonthlyTokenLimit),
});
/** The stored settings: a row saved before a field existed reads its default, a switch as off. */
export const AiSettings = StoredAiSettings.refine(fitsLimits, FITS_LIMITS);
export type AiSettings = z.infer<typeof AiSettings>;
/**
 * All settings; a missing or unknown field is rejected, also one that a stored row may lack (#423:
 * an older page's save would otherwise reset it to its default). With `seen`, the settings as the
 * person saw them, only what they changed is written, each value for itself (#1047, `mergeSeen`):
 * what somebody else has switched off stays off. Without it all are replaced together.
 */
export const UpdateAiSettingsRequest = z
  .strictObject({
    ...AI_SETTINGS_FIELDS,
    /** Its limits need not fit together: a page may have seen them at two moments. */ seen: StoredAiSettings.optional(),
  })
  .refine(fitsLimits, FITS_LIMITS);
export type UpdateAiSettingsRequest = z.infer<typeof UpdateAiSettingsRequest>;
export const AI_AVAILABILITY_STATES = ["disabled", "missing_key", "available"] as const;
export const AiAvailability = z.enum(AI_AVAILABILITY_STATES);
export type AiAvailability = z.infer<typeof AiAvailability>;
/** App token charges (including conservative unknown-usage charges) and live reservations; not a provider billing receipt. */
export const AiMonthlyUsage = z.object({
  month: z.string().regex(/^[0-9]{4}-(0[1-9]|1[0-2])$/),
  consumedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  reservedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  /** Of these, the value stream reports' (ADR-0045); left out by an older server. */
  reportConsumedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  reportReservedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  /** Of these, the document and test case drafts'; left out by an older server. */
  draftConsumedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  draftReservedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
});
export type AiMonthlyUsage = z.infer<typeof AiMonthlyUsage>;
export const AI_DATA_NOTICE_FIELDS = [
  "answers",
  "department-excerpt",
  "catalog-summary",
  "pasted-notes",
  "other-department-role-names",
  "project-briefing",
  "other-department-kpi-names",
  "department-data-fields",
  "other-department-names",
  "value-streams",
  "other-department-processes",
  "process-context",
  "chosen-documents",
] as const;
/**
 * The data notice a participant accepts before an interview's first answer. A new version names
 * data the notice did not name before; a session accepted under an older version shows the current
 * notice and is refused a turn until it is accepted again (version 2: other departments' role
 * names; version 3: the admin's project briefing; version 4: other departments' KPI names and
 * aliases and the fields of the department's data; version 5: other departments' names, so a
 * report names a department it goes to; version 6: the value streams with their stages and other
 * departments' process names with their stages, so a process is placed and names its follow-ups;
 * version 7: the process of a process interview in full, its steps, links, hand-offs and findings;
 * version 8: the texts of the documents an interview starts from; ADR-0017).
 */
export const INTERVIEW_NOTICE_VERSION = "8";
/** The UI translates these stable disclosure fields before consent; reading settings makes no provider call. */
/**
 * An interview's token use against its limit (ADR-0017, 2026-11-17). `usedTokens` counts
 * charges and live reservations; `nextCallTokens` is a lower bound of what the next provider call
 * reserves (the conversation only grows). `blocked` names the limit that already refuses that
 * call, so the next answer is refused before anything is sent; `null`: it may fit.
 */
export const InterviewBudgetState = z.strictObject({
  usedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  limitTokens: AiSettings.shape.interviewTokenLimit,
  nextCallTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  blocked: z.enum(["interview", "month"]).nullable(),
});
export type InterviewBudgetState = z.infer<typeof InterviewBudgetState>;
/** An open interview that has used at least 80 % of its limit, for the admin page. */
export const AiInterviewNearLimit = z.strictObject({
  interviewId: z.uuid(),
  department: z.string(),
  participant: z.string().nullable(),
  status: InterviewStatus,
  usedTokens: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  blocked: z.boolean(),
});
export type AiInterviewNearLimit = z.infer<typeof AiInterviewNearLimit>;
export const AiDataNotice = z.object({
  version: z.literal(INTERVIEW_NOTICE_VERSION),
  provider: z.literal("Anthropic"),
  fields: z.array(z.enum(AI_DATA_NOTICE_FIELDS)),
  retention: InterviewRetention,
});
export type AiDataNotice = z.infer<typeof AiDataNotice>;
/**
 * Why a provider request failed, by what an admin can do about it: the key was refused
 * (401, 402, 403), the model is unknown or not available to this key (404), this model does not
 * accept the request (other 4xx, e.g. an unsupported effort), the provider's rate limit (429), the
 * provider is overloaded or unavailable (529, 5xx), no answer in time, or no connection. Never a
 * provider message, header or body.
 */
export const AI_PROVIDER_FAILURES = [
  "key_refused",
  "model_unavailable",
  "request_rejected",
  "rate_limited",
  "provider_unavailable",
  "timeout",
  "network",
] as const;
export const AiProviderFailure = z.enum(AI_PROVIDER_FAILURES);
export type AiProviderFailure = z.infer<typeof AiProviderFailure>;
/**
 * The last provider failure of any AI use on this server process: its class and time only,
 * kept in memory (gone after a restart), no participant content and no secret. `null`: none since
 * the start.
 */
export const AiLastFailure = z.strictObject({ reason: AiProviderFailure, at: IsoDateTime });
export type AiLastFailure = z.infer<typeof AiLastFailure>;
/**
 * The model C4visual recommends to an install that still uses an earlier default, with the days its
 * provider keeps the requests when that is more than the earlier default asked for.
 */
export const AiRecommendedModel = z.object({
  model: AiSettings.shape.model,
  providerRetentionDays: z.int().min(1).optional(),
});
export type AiRecommendedModel = z.infer<typeof AiRecommendedModel>;
export const AiSettingsResponse = z.object({
  settings: AiSettings,
  keyConfigured: z.boolean(),
  aiAvailable: z.boolean(),
  availability: AiAvailability,
  usage: AiMonthlyUsage,
  dataNotice: AiDataNotice,
  /** Left out by an older server. */
  lastFailure: AiLastFailure.nullable().optional(),
  /** Open interviews at 80 % of their limit or more, most used first; left out by older servers. */
  interviewsNearLimit: z.array(AiInterviewNearLimit).optional(),
  /** Only for an install on an earlier default; a model the company chose brings none. */
  recommendedModel: AiRecommendedModel.optional(),
});
export type AiSettingsResponse = z.infer<typeof AiSettingsResponse>;
/**
 * "Verbindung prüfen": the model in the form (saved or not) and the saved effort. Never a
 * key: the server uses the configured one.
 */
export const AiConnectionCheckRequest = z.strictObject({
  model: AiSettings.shape.model,
  effort: AiEffort,
});
export type AiConnectionCheckRequest = z.infer<typeof AiConnectionCheckRequest>;
/**
 * The check's answers: `ok` (the provider accepted the key, the model and the effort), `no_key`
 * (no key is configured; no provider request was made), a provider failure class, or `throttled`
 * (a check ran less than `AI_CONNECTION_CHECK_INTERVAL_SECONDS` ago; no provider request was made).
 */
export const AI_CONNECTION_OUTCOMES = [
  "ok",
  "no_key",
  ...AI_PROVIDER_FAILURES,
  "throttled",
] as const;
export const AiConnectionOutcome = z.enum(AI_CONNECTION_OUTCOMES);
export type AiConnectionOutcome = z.infer<typeof AiConnectionOutcome>;
/** One provider check per install (server process) in this many seconds. */
export const AI_CONNECTION_CHECK_INTERVAL_SECONDS = 10;
/**
 * `model`: the model the provider accepted (`ok` only, else `null`). `retryAfterSeconds`: with
 * `throttled`, when the next check may run. Never the key, a provider message or a provider body.
 */
export const AiConnectionCheckResponse = z
  .strictObject({
    outcome: AiConnectionOutcome,
    model: AiSettings.shape.model.nullable(),
    checkedAt: IsoDateTime,
    retryAfterSeconds: z.int().min(1).max(AI_CONNECTION_CHECK_INTERVAL_SECONDS).optional(),
  })
  .refine((value) => (value.outcome === "ok") === (value.model !== null))
  .refine((value) => (value.outcome === "throttled") === (value.retryAfterSeconds !== undefined));
export type AiConnectionCheckResponse = z.infer<typeof AiConnectionCheckResponse>;
