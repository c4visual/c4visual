import {
  CommitId,
  type Origin,
  type ProposalArchiveConflictDetails,
  ProposalDescription,
  type ProposalStatus,
  ProposalTitle,
} from "@c4visual/api-contract";
import type { GitWorkspace } from "@c4visual/workspace";
import { and, eq } from "drizzle-orm";
import type { Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { proposalPushIntents } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import { type AppCommit, databaseAppCommits } from "../model/app-commits.ts";
import type { ModelService } from "../model/model-service.ts";
import type { SupportMessage } from "../support/messages.ts";
import type { AuditActor, RefUpdateEvent } from "../write/audit.ts";
import { PROPOSAL_TRAILER } from "../write/trailers.ts";
import {
  ARCHIVE_PREFIX,
  archiveRefOf,
  HEADS,
  type HeldProposal,
  type ProposalCore,
  type ProposalLog,
  parseOrBadRequest,
  proposalChanged,
  requireStatusOpen,
} from "./core.ts";
import { type ProposalScope, scopeOf } from "./paths.ts";
import type { Acting, RecordedPush } from "./proposal-service.ts";
import type { ProposalPushPlan } from "./push-plan.ts";
import { pushedProposalTexts } from "./push-texts.ts";
import {
  closedProposalNumbers,
  deleteEvent,
  deleteProposal,
  deleteWriteIntent,
  hasProposalChangeSummary,
  insertEvent,
  insertProposal,
  insertProposalOperations,
  insertWriteIntent,
  listProposalRecords,
  loadEvents,
  loadLatestCloseIntent,
  loadProposal,
  loadProposalByRef,
  loadWriteIntents,
  openProposalsWithMergedIntent,
  openProposalsWithWriteIntent,
  type ProposalEventRecord,
  type ProposalRecord,
  type ProposalRow,
  proposalRestoreFacts,
  type StoredOperations,
  updateProposal,
  type WriteIntentRow,
} from "./store.ts";

// The recovery half of the proposal service (ADR-0023): what a write, a close, a merge, a push or
// a create leaves behind when it stops between git and the database, and who finishes it. Every
// such write stores an intent first; the next write or read of the proposal, a listing or the
// startup reconcile finishes it from there, or removes it when git never got it. Only
// `ProposalService`, the one public writer, uses it.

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

export type ClosedStatus = Exclude<ProposalStatus, "open">;

/**
 * How long the listings (`list`, `activity`, `refLabels`) skip a proposal whose half-done merge
 * last failed to finish: every client polls them every 60 s, and a close that stays stuck
 * is an admin case. Reads, writes and the startup reconcile still try at once.
 */
export const STUCK_CLOSE_LIST_BACKOFF_MS = 5 * 60_000;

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

/**
 * The audit event of a branch the startup reconcile deleted as the server itself (`actor: null`):
 * no person's request moved it.
 */
function serverRefDeletion(origin: Origin, ref: string, old: string): RefUpdateEvent {
  return { type: "ref-update", actor: null, origin, ref, old, new: null, paths: [] };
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

export function closeIntentOf(event: ProposalEventRecord): CloseIntent {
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

/**
 * How finishing a merge's close went ({@link ProposalRecovery.finishCrashedMerge}): `finished`,
 * `none` (no merge reached git; its intent was removed) or `stuck` (the merge commit is on the
 * target, but its close could not finish).
 */
type MergeFinish = "finished" | "none" | "stuck";

/**
 * How {@link ProposalRecovery.closeMergedIntent} left an open proposal: `merged` now, `none` (no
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
  /** What an append's request was (`AppendToProposalInput.request`). */
  readonly request?: string;
  /** A refresh's target head (the new base) and whether it resolved conflicts. */
  readonly targetHead?: string;
  readonly resolved?: boolean;
  /** A follow's new base. */
  readonly base?: string;
}

/** A proposal write's intent ({@link ProposalRecovery.recordWriteIntent}). */
export interface WriteIntent {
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
  const request = text(data.request);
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
      ...(request === undefined ? {} : { request }),
      ...(targetHead === undefined ? {} : { targetHead }),
      ...(typeof data.resolved === "boolean" ? { resolved: data.resolved } : {}),
      ...(base === undefined ? {} : { base }),
    },
  };
}

/** The intents of the proposals' writes and what finishes them. `ProposalService` owns the one. */
export class ProposalRecovery {
  private readonly core: ProposalCore;
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly models: ModelService;
  private readonly workspace: () => Promise<GitWorkspace>;
  private readonly refUpdateRecorded: (ref: string, commit: string) => Promise<boolean>;
  private readonly log: ProposalLog;
  /**
   * The proposals whose half-done merge failed to finish in {@link finishMergeLocked}, with when
   * it last failed (`now()` in ms), until a try goes through or the listings no longer find it.
   * In memory only: a restart runs the startup reconcile, which tries them anyway.
   */
  private readonly stuckCloses = new Map<number, number>();

