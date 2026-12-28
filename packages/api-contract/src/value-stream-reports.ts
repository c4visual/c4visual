import { MATURITY_DIMENSIONS, type MaturityDimensionId } from "@c4visual/model";
import { z } from "zod";
import { AiAvailability } from "./ai-settings";
import { CompileErrorsDetails } from "./changes";
import { EditOperationSchema, EditPreview, InvalidEditDetails, PlanHash } from "./edits";
import { CommitId, ElementKeySchema, IsoDateTime } from "./primitives";
import { ProposalNumber, ProposalStatus } from "./proposals";

/**
 * The AI review report of a value stream (#397, ADR-0045): strengths, weaknesses and ideas, each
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

/** The proposal made from a draft, and its state now. */
export const ValueStreamDraftProposal = z.strictObject({
  number: ProposalNumber,
  status: ProposalStatus,
});
export type ValueStreamDraftProposal = z.infer<typeof ValueStreamDraftProposal>;

/** An idea's newest draft in the report: its state and the proposal made from it. */
export const ValueStreamReportIdeaDraftState = z.strictObject({
  idea: z.int().min(0),
  draft: z.uuid(),
  status: z.enum(["ready", "refused"]),
  proposal: ValueStreamDraftProposal.nullable(),
});
export type ValueStreamReportIdeaDraftState = z.infer<typeof ValueStreamReportIdeaDraftState>;

/**
 * What the caps of the review context left out when the report was made (#423): processes of the
 * stream, findings and KPIs beyond their caps, and the processes whose steps were cut. Absent
 * when the AI read the whole value stream.
 */
export const ValueStreamReportCut = z.strictObject({
  processes: z.int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  findings: z.int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  measures: z.int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
  processesWithStepsCut: z.int().min(1).max(Number.MAX_SAFE_INTEGER).optional(),
});
export type ValueStreamReportCut = z.infer<typeof ValueStreamReportCut>;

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
  /**
   * The ideas turned into a draft change proposal (#399): the newest draft of each idea that has
   * one, by the idea's position in `ideas`, and the proposal made from it with its state.
   */
  drafts: z.array(ValueStreamReportIdeaDraftState),
  /** Made from a cut context: what was left out (#423); absent when nothing was. */
  cut: ValueStreamReportCut.optional(),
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

/** The limits a draft of a document or of test cases can hit (#577, #578). */
export const DOCUMENT_DRAFT_BLOCKS = ["draft", "draft_month", "month"] as const;
export const DocumentDraftBlock = z.enum(DOCUMENT_DRAFT_BLOCKS);
export type DocumentDraftBlock = z.infer<typeof DocumentDraftBlock>;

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

/**
 * `ai_budget_exhausted`'s details: the limit that refused it; `sent`: the refusal came after the
 * token count, so the context did go to the provider (to be counted), though nothing was made.
 * Absent: refused before anything was sent.
 */
export const AiBudgetExhaustedDetails = z.strictObject({
  scope: ValueStreamReportBlock.or(DocumentDraftBlock),
  sent: z.literal(true).optional(),
});
export type AiBudgetExhaustedDetails = z.infer<typeof AiBudgetExhaustedDetails>;

// --- „Als Vorschlag entwerfen“ (#399) -----------------------------------------------------------

/**
 * The operations a draft from a report's idea may hold (agreed with the owner 2026-12-12): a
 * process's place on a value stream, a new stage, follow-ups and declined hand-offs, and the
 * step-link operations of ADR-0022's BPMN panel. Any other operation in the AI's answer refuses
 * the whole draft: no new or removed processes, no renames, no free text, no catalog or physical
 * operations. So does a `linkStep` that carries `calls`, a step's called process (ADR-0022 update
 * 2026-12-23).
 */
export const VALUE_STREAM_DRAFT_OPERATIONS = [
  "setProcessStage",
  "addStage",
  "addFollowUp",
  "removeFollowUp",
  "declineHandOff",
  "linkStep",
  "setLanePerformer",
  "removeStep",
] as const;
export type ValueStreamDraftOperation = (typeof VALUE_STREAM_DRAFT_OPERATIONS)[number];

