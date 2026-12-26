import {
  AcquireInterviewWriterRequest,
  ConfirmInterviewRequest,
  type FileChangesLimits,
  type InterviewConfirmation,
  type InterviewSubmission,
  type InterviewWriterResponse,
  PrepareInterviewConfirmationRequest,
  ReopenInterviewRequest,
  SubmitInterviewRequest,
} from "@c4visual/api-contract";
import { type DocumentList, elementKey, type FileSet, type OrgKey } from "@c4visual/model";
import type { z } from "zod";
import { authorOf } from "../auth/author.ts";
import { authorizeChange, type Principal } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { ApiProblem } from "../errors.ts";
import type { CompilePool } from "../model/compile-pool.ts";
import type { ModelService } from "../model/model-service.ts";
import { KeyedLock } from "../proposals/keyed-lock.ts";
import type { ProposalService } from "../proposals/proposal-service.ts";
import { maintainedByOfPlan } from "../write/maintained-by.ts";
import {
  confirmationView,
  freezeInterviewIntent,
  interviewResultHash,
  requireInterviewSnapshot,
} from "./interview-confirmation.ts";
import {
  draftIntentHash,
  InterviewDraftPlanner,
  OUTSIDE_INTERVIEW,
  outsideInterview,
  type PlannedInterviewDraft,
} from "./interview-draft-plan.ts";
import type { InterviewDraftActor } from "./interview-drafts.ts";
import { interviewProposalTitle } from "./interview-proposal-title.ts";
import type {
  InterviewSessionStore,
  ReviewSnapshot,
  SessionSnapshot,
  SessionWriter,
} from "./session-store.ts";
import type { InterviewSessionOpenPoint } from "./session-types.ts";

// Scheduler coordination only; durable cross-process uniqueness remains in the SQL claim.
const submitLocks = new WeakMap<CompilePool, KeyedLock>();
const conflict = (reason: string) =>
  new ApiProblem("conflict", "Interview review changed", { reason });
