import { z } from "zod";
import { SessionUser } from "./auth";
import {
  ClientOrigin,
  FileChangesShape,
  MovedPathsSchema,
  ProposalOrigin,
  RenamedKeysSchema,
} from "./changes";
import { DiffSummarySchema, OperationSummarySchema } from "./edit-summaries";
import { ApiError } from "./errors";
import {
  CommitId,
  ElementKeySchema,
  IsoDateTime,
  OrgKeySchema,
  queryList,
  RefName,
  refKind,
  SafeRelativePath,
  WritableRef,
} from "./primitives";
import { ExpertsOnlyReason, RefusalReason } from "./refusals";

// Change proposals (ADR-0023): a numbered `proposal/*` branch against a target (`main` or
// `scenario/*`), reviewed and merged by an Expert. PostgreSQL holds the metadata, the events and
// the comments; git holds the content and the heads. Every channel (upload, editor, form, BPMN
// modeler, review, MCP, git push, interview) creates proposals through one server service;
// these are the shapes web, server and every creator share.

/** Largest proposal number the contract accepts: 15 digits, within `Number.MAX_SAFE_INTEGER`. */
const MAX_PROPOSAL_NUMBER = 999_999_999_999_999;

/**
 * A proposal's number (`#<n>` in the UI): a positive integer from a PostgreSQL identity, never
 * reused. App proposals live on `proposal/<n>`; git-pushed ones keep `proposal/<slug>` and are
 * registered with a number too.
 */
export const ProposalNumber = z.number().int().positive().max(MAX_PROPOSAL_NUMBER);

export type ProposalNumber = z.infer<typeof ProposalNumber>;

/**
 * The `:number` path segment: a number, or its decimal text as the server receives it (no sign,
 * no leading zero). Parses to a `ProposalNumber`.
 */
const ProposalNumberParam = z.union([
  ProposalNumber,
  z
    .string()
    .regex(/^[1-9][0-9]{0,14}$/, "Expected a proposal number")
    .transform(Number),
]);

/** A proposal branch: `proposal/<n>` (app) or `proposal/<slug>` (git push, slug with a letter). */
export const ProposalRef = RefName.refine(
  (name) => refKind(name) === "proposal",
  "Expected a proposal ref such as proposal/42",
);

export type ProposalRef = z.infer<typeof ProposalRef>;

/** Lifecycle: `open` → `merged` | `declined` | `withdrawn`. The closed states are final. */
export const PROPOSAL_STATUSES = ["open", "merged", "declined", "withdrawn"] as const;

export const ProposalStatus = z.enum(PROPOSAL_STATUSES);

export type ProposalStatus = z.infer<typeof ProposalStatus>;

/**
 * Review state of an open proposal besides its status. `changes_requested`: an Expert's or
 * admin's 'Rückfrage' is open; the author's next comment, commit or refresh resets it.
 */
export const PROPOSAL_REVIEW_STATES = ["changes_requested"] as const;

export const ProposalReviewState = z.enum(PROPOSAL_REVIEW_STATES);

export type ProposalReviewState = z.infer<typeof ProposalReviewState>;

/**
 * No NUL character: the proposal texts land in PostgreSQL text columns and git messages, which
 * hold none (as `SnapshotNote`). Refused before anything is written, so a close never stops
 * between its git step and its database step.
 */
const NO_NUL = /^[^\0]*$/;

/**
 * A proposal's title: 1-120 characters (UTF-16 code units) after trimming, one line, no NUL. Used
 * as the subject of its merge commit.
 */
export const ProposalTitle = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[^\r\n]*$/, "A title is one line")
  .regex(NO_NUL, "No NUL character");

/** A proposal's description: plain text, at most 4000 characters, no NUL, never rendered as HTML. */
export const ProposalDescription = z.string().max(4000).regex(NO_NUL, "No NUL character");

/**
 * A proposal's own texts its author or a reviewer changes while it is open (`editProposal`): its
 * `title` and its `description`. In this order everywhere (the audit log).
 */
export const PROPOSAL_EDITABLE_FIELDS = ["title", "description"] as const;

export const ProposalEditableField = z.enum(PROPOSAL_EDITABLE_FIELDS);

export type ProposalEditableField = z.infer<typeof ProposalEditableField>;

/**
 * A proposal's own texts an admin can redact for a data-protection request: its `title`,
 * its `description` and a decline's `reason`. In this order everywhere (`redacted`, the audit
 * log).
 */
export const PROPOSAL_REDACTABLE_FIELDS = ["title", "description", "reason"] as const;

export const ProposalRedactableField = z.enum(PROPOSAL_REDACTABLE_FIELDS);

export type ProposalRedactableField = z.infer<typeof ProposalRedactableField>;

/**
 * The fixed text a redacted title, description or decline reason reads in the database and in
 * every answer. Clients that know `redacted` show their own words instead.
 */
