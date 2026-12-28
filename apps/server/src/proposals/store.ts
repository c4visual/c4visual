import {
  PROPOSAL_LIST_SUMMARIES_MAX,
  type ProposalChangeLine,
  type ProposalChangeSummary,
  type ProposalChangesRequest,
  type ProposalEvent,
  type ProposalStatus,
  type ProposalSummary,
  type SessionUser,
} from "@c4visual/api-contract";
import {
  type DiffSummary,
  DOCUMENT_OPERATION_KINDS,
  type InterviewOperation,
  isDocumentOperationKind,
  isDocumentPath,
  type OperationSummary,
  type OrgKey,
} from "@c4visual/model";
import {
  and,
  arrayOverlaps,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { readInterviewProposalListEvidence } from "../ai/interview-proposal-evidence.ts";
import { interviewProposalSummaries } from "../ai/interview-proposal-summaries.ts";
import { type InterviewProposalAccess, interviewProposalCondition } from "../ai/proposal-access.ts";
import type { DepartmentKeyUsers } from "../auth/department-keyusers.ts";
import type { Database } from "../db/client.ts";
import {
  interviewSubmissionAttempts,
  proposalChangeSummaries,
  proposalComments,
  proposalDocumentChecks,
  proposalEvents,
  proposalOperations,
  proposalReads,
  proposals,
  proposalWriteIntents,
  type StoredProposalEventType,
  users,
} from "../db/schema.ts";
import { appWrittenCommits } from "../model/app-commits.ts";

// The proposal tables (ADR-0023): metadata, timeline and read markers. Git holds the content and
// the heads; only ProposalService and its parts (proposal-service.ts, core.ts, recovery.ts,
// interview-submission.ts) write these rows. One exception: ai/session-store.ts deletes the unused
// row of a submission it aborts.

export type ProposalRow = typeof proposals.$inferSelect;
export type NewProposalRow = typeof proposals.$inferInsert;
export type ProposalEventRow = typeof proposalEvents.$inferSelect;
export type WriteIntentRow = typeof proposalWriteIntents.$inferSelect;

/** A row with its creator as the API shows them, and its comments that are not deleted. */
export interface ProposalRecord {
  readonly row: ProposalRow;
  readonly createdBy: SessionUser;
  readonly commentCount: number;
}

/** A stored event with its actor. */
export interface ProposalEventRecord {
  readonly row: ProposalEventRow;
  readonly actor: SessionUser | null;
}

/** The next number of the identity (`nextval`); a number is consumed even if it is skipped. */
export async function nextProposalNumber(db: Database): Promise<number> {
  const result = (await db.execute(
    sql`select nextval(pg_get_serial_sequence('proposals', 'number'))::text as n`,
  )) as unknown as { rows: { n: string }[] };
  const value = Number(result.rows[0]?.n);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error("nextval returned no number");
  return value;
}

export async function insertProposal(db: Database, row: NewProposalRow): Promise<boolean> {
  const insert = db.insert(proposals).values(row);
  if (row.requestId == null) {
    await insert;
    return true;
  }
  const created = await insert
    .onConflictDoNothing({
      target: [proposals.createdBy, proposals.requestId],
      where: sql`${proposals.requestId} is not null`,
    })
    .returning({ number: proposals.number });
  return created.length === 1;
}

/**
 * The author's proposal reserved for `requestId`, with whether its `created` event is stored. The
 * correlated subquery is qualified by hand as {@link commentCount}: in a select list of one table
 * Drizzle writes a bare `number`, which inside the subquery is the event's own column.
 */
export async function findProposalRequest(db: Database, userId: string, requestId: string) {
  const [match] = await db
    .select({
      number: proposals.number,
      hash: proposals.requestHash,
      created: sql<boolean>`exists (select 1 from ${proposalEvents} where ${sql.raw(
        `"proposal_events"."number" = "proposals"."number" and "proposal_events"."type" = 'created'`,
      )})`.mapWith(Boolean),
    })
    .from(proposals)
    .where(and(eq(proposals.createdBy, userId), eq(proposals.requestId, requestId)));
  return match;
}

/** Deletes a row and (cascade) its events: a create that did not reach git. */
export async function deleteProposal(db: Database, number: number): Promise<void> {
  await db.delete(proposals).where(eq(proposals.number, number));
}

export async function updateProposal(
  db: Database,
  number: number,
  values: Partial<Omit<ProposalRow, "number">>,
): Promise<void> {
  await db.update(proposals).set(values).where(eq(proposals.number, number));
}

export async function insertEvent(
  db: Database,
  event: {
    readonly number: number;
    readonly type: StoredProposalEventType;
    readonly actor: string | null;
    readonly data?: Record<string, unknown>;
    readonly at?: Date;
  },
): Promise<number> {
  const insert = async (database: Database) => {
    const [inserted] = await database
      .insert(proposalEvents)
      .values({
        number: event.number,
        type: event.type,
        actor: event.actor,
        data: event.data ?? {},
        ...(event.at ? { at: event.at } : {}),
      })
      .returning({ id: proposalEvents.id });
    if (!inserted) throw new Error("insert returned no event");
    return inserted.id;
  };
  if (event.type !== "close_intent") return insert(db);
  return db.transaction(async (tx) => {
    await tx
      .select({ number: proposals.number })
      .from(proposals)
      .where(eq(proposals.number, event.number))
      .for("update");
    return insert(tx);
  });
}

export async function deleteEvent(db: Database, id: number): Promise<void> {
  await db.delete(proposalEvents).where(eq(proposalEvents.id, id));
}

/** Replaces the `data` of a stored event (a merge's close intent gains its merge commit). */
export async function updateEventData(
  db: Database,
  id: number,
  data: Record<string, unknown>,
): Promise<void> {
  await db.update(proposalEvents).set({ data }).where(eq(proposalEvents.id, id));
}

/**
 * The edit operations behind one proposal commit (ADR-0022 "Operation-sourced proposals"): what a
 * form or the interview sent, the summaries and the paths of the generated files.
 */
export interface StoredOperations {
  readonly operations: readonly InterviewOperation[];
  readonly summaries: readonly OperationSummary[];
  /** The `extraChanges` paths (written and deleted), sorted. */
  readonly extraPaths: readonly string[];
}

/** A stored batch of operations with the commit it was planned into. */
export interface ProposalOperationsRecord extends StoredOperations {
  readonly commit: string;
}

export async function insertProposalOperations(
  db: Database,
  number: number,
  commit: string,
  stored: StoredOperations,
): Promise<void> {
  await db.insert(proposalOperations).values({
    number,
    commit,
    operations: stored.operations,
    summaries: stored.summaries,
    extraPaths: [...stored.extraPaths],
  });
}

/** The stored operation batches of a proposal, oldest first. */
export async function loadProposalOperations(
  db: Database,
  number: number,
): Promise<ProposalOperationsRecord[]> {
  const rows = await db
    .select()
    .from(proposalOperations)
    .where(eq(proposalOperations.number, number))
    .orderBy(proposalOperations.id);
  return rows.map((row) => ({
    commit: row.commit,
    operations: row.operations,
    summaries: row.summaries,
    extraPaths: row.extraPaths,
  }));
}

/** Public explanations only: do not read raw operation bodies for proposal detail. */
export async function loadProposalOperationSummaries(
  db: Database,
  number: number,
): Promise<Omit<ProposalOperationsRecord, "operations">[]> {
  return db
    .select({
      commit: proposalOperations.commit,
      summaries: proposalOperations.summaries,
      extraPaths: proposalOperations.extraPaths,
    })
    .from(proposalOperations)
    .where(eq(proposalOperations.number, number))
    .orderBy(proposalOperations.id);
}

/** Lines stored of a proposal about documents only, so that a list can say so ({@link aboutDocumentsOnly}). */
const DOCUMENT_SUMMARIES_MAX = 50;

/**
 * Stores what a proposal with a commit of files changes (`proposal_change_summaries`):
 * the lines of the model diff from its base to `commit`, its head. Only the first
 * `PROPOSAL_LIST_SUMMARIES_MAX` lines are kept (`DOCUMENT_SUMMARIES_MAX` when all are about documents), with the count of all. Replaces the proposal's
 * stored summary, and only while `commit` is the row's head, so a summary computed for an older
 * head never replaces a newer one. Nothing is written for a proposal that is gone.
 */
export async function storeProposalChangeSummary(
  db: Database,
  number: number,
  commit: string,
  lines: readonly DiffSummary[],
  now: Date,
): Promise<void> {
  const documents = lines.every((line) => "kind" in line && line.kind === "document");
  const kept = documents ? DOCUMENT_SUMMARIES_MAX : PROPOSAL_LIST_SUMMARIES_MAX;
  const summaries = JSON.stringify(lines.slice(0, kept));
  await db.execute(sql`
    insert into ${proposalChangeSummaries} ("number", "commit", "summaries", "count", "updated_at")
    select ${proposals.number}, ${commit}, ${summaries}::json, ${lines.length}::integer,
      ${now.toISOString()}::timestamptz
    from ${proposals}
    where ${proposals.number} = ${number} and ${proposals.headCommit} = ${commit}
    on conflict ("number") do update set
      "commit" = excluded."commit",
      "summaries" = excluded."summaries",
      "count" = excluded."count",
      "updated_at" = excluded."updated_at"
  `);
}

/** Whether the proposal has a stored change summary: it had a commit of files. */
export async function hasProposalChangeSummary(db: Database, number: number): Promise<boolean> {
  const [row] = await db
    .select({ number: proposalChangeSummaries.number })
    .from(proposalChangeSummaries)
    .where(eq(proposalChangeSummaries.number, number));
  return row !== undefined;
}

/** The commits of a proposal's stored operation batches (one query, commit ids only). */
export async function loadOperationCommits(db: Database, number: number): Promise<string[]> {
  const rows = await db
    .select({ commit: proposalOperations.commit })
    .from(proposalOperations)
    .where(eq(proposalOperations.number, number))
    .orderBy(proposalOperations.id);
  return rows.map((row) => row.commit);
}

/**
 * Which of `commits` were planned from edit operations into a proposal (a `proposal_operations`
 * row, of any proposal): the compare route's renamed keys. One query; none for none.
 */
export async function plannedCommitsAmong(
  db: Database,
  commits: readonly string[],
): Promise<Set<string>> {
  if (commits.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ commit: proposalOperations.commit })
    .from(proposalOperations)
    .where(inArray(proposalOperations.commit, [...commits]));
  return new Set(rows.map((row) => row.commit));
}

