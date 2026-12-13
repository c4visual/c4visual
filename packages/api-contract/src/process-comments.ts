import { isElementKey, type ProcessKey } from "@c4visual/model";
import { z } from "zod";
import { SessionUser } from "./auth";
import { CommitId, IsoDateTime, queryList } from "./primitives";

// Comments on processes and their steps (ADR-0044): remarks noted while a process is reviewed
// with KeyUsers, kept as app data in PostgreSQL (invariant 1: never architecture facts, never in
// git) and anchored by the process's stable key (invariant 3) and, optionally, one step's id.
// Every reading role writes them; Experts, admins and the process department's KeyUsers resolve
// them. A rename of the process on `main` moves its comments in the same write.

/**
 * What a comment is about: „Änderungswunsch“, „Frage“, „Hinweis“ (the default), „Problem“.
 * Append only.
 */
export const PROCESS_COMMENT_KINDS = ["change_request", "question", "note", "problem"] as const;

export const ProcessCommentKind = z.enum(PROCESS_COMMENT_KINDS);

export type ProcessCommentKind = z.infer<typeof ProcessCommentKind>;

/** The kind a comment gets when none is chosen: „Hinweis“. */
export const DEFAULT_PROCESS_COMMENT_KIND: ProcessCommentKind = "note";

/** Where a comment stands: offen, erledigt, verworfen. Append only. */
/**
 * The most live comments one process and live replies one comment hold (#425): a write past
 * either is `conflict` with `details.limit` (`"comments"` or `"replies"`), so no one account
 * pushes a process past what its page and the list show.
 */
export const PROCESS_COMMENT_LIMITS = { comments: 500, replies: 100 } as const;

export const PROCESS_COMMENT_STATES = ["open", "done", "rejected"] as const;

export const ProcessCommentState = z.enum(PROCESS_COMMENT_STATES);

export type ProcessCommentState = z.infer<typeof ProcessCommentState>;

/** The id of a stored comment or reply: its identity as decimal text. */
export const ProcessCommentId = z
  .string()
  .regex(/^[1-9][0-9]{0,14}$/, "Expected a process comment id");

export type ProcessCommentId = z.infer<typeof ProcessCommentId>;

/** A `process:` key (`process:auftragsabwicklung`). */
export const ProcessKeySchema = z.custom<ProcessKey>(
  (value) => isElementKey(value, "process"),
  "Expected a process key such as process:auftragsabwicklung",
);

/**
 * A step of a process: its BPMN element id (an XML name: Unicode letters and digits, `_`, `-`,
 * `.`, as `Task_Prüfung`) or its DSL step id; the edit contract's step-id rule (#425). At most
 * 200 characters. Whether the step exists is the server's check on `main`'s head.
 */
export const ProcessStepId = z
  .string()
  .regex(/^[\p{L}_][\p{L}\p{N}_.-]{0,199}$/u, "Expected a BPMN element id or a step id");

/**
 * A comment's or a reply's text: plain text, 1-2000 characters, not only whitespace, no NUL.
 * Kept as written and never rendered as HTML, as proposal comments.
 */
export const ProcessCommentBody = z
  .string()
  .min(1)
  .max(2000)
  .regex(/^[^\0]*$/, "No NUL character")
  .refine((body) => body.trim() !== "", "A comment needs text");

/** One reply of a comment's thread, oldest first. */
export const ProcessCommentReply = z.object({
  id: ProcessCommentId,
  author: SessionUser,
  body: z.string().max(2000),
  createdAt: IsoDateTime,
  /** The caller may delete it: its author, or an admin. */
  canDelete: z.boolean(),
});

export type ProcessCommentReply = z.infer<typeof ProcessCommentReply>;

/**
 * One comment on a process or one of its steps, with its replies. `commit` is the head of `main`
 * it was written on; `changedSince` says whether the process (its declaration or its BPMN file)
 * differs on the answer's `commit` from what it was then. `canResolve` and `canDelete` say what
 * the caller may do (the server decides again on every write).
 */
export const ProcessComment = z.object({
  id: ProcessCommentId,
  process: ProcessKeySchema,
  /** The step it is anchored to; absent for the process as a whole. */
  step: ProcessStepId.optional(),
  kind: ProcessCommentKind,
  state: ProcessCommentState,
  body: z.string().max(2000),
  author: SessionUser,
  createdAt: IsoDateTime,
  commit: CommitId,
  changedSince: z.boolean(),
  /** Who set the state last and when; `null` while nobody changed it. */
  stateChangedBy: SessionUser.nullable(),
  stateChangedAt: IsoDateTime.nullable(),
  replies: z.array(ProcessCommentReply),
  canResolve: z.boolean(),
  canDelete: z.boolean(),
});

export type ProcessComment = z.infer<typeof ProcessComment>;

/**
 * Query of `GET /api/v1/process-comments`: the comments of one process, or of all; `state` keeps
 * the comments in any of the given states.
 */
export const ProcessCommentsQuery = z.strictObject({
  process: ProcessKeySchema.optional(),
  state: queryList(ProcessCommentState).optional(),
});

export type ProcessCommentsQuery = z.infer<typeof ProcessCommentsQuery>;

/**
 * Answer of `GET /api/v1/process-comments`: the comments, oldest first, deleted ones left out.
 * `commit` is the head of `main` that `changedSince` compares with (`null` without a `main`).
 */
export const ProcessCommentsResponse = z.object({
  commit: CommitId.nullable(),
  comments: z.array(ProcessComment),
});

export type ProcessCommentsResponse = z.infer<typeof ProcessCommentsResponse>;

/** Answer of `GET /api/v1/process-comments/open-counts`: open comments per process key. */
export const ProcessCommentCountsResponse = z.object({
  open: z.record(z.string(), z.int().min(1)),
});

export type ProcessCommentCountsResponse = z.infer<typeof ProcessCommentCountsResponse>;

/** Body of `POST /api/v1/process-comments`. `kind` defaults to „Hinweis“. */
export const CreateProcessCommentRequest = z.strictObject({
  process: ProcessKeySchema,
  step: ProcessStepId.optional(),
  kind: ProcessCommentKind.optional(),
  body: ProcessCommentBody,
});

export type CreateProcessCommentRequest = z.infer<typeof CreateProcessCommentRequest>;

/** Body of `POST /api/v1/process-comments/:id/replies`. */
export const CreateProcessCommentReplyRequest = z.strictObject({
  body: ProcessCommentBody,
});

export type CreateProcessCommentReplyRequest = z.infer<typeof CreateProcessCommentReplyRequest>;

/** Body of `PUT /api/v1/process-comments/:id/state`. */
export const SetProcessCommentStateRequest = z.strictObject({
  state: ProcessCommentState,
});

export type SetProcessCommentStateRequest = z.infer<typeof SetProcessCommentStateRequest>;

/** Path params of the per-comment routes. */
export const ProcessCommentParams = z.strictObject({
  id: ProcessCommentId,
});

export type ProcessCommentParams = z.infer<typeof ProcessCommentParams>;

/** Path params of the per-reply routes. */
export const ProcessCommentReplyParams = z.strictObject({
  id: ProcessCommentId,
  replyId: ProcessCommentId,
});

export type ProcessCommentReplyParams = z.infer<typeof ProcessCommentReplyParams>;
