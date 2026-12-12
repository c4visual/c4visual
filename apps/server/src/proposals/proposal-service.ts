import { createHash } from "node:crypto";
import {
  CommentBody,
  CommitId,
  type ConflictResolution,
  type CounterChangePreview,
  checkFileChanges,
  ElementKeySchema,
  FILE_CHANGES_LIMITS,
  type FileChanges,
  type FileChangesLimits,
  type ForbiddenDetails,
  InterviewProposalEvidence,
  type InvalidChangesReason,
  type MergeConflictDetails,
  type Origin,
  PROPOSAL_EDITABLE_FIELDS,
  PROPOSAL_REDACTABLE_FIELDS,
  PROPOSAL_REDACTED_TEXT,
  PROPOSALS_PAGE_MAX,
  type ProposalActivity,
  type ProposalArchiveConflictDetails,
  type ProposalComment,
  type ProposalCommentsResponse,
  type ProposalConflicts,
  ProposalDescription,
  type ProposalDetail,
  type ProposalDivergedDetails,
  type ProposalListItem,
  type ProposalOrigin,
  type ProposalRedactableField,
  type ProposalReview,
  type ProposalReviewState,
  type ProposalStatus,
  type ProposalSummary,
  type ProposalsQuery,
  type ProposalsResponse,
  ProposalTitle,
  type RefreshPreview,
  type RefusalReason,
  refKind,
  type ScenarioFollowState,
  type ScenarioProposalFollow,
  type ScenarioProposalResponse,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  diff,
  type ElementKey,
  type MovedPaths,
  type RenamedKeys,
  summarizeDiff,
} from "@c4visual/model";
import {
  type BranchInfo,
  type ChangedEntry,
  type ChangedPath,
  type GitWorkspace,
  type Signature,
  WorkspaceError,
} from "@c4visual/workspace";
import { and, eq, isNull, ne } from "drizzle-orm";
import { freezeInterviewIntent, requireInterviewSnapshot } from "../ai/interview-confirmation.ts";
import { draftIntentHash, type PlannedInterviewDraft } from "../ai/interview-draft-plan.ts";
import type { InterviewDraftActor } from "../ai/interview-drafts.ts";
import { requireInterviewSubmissionWrite } from "../ai/interview-submission-fence.ts";
import type {
  InterviewSubmissionExecution,
  InterviewSubmissionIntent,
  InterviewSubmissionReceipt,
} from "../ai/interview-submit-types.ts";
import {
  assertInterviewProposalNumbers,
  type InterviewProposalAccess,
  lockInterviewProposal,
  requireInterviewProposal,
  requireLiveProposalLogin,
} from "../ai/proposal-access.ts";
import { branchCreatedAt } from "../audit/store.ts";
import { matchesGitIdentity } from "../auth/author.ts";
import {
  ACTION_SCOPE,
  authorizeChange,
  type ChangeRequest,
  type MaintainedByChange,
  type Principal,
  TOKEN_SCOPES,
  type Transport,
} from "../auth/permissions.ts";
import { refusalMessage } from "../auth/refusal-messages.ts";
import { hasRole } from "../auth/roles.ts";
import { hashToken } from "../auth/sessions.ts";
import type { Database } from "../db/client.ts";
import {
  interviewProposalEvidence,
  interviewSubmissionAttempts,
  interviews,
  proposalPushIntents,
} from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type AppCommit, databaseAppCommits } from "../model/app-commits.ts";
import { LruCache } from "../model/lru.ts";
import { fullRefName, type ModelService, type OverlayCompile } from "../model/model-service.ts";
import {
  type AuditActor,
  noAudit,
  type RecordAudit,
  type RefUpdateEvent,
  recordAuditSafely,
} from "../write/audit.ts";
import { caseTwinOf, caseTwinProblem } from "../write/case-twins.ts";
import { requireGate, writeGate } from "../write/gate.ts";
import {
  chosenFieldDepartment,
  combineMaintainedBy,
  fieldOperation,
  fieldOperationLists,
  isReplayedOperation,
  maintainedDepartments,
  replayMaintainedBy,
} from "../write/maintained-by.ts";
import { type CompiledModel, requireGenuineRenames } from "../write/renamed-keys.ts";
import {
  channelOfOrigin,
  modelReviewStatusChanges,
  recordReviewStatusChanges,
} from "../write/review-status-log.ts";
import {
  MOVED_PATH_TRAILER,
  PROPOSAL_TRAILER,
  RENAMED_KEY_TRAILER,
  withTrailers,
} from "../write/trailers.ts";
import {
  type CommentRecord,
  commentIdOf,
  commentOf,
  insertComment,
  loadComment,
  loadComments,
  reviewStateAfterDelete,
  storedCommentId,
  updateComment,
} from "./comments.ts";
import { ConflictCheck } from "./conflict-check.ts";
import { planCounterChange } from "./counter-change.ts";
import { KeyedLock, type KeyWait } from "./keyed-lock.ts";
import { type ProposalScope, proposalScope, scopeOf } from "./paths.ts";
import { pushedProposalTexts } from "./push-texts.ts";
import {
  type PlannedRefreshMerge,
  planRefreshMerge,
  type RefreshHeads,
  refreshConflicts,
  refreshPreviewOf,
} from "./refresh.ts";
import {
  type AppCommits,
  appCommitsOf,
  changesBetween,
  headMissing,
  mergeOf,
  proposalMoves,
  proposalRenamedKeys,
  type ReviewHeads,
  reviewProposal,
} from "./review.ts";
import {
  REVIEW_CACHE_MAX,
  ReviewCache,
  type ReviewCacheStats,
  reviewCacheKey,
} from "./review-cache.ts";
import {
  appCommitsAmong,
  closedProposalNumbers,
  countActivity,
  counterChangesOf,
  countProposalsByStatus,
  deleteEvent,
  deleteProposal,
  deleteWriteIntent,
  findProposalRequest,
  hasProposalChangeSummary,
  insertEvent,
  insertProposal,
  insertProposalOperations,
  insertWriteIntent,
  listProposalRecords,
  loadCommitEvents,
  loadEvents,
  loadLatestCloseIntent,
  loadListRowFacts,
  loadOperationCommits,
  loadProposal,
  loadProposalByRef,
  loadProposalOperationSummaries,
  loadProposalOperations,
  loadWriteIntents,
  markProposalRead,
  newestProposalFromScenario,
  nextProposalNumber,
  openProposalRefs,
  openProposalsFromScenario,
  openProposalsWithMergedIntent,
  openProposalsWithWriteIntent,
  type ProposalEventRecord,
  type ProposalRecord,
  type ProposalRow,
  proposalRestoreFacts,
  type StoredOperations,
  storeProposalChangeSummary,
  summaryOf,
  timelineOf,
  updateEventData,
  updateProposal,
  type WriteIntentRow,
} from "./store.ts";

// The one writer of proposal branches and their archive refs (ADR-0023 "One writer"). REST
// routes, uploads, the editor's "Als Vorschlag speichern", forms, review actions, MCP
// `propose_change`, git pushes and the interview all create and extend proposals here. Git
// goes through GitWorkspace, compiles and commits through ModelService.

/** Where the service logs: ids only, never titles, texts or comment bodies. */
export interface ProposalLog {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface ProposalServiceOptions {
  readonly db: Database;
  readonly now?: () => Date;
  readonly models: ModelService;
  /** The company repository (the app's lazy one). */
  readonly workspace: () => Promise<GitWorkspace>;
  /** Limits of a change set; default `FILE_CHANGES_LIMITS` (the app passes `C4V_UPLOAD_*`). */
  readonly limits?: FileChangesLimits;
  /** The audit port, for the ref updates the service writes itself (branch creations, closes). */
  readonly recordAudit?: RecordAudit;
  /**
   * Whether the audit log holds a `ref-update` of `ref` (short name) to `commit`: a
   * repair records the event of a merge or a create that a crash cut off only when this says no.
   * Default: always "recorded", so a service without a readable audit log repairs no audit event.
   */
  readonly refUpdateRecorded?: (ref: string, commit: string) => Promise<boolean>;
  readonly log?: ProposalLog;
}

/**
 * What the service reads of a change set's compile (`ModelService.compileOverlay`): the base it
 * was laid over, the per-file changes, the "no new errors" gate and the result it caches. A
 * caller that keeps a compile (a staged upload) keeps this much, not the whole tree.
 */
export type StagedCompile = Pick<OverlayCompile, "baseCommit" | "changes" | "gate" | "result">;

/** Who acts and over which transport (from the endpoint, never from a request). */
export interface Acting {
  /** A separately typed proposal-only capability; never passed to workspace authorizeChange. */
  readonly proposalAccess?: InterviewProposalAccess;
  readonly principal: Principal;
  readonly transport: Transport;
}

/**
 * What the conflicts of an open proposal's refresh depend on (`ProposalService.conflictHeads`):
 * its branch head and its target's head, both there. Cheap to compute (git refs).
 */
export interface ConflictHeads extends RefreshHeads {
  readonly number: number;
}

export interface ProposalRequest {
  readonly id: string;
  readonly hash: string;
}

export interface CreateProposalInput extends Acting {
  readonly request?: ProposalRequest | undefined;
  /** The commit author: the user (or, the AI on the user's behalf). */
  readonly author: Signature;
  /** `main` or `scenario/<slug>`. */
  readonly target: string;
  /** A commit on the target's history; the change set is laid over it. */
  readonly baseCommit: string;
  readonly title: string;
  readonly description?: string | undefined;
  /** Never `ref`: only audit events carry it. */
  readonly origin: ProposalOrigin;
  /** What the origin refers to, e.g. the interview id. */
  readonly originRef?: string | undefined;
  readonly changes: FileChanges;
  /** Default: the title. The trailers are appended. */
  readonly message?: string | undefined;
  readonly renamedKeys?: RenamedKeys | undefined;
  /**
   * The client's recorded moves (`CreateProposalRequest.movedPaths`): checked and merged by
   * `compileOverlay`. A `staged` compile is used as it is: its callers record no moves.
   */
  readonly movedPaths?: MovedPaths | undefined;
  /**
   * The compile of exactly `changes` (and `renamedKeys`) on `baseCommit` that the caller already
   * has, e.g. a staged upload's: used instead of compiling again when its `baseCommit` is the
   * base. Every check still runs on it.
   */
  readonly staged?: StagedCompile | undefined;
  /**
   * The edit operations `changes` were planned from (`proposeOperations`, ADR-0022): stored with
   * the proposal's first commit (`proposal_operations`).
   */
  readonly operations?: StoredOperations | undefined;
  /**
   * The ADR-0026 exception for `changes`: the catalog files the caller's own plan of `operations`
   * changes through `setMaintainedBy` alone (`maintainedByOfPlan`). Only `proposeOperations`
   * passes it; a change from files has none.
   */
  readonly maintainedBy?: readonly MaintainedByChange[] | undefined;
}

/** "Als Vorschlag für main" ({@link ProposalService.createFromScenario}). */
export interface CreateFromScenarioInput extends Acting {
  /** The scenario's slug: the proposal is made from `scenario/<slug>`. */
  readonly slug: string;
  readonly title: string;
  readonly description?: string | undefined;
  /**
   * The scenario head the Expert saw (`ProposeScenarioRequest.expectedHead`): a scenario
   * that moved since is 409 `ref_changed` and nothing is created.
   */
  readonly expectedHead: string;
}

/** "Vorschlag nachziehen" (`followScenarioProposal`). */
export interface FollowScenarioInput extends Acting {
  /** The scenario's slug: its open proposal follows `scenario/<slug>`. */
  readonly slug: string;
  /** The scenario head the Expert saw, where the proposal moves to (`ref_changed` when moved). */
  readonly expectedHead: string;
  /** The proposal head the Expert saw (`proposal_changed` when it moved). */
  readonly expectedProposalHead: string;
}

/** "Gegenänderung vorschlagen" ({@link ProposalService.createCounterChange}). */
export interface CreateCounterChangeInput extends Acting {
  /** The commit author: the Expert. */
  readonly author: Signature;
  /** The merged proposal whose merge the counter-change takes back. */
  readonly number: number;
  readonly title: string;
  readonly description?: string | undefined;
  /** The target head the dialog showed (`CounterChangePreview.targetHead`; `ref_changed`). */
  readonly expectedTargetHead: string;
}

export interface AppendToProposalInput extends Acting {
  readonly author: Signature;
  readonly number: number;
  /** The head the caller loaded (compare-and-swap: `proposal_changed`). */
  readonly expectedHead: string;
  readonly changes: FileChanges;
  readonly origin: Origin;
  readonly message?: string | undefined;
  readonly renamedKeys?: RenamedKeys | undefined;
  /** As on create: the client's recorded moves (`CommitToProposalRequest.movedPaths`). */
  readonly movedPaths?: MovedPaths | undefined;
  /**
   * As on create: the compile of exactly `changes` (and `renamedKeys`) on `expectedHead` that the
   * caller already has (`commitEdits` on a proposal ref: its plan's, `stagedOf`): used
   * instead of `compileOverlay` when its `baseCommit` is the head. Every check still runs on it.
   */
  readonly staged?: StagedCompile | undefined;
  /**
   * The edit operations `changes` were planned from (`commitEdits` on a proposal ref): stored with
   * the new commit (`proposal_operations`), so the ADR-0026 replay sees them.
   */
  readonly operations?: StoredOperations | undefined;
  /** As on create: the ADR-0026 exception for `changes`, from the caller's own plan. */
  readonly maintainedBy?: readonly MaintainedByChange[] | undefined;
}

export interface AuthorizeAppendInput extends Acting {
  readonly number: number;
  /** The workspace paths the caller is about to add. */
  readonly paths: readonly string[];
}

export interface WithdrawProposalInput extends Acting {
  readonly number: number;
}

export interface DeclineProposalInput extends Acting {
  readonly number: number;
  readonly reason: string;
}

export interface MergeProposalInput extends Acting {
  /** The merge commit's author: the merging Expert. */
  readonly author: Signature;
  readonly number: number;
  /** The proposal head the Expert reviewed (compare-and-swap: `proposal_changed`). */
  readonly expectedHead: string;
  /** The target head the Expert reviewed (compare-and-swap: `ref_changed`). */
  readonly expectedTargetHead: string;
  /** Default: the title and a line naming the proposal. The trailers are appended. */
  readonly message?: string | undefined;
}

/** A merged proposal and its merge commit (the target's new head). */
export interface MergedProposal {
  readonly proposal: ProposalSummary;
  readonly commit: string;
}

export interface RefreshProposalInput extends Acting {
  /** The merge commit's author: the caller. */
  readonly author: Signature;
  readonly number: number;
  /** The proposal head the caller saw (compare-and-swap: `proposal_changed`). */
  readonly expectedHead: string;
  /** The target head the caller saw (compare-and-swap: `ref_changed`). */
  readonly expectedTargetHead: string;
  /** One per conflicted path (Experts and admins with the `commit` scope); none for a clean merge. */
  readonly resolutions?: readonly ConflictResolution[] | undefined;
}

/** What a refresh preview checks: the refresh's input without its author. */
export type PreviewRefreshInput = Omit<RefreshProposalInput, "author">;

/** A refresh up to its write: heads, merge, checked resolutions, both compiles and the gate. */
interface PlannedRefresh extends PlannedRefreshMerge {
  /** The caller created the proposal. */
  readonly isCreator: boolean;
}

/** A refreshed proposal and its merge commit (the proposal's new head). */
export interface RefreshedProposal {
  readonly proposal: ProposalSummary;
  readonly commit: string;
}

export interface CreateCommentInput extends Acting {
  readonly number: number;
  /** Plain text, 1-4000 characters, kept as written. */
  readonly body: string;
  /** An element the proposal changes (`element_not_found` otherwise). */
  readonly elementKey?: string | undefined;
  /** A 'Rückfrage': Experts and admins only, never the proposal's creator. */
  readonly requestsChanges?: boolean | undefined;
}

export interface EditCommentInput extends Acting {
  readonly number: number;
  /** The API's comment id. */
  readonly comment: string;
  readonly body: string;
}

export interface DeleteCommentInput extends Acting {
  readonly number: number;
  readonly comment: string;
}

export interface EditProposalInput extends Acting {
  readonly number: number;
  /** The new title; left out, the title stays (`EditProposalRequest`). */
  readonly title?: string | undefined;
  /** The new description, `""` to empty it; left out, the description stays. */
  readonly description?: string | undefined;
}

export interface RedactProposalInput extends Acting {
  readonly number: number;
  /** The texts to redact, each at most once (`RedactProposalRequest`). */
  readonly fields: readonly ProposalRedactableField[];
}

/** How a push moves a proposal branch (ADR-0023, ADR-0024). */
export type ProposalPushKind =
  /** A branch without a proposal: the push registers one with a number. */
  | "create"
  /** A fast-forward of the old head: commits added. */
  | "commit"
  /** A force push: the review starts again. */
  | "restart";

/** The stored proposal of a pushed branch, as the push rules see it. */
export interface PushedProposal {
  readonly number: number;
  readonly status: ProposalStatus;
  /** `main` or `scenario/<slug>`, fixed at creation. */
  readonly target: string;
  /** The creator's user id. */
  readonly createdBy: string;
  /** Where it was created: an `interview` proposal takes commits from reviewers only. */
  readonly origin: Origin;
}

/** An accepted push to a proposal branch, judged in `pre-receive` (git/push-policy.ts). */
export interface ProposalPushPlan {
  /** `proposal/<slug>` or `proposal/<n>`. */
  readonly branch: string;
  /** The head before the push; `null` if the branch is new. */
  readonly old: string | null;
  /** The pushed head. */
  readonly head: string;
  readonly kind: ProposalPushKind;
  /** The proposal; `null` for a `create`. */
  readonly number: number | null;
  readonly target: string;
  /** The merge base of the target head and the pushed head: the proposal's new base. */
  readonly base: string;
  /** What the proposal changes: `changedPaths(base, head)`, sorted. */
  readonly paths: readonly string[];
  /** A `create`'s title and description (from its one commit, else the slug); else `""`. */
  readonly title: string;
  readonly description: string;
}

export interface RecordPushInput extends Acting {
  readonly plan: ProposalPushPlan;
}

/** What {@link ProposalService.recordPush} recorded. */
export interface RecordedPush {
  readonly number: number;
  readonly target: string;
  readonly kind: ProposalPushKind;
}

/**
 * Whether `principal` may add commits to `proposal`: a reviewer (expert, admin), or its creator
 * unless the proposal comes from an interview. After an interview's submit its participant reads
 * and comments only and an Expert amends the files (ADR-0017), also when the participant is a
 * self-started KeyUser of the department: creating the interview proposal grants no append right.
 * Every channel that adds commits checks this: REST commits, the editor, uploads, MCP
 * `propose_change` with a proposal, refreshes and git pushes to `proposal/<n>`.
 */
export function isAuthorOrReviewer(
  proposal: { readonly createdBy: string; readonly origin: Origin },
  principal: Principal,
): boolean {
  if (principal.role !== null && hasRole(principal.role, "expert")) return true;
  return proposal.origin !== "interview" && proposal.createdBy === principal.userId;
}

/** What {@link ProposalService.reconcile} repaired. */
export interface ReconcileReport {
  /** Rows of creates that never reached git or stopped before their first commit, deleted. */
  readonly deleted: number[];
  /** Open rows closed: without a branch, or a close that crashed. `reconciled`: no intent applied. */
  readonly closed: {
    readonly number: number;
    readonly status: ProposalStatus;
    readonly reconciled: boolean;
  }[];
}

type ClosedStatus = Exclude<ProposalStatus, "open">;

/** Numbers tried before a create gives up (each skip is logged). */
const MAX_NUMBER_ATTEMPTS = 1000;

/** The files of a compile read from the cache alone: {@link proposalRenamedKeys} reads none. */
const NO_FILES: ReadonlyMap<string, string> = new Map();

const HEADS = "refs/heads/";

/**
 * How long the listings (`list`, `activity`, `refLabels`) skip a proposal whose half-done merge
 * last failed to finish: every client polls them every 60 s, and a close that stays stuck
 * is an admin case. Reads, writes and the startup reconcile still try at once.
 */
export const STUCK_CLOSE_LIST_BACKOFF_MS = 5 * 60_000;

/** The lock key of a proposal target (`ProposalService.holdTarget`); numbers and pushes have theirs. */
const targetKey = (ref: string) => `target:${ref}`;

/**
 * The field of a timeline event that names a head of the proposal branch (not a target's
 * commit): a create, a commit, a refresh, a force-push's new head.
 */
const HEAD_FIELDS: Readonly<Record<string, string>> = {
  created: "commit",
  committed: "commit",
  refreshed: "commit",
  review_restarted: "to",
};

/** Where the heads of closed proposals are kept: {@link archiveRefOf}. */
const ARCHIVE_PREFIX = "refs/archive/proposal/";

/** Where the head of a closed proposal is kept (create-only). */
export function archiveRefOf(number: number): string {
  return `${ARCHIVE_PREFIX}${number}`;
}

function proposalChanged(number: number, expected: string, actual: string | null): ApiProblem {
  return new ApiProblem("proposal_changed", `#${number} moved; reload it`, { expected, actual });
}

/**
 * 409 `conflict`: an open proposal's archive ref holds another commit than its head, so no close
 * can finish. Both commits stay; the details name the archive ref, the commit it holds and the
 * proposal's head, so an admin can look at both before removing anything.
 */
function archiveTaken(number: number, archived: string, head: string): ApiProblem {
  const ref = archiveRefOf(number);
  const details: ProposalArchiveConflictDetails = {
    reason: "archive-taken",
    ref,
    archived,
    head,
  };
  return new ApiProblem(
    "conflict",
    `The archive ref of #${number} holds another commit: ${ref} is at ${archived}, the proposal head is ${head}; an admin must resolve it`,
    details,
  );
}

function refChanged(ref: string, expected: string, actual: string | null): ApiProblem {
  return new ApiProblem("ref_changed", `${ref} moved; review again`, { expected, actual });
}

function invalidChanges(reason: InvalidChangesReason, message: string): ApiProblem {
  return new ApiProblem("invalid_changes", message, { reason });
}

/**
 * A counter-change is an Expert's or admin's, over REST (ADR-0023 update 2026-11-15): never a
 * KeyUser's, a grant-only principal's, MCP's or the interview's.
 */
function requireCounterChangeRights({ principal, transport }: Acting): void {
  if (transport !== "rest") {
    throw forbidden("transport", "A counter-change is proposed over REST only");
  }
  if (principal.role === null || !hasRole(principal.role, "expert")) {
    throw forbidden("role", "Only Experts and admins propose a counter-change");
  }
}

/**
 * `acting` for the read check of a write whose route scope is `propose` (a comment, a
 * counter-change): the token's scopes do not cap that read, since scopes do not imply each other
 * (ADR-0024) and the write checks its own `propose` scope. Role, grants and transport still
 * decide what may be read.
 */
function readingToWrite(acting: Acting): Acting {
  const { principal } = acting;
  if (principal.scopes.includes("read")) return acting;
  return { ...acting, principal: { ...principal, scopes: [...principal.scopes, "read"] } };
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

function forbidden(reason: RefusalReason, message: string): ApiProblem {
  const details: ForbiddenDetails = { reason };
  return new ApiProblem("forbidden", message, details);
}

/** `checkFileChanges` with the configured limits, as an `ApiProblem`. */
function requireValidChanges(changes: FileChanges, limits: FileChangesLimits): void {
  const problem = checkFileChanges(changes, limits);
  if (problem !== undefined) throw new ApiProblem(problem.code, problem.message, problem.details);
}

/**
 * The change set with the texts its compile read: a staged compile's as sent (the caller's plan
 * or checked upload), an overlay's `stored` ones (`compileOverlay`: no leading BOM, LF, as git
 * stores them and reads return them), so the commit's blob, its reads and its cached compile
 * agree.
 */
function compiledTexts(
  sent: FileChanges,
  staged: StagedCompile | undefined,
  overlay: StagedCompile | OverlayCompile,
): FileChanges {
  return staged === undefined && "stored" in overlay ? overlay.stored : sent;
}

/** Every path a change set names, sorted. */
function namedPaths(changes: FileChanges): string[] {
  return [...changes.upsert.map((file) => file.path), ...changes.delete].sort();
}

/**
 * The change set without upserts equal to the base.
 *
 * @throws ApiProblem `invalid_changes` (`no-changes`) when nothing is left
 */
function effectiveChanges(changes: FileChanges, overlay: StagedCompile): FileChanges {
  const unchanged = new Set(
    overlay.changes.filter((file) => file.change === "unchanged").map((file) => file.path),
  );
  const upsert = changes.upsert.filter((file) => !unchanged.has(file.path));
  if (upsert.length === 0 && changes.delete.length === 0) {
    throw invalidChanges("no-changes", "The change set changes nothing");
  }
  return { upsert, delete: changes.delete };
}

function parseOrBadRequest<T>(
  schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
  value: unknown,
  what: string,
): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ApiProblem("bad_request", `Invalid ${what}`);
  return parsed.data;
}

/** The audit event of a branch the service created (`old` null) or deleted (`new` null). */
function refUpdate(
  acting: Acting,
  origin: Origin,
  ref: string,
  old: string | null,
  next: string | null,
): RefUpdateEvent {
  return {
    type: "ref-update",
    actor: {
      userId: acting.principal.userId,
      tokenId: acting.principal.tokenId,
      transport: acting.transport,
    },
    origin,
    ref,
    old,
    new: next,
    paths: [],
  };
}

/**
 * The audit event of a branch the startup reconcile deleted as the server itself (`actor: null`):
 * no person's request moved it.
 */
function serverRefDeletion(origin: Origin, ref: string, old: string): RefUpdateEvent {
  return { type: "ref-update", actor: null, origin, ref, old, new: null, paths: [] };
}

/**
 * How a proposal head stands to its scenario's head ("Vorschlag nachziehen"): `current`
 * when it contains the scenario head, `behind` when it is an ancestor of it (a fast-forward),
 * else `diverged`. Two `merge-base --is-ancestor` at most, kept by the workspace's memory.
 */
async function followState(
  workspace: GitWorkspace,
  head: string,
  scenarioHead: string,
): Promise<ScenarioFollowState> {
  if (await workspace.isAncestor(scenarioHead, head)) return "current";
  return (await workspace.isAncestor(head, scenarioHead)) ? "behind" : "diverged";
}

/** The 409 `proposal_diverged` of "Vorschlag nachziehen": both heads moved. */
function diverged(number: number, head: string, scenarioHead: string): ApiProblem {
  const details: ProposalDivergedDetails = { proposal: number, head, scenarioHead };
  return new ApiProblem(
    "proposal_diverged",
    `#${number} and its scenario both moved; only a fast-forward follows`,
    details,
  );
}

/** A stored close intent: the status, the reason and who closed over which transport. */
interface CloseIntent {
  readonly status: ClosedStatus;
  readonly reason: string | null;
  /** A merge's merge commit, stored once the target moved; `null` before (and for other closes). */
  readonly commit: string | null;
  readonly actor: string | null;
  readonly at: Date;
  /**
   * The audit actor; `null` for an intent without actor, token or transport: its branch deletion
   * is audited as the server's.
   */
  readonly auditActor: AuditActor | null;
}

function closeIntentOf(event: ProposalEventRecord): CloseIntent {
  const { data, actor, at } = event.row;
  const record = data as Record<string, unknown>;
  const transport = record.transport;
  const tokenId = record.tokenId;
  return {
    status: record.status as ClosedStatus,
    reason: typeof record.reason === "string" ? record.reason : null,
    commit: CommitId.safeParse(record.commit).success ? (record.commit as string) : null,
    actor,
    at,
    auditActor:
      actor !== null &&
      typeof transport === "string" &&
      (tokenId === null || typeof tokenId === "string")
        ? { userId: actor, tokenId, transport: transport as Transport }
        : null,
  };
}

/** The heads of the possible targets (`main`, `scenario/*`) among `branches`. */
function targetHeads(branches: readonly BranchInfo[]): string[] {
  return branches.flatMap((branch) => {
    const kind = refKind(branch.name);
    return kind === "main" || kind === "scenario" ? [branch.commit] : [];
  });
}

/**
 * The `originRef`s of the proposals a principal may read (ADR-0023 "Permissions"), or `null` for
 * all of them: every role reads every proposal; a grant-only principal (no role, e.g. an ADR-0017
 * invitee) only the proposals whose `originRef` one of its `read` grants bound to `transport`
 * names. Grants are transport-bound (ADR-0021), as in `authorizeChange`: a grant of another
 * transport reveals nothing here. An ADR-0017 invitation's grants are bound to `interview`, so
 * they open its proposal on the interview routes and nothing on the REST proposal routes.
 */
export function readableOriginRefs(
  principal: Principal,
  transport: Transport,
): readonly string[] | null {
  if (principal.role !== null) return null;
  return [
    ...new Set(
      principal.grants.flatMap((grant) =>
        grant.actions.includes("read") &&
        grant.transport === transport &&
        grant.originRef !== undefined
          ? [grant.originRef]
          : [],
      ),
    ),
  ].sort();
}

/** Number and title of the open proposal on a branch: `RefInfo.proposal`. */
export interface ProposalRefLabel {
  readonly number: number;
  readonly title: string;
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

/**
 * Change proposals (ADR-0023): create, add commits, read, list, withdraw and decline, the
 * comment thread (with anchors and the Rückfrage review state) and the startup reconcile. Every
 * git write is authorized with `authorizeChange` and gated ("no new errors", ADR-0021); the
 * writes of one proposal run one after another.
 */
export class ProposalService {
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly models: ModelService;
  private readonly workspace: () => Promise<GitWorkspace>;
  private readonly limits: FileChangesLimits;
  private readonly recordAudit: RecordAudit;
  private readonly refUpdateRecorded: (ref: string, commit: string) => Promise<boolean>;
  private readonly log: ProposalLog;
  private readonly lock = new KeyedLock();
  /**
   * The proposals whose half-done merge failed to finish in {@link finishMergeLocked}, with when
   * it last failed (`now()` in ms), until a try goes through or the listings no longer find it.
   * In memory only: a restart runs the startup reconcile, which tries them anyway.
   */
  private readonly stuckCloses = new Map<number, number>();
  /** The list's "Konflikt" outcomes, cached by both heads. */
  private readonly conflictCheck = new ConflictCheck();
  /** The reviews, cached by both heads, the status and the app's commits. */
  private readonly reviews = new ReviewCache();
  /**
   * The scenario's commits with a renamed-key or moved-path trailer of a proposal made from a
   * scenario ({@link scenarioAppCommits}), by `<base>.<source head>`: what git holds of fixed
   * commits, never which of them the app wrote.
   */
  private readonly scenarioCommits = new LruCache<string, readonly string[]>(REVIEW_CACHE_MAX);