/**
 * The commits among `commits` the app wrote (`appWrittenCommits`: a content write through an app
 * origin, recorded in `app_commits` with the commit), each `true` when it was planned from
 * edit operations: a guided-form or review-queue save straight onto `main` or a scenario,
 * or a commit planned into a proposal (`plannedCommitsAmong`). The others' renamed keys a client
 * named, so `renamedKeysOf` checks them with `renamedKeysProblem`. What the compare route
 * and the review of a proposal made from a scenario (ADR-0023 update 2026-11-12) read the renamed
 * keys and recorded moves of commits from. Two queries; none for none.
 */
export async function appCommitsAmong(
  db: Database,
  commits: readonly string[],
): Promise<Map<string, boolean>> {
  if (commits.length === 0) return new Map();
  const [written, planned] = await Promise.all([
    appWrittenCommits(db, commits),
    plannedCommitsAmong(db, commits),
  ]);
  return new Map(
    [...written].map(([commit, direct]) => [commit, direct || planned.has(commit)] as const),
  );
}

/**
 * The numbers of the open proposals made from the scenario `sourceRef` (`scenario/<slug>`),
 * ascending, created after `since` (the newest creation of that branch, ADR-0023 update
 * 2026-11-12: a slug archived and created again is another scenario), or all of them for `since`
 * `null` (the creation is not in the audit log, e.g. pruned). One query.
 */
