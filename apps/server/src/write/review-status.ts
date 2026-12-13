import {
  checkFileChanges,
  refKind,
  type SetProcessReviewStatusResponse,
} from "@c4visual/api-contract";
import {
  type EditOperation,
  type ProcessKey,
  propertyScaleOf,
  type ReviewStatus,
} from "@c4visual/model";
import type { Signature } from "@c4visual/workspace";
import type { Principal, Transport } from "../auth/permissions.ts";
import { ApiProblem } from "../errors.ts";
import type { AuditActor } from "./audit.ts";
import {
  authorizePlan,
  EDIT_COMMIT_ATTEMPTS,
  type EditDependencies,
  type EditPlan,
  planEdits,
  summaryLines,
} from "./edits.ts";
import { requireGate } from "./gate.ts";
import { type ReviewStatusLog, recordReviewStatusChanges, statusOn } from "./review-status-log.ts";

// A process's review status (#402, ADR-0046): the one change a KeyUser of the process's
// department commits directly. The server plans exactly one `setProcessReviewStatus` itself and
// asks `authorizeChange` for a `commit` with the `reviewStatus` exception; the one write path
// otherwise: the gate, compare-and-swap with re-planning, the author, the origin trailer, the
// ref-update audit. Every status change through an operation is logged as `process-review-status`.

export interface SetReviewStatusInput {
  readonly principal: Principal;
  readonly transport: Transport;
  /** `main` or `scenario/<slug>`; a proposal ref is refused (`forbidden` `ref`). */
  readonly ref: string;
  readonly process: ProcessKey;
  readonly status: ReviewStatus | null;
  readonly author: Signature;
}

export interface ReviewStatusDependencies extends EditDependencies, ReviewStatusLog {}

/**
 * Sets or removes a process's review status and commits it directly (ADR-0046). Per attempt:
 * the head of `ref` (`ref_not_found`), the server's own plan of one `setProcessReviewStatus`
 * (`invalid_edit`: `archived_process`, `not_found`, `not_department_owned`), `authorizeChange`
 * `commit` onto the ref with the `reviewStatus` exception (`forbidden`: another department's
 * process for a KeyUser, `ref` for a proposal ref, `token-scope`), an own `propertyScale
 * review_status` (`invalid_edit` `own_review_scale`, #424), the change-set limits, the
 * "no new errors" gate (`compile_errors`), then one commit by `author` (origin `form`) with
 * compare-and-swap on the head; a lost compare-and-swap plans again on the new head, after
 * {@link EDIT_COMMIT_ATTEMPTS} it is `ref_changed`. The same status as before writes nothing
 * (`commit` `null`). A commit records one `process-review-status` event.
 */
export async function setReviewStatus(
  deps: ReviewStatusDependencies,
  input: SetReviewStatusInput,
): Promise<SetProcessReviewStatusResponse> {
  const { ref, principal, transport, process, status } = input;
  const operation: EditOperation = { op: "setProcessReviewStatus", process, status };
  // A write onto a proposal goes through the proposal; `authorizeChange` refuses it (`ref`).
  const target = refKind(ref) === "proposal" ? undefined : ref;
  let last: { expected: string; actual: string | null } | undefined;
  for (let attempt = 0; attempt < EDIT_COMMIT_ATTEMPTS; attempt++) {
    const head = await deps.models.resolve(ref);
    if (head === null) throw new ApiProblem("ref_not_found", `No branch ${ref}`);
    const plan: EditPlan = await planEdits(deps.models, head, [operation]);
    authorizePlan(principal, { action: "commit", target }, plan, transport, [], true);
    // An own scale of statuses: a built-in value would be outside it (C4V-VAL-003, #424).
    if (propertyScaleOf(plan.base.model, "review_status") !== undefined) {
      throw new ApiProblem(
        "invalid_edit",
        "The workspace declares its own review statuses (propertyScale review_status)",
        { index: 0, reason: "own_review_scale", params: { process } },
      );
    }
    const old = statusOn(plan.base.model, process);
    if (plan.paths.length === 0) return { ref, commit: null, parent: head, old, new: old };
    const problem = checkFileChanges(plan.changes, deps.limits);
    if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
    requireGate(plan.gate);
    const next = statusOn(plan.applied.result.model, process);
    const actor: AuditActor = { userId: principal.userId, tokenId: principal.tokenId, transport };
    const result = await deps.models.commitFiles(
      {
        ref,
        expectedParent: head,
        changes: plan.changes,
        author: input.author,
        message: [
          `Review status of ${process}: ${old ?? "none"} -> ${next ?? "none"}`,
          "",
          ...summaryLines(plan),
        ].join("\n"),
        compiled: plan.applied.result,
      },
      { origin: "form", actor },
    );
    if (result.status !== "committed") {
      last = { expected: head, actual: result.actual };
      continue;
    }
    await recordReviewStatusChanges(deps.recordAudit, deps.log, {
      actor,
      role: principal.role,
      ref,
      commit: result.commit,
      changes: [{ process, old, new: next }],
    });
    return { ref, commit: result.commit, parent: head, old, new: next };
  }
  throw new ApiProblem("ref_changed", `${ref} kept moving; set the status again`, last);
}
