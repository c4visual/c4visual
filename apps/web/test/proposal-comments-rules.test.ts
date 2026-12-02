// The rules behind the Gespräch of a proposal: counts and anchors, who may mark a
// Rückfrage, edit and delete, when the author replies, and the sentence of a failed write.
import type { ProposalComment, Session } from "@c4visual/api-contract";
import { describe, expect, test } from "vitest";
import {
  anchoredCount,
  anchorOptions,
  canComment,
  canDeleteComment,
  canEditComment,
  canRequestChanges,
  commentErrorKey,
  isCommentText,
  isReplying,
  liveComments,
  shownAnchor,
} from "../src/features/proposals/proposal-conversation";
import { ApiRequestError } from "../src/lib/api";
import { proposalComments, proposalDetail, proposalReview } from "./proposal-review-fixtures";

const SABINE = { id: "u-sabine", displayName: "Sabine Krüger" };
const viewer = (id: string, role: Session["role"]) => ({ user: { id, displayName: id }, role });
const EXPERT = viewer("u-dirk", "expert");
const ADMIN = viewer("u-admin", "admin");
const KEYUSER = { user: SABINE, role: "keyuser" as const };
const VIEWER = viewer("u-mia", "viewer");
const NO_ROLE = viewer("u-new", null);

const OPEN = proposalDetail();
const CLOSED = proposalDetail({ status: "merged", reviewState: undefined });
const [SABINES, DIRKS] = proposalComments() as [ProposalComment, ProposalComment];
const DELETED: ProposalComment = { ...DIRKS, body: "", deletedAt: "2025-11-03T10:00:00.000Z" };

describe("counts and anchors", () => {
  test("live comments and the anchored count leave deleted ones out", () => {
    expect(liveComments([SABINES, DELETED])).toEqual([SABINES]);
    expect(anchoredCount([SABINES, DIRKS], "element:vertrieb.messeleads")).toBe(1);
    expect(anchoredCount([SABINES, DELETED], "element:vertrieb.messeleads")).toBe(0);
    expect(anchoredCount([SABINES, DIRKS], "element:crm")).toBe(0);
  });

  test("the anchor options are the changed elements in diff order, each once", () => {
    expect(anchorOptions(undefined)).toEqual([]);
    expect(anchorOptions(proposalReview())).toEqual([
      "element:vertrieb.messeleads",
      "element:crm",
      "role:vertrieb.aussendienst",
      "element:einkauf.lieferantenbewertung",
    ]);
  });

  test("the shown anchor: the chosen one, else the Rückfrage's, and only a changed element", () => {
    const options = anchorOptions(proposalReview());
    expect(shownAnchor(undefined, options, undefined)).toBeNull();
    expect(shownAnchor(undefined, options, DIRKS)).toBe("element:vertrieb.messeleads");
    expect(shownAnchor(null, options, DIRKS)).toBeNull();
    expect(shownAnchor("element:crm", options, DIRKS)).toBe("element:crm");
    expect(shownAnchor("element:gone", [], DIRKS)).toBeNull();
    expect(shownAnchor(undefined, [], DIRKS)).toBeNull();
  });
});

describe("who may do what (the server decides; these hide what it refuses)", () => {
  test("every role comments on an open proposal; nobody on a closed one or without a role", () => {
    for (const user of [EXPERT, ADMIN, KEYUSER, VIEWER]) {
      expect(canComment(user, OPEN)).toBe(true);
      expect(canComment(user, CLOSED)).toBe(false);
    }
    expect(canComment(NO_ROLE, OPEN)).toBe(false);
    expect(canComment(undefined, OPEN)).toBe(false);
  });

  test("a Rückfrage: Experts and admins other than the author", () => {
    expect(canRequestChanges(EXPERT, OPEN)).toBe(true);
    expect(canRequestChanges(ADMIN, OPEN)).toBe(true);
    expect(canRequestChanges(KEYUSER, OPEN)).toBe(false);
    expect(canRequestChanges(VIEWER, OPEN)).toBe(false);
    expect(canRequestChanges(EXPERT, CLOSED)).toBe(false);
    expect(canRequestChanges(EXPERT, proposalDetail({ createdBy: EXPERT.user }))).toBe(false);
  });

  test("own comments are edited by their author only, deleted by the author or an admin", () => {
    expect(canEditComment(EXPERT, OPEN, DIRKS)).toBe(true);
    expect(canEditComment(EXPERT, OPEN, SABINES)).toBe(false);
    expect(canEditComment(ADMIN, OPEN, SABINES)).toBe(false);
    expect(canEditComment(EXPERT, CLOSED, DIRKS)).toBe(false);
    expect(canEditComment(EXPERT, OPEN, DELETED)).toBe(false);
    expect(canDeleteComment(KEYUSER, OPEN, SABINES)).toBe(true);
    expect(canDeleteComment(KEYUSER, OPEN, DIRKS)).toBe(false);
    expect(canDeleteComment(ADMIN, OPEN, SABINES)).toBe(true);
    expect(canDeleteComment(ADMIN, OPEN, DELETED)).toBe(false);
    // On a closed proposal only an admin deletes, any comment; edits stay closed.
    expect(canDeleteComment(ADMIN, CLOSED, SABINES)).toBe(true);
    expect(canDeleteComment(ADMIN, CLOSED, DELETED)).toBe(false);
    expect(canEditComment(ADMIN, CLOSED, SABINES)).toBe(false);
    expect(canDeleteComment(KEYUSER, CLOSED, SABINES)).toBe(false);
    expect(canDeleteComment(EXPERT, CLOSED, DIRKS)).toBe(false);
    expect(canDeleteComment(undefined, CLOSED, SABINES)).toBe(false);
  });

  test("the author replies while a Rückfrage is open", () => {
    expect(isReplying(KEYUSER, OPEN)).toBe(true);
    expect(isReplying(EXPERT, OPEN)).toBe(false);
    expect(isReplying(KEYUSER, proposalDetail({ reviewState: undefined }))).toBe(false);
    expect(isReplying(KEYUSER, CLOSED)).toBe(false);
  });
});

describe("texts and failures", () => {
  test("a comment has 1-4000 characters and not only whitespace", () => {
    expect(isCommentText("ok")).toBe(true);
    expect(isCommentText("  \n ")).toBe(false);
    expect(isCommentText("")).toBe(false);
    expect(isCommentText("x".repeat(4000))).toBe(true);
    expect(isCommentText("x".repeat(4001))).toBe(false);
  });

  test("each refusal has its sentence", () => {
    const error = (code: ConstructorParameters<typeof ApiRequestError>[0], status: number) =>
      new ApiRequestError(code, status, code);
    expect(commentErrorKey(error("forbidden", 403))).toBe(
      "proposals.review.conversation.error.forbidden",
    );
    expect(commentErrorKey(error("proposal_not_open", 409))).toBe(
      "proposals.review.conversation.error.closed",
    );
    expect(commentErrorKey(error("element_not_found", 404))).toBe(
      "proposals.review.conversation.error.element",
    );
    expect(commentErrorKey(error("comment_not_found", 404))).toBe(
      "proposals.review.conversation.error.gone",
    );
    expect(commentErrorKey(error("bad_request", 400))).toBe(
      "proposals.review.conversation.error.invalid",
    );
    expect(commentErrorKey(error("proposal_head_missing", 404))).toBe(
      "proposals.review.headMissingRestore",
    );
    expect(commentErrorKey(error("network_error", 0))).toBe(
      "proposals.review.conversation.error.generic",
    );
    expect(commentErrorKey(new Error("boom"))).toBe("proposals.review.conversation.error.generic");
  });
});
