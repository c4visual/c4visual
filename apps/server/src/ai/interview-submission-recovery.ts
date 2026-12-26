import type { FileChangesLimits } from "@c4visual/api-contract";
import { elementKey } from "@c4visual/model";
import { and, asc, eq, gt, isNotNull, isNull, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  interviewProposalEvidence,
  interviewSubmissionAttempts,
  interviews,
} from "../db/schema.ts";
import type { CompilePool } from "../model/compile-pool.ts";
import type { ModelService } from "../model/model-service.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import { draftIntentHash, InterviewDraftPlanner } from "./interview-draft-plan.ts";
import type { InterviewSessionStore } from "./session-store.ts";
import { emptySessionContent } from "./session-types.ts";

/** No provider/key/budget or cookie is required to verify content already committed with consent.
 * This service never authorizes new content: empty partials return to a fresh human review. */
export class InterviewSubmissionRecovery {
  readonly planner: InterviewDraftPlanner;
  readonly options: {
    readonly db: Database;
    readonly sessions: InterviewSessionStore;
    readonly models: Pick<ModelService, "readDocuments" | "readFiles">;
    readonly pool: CompilePool;
    readonly proposals: Pick<
      ProposalService,
      "recoverInterviewSubmission" | "backfillInterviewSubmissionEvidence"
    >;
    readonly limits: FileChangesLimits;
    readonly log: { error(details: object, message: string): void };
  };
  constructor(options: InterviewSubmissionRecovery["options"]) {
    this.options = options;
    this.planner = new InterviewDraftPlanner(options.pool, options.limits);
  }
  async recover(attemptId: string, signal?: AbortSignal): Promise<boolean> {
    const [owned] = await this.options.db
      .select({
        attempt: interviewSubmissionAttempts,
        owner: interviews.userId,
        department: interviews.department,
      })
      .from(interviewSubmissionAttempts)
      .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .where(eq(interviewSubmissionAttempts.id, attemptId));
    if (signal?.aborted || owned?.attempt.state !== "pending") return false;
    const { attempt, owner } = owned;
    const execution = await this.options.sessions.claimSubmissionExecution(
      attempt.interviewId,
      owner,
      attempt.id,
    );
    if (execution === null) return false;
    const check = async () => {
      if (signal?.aborted) throw new Error("Recovery stopped");
      return this.options.sessions.checkSubmissionExecution(attempt.interviewId, owner, execution);
    };
    try {
      const current = await check(),
        intent = current.intent;
      if (intent === null) return false;
      const [original, base, baseDocuments] = await Promise.all([
        intent.plan.originalBaseCommit === null
          ? new Map<string, string>()
          : this.options.models.readFiles(intent.plan.originalBaseCommit),
        this.options.models.readFiles(intent.plan.baseCommit),
        this.options.models.readDocuments(intent.plan.baseCommit),
      ]);
      const planned = await this.planner.verifyStored({
        sessionId: attempt.interviewId,
        department: elementKey("org", owned.department),
        original,
        base,
        baseDocuments,
        baseCommit: intent.plan.baseCommit,
        content: { ...emptySessionContent(), ...intent.plan.intent },
        ...(signal === undefined ? {} : { signal }),
        verifyStored: async () => {
          await check();
        },
      });
      const receipt = await this.options.proposals.recoverInterviewSubmission({
        attemptId,
        execution,
        planned,
        check,
      });
      if (receipt === null)
        await this.options.sessions.abortSubmission(attempt.interviewId, owner, execution);
      else await this.options.sessions.completeSubmission(attempt.interviewId, owner, receipt);
      return true;
    } catch {
      await this.options.sessions
        .releaseSubmissionExecution(attempt.interviewId, owner, execution)
        .catch(() => undefined);
      this.options.log.error(
        { interviewId: attempt.interviewId, attemptId },
        "Interview submission recovery remains pending",
      );
      return false;
    }
  }
  async backfill(attemptId: string, signal?: AbortSignal): Promise<boolean> {
    const [owned] = await this.options.db
      .select({
        attempt: interviewSubmissionAttempts,
        owner: interviews.userId,
        department: interviews.department,
      })
      .from(interviewSubmissionAttempts)
      .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .where(eq(interviewSubmissionAttempts.id, attemptId));
    if (signal?.aborted || owned?.attempt.state !== "completed" || owned.attempt.intent === null)
      return false;
    const [existing] = await this.options.db
      .select({ id: interviewProposalEvidence.attemptId })
      .from(interviewProposalEvidence)
      .where(eq(interviewProposalEvidence.attemptId, attemptId));
    if (existing) return false;
    const { attempt } = owned,
      intent = attempt.intent;
    if (intent === null) return false;
    const check = async () => {
      if (signal?.aborted) throw new Error("Recovery stopped");
      const [current] = await this.options.db
        .select()
        .from(interviewSubmissionAttempts)
        .where(eq(interviewSubmissionAttempts.id, attemptId));
      if (
        current?.state !== "completed" ||
        current.intent === null ||
        draftIntentHash(current.intent) !== draftIntentHash(intent)
      )
        throw new Error("Historical evidence changed");
    };
    try {
      const [original, base, baseDocuments] = await Promise.all([
        intent.plan.originalBaseCommit === null
          ? new Map<string, string>()
          : this.options.models.readFiles(intent.plan.originalBaseCommit),
        this.options.models.readFiles(intent.plan.baseCommit),
        this.options.models.readDocuments(intent.plan.baseCommit),
      ]);
      const planned = await this.planner.verifyStored({
        sessionId: attempt.interviewId,
        department: elementKey("org", owned.department),
        original,
        base,
        baseDocuments,
        baseCommit: intent.plan.baseCommit,
        content: { ...emptySessionContent(), ...intent.plan.intent },
        verifyStored: check,
        ...(signal === undefined ? {} : { signal }),
      });
      return await this.options.proposals.backfillInterviewSubmissionEvidence({
        attemptId,
        planned,
        check,
      });
    } catch {
      this.options.log.error(
        { interviewId: attempt.interviewId, attemptId },
        "Historical interview evidence remains unavailable",
      );
      return false;
    }
  }
  async run(signal?: AbortSignal): Promise<number> {
    let cursor: string | undefined,
      recovered = 0;
    for (;;) {
      if (signal?.aborted) return recovered;
      const page = await this.options.db
        .select({ id: interviewSubmissionAttempts.id, state: interviewSubmissionAttempts.state })
        .from(interviewSubmissionAttempts)
        .leftJoin(
          interviewProposalEvidence,
          eq(interviewProposalEvidence.attemptId, interviewSubmissionAttempts.id),
        )
        .where(
          and(
            or(
              eq(interviewSubmissionAttempts.state, "pending"),
              and(
                eq(interviewSubmissionAttempts.state, "completed"),
                isNotNull(interviewSubmissionAttempts.intent),
                isNull(interviewProposalEvidence.attemptId),
              ),
            ),
            cursor === undefined ? undefined : gt(interviewSubmissionAttempts.id, cursor),
          ),
        )
        .orderBy(asc(interviewSubmissionAttempts.id))
        .limit(50);
      if (!page.length) return recovered;
      for (const row of page) {
        if (signal?.aborted) return recovered;
        const repaired =
          row.state === "pending"
            ? await this.recover(row.id, signal)
            : await this.backfill(row.id, signal);
        if (repaired) recovered++;
      }
      cursor = page.at(-1)?.id;
      if (page.length < 50) return recovered;
    }
  }
}
