import { MATURITY_DIMENSIONS, type MaturityDimensionId } from "@c4visual/model";
import { z } from "zod";
import { AiAvailability } from "./ai-settings";
import { CommitId, ElementKeySchema, IsoDateTime } from "./primitives";

/**
 * The AI review report of a value stream (#397, ADR-0044): strengths, weaknesses and ideas, each
 * naming the elements it is about, judged on one commit of `main`. App data in PostgreSQL, never in
 * git; the maturity score beside it is the rule-based one of #396, never set by the AI.
 */

/** The three sections of a report, in the order every reader shows them. */
export const VALUE_STREAM_REPORT_SECTIONS = ["strengths", "weaknesses", "ideas"] as const;
export type ValueStreamReportSection = (typeof VALUE_STREAM_REPORT_SECTIONS)[number];

/** How much a point weighs. */
export const VALUE_STREAM_REPORT_SEVERITIES = ["low", "medium", "high"] as const;
export const ValueStreamReportSeverity = z.enum(VALUE_STREAM_REPORT_SEVERITIES);
export type ValueStreamReportSeverity = z.infer<typeof ValueStreamReportSeverity>;

/** The maturity dimensions of #396 a point is filed under. */
export const VALUE_STREAM_REPORT_DIMENSIONS = MATURITY_DIMENSIONS.map(
  (entry) => entry.dimension,
) as unknown as readonly [MaturityDimensionId, ...MaturityDimensionId[]];
export const ValueStreamReportDimension = z.enum(VALUE_STREAM_REPORT_DIMENSIONS);

/** The bounds of a report's text, also the provider schema's (the server drops what exceeds them). */
export const VALUE_STREAM_REPORT_LIMITS = {
  /** Characters of the overall comment. */
  overall: 2000,
  /** Characters of one point's text. */
  text: 1000,
  /** Points per section. */
  points: 12,
  /** Element keys a point names. */
  refs: 12,
} as const;

/**
 * One point: plain text (never HTML), its dimension and severity, the elements it is about and,
 * when it suggests changing a process that also stands on other value streams (follow-ups,
 * declines and steps are global), those value streams („betrifft auch“); left out when none.
 */
export const ValueStreamReportPoint = z.strictObject({
  text: z.string().min(1).max(VALUE_STREAM_REPORT_LIMITS.text),
  dimension: ValueStreamReportDimension,
  severity: ValueStreamReportSeverity,
  refs: z.array(ElementKeySchema).min(1).max(VALUE_STREAM_REPORT_LIMITS.refs),
  alsoAffects: z.array(ElementKeySchema).max(VALUE_STREAM_REPORT_LIMITS.refs).optional(),
});
export type ValueStreamReportPoint = z.infer<typeof ValueStreamReportPoint>;

/** Who started a report: a user (`name` `null` once the account is gone) or the schedule (#398). */
export const ValueStreamReportAuthor = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("user"), id: z.uuid(), name: z.string().nullable() }),
  z.strictObject({ kind: z.literal("schedule") }),
]);
export type ValueStreamReportAuthor = z.infer<typeof ValueStreamReportAuthor>;

/** A report in the list of a value stream's reports: what it judged and its score. */
export const ValueStreamReportSummary = z.strictObject({
  id: z.uuid(),
  valueStream: ElementKeySchema,
  /** The commit of `main` it judged. */
  commit: CommitId,
  locale: z.enum(["de", "en"]),
  /** The prompt version; a new one judges anew. */
  promptVersion: z.string(),
  /** The AI model that wrote it. */
  model: z.string(),
  /** The maturity score of #396 at `commit` (1.0 to 10.0); `null`: not assessable then. */
  score: z.number().min(1).max(10).nullable(),
  author: ValueStreamReportAuthor,
  createdAt: IsoDateTime,
});
export type ValueStreamReportSummary = z.infer<typeof ValueStreamReportSummary>;

/** A process interview about a process the report names, started after the report. */
export const ValueStreamReportInterview = z.strictObject({
  process: ElementKeySchema,
  startedAt: IsoDateTime,
});
export type ValueStreamReportInterview = z.infer<typeof ValueStreamReportInterview>;

