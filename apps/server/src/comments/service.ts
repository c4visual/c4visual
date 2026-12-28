import {
  DEFAULT_PROCESS_COMMENT_KIND,
  PROCESS_COMMENT_LIMITS,
  type ProcessComment,
  type ProcessCommentKind,
  type ProcessCommentReply,
  type ProcessCommentState,
  type ProcessCommentsResponse,
} from "@c4visual/api-contract";
import type { CompanyModel, Process, ProcessKey, RenamedKeys } from "@c4visual/model";
import { and, asc, eq, inArray, isNull, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { elementCommentReplies, elementComments, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { keyRenamedSince } from "../model/renamed-since.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { formerFingerprint, processFingerprint } from "./fingerprint.ts";

// Comments on processes and their steps (ADR-0044): app data in PostgreSQL, never in git, anchored
// by the process key and optionally a step id. This service is their one writer: it checks who
// may write, resolve and delete (no `authorizeChange`: a comment changes no workspace file), reads
// `main` for the anchor and the fingerprint, and moves comments when a rename reaches `main`
// (`followRenames`, registered on `ModelService`). Comment text is never logged.

type CommentRow = typeof elementComments.$inferSelect;
/** A transaction of {@link Database}. */
type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type ReplyRow = typeof elementCommentReplies.$inferSelect;

/** Where failures and writes are logged (Fastify's logger fits). Ids only, never text. */
interface CommentLog {
  info(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface ProcessCommentServiceDeps {
  readonly db: Database;
  readonly models: ModelService;
  readonly recordAudit: RecordAudit;
  readonly log: CommentLog;
  readonly now?: () => Date;
}

/** `now` is what a new comment keeps; a comment of an earlier release may have `former`. */
interface Fingerprints {
  readonly now: string;
  readonly former: string;
}

/** `main` as the comments read it: its head, its model and what was computed on it so far. */
interface MainState {
  readonly commit: string;
  readonly model: CompanyModel;
  readonly fingerprints: Map<string, Promise<Fingerprints>>;
  /** The flow node ids of the processes' BPMN files, by process key. */
  readonly flowNodes: Map<string, Promise<ReadonlySet<string>>>;
}

const MAIN = "main";

/**
 * The transaction-scoped advisory lock a comment's insert and `followRenames` take, so a comment
 * written while its process is renamed is either moved by the rename or checked on the new head.
 */
const RENAME_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('c4v:process-comments', 0))`;

/** The API id of a stored comment or reply. */
function idOf(id: number): string {
  return String(id);
}

/** The stored id of an API id (the contract's `ProcessCommentId` is at most 15 digits). */
function storedId(id: string): number {
  return Number(id);
}

function notFound(): ApiProblem {
  return new ApiProblem("comment_not_found", "No such comment");
}

/** The process of `key` in `model`, or `undefined`. */
function processOf(model: CompanyModel, key: string): Process | undefined {
  const element = Object.hasOwn(model.elements, key)
    ? model.elements[key as ProcessKey]
    : undefined;
  return element?.kind === "process" ? element : undefined;
}

/**
 * True if `principal` may resolve comments on a process of `department` (an org key; `undefined`
 * for a process that is gone): Experts and admins always, KeyUsers of the process's department.
 */
export function mayResolve(principal: Principal, department: string | undefined): boolean {
  if (principal.role === "expert" || principal.role === "admin") return true;
  if (principal.role !== "keyuser" || department === undefined) return false;
  const id = department.startsWith("org:") ? department.slice(4) : department;
  return principal.departments.includes(id);
}

export class ProcessCommentService {
  private readonly db: Database;
  private readonly models: ModelService;
  private readonly recordAudit: RecordAudit;
  private readonly log: CommentLog;
  private readonly now: () => Date;
  /** The last `main` read, reused while the head stays. */
  private main: MainState | undefined;

  constructor(deps: ProcessCommentServiceDeps) {
    this.db = deps.db;
    this.models = deps.models;
    this.recordAudit = deps.recordAudit;
    this.log = deps.log;
    this.now = deps.now ?? (() => new Date());
  }

  /** `main`'s head and model, or `null` without a commit on `main`. */
  private async mainState(): Promise<MainState | null> {
    const compiled = await this.models.getCompiled(MAIN);
    if (compiled === null) return null;
    if (this.main?.commit !== compiled.commit) {
      this.main = {
        commit: compiled.commit,
        model: compiled.result.model,
        fingerprints: new Map(),
        flowNodes: new Map(),
      };
    }
    return this.main;
  }

  /** The text of a process's BPMN file at `commit`, or `null`. */
  private async bpmnText(commit: string, process: Process): Promise<string | null> {
    if (process.bpmnFile === undefined) return null;
    try {
      return await this.models.readFile(commit, process.bpmnFile);
    } catch {
      return null;
    }
  }

  /** The fingerprints of a process on `main`'s head, computed once per head. */
  private fingerprintsOn(state: MainState, process: Process): Promise<Fingerprints> {
    let found = state.fingerprints.get(process.key);
    if (found === undefined) {
      found = this.bpmnText(state.commit, process).then((bpmn) => ({
        now: processFingerprint(process, bpmn),
        former: formerFingerprint(process, bpmn),
      }));
      state.fingerprints.set(process.key, found);
    }
    return found;
  }

  /**
   * The comments, oldest first, deleted ones left out: of `process`, or all; `states` keeps those
   * in any of the states. Each with its live replies, whether its process changed since it was
   * written, and what `principal` may do with it.
   */
  async list(
    principal: Principal,
    query: { readonly process?: string | undefined; readonly states?: readonly string[] },
  ): Promise<ProcessCommentsResponse> {
    const conditions = [isNull(elementComments.deletedAt)];
    if (query.process !== undefined) {
      conditions.push(eq(elementComments.elementKey, query.process));
    } else {
      conditions.push(sql`${elementComments.elementKey} like 'process:%'`);
    }
    if (query.states !== undefined && query.states.length > 0) {
      conditions.push(inArray(elementComments.state, query.states as ProcessCommentState[]));
    }
    const rows = await this.loadRows(and(...conditions));
    const state = await this.mainState();
    const comments: ProcessComment[] = [];
    for (const record of rows) {
      comments.push(await this.commentOut(principal, state, record));
    }
    return { commit: state?.commit ?? null, comments };
  }

  /** The open comments per process key (deleted ones left out). */
  async openCounts(): Promise<Record<string, number>> {
    const rows = await this.db
      .select({ key: elementComments.elementKey, count: sql<number>`count(*)::int` })
      .from(elementComments)
      .where(
        and(
          isNull(elementComments.deletedAt),
          eq(elementComments.state, "open"),
          sql`${elementComments.elementKey} like 'process:%'`,
        ),
      )
      .groupBy(elementComments.elementKey)
      .orderBy(elementComments.elementKey);
    return Object.fromEntries(rows.map((row) => [row.key, Number(row.count)]));
  }

  /**
   * Writes a comment on a process of `main`'s head (`ref_not_found` without one,
   * `element_not_found` for no such process) or on one of its steps: a DSL step or a flow node of
   * its BPMN file (`element_not_found` otherwise). Records the head and the process's
   * fingerprint.
   */
  async create(
    principal: Principal,
    input: {
      readonly process: ProcessKey;
      readonly step?: string | undefined;
      readonly kind?: ProcessCommentKind | undefined;
      readonly body: string;
    },
  ): Promise<ProcessComment> {
    const state = await this.mainState();
    if (state === null) throw new ApiProblem("ref_not_found", "main has no commit yet");
    const process = processOf(state.model, input.process);
    if (process === undefined) {
      throw new ApiProblem("element_not_found", "No such process on main");
    }
    await this.requireStep(state, process, input.step);
    const inserted = await this.db.transaction(async (tx) => {
      // Under the rename lock, on the head as it is now: a rename that moved `main` meanwhile has
      // either moved the comments already (its key is gone) or waits for this insert.
      await tx.execute(RENAME_LOCK);
      const now = await this.mainState();
      if (now === null) throw new ApiProblem("ref_not_found", "main has no commit yet");
      const anchor = now.commit === state.commit ? process : processOf(now.model, input.process);
      if (anchor === undefined) {
        throw new ApiProblem("element_not_found", "No such process on main");
      }
      if (now.commit !== state.commit) await this.requireStep(now, anchor, input.step);
      const [held] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(elementComments)
        .where(
          and(eq(elementComments.elementKey, input.process), isNull(elementComments.deletedAt)),
        );
      if (Number(held?.count ?? 0) >= PROCESS_COMMENT_LIMITS.comments) {
        throw new ApiProblem("conflict", "The process holds the most comments", {
          limit: "comments",
          max: PROCESS_COMMENT_LIMITS.comments,
        });
      }
      const [row] = await tx
        .insert(elementComments)
        .values({
          elementKey: input.process,
          step: input.step ?? null,
          kind: input.kind ?? DEFAULT_PROCESS_COMMENT_KIND,
          body: input.body,
          author: principal.userId,
          commit: now.commit,
          fingerprint: (await this.fingerprintsOn(now, anchor)).now,
          createdAt: this.now(),
        })
        .returning({ id: elementComments.id });
      return row;
    });
    if (inserted === undefined) throw new Error("insert returned no comment");
    this.log.info({ comment: inserted.id }, "process comment written");
    return this.answer(principal, inserted.id);
  }

  /** `element_not_found` unless `step` is absent or a step of `process` ({@link hasStep}). */
  private async requireStep(
    state: MainState,
    process: Process,
    step: string | undefined,
  ): Promise<void> {
    if (step !== undefined && !(await this.hasStep(state, process, step))) {
      throw new ApiProblem("element_not_found", "The process has no such step");
    }
  }

  /** A DSL step of `process`, or a flow node of its BPMN file on `main`'s head. */
  private async hasStep(state: MainState, process: Process, step: string): Promise<boolean> {
    if (process.steps.some((candidate) => candidate.id === step)) return true;
    return (await this.flowNodesOn(state, process)).has(step);
  }

  /**
   * The flow node ids of a process's BPMN file on `main`'s head, read by the compile worker once
   * per head; empty without a file that parses. A read that fails rejects and is not kept.
   */
  private flowNodesOn(state: MainState, process: Process): Promise<ReadonlySet<string>> {
    let found = state.flowNodes.get(process.key);
    if (found === undefined) {
      found = (async () => {
        const file = process.bpmnFile;
        const bpmn = file === undefined ? null : await this.models.readFile(state.commit, file);
        const nodes = bpmn === null ? null : await this.models.diagramNodes(bpmn);
        return new Set((nodes ?? []).map((node) => node.id));
      })();
      state.flowNodes.set(process.key, found);
      found.catch(() => state.flowNodes.delete(process.key));
    }
    return found;
  }

  /**
   * Adds a reply to a live comment (`comment_not_found` otherwise; `conflict` past
   * `PROCESS_COMMENT_LIMITS.replies`). The comment's row is locked first, as its author's delete
   * locks it, so a reply never lands under a comment deleted meanwhile.
   */
  async reply(principal: Principal, id: string, body: string): Promise<ProcessComment> {
    const comment = await this.db.transaction(async (tx) => {
      const live = await this.lockedComment(tx, id);
      const [held] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(elementCommentReplies)
        .where(
          and(eq(elementCommentReplies.comment, live.id), isNull(elementCommentReplies.deletedAt)),
        );
      if (Number(held?.count ?? 0) >= PROCESS_COMMENT_LIMITS.replies) {
        throw new ApiProblem("conflict", "The comment holds the most replies", {
          limit: "replies",
          max: PROCESS_COMMENT_LIMITS.replies,
        });
      }
      await tx.insert(elementCommentReplies).values({
        comment: live.id,
        body,
        author: principal.userId,
        createdAt: this.now(),
      });
      return live;
    });
    this.log.info({ comment: comment.id }, "process comment answered");
    return this.answer(principal, comment.id);
  }

  /**
   * Sets a comment's state: Experts, admins and KeyUsers of the process's department on `main`
   * (`forbidden` otherwise); records who and when.
   */
  async setState(
    principal: Principal,
    id: string,
    next: ProcessCommentState,
  ): Promise<ProcessComment> {
    const comment = await this.liveComment(id);
    const state = await this.mainState();
    const process = state === null ? undefined : processOf(state.model, comment.elementKey);
    if (!mayResolve(principal, process?.department)) {
      throw new ApiProblem("forbidden", "Only Experts, admins and the department's KeyUsers", {
        reason: principal.role === "keyuser" ? "department" : "role",
      });
    }
    await this.db
      .update(elementComments)
      .set({ state: next, stateChangedAt: this.now(), stateChangedBy: principal.userId })
      .where(eq(elementComments.id, comment.id));
    this.log.info({ comment: comment.id, state: next }, "process comment state set");
    return this.answer(principal, comment.id);
  }

  /**
   * Soft-deletes a comment: its author while it has no live reply (`conflict` once one exists),
   * admins always (`forbidden` otherwise). Its text and its replies' are emptied; one `process-comment-delete`
   * audit event in the delete's transaction, never the text.
   */
  async delete(principal: Principal, transport: Transport, id: string): Promise<void> {
    await this.softDelete(principal, transport, id, null);
  }

  /** Soft-deletes a reply: its author or an admin (`forbidden` otherwise); audited. */
  async deleteReply(
    principal: Principal,
    transport: Transport,
    id: string,
    replyId: string,
  ): Promise<void> {
    const comment = await this.liveComment(id);
    const [reply] = await this.db
      .select()
      .from(elementCommentReplies)
      .where(
        and(
          eq(elementCommentReplies.id, storedId(replyId)),
          eq(elementCommentReplies.comment, comment.id),
          isNull(elementCommentReplies.deletedAt),
        ),
      );
    if (reply === undefined) throw notFound();
    if (principal.role !== "admin" && reply.author !== principal.userId) {
      throw new ApiProblem("forbidden", "Only the author or an admin deletes a reply", {
        reason: "role",
      });
    }
    await this.softDelete(principal, transport, id, reply);
  }

  /**
   * Soft-deletes the comment `id` (`reply` `null`) or one of its replies, on the comment's locked
   * row. A comment: its author while it has no live reply (`conflict` once one exists), admins
   * always (`forbidden` otherwise), and an admin's delete empties its live replies with it.
   */
  private async softDelete(
    principal: Principal,
    transport: Transport,
    id: string,
    reply: ReplyRow | null,
  ): Promise<void> {
    const now = this.now();
    const comment = await this.db.transaction(async (tx) => {
      const comment = await this.lockedComment(tx, id);
      if (reply === null) {
        if (principal.role !== "admin") {
          if (comment.author !== principal.userId) {
            throw new ApiProblem("forbidden", "Only the author or an admin deletes a comment", {
              reason: "role",
            });
          }
          const [held] = await tx
            .select({ id: elementCommentReplies.id })
            .from(elementCommentReplies)
            .where(
              and(
                eq(elementCommentReplies.comment, comment.id),
                isNull(elementCommentReplies.deletedAt),
              ),
            )
            .limit(1);
          if (held !== undefined) {
            throw new ApiProblem("conflict", "A comment with replies is deleted by an admin only");
          }
        }
        await tx
          .update(elementComments)
          .set({ body: "", deletedAt: now, deletedBy: principal.userId })
          .where(eq(elementComments.id, comment.id));
        await tx
          .update(elementCommentReplies)
          .set({ body: "", deletedAt: now, deletedBy: principal.userId })
          .where(
            and(
              eq(elementCommentReplies.comment, comment.id),
              isNull(elementCommentReplies.deletedAt),
            ),
          );
      } else {
        await tx
          .update(elementCommentReplies)
          .set({ body: "", deletedAt: now, deletedBy: principal.userId })
          .where(eq(elementCommentReplies.id, reply.id));
      }
      await recordAuditSafely(
        (event) => this.recordAudit(event, tx),
        {
          type: "process-comment-delete",
          actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
          comment: idOf(comment.id),
          process: comment.elementKey,
          reply: reply === null ? null : idOf(reply.id),
        },
        this.log,
        { comment: comment.id },
      );
      return comment;
    });
    this.log.info(
      { comment: comment.id, ...(reply === null ? {} : { reply: reply.id }) },
      "process comment deleted",
    );
  }

  /**
   * Moves the comments of every renamed key to its new key (`ModelService.onKeysRenamedOnMain`):
   * the F2 rename and `renameProcess` committed onto `main`, or merged into it with a proposal.
   * One transaction; the pairs are applied together, so a chain `a → b`, `b → c` cannot move
   * one comment twice.
   */
  async followRenames(renamed: { readonly renamedKeys: RenamedKeys }): Promise<void> {
    const pairs = Object.entries(renamed.renamedKeys).filter(([from]) =>
      from.startsWith("process:"),
    );
    if (pairs.length === 0) return;
    await this.db.transaction(async (tx) => {
      await tx.execute(RENAME_LOCK);
      const rows = await tx
        .select({ id: elementComments.id, key: elementComments.elementKey })
        .from(elementComments)
        .where(
          inArray(
            elementComments.elementKey,
            pairs.map(([from]) => from),
          ),
        );
      const next = new Map(pairs);
      for (const row of rows) {
        const to = next.get(row.key);
        if (to !== undefined) {
          await tx
            .update(elementComments)
            .set({ elementKey: to })
            .where(eq(elementComments.id, row.id));
        }
      }
      if (rows.length > 0)
        this.log.info({ count: rows.length }, "process comments followed a rename");
    });
  }

  /**
   * Moves the comments a rename left behind (#425): a process stopped after a commit or merge
   * moved `main` and before {@link followRenames} ran. Each comment whose key is no process on
   * `main` follows the `C4visual-Renamed-Key` trailers of the app's own commits between the
   * commit it was written on and the head, oldest first; it moves when that ends on a process of
   * `main`. A removed process's comments stay. Run once at startup; answers how many moved.
   */
  async followMissedRenames(): Promise<number> {
    // The comments first: an install without any compiles nothing at startup.
    const anchors = await this.db
      .selectDistinct({ key: elementComments.elementKey, commit: elementComments.commit })
      .from(elementComments)
      .where(sql`${elementComments.elementKey} like 'process:%'`)
      .orderBy(elementComments.elementKey, elementComments.commit);
    if (anchors.length === 0) return 0;
    const state = await this.mainState();
    if (state === null) return 0;
    let moved = 0;
    for (const anchor of anchors) {
      if (processOf(state.model, anchor.key) !== undefined) continue;
      const key = await keyRenamedSince(
        { db: this.db, models: this.models },
        anchor.key,
        anchor.commit,
        state.commit,
      );
      if (key === anchor.key || processOf(state.model, key) === undefined) continue;
      const rows = await this.db.transaction(async (tx) => {
        await tx.execute(RENAME_LOCK);
        return tx
          .update(elementComments)
          .set({ elementKey: key })
          .where(
            and(
              eq(elementComments.elementKey, anchor.key),
              eq(elementComments.commit, anchor.commit),
            ),
          )
          .returning({ id: elementComments.id });
      });
      moved += rows.length;
    }
    if (moved > 0) this.log.info({ count: moved }, "process comments followed a missed rename");
    return moved;
  }

  /** A comment that is not deleted, or `comment_not_found`. */
  private async liveComment(id: string): Promise<CommentRow> {
    const [row] = await this.db
      .select()
      .from(elementComments)
      .where(and(eq(elementComments.id, storedId(id)), isNull(elementComments.deletedAt)));
    if (row === undefined || !row.elementKey.startsWith("process:")) throw notFound();
    return row;
  }

  /** A live comment's row, locked for the transaction `tx`, or `comment_not_found`. */
  private async lockedComment(tx: Transaction, id: string): Promise<CommentRow> {
    const [row] = await tx
      .select()
      .from(elementComments)
      .where(and(eq(elementComments.id, storedId(id)), isNull(elementComments.deletedAt)))
      .for("update");
    if (row === undefined || !row.elementKey.startsWith("process:")) throw notFound();
    return row;
  }

  /**
   * The live replies of the comments matching `where`, oldest first, with their authors' names:
   * one subquery, never a parameter per comment.
   */
  private async liveReplies(
    where: SQL | undefined,
  ): Promise<{ readonly row: ReplyRow; readonly authorName: string | null }[]> {
    return this.db
      .select({ row: elementCommentReplies, authorName: users.displayName })
      .from(elementCommentReplies)
      .innerJoin(users, eq(users.id, elementCommentReplies.author))
      .where(
        and(
          inArray(
            elementCommentReplies.comment,
            this.db.select({ id: elementComments.id }).from(elementComments).where(where),
          ),
          isNull(elementCommentReplies.deletedAt),
        ),
      )
      .orderBy(asc(elementCommentReplies.id));
  }

  /** The comments matching `where`, oldest first, with authors and replies. */
  private async loadRows(where: SQL | undefined): Promise<StoredComment[]> {
    const author = alias(users, "comment_author");
    const changer = alias(users, "state_changer");
    const rows = await this.db
      .select({
        row: elementComments,
        authorName: author.displayName,
        changerName: changer.displayName,
      })
      .from(elementComments)
      .innerJoin(author, eq(author.id, elementComments.author))
      .leftJoin(changer, eq(changer.id, elementComments.stateChangedBy))
      .where(where)
      .orderBy(asc(elementComments.id));
    const replies = rows.length === 0 ? [] : await this.liveReplies(where);
    const byComment = new Map<number, (typeof replies)[number][]>();
    for (const reply of replies) {
      const list = byComment.get(reply.row.comment) ?? [];
      list.push(reply);
      byComment.set(reply.row.comment, list);
    }
    return rows.map((entry) => ({ ...entry, replies: byComment.get(entry.row.id) ?? [] }));
  }

  /** One comment as the API shows it to `principal`. */
  private async answer(principal: Principal, id: number): Promise<ProcessComment> {
    const [record] = await this.loadRows(eq(elementComments.id, id));
    if (record === undefined) throw notFound();
    return this.commentOut(principal, await this.mainState(), record);
  }

  private async commentOut(
    principal: Principal,
    state: MainState | null,
    record: StoredComment,
  ): Promise<ProcessComment> {
    const { row } = record;
    const process = state === null ? undefined : processOf(state.model, row.elementKey);
    const changedSince =
      state !== null &&
      process !== undefined &&
      row.commit !== state.commit &&
      !Object.values(await this.fingerprintsOn(state, process)).includes(row.fingerprint);
    const admin = principal.role === "admin";
    const replies: ProcessCommentReply[] = record.replies.map((reply) => ({
      id: idOf(reply.row.id),
      author: { id: reply.row.author, displayName: reply.authorName },
      body: reply.row.body,
      createdAt: reply.row.createdAt.toISOString(),
      canDelete: admin || reply.row.author === principal.userId,
    }));
    return {
      id: idOf(row.id),
      process: row.elementKey as ProcessKey,
      ...(row.step === null ? {} : { step: row.step }),
      kind: row.kind,
      state: row.state,
      body: row.body,
      author: { id: row.author, displayName: record.authorName },
      createdAt: row.createdAt.toISOString(),
      commit: row.commit,
      changedSince,
      stateChangedBy:
        row.stateChangedBy === null
          ? null
          : { id: row.stateChangedBy, displayName: record.changerName },
      stateChangedAt: row.stateChangedAt?.toISOString() ?? null,
      replies,
      canResolve: mayResolve(principal, process?.department),
      canDelete: admin || (row.author === principal.userId && replies.length === 0),
    };
  }
}

interface StoredComment {
  readonly row: CommentRow;
  readonly authorName: string | null;
  readonly changerName: string | null;
  readonly replies: readonly { readonly row: ReplyRow; readonly authorName: string | null }[];
}
