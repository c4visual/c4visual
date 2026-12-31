import {
  type ProposalComment,
  type ProposalDetail,
  type ProposalReview,
  type ProposalSummary,
  roleAllows,
  type Session,
} from "@c4visual/api-contract";
import type { ElementKey } from "@c4visual/model";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { hasOpenChangesRequest } from "./my-proposals";
import { HEAD_MISSING_KEY } from "./proposal-text";

// The Gespräch of a proposal's review page (ADR-0023: one thread per proposal, plain text, an
// optional anchor to a changed element, an Expert's or admin's 'Rückfrage'): the rules behind the
// thread, the comment box and the diff rows' comment buttons, apart from the rendering. The
// server decides what a role may do (invariant 8); these only hide what it would refuse.

/** Who looks at the thread: the session's user and role. */
export type ConversationViewer = Pick<Session, "user" | "role">;

/** Comments not deleted: the count of the panel header. */
export function liveComments(comments: readonly ProposalComment[]): ProposalComment[] {
  return comments.filter((comment) => comment.deletedAt === null);
}

/** How many comments not deleted are anchored to `key` (the diff row's comment button). */
export function anchoredCount(comments: readonly ProposalComment[], key: ElementKey): number {
  return comments.filter((comment) => comment.deletedAt === null && comment.elementKey === key)
    .length;
}

/**
 * The elements a comment may anchor to ("Bezieht sich auf"): what the proposal changes, in the
 * order of the diff (added, changed, removed), each once. Without the review only the whole
 * proposal is offered.
 */
export function anchorOptions(review: ProposalReview | undefined): ElementKey[] {
  if (review === undefined) return [];
  const keys = [
    ...review.diff.added.map((entry) => entry.key),
    ...review.diff.changed.map((entry) => entry.key),
    ...review.diff.removed.map((entry) => entry.key),
  ];
  return [...new Set(keys)];
}

/** True when the viewer created the proposal. */
export function isAuthor(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "createdBy">,
): boolean {
  return viewer !== undefined && viewer.user.id === proposal.createdBy.id;
}

/** Comments are written only while the proposal is open (`proposal_not_open` otherwise). */
export function canComment(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "status">,
): boolean {
  return viewer !== undefined && viewer.role !== null && proposal.status === "open";
}

/**
 * "Als Rückfrage markieren": Experts and admins on an open proposal they did not create (a
 * Rückfrage goes to the author; the server refuses it from anyone else with `forbidden`), and a KeyUser who may approve it
 * (ADR-0051).
 */
export function canRequestChanges(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "status" | "createdBy"> & Pick<ProposalDetail, "approval">,
): boolean {
  const approves = proposal.approval?.by === "department" && proposal.approval.allowed;
  return (
    canComment(viewer, proposal) &&
    (roleAllows("expert", viewer?.role) || approves) &&
    !isAuthor(viewer, proposal)
  );
}

/** "Bearbeiten": one's own comment, not deleted, on an open proposal (admins included). */
export function canEditComment(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "status">,
  comment: ProposalComment,
): boolean {
  return (
    canComment(viewer, proposal) &&
    comment.deletedAt === null &&
    comment.author.id === viewer?.user.id
  );
}

/**
 * "Löschen": one's own comment, or any as an admin, not deleted, on an open proposal. An admin
 * also deletes any comment on a merged, declined or withdrawn proposal, for a data-protection
 * request; anyone else's delete there is `proposal_not_open`.
 */
export function canDeleteComment(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "status">,
  comment: ProposalComment,
): boolean {
  if (comment.deletedAt !== null || viewer === undefined) return false;
  if (viewer.role === "admin") return true;
  return canComment(viewer, proposal) && comment.author.id === viewer.user.id;
}

/**
 * The author answers an open Rückfrage: the box reads "Antwort" / "Senden" and is anchored like
 * the Rückfrage, and the notice under the page header asks for the answer.
 */
export function isReplying(
  viewer: ConversationViewer | undefined,
  proposal: Pick<ProposalSummary, "status" | "reviewState" | "createdBy">,
): boolean {
  return isAuthor(viewer, proposal) && hasOpenChangesRequest(proposal);
}

/**
 * The anchor the box shows: the one chosen (`null` for the whole proposal), else, while the author
 * replies, the open Rückfrage's; an anchor the proposal no longer changes falls back to the whole
 * proposal.
 */
export function shownAnchor(
  chosen: ElementKey | null | undefined,
  options: readonly ElementKey[],
  replyTo: ProposalComment | undefined,
): ElementKey | null {
  const anchor = chosen === undefined ? (replyTo?.elementKey ?? null) : chosen;
  return anchor !== null && options.includes(anchor) ? anchor : null;
}

/** The sentence for a failed comment write, by the API's error code. */
export type CommentErrorKey =
  | "proposals.review.conversation.error.forbidden"
  | "proposals.review.conversation.error.closed"
  | "proposals.review.conversation.error.element"
  | "proposals.review.conversation.error.gone"
  | "proposals.review.conversation.error.invalid"
  | "proposals.review.conversation.error.generic"
  | "shell.unknown.comment"
  | "shell.unknown.again"
  | "shell.unknown.page"
  | typeof HEAD_MISSING_KEY;

/** `then`: what to do when nobody knows whether it came in. */
export function commentErrorKey(
  error: unknown,
  then: "comment" | "again" | "page" = "comment",
): CommentErrorKey {
  if (isOutcomeUnknown(error)) return `shell.unknown.${then}`;
  const code = error instanceof ApiRequestError ? error.code : undefined;
  switch (code) {
    case "forbidden":
      return "proposals.review.conversation.error.forbidden";
    case "proposal_not_open":
      return "proposals.review.conversation.error.closed";
    case "element_not_found":
      return "proposals.review.conversation.error.element";
    case "comment_not_found":
    case "proposal_not_found":
      return "proposals.review.conversation.error.gone";
    case "bad_request":
      return "proposals.review.conversation.error.invalid";
    case "proposal_head_missing":
      // An anchored comment needs the head commit to check the element: gone after a
      // partial restore, an admin must restore the backup.
      return HEAD_MISSING_KEY;
    default:
      return "proposals.review.conversation.error.generic";
  }
}

/** True for a text the server takes: 1-4000 characters, not only whitespace (`CommentBody`). */
export function isCommentText(body: string): boolean {
  return body.trim() !== "" && body.length <= COMMENT_MAX;
}

/** Longest comment text (`CommentBody` of the contract). */
export const COMMENT_MAX = 4000;
