import {
  PROPOSALS_PAGE_MAX,
  type ProposalActivity,
  type ProposalApproval,
  type ProposalListItem,
  type ProposalNumber,
  type ProposalSummary,
  type ProposalsQuery,
  type ProposalsResponse,
  type RefreshProposalRequest,
  ROUTES,
} from "@c4visual/api-contract";
import {
  type InfiniteData,
  infiniteQueryOptions,
  type QueryClient,
  queryOptions,
} from "@tanstack/react-query";
import { callApi, refQueryKey, refsQuery, sessionQuery } from "../../lib/api";
import { myProposalRows } from "./my-proposals";
import { type ListFilters, type ListViewer, listQuery } from "./proposal-list-search";

/**
 * Prefix of every query about change proposals (lists, a proposal's detail, review and comments,
 * the activity behind the "Prüfung" badge). Proposals are not per ref: invalidate it after a
 * proposal changes.
 */
export const PROPOSALS_QUERY_KEY = ["proposals"] as const;

/** Which proposals of a Word import are marked, and how far a run of them is; not under the key above, whose answers are asked for again. */
export const IMPORT_MARKS = ["import-marks"] as const;

/** First wait for an answer the server works out in the background, then a little longer each time. */
const CHECK_AGAIN_MS = 1500;
const CHECK_AGAIN_MAX_MS = 10_000;

/**
 * The `refetchInterval` of a query whose proposals the server still checks for who approves them (`approval.by` `checking`,
 * ADR-0051): soon, then less often, and no more once every answer is there.
 */
export function whileChecking(
  proposals: readonly { readonly approval?: ProposalApproval | undefined }[] | undefined,
  answers: number,
): number | false {
  return askAgain(
    proposals?.some(({ approval }) => approval?.by === "checking"),
    answers,
  );
}

/** The same for the list in "Prüfung", which shows who approves nowhere: until every row's "Konflikt" is known. */
export function whileConflictPending(
  proposals: readonly Pick<ProposalListItem, "conflictPending">[] | undefined,
  answers: number,
): number | false {
  return askAgain(
    proposals?.some(({ conflictPending }) => conflictPending === true),
    answers,
  );
}

/** How often a query was answered, failures included: else a server in trouble would be asked at the first, shortest wait. */
export function answersOf(state: {
  readonly dataUpdateCount: number;
  readonly errorUpdateCount: number;
}): number {
  return state.dataUpdateCount + state.errorUpdateCount;
}

function askAgain(waiting: boolean | undefined, answers: number): number | false {
  if (waiting !== true) return false;
  return Math.min(CHECK_AGAIN_MS * 2 ** Math.max(0, answers - 1), CHECK_AGAIN_MAX_MS);
}

/**
 * The proposal list (`GET /api/v1/proposals`) for the filters and the viewer, page by page, most
 * recently updated first (`listQuery`); `listedProposals` joins the pages.
 */
export function proposalListQuery(filters: ListFilters, viewer: ListViewer) {
  const query = listQuery(filters, viewer);
  return infiniteQueryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "list", filters, viewer],
    queryFn: ({ pageParam, signal }) =>
      callApi(ROUTES.listProposals, {
        query: { ...query, ...(pageParam === null ? {} : { cursor: pageParam }) },
        signal,
      }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    staleTime: 30_000,
  });
}

/**
 * Every proposal of `GET /api/v1/proposals` for `query`, page after page (`PROPOSALS_PAGE_MAX`
 * each, following `nextCursor` to the last page), as one answer, newest number first, with
 * `nextCursor` `null` and the last answer's `totals`. For the short lists a page decides on, such
 * as a user's open proposals (`ownOpenProposalsQuery`): one page of the most would miss an
 * older one. A cursor the server repeats fails the request rather than loop.
 */
