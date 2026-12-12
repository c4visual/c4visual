import { type Origin, REVIEW_STATUS_TEXT_MAX } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type EditOperation,
  type InterviewOperation,
  type ProcessKey,
  processReviewStatus,
  type RenamedKeys,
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

/**
 * The status of `process` on `model`, `null` without one or when the process is not there; a
 * text longer than `REVIEW_STATUS_TEXT_MAX` cut to it, as the answer, the „Statusverlauf“ and the
 * audit event carry it (#424).
 */
export function statusOn(model: CompanyModel, process: ProcessKey): string | null {
  const element = model.elements[process];
  if (element?.kind !== "process") return null;
  return statusText(processReviewStatus(model, element));
}

/** A status's text cut to `REVIEW_STATUS_TEXT_MAX`; `null` without one (#424). */
export function statusText(text: string | undefined): string | null {
  if (text === undefined) return null;
  // The schemas count UTF-16 units; never leave half a surrogate pair.
  const cut = text.slice(0, REVIEW_STATUS_TEXT_MAX);
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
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

/**
 * Every process's status change between two models, whatever wrote it (a merged proposal of any
 * channel: operations, an upload, the editor, MCP; #424): each process of `after`, read on
 * `before` under its key before `renamedKeys` (old key → new key), the change logged under its
 * key after. A process `after` lacks is no status change; one new with a status is (`old`
 * `null`). Sorted by key.
 */
export function modelReviewStatusChanges(
  before: CompanyModel,
  after: CompanyModel,
  renamedKeys: RenamedKeys = {},
): ReviewStatusChange[] {
  const earlier = new Map<string, string>();
  for (const [old, next] of Object.entries(renamedKeys)) earlier.set(next, old);
  const changes: ReviewStatusChange[] = [];
  for (const key of Object.keys(after.elements).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (after.elements[key as ProcessKey]?.kind !== "process") continue;
    const process = key as ProcessKey;
    const old = statusOn(before, (earlier.get(process) ?? process) as ProcessKey);
    const next = statusOn(after, process);
    if (old !== next) changes.push({ process, old, new: next });
  }
  return changes;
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
