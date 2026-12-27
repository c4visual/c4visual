# Routes (`ROUTES` in `src/routes.ts`)

| Name | Method + path | Role | Token | OK | Request | Response |
|---|---|---|---|---|---|---|
| `health` | `GET /api/v1/health` | public | none | 200 | | `HealthResponse`; 503 `service_unavailable` |
| `login` | `POST /api/v1/auth/login` | public | none | 200 | body `LoginRequest` | `Session`; 401 `invalid_credentials`, 429 `too_many_attempts` (`TooManyAttemptsDetails { retryAfterSeconds }`, with `Retry-After`: the local login's throttle, `LOGIN_MAX_FAILURES` 10 failed attempts per client address in `LOGIN_FAILURE_WINDOW_SECONDS` 600, or too many logins at once) |
| `logout` | `POST /api/v1/auth/logout` | public | none | 200 | | `LogoutResponse`: 204 `NoContent`, or for an OIDC session at an IdP with an end-session endpoint 200 `{ endSessionUrl }` |
| `session` | `GET /api/v1/session` | viewer | read | 200 | | `Session` |
| `identitySession` | `GET /api/v1/identity` | authenticated | none | 200 | | `Session` (role may be null; no workspace grant) |
| `refs` | `GET /api/v1/refs` | viewer | read | 200 | | `RefsResponse` |
| `model` | `GET /api/v1/refs/:ref/model` | viewer | read | 200 | `RefParams` | `ModelResponse` |
| `diagnostics` | `GET /api/v1/refs/:ref/diagnostics` | viewer | read | 200 | `RefParams`, `DiagnosticsQuery` | `DiagnosticsResponse` |
| `element` | `GET /api/v1/refs/:ref/elements/:key` | viewer | read | 200 | `ElementParams` | `ElementResponse` |
| `file` | `GET /api/v1/refs/:ref/files/:path` | viewer | read | 200 | `FileParams` | `FileResponse`; 404 `file_not_found` |
| `stageUpload` | `POST /api/v1/refs/:ref/uploads` | keyuser | read | 201 | `UploadTargetParams`, body `UploadRequest` | `UploadPreview`; 404 `proposal_not_found` (a proposal branch without an open proposal), `proposal_head_missing` (its branch and head commit are gone), 409 `proposal_not_open`, `proposal_changed` (the proposal closed or its branch went away while staging) |
| `commitUpload` | `POST /api/v1/refs/:ref/uploads/:uploadId/commit` | expert | commit | 200 | `UploadParams`, body `CommitUploadRequest` | `CommitUploadResponse` |
| `workspace` | `GET /api/v1/refs/:ref/workspace` | viewer | read | 200 | `RefParams` | `WorkspaceResponse` |
| `listProposals` | `GET /api/v1/proposals` | viewer* | read | 200 | `ProposalsQuery` | `ProposalsResponse` (items `ProposalListItem`: the summary plus the caller's `unread` and a row's facts) |
| `proposal` | `GET /api/v1/proposals/:number` | viewer* | read | 200 | `ProposalParams` | `ProposalDetail` |
| `proposalComments` | `GET /api/v1/proposals/:number/comments` | viewer* | read | 200 | `ProposalParams` | `ProposalCommentsResponse` |
| `createProposal` | `POST /api/v1/proposals` | keyuser | propose | 201 | body `CreateProposalBody` (`CreateProposalRequest` or `CreateOperationsProposalRequest`) | `ProposalSummary` |
| `commitToProposal` | `POST /api/v1/proposals/:number/commits` | keyuser | propose | 200 | `ProposalParams`, body `CommitToProposalBody` | `ProposalSummary`; 404 `proposal_head_missing` (the branch and the head commit are gone) |
| `withdrawProposal` | `POST /api/v1/proposals/:number/withdraw` | keyuser | propose | 200 | `ProposalParams` | `ProposalSummary`; 403 `forbidden` (`role`) for an interview proposal, for everyone; 409 `proposal_changed` (the branch is gone, after a crash until the startup reconcile, or moved meanwhile), 404 `proposal_head_missing` (the branch and the head commit are gone: no head to archive), 409 `conflict` (`ProposalArchiveConflictDetails`: its archive ref holds another commit; nothing written) |
| `declineProposal` | `POST /api/v1/proposals/:number/decline` | keyuser | commit | 200 | `ProposalParams`, body `DeclineProposalRequest` | `ProposalSummary`; 409 `proposal_changed`, `conflict`, 404 `proposal_head_missing` (as withdraw) |
| `createComment` | `POST /api/v1/proposals/:number/comments` | viewer* | propose | 201 | `ProposalParams`, body `CreateCommentRequest` | `ProposalComment` |
| `editComment` | `PATCH /api/v1/proposals/:number/comments/:commentId` | viewer* | propose | 200 | `CommentParams`, body `EditCommentRequest` | `ProposalComment` |
| `deleteComment` | `DELETE /api/v1/proposals/:number/comments/:commentId` | viewer* | propose | 204 | `CommentParams` | `NoContent` |
| `previewEdits` | `POST /api/v1/refs/:ref/edits/preview` | keyuser | read | 200 | `EditTargetParams`, body `PreviewEditsRequest` | `EditPreview`; 422 `invalid_edit`, `invalid_changes` (an unusable `extraChanges`); on a proposal ref the codes of `commitEdits`: 409 `proposal_not_open`, `proposal_changed` (also when the branch is gone), 404 `proposal_head_missing` |
| `commitEdits` | `POST /api/v1/refs/:ref/edits` | expert | commit | 200 | `EditTargetParams`, body `CommitEditsRequest` | `CommitEditsResponse`; 409 `ref_changed` (`EditsChangedDetails`), `proposal_not_open`, `proposal_changed` (proposal refs: also when the branch is gone), 404 `proposal_head_missing` (a proposal ref whose branch and head commit are gone), 422 `compile_errors`, `invalid_edit`, `invalid_changes` (an unusable `extraChanges` or planned change set; `no-changes` when the operations change nothing) |
| `commitChanges` | `POST /api/v1/refs/:ref/commits` | expert | commit | 201 | `CommitTargetParams`, body `CommitChangesRequest` | `CommitChangesResponse`; 404 `ref_not_found`, 409 `ref_changed` (`{ expected, actual }`), 422 `invalid_changes`, `compile_errors`, 413 |
| `listApiTokens` | `GET /api/v1/api-tokens` | viewer | none | 200 | | `ApiTokensResponse` |
| `createApiToken` | `POST /api/v1/api-tokens` | viewer | none | 201 | body `CreateApiTokenRequest` | `CreatedApiToken`; 400 `bad_request` (`{ issues, allowed }`) for a scope above the role |
| `revokeApiToken` | `DELETE /api/v1/api-tokens/:id` | viewer | none | 204 | `ApiTokenParams` | `NoContent`; 404 `not_found` |
| `listRoleMappings` | `GET /api/v1/admin/role-mappings` | admin | none | 200 | | `RoleMappingsResponse` |
| `createRoleMapping` | `POST /api/v1/admin/role-mappings` | admin | none | 201 | body `CreateRoleMappingRequest` | `RoleMapping`; 409 `conflict` |
| `deleteRoleMapping` | `DELETE /api/v1/admin/role-mappings/:id` | admin | none | 204 | `RoleMappingParams` | `NoContent`; 404 `not_found` |
| `listAllApiTokens` | `GET /api/v1/admin/api-tokens` | admin | none | 200 | | `AdminApiTokensResponse` |
| `revokeAnyApiToken` | `DELETE /api/v1/admin/api-tokens/:id` | admin | none | 204 | `ApiTokenParams` | `NoContent`; 404 `not_found` |
| `revokeUserApiTokens` | `DELETE /api/v1/admin/users/:id/api-tokens` | admin | none | 200 | `UserParams` | `RevokeUserApiTokensResponse`; 404 `not_found` |
| `endUserSessions` | `DELETE /api/v1/admin/users/:id/sessions` | admin | none | 200 | `UserParams` | `EndUserSessionsResponse` (`{ ended }`); 404 `not_found` |
| `userAccess` | `GET /api/v1/admin/users/:id/access` | admin | none | 200 | `UserParams` | `UserAccess`; 404 `not_found` |
| `listRoleAssignments` | `GET /api/v1/admin/role-assignments` | admin | none | 200 | | `RoleAssignmentsResponse` |
| `createRoleAssignment` | `POST /api/v1/admin/role-assignments` | admin | none | 201 | body `CreateRoleAssignmentRequest` | `RoleAssignment`; 409 `conflict`, 404 `not_found` (no such user) |
| `deleteRoleAssignment` | `DELETE /api/v1/admin/role-assignments/:id` | admin | none | 204 | `RoleAssignmentParams` | `NoContent`; 404 `not_found` |
| `listLocalAccounts` | `GET /api/v1/admin/local-accounts` | admin | none | 200 | | `LocalAccountsResponse` (ADR-0038) |
| `createLocalAccount` | `POST /api/v1/admin/local-accounts` | admin | none | 201 | body `CreateLocalAccountRequest` | `LocalAccountPassword`; 409 `conflict` (user name taken), `local_accounts_disabled` |
| `resetLocalAccountPassword` | `POST /api/v1/admin/local-accounts/:id/password` | admin | none | 200 | `LocalAccountParams` | `LocalAccountPassword`; 404 `not_found`, 409 `conflict` (the admin's own account), `local_accounts_disabled` |
| `disableLocalAccount`, `enableLocalAccount` | `POST /api/v1/admin/local-accounts/:id/disable`, `…/enable` | admin | none | 200 | `LocalAccountParams` | `LocalAccount`; 404 `not_found`, 409 `conflict` (disable: the admin's own), `local_accounts_disabled` |
| `deleteLocalAccount` | `DELETE /api/v1/admin/local-accounts/:id` | admin | none | 204 | `LocalAccountParams` | `NoContent`; 404 `not_found`, 409 `conflict` (signed in once, or the admin's own), `local_accounts_disabled` |
| `changePassword` | `POST /api/v1/account/password` | authenticated | none | 204 | body `ChangePasswordRequest` | `NoContent`; 404 `not_found` (no local account), 401 `invalid_credentials`, 422 `invalid_password`, 409 `local_accounts_disabled` |
| `loginWithNewPassword` | `POST /api/v1/auth/login/password` | public | none | 200 | body `LoginWithNewPasswordRequest` | `Session`; 401 `invalid_credentials`, 422 `invalid_password`, 429 `rate_limited` (public demo) |
| `proposalReview` | `GET /api/v1/proposals/:number/review` | viewer* | read | 200 | `ProposalParams` | `ProposalReview` (ETag); 404 `proposal_not_found`, `proposal_head_missing` |
| `proposalActivity` | `GET /api/v1/proposals/activity` | viewer* | read | 200 | | `ProposalActivity` (`awaitingReview`: 0 below expert; `mineWithNews`) |
| `listAuditEvents` | `GET /api/v1/admin/audit` | admin | none | 200 | `AuditQuery` | `AuditEventsResponse` |
| `listAuditUsers` | `GET /api/v1/admin/users` | admin | none | 200 | | `AuditUsersResponse` |
| `proposeUpload` | `POST /api/v1/refs/:ref/uploads/:uploadId/propose` | keyuser | propose | 201 | `ProposeUploadParams`, body `ProposeUploadRequest` | `ProposalSummary`; 400 title rules, 404 `upload_not_found`, `ref_not_found`, `proposal_not_found`, `proposal_head_missing` (the proposal's branch and head commit are gone), 409 `proposal_not_open`, `proposal_changed`, 422 `compile_errors`, `invalid_upload`, `invalid_changes` |
| `createAndMergeProposal` | `POST /api/v1/proposals/create-and-merge` | keyuser | none | 201 | body `CreateProposalBody` | `CreateAndMergeProposalResponse`; errors as `createProposal`, a refused merge is in the answer ([Proposals](proposals.md)) |
| `mergeProposal` | `POST /api/v1/proposals/:number/merge` | keyuser | commit | 200 | `ProposalParams`, body `MergeProposalRequest` | `MergeProposalResponse`; 409 `proposal_changed`, `ref_changed` (`{ expected, actual }`), `merge_conflict` (`MergeConflictDetails`), `proposal_not_open`, 404 `ref_not_found`, `proposal_head_missing` (the branch and the head commit are gone), 422 `compile_errors`, `invalid_changes` (`no-changes`), 409 `conflict` (`ProposalArchiveConflictDetails`, before the target moves) |
| `refreshProposal` | `POST /api/v1/proposals/:number/refresh` | keyuser | propose (with `resolutions`: commit) | 200 | `ProposalParams`, body `RefreshProposalRequest` | `RefreshProposalResponse`; 409 `proposal_changed`, `ref_changed` (`{ expected, actual }`), `merge_conflict` (`MergeConflictDetails`), `proposal_not_open`, 404 `ref_not_found`, 422 `invalid_resolution` (`InvalidResolutionDetails`), `compile_errors`, `invalid_changes` (`up-to-date`), 404 `proposal_head_missing` (branch and head commit gone) |
| `previewCounterChange` | `GET /api/v1/proposals/:number/counter-change` | expert | read | 200 | `ProposalParams` | `CounterChangePreview`; 404 `proposal_not_found`, `ref_not_found` (the target is gone), `proposal_head_missing` (the merge commit is gone), 409 `proposal_open` (`CounterChangeOpenDetails`: the proposal itself is open), 422 `invalid_changes` (`no-changes`: declined or withdrawn; `base-not-on-target`: the merge commit is not on the target's history); moves no ref |
| `createCounterChange` | `POST /api/v1/proposals/:number/counter-change` | expert | propose | 201 | `ProposalParams`, body `CreateCounterChangeRequest` | `ProposalSummary` (origin `review`, `counters`); the preview's refusals and 409 `ref_changed` (`{ expected, actual }`), `merge_conflict` (`MergeConflictDetails`), `proposal_open` (an open counter-change of it), 413 `payload_too_large`, 422 `invalid_changes` (`no-changes`: the target holds none of the merge), `compile_errors` (`introduced`) |
| `previewRefresh` | `POST /api/v1/proposals/:number/refresh/preview` | keyuser | read | 200 | `ProposalParams`, body `PreviewRefreshRequest` (= `RefreshProposalRequest`) | `RefreshPreview`; the refresh's refusals but `compile_errors` (the verdict is the answer), nothing written |
| `proposalConflicts` | `GET /api/v1/proposals/:number/conflicts` | viewer* | read | 200 | `ProposalParams` | `ProposalConflicts`; ETag over both heads; 404 `proposal_not_found`, `ref_not_found`, `proposal_head_missing` (the branch and the head commit are gone), 409 `proposal_not_open`, `proposal_changed` (the branch is gone) |
| `redactProposal` | `POST /api/v1/proposals/:number/redact` | admin | none | 200 | `ProposalParams`, body `RedactProposalRequest` | `ProposalSummary`; 404 `proposal_not_found`, 409 `proposal_open` |
| `editProposal` | `PATCH /api/v1/proposals/:number` | keyuser | propose | 200 | `ProposalParams`, body `EditProposalRequest` | `ProposalSummary`; 403 `forbidden` (`role`) for anyone but the author or a reviewer (an interview proposal: a reviewer only), 404 `proposal_not_found`, 409 `proposal_not_open` |
| `createScenario` | `POST /api/v1/scenarios` | expert | commit | 201 | body `CreateScenarioRequest` | `RefInfo` (the new `scenario/<name>`); 404 `ref_not_found`, 409 `conflict` (the scenario exists), 422 `unrelated_histories` |
| `archiveScenario` | `POST /api/v1/scenarios/:slug/archive` | expert | commit | 200 | `ScenarioParams` | `ArchivedScenario` (`archiveRef` `refs/archive/scenario/<slug>`, or `<slug>.<n>` for a slug archived again); 404 `ref_not_found`, 409 `proposal_open` (`ScenarioProposalsOpenDetails`), `ref_changed` (`{ expected, actual }`), `conflict` (`{ ref }`: the archive name was taken by a different raw object, including an annotation at the same peeled head, between listing and write; a retry takes the next generation), `ref_busy` (`ScenarioBusyDetails`: a git push holds the scenario past the archive's wait) |
| `archivedScenarios` | `GET /api/v1/scenarios/archived` | expert | read | 200 | none | `ArchivedScenariosResponse`; private index, no normal `/refs` entry |
| `restoreScenario` | `POST /api/v1/scenarios/:slug/restore` | expert | commit | 201 | `ScenarioParams`, body `RestoreScenarioRequest` | `RefInfo`; 404 `ref_not_found`, 409 `conflict`, `ref_changed`, `ref_busy`, 422 `unrelated_histories` |
| `scenarioConflicts` | `GET /api/v1/scenarios/:slug/refresh` | expert | read | 200 | `ScenarioParams`, query `ScenarioRefreshQuery` (`from?`) | `ScenarioConflicts`; 404 `ref_not_found` (no such scenario, or no source) |
| `previewScenarioRefresh` | `POST /api/v1/scenarios/:slug/refresh/preview` | expert | read | 200 | `ScenarioParams`, body `PreviewScenarioRefreshRequest` (= `RefreshScenarioRequest`) | `ScenarioRefreshPreview`; the refresh's refusals but `compile_errors` (the verdict is the answer), nothing written |
| `refreshScenario` | `POST /api/v1/scenarios/:slug/refresh` | expert | commit | 200 | `ScenarioParams`, body `RefreshScenarioRequest` | `RefreshedScenario` ("Aus main aktualisieren"); 404 `ref_not_found`, 409 `ref_changed` (`{ expected, actual }`), `merge_conflict` (`MergeConflictDetails`), 422 `invalid_resolution` (`InvalidResolutionDetails`), `compile_errors`, `invalid_changes` (`up-to-date`) |
| `createSnapshot` | `POST /api/v1/snapshots` | expert | commit | 201 | body `CreateSnapshotRequest` | `RefInfo` (the new snapshot); 404 `ref_not_found`, 409 `conflict` (`{ ref }`) |
| `compare` | `GET /api/v1/compare` | viewer | read | 200 | `CompareQuery` | `CompareResponse`; 404 `ref_not_found` (`{ ref }`), 422 `unrelated_histories` (`fork` mode only) |
| `proposeScenario` | `POST /api/v1/scenarios/:slug/proposals` | expert | propose | 201 | `ScenarioParams`, body `ProposeScenarioRequest` | `ProposalSummary` (origin `scenario`, target `main`, `source`); 404 `ref_not_found` (`{ ref }`: the scenario or `main`), 409 `ref_changed` (`{ expected, actual }`: the scenario moved since the dialog read it), `proposal_open` (`ScenarioProposalOpenDetails`), 422 `invalid_changes` (`no-changes`), `unrelated_histories` |
| `scenarioProposal` | `GET /api/v1/scenarios/:slug/proposal` | viewer | read | 200 | `ScenarioParams` | `ScenarioProposalResponse` (the newest proposal made from the current scenario, `null` while none); 404 `ref_not_found` (`{ ref }`) |
| `followScenarioProposal` | `POST /api/v1/scenarios/:slug/proposal/follow` | expert | propose | 200 | `ScenarioParams`, body `FollowScenarioProposalRequest` | `ProposalSummary` (the proposal at the scenario head); 404 `ref_not_found` (`{ ref }`), `proposal_not_found` (no open proposal from the current scenario), `proposal_head_missing` (its branch and head commit are gone), 409 `ref_changed` (`{ expected, actual }`), `proposal_not_open` (it closed before the lock), `proposal_changed`, `proposal_diverged` (`ProposalDivergedDetails`: both moved; only a fast-forward follows), 422 `invalid_changes` (`no-changes`: the proposal contains the scenario head) |
| `previewImport` | `POST /api/v1/refs/:ref/import/preview` | expert | read | 200 | `ImportTargetParams`, body `PreviewImportRequest` | `ImportPreview` (ADR-0032); 404 `ref_not_found`, 413 `payload_too_large` (the file), 422 `invalid_import` |
| `commitImport` | `POST /api/v1/refs/:ref/import` | expert | commit | 200 | `ImportTargetParams`, body `CommitImportRequest` | `CommitImportResponse`; 409 `ref_changed` (`ImportChangedDetails`), 413 `payload_too_large` (the file, or `ImportOperationLimitDetails`), 422 `invalid_import`, `invalid_changes` (`no-changes`), `compile_errors` |
| `proposeImport` | `POST /api/v1/refs/:ref/import/proposals` | expert | propose | 201 | `ImportTargetParams`, body `ProposeImportRequest` | `ProposalSummary` (origin `import`); 404 `ref_not_found`, 413 as `commitImport`, 422 `invalid_import`, `invalid_changes` (`no-changes`, `base-not-on-target`), `compile_errors` |
| `importTemplate` | `GET /api/v1/refs/:ref/import/template` | viewer | read | 200 | `RefParams`, query `ImportTemplateQuery` | `ImportTemplateFile`: the `.xlsx` or one `.csv` as an attachment; 404 `ref_not_found` |
| `userPreferences` | `GET /api/v1/me/preferences` | authenticated | none | 200 | | `UserPreferences` (the caller's own) |
| `updateUserPreferences` | `PUT /api/v1/me/preferences` | authenticated | none | 200 | body `UpdateUserPreferencesRequest` | `UserPreferences` as stored (the set replaced as a whole) |
| `setInstructionWarnings` | `PUT /api/v1/admin/instruction-warnings` | admin | none | 200 | body `SetInstructionWarningsRequest` | `SetInstructionWarningsResponse` (`{ commit, parent }`, `commit` `null` when nothing changed); 404 `ref_not_found` (no `main`), `element_not_found` (no such department), 409 `ref_changed`, `conflict` (`SettingsUnreadableDetails`), 422 `invalid_changes`, `compile_errors` |
| `authMethods` | `GET /api/v1/auth/methods` | public | none | 200 | | `AuthMethods` |
| `oidcLogin` | `GET /api/v1/auth/oidc/login` | public | none | 302 | query `OidcLoginQuery` | `Redirect` to the IdP; failures redirect to `loginPageHref({ error, returnTo })`; 404 `oidc_disabled` |
| `oidcCallback` | `GET /api/v1/auth/oidc/callback` | public | none | 302 | (the IdP's authorization response, read raw) | `Redirect` to `returnTo`; failures redirect to the sign-in page; 404 `oidc_disabled` |

\* `grantAware: true` (ADR-0021, ADR-0023): these routes also admit a grant-only principal (an
ADR-0017 invitee) for its own grant's proposals; the handler decides with `authorizeChange`.

**Token** is the descriptor's `tokenScope` (ADR-0024, `src/scopes.ts`): the scope an API token
needs (`read`, `propose`, `commit`), or `none` for session-only and public routes. Routes added
later declare theirs in their own story, and `test/routes.test.ts` pins every route's scope. A
route whose scope depends on the body (a proposal refresh: `propose` without conflicts, `commit`
with resolutions) declares the lowest scope it needs; its handler
refuses the higher case with 403 `forbidden` and `MissingScopeDetails { scope }`, the shape the
hook sends (server: `requireTokenScope`).

- **Sign-in:** `auth.ts` has `AuthMethods` (`{ local, oidc: { provider, loginUrl } |
  null }`; `provider` one of `OIDC_PROVIDERS` / `OidcProvider`, `generic` and `entra-id`, an
  unknown preset reads as `generic`; `loginUrl` the `oidcLogin` path), `EndSessionUrl` (https, http
  only at a loopback host, the server's issuer rule:), `LogoutResponse`
  (`NoContent` | `{ endSessionUrl }`) and `OidcLoginQuery` (`{ returnTo? }`; an unusable value
  reads as `undefined` instead of a `bad_request`, a navigation never fails on it). `sign-in.ts`
  describes the web app's sign-in page the server sends browsers to: `LOGIN_PAGE_PATH` (`/login`),
  `LOGIN_PAGE_PARAMS` (`returnTo`, `error`, `method`, `signedOut`), `LoginPageSearch`,
  `readLoginPageSearch(search)` (the page's search from parsed params: `method=local`,
  `signedOut=true` or `true`, `error` a lower-case code), `loginPageHref(search)` (in the order
  `error`, `returnTo`, `method`, `signedOut`; `returnTo` made safe), `SIGNED_OUT_PAGE`
  (`/login?signedOut=true`, the default post-logout redirect), `OIDC_LOGIN_ERRORS` /
  `OidcLoginError` / `isOidcLoginError` (`oidc_unavailable`, `oidc_state`, `oidc_denied`,
  `oidc_failed`; append only) and `safeReturnTo(value)` (an app-relative path, else `/`: no
  `//`, backslashes or control characters, at most 2048 characters, never `/login`). The server's
  redirects and the web app's sign-in page both build on these.
- **Health:** `HealthResponse { status: "ok", repository?: { status: "ok", writable: true }, compilePool?: CompilePoolStats }`. The optional
  strict `CompilePoolStats` leaf contains aggregate worker/class counts, limits, lifetime
  failure/timeout/crash counters (`crashes`: workers that stopped on their own) and latency
  totals/maxima/sample counts only. It contains no draft
  content, paths or user/session identifiers. Readiness checks the database and writable repository,
  not worker occupancy;
  a busy compiler is not a failed container. Pool refusals use existing `service_unavailable`
  with `{ dependency: "compile_pool", reason, retryable }`; caller permissions remain unchanged.
- **Refs:** `:ref` is a ref name (`RefName`: `main`, `scenario/<slug>`, `proposal/<id>`, tag
  `snapshot/<slug>`, read-only `demo/<slug>` (ADR-0035); `refKind(name)`) or a full commit id (`CommitId`, SHA-1 or SHA-256), which
  gives immutable URLs. `RefsResponse` lists managed refs only, sorted with `compareRefs`. Uploads
  are staged onto an `UploadRef` (`main`, `scenario/*` or `proposal/*`) and committed onto a
  `WritableRef` (`main` or `scenario/*`); a missing `main` starts from an empty tree.
  `RefSlug` is the slug rule of `refKind` alone (`ist-2026-q4`: lowercase words of letters and
  digits joined by single hyphens, at most 64 characters).
- **Snapshots** (`src/snapshots.ts`, ADR-0004): `CreateSnapshotRequest { name, ref,
  note? }` (strict): `name` a `RefSlug` (the tag is `snapshotRef(name)` = `snapshot/<name>`; the
  client shows that final name), `ref` a `SnapshotSource` (`main` or `scenario/*`: a proposal,
  a snapshot or a commit id is `bad_request` before the server reads anything), `note` a
  `SnapshotNote` (trimmed, at most `SNAPSHOT_NOTE_MAX` 2000 characters, no NUL; empty = none).
  `RefInfo.snapshot` (`SnapshotTagInfo { createdAt, createdBy, note }`, `note` `null` without
  one): the annotated tag's tagger date and name and its note, on snapshot refs only (left out
  for a lightweight tag); all of it from git, no table. The tag message is here too:
  `snapshotTagMessage(name, note)` writes `Snapshot snapshot/<name>` plus the trimmed note as
  the body, and `snapshotNoteOf(name, message)` reads the note back (the body after that
  subject, or the whole message of a tag the app did not write, without a signature block;
  `null` when empty), for the server's ref list and the CLI's `mcp --ref`. No route moves or
  deletes a snapshot (`test/snapshots.test.ts` pins the route table: no other route names
  snapshots, and every non-GET route with a `:ref` refuses a snapshot and a commit id).
- **Compare** (`src/compare.ts`): `CompareQuery { base, head, mode }`
  (strict; `base` and `head` are `RefOrCommit`, `mode` a `CompareMode` of `COMPARE_MODES`,
  `fork` when left out: the merge base of `base` and `head` → `head`; `direct`: `base` → `head`
  as given). `CompareResponse { mode, base, head, mergeBase, from, fromCommittedAt, diff, diagrams, changeCount,
  diagnosticsDelta, baseCommitsSinceFork, names, parents, steps }`: `base`/`head` are
  `CompareSide { ref, commit }`; `mergeBase` `null` for unrelated histories (`direct` only);
  `from` the commit the diff starts at, `fromCommittedAt` its committer date (the scenario diff view's "Gezählt ab
  dem Abzweig von main am …"); `diff` a `ModelDiffSchema` (a rename one changed
  element); `diagrams` lists current processes whose referenced BPMN changes:
  `CompareDiagramChange { process, bpmnFile?, beforeBpmnFile?, file, comparison }`. Available
  structural comparisons require a safe `bpmnFile`, `file: added | modified`; unavailable ones
  also permit `deleted` and an omitted unsafe/missing path. `beforeBpmnFile` is the safe prior
  path when the process changed references. Layout/formatting alone is omitted; parsed non-DI
  metadata outside `diffBpmn` coverage is explicitly unavailable. `changeCount` =
  `diffChangeCount(diff)` (elements and scales) plus each diagram process not already among
  added/removed/changed elements; names include those processes; `diagnosticsDelta` a
  `ReviewDiagnostics`; `baseCommitsSinceFork` the commits of `mergeBase..base` (the fork notice),
  `null` without a merge base; the names as in every change preview.
  **Value scales:** every payload with a `ModelDiffSchema` (`CompareResponse.diff`,
  `ProposalReview.diff`, `UploadPreview.diff`, `EditPreview.changes`) carries the model's
  `propertyScales` entry when a scale differs (absent otherwise): `ModelDiffSchema` checks each
  `{ property, change, before?, after? }` (`after` only for `added`, `before` only for `removed`,
  both for `changed`, string lists), and `diffChangeCount` counts them, so a diff with only a
  scale change counts 1. `ElementChanges` (`UploadPreview.elements`) stays the element keys.
- **Model:** `ModelResponse { commit, model, stepSequences, bpmnCoverage }`: the engine's
  `CompileResult` without the diagnostics (their own route) and stats. `stepSequences`
  (`StepSequencesSchema`, the model's `StepSequences`) is the views' `ViewContext`;
  `bpmnCoverage` (`BpmnCoverage[]`, the shape of `@c4visual/bpmn`'s `ProcessCoverage`) has the
  mapped and unmapped BPMN tasks per process. The web app derives views from these.
- **Files:** `:path` is a workspace file (`isWorkspaceFilePath`), URL-encoded in one segment
  (`departments%2Fvertrieb%2Fprocesses%2Forder-to-cash.bpmn`); `FileResponse { commit, path,
  content }`. The BPMN pane loads `ViewJourney.bpmnFile` through it.
- **Workspace:** `WorkspaceResponse { commit, files: WorkspaceFile[] }` (`{ path, content }`): every
  workspace file of the ref's commit in one answer (`GitWorkspace.readFiles`, the `FileSet` the
  model compiles from), for the editor and the process editor. Paths strictly ascending by UTF-16
  code units (the schema refuses unsorted or repeated paths); `path` is any non-empty string, since
  the compiler also reads (and reports) workspace files outside the layout. A tree without
  workspace files gives `files: []`. A missing `main` is the empty tree (as for uploads):
  `{ commit: null, files: [] }`, no ETag; save onto it with `expectedParent: null`. `commit` is
  `null` only then; any other missing ref is `ref_not_found`. `documents` (optional: an older server
  sends none) lists the Markdown files as `{ path, id, unreadable? }`, the second input of the compile,
  never their texts: the file route returns one when it is opened. The ETag ends with `.v2` since then.
- **Departments** are org keys everywhere (`org:einkauf`): `Session.departments`, the `department`
  filters. The server stores department ids and maps `einkauf` ↔ `org:einkauf`. Role mappings are
  the one exception: they configure grants and take the plain id (`DepartmentId`, see below).
- **Query lists** (`queryList`) accept `?x=a` and `?x=a&x=b` (Fastify parses those as string and
  array) and parse to arrays. Request schemas are strict objects: unknown keys are `bad_request`.
- **Upload:** body `{ kind: "files", files: [{ path, content }] }` or `{ kind: "zip", data }`
  (base64). Paths must pass `isSafeRelativePath` (also the zip-slip check for zip entries; it and
  `MAX_PATH_LENGTH` live in `@c4visual/model` and are re-exported here); files
  outside the layout (`isWorkspaceFilePath`, spec §3) are ignored and listed in
  `UploadPreview.ignored`. A document's text that cannot be stored is left out alone and listed there and
  in `skippedDocuments` with the reason (`encoding`, `size`, `name`). A zip wrapped in one top-level folder (the workspace folder zipped as a
  whole) is read relative to it. The preview holds diagnostics, file changes, the model's
  semantic diff (`diff`: `ModelDiffSchema`, the `ModelDiff` of `@c4visual/model` with field-level
  changes and values) and its keys (`elements`: `ElementChanges`, added/removed/changed keys, for
  clients that only list elements). It also names what it shows, because the
  client's model of the branch lacks new elements (a first upload adds all of them):
  `names` (`ElementNames`: display name by key for every key of the diff, every diagnostic
  target and every element key in the diagnostics' key params, plus the parents of parts among
  them), `parents` (`ElementParents`: part → its system, container or masterData, for "ERP · PPS")
  and `steps` (`StepNames`: process key → step id → step name, for the step params), all from the
  staged compile (removed elements from the branch). Optional `addedElements` is the
  proposal review's bounded, provenance-free carrier (`ReviewAddedElements`, below) for the
  added elements of the staged compile, with the same bounds and omission flags; `names` then also
  names the elements its reference fields name (an interface's `source` and `target`, a group's
  `leadingSystems`), as on the review. A preview without it (an older server) lists the new
  elements' names only. Commit is refused with `compile_errors`,
  with `invalid_upload` (`details.reason: "no-changes"`) if nothing changes, or, if the branch
  moved since staging, `ref_changed`. `invalid_upload` always carries `details.reason`.
  `canCommit` is the same check for a commit and a proposal. `introduced` holds the errors the
  gate counts as introduced (`CompileErrorsDetails.introduced` of a refused send) and `delta`
  (`UploadDelta`) every finding the upload introduces and resolves, so a client counts only new
  errors and tells the branch's own apart. A 403 `forbidden` of a write carries
  `ForbiddenDetails`: `reason` (`REFUSAL_REASONS`, the server's `authorizeChange`), the refused
  `paths` of an edit route and, for a token, `scope`; the web's edit and upload errors parse it.

- **Upload proposals** (ADR-0021: KeyUsers always propose): KeyUsers stage within their
  departments and send the upload with `proposeUpload` (Experts may too, "Als Vorschlag
  senden"); only Experts and admins `commitUpload`. `ProposeUploadRequest { title?,
  description?, message? }`: onto `main` or a scenario the upload becomes a new proposal on the
  staged base (`title` required: `bad_request` without; a moved branch gives a stale proposal,
  not `ref_changed`); onto a proposal ref one more commit of that proposal on the staged head
  (`UploadPreview.baseCommit`; `proposal_changed` when it moved), which keeps its title and
  description (both are `bad_request`). Staging onto a proposal ref needs its author or a
  reviewer, as `commitToProposal` (an interview proposal: a reviewer only). The answer is the proposal's `ProposalSummary`.

## Warnings about missing work instructions (ADR-0050)

`src/instruction-warnings.ts`: `setInstructionWarnings` writes `workInstructionWarnings` of `c4visual.json` on
`main`. The body holds **only the choices that change**, all in one request, so one save is one commit and two
admins do not overwrite each other: `company?` and `departments: [{ department, choice }]` (org keys, `null` = as
the company; each once, at most `INSTRUCTION_WARNINGS_MAX_DEPARTMENTS`). There is no route to read it: the
choices are in the `model` of `main`, the warnings in its diagnostics.

`WorkspaceSettingChangeSchema` (`edit-summaries.ts`) lists the change with a plain pattern for `department`, not
`OrgKeySchema`: MCP publishes it as JSON Schema, which has no custom types.

## Reports of readers (ADR-0052)

`src/reader-reports.ts`: `openReaderReports` (every place of a version at once, count and latest day, with the dialog's help) and
`createReaderReport` (204, answers nothing) are `viewer`; `listReaderReports`, `setReaderReportState`, `passReaderReport`,
`answerReaderReport` and `deleteReaderReport` are `keyuser`, and a report the caller may not read is `not_found`; `readerReportHelp` and
`setReaderReportHelp` are `admin`. All of them from a login session only (`tokenScope: none`), so the public demo's visitor is refused by rule.
**No answer names a person or a time**, and no address names a place. `ReportableRef`: `main`, scenarios and proposals.

## What waits (#573)

`src/waiting.ts`: `waiting` (`GET /refs/:ref/waiting?for=`, a department or `experts`) and `waitingCount`, both `keyuser` and session only, since the list
holds readers' reports; `:ref` is a `WritableRef`. `WaitingEntry` is one union for every kind, later ones included; `ref` is `null` for a kind that belongs to no
version. `complete: false`: the server still works something out, ask again soon.

## Process comments (ADR-0044)

`src/process-comments.ts`: `listProcessComments` and `processCommentCounts` (`read`),
`createProcessComment`, `replyToProcessComment`, `setProcessCommentState`,
`deleteProcessComment` (`conflict` once it has a reply, for its author) and
`deleteProcessCommentReply` (`propose`), all `viewer`: every reading role comments; resolving and
deleting are the handler's rules. Texts are 1-2000 characters, plain, no NUL; the step is a BPMN or
DSL id. Answers carry `changedSince`, `canResolve` and `canDelete` for the caller.