export const PROPOSAL_REDACTED_TEXT = "[redacted]";

/**
 * Where a proposal made from a scenario comes from (`proposeScenario`, ADR-0023 update
 * 2026-11-12): the scenario branch `scenario/<slug>` and its head when the proposal was created,
 * the commit `proposal/<n>` started at, or the scenario head "Vorschlag nachziehen" last moved
 * it to (`followScenarioProposal`). Later work on the scenario reaches the proposal only
 * that way.
 */
export const ProposalSource = z.strictObject({
  ref: RefName.refine((value) => refKind(value) === "scenario", "Expected scenario/<slug>"),
  head: CommitId,
});

export type ProposalSource = z.infer<typeof ProposalSource>;

/** One proposal: an entry of the list and the answer of the write routes. */
export const ProposalSummary = z.object({
  number: ProposalNumber,
  /** Its branch; after a close the head is kept under `refs/archive/proposal/<n>`. */
  ref: ProposalRef,
  title: ProposalTitle,
  status: ProposalStatus,
  /**
   * The channel that created it (`PROPOSAL_ORIGINS`): `upload`, `editor`, `form`, `mcp`,
   * `interview`…
   */
  origin: ProposalOrigin,
  /** The ref it merges into, fixed at creation: `main` or `scenario/<slug>`. */
  target: WritableRef,
  /**
   * Departments whose files it changes, and those its `setMaintainedBy` operations name while it
   * changes a catalog file, as org keys, sorted.
   */
  departments: z.array(OrgKeySchema),
  /** True when it changes a file under `catalog/`. */
  touchesCatalog: z.boolean(),
  createdBy: SessionUser,
  createdAt: IsoDateTime,
  /**
   * Last change of the proposal: a commit, a comment, a status or review-state change, an edit
   * of its title or description.
   */
  updatedAt: IsoDateTime,
  /** The branch head (closed: the archived head). The git branch wins over the cached value. */
  head: CommitId,
  /** The target head the proposal was created on or last refreshed onto. */
  base: CommitId,
  /** The target head is not an ancestor of `head`. A stale proposal still merges when clean. */
  stale: z.boolean(),
  /** Comments not deleted. */
  commentCount: z.number().int().nonnegative(),
  /** Left out while no review state applies. */
  reviewState: ProposalReviewState.optional(),
  /**
   * The texts an admin redacted (`PROPOSAL_REDACTABLE_FIELDS` order): they read
   * `PROPOSAL_REDACTED_TEXT`, in the timeline's `declined` event too. Left out while none is.
   */
  redacted: z.array(ProposalRedactableField).min(1).optional(),
  /** The scenario it was made from (origin `scenario`); left out for every other proposal. */
  source: ProposalSource.optional(),
  /**
   * The merged proposal whose merge it takes back (a counter-change, origin `review`,
   * `createCounterChange`, ADR-0023 update 2026-11-15); left out for every other proposal.
   */
  counters: ProposalNumber.optional(),
  /** The Word import that made it, with the other proposals of the same one (ADR-0049); left out for every other. */
  import: z.uuid().optional(),
});

export type ProposalSummary = z.infer<typeof ProposalSummary>;

/** Opaque id of a proposal comment. */
export const CommentId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "Expected a comment id");

export type CommentId = z.infer<typeof CommentId>;

/** The kinds of timeline events, in the order a proposal usually meets them. */
export const PROPOSAL_EVENT_TYPES = [
  "created",
  "committed",
  "refreshed",
  "review_restarted",
  "commented",
  "merged",
  "declined",
  "withdrawn",
  "reconciled",
] as const;

export const ProposalEventType = z.enum(PROPOSAL_EVENT_TYPES);

export type ProposalEventType = z.infer<typeof ProposalEventType>;

const eventBase = {
  at: IsoDateTime,
  /** Who did it; `null` when nobody did (`reconciled` at startup). */
  by: SessionUser.nullable(),
};

/**
 * One entry of a proposal's timeline. `created`: the branch and its first commit (`commit`);
 * `committed`: commits added by `origin`, new head `commit`; `refreshed`: the target (`targetHead`)
 * merged into the proposal, new head `commit`, `resolved` when an Expert resolved conflicts;
 * `review_restarted`: a force push moved the head from `from` to `to`; `commented`: a comment,
 * `requestsChanges` for a 'Rückfrage'; `merged`: the merge commit on the target; `declined` with
 * the reviewer's `reason`; `withdrawn` by the author; `reconciled`: the startup reconcile closed
 * the proposal after a crash or a partial restore, `merged` with the merge commit (`commit`) it found on the target
 * (left out by older servers).
 */
