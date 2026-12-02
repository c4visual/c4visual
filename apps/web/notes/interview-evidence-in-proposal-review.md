# Interview evidence in proposal review

`features/proposals/interview-review-panel.tsx` reuses `ReviewPanel` in the ordinary interview-origin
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
the focus areas; Experts also read the interview's id. The change list under it names lanes from
the drawings of the proposal's head (`useOperationLaneNames`).
