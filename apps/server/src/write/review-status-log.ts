import type { Origin } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type EditOperation,
  type InterviewOperation,
  type ProcessKey,
  processReviewStatus,
} from "@c4visual/model";
import type { Transport } from "../auth/permissions.ts";
import type { Role } from "../auth/roles.ts";
import { type AuditActor, type RecordAudit, recordAuditSafely } from "./audit.ts";

// The log of a process's review status (#402, ADR-0046): one `process-review-status` event per
// change made through an operation, on the status route, an Expert's form commit and the merge
// of a proposal that stored the operation.

export interface ErrorLog {
  error(object: object, message: string): void;
}

/** One change of a process's review status: `null` „ohne Status“. */
export interface ReviewStatusChange {
  readonly process: ProcessKey;
  readonly old: string | null;
  readonly new: string | null;
}

/** The status of `process` on `model`, `null` without one or when the process is not there. */
export function statusOn(model: CompanyModel, process: ProcessKey): string | null {
  const element = model.elements[process];
  return element?.kind === "process" ? (processReviewStatus(model, element) ?? null) : null;
}

/**
 * The status changes of `processes` (each once, sorted) between `before` and `after`; a process
 * whose status stays is left out.
 */
export function reviewStatusChanges(
  before: CompanyModel,
  after: CompanyModel,
  processes: Iterable<ProcessKey>,
): ReviewStatusChange[] {
  return [...new Set(processes)]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((process) => ({
      process,
      old: statusOn(before, process),
      new: statusOn(after, process),
    }))
    .filter((change) => change.old !== change.new);
}

/** The processes the `setProcessReviewStatus` operations of a batch name. */
export function reviewStatusProcesses(
  operations: readonly (EditOperation | InterviewOperation)[],
): ProcessKey[] {
  return operations.flatMap((operation) =>
    operation.op === "setProcessReviewStatus" ? [operation.process] : [],
  );
}

/** The channel of a merged proposal's status change: its origin's transport. */
export function channelOfOrigin(origin: Origin): Transport {
  if (origin === "interview") return "interview";
  if (origin === "mcp") return "mcp";
  if (origin === "git") return "git";
  return "rest";
}

/**
 * Records one `process-review-status` event per change (never rejects: a failed record is
 * logged, the commit stands, as `recordAuditSafely`).
 */
export async function recordReviewStatusChanges(
  recordAudit: RecordAudit | undefined,
  log: ErrorLog | undefined,
  input: {
    readonly actor: AuditActor;
    readonly role: Role | null;
    readonly ref: string;
    readonly commit: string;
    readonly changes: readonly ReviewStatusChange[];
  },
): Promise<void> {
  if (recordAudit === undefined) return;
  for (const change of input.changes) {
    await recordAuditSafely(
      recordAudit,
      {
        type: "process-review-status",
        actor: input.actor,
        role: input.role,
        process: change.process,
        old: change.old,
        new: change.new,
        ref: input.ref,
        commit: input.commit,
      },
      log ?? { error: () => {} },
      { ref: input.ref, commit: input.commit },
    );
  }
}

/** Where status changes are logged: the audit port and the request's log for its failures. */
export interface ReviewStatusLog {
  readonly recordAudit?: RecordAudit | undefined;
  readonly log?: ErrorLog | undefined;
}
