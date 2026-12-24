import { createHash } from "node:crypto";
import type { ProposalSummary } from "@c4visual/api-contract";
import type { ChangedEntry, GitWorkspace } from "@c4visual/workspace";
import { and, eq, isNull } from "drizzle-orm";
import { freezeInterviewIntent, requireInterviewSnapshot } from "../ai/interview-confirmation.ts";
import { draftIntentHash, type PlannedInterviewDraft } from "../ai/interview-draft-plan.ts";
import type { InterviewDraftActor } from "../ai/interview-drafts.ts";
import { requireInterviewSubmissionWrite } from "../ai/interview-submission-fence.ts";
import {
  expectedBatch,
  isCreatedEvent,
  leaseExpired,
  ownsExecution,
  proposalEvidenceOf,
} from "../ai/interview-submission-proof.ts";
import type {
  InterviewSubmissionExecution,
  InterviewSubmissionIntent,
  InterviewSubmissionReceipt,
} from "../ai/interview-submit-types.ts";
import { requireLiveProposalLogin } from "../ai/proposal-access.ts";
import { matchesGitIdentity } from "../auth/author.ts";
import { hashToken } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import {
  interviewProposalEvidence,
  interviewSubmissionAttempts,
  interviews,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { writeGate } from "../write/gate.ts";
import { withTrailers } from "../write/trailers.ts";
import { authorize, namedPaths, type ProposalCore } from "./core.ts";
import type { CreateProposalInput, StagedCompile } from "./proposal-service.ts";
import {
  insertEvent,
  insertProposalOperations,
  loadEvents,
  loadProposal,
  loadProposalOperations,
  updateProposal,
} from "./store.ts";

// The interview submission's half of the proposal service (ADR-0017, ADR-0023): the create of a
// proposal from an accepted attempt, the proof of what it wrote and the recovery of one that
// stopped halfway. The submit coordinator and the recovery (`ai/`) call it through
// `ProposalService`, the one public writer.

/**
 * What the service's create needs of an interview's proposal, whose number is reserved by the
 * attempt and never reused: a create that fails leaves its row and branch to the submission
 * recovery.
 */
export interface InterviewCreate {
  readonly interviewId: string;
  readonly attemptId: string;
  /**
   * Binds the number to the attempt, right before the proposal's row is written.
   *
   * @throws ApiProblem `conflict` `submission_in_progress` when the execution lost the attempt
   */
  reserve(number: number): Promise<void>;
  /** The live participant and the attempt may still write, right before the content commit. */
  check(number: number): Promise<void>;
  /** The operations, the head and the `created` event of the content commit. */
  finish(number: number, commit: string, owner: string): Promise<void>;
}

/**
 * Whether `planned`, the replay of an interview submission's accepted `intent`, is bound to its
 * stored `attempt`: the attempt's base commit and its plan, result, confirmation and content
 * hashes are the intent's, the plan's content hash is that of its base and changes, and the
 * replay applies exactly the plan's changes, plan and intent. The one binding of the submit
 * (`createInterview`), the recovery and the evidence backfill.
 */
function replayBound(
  attempt: typeof interviewSubmissionAttempts.$inferSelect,
  intent: InterviewSubmissionIntent,
  planned: PlannedInterviewDraft,
): boolean {
  const { plan } = intent;
  const changes = {
    upsert: [...planned.applied.files].map(([path, content]) => ({ path, content })),
    delete: [...planned.applied.deleted],
  };
  return (
    attempt.baseCommit === plan.baseCommit &&
    attempt.planHash === plan.planHash &&
    attempt.resultHash === plan.resultHash &&
    attempt.confirmationHash === intent.confirmation.confirmationHash &&
    attempt.contentHash === plan.contentHash &&
    plan.contentHash === draftIntentHash({ baseCommit: plan.baseCommit, changes: plan.changes }) &&
    draftIntentHash(changes) === draftIntentHash(plan.changes) &&
    planned.applied.planHash === plan.planHash &&
    draftIntentHash(freezeInterviewIntent(planned.content)) === draftIntentHash(plan.intent)
  );
}

/** Compare literal repository bytes as well as decoded workspace text. The supported Git
 * object ids use SHA-1 or SHA-256; a missing/unknown id never receives a content waiver. */
function matchesInterviewBlob(content: string | undefined, entry: ChangedEntry): boolean {
  if (entry.to === undefined) return true;
  if (entry.to.mode !== "100644" || content === undefined) return false;
  const oid = entry.to.oid;
  const algorithm = /^[0-9a-f]{40}$/.test(oid)
    ? "sha1"
    : /^[0-9a-f]{64}$/.test(oid)
      ? "sha256"
      : null;
  if (algorithm === null) return false;
  const bytes = Buffer.from(content, "utf8");
  return (
    createHash(algorithm).update(`blob ${bytes.byteLength}\0`).update(bytes).digest("hex") === oid
  );
}

/** The interview submission's create, proof and recovery (`ProposalService` owns the one instance). */
export class InterviewSubmissions {
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly models: ModelService;
  private readonly workspace: () => Promise<GitWorkspace>;
  /** The service's create, with an interview's reservation, check and records. */
  private readonly create: (
    input: CreateProposalInput,
    interview: InterviewCreate,
  ) => Promise<ProposalSummary>;

  constructor(
    core: ProposalCore,
    create: (input: CreateProposalInput, interview: InterviewCreate) => Promise<ProposalSummary>,
  ) {
    this.db = core.db;
    this.now = core.now;
    this.models = core.models;
    this.workspace = core.workspace;
    this.create = create;
  }

  /** Private trusted bridge: payload, origin, owner and reserved number come from durable SQL.
   * Only the submission coordinator resumes partial attempts; normal callers cannot opt into this
   * path. */
  async createInterview(input: {
    readonly attemptId: string;
    readonly actor: InterviewDraftActor;
    readonly planned: PlannedInterviewDraft;
    readonly execution: InterviewSubmissionExecution;
  }): Promise<ProposalSummary> {
    const [owned] = await this.db
      .select({
        attempt: interviewSubmissionAttempts,
        owner: interviews.userId,
        status: interviews.status,
      })
      .from(interviewSubmissionAttempts)
      .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .where(eq(interviewSubmissionAttempts.id, input.attemptId));
    const attempt = owned?.attempt,
      intent = attempt?.intent;
    if (
      !owned ||
      owned.owner !== input.actor.userId ||
      owned.status !== "submitting" ||
      !attempt ||
      attempt.state !== "pending" ||
      intent === null ||
      intent === undefined ||
      attempt.proposalNumber !== null
    )
      throw new ApiProblem("conflict", "Interview submission requires recovery", {
        reason: "submission_in_progress",
      });
    requireInterviewSnapshot(intent.confirmation);
    const { plan } = intent,
      { planned } = input;
    if (!replayBound(attempt, intent, planned))
      throw new ApiProblem("conflict", "Interview submission evidence changed", {
        reason: "submission_changed",
      });
    await requireLiveProposalLogin(
      this.db,
      owned.owner,
      { kind: "interview-proposal", loginSessionHash: input.actor.loginSessionHash },
      this.now,
    );
    const principal = await input.actor.principal();
    if (principal === null || principal.userId !== owned.owner || principal.tokenId !== null)
      throw new ApiProblem("forbidden", "Live interview authority is unavailable");
    const staged: StagedCompile = {
      baseCommit: plan.baseCommit,
      changes: [...planned.applied.files.keys()].map((path) => ({
        path,
        change: "modified" as const,
      })),
      gate: writeGate(planned.baseCompiled, planned.compiled, { renamedKeys: plan.renamedKeys }),
      result: planned.compiled,
    };
    // Deletions must remain part of the same real worker result, never a second compile.
    const completeStage: StagedCompile = {
      ...staged,
      changes: [
        ...staged.changes,
        ...planned.applied.deleted.map((path) => ({ path, change: "deleted" as const })),
      ],
    };
    return this.create(
      {
        principal,
        transport: "interview",
        author: { ...intent.author, date: new Date(intent.author.date) },
        target: "main",
        baseCommit: plan.baseCommit,
        title: intent.title,
        description: intent.description,
        message: intent.message,
        origin: "interview",
        originRef: attempt.interviewId,
        changes: plan.changes,
        renamedKeys: plan.renamedKeys,
        maintainedBy: plan.maintainedBy,
        operations: {
          operations: plan.intent.operations,
          summaries: plan.intent.summaries,
          extraPaths: plan.intent.generatedBpmn.map((artifact) => artifact.path).sort(),
        },
        staged: completeStage,
      },
      {
        interviewId: attempt.interviewId,
        attemptId: attempt.id,
        reserve: async (number) => {
          const reserved = await this.db
            .update(interviewSubmissionAttempts)
            .set({ proposalNumber: number, updatedAt: this.now() })
            .where(
              and(
                eq(interviewSubmissionAttempts.id, attempt.id),
                eq(interviewSubmissionAttempts.state, "pending"),
                eq(interviewSubmissionAttempts.executionVersion, input.execution.version),
                eq(
                  interviewSubmissionAttempts.executionTokenHash,
                  hashToken(input.execution.token),
                ),
                isNull(interviewSubmissionAttempts.proposalNumber),
              ),
            )
            .returning({ id: interviewSubmissionAttempts.id });
          if (reserved.length !== 1)
            throw new ApiProblem("conflict", "Interview submission requires recovery", {
              reason: "submission_in_progress",
            });
        },
        check: async (number) => {
          const fresh = await input.actor.principal();
          if (fresh === null || fresh.userId !== owned.owner || fresh.tokenId !== null)
            throw new ApiProblem("forbidden", "Live interview authority is unavailable");
          authorize(fresh, {
            action: "propose",
            target: "main",
            paths: namedPaths(plan.changes),
            transport: "interview",
            maintainedBy: plan.maintainedBy,
          });
          await requireInterviewSubmissionWrite(
            this.db,
            {
              interviewId: attempt.interviewId,
              attemptId: attempt.id,
              userId: owned.owner,
              loginSessionHash: input.actor.loginSessionHash,
              proposalNumber: number,
              execution: input.execution,
            },
            this.now,
          );
        },
        finish: (number, commit, owner) =>
          this.finishInterviewSubmissionMetadata({
            attemptId: attempt.id,
            execution: input.execution,
            number,
            commit,
            owner,
          }),
      },
    );
  }

  /** Read-only proof for completion/recovery: trailers alone cannot establish any association. */
  async verifyInterviewSubmission(
    attemptId: string,
    commit: string,
    execution: InterviewSubmissionExecution,
  ): Promise<InterviewSubmissionReceipt> {
    return { ...(await this.verifyInterviewContent(attemptId, commit, true)), execution };
  }

  /** Private evaluation port: verify the immutable initial content of a completed attempt.
   * Read-only; later Expert edits/closure do not change that initial commit. Raw consent must
   * still exist for this full replay proof; retained-carrier evaluation is a separate dimension. */
  async verifyCompletedInterviewSubmission(
    attemptId: string,
    commit: string,
  ): Promise<Omit<InterviewSubmissionReceipt, "execution">> {
    return this.verifyInterviewContent(attemptId, commit, true, false, true);
  }

  private async verifyInterviewContent(
    attemptId: string,
    commit: string,
    metadata: boolean,
    allowMissingRef = false,
    historical = false,
  ): Promise<Omit<InterviewSubmissionReceipt, "execution">> {
    const [owned] = await this.db
      .select({ attempt: interviewSubmissionAttempts, owner: interviews.userId })
      .from(interviewSubmissionAttempts)
      .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .where(eq(interviewSubmissionAttempts.id, attemptId));
    const attempt = owned?.attempt,
      intent = attempt?.intent;
    const fail = () =>
      new ApiProblem("conflict", "Interview proposal content is not verified", {
        reason: "submission_requires_recovery",
      });
    if (
      !owned ||
      !attempt ||
      intent === null ||
      intent === undefined ||
      attempt.proposalNumber === null ||
      attempt.state !== (historical ? "completed" : "pending") ||
      (historical && attempt.proposalCommit !== commit)
    )
      throw fail();
    requireInterviewSnapshot(intent.confirmation);
    const record = await loadProposal(this.db, attempt.proposalNumber),
      { plan } = intent;
    if (
      !record ||
      record.row.createdBy !== owned.owner ||
      record.row.origin !== "interview" ||
      record.row.originRef !== attempt.interviewId ||
      record.row.targetRef !== "main" ||
      record.row.ref !== `proposal/${attempt.proposalNumber}` ||
      (!historical &&
        (record.row.baseCommit !== plan.baseCommit ||
          (metadata && record.row.headCommit !== commit) ||
          record.row.status !== "open" ||
          record.row.title !== intent.title ||
          record.row.description !== intent.description))
    )
      throw fail();
    const workspace = await this.workspace(),
      actual = await workspace.readCommit(commit);
    if (
      actual?.parents.length !== 1 ||
      actual.parents[0] !== plan.baseCommit ||
      (!historical &&
        (await workspace.resolve(record.row.ref)) !== commit &&
        !(allowMissingRef && (await workspace.resolve(record.row.ref)) === null)) ||
      actual.author.date !==
        new Date(Math.floor(new Date(intent.author.date).getTime() / 1000) * 1000).toISOString() ||
      actual.committer.name !== actual.author.name ||
      actual.committer.email !== actual.author.email ||
      actual.committer.date !==
        new Date(Math.floor(new Date(intent.author.date).getTime() / 1000) * 1000).toISOString() ||
      !matchesGitIdentity(intent.author, actual.author) ||
      actual.message !==
        withTrailers(intent.message, {
          origin: "interview",
          renamedKeys: plan.renamedKeys,
          interview: { id: attempt.interviewId, attemptId: attempt.id },
        })
    )
      throw fail();
    const [baseFiles, actualFiles, entries, operations, events] = await Promise.all([
      this.models.readFiles(plan.baseCommit),
      this.models.readFiles(commit),
      workspace.changedEntries(plan.baseCommit, commit),
      loadProposalOperations(this.db, attempt.proposalNumber),
      loadEvents(this.db, attempt.proposalNumber),
    ]);
    const relevantOperations = historical
      ? operations.filter((operation) => operation.commit === commit)
      : operations;
    const relevantEvents = historical
      ? events.filter((event) => event.row.type === "created" && event.row.data.commit === commit)
      : events;
    const expected = new Map(baseFiles);
    // GitWorkspace writes LF but retains a BOM; its canonical text reads drop exactly one BOM.
    // Keep consent/intent hashes untouched. Canonical equality alone cannot prove literal bytes.
    const repositoryText = new Map<string, string>();
    for (const file of plan.changes.upsert) {
      const content = file.content.replaceAll("\r\n", "\n");
      repositoryText.set(file.path, content);
      expected.set(file.path, content.replace(/^\uFEFF/, ""));
    }
    for (const path of plan.changes.delete) expected.delete(path);
    const expectedPaths = [
      ...plan.changes.upsert.map((file) => file.path),
      ...plan.changes.delete,
    ].sort();
    if (
      draftIntentHash([...expected].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) !==
        draftIntentHash([...actualFiles].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) ||
      draftIntentHash(entries.map((entry) => entry.path).sort()) !==
        draftIntentHash(expectedPaths) ||
      entries.some((entry) => !matchesInterviewBlob(repositoryText.get(entry.path), entry)) ||
      (metadata &&
        (relevantOperations.length !== 1 ||
          draftIntentHash(relevantOperations[0]) !==
            draftIntentHash(expectedBatch(intent, commit)) ||
          relevantEvents.length !== 1 ||
          !isCreatedEvent(relevantEvents[0]?.row, owned.owner, commit))) ||
      attempt.contentHash !== plan.contentHash ||
      plan.contentHash !== draftIntentHash({ baseCommit: plan.baseCommit, changes: plan.changes })
    )
      throw fail();
    return {
      attemptId,
      proposalNumber: attempt.proposalNumber,
      commit,
      tree: actual.tree,
      contentHash: plan.contentHash,
    };
  }

  /** Finish only an existing exact content commit. An empty owned partial is CAS-cleaned;
   * this port never generates a new content commit and never supplies a synthetic principal. */
  async recoverInterviewSubmission(input: {
    readonly attemptId: string;
    readonly execution: InterviewSubmissionExecution;
    readonly planned: PlannedInterviewDraft;
    readonly check: () => Promise<unknown>;
  }): Promise<InterviewSubmissionReceipt | null> {
    await input.check();
    const [owned] = await this.db
      .select({ attempt: interviewSubmissionAttempts, owner: interviews.userId })
      .from(interviewSubmissionAttempts)
      .innerJoin(interviews, eq(interviews.id, interviewSubmissionAttempts.interviewId))
      .where(eq(interviewSubmissionAttempts.id, input.attemptId));
    const attempt = owned?.attempt,
      intent = attempt?.intent;
    const refuse = () =>
      new ApiProblem("conflict", "Interview recovery evidence is ambiguous", {
        reason: "submission_requires_recovery",
      });
    if (!owned || !attempt || attempt.state !== "pending" || !intent) throw refuse();
    requireInterviewSnapshot(intent.confirmation);
    const plan = intent.plan;
    if (!replayBound(attempt, intent, input.planned)) throw refuse();
    if (attempt.proposalNumber === null) return null;
    const number = attempt.proposalNumber;
    const record = await loadProposal(this.db, number);
    const workspace = await this.workspace(),
      ref = `proposal/${number}`;
    const head = await workspace.resolve(ref);
    if (
      record &&
      (record.row.ref !== ref ||
        record.row.createdBy !== owned.owner ||
        record.row.origin !== "interview" ||
        record.row.originRef !== attempt.interviewId ||
        record.row.targetRef !== "main" ||
        record.row.baseCommit !== plan.baseCommit ||
        record.row.status !== "open" ||
        record.row.title !== intent.title ||
        record.row.description !== intent.description)
    )
      throw refuse();
    if (head === null || head === plan.baseCommit) {
      if (record && record.row.headCommit !== plan.baseCommit) {
        // The row names an existing content candidate after a missing-ref restore. Verify before restoring.
        await this.verifyInterviewContent(attempt.id, record.row.headCommit, false, true);
        await input.check();
        const restored = await workspace.createBranch(ref, record.row.headCommit);
        if (restored.status === "conflict") throw refuse();
      } else {
        const operations = await loadProposalOperations(this.db, number),
          events = await loadEvents(this.db, number);
        if (operations.length || events.length) throw refuse();
        await input.check();
        if (head !== null) {
          const removed = await workspace.deleteBranch(ref, plan.baseCommit);
          if (removed.status === "conflict") throw refuse();
        }
        // The caller aborts under its canonical execution lock after this CAS. No content is removed.
        return null;
      }
    }
    const candidate = await workspace.resolve(ref);
    if (!record || candidate === null || candidate === plan.baseCommit) throw refuse();
    const receipt = await this.verifyInterviewContent(attempt.id, candidate, false);
    await input.check();
    await this.finishInterviewSubmissionMetadata({
      attemptId: attempt.id,
      execution: input.execution,
      number,
      commit: candidate,
      owner: owned.owner,
    });
    return this.verifyInterviewSubmission(attempt.id, receipt.commit, input.execution);
  }

  /** Legacy completed attempts can acquire the typed carrier only by replaying their accepted
   * immutable intent and proving the initial commit/operation batch, even after proposal closure. */
  async backfillInterviewSubmissionEvidence(input: {
    readonly attemptId: string;
    readonly planned: PlannedInterviewDraft;
    readonly check: () => Promise<unknown>;
  }): Promise<boolean> {
    await input.check();
    const [attempt] = await this.db
      .select()
      .from(interviewSubmissionAttempts)
      .where(eq(interviewSubmissionAttempts.id, input.attemptId));
    if (
      attempt?.state !== "completed" ||
      attempt.intent === null ||
      attempt.proposalNumber === null ||
      attempt.proposalCommit === null
    )
      return false;
    const number = attempt.proposalNumber,
      commit = attempt.proposalCommit;
    requireInterviewSnapshot(attempt.intent.confirmation);
    if (!replayBound(attempt, attempt.intent, input.planned))
      throw new ApiProblem("conflict", "Historical interview evidence is not verified", {
        reason: "evidence_unavailable",
      });
    await this.verifyInterviewContent(attempt.id, attempt.proposalCommit, true, false, true);
    const evidence = proposalEvidenceOf(attempt, attempt.intent);
    await input.check();
    return this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(eq(interviewSubmissionAttempts.id, attempt.id))
        .for("update");
      if (
        current?.state !== "completed" ||
        current.intent === null ||
        current.proposalCommit !== attempt.proposalCommit ||
        current.proposalNumber !== attempt.proposalNumber ||
        draftIntentHash(current.intent) !== draftIntentHash(attempt.intent)
      )
        return false;
      await tx
        .insert(interviewProposalEvidence)
        .values({
          attemptId: attempt.id,
          proposalNumber: number,
          commit,
          evidence,
          createdAt: this.now(),
        })
        .onConflictDoNothing();
      return true;
    });
  }

  /** SQL-only completion fence shared by original and recovered producers. The attempt lock
   * prevents a former execution from publishing late metadata after another claimant finishes. */
  private async finishInterviewSubmissionMetadata(input: {
    readonly attemptId: string;
    readonly execution: InterviewSubmissionExecution;
    readonly number: number;
    readonly commit: string;
    readonly owner: string;
  }): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [current] = await tx
        .select()
        .from(interviewSubmissionAttempts)
        .where(eq(interviewSubmissionAttempts.id, input.attemptId))
        .for("update");
      const now = this.now();
      if (
        current?.state !== "pending" ||
        current.intent === null ||
        current.proposalNumber !== input.number ||
        !ownsExecution(current, input.execution, now)
      )
        throw new ApiProblem("conflict", "Interview execution no longer owns metadata", {
          reason: "submission_execution_lost",
        });
      const operations = await loadProposalOperations(tx, input.number),
        events = await loadEvents(tx, input.number);
      const expected = expectedBatch(current.intent, input.commit);
      if (
        operations.length > 1 ||
        (operations.length === 1 && draftIntentHash(operations[0]) !== draftIntentHash(expected)) ||
        events.length > 1 ||
        (events.length === 1 && !isCreatedEvent(events[0]?.row, input.owner, input.commit))
      )
        throw new ApiProblem("conflict", "Interview metadata is ambiguous", {
          reason: "submission_requires_recovery",
        });
      if (leaseExpired(current, this.now()))
        throw new ApiProblem("conflict", "Interview metadata lease expired", {
          reason: "submission_execution_lost",
        });
      if (operations.length === 0)
        await insertProposalOperations(tx, input.number, input.commit, expected);
      await updateProposal(tx, input.number, { headCommit: input.commit, updatedAt: now });
      if (events.length === 0)
        await insertEvent(tx, {
          number: input.number,
          type: "created",
          actor: input.owner,
          data: { commit: input.commit },
          at: now,
        });
    });
  }
}
