# Interview proposal review

`interview-review.ts` exports strict `InterviewProposalReview`. `proposalInterview` is session-only
and explicitly authenticated at `GET /api/v1/proposals/:number/interview`. This is a projection of
retained, hash-bound initial evidence plus separately authorized private conversation; it grants no
workspace role, file write, review action or provider access. Existing ordinary proposal descriptors
and the scoped post-submit conversation remain unchanged.

The projection includes the verified/unavailable `InterviewProposalEvidenceRecord`, initial commit,
reference/step name context, and explicitly labelled initial committed `.c4v` snapshots for marked
free-text paths (64,000 characters each, with truncation/unavailable states). A snapshot includes
other changes to that file; it is not a reconstruction of pruned operation input. Transcript is
`available`, `restricted`, `pruned` or `retention_ended`. Available messages explicitly select only
ID, user/assistant role, text, creation time, completeness and truncation; at most 100 messages of
10,000 characters, with an omitted count. No provider history, thinking, XML, lease or login field
is accepted. Missing historical evidence never manufactures process facts.

`InterviewProposalReview.process` (optional, nullable; ADR-0017 update 2026-12-12) names a process
interview's process; its name is in `names`. The web marks operations on other processes.