/** The bounds of a draft (the server refuses or cuts what exceeds them). */
export const VALUE_STREAM_DRAFT_LIMITS = {
  /** Operations one draft holds at most; more refuse the draft (`too_many_operations`). */
  operations: 40,
  /** Characters of the AI's explanation. */
  explanation: 1000,
  /** Follow-ups or hints one list of a value stream's impact names at most (the rest counted). */
  impactEdges: 50,
} as const;

/**
 * Why a draft was refused, before anything else was made from it: the AI drafted no operation
 * (`no_operations`, its explanation says why) or too many; an operation outside
 * `VALUE_STREAM_DRAFT_OPERATIONS` or a `linkStep` with `calls` (`operation_not_allowed`), or one
 * that is not the vocabulary's shape (`invalid_operation`); a process or value stream the operation changes is none of the
 * report context's keys (`unknown_target`); a planner refused an operation (`invalid_edit`); the
 * operations change nothing (`no_changes`); or they introduce errors (`compile_errors`, the "no
 * new errors" gate of ADR-0021); or a `removeStep` names a process without a BPMN diagram
 * (`step_without_bpmn`: there it would delete the step itself, not only its links; owner's
 * decision of 2026-12-12).
 */
export const VALUE_STREAM_DRAFT_REFUSALS = [
  "no_operations",
  "too_many_operations",
  "operation_not_allowed",
  "invalid_operation",
  "unknown_target",
  "invalid_edit",
  "no_changes",
  "compile_errors",
  "step_without_bpmn",
] as const;
export const ValueStreamDraftRefusalReason = z.enum(VALUE_STREAM_DRAFT_REFUSALS);
export type ValueStreamDraftRefusalReason = z.infer<typeof ValueStreamDraftRefusalReason>;

export const ValueStreamDraftRefusal = z.strictObject({
  reason: ValueStreamDraftRefusalReason,
  /** The operation at fault, by its position in the AI's answer. */
  index: z.int().min(0).optional(),
  /** Its `op` as the AI wrote it (at most 64 characters). */
  op: z.string().max(64).optional(),
  /** `unknown_target`: the key it named; `step_without_bpmn`: the process. */
  key: z.string().max(400).optional(),
  /** `invalid_edit`: the planner's refusal. */
  edit: InvalidEditDetails.optional(),
  /** `compile_errors`: the errors the operations introduce. */
  introduced: CompileErrorsDetails.shape.introduced.optional(),
});
export type ValueStreamDraftRefusal = z.infer<typeof ValueStreamDraftRefusal>;

/** A follow-up from `from` to `to` (`triggers`). */
export const ValueStreamImpactFollowUp = z.strictObject({
  from: ElementKeySchema,
  to: ElementKeySchema,
});
export type ValueStreamImpactFollowUp = z.infer<typeof ValueStreamImpactFollowUp>;

/** A hand-off hint (C4V-VS-004): `to` reads the transaction data `data` that `from` writes. */
export const ValueStreamImpactHint = ValueStreamImpactFollowUp.extend({
  data: z.array(ElementKeySchema),
});
export type ValueStreamImpactHint = z.infer<typeof ValueStreamImpactHint>;

const appearing = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    added: z.array(item).max(VALUE_STREAM_DRAFT_LIMITS.impactEdges),
    removed: z.array(item).max(VALUE_STREAM_DRAFT_LIMITS.impactEdges),
    /** Entries left out beyond `VALUE_STREAM_DRAFT_LIMITS.impactEdges`. */
    cut: z.int().min(0),
  });

/**
 * What a draft does to one value stream a changed process stands on (processes are shared across
 * value streams: `stage` is per stream, `triggers`, `notTriggers` and step links are global): the
 * maturity score of #396 before and after (`null`: not assessable), and the follow-ups and
 * hand-off hints that appear or disappear on it. `primary`: the report's own value stream; every
 * other one is „betrifft auch“.
 */
export const ValueStreamImpact = z.strictObject({
  valueStream: ElementKeySchema,
  primary: z.boolean(),
  before: z.number().min(1).max(10).nullable(),
  after: z.number().min(1).max(10).nullable(),
  followUps: appearing(ValueStreamImpactFollowUp),
  hints: appearing(ValueStreamImpactHint),
});
export type ValueStreamImpact = z.infer<typeof ValueStreamImpact>;

