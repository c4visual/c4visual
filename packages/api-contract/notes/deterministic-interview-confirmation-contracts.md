# Deterministic interview confirmation contracts

`interview-submit.ts` exports strict `PrepareInterviewConfirmationRequest`, `ConfirmInterviewRequest`,
`ReopenInterviewRequest` and `SubmitInterviewRequest`. Inputs identify the server's writer/revision
and confirmation UUID/hash; confirmation additionally requires `accepted:true`. They contain no
operation/file payload, trusted department, batch override, provider history or login binding.
`InterviewConfirmation` carries deterministic summaries, actual marked free text, scoped real
preview and exact model-owned unsupported/approximation evidence for that frozen version.
`InterviewSubmission` distinguishes pending attempt, completed receipt, required reconfirmation and
refused replay. A pending attempt never implies a successful proposal. These are shared schemas;
The server registers the authenticated/session-only deterministic routes with durable recovery. Ordinary edit/MCP limits and schemas stay unchanged.


`acquireInterviewReviewWriter`, `prepareInterviewConfirmation`, `confirmInterview`,
`reopenInterview`, `submitInterview` and `interviewSubmission` are authenticated/session-only,
not client-selected workspace grants. The server checks canonical ownership and exact live login;
new writes additionally require real current propose authority. Human review remains usable when
AI is disabled/keyless or budgets are exhausted. No request can supply files/origin/department or
an execution claim. `InterviewSubmission` also distinguishes finite `unresolved` quarantine from
successful completion. Its reason contains no raw recovery input or private proposal content.

`InterviewProposalEvidence` retains the real operation summaries and model-owned process/open
points with confirmation/plan/result hashes. `InterviewProposalEvidenceRecord` additionally allows
an explicit unavailable historical marker with hashes and no invented process facts. These are
server-verified evidence outputs, never accepted provider/client approximation flags.
