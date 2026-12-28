import type { FileChanges } from "@c4visual/api-contract";
import type { RenamedKeys } from "@c4visual/model";
import type { MaintainedByChange } from "../auth/permissions.ts";
import type { InterviewSessionContent } from "./session-types.ts";

/** Architecture intent only: never copy transcript, provider blocks or credentials into consent. */
export type InterviewFrozenIntent = Readonly<
  Pick<
    InterviewSessionContent,
    "operations" | "generatedBpmn" | "summaries" | "openPoints" | "planHash" | "draft" | "documents"
  >
>;

/** Private immutable prepared version; explicit consent adds confirmedAt without changing intent. */
export interface InterviewConfirmationSnapshot {
  readonly id: string;
  readonly revision: number;
  readonly generation: number;
  readonly originalBaseCommit: string | null;
  readonly baseCommit: string;
  readonly planHash: string;
  /** Resulting files plus the exact carried summaries/open/process evidence, independent of base SHA. */
  readonly resultHash: string;
  /** Binds this complete prepared version, including base/revision/intent, to the user's consent. */
  readonly confirmationHash: string;
  readonly createdAt: string;
  readonly confirmedAt: string | null;
  readonly intent: InterviewFrozenIntent;
}

export interface ConfirmedInterviewSnapshot
  extends Omit<InterviewConfirmationSnapshot, "confirmedAt"> {
  readonly confirmedAt: string;
}

/** A replan verified against one current-main SHA; persisted before any proposal side effect. */
export interface InterviewSubmissionPlan {
  readonly baseCommit: string;
  readonly originalBaseCommit: string | null;
  readonly planHash: string;
  readonly resultHash: string;
  readonly intent: InterviewFrozenIntent;
  readonly changes: FileChanges;
  readonly renamedKeys: RenamedKeys;
  readonly maintainedBy: readonly MaintainedByChange[];
  /** Canonical base plus exact changed file contents/deletions; not a supplied trailer. */
  readonly contentHash: string;
}

/** Durable human-approved attempt payload; the SQL association supplies the canonical owner/id. */
export interface InterviewSubmissionIntent {
  readonly confirmation: ConfirmedInterviewSnapshot;
  readonly plan: InterviewSubmissionPlan;
  readonly title: string;
  readonly description: string;
  readonly message: string;
  /** Fixed signature/date keeps a resumed content commit deterministic. */
  readonly author: { readonly name: string; readonly email: string; readonly date: string };
}
export const INTERVIEW_SUBMISSION_STATES = [
  "pending",
  "completed",
  "aborted",
  "quarantined",
] as const;
export type InterviewSubmissionState = (typeof INTERVIEW_SUBMISSION_STATES)[number];

/** Produced only after real Git and proposal metadata match the durable accepted attempt. */
export interface InterviewSubmissionReceipt {
  readonly attemptId: string;
  readonly proposalNumber: number;
  readonly commit: string;
  readonly tree: string;
  readonly execution: InterviewSubmissionExecution;
  readonly contentHash: string;
}

/** Private short execution claim; never accepted from an HTTP payload or Git trailer. */
export interface InterviewSubmissionExecution {
  readonly attemptId: string;
  readonly version: number;
  readonly token: string;
}
