import {
  DEFAULT_PROCESS_COMMENT_KIND,
  type ProcessComment,
  type ProcessCommentKind,
  type ProcessCommentReply,
  type ProcessCommentState,
  type ProcessCommentsResponse,
} from "@c4visual/api-contract";
import { parseBpmn } from "@c4visual/bpmn";
import type { CompanyModel, Process, ProcessKey, RenamedKeys } from "@c4visual/model";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { elementCommentReplies, elementComments, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { processFingerprint } from "./fingerprint.ts";

// Comments on processes and their steps (ADR-0044): app data in PostgreSQL, never in git, anchored
// by the process key and optionally a step id. This service is their one writer: it checks who
// may write, resolve and delete (no `authorizeChange`: a comment changes no workspace file), reads
// `main` for the anchor and the fingerprint, and moves comments when a rename reaches `main`
// (`followRenames`, registered on `ModelService`). Comment text is never logged.

type CommentRow = typeof elementComments.$inferSelect;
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

/** `main` as the comments read it: its head, its model and the fingerprints computed so far. */
interface MainState {
  readonly commit: string;
  readonly model: CompanyModel;
  readonly fingerprints: Map<string, Promise<string>>;
}

const MAIN = "main";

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

  /** The fingerprint of a process on `main`'s head, computed once per head. */
  private fingerprintOn(state: MainState, process: Process): Promise<string> {
    let found = state.fingerprints.get(process.key);
    if (found === undefined) {
      found = this.bpmnText(state.commit, process).then((bpmn) =>
        processFingerprint(process, bpmn),
      );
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
    if (input.step !== undefined && !(await this.hasStep(state, process, input.step))) {
      throw new ApiProblem("element_not_found", "The process has no such step");
    }
    const [inserted] = await this.db
      .insert(elementComments)
      .values({
        elementKey: input.process,
        step: input.step ?? null,
        kind: input.kind ?? DEFAULT_PROCESS_COMMENT_KIND,
        body: input.body,
        author: principal.userId,
        commit: state.commit,
        fingerprint: await this.fingerprintOn(state, process),
        createdAt: this.now(),
      })
      .returning({ id: elementComments.id });
    if (inserted === undefined) throw new Error("insert returned no comment");
    this.log.info({ comment: inserted.id }, "process comment written");
    return this.answer(principal, inserted.id);
  }

  /** A DSL step of `process`, or a flow node of its BPMN file on `main`'s head. */
  private async hasStep(state: MainState, process: Process, step: string): Promise<boolean> {
    if (process.steps.some((candidate) => candidate.id === step)) return true;
    const bpmn = await this.bpmnText(state.commit, process);
    if (bpmn === null) return false;
    const parsed = await parseBpmn(bpmn);
    return parsed.ok && parsed.document.flowNodes.some((node) => node.id === step);
  }

  /** Adds a reply to a live comment (`comment_not_found` otherwise). */
  async reply(principal: Principal, id: string, body: string): Promise<ProcessComment> {
    const comment = await this.liveComment(id);
    await this.db.insert(elementCommentReplies).values({
      comment: comment.id,
      body,
      author: principal.userId,
      createdAt: this.now(),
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
   * admins always (`forbidden` otherwise). Its text is emptied; one `process-comment-delete`
   * audit event in the delete's transaction, never the text.
   */
  async delete(principal: Principal, transport: Transport, id: string): Promise<void> {
    const comment = await this.liveComment(id);
    const admin = principal.role === "admin";
    if (!admin) {
      if (comment.author !== principal.userId) {
        throw new ApiProblem("forbidden", "Only the author or an admin deletes a comment", {
          reason: "role",
        });
      }
      if ((await this.liveReplies([comment.id])).length > 0) {
        throw new ApiProblem("conflict", "A comment with replies is deleted by an admin only");
      }
    }
    await this.softDelete(principal, transport, comment, null);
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
    await this.softDelete(principal, transport, comment, reply);
  }

  private async softDelete(
    principal: Principal,
    transport: Transport,
    comment: CommentRow,
    reply: ReplyRow | null,
  ): Promise<void> {
    const now = this.now();
    await this.db.transaction(async (tx) => {
      if (reply === null) {
        await tx
          .update(elementComments)
          .set({ body: "", deletedAt: now, deletedBy: principal.userId })
          .where(eq(elementComments.id, comment.id));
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

  /** A comment that is not deleted, or `comment_not_found`. */
  private async liveComment(id: string): Promise<CommentRow> {
    const [row] = await this.db
      .select()
      .from(elementComments)
      .where(and(eq(elementComments.id, storedId(id)), isNull(elementComments.deletedAt)));
    if (row === undefined || !row.elementKey.startsWith("process:")) throw notFound();
    return row;
  }

  /** The live replies of the comments, oldest first, with their authors' names. */
  private async liveReplies(
    comments: readonly number[],
  ): Promise<{ readonly row: ReplyRow; readonly authorName: string | null }[]> {
    if (comments.length === 0) return [];
    return this.db
      .select({ row: elementCommentReplies, authorName: users.displayName })
      .from(elementCommentReplies)
      .innerJoin(users, eq(users.id, elementCommentReplies.author))
      .where(
        and(
          inArray(elementCommentReplies.comment, [...comments]),
          isNull(elementCommentReplies.deletedAt),
        ),
      )
      .orderBy(asc(elementCommentReplies.id));
  }

  /** The comments matching `where`, oldest first, with authors and replies. */
  private async loadRows(where: ReturnType<typeof and>): Promise<StoredComment[]> {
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
    const replies = await this.liveReplies(rows.map((entry) => entry.row.id));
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
      (await this.fingerprintOn(state, process)) !== row.fingerprint;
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