export async function openProposalsFromScenario(
  db: Database,
  sourceRef: string,
  since: Date | null,
): Promise<number[]> {
  const rows = await db
    .select({ number: proposals.number })
    .from(proposals)
    .where(
      and(
        eq(proposals.status, "open"),
        eq(proposals.sourceRef, sourceRef),
        since === null ? undefined : gt(proposals.createdAt, since),
      ),
    )
    .orderBy(asc(proposals.number));
  return rows.map((row) => row.number);
}

/**
 * The newest proposal made from the scenario `sourceRef` (`scenario/<slug>`), whatever its status,
 * created after `since` (the newest creation of that branch, as {@link openProposalsFromScenario}
 * counts the current scenario's), or `null` while there is none: the scenario note's proposal,
 * with its branch for "Vorschlag nachziehen". One query.
 */
export async function newestProposalFromScenario(
  db: Database,
  sourceRef: string,
  since: Date | null,
): Promise<{
  readonly number: number;
  readonly status: ProposalRow["status"];
  readonly ref: string;
} | null> {
  const [row] = await db
    .select({ number: proposals.number, status: proposals.status, ref: proposals.ref })
    .from(proposals)
    .where(
      and(
        eq(proposals.sourceRef, sourceRef),
        since === null ? undefined : gt(proposals.createdAt, since),
      ),
    )
    .orderBy(desc(proposals.number))
    .limit(1);
  return row ?? null;
}

/**
 * The comments not deleted of each row: a correlated subquery, so a page of the list needs no
 * query per row. Qualified by hand: inside the subquery a bare `number` is the comment's column.
 */
const commentCount = sql<number>`(select count(*) from ${proposalComments} where ${sql.raw(
  '"proposal_comments"."number" = "proposals"."number" and "proposal_comments"."deleted_at" is null',
)})`.mapWith(Number);

/**
 * Whether the proposal is about documents only (`ProposalContents`), from what is stored about its head. The kept answer of
 * `approval-answers.ts` says it where it looked inside; else every line of the change summary is about a document, or (made
 * of operations only) every operation and every file that came along. More lines than are stored, or none, count as something
 * else. It is shown and filtered by, and decides nothing.
 *
 * Scalar subqueries, so that each row reads its own rows by their index: as `exists` they made PostgreSQL read every
 * stored summary for each list. Qualified by hand as {@link commentCount}.
 */
const aboutDocumentsOnly = sql<boolean>`coalesce(
  (
    select case
      when "checks"."department" is not null then true
      when "checks"."experts_only" in ('file', 'content', 'text') then false
    end
    from "proposal_document_checks" as "checks"
    where "checks"."number" = "proposals"."number" and "checks"."head" = "proposals"."head_commit"
  ),
  (
    select "changes"."commit" = "proposals"."head_commit"
      and "changes"."count" > 0
      and "changes"."count" = json_array_length("changes"."summaries")
      and (
        select bool_and("line" ->> 'kind' is not distinct from 'document')
        from json_array_elements("changes"."summaries") as "line"
      )
    from "proposal_change_summaries" as "changes"
    where "changes"."number" = "proposals"."number"
  ),
  (
    select bool_and(
      (
        select bool_and("line" ->> 'op' in (${sql.join(
          DOCUMENT_OPERATION_KINDS.map((op) => sql`${op}`),
          sql`, `,
        )}))
        from json_array_elements("batch"."summaries") as "line"
      )
      and not exists (select 1 from unnest("batch"."extra_paths") as "path" where "path" not like '%.md')
    )
    from "proposal_operations" as "batch"
    where "batch"."number" = "proposals"."number"
  )
  -- A commit of files whose summary could not be stored.
  and (
    select count(*) from "proposal_events" as "event"
    where "event"."number" = "proposals"."number" and "event"."type" in ('created', 'committed')
  ) = (
    select count(*) from "proposal_operations" as "batch"
    where "batch"."number" = "proposals"."number"
  ),
  false
)`.mapWith(Boolean);

const recordColumns = {
  row: proposals,
  creatorName: users.displayName,
  commentCount,
} as const;

function toRecord(entry: {
  row: ProposalRow;
  creatorName: string | null;
  commentCount: number;
}): ProposalRecord {
  return {
    row: entry.row,
    createdBy: { id: entry.row.createdBy, displayName: entry.creatorName },
    commentCount: entry.commentCount,
  };
}

/** Durable unfinished attempts are private until their canonical SQL completion. */
export const noPendingInterviewSubmission = () =>
  sql`not exists (select 1 from ${interviewSubmissionAttempts} where ${interviewSubmissionAttempts.proposalNumber} = ${proposals.number} and ${interviewSubmissionAttempts.state} <> 'completed')`;

export async function loadProposal(db: Database, number: number): Promise<ProposalRecord | null> {
  const [entry] = await db
    .select(recordColumns)
    .from(proposals)
    .innerJoin(users, eq(users.id, proposals.createdBy))
    .where(eq(proposals.number, number));
  return entry ? toRecord(entry) : null;
}

/** The row of a branch (`proposal/<n>` or a pushed `proposal/<slug>`), any status, or `null`. */
export async function loadProposalByRef(db: Database, ref: string): Promise<ProposalRow | null> {
  const [row] = await db.select().from(proposals).where(eq(proposals.ref, ref));
  return row ?? null;
}