  constructor(options: ProposalServiceOptions) {
    this.db = options.db;
    this.now = options.now ?? (() => new Date());
    this.models = options.models;
    this.workspace = options.workspace;
    this.limits = options.limits ?? FILE_CHANGES_LIMITS;
    this.recordAudit = options.recordAudit ?? noAudit;
    this.refUpdateRecorded = options.refUpdateRecorded ?? (async () => true);
    this.log = options.log ?? {
      info: () => {},
      warn: (object, message) => console.warn(message, object),
      error: (object, message) => console.error(message, object),
    };
  }

  /**
   * Creates proposal `proposal/<n>`: the change set on `baseCommit` (on the target's history) as
   * one commit with the trailers, by `author`. Checks, in order: title and description, the change
   * set (`invalid_changes`, `payload_too_large`), `authorizeChange` (`propose` onto the target over
   * the transport, on every named path: `forbidden` with the reason), the target
   * (`ref_not_found`), the base (`invalid_changes` `base-not-on-target`), something changes
   * (`no-changes`), a change set's own `renamedKeys` (genuine renames, `invalid-renamed-key`;
   * not with `operations`) and the gate (`compile_errors` with `introduced`). Then the row, the branch at
   * the base with compare-and-swap (a number whose branch, archive ref or merge trailer exists is
   * skipped), the commit (its compile cached, the audit port called), the stored operations (if
   * any) and the `created` event. If git fails, the row is deleted. A scenario target is checked
   * again under its key ({@link holdTarget}) right before the row is written: archived meanwhile,
   * the create is `ref_not_found` and writes nothing.
   */
  async create(input: CreateProposalInput): Promise<ProposalSummary> {
    return this.createInternal(input);
  }

  /**
   * "Als Vorschlag für main" (ADR-0023 update 2026-11-12): a new proposal `proposal/<n>` at the
   * head of `scenario/<slug>`, target `main`, origin `scenario`, the row naming the scenario and
   * that head (`sourceRef`, `sourceHead`). A copy of the scenario at that moment: the scenario
   * branch never becomes the proposal, and it stays. Checks, in order: title and description;
   * the transport (`rest` only: MCP and the interview never propose a scenario, `forbidden`
   * `transport`) and the role (Experts and admins: KeyUsers and grant-only principals are
   * `forbidden` `role`, also where their scope would cover the paths). Then, under the scenario's
   * key ({@link holdTarget}: no archive of it and no second create from it runs meanwhile): the
   * scenario and `main` exist (`ref_not_found` with `details.ref`); the scenario head is still the
   * `expectedHead` the Expert saw (409 `ref_changed` `{ expected, actual }`: ADR-0021's
   * "commit what you saw", so the proposal holds no commit the dialog did not count); no
   * proposal made from the current scenario is open (409 `proposal_open` with
   * `ScenarioProposalOpenDetails`; a proposal
   * made before the newest creation of the branch, from an archived scenario of the same slug,
   * does not count); the two share history (`unrelated_histories`); something changes,
   * `changedPaths(mergeBase(main, head), head)` (`invalid_changes` `no-changes`); and
   * `authorizeChange` (`propose` onto `main` on those paths; a token needs `propose`). No gate:
   * the create writes no content, and the merge gate decides.
   *
   * Write order: the number (skipped while git knows it, as on {@link create}), the row and its
   * `created` event (the scenario head) in one transaction, then the branch at the scenario head
   * with compare-and-swap from nothing. On a conflict the row is deleted and the next number is
   * tried; if git fails otherwise the row is deleted. Then one audit event of the branch creation
   * (origin `scenario`, no paths: no content was written). A crash between the row and the branch
   * leaves an open row with a `created` event and no branch: the startup reconcile's case (c)
   * declines it and archives the stored head ({@link reconcile}).
   *
   * @throws ApiProblem `bad_request`, `forbidden`, `ref_not_found`, `ref_changed`,
   *   `proposal_open`, `unrelated_histories`, `invalid_changes`
   */
  async createFromScenario(input: CreateFromScenarioInput): Promise<ProposalSummary> {
    const title = parseOrBadRequest(ProposalTitle, input.title, "title");
    const description = parseOrBadRequest(
      ProposalDescription,
      input.description ?? "",
      "description",
    );
    const { principal, transport } = input;
    if (transport !== "rest") {
      throw forbidden("transport", "A scenario is proposed over REST only");
    }
    if (principal.role === null || !hasRole(principal.role, "expert")) {
      throw forbidden("role", "Only Experts and admins propose a scenario for main");
    }
    const source = `scenario/${input.slug}`;
    const target = "main";
    return this.holdTarget(source, async () => {
      const workspace = await this.workspace();
      const [head, targetHead, since] = await Promise.all([
        this.models.resolve(source),
        this.models.resolve(target),
        branchCreatedAt(this.db, source),
      ]);
      if (head === null) {
        throw new ApiProblem("ref_not_found", `No branch ${source}`, { ref: source });
      }
      if (targetHead === null) {
        throw new ApiProblem("ref_not_found", `No branch ${target}`, { ref: target });
      }
      if (head !== input.expectedHead) {
        throw new ApiProblem("ref_changed", `${source} moved; reload and propose again`, {
          expected: input.expectedHead,
          actual: head,
        });
      }
      const [open] = await openProposalsFromScenario(this.db, source, since);
      if (open !== undefined) {
        throw new ApiProblem("proposal_open", `#${open} made from ${source} is still open`, {
          source,
          proposal: open,
        });
      }
      const base = await workspace.mergeBase(targetHead, head);
      if (base === null) {
        throw new ApiProblem("unrelated_histories", `${source} shares no history with ${target}`);
      }
      const [changed, branches] = await Promise.all([
        workspace.changedPaths(base, head),
        workspace.listBranches(),
      ]);
      const paths = changed.map((entry) => entry.path);
      if (paths.length === 0) {
        throw invalidChanges("no-changes", `${source} changes nothing against ${target}`);
      }
      this.authorize(principal, { action: "propose", target, paths, transport });
      const scope = scopeOf(paths);
      const heads = targetHeads(branches);
      for (let attempt = 0; attempt < MAX_NUMBER_ATTEMPTS; attempt++) {
        const number = await nextProposalNumber(this.db);
        const ref = `proposal/${number}`;
        if (await this.numberTaken(workspace, number, branches, heads)) {
          this.log.warn({ number }, "proposal number skipped: git already knows it");
          continue;
        }
        await this.db.transaction(async (tx) => {
          await insertProposal(tx, {
            number,
            title,
            description,
            targetRef: target,
            ref,
            baseCommit: base,
            headCommit: head,
            origin: "scenario",
            originRef: null,
            sourceRef: source,
            sourceHead: head,
            departments: scope.departments,
            touchesCatalog: scope.touchesCatalog,
            createdBy: principal.userId,
          });
          await insertEvent(tx, {
            number,
            type: "created",
            actor: principal.userId,
            data: { commit: head },
            at: new Date(),
          });
        });
        const branch = await workspace.createBranch(ref, head).catch(async (error: unknown) => {
          await deleteProposal(this.db, number);
          throw error;
        });
        if (branch.status === "conflict") {
          await deleteProposal(this.db, number);
          this.log.warn({ number }, "proposal number skipped: its branch appeared");
          continue;
        }
        await this.audit(refUpdate(input, "scenario", ref, null, head));
        this.log.info({ number, commit: head }, "proposal created from a scenario");
        const record = await this.requireRecord(number);
        await this.storeChangeSummary(record.row);
        return summaryOf(record, { head, targetHead });
      }
      throw new Error("No free proposal number");
    });
  }

  /**
   * The newest proposal made from the current `scenario/<slug>` (`GET
   * /api/v1/scenarios/:slug/proposal`), whatever its status: the scenario note shows it
   * while it is open or merged. The current scenario as {@link createFromScenario} counts it
   * (created after the newest audit creation of the branch, `branchCreatedAt`), so a proposal
   * from an archived scenario of the same slug is never it. Every role that reads refs; the
   * route admits no grant-only principal.
   *
   * @throws ApiProblem `ref_not_found` (`{ ref }`): no such scenario
   */
  async scenarioProposal(slug: string): Promise<ScenarioProposalResponse> {
    const name = `scenario/${slug}`;
    const [head, since] = await Promise.all([
      this.models.resolve(name),
      branchCreatedAt(this.db, name),
    ]);
    if (head === null) {
      throw new ApiProblem("ref_not_found", `No branch ${name}`, { ref: name });
    }
    const proposal = await newestProposalFromScenario(this.db, name, since);
    if (proposal === null || proposal.status !== "open") {
      return {
        name,
        proposal: proposal === null ? null : { number: proposal.number, status: proposal.status },
      };
    }
    const follow = await this.followOf(await this.workspace(), proposal.ref, head);
    return {
      name,
      proposal: {
        number: proposal.number,
        status: proposal.status,
        ...(follow === undefined ? {} : { follow }),
      },
    };
  }

  /**
   * "Vorschlag nachziehen" (ADR-0023 update 2026-11-12, "A copy at that moment"): moves the
   * open proposal made from the current `scenario/<slug>` to the scenario head the Expert saw, a
   * fast-forward of `proposal/<n>`, so later work on the scenario reaches the proposal. Recorded
   * as a fast-forward push records one: a `committed` event (origin `scenario`), the base becomes
   * the merge base of `main` and the new head, the scope that of the changed paths, and the
   * creator's own follow resets a 'Rückfrage' ({@link append}); the row's `sourceHead` becomes the
   * new head, so the review counts the renames the app wrote inside the scenario up to it. One
   * audit event of the ref update (origin `scenario`, no paths: no content was written). No gate:
   * as at creation, the merge gate decides.
   *
   * Only a fast-forward (ADR-0023 never rewrites a proposal behind its reviewers): when the
   * proposal has commits the scenario head
   * lacks (fixes after a Rückfrage, a refresh from `main`) and the scenario moved too, 409
   * `proposal_diverged` and nothing moves; there is no merge.
   *
   * Checks, in order: the transport (`rest`) and the role (Experts and admins), as
   * {@link createFromScenario}; the scenario exists (`ref_not_found`) and is still at
   * `expectedHead` (`ref_changed`); an open proposal from the current scenario
   * (`proposal_not_found`); then under its lock: its branch is at `expectedProposalHead`
   * (`proposal_changed`); the proposal does not already contain the scenario head
   * (`invalid_changes` `no-changes`); the fast-forward (`proposal_diverged`); `authorizeChange`
   * (`propose` onto `main` on what the proposal then changes against its merge base). The branch
   * moves with compare-and-swap on the head read under the lock; the scope is read before it
   * moves, the audit event recorded right after, then the row and the event in one transaction.
   * The write intent goes first ({@link recordWriteIntent}): a follow whose transaction failed is
   * finished from it by the next read or write or the startup reconcile
   * ({@link finishWriteIntents}), and the same follow sent again (the
   * proposal recorded at the scenario head, `expectedProposalHead` an earlier head of it) answers
   * as the first one did, with no second write.
   *
   * @throws ApiProblem `forbidden`, `ref_not_found`, `ref_changed`, `proposal_not_found`,
   *   `proposal_not_open` (it closed before the lock), `proposal_changed`,
   *   `proposal_head_missing` (its branch and head commit are gone), `invalid_changes`,
   *   `proposal_diverged`
   */
  async followScenario(input: FollowScenarioInput): Promise<ProposalSummary> {
    const { principal, transport } = input;
    if (transport !== "rest") {
      throw forbidden("transport", "A scenario's proposal follows it over REST only");
    }
    if (principal.role === null || !hasRole(principal.role, "expert")) {
      throw forbidden("role", "Only Experts and admins move a scenario's proposal");
    }
    const source = `scenario/${input.slug}`;
    const [scenarioHead, since] = await Promise.all([
      this.models.resolve(source),
      branchCreatedAt(this.db, source),
    ]);
    if (scenarioHead === null) {
      throw new ApiProblem("ref_not_found", `No branch ${source}`, { ref: source });
    }
    if (scenarioHead !== input.expectedHead) {
      throw new ApiProblem("ref_changed", `${source} moved; reload and follow again`, {
        expected: input.expectedHead,
        actual: scenarioHead,
      });
    }
    const [number] = await openProposalsFromScenario(this.db, source, since);
    if (number === undefined) {
      throw new ApiProblem("proposal_not_found", `No open proposal made from ${source}`);
    }
    return this.lock.run(String(number), async () => {
      // A follow whose records failed after the branch moved is finished here first.
      const { row } = await this.requireOpen(number);
      const workspace = await this.workspace();
      const { head, targetHead } = await this.branchAndTarget(workspace, row);
      if (head === null) throw proposalChanged(row.number, input.expectedProposalHead, head);
      if (targetHead === null) {
        throw new ApiProblem("ref_not_found", `No branch ${row.targetRef}`, { ref: row.targetRef });
      }
      // The same follow again (its first answer was lost, or its records were written just now):
      // the proposal is recorded at the scenario head, from a head it had before.
      const again =
        head !== input.expectedProposalHead &&
        head === scenarioHead &&
        row.headCommit === head &&
        row.sourceHead === head &&
        (await this.isEarlierHead(workspace, input.expectedProposalHead, head));
      if (head !== input.expectedProposalHead && !again) {
        throw proposalChanged(row.number, input.expectedProposalHead, head);
      }
      if (!again) {
        const state = await followState(workspace, head, scenarioHead);
        if (state === "current") {
          throw invalidChanges("no-changes", `#${row.number} already contains ${source}`);
        }
        if (state === "diverged") throw diverged(row.number, head, scenarioHead);
      }
      const base = await workspace.mergeBase(targetHead, scenarioHead);
      // The proposal head shares history with main and is an ancestor of the scenario head.
      if (base === null) throw new Error(`${source} shares no history with ${row.targetRef}`);
      const paths = (await workspace.changedPaths(base, scenarioHead)).map((entry) => entry.path);
      this.authorize(principal, { action: "propose", target: row.targetRef, paths, transport });
      if (again) return summaryOf(await this.requireRecord(row.number), { head, targetHead });
      // Everything the records need before the branch moves, so nothing but the database write
      // itself can fail between the ref update and its records.
      const scope = await this.storedScope(row, paths, scenarioHead);
      const now = new Date();
      // The intent first: a failure after the branch moved is finished from it.
      const intent = await this.recordWriteIntent(row, input, now, {
        kind: "follow",
        parent: head,
        commit: scenarioHead,
        data: {
          origin: "scenario",
          resetReview: row.createdBy === principal.userId,
          base,
        },
      });
      const moved = await workspace.fastForwardBranch(row.ref, head, scenarioHead);
      if (moved.status !== "moved") await this.dropWriteIntent(intent);
      if (moved.status === "conflict") throw proposalChanged(row.number, head, moved.actual);
      // Checked above on the same commits; only a repository rewritten meanwhile gets here.
      if (moved.status === "not-fast-forward") throw diverged(row.number, head, scenarioHead);
      // The ref update's one audit event, right after it (ADR-0021), before any database write.
      await this.audit(refUpdate(input, "scenario", row.ref, head, scenarioHead));
      await this.storeWrite(intent, scope);
      this.log.info(
        { number: row.number, from: head, commit: scenarioHead },
        "proposal followed its scenario",
      );
      const record = await this.requireRecord(row.number);
      await this.storeChangeSummary(record.row);
      return summaryOf(record, { head: scenarioHead, targetHead });
    });
  }

  /**
   * Whether `commit` (a client's expected head) is a commit before `head` on its history: `false`
   * also for a commit the repository does not have.
   */
  private async isEarlierHead(
    workspace: GitWorkspace,
    commit: string,
    head: string,
  ): Promise<boolean> {
    try {
      return commit !== head && (await workspace.isAncestor(commit, head));
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === "not-found") return false;
      throw error;
    }
  }

  /**
   * How the open proposal on `ref` stands to the scenario head ({@link followState}), with its
   * head; `undefined` while its branch is gone (a close that stopped halfway).
   */
  private async followOf(
    workspace: GitWorkspace,
    ref: string,
    scenarioHead: string,
  ): Promise<ScenarioProposalFollow | undefined> {
    const head = await workspace.resolve(HEADS + ref);
    if (head === null) return undefined;
    return { head, scenarioHead, state: await followState(workspace, head, scenarioHead) };
  }

