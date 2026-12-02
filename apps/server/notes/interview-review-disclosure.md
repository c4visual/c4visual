# Interview review disclosure

`ai/interview-review.ts` and the session-only `proposalInterview` descriptor extend existing review
without broadening invitee rights. `InterviewReviewService` verifies retained initial evidence via
`readInterviewProposalEvidence`; initial-commit name context and explicitly marked free-text file
snapshots come from the actual immutable Git commit through `ModelService`. Only semantic summary
reference fields and typed process/data references enter name lookup, never arbitrary authored text.
No compiler runtime is imported onto the server main thread.

Lane labels are not read from Git or XML here: `InterviewDraftPlanner` puts each verified
binding's drawn lane labels into its `ProcessDraftSummary.laneNames`, so they travel inside the
hash-bound result into the retained evidence. A later Expert relabelling on the proposal branch
cannot change them. A replay without a change (confirmation, submit, recovery) of a summary stored
before the field keeps that older representation, so a frozen consent's result hash is unchanged
and its lanes stay unnamed.

Ordinary live roles may read architecture evidence. A roleless participant must own the canonical
completed attempt/proposal/session association, still submitted/open/unrevoked with no close intent.
The private transcript is narrower: current Expert/admin reviewers, or that still-scoped owner;
department membership alone is insufficient. A final single SQL disclosure read captures exact
live login, current direct/mapped roles, canonical ownership, close intent, pruning and current
retention after all evidence/Git/compiler awaits. Only synchronous bounded projection follows it.
Configured terminal/closed-proposal cleanup deadlines apply even before maintenance runs; actual
content pruning retains verified architecture evidence. Responses are `Cache-Control:no-store`.

Origin/trailer metadata alone authorizes no transcript. Pending/quarantined/aborted proposals remain
private. No provider history/thinking, generated XML, operation payload, writer or login secret is
selected into the response. This endpoint changes no comment/file/merge authorization.

A closed proposal whose canonical closure timestamp is missing after restore cannot establish a
live transcript-retention window: its transcript is restricted, without claiming expiry/deletion.
Roleless callers receive the same unavailable denial for missing, unowned and non-interview
numbers; only an authorized ordinary reader can learn the proposal type.