/** A record of {@link listProposalRecords}, with the reader's unread marker. */
export interface ListedProposalRecord extends ProposalRecord {
  /** `false` without a reader. */
  readonly unread: boolean;
  /** {@link aboutDocumentsOnly}. */
  readonly aboutDocuments: boolean;
  /**
   * `updated_at` in whole microseconds since the epoch, as decimal text: the exact position of
   * the row in the sort `updated`, which a millisecond `Date` would round (a page's cursor).
   */
  readonly updatedMicros: string;
}

/**
 * Whether the row is unread for `reader` (a user id): its timeline has an event by someone else,
 * or by nobody (the startup reconcile), newer than the reader's read marker (`proposal_reads`;
 * none: every event). Close intents are no timeline events. A correlated subquery over the
 * `proposals` row of the outer query, qualified by hand as {@link commentCount}; the ids are
 * compared as text, so a reader id that is no uuid matches nobody instead of failing a cast.
 */
function unreadFor(reader: string): SQL<boolean> {
  const event = (column: string) => sql.raw(`"proposal_events"."${column}"`);
  const read = (column: string) => sql.raw(`"proposal_reads"."${column}"`);
  const proposal = sql.raw('"proposals"."number"');
  const marker = sql`(select ${read("last_event_id")} from ${proposalReads} where ${read("number")} = ${proposal} and ${read("user_id")}::text = ${reader})`;
  return sql<boolean>`exists (select 1 from ${proposalEvents} where ${event("number")} = ${proposal} and ${event("type")} <> 'close_intent' and (${event("actor")} is null or ${event("actor")}::text <> ${reader}) and ${event("id")} > coalesce(${marker}, 0))`.mapWith(
    Boolean,
  );
}

/** Orders of {@link listProposalRecords} (`ProposalsQuery.sort`). */
export type ProposalOrder = "number" | "updated";

/** Filters of {@link listProposalRecords}: each list matches any of its values. */
export interface ProposalFilter {
  readonly status?: readonly ProposalStatus[] | undefined;
  readonly target?: readonly string[] | undefined;
  /** Department ids. */
  readonly departments?: readonly string[] | undefined;
  readonly origin?: readonly string[] | undefined;
  readonly createdBy?: string | undefined;
  /**
   * Department ids that widen `createdBy`: a row matches when that user created it or when it
   * changes one of them. Ignored without `createdBy`.
   */
  readonly orDepartments?: readonly string[] | undefined;
  readonly reviewState?: readonly string[] | undefined;
  /** Only proposals with one of these `origin_ref`s (a grant-only reader, ADR-0023). */
  readonly originRefs?: readonly string[] | undefined;
  /** Only the proposals of this Word import ({@link wordImportOf}). */
  readonly wordImport?: string | undefined;
  /** Only those about documents and nothing else ({@link aboutDocumentsOnly}). */
  readonly aboutDocuments?: boolean | undefined;
  readonly interviewReader?: {
    readonly userId: string;
    readonly access: InterviewProposalAccess;
    readonly now: Date;
  };
}

/** A page of {@link listProposalRecords}: the filters, the order and where the page starts. */
export interface ProposalPageFilter extends ProposalFilter {
  /** `number` (newest number first) unless given. */
  readonly order?: ProposalOrder | undefined;
  /** Order `number`: only numbers below this one (paging). */
  readonly before?: number | undefined;
  /**
   * Order `updated`: only rows after this one, an older `updated_at` or the same one and a lower
   * number (`updatedMicros` as {@link ListedProposalRecord.updatedMicros}).
   */
  readonly after?: { readonly updatedMicros: string; readonly number: number } | undefined;
  readonly limit: number;
  /** The user whose unread markers the records carry (`ListedProposalRecord.unread`). */
  readonly reader?: string | undefined;
}

/** `updated_at` in whole microseconds since the epoch: exact, `extract` answers `numeric`. */
const updatedMicros = sql`(extract(epoch from ${proposals.updatedAt}) * 1000000)::bigint`;

/** The conditions of `filter`; `status` only when `withStatus` (the totals count without it). */
function filterConditions(filter: ProposalFilter, withStatus: boolean): SQL[] {
  const conditions: SQL[] = [noPendingInterviewSubmission()];
  if (filter.interviewReader)
    conditions.push(
      interviewProposalCondition(
        filter.interviewReader.userId,
        filter.interviewReader.access,
        filter.interviewReader.now,
      ),
    );
  if (withStatus && filter.status) conditions.push(inArray(proposals.status, [...filter.status]));
  if (filter.target) conditions.push(inArray(proposals.targetRef, [...filter.target]));
  if (filter.departments) {
    conditions.push(arrayOverlaps(proposals.departments, [...filter.departments]));
  }
  if (filter.origin) {
    conditions.push(inArray(proposals.origin, [...filter.origin] as ProposalRow["origin"][]));
  }
  if (filter.createdBy !== undefined) {
    // A malformed id matches nobody instead of failing the uuid cast.
    const createdBy = sql`${proposals.createdBy}::text = ${filter.createdBy}`;
    const widened =
      filter.orDepartments === undefined || filter.orDepartments.length === 0
        ? undefined
        : or(createdBy, arrayOverlaps(proposals.departments, [...filter.orDepartments]));
    conditions.push(widened ?? createdBy);
  }
  if (filter.reviewState) {
    conditions.push(
      inArray(proposals.reviewState, [...filter.reviewState] as NonNullable<
        ProposalRow["reviewState"]
      >[]),
    );
  }
  if (filter.wordImport !== undefined) {
    conditions.push(eq(proposals.origin, "import"), eq(proposals.originRef, filter.wordImport));
  }
  if (filter.aboutDocuments === true) conditions.push(aboutDocumentsOnly);
  if (filter.originRefs) {
    // An empty list matches nothing (`in ()` is not SQL).
    conditions.push(
      filter.originRefs.length === 0
        ? sql`false`
        : inArray(proposals.originRef, [...filter.originRefs]),
    );
  }
  return conditions;
}