export const ProposalEvent = z.discriminatedUnion("type", [
  z.object({ ...eventBase, type: z.literal("created"), commit: CommitId }),
  z.object({
    ...eventBase,
    type: z.literal("committed"),
    commit: CommitId,
    origin: ProposalOrigin,
  }),
  z.object({
    ...eventBase,
    type: z.literal("refreshed"),
    commit: CommitId,
    targetHead: CommitId,
    resolved: z.boolean(),
  }),
  z.object({ ...eventBase, type: z.literal("review_restarted"), from: CommitId, to: CommitId }),
  z.object({
    ...eventBase,
    type: z.literal("commented"),
    comment: CommentId,
    requestsChanges: z.boolean(),
  }),
  z.object({ ...eventBase, type: z.literal("merged"), commit: CommitId }),
  z.object({ ...eventBase, type: z.literal("declined"), reason: z.string() }),
  z.object({ ...eventBase, type: z.literal("withdrawn") }),
  z.object({
    ...eventBase,
    type: z.literal("reconciled"),
    status: z.enum(["merged", "declined"]),
    commit: CommitId.optional(),
  }),
]);

export type ProposalEvent = z.infer<typeof ProposalEvent>;

/** Stored intent for one proposal commit; never includes raw operations or interview text. */
export const ProposalOperationBatch = z.strictObject({
  commit: CommitId,
  summaries: z.array(OperationSummarySchema),
  extraPaths: z.array(SafeRelativePath),
});
export type ProposalOperationBatch = z.infer<typeof ProposalOperationBatch>;

const approvalBase = {
  /** Whether the caller may merge and decline it, and ask back unless it is their own. A right only: a conflict or a new
   * error still refuses the merge. */
  allowed: z.boolean(),
  /** Why not, as the refusal of a merge would name it. */
  refusal: RefusalReason.optional(),
  /**
   * What the server records for the texts of documents the caller lets in by merging it (ADR-0049 §7): „Freigegeben“ for those of
   * these departments and, with `catalog`, for documents of the catalog, „Übernommen“ for all others. Says nothing about whether the caller may
   * merge. A text that was approved in a scenario keeps that approval. An older server leaves it out: then nothing is known.
   */
  approves: z.object({ departments: z.array(OrgKeySchema), catalog: z.boolean() }).optional(),
};

/**
 * Who approves an open proposal (ADR-0051), from the server function that decides the merge. `department`: it changes nothing
 * but documents of this department, so its KeyUsers may, and Experts and admins. `experts`: only they, with the reason.
 * `checking`: not known yet for these heads (the server works it out in the background); it counts for the Experts.
 */
export const ProposalApproval = z.discriminatedUnion("by", [
  z.object({ by: z.literal("checking"), ...approvalBase }),
  z.object({
    by: z.literal("department"),
    department: OrgKeySchema,
    /**
     * `true` when the author is the only KeyUser of the department: they may approve it, but the Experts are asked for a second look, so nothing
     * says that it waits for the department. Left out for every other one (#573).
     */
    asksExperts: z.literal(true).optional(),
    ...approvalBase,
  }),
  z.object({ by: z.literal("experts"), reason: ExpertsOnlyReason, ...approvalBase }),
]);

export type ProposalApproval = z.infer<typeof ProposalApproval>;

/** Answer of GET /api/v1/proposals/:number, including optional operation-sourced explanations. */
export const ProposalDetail = ProposalSummary.extend({
  /** `""` when the author gave none. */
  description: ProposalDescription,
  /** Oldest first. */
  events: z.array(ProposalEvent),
  /** Oldest stored batch first; omitted for file-sourced or older proposals with no batches. */
  operations: z.array(ProposalOperationBatch).optional(),
  /**
   * The counter-changes made of this merged proposal (`counters` is this number), any status,
   * oldest first (ADR-0023 update 2026-11-15); left out while there is none.
   */
  counterChanges: z.array(ProposalNumber).min(1).optional(),
  /** Open only: who approves it. Left out for a closed one and for an interview's participant. */
  approval: ProposalApproval.optional(),
});

export type ProposalDetail = z.infer<typeof ProposalDetail>;

/** Path params of the per-proposal routes. */
export const ProposalParams = z.strictObject({
  number: ProposalNumberParam,
});

export type ProposalParams = z.infer<typeof ProposalParams>;

/** An integer query parameter (`?limit=20`): a number, or its decimal text. */
function queryInt(min: number, max: number) {
  return z
    .union([
      z.number(),
      z
        .string()
        .regex(/^[0-9]{1,6}$/, "Expected an integer")
        .transform(Number),
    ])
    .pipe(z.number().int().min(min).max(max));
}

/**
 * What a proposal is about, as far as is stored about it. `documents`: all it changes in the model are documents, those of a
 * department or of the catalog. A comment or a drawing that changed along with them may be missed for a moment. Only for showing and filtering; who may approve it says `approval`.
 */
export const PROPOSAL_CONTENTS = ["documents"] as const;

export const ProposalContents = z.enum(PROPOSAL_CONTENTS);

export type ProposalContents = z.infer<typeof ProposalContents>;