/**
 * A draft change proposal from one idea of a report (#399): the AI's operations, planned on
 * `main`'s head (`baseCommit`) through the one write path, ready to become a proposal or refused
 * with the reason. App data like the report; never in git until an Expert creates the proposal.
 */
export const ValueStreamIdeaDraft = z.strictObject({
  id: z.uuid(),
  report: z.uuid(),
  /** The idea's position in the report's `ideas`. */
  idea: z.int().min(0),
  valueStream: ElementKeySchema,
  /** The commit of `main` the operations were planned on. */
  baseCommit: CommitId,
  locale: z.enum(["de", "en"]),
  promptVersion: z.string(),
  model: z.string(),
  author: ValueStreamReportAuthor,
  createdAt: IsoDateTime,
  status: z.enum(["ready", "refused"]),
  /** The AI's short explanation, plain text (why these operations, or why none fit). */
  explanation: z.string().max(VALUE_STREAM_DRAFT_LIMITS.explanation),
  /** The operations as checked (empty when the answer was refused before they parsed). */
  operations: z.array(EditOperationSchema).max(VALUE_STREAM_DRAFT_LIMITS.operations),
  /** Why it was refused; `null` when it is ready. */
  refusal: ValueStreamDraftRefusal.nullable(),
  /** The plan's preview (summaries, diff, findings, names); `null` when it was not planned. */
  preview: EditPreview.nullable(),
  /** The value streams a changed process stands on, the report's first; empty when refused. */
  impact: z.array(ValueStreamImpact),
  /** The proposal made from it; `null` before. */
  proposal: ValueStreamDraftProposal.nullable(),
  tokens: z.strictObject({
    input: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
    output: z.int().min(0).max(Number.MAX_SAFE_INTEGER),
  }),
});
export type ValueStreamIdeaDraft = z.infer<typeof ValueStreamIdeaDraft>;

/** „Als Vorschlag entwerfen“: the idea at `idea` of the report, the explanation in `locale`. */
export const CreateValueStreamIdeaDraftRequest = z.strictObject({
  idea: z
    .int()
    .min(0)
    .max(VALUE_STREAM_REPORT_LIMITS.points - 1),
  locale: z.enum(["de", "en"]),
});
export type CreateValueStreamIdeaDraftRequest = z.infer<typeof CreateValueStreamIdeaDraftRequest>;

/** The draft; `cached`: a ready draft of the idea on the same commit, prompt and model existed. */
export const CreateValueStreamIdeaDraftResponse = z.strictObject({
  draft: ValueStreamIdeaDraft,
  cached: z.boolean(),
});
export type CreateValueStreamIdeaDraftResponse = z.infer<typeof CreateValueStreamIdeaDraftResponse>;

export const ValueStreamIdeaDraftParams = z.strictObject({ id: z.uuid() });
export type ValueStreamIdeaDraftParams = z.infer<typeof ValueStreamIdeaDraftParams>;

/**
 * „Vorschlag erstellen“ from a ready draft: the `planHash` of the draft the Expert saw. The server
 * re-plans on `main`'s head; a plan or impact that differs is `ref_changed` with the new draft.
 */
export const CreateValueStreamDraftProposalRequest = z.strictObject({ planHash: PlanHash });
export type CreateValueStreamDraftProposalRequest = z.infer<
  typeof CreateValueStreamDraftProposalRequest
>;

/** The proposal made (or the one made before from this draft), with the draft. */
export const CreateValueStreamDraftProposalResponse = z.strictObject({
  proposal: ValueStreamDraftProposal,
  draft: ValueStreamIdeaDraft,
});
export type CreateValueStreamDraftProposalResponse = z.infer<
  typeof CreateValueStreamDraftProposalResponse
>;

/** `ref_changed`'s details from `createValueStreamDraftProposal`: the re-planned draft to confirm. */
export const ValueStreamDraftChangedDetails = z.strictObject({ draft: ValueStreamIdeaDraft });
export type ValueStreamDraftChangedDetails = z.infer<typeof ValueStreamDraftChangedDetails>;

