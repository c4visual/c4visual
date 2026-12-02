import { z } from "zod";
import { OperationSummarySchema } from "./edit-summaries";
import { WriteDepartmentTextSchema } from "./edits";
import {
  INTERVIEW_DRAFT_MAX_OPERATIONS,
  InterviewDraftPreview,
  InterviewFindingsSchema,
} from "./interview-drafts";
import { InterviewSessionOpenPoint, InterviewWriter } from "./interview-sessions";
import { CommitId, IsoDateTime } from "./primitives";
import { ProcessDraftSummarySchema } from "./process-draft-summary";
import { ProposalNumber } from "./proposals";

const Revision = z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const Hash = z.string().regex(/^[a-f0-9]{64}$/);
const Version = { writer: InterviewWriter, revision: Revision };
const Consent = { ...Version, confirmationId: z.uuid(), confirmationHash: Hash };
/** Inputs identify an existing server-owned version; no operation, file or trusted context is input. */
export const PrepareInterviewConfirmationRequest = z.strictObject(Version);
export const ConfirmInterviewRequest = z.strictObject({ ...Consent, accepted: z.literal(true) });
export const ReopenInterviewRequest = z.strictObject(Version);
export const SubmitInterviewRequest = z.strictObject(Consent);
export type PrepareInterviewConfirmationRequest = z.infer<
  typeof PrepareInterviewConfirmationRequest
>;
export type ConfirmInterviewRequest = z.infer<typeof ConfirmInterviewRequest>;
export type ReopenInterviewRequest = z.infer<typeof ReopenInterviewRequest>;
export type SubmitInterviewRequest = z.infer<typeof SubmitInterviewRequest>;

/** Deterministic frozen review data. Free-text bodies are the accepted own-department input. */
export const InterviewConfirmation = z.strictObject({
  id: z.uuid(),
  revision: Revision,
  baseCommit: CommitId,
  planHash: Hash,
  confirmationHash: Hash,
  createdAt: IsoDateTime,
  confirmedAt: IsoDateTime.nullable(),
  summaries: z.array(OperationSummarySchema).min(1).max(INTERVIEW_DRAFT_MAX_OPERATIONS),
  openPoints: z.array(InterviewSessionOpenPoint),
  processSummaries: z.array(ProcessDraftSummarySchema),
  freeText: z
    .array(
      z.strictObject({
        operationIndex: z
          .int()
          .min(0)
          .max(INTERVIEW_DRAFT_MAX_OPERATIONS - 1),
        operation: WriteDepartmentTextSchema,
      }),
    )
    .max(INTERVIEW_DRAFT_MAX_OPERATIONS),
  preview: InterviewDraftPreview,
});
export type InterviewConfirmation = z.infer<typeof InterviewConfirmation>;
/** An attempt ID is not successful completion; only the submitted branch carries its receipt. */
export const InterviewSubmission = z.discriminatedUnion("state", [
  z.strictObject({ state: z.literal("submitting"), attemptId: z.uuid() }),
  z.strictObject({
    state: z.literal("unresolved"),
    attemptId: z.uuid(),
    reason: z.literal("recovery_evidence_unavailable"),
  }),
  z.strictObject({
    state: z.literal("submitted"),
    attemptId: z.uuid(),
    proposalNumber: ProposalNumber,
    commit: CommitId,
  }),
  z.strictObject({
    state: z.literal("reconfirmation_required"),
    confirmation: InterviewConfirmation,
  }),
  z.strictObject({
    state: z.literal("refused"),
    openPoints: z.array(InterviewSessionOpenPoint).min(1),
  }),
]);
export type InterviewSubmission = z.infer<typeof InterviewSubmission>;

/** Architecture evidence bound to the actual initial proposal commit, retained after transcript cleanup. */
export const InterviewProposalEvidence = z.strictObject({
  confirmationHash: Hash,
  planHash: Hash,
  resultHash: Hash,
  summaries: z.array(OperationSummarySchema).min(1).max(INTERVIEW_DRAFT_MAX_OPERATIONS),
  openPoints: z.array(InterviewSessionOpenPoint),
  processSummaries: z.array(ProcessDraftSummarySchema),
  findings: InterviewFindingsSchema.optional(),
});
export type InterviewProposalEvidence = z.infer<typeof InterviewProposalEvidence>;

/** A partial restore can make historical evidence unprovable. This marker retains no invented
 * process facts and lets finite retention remove raw consent input without claiming verification. */
export const InterviewProposalEvidenceUnavailable = z.strictObject({
  state: z.literal("unavailable"),
  reason: z.literal("evidence_unavailable"),
  confirmationHash: Hash,
  planHash: Hash,
  resultHash: Hash,
});
export const InterviewProposalEvidenceRecord = z.union([
  InterviewProposalEvidence,
  InterviewProposalEvidenceUnavailable,
]);
export type InterviewProposalEvidenceRecord = z.infer<typeof InterviewProposalEvidenceRecord>;
