// The proposal activity (web-proposal-activity; ADR-0023: in-app only, the client polls): the
// count badge on "Prüfung" in the wide sidebar (on the Editor's rail: editor.test.tsx), its polling
// interval, the unread markers clearing once a proposal's detail was read, and the loaded lists
// fetching again when the polled activity changes.
import type { ProposalActivity, ProposalsResponse, Session } from "@c4visual/api-contract";
import { type InfiniteData, QueryClient } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  activityCount,
  markProposalRead,
  PROPOSAL_ACTIVITY_INTERVAL,
  PROPOSAL_ACTIVITY_QUERY_KEY,
  PROPOSALS_QUERY_KEY,
  proposalActivityQuery,
  proposalListQuery,
  proposalQuery,
  refreshListsOnActivityChange,
} from "../src/features/proposals/queries";
import { sessionQuery } from "../src/lib/api";
import { type ApiRequest, apiErrorResponse, json, renderApp, session } from "./helpers";
import { page, proposal, proposalRoutes } from "./proposal-fixtures";
import { proposalDetail, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";
import { queriesSettled } from "./settle";

const EXPERT = session({ user: { id: "u-dirk", displayName: "Dirk Mertens" }, role: "expert" });
const KEYUSER = session({
  user: { id: "u-sabine", displayName: "Sabine Krüger" },
  role: "keyuser",
  departments: ["org:vertrieb"],
});

/** `GET /api/v1/proposals/activity`: `answer()` per request (a number fails it), counted. */
function activityRoutes(answer: () => ProposalActivity | number) {
  let requests = 0;
  const routes = (request: ApiRequest): Response | undefined => {
    const url = new URL(request.url, "http://localhost");
    if (request.method !== "GET" || url.pathname !== "/api/v1/proposals/activity") return undefined;
    requests++;
    const result = answer();
    return typeof result === "number"
      ? apiErrorResponse(result, "internal_error")
      : json(200, result);
  };
  return { routes, requests: () => requests };
}

async function open(options: {
  readonly session: Session;
  readonly activity: () => ProposalActivity | number;
  readonly url?: string;
  readonly locale?: "de" | "en";
  /** The proposal list's answer; proposal 13, unread, by someone else when left out. */
  readonly list?: () => ProposalsResponse;
}) {
  const activity = activityRoutes(options.activity);
  const list = proposalRoutes(options.list ?? (() => page([proposal(13, { unread: true })])));
  const detail = proposalReviewRoutes({ detail: proposalDetail({ number: 13 }) });
  const review = reviewRoutes();
  const app = await renderApp({
    url: options.url ?? "/r/main/diagnostics",
    session: options.session,
    locale: options.locale,
    routes: (request: ApiRequest) =>
      activity.routes(request) ?? list.routes(request) ?? detail.routes(request) ?? review(request),
  });
  return { ...app, activity, detail, list };
}

function navLinks(): HTMLElement[] {
  const nav = screen.getByRole("navigation", { name: /^(?:Hauptnavigation|Main navigation)$/ });
  return within(nav).getAllByRole("link");
}

function reviewLink(): HTMLElement {
  const link = navLinks().find((candidate) => candidate.getAttribute("href") === "/r/main/review");
  if (link === undefined) throw new Error("no 'Prüfung' entry");
  return link;
}

function badge(): HTMLElement | null {
  return reviewLink().querySelector<HTMLElement>("[data-activity-badge]");
}

describe("the badge on 'Prüfung'", () => {
  test("Expert: the proposals waiting for review, in the accent tint with the sidebar ring", async () => {
    const { activity } = await open({
      session: EXPERT,
      activity: () => ({ awaitingReview: 2, mineWithNews: 0 }),
    });

    await waitFor(() => expect(badge()).not.toBeNull());
    const shown = badge() as HTMLElement;
    expect(shown.textContent).toBe("2");
    expect(shown.getAttribute("aria-hidden")).toBe("true");
    for (const token of [
      "bg-accent-tint",
      "text-accent",
      "text-xs",
      "font-semibold",
      "h-[18px]",
      "ring-2",
      "ring-sidebar",
      "ml-auto",
    ]) {
      expect(shown.className).toContain(token);
    }
    expect(screen.getByRole("link", { name: "Prüfung, 2 neu" })).toBe(reviewLink());
    // The other entries carry no badge.
    expect(navLinks().filter((link) => link.querySelector("[data-activity-badge]"))).toHaveLength(
      1,
    );
    expect(activity.requests()).toBe(1);
  });

  test("Key-User: their own proposals with news, beside the reviews (never counted twice)", async () => {
    await open({ session: KEYUSER, activity: () => ({ awaitingReview: 0, mineWithNews: 1 }) });

    await waitFor(() => expect(badge()?.textContent).toBe("1"));
    expect(screen.getByRole("link", { name: "Prüfung, 1 neu" })).toBeTruthy();
    expect(activityCount({ awaitingReview: 3, mineWithNews: 2 })).toBe(5);
  });

  test("nothing waits: no badge, the plain name", async () => {
    const { activity } = await open({
      session: EXPERT,
      activity: () => ({ awaitingReview: 0, mineWithNews: 0 }),
    });

    await waitFor(() => expect(activity.requests()).toBe(1));
    expect(badge()).toBeNull();
    expect(reviewLink().getAttribute("aria-label")).toBeNull();
    expect(reviewLink().textContent).toBe("Prüfung");
  });

  test("a failed request shows no badge", async () => {
    const { activity } = await open({ session: EXPERT, activity: () => 500 });

    await waitFor(() => expect(activity.requests()).toBe(1));
    expect(badge()).toBeNull();
    expect(reviewLink().textContent).toBe("Prüfung");
  });

  test("English", async () => {
    await open({
      session: EXPERT,
      locale: "en",
      activity: () => ({ awaitingReview: 1, mineWithNews: 1 }),
    });

    await waitFor(() => expect(badge()?.textContent).toBe("2"));
    expect(screen.getByRole("link", { name: "Review, 2 new" })).toBeTruthy();
  });

  test("polls no faster than the proposal queries go stale", () => {
    const listStaleTime = proposalListQuery(
      { status: "open", scope: "all" },
      { userId: "u-dirk", departments: [] },
    ).staleTime;
    expect(proposalActivityQuery.refetchInterval).toBe(PROPOSAL_ACTIVITY_INTERVAL);
    expect(PROPOSAL_ACTIVITY_INTERVAL).toBeGreaterThanOrEqual(listStaleTime as number);
    expect(proposalActivityQuery.staleTime).toBe(listStaleTime);
    // Under the proposals prefix: every proposal change (`PROPOSALS_QUERY_KEY`) refreshes it.
    expect(PROPOSAL_ACTIVITY_QUERY_KEY.slice(0, 1)).toEqual([...PROPOSALS_QUERY_KEY]);
  });

  test("reading an own proposal with news (its detail) asks again: the badge goes away", async () => {
    // The server marks a proposal read when its detail is fetched (the review page's query; the
    // list test opens it by click).
    let read = false;
    const { queryClient, activity, detail } = await open({
      session: KEYUSER,
      activity: () => ({ awaitingReview: 0, mineWithNews: read ? 0 : 1 }),
    });
    await waitFor(() => expect(badge()?.textContent).toBe("1"));

    read = true;
    await queryClient.fetchQuery(proposalQuery(13));
    expect(detail.requests).toEqual(["/api/v1/proposals/13"]);

    await waitFor(() => expect(badge()).toBeNull());
    expect(activity.requests()).toBe(2);
  });

  test("reading an own unread proposal from a loaded list refetches no list", async () => {
    // The dot clears in the list and the cached count drops with it, so the activity's refetch
    // answers the same and leaves the lists alone.
    let read = false;
    const { queryClient, activity, list } = await open({
      session: EXPERT,
      url: "/r/main/review",
      activity: () => ({ awaitingReview: 0, mineWithNews: read ? 0 : 1 }),
      list: () => page([proposal(13, { unread: true, createdBy: EXPERT.user })]),
    });
    await waitFor(() => expect(badge()?.textContent).toBe("1"));
    await waitFor(() => expect(list.queries.length).toBeGreaterThan(0));
    await queriesSettled(queryClient);
    const fetched = list.queries.length;

    read = true;
    await queryClient.fetchQuery(proposalQuery(13));
    await waitFor(() => expect(activity.requests()).toBe(2));
    await queriesSettled(queryClient);
    expect(badge()).toBeNull();
    expect(list.queries).toHaveLength(fetched);
  });
});

describe("markProposalRead", () => {
  test("clears the proposal's unread marker in every loaded list and in 'Meine Vorschläge'", async () => {
    const client = new QueryClient();
    const listKey = [...PROPOSALS_QUERY_KEY, "list", { status: "open" }, { userId: "u" }];
    const mineKey = [...PROPOSALS_QUERY_KEY, "mine", "u"];
    const other: ProposalsResponse = page([proposal(9, { unread: true })]);
    client.setQueryData<InfiniteData<ProposalsResponse, string | null>>(listKey, {
      pages: [page([proposal(13, { unread: true }), proposal(12, { unread: true })], "12")],
      pageParams: [null],
    });
    client.setQueryData<ProposalsResponse>(mineKey, page([proposal(13, { unread: true })]));
    client.setQueryData<ProposalsResponse>([...PROPOSALS_QUERY_KEY, "mine", "v"], other);
    client.setQueryData<ProposalActivity>(PROPOSAL_ACTIVITY_QUERY_KEY, {
      awaitingReview: 0,
      mineWithNews: 1,
    });

    markProposalRead(client, 13);

    const list = client.getQueryData<InfiniteData<ProposalsResponse, string | null>>(listKey);
    expect(list?.pages[0]?.proposals.map((item) => [item.number, item.unread])).toEqual([
      [13, false],
      [12, true],
    ]);
    // The rest of the page stays: its cursor and its totals.
    expect([list?.pages[0]?.nextCursor, list?.pages[0]?.totals.open]).toEqual(["12", 2]);
    expect(client.getQueryData<ProposalsResponse>(mineKey)?.proposals[0]?.unread).toBe(false);
    // An answer without the proposal stays the same object.
    expect(client.getQueryData([...PROPOSALS_QUERY_KEY, "mine", "v"])).toBe(other);
    expect(client.getQueryState(PROPOSAL_ACTIVITY_QUERY_KEY)?.isInvalidated).toBe(true);
    // Someone else's proposal (no session here): the cached count stays for the server to answer.
    expect(client.getQueryData(PROPOSAL_ACTIVITY_QUERY_KEY)).toEqual({
      awaitingReview: 0,
      mineWithNews: 1,
    });
    client.clear();
  });

  test("keeps a list's age and invalidation: a list a proposal write made stale stays stale", async () => {
    const client = new QueryClient();
    const listKey = [...PROPOSALS_QUERY_KEY, "list", { status: "open" }, { userId: "u" }];
    const otherKey = [...PROPOSALS_QUERY_KEY, "list", { status: "merged" }, { userId: "u" }];
    const mineKey = [...PROPOSALS_QUERY_KEY, "mine", "u"];
    client.setQueryData<InfiniteData<ProposalsResponse, string | null>>(
      listKey,
      { pages: [page([proposal(13, { unread: true })])], pageParams: [null] },
      { updatedAt: 1000 },
    );
    client.setQueryData<InfiniteData<ProposalsResponse, string | null>>(
      otherKey,
      { pages: [page([proposal(9, { unread: true })])], pageParams: [null] },
      { updatedAt: 2000 },
    );
    client.setQueryData<ProposalsResponse>(mineKey, page([proposal(13, { unread: true })]), {
      updatedAt: 3000,
    });
    // A proposal write invalidated every proposal query (none on screen here).
    await client.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });

    markProposalRead(client, 13);

    const list = client.getQueryData<InfiniteData<ProposalsResponse, string | null>>(listKey);
    expect(list?.pages[0]?.proposals[0]?.unread).toBe(false);
    expect(client.getQueryData<ProposalsResponse>(mineKey)?.proposals[0]?.unread).toBe(false);
    for (const [key, updatedAt] of [
      [listKey, 1000],
      [otherKey, 2000],
      [mineKey, 3000],
    ] as const) {
      const state = client.getQueryState(key);
      expect([state?.isInvalidated, state?.dataUpdatedAt]).toEqual([true, updatedAt]);
    }
    client.clear();
  });

  test("lowers the cached mineWithNews once when it cleared a dot of the viewer's own proposal", () => {
    const client = new QueryClient();
    const own = { id: "u-kai", displayName: "Kai Berger" };
    client.setQueryData(sessionQuery.queryKey, session({ user: own, role: "keyuser" }));
    const listKey = [...PROPOSALS_QUERY_KEY, "list", { status: "open" }, { userId: own.id }];
    const mineKey = [...PROPOSALS_QUERY_KEY, "mine", own.id];
    client.setQueryData<InfiniteData<ProposalsResponse, string | null>>(listKey, {
      pages: [page([proposal(13, { unread: true, createdBy: own })])],
      pageParams: [null],
    });
    client.setQueryData<ProposalsResponse>(
      mineKey,
      page([proposal(13, { unread: true, createdBy: own })]),
    );
    client.setQueryData<ProposalActivity>(PROPOSAL_ACTIVITY_QUERY_KEY, {
      awaitingReview: 2,
      mineWithNews: 3,
    });

    markProposalRead(client, 13);
    // In two loaded answers, one proposal: one less.
    expect(client.getQueryData(PROPOSAL_ACTIVITY_QUERY_KEY)).toEqual({
      awaitingReview: 2,
      mineWithNews: 2,
    });
    expect(client.getQueryState(PROPOSAL_ACTIVITY_QUERY_KEY)?.isInvalidated).toBe(true);

    // Read again: nothing left to clear, the count stays.
    markProposalRead(client, 13);
    expect(client.getQueryData<ProposalActivity>(PROPOSAL_ACTIVITY_QUERY_KEY)?.mineWithNews).toBe(
      2,
    );
    client.clear();
  });
});