/**
 * The weekly schedule of a value stream's report (#398, ADR-0045 update 2026-12-12): an admin
 * sets it per value stream, off (no schedule) or weekly on one weekday. App data in PostgreSQL,
 * never in git. The server's hourly job runs the report as author `schedule` on the weekday (from
 * 00:00 UTC), only while the AI is on, and only when `main` moved since the stream's last report.
 */

/** ISO weekdays: 1 Monday … 7 Sunday. */
export const VALUE_STREAM_REPORT_WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
export const ValueStreamReportWeekday = z.int().min(1).max(7);
export type ValueStreamReportWeekday = z.infer<typeof ValueStreamReportWeekday>;

/**
 * What the schedule's last check did: `created`, a new report; `unchanged`, the stream's last
 * report already judged `main`'s head (nothing sent); `skipped`, the AI is off, has no key or a
 * token limit refuses the report (tried again at the next hourly check of the week); `failed`, the
 * AI made no usable report (its tokens stay charged; the next try is the next week's).
 */
export const VALUE_STREAM_REPORT_RUN_OUTCOMES = [
  "created",
  "unchanged",
  "skipped",
  "failed",
] as const;
export const ValueStreamReportRunOutcome = z.enum(VALUE_STREAM_REPORT_RUN_OUTCOMES);
export type ValueStreamReportRunOutcome = z.infer<typeof ValueStreamReportRunOutcome>;

/**
 * Why a check made no report: the AI is off (`disabled`) or has no key (`missing_key`); a token
 * limit refuses it (`report`, `report_month`, `month`, as `ValueStreamReportBlock`); `main` has no
 * commit (`no_main`) or no such value stream (`no_value_stream`); or a failure of
 * `VALUE_STREAM_REPORT_FAILURES`.
 */
export const VALUE_STREAM_REPORT_RUN_REASONS = [
  "disabled",
  "missing_key",
  ...VALUE_STREAM_REPORT_BLOCKS,
  "no_main",
  "no_value_stream",
  ...VALUE_STREAM_REPORT_FAILURES,
] as const;
export const ValueStreamReportRunReason = z.enum(VALUE_STREAM_REPORT_RUN_REASONS);
export type ValueStreamReportRunReason = z.infer<typeof ValueStreamReportRunReason>;

/** One value stream's schedule with its last check. */
export const ValueStreamReportSchedule = z.strictObject({
  valueStream: ElementKeySchema,
  weekday: ValueStreamReportWeekday,
  /** When an admin last saved it. */
  updatedAt: IsoDateTime,
  /** From when the job runs it next (the weekday's 00:00 UTC; the hourly check after it). */
  nextRunAt: IsoDateTime,
  /** The last check, `null` before the first. */
  lastRun: z
    .strictObject({
      at: IsoDateTime,
      outcome: ValueStreamReportRunOutcome,
      reason: ValueStreamReportRunReason.nullable(),
      /** The report it made (`created`), else `null`. */
      report: z.uuid().nullable(),
    })
    .nullable(),
});
export type ValueStreamReportSchedule = z.infer<typeof ValueStreamReportSchedule>;

/**
 * Every value stream's schedule (admins), sorted by value stream. `active`: the job runs reports
 * now (the AI is on and has a key); `mail`: mail is set up, so Experts and admins hear of a report.
 */
export const ValueStreamReportSchedulesResponse = z.strictObject({
  schedules: z.array(ValueStreamReportSchedule),
  active: z.boolean(),
  mail: z.boolean(),
});
export type ValueStreamReportSchedulesResponse = z.infer<typeof ValueStreamReportSchedulesResponse>;

/** Sets a value stream's schedule: weekly on `weekday`, or off (`null`). */
export const SetValueStreamReportScheduleRequest = z.strictObject({
  valueStream: ElementKeySchema,
  weekday: ValueStreamReportWeekday.nullable(),
});
export type SetValueStreamReportScheduleRequest = z.infer<
  typeof SetValueStreamReportScheduleRequest
>;

/** The schedule as saved; `null`: off. */
export const SetValueStreamReportScheduleResponse = z.strictObject({
  schedule: ValueStreamReportSchedule.nullable(),
});
export type SetValueStreamReportScheduleResponse = z.infer<
  typeof SetValueStreamReportScheduleResponse
>;
