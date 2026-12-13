import { z } from "zod";
import { AuditTransport } from "./audit";
import { ProcessKeySchema, ReviewStatusSchema } from "./edits";
import { CommitId, IsoDateTime, RefOrCommit, WritableRef } from "./primitives";

// A process's review status (#402, ADR-0046): set directly by Experts, admins and the process's
// department's KeyUsers, logged (`process-review-status`), and its history („Statusverlauf“).

/** Path of `setProcessReviewStatus`: a process on `main` or a scenario. */
export const ProcessReviewStatusParams = z.strictObject({
  ref: WritableRef,
  key: ProcessKeySchema,
});

export type ProcessReviewStatusParams = z.infer<typeof ProcessReviewStatusParams>;

/** Body of `setProcessReviewStatus`: the new status, `null` removes it („Status entfernen“). */
export const SetProcessReviewStatusRequest = z.strictObject({
  status: ReviewStatusSchema.nullable(),
});

export type SetProcessReviewStatusRequest = z.infer<typeof SetProcessReviewStatusRequest>;

/** At most this many characters of a status's text: the server cuts a longer one (#424). */
export const REVIEW_STATUS_TEXT_MAX = 200;

/**
 * A status as the model writes it: a built-in value, or the text of an own `propertyScale` or a
 * value outside the list, cut to `REVIEW_STATUS_TEXT_MAX`; `null` „ohne Status“.
 */
export const ReviewStatusText = z.string().max(REVIEW_STATUS_TEXT_MAX).nullable();

/**
 * Answer of `setProcessReviewStatus`: the status before and after, and the commit that changed it
 * (`null` when the process had that status already: nothing was written).
 */
export const SetProcessReviewStatusResponse = z.object({
  ref: WritableRef,
  /** The new commit on the ref; `null` when nothing changed. */
  commit: CommitId.nullable(),
  /** The head the status was set on. */
  parent: CommitId,
  old: ReviewStatusText,
  new: ReviewStatusText,
});

export type SetProcessReviewStatusResponse = z.infer<typeof SetProcessReviewStatusResponse>;

/** Path of `processReviewHistory`: a process at a ref or commit. */
export const ProcessReviewHistoryParams = z.strictObject({
  ref: RefOrCommit,
  key: ProcessKeySchema,
});

export type ProcessReviewHistoryParams = z.infer<typeof ProcessReviewHistoryParams>;

/** At most this many changes in one „Statusverlauf“, newest first. */
export const REVIEW_HISTORY_MAX = 50;

/**
 * One change of a process's review status: when, by whom, from what to what, in which commit.
 * `source` `log`: an audit entry `process-review-status` (`person` the actor's display name,
 * `channel` how it came); `git`: a commit without one (a plain git push, the editor, a merged
 * proposal of another channel, an entry the retention deleted), `person` the commit's author
 * and `channel` `null`.
 */
export const ReviewHistoryEntry = z.object({
  commit: CommitId,
  at: IsoDateTime,
  old: ReviewStatusText,
  new: ReviewStatusText,
  person: z.string().nullable(),
  channel: AuditTransport.nullable(),
  source: z.enum(["log", "git"]),
});

export type ReviewHistoryEntry = z.infer<typeof ReviewHistoryEntry>;

/**
 * Answer of `processReviewHistory`: the changes newest first, at most `REVIEW_HISTORY_MAX`;
 * `complete` `false` when older ones were left out.
 */
export const ProcessReviewHistory = z.object({
  process: ProcessKeySchema,
  entries: z.array(ReviewHistoryEntry).max(REVIEW_HISTORY_MAX),
  complete: z.boolean(),
});

export type ProcessReviewHistory = z.infer<typeof ProcessReviewHistory>;