describe("a changed activity refreshes the loaded proposal lists", () => {
  test("a changed count refetches the list on 'Prüfung', an unchanged one does not", async () => {
    let current: ProposalActivity = { awaitingReview: 1, mineWithNews: 0 };
    const { queryClient, activity, list } = await open({
      session: EXPERT,
      url: "/r/main/review",
      activity: () => current,
    });
    await waitFor(() => expect(badge()?.textContent).toBe("1"));
    await waitFor(() => expect(list.queries.length).toBeGreaterThan(0));
    await queriesSettled(queryClient);
    const fetched = list.queries.length;

    // The next poll answers the same: the list keeps its answer.
    await queryClient.refetchQueries({ queryKey: PROPOSAL_ACTIVITY_QUERY_KEY });
    await queriesSettled(queryClient);
    expect(activity.requests()).toBe(2);
    expect(list.queries).toHaveLength(fetched);

    // A new proposal waits for review: the list on screen asks again, once.
    current = { awaitingReview: 2, mineWithNews: 0 };
    await queryClient.refetchQueries({ queryKey: PROPOSAL_ACTIVITY_QUERY_KEY });
    await waitFor(() => expect(badge()?.textContent).toBe("2"));
    await waitFor(() => expect(list.queries).toHaveLength(fetched + 1));
    await queriesSettled(queryClient);
    expect(list.queries).toHaveLength(fetched + 1);
  });

  test("invalidates the lists and 'Meine Vorschläge' on either count, nothing else", () => {
    const client = new QueryClient();
    const listKey = [...PROPOSALS_QUERY_KEY, "list", { status: "open" }, { userId: "u" }];
    const mineKey = [...PROPOSALS_QUERY_KEY, "mine", "u", "open"];
    const detailKey = [...PROPOSALS_QUERY_KEY, 13, "detail"];
    const invalidated = () =>
      [listKey, mineKey, detailKey].map((key) => client.getQueryState(key)?.isInvalidated);
    const reset = () => {
      for (const key of [listKey, mineKey, detailKey]) client.setQueryData(key, { proposals: [] });
    };
    reset();

    // The first answer and an unchanged one: nothing.
    refreshListsOnActivityChange(client, undefined, { awaitingReview: 1, mineWithNews: 1 });
    refreshListsOnActivityChange(
      client,
      { awaitingReview: 1, mineWithNews: 1 },
      { awaitingReview: 1, mineWithNews: 1 },
    );
    expect(invalidated()).toEqual([false, false, false]);

    // Own news: the lists, not the proposal's detail.
    refreshListsOnActivityChange(
      client,
      { awaitingReview: 1, mineWithNews: 1 },
      { awaitingReview: 1, mineWithNews: 2 },
    );
    expect(invalidated()).toEqual([true, true, false]);

    // Fewer waiting (another reviewer took one): the same.
    reset();
    refreshListsOnActivityChange(
      client,
      { awaitingReview: 2, mineWithNews: 0 },
      { awaitingReview: 1, mineWithNews: 0 },
    );
    expect(invalidated()).toEqual([true, true, false]);
    client.clear();
  });
});
