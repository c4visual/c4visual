import type {
  ProposalComment,
  ProposalEvent,
  ProposalSummary,
  SessionUser,
} from "@c4visual/api-contract";
import type { McpContext } from "../context";
import { namesOf } from "./names";

// Compact proposals for `list_proposals` and `get_proposal`, following the compact-JSON
// conventions: users as display names with a `mine` flag, empty lists and `false` flags dropped.

/** A user as the tools show them: the display name, else the opaque id. */
export function userName(user: SessionUser): string {
  return user.displayName ?? user.id;
}

/** `{ mine: true }` when `user` is the caller (`McpContext.userId`), else nothing. */
function mineOf(user: SessionUser, ctx: McpContext): { readonly mine?: true } {
  return ctx.userId !== undefined && user.id === ctx.userId ? { mine: true } : {};
}

/** The shared fields of a proposal (`proposalFields` in tools/output.ts). */
export function proposalOutput(summary: ProposalSummary, ctx: McpContext) {
  return {
    number: summary.number,
    ref: summary.ref,
    title: summary.title,
    status: summary.status,
    target: summary.target,
    origin: summary.origin,
    ...(summary.departments.length === 0 ? {} : { departments: summary.departments }),
    ...(summary.touchesCatalog ? { catalog: true as const } : {}),
    by: userName(summary.createdBy),
    ...mineOf(summary.createdBy, ctx),
    createdAt: summary.createdAt,
    updatedAt: summary.updatedAt,
    head: summary.head,
    ...(summary.stale ? { stale: true as const } : {}),
    commentCount: summary.commentCount,
    ...(summary.reviewState === "changes_requested" ? { changesRequested: true as const } : {}),
  };
}

/** One timeline entry (`proposalEvent`), or nothing for a `commented` event. */
export function eventOutput(event: ProposalEvent) {
  const base = {
    type: event.type,
    at: event.at,
    ...(event.by === null ? {} : { by: userName(event.by) }),
  };
  switch (event.type) {
    case "created":
    case "merged":
      return [{ ...base, commit: event.commit }];
    case "committed":
      return [{ ...base, commit: event.commit, origin: event.origin }];
    case "refreshed":
      return [
        {
          ...base,
          commit: event.commit,
          targetHead: event.targetHead,
          ...(event.resolved ? { resolved: true as const } : {}),
        },
      ];
    case "review_restarted":
      return [{ ...base, from: event.from, to: event.to }];
    case "declined":
      return [{ ...base, reason: event.reason }];
    case "reconciled":
      return [{ ...base, status: event.status }];
    case "withdrawn":
      return [base];
    case "commented":
      // The thread is listed in `comments`.
      return [];
  }
}

/** One comment (`proposalComment`), or nothing for a deleted one. */
export function commentOutput(comment: ProposalComment, ctx: McpContext) {
  if (comment.deletedAt !== null) return [];
  return [
    {
      id: comment.id,
      by: userName(comment.author),
      ...mineOf(comment.author, ctx),
      at: comment.createdAt,
      body: comment.body,
      ...(comment.elementKey === undefined ? {} : { element: comment.elementKey }),
      ...(comment.requestsChanges ? { requestsChanges: true as const } : {}),
      ...(comment.editedAt === null ? {} : { editedAt: comment.editedAt }),
    },
  ];
}

/**
 * The `names` of a proposal answer: the display names of its element keys (departments, comment
 * anchors) in the first of `refs` the host compiles (`get_proposal`: the proposal's head, then the
 * default ref), or none when no ref compiles.
 */
export async function proposalNames(
  ctx: McpContext,
  refs: readonly string[],
  value: unknown,
): Promise<Record<string, string>> {
  for (const ref of refs) {
    const compiled = await ctx.compiled(ref);
    if (compiled !== undefined) return namesOf(compiled.result.model, value);
  }
  return {};
}