/** Largest page of `listProposals`; also the default when `limit` is left out. */
export const PROPOSALS_PAGE_MAX = 100;

/**
 * Orders of `GET /api/v1/proposals`: `number` newest number first (the default), `updated` the
 * latest `updatedAt` first, ties newest number first (the "Prüfung" list's "zuletzt geändert
 * zuerst").
 */
export const PROPOSAL_SORTS = ["number", "updated"] as const;

export const ProposalSort = z.enum(PROPOSAL_SORTS);

export type ProposalSort = z.infer<typeof ProposalSort>;

/**
 * Filters, order and paging of `GET /api/v1/proposals`. Each filter may repeat and matches any of
 * its values; different filters must all match. `createdBy` is a user id (`Session.user.id` for
 * "Meine Vorschläge"). `orDepartment` widens `createdBy`, and needs it: a proposal matches when
 * that user created it or when it changes one of these departments (`department`'s rule), the
 * Key-User list's "Meine und <Abteilungen>" in one request. `sort` defaults to `number`.
 * `cursor` is the `nextCursor` of the previous page, with the same filters and the same `sort`.
 */
export const ProposalsQuery = z
  .strictObject({
    status: queryList(ProposalStatus).optional(),
    target: queryList(WritableRef).optional(),
    department: queryList(OrgKeySchema).optional(),
    origin: queryList(ProposalOrigin).optional(),
    createdBy: z.string().min(1).max(256).optional(),
    orDepartment: queryList(OrgKeySchema).optional(),
    reviewState: queryList(ProposalReviewState).optional(),
    /** The proposals of one Word import. */
    import: z.uuid().optional(),
    /** Only proposals with these `contents`. */
    contents: ProposalContents.optional(),
    sort: ProposalSort.optional(),
    cursor: z.string().min(1).max(512).optional(),
    limit: queryInt(1, PROPOSALS_PAGE_MAX).optional(),
  })
  .refine((query) => query.orDepartment === undefined || query.createdBy !== undefined, {
    message: "orDepartment needs createdBy",
    path: ["orDepartment"],
  });

export type ProposalsQuery = z.infer<typeof ProposalsQuery>;

/** Summaries a list entry carries for its one-line change summary. */
export const PROPOSAL_LIST_SUMMARIES_MAX = 2;

/**
 * One summary of a list entry's change line: an operation's (`{ op, params }`, a proposal made
 * of operations only) or a line of the model diff (`{ change, key, kind, name }` of an element,
 * `{ change, property }` of a value scale; a proposal with a commit of files). A
 * change summary holds one sort only.
 */
export const ProposalChangeLine = z.union([OperationSummarySchema, DiffSummarySchema]);

export type ProposalChangeLine = z.infer<typeof ProposalChangeLine>;

/**
 * The one-line change summary of a list entry: the first `PROPOSAL_LIST_SUMMARIES_MAX`
 * summaries and how many there are in all, so a client writes "Schnittstelle „CRM → ERP“
 * hinzufügen; Prozess „Order-to-Cash“ ändern" and counts the rest. Of a proposal made of
 * operations only: the operation summaries of its stored batches, oldest first. Of a proposal
 * with a commit of files: the lines of the model diff from its base to its head
 * (`summarizeDiff`), stored with the commit.
 */
export const ProposalChangeSummary = z
  .strictObject({
    summaries: z.array(ProposalChangeLine).min(1).max(PROPOSAL_LIST_SUMMARIES_MAX),
    count: z.number().int().positive(),
  })
  .refine((summary) => summary.count >= summary.summaries.length, {
    message: "count is at least the number of summaries",
    path: ["count"],
  });

export type ProposalChangeSummary = z.infer<typeof ProposalChangeSummary>;

/** The open Rückfrage of a list entry: who asked, and when (the comment's time). */
export const ProposalChangesRequest = z.strictObject({
  by: SessionUser,
  at: IsoDateTime,
});

export type ProposalChangesRequest = z.infer<typeof ProposalChangesRequest>;

/**
 * One entry of `GET /api/v1/proposals`: the summary, the caller's unread marker (in-app
 * notifications, ADR-0023) and what a row of the list shows besides the summary's facts,
 * so no client reads a row's detail (that read marks it read) or its thread.
 */