  /**
   * Runs `task` while no proposal can be registered for the scenario `ref`: the archive of
   * `scenario/<slug>` (`archiveScenario`) checks for open proposals and archives the branch inside
   * it. Each app create writes its row under this key after checking the target still exists, and
   * a push that registers new proposals for a scenario (`-o target=`) holds the key from
   * `pre-receive` to the end of the push ({@link lockPush}). So a proposal created alongside an
   * archive either holds the archive back (409 `proposal_open`) or finds its target gone (404
   * `ref_not_found`, the push's `unknown-target`); no open proposal targets an archived scenario.
   * One server process per install (ADR-0001), as for the proposal keys. With `wait.waitMs` it
   * gives up when the key stays held that long (a stalled push): `KeyWaitTimeout`, and
   * `task` never runs.
   */
  holdTarget<T>(ref: string, task: () => Promise<T>, wait: KeyWait = {}): Promise<T> {
    return this.lock.run(targetKey(ref), task, wait);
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
    return this.createInternal(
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
        id: attempt.id,
        interviewId: attempt.interviewId,
        execution: input.execution,
        check: async (number) => {
          const fresh = await input.actor.principal();
          if (fresh === null || fresh.userId !== owned.owner || fresh.tokenId !== null)
            throw new ApiProblem("forbidden", "Live interview authority is unavailable");
          this.authorize(fresh, {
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
            draftIntentHash({
              commit,
              operations: plan.intent.operations,
              summaries: plan.intent.summaries,
              extraPaths: plan.intent.generatedBpmn.map((file) => file.path).sort(),
            }) ||
          relevantEvents.length !== 1 ||
          relevantEvents[0]?.row.type !== "created" ||
          relevantEvents[0].row.actor !== owned.owner ||
          relevantEvents[0].row.data.commit !== commit)) ||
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
    const { plan } = attempt.intent,
      number = attempt.proposalNumber,
      commit = attempt.proposalCommit;
    requireInterviewSnapshot(attempt.intent.confirmation);
    if (!replayBound(attempt, attempt.intent, input.planned))
      throw new ApiProblem("conflict", "Historical interview evidence is not verified", {
        reason: "evidence_unavailable",
      });
    await this.verifyInterviewContent(attempt.id, attempt.proposalCommit, true, false, true);
    const evidence = InterviewProposalEvidence.parse({
      confirmationHash: attempt.confirmationHash,
      planHash: attempt.planHash,
      resultHash: attempt.resultHash,
      summaries: plan.intent.summaries,
      openPoints: plan.intent.openPoints,
      processSummaries: plan.intent.draft?.processSummaries ?? [],
      ...(plan.intent.draft?.preview.findings === undefined
        ? {}
        : { findings: plan.intent.draft.preview.findings }),
    });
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
        current.executionVersion !== input.execution.version ||
        current.executionTokenHash !== hashToken(input.execution.token) ||
        current.executionExpiresAt === null ||
        current.executionExpiresAt <= now
      )
        throw new ApiProblem("conflict", "Interview execution no longer owns metadata", {
          reason: "submission_execution_lost",
        });
      const plan = current.intent.plan;
      const operations = await loadProposalOperations(tx, input.number),
        events = await loadEvents(tx, input.number);
      const expected = {
        commit: input.commit,
        operations: plan.intent.operations,
        summaries: plan.intent.summaries,
        extraPaths: plan.intent.generatedBpmn.map((file) => file.path).sort(),
      };
      if (
        operations.length > 1 ||
        (operations.length === 1 && draftIntentHash(operations[0]) !== draftIntentHash(expected)) ||
        events.length > 1 ||
        (events.length === 1 &&
          (events[0]?.row.type !== "created" ||
            events[0].row.actor !== input.owner ||
            events[0].row.data.commit !== input.commit))
      )
        throw new ApiProblem("conflict", "Interview metadata is ambiguous", {
          reason: "submission_requires_recovery",
        });
      if (current.executionExpiresAt <= this.now())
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

  /** Let requests with the same author and ID share the first completed creation. */
  withProposalRequest(
    userId: string,
    request: ProposalRequest,
    create: () => Promise<ProposalSummary>,
  ): Promise<ProposalSummary> {
    return this.lock.run(`proposal-request:${userId}:${request.id}`, async () => {
      const existing = await this.proposalForRequest(userId, request);
      return existing ?? create();
    });
  }

  /**
   * Resolves a retry before planning. The reserved row wins before a branch can be created. Its
   * caller holds the request's lock ({@link withProposalRequest}), so a reserved row without its
   * `created` event is a create that failed, never one in progress: it is repaired first
   * ({@link finishFailedRequest}), as the startup reconcile would, and a row the repair removed
   * lets the request create its proposal anew.
   */
  private async proposalForRequest(
    userId: string,
    request: ProposalRequest,
  ): Promise<ProposalSummary | undefined> {
    const match = await findProposalRequest(this.db, userId, request.id);
    if (match === undefined) return undefined;
    if (match.hash !== request.hash)
      throw new ApiProblem("conflict", "This request ID belongs to another proposal request");
    if (!match.created && !(await this.finishFailedRequest(match.number))) return undefined;
    const record = await this.requireRecord(match.number);
    return summaryOf(record, {
      head: record.row.headCommit,
      targetHead: await this.models.resolve(record.row.targetRef),
    });
  }

  /**
   * The repair of a request's create that failed after its row was reserved (a database error
   * after the commit, or an undo that failed), under the proposal's lock: the startup
   * reconcile's cases for an open row without a `created` event ({@link reconcileOpen}) on this
   * row's refs. One commit on the base finishes the create ({@link finishCrashedCreate}); a
   * branch at the base or no branch removes the row. Returns whether the proposal now exists
   * with its `created` event (`false`: the row is gone, the request creates anew).
   *
   * @throws ApiProblem 409 `conflict` `proposal_request_pending` when the row is left as it is
   *   (another state the reconcile leaves for an admin)
   */
  private async finishFailedRequest(number: number): Promise<boolean> {
    return this.lock.run(String(number), async () => {
      const record = await loadProposal(this.db, number);
      if (record === null) return false;
      const { row } = record;
      const created = async () =>
        (await loadEvents(this.db, number)).some((event) => event.row.type === "created");
      if (await created()) return true;
      if (row.status === "open" && row.origin !== "interview") {
        const workspace = await this.workspace();
        const [head, target, archived] = await workspace.resolveAll([
          HEADS + row.ref,
          HEADS + row.targetRef,
          archiveRefOf(number),
        ]);
        const branches = new Map<string, string>();
        if (head) branches.set(row.ref, head);
        if (target) branches.set(row.targetRef, target);
        const archives = new Map<string, string>();
        if (archived) archives.set(archiveRefOf(number), archived);
        const report: ReconcileReport = { deleted: [], closed: [] };
        await this.reconcileOpen(workspace, row, branches, archives, report);
        if (report.deleted.includes(number)) return false;
        if (await created()) return true;
      }
      throw new ApiProblem("conflict", "The proposal request is still in progress", {
        reason: "proposal_request_pending",
      });
    });
  }

  private async createInternal(
    input: CreateProposalInput,
    interview?: {
      readonly id: string;
      readonly interviewId: string;
      readonly execution: InterviewSubmissionExecution;
      readonly check: (number: number) => Promise<void>;
    },
  ): Promise<ProposalSummary> {
    const title = parseOrBadRequest(ProposalTitle, input.title, "title");
    const description = parseOrBadRequest(
      ProposalDescription,
      input.description ?? "",
      "description",
    );
    requireValidChanges(input.changes, this.limits);
    const { principal, transport, target } = input;
    this.authorize(principal, {
      action: "propose",
      target,
      paths: namedPaths(input.changes),
      transport,
      maintainedBy: input.maintainedBy,
    });
    const workspace = await this.workspace();
    const targetHead = await this.models.resolve(target);
    if (targetHead === null) throw new ApiProblem("ref_not_found", `No branch ${target}`);
    const base = await this.requireOnTarget(workspace, input.baseCommit, targetHead);
    const staged = input.staged?.baseCommit === base ? input.staged : undefined;
    const overlay =
      staged ??
      (await this.models.compileOverlay(base, input.changes, {
        renamedKeys: input.renamedKeys,
        movedPaths: input.movedPaths,
      }));
    if (overlay === null) throw invalidChanges("base-not-on-target", "The base commit is missing");
    const changes = effectiveChanges(compiledTexts(input.changes, staged, overlay), overlay);
    await this.requireNoCaseTwin(base, changes);
    await this.requireClientRenames(input, base, overlay);
    requireGate(overlay.gate);
    const stored = input.operations?.operations ?? [];
    const lists = stored.some((operation) => fieldOperation(operation) !== undefined)
      ? fieldOperationLists(stored, overlay.result.model)
      : [];
    const pathScope = scopeOf(namedPaths(changes));
    const chosen = chosenFieldDepartment(
      lists,
      [...pathScope.departments, ...maintainedDepartments(stored)],
      new Set([...principal.departments, ...principal.grants.map((g) => g.department)]),
    );
    const scope = proposalScope(
      namedPaths(changes),
      stored,
      lists,
      chosen === undefined ? [] : [chosen],
    );

    const branches = await workspace.listBranches();
    const heads = targetHeads(branches);
    for (let attempt = 0; attempt < MAX_NUMBER_ATTEMPTS; attempt++) {
      const number = await nextProposalNumber(this.db);
      const ref = `proposal/${number}`;
      if (await this.numberTaken(workspace, number, branches, heads)) {
        this.log.warn({ number }, "proposal number skipped: git already knows it");
        continue;
      }
      const inserted = await this.insertWhileTargetExists(
        workspace,
        { target, targetHead, base },
        async () => {
          if (interview !== undefined) {
            const reserved = await this.db
              .update(interviewSubmissionAttempts)
              .set({ proposalNumber: number, updatedAt: this.now() })
              .where(
                and(
                  eq(interviewSubmissionAttempts.id, interview.id),
                  eq(interviewSubmissionAttempts.state, "pending"),
                  eq(interviewSubmissionAttempts.executionVersion, interview.execution.version),
                  eq(
                    interviewSubmissionAttempts.executionTokenHash,
                    hashToken(interview.execution.token),
                  ),
                  isNull(interviewSubmissionAttempts.proposalNumber),
                ),
              )
              .returning({ id: interviewSubmissionAttempts.id });
            if (reserved.length !== 1)
              throw new ApiProblem("conflict", "Interview submission requires recovery", {
                reason: "submission_in_progress",
              });
          }
          return insertProposal(this.db, {
            number,
            title,
            description,
            requestId: input.request?.id,
            requestHash: input.request?.hash,
            targetRef: target,
            ref,
            baseCommit: base,
            headCommit: base,
            origin: input.origin,
            originRef: input.originRef ?? null,
            departments: scope.departments,
            touchesCatalog: scope.touchesCatalog,
            createdBy: principal.userId,
          });
        },
      );
      if (!inserted && input.request !== undefined) {
        const existing = await this.proposalForRequest(principal.userId, input.request);
        if (existing !== undefined) return existing;
        // A failed creator can remove its reservation before this lookup. Try to reserve again.
        continue;
      }
      const branch = await workspace.createBranch(ref, base).catch(async (error: unknown) => {
        if (interview === undefined) await deleteProposal(this.db, number);
        throw error;
      });
      if (branch.status === "conflict") {
        if (interview !== undefined)
          throw new ApiProblem("conflict", "Reserved interview branch already exists", {
            reason: "submission_requires_recovery",
          });
        await deleteProposal(this.db, number);
        this.log.warn({ number }, "proposal number skipped: its branch appeared");
        continue;
      }
      // One audit event for the create (ADR-0021): the commit's, with `old: null` (created).
      const commitContent = async () => {
        if (interview !== undefined) await interview.check(number);
        return this.commit(
          input,
          ref,
          base,
          changes,
          overlay,
          input.message ?? title,
          null,
          interview === undefined
            ? undefined
            : { id: interview.interviewId, attemptId: interview.id },
        );
      };
      const commit =
        interview === undefined
          ? await this.commitOrUndo(input, workspace, number, ref, base, commitContent)
          : await commitContent();
      if (interview !== undefined) {
        await this.finishInterviewSubmissionMetadata({
          attemptId: interview.id,
          execution: interview.execution,
          number,
          commit,
          owner: principal.userId,
        });
      } else {
        await this.db.transaction(async (tx) => {
          if (input.operations !== undefined)
            await insertProposalOperations(tx, number, commit, input.operations);
          const now = new Date();
          await updateProposal(tx, number, { headCommit: commit, updatedAt: now });
          await insertEvent(tx, {
            number,
            type: "created",
            actor: principal.userId,
            data: { commit },
            at: now,
          });
        });
      }
      this.log.info({ number, commit }, "proposal created");
      const record = await this.requireRecord(number, interview !== undefined);
      // A change set of files; one planned from operations reads its operation summaries.
      if (input.operations === undefined) await this.storeChangeSummary(record.row);
      return summaryOf(record, { head: commit, targetHead });
    }
    throw new Error("No free proposal number");
  }

  /**
   * The current head of `target` (`main` or a scenario), checking that `base` is on its history:
   * what an operation proposal is re-planned on (`proposeOperations`, ADR-0022). Reads only.
   *
   * @throws ApiProblem `ref_not_found`, `invalid_changes` (`base-not-on-target`)
   */
  async targetHeadFor(target: string, base: string): Promise<string> {
    const targetHead = await this.models.resolve(target);
    if (targetHead === null) throw new ApiProblem("ref_not_found", `No branch ${target}`);
    await this.requireOnTarget(await this.workspace(), base, targetHead);
    return targetHead;
  }

  /**
   * Adds one commit to an open proposal (`proposal_not_found`, `proposal_not_open`): by its
   * creator or a reviewer (expert, admin; anyone else: `forbidden` `role`), to an interview
   * proposal by a reviewer only (ADR-0017, {@link isAuthorOrReviewer}), on `expectedHead`
   * (`proposal_changed` when the branch moved, also by compare-and-swap at the commit; 404
   * `proposal_head_missing` when the branch and the stored head commit are gone). The scope
   * check is `authorizeChange` (`propose` onto the target) on what the proposal changes since its
   * merge base with the target plus the new change's paths, so changes a refresh brought in from
   * the target never count as the author's, and a creator whose scope ended can no longer add
   * any. The ADR-0026 exception: the proposal's own catalog change by the replay of its stored
   * `setMaintainedBy` operations, the new change's by `maintainedBy` (the caller's plan); the
   * paths of the change include the `extraPaths` of `operations` (ADR-0022). Then the change
   * set, renamed keys and gate as on create; `operations` are stored with the new commit. The
   * author's commit resets a 'Rückfrage'.
   */
  async append(input: AppendToProposalInput): Promise<ProposalSummary> {
    return this.lock.run(String(input.number), async () => {
      const { row } = await this.requireOpen(input.number);
      requireValidChanges(input.changes, this.limits);
      const { principal } = input;
      const isCreator = this.requireAuthorOrReviewer(row, principal);
      const workspace = await this.workspace();
      const branch = await this.branchAndTarget(workspace, row);
      const { head } = branch;
      if (head === null || head !== input.expectedHead) {
        throw proposalChanged(row.number, input.expectedHead, head);
      }
      const { mergeBase, targetHead } = await this.authorizeAppendPaths(
        workspace,
        row,
        input,
        { head, targetHead: branch.targetHead },
        {
          // With the stored `extraPaths` (ADR-0022): every generated file's path is asked
          // about, also one the change leaves as it is.
          paths: [...namedPaths(input.changes), ...(input.operations?.extraPaths ?? [])],
          changes: input.maintainedBy ?? [],
        },
      );
      const staged = input.staged?.baseCommit === head ? input.staged : undefined;
      const overlay =
        staged ??
        (await this.models.compileOverlay(head, input.changes, {
          renamedKeys: input.renamedKeys,
          movedPaths: input.movedPaths,
        }));
      if (overlay === null) throw new ApiProblem("proposal_changed", `#${row.number} moved`);
      const changes = effectiveChanges(compiledTexts(input.changes, staged, overlay), overlay);
      await this.requireNoCaseTwin(head, changes);
      await this.requireClientRenames(input, head, overlay);
      requireGate(overlay.gate);
      const { operations } = input;
      const now = new Date();
      // The intent once the commit object exists and before the branch moves: who writes, the
      // origin, the review-state reset and the operations, so a failure after the ref moved is
      // finished from it ({@link finishWriteIntents}).
      let intent: WriteIntent | undefined;
      const commit = await this.commit(
        input,
        row.ref,
        head,
        changes,
        overlay,
        input.message ?? `${row.title} (#${row.number})`,
        undefined,
        undefined,
        async (written) => {
          intent = await this.recordWriteIntent(row, input, now, {
            kind: "append",
            parent: head,
            commit: written,
            data: {
              origin: input.origin,
              resetReview: isCreator,
              ...(operations === undefined ? {} : { operations }),
            },
          });
        },
      ).catch(async (error: unknown) => {
        // A lost compare-and-swap: the branch never moved.
        if (intent !== undefined && error instanceof ApiProblem) await this.dropWriteIntent(intent);
        throw error;
      });
      if (intent === undefined) throw new Error("The append recorded no write intent");
      const scope = await this.storedScope(
        row,
        (await workspace.changedPaths(mergeBase, commit)).map((entry) => entry.path),
        commit,
        operations === undefined ? [] : [operations],
      );
      // One transaction: the operations, the row and the event stored and the intent removed.
      await this.storeWrite(intent, scope);
      this.log.info({ number: row.number, commit }, "proposal commit added");
      const record = await this.requireRecord(row.number);
      // Files, or operations on a proposal that has a commit of files: its summary is the diff's.
      if (input.operations === undefined || (await hasProposalChangeSummary(this.db, row.number))) {
        await this.storeChangeSummary(record.row);
      }
      return summaryOf(record, { head: commit, targetHead });
    });
  }

  /**
   * The rights checks of {@link append}, for a channel that prepares a change before it adds it
   * (an upload staged onto a proposal ref): an open proposal (`proposal_not_found`,
   * `proposal_not_open`), its creator or a reviewer (`forbidden` `role`; an interview proposal: a
   * reviewer only, {@link isAuthorOrReviewer}), and `authorizeChange`
   * `propose` onto its target on what it changes since its merge base plus `paths`
   * (`proposal_changed` without the branch, `proposal_head_missing` without its head commit too).
   * The token scope is the principal's: pass one with every scope to leave it to the append.
   * Returns the head the checks ran on, the proposal's target and their merge base (where the
   * replay of a later save reads ADR-0041's relation, `null` without shared history). Writes
   * nothing; {@link append} checks everything again.
   */
  async authorizeAppend(input: AuthorizeAppendInput): Promise<{
    readonly head: string;
    readonly target: string;
    readonly mergeBase: string | null;
  }> {
    // Outside the lock, so nothing is finished here: the append does that ({@link requireOpen}).
    const { row } = requireStatusOpen(await this.requireRecord(input.number));
    this.requireAuthorOrReviewer(row, input.principal);
    const workspace = await this.workspace();
    const { head, targetHead } = await this.branchAndTarget(workspace, row);
    if (head === null) throw new ApiProblem("proposal_changed", `#${row.number} has no branch`);
    const { mergeBase } = await this.authorizeAppendPaths(
      workspace,
      row,
      input,
      { head, targetHead },
      {
        paths: input.paths,
        changes: [],
      },
    );
    return { head, target: row.targetRef, mergeBase };
  }

  /**
   * One proposal with its description and timeline, or `null`. `head` comes from git: the branch
   * while open, the archive ref once closed; the stored head only if git has neither.
   */
  async get(number: number): Promise<ProposalDetail | null> {
    const record = await loadProposal(this.db, number);
    return record === null ? null : this.detailOf(record);
  }

  /**
   * {@link get} for a reader: `proposal_not_found`, then `forbidden` unless the reader may read
   * it (`authorizeChange` `read` onto its target over the transport, and for a grant-only
   * principal an `originRef` its grants name: {@link readableOriginRefs}). Marks the proposal
   * read for the reader up to the newest event of the answer (ADR-0023's unread markers: the
   * list's `unread`, the activity's `mineWithNews`), whatever the channel. An open proposal whose
   * merge moved the target but did not close is finished first, so it answers as merged
   * ({@link finishMergeOnRead}).
   */
  async read(number: number, reader: Acting): Promise<ProposalDetail> {
    const { detail, lastEventId } = await this.detailWithEvents(
      await this.finishMergeOnRead(await this.requireReadable(number, reader)),
    );
    await markProposalRead(this.db, { number, userId: reader.principal.userId, lastEventId });
    if (reader.proposalAccess) await this.requireReadable(number, reader);
    return detail;
  }

  /**
   * The reader's proposal activity (in-app notifications, ADR-0023): `awaitingReview`, the open
   * proposals without an open 'Rückfrage' that someone else created (Experts and admins; 0 for
   * every other reader), and `mineWithNews`, the reader's own proposals that are unread for them.
   * One query, no git call, after the half-done merges are finished as for {@link list}
   * ({@link finishMergesOnList}), so a merged proposal never counts as awaiting review. Read
   * rights as for {@link list}: a grant-only principal counts only its own grant's proposals.
   *
   * @throws ApiProblem `forbidden` for a reader who reads nothing over its transport
   */
  async activity(reader: Acting): Promise<ProposalActivity> {
    const { principal, transport } = reader;
    this.authorize(principal, { action: "read", paths: [], transport });
    await this.finishMergesOnList();
    return countActivity(this.db, {
      reader: principal.userId,
      reviewer: principal.role !== null && hasRole(principal.role, "expert"),
      originRefs: readableOriginRefs(principal, transport) ?? undefined,
    });
  }

  /**
   * The proposal if `reader` may read it (see {@link read}).
   *
   * @throws ApiProblem `proposal_not_found`, `forbidden` (with the reason)
   */
  async requireReadable(number: number, reader: Acting): Promise<ProposalRecord> {
    const record = await this.requireRecord(number);
    if (reader.proposalAccess) {
      if (reader.transport !== "interview" || reader.principal.tokenId !== null)
        throw forbidden("transport", "A login session on the interview transport is required");
      await requireInterviewProposal(
        this.db,
        reader.principal.userId,
        reader.proposalAccess,
        this.now,
        number,
      );
      return record;
    }
    this.authorize(reader.principal, {
      action: "read",
      target: record.row.targetRef,
      paths: [],
      transport: reader.transport,
    });
    const originRefs = readableOriginRefs(reader.principal, reader.transport);
    if (
      originRefs !== null &&
      (record.row.originRef === null || !originRefs.includes(record.row.originRef))
    ) {
      throw forbidden("role", "The proposal is outside your grant");
    }
    return record;
  }

  /**
   * The files proposal `number` changes, for a reader as in {@link read} (MCP
   * `get_proposal`): `changedPaths(mergeBase(target, head), head)`, sorted by path, every file
   * git lists. Cheap: two ref lookups, one merge base and one `diff-tree`, no compile and no
   * semantic diff (that is {@link review}). Once the head is an ancestor of the target (a merged
   * proposal), or when the two share no merge base (the target is gone), it compares with the
   * stored base instead, as the review's head comparison does. Writes nothing.
   *
   * @throws ApiProblem `proposal_not_found`, `forbidden` (with the reason);
   *   `proposal_head_missing` when the head commit is not in the repository (a partial restore)
   */
  async changedFiles(number: number, reader: Acting): Promise<readonly ChangedPath[]> {
    const { row } = await this.requireReadable(number, reader);
    const workspace = await this.workspace();
    const { head, targetHead } = await this.headAndTarget(workspace, row);
    let files: readonly ChangedPath[];
    try {
      const mergeBase = targetHead === null ? null : await workspace.mergeBase(targetHead, head);
      const from = mergeBase === null || mergeBase === head ? row.baseCommit : mergeBase;
      files = await workspace.changedPaths(from, head);
    } catch (error) {
      if (
        error instanceof WorkspaceError &&
        error.code === "not-found" &&
        (await workspace.readCommit(head)) === null
      ) {
        throw headMissing(row.number, head);
      }
      throw error;
    }
    if (reader.proposalAccess) await this.requireReadable(number, reader);
    return files;
  }

  /**
   * What a review of the proposal depends on, for a reader (see {@link read}): its status, its
   * head (the branch while open, the archived head once closed) and the target head. Cheap (git
   * refs only, and for an open proposal its newest close intent), so a route answers a matching
   * ETag (`reviewEtag`) before {@link review} runs. A half-done merge is finished first, as in
   * {@link read}, so its review is never one of an open proposal whose merge base is its head.
   *
   * @throws ApiProblem `proposal_not_found`, `forbidden` (with the reason)
   */
  async reviewHeads(number: number, reader: Acting): Promise<ReviewHeads> {
    const { row } = await this.finishMergeOnRead(await this.requireReadable(number, reader));
    const workspace = await this.workspace();
    const { head, targetHead } = await this.headAndTarget(workspace, row);
    if (reader.proposalAccess) await this.requireReadable(number, reader);
    return { number: row.number, status: row.status, head, targetHead, row };
  }

  /**
   * The review at `heads` ({@link reviewHeads}): what merging the proposal would change on the
   * target head, the merge-tree conflicts and the merge check (`reviewProposal`). Writes nothing;
   * the compile of a clean merge is cached by both heads (`ModelService.compileTree`), the whole
   * review by both heads, the status and the app's commits (`ReviewCache`): a repeated
   * review of unchanged heads runs no git process, only the queries of the app's commits.
   */
  async review(heads: ReviewHeads, reader?: Acting): Promise<ProposalReview> {
    const appCommits = await this.appCommits(heads.row);
    const key = reviewCacheKey(heads, this.models.engineVersion, appCommits);
    const result = await this.reviews.review(key, async () =>
      reviewProposal({ models: this.models, workspace: await this.workspace(), appCommits }, heads),
    );
    if (reader?.proposalAccess) await this.requireReadable(heads.number, reader);
    return result;
  }

  /** How often {@link review} answered from memory and how often it reviewed. */
  get reviewCacheStats(): ReviewCacheStats {
    return this.reviews.stats;
  }

  /**
   * The commits the app wrote on proposal `row` (`appCommitsOf`): their renamed keys count. For a
   * proposal made from a scenario also the scenario's commits the app wrote
   * ({@link scenarioAppCommits}), so a rename inside the scenario counts once.
   */
  private async appCommits(row: ProposalRow): Promise<AppCommits> {
    const [events, planned, scenario] = await Promise.all([
      loadCommitEvents(this.db, row.number),
      loadOperationCommits(this.db, row.number),
      this.scenarioAppCommits(row),
    ]);
    const own = appCommitsOf(row.origin, events, planned);
    return scenario.size === 0 ? own : new Map([...scenario, ...own]);
  }

  /**
   * The commits of a proposal made from a scenario (origin `scenario`) that the app wrote on the
   * scenario before the proposal was made (ADR-0023 update 2026-11-12, "Review"): among the
   * commits of `base..sourceHead` that carry a `C4visual-Renamed-Key` or `C4visual-Moved-Path`
   * trailer (two `git log`), those `app_commits` names (`appCommitsAmong`, the
   * compare route's rule). A commit pushed to the scenario is the client's, whatever its message
   * says (ADR-0024). None for any other proposal, or when the source head is gone from the
   * repository (a partial restore): then the scenario's renames count as removals and additions.
   *
   * Only the commits with trailers are kept (by base and source head: git's answer for fixed
   * commits), so a repeated review runs no `git log`; `app_commits` is asked on every call. Git
   * moves a scenario's ref before its write records the commit there, so a review in between
   * sees a commit of the app as none, and the next review, after the record, as the app's.
   */
  private async scenarioAppCommits(row: ProposalRow): Promise<AppCommits> {
    const { sourceHead, baseCommit } = row;
    if (row.origin !== "scenario" || sourceHead === null || sourceHead === baseCommit) {
      return new Map();
    }
    const key = `${baseCommit}.${sourceHead}`;
    let commits = this.scenarioCommits.get(key);
    if (commits === undefined) {
      const workspace = await this.workspace();
      try {
        const [renames, moves] = await Promise.all([
          workspace.trailersBetween(baseCommit, sourceHead, RENAMED_KEY_TRAILER),
          workspace.trailersBetween(baseCommit, sourceHead, MOVED_PATH_TRAILER),
        ]);
        commits = [...new Set([...renames, ...moves].map((entry) => entry.commit))];
      } catch (error) {
        if (error instanceof WorkspaceError && error.code === "not-found") return new Map();
        throw error;
      }
      this.scenarioCommits.set(key, commits);
    }
    return appCommitsAmong(this.db, commits);
  }

  /**
   * The labels of the open proposals' branches (`RefInfo.proposal`), from the table. A merge that
   * moved the target but did not close its proposal is finished first
   * ({@link finishMergesOnList}), as for {@link list}, so a merged proposal's branch is never
   * labelled open; one whose close cannot finish now keeps its label, as the list keeps it open.
   * With no half-done merge (the usual case) two queries (`openProposalsWithMergedIntent`, then
   * `openProposalRefs`) and no git call.
   */
  async refLabels(): Promise<ReadonlyMap<string, ProposalRefLabel>> {
    await this.finishMergesOnList();
    return openProposalRefs(this.db);
  }

  /**
   * One page of proposals, newest number first or (`sort` `updated`) the latest `updatedAt` first
   * with ties newest number first, filtered as `ProposalsQuery` says (each filter matches any of
   * its values; `orDepartment` widens `createdBy`), with the totals per status of every filter but
   * `status` (one count query). Open proposals take their head from their branch (one
   * listing for the page); closed ones the head stored at the close. `cursor` is the `nextCursor`
   * of the previous page in the same sort: the last number (`number`), or the last row's
   * `updatedAt` in microseconds and its number (`updated`; a millisecond timestamp would skip or
   * repeat rows written in the same millisecond). A proposal updated while a client pages moves to
   * the front, so a later page never repeats it. With a `reader`, only what it may read:
   * everything for a principal with a role (`authorizeChange` `read`), for a grant-only principal
   * the proposals whose `originRef` its grants name ({@link readableOriginRefs}). A merge that
   * moved the target but did not close its proposal is finished first
   * ({@link finishMergesOnList}), so the page lists it merged, never open.
   *
   * @throws ApiProblem `bad_request` for a malformed cursor; `forbidden` for a reader who reads
   * nothing over its transport
   */
  async list(query: ProposalsQuery = {}, reader?: Acting): Promise<ProposalsResponse> {
    let originRefs: readonly string[] | undefined;
    if (reader?.proposalAccess) {
      if (reader.transport !== "interview" || reader.principal.tokenId !== null)
        throw forbidden("transport", "A login session on the interview transport is required");
      await requireLiveProposalLogin(
        this.db,
        reader.principal.userId,
        reader.proposalAccess,
        this.now,
      );
    } else if (reader !== undefined) {
      this.authorize(reader.principal, { action: "read", paths: [], transport: reader.transport });
      originRefs = readableOriginRefs(reader.principal, reader.transport) ?? undefined;
    }
    const limit = query.limit ?? PROPOSALS_PAGE_MAX;
    const order = query.sort ?? "number";
    let before: number | undefined;
    let after: { updatedMicros: string; number: number } | undefined;
    if (query.cursor !== undefined) {
      const match =
        order === "updated"
          ? /^(0|[1-9][0-9]{0,17})_([1-9][0-9]{0,14})$/.exec(query.cursor)
          : /^([1-9][0-9]{0,14})$/.exec(query.cursor);
      if (match === null) throw new ApiProblem("bad_request", "Invalid cursor");
      if (order === "updated") after = { updatedMicros: match[1] ?? "0", number: Number(match[2]) };
      else before = Number(match[1]);
    }
    if (query.orDepartment !== undefined && query.createdBy === undefined) {
      throw new ApiProblem("bad_request", "orDepartment needs createdBy");
    }
    if (!reader?.proposalAccess) await this.finishMergesOnList();
    const filter = {
      status: query.status,
      target: query.target,
      departments: query.department?.map((key) => key.slice("org:".length)),
      origin: query.origin,
      createdBy: query.createdBy,
      orDepartments: query.orDepartment?.map((key) => key.slice("org:".length)),
      reviewState: query.reviewState,
      originRefs,
      ...(reader?.proposalAccess
        ? {
            interviewReader: {
              userId: reader.principal.userId,
              access: reader.proposalAccess,
              now: this.now(),
            },
          }
        : {}),
    };
    const [records, totals] = await Promise.all([
      listProposalRecords(this.db, {
        ...filter,
        order,
        before,
        after,
        limit: limit + 1,
        reader: reader?.principal.userId,
      }),
      countProposalsByStatus(this.db, filter),
    ]);
    const page = records.slice(0, limit);
    const branches = new Map<string, string>();
    const workspace = page.length > 0 ? await this.workspace() : undefined;
    if (workspace !== undefined) {
      for (const branch of await workspace.listBranches()) {
        branches.set(branch.name, branch.commit);
      }
    }
    const summaries = page.map((record) =>
      summaryOf(record, {
        head:
          record.row.status === "open"
            ? (branches.get(record.row.ref) ?? record.row.headCommit)
            : record.row.headCommit,
        targetHead: branches.get(record.row.targetRef) ?? null,
      }),
    );
    const [facts, conflicts] = await Promise.all([
      loadListRowFacts(
        this.db,
        page.map((record) => record.row),
      ),
      this.listConflicts(workspace, summaries, branches),
    ]);
    const proposals = page.map((record, index): ProposalListItem => {
      const { row } = record;
      const summary = summaries[index] as ProposalSummary;
      const changeSummary = facts.changeSummaries.get(row.number);
      const conflict = conflicts[index];
      const changesRequest =
        summary.reviewState === "changes_requested"
          ? facts.changesRequests.get(row.number)
          : undefined;
      const closing = row.status === "declined" || row.status === "withdrawn";
      const closedBy =
        closing && row.closedBy !== null ? facts.closers.get(row.closedBy) : undefined;
      return {
        ...summary,
        unread: record.unread,
        ...(changeSummary === undefined ? {} : { changeSummary }),
        ...(conflict === undefined ? {} : { conflict }),
        ...(changesRequest === undefined ? {} : { changesRequest }),
        ...(closedBy === undefined ? {} : { closedBy }),
        ...(row.status === "declined" && row.closeReason !== null
          ? { closeReason: row.closeReason }
          : {}),
      };
    });
    const last = page.at(-1);
    if (reader?.proposalAccess)
      await assertInterviewProposalNumbers(
        this.db,
        reader.principal.userId,
        reader.proposalAccess,
        this.now,
        page.map((record) => record.row.number),
      );
    return {
      proposals,
      nextCursor:
        records.length > limit && last
          ? order === "updated"
            ? `${last.updatedMicros}_${last.row.number}`
            : String(last.row.number)
          : null,
      totals,
    };
  }

  /**
   * `ProposalListItem.conflict` of each summary: `undefined` for a closed proposal and
   * without a target branch; `false` without a git call while it is not `stale` (the target head
   * is its base, so the merge is the head); else the cached merge check ({@link ConflictCheck}).
   */
  private async listConflicts(
    workspace: GitWorkspace | undefined,
    summaries: readonly ProposalSummary[],
    branches: ReadonlyMap<string, string>,
  ): Promise<(boolean | undefined)[]> {
    const questions: { index: number; targetHead: string; head: string }[] = [];
    const outcomes = summaries.map((summary, index): boolean | undefined => {
      const targetHead = branches.get(summary.target);
      if (summary.status !== "open" || targetHead === undefined) return undefined;
      if (!summary.stale) return false;
      questions.push({ index, targetHead, head: summary.head });
      return undefined;
    });
    if (workspace === undefined || questions.length === 0) return outcomes;
    const answers = await this.conflictCheck.conflictsOf(workspace, questions);
    questions.forEach((question, at) => {
      outcomes[question.index] = answers[at];
    });
    return outcomes;
  }

  /**
   * What a counter-change of the merged proposal `number` would change on its target now
   * ("Gegenänderung vorschlagen", ADR-0023 update 2026-11-15): the revert of the merge
   * commit's first-parent diff laid onto the target's current head ({@link planCounterChange}),
   * as the files it adds, changes or deletes, or the paths that conflict with later changes, and
   * an open counter-change of it. Moves no ref. Checks, in order: the transport (`rest`) and the
   * role (Experts and admins); the proposal (`proposal_not_found`, read rights); then
   * {@link counterChangeHeads}.
   *
   * @throws ApiProblem `forbidden`, `proposal_not_found`, `proposal_open`, `invalid_changes`,
   *   `ref_not_found`, `proposal_head_missing`
   */
  async counterChangePreview(number: number, reader: Acting): Promise<CounterChangePreview> {
    requireCounterChangeRights(reader);
    const { row } = await this.finishMergeOnRead(await this.requireReadable(number, reader));
    const workspace = await this.workspace();
    const heads = await this.counterChangeHeads(workspace, row);
    const [plan, counters] = await Promise.all([
      planCounterChange(workspace, heads),
      counterChangesOf(this.db, number),
    ]);
    return {
      number,
      target: row.targetRef,
      targetHead: heads.targetHead,
      mergeCommit: heads.mergeCommit,
      files: [...plan.files],
      conflicts: [...plan.conflicts],
      open: counters.find((counter) => counter.status === "open")?.number ?? null,
    };
  }

  /**
   * "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15): a new proposal on the
   * target's current head whose one commit takes back what the merge of the merged proposal
   * `number` brought in, origin `review` and `originRef` the merged proposal's number (the
   * summary's `counters`). The change set goes through {@link create}'s checks (limits,
   * `authorizeChange` `propose`, the base, the gate) and write order; the original stays as it
   * was. Checks first, under the key of the original's counter-changes (no second create of one
   * runs meanwhile): the rights and heads as {@link counterChangePreview}; the target head is
   * still `expectedTargetHead` (`ref_changed` `{ expected, actual }`); no counter-change of it is
   * open (`proposal_open` with `CounterChangeOpenDetails`); no later change conflicts
   * (`merge_conflict` with `MergeConflictDetails`); something is left to take back
   * (`invalid_changes` `no-changes`).
   *
   * @throws ApiProblem the preview's, `bad_request`, `ref_changed`, `merge_conflict`,
   *   `payload_too_large`, `compile_errors`
   */
  async createCounterChange(input: CreateCounterChangeInput): Promise<ProposalSummary> {
    requireCounterChangeRights(input);
    const title = parseOrBadRequest(ProposalTitle, input.title, "title");
    const description = parseOrBadRequest(
      ProposalDescription,
      input.description ?? "",
      "description",
    );
    const { number } = input;
    return this.lock.run(`counter-change:${number}`, async () => {
      const { row } = await this.finishMergeOnRead(
        await this.requireReadable(number, readingToWrite(input)),
      );
      const workspace = await this.workspace();
      const heads = await this.counterChangeHeads(workspace, row);
      if (heads.targetHead !== input.expectedTargetHead) {
        throw new ApiProblem("ref_changed", `${row.targetRef} moved; reload and try again`, {
          expected: input.expectedTargetHead,
          actual: heads.targetHead,
        });
      }
      const open = (await counterChangesOf(this.db, number)).find(
        (counter) => counter.status === "open",
      );
      if (open !== undefined) {
        throw new ApiProblem(
          "proposal_open",
          `Counter-change #${open.number} of #${number} is still open`,
          { proposal: open.number },
        );
      }
      const plan = await planCounterChange(workspace, heads);
      if (plan.conflicts.length > 0) {
        const details: MergeConflictDetails = { conflicts: [...plan.conflicts] };
        throw new ApiProblem(
          "merge_conflict",
          `Later changes on ${row.targetRef} conflict with taking back #${number}`,
          details,
        );
      }
      if (plan.files.length === 0) {
        throw invalidChanges("no-changes", `${row.targetRef} holds nothing of #${number} any more`);
      }
      const summary = await this.createInternal({
        principal: input.principal,
        transport: input.transport,
        author: input.author,
        target: row.targetRef,
        baseCommit: heads.targetHead,
        title,
        description,
        origin: "review",
        originRef: String(number),
        changes: plan.changes,
        message: `${title}\n\nTakes back #${number} (merge commit ${heads.mergeCommit}).`,
      });
      this.log.info(
        { number: summary.number, counters: number, commit: summary.head },
        "counter-change proposed",
      );
      return summary;
    });
  }

  /**
   * The heads of a counter-change of `row`: its merge commit (the row's, else the commit with its
   * `C4visual-Proposal` trailer on the target), that commit's first parent and the target's
   * current head, which must contain it.
   *
   * @throws ApiProblem `proposal_open` (still open), `invalid_changes` `no-changes` (declined or
   *   withdrawn) and `base-not-on-target`, `ref_not_found` (`{ ref }`: the target is gone),
   *   `proposal_head_missing` (the merge commit is not in the repository)
   */
  private async counterChangeHeads(
    workspace: GitWorkspace,
    row: ProposalRow,
  ): Promise<{ mergeCommit: string; mergeParent: string; targetHead: string }> {
    if (row.status === "open") {
      throw new ApiProblem("proposal_open", `#${row.number} is still open`, {
        proposal: row.number,
      });
    }
    if (row.status !== "merged") {
      throw invalidChanges(
        "no-changes",
        `#${row.number} was ${row.status}: nothing of it reached ${row.targetRef}`,
      );
    }
    const targetHead = await this.models.resolve(row.targetRef);
    if (targetHead === null) {
      throw new ApiProblem("ref_not_found", `No branch ${row.targetRef}`, { ref: row.targetRef });
    }
    const named =
      row.mergeCommit ??
      (await workspace.findTrailer([targetHead], PROPOSAL_TRAILER, String(row.number)));
    const merge = named === null ? null : await workspace.readCommit(named);
    const mergeParent = merge?.parents[0];
    if (merge === null || mergeParent === undefined) {
      throw new ApiProblem(
        "proposal_head_missing",
        `The merge commit of #${row.number} is not in the repository`,
      );
    }
    if (!(await workspace.isAncestor(merge.id, targetHead))) {
      throw invalidChanges(
        "base-not-on-target",
        `The merge commit of #${row.number} is not on ${row.targetRef}`,
      );
    }
    return { mergeCommit: merge.id, mergeParent, targetHead };
  }

  /**
   * The creator closes their open proposal (a principal with a role; `forbidden` otherwise, and
   * without the `propose` scope). The head is archived and the branch deleted (see `close`).
   * Nobody withdraws an interview proposal (`origin: interview`; `forbidden` `role` for every
   * caller, also its self-started KeyUser or Expert creator): after the submit its
   * participant reads and comments only (ADR-0017), so only a reviewer closes it, by
   * {@link decline} with a reason.
   */
  async withdraw(input: WithdrawProposalInput): Promise<ProposalSummary> {
    return this.lock.run(String(input.number), async () => {
      const record = await this.requireOpen(input.number);
      const { principal, transport } = input;
      if (record.row.origin === "interview") {
        throw forbidden("role", "Only a reviewer closes an interview proposal, by declining it");
      }
      if (record.row.createdBy !== principal.userId || principal.role === null) {
        throw forbidden("role", "Only the author withdraws a proposal");
      }
      this.authorize(principal, {
        action: "propose",
        target: record.row.targetRef,
        paths: [],
        transport,
      });
      return this.close(record, input, "withdrawn", null);
    });
  }

  /**
   * A reviewer declines an open proposal with a reason: the rights of a merge (`authorizeChange`
   * `merge`: expert or admin, REST, the `commit` scope; `forbidden` otherwise).
   */
  async decline(input: DeclineProposalInput): Promise<ProposalSummary> {
    const reason = input.reason.trim();
    // No NUL: `close_reason` is PostgreSQL text, written only after the branch is archived.
    if (reason === "" || reason.length > 4000 || reason.includes("\u0000"))
      throw new ApiProblem("bad_request", "Invalid reason");
    return this.lock.run(String(input.number), async () => {
      const record = await this.requireOpen(input.number);
      this.authorize(input.principal, {
        action: "merge",
        target: record.row.targetRef,
        paths: [],
        transport: input.transport,
      });
      return this.close(record, input, "declined", reason);
    });
  }

  /**
   * An Expert or admin merges an open proposal into its target (ADR-0023 "Merge"): the rights of
   * `authorizeChange` `merge` (expert or admin, REST, the `commit` scope; `forbidden`
   * otherwise), exactly the heads they reviewed (`proposal_changed` when the proposal head is not
   * `expectedHead`, 404 `proposal_head_missing` when the branch and the stored head commit are
   * gone, `ref_changed` when the target head is not `expectedTargetHead`; nothing
   * retries), a clean `git merge-tree` (`.bpmn` files whole, ADR-0025; `merge_conflict` with
   * `MergeConflictDetails`), something to merge (`invalid_changes` `no-changes` when the target
   * already holds the head) and the "no new errors" gate of the merge result against the target
   * head (`compile_errors`): the review's merge check (`changesBetween`).
   *
   * Write order: the close intent, then git (the merge commit with the parents [target head,
   * head], the author `input.author` and the trailers `C4visual-Origin: merge` and
   * `C4visual-Proposal: <n>`, compare-and-swap on both heads in one ref transaction, the merged
   * tree's compile cached, the audit port; then the head archived and the branch deleted in one
   * ref transaction), then the database (the intent gains the merge commit as soon as the target
   * moved; status, merge fields and the `merged` event in one transaction) and the audit of the
   * branch deletion. Before the intent, an archive ref at another commit than the head refuses the
   * merge ({@link requireArchiveFree}), so the target never moves for a proposal whose close
   * could not finish. A refusal before the target moved
   * removes the intent. A failure after it (the archive ref, the branch deletion or a database
   * write) leaves the merged intent: the merge retries the close once ({@link finishMergedClose})
   * and answers 200 merged when that finishes it; otherwise it answers its first error, and
   * the next read or write of the proposal finishes the close ({@link finishMergeOnRead},
   * {@link requireOpen}), or the startup reconcile does.
   */
  async merge(input: MergeProposalInput): Promise<MergedProposal> {
    return this.lock.run(String(input.number), async () => {
      const { row } = await this.requireOpen(input.number);
      const { principal, transport } = input;
      this.authorize(principal, {
        action: "merge",
        target: row.targetRef,
        paths: [],
        transport,
      });
      const workspace = await this.workspace();
      const { head, targetHead } = await this.branchAndTarget(workspace, row);
      if (head === null || head !== input.expectedHead) {
        throw proposalChanged(row.number, input.expectedHead, head);
      }
      if (targetHead === null) throw new ApiProblem("ref_not_found", `No branch ${row.targetRef}`);
      if (targetHead !== input.expectedTargetHead) {
        throw refChanged(row.targetRef, input.expectedTargetHead, targetHead);
      }
      const merge = await mergeOf(workspace, targetHead, head);
      if (merge === null) {
        const details: MergeConflictDetails = { conflicts: [], reason: "unrelated-histories" };
        throw new ApiProblem(
          "merge_conflict",
          `#${row.number} and ${row.targetRef} share no history`,
          details,
        );
      }
      if (merge.status === "conflicted") {
        const details: MergeConflictDetails = {
          conflicts: merge.conflicts.map(({ path, kind }) => ({ path, kind })),
        };
        throw new ApiProblem(
          "merge_conflict",
          `#${row.number} conflicts with ${row.targetRef}; refresh it`,
          details,
        );
      }
      if (merge.mergeBase === head) {
        throw invalidChanges("no-changes", `${row.targetRef} already holds #${row.number}`);
      }
      const [fromSide, toSide] = await Promise.all([
        this.models.readCompiled(targetHead),
        this.models.compileTree(merge),
      ]);
      const range = { from: merge.mergeBase, to: head };
      const appCommits = await this.appCommits(row);
      const [renamedKeys, moves] = await Promise.all([
        proposalRenamedKeys(workspace, range, fromSide, toSide, appCommits),
        proposalMoves(workspace, range, appCommits),
      ]);
      const { files, gate } = changesBetween(fromSide, toSide, renamedKeys, moves);
      requireGate(gate);
      await this.models.requireNoMergeCaseTwin(merge, toSide.files.keys());
      // The target moves only for a proposal whose close can finish.
      await this.requireArchiveFree(workspace, row, head);

      const actor: AuditActor = {
        userId: principal.userId,
        tokenId: principal.tokenId,
        transport,
      };
      // The token and transport let a reconcile that finishes this merge audit it as the actor's.
      const intentData = { status: "merged", tokenId: principal.tokenId, transport };
      const intent = await insertEvent(this.db, {
        number: row.number,
        type: "close_intent",
        actor: principal.userId,
        data: intentData,
      });
      let commit: string;
      try {
        const result = await this.models.commitMerge(
          {
            ref: row.targetRef,
            merge,
            mergeParentRef: row.ref,
            author: input.author,
            message:
              input.message ??
              `${row.title}\n\nMerges proposal #${row.number} (${row.ref}) into ${row.targetRef}.`,
            compiled: toSide.result,
            mergedPaths: [...toSide.files.keys()],
            paths: files.map((file) => file.path),
            renamedKeys,
          },
          { origin: "merge", proposal: row.number, actor },
        );
        if (result.status === "conflict") {
          throw result.ref === HEADS + row.ref
            ? proposalChanged(row.number, head, result.actual)
            : refChanged(row.targetRef, targetHead, result.actual);
        }
        commit = result.commit;
      } catch (error) {
        await deleteEvent(this.db, intent);
        throw error;
      }
      // ADR-0046: every review status the merge changes, whatever the proposal's channel,
      // logged once the target moved, under the keys after its renames (#424).
      await this.logReviewStatuses(
        row,
        actor,
        principal.role,
        commit,
        fromSide,
        toSide,
        renamedKeys,
      );
      try {
        await updateEventData(this.db, intent, { ...intentData, commit });
        await this.archiveAndDelete(workspace, row, head);
        await this.finishClose(row, {
          status: "merged",
          actor: principal.userId,
          reason: null,
          head,
          at: new Date(),
          mergeCommit: commit,
        });
      } catch (error) {
        // One retry: a passing failure (a locked ref, a dropped connection) need not leave
        // the merge half done until the next write or the startup reconcile. The retry audits the
        // branch deletion itself (`applyCloseIntent`).
        if (!(await this.retryMergedClose(row.number))) {
          this.log.error(
            { number: row.number, commit, err: error },
            "proposal merged, but its close did not finish; its next read or write or the startup reconcile finishes it",
          );
          throw error;
        }
        this.log.warn({ number: row.number, commit, err: error }, "proposal merged on a retry");
        return this.mergedAnswer(row.number, head, commit);
      }
      await this.audit(refUpdate(input, "merge", row.ref, head, null));
      this.log.info({ number: row.number, commit }, "proposal merged");
      return this.mergedAnswer(row.number, head, commit);
    });
  }

  /**
   * Brings an open proposal up to date with its target (ADR-0023 "Refresh and scope"): a merge
   * commit on the proposal branch with the parents [proposal head, target head], no rebase.
   * Checks, in order, under the proposal's lock: open (`proposal_not_found`,
   * `proposal_not_open`); with resolutions the rights of a merge (`authorizeChange` `merge`:
   * expert or admin, REST, the `commit` scope; `forbidden`, so an author never resolves); the
   * creator or a reviewer (`forbidden` `role`; an interview proposal: a reviewer only,
   * {@link isAuthorOrReviewer}); the branch at `expectedHead`
   * (`proposal_changed`), the target (`ref_not_found`) at `expectedTargetHead` (`ref_changed`);
   * the scope (`authorizeChange` `propose` on `changedPaths(mergeBase(target, head), head)`, with
   * the ADR-0026 replay of the stored `setMaintainedBy` operations: a creator whose scope ended
   * can no longer refresh); a common history (`merge_conflict`
   * `unrelated-histories`) with something to bring in (`invalid_changes` `up-to-date`); the
   * merge (`.bpmn` files whole): conflicts without resolutions are `merge_conflict`
   * (`MergeConflictDetails`), resolutions must cover exactly the conflicts, never keep markers
   * and never edit a `.bpmn` (`invalid_resolution`; `payload_too_large` past the change-set
   * size), nor a path where a side has a binary file or a symlink (`invalid_resolution`
   * `not-text`, `checkEditedSides`); an edited text of a non-conflicted path needs
   * the resolve right on that path (`authorizeChange` `merge`) and a text file of the merge result
   * there (`not-in-merge`); and the gate (`compile_errors`: an error neither head has, `refreshGate`).
   *
   * Writes: `ModelService.commitMerge` onto the branch (author `input.author`, the trailer
   * `C4visual-Origin: merge` and no `C4visual-Proposal`, compare-and-swap on the branch at the
   * head and on the target at its head in one ref transaction: a race is `proposal_changed` or
   * `ref_changed`; the result's compile cached, the audit port), then the row (head, base = the
   * target head, departments and catalog from `changedPaths(targetHead, commit)`; a creator's
   * refresh resets the review state, as `append` does) and the `refreshed` event (`commit`,
   * `targetHead`, `resolved`).
   */
  async refresh(input: RefreshProposalInput): Promise<RefreshedProposal> {
    return this.lock.run(String(input.number), async () => {
      const { row } = await this.requireOpen(input.number);
      const { principal, transport } = input;
      const workspace = await this.workspace();
      const planned = await this.planRefresh(workspace, row, input);
      const { head, targetHead, merge, resolutions, headSide, result, isCreator } = planned;
      const resolving = resolutions !== undefined;
      requireGate(planned.gate);

      const { files } = changesBetween(headSide, result);
      const now = new Date();
      // The intent before the branch moves, as an append's.
      let intent: WriteIntent | undefined;
      const written = await this.models.commitMerge(
        {
          ref: row.ref,
          merge,
          mergeParentRef: row.targetRef,
          resolutions,
          edits: planned.edits,
          author: input.author,
          message: `Merge ${row.targetRef} into ${row.ref}`,
          compiled: result.result,
          mergedPaths: [...result.files.keys()],
          paths: files.map((file) => file.path),
          beforeRefUpdate: async (commit) => {
            intent = await this.recordWriteIntent(row, input, now, {
              kind: "refresh",
              parent: head,
              commit,
              data: { origin: "merge", resetReview: isCreator, targetHead, resolved: resolving },
            });
          },
        },
        {
          origin: "merge",
          actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
        },
      );
      if (written.status === "conflict") {
        if (intent !== undefined) await this.dropWriteIntent(intent);
        throw written.ref === HEADS + row.ref
          ? proposalChanged(row.number, head, written.actual)
          : refChanged(row.targetRef, targetHead, written.actual);
      }
      const { commit } = written;
      if (intent === undefined) throw new Error("The refresh recorded no write intent");
      const scope = await this.storedScope(
        row,
        (await workspace.changedPaths(targetHead, commit)).map((entry) => entry.path),
        commit,
      );
      // One transaction, as an append's: the row and the event stored, the intent removed.
      await this.storeWrite(intent, scope);
      this.log.info({ number: row.number, commit, targetHead }, "proposal refreshed");
      const record = await this.requireRecord(row.number);
      // The base moved, and a resolution may have changed what the proposal does.
      if (await hasProposalChangeSummary(this.db, row.number)) {
        await this.storeChangeSummary(record.row);
      }
      return { proposal: summaryOf(record, { head: commit, targetHead }), commit };
    });
  }

  /**
   * The gate's verdict on a refresh before it is sent (`RefreshPreview`): the checks of
   * {@link refresh} on the same input, in the same order, and its gate on the same merge result,
   * answered instead of refused as `compile_errors`. The role rights are the refresh's (with
   * resolutions: Experts and admins); the token scope is not checked, the preview writes nothing
   * (the route's scope is `read`, as `previewEdits`). Takes no lock, but for a proposal whose
   * newest close intent is a merge's: that half-done merge is finished first, as on a read
   * ({@link finishMergeOnRead}), so a merged proposal answers `proposal_not_open`, as the
   * refresh does, instead of a plan.
   *
   * @throws ApiProblem the refresh's refusals but `compile_errors`
   */
  async previewRefresh(input: PreviewRefreshInput): Promise<RefreshPreview> {
    const { row } = requireStatusOpen(
      await this.finishMergeOnRead(await this.requireRecord(input.number)),
    );
    const workspace = await this.workspace();
    const principal = { ...input.principal, scopes: TOKEN_SCOPES };
    const planned = await this.planRefresh(workspace, row, { ...input, principal });
    return { number: row.number, ...refreshPreviewOf(planned) };
  }

  /**
   * A refresh up to its write, shared by {@link refresh} and {@link previewRefresh}: the rights,
   * both heads (compare-and-swap), the scope, the merge, the resolutions and the compile of the
   * result with its gate (`refreshGate`). See {@link refresh} for the order of the checks.
   */
  private async planRefresh(
    workspace: GitWorkspace,
    row: ProposalRow,
    input: PreviewRefreshInput,
  ): Promise<PlannedRefresh> {
    const { principal, transport } = input;
    const given = input.resolutions ?? [];
    const resolving = given.length > 0;
    if (resolving) {
      this.authorize(principal, { action: "merge", target: row.targetRef, paths: [], transport });
    }
    const isCreator = this.requireAuthorOrReviewer(row, principal);
    const { head, targetHead } = await this.branchAndTarget(workspace, row);
    if (head === null || head !== input.expectedHead) {
      throw proposalChanged(row.number, input.expectedHead, head);
    }
    if (targetHead === null) throw new ApiProblem("ref_not_found", `No branch ${row.targetRef}`);
    if (targetHead !== input.expectedTargetHead) {
      throw refChanged(row.targetRef, input.expectedTargetHead, targetHead);
    }
    const planned = await planRefreshMerge(
      { workspace, models: this.models, limits: this.limits },
      {
        head,
        targetHead,
        names: { branch: `#${row.number}`, target: row.targetRef },
        resolutions: input.resolutions,
        appCommits: () => this.appCommits(row),
        // The edits of non-conflicted files: the resolve right on their paths too.
        authorizeEdits: (paths) =>
          this.authorize(principal, {
            action: "merge",
            target: row.targetRef,
            paths: [...paths],
            transport,
          }),
        // The scope of the creator or reviewer: the paths the proposal changed since the merge base.
        beforeMerge: async (mergeBase) => {
          const own = (await workspace.changedPaths(mergeBase, head)).map((entry) => entry.path);
          this.authorize(principal, {
            action: "propose",
            target: row.targetRef,
            paths: own,
            transport,
            maintainedBy: await this.ownMaintainedBy(row, principal, mergeBase, head, own),
          });
        },
      },
    );
    return { ...planned, isCreator };
  }

  /**
   * What the conflicts of an open proposal's refresh depend on, for a reader as in {@link read}
   * (`proposal_not_found`, `forbidden`; then `proposal_not_open`, `proposal_changed` when the
   * branch is gone and `ref_not_found` when the target is): the proposal's head and its target's.
   * Cheap (one `for-each-ref`, and the proposal's newest close intent), so the route answers a
   * matching ETag (`conflictsEtag`) before {@link conflicts} merges or reads a file. Writes
   * nothing but a half-done merge's close: it is finished first, as on a read
   * ({@link finishMergeOnRead}), so a merged proposal answers `proposal_not_open` instead
   * of the conflicts of a merge that already landed.
   */
  async conflictHeads(number: number, reader: Acting): Promise<ConflictHeads> {
    const { row } = requireStatusOpen(
      await this.finishMergeOnRead(await this.requireReadable(number, reader)),
    );
    const workspace = await this.workspace();
    const { head, targetHead } = await this.branchAndTarget(workspace, row);
    if (head === null) throw new ApiProblem("proposal_changed", `The branch of #${number} is gone`);
    if (targetHead === null) throw new ApiProblem("ref_not_found", `No branch ${row.targetRef}`);
    return { number: row.number, head, targetHead };
  }

  /**
   * What a refresh of an open proposal onto its target's current head conflicts on, at `heads`
   * ({@link conflictHeads}, which checks the reader and that the proposal is open): both heads,
   * the merge base, and per conflicted path
   * (merge-tree's, `.bpmn` files whole) the merge base's, the proposal's and the target's text and
   * git's merge with markers (`conflictTexts`, read by blob id: also a path outside the workspace
   * layout and a rename's). No conflicts when the merge is clean, the target
   * brings nothing in, or the two share no history (`mergeBase` `null`). Per side the workspace
   * files it changed since the merge base (`fileSides` of two `changedPaths`, also for a clean
   * merge): `proposalOnly`, `bothChanged` (merged without a conflict) and `targetOnly`; a
   * conflicted path is in none of them. Reads only.
   */
  async conflicts(heads: ConflictHeads): Promise<ProposalConflicts> {
    const { number, head, targetHead } = heads;
    return { number, ...(await refreshConflicts(await this.workspace(), { head, targetHead })) };
  }

  /**
   * The proposal's one comment thread, oldest first, deleted comments in place (empty body), for
   * a reader as in {@link read}; also when the proposal is closed.
   */
  async comments(number: number, reader: Acting): Promise<ProposalCommentsResponse> {
    await this.requireReadable(number, reader);
    const comments = (await loadComments(this.db, number)).map(commentOf);
    if (reader.proposalAccess) await this.requireReadable(number, reader);
    return { comments };
  }

  /**
   * Adds a comment to an open proposal (ADR-0023 "Permissions"): every role, and a grant-only
   * principal on its own grant's proposals ({@link requireCommenter}). `elementKey` must be an
   * element the proposal changes (`element_not_found`; `proposal_changed` when the branch or a
   * commit it compares is gone, see {@link changedElements}). `requestsChanges` (a 'Rückfrage') is
   * for Experts and admins other than the creator (`forbidden` `role`) and sets the review state
   * `changes_requested`; the creator's comment resets it. The comment, its `commented` event and
   * the proposal's `updatedAt` and review state are written in one transaction.
   */
  async addComment(input: CreateCommentInput): Promise<ProposalComment> {
    const body = parseOrBadRequest(CommentBody, input.body, "comment");
    return this.lock.run(String(input.number), async () => {
      const { row } = await this.requireCommenter(input.number, input);
      const { principal } = input;
      const isCreator = row.createdBy === principal.userId;
      const requestsChanges = input.requestsChanges === true;
      if (requestsChanges) {
        if (principal.role === null || !hasRole(principal.role, "expert")) {
          throw forbidden("role", "Only Experts and admins ask a Rückfrage");
        }
        if (isCreator) throw forbidden("role", "A Rückfrage goes to the proposal's author");
      }
      let elementKey: ElementKey | null = null;
      if (input.elementKey !== undefined) {
        elementKey = parseOrBadRequest(ElementKeySchema, input.elementKey, "element key");
        if (!(await this.changedElements(row)).has(elementKey)) {
          throw new ApiProblem("element_not_found", `#${row.number} does not change ${elementKey}`);
        }
      }
      const reviewState: ProposalReviewState | null | undefined = requestsChanges
        ? "changes_requested"
        : isCreator
          ? null
          : undefined;
      const comment = await this.db.transaction(async (tx) => {
        if (input.proposalAccess)
          await lockInterviewProposal(
            tx,
            principal.userId,
            input.proposalAccess,
            row.number,
            this.now,
          );
        const now = input.proposalAccess ? this.now() : new Date();
        const inserted = await insertComment(tx, {
          number: row.number,
          author: principal.userId,
          body,
          elementKey,
          requestsChanges,
          at: now,
        });
        await insertEvent(tx, {
          number: row.number,
          type: "commented",
          actor: principal.userId,
          data: { comment: commentIdOf(inserted.id), requestsChanges },
          at: now,
        });
        await updateProposal(tx, row.number, {
          updatedAt: now,
          ...(reviewState === undefined ? {} : { reviewState }),
        });
        return inserted;
      });
      this.log.info(
        { number: row.number, comment: commentIdOf(comment.id), requestsChanges },
        "proposal comment added",
      );
      const response = commentOf(await this.requireComment(row.number, comment.id));
      if (input.proposalAccess) await this.requireReadable(row.number, input);
      return response;
    });
  }

  /**
   * Edits the text of one's own comment on an open proposal (anyone else's, an admin's included:
   * `forbidden` `role`; a deleted or unknown one: `comment_not_found`). Sets `editedAt`; the
   * review state stays as it is.
   */
  async editComment(input: EditCommentInput): Promise<ProposalComment> {
    const body = parseOrBadRequest(CommentBody, input.body, "comment");
    return this.lock.run(String(input.number), async () => {
      const { row } = await this.requireCommenter(input.number, input);
      const comment = await this.requireLiveComment(row.number, input.comment);
      if (comment.row.author !== input.principal.userId) {
        throw forbidden("role", "Only its author edits a comment");
      }
      await updateComment(this.db, comment.row.id, { body, editedAt: new Date() });
      this.log.info({ number: row.number, comment: input.comment }, "proposal comment edited");
      return commentOf(await this.requireComment(row.number, comment.row.id));
    });
  }

  /**
   * Soft-deletes a comment on an open proposal: one's own, or any as an admin (`forbidden`
   * `role` otherwise; a deleted or unknown one: `comment_not_found`). Admins also delete any
   * comment on a merged, declined or withdrawn proposal, for a data-protection request;
   * anyone else's delete there is `proposal_not_open`. The comment keeps its place; its text is
   * emptied. Deleting a 'Rückfrage' on an open proposal ends `changes_requested` unless another
   * one, newer than the author's last reply, commit or refresh and than the last
   * `review_restarted`, is still there (`reviewStateAfterDelete`); a closed proposal's row stays
   * as it is. A delete on a closed proposal writes one `comment-delete` audit event (the
   * proposal, the comment id and the status, never the text) in the delete's transaction:
   * it commits only with the delete; a failed record is logged and the delete stands.
   */
  async deleteComment(input: DeleteCommentInput): Promise<void> {
    await this.lock.run(String(input.number), async () => {
      const { row } = await this.requireCommenter(input.number, input, { adminOnClosed: true });
      const comment = await this.requireLiveComment(row.number, input.comment);
      const { principal } = input;
      if (comment.row.author !== principal.userId && principal.role !== "admin") {
        throw forbidden("role", "Only its author or an admin deletes a comment");
      }
      const isOpen = row.status === "open";
      let reviewState: ProposalReviewState | null = row.reviewState;
      if (isOpen && comment.row.requestsChanges && row.reviewState === "changes_requested") {
        const openRequests = new Set(
          (await loadComments(this.db, row.number))
            .filter(
              ({ row: other }) =>
                other.requestsChanges && other.deletedAt === null && other.id !== comment.row.id,
            )
            .map(({ row: other }) => commentIdOf(other.id)),
        );
        reviewState = reviewStateAfterDelete(
          await loadEvents(this.db, row.number),
          row.createdBy,
          openRequests,
        );
      }
      const now = new Date();
      await this.db.transaction(async (tx) => {
        await updateComment(tx, comment.row.id, {
          body: "",
          deletedAt: now,
          deletedBy: principal.userId,
        });
        if (reviewState !== row.reviewState) {
          await updateProposal(tx, row.number, { reviewState, updatedAt: now });
        }
        if (row.status !== "open") {
          // Only an admin gets here (`adminOnClosed`). In the delete's transaction, so the event
          // commits only with the delete; a failed record is logged and the delete stands.
          await recordAuditSafely(
            (event) => this.recordAudit(event, tx),
            {
              type: "comment-delete",
              actor: {
                userId: principal.userId,
                tokenId: principal.tokenId,
                transport: input.transport,
              },
              proposal: row.number,
              comment: commentIdOf(comment.row.id),
              status: row.status,
            },
            this.log,
            { number: row.number, comment: input.comment },
          );
        }
      });
      this.log.info(
        { number: row.number, comment: input.comment, ...(isOpen ? {} : { status: row.status }) },
        "proposal comment deleted",
      );
    });
  }

  /**
   * The author or a reviewer changes an open proposal's title, description or both (ADR-0023
   * "Permissions", the rule of added commits without the paths): its creator with a role, or an
   * Expert or admin ({@link isAuthorOrReviewer}: an interview proposal's texts a reviewer only,
   * ADR-0017; anyone else `forbidden` `role`), then `authorizeChange` `propose` onto the target
   * with no paths (the `propose` scope, the transport), as a withdraw. A text left out stays; a
   * title is `ProposalTitle`, a description `ProposalDescription` (`bad_request`). Only an open
   * proposal (`proposal_not_open`), so a redacted text, which only a closed proposal has, never
   * changes. One transaction: the row (the texts that differ, `updatedAt`) and one `proposal-edit`
   * audit event with the names of the texts that changed, never their text (a failed record is
   * logged and the edit stands); nothing differs, nothing is written. The timeline gains nothing
   * and the review state stays; git stays as it is (commit messages keep the old title; the merge
   * commit's default subject is the title at the merge).
   */
  async editTexts(input: EditProposalInput): Promise<ProposalSummary> {
    const title =
      input.title === undefined
        ? undefined
        : parseOrBadRequest(ProposalTitle, input.title, "title");
    const description =
      input.description === undefined
        ? undefined
        : parseOrBadRequest(ProposalDescription, input.description, "description");
    if (title === undefined && description === undefined) {
      throw new ApiProblem("bad_request", "Expected a title or a description");
    }
    return this.lock.run(String(input.number), async () => {
      const { row } = await this.requireOpen(input.number);
      const { principal, transport } = input;
      if (principal.role === null || !isAuthorOrReviewer(row, principal)) {
        throw forbidden(
          "role",
          row.origin === "interview"
            ? "Only a reviewer edits the title and description of an interview proposal"
            : "Only the author or a reviewer edits a proposal's title and description",
        );
      }
      this.authorize(principal, {
        action: "propose",
        target: row.targetRef,
        paths: [],
        transport,
      });
      const next = { title: title ?? row.title, description: description ?? row.description };
      const fields = PROPOSAL_EDITABLE_FIELDS.filter((field) => next[field] !== row[field]);
      if (fields.length > 0) {
        await this.db.transaction(async (tx) => {
          await updateProposal(tx, row.number, { ...next, updatedAt: new Date() });
          // In the edit's transaction, so the event commits only with the edit; a failed record
          // is logged and the edit stands (as a comment's delete).
          await recordAuditSafely(
            (event) => this.recordAudit(event, tx),
            {
              type: "proposal-edit",
              actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
              proposal: row.number,
              fields,
            },
            this.log,
            { number: row.number },
          );
        });
        this.log.info({ number: row.number, fields }, "proposal texts edited");
      }
      const workspace = await this.workspace();
      return summaryOf(await this.requireRecord(row.number), {
        head: await this.headOf(workspace, row),
        targetHead: await this.models.resolve(row.targetRef),
      });
    });
  }

  /**
   * An admin redacts texts of a merged, declined or withdrawn proposal for a data-protection
   * request (`forbidden` `role` for anyone else, `proposal_open` for an open proposal): each
   * named field that has text and is not redacted yet becomes `PROPOSAL_REDACTED_TEXT` and joins
   * `redacted_fields`; for `reason` that is the row's `close_reason` and the `reason` of every
   * stored event (the `declined` event, close intents). One transaction, then one
   * `proposal-redact` audit event with the fields that changed and the status, never their text;
   * nothing changed, no event. Neither `updatedAt` nor the timeline gains anything, and git (the
   * commit messages, a merge's subject) stays as it is: that needs a history rewrite.
   */
  async redact(input: RedactProposalInput): Promise<ProposalSummary> {
    return this.lock.run(String(input.number), async () => {
      const { principal } = input;
      if (principal.role !== "admin") {
        throw forbidden("role", "Only an admin redacts a proposal");
      }
      const { row } = await this.requireRecord(input.number);
      if (row.status === "open") {
        throw new ApiProblem("proposal_open", `Proposal #${row.number} is open`);
      }
      const status: ClosedStatus = row.status;
      const events = input.fields.includes("reason") ? await loadEvents(this.db, row.number) : [];
      const withReason = events.filter(
        (event) => typeof event.row.data.reason === "string" && event.row.data.reason !== "",
      );
      const hasText: Readonly<Record<ProposalRedactableField, boolean>> = {
        title: true,
        description: row.description !== "",
        reason: (row.closeReason !== null && row.closeReason !== "") || withReason.length > 0,
      };
      const fields = PROPOSAL_REDACTABLE_FIELDS.filter(
        (field) =>
          input.fields.includes(field) && hasText[field] && !row.redactedFields.includes(field),
      );
      if (fields.length > 0) {
        const redacted = PROPOSAL_REDACTABLE_FIELDS.filter(
          (field) => fields.includes(field) || row.redactedFields.includes(field),
        );
        await this.db.transaction(async (tx) => {
          await updateProposal(tx, row.number, {
            ...(fields.includes("title") ? { title: PROPOSAL_REDACTED_TEXT } : {}),
            ...(fields.includes("description") ? { description: PROPOSAL_REDACTED_TEXT } : {}),
            ...(fields.includes("reason") && row.closeReason !== null
              ? { closeReason: PROPOSAL_REDACTED_TEXT }
              : {}),
            redactedFields: redacted,
          });
          if (fields.includes("reason")) {
            for (const event of withReason) {
              await updateEventData(tx, event.row.id, {
                ...event.row.data,
                reason: PROPOSAL_REDACTED_TEXT,
              });
            }
          }
        });
        await recordAuditSafely(
          this.recordAudit,
          {
            type: "proposal-redact",
            actor: {
              userId: principal.userId,
              tokenId: principal.tokenId,
              transport: input.transport,
            },
            proposal: row.number,
            fields,
            status,
          },
          this.log,
          { number: row.number },
        );
        this.log.info({ number: row.number, fields, status }, "proposal redacted");
      }
      const workspace = await this.workspace();
      return summaryOf(await this.requireRecord(row.number), {
        head: await this.headOf(workspace, row),
        targetHead: await this.models.resolve(row.targetRef),
      });
    });
  }

  /**
   * Startup repair after a crash or a partial restore (ADR-0023). For every open row without a
   * branch: (a) no archive ref and no `created` event: the create never reached git, the row is
   * deleted; (b) a close intent and the archive ref: the intent is applied (status, actor,
   * reason) and the branch deletion audited as the actor's, or as the server's when the intent
   * names no actor and transport; (c) otherwise merged when the
   * target's history carries `C4visual-Proposal: <n>`, else declined, with a `reconciled` event
   * that names nobody; without an archive ref the newest head the repository still has is
   * archived ({@link archiveSurvivingHead}: after a partial restore the stored head may be
   * missing; the base never stands in for it). For an open row whose branch still exists: (d)
   * the archive ref holds the branch head and the row has a close intent (a close of an older
   * version crashed between archiving and deleting; a close now writes both in one ref
   * transaction): a decline's or withdraw's branch is deleted with compare-and-swap and the intent
   * applied as in (b), a merge's intent is finished as in (f), never applied without its merge
   * commit on the target; (e) no archive ref, no `created` event and the branch at the base (a create
   * crashed before its first commit): the branch and the row are deleted, the branch deletion
   * audited as the server's; the same with the branch ahead of the base (a create crashed
   * after its first commit): the create is finished ({@link finishCrashedCreate}: the
   * `created` event, the head from the branch); (f) no archive ref and a close intent (a close crashed
   * before archiving): a merge whose commit reached the target (the commit the intent names, else
   * the `C4visual-Proposal` trailer) with the branch head as its second parent is finished (head
   * archived, branch deleted with compare-and-swap, intent applied); any other such intent, also
   * a decline or withdraw, never reached git and is removed, and the proposal stays open. Any other open row with an archive
   * ref is logged as an error for an admin and left as it is. Every case takes the newest close
   * intent, as {@link loadLatestCloseIntent} does, also when later events follow it (before
   * a comment could follow a half-done close); a merge that reached the target always holds
   * the newest intent ({@link finishMergedClose} says why). An applied merge intent also
   * records the target's ref update when the audit log misses it (a crash right after the target
   * moved, {@link recordCrashedMerge}). Before these cases, an open row's write intents (an
   * append, refresh or follow whose records failed after the branch moved) are finished
   * ({@link finishWriteIntents}). Then
   * (g), every closed row without its archive ref gets it back ({@link archiveClosedHeads}).
   * Each row is repaired on its own: one whose repair throws is logged at error and left as it
   * is, and the reconcile goes on with the next. First of all, every push intent
   * (`proposal_push_intents`) whose branch is at the accepted commit is recorded, each on its own
   * as well: one that throws is logged at error and kept, and one whose branch is at neither of
   * its commits and whose pushed commit the repository lacks is removed ({@link recoverPush}).
   * Run before the server listens.
   */
  async reconcile(): Promise<ReconcileReport> {
    const report: ReconcileReport = { deleted: [], closed: [] };
    // Each push intent on its own, as each open row below: one that cannot be recorded is
    // logged and kept (its push landed; the next push or write of its branch tries again), and
    // the reconcile goes on.
    for (const intent of await this.db.select().from(proposalPushIntents)) {
      try {
        await this.recoverPush(intent);
      } catch (error) {
        this.log.error(
          { ref: intent.plan.branch, commit: intent.plan.head, err: error },
          "reconcile: could not record a pushed proposal from its push intent; left as it is",
        );
      }
    }
    const [open, closed, restoreFacts] = await Promise.all([
      listProposalRecords(this.db, { status: ["open"], limit: Number.MAX_SAFE_INTEGER }),
      closedProposalNumbers(this.db),
      proposalRestoreFacts(this.db),
    ]);
    const workspace = await this.workspace();
    // One `for-each-ref` for every branch and every proposal's archive ref: each row below
    // changes only its own branch and archive ref.
    const branches = new Map<string, string>();
    const archives = new Map<string, string>();
    for (const { ref, commit } of await workspace.listRefs([HEADS, ARCHIVE_PREFIX])) {
      if (ref.startsWith(HEADS)) branches.set(ref.slice(HEADS.length), commit);
      else archives.set(ref, commit);
    }
    // A partial restore is not authority to invent proposal metadata or rewrite merge history.
    // Report both directions before the existing crash repairs; all rows count, including an
    // interview still in its durable submission recovery phase.
    const registered = new Set(restoreFacts.map(({ ref }) => ref));
    for (const [ref, head] of branches) {
      if (/^proposal\/\d+$/.test(ref) && !registered.has(ref)) {
        this.log.error(
          { ref, head },
          "reconcile: a numeric proposal branch has no database row; restore a matching backup pair or recover its content into a new scenario",
        );
      }
    }
    const merged = restoreFacts.filter(({ status }) => status === "merged");
    const commits = await workspace.resolveAll(
      merged.flatMap(({ mergeCommit }) => (mergeCommit === null ? [] : [mergeCommit])),
    );
    let cursor = 0;
    for (const { number, mergeCommit } of merged) {
      if (mergeCommit === null || commits[cursor++] === null) {
        this.log.error(
          { number, mergeCommit },
          "reconcile: a merged proposal's merge commit is missing from the repository; restore a matching backup pair",
        );
      }
    }
    // Each proposal on its own: one whose repair fails is logged and left as it is, and the
    // others are still repaired.
    for (const { row: listed } of open.reverse()) {
      // A write whose records failed after its branch moved is finished first, from its intent.
      let row = listed;
      if (await this.finishWriteIntentsSafely(listed)) {
        row = (await loadProposal(this.db, listed.number))?.row ?? listed;
      }
      try {
        await this.reconcileOpen(workspace, row, branches, archives, report);
      } catch (error) {
        this.log.error(
          { number: row.number, err: error },
          "reconcile: could not repair an open proposal; left as it is",
        );
      }
    }
    // The rows closed above are not in `closed`: their heads were archived (or found missing) just
    // now.
    await this.archiveClosedHeads(workspace, branches, archives, closed);
    return report;
  }

  /**
   * {@link reconcile}'s cases (a) to (f) for one open row, with the branch heads and archive refs
   * of the reconcile's one `for-each-ref`; what it closes or deletes goes into `report`. Throws
   * when a repair fails (the reconcile logs it and goes on with the next row).
   */
  private async reconcileOpen(
    workspace: GitWorkspace,
    row: ProposalRow,
    branches: ReadonlyMap<string, string>,
    archives: ReadonlyMap<string, string>,
    report: ReconcileReport,
  ): Promise<void> {
    const archived = archives.get(archiveRefOf(row.number)) ?? null;
    const events = await loadEvents(this.db, row.number);
    const created = events.some((event) => event.row.type === "created");
    const targetHead = branches.get(row.targetRef);
    const mergeCommitOf = async () =>
      targetHead === undefined
        ? null
        : workspace.findTrailer([targetHead], PROPOSAL_TRAILER, String(row.number));
    // The newest close intent, also when later events follow it.
    const intentEvent = events.findLast((event) => event.row.type === "close_intent");
    const branchHead = branches.get(row.ref);
    if (branchHead !== undefined) {
      // A merge's intent with an archive ref at the branch head (left by a close of an older
      // version) is finished as in (f): applied only when its merge commit is on the target.
      const mergeIntent =
        intentEvent !== undefined && closeIntentOf(intentEvent).status === "merged";
      if (
        intentEvent !== undefined &&
        (archived === null || (archived === branchHead && mergeIntent))
      ) {
        const outcome = await this.finishCrashedMerge(
          workspace,
          row,
          branchHead,
          intentEvent,
          mergeCommitOf,
        );
        if (outcome === "finished") {
          report.closed.push({ number: row.number, status: "merged", reconciled: false });
        }
      } else if (archived !== null) {
        if (archived !== branchHead || intentEvent === undefined) {
          this.log.error(
            { number: row.number },
            "reconcile: an open proposal's archive ref does not match its branch; an admin must resolve it",
          );
          return;
        }
        const deleted = await workspace.deleteBranch(row.ref, branchHead);
        if (deleted.status === "conflict") {
          this.log.error({ number: row.number }, "reconcile: the branch moved; left open");
          return;
        }
        const intent = closeIntentOf(intentEvent);
        await this.applyCloseIntent(row, intent, archived, mergeCommitOf);
        report.closed.push({ number: row.number, status: intent.status, reconciled: false });
        this.log.warn({ number: row.number }, "reconcile: finished a close that crashed");
      } else if (!created && branchHead === row.baseCommit) {
        const deleted = await workspace.deleteBranch(row.ref, branchHead);
        if (deleted.status === "conflict") return;
        await deleteProposal(this.db, row.number);
        report.deleted.push(row.number);
        // The server's ref update: the create audits only at its end, so its branch
        // never was; the deletion is the one event of the repair.
        await this.audit(serverRefDeletion(row.origin, row.ref, branchHead));
        this.log.warn(
          { number: row.number },
          "reconcile: deleted a proposal whose create stopped before its first commit",
        );
      } else if (!created && intentEvent === undefined && row.origin !== "interview") {
        // An interview's partial create belongs to the submission recovery, which ran
        // before this reconcile and verifies far more than one commit on the base.
        await this.finishCrashedCreate(workspace, row, branchHead);
      }
      return;
    }
    if (archived === null && !created) {
      await deleteProposal(this.db, row.number);
      report.deleted.push(row.number);
      this.log.warn({ number: row.number }, "reconcile: deleted a proposal that never reached git");
      return;
    }
    if (intentEvent !== undefined && archived !== null) {
      const intent = closeIntentOf(intentEvent);
      await this.applyCloseIntent(row, intent, archived, mergeCommitOf);
      report.closed.push({ number: row.number, status: intent.status, reconciled: false });
    } else {
      const mergeCommit = await mergeCommitOf();
      const status: ClosedStatus = mergeCommit === null ? "declined" : "merged";
      const head =
        archived ?? (await this.archiveSurvivingHead(workspace, row, events, mergeCommit));
      const now = new Date();
      await this.db.transaction(async (tx) => {
        await updateProposal(tx, row.number, {
          status,
          headCommit: head,
          updatedAt: now,
          ...(mergeCommit === null ? { closedAt: now } : { mergedAt: now, mergeCommit }),
        });
        await insertEvent(tx, {
          number: row.number,
          type: "reconciled",
          actor: null,
          data: { status },
          at: now,
        });
      });
      report.closed.push({ number: row.number, status, reconciled: true });
    }
    this.log.warn({ number: row.number }, "reconcile: closed a proposal without a branch");
  }

  /**
   * The stored proposal of a branch, any status, or `null` (a branch no proposal has: an app
   * proposal's number never is, a pushed slug until its first push registered it).
   */
  async pushedProposal(branch: string): Promise<PushedProposal | null> {
    const row = await loadProposalByRef(this.db, branch);
    if (row !== null) await this.requireNotPendingInterview(row.number);
    return row === null
      ? null
      : {
          number: row.number,
          status: await this.pushedStatus(row),
          target: row.targetRef,
          createdBy: row.createdBy,
          origin: row.origin,
        };
  }

  /**
   * The status a push judges a proposal by. An open one whose newest close intent is a merge's
   * is finished first, as an app write's {@link requireOpen} does ({@link closeMergedIntent}),
   * without taking its lock: `pre-receive` holds it ({@link lockPush}). It counts as `merged`
   * when that finished it, and also when the close cannot finish now (logged): moving the branch
   * would make the close impossible for good. A merge that never reached git (its intent removed)
   * leaves it open.
   */
  private async pushedStatus(row: ProposalRow): Promise<ProposalStatus> {
    if (row.status !== "open") return row.status;
    const event = await loadLatestCloseIntent(this.db, row.number);
    if (event === null || closeIntentOf(event).status !== "merged") {
      // A write whose records failed is finished before the push is judged and recorded; while
      // that fails the push is refused (`requireWritesFinished` throws).
      await this.requireWritesFinished(row);
      return row.status;
    }
    try {
      if ((await this.closeMergedIntent(row)) === "none") return row.status;
    } catch (error) {
      this.log.warn({ number: row.number, err: error }, "git push: a merge's close did not finish");
    }
    return "merged";
  }

  /**
   * Holds the writes of the proposals on `branches` (a push's `proposal/*` branches) until the
   * returned release is called: from `pre-receive` to the end of `receive-pack`, so no close,
   * commit or merge of the app runs between the push's checks, git's ref update and
   * {@link recordPush} (a close between its archive ref and its compare-and-swap delete would
   * otherwise keep an archive ref with the old head). Per branch, in sorted order: the branch's
   * own key (two pushes of one new slug wait for each other), then, when the branch has a
   * proposal, its number's key, which every other write of that proposal takes. Last, when a
   * branch has no proposal yet and `newTarget` (the push's `-o target=`) is a scenario, the
   * scenario's key ({@link holdTarget}): no archive of it runs until the push has
   * registered its proposals, and one that ran before makes the push's `unknown-target`. Release
   * is idempotent.
   */
  async lockPush(branches: readonly string[], newTarget?: string): Promise<() => void> {
    const releases: (() => void)[] = [];
    const release = () => {
      for (const done of releases.splice(0).reverse()) done();
    };
    try {
      let creates = false;
      for (const branch of [...new Set(branches)].sort()) {
        releases.push(await this.lock.acquire(`push:${branch}`));
        let row = await loadProposalByRef(this.db, branch);
        if (row !== null) await this.requireNotPendingInterview(row.number);
        if (row !== null) releases.push(await this.lock.acquire(String(row.number)));
        const [intent] = await this.db
          .select()
          .from(proposalPushIntents)
          .where(eq(proposalPushIntents.branch, branch));
        if (intent) {
          if ((await this.recoverPush(intent, true)) && row === null) {
            row = await loadProposalByRef(this.db, branch);
            if (row !== null) releases.push(await this.lock.acquire(String(row.number)));
          }
        }
        if (row === null) creates = true;
      }
      if (creates && newTarget !== undefined && refKind(newTarget) === "scenario") {
        releases.push(await this.lock.acquire(targetKey(newTarget)));
      }
    } catch (error) {
      release();
      throw error;
    }
    return release;
  }

  /** Called with all branch locks held and every update authorized, before Git moves any ref. */
  async preparePush(actor: string, plans: readonly ProposalPushPlan[]): Promise<void> {
    if (plans.length > 0)
      await this.db
        .insert(proposalPushIntents)
        .values(plans.map((plan) => ({ branch: plan.branch, actor, plan })));
  }

  async discardPush(plan: ProposalPushPlan, db: Database = this.db): Promise<boolean> {
    const removed = await db
      .delete(proposalPushIntents)
      .where(and(eq(proposalPushIntents.branch, plan.branch), eq(proposalPushIntents.plan, plan)))
      .returning({ branch: proposalPushIntents.branch });
    return removed.length === 1;
  }

  /**
   * The stored actor and plan came from pre-receive. A mismatched ref proves no accepted push.
   * The branch at the plan's `head`: the push landed and is recorded. At its `old` commit: git
   * did not move it, and the intent is removed before a write (`beforeWrite`). At neither (or
   * gone): when the repository lacks the `head` commit, the push can never be recorded or have
   * landed, so the intent is removed in both modes, logged at warn (an install whose
   * repository lost the commit, as after a partial restore); when it has the commit, the intent
   * is kept and a write is refused, as only a person can tell what happened. A push in flight
   * is never in the last case: its branch is at `old` until git moves it, and its objects,
   * invisible to this workspace while in quarantine, are in the repository before the ref moves.
   */
  private async recoverPush(
    intent: typeof proposalPushIntents.$inferSelect,
    beforeWrite = false,
  ): Promise<boolean> {
    const workspace = await this.workspace();
    const { branch, old, head } = intent.plan;
    const current = await workspace.resolve(`refs/heads/${branch}`);
    if (current === head) {
      await this.persistPush(intent.plan, intent.actor, true);
      return true;
    }
    if (current === old) {
      if (beforeWrite) await this.discardPush(intent.plan);
      return false;
    }
    if ((await workspace.resolve(head)) === null) {
      await this.discardPush(intent.plan);
      this.log.warn(
        { ref: branch, old, head },
        "a push intent whose pushed commit the repository lacks was removed",
      );
      return false;
    }
    if (beforeWrite)
      throw new Error("Unresolved proposal push: check the repository and database backup pair");
    return false;
  }

  /**
   * Records a push that moved a proposal branch (git's `post-receive`, origin and transport
   * `git`), while the push holds {@link lockPush}. Git has written the branch already; this
   * writes the database:
   *
   * - `create`: a number (skipped while git knows it, as on {@link create}), the row (origin
   *   `git`, the plan's target, base and title, the pusher as creator, departments and catalog
   *   flag of the plan's paths) and its `created` event, in one transaction.
   * - `commit`: head, base and scope updated and a `committed` event (origin `git`); the
   *   creator's commit resets a 'Rückfrage', as {@link append} does.
   * - `restart` (a force push, ADR-0023): the same, but a `review_restarted` event with the old
   *   and the new head, and the review state resets whoever pushed.
   *
   * The base becomes the merge base of the target and the pushed head, so a head that contains
   * the target head is not stale. The push records the audit event of the ref update itself.
   *
   * After the row is written the change summary is stored ({@link storeChangeSummary}),
   * which compiles the pushed head once, still under the push's lock (a push is not gated, so
   * nothing compiled it before; the review reads that compile from the cache). A failure there
   * is logged and the push stands recorded.
   *
   * @throws when the proposal is gone or closed meanwhile (not under the lock) or the database
   * fails; the push has landed, and its durable pre-receive decision is retried at startup
   */
  async recordPush(input: RecordPushInput): Promise<RecordedPush> {
    return this.persistPush(input.plan, input.principal.userId, false);
  }

  private async persistPush(
    plan: ProposalPushPlan,
    actor: string,
    recovering: boolean,
  ): Promise<RecordedPush> {
    const scope = scopeOf(plan.paths);
    const now = new Date();
    if (plan.kind === "create") {
      // Sanitised again here: an intent stored before pre-receive did so (a commit subject with
      // a lone CR) is still recorded. The stored plan itself
      // stays as it is: `discardPush` removes the intent by it.
      const texts = pushedProposalTexts(plan.branch, plan);
      const title = parseOrBadRequest(ProposalTitle, texts.title, "title");
      const description = parseOrBadRequest(ProposalDescription, texts.description, "description");
      const workspace = await this.workspace();
      const branches = await workspace.listBranches();
      const heads = targetHeads(branches);
      for (let attempt = 0; attempt < MAX_NUMBER_ATTEMPTS; attempt++) {
        const number = await nextProposalNumber(this.db);
        if (await this.numberTaken(workspace, number, branches, heads)) {
          this.log.warn({ number }, "proposal number skipped: git already knows it");
          continue;
        }
        await this.db.transaction(async (tx) => {
          await insertProposal(tx, {
            number,
            title,
            description,
            targetRef: plan.target,
            ref: plan.branch,
            baseCommit: plan.base,
            headCommit: plan.head,
            origin: "git",
            originRef: null,
            departments: scope.departments,
            touchesCatalog: scope.touchesCatalog,
            createdBy: actor,
            createdAt: now,
            updatedAt: now,
          });
          await insertEvent(tx, {
            number,
            type: "created",
            actor,
            data: { commit: plan.head },
            at: now,
          });
          if (!(await this.discardPush(plan, tx)) && recovering)
            throw new Error("Proposal push intent changed");
        });
        this.log.info({ number, commit: plan.head }, "proposal registered from a push");
        const created = await loadProposalByRef(this.db, plan.branch);
        if (created !== null) await this.storeChangeSummary(created);
        return { number, target: plan.target, kind: plan.kind };
      }
      throw new Error("No free proposal number");
    }
    const row = await loadProposalByRef(this.db, plan.branch);
    if (row !== null) await this.requireNotPendingInterview(row.number);
    if (row === null || row.number !== plan.number || row.status !== "open") {
      throw new Error(`${plan.branch} has no open proposal #${plan.number}`);
    }
    const restart = plan.kind === "restart";
    const resets = restart || row.createdBy === actor;
    const stored = await this.storedScope(row, plan.paths, plan.head);
    await this.db.transaction(async (tx) => {
      await updateProposal(tx, row.number, {
        headCommit: plan.head,
        baseCommit: plan.base,
        departments: stored.departments,
        touchesCatalog: stored.touchesCatalog,
        updatedAt: now,
        ...(resets ? { reviewState: null } : {}),
      });
      await insertEvent(
        tx,
        restart
          ? {
              number: row.number,
              type: "review_restarted",
              actor,
              data: { from: plan.old ?? row.headCommit, to: plan.head },
              at: now,
            }
          : {
              number: row.number,
              type: "committed",
              actor,
              data: { commit: plan.head, origin: "git" },
              at: now,
            },
      );
      if (!(await this.discardPush(plan, tx)) && recovering)
        throw new Error("Proposal push intent changed");
    });
    this.log.info(
      { number: row.number, commit: plan.head, restart },
      restart ? "proposal force-pushed: review restarted" : "proposal commits pushed",
    );
    await this.storeChangeSummary({ ...row, baseCommit: plan.base, headCommit: plan.head });
    return { number: row.number, target: row.targetRef, kind: plan.kind };
  }

  // ---------------------------------------------------------------- internals

  /**
   * Writes a new proposal's row (`insert`) once its target is known to exist: for a
   * scenario under its key ({@link holdTarget}), after resolving it again, so an archive that ran
   * since the create first resolved it is `ref_not_found` and nothing is written. A head that moved
   * since `targetHead` must still have `base` on its history ({@link requireOnTarget}): a scenario
   * archived and created again under its slug meanwhile is a new branch, and a base from the
   * archived one is `invalid_changes` (`base-not-on-target`). `main` is never archived and takes
   * no key.
   */
  private async insertWhileTargetExists<T>(
    workspace: GitWorkspace,
    resolved: { readonly target: string; readonly targetHead: string; readonly base: string },
    insert: () => Promise<T>,
  ): Promise<T> {
    const { target, targetHead, base } = resolved;
    if (refKind(target) !== "scenario") return insert();
    return this.holdTarget(target, async () => {
      const head = await this.models.resolve(target);
      if (head === null) throw new ApiProblem("ref_not_found", `No branch ${target}`);
      if (head !== targetHead) await this.requireOnTarget(workspace, base, head);
      return insert();
    });
  }

  /**
   * Reconcile (c) without an archive ref: the head a closed proposal keeps, archived under
   * `refs/archive/proposal/<n>` so the closed proposal reads and reviews like any other. After a
   * partial restore (a database newer than the repository bundle) the stored head may be
   * missing from the repository, so it is the first of these that the repository has: a merge's
   * second parent (the head it merged), the stored head, the commits of the timeline (newest
   * first). The base is no candidate: it is a commit of the target, not of the proposal, and would
   * show the proposal as one without changes. With none of them the stored head stays, unarchived
   * (its review answers `proposal_head_missing`), and an admin is told. For a closed row
   * ({@link archiveClosedHeads}) the head of the branch the restore left behind comes last.
   */
  private async archiveSurvivingHead(
    workspace: GitWorkspace,
    row: ProposalRow,
    events: readonly ProposalEventRecord[],
    mergeCommit: string | null,
    branchHead?: string,
  ): Promise<string> {
    const merged = mergeCommit === null ? null : await workspace.readCommit(mergeCommit);
    const candidates = [
      merged?.parents[1],
      row.headCommit,
      ...events.toReversed().map(({ row: event }) => {
        const field = HEAD_FIELDS[event.type];
        return field === undefined ? undefined : event.data[field];
      }),
      branchHead === row.baseCommit ? undefined : branchHead,
    ].filter(
      (candidate, index, all): candidate is string =>
        CommitId.safeParse(candidate).success && all.indexOf(candidate) === index,
    );
    for (const candidate of candidates) {
      if ((await workspace.resolve(candidate)) === null) continue;
      if (candidate !== row.headCommit) {
        this.log.warn(
          { number: row.number, stored: row.headCommit, head: candidate },
          "reconcile: the stored head is missing from the repository; kept the newest commit it has",
        );
      }
      const created = await workspace.createRef(archiveRefOf(row.number), candidate);
      if (created.status === "conflict") {
        this.log.error({ number: row.number }, "reconcile: the archive ref appeared meanwhile");
        return created.actual ?? candidate;
      }
      return candidate;
    }
    this.log.error(
      { number: row.number, stored: row.headCommit },
      "reconcile: no commit of the proposal is in the repository; an admin must restore it",
    );
    return row.headCommit;
  }

  /**
   * Reconcile (g): a closed proposal without its archive ref `refs/archive/proposal/<n>` (a
   * partial restore: the bundle is older than the close) gets it back from the commits the
   * repository still has, as {@link archiveSurvivingHead} picks them for (c), the head of its
   * branch last (the bundle still had the proposal open). The row's head becomes the archived
   * commit; a branch the restore left behind at that commit is deleted with compare-and-swap, as
   * a close deletes it, and audited as the server's. With no commit of the proposal in
   * the repository nothing changes: its review keeps answering `proposal_head_missing` until a
   * bundle with the commit is restored, and every startup tells an admin again. The reconcile's
   * one `for-each-ref` finds the rows (`archives`); the others cost nothing.
   */
  private async archiveClosedHeads(
    workspace: GitWorkspace,
    branches: ReadonlyMap<string, string>,
    archives: ReadonlyMap<string, string>,
    numbers: readonly number[],
  ): Promise<void> {
    for (const number of numbers) {
      if (archives.has(archiveRefOf(number))) continue;
      // Each on its own, as the open rows: a failure is logged and the next one repaired.
      try {
        await this.archiveClosedHead(workspace, branches, number);
      } catch (error) {
        this.log.error(
          { number, err: error },
          "reconcile: could not archive a closed proposal's head; left as it is",
        );
      }
    }
  }

  /** {@link archiveClosedHeads} for one closed row without its archive ref. */
  private async archiveClosedHead(
    workspace: GitWorkspace,
    branches: ReadonlyMap<string, string>,
    number: number,
  ): Promise<void> {
    const record = await loadProposal(this.db, number);
    if (record === null || record.row.status === "open") return;
    const { row } = record;
    const branchHead = branches.get(row.ref);
    const events = await loadEvents(this.db, number);
    const head = await this.archiveSurvivingHead(
      workspace,
      row,
      events,
      row.mergeCommit,
      branchHead,
    );
    if ((await workspace.resolve(archiveRefOf(number))) !== head) return;
    if (head !== row.headCommit) await updateProposal(this.db, number, { headCommit: head });
    this.log.warn(
      { number, status: row.status, head },
      "reconcile: archived the head of a closed proposal that had no archive ref",
    );
    if (branchHead === undefined) return;
    if (branchHead !== head) {
      this.log.error(
        { number, branch: row.ref, branchHead, head },
        "reconcile: a closed proposal's branch is not at its archived head; an admin must resolve it",
      );
      return;
    }
    const deleted = await workspace.deleteBranch(row.ref, branchHead);
    if (deleted.status === "deleted") {
      this.log.warn({ number, branch: row.ref }, "reconcile: deleted a closed proposal's branch");
      // The server's ref update, with the origin a close of that status audits; the
      // archive ref stays unaudited, as on a close.
      const origin = row.status === "merged" ? "merge" : "review";
      await this.audit(serverRefDeletion(origin, row.ref, branchHead));
    }
  }

  /**
   * Reconcile (e), the branch ahead of the base: an open row without a `created` event
   * and without an archive ref or a close intent, whose create stopped after its first commit and
   * before its database writes. The create wrote exactly that commit onto the base, so a head
   * whose only parent is the row's base finishes it: the row's head becomes the branch head and
   * the timeline gets its `created` event (the creator, the commit, the row's creation time),
   * both in one transaction; the proposal then reads and works as any other. Its author, who got
   * a network error, finds it instead of creating it a second time. The commit's audit event,
   * which the create records right after the ref moved, is added as the server's (`actor: null`,
   * the row's origin, none → head, the changed paths) when the log misses it: the transport of the
   * create is not stored. Operations a guided form planned and the change summary are not
   * restored (the review shows the files, as for an upload), and `app_commits` gets no row: the
   * commit's rename trailers stay unread, as a pushed commit's. Any other head (not one commit on
   * the base) is logged as an error and left for an admin.
   */
  private async finishCrashedCreate(
    workspace: GitWorkspace,
    row: ProposalRow,
    branchHead: string,
  ): Promise<void> {
    const commit = await workspace.readCommit(branchHead);
    if (commit === null || commit.parents.length !== 1 || commit.parents[0] !== row.baseCommit) {
      this.log.error(
        { number: row.number, commit: branchHead },
        "reconcile: an open proposal without a created event is not one commit on its base; an admin must resolve it",
      );
      return;
    }
    await this.db.transaction(async (tx) => {
      await updateProposal(tx, row.number, { headCommit: branchHead, updatedAt: row.createdAt });
      await insertEvent(tx, {
        number: row.number,
        type: "created",
        actor: row.createdBy,
        data: { commit: branchHead },
        at: row.createdAt,
      });
    });
    try {
      if (!(await this.refUpdateRecorded(row.ref, branchHead))) {
        const paths = await workspace.changedPaths(row.baseCommit, branchHead);
        await this.audit({
          type: "ref-update",
          actor: null,
          origin: row.origin,
          ref: row.ref,
          old: null,
          new: branchHead,
          paths: paths.map((entry) => entry.path).sort(),
        });
      }
    } catch (error) {
      this.log.error({ number: row.number, err: error }, "recording a crashed create failed");
    }
    this.log.warn(
      { number: row.number, commit: branchHead },
      "reconcile: finished a create that stopped after its first commit",
    );
  }

  /**
   * The target's ref update of a merge whose process stopped right after the target moved:
   * `ModelService.commitMerge` records the audit event and the `app_commits` row after
   * the ref transaction, so a crash in between left the merge commit on the target with neither,
   * and the admin audit log missed who moved `main`. When the log has no `ref-update` of the
   * target to `mergeCommit`, both are recorded now: `old` is the merge's first parent, the paths
   * are what the merge changed on the target, the proposal's number, and the actor is the
   * intent's (over its transport), else the server (`actor: null`, as the branch deletion of
   * such an intent). Never throws: the close goes on, a failure is logged.
   */
  private async recordCrashedMerge(
    row: ProposalRow,
    intent: CloseIntent,
    mergeCommit: string,
  ): Promise<void> {
    try {
      if (await this.refUpdateRecorded(row.targetRef, mergeCommit)) return;
      const workspace = await this.workspace();
      const merged = await workspace.readCommit(mergeCommit);
      const old = merged?.parents[0];
      if (old === undefined) return;
      const paths = await workspace.changedPaths(old, mergeCommit);
      await this.models.recordCrashedMerge({
        ref: row.targetRef,
        commit: mergeCommit,
        old,
        paths: paths.map((entry) => entry.path),
        proposal: row.number,
        actor: intent.auditActor,
      });
      this.log.warn(
        { number: row.number, commit: mergeCommit },
        "recorded the audit event of a merge that stopped after the target moved",
      );
    } catch (error) {
      this.log.error(
        { number: row.number, commit: mergeCommit, err: error },
        "recording a crashed merge failed",
      );
    }
  }

  /**
   * Reconcile (f), and a write after a merge whose close did not finish
   * ({@link finishMergedClose}): an open proposal with its branch and a close intent, so a close
   * stopped before it archived the head or deleted the branch (an archive ref at the branch head
   * is kept). A merge whose commit reached the target (the commit the intent names, else the
   * `C4visual-Proposal` trailer on the target's history) with the branch head as its second parent
   * is finished: the head archived, the branch deleted with compare-and-swap, the intent applied.
   * Any other such intent never reached git and is removed, and the proposal stays open. Returns
   * `finished`, `none` (no merge reached git) or `stuck`: the merge commit is on the target but its
   * close could not finish (the branch moved since, or archiving or deleting failed), logged.
   */
  private async finishCrashedMerge(
    workspace: GitWorkspace,
    row: ProposalRow,
    branchHead: string,
    event: ProposalEventRecord,
    mergeCommitOf: () => Promise<string | null>,
  ): Promise<MergeFinish> {
    const intent = closeIntentOf(event);
    const mergeCommit =
      intent.status === "merged" ? (intent.commit ?? (await mergeCommitOf())) : null;
    if (mergeCommit === null) {
      await deleteEvent(this.db, event.row.id);
      this.log.warn(
        { number: row.number },
        "removed a close intent that never reached git; left open",
      );
      return "none";
    }
    const merged = await workspace.readCommit(mergeCommit);
    if (merged?.parents[1] !== branchHead) {
      this.log.error(
        { number: row.number, commit: mergeCommit },
        "the branch moved since its merge; an admin must resolve it",
      );
      return "stuck";
    }
    try {
      await this.archiveAndDelete(workspace, row, branchHead);
    } catch (error) {
      this.log.error({ number: row.number, err: error }, "finishing a merge's close failed");
      return "stuck";
    }
    await this.applyCloseIntent(row, { ...intent, commit: mergeCommit }, branchHead, mergeCommitOf);
    this.log.warn({ number: row.number }, "finished a merge's close");
    return "finished";
  }

  /**
   * The open proposal `acting` may comment on (ADR-0023 "Permissions"): one it may read
   * ({@link requireReadable}: `proposal_not_found`, `forbidden`), then open (`proposal_not_open`:
   * a closed proposal is read-only; with `adminOnClosed`, the delete's exception, an admin passes
   * on a closed one too), then the `propose` scope (`forbidden` `token-scope`; viewer
   * tokens carry `read` only, so viewers comment through a session). The read check asks no
   * `read` scope of a token ({@link readingToWrite}): the route's scope is `propose` alone. A principal with a role
   * comments on every proposal it reads; a grant-only principal only with a `propose` grant of the
   * transport that names the proposal's `originRef` (`forbidden` `role`). Comments change no
   * workspace content, so this is not an `authorizeChange` question beyond the read. Under the
   * proposal's lock: a merge whose close did not finish is finished first, as in
   * {@link requireOpen}; one that cannot be finished answers `proposal_not_open` too.
   */
  private async requireCommenter(
    number: number,
    acting: Acting,
    options: { readonly adminOnClosed?: boolean } = {},
  ): Promise<ProposalRecord> {
    const readActing = readingToWrite(acting);
    const read = await this.requireReadable(number, readActing);
    // A comment changes the row (its time, a Rückfrage): pending writes are finished first.
    const readable = (await this.requireWritesFinished(read.row))
      ? await this.requireReadable(number, readActing)
      : read;
    // ADR-0017's reference read-only access grants a reply only; it does not revive the department propose scope.
    if (acting.proposalAccess) return readable;
    const current =
      readable.row.status === "open" && (await this.finishMergedClose(readable.row))
        ? await this.requireRecord(number)
        : readable;
    const closedAdmitted = options.adminOnClosed === true && acting.principal.role === "admin";
    const record = closedAdmitted ? current : requireStatusOpen(current);
    const { principal, transport } = acting;
    if (!principal.scopes.includes("propose")) {
      throw forbidden("token-scope", "Commenting needs the propose scope");
    }
    if (principal.role === null) {
      const granted = principal.grants.some(
        (grant) =>
          grant.actions.includes("propose") &&
          grant.transport === transport &&
          grant.originRef !== undefined &&
          grant.originRef === record.row.originRef,
      );
      if (!granted) throw forbidden("role", "The proposal is outside your grant");
    }
    return record;
  }

  /** A comment of proposal `number` that is not deleted (`comment_not_found` otherwise). */
  private async requireLiveComment(number: number, id: string): Promise<CommentRecord> {
    const stored = storedCommentId(id);
    const comment = stored === null ? null : await loadComment(this.db, number, stored);
    if (comment === null || comment.row.deletedAt !== null) {
      throw new ApiProblem("comment_not_found", `No comment ${id} on #${number}`);
    }
    return comment;
  }

  private async requireComment(number: number, id: number): Promise<CommentRecord> {
    const comment = await loadComment(this.db, number, id);
    if (comment === null) throw new Error(`comment ${id} of #${number} vanished`);
    return comment;
  }

  /**
   * Stores what a proposal with a commit of files changes, for its row in the lists
   * (`proposal_change_summaries`): the lines of the model diff (`summarizeDiff`) from its base to
   * its head, as `row` holds both right after the write. Called by every write that moves a
   * proposal head to content from files (a change set of files on create and append, a push, a
   * scenario's proposal and its follow), and by an append of operations or a refresh once the
   * proposal has such a summary, so the stored summary is always of the proposal's whole change,
   * never of one commit: saving one element twice is one line, and what a refresh brought in from
   * the target is none.
   *
   * Both compiles come from the cache by commit (`ModelService.compiledCommit`: no git process
   * on a hit): the head's is the write's own (a pushed or a scenario's head is compiled here,
   * once, and the review reads it from the cache), the base was a target head, compiled by the
   * create's gate. A rename shows in a diff as a removal and an addition, so only then the
   * proposal's renamed keys are read (`proposalRenamedKeys`, one `git log`, as the review reads
   * them) and the renamed element becomes one changed line.
   *
   * Derived data: a failure is logged and the write stands (a pushed head's compile can be
   * refused by a busy compile pool). The stored summary is then of the previous head, and the
   * lists show none until a later write stores one (`loadListRowFacts` reads a stored summary
   * only while its commit is the row's head).
   */
  private async storeChangeSummary(row: ProposalRow): Promise<void> {
    const { number, baseCommit: base, headCommit: head } = row;
    try {
      const [before, after] = await Promise.all([
        this.models.compiledCommit(base),
        this.models.compiledCommit(head),
      ]);
      const from = before.model;
      const to = after.model;
      let changes = diff(from, to);
      if (changes.added.length > 0 && changes.removed.length > 0) {
        const renamedKeys = await proposalRenamedKeys(
          await this.workspace(),
          { from: base, to: head },
          { files: NO_FILES, result: before },
          { files: NO_FILES, result: after },
          await this.appCommits(row),
        );
        if (Object.keys(renamedKeys).length > 0) changes = diff(from, to, { renamedKeys });
      }
      await storeProposalChangeSummary(
        this.db,
        number,
        head,
        summarizeDiff(changes, from, to),
        this.now(),
      );
    } catch (error) {
      this.log.warn({ err: error, number, commit: head }, "proposal change summary not stored");
    }
  }

  /**
   * The keys of the elements an open proposal changes: added, removed or changed between its
   * merge base with the target (its base if the target is gone) and its head, by the semantic
   * diff of the two compiled models (cached by commit). What a refresh brought in from the target
   * is not the proposal's change.
   *
   * @throws ApiProblem `proposal_changed` when the branch or a compared commit is gone (only after
   *   a crash, until the startup reconcile closes the proposal); createComment declares it
   */
  private async changedElements(row: ProposalRow): Promise<ReadonlySet<string>> {
    const workspace = await this.workspace();
    const { head, targetHead } = await this.branchAndTarget(workspace, row);
    if (head === null)
      throw new ApiProblem("proposal_changed", `The branch of #${row.number} is gone`);
    const base =
      (targetHead === null ? null : await workspace.mergeBase(targetHead, head)) ?? row.baseCommit;
    const [before, after] = await Promise.all([
      this.models.getCompiled(base),
      this.models.getCompiled(head),
    ]);
    if (before === null || after === null) {
      throw new ApiProblem("proposal_changed", `#${row.number} moved; reload it`);
    }
    const changes = diff(before.result.model, after.result.model);
    return new Set(
      [...changes.added, ...changes.removed, ...changes.changed].map((entry) => entry.key),
    );
  }

  /**
   * The creator or a reviewer (expert, admin) adds commits to a proposal, to an interview proposal
   * a reviewer only ({@link isAuthorOrReviewer}); returns whether the principal is its creator.
   *
   * @throws ApiProblem `forbidden` (`role`) for anyone else
   */
  private requireAuthorOrReviewer(row: ProposalRow, principal: Principal): boolean {
    const isCreator = row.createdBy === principal.userId;
    if (!isAuthorOrReviewer(row, principal)) {
      throw forbidden(
        "role",
        row.origin === "interview"
          ? "Only a reviewer adds commits to an interview proposal"
          : "Only the author or a reviewer adds commits to a proposal",
      );
    }
    return isCreator;
  }

  /**
   * `authorizeChange` `propose` onto the proposal's target on what it changes since its merge base
   * with the target (`changedPaths(mergeBase(target, head), head)`) plus the added `paths`: what a
   * refresh brought in never counts as the author's. The ADR-0026 exception: the proposal's own
   * catalog changes by the replay of its stored `setMaintainedBy` operations
   * ({@link ownMaintainedBy}), the added ones by the caller's plan (`added.changes`, none for
   * files); a path both change keeps it only when both have it ({@link combineMaintainedBy}).
   *
   * @throws ApiProblem `ref_not_found` (the target is gone), `forbidden` with the reason
   */
  private async authorizeAppendPaths(
    workspace: GitWorkspace,
    row: ProposalRow,
    acting: Acting,
    heads: { readonly head: string; readonly targetHead: string | null },
    added: { readonly paths: readonly string[]; readonly changes: readonly MaintainedByChange[] },
  ): Promise<{ readonly mergeBase: string | null; readonly targetHead: string }> {
    const { head, targetHead } = heads;
    if (targetHead === null) throw new ApiProblem("ref_not_found", `No branch ${row.targetRef}`);
    const mergeBase = await workspace.mergeBase(targetHead, head);
    const own = (await workspace.changedPaths(mergeBase, head)).map((entry) => entry.path);
    const replayed = await this.ownMaintainedBy(row, acting.principal, mergeBase, head, own);
    this.authorize(acting.principal, {
      action: "propose",
      target: row.targetRef,
      paths: [...new Set([...own, ...added.paths])].sort(),
      transport: acting.transport,
      maintainedBy: combineMaintainedBy({ paths: own, changes: replayed }, added),
    });
    return { mergeBase, targetHead };
  }

  /**
   * The ADR-0026 and ADR-0041 exceptions for what a proposal changes since its merge base
   * (`own`): the replay of its stored `setMaintainedBy` and key-user field operations on the merge
   * base must give the head's catalog file (`replayMaintainedBy`), the field operations' data read
   * on the merge base's compile. Replayed only for a principal below `expert` (Experts and admins
   * may propose any path), when `own` has a catalog path and the proposal stored such an
   * operation; otherwise none.
   */
  private async ownMaintainedBy(
    row: ProposalRow,
    principal: Principal,
    mergeBase: string | null,
    head: string,
    own: readonly string[],
  ): Promise<MaintainedByChange[]> {
    if (mergeBase === null || !scopeOf(own).touchesCatalog) return [];
    if (principal.role !== null && hasRole(principal.role, "expert")) return [];
    const operations = (await loadProposalOperations(this.db, row.number)).flatMap(
      (record) => record.operations,
    );
    if (!operations.some(isReplayedOperation)) return [];
    const fields = operations.some((operation) => fieldOperation(operation) !== undefined);
    const read = (commit: string) =>
      fields
        ? this.models.readCompiled(commit)
        : this.models.readFiles(commit).then((files) => ({ files, result: undefined }));
    const [base, headFiles] = await Promise.all([read(mergeBase), read(head)]);
    return replayMaintainedBy({
      base: base.files,
      head: headFiles.files,
      paths: own,
      operations,
      apply: (files, ops, options) => this.models.applyOperations(files, ops, options),
      baseModel: base.result?.model,
      // A field an earlier save added is declared on the head; its group's maintainers are
      // read at the merge base.
      headModel: headFiles.result?.model,
    });
  }

  /**
   * The scope proposal `number` is stored with for its changed `paths` ({@link proposalScope}):
   * with the departments its stored `setMaintainedBy` operations name while a catalog file changes,
   * and those its stored key-user field operations count for on the compile of `head`, the
   * proposal's new head (ADR-0041). Reads `proposal_operations` only then, and the compile only for
   * field operations.
   */
  private async storedScope(
    row: Pick<ProposalRow, "number" | "departments">,
    paths: readonly string[],
    head: string,
    /** Batches stored in the same transaction as the scope, after the stored ones. */
    pending: readonly StoredOperations[] = [],
  ): Promise<ProposalScope> {
    const scope = scopeOf(paths);
    if (!scope.touchesCatalog) return scope;
    const operations = [...(await loadProposalOperations(this.db, row.number)), ...pending].flatMap(
      (record) => record.operations,
    );
    const lists = operations.some((operation) => fieldOperation(operation) !== undefined)
      ? fieldOperationLists(operations, (await this.models.compiledCommit(head)).model)
      : [];
    // The department the exception counted for the proposal: the one it is already listed under.
    return proposalScope(paths, operations, lists, row.departments);
  }

  /**
   * `authorizeChange`, or 403 `forbidden` with the refusal reason (and the missing `scope` for
   * `token-scope`, as the access hook names it, ADR-0024), its message naming the reason
   * (`refusalMessage`).
   */
  private authorize(principal: Principal, request: ChangeRequest): void {
    const verdict = authorizeChange(principal, request);
    if (!verdict.allowed) {
      const details: ForbiddenDetails = {
        reason: verdict.reason,
        ...(verdict.reason === "token-scope" ? { scope: ACTION_SCOPE[request.action] } : {}),
      };
      throw new ApiProblem(
        "forbidden",
        refusalMessage(verdict.reason, "proposal", request),
        details,
      );
    }
  }

  /**
   * `baseCommit` as a commit on the target's history (`targetHead` or an ancestor).
   *
   * @throws ApiProblem `invalid_changes` (`base-not-on-target`)
   */
  private async requireOnTarget(
    workspace: GitWorkspace,
    baseCommit: string,
    targetHead: string,
  ): Promise<string> {
    const refused = invalidChanges(
      "base-not-on-target",
      "The base commit is not on the target's history",
    );
    if (!CommitId.safeParse(baseCommit).success) throw refused;
    if (baseCommit === targetHead) return baseCommit;
    try {
      if (await workspace.isAncestor(baseCommit, targetHead)) return baseCommit;
    } catch (error) {
      if (!(error instanceof WorkspaceError && error.code === "not-found")) throw error;
    }
    throw refused;
  }

  /** Whether git already uses `number`: its branch, its archive ref or a merge trailer. */
  private async numberTaken(
    workspace: GitWorkspace,
    number: number,
    branches: readonly BranchInfo[],
    heads: readonly string[],
  ): Promise<boolean> {
    const [reservedAttempt] = await this.db
      .select({ id: interviewSubmissionAttempts.id })
      .from(interviewSubmissionAttempts)
      .where(eq(interviewSubmissionAttempts.proposalNumber, number));
    if (reservedAttempt) return true;
    const ref = `proposal/${number}`;
    if (branches.some((branch) => branch.name === ref)) return true;
    if ((await workspace.resolve(archiveRefOf(number))) !== null) return true;
    return (await workspace.findTrailer(heads, PROPOSAL_TRAILER, String(number))) !== null;
  }

  /**
   * `requireGenuineRenames` on the `renamedKeys` of a change set from files: the client's
   * (the editor's F2 rename), never a planner's. A change planned from `operations` carries the
   * server's own keys (`promoteLocal`, `mapLocal`, a rename) and skips the check. `base` is the
   * commit `overlay` was compiled on; a staged compile carries no base compile, so it is read
   * from the cache then.
   *
   * @throws ApiProblem `invalid_changes` (`invalid-renamed-key`)
   */
  private async requireClientRenames(
    input: { readonly renamedKeys?: RenamedKeys | undefined; readonly operations?: unknown },
    base: string,
    overlay: StagedCompile & { readonly base?: CompiledModel | null },
  ): Promise<void> {
    const { renamedKeys } = input;
    if (input.operations !== undefined) return;
    if (renamedKeys === undefined || Object.keys(renamedKeys).length === 0) return;
    const compiledBase =
      overlay.base !== undefined ? overlay.base : (await this.models.readCompiled(base)).result;
    requireGenuineRenames(compiledBase, overlay.result, renamedKeys);
  }

  /**
   * Refuses a change with a case twin before a number, a row or a branch exists: an
   * upserted path that differs only in letter case from another path of the tree the change
   * results in (`caseTwinOf` on the files of `base`, read for the plan or the overlay already).
   * `ModelService.commitFiles` refuses it as well, but only once the proposal's branch is there.
   *
   * @throws ApiProblem `invalid_changes` (`unsafe-path`, the written path)
   */
  private async requireNoCaseTwin(base: string, changes: FileChanges): Promise<void> {
    const twin = caseTwinOf(changes, (await this.models.readFiles(base)).keys());
    if (twin !== undefined) throw caseTwinProblem(twin);
  }

  /** One commit on a proposal branch through `ModelService.commitFiles` (trailers, cache, audit). */
  private async commit(
    input: CreateProposalInput | AppendToProposalInput,
    ref: string,
    parent: string,
    changes: FileChanges,
    overlay: StagedCompile,
    message: string,
    /** The audit's `old` when it is not `parent` (a create: `null`). */
    auditOld?: string | null,
    interview?: { readonly id: string; readonly attemptId: string },
    /** Called with the new commit before the branch moves (an append's write intent). */
    beforeRefUpdate?: (commit: string) => Promise<void>,
  ): Promise<string> {
    const result = await this.models.commitFiles(
      {
        ref,
        expectedParent: parent,
        changes,
        author: input.author,
        message,
        compiled: overlay.result,
        ...(beforeRefUpdate === undefined ? {} : { beforeRefUpdate }),
      },
      {
        origin: input.origin,
        renamedKeys: input.renamedKeys,
        movedPaths: input.movedPaths,
        actor: {
          userId: input.principal.userId,
          tokenId: input.principal.tokenId,
          transport: input.transport,
        },
        ...(auditOld === undefined ? {} : { auditOld }),
        ...(interview === undefined ? {} : { interview }),
      },
    );
    if (result.status === "conflict") {
      throw new ApiProblem("proposal_changed", `${ref} moved; reload it`, {
        expected: result.expected,
        actual: result.actual,
      });
    }
    return result.commit;
  }

  /**
   * The first commit of a create; if it fails, the row is deleted and the branch removed. A
   * branch that stays (its removal failed) is audited as created at the base: the create left it.
   */
  private async commitOrUndo(
    acting: CreateProposalInput,
    workspace: GitWorkspace,
    number: number,
    ref: string,
    base: string,
    commit: () => Promise<string>,
  ): Promise<string> {
    try {
      return await commit();
    } catch (error) {
      await deleteProposal(this.db, number);
      const removed = await workspace.deleteBranch(ref, base).catch(() => null);
      if (removed?.status !== "deleted") {
        this.log.error({ number }, "proposal create failed and its branch stays");
        await this.audit(refUpdate(acting, acting.origin, ref, null, base));
      }
      throw error;
    }
  }

  /**
   * Closes an open proposal: the close intent as an event first, then git (the head archived
   * under `refs/archive/proposal/<n>`, create-only, and the branch deleted with compare-and-swap
   * against that head, in one ref transaction), then the status, the close fields and the event
   * in one database transaction. If git fails, the intent is removed and the proposal stays open,
   * with no archive ref. An archive ref at another commit (a failed close of an older version)
   * refuses the close before its intent ({@link requireArchiveFree}).
   *
   * @throws ApiProblem `proposal_changed` when the branch is gone (only after a crash, until the
   *   startup reconcile closes the proposal) or moved meanwhile; 404 `proposal_head_missing` when
   *   the branch and the stored head commit are gone (a partial restore); withdraw and
   *   decline declare both
   */
  private async close(
    record: ProposalRecord,
    acting: Acting,
    status: "withdrawn" | "declined",
    reason: string | null,
  ): Promise<ProposalSummary> {
    const { row } = record;
    const workspace = await this.workspace();
    // Through `branchHead`, as every other proposal write: a close archives the head, so
    // without the head commit it cannot run, and `proposal_changed` would send the client to
    // reload a proposal that no reload repairs. `proposal_head_missing` says what the review page
    // says (an admin restores a bundle with the commit), and a merge answers the same.
    const head = await this.branchHead(workspace, row);
    if (head === null) {
      throw new ApiProblem("proposal_changed", `The branch of #${row.number} is gone`);
    }
    await this.requireArchiveFree(workspace, row, head);
    // The token and transport let a reconcile that finishes this close audit it as the actor's.
    const intent = await insertEvent(this.db, {
      number: row.number,
      type: "close_intent",
      actor: acting.principal.userId,
      data: {
        status,
        ...(reason === null ? {} : { reason }),
        tokenId: acting.principal.tokenId,
        transport: acting.transport,
      },
    });
    try {
      await this.archiveAndDelete(workspace, row, head);
    } catch (error) {
      await deleteEvent(this.db, intent);
      throw error;
    }
    await this.finishClose(row, {
      status,
      actor: acting.principal.userId,
      reason,
      head,
      at: new Date(),
      mergeCommit: null,
    });
    await this.audit(refUpdate(acting, "review", row.ref, head, null));
    this.log.info({ number: row.number, status }, "proposal closed");
    return summaryOf(await this.requireRecord(row.number), {
      head,
      targetHead: await this.models.resolve(row.targetRef),
    });
  }

  /**
   * The git half of a close: the head archived under `refs/archive/proposal/<n>` (create-only) and
   * the branch deleted with compare-and-swap against that head, in one ref transaction
   * (`GitWorkspace.archiveBranch`): both or neither, so a failed close leaves no archive ref
   * behind. `proposal_changed` if the branch moved. An archive ref that already holds the head
   * (left by a close of an older version, which wrote the two refs one after the other) is kept
   * and only the branch is deleted; one at another commit throws ({@link requireArchiveFree}).
   */
  private async archiveAndDelete(
    workspace: GitWorkspace,
    row: ProposalRow,
    head: string,
  ): Promise<void> {
    const archive = archiveRefOf(row.number);
    const archived = await workspace.archiveBranch(row.ref, archive, head);
    if (archived.status === "archived") return;
    if (archived.ref !== archive) throw proposalChanged(row.number, head, archived.actual);
    if (archived.actual !== head) throw archiveTaken(row.number, archived.actual ?? "", head);
    const deleted = await workspace.deleteBranch(row.ref, head);
    if (deleted.status === "conflict") throw proposalChanged(row.number, head, deleted.actual);
  }

  /**
   * Before a close or a merge writes its intent: the archive ref `refs/archive/proposal/<n>` is
   * absent or holds `head`. One at another commit (left by a failed close of an older version,
   * before the head moved) can never be replaced (archive refs are create-only), so the close
   * could not finish: it throws before anything is written, and a merge never moves the target
   * for a proposal it cannot close. Logged for an admin.
   */
  private async requireArchiveFree(
    workspace: GitWorkspace,
    row: ProposalRow,
    head: string,
  ): Promise<void> {
    const archived = await workspace.resolve(archiveRefOf(row.number));
    if (archived === null || archived === head) return;
    this.log.error(
      { number: row.number, ref: archiveRefOf(row.number), archived, head },
      "an open proposal's archive ref holds another commit; an admin must resolve it",
    );
    throw archiveTaken(row.number, archived, head);
  }

  /**
   * Applies a close intent a crash left behind, once the branch is gone: the close fields, the
   * event, and the audit of the branch deletion, one event: as the intent's actor over the
   * transport it names, else as the server itself (`actor: null`: an intent without actor,
   * or one stored before intents named the token and transport). A merge's intent first records
   * the target's ref update when the audit log misses it ({@link recordCrashedMerge}).
   */
  private async applyCloseIntent(
    row: ProposalRow,
    intent: CloseIntent,
    head: string,
    mergeCommitOf: () => Promise<string | null>,
  ): Promise<void> {
    const merged = intent.status === "merged";
    // The intent of a merge that moved the target names its commit; older ones only the trailer.
    const mergeCommit = merged ? (intent.commit ?? (await mergeCommitOf())) : null;
    // A merge that never reached the target is no merge: never recorded as one.
    if (merged && mergeCommit === null) {
      throw new Error(`The merge of #${row.number} is not on ${row.targetRef}`);
    }
    await this.finishClose(row, {
      status: intent.status,
      actor: intent.actor,
      reason: intent.reason,
      head,
      at: intent.at,
      mergeCommit,
    });
    if (mergeCommit !== null) await this.recordCrashedMerge(row, intent, mergeCommit);
    await this.audit({
      type: "ref-update",
      actor: intent.auditActor,
      origin: merged ? "merge" : "review",
      ref: row.ref,
      old: head,
      new: null,
      paths: [],
    });
  }

  /**
   * The database half of a close: status, close (or merge) fields and the timeline event, in one
   * transaction. A failure leaves the row open with its close intent, which a merge's retry, the
   * next read or write and the startup reconcile finish; a row closed without its event (no
   * mail, no timeline entry) never happens. The reason loses any U+0000, which no text column
   * holds (an intent stored before the contract refused it stays finishable).
   */
  private async finishClose(
    row: ProposalRow,
    close: {
      readonly status: ClosedStatus;
      readonly actor: string | null;
      readonly reason: string | null;
      readonly head: string;
      readonly at: Date;
      readonly mergeCommit: string | null;
    },
  ): Promise<void> {
    const merged = close.status === "merged";
    const reason = close.reason?.replaceAll("\u0000", "") ?? null;
    await this.db.transaction(async (tx) => {
      await updateProposal(tx, row.number, {
        status: close.status,
        headCommit: close.head,
        updatedAt: close.at,
        ...(merged
          ? { mergedAt: close.at, mergedBy: close.actor, mergeCommit: close.mergeCommit }
          : { closedAt: close.at, closedBy: close.actor, closeReason: reason }),
      });
      await insertEvent(tx, {
        number: row.number,
        type: close.status,
        actor: close.actor,
        data:
          close.status === "declined"
            ? { reason: reason ?? "" }
            : merged && close.mergeCommit !== null
              ? { commit: close.mergeCommit }
              : {},
        at: close.at,
      });
    });
  }

  /**
   * One `process-review-status` event per process whose status a merged proposal's stored
   * `setProcessReviewStatus` operations changed (ADR-0046): the merger as actor, the channel the
   * proposal came through (`channelOfOrigin`). Never rejects; nothing to log without such an
   * operation (an editor, upload or git proposal stores none).
   */
  private async logReviewStatuses(
    row: { readonly number: number; readonly origin: Origin; readonly targetRef: string },
    actor: AuditActor,
    role: Principal["role"],
    commit: string,
    before: { readonly result: { readonly model: CompanyModel } },
    after: { readonly result: { readonly model: CompanyModel } },
    renamedKeys: RenamedKeys,
  ): Promise<void> {
    try {
      const changes = modelReviewStatusChanges(
        before.result.model,
        after.result.model,
        renamedKeys,
      );
      if (changes.length === 0) return;
      await recordReviewStatusChanges(this.recordAudit, this.log, {
        actor: { ...actor, transport: channelOfOrigin(row.origin) },
        role,
        ref: row.targetRef,
        commit,
        changes,
      });
    } catch (error) {
      this.log.error({ err: error, number: row.number }, "review status log failed");
    }
  }

  private async audit(event: RefUpdateEvent): Promise<void> {
    try {
      await this.recordAudit(event);
    } catch (error) {
      this.log.error({ err: error, ref: event.ref }, "audit record failed");
    }
  }

  private async detailOf(record: ProposalRecord): Promise<ProposalDetail> {
    return (await this.detailWithEvents(record)).detail;
  }

  /** The detail and the newest stored event id it was built from (0 without events). */
  private async detailWithEvents(
    record: ProposalRecord,
  ): Promise<{ detail: ProposalDetail; lastEventId: number }> {
    const { number } = record.row;
    const workspace = await this.workspace();
    const [{ head, targetHead }, events, operations, counters] = await Promise.all([
      this.headAndTarget(workspace, record.row),
      loadEvents(this.db, number),
      loadProposalOperationSummaries(this.db, number),
      record.row.status === "merged" ? counterChangesOf(this.db, number) : [],
    ]);
    return {
      detail: {
        ...summaryOf(record, { head, targetHead }),
        description: record.row.description,
        events: timelineOf(events),
        ...(operations.length === 0
          ? {}
          : {
              operations: operations.map(({ commit, summaries, extraPaths }) => ({
                commit,
                summaries: [...summaries],
                extraPaths: [...extraPaths],
              })),
            }),
        ...(counters.length === 0
          ? {}
          : { counterChanges: counters.map((counter) => counter.number) }),
      },
      lastEventId: events.reduce((newest, event) => Math.max(newest, event.row.id), 0),
    };
  }

  private async headOf(workspace: GitWorkspace, row: ProposalRow): Promise<string> {
    const ref = row.status === "open" ? HEADS + row.ref : archiveRefOf(row.number);
    return (await workspace.resolve(ref)) ?? row.headCommit;
  }

  /**
   * The head of an open proposal's branch `proposal/<n>`, or `null` when the branch is gone but
   * the stored head is still in the repository (a close that stopped halfway, until the next
   * write or the startup reconcile finishes it: the caller's `proposal_changed`).
   *
   * @throws ApiProblem `proposal_head_missing` when the branch is gone and so is the stored head
   *   commit (a partial restore the startup reconcile could not repair)
   */
  private async branchHead(workspace: GitWorkspace, row: ProposalRow): Promise<string | null> {
    return (await workspace.resolve(HEADS + row.ref)) ?? (await this.goneBranch(workspace, row));
  }

  /**
   * {@link branchHead} and the head of the proposal's target (`null` when the target branch is
   * gone), both read with one `for-each-ref`.
   */
  private async branchAndTarget(
    workspace: GitWorkspace,
    row: ProposalRow,
  ): Promise<{ readonly head: string | null; readonly targetHead: string | null }> {
    const [branch, targetHead] = await this.withTarget(workspace, HEADS + row.ref, row);
    return { head: branch ?? (await this.goneBranch(workspace, row)), targetHead };
  }

  /**
   * {@link headOf} and the head of the proposal's target (`null` when the target branch is gone),
   * both read with one `for-each-ref`.
   */
  private async headAndTarget(
    workspace: GitWorkspace,
    row: ProposalRow,
  ): Promise<{ readonly head: string; readonly targetHead: string | null }> {
    const ref = row.status === "open" ? HEADS + row.ref : archiveRefOf(row.number);
    const [head, targetHead] = await this.withTarget(workspace, ref, row);
    return { head: head ?? row.headCommit, targetHead };
  }

  /**
   * The commits of the full ref name `ref` and of the proposal's target branch, as
   * `ModelService.resolve` reads the target, with one `for-each-ref` (`GitWorkspace.resolveAll`).
   */
  private async withTarget(
    workspace: GitWorkspace,
    ref: string,
    row: ProposalRow,
  ): Promise<[string | null, string | null]> {
    const target = fullRefName(row.targetRef);
    const [head = null, targetHead = null] = await workspace.resolveAll(
      target === null ? [ref] : [ref, target],
    );
    return [head, targetHead];
  }

  /**
   * What {@link branchHead} answers for a branch that is gone: `null` while the stored head is
   * still in the repository, else `proposal_head_missing`.
   */
  private async goneBranch(workspace: GitWorkspace, row: ProposalRow): Promise<null> {
    if ((await workspace.resolve(row.headCommit)) === null) {
      throw headMissing(row.number, row.headCommit);
    }
    return null;
  }

  private async requireNotPendingInterview(number: number): Promise<void> {
    const [pending] = await this.db
      .select({ id: interviewSubmissionAttempts.id })
      .from(interviewSubmissionAttempts)
      .where(
        and(
          eq(interviewSubmissionAttempts.proposalNumber, number),
          ne(interviewSubmissionAttempts.state, "completed"),
        ),
      );
    if (pending) throw new ApiProblem("proposal_not_found", `No proposal #${number}`);
  }

  private async requireRecord(number: number, includePending = false): Promise<ProposalRecord> {
    const record = await loadProposal(this.db, number);
    if (!includePending) await this.requireNotPendingInterview(number);
    if (record === null) throw new ApiProblem("proposal_not_found", `No proposal #${number}`);
    return record;
  }

  /**
   * The open proposal `number`, for a write under its lock. A merge that moved the target but
   * whose close did not finish is finished first ({@link finishMergedClose}), so such a
   * proposal answers as merged: never declined, withdrawn, merged again or changed. A merge on the
   * target whose close cannot be finished now (a git error, a moved branch) is refused the same way
   * and left for a later write, the startup reconcile or an admin. Then the writes whose records
   * failed after the branch moved are finished ({@link requireWritesFinished}); while that fails,
   * the write is refused, so no newer state is recorded over an older pending write.
   *
   * @throws ApiProblem `proposal_not_found`, `proposal_not_open`
   */
  private async requireOpen(number: number): Promise<ProposalRecord> {
    const record = await this.requireRecord(number);
    if (record.row.status !== "open") return requireStatusOpen(record);
    if (await this.finishMergedClose(record.row)) {
      return requireStatusOpen(await this.requireRecord(number));
    }
    return (await this.requireWritesFinished(record.row))
      ? requireStatusOpen(await this.requireRecord(number))
      : record;
  }

  /**
   * Before any change of an open proposal under its lock (a commit, refresh, follow, close or
   * merge, a comment or Rückfrage, its texts, a push): the writes whose records failed after the
   * branch moved are finished ({@link finishWriteIntents}). While that fails, the change is
   * refused with the repair's error (503 `service_unavailable` while the database is down) and
   * nothing of it is written: no newer state (a head, a review state, a close) is ever recorded
   * while an older write is pending, so finishing it later never meets one. Returns whether it
   * finished one.
   */
  private async requireWritesFinished(row: ProposalRow): Promise<boolean> {
    if (row.status !== "open") return false;
    try {
      const [push] = await this.db
        .select()
        .from(proposalPushIntents)
        .where(eq(proposalPushIntents.branch, row.ref));
      const pushed = push !== undefined && (await this.recoverPush(push, true));
      return (await this.finishWriteIntents(row)) || pushed;
    } catch (error) {
      this.log.error(
        { number: row.number, err: error },
        "could not finish a proposal write; the change is refused",
      );
      throw error;
    }
  }

  /**
   * Records a write's intent before it moves the branch of `row` from `write.parent` to
   * `write.commit` (`proposal_write_intents`): the actor, token and transport of `acting`, and
   * what the write's records need. {@link storeWrite} removes it with those records.
   */
  private async recordWriteIntent(
    row: ProposalRow,
    acting: Acting,
    at: Date,
    write: {
      readonly kind: WriteKind;
      readonly parent: string;
      readonly commit: string;
      readonly data: Omit<WriteIntentData, "tokenId" | "transport">;
    },
  ): Promise<WriteIntent> {
    const data: WriteIntentData = {
      ...write.data,
      tokenId: acting.principal.tokenId,
      transport: acting.transport,
    };
    const id = await insertWriteIntent(this.db, {
      number: row.number,
      kind: write.kind,
      parent: write.parent,
      commit: write.commit,
      actor: acting.principal.userId,
      data: { ...data },
      createdAt: at,
    });
    return { id, number: row.number, ...write, actor: acting.principal.userId, at, data };
  }

  /** Removes the intent of a write whose branch did not move (a lost compare-and-swap). */
  private async dropWriteIntent(intent: WriteIntent): Promise<void> {
    try {
      await deleteWriteIntent(this.db, intent.id);
    } catch (error) {
      // Left behind, it is dropped by the next read or write: its commit is not on the branch.
      this.log.error({ number: intent.number, err: error }, "removing a write intent failed");
    }
  }

  /**
   * The records of a write whose branch moved, in one transaction that also removes its intent:
   * an append's operations, the event (`committed` with the origin, or `refreshed`) as the
   * intent's actor at the intent's time, and what `owns` grants: with `head`, the row's head, scope,
   * a refresh's base, a follow's base and source head; with `review` too, the review-state reset
   * and the time. A finished intent owns less when newer state was recorded since
   * ({@link finishWriteIntents}): it never rewinds the head or undoes a later Rückfrage.
   */
  private async storeWrite(
    intent: WriteIntent,
    scope: ProposalScope,
    owns: { readonly head: boolean; readonly review: boolean } = { head: true, review: true },
    /** A finished write's `app_commits` row (an append's or refresh's commit), restored with it. */
    appCommit?: AppCommit,
  ): Promise<void> {
    const { data, commit, number } = intent;
    await this.db.transaction(async (tx) => {
      if (appCommit !== undefined) await databaseAppCommits(tx)(appCommit);
      if (intent.kind === "append" && data.operations !== undefined) {
        await insertProposalOperations(tx, number, commit, data.operations);
      }
      if (owns.head) {
        await updateProposal(tx, number, {
          headCommit: commit,
          departments: scope.departments,
          touchesCatalog: scope.touchesCatalog,
          ...(owns.review
            ? { updatedAt: intent.at, ...(data.resetReview ? { reviewState: null } : {}) }
            : {}),
          ...(intent.kind === "refresh" && data.targetHead !== undefined
            ? { baseCommit: data.targetHead }
            : {}),
          ...(intent.kind === "follow" && data.base !== undefined
            ? { baseCommit: data.base, sourceHead: commit }
            : {}),
        });
      }
      await insertEvent(tx, {
        number,
        type: intent.kind === "refresh" ? "refreshed" : "committed",
        actor: intent.actor,
        data:
          intent.kind === "refresh"
            ? { commit, targetHead: data.targetHead, resolved: data.resolved === true }
            : { commit, origin: data.origin },
        at: intent.at,
      });
      await deleteWriteIntent(tx, intent.id);
    });
  }

  /** {@link finishWriteIntents}, a failure logged: whether it finished one. */
  private async finishWriteIntentsSafely(row: ProposalRow): Promise<boolean> {
    try {
      return await this.finishWriteIntents(row);
    } catch (error) {
      this.log.error({ number: row.number, err: error }, "could not finish a proposal write");
      return false;
    }
  }

  /**
   * Finishes the writes of open proposal `row` whose records failed after the branch moved
   * (`proposal_write_intents` left behind: an append, a refresh or a follow), oldest first, under
   * the proposal's lock (every write, read and listing that finds one takes it, as for a merge's
   * close; the startup reconcile runs before the server listens). An intent whose commit is on
   * the branch gets its records from the intent ({@link storeWrite}: the actor, the operations,
   * the review-state reset, the event at the write's time, an append's or refresh's
   * `app_commits` row), the ref update's audit event as the
   * actor's when the log misses it, and the change summary as the write stores it. One whose
   * commit the branch never reached (a lost compare-and-swap, a process stopped before the ref
   * moved) is removed. Returns whether it finished one.
   */
  private async finishWriteIntents(row: ProposalRow): Promise<boolean> {
    if (row.status !== "open") return false;
    const stored = await loadWriteIntents(this.db, row.number);
    if (stored.length === 0) return false;
    const workspace = await this.workspace();
    const tip = await workspace.resolve(HEADS + row.ref);
    // Older versions could leave multiple intents on the same branch. Follow the stored
    // transitions backwards from its current tip, so replay can advance through that chain
    // without replacing a newer recorded head or adopting a separate, unrecorded write.
    const tipChain = new Set<number>();
    let at = tip;
    for (const entry of [...stored].reverse()) {
      if (entry.commit !== at) continue;
      tipChain.add(entry.id);
      at = entry.parent;
    }
    let current = row;
    let finished = false;
    for (const entry of stored) {
      const intent = writeIntentOf(entry);
      const reached =
        tip !== null &&
        (intent.commit === tip || (await this.isEarlierHead(workspace, intent.commit, tip)));
      if (!reached) {
        await deleteWriteIntent(this.db, intent.id);
        this.log.warn(
          { number: row.number, commit: intent.commit },
          "removed a write intent whose commit never reached the branch",
        );
        continue;
      }
      // The commit the app wrote (an append's, a refresh's) is the app's again in `app_commits`,
      // which `commitFiles`/`commitMerge` write after the ref moved: a stop right after the ref
      // update left it out, and the review and the compare read renames only from app commits.
      const appCommit: AppCommit | undefined =
        intent.kind === "follow"
          ? undefined
          : {
              commit: intent.commit,
              origin: intent.data.origin,
              ref: current.ref,
              pathCount: (await workspace.changedPaths(intent.parent, intent.commit)).length,
            };
      // What the intent owns: the head only for an intent on the chain to the branch tip, while
      // the row names the head it started from or an older one on its history (a push whose
      // records failed left the row behind; no newer head is ever rewound), the review state and
      // the time only while nothing changed the row after it (a later Rückfrage stays).
      const head =
        tipChain.has(intent.id) &&
        (current.headCommit === intent.parent ||
          (await this.isEarlierHead(workspace, current.headCommit, intent.parent)));
      const owns = {
        head,
        review: head && current.updatedAt.getTime() <= intent.at.getTime(),
      };
      if (!owns.head || !owns.review) {
        this.log.warn(
          { number: row.number, commit: intent.commit, tip, recorded: current.headCommit },
          "a proposal write finished late: newer state kept",
        );
      }
      await this.storeWrite(
        intent,
        await this.intentScope(workspace, current, intent),
        owns,
        appCommit,
      );
      await this.auditWriteIntent(workspace, current, intent);
      this.log.warn(
        { number: row.number, commit: intent.commit, kind: intent.kind },
        "finished a proposal write whose records had failed",
      );
      finished = true;
      current = (await loadProposal(this.db, row.number))?.row ?? current;
      const summary =
        intent.kind === "follow" ||
        (intent.kind === "append" && intent.data.operations === undefined) ||
        (await hasProposalChangeSummary(this.db, row.number));
      if (summary) await this.storeChangeSummary(current);
    }
    return finished;
  }

  /** The scope a finished write stores ({@link finishWriteIntents}), as the write computes it. */
  private async intentScope(
    workspace: GitWorkspace,
    row: ProposalRow,
    intent: WriteIntent,
  ): Promise<ProposalScope> {
    const { commit, data } = intent;
    let from: string | null;
    if (intent.kind === "refresh") from = data.targetHead ?? row.baseCommit;
    else if (intent.kind === "follow") from = data.base ?? row.baseCommit;
    else {
      const targetHead = await workspace.resolve(HEADS + row.targetRef);
      from = targetHead === null ? row.baseCommit : await workspace.mergeBase(targetHead, commit);
    }
    const paths = (await workspace.changedPaths(from, commit)).map((entry) => entry.path);
    return this.storedScope(
      row,
      paths,
      commit,
      intent.kind === "append" && data.operations !== undefined ? [data.operations] : [],
    );
  }

  /**
   * The audit event of a finished write's ref update, as the intent's actor over its transport,
   * when the log misses it (`commitFiles`, `commitMerge` and a follow record it right after the
   * ref moved). Never throws.
   */
  private async auditWriteIntent(
    workspace: GitWorkspace,
    row: ProposalRow,
    intent: WriteIntent,
  ): Promise<void> {
    try {
      if (await this.refUpdateRecorded(row.ref, intent.commit)) return;
      const paths =
        intent.kind === "follow" ? [] : await workspace.changedPaths(intent.parent, intent.commit);
      await this.audit({
        type: "ref-update",
        actor: {
          userId: intent.actor,
          tokenId: intent.data.tokenId,
          transport: intent.data.transport,
        },
        origin: intent.data.origin,
        ref: row.ref,
        old: intent.parent,
        new: intent.commit,
        paths: paths.map((entry) => entry.path).sort(),
      });
    } catch (error) {
      this.log.error({ number: row.number, err: error }, "recording a finished write failed");
    }
  }

  /** The answer of a merge: the merged proposal and its merge commit. */
  private async mergedAnswer(
    number: number,
    head: string,
    commit: string,
  ): Promise<MergedProposal> {
    return {
      proposal: summaryOf(await this.requireRecord(number), { head, targetHead: commit }),
      commit,
    };
  }

  /**
   * The merge's one retry of its close, under the proposal's lock the merge holds: whether
   * {@link finishMergedClose} finished it now. A row a failed database write left closed, a failed
   * retry or one that throws answers `false` (logged), so the merge answers its first error.
   */
  private async retryMergedClose(number: number): Promise<boolean> {
    try {
      const { row } = await this.requireRecord(number);
      return row.status === "open" && (await this.finishMergedClose(row));
    } catch (error) {
      this.log.error({ number, err: error }, "retrying a merge's close failed");
      return false;
    }
  }

  /**
   * The record for a read ({@link read}, {@link reviewHeads}, {@link conflicts},
   * {@link previewRefresh}), with a half-done merge finished: an open proposal whose
   * newest close intent is a merge's is finished under its lock ({@link finishMergeLocked}) and
   * read again. One query outside the lock decides, so a read of any other proposal never waits
   * for a write to it.
   */
  private async finishMergeOnRead(record: ProposalRecord): Promise<ProposalRecord> {
    const { number } = record.row;
    if (record.row.status !== "open") return record;
    const [event, writes] = await Promise.all([
      loadLatestCloseIntent(this.db, number),
      loadWriteIntents(this.db, number),
    ]);
    const merged = event !== null && closeIntentOf(event).status === "merged";
    if (!merged && writes.length === 0) return record;
    return this.finishMergeLocked(number);
  }

  /**
   * Before a listing ({@link list}, {@link activity}, {@link refLabels}): every open proposal
   * whose newest close intent is a merge's is finished first ({@link finishMergeLocked}), so the
   * listing reads it merged, never open or awaiting review. One query finds them
   * (`openProposalsWithMergedIntent`); only those take their lock and run git, so a listing with no
   * half-done merge (the usual case) costs that query alone. Finished here rather than in the
   * background: the answer is the proposal as it ended (merged, or open while its close cannot
   * finish, as {@link read} answers it), nothing runs on after the response, and a merge in flight
   * is waited for as on a read.
   *
   * A proposal whose finish failed ({@link finishMergeLocked}) is skipped for
   * {@link STUCK_CLOSE_LIST_BACKOFF_MS} after its last failure: the listings are polled, so
   * a close that stays stuck would take the lock and run git on every poll. A failure is a thrown
   * one, or a merged intent left in place without the branch and the archive ref or the merge
   * commit. It stays listed open meanwhile; a read or write of it, the startup reconcile
   * or an admin's action still try at once.
   * The proposals the query no longer finds are forgotten.
   */
  private async finishMergesOnList(): Promise<void> {
    const [merges, writes] = await Promise.all([
      openProposalsWithMergedIntent(this.db),
      openProposalsWithWriteIntent(this.db),
    ]);
    const numbers = [...new Set([...merges, ...writes])].sort((a, b) => a - b);
    const listed = new Set(numbers);
    for (const number of this.stuckCloses.keys()) {
      if (!listed.has(number)) this.stuckCloses.delete(number);
    }
    for (const number of numbers) {
      const failedAt = this.stuckCloses.get(number);
      if (failedAt !== undefined) {
        // A clock set back retries at once rather than waiting for it to catch up.
        const since = this.now().getTime() - failedAt;
        if (since >= 0 && since < STUCK_CLOSE_LIST_BACKOFF_MS) continue;
      }
      await this.finishMergeLocked(number);
    }
  }

  /**
   * Finishes proposal `number`'s half-done merge under its lock ({@link finishMergedClose}) and
   * returns the record as it is then. A merge in flight (its intent written, the target moving) is
   * waited for and then read as it ended. A close that cannot finish now (`stuck`, a git or
   * database error, or `unfinished`: no branch, and no archive ref or no merge commit) is
   * logged and the proposal read as stored, open: the next read or write, the startup reconcile or
   * an admin finishes it. The failure is kept for the listings' backoff
   * ({@link finishMergesOnList}); a run of failures logs a warn at its first and info after,
   * until a try goes through.
   */
  private async finishMergeLocked(number: number): Promise<ProposalRecord> {
    return this.lock.run(String(number), async () => {
      const current = await this.requireRecord(number);
      if (current.row.status !== "open") return current;
      let failed = false;
      try {
        if ((await this.closeMergedIntent(current.row)) === "unfinished") {
          failed = true;
          this.noteStuckClose(
            number,
            {},
            "could not finish a merge's close: its branch is gone, and its archive ref or merge commit too; an admin must resolve it",
          );
        }
      } catch (error) {
        failed = true;
        this.noteStuckClose(number, { err: error }, "could not finish a merge's close");
      }
      // Then a write whose records failed ({@link finishWriteIntents}).
      const after = await this.requireRecord(number);
      if (after.row.status === "open") {
        try {
          await this.finishWriteIntents(after.row);
        } catch (error) {
          failed = true;
          this.noteStuckClose(number, { err: error }, "could not finish a proposal write");
        }
      }
      if (!failed) this.stuckCloses.delete(number);
      return this.requireRecord(number);
    });
  }

  /**
   * Keeps a failed finish of proposal `number`'s close for the listings' backoff and logs
   * it: `warning` at the first failure of a run, then `still could not finish a merge's close`
   * at info.
   */
  private noteStuckClose(number: number, fields: Record<string, unknown>, warning: string): void {
    const first = !this.stuckCloses.has(number);
    this.stuckCloses.set(number, this.now().getTime());
    if (first) this.log.warn({ number, ...fields }, warning);
    else this.log.info({ number, ...fields }, "still could not finish a merge's close");
  }

  /**
   * Finishes the close of a merge that moved the target and then failed (the archive ref, the
   * branch deletion or a database write), so the proposal need not wait for the startup
   * reconcile: the open proposal's newest close intent is a merge's. With the branch, as the
   * reconcile's (f) ({@link finishCrashedMerge}: the merge commit on the target with the branch
   * head as its second parent; an intent that never reached git is removed). Without the branch
   * (a database write failed after git), as the reconcile's (b): the archive ref holds the merge
   * commit's second parent, and the intent is applied. Only under the proposal's lock: a merge in
   * flight writes its intent before the target moves. Returns whether the proposal is now merged
   * ({@link closeMergedIntent} says how it stayed open).
   *
   * @throws ApiProblem `proposal_not_open` when the merge is on the target but its close cannot
   *   finish now, so no decline, withdraw, append or comment goes on over it
   */
  private async finishMergedClose(row: ProposalRow): Promise<boolean> {
    return (await this.closeMergedIntent(row)) === "merged";
  }

  /**
   * {@link finishMergedClose}, with how an open proposal stayed open: `none` when no merged intent
   * is left to finish (none was newest, or its merge never reached git and the intent was
   * removed), `unfinished` when the merged intent stays without the branch and without the
   * archive ref or the merge commit: every listing would find it again.
   */
  private async closeMergedIntent(row: ProposalRow): Promise<MergedClose> {
    // The newest close intent is enough: a merge that reached the target always holds it.
    // Only `merge` and `close` write intents, each under this lock and after `requireOpen` ran this
    // method. With a merged intent newest, this method finishes the merge (the write then answers
    // `proposal_not_open`), throws (`stuck`, or a failed removal), removes an intent whose merge
    // never reached git (no commit named, no trailer on the target), or returns false without the
    // branch, and then `merge` and `close` stop before their intent (`proposal_changed`; 404
    // `proposal_head_missing` when the stored head commit is gone too, `branchHead`, for a merge
    // and for a close). So no intent is ever written over a merged intent that landed: a
    // stale decline or withdraw (a refused close whose intent removal failed) is only followed by
    // newer intents, and a later merge's intent is the newest again. The reconcile runs before the
    // server listens, on the same data, so its newest intent is enough too.
    const event = await loadLatestCloseIntent(this.db, row.number);
    if (event === null) return "none";
    const intent = closeIntentOf(event);
    if (intent.status !== "merged") return "none";
    const stuck = () =>
      new ApiProblem("proposal_not_open", `#${row.number} is merged; its close did not finish`);
    const workspace = await this.workspace();
    const mergeCommitOf = async () => {
      const targetHead = await workspace.resolve(HEADS + row.targetRef);
      return targetHead === null
        ? null
        : workspace.findTrailer([targetHead], PROPOSAL_TRAILER, String(row.number));
    };
    const branchHead = await workspace.resolve(HEADS + row.ref);
    if (branchHead !== null) {
      const outcome = await this.finishCrashedMerge(
        workspace,
        row,
        branchHead,
        event,
        mergeCommitOf,
      );
      if (outcome === "stuck") throw stuck();
      return outcome === "finished" ? "merged" : "none";
    }
    const archived = await workspace.resolve(archiveRefOf(row.number));
    const mergeCommit = intent.commit ?? (await mergeCommitOf());
    if (archived === null || mergeCommit === null) return "unfinished";
    if ((await workspace.readCommit(mergeCommit))?.parents[1] !== archived) {
      this.log.error(
        { number: row.number, commit: mergeCommit },
        "an open proposal's archive ref is not its merge's; an admin must resolve it",
      );
      throw stuck();
    }
    await this.applyCloseIntent(row, { ...intent, commit: mergeCommit }, archived, mergeCommitOf);
    this.log.warn({ number: row.number, commit: mergeCommit }, "finished a merge's close");
    return "merged";
  }
}

/**
 * How finishing a merge's close went ({@link ProposalService.finishCrashedMerge}): `finished`,
 * `none` (no merge reached git; its intent was removed) or `stuck` (the merge commit is on the
 * target, but its close could not finish).
 */
type MergeFinish = "finished" | "none" | "stuck";

/**
 * How {@link ProposalService.closeMergedIntent} left an open proposal: `merged` now, `none` (no
 * merged intent left to finish) or `unfinished` (its merged intent stays, without the branch and
 * without the archive ref or the merge commit).
 */
type MergedClose = "merged" | "none" | "unfinished";

/** The proposal writes that record an intent before they move the branch. */
type WriteKind = "append" | "refresh" | "follow";

/** What a write intent's `data` holds: what the write's records need besides its commits. */
interface WriteIntentData {
  /** The event's origin (a refresh: `merge`, also the audit's). */
  readonly origin: Origin;
  readonly tokenId: string | null;
  readonly transport: Transport;
  /** The write is the creator's: it resets a 'Rueckfrage' (`changes_requested`). */
  readonly resetReview: boolean;
  /** An append's operations, stored with its commit. */
  readonly operations?: StoredOperations;
  /** A refresh's target head (the new base) and whether it resolved conflicts. */
  readonly targetHead?: string;
  readonly resolved?: boolean;
  /** A follow's new base. */
  readonly base?: string;
}

/** A proposal write's intent ({@link ProposalService.recordWriteIntent}). */
interface WriteIntent {
  readonly id: number;
  readonly number: number;
  readonly kind: WriteKind;
  readonly parent: string;
  readonly commit: string;
  readonly actor: string;
  readonly at: Date;
  readonly data: WriteIntentData;
}

/** A stored write intent as the service reads it. */
function writeIntentOf(row: WriteIntentRow): WriteIntent {
  const data = row.data as Record<string, unknown>;
  const text = (value: unknown) => (typeof value === "string" ? value : undefined);
  const operations = data.operations as StoredOperations | null | undefined;
  const targetHead = text(data.targetHead);
  const base = text(data.base);
  return {
    id: row.id,
    number: row.number,
    kind: row.kind,
    parent: row.parent,
    commit: row.commit,
    actor: row.actor,
    at: row.createdAt,
    data: {
      origin: data.origin as Origin,
      tokenId: text(data.tokenId) ?? null,
      transport: data.transport as Transport,
      resetReview: data.resetReview === true,
      ...(operations === undefined || operations === null ? {} : { operations }),
      ...(targetHead === undefined ? {} : { targetHead }),
      ...(typeof data.resolved === "boolean" ? { resolved: data.resolved } : {}),
      ...(base === undefined ? {} : { base }),
    },
  };
}

/**
 * The record if its proposal is open.
 *
 * @throws ApiProblem `proposal_not_open`
 */
function requireStatusOpen(record: ProposalRecord): ProposalRecord {
  if (record.row.status !== "open") {
    throw new ApiProblem("proposal_not_open", `#${record.row.number} is ${record.row.status}`);
  }
  return record;
}
