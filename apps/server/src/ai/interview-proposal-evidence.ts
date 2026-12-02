import {
  type InterviewProposalEvidence,
  InterviewProposalEvidenceRecord,
} from "@c4visual/api-contract";
import { and, eq, inArray, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  interviewProposalEvidence,
  interviewSubmissionAttempts,
  interviews,
  proposalOperations,
  proposals,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { draftIntentHash } from "./interview-draft-plan.ts";

type Batch = Pick<typeof proposalOperations.$inferSelect, "number" | "commit" | "summaries">;

/** Two bounded page queries, never a compile or a proposal detail/read-marker operation. */
async function evidenceRows(db: Database, numbers: readonly number[]) {
  if (numbers.length === 0) return { records: [], batches: [] as Batch[] };
  const records = await db
    .select({
      carrier: interviewProposalEvidence,
      attempt: {
        state: interviewSubmissionAttempts.state,
        proposalNumber: interviewSubmissionAttempts.proposalNumber,
        proposalCommit: interviewSubmissionAttempts.proposalCommit,
        interviewId: interviewSubmissionAttempts.interviewId,
        confirmationHash: interviewSubmissionAttempts.confirmationHash,
        planHash: interviewSubmissionAttempts.planHash,
        resultHash: interviewSubmissionAttempts.resultHash,
      },
      proposal: {
        number: proposals.number,
        createdBy: proposals.createdBy,
        origin: proposals.origin,
        originRef: proposals.originRef,
      },
      owner: interviews.userId,
    })
    .from(interviewProposalEvidence)
    .innerJoin(
      interviewSubmissionAttempts,
      eq(interviewSubmissionAttempts.id, interviewProposalEvidence.attemptId),
    )
    .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
    .innerJoin(proposals, eq(proposals.number, interviewProposalEvidence.proposalNumber))
    .where(inArray(interviewProposalEvidence.proposalNumber, numbers));
  const batches =
    records.length === 0
      ? []
      : await db
          .select({
            number: proposalOperations.number,
            commit: proposalOperations.commit,
            summaries: proposalOperations.summaries,
          })
          .from(proposalOperations)
          .where(
            or(
              ...records.map(({ carrier }) =>
                and(
                  eq(proposalOperations.number, carrier.proposalNumber),
                  eq(proposalOperations.commit, carrier.commit),
                ),
              ),
            ),
          );
  return { records, batches };
}

type EvidenceRow = Awaited<ReturnType<typeof evidenceRows>>["records"][number];

/** One verifier for both detail and list projections; no unverified names are usable. */
function verifiedEvidence(
  record: EvidenceRow,
  batches: readonly Batch[],
): InterviewProposalEvidenceRecord | null {
  const parsed = InterviewProposalEvidenceRecord.safeParse(record.carrier.evidence);
  if (!parsed.success) return null;
  const evidence = parsed.data,
    { attempt, proposal, carrier } = record;
  if (
    attempt.state !== "completed" ||
    attempt.proposalNumber !== carrier.proposalNumber ||
    attempt.proposalCommit !== carrier.commit ||
    proposal.createdBy !== record.owner ||
    proposal.origin !== "interview" ||
    proposal.originRef !== attempt.interviewId ||
    evidence.confirmationHash !== attempt.confirmationHash ||
    evidence.planHash !== attempt.planHash ||
    evidence.resultHash !== attempt.resultHash
  )
    return null;
  if ("state" in evidence) return evidence;
  const operations = batches.filter(
    (batch) => batch.number === proposal.number && batch.commit === carrier.commit,
  );
  if (
    operations.length !== 1 ||
    draftIntentHash(operations[0]?.summaries) !== draftIntentHash(evidence.summaries) ||
    draftIntentHash({
      planHash: evidence.planHash,
      summaries: evidence.summaries,
      openPoints: evidence.openPoints,
      processSummaries: evidence.processSummaries,
      ...(evidence.findings === undefined ? {} : { findings: evidence.findings }),
    }) !== attempt.resultHash
  )
    return null;
  return evidence;
}

/** Reads retained architecture evidence against its enduring SQL association and original
 * operation summaries. Proposal closure/later reviewer commits do not replace this initial fact. */
export async function readInterviewProposalEvidence(
  db: Database,
  number: number,
): Promise<InterviewProposalEvidenceRecord | null> {
  const { records, batches } = await evidenceRows(db, [number]);
  const [record] = records;
  if (record === undefined) return null;
  const evidence = verifiedEvidence(record, batches);
  if (evidence === null)
    throw new ApiProblem("conflict", "Interview proposal evidence is not verified", {
      reason: "evidence_unavailable",
    });
  return evidence;
}

/** Optional list decoration: missing, unavailable or invalid evidence contributes no display hints.
 * Detail reads retain their refusal above. Callers supply only their already-authorized page. */
export async function readInterviewProposalListEvidence(
  db: Database,
  numbers: readonly number[],
): Promise<
  ReadonlyMap<number, { readonly commit: string; readonly evidence: InterviewProposalEvidence }>
> {
  const { records, batches } = await evidenceRows(db, numbers);
  const result = new Map<number, { commit: string; evidence: InterviewProposalEvidence }>();
  for (const record of records) {
    const evidence = verifiedEvidence(record, batches);
    if (evidence !== null && !("state" in evidence))
      result.set(record.carrier.proposalNumber, { commit: record.carrier.commit, evidence });
  }
  return result;
}