export const ProposalListItem = ProposalSummary.extend({
  /**
   * Someone else (or nobody: the startup reconcile) added to the timeline since the caller last
   * opened the proposal's detail (`GET /api/v1/proposals/:number`): a commit, a comment, a
   * refresh, a close. A proposal the caller never opened counts every such event, its creation
   * included. Comment edits and deletes write no event and are no news.
   */
  unread: z.boolean(),
  /**
   * What it changes. A proposal made of operations only (forms, interview, import, MCP, local
   * review): from its stored operation batches. A proposal with a commit of files (upload,
   * editor, process editor `bpmn`, git push, scenario): from the model diff of its base and its
   * head, stored when the commit was written: its elements, then the value scales that
   * differ. Left out when that diff is empty (a change of comments or of a drawing's
   * layout), for a proposal of files whose last commit was stored by an older version, and while
   * the stored summary is not of the proposal's head (its write could not
   * store one): never the lines of an older head.
   */
  changeSummary: ProposalChangeSummary.optional(),
  /**
   * Open only: merging it into the target head would conflict (`git merge-tree`, `.bpmn` files
   * whole, as the review). `false` without a git call while it is not `stale`; the outcome is
   * cached by both heads. Left out for a closed proposal, while the check cannot run (the
   * target branch or the head commit gone) and while there is no answer yet (`conflictPending`).
   */
  conflict: z.boolean().optional(),
  /**
   * The merge check behind `conflict` takes longer than the list waits, or is to be tried again: a later answer has it, so
   * ask again. Left out when there is nothing to wait for, also once the check failed too often.
   */
  conflictPending: z.literal(true).optional(),
  /**
   * While `reviewState` is `changes_requested`: the latest Rückfrage that is not deleted. Left
   * out otherwise, and when every Rückfrage that keeps the state open was deleted.
   */
  changesRequest: ProposalChangesRequest.optional(),
  /** Declined or withdrawn: who closed it; left out after a startup reconcile. */
  closedBy: SessionUser.optional(),
  /**
   * Declined: the reviewer's reason as written (`PROPOSAL_REDACTED_TEXT` once redacted, see
   * `redacted`); left out for every other status and after a startup reconcile.
   */
  closeReason: z.string().optional(),
  /**
   * `true` for an open proposal of a Word import that holds nothing but documents: `mergeImportProposals` takes it.
   * Left out for every other one.
   */
  documentsOnly: z.literal(true).optional(),
  /** Open or closed: `documents` for one that is about documents only (`PROPOSAL_CONTENTS`). Left out for every other one. */
  contents: ProposalContents.optional(),
  /** Open only: who approves it, as in the detail. */
  approval: ProposalApproval.optional(),
});

export type ProposalListItem = z.infer<typeof ProposalListItem>;

/**
 * How many proposals each status holds under a list's filters: every filter of the query but
 * `status` (and no paging), so a client counts "Offen · n" and "Geschlossen · n" beside the
 * status it shows.
 */
export const ProposalTotals = z.strictObject({
  open: z.number().int().nonnegative(),
  merged: z.number().int().nonnegative(),
  declined: z.number().int().nonnegative(),
  withdrawn: z.number().int().nonnegative(),
});

export type ProposalTotals = z.infer<typeof ProposalTotals>;

/**
 * Answer of `GET /api/v1/proposals`: one page in the query's `sort` (newest number first by
 * default), and the `totals` per status of the whole list, every page alike. `nextCursor` is
 * opaque, or `null` on the last page.
 */
export const ProposalsResponse = z.object({
  proposals: z.array(ProposalListItem),
  nextCursor: z.string().min(1).nullable(),
  totals: ProposalTotals,
});

export type ProposalsResponse = z.infer<typeof ProposalsResponse>;

/**
 * Answer of `GET /api/v1/proposals/activity`: the counts behind the "Prüfung" review badge,
 * `awaitingReview + mineWithNews` (in-app only, ADR-0023; clients poll, the server never connects
 * out).
 */
export const ProposalActivity = z.object({
  /**
   * Open proposals without an open 'Rückfrage' that someone else created: what waits for the
   * caller's review. Always 0 below the role `expert`, also for a KeyUser whose department can approve one (`approval`).
   */
  awaitingReview: z.number().int().nonnegative(),
  /** The caller's own proposals, any status, that are `unread` (see `ProposalListItem`). */
  mineWithNews: z.number().int().nonnegative(),
});

export type ProposalActivity = z.infer<typeof ProposalActivity>;

/**
 * A commit message, trimmed, 1-4000 characters, no NUL (git refuses it); optional on every write
 * that commits (`commitChanges`, proposals, uploads, edits, imports): the server writes a default
 * and adds the trailers. No route has a limit of its own.
 */
export const CommitMessage = z.string().trim().min(1).max(4000).regex(NO_NUL, "No NUL character");

/**
 * Body of `POST /api/v1/proposals`: a change set on `baseCommit`, a commit on the head of
 * `target`, becomes proposal `proposal/<n>`. `origin` is one of `CLIENT_ORIGINS`; the server sets
 * `mcp`, `git`, `merge` and `interview` from its endpoints, and the transport is never sent.
 * The server checks `changes` with `checkFileChanges` (`invalid_changes`, 413) and the write gate
 * with `renamedKeys` and `movedPaths` (`compile_errors`), as `commitChanges` does: the editor's
 * rename refactoring maps the base findings through them, and the commit gets one
 * `C4visual-Renamed-Key` trailer per entry; the editor's recorded moves map the findings of a
 * moved file, also of one edited as well (`invalid_changes` `invalid-moved-path` for an entry that
 * pairs no deleted path with an upsert of a new path). `requestId`: the same body sent again by the same person, after an
 * answer that was lost, answers the proposal the first one made; with another body it is `conflict`.
 */