/**
 * Proposals in `order` (newest number first, or the latest `updated_at` first with ties newest
 * number first), with the reader's unread markers.
 */
export async function listProposalRecords(
  db: Database,
  filter: ProposalPageFilter,
): Promise<ListedProposalRecord[]> {
  const conditions = filterConditions(filter, true);
  const byUpdate = filter.order === "updated";
  if (!byUpdate && filter.before !== undefined) {
    conditions.push(lt(proposals.number, filter.before));
  }
  if (byUpdate && filter.after !== undefined) {
    conditions.push(
      sql`(${updatedMicros}, ${proposals.number}) < (${filter.after.updatedMicros}::bigint, ${filter.after.number})`,
    );
  }
  const entries = await db
    .select({
      ...recordColumns,
      unread:
        filter.reader === undefined
          ? sql<boolean>`false`.mapWith(Boolean)
          : unreadFor(filter.reader),
      aboutDocuments: aboutDocumentsOnly,
      updatedMicros: sql<string>`${updatedMicros}::text`,
    })
    .from(proposals)
    .innerJoin(users, eq(users.id, proposals.createdBy))
    .where(and(...conditions))
    .orderBy(
      ...(byUpdate
        ? [desc(proposals.updatedAt), desc(proposals.number)]
        : [desc(proposals.number)]),
    )
    .limit(filter.limit);
  return entries.map((entry) => ({
    ...toRecord(entry),
    unread: entry.unread,
    aboutDocuments: entry.aboutDocuments,
    updatedMicros: entry.updatedMicros,
  }));
}

/**
 * How many proposals of each status match `filter` but its `status` (`ProposalTotals`): one
 * query, every status present (0 for none).
 */
export async function countProposalsByStatus(
  db: Database,
  filter: ProposalFilter,
): Promise<Record<ProposalStatus, number>> {
  const count = (status: ProposalStatus) =>
    sql`count(*) filter (where ${proposals.status} = ${status})`.mapWith(Number);
  const [counts] = await db
    .select({
      open: count("open"),
      merged: count("merged"),
      declined: count("declined"),
      withdrawn: count("withdrawn"),
    })
    .from(proposals)
    .where(and(...filterConditions(filter, false)));
  return {
    open: counts?.open ?? 0,
    merged: counts?.merged ?? 0,
    declined: counts?.declined ?? 0,
    withdrawn: counts?.withdrawn ?? 0,
  };
}

/**
 * What the rows of a list page show besides their summary (`ProposalListItem`), for the
 * page's rows in at most six queries, none per row: four list facts plus two optional interview
 * evidence reads. The change summary of each proposal (of
 * one with a commit of files the stored lines of its model diff, an empty one included:
 * no line; else its stored operation batches), the open Rückfrage of each with the review state
 * `changes_requested`, and the users who declined or withdrew the closed ones.
 *
 * A stored summary of files counts only while its `commit` is the row's head: one a failed
 * `storeChangeSummary` left behind says what an older head changed, so the row has no line
 * (and no operation summaries either: they do not cover the commit of files).
 */
export interface ListRowFacts {
  readonly changeSummaries: ReadonlyMap<number, ProposalChangeSummary>;
  readonly changesRequests: ReadonlyMap<number, ProposalChangesRequest>;
  /** By user id. */
  readonly closers: ReadonlyMap<string, SessionUser>;
  /** The open proposals of a Word import that hold nothing but documents ({@link documentsOnlyAmong}). */
  readonly documentsOnly: ReadonlySet<number>;
}

export async function loadListRowFacts(
  db: Database,
  rows: readonly ProposalRow[],
): Promise<ListRowFacts> {
  const numbers = rows.map((row) => row.number);
  const asked = rows
    .filter((row) => row.status === "open" && row.reviewState === "changes_requested")
    .map((row) => row.number);
  const closerIds = [
    ...new Set(
      rows.flatMap((row) =>
        (row.status === "declined" || row.status === "withdrawn") && row.closedBy !== null
          ? [row.closedBy]
          : [],
      ),
    ),
  ];
  const [batches, diffs, requests, closers, interviewEvidence] = await Promise.all([
    numbers.length === 0
      ? []
      : db
          .select({
            number: proposalOperations.number,
            commit: proposalOperations.commit,
            summaries: proposalOperations.summaries,
          })
          .from(proposalOperations)
          .where(inArray(proposalOperations.number, numbers))
          .orderBy(proposalOperations.number, proposalOperations.id),
    numbers.length === 0
      ? []
      : db
          .select({
            number: proposalChangeSummaries.number,
            commit: proposalChangeSummaries.commit,
            summaries: proposalChangeSummaries.summaries,
            count: proposalChangeSummaries.count,
          })
          .from(proposalChangeSummaries)
          .where(inArray(proposalChangeSummaries.number, numbers)),
    asked.length === 0
      ? []
      : db
          .selectDistinctOn([proposalComments.number], {
            number: proposalComments.number,
            author: proposalComments.author,
            authorName: users.displayName,
            createdAt: proposalComments.createdAt,
          })
          .from(proposalComments)
          .innerJoin(users, eq(users.id, proposalComments.author))
          .where(
            and(
              inArray(proposalComments.number, asked),
              eq(proposalComments.requestsChanges, true),
              isNull(proposalComments.deletedAt),
            ),
          )
          .orderBy(proposalComments.number, desc(proposalComments.id)),
    closerIds.length === 0
      ? []
      : db
          .select({ id: users.id, displayName: users.displayName })
          .from(users)
          .where(inArray(users.id, closerIds)),
    readInterviewProposalListEvidence(
      db,
      rows.filter((row) => row.origin === "interview").map((row) => row.number),
    ),
  ]);
  // A commit of files: the diff covers the operations too, so its lines replace theirs.
  const fromFiles = new Set(diffs.map((diff) => diff.number));
  const heads = new Map(rows.map((row) => [row.number, row.headCommit]));
  const changeSummaries = new Map<number, { summaries: ProposalChangeLine[]; count: number }>();
  for (const diff of diffs) {
    // Of an older head (its write could not store the new one): no line, never a stale one.
    if (diff.commit !== heads.get(diff.number)) continue;
    changeSummaries.set(diff.number, {
      summaries: diff.summaries.slice(0, PROPOSAL_LIST_SUMMARIES_MAX),
      count: diff.count,
    });
  }
  for (const batch of batches) {
    if (fromFiles.has(batch.number)) continue;
    const entry = changeSummaries.get(batch.number) ?? { summaries: [], count: 0 };
    const room = PROPOSAL_LIST_SUMMARIES_MAX - entry.summaries.length;
    const retained = interviewEvidence.get(batch.number);
    const summaries =
      retained?.commit === batch.commit
        ? interviewProposalSummaries(
            batch.summaries,
            retained.evidence.findings?.names ?? {},
            retained.evidence.processSummaries,
          )
        : batch.summaries;
    if (room > 0) entry.summaries.push(...summaries.slice(0, room));
    entry.count += batch.summaries.length;
    changeSummaries.set(batch.number, entry);
  }
  return {
    changeSummaries: new Map(
      [...changeSummaries].filter(([, entry]) => entry.count > 0) as [
        number,
        ProposalChangeSummary,
      ][],
    ),
    changesRequests: new Map(
      requests.map((request) => [
        request.number,
        {
          by: { id: request.author, displayName: request.authorName },
          at: request.createdAt.toISOString(),
        },
      ]),
    ),
    closers: new Map(closers.map((user) => [user.id, user])),
    documentsOnly: await documentsOnlyAmong(db, rows),
  };
}

