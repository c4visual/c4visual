import { InterviewProposalEvidence } from "@c4visual/api-contract";
import { hashToken } from "../auth/sessions.ts";
import type { interviewSubmissionAttempts } from "../db/schema.ts";
import type { ProposalOperationsRecord } from "../proposals/store.ts";
import type {
  InterviewSubmissionExecution,
  InterviewSubmissionIntent,
} from "./interview-submit-types.ts";

// The conditions of the interview submission protocol that several steps check on rows they have
// locked themselves (the write fence, the session store, the proposal's metadata and its
// verification): one place for a new field or a changed lease rule. Pure: no database and no
// clock. How many batches and events a step accepts differs on purpose and stays with the step.

type Attempt = typeof interviewSubmissionAttempts.$inferSelect;

/** Whether `execution` is the attempt's latest claim: its version and token, not its lease. */
export function holdsExecution(
  attempt: Pick<Attempt, "executionVersion" | "executionTokenHash">,
  execution: InterviewSubmissionExecution,
): boolean {
  return (
    attempt.executionVersion === execution.version &&
    attempt.executionTokenHash === hashToken(execution.token)
  );
}

/** Whether the attempt's lease has ended at `now` (or was released). */
export function leaseExpired(attempt: Pick<Attempt, "executionExpiresAt">, now: Date): boolean {
  return attempt.executionExpiresAt === null || attempt.executionExpiresAt <= now;
}

/** Whether `execution` may still write for the attempt: the latest claim, its lease running. */
export function ownsExecution(
  attempt: Pick<Attempt, "executionVersion" | "executionTokenHash" | "executionExpiresAt">,
  execution: InterviewSubmissionExecution,
  now: Date,
): boolean {
  return holdsExecution(attempt, execution) && !leaseExpired(attempt, now);
}

/** The one operation batch an accepted `intent` stores with its content commit. */
export function expectedBatch(
  intent: InterviewSubmissionIntent,
  commit: string,
): ProposalOperationsRecord {
  const { operations, summaries, generatedBpmn } = intent.plan.intent;
  return {
    commit,
    operations,
    summaries,
    extraPaths: generatedBpmn.map((file) => file.path).sort(),
  };
}

/** Whether `event` is the `created` event of the submission's proposal: `owner`'s, at `commit`. */
export function isCreatedEvent(
  event:
    | {
        readonly type: string;
        readonly actor: string | null;
        readonly data: Readonly<Record<string, unknown>>;
      }
    | undefined,
  owner: string,
  commit: string,
): boolean {
  return event?.type === "created" && event.actor === owner && event.data.commit === commit;
}

/** The typed carrier kept with the proposal: what the participant confirmed and its hashes. */
export function proposalEvidenceOf(
  attempt: Pick<Attempt, "confirmationHash" | "planHash" | "resultHash">,
  intent: InterviewSubmissionIntent,
): InterviewProposalEvidence {
  const { summaries, openPoints, draft } = intent.plan.intent;
  return InterviewProposalEvidence.parse({
    confirmationHash: attempt.confirmationHash,
    planHash: attempt.planHash,
    resultHash: attempt.resultHash,
    summaries,
    openPoints,
    processSummaries: draft?.processSummaries ?? [],
    ...(draft?.preview.findings === undefined ? {} : { findings: draft.preview.findings }),
  });
}