export async function listEveryProposal(
  query: Omit<ProposalsQuery, "cursor" | "limit">,
  signal?: AbortSignal,
): Promise<ProposalsResponse> {
  const proposals: ProposalListItem[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (;;) {
    const answer = await callApi(ROUTES.listProposals, {
      query: {
        ...query,
        limit: PROPOSALS_PAGE_MAX,
        ...(cursor === undefined ? {} : { cursor }),
      },
      signal,
    });
    proposals.push(...answer.proposals);
    if (answer.nextCursor === null) return { proposals, nextCursor: null, totals: answer.totals };
    if (seen.has(answer.nextCursor)) {
      throw new Error(`GET /api/v1/proposals repeated the cursor ${answer.nextCursor}`);
    }
    seen.add(answer.nextCursor);
    cursor = answer.nextCursor;
  }
}

/**
 * How many of the viewer's latest own proposals "Meine Vorschläge" on Mein Bereich shows; an
 * older one with an open Rückfrage is listed too (`myProposalRows`).
 */
export const MY_PROPOSALS_LIMIT = 5;

/**
 * The answer of `myProposalsQuery`: a join of two lists, so it has no `totals` of its own.
 */
export type MyProposals = Omit<ProposalsResponse, "totals">;

/**
 * The viewer's own proposals for "Meine Vorschläge", under `PROPOSALS_QUERY_KEY`: two lists of
 * `GET /api/v1/proposals` with `createdBy`, the latest `MY_PROPOSALS_LIMIT` of every status (one
 * request) and every open one with a Rückfrage (page after page, `listEveryProposal`),
 * joined by `myProposalRows` into one answer, newest number first.
 */
export function myProposalsQuery(userId: string) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, "mine", userId],
    queryFn: async ({ signal }): Promise<MyProposals> => {
      const [latest, changesRequested] = await Promise.all([
        callApi(ROUTES.listProposals, {
          query: { createdBy: userId, limit: MY_PROPOSALS_LIMIT },
          signal,
        }),
        listEveryProposal(
          { createdBy: userId, status: ["open"], reviewState: ["changes_requested"] },
          signal,
        ),
      ]);
      return {
        proposals: myProposalRows(latest.proposals, changesRequested.proposals),
        nextCursor: null,
      };
    },
    staleTime: 30_000,
    // Its chips say who decides, so they wait for the answer.
    refetchInterval: ({ state }) => whileChecking(state.data?.proposals, answersOf(state)),
  });
}

/**
 * One proposal with its description and timeline (`GET /api/v1/proposals/:number`). Reading it
 * marks it read on the server (ADR-0023's unread markers), so each answer also clears its unread
 * dot in the loaded lists and refreshes the activity (`markProposalRead`).
 */
export function proposalQuery(number: ProposalNumber) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, number, "detail"],
    queryFn: async ({ client, signal }) => {
      const detail = await callApi(ROUTES.proposal, { params: { number }, signal });
      markProposalRead(client, number);
      return detail;
    },
    staleTime: 30_000,
    refetchInterval: ({ state }) =>
      whileChecking(state.data === undefined ? undefined : [state.data], answersOf(state)),
  });
}

/**
 * How often the activity behind the "Prüfung" badge is fetched again while the app is open: no
 * faster than the proposal queries' `staleTime` (30 s), so the badge never asks more often than
 * the lists would refetch.
 */
export const PROPOSAL_ACTIVITY_INTERVAL = 60_000;

/** Key of `proposalActivityQuery`, under `PROPOSALS_QUERY_KEY`: every proposal change refreshes it. */
export const PROPOSAL_ACTIVITY_QUERY_KEY = [...PROPOSALS_QUERY_KEY, "activity"] as const;

/**
 * The viewer's proposal activity (`GET /api/v1/proposals/activity`, in-app only, ADR-0023): how
 * many proposals wait for their review and how many of their own have news. Polled every
 * `PROPOSAL_ACTIVITY_INTERVAL` (TanStack Query pauses while the tab is hidden); the server never
 * connects out. An answer that differs from the one before refreshes the loaded lists
 * (`refreshListsOnActivityChange`), so their unread dots show without a reload.
 */
export const proposalActivityQuery = queryOptions({
  queryKey: PROPOSAL_ACTIVITY_QUERY_KEY,
  queryFn: async ({ client, signal }) => {
    const previous = client.getQueryData<ProposalActivity>(PROPOSAL_ACTIVITY_QUERY_KEY);
    const activity = await callApi(ROUTES.proposalActivity, { signal });
    refreshListsOnActivityChange(client, previous, activity);
    return activity;
  },
  staleTime: 30_000,
  refetchInterval: PROPOSAL_ACTIVITY_INTERVAL,
});

/**
 * When `next` differs from the `previous` activity in `awaitingReview` or `mineWithNews`:
 * the proposal lists (`'list'`) and "Meine Vorschläge" (`'mine'`) are invalidated, so a loaded
 * one fetches again and shows the new unread dots; one not on screen fetches when it is shown. The
 * first answer (`previous` undefined) and an unchanged one invalidate nothing. A list already
 * fetching (a proposal change invalidated `PROPOSALS_QUERY_KEY`) keeps its request.
 */
export function refreshListsOnActivityChange(
  client: QueryClient,
  previous: ProposalActivity | undefined,
  next: ProposalActivity,
): void {
  if (
    previous === undefined ||
    (previous.awaitingReview === next.awaitingReview && previous.mineWithNews === next.mineWithNews)
  )
    return;
  for (const list of ["list", "mine"] as const) {
    void client.invalidateQueries(
      { queryKey: [...PROPOSALS_QUERY_KEY, list] },
      { cancelRefetch: false },
    );
  }
}

