# Interview list display names

An interview title uses the department name from the verified planned compilation, within the
existing 120-character bound; its authorization/scope/description retain IDs. `loadListRowFacts`
may add `processName`, `laneName`, `performerName` string params to **response copies** of the exact
initial interview operation batch. Never persist these in `proposal_operations`: its summaries are
hash-bound consent/recovery evidence. No request schema, SQL column, semantic operation or receipt
hash changes. Expert detail JSON still reads the original canonical summaries.

`readInterviewProposalListEvidence` shares the complete association/schema/hash verifier with
`readInterviewProposalEvidence`; page evidence is fetched in two bounded queries, selecting only
required attempt/proposal fields (no raw intent), with no compile or read-marker write. Optional
list decoration omits invalid/unavailable evidence; single-detail reads still refuse it. Hints
come only from verified retained `findings.names` and exact process/lane summaries, bounded to 200
characters. For legacy evidence without findings, a hash-bound explicit addProcess id/name may
supply a process name only if its exact process key occurs in retained process summaries. Names
are initial architecture facts, not live amendment/transcript text; normal transcript/intent pruning
keeps the carrier. The client uses its main model for existing names and explicit neutral fallbacks
when a name is unavailable. Unit tests cover copying, bounds and cross-process lane isolation;
`test/interview-submit.test.ts` proves submit/replay, unchanged canonical batches, retention and
corrupt-evidence refusal/no list hints.


`interviewProposalTitle` normalizes whitespace only in metadata, clips by complete codepoints
within ProposalTitle's unchanged 120 UTF-16-unit budget, then parses the shared schema before the
submission claim. Legal DSL multiline names retain their original model/operation text. A real
multiline-DSL submit/replay case verifies completion and unchanged consent/batches; pure title
regressions cover a surrogate pair crossing/ending at the cutoff and repeated non-BMP codepoints.