function parse<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiProblem("bad_request", "Invalid interview review request");
  return parsed.data;
}
function rowOf(snapshot: SessionSnapshot) {
  if (snapshot.session === null) throw conflict("session_unavailable");
  return snapshot.session;
}
function issueOf(error: unknown): InterviewSessionOpenPoint | undefined {
  if (outsideInterview(error)) {
    // An operation the interview may not plan: a planner issue of that operation, never a lost
    // permission (which stays a plain `forbidden` and ends the review).
    const index = Reflect.get(error.details as object, "index");
    return {
      kind: "planner",
      reason: OUTSIDE_INTERVIEW,
      ...(typeof index === "number" && Number.isSafeInteger(index) && index >= 0
        ? { operationIndex: index }
        : {}),
    };
  }
  if (
    !(error instanceof ApiProblem) ||
    !["invalid_edit", "compile_errors", "conflict", "ref_not_found"].includes(error.code)
  )
    return undefined;
  const details = typeof error.details === "object" && error.details !== null ? error.details : {};
  const reason = Reflect.get(details, "reason");
  const index = Reflect.get(details, "index");
  if (
    error.code === "conflict" &&
    [
      "revision_changed",
      "writer_lost",
      "not_active",
      "turn_running",
      "replan_running",
      "confirmation_changed",
      "interrupted",
    ].includes(String(reason))
  )
    return undefined;
  return {
    kind:
      error.code === "invalid_edit"
        ? "planner"
        : error.code === "compile_errors"
          ? "compiler"
          : "replan",
    reason: typeof reason === "string" ? reason : error.code,
    ...(typeof index === "number" && Number.isSafeInteger(index) && index >= 0
      ? { operationIndex: index }
      : {}),
  };
}
export interface InterviewSubmissionServiceOptions {
  readonly db: Database;
  readonly proposals: Pick<ProposalService, "createInterview" | "verifyInterviewSubmission">;
  readonly log?: { error(details: object, message: string): void };
  readonly models: Pick<ModelService, "readDocuments" | "readFiles" | "resolve">;
  readonly sessions: InterviewSessionStore;
  readonly recovery?: { recover(attemptId: string): Promise<boolean> };
  readonly pool: CompilePool;
  readonly limits: FileChangesLimits;
}
/** Deterministic human review. Provider/budget services are intentionally absent from this port. */
export class InterviewSubmissionService {
  readonly options: InterviewSubmissionServiceOptions;
  readonly planner: InterviewDraftPlanner;
  private readonly submissions: KeyedLock;
  constructor(options: InterviewSubmissionServiceOptions) {
    this.options = options;
    this.planner = new InterviewDraftPlanner(options.pool, options.limits);
    this.submissions = submitLocks.get(options.pool) ?? new KeyedLock();
    submitLocks.set(options.pool, this.submissions);
  }
  private async principal(actor: InterviewDraftActor, department: OrgKey): Promise<Principal> {
    if (!/^[0-9a-f]{64}$/.test(actor.loginSessionHash))
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    const principal = await actor.principal();
    if (principal === null || principal.userId !== actor.userId || principal.tokenId !== null)
      throw new ApiProblem("forbidden", "Live interview login is unavailable");
    const verdict = authorizeChange(principal, {
      action: "propose",
      target: "main",
      paths: [`departments/${department.slice(4)}/interview.c4v`],
      transport: "interview",
    });
    if (!verdict.allowed)
      throw new ApiProblem("forbidden", "Live interview authority is unavailable", {
        reason: verdict.reason,
      });
    return principal;
  }
  private files(commit: string | null): Promise<FileSet> {
    return commit === null ? Promise.resolve(new Map()) : this.options.models.readFiles(commit);
  }
  private documents(commit: string | null): Promise<DocumentList> {
    return commit === null ? Promise.resolve([]) : this.options.models.readDocuments(commit);
  }
  private async current(
    actor: InterviewDraftActor,
    id: string,
    writer: SessionWriter,
    revision: number,
  ): Promise<ReviewSnapshot> {
    const snapshot = await this.options.sessions.readForReview(
      id,
      actor.userId,
      writer,
      actor.loginSessionHash,
    );
    if (rowOf(snapshot).revision !== revision) throw conflict("revision_changed");
    await this.principal(actor, elementKey("org", snapshot.interview.department));
    return snapshot;
  }
  private async plan(
    actor: InterviewDraftActor,
    snapshot: ReviewSnapshot,
    writer: SessionWriter,
    baseCommit: string,
    signal?: AbortSignal,
  ): Promise<PlannedInterviewDraft> {
    const row = rowOf(snapshot);
    const department = elementKey("org", snapshot.interview.department);
    // A fence probe around every worker wait: it compares the intent's digest that
    // PostgreSQL computes, so it never loads the content. `prepareConfirmation` and
    // `claimSubmission` compare revision, base commits and intent again under their locks.
    const check = async () => {
      const latest = await this.options.sessions.probeReview(
        snapshot.interview.id,
        actor.userId,
        writer,
        actor.loginSessionHash,
      );
      if (
        latest.session.revision !== row.revision ||
        latest.session.originalBaseCommit !== row.originalBaseCommit ||
        latest.session.acceptedBaseCommit !== row.acceptedBaseCommit ||
        latest.intentDigest !== snapshot.intentDigest
      )
        throw conflict("revision_changed");
      return this.principal(actor, department);
    };
    const [original, base, baseDocuments] = await Promise.all([
      this.files(row.originalBaseCommit),
      this.files(baseCommit),
      this.documents(baseCommit),
    ]);
    return this.planner.plan({
      sessionId: snapshot.interview.id,
      department,
      original,
      base,
      baseDocuments,
      baseCommit,
      content: row.content,
      singleTask: true,
      check,
      ...(signal === undefined ? {} : { signal }),
    });
  }
  /** A retry can help an expired execution claim, but even minimal disclosure ends at the exact live-login SQL read. */
  async status(actor: InterviewDraftActor, id: string): Promise<InterviewSubmission> {
    const prior = await this.options.sessions.submission(id, actor.userId, actor.loginSessionHash);
    if (prior === null) throw new ApiProblem("not_found", "No interview submission");
    if (prior.state === "pending") await this.options.recovery?.recover(prior.id);
    const current = await this.options.sessions.submission(
      id,
      actor.userId,
      actor.loginSessionHash,
    );
    if (current === null)
      return {
        state: "refused",
        openPoints: [{ kind: "replan", reason: "submission_requires_fresh_review" }],
      };
    if (current.state === "quarantined")
      return {
        state: "unresolved",
        attemptId: current.id,
        reason: "recovery_evidence_unavailable",
      };
    if (
      current.state === "completed" &&
      current.proposalNumber !== null &&
      current.proposalCommit !== null
    )
      return {
        state: "submitted",
        attemptId: current.id,
        proposalNumber: current.proposalNumber,
        commit: current.proposalCommit,
      };
    return { state: "submitting", attemptId: current.id };
  }
  async acquireWriter(
    actor: InterviewDraftActor,
    id: string,
    request: unknown,
  ): Promise<z.infer<typeof InterviewWriterResponse>> {
    const input = parse(AcquireInterviewWriterRequest, request);
    const snapshot = await this.options.sessions.read(id, actor.userId);
    await this.principal(actor, elementKey("org", snapshot.interview.department));
    const acquired = await this.options.sessions.acquireReview(
      id,
      actor.userId,
      input,
      actor.loginSessionHash,
    );
    return {
      writable: acquired.writable,
      writer: acquired.writer,
      leaseExpiresAt: acquired.leaseExpiresAt.toISOString(),
    };
  }
  async prepare(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly request: unknown;
    readonly signal?: AbortSignal;
  }): Promise<InterviewConfirmation> {
    const request = parse(PrepareInterviewConfirmationRequest, input.request);
    const snapshot = await this.current(input.actor, input.id, request.writer, request.revision);
    const row = rowOf(snapshot);
    // Resolve exactly once; every file read and the worker replay uses this immutable SHA.
    const baseCommit = await this.options.models.resolve("main");
    try {
      if (baseCommit === null)
        throw new ApiProblem("ref_not_found", "The interview target is unavailable");
      if (row.content.operations.length === 0)
        throw new ApiProblem("invalid_changes", "The draft changes nothing", {
          reason: "no-changes",
        });
      const planned = await this.plan(
        input.actor,
        snapshot,
        request.writer,
        baseCommit,
        input.signal,
      );
      if (planned.applied.files.size === 0 && planned.applied.deleted.length === 0)
        throw new ApiProblem("invalid_changes", "The draft changes nothing", {
          reason: "no-changes",
        });
      if (input.signal?.aborted) throw conflict("interrupted");
      const prepared = await this.options.sessions.prepareConfirmation(
        input.id,
        input.actor.userId,
        request.writer,
        {
          revision: row.revision,
          originalBaseCommit: row.originalBaseCommit,
          intentHash: draftIntentHash(freezeInterviewIntent(row.content)),
          baseCommit,
          content: planned.content,
        },
        input.actor.loginSessionHash,
      );
      return confirmationView(prepared);
    } catch (error) {
      const issue = issueOf(error);
      if (issue === undefined || input.signal?.aborted) throw error;
      const issues = [
        ...new Map(
          [...row.replanIssues, issue].map((point) => [draftIntentHash(point), point]),
        ).values(),
      ];
      await this.options.sessions.refuseConfirmation(
        input.id,
        input.actor.userId,
        request.writer,
        row.revision,
        baseCommit,
        issues,
        input.actor.loginSessionHash,
      );
      throw new ApiProblem("conflict", "Interview replay needs correction", {
        reason: "review_refused",
        openPoints: issues,
      });
    }
  }
  /** A concurrent caller whose worker fence loses to the durable claim receives that same
   * attempt, never an instruction to duplicate the cross-store write. */
  async submit(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly request: unknown;
    readonly signal?: AbortSignal;
  }): Promise<InterviewSubmission> {
    parse(SubmitInterviewRequest, input.request);
    return this.submissions.run(input.id, () => this.submitCoordinated(input));
  }
  private async submitCoordinated(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly request: unknown;
    readonly signal?: AbortSignal;
  }): Promise<InterviewSubmission> {
    try {
      return await this.submitOnce(input);
    } catch (error) {
      if (!(error instanceof ApiProblem) || error.code !== "conflict") throw error;
      const attempt = await this.options.sessions.submission(
        input.id,
        input.actor.userId,
        input.actor.loginSessionHash,
      );
      if (attempt === null) throw error;
      if (attempt.state === "quarantined")
        return {
          state: "unresolved",
          attemptId: attempt.id,
          reason: "recovery_evidence_unavailable",
        };
      if (
        attempt.state === "completed" &&
        attempt.proposalNumber !== null &&
        attempt.proposalCommit !== null
      )
        return {
          state: "submitted",
          attemptId: attempt.id,
          proposalNumber: attempt.proposalNumber,
          commit: attempt.proposalCommit,
        };
      return { state: "submitting", attemptId: attempt.id };
    }
  }

  /** Deterministic submit: one pinned-main replay, one durable claim and one proposal commit. */
  private async submitOnce(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly request: unknown;
    readonly signal?: AbortSignal;
  }): Promise<InterviewSubmission> {
    const request = parse(SubmitInterviewRequest, input.request);
    const receipt = (
      attempt: Awaited<ReturnType<InterviewSessionStore["submission"]>>,
    ): InterviewSubmission | null => {
      if (attempt === null) return null;
      if (attempt.state === "quarantined")
        return {
          state: "unresolved",
          attemptId: attempt.id,
          reason: "recovery_evidence_unavailable",
        };
      if (
        attempt.state === "completed" &&
        attempt.proposalNumber !== null &&
        attempt.proposalCommit !== null
      )
        return {
          state: "submitted",
          attemptId: attempt.id,
          proposalNumber: attempt.proposalNumber,
          commit: attempt.proposalCommit,
        };
      return { state: "submitting", attemptId: attempt.id };
    };
    const prior = receipt(
      await this.options.sessions.submission(
        input.id,
        input.actor.userId,
        input.actor.loginSessionHash,
      ),
    );
    if (prior !== null)
      return this.options.recovery === undefined ? prior : this.status(input.actor, input.id);
    const snapshot = await this.current(input.actor, input.id, request.writer, request.revision),
      row = rowOf(snapshot),
      confirmation = row.confirmation;
    if (
      snapshot.interview.status !== "confirmed" ||
      confirmation === null ||
      confirmation.confirmedAt === null ||
      confirmation.id !== request.confirmationId ||
      confirmation.confirmationHash !== request.confirmationHash ||
      confirmation.revision !== request.revision ||
      row.needsReconfirmation
    )
      throw conflict("confirmation_changed");
    requireInterviewSnapshot(confirmation);
    const baseCommit = await this.options.models.resolve("main");
    let planned: PlannedInterviewDraft;
    try {
      if (baseCommit === null)
        throw new ApiProblem("ref_not_found", "The interview target is unavailable");
      planned = await this.plan(input.actor, snapshot, request.writer, baseCommit, input.signal);
    } catch (error) {
      const issue = issueOf(error);
      if (issue === undefined || input.signal?.aborted) throw error;
      const issues = [
        ...new Map(
          [...row.replanIssues, issue].map((point) => [draftIntentHash(point), point]),
        ).values(),
      ];
      await this.options.sessions.refuseConfirmation(
        input.id,
        input.actor.userId,
        request.writer,
        row.revision,
        baseCommit,
        issues,
        input.actor.loginSessionHash,
      );
      return { state: "refused", openPoints: issues };
    }
    if (baseCommit === null) throw conflict("revision_changed");
    const intent = freezeInterviewIntent(planned.content);
    if (interviewResultHash(intent) !== confirmation.resultHash) {
      const prepared = await this.options.sessions.prepareConfirmation(
        input.id,
        input.actor.userId,
        request.writer,
        {
          revision: row.revision,
          originalBaseCommit: row.originalBaseCommit,
          intentHash: draftIntentHash(freezeInterviewIntent(row.content)),
          baseCommit,
          content: planned.content,
        },
        input.actor.loginSessionHash,
      );
      return { state: "reconfirmation_required", confirmation: confirmationView(prepared) };
    }
    const changes = {
      upsert: [...planned.applied.files].map(([path, content]) => ({ path, content })),
      delete: [...planned.applied.deleted],
    };
    if (changes.upsert.length === 0 && changes.delete.length === 0)
      throw new ApiProblem("invalid_changes", "The draft changes nothing", {
        reason: "no-changes",
      });
    const human = await authorOf(this.options.db, input.actor.userId);
    // Metadata is bounded before the durable claim; the complete department remains in its description/scope.
    const department = elementKey("org", snapshot.interview.department);
    const departmentName =
      planned.compiled.model.elements[department]?.name ?? snapshot.interview.department;
    // Validate bounded, one-line metadata before the durable claim can mark submitting.
    const title = interviewProposalTitle(departmentName, snapshot.interview.department);
    if (input.signal?.aborted) throw conflict("interrupted");
    await this.principal(input.actor, elementKey("org", snapshot.interview.department));
    const claimed = await this.options.sessions.claimSubmission(
      input.id,
      input.actor.userId,
      request.writer,
      {
        revision: row.revision,
        confirmationId: confirmation.id,
        confirmationHash: confirmation.confirmationHash,
        intent: {
          confirmation: { ...confirmation, confirmedAt: confirmation.confirmedAt },
          plan: {
            baseCommit,
            originalBaseCommit: row.originalBaseCommit,
            planHash: planned.applied.planHash,
            resultHash: interviewResultHash(intent),
            intent,
            changes,
            renamedKeys: planned.applied.renamedKeys,
            maintainedBy: maintainedByOfPlan(
              intent.operations,
              planned.applied,
              intent.generatedBpmn.map((file) => file.path),
              { model: planned.baseCompiled.model },
            ),
            contentHash: draftIntentHash({ baseCommit, changes }),
          },
          title,
          description: `Interview ${input.id}\nDepartment: ${snapshot.interview.department}`,
          message: title,
          author: {
            name: `C4visual AI on behalf of ${human.name}`,
            email: human.email,
            date: confirmation.confirmedAt,
          },
        },
      },
      input.actor.loginSessionHash,
    );
    if (!claimed.launch)
      return receipt(claimed.attempt) ?? { state: "submitting", attemptId: claimed.attempt.id };
    // The durable claim already holds the first execution lease: there is no window in
    // which recovery could take this live attempt for a crashed one and abort it.
    const { execution } = claimed;
    // From this point a disconnect is an unknown outcome, never permission to replay the write.
    try {
      const proposal = await this.options.proposals.createInterview({
        attemptId: claimed.attempt.id,
        actor: input.actor,
        planned,
        execution,
      });
      const verified = await this.options.proposals.verifyInterviewSubmission(
        claimed.attempt.id,
        proposal.head,
        execution,
      );
      await this.options.sessions.completeSubmission(input.id, input.actor.userId, verified);
    } catch {
      this.options.log?.error(
        { interviewId: input.id, attemptId: claimed.attempt.id },
        "Interview submission awaits durable recovery",
      );
    }
    // Completion/recovery is cookie-independent; disclosure of either outcome is not.
    // Keep this final authenticated read outside the recovery catch so 403 is never flattened
    // into a pending receipt after accepted content or a preserved partial write.
    const result = receipt(
      await this.options.sessions.submission(
        input.id,
        input.actor.userId,
        input.actor.loginSessionHash,
      ),
    );
    if (result === null) throw conflict("submission_changed");
    return result;
  }

  async confirm(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly request: unknown;
  }): Promise<InterviewConfirmation> {
    const request = parse(ConfirmInterviewRequest, input.request);
    await this.current(input.actor, input.id, request.writer, request.revision);
    return confirmationView(
      await this.options.sessions.confirm(
        input.id,
        input.actor.userId,
        request.writer,
        request,
        input.actor.loginSessionHash,
      ),
    );
  }
  async reopen(input: {
    readonly actor: InterviewDraftActor;
    readonly id: string;
    readonly request: unknown;
  }): Promise<void> {
    const request = parse(ReopenInterviewRequest, input.request);
    await this.current(input.actor, input.id, request.writer, request.revision);
    await this.options.sessions.reopen(
      input.id,
      input.actor.userId,
      request.writer,
      request.revision,
      input.actor.loginSessionHash,
    );
  }
}