/**
 * The number on the "Prüfung" badge: the proposals waiting for the viewer's review plus their own
 * with news. The two never overlap (the review count leaves out the viewer's own).
 */
export function activityCount(activity: ProposalActivity): number {
  return activity.awaitingReview + activity.mineWithNews;
}

/**
 * After the server marked proposal `number` read for the viewer (its detail was fetched): its
 * unread dot clears in every loaded list and in "Meine Vorschläge" without a refetch, and the
 * activity behind the badge is fetched again. When a cleared dot was on one of the viewer's own
 * proposals, the cached activity's `mineWithNews` is lowered by one first, so the refetch matches
 * it and does not refresh the lists again (`refreshListsOnActivityChange`): their dots are
 * already right. Only an answer that held an unread entry of `number` is written, keeping its
 * age and its invalidation: a list a proposal write just invalidated still fetches when shown.
 */
export function markProposalRead(client: QueryClient, number: ProposalNumber): void {
  const viewer = client.getQueryData(sessionQuery.queryKey)?.user.id;
  let ownNews = false;
  const read = <T extends MyProposals>(response: T): T => {
    const next = readIn(response, number);
    if (next !== response && next.proposals.some((item) => isOwn(item, number, viewer))) {
      ownNews = true;
    }
    return next;
  };
  writeRead<InfiniteData<ProposalsResponse, string | null>>(client, "list", (data) => {
    const pages = data.pages.map(read);
    return pages.every((next, index) => next === data.pages[index]) ? data : { ...data, pages };
  });
  writeRead<MyProposals>(client, "mine", read);
  if (ownNews) {
    client.setQueryData<ProposalActivity>(PROPOSAL_ACTIVITY_QUERY_KEY, (activity) =>
      activity === undefined || activity.mineWithNews === 0
        ? activity
        : { ...activity, mineWithNews: activity.mineWithNews - 1 },
    );
  }
  void client.invalidateQueries({ queryKey: PROPOSAL_ACTIVITY_QUERY_KEY });
}

/**
 * Writes `update`'s answer into every cached query under `[...PROPOSALS_QUERY_KEY, kind]` whose
 * answer it changed (a new object), with the query's own `dataUpdatedAt`, and marks one that was
 * invalidated invalidated again (a write resets both): reading a proposal never makes a stale
 * list fresh.
 */
function writeRead<T>(client: QueryClient, kind: "list" | "mine", update: (data: T) => T): void {
  for (const query of client
    .getQueryCache()
    .findAll({ queryKey: [...PROPOSALS_QUERY_KEY, kind] })) {
    const data = query.state.data as T | undefined;
    if (data === undefined) continue;
    const next = update(data);
    if (next === data) continue;
    const { dataUpdatedAt, isInvalidated } = query.state;
    client.setQueryData<T>(query.queryKey, next, { updatedAt: dataUpdatedAt });
    if (isInvalidated) {
      void client.invalidateQueries({
        queryKey: query.queryKey,
        exact: true,
        refetchType: "none",
      });
    }
  }
}

/** True when `item` is proposal `number` and the `viewer` created it. */
function isOwn(item: ProposalListItem, number: ProposalNumber, viewer: string | undefined) {
  return item.number === number && viewer !== undefined && item.createdBy.id === viewer;
}

/** The answer with proposal `number` read; the same object when it holds no unread entry of it. */
function readIn<T extends MyProposals>(response: T, number: ProposalNumber): T {
  const unread = (item: ProposalListItem) => item.number === number && item.unread;
  if (!response.proposals.some(unread)) return response;
  return {
    ...response,
    proposals: response.proposals.map((item) => (unread(item) ? { ...item, unread: false } : item)),
  };
}

/**
 * A proposal's one comment thread (`GET /api/v1/proposals/:number/comments`), oldest first, keyed
 * per proposal (`[...PROPOSALS_QUERY_KEY, number, "comments"]`), so invalidating
 * `[...PROPOSALS_QUERY_KEY, number]` refreshes it with the proposal's other queries.
 */
export function proposalCommentsQuery(number: ProposalNumber) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, number, "comments"],
    queryFn: ({ signal }) => callApi(ROUTES.proposalComments, { params: { number }, signal }),
    staleTime: 30_000,
  });
}

/**
 * What merging the proposal would change on its target now (`GET /api/v1/proposals/:number/review`):
 * files, the semantic diff, the diagnostics delta and the merge check.
 */
