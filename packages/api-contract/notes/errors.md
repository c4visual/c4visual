# Errors (`API_ERROR_CODES` in `src/errors.ts`)

Append only; `test/errors.test.ts` pins that every code has a status.

| Code | Status | When | `details` |
|---|---|---|---|
| `bad_request` | 400 | request does not match the route's schemas | `{ issues: ValidationIssue[], issueCount? }`: at most `REQUEST_ISSUES_MAX` (100) issues; `issueCount` the total when there were more |
| `request_failed` | 4xx | any other 4xx the server did not map (sent with that status) | |
| `unauthenticated` | 401 | no valid session or API token | |
| `invalid_credentials` | 401 | local login: unknown user or wrong password, also a disabled local account; `changePassword`: the current password is wrong | |
| `forbidden` | 403 | role, department scope or token scope does not allow the route | a missing token scope: `MissingScopeDetails { scope }` |
| `not_found` | 404 | no such route | |
| `ref_not_found` | 404 | the `:ref` does not exist | |
| `element_not_found` | 404 | the element key does not exist at that ref | |
| `upload_not_found` | 404 | upload id unknown, expired, committed or for another ref | |
| `ref_changed` | 409 | the target ref moved (compare-and-swap failed); `archiveScenario`: the scenario moved or vanished while it was archived; `createValueStreamDraftProposal`: `main` moved and the draft's plan or impact changed | `commitEdits`: `EditsChangedDetails { preview }`; uploads, `commitChanges`, `archiveScenario`: `{ expected, actual }`; `createValueStreamDraftProposal`: `ValueStreamDraftChangedDetails { draft }` |
| `payload_too_large` | 413 | body, upload or change set too large; an import of more than 500 operations | `PayloadTooLargeDetails` from a size check; `ImportOperationLimitDetails` from an import submit |
| `unsupported_media_type` | 415 | body is not JSON | |
| `invalid_upload` | 422 | unusable upload | `{ reason, path? }` (server's `InvalidUploadReason`) |
| `compile_errors` | 422 | the change introduces errors | `CompileErrorsDetails { introduced }` (from the write gate) |
| `internal_error` | 500 | unexpected failure | |
| `service_unavailable` | 503 | database or git down; health's 503 body | |
| `file_not_found` | 404 | the workspace file does not exist at that ref | |
| `invalid_changes` | 422 | unusable `FileChanges` | `InvalidChangesDetails { reason, path? }`, reason in `INVALID_CHANGES_REASONS` |
| `proposal_not_found` | 404 | the proposal number does not exist | |
| `proposal_not_open` | 409 | the proposal is merged, declined or withdrawn | |
| `proposal_changed` | 409 | the proposal head moved (CAS on `expectedHead` failed), or its branch is gone (after a crash, before the startup reconcile) | |
| `merge_conflict` | 409 | proposal and target conflict (merge; refresh without resolutions) | |
| `comment_not_found` | 404 | the comment id does not exist on that proposal | |
| `invalid_edit` | 422 | a planner refused an edit operation (the whole batch) | `InvalidEditDetails { index, reason, params }`, reason in `EDIT_FAILURE_REASONS` |
| `session_required` | 403 | an API token on a session-only route (`tokenScope: none`) | |
| `conflict` | 409 | the resource exists already (a duplicate role mapping or role assignment; `createScenario` onto an existing `scenario/<name>`, `createSnapshot` onto an existing `snapshot/<name>`; `archiveScenario` when its archive name was taken by a different raw object meanwhile (also an annotation at the same peeled head; only raw same-head commits are reused)) ; also a withdraw, decline or merge whose proposal's archive ref holds another commit than its head (nothing written, both commits kept); also `setInstructionWarnings` on a `c4visual.json` the app cannot read (nothing written); also a `once` route whose `REPEAT_HEADER` id belongs to another content, or whose caller's rights changed since (nothing done) | `setInstructionWarnings`: `SettingsUnreadableDetails { reason: "settings_unreadable" }`; `createScenario`, `createSnapshot`, `archiveScenario`: `{ ref }`; `withdrawProposal`, `declineProposal`, `mergeProposal`: `ProposalArchiveConflictDetails { reason: "archive-taken", ref, archived, head }` |
| `proposal_head_missing` | 404 | the proposal's head commit is not in the repository (a partial restore): review, conflicts, refresh, an anchored comment, an append, an upload staged onto or proposed to the proposal, a merge, `commitEdits` on its ref, a withdraw or decline, `previewEdits` on its ref | |
| `invalid_resolution` | 422 | a refresh's conflict resolutions are unusable | `InvalidResolutionDetails { reason, path }`, reason in `INVALID_RESOLUTION_REASONS` |
| `proposal_open` | 409 | `redactProposal` on an open proposal (only merged, declined or withdrawn ones are redacted); `archiveScenario` while open proposals target the scenario | `archiveScenario`: `ScenarioProposalsOpenDetails { ref, proposals }` |
| `unrelated_histories` | 422 | `createScenario` from a ref that shares no history with `main` (no merge base, or no `main`), the rule of a pushed scenario (ADR-0024) | |
| `invalid_import` | 422 | an imported spreadsheet is unusable as a whole (the import) | `InvalidImportDetails { reason, sheet?, maxRows? }`, reason in `INVALID_IMPORT_REASONS` |
| `oidc_disabled` | 404 | `oidcLogin` or `oidcCallback` while OIDC is not configured | |
| `ref_busy` | 409 | another write holds the ref past the request's wait: `archiveScenario` while a git push registering proposals for the scenario runs; nothing changed, retry | `archiveScenario`: `ScenarioBusyDetails { ref, retryAfterSeconds }` |
| `proposal_diverged` | 409 | `followScenarioProposal` ("Vorschlag nachziehen"): the proposal has commits the scenario head lacks and the scenario moved too; only a fast-forward follows, nothing moved | `ProposalDivergedDetails { proposal, head, scenarioHead }` |
| `password_change_required` | 403 | `login` with the one-time password of a local account (ADR-0038): no session starts; the sign-in page sets a new password with `loginWithNewPassword` | |
| `invalid_password` | 422 | a new password of a local account breaks a rule (`loginWithNewPassword`, `changePassword`) | `InvalidPasswordDetails { reason }`, reason in `PASSWORD_PROBLEMS` |
| `local_accounts_disabled` | 409 | a write to local accounts while `C4V_LOCAL_ACCOUNTS` is off (`listLocalAccounts` still answers, `enabled: false`) | |
| `rate_limited` | 429 | the public demo's request limits (ADR-0037): more new visitor sessions (`publicDemoSession`) or more requests of visitor sessions or more sign-in attempts of the local admin (`login`) from one address than a minute allows; the answer carries `Retry-After` | |
| `too_many_attempts` | 429 | Local password sign-ins and current-password checks, or password-hash queue overflow: too many failed attempts from the caller's address in the window, or more logins at once than the server checks and queues; no password was checked; the answer carries `Retry-After` | `TooManyAttemptsDetails { retryAfterSeconds }` |
| `ai_unavailable` | 409 | an AI use (`createValueStreamReport`, `createValueStreamIdeaDraft`) while AI is switched off or no key is configured; nothing was sent | `AiUnavailableDetails { availability }` |
| `ai_budget_exhausted` | 409 | `createValueStreamReport`, `createValueStreamIdeaDraft`: a token limit (per report, the reports' month, the install's month) would be exceeded; refused before generation | `AiBudgetExhaustedDetails { scope }` |
| `ai_report_failed` | 502 | `createValueStreamReport`, `createValueStreamIdeaDraft`: no usable report or draft answer (declined, cut off, not the agreed JSON, no point with a valid element, provider failure); nothing stored | `AiReportFailedDetails { reason }`, reason in `VALUE_STREAM_REPORT_FAILURES` |
