# Prüfung: the badge and the unread markers

In-app only (ADR-0023): the client polls, the server never connects out.

- **Data:** `proposalActivityQuery` (`GET /api/v1/proposals/activity`, key
  `PROPOSAL_ACTIVITY_QUERY_KEY` = `["proposals", "activity"]`, so invalidating
  `PROPOSALS_QUERY_KEY` refreshes it), `staleTime` 30 s like the other proposal queries and
  `refetchInterval` `PROPOSAL_ACTIVITY_INTERVAL` (60 s): never faster than the query defaults;
  TanStack Query pauses it while the tab is hidden. The sidebar asks only with a session.
- **Badge** (`activity-badge.tsx`, Review/KeyUser designs): on the "Prüfung" sidebar entry
  (`REVIEW_ENTRY_ID`), `activityCount` = `awaitingReview + mineWithNews` (they never overlap:
  the review count leaves out the viewer's own and what a department approves, #573); `accent-tint` / `accent`, 12px 600, 18px high,
  radius 9, a 2px `sidebar` ring; at the end of the wide entry, at the icon's top right on the
  64px rail. No badge for 0, while loading or after an error. The number is `aria-hidden`; the
  entry's name carries it ("Prüfung, 2 neu", `proposals.activity.navLabel`; on the rail the
  tooltip stays "Prüfung"). Not in the palette.
- **Unread dots:** `ProposalListItem.unread` (someone else added to the timeline since the
  viewer last opened the detail) as an `accent` `●` titled "ungelesen" (`proposals.list.unread`,
  also as screen-reader text) in the list's first column. "Meine Vorschläge" shows none (the
  KeyUser design has no dot there); its badge is the author's marker.
- **Clear on open:** fetching a detail (`proposalQuery`) marks it read on the server, so its
  `queryFn` calls `markProposalRead`: the proposal's `unread` turns false in every loaded list
  and "Meine Vorschläge" (no refetch) and the activity is fetched again. Only an answer that held
  the unread entry is written, with its own `dataUpdatedAt`, and one that was invalidated is
  marked invalidated again (`refetchType: "none"`): every proposal write invalidates the lists and
  refetches the detail, and a plain write would make the stale lists fresh. When a cleared dot was
  on one of the viewer's own proposals (`createdBy` is the session's user), the cached
  `mineWithNews` is lowered by one first, so that refetch matches it and refreshes no list.
- **Refresh on change**: the activity's `queryFn` compares the answer with the one before;
  when `awaitingReview` or `mineWithNews` differs (`refreshListsOnActivityChange`), it
  invalidates the `'list'` and `'mine'` queries under `PROPOSALS_QUERY_KEY` (`cancelRefetch:
  false`, so a list already fetching keeps its request): a loaded list shows new dots without a
  reload. The first answer and an unchanged one refetch nothing.