export function proposalReviewQuery(number: ProposalNumber) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, number, "review"],
    queryFn: ({ signal }) => callApi(ROUTES.proposalReview, { params: { number }, signal }),
    staleTime: 30_000,
  });
}

/**
 * What a counter-change of the merged proposal would change on its target now (`GET
 * /api/v1/proposals/:number/counter-change`): the files or the conflicting paths, the
 * target head the create sends back and an open counter-change. Never fresh from the cache: the
 * dialog asks each time it opens.
 */
export function counterChangePreviewQuery(number: ProposalNumber) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, number, "counter-change"],
    queryFn: ({ signal }) => callApi(ROUTES.previewCounterChange, { params: { number }, signal }),
    staleTime: 0,
    gcTime: 0,
  });
}

/**
 * What a refresh of the open proposal onto its target's current head conflicts on (`GET
 * /api/v1/proposals/:number/conflicts`): per path the texts of both sides and git's merge with
 * markers, plus the two heads the refresh names. Keyed per proposal like its review, and never
 * fresh from the cache: the conflict dialog asks each time it opens.
 */
export function proposalConflictsQuery(number: ProposalNumber) {
  return queryOptions({
    queryKey: [...PROPOSALS_QUERY_KEY, number, "conflicts"],
    queryFn: ({ signal }) => callApi(ROUTES.proposalConflicts, { params: { number }, signal }),
    staleTime: 0,
    gcTime: 0,
  });
}

/**
 * The gate's verdict on a refresh before it is sent (`previewRefresh`), keyed by what
 * the refresh would send: the same heads and resolutions give the same answer, so a choice taken
 * back reads it from the cache. Not under `PROPOSALS_QUERY_KEY`: a refresh invalidates those,
 * and the open dialog must not ask again for heads that just moved. `body` `undefined` (the
 * dialog cannot send yet) asks nothing.
 */
export function refreshPreviewQuery(
  number: ProposalNumber,
  body: RefreshProposalRequest | undefined,
) {
  return queryOptions({
    queryKey: ["refresh-preview", number, body ?? null],
    queryFn: ({ signal }) =>
      callApi(ROUTES.previewRefresh, {
        params: { number },
        body: body as RefreshProposalRequest,
        signal,
      }),
    enabled: body !== undefined,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * What closing a proposal (merge, decline, withdraw) makes stale: every proposal query (lists,
 * "Meine Vorschläge", its detail, review and comments), the ref list (the branch is gone, a merge
 * moved the target) and what is compiled at the branch; after a merge also everything compiled at
 * the target (the views, the diagnostics, the editor's workspace).
 */
export async function invalidateClosedProposal(
  queryClient: QueryClient,
  proposal: Pick<ProposalSummary, "ref" | "target">,
  merged: boolean,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: refQueryKey(proposal.ref) }),
    ...(merged ? [queryClient.invalidateQueries({ queryKey: refQueryKey(proposal.target) })] : []),
  ]);
}

/**
 * What an edit of a proposal's title or description makes stale: every proposal query (its
 * detail, the lists, "Meine Vorschläge") and the ref list, which labels `proposal/<n>` with the
 * title. No head moved, so nothing compiled is stale (the review answers 304).
 */
export async function invalidateEditedProposal(queryClient: QueryClient): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
  ]);
}

/**
 * What a refresh makes stale: every proposal query (its detail and review, the lists: no longer
 * "veraltet"), the ref list and what is compiled at the branch, which has a new head. The target
 * did not move. Not its conflicts: only the open conflict dialog reads them, the refresh closes
 * it, and asked again for the new head they would remount the dialog, whose preview the server
 * refuses as up to date (the dialog asks each time it opens anyway, `proposalConflictsQuery`).
 */
export async function invalidateRefreshedProposal(
  queryClient: QueryClient,
  proposal: Pick<ProposalSummary, "number" | "ref">,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({
      queryKey: PROPOSALS_QUERY_KEY,
      predicate: (query) =>
        !(query.queryKey[1] === proposal.number && query.queryKey[2] === "conflicts"),
    }),
    queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: refQueryKey(proposal.ref) }),
  ]);
}

/**
 * Reloads a proposal after a refused action (a 409: a head moved, the merge now conflicts,
 * someone else closed it): its detail, review and comments, the lists (its status may have
 * changed), the ref list and what is compiled at the branch and at the target (either head may
 * have moved).
 */
export async function reloadProposal(
  queryClient: QueryClient,
  proposal: Pick<ProposalSummary, "ref" | "target">,
): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
    queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
    queryClient.invalidateQueries({ queryKey: refQueryKey(proposal.ref) }),
    queryClient.invalidateQueries({ queryKey: refQueryKey(proposal.target) }),
  ]);
}