export const CreateProposalRequest = z.strictObject({
  /** Left out, or `changes`: a change set (`CreateOperationsProposalRequest` is the other source). */
  source: z.literal("changes").optional(),
  requestId: z.uuid().optional(),
  title: ProposalTitle,
  description: ProposalDescription.optional(),
  target: WritableRef,
  baseCommit: CommitId,
  changes: FileChangesShape,
  origin: ClientOrigin,
  message: CommitMessage.optional(),
  renamedKeys: RenamedKeysSchema.optional(),
  movedPaths: MovedPathsSchema.optional(),
});

export type CreateProposalRequest = z.infer<typeof CreateProposalRequest>;

/**
 * Body of `POST /api/v1/proposals/:number/commits`: a change set committed on the proposal's
 * head. `expectedHead` is the head the client loaded (compare-and-swap: `proposal_changed`).
 * `renamedKeys` and `movedPaths` as on `CreateProposalRequest`: the gate maps the head's findings
 * through them.
 */
export const CommitToProposalRequest = z.strictObject({
  /** Left out, or `changes`: a change set (`CommitOperationsToProposalRequest` is the other source). */
  source: z.literal("changes").optional(),
  expectedHead: CommitId,
  changes: FileChangesShape,
  origin: ClientOrigin,
  message: CommitMessage.optional(),
  renamedKeys: RenamedKeysSchema.optional(),
  movedPaths: MovedPathsSchema.optional(),
});

export type CommitToProposalRequest = z.infer<typeof CommitToProposalRequest>;

/**
 * Body of `POST /api/v1/proposals/:number/decline`: the reviewer's reason, shown to the author;
 * trimmed, 1-4000 characters, no NUL.
 */
export const DeclineProposalRequest = z.strictObject({
  reason: z.string().trim().min(1).max(4000).regex(NO_NUL, "No NUL character"),
});

export type DeclineProposalRequest = z.infer<typeof DeclineProposalRequest>;

/**
 * Body of `PATCH /api/v1/proposals/:number` (`editProposal`): the new `title`, the new
 * `description` (`""` empties it), or both; a text left out stays as it is. At least one of them.
 * Only an open proposal's texts change, so a redacted text (closed proposals only) never
 * does.
 */
export const EditProposalRequest = z
  .strictObject({
    title: ProposalTitle.optional(),
    description: ProposalDescription.optional(),
  })
  .refine((body) => body.title !== undefined || body.description !== undefined, {
    message: "Expected a title or a description",
  });

export type EditProposalRequest = z.infer<typeof EditProposalRequest>;

/**
 * Body of `POST /api/v1/proposals/:number/redact`: the texts to replace with
 * `PROPOSAL_REDACTED_TEXT`, each at most once. A text that is empty or already redacted (an
 * empty description, the reason of a proposal nobody declined) is left as it is.
 */
export const RedactProposalRequest = z.strictObject({
  fields: z
    .array(ProposalRedactableField)
    .min(1)
    .max(PROPOSAL_REDACTABLE_FIELDS.length)
    .refine((fields) => new Set(fields).size === fields.length, "Each field at most once"),
});

export type RedactProposalRequest = z.infer<typeof RedactProposalRequest>;

/**
 * Body of `POST /api/v1/proposals/:number/merge` (ADR-0023 "Merge"): the heads the Expert
 * reviewed. The server merges exactly these (compare-and-swap on both): `proposal_changed` when
 * the proposal head moved, `ref_changed` when the target head moved; nothing retries. `message`
 * replaces the default (the title); the trailers are appended.
 */
export const MergeProposalRequest = z.strictObject({
  expectedHead: CommitId,
  expectedTargetHead: CommitId,
  message: CommitMessage.optional(),
});

export type MergeProposalRequest = z.infer<typeof MergeProposalRequest>;

/** Answer of a merge: the merged proposal and the merge commit, the target's new head. */
export const MergeProposalResponse = z.object({
  proposal: ProposalSummary,
  commit: CommitId,
});

export type MergeProposalResponse = z.infer<typeof MergeProposalResponse>;

/**
 * Answer of `createAndMergeProposal` („Speichern und freigeben“): the proposal was made, and merged (`merged`, with the
 * merge commit) or not: then `refused` is what the merge would have answered, and the proposal stays as it is
 * (`proposal.status`: open, unless a repeated request finds it closed). `internal_error` and `service_unavailable` are no
 * refusal: the merge may have happened, and only the proposal's page tells.
 */
