# Trusted interview drafts

`interview-drafts.ts` exports `INTERVIEW_DRAFT_MAX_OPERATIONS` (200), strict
`InterviewOperationsSchema`, `CorrectInterviewDraftRequest`, `SetInterviewProcessRequest`,
`InterviewDraftPreview` and `InterviewDraftResponse`. Ordinary edit batches remain 1–50;
`InterviewOperationSchema` and the 200 bound never widen those ordinary schemas.

Session-only, grant-aware interview descriptors are `interviewDraftPreview` (GET
`/api/v1/interviews/:id/draft`), `correctInterviewDraft` (POST there) and `setInterviewProcess`
(POST `/api/v1/interviews/:id/draft/process`). Corrections contain writer/revision/requestId plus
1–50 ordinary `EditOperationSchema` operations (`EDIT_LIMITS.operations`) or a strict structured
description. A participant's correction never carries `writeDepartmentText`: free text
comes only from the interview agent's draft tools, and the 200 bound covers only the whole stored
history and the confirmed submit replay (ADR-0022). No raw XML, extra files, trusted department,
provider blocks or ownership allowlist is accepted. A dedicated preview carries actual compiled
own-department elements/sequences, catalog key/kind/name summaries (plus those of another
department's roles that own steps or lanes perform), owned diagrams and scoped
finding codes/locations. It is explicitly versioned/stale; no full-company model is substituted.
The generic session read continues to exclude raw XML/operations and private ownership bindings.

`process-draft-summary.ts` exports strict model-owned `ProcessDraftOpenPointSchema` and
`ProcessDraftSummarySchema`, including unsupported statements and complete branch-writer
approximation evidence. The generic session DTO adds optional `processSummaries`. Lane counts
refer to the generated graph, not merely the remaining DSL performer mappings. Optional
`laneNames` (at most 32 strict `{ id, name }`, id 1–100 and name 1–200 characters) carries
the server binding's drawn lane labels, so stored evidence names each `setLanePerformer` lane;
summaries frozen before it omit the field and keep their result hash. No public input can supply
these output summaries, a plan hash or the private generated-operation binding.