/**
 * Which of `rows` are open proposals of a Word import whose every change is known to be about documents: each commit
 * of the timeline was planned from document operations alone, came with no file but texts, and the head is one of
 * them or a clean refresh. What nothing is recorded about counts as something else: these proposals can be
 * accepted without a look at their review (`mergeImportProposals`).
 */
export async function documentsOnlyAmong(
  db: Database,
  rows: readonly ProposalRow[],
): Promise<ReadonlySet<number>> {
  const candidates = rows.filter((row) => row.status === "open" && wordImportOf(row) !== undefined);
  if (candidates.length === 0) return new Set();
  const numbers = candidates.map((row) => row.number);
  const [events, batches] = await Promise.all([
    db
      .select({
        number: proposalEvents.number,
        type: proposalEvents.type,
        data: proposalEvents.data,
      })
      .from(proposalEvents)
      .where(inArray(proposalEvents.number, numbers))
      .orderBy(proposalEvents.id),
    db
      .select({
        number: proposalOperations.number,
        commit: proposalOperations.commit,
        summaries: proposalOperations.summaries,
        extraPaths: proposalOperations.extraPaths,
      })
      .from(proposalOperations)
      .where(inArray(proposalOperations.number, numbers)),
  ]);
  const planned = new Map(batches.map((batch) => [`${batch.number} ${batch.commit}`, batch]));
  const isKnown = ({ number, headCommit }: ProposalRow): boolean => {
    let head: unknown;
    for (const { type, data } of events.filter((event) => event.number === number)) {
      if (type === "commented" || type === "close_intent") continue;
      if (type === "refreshed") {
        // Texts that a person chose or wrote to resolve a conflict.
        if (data.resolved !== false) return false;
      } else if (type === "created" || type === "committed") {
        const batch = planned.get(`${number} ${String(data.commit)}`);
        const isAboutDocuments =
          batch?.summaries.every(({ op }) => isDocumentOperationKind(op)) === true &&
          batch.extraPaths.every(isDocumentPath);
        if (!isAboutDocuments) return false;
      } else return false;
      head = data.commit;
    }
    return head === headCommit;
  };
  return new Set(candidates.filter(isKnown).map((row) => row.number));
}

/** What {@link countActivity} counts for. */
export interface ActivityFilter {
  /** The caller's user id. */
  readonly reader: string;
  /** The caller reviews (expert, admin): count what awaits review, else 0. */
  readonly reviewer: boolean;
  /**
   * The KeyUsers of the departments (ids): what one of them approves (`proposal_document_checks`) awaits no reviewer, unless only its
   * author could.
   */
  readonly approving: DepartmentKeyUsers;
  /** Only proposals with one of these `origin_ref`s (a grant-only reader, ADR-0023). */
  readonly originRefs?: readonly string[] | undefined;
}

/**
 * The counts of `ProposalActivity` in one query: open proposals without a review state that
 * someone else created and no department approves (for a reviewer), and the reader's own proposals that are unread for
 * them ({@link unreadFor}).
 */
export async function countActivity(
  db: Database,
  filter: ActivityFilter,
): Promise<{ awaitingReview: number; mineWithNews: number }> {
  const { reader, approving } = filter;
  // `u` is the only KeyUser of the department `d`, `null` where there are several.
  const departments = [...approving].map(([d, users]) => ({
    d,
    u: users.size === 1 ? [...users][0] : null,
  }));
  const byDepartment =
    departments.length === 0
      ? sql``
      : sql` and not exists (select 1 from ${proposalDocumentChecks} as "checks" join jsonb_to_recordset(${JSON.stringify(departments)}::jsonb) as "staffed" (d text, u text) on "staffed"."d" = "checks"."department" where "checks"."number" = ${proposals.number} and "staffed"."u" is distinct from ${proposals.createdBy}::text)`;
  const awaiting = filter.reviewer
    ? sql`count(*) filter (where ${proposals.status} = 'open' and ${proposals.reviewState} is null and ${proposals.createdBy}::text <> ${reader}${byDepartment})`
    : sql`0`;
  const [counts] = await db
    .select({
      awaitingReview: awaiting.mapWith(Number),
      mineWithNews:
        sql`count(*) filter (where ${proposals.createdBy}::text = ${reader} and ${unreadFor(reader)})`.mapWith(
          Number,
        ),
    })
    .from(proposals)
    .where(
      and(
        noPendingInterviewSubmission(),
        filter.originRefs === undefined
          ? undefined
          : filter.originRefs.length === 0
            ? sql`false`
            : inArray(proposals.originRef, [...filter.originRefs]),
      ),
    );
  return { awaitingReview: counts?.awaitingReview ?? 0, mineWithNews: counts?.mineWithNews ?? 0 };
}

