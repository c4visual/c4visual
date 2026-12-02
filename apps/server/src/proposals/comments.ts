import type { ProposalComment, ProposalReviewState } from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { and, eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { proposalComments, users } from "../db/schema.ts";
import type { ProposalEventRecord } from "./store.ts";

// The comment thread of a proposal (ADR-0023): one per proposal, plain text, optionally anchored
// to an element, an Expert's or admin's comment possibly a 'Rückfrage'. App data in PostgreSQL;
// only proposals/proposal-service.ts writes these rows. Comment text is never logged.

export type CommentRow = typeof proposalComments.$inferSelect;

/** A stored comment with its author as the API shows them. */
export interface CommentRecord {
  readonly row: CommentRow;
  readonly authorName: string | null;
}

/** The API's id of a stored comment: its identity as decimal text. */
export function commentIdOf(id: number): string {
  return String(id);
}

/**
 * The stored id of an API comment id, or `null` if no stored comment can have it (the contract's
 * `CommentId` also allows letters and longer ids).
 */
export function storedCommentId(id: string): number | null {
  return /^[1-9][0-9]{0,14}$/.test(id) ? Number(id) : null;
}

export async function insertComment(
  db: Database,
  comment: {
    readonly number: number;
    readonly author: string;
    readonly body: string;
    readonly elementKey: string | null;
    readonly requestsChanges: boolean;
    readonly at: Date;
  },
): Promise<CommentRow> {
  const [inserted] = await db
    .insert(proposalComments)
    .values({
      number: comment.number,
      author: comment.author,
      body: comment.body,
      elementKey: comment.elementKey,
      requestsChanges: comment.requestsChanges,
      createdAt: comment.at,
    })
    .returning();
  if (!inserted) throw new Error("insert returned no comment");
  return inserted;
}

export async function updateComment(
  db: Database,
  id: number,
  values: Partial<Pick<CommentRow, "body" | "editedAt" | "deletedAt" | "deletedBy">>,
): Promise<void> {
  await db.update(proposalComments).set(values).where(eq(proposalComments.id, id));
}

const commentColumns = { row: proposalComments, authorName: users.displayName } as const;

/** One comment of proposal `number`, deleted ones included, or `null`. */
export async function loadComment(
  db: Database,
  number: number,
  id: number,
): Promise<CommentRecord | null> {
  const [entry] = await db
    .select(commentColumns)
    .from(proposalComments)
    .innerJoin(users, eq(users.id, proposalComments.author))
    .where(and(eq(proposalComments.number, number), eq(proposalComments.id, id)));
  return entry ?? null;
}

/** The thread of proposal `number`, oldest first, deleted comments in place. */
export async function loadComments(db: Database, number: number): Promise<CommentRecord[]> {
  return db
    .select(commentColumns)
    .from(proposalComments)
    .innerJoin(users, eq(users.id, proposalComments.author))
    .where(eq(proposalComments.number, number))
    .orderBy(proposalComments.id);
}

/** The API's comment: a deleted one keeps its place with an empty body. */
export function commentOf(record: CommentRecord): ProposalComment {
  const { row } = record;
  return {
    id: commentIdOf(row.id),
    proposal: row.number,
    author: { id: row.author, displayName: record.authorName },
    body: row.deletedAt === null ? row.body : "",
    ...(row.elementKey === null ? {} : { elementKey: row.elementKey as ElementKey }),
    requestsChanges: row.requestsChanges,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

/**
 * The review state once a 'Rückfrage' is deleted (ADR-0023): `changes_requested` while a
 * Rückfrage that is not deleted (`openRequests`, comment ids as stored in the events) is newer
 * than the author's last reply, commit or refresh and than the last restart of the review;
 * `null` otherwise. Reads the timeline from the newest event back: a `commented` event of a
 * live Rückfrage keeps the state; the creator's `commented`, `committed` or `refreshed` event
 * and any `review_restarted` event (a force push restarts the review, whoever pushed) end the
 * search.
 */
export function reviewStateAfterDelete(
  events: readonly ProposalEventRecord[],
  createdBy: string,
  openRequests: ReadonlySet<string>,
): ProposalReviewState | null {
  for (let index = events.length - 1; index >= 0; index--) {
    const { row } = events[index] as ProposalEventRecord;
    if (row.type === "review_restarted") {
      return null;
    }
    const data = row.data as { comment?: unknown; requestsChanges?: unknown };
    if (
      row.type === "commented" &&
      data.requestsChanges === true &&
      typeof data.comment === "string" &&
      openRequests.has(data.comment)
    ) {
      return "changes_requested";
    }
    if (
      row.actor === createdBy &&
      (row.type === "commented" || row.type === "committed" || row.type === "refreshed")
    ) {
      return null;
    }
  }
  return null;
}
