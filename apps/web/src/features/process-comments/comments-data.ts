/**
 * Comments on processes and steps (ADR-0044): the queries and writes of the process page, the
 * process map and the overview „Kommentare“. App data the server keeps beside `main`: they are
 * shown only on `main` (a scenario, proposal or snapshot has none of its own), and every write
 * goes through `callApi` to the routes the server authorizes. The UI only hides what the answer
 * says the caller may not do (`canResolve`, `canDelete`).
 */
import {
  type ProcessComment,
  type ProcessCommentKind,
  type ProcessCommentState,
  ROUTES,
  type Session,
} from "@c4visual/api-contract";
import type { ProcessKey } from "@c4visual/model";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { callApi, isOutcomeUnknown, orUnknown } from "../../lib/api";

/** The prefix of every comment query: a write invalidates it as a whole. */
export const PROCESS_COMMENTS_KEY = ["process-comments"] as const;

/** The ref the comments belong to. */
export const COMMENTS_REF = "main";

/** The comments of one process, oldest first (`undefined`: of every process). */
export function processCommentsQuery(process?: ProcessKey) {
  return queryOptions({
    queryKey: [...PROCESS_COMMENTS_KEY, "list", process ?? null],
    queryFn: ({ signal }) =>
      callApi(ROUTES.listProcessComments, {
        query: process === undefined ? {} : { process },
        signal,
      }),
  });
}

/** The open comments per process key, for the process map's cards. */
export const processCommentCountsQuery = queryOptions({
  queryKey: [...PROCESS_COMMENTS_KEY, "open-counts"],
  queryFn: ({ signal }) => callApi(ROUTES.processCommentCounts, { signal }),
});

/**
 * Whether the session may write comments: every signed-in role (viewers included: they are the
 * people in the review), never the public demo's visitor (ADR-0037). The server decides again.
 */
export function mayComment(session: Session | undefined): boolean {
  return session !== undefined && session.role !== null && session.visitor !== true;
}

/**
 * Open comments per step id. A step id is any BPMN id, `constructor` and `toString` included
 * (#442): the counts have no prototype, and {@link openCommentsOn} reads only own entries.
 */
export function openCommentsPerStep(
  comments: readonly ProcessComment[],
): Readonly<Record<string, number>> {
  const counts: Record<string, number> = Object.create(null);
  for (const comment of comments) {
    if (comment.state !== "open" || comment.step === undefined) continue;
    counts[comment.step] = (counts[comment.step] ?? 0) + 1;
  }
  return counts;
}

/**
 * The comment writes; each refreshes every comment query once it is done, also when refused: a refusal
 * often means the shown thread is stale, as a reply another person wrote (#425), and a comment whose
 * answer got lost may be there (#961).
 */
export function useCommentWrites() {
  const client = useQueryClient();
  const settled = () => client.invalidateQueries({ queryKey: PROCESS_COMMENTS_KEY });
  const create = useMutation({
    mutationFn: (input: {
      readonly process: ProcessKey;
      readonly step?: string | undefined;
      readonly kind: ProcessCommentKind;
      readonly body: string;
    }) =>
      callApi(ROUTES.createProcessComment, {
        body: {
          process: input.process,
          ...(input.step === undefined ? {} : { step: input.step }),
          kind: input.kind,
          body: input.body,
        },
      }),
    onSettled: settled,
  });
  const reply = useMutation({
    mutationFn: (input: { readonly id: string; readonly body: string }) =>
      callApi(ROUTES.replyToProcessComment, {
        params: { id: input.id },
        body: { body: input.body },
      }),
    onSettled: settled,
  });
  const setState = useMutation({
    mutationFn: (input: { readonly id: string; readonly state: ProcessCommentState }) =>
      callApi(ROUTES.setProcessCommentState, {
        params: { id: input.id },
        body: { state: input.state },
      }),
    onSettled: settled,
  });
  const remove = useMutation({
    mutationFn: (input: { readonly id: string; readonly replyId?: string }) =>
      input.replyId === undefined
        ? callApi(ROUTES.deleteProcessComment, { params: { id: input.id } })
        : callApi(ROUTES.deleteProcessCommentReply, {
            params: { id: input.id, replyId: input.replyId },
          }),
    onSettled: settled,
  });
  return { create, reply, setState, remove };
}

/** The open comments on `step` in `perStep` (0 for a step without any, whatever its id). */
export function openCommentsOn(perStep: Readonly<Record<string, number>>, step: string): number {
  return Object.hasOwn(perStep, step) ? (perStep[step] ?? 0) : 0;
}

/** A comment's text: what the contract accepts (not only whitespace, at most 2000 characters). */
export function isCommentBody(text: string): boolean {
  return text.trim() !== "" && text.length <= COMMENT_BODY_MAX;
}

export const COMMENT_BODY_MAX = 2000;

/** The words for closing, opening again or deleting that failed. */
export const commentWriteProblem = ({
  setState,
  remove,
}: Pick<ReturnType<typeof useCommentWrites>, "setState" | "remove">) =>
  // The list is loaded again: a button there may do the opposite by now.
  orUnknown(remove.error ?? setState.error, "explore.comments.error", "page");

/** The words for a comment or reply that failed. */
export function commentProblem(error: unknown) {
  return isOutcomeUnknown(error) ? "shell.unknown.comment" : "explore.comments.error";
}