/**
 * Records that `userId` read proposal `number` up to event `lastEventId` (the newest event of the
 * detail they were sent). The marker only moves forward, so an older read that finishes late
 * never brings news back.
 */
export async function markProposalRead(
  db: Database,
  read: { readonly number: number; readonly userId: string; readonly lastEventId: number },
): Promise<void> {
  await db
    .insert(proposalReads)
    .values({ number: read.number, userId: read.userId, lastEventId: read.lastEventId })
    .onConflictDoUpdate({
      target: [proposalReads.number, proposalReads.userId],
      set: {
        lastEventId: sql`greatest(${proposalReads.lastEventId}, excluded.last_event_id)`,
        readAt: sql`now()`,
      },
    });
}

/**
 * The number and title of every open proposal, by its branch (`proposal/<n>`, or the slug of a
 * registered git push): the labels of the ref switcher (`RefInfo.proposal`).
 */
export async function openProposalRefs(
  db: Database,
): Promise<Map<string, { number: number; title: string }>> {
  const rows = await db
    .select({ ref: proposals.ref, number: proposals.number, title: proposals.title })
    .from(proposals)
    .where(and(eq(proposals.status, "open"), noPendingInterviewSubmission()));
  return new Map(rows.map((row) => [row.ref, { number: row.number, title: row.title }]));
}

/**
 * The counter-changes of the merged proposal `number` (origin `review`, `origin_ref` its number;
 * ADR-0023 update 2026-11-15), any status, oldest first. One query.
 */
export async function counterChangesOf(
  db: Database,
  number: number,
): Promise<Array<{ readonly number: number; readonly status: ProposalRow["status"] }>> {
  return db
    .select({ number: proposals.number, status: proposals.status })
    .from(proposals)
    .where(and(eq(proposals.origin, "review"), eq(proposals.originRef, String(number))))
    .orderBy(asc(proposals.number));
}

/**
 * The merged proposal a counter-change takes back (ADR-0023 update 2026-11-15): the
 * `origin_ref` of a proposal of origin `review`, a proposal number; `undefined` for every other
 * proposal (a `review` proposal from the review queue has none).
 */
export function counteredBy(row: Pick<ProposalRow, "origin" | "originRef">): number | undefined {
  if (row.origin !== "review" || row.originRef === null) return undefined;
  return /^[1-9][0-9]{0,15}$/.test(row.originRef) ? Number(row.originRef) : undefined;
}

/** The Word import that made the proposal (ADR-0049). A spreadsheet's has the same origin and no `originRef`. */
export function wordImportOf(row: Pick<ProposalRow, "origin" | "originRef">): string | undefined {
  return row.origin === "import" && row.originRef !== null ? row.originRef : undefined;
}

/**
 * The numbers of the open proposals that target `ref` (`main` or `scenario/<slug>`), ascending:
 * every row with the status `open`, also one whose interview submission is still pending or
 * whose merge did not finish. A scenario they target is not archived.
 */
export async function openProposalsTargeting(db: Database, ref: string): Promise<number[]> {
  const rows = await db
    .select({ number: proposals.number })
    .from(proposals)
    .where(and(eq(proposals.status, "open"), eq(proposals.targetRef, ref)))
    .orderBy(asc(proposals.number));
  return rows.map((row) => row.number);
}

/**
 * The numbers of the open proposals whose newest close intent is a merge's, ascending: merges that
 * may have moved the target without closing the proposal, which a listing finishes first.
 * One query, no query per row: the newest intent of each open row is a correlated
 * subquery over `proposal_events_number_idx`, qualified by hand as {@link commentCount}.
 */
export async function openProposalsWithMergedIntent(db: Database): Promise<number[]> {
  const event = (column: string) => sql.raw(`"proposal_events"."${column}"`);
  const newestStatus = sql`(select ${event("data")}->>'status' from ${proposalEvents} where ${event("number")} = ${sql.raw('"proposals"."number"')} and ${event("type")} = 'close_intent' order by ${event("id")} desc limit 1)`;
  const rows = await db
    .select({ number: proposals.number })
    .from(proposals)
    .where(and(eq(proposals.status, "open"), sql`${newestStatus} = 'merged'`))
    .orderBy(asc(proposals.number));
  return rows.map((row) => row.number);
}

/**
 * Records a proposal write's intent before its branch moves (`proposal_write_intents`); returns
 * its id, which the write's records remove in their transaction.
 */
export async function insertWriteIntent(
  db: Database,
  intent: Omit<typeof proposalWriteIntents.$inferInsert, "id">,
): Promise<number> {
  const [inserted] = await db
    .insert(proposalWriteIntents)
    .values(intent)
    .returning({ id: proposalWriteIntents.id });
  if (!inserted) throw new Error("insert returned no write intent");
  return inserted.id;
}

/** The write intents of proposal `number` left behind, oldest first. */
export async function loadWriteIntents(db: Database, number: number): Promise<WriteIntentRow[]> {
  return db
    .select()
    .from(proposalWriteIntents)
    .where(eq(proposalWriteIntents.number, number))
    .orderBy(asc(proposalWriteIntents.id));
}