/** A whole report. */
export const ValueStreamReport = ValueStreamReportSummary.extend({
  /** A short overall comment, plain text. */
  overall: z.string().max(VALUE_STREAM_REPORT_LIMITS.overall),
  strengths: z.array(ValueStreamReportPoint),
  weaknesses: z.array(ValueStreamReportPoint),
  ideas: z.array(ValueStreamReportPoint),
  /** Tokens the provider counted for it: input (with cache reads and writes) and output. */
  tokens: z.strictObject({
    input: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
    output: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
  /**
   * Process interviews (#400) about a process a weakness or idea names, started after the report,
   * by process, the earliest first; empty when none.
   */
  interviews: z.array(ValueStreamReportInterview),
});
export type ValueStreamReport = z.infer<typeof ValueStreamReport>;

/**
 * Why a new report cannot start now (`null`: it can, as far as the server can tell without sending
 * anything): AI is off or has no key (`availability`), or a token limit would refuse even the
 * smallest report (`report`: the limit per report; `report_month`: the reports' monthly limit;
 * `month`: the install's monthly AI limit).
 */
export const VALUE_STREAM_REPORT_BLOCKS = ["report", "report_month", "month"] as const;
export const ValueStreamReportBlock = z.enum(VALUE_STREAM_REPORT_BLOCKS);
export type ValueStreamReportBlock = z.infer<typeof ValueStreamReportBlock>;

export const ValueStreamReportsQuery = z.strictObject({
  /** `valueStream:<id>`. */
  valueStream: ElementKeySchema,
});
export type ValueStreamReportsQuery = z.infer<typeof ValueStreamReportsQuery>;

/** A value stream's reports, the newest first, the newest whole. */
export const ValueStreamReportsResponse = z.strictObject({
  valueStream: ElementKeySchema,
  /** `main`'s commit now: a report of another commit is „veraltet“. `null`: `main` has none. */
  mainCommit: CommitId.nullable(),
  /** At most `VALUE_STREAM_REPORT_LIST_LIMIT`, the newest first. */
  reports: z.array(ValueStreamReportSummary),
  /** The newest report whole, `null` when there is none. */
  latest: ValueStreamReport.nullable(),
  /** Whether a new report could start now (the button; only Experts and admins start one). */
  start: z.strictObject({
    availability: AiAvailability,
    blocked: ValueStreamReportBlock.nullable(),
  }),
});
export type ValueStreamReportsResponse = z.infer<typeof ValueStreamReportsResponse>;

/** How many of a value stream's reports the list holds. */
export const VALUE_STREAM_REPORT_LIST_LIMIT = 50;

export const ValueStreamReportParams = z.strictObject({ id: z.uuid() });
export type ValueStreamReportParams = z.infer<typeof ValueStreamReportParams>;

/** „KI-Bewertung erstellen“: the value stream on `main`'s head, in the reader's language. */
export const CreateValueStreamReportRequest = z.strictObject({
  valueStream: ElementKeySchema,
  locale: z.enum(["de", "en"]),
});
export type CreateValueStreamReportRequest = z.infer<typeof CreateValueStreamReportRequest>;

/** The report; `cached`: the same commit, locale, prompt and model had one, nothing was sent. */
export const CreateValueStreamReportResponse = z.strictObject({
  report: ValueStreamReport,
  cached: z.boolean(),
});
export type CreateValueStreamReportResponse = z.infer<typeof CreateValueStreamReportResponse>;

/**
 * Why no report was made (`ai_report_failed`'s `details.reason`): the provider declined
 * (`refusal`), the answer was cut off at the output allowance (`max_tokens`), not the agreed JSON
 * (`invalid_response`), or held no point with a valid element (`no_valid_points`), or the provider
 * failed (`provider`).
 */
export const VALUE_STREAM_REPORT_FAILURES = [
  "refusal",
  "max_tokens",
  "invalid_response",
  "no_valid_points",
  "provider",
] as const;
export const ValueStreamReportFailure = z.enum(VALUE_STREAM_REPORT_FAILURES);
export type ValueStreamReportFailure = z.infer<typeof ValueStreamReportFailure>;
export const AiReportFailedDetails = z.strictObject({ reason: ValueStreamReportFailure });
export type AiReportFailedDetails = z.infer<typeof AiReportFailedDetails>;

/** `ai_unavailable`'s details: AI is switched off, or no key is configured. */
export const AiUnavailableDetails = z.strictObject({
  availability: z.enum(["disabled", "missing_key"]),
});
export type AiUnavailableDetails = z.infer<typeof AiUnavailableDetails>;

/** `ai_budget_exhausted`'s details: the limit that refused it, before anything was sent. */
export const AiBudgetExhaustedDetails = z.strictObject({ scope: ValueStreamReportBlock });
export type AiBudgetExhaustedDetails = z.infer<typeof AiBudgetExhaustedDetails>;