export const CreateAndMergeProposalResponse = z.discriminatedUnion("merged", [
  z.object({ merged: z.literal(true), proposal: ProposalSummary, commit: CommitId }),
  z.object({ merged: z.literal(false), proposal: ProposalSummary, refused: ApiError }),
]);

export type CreateAndMergeProposalResponse = z.infer<typeof CreateAndMergeProposalResponse>;

/**
 * Body of `mergeImportProposals`: proposals of one Word import, each at the head the Expert saw. They are merged in
 * this order.
 */
export const MergeImportProposalsRequest = z.strictObject({
  import: z.uuid(),
  proposals: z
    .array(z.strictObject({ number: ProposalNumber, expectedHead: CommitId }))
    .min(1)
    .max(PROPOSALS_PAGE_MAX)
    .refine(
      (items) => new Set(items.map(({ number }) => number)).size === items.length,
      "Each proposal once",
    ),
});

export type MergeImportProposalsRequest = z.infer<typeof MergeImportProposalsRequest>;

/** `details` of `conflict` for a proposal that holds more than documents: it is merged from its review page. */
export const MixedImportProposalDetails = z.object({ reason: z.literal("not-only-documents") });

export type MixedImportProposalDetails = z.infer<typeof MixedImportProposalDetails>;

/**
 * Answer of `mergeImportProposals`: every proposal of the request is in exactly one of the lists. The server works
 * for a limited time and answers what it got done: a client sends the `waiting` ones again until none is left.
 */
export const MergeImportProposalsResponse = z.object({
  merged: z.array(z.object({ number: ProposalNumber, commit: CommitId })),
  /** What stays open, and why. The others are not affected. */
  refused: z.array(z.object({ number: ProposalNumber, error: ApiError })),
  waiting: z.array(ProposalNumber),
});

export type MergeImportProposalsResponse = z.infer<typeof MergeImportProposalsResponse>;

/**
 * A comment's text: plain text, 1-4000 characters, not only whitespace, no NUL. Kept as written
 * (no trimming) and never rendered as HTML.
 */
export const CommentBody = z
  .string()
  .min(1)
  .max(4000)
  .regex(NO_NUL, "No NUL character")
  .refine((body) => body.trim() !== "", "A comment needs text");

/**
 * Body of `POST /api/v1/proposals/:number/comments`. `elementKey` anchors the comment to an
 * element the proposal changes; `requestsChanges` marks an Expert's or admin's 'Rückfrage', which
 * sets the review state `changes_requested` (a KeyUser's or viewer's is `forbidden`).
 */
export const CreateCommentRequest = z.strictObject({
  body: CommentBody,
  elementKey: ElementKeySchema.optional(),
  requestsChanges: z.boolean().optional(),
});

export type CreateCommentRequest = z.infer<typeof CreateCommentRequest>;

/** Body of `PATCH /api/v1/proposals/:number/comments/:commentId`: the new text (own comments). */
export const EditCommentRequest = z.strictObject({
  body: CommentBody,
});

export type EditCommentRequest = z.infer<typeof EditCommentRequest>;

/** Path params of the per-comment routes. */
export const CommentParams = z.strictObject({
  number: ProposalNumberParam,
  commentId: CommentId,
});

export type CommentParams = z.infer<typeof CommentParams>;

/**
 * One comment of a proposal's thread. A deleted comment (soft delete) keeps its place with
 * `deletedAt` set and an empty `body`.
 */
export const ProposalComment = z.object({
  id: CommentId,
  proposal: ProposalNumber,
  author: SessionUser,
  body: z.string().max(4000),
  /** The changed element it is anchored to, if any. */
  elementKey: ElementKeySchema.optional(),
  /** An Expert's or admin's 'Rückfrage'. */
  requestsChanges: z.boolean(),
  createdAt: IsoDateTime,
  editedAt: IsoDateTime.nullable(),
  deletedAt: IsoDateTime.nullable(),
});

export type ProposalComment = z.infer<typeof ProposalComment>;

/** Answer of `GET /api/v1/proposals/:number/comments`: the one thread, oldest first. */
export const ProposalCommentsResponse = z.object({
  comments: z.array(ProposalComment),
});

export type ProposalCommentsResponse = z.infer<typeof ProposalCommentsResponse>;

/**
 * Body of `POST /api/v1/scenarios/:slug/proposals` (`proposeScenario`, "Als Vorschlag für
 * main", ADR-0023 update 2026-11-12): the new proposal's title and description, and the scenario
 * head the Expert saw (`expectedHead`, the dialog's "Stand <commit>"; ADR-0021 "commit what you
 * saw"): a scenario that moved since is 409 `ref_changed` (`{ expected, actual }`) and
 * nothing is created. The content is that head; there is no change set, base or origin to send.
 */
export const ProposeScenarioRequest = z.strictObject({
  title: ProposalTitle,
  description: ProposalDescription.optional(),
  expectedHead: CommitId,
});