  constructor(core: ProposalCore) {
    this.core = core;
    this.db = core.db;
    this.now = core.now;
    this.models = core.models;
    this.workspace = core.workspace;
    this.refUpdateRecorded = core.refUpdateRecorded;
    this.log = core.log;
  }

  // ---------------------------------------------------------------- before a write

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
  async requireOpen(held: HeldProposal): Promise<ProposalRecord> {
    const { number } = held;
    const record = await this.core.requireRecord(number);
    if (record.row.status !== "open") return requireStatusOpen(record);
    if (await this.finishMergedClose(held, record.row)) {
      return requireStatusOpen(await this.core.requireRecord(number));
    }
    return (await this.requireWritesFinished(held, record.row))
      ? requireStatusOpen(await this.core.requireRecord(number))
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
  async requireWritesFinished(held: HeldProposal, row: ProposalRow): Promise<boolean> {
    if (row.status !== "open") return false;
    try {
      const [push] = await this.db
        .select()
        .from(proposalPushIntents)
        .where(eq(proposalPushIntents.branch, row.ref));
      const pushed = push !== undefined && (await this.recoverPush(push, true));
      return (await this.finishWriteIntents(held, row)) || pushed;
    } catch (error) {
      this.log.error(
        { number: row.number, err: error },
        "could not finish a proposal write; the change is refused",
      );
      throw error;
    }
  }

  // ---------------------------------------------------------------- write intents

  /**
   * Records a write's intent before it moves the branch of `row` from `write.parent` to
   * `write.commit` (`proposal_write_intents`): the actor, token and transport of `acting`, and
   * what the write's records need. {@link storeWrite} removes it with those records.
   */
  async recordWriteIntent(
    held: HeldProposal,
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
      number: held.number,
      kind: write.kind,
      parent: write.parent,
      commit: write.commit,
      actor: acting.principal.userId,
      data: { ...data },
      createdAt: at,
    });
    return { id, number: held.number, ...write, actor: acting.principal.userId, at, data };
  }

  /** Removes the intent of a write whose branch did not move (a lost compare-and-swap). */
  async dropWriteIntent(intent: WriteIntent): Promise<void> {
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
  async storeWrite(
    _held: HeldProposal,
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
            : {
                commit,
                origin: data.origin,
                ...(data.request === undefined ? {} : { request: data.request }),
              },
        at: intent.at,
      });
      await deleteWriteIntent(tx, intent.id);
    });
  }

  /** {@link finishWriteIntents}, a failure logged: whether it finished one. */
  private async finishWriteIntentsSafely(held: HeldProposal, row: ProposalRow): Promise<boolean> {
    try {
      return await this.finishWriteIntents(held, row);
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
  private async finishWriteIntents(held: HeldProposal, row: ProposalRow): Promise<boolean> {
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
        (intent.commit === tip || (await this.core.isEarlierHead(workspace, intent.commit, tip)));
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
          (await this.core.isEarlierHead(workspace, current.headCommit, intent.parent)));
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
        held,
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
      if (summary) await this.core.storeChangeSummary(current);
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
    return this.core.storedScope(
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
      await this.core.audit({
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

  // ---------------------------------------------------------------- close intents

  /**
   * Before a close or a merge writes its intent: the archive ref `refs/archive/proposal/<n>` is
   * absent or holds `head`. One at another commit (left by a failed close of an older version,
   * before the head moved) can never be replaced (archive refs are create-only), so the close
   * could not finish: it throws before anything is written, and a merge never moves the target
   * for a proposal it cannot close. Logged for an admin.
   */
  async requireArchiveFree(
    held: HeldProposal,
    workspace: GitWorkspace,
    head: string,
  ): Promise<void> {
    const archived = await workspace.resolve(archiveRefOf(held.number));
    if (archived === null || archived === head) return;
    this.log.error(
      { number: held.number, ref: archiveRefOf(held.number), archived, head },
      "an open proposal's archive ref holds another commit; an admin must resolve it",
    );
    throw archiveTaken(held.number, archived, head);
  }

  /**
   * The git half of a close: the head archived under `refs/archive/proposal/<n>` (create-only) and
   * the branch deleted with compare-and-swap against that head, in one ref transaction
   * (`GitWorkspace.archiveBranch`): both or neither, so a failed close leaves no archive ref
   * behind. `proposal_changed` if the branch moved. An archive ref that already holds the head
   * (left by a close of an older version, which wrote the two refs one after the other) is kept
   * and only the branch is deleted; one at another commit throws ({@link requireArchiveFree}).
   */
  async archiveAndDelete(
    _held: HeldProposal,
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
   * The database half of a close: status, close (or merge) fields and the timeline event, in one
   * transaction. A failure leaves the row open with its close intent, which a merge's retry, the
   * next read or write and the startup reconcile finish; a row closed without its event (no
   * mail, no timeline entry) never happens. The reason loses any U+0000, which no text column
   * holds (an intent stored before the contract refused it stays finishable).
   */
  async finishClose(
    held: HeldProposal,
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
      await updateProposal(tx, held.number, {
        status: close.status,
        headCommit: close.head,
        updatedAt: close.at,
        ...(merged
          ? { mergedAt: close.at, mergedBy: close.actor, mergeCommit: close.mergeCommit }
          : { closedAt: close.at, closedBy: close.actor, closeReason: reason }),
      });
      await insertEvent(tx, {
        number: held.number,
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
   * Applies a close intent a crash left behind, once the branch is gone: the close fields, the
   * event, and the audit of the branch deletion, one event: as the intent's actor over the
   * transport it names, else as the server itself (`actor: null`: an intent without actor,
   * or one stored before intents named the token and transport). A merge's intent first records
   * the target's ref update when the audit log misses it ({@link recordCrashedMerge}).
   */
  private async applyCloseIntent(
    held: HeldProposal,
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
    await this.finishClose(held, {
      status: intent.status,
      actor: intent.actor,
      reason: intent.reason,
      head,
      at: intent.at,
      mergeCommit,
    });
    if (mergeCommit !== null) await this.recordCrashedMerge(row, intent, mergeCommit);
    await this.core.audit({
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
    held: HeldProposal,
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
      await this.archiveAndDelete(held, workspace, row, branchHead);
    } catch (error) {
      this.log.error({ number: row.number, err: error }, "finishing a merge's close failed");
      return "stuck";
    }
    await this.applyCloseIntent(
      held,
      row,
      { ...intent, commit: mergeCommit },
      branchHead,
      mergeCommitOf,
    );
    this.log.warn({ number: row.number }, "finished a merge's close");
    return "finished";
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
   * The merge's one retry of its close, under the proposal's lock the merge holds: whether
   * {@link finishMergedClose} finished it now. A row a failed database write left closed, a failed
   * retry or one that throws answers `false` (logged), so the merge answers its first error.
   */
  async retryMergedClose(held: HeldProposal): Promise<boolean> {
    const { number } = held;
    try {
      const { row } = await this.core.requireRecord(number);
      return row.status === "open" && (await this.finishMergedClose(held, row));
    } catch (error) {
      this.log.error({ number, err: error }, "retrying a merge's close failed");
      return false;
    }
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
  async finishMergedClose(held: HeldProposal, row: ProposalRow): Promise<boolean> {
    return (await this.closeMergedIntent(held, row)) === "merged";
  }

  /**
   * {@link finishMergedClose}, with how an open proposal stayed open: `none` when no merged intent
   * is left to finish (none was newest, or its merge never reached git and the intent was
   * removed), `unfinished` when the merged intent stays without the branch and without the
   * archive ref or the merge commit: every listing would find it again.
   */
  async closeMergedIntent(held: HeldProposal, row: ProposalRow): Promise<MergedClose> {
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
        held,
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
    await this.applyCloseIntent(
      held,
      row,
      { ...intent, commit: mergeCommit },
      archived,
      mergeCommitOf,
    );
    this.log.warn({ number: row.number, commit: mergeCommit }, "finished a merge's close");
    return "merged";
  }

  /**
   * The record for a read ({@link ProposalService.read}, {@link ProposalService.reviewHeads},
   * {@link ProposalService.conflicts}, {@link ProposalService.previewRefresh}), with a half-done
   * merge finished: an open proposal whose newest close intent is a merge's is finished under its
   * lock ({@link finishMergeLocked}) and read again. One query outside the lock decides, so a read
   * of any other proposal never waits for a write to it.
   */
  async finishMergeOnRead(record: ProposalRecord): Promise<ProposalRecord> {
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
   * Before a listing ({@link ProposalService.list}, {@link ProposalService.activity},
   * {@link ProposalService.refLabels}): every open proposal whose newest close intent is a merge's
   * is finished first ({@link finishMergeLocked}), so the listing reads it merged, never open or
   * awaiting review. One query finds them (`openProposalsWithMergedIntent`); only those take their
   * lock and run git, so a listing with no half-done merge (the usual case) costs that query alone.
   * Finished here rather than in the background: the answer is the proposal as it ended (merged, or
   * open while its close cannot finish, as {@link ProposalService.read} answers it), nothing runs
   * on after the response, and a merge in flight is waited for as on a read.
   *
   * A proposal whose finish failed ({@link finishMergeLocked}) is skipped for
   * {@link STUCK_CLOSE_LIST_BACKOFF_MS} after its last failure: the listings are polled, so
   * a close that stays stuck would take the lock and run git on every poll. A failure is a thrown
   * one, or a merged intent left in place without the branch and the archive ref or the merge
   * commit. It stays listed open meanwhile; a read or write of it, the startup reconcile
   * or an admin's action still try at once.
   * The proposals the query no longer finds are forgotten.
   */
  async finishMergesOnList(): Promise<void> {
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
    return this.core.hold(number, async (held) => {
      const current = await this.core.requireRecord(number);
      if (current.row.status !== "open") return current;
      let failed = false;
      try {
        if ((await this.closeMergedIntent(held, current.row)) === "unfinished") {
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
      const after = await this.core.requireRecord(number);
      if (after.row.status === "open") {
        try {
          await this.finishWriteIntents(held, after.row);
        } catch (error) {
          failed = true;
          this.noteStuckClose(number, { err: error }, "could not finish a proposal write");
        }
      }
      if (!failed) this.stuckCloses.delete(number);
      return this.core.requireRecord(number);
    });
  }

  /**
   * Keeps a failed finish of proposal `number`'s close for the listings' backoff and logs
   * it: `warning` at the first failure of a run, then `still could not finish a merge's close`
   * at info.
   */
  private noteStuckClose(
    number: number,
    fields: Record<string, unknown>,
    warning: SupportMessage,
  ): void {
    const first = !this.stuckCloses.has(number);
    this.stuckCloses.set(number, this.now().getTime());
    if (first) this.log.warn({ number, ...fields }, warning);
    else this.log.info({ number, ...fields }, "still could not finish a merge's close");
  }

  // ---------------------------------------------------------------- push intents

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
  async recoverPush(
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

  async persistPush(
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
      for await (const number of this.core.freeNumbers(workspace, branches)) {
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
        if (created !== null) await this.core.storeChangeSummary(created);
        return { number, target: plan.target, kind: plan.kind };
      }
      throw new Error("No free proposal number");
    }
    const row = await loadProposalByRef(this.db, plan.branch);
    if (row !== null) await this.core.requireNotPendingInterview(row.number);
    if (row === null || row.number !== plan.number || row.status !== "open") {
      throw new Error(`${plan.branch} has no open proposal #${plan.number}`);
    }
    const restart = plan.kind === "restart";
    const resets = restart || row.createdBy === actor;
    const stored = await this.core.storedScope(row, plan.paths, plan.head);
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
    await this.core.storeChangeSummary({ ...row, baseCommit: plan.base, headCommit: plan.head });
    return { number: row.number, target: row.targetRef, kind: plan.kind };
  }

  // ---------------------------------------------------------------- startup and failed creates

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
      const held = this.core.heldAtStartup(listed.number);
      let row = listed;
      if (await this.finishWriteIntentsSafely(held, listed)) {
        row = (await loadProposal(this.db, listed.number))?.row ?? listed;
      }
      try {
        await this.reconcileOpen(held, workspace, row, branches, archives, report);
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
    held: HeldProposal,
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
          held,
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
        await this.applyCloseIntent(held, row, intent, archived, mergeCommitOf);
        report.closed.push({ number: row.number, status: intent.status, reconciled: false });
        this.log.warn({ number: row.number }, "reconcile: finished a close that crashed");
      } else if (!created && branchHead === row.baseCommit) {
        const deleted = await workspace.deleteBranch(row.ref, branchHead);
        if (deleted.status === "conflict") return;
        await deleteProposal(this.db, row.number);
        report.deleted.push(row.number);
        // The server's ref update: the create audits only at its end, so its branch
        // never was; the deletion is the one event of the repair.
        await this.core.audit(serverRefDeletion(row.origin, row.ref, branchHead));
        this.log.warn(
          { number: row.number },
          "reconcile: deleted a proposal whose create stopped before its first commit",
        );
      } else if (!created && intentEvent === undefined && row.origin !== "interview") {
        // An interview's partial create belongs to the submission recovery, which ran
        // before this reconcile and verifies far more than one commit on the base.
        await this.finishCrashedCreate(held, workspace, row, branchHead);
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
      await this.applyCloseIntent(held, row, intent, archived, mergeCommitOf);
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
      await this.core.audit(serverRefDeletion(origin, row.ref, branchHead));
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
    _held: HeldProposal,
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
        await this.core.audit({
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
  async finishFailedRequest(number: number): Promise<boolean> {
    return this.core.hold(number, async (held) => {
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
        await this.reconcileOpen(held, workspace, row, branches, archives, report);
        if (report.deleted.includes(number)) return false;
        if (await created()) return true;
      }
      throw new ApiProblem("conflict", "The proposal request is still in progress", {
        reason: "proposal_request_pending",
      });
    });
  }
}
