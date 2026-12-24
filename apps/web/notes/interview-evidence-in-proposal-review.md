# Interview evidence in proposal review

`features/proposals/interview-review-panel.tsx` reuses `ReviewPanel` (`review-panel.tsx`) in the ordinary interview-origin
review and the roleless one-proposal conversation. Viewer-bound polling masks older transcript on
a failed refresh, removes denied private cache and transfers focus when revoked content disappears.
The scoped page uses display names and never requests the company model or ordinary proposal API;
Rückfrage remains text-only reply, without restoring file edits.

`features/interviews/interview-evidence-text.tsx` shares `interviewOperationText`,
`interviewPointText`, `interviewEvidenceLabels`, `InterviewOpenPoints` and
`InterviewProcessSummaries`. They consume plain `PreviewNames` and explicit audience. Participants
get names and neutral unavailable-name/lane fallbacks (a lane is named by the original label in
the same process's `processSummaries[].laneNames` of the frozen consent or the stored evidence,
`interviewLaneName`; never another process's or a later drawing's), plain diagram link
sentences and clarification copy; Experts retain technical reasons/split/join/step IDs. The typed
same-data XOR, parallel and loop writer approximations each have their own DE/EN notice,
and the canonical approximate flag is explicit in DE/EN, with no
new finding or exact-lineage claim. Authored unsupported statements remain literal. Existing
added-element, relationship, stored-summary and read-only process-diff renderers continue to show
the actual review. The new panel labels its free-text file snapshot as original committed file
content, not reconstructed raw input. Transcript retention/unavailable/omission/truncation states
are explicit and architecture evidence may outlive it.

The description an interview proposal is created with ("Interview <id>\nDepartment: <key>",
`interview-submit.ts`) is shown in words (`description-text.tsx`): the department's name, the
proposal's date and, once the interview panel has loaded it (a cache read, no request of its own),
the focus areas; Experts also read the interview's id. The focus line follows the panel: while the
query is in error (a refetch refused with 403 or failed) it is not shown, because the query's
state keeps the older data beside the error and the panel's `removeQueries` notifies no observer,
so a disabled observer would keep its last result until its next render. The change list under it names lanes from
the drawings of the proposal's head (`useOperationLaneNames`).

The panel and the description observe one query, and both take its options from
`interviewReviewQuery(number, viewer)` (`description-text.tsx`: the key, `retry: false`,
`gcTime: 0`), adding only `enabled` and the panel's `refetchInterval`. TanStack Query keeps a
query for the longest `gcTime` any of its observers set, and an observer that sets none counts as
five minutes: a further reader of this key spreads the same options, or the transcript stays in
the cache after the review is left and a review opened again shows it before the refetch's 403
(`interview-review.test.tsx`).

A process interview's review (ADR-0017, update 2026-12-12) names its process above the focus
(„Interview zum Prozess <Name>“, from `names`) and appends „(außerhalb des Interviewprozesses)“ to
each change line whose operation names another process or adds one (`outsideInterviewProcess`,
`features/interviews/process-scope.ts`; a department interview marks nothing). The open point of a
change to a drawn diagram reads „Im Prozesseditor nachzeichnen: <statement>“. Test:
`test/interview-review.test.tsx`.