export type ProposeScenarioRequest = z.infer<typeof ProposeScenarioRequest>;

/**
 * `details` of the 409 `proposal_open` a `proposeScenario` gets while a proposal made from the
 * current `scenario/<slug>` (`source`) is still open: its number. One open proposal per scenario;
 * it is merged, declined or withdrawn first.
 */
export const ScenarioProposalOpenDetails = z.strictObject({
  source: RefName.refine((value) => refKind(value) === "scenario", "Expected scenario/<slug>"),
  proposal: ProposalNumber,
});

export type ScenarioProposalOpenDetails = z.infer<typeof ScenarioProposalOpenDetails>;

/**
 * How an open proposal made from a scenario stands to the scenario head ("Vorschlag nachziehen"):
 * `current`, the proposal contains the scenario head (nothing to follow); `behind`, the proposal
 * head is an ancestor of the scenario head (it fast-forwards); `diverged`, both moved (the proposal
 * has commits of its own, a Rückfrage fix or a refresh from `main`): it cannot follow, since
 * following only fast-forwards.
 */
export const SCENARIO_FOLLOW_STATES = ["current", "behind", "diverged"] as const;

export const ScenarioFollowState = z.enum(SCENARIO_FOLLOW_STATES);

export type ScenarioFollowState = z.infer<typeof ScenarioFollowState>;

/**
 * The heads "Vorschlag nachziehen" judged: the proposal's `head`, the scenario's
 * `scenarioHead` and their `state`. `followScenarioProposal` sends both heads back as
 * `expectedProposalHead` and `expectedHead`.
 */
export const ScenarioProposalFollow = z.strictObject({
  head: CommitId,
  scenarioHead: CommitId,
  state: ScenarioFollowState,
});

export type ScenarioProposalFollow = z.infer<typeof ScenarioProposalFollow>;

/**
 * The newest proposal made from the current `scenario/<slug>` (ADR-0023 update 2026-11-12,
 * "Proposals of the current scenario": created after the newest creation of the branch), as the
 * scenario note shows it: its number and status. A proposal from an archived scenario of
 * the same slug is never it.
 */
export const ScenarioProposal = z.strictObject({
  number: ProposalNumber,
  status: ProposalStatus,
  /** Whether "Vorschlag nachziehen" can move it (`ScenarioProposalFollow`); while open only. */
  follow: ScenarioProposalFollow.optional(),
});

export type ScenarioProposal = z.infer<typeof ScenarioProposal>;

/**
 * Body of `POST /api/v1/scenarios/:slug/proposal/follow` (`followScenarioProposal`, "Vorschlag
 * nachziehen"): the scenario head (`expectedHead`) and the head of its open proposal
 * (`expectedProposalHead`) the Expert saw, compare-and-swap on both (ADR-0021 "commit what you
 * saw"): a scenario that moved is 409 `ref_changed`, a proposal that moved 409
 * `proposal_changed`. The proposal fast-forwards to `expectedHead`.
 */
export const FollowScenarioProposalRequest = z.strictObject({
  expectedHead: CommitId,
  expectedProposalHead: CommitId,
});

export type FollowScenarioProposalRequest = z.infer<typeof FollowScenarioProposalRequest>;

/**
 * `details` of the 409 `proposal_diverged`: the proposal, its head and the scenario head
 * it cannot fast-forward to.
 */
export const ProposalDivergedDetails = z.strictObject({
  proposal: ProposalNumber,
  head: CommitId,
  scenarioHead: CommitId,
});

export type ProposalDivergedDetails = z.infer<typeof ProposalDivergedDetails>;

/**
 * `details` of the 409 `conflict` of a withdraw, decline or merge: the proposal's archive ref
 * (`refs/archive/proposal/<n>`) already holds another commit than its head (left by a failed close
 * of an earlier version), so no close can finish. Nothing was written and both commits stay; an
 * admin compares the archived commit with the head before removing anything.
 */
export const ProposalArchiveConflictDetails = z.strictObject({
  reason: z.literal("archive-taken"),
  /** The archive ref's full name. */
  ref: z.string(),
  /** The commit the archive ref holds. */
  archived: CommitId,
  /** The proposal's head (its branch). */
  head: CommitId,
});

export type ProposalArchiveConflictDetails = z.infer<typeof ProposalArchiveConflictDetails>;

/**
 * Answer of `GET /api/v1/scenarios/:slug/proposal` (`scenarioProposal`): the scenario and
 * the newest proposal made from it (`ScenarioProposal`), `null` while there is none. The note
 * under the fork notice shows it while it is open or merged.
 */
export const ScenarioProposalResponse = z.strictObject({
  name: RefName.refine((value) => refKind(value) === "scenario", "Expected scenario/<slug>"),
  proposal: ScenarioProposal.nullable(),
});

export type ScenarioProposalResponse = z.infer<typeof ScenarioProposalResponse>;
