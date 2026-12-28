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
  type InvalidChangesReason,
  type MergeConflictDetails,
  type MixedImportProposalDetails,
  type Origin,
  PROPOSAL_EDITABLE_FIELDS,
  PROPOSAL_REDACTABLE_FIELDS,
  PROPOSAL_REDACTED_TEXT,
  PROPOSALS_PAGE_MAX,
  type ProposalActivity,
  type ProposalApproval,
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
  type SessionUser,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  diff,
  type ElementKey,
  type MovedPaths,
  type RenamedKeys,
} from "@c4visual/model";
import {
  type ChangedPath,
  type GitWorkspace,
  type Signature,
  WorkspaceError,
} from "@c4visual/workspace";
import { eq } from "drizzle-orm";
import type {
  InterviewSubmissionExecution,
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
import { departmentKeyUsers, hasOtherKeyUser } from "../auth/department-keyusers.ts";
import {
  authorizeChange,
  type MaintainedByChange,
  type Principal,
  requireRest,
  requireReviewer,
  TOKEN_SCOPES,
  type Transport,
} from "../auth/permissions.ts";
import { refusalDetails, refusalMessage } from "../auth/refusal-messages.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import { proposalPushIntents } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { workspacePaths } from "../model/documents.ts";
import { fullRefName, type ModelService, type OverlayCompile } from "../model/model-service.ts";
import {
  type AuditActor,
  type RecordAudit,
  type RefUpdateEvent,
  recordAuditSafely,
} from "../write/audit.ts";
import { caseTwinOf, caseTwinProblem } from "../write/case-twins.ts";
import { requireGate } from "../write/gate.ts";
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
import { PROPOSAL_TRAILER } from "../write/trailers.ts";
import {
  ApprovalAnswers,
  type ApprovalQuestion,
  approverOf,
  type KeptAnswer,
  proposalApprovalOf,
} from "./approval-answers.ts";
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
import { type ConflictAnswer, ConflictCheck } from "./conflict-check.ts";
import {
  archiveRefOf,
  authorize,
  HEADS,
  type HeldProposal,
  namedPaths,
  ProposalCore,
  type ProposalLog,
  type ProposalPorts,
  parseOrBadRequest,
  proposalChanged,
  requireStatusOpen,
} from "./core.ts";
import { planCounterChange } from "./counter-change.ts";
import {
  type DocumentDecision,
  documentApprovalAt,
  documentApprovalOf,
} from "./document-approval.ts";
import { type InterviewCreate, InterviewSubmissions } from "./interview-submission.ts";
import type { KeyedLock, KeyWait } from "./keyed-lock.ts";
import { proposalScope, scopeOf } from "./paths.ts";
import type { ProposalPushKind, ProposalPushPlan } from "./push-plan.ts";
import {
  type ClosedStatus,
  closeIntentOf,
  ProposalRecovery,
  type ReconcileReport,
  type WriteIntent,
} from "./recovery.ts";
import {
  type PlannedRefreshMerge,
  planRefreshMerge,
  type RefreshHeads,
  refreshConflicts,
  refreshPreviewOf,
} from "./refresh.ts";
import {
  changesBetween,
  headMissing,
  mergeOf,
  onlyDocuments,
  proposalMoves,
  proposalRenamedKeys,
  type ReviewHeads,
  reviewProposal,
} from "./review.ts";
import { ReviewCache, type ReviewCacheStats, reviewCacheKey } from "./review-cache.ts";
import {
  countActivity,
  counterChangesOf,
  countProposalsByStatus,
  deleteEvent,
  deleteProposal,
  documentsOnlyAmong,
  findProposalRequest,
  hasProposalChangeSummary,
  insertEvent,
  insertProposal,
  insertProposalOperations,
  listProposalRecords,
  loadEvents,
  loadLatestCloseIntent,
  loadListRowFacts,
  loadProposal,
  loadProposalByRef,
  loadProposalOperationSummaries,
  loadProposalOperations,
  markProposalRead,
  newestProposalFromScenario,
  openProposalRefs,
  openProposalsFromScenario,
  type ProposalRecord,
  type ProposalRow,
  type StoredOperations,
  summaryOf,
  timelineOf,
  updateEventData,
  updateProposal,
  wordImportOf,
} from "./store.ts";

// The one writer of proposal branches and their archive refs (ADR-0023 "One writer"). REST
// routes, uploads, the editor's "Als Vorschlag speichern", forms, review actions, MCP
// `propose_change`, git pushes and the interview all create and extend proposals here. Git
// goes through GitWorkspace, compiles and commits through ModelService.

export { archiveRefOf, type ProposalLog } from "./core.ts";
export { type ReconcileReport, STUCK_CLOSE_LIST_BACKOFF_MS } from "./recovery.ts";

export interface ProposalServiceOptions extends ProposalPorts {
  /** Limits of a change set; default `FILE_CHANGES_LIMITS` (the app passes `C4V_UPLOAD_*`). */
  readonly limits?: FileChangesLimits;
  /** How long a list waits for its merge checks; default `CONFLICT_CHECK_WAIT_MS`, `Infinity` for all of them (tests). */
  readonly conflictWaitMs?: number;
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
  /**
   * What the request was, stored in the commit's event with the commit's other records, so that the caller
   * recognizes a request it has done already (as `ProposalRequest.hash` on create). Never shown.
   */
  readonly request?: string | undefined;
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
  /** The merge commit's author: who merges. */
  readonly author: Signature;
  readonly number: number;
  /** The proposal head the Expert reviewed (compare-and-swap: `proposal_changed`). */
  readonly expectedHead: string;
  /** The target head the Expert reviewed (compare-and-swap: `ref_changed`). */
  readonly expectedTargetHead: string;
  /** Default: the title and a line naming the proposal. The trailers are appended. */
  readonly message?: string | undefined;
  /**
   * Set when several proposals of a Word import are merged in one go (`mergeImportProposals`): only one of this
   * import that holds nothing but documents, since nobody opened its review (`proposal_not_found`, `conflict` with
   * `MixedImportProposalDetails`).
   */
  readonly wordImport?: string | undefined;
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

/** The lock key of a proposal target (`ProposalService.holdTarget`); numbers and pushes have theirs. */
const targetKey = (ref: string) => `target:${ref}`;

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
  requireRest(transport, "A counter-change is proposed over REST only");
  requireReviewer(principal, "Only Experts and admins propose a counter-change");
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

/**
 * Change proposals (ADR-0023): create, add commits, read, list, withdraw and decline, the
 * comment thread (with anchors and the Rückfrage review state) and the startup reconcile. Every
 * git write is authorized with `authorizeChange` and gated ("no new errors", ADR-0021); the
 * writes of one proposal run one after another. The one public writer; two parts it owns do the
 * recovery of half-done writes ({@link ProposalRecovery}) and the interview's submission
 * ({@link InterviewSubmissions}), on what all three share ({@link ProposalCore}).
 */
/** An open proposal as the list of what waits needs it. */
export interface OpenForApproval {
  readonly row: ProposalRow;
  readonly author: SessionUser;
  /** Who decides on it; `undefined` while nothing is known. */
  readonly answer: KeptAnswer | undefined;
  /** Whether `answer` is for the present heads; else the new one is being worked out. */
  readonly current: boolean;
  /** All it changes are documents, as far as is known. */
  readonly aboutDocuments: boolean;
  /** Who asked the open Rückfrage, and when. */
  readonly question: { readonly by: SessionUser; readonly at: string } | undefined;
}

/** Open proposals looked at for the list of what waits: far more than any install has open. */
const OPEN_PROPOSALS_MAX = 2000;

const questionOf = (row: ProposalRow, branches: ReadonlyMap<string, string>): ApprovalQuestion => ({
  row,
  head: branches.get(row.ref) ?? row.headCommit,
  targetHead: branches.get(row.targetRef) ?? null,
});

export class ProposalService {
  private readonly core: ProposalCore;
  private readonly interviews: InterviewSubmissions;
  private readonly recovery: ProposalRecovery;
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly models: ModelService;
  private readonly workspace: () => Promise<GitWorkspace>;
  private readonly limits: FileChangesLimits;
  private readonly recordAudit: RecordAudit;
  private readonly log: ProposalLog;
  private readonly lock: KeyedLock;
  /** The list's "Konflikt" outcomes, cached by both heads. */
  private readonly conflictCheck: ConflictCheck;
  /** The reviews, cached by both heads, the status and the app's commits. */
  private readonly reviews = new ReviewCache();
  /** Who approves each open proposal, as clients are told (ADR-0051). */
  private readonly approvals: ApprovalAnswers;

  constructor(options: ProposalServiceOptions) {
    this.core = new ProposalCore(options);
    this.db = this.core.db;
    this.now = this.core.now;
    this.models = this.core.models;
    this.workspace = this.core.workspace;
    this.limits = options.limits ?? FILE_CHANGES_LIMITS;
    this.recordAudit = this.core.recordAudit;
    this.log = this.core.log;
    this.lock = this.core.lock;
    this.conflictCheck = new ConflictCheck({
      waitMs: options.conflictWaitMs,
      onError: (error) => this.log.warn({ err: error }, "merge check of a proposal failed"),
    });
    this.approvals = new ApprovalAnswers(this.core);
    this.recovery = new ProposalRecovery(this.core);
    this.interviews = new InterviewSubmissions(this.core, (input, interview) =>
      this.createInternal(input, interview),
    );
  }

  /** Waits until every asked question of who approves a proposal is answered: for tests. */
  approvalsSettled(): Promise<void> {
    return this.approvals.idle();
  }

  /**
   * The open proposals that a list of what waits is made of (#573), oldest first, each with who decides on it as far as that is known
   * (`ApprovalAnswers.latest`): one listing of the branches, no compile and no merge.
   */
  async openForApproval(): Promise<OpenForApproval[]> {
    await this.recovery.finishMergesOnList();
    const records = await listProposalRecords(this.db, {
      status: ["open"],
      limit: OPEN_PROPOSALS_MAX,
    });
    if (records.length === 0) return [];
    const branches = await this.branchHeads();
    const [latest, facts] = await Promise.all([
      this.approvals.latest(records.map(({ row }) => questionOf(row, branches))),
      loadListRowFacts(
        this.db,
        records.map(({ row }) => row).filter(({ reviewState }) => reviewState !== null),
      ),
    ]);
    return records
      .map((record): OpenForApproval => {
        const { row } = record;
        const { answer, current = false } = latest.get(row.number) ?? {};
        return {
          row,
          author: record.createdBy,
          answer,
          current,
          aboutDocuments: record.aboutDocuments || approverOf(answer) !== undefined,
          question: facts.changesRequests.get(row.number),
        };
      })
      .reverse();
  }

  /** Who decides on the open proposals `rows` at their present heads, for the mails: one still being worked out is absent. */
  async decided(rows: readonly ProposalRow[]): Promise<ReadonlyMap<number, KeptAnswer>> {
    if (rows.length === 0) return new Map();
    const branches = await this.branchHeads();
    return this.approvals.decided(rows.map((row) => questionOf(row, branches)));
  }

  /** A branch moved: the answers of the open proposals are worked out again soon, whether or not somebody looks. */
  refsMoved(): void {
    this.approvals.refsMoved(() => this.openForApproval());
  }

  private async branchHeads(): Promise<ReadonlyMap<string, string>> {
    const branches = await (await this.workspace()).listBranches();
    return new Map(branches.map(({ name, commit }) => [name, commit]));
  }

  /** Stops the work in the background and waits for what is under way. */
  async stop(): Promise<void> {
    await Promise.all([this.approvals.stop(), this.conflictCheck.stop()]);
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
    requireRest(transport, "A scenario is proposed over REST only");
    requireReviewer(principal, "Only Experts and admins propose a scenario for main");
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
      authorize(principal, { action: "propose", target, paths, transport });
      const scope = scopeOf(paths);
      for await (const number of this.core.freeNumbers(workspace, branches)) {
        const ref = `proposal/${number}`;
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
        await this.core.audit(refUpdate(input, "scenario", ref, null, head));
        this.log.info({ number, commit: head }, "proposal created from a scenario");
        const record = await this.core.requireRecord(number);
        await this.core.storeChangeSummary(record.row);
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
   * The write intent goes first ({@link ProposalRecovery.recordWriteIntent}): a follow whose
   * transaction failed is finished from it by the next read or write or the startup reconcile
   * ({@link ProposalRecovery.finishWriteIntents}), and the same follow sent again (the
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
    requireRest(transport, "A scenario's proposal follows it over REST only");
    requireReviewer(principal, "Only Experts and admins move a scenario's proposal");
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
    return this.core.hold(number, async (held) => {
      // A follow whose records failed after the branch moved is finished here first.
      const { row } = await this.recovery.requireOpen(held);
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
        (await this.core.isEarlierHead(workspace, input.expectedProposalHead, head));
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
      authorize(principal, { action: "propose", target: row.targetRef, paths, transport });
      if (again) return summaryOf(await this.core.requireRecord(row.number), { head, targetHead });
      // Everything the records need before the branch moves, so nothing but the database write
      // itself can fail between the ref update and its records.
      const scope = await this.core.storedScope(row, paths, scenarioHead);
      const now = new Date();
      // The intent first: a failure after the branch moved is finished from it.
      const intent = await this.recovery.recordWriteIntent(held, input, now, {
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
      if (moved.status !== "moved") await this.recovery.dropWriteIntent(intent);
      if (moved.status === "conflict") throw proposalChanged(row.number, head, moved.actual);
      // Checked above on the same commits; only a repository rewritten meanwhile gets here.
      if (moved.status === "not-fast-forward") throw diverged(row.number, head, scenarioHead);
      // The ref update's one audit event, right after it (ADR-0021), before any database write.
      await this.core.audit(refUpdate(input, "scenario", row.ref, head, scenarioHead));
      await this.recovery.storeWrite(held, intent, scope);
      this.log.info(
        { number: row.number, from: head, commit: scenarioHead },
        "proposal followed its scenario",
      );
      const record = await this.core.requireRecord(row.number);
      await this.core.storeChangeSummary(record.row);
      return summaryOf(record, { head: scenarioHead, targetHead });
    });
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

  /** {@link InterviewSubmissions.createInterview} */
  createInterview(
    input: Parameters<InterviewSubmissions["createInterview"]>[0],
  ): Promise<ProposalSummary> {
    return this.interviews.createInterview(input);
  }

  /** {@link InterviewSubmissions.verifyInterviewSubmission} */
  verifyInterviewSubmission(
    attemptId: string,
    commit: string,
    execution: InterviewSubmissionExecution,
  ): Promise<InterviewSubmissionReceipt> {
    return this.interviews.verifyInterviewSubmission(attemptId, commit, execution);
  }

  /** {@link InterviewSubmissions.verifyCompletedInterviewSubmission} */
  verifyCompletedInterviewSubmission(
    attemptId: string,
    commit: string,
  ): Promise<Omit<InterviewSubmissionReceipt, "execution">> {
    return this.interviews.verifyCompletedInterviewSubmission(attemptId, commit);
  }

  /** {@link InterviewSubmissions.recoverInterviewSubmission} */
  recoverInterviewSubmission(
    input: Parameters<InterviewSubmissions["recoverInterviewSubmission"]>[0],
  ): Promise<InterviewSubmissionReceipt | null> {
    return this.interviews.recoverInterviewSubmission(input);
  }

  /** {@link InterviewSubmissions.backfillInterviewSubmissionEvidence} */
  backfillInterviewSubmissionEvidence(
    input: Parameters<InterviewSubmissions["backfillInterviewSubmissionEvidence"]>[0],
  ): Promise<boolean> {
    return this.interviews.backfillInterviewSubmissionEvidence(input);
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
   * ({@link ProposalRecovery.finishFailedRequest}), as the startup reconcile would, and a row the
   * repair removed lets the request create its proposal anew.
   */
  private async proposalForRequest(
    userId: string,
    request: ProposalRequest,
  ): Promise<ProposalSummary | undefined> {
    const match = await findProposalRequest(this.db, userId, request.id);
    if (match === undefined) return undefined;
    if (match.hash !== request.hash)
      throw new ApiProblem("conflict", "This request ID belongs to another proposal request");
    if (!match.created && !(await this.recovery.finishFailedRequest(match.number)))
      return undefined;
    const record = await this.core.requireRecord(match.number);
    return summaryOf(record, {
      head: record.row.headCommit,
      targetHead: await this.models.resolve(record.row.targetRef),
    });
  }

  private async createInternal(
    input: CreateProposalInput,
    interview?: InterviewCreate,
  ): Promise<ProposalSummary> {
    const title = parseOrBadRequest(ProposalTitle, input.title, "title");
    const description = parseOrBadRequest(
      ProposalDescription,
      input.description ?? "",
      "description",
    );
    requireValidChanges(input.changes, this.limits);
    const { principal, transport, target } = input;
    authorize(principal, {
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
    for await (const number of this.core.freeNumbers(workspace, branches)) {
      const ref = `proposal/${number}`;
      const inserted = await this.insertWhileTargetExists(
        workspace,
        { target, targetHead, base },
        async () => {
          if (interview !== undefined) await interview.reserve(number);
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
            : { id: interview.interviewId, attemptId: interview.attemptId },
        );
      };
      const commit =
        interview === undefined
          ? await this.commitOrUndo(input, workspace, number, ref, base, commitContent)
          : await commitContent();
      if (interview !== undefined) {
        await interview.finish(number, commit, principal.userId);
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
      const record = await this.core.requireRecord(number, interview !== undefined);
      // A change set of files; one planned from operations reads its operation summaries.
      if (input.operations === undefined) await this.core.storeChangeSummary(record.row);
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
    return this.core.hold(input.number, async (held) => {
      const { row } = await this.recovery.requireOpen(held);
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
      // finished from it ({@link ProposalRecovery.finishWriteIntents}).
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
          intent = await this.recovery.recordWriteIntent(held, input, now, {
            kind: "append",
            parent: head,
            commit: written,
            data: {
              origin: input.origin,
              resetReview: isCreator,
              ...(operations === undefined ? {} : { operations }),
              ...(input.request === undefined ? {} : { request: input.request }),
            },
          });
        },
      ).catch(async (error: unknown) => {
        // A lost compare-and-swap: the branch never moved.
        if (intent !== undefined && error instanceof ApiProblem)
          await this.recovery.dropWriteIntent(intent);
        throw error;
      });
      if (intent === undefined) throw new Error("The append recorded no write intent");
      const scope = await this.core.storedScope(
        row,
        (await workspace.changedPaths(mergeBase, commit)).map((entry) => entry.path),
        commit,
        operations === undefined ? [] : [operations],
      );
      // One transaction: the operations, the row and the event stored and the intent removed.
      await this.recovery.storeWrite(held, intent, scope);
      this.log.info({ number: row.number, commit }, "proposal commit added");
      const record = await this.core.requireRecord(row.number);
      // Files, or operations on a proposal that has a commit of files: its summary is the diff's.
      if (input.operations === undefined || (await hasProposalChangeSummary(this.db, row.number))) {
        await this.core.storeChangeSummary(record.row);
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
    // Outside the lock, so nothing is finished here: the append does that
    // ({@link ProposalRecovery.requireOpen}).
    const { row } = requireStatusOpen(await this.core.requireRecord(input.number));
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
   * ({@link ProposalRecovery.finishMergeOnRead}).
   */
  async read(number: number, reader: Acting): Promise<ProposalDetail> {
    const { detail, lastEventId } = await this.detailWithEvents(
      await this.recovery.finishMergeOnRead(await this.requireReadable(number, reader)),
      reader.proposalAccess ? undefined : reader,
    );
    await markProposalRead(this.db, { number, userId: reader.principal.userId, lastEventId });
    if (reader.proposalAccess) await this.requireReadable(number, reader);
    return detail;
  }

  /**
   * The reader's proposal activity (in-app notifications, ADR-0023): `awaitingReview`, the open
   * proposals without an open 'Rückfrage' that someone else created and that no KeyUser but their author approves
   * (ADR-0051, as last worked out; Experts and admins; 0 for every other reader), and `mineWithNews`, the reader's own proposals that are unread for them.
   * No git call, after the half-done merges are finished as for {@link list}
   * ({@link ProposalRecovery.finishMergesOnList}), so a merged proposal never counts as awaiting
   * review. Read rights as for {@link list}: a grant-only principal counts only its own grant's
   * proposals.
   *
   * @throws ApiProblem `forbidden` for a reader who reads nothing over its transport
   */
  async activity(reader: Acting): Promise<ProposalActivity> {
    const { principal, transport } = reader;
    authorize(principal, { action: "read", paths: [], transport });
    await this.recovery.finishMergesOnList();
    const reviewer = principal.role !== null && hasRole(principal.role, "expert");
    return countActivity(this.db, {
      reader: principal.userId,
      reviewer,
      approving: reviewer ? await departmentKeyUsers(this.db) : new Map(),
      originRefs: readableOriginRefs(principal, transport) ?? undefined,
    });
  }

  /**
   * The proposal if `reader` may read it (see {@link read}).
   *
   * @throws ApiProblem `proposal_not_found`, `forbidden` (with the reason)
   */
  async requireReadable(number: number, reader: Acting): Promise<ProposalRecord> {
    const record = await this.core.requireRecord(number);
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
    authorize(reader.principal, {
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
    const { row } = await this.recovery.finishMergeOnRead(
      await this.requireReadable(number, reader),
    );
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
    const appCommits = await this.core.appCommits(heads.row);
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
   * The labels of the open proposals' branches (`RefInfo.proposal`), from the table. A merge that
   * moved the target but did not close its proposal is finished first
   * ({@link ProposalRecovery.finishMergesOnList}), as for {@link list}, so a merged proposal's
   * branch is never labelled open; one whose close cannot finish now keeps its label, as the list
   * keeps it open. With no half-done merge (the usual case) two queries
   * (`openProposalsWithMergedIntent`, then `openProposalRefs`) and no git call.
   */
  async refLabels(): Promise<ReadonlyMap<string, ProposalRefLabel>> {
    await this.recovery.finishMergesOnList();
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
   * ({@link ProposalRecovery.finishMergesOnList}), so the page lists it merged, never open.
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
      authorize(reader.principal, { action: "read", paths: [], transport: reader.transport });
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
    if (!reader?.proposalAccess) await this.recovery.finishMergesOnList();
    const filter = {
      status: query.status,
      target: query.target,
      departments: query.department?.map((key) => key.slice("org:".length)),
      origin: query.origin,
      createdBy: query.createdBy,
      orDepartments: query.orDepartment?.map((key) => key.slice("org:".length)),
      reviewState: query.reviewState,
      wordImport: query.import,
      aboutDocuments: query.contents === "documents",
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
    const [facts, conflicts, approvals] = await Promise.all([
      loadListRowFacts(
        this.db,
        page.map((record) => record.row),
      ),
      this.listConflicts(workspace, summaries, branches),
      reader === undefined || reader.proposalAccess
        ? undefined
        : this.approvalsFor(
            page.map(({ row }, index) => ({
              row,
              head: (summaries[index] as ProposalSummary).head,
              targetHead: branches.get(row.targetRef) ?? null,
            })),
            reader,
          ),
    ]);
    const proposals = page.map((record, index): ProposalListItem => {
      const { row } = record;
      const summary = summaries[index] as ProposalSummary;
      const changeSummary = facts.changeSummaries.get(row.number);
      const conflict = conflicts[index];
      const approval = approvals?.get(row.number);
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
        ...(conflict === "pending"
          ? { conflictPending: true as const }
          : conflict === undefined
            ? {}
            : { conflict }),
        ...(changesRequest === undefined ? {} : { changesRequest }),
        ...(closedBy === undefined ? {} : { closedBy }),
        ...(row.status === "declined" && row.closeReason !== null
          ? { closeReason: row.closeReason }
          : {}),
        ...(facts.documentsOnly.has(row.number) ? { documentsOnly: true as const } : {}),
        ...(record.aboutDocuments ? { contents: "documents" as const } : {}),
        ...(approval === undefined ? {} : { approval }),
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
   * is its base, so the merge is the head); else the cached merge check ({@link ConflictCheck}), `pending` while it
   * takes longer than the list waits (`conflictPending`).
   */
  private async listConflicts(
    workspace: GitWorkspace | undefined,
    summaries: readonly ProposalSummary[],
    branches: ReadonlyMap<string, string>,
  ): Promise<ConflictAnswer[]> {
    const questions: { index: number; targetHead: string; head: string }[] = [];
    const outcomes = summaries.map((summary, index): ConflictAnswer => {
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
    const { row } = await this.recovery.finishMergeOnRead(
      await this.requireReadable(number, reader),
    );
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
      ...(plan.omitted.length === 0 ? {} : { omitted: [...plan.omitted] }),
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
      const { row } = await this.recovery.finishMergeOnRead(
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
    return this.core.hold(input.number, async (held) => {
      const record = await this.recovery.requireOpen(held);
      const { principal, transport } = input;
      if (record.row.origin === "interview") {
        throw forbidden("role", "Only a reviewer closes an interview proposal, by declining it");
      }
      if (record.row.createdBy !== principal.userId || principal.role === null) {
        throw forbidden("role", "Only the author withdraws a proposal");
      }
      authorize(principal, {
        action: "propose",
        target: record.row.targetRef,
        paths: [],
        transport,
      });
      return this.close(held, record, input, "withdrawn", null);
    });
  }

  /**
   * A reviewer declines an open proposal with a reason: the rights of a merge ({@link requireApprover};
   * `forbidden` otherwise).
   */
  async decline(input: DeclineProposalInput): Promise<ProposalSummary> {
    const reason = input.reason.trim();
    // No NUL: `close_reason` is PostgreSQL text, written only after the branch is archived.
    if (reason === "" || reason.length > 4000 || reason.includes("\u0000"))
      throw new ApiProblem("bad_request", "Invalid reason");
    return this.core.hold(input.number, async (held) => {
      const record = await this.recovery.requireOpen(held);
      await this.requireApprover(input, record.row);
      return this.close(held, record, input, "declined", reason);
    });
  }

  /**
   * Merges an open proposal into its target (ADR-0023 "Merge"): the rights of `authorizeChange` `merge` (expert or
   * admin, REST, the `commit` scope; a KeyUser's session when the merge changes nothing but documents of a department of
   * theirs, ADR-0051, decided from the merge at hand; `forbidden` otherwise), exactly the heads they reviewed (`proposal_changed` when the proposal head is not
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
   * merge ({@link ProposalRecovery.requireArchiveFree}), so the target never moves for a proposal
   * whose close could not finish. A refusal before the target moved
   * removes the intent. A failure after it (the archive ref, the branch deletion or a database
   * write) leaves the merged intent: the merge retries the close once
   * ({@link ProposalRecovery.finishMergedClose}) and answers 200 merged when that finishes it;
   * otherwise it answers its first error, and the next read or write of the proposal finishes the
   * close ({@link ProposalRecovery.finishMergeOnRead}, {@link ProposalRecovery.requireOpen}), or
   * the startup reconcile does.
   */
  async merge(input: MergeProposalInput): Promise<MergedProposal> {
    return this.core.hold(input.number, async (held) => {
      const { row } = await this.recovery.requireOpen(held);
      const { principal, transport } = input;
      const byRole = mergesByRole(input, row.targetRef);
      if (input.wordImport !== undefined && wordImportOf(row) !== input.wordImport) {
        throw new ApiProblem("proposal_not_found", `#${row.number} is not of this import`);
      }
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
      if (!byRole) {
        // ADR-0051: decided anew from this very merge, whatever anybody was told before.
        const sides = { from: fromSide, to: toSide };
        authorizeApproval(
          input,
          row.targetRef,
          await documentApprovalOf({ workspace, models: this.models }, row, merge, sides),
        );
      }
      const range = { from: merge.mergeBase, to: head };
      const appCommits = await this.core.appCommits(row);
      const [renamedKeys, moves] = await Promise.all([
        proposalRenamedKeys(workspace, range, fromSide, toSide, appCommits),
        proposalMoves(workspace, range, appCommits),
      ]);
      const { files, gate } = changesBetween(fromSide, toSide, renamedKeys, moves);
      if (input.wordImport !== undefined) {
        const known = head === row.headCommit && (await documentsOnlyAmong(this.db, [row]));
        if (known === false || !known.has(row.number) || !onlyDocuments(fromSide, toSide, files)) {
          const details: MixedImportProposalDetails = { reason: "not-only-documents" };
          throw new ApiProblem("conflict", `#${row.number} holds more than documents`, details);
        }
      }
      requireGate(gate);
      await this.models.requireNoMergeCaseTwin(merge, workspacePaths(toSide));
      // The target moves only for a proposal whose close can finish.
      await this.recovery.requireArchiveFree(held, workspace, head);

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
            mergedPaths: workspacePaths(toSide),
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
        await this.recovery.archiveAndDelete(held, workspace, row, head);
        await this.recovery.finishClose(held, {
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
        if (!(await this.recovery.retryMergedClose(held))) {
          this.log.error(
            { number: row.number, commit, err: error },
            "proposal merged, but its close did not finish; its next read or write or the startup reconcile finishes it",
          );
          throw error;
        }
        this.log.warn({ number: row.number, commit, err: error }, "proposal merged on a retry");
        return this.mergedAnswer(row.number, head, commit);
      }
      await this.core.audit(refUpdate(input, "merge", row.ref, head, null));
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
    return this.core.hold(input.number, async (held) => {
      const { row } = await this.recovery.requireOpen(held);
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
          mergedPaths: workspacePaths(result),
          paths: files.map((file) => file.path),
          beforeRefUpdate: async (commit) => {
            intent = await this.recovery.recordWriteIntent(held, input, now, {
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
        if (intent !== undefined) await this.recovery.dropWriteIntent(intent);
        throw written.ref === HEADS + row.ref
          ? proposalChanged(row.number, head, written.actual)
          : refChanged(row.targetRef, targetHead, written.actual);
      }
      const { commit } = written;
      if (intent === undefined) throw new Error("The refresh recorded no write intent");
      const scope = await this.core.storedScope(
        row,
        (await workspace.changedPaths(targetHead, commit)).map((entry) => entry.path),
        commit,
      );
      // One transaction, as an append's: the row and the event stored, the intent removed.
      await this.recovery.storeWrite(held, intent, scope);
      this.log.info({ number: row.number, commit, targetHead }, "proposal refreshed");
      const record = await this.core.requireRecord(row.number);
      // The base moved, and a resolution may have changed what the proposal does.
      if (await hasProposalChangeSummary(this.db, row.number)) {
        await this.core.storeChangeSummary(record.row);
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
   * ({@link ProposalRecovery.finishMergeOnRead}), so a merged proposal answers `proposal_not_open`,
   * as the refresh does, instead of a plan.
   *
   * @throws ApiProblem the refresh's refusals but `compile_errors`
   */
  async previewRefresh(input: PreviewRefreshInput): Promise<RefreshPreview> {
    const { row } = requireStatusOpen(
      await this.recovery.finishMergeOnRead(await this.core.requireRecord(input.number)),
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
      authorize(principal, { action: "merge", target: row.targetRef, paths: [], transport });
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
        appCommits: () => this.core.appCommits(row),
        // The edits of non-conflicted files: the resolve right on their paths too.
        authorizeEdits: (paths) =>
          authorize(principal, {
            action: "merge",
            target: row.targetRef,
            paths: [...paths],
            transport,
          }),
        // The scope of the creator or reviewer: the paths the proposal changed since the merge base.
        beforeMerge: async (mergeBase) => {
          const own = (await workspace.changedPaths(mergeBase, head)).map((entry) => entry.path);
          authorize(principal, {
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
   * ({@link ProposalRecovery.finishMergeOnRead}), so a merged proposal answers `proposal_not_open`
   * instead of the conflicts of a merge that already landed.
   */
  async conflictHeads(number: number, reader: Acting): Promise<ConflictHeads> {
    const { row } = requireStatusOpen(
      await this.recovery.finishMergeOnRead(await this.requireReadable(number, reader)),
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
   * for whoever may merge the proposal, other than its creator ({@link requireAsker}, `forbidden`), and sets the review state
   * `changes_requested`; the creator's comment resets it. The comment, its `commented` event and
   * the proposal's `updatedAt` and review state are written in one transaction.
   */
  async addComment(input: CreateCommentInput): Promise<ProposalComment> {
    const body = parseOrBadRequest(CommentBody, input.body, "comment");
    return this.core.hold(input.number, async (held) => {
      const { row } = await this.requireCommenter(held, input);
      const { principal } = input;
      const isCreator = row.createdBy === principal.userId;
      const requestsChanges = input.requestsChanges === true;
      if (requestsChanges) {
        if (isCreator) throw forbidden("role", "A Rückfrage goes to the proposal's author");
        await this.requireAsker(input, row);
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
    return this.core.hold(input.number, async (held) => {
      const { row } = await this.requireCommenter(held, input);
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
    await this.core.hold(input.number, async (held) => {
      const { row } = await this.requireCommenter(held, input, { adminOnClosed: true });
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
    return this.core.hold(input.number, async (held) => {
      const { row } = await this.recovery.requireOpen(held);
      const { principal, transport } = input;
      if (principal.role === null || !isAuthorOrReviewer(row, principal)) {
        throw forbidden(
          "role",
          row.origin === "interview"
            ? "Only a reviewer edits the title and description of an interview proposal"
            : "Only the author or a reviewer edits a proposal's title and description",
        );
      }
      authorize(principal, {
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
      return summaryOf(await this.core.requireRecord(row.number), {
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
    return this.core.hold(input.number, async () => {
      const { principal } = input;
      if (principal.role !== "admin") {
        throw forbidden("role", "Only an admin redacts a proposal");
      }
      const { row } = await this.core.requireRecord(input.number);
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
      return summaryOf(await this.core.requireRecord(row.number), {
        head: await this.headOf(workspace, row),
        targetHead: await this.models.resolve(row.targetRef),
      });
    });
  }

  /** The startup repair, before the server listens ({@link ProposalRecovery.reconcile}). */
  reconcile(): Promise<ReconcileReport> {
    return this.recovery.reconcile();
  }

  /**
   * The stored proposal of a branch, any status, or `null` (a branch no proposal has: an app
   * proposal's number never is, a pushed slug until its first push registered it).
   */
  async pushedProposal(branch: string): Promise<PushedProposal | null> {
    const row = await loadProposalByRef(this.db, branch);
    if (row !== null) await this.core.requireNotPendingInterview(row.number);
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
   * is finished first, as an app write's {@link ProposalRecovery.requireOpen} does
   * ({@link ProposalRecovery.closeMergedIntent}), without taking its lock: `pre-receive` holds it
   * ({@link lockPush}). It counts as `merged` when that finished it, and also when the close cannot
   * finish now (logged): moving the branch would make the close impossible for good. A merge that
   * never reached git (its intent removed) leaves it open.
   */
  private async pushedStatus(row: ProposalRow): Promise<ProposalStatus> {
    if (row.status !== "open") return row.status;
    const held = this.core.heldByPush(row.number);
    const event = await loadLatestCloseIntent(this.db, row.number);
    if (event === null || closeIntentOf(event).status !== "merged") {
      // A write whose records failed is finished before the push is judged and recorded; while
      // that fails the push is refused (`requireWritesFinished` throws).
      await this.recovery.requireWritesFinished(held, row);
      return row.status;
    }
    try {
      if ((await this.recovery.closeMergedIntent(held, row)) === "none") return row.status;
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
        if (row !== null) await this.core.requireNotPendingInterview(row.number);
        if (row !== null) releases.push(await this.lock.acquire(String(row.number)));
        const [intent] = await this.db
          .select()
          .from(proposalPushIntents)
          .where(eq(proposalPushIntents.branch, branch));
        if (intent) {
          if ((await this.recovery.recoverPush(intent, true)) && row === null) {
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

  /** {@link ProposalRecovery.preparePush} */
  preparePush(actor: string, plans: readonly ProposalPushPlan[]): Promise<void> {
    return this.recovery.preparePush(actor, plans);
  }

  /** {@link ProposalRecovery.discardPush} */
  discardPush(plan: ProposalPushPlan): Promise<boolean> {
    return this.recovery.discardPush(plan);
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
   * After the row is written the change summary is stored
   * ({@link ProposalCore.storeChangeSummary}), which compiles the pushed head once, still under the
   * push's lock (a push is not gated, so nothing compiled it before; the review reads that compile
   * from the cache). A failure there is logged and the push stands recorded.
   *
   * @throws when the proposal is gone or closed meanwhile (not under the lock) or the database
   * fails; the push has landed, and its durable pre-receive decision is retried at startup
   */
  async recordPush(input: RecordPushInput): Promise<RecordedPush> {
    return this.recovery.persistPush(input.plan, input.principal.userId, false);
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
   * {@link ProposalRecovery.requireOpen}; one that cannot be finished answers `proposal_not_open`
   * too.
   */
  private async requireCommenter(
    held: HeldProposal,
    acting: Acting,
    options: { readonly adminOnClosed?: boolean } = {},
  ): Promise<ProposalRecord> {
    const { number } = held;
    const readActing = readingToWrite(acting);
    const read = await this.requireReadable(number, readActing);
    // A comment changes the row (its time, a Rückfrage): pending writes are finished first.
    const readable = (await this.recovery.requireWritesFinished(held, read.row))
      ? await this.requireReadable(number, readActing)
      : read;
    // ADR-0017's reference read-only access grants a reply only; it does not revive the department propose scope.
    if (acting.proposalAccess) return readable;
    const current =
      readable.row.status === "open" && (await this.recovery.finishMergedClose(held, readable.row))
        ? await this.core.requireRecord(number)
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
    authorize(acting.principal, {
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
    const twin = caseTwinOf(changes, await this.models.paths(base));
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
        await this.core.audit(refUpdate(acting, acting.origin, ref, null, base));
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
   * refuses the close before its intent ({@link ProposalRecovery.requireArchiveFree}).
   *
   * @throws ApiProblem `proposal_changed` when the branch is gone (only after a crash, until the
   *   startup reconcile closes the proposal) or moved meanwhile; 404 `proposal_head_missing` when
   *   the branch and the stored head commit are gone (a partial restore); withdraw and
   *   decline declare both
   */
  private async close(
    held: HeldProposal,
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
    await this.recovery.requireArchiveFree(held, workspace, head);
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
      await this.recovery.archiveAndDelete(held, workspace, row, head);
    } catch (error) {
      await deleteEvent(this.db, intent);
      throw error;
    }
    await this.recovery.finishClose(held, {
      status,
      actor: acting.principal.userId,
      reason,
      head,
      at: new Date(),
      mergeCommit: null,
    });
    await this.core.audit(refUpdate(acting, "review", row.ref, head, null));
    this.log.info({ number: row.number, status }, "proposal closed");
    return summaryOf(await this.core.requireRecord(row.number), {
      head,
      targetHead: await this.models.resolve(row.targetRef),
    });
  }

  /**
   * One `process-review-status` event per process whose status the merge changes, whatever the
   * proposal's channel (ADR-0046, #424): the target head and the merged model compared under the
   * keys after its renames, the merger as actor, the channel the proposal came through
   * (`channelOfOrigin`). Never rejects.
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

  private async detailOf(record: ProposalRecord): Promise<ProposalDetail> {
    return (await this.detailWithEvents(record)).detail;
  }

  /** The detail and the newest stored event id it was built from (0 without events). */
  private async detailWithEvents(
    record: ProposalRecord,
    /** Who asks, to be told who approves it. */
    reader?: Acting,
  ): Promise<{ detail: ProposalDetail; lastEventId: number }> {
    const { number } = record.row;
    const workspace = await this.workspace();
    const [{ head, targetHead }, events, operations, counters] = await Promise.all([
      this.headAndTarget(workspace, record.row),
      loadEvents(this.db, number),
      loadProposalOperationSummaries(this.db, number),
      record.row.status === "merged" ? counterChangesOf(this.db, number) : [],
    ]);
    const approval =
      reader === undefined
        ? undefined
        : (await this.approvalsFor([{ row: record.row, head, targetHead }], reader)).get(number);
    return {
      detail: {
        ...summaryOf(record, { head, targetHead }),
        description: record.row.description,
        events: timelineOf(events, record.row),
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
        ...(approval === undefined ? {} : { approval }),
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

  /**
   * The rights of a merge for a step that merges nothing (a decline, a Rückfrage): an Expert or admin, or a KeyUser when the
   * proposal as it is now changes nothing but documents of a department of theirs (ADR-0051). Decided anew, never from the
   * kept answer.
   *
   * @throws ApiProblem `forbidden`; `proposal_changed`, `proposal_head_missing` when a KeyUser asks and the branch is gone
   */
  private async requireApprover(acting: Acting, row: ProposalRow): Promise<void> {
    if (mergesByRole(acting, row.targetRef)) return;
    const workspace = await this.workspace();
    const { head, targetHead } = await this.branchAndTarget(workspace, row);
    if (head === null) {
      throw new ApiProblem("proposal_changed", `The branch of #${row.number} is gone`);
    }
    const decision: DocumentDecision =
      targetHead === null
        ? { expertsOnly: "target", paths: [] }
        : await documentApprovalAt({ workspace, models: this.models }, row, { head, targetHead });
    authorizeApproval(acting, row.targetRef, decision);
  }

  /** Who asks a Rückfrage: an Expert or admin as before (a token needs only `propose`), else {@link requireApprover}. */
  private async requireAsker(acting: Acting, row: ProposalRow): Promise<void> {
    const { role } = acting.principal;
    if (role !== null && hasRole(role, "expert")) return;
    await this.requireApprover(acting, row);
  }

  /** What `reader` is told about who approves the open proposals among `questions`, by number. */
  private async approvalsFor(
    questions: readonly (ApprovalQuestion & { readonly row: ProposalRow })[],
    reader: Acting,
  ): Promise<ReadonlyMap<number, ProposalApproval>> {
    const open = questions.filter(({ row }) => row.status === "open");
    const kept = await this.approvals.kept(open);
    const byDepartment = [...kept.values()].some((answer) => "department" in answer);
    const keyUsers = byDepartment ? await departmentKeyUsers(this.db) : new Map();
    return new Map(
      open.map(({ row }) => [
        row.number,
        proposalApprovalOf(
          kept.get(row.number),
          reader.principal,
          reader.transport,
          row.targetRef,
          (department) => !hasOtherKeyUser(keyUsers, department, row.createdBy),
        ),
      ]),
    );
  }

  /** The answer of a merge: the merged proposal and its merge commit. */
  private async mergedAnswer(
    number: number,
    head: string,
    commit: string,
  ): Promise<MergedProposal> {
    return {
      proposal: summaryOf(await this.core.requireRecord(number), { head, targetHead: commit }),
      commit,
    };
  }
}

/**
 * Whether the caller merges into `target` by role, whatever the proposal holds (an Expert or admin). `false` for a KeyUser, whose
 * right depends on the change ({@link authorizeApproval}, ADR-0051).
 *
 * @throws ApiProblem `forbidden` for everyone who may merge no proposal at all here: another role, a KeyUser's token, another
 *   transport
 */
function mergesByRole({ principal, transport }: Acting, target: string): boolean {
  const request = { action: "merge", target, paths: [], transport } as const;
  if (authorizeChange(principal, request).allowed) return true;
  const [department] = principal.departments;
  authorize(principal, { ...request, documentsOf: department });
  return false;
}

/**
 * `authorizeChange` for a KeyUser's merge, decline or Rückfrage on a proposal the server has judged (ADR-0051).
 *
 * @throws ApiProblem `forbidden`, with the reason and, when no department approves the proposal, why (`expertsOnly`)
 */
function authorizeApproval(
  { principal, transport }: Acting,
  target: string,
  decision: DocumentDecision,
): void {
  const byDepartment = "department" in decision;
  const request = {
    action: "merge",
    target,
    transport,
    ...(byDepartment ? { paths: decision.paths, documentsOf: decision.department } : { paths: [] }),
  } as const;
  const verdict = authorizeChange(principal, request);
  if (verdict.allowed) return;
  const details: ForbiddenDetails = {
    ...refusalDetails(verdict.reason, "merge"),
    ...(byDepartment ? {} : { expertsOnly: decision.expertsOnly }),
  };
  throw new ApiProblem(
    "forbidden",
    byDepartment
      ? refusalMessage(verdict.reason, "proposal", request)
      : `Only Experts and admins approve this proposal (${decision.expertsOnly})`,
    details,
  );
}
