/**
 * The URL of the overview „Kommentare“ (`/r/$ref/e/comments`, ADR-0044): its filters, and the
 * filter of `@c4visual/views` they narrow the table with. No React, so the rules are tested on
 * their own. Unknown or invalid values are dropped, so an old link still opens the overview.
 */
import { PROCESS_COMMENT_KINDS, PROCESS_COMMENT_STATES } from "@c4visual/api-contract";
import {
  isElementKey,
  type OrgKey,
  type ProcessKey,
  type StageKey,
  type ValueStreamKey,
} from "@c4visual/model";
import type { ProcessCommentFilter } from "@c4visual/views";
import { z } from "zod";

const Day = z.string().regex(/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
const Flag = z.union([z.literal(true), z.literal("true")]).transform((): true => true);

export const CommentsSearch = z.object({
  valueStream: z
    .custom<ValueStreamKey>((value) => isElementKey(value, "valueStream"))
    .optional()
    .catch(undefined),
  stage: z
    .custom<StageKey>((value) => isElementKey(value, "stage"))
    .optional()
    .catch(undefined),
  department: z
    .custom<OrgKey>((value) => isElementKey(value, "org"))
    .optional()
    .catch(undefined),
  process: z
    .custom<ProcessKey>((value) => isElementKey(value, "process"))
    .optional()
    .catch(undefined),
  kind: z.enum(PROCESS_COMMENT_KINDS).optional().catch(undefined),
  state: z.enum(PROCESS_COMMENT_STATES).optional().catch(undefined),
  author: z.string().min(1).max(200).optional().catch(undefined),
  from: Day.optional().catch(undefined),
  to: Day.optional().catch(undefined),
  changed: Flag.optional().catch(undefined),
});

export type CommentsSearch = z.infer<typeof CommentsSearch>;

/** `validateSearch` of the route. */
export function parseCommentsSearch(search: Record<string, unknown>): CommentsSearch {
  return CommentsSearch.parse(search);
}

/** The search with only the params that are set. */
export function commentsSearch(search: CommentsSearch): CommentsSearch {
  return Object.fromEntries(
    Object.entries(search).filter(([, value]) => value !== undefined && value !== ""),
  ) as CommentsSearch;
}

/** The overview's filter of the URL's params. */
export function commentsFilter(search: CommentsSearch): ProcessCommentFilter {
  return {
    ...(search.valueStream === undefined ? {} : { valueStream: search.valueStream }),
    ...(search.stage === undefined ? {} : { stage: search.stage }),
    ...(search.department === undefined ? {} : { department: search.department }),
    ...(search.process === undefined ? {} : { process: search.process }),
    ...(search.kind === undefined ? {} : { kinds: [search.kind] }),
    ...(search.state === undefined ? {} : { states: [search.state] }),
    ...(search.author === undefined ? {} : { author: search.author }),
    ...(search.from === undefined ? {} : { from: search.from }),
    ...(search.to === undefined ? {} : { to: search.to }),
    ...(search.changed === true ? { changed: true } : {}),
  };
}
