import { AiSettings } from "@c4visual/api-contract";
import { and, eq } from "drizzle-orm";
import { hashToken } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import {
  aiSettings,
  interviewSessions,
  interviewSubmissionAttempts,
  interviews,
  sessions,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { freezeInterviewIntent, requireInterviewSnapshot } from "./interview-confirmation.ts";
import { draftIntentHash } from "./interview-draft-plan.ts";
import type { InterviewSubmissionExecution } from "./interview-submit-types.ts";
import { effectiveStartedDeadline } from "./session-deadlines.ts";

/** Fresh canonical write admission after awaited Git preparation. No SQL lock spans Git I/O. */
export async function requireInterviewSubmissionWrite(
  db: Database,
  input: {
    readonly interviewId: string;
    readonly attemptId: string;
    readonly userId: string;
    readonly loginSessionHash: string;
    readonly proposalNumber: number;
    readonly execution: InterviewSubmissionExecution;
  },
  clock: () => Date,
): Promise<void> {
  const refuse = () =>
    new ApiProblem("conflict", "Interview submission no longer permits content writes", {
      reason: "submission_requires_recovery",
    });
  await db.transaction(async (tx) => {
    const [identity] = await tx
      .select()
      .from(interviews)
      .where(and(eq(interviews.id, input.interviewId), eq(interviews.userId, input.userId)))
      .for("update");
    if (identity?.status !== "submitting") throw refuse();
    const [settings] = await tx.select().from(aiSettings).where(eq(aiSettings.id, 1)).for("share");
    const policy = AiSettings.parse(settings?.settings);
    const [session] = await tx
      .select()
      .from(interviewSessions)
      .where(eq(interviewSessions.interviewId, input.interviewId))
      .for("update");
    const [attempt] = await tx
      .select()
      .from(interviewSubmissionAttempts)
      .where(
        and(
          eq(interviewSubmissionAttempts.id, input.attemptId),
          eq(interviewSubmissionAttempts.interviewId, input.interviewId),
        ),
      )
      .for("update");
    if (
      !session ||
      attempt?.state !== "pending" ||
      attempt.id !== input.execution.attemptId ||
      attempt.executionVersion !== input.execution.version ||
      attempt.executionTokenHash !== hashToken(input.execution.token) ||
      attempt.intent === null ||
      attempt.proposalNumber !== input.proposalNumber ||
      session.generation !== attempt.generation ||
      session.revision !== attempt.revision ||
      session.activeTurnId !== null ||
      session.contentPrunedAt !== null ||
      session.proposalNumber !== null ||
      session.proposalAccessRevokedAt !== null ||
      session.confirmation === null ||
      session.confirmation.confirmationHash !== attempt.confirmationHash ||
      session.confirmation.confirmedAt === null ||
      session.originalBaseCommit !== attempt.intent.plan.originalBaseCommit ||
      session.acceptedBaseCommit !== attempt.intent.confirmation.baseCommit ||
      draftIntentHash(session.confirmation) !== draftIntentHash(attempt.intent.confirmation) ||
      draftIntentHash(freezeInterviewIntent(session.content)) !==
        draftIntentHash(attempt.intent.confirmation.intent)
    )
      throw refuse();
    requireInterviewSnapshot(attempt.intent.confirmation);
    if (!/^[0-9a-f]{64}$/.test(input.loginSessionHash)) throw refuse();
    const [login] = await tx
      .select({ expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(and(eq(sessions.tokenHash, input.loginSessionHash), eq(sessions.userId, input.userId)))
      .for("share");
    const now = clock();
    if (!Number.isFinite(now.getTime())) throw new RangeError("Invalid submission clock");
    // AI availability and budget are deliberately irrelevant to human-confirmed submission.
    if (
      attempt.executionExpiresAt === null ||
      attempt.executionExpiresAt <= now ||
      !login ||
      login.expiresAt <= now ||
      effectiveStartedDeadline({ ...identity, ...session }, policy.retention).expiresAt <= now
    )
      throw refuse();
  });
}