export async function deleteWriteIntent(db: Database, id: number): Promise<void> {
  await db.delete(proposalWriteIntents).where(eq(proposalWriteIntents.id, id));
}

/** The numbers of the open proposals with a write intent left behind, ascending (one query). */
export async function openProposalsWithWriteIntent(db: Database): Promise<number[]> {
  const rows = await db
    .selectDistinct({ number: proposalWriteIntents.number })
    .from(proposalWriteIntents)
    .innerJoin(proposals, eq(proposals.number, proposalWriteIntents.number))
    .where(eq(proposals.status, "open"))
    .orderBy(asc(proposalWriteIntents.number));
  return rows.map((row) => row.number);
}

/**
 * Startup-only restore diagnostics: all registered refs (including pending interviews), and
 * merged receipts. No content, user names or repair writes. A numeric branch must match the
 * actual stored ref, not merely a reused number belonging to a pushed slug.
 */
export async function proposalRestoreFacts(db: Database) {
  return db
    .select({
      number: proposals.number,
      ref: proposals.ref,
      status: proposals.status,
      mergeCommit: proposals.mergeCommit,
    })
    .from(proposals);
}

/** The numbers of the closed proposals (merged, declined, withdrawn), ascending. */
export async function closedProposalNumbers(db: Database): Promise<number[]> {
  const rows = await db
    .select({ number: proposals.number })
    .from(proposals)
    .where(ne(proposals.status, "open"))
    .orderBy(asc(proposals.number));
  return rows.map((row) => row.number);
}

/** Every stored event of a proposal, oldest first, close intents included. */
export async function loadEvents(db: Database, number: number): Promise<ProposalEventRecord[]> {
  const entries = await db
    .select({ row: proposalEvents, actorName: users.displayName })
    .from(proposalEvents)
    .leftJoin(users, eq(users.id, proposalEvents.actor))
    .where(eq(proposalEvents.number, number))
    .orderBy(proposalEvents.id);
  return entries.map(({ row, actorName }) => ({
    row,
    actor: row.actor === null ? null : { id: row.actor, displayName: actorName },
  }));
}

/**
 * The `created` and `committed` events of a proposal, oldest first: type and data only, one query
 * (`appCommitsOf` of proposals/review.ts reads the commits the app wrote from them).
 */
export async function loadCommitEvents(
  db: Database,
  number: number,
): Promise<{ type: StoredProposalEventType; data: Record<string, unknown> }[]> {
  return db
    .select({ type: proposalEvents.type, data: proposalEvents.data })
    .from(proposalEvents)
    .where(
      and(
        eq(proposalEvents.number, number),
        inArray(proposalEvents.type, ["created", "committed"]),
      ),
    )
    .orderBy(proposalEvents.id);
}

/** The newest close intent of a proposal, or `null` (one query, whatever the timeline's length). */
export async function loadLatestCloseIntent(
  db: Database,
  number: number,
): Promise<ProposalEventRecord | null> {
  const [entry] = await db
    .select({ row: proposalEvents, actorName: users.displayName })
    .from(proposalEvents)
    .leftJoin(users, eq(users.id, proposalEvents.actor))
    .where(and(eq(proposalEvents.number, number), eq(proposalEvents.type, "close_intent")))
    .orderBy(desc(proposalEvents.id))
    .limit(1);
  if (entry === undefined) return null;
  const { row, actorName } = entry;
  return { row, actor: row.actor === null ? null : { id: row.actor, displayName: actorName } };
}

/** The timeline of the API: stored events without the close intents and without what a request was. */
export function timelineOf(
  events: readonly ProposalEventRecord[],
  { mergeCommit }: Pick<ProposalRow, "mergeCommit">,
): ProposalEvent[] {
  return events.flatMap(({ row, actor }) => {
    if (row.type === "close_intent") return [];
    const { request: _, ...data } = row.data;
    // The reconcile stores the merge commit it found on the row only.
    if (row.type === "reconciled" && data.status === "merged" && mergeCommit !== null) {
      data.commit = mergeCommit;
    }
    return [{ ...data, type: row.type, at: row.at.toISOString(), by: actor } as ProposalEvent];
  });
}

/** What a summary needs from git: the branch (or archived) head and the target's head. */
export interface ProposalHeads {
  readonly head: string;
  /** `null` if the target branch does not exist (any more). */
  readonly targetHead: string | null;
}

/**
 * The API's summary of a row. `stale` (open only): the target moved past the proposal's base,
 * i.e. the target head is not its base. That equals "the target head is not an ancestor of the
 * head" for every proposal the app writes (a refresh moves the base onto the target head) and
 * needs no git call per row.
 */
export function summaryOf(record: ProposalRecord, heads: ProposalHeads): ProposalSummary {
  const { row } = record;
  return {
    number: row.number,
    ref: row.ref,
    title: row.title,
    status: row.status,
    origin: row.origin,
    target: row.targetRef,
    departments: row.departments.map((id): OrgKey => `org:${id}`),
    touchesCatalog: row.touchesCatalog,
    createdBy: record.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    head: heads.head,
    base: row.baseCommit,
    stale:
      row.status === "open" && heads.targetHead !== null && heads.targetHead !== row.baseCommit,
    commentCount: record.commentCount,
    ...(row.reviewState === null ? {} : { reviewState: row.reviewState }),
    ...(row.redactedFields.length === 0 ? {} : { redacted: [...row.redactedFields] }),
    ...(row.sourceRef === null || row.sourceHead === null
      ? {}
      : { source: { ref: row.sourceRef, head: row.sourceHead } }),
    ...(counteredBy(row) === undefined ? {} : { counters: counteredBy(row) }),
    ...(wordImportOf(row) === undefined ? {} : { import: wordImportOf(row) }),
  };
}
