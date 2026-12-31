import { z } from "zod";

/**
 * Every error code of the API. Codes are stable: clients switch on them and localize the message,
 * so never rename or reuse one. Add new codes at the end.
 */
export const API_ERROR_CODES = [
  "bad_request",
  "request_failed",
  "unauthenticated",
  "invalid_credentials",
  "forbidden",
  "not_found",
  "ref_not_found",
  "element_not_found",
  "upload_not_found",
  "ref_changed",
  "payload_too_large",
  "unsupported_media_type",
  "invalid_upload",
  "compile_errors",
  "internal_error",
  "service_unavailable",
  "file_not_found",
  "invalid_changes",
  "proposal_not_found",
  "proposal_not_open",
  "proposal_changed",
  "merge_conflict",
  "comment_not_found",
  "invalid_edit",
  "session_required",
  "conflict",
  "proposal_head_missing",
  "invalid_resolution",
  "proposal_open",
  "unrelated_histories",
  "invalid_import",
  "oidc_disabled",
  "ref_busy",
  "proposal_diverged",
  "rate_limited",
  "password_change_required",
  "invalid_password",
  "local_accounts_disabled",
  "too_many_attempts",
  "ai_unavailable",
  "ai_budget_exhausted",
  "ai_report_failed",
  "invalid_picture",
  "picture_not_found",
  "picture_removed",
  "picture_refused",
  "picture_store_full",
  "invalid_word_file",
  "word_import_not_found",
  "word_import_full",
  "invalid_draft_file",
  "document_draft_not_found",
  "document_draft_full",
  "knowledge_state_open",
  "knowledge_state_changed",
  "knowledge_answers_changed",
  "knowledge_answers_missing",
  "knowledge_sources_full",
  "knowledge_texts_full",
  "knowledge_not_for_ai",
  "knowledge_host_not_allowed",
  "knowledge_site_busy",
  "knowledge_no_container",
  "knowledge_busy",
  "knowledge_page_gone",
  "changed_meanwhile",
] as const;

export type ApiErrorCode = (typeof API_ERROR_CODES)[number];

/** The HTTP status sent with each code. */
export const API_ERROR_STATUS = {
  /** The request does not match the route's schemas; `details` holds the validation issues. */
  bad_request: 400,
  /** Any other 4xx the server did not map to a specific code (e.g. 405); sent with that status. */
  request_failed: 400,
  /** No valid session (or API token). */
  unauthenticated: 401,
  /**
   * Local login: unknown user or wrong password, also a disabled local account. `changePassword`:
   * the current password is wrong.
   */
  invalid_credentials: 401,
  /**
   * Logged in, but the role does not allow the route, or the API token lacks the route's scope
   * (`details.scope`, a `TokenScope`, ADR-0024), or `authorizeChange` refused the write
   * (`details.reason`, a `RefusalReason`). `details` fits `ForbiddenDetails`.
   */
  forbidden: 403,
  /** No such route. */
  not_found: 404,
  /** The ref (branch, tag or commit id) in the path does not exist. */
  ref_not_found: 404,
  /** The element key in the path does not exist at that ref. */
  element_not_found: 404,
  /** The upload id is unknown, expired, already committed, or was staged for another ref. */
  upload_not_found: 404,
  /**
   * The target ref moved since the upload was staged (compare-and-swap failed): stage again. Also
   * a scenario that moved or vanished while it was archived (`archiveScenario`: `{ expected,
   * actual }`): nothing was archived. And a scenario or `main` that moved since the refresh dialog
   * read them, or during the refresh (`refreshScenario`, `previewScenarioRefresh`: `{ expected,
   * actual }`): nothing was merged. And a scenario that moved since "Als Vorschlag für main"
   * showed its head (`proposeScenario`: `{ expected, actual }`): nothing was created.
   */
  ref_changed: 409,
  /**
   * The body, an upload or a change set is too large. From a size check, `details` is
   * `PayloadTooLargeDetails` (`limit`, `maxBytes`, `maxFiles`).
   */
  payload_too_large: 413,
  unsupported_media_type: 415,
  /**
   * Unusable upload: unreadable zip, unsafe or duplicate paths, not UTF-8, no workspace file, or
   * (on commit) no change. `details.reason` says which (the server's `InvalidUploadReason`).
   */
  invalid_upload: 422,
  /**
   * Commit refused: the change introduces diagnostics of severity `error` (errors the base already
   * had don't block, ADR-0021). `details` is `CompileErrorsDetails` (`introduced`).
   */
  compile_errors: 422,
  internal_error: 500,
  /** A dependency (database, git) is down. Also the 503 body of `GET /api/v1/health`. */
  service_unavailable: 503,
  /** The workspace file in the path does not exist at that ref. */
  file_not_found: 404,
  /**
   * Unusable change set (`FileChanges`, ADR-0021). `details` is `InvalidChangesDetails`:
   * `reason` (`INVALID_CHANGES_REASONS`) and, for a path reason, `path`. Also a scenario with
   * nothing to propose for `main` (`proposeScenario`: `no-changes`).
   */
  invalid_changes: 422,
  /** The proposal number in the path does not exist. */
  proposal_not_found: 404,
  /** The proposal is merged, declined or withdrawn: closed ones take no commits or comments. */
  proposal_not_open: 409,
  /**
   * The proposal head moved since the client loaded it (compare-and-swap on `expectedHead`
   * failed): reload and try again.
   */
  proposal_changed: 409,
  /** The proposal and its target change the same lines: an Expert refreshes and resolves it. */
  merge_conflict: 409,
  /** The comment id in the path does not exist on that proposal. */
  comment_not_found: 404,
  /**
   * A planner refused an edit operation (ADR-0022): the whole batch is refused, nothing is
   * planned or written. `details` is `InvalidEditDetails` (`index`, `reason` from
   * `EDIT_FAILURE_REASONS`, `params`).
   */
  invalid_edit: 422,
  /**
   * The route is session only (`tokenScope: none`: token routes, role mappings, admin overviews,
   * the audit log, settings) and the caller authenticated with an API token (ADR-0024).
   */
  session_required: 403,
  /**
   * The resource exists already: a role mapping with the same group, role and department, or a
   * ref of the name a new scenario or snapshot would take (`createScenario`, `createSnapshot`:
   * `details.ref`), or the archive name an archive picked (`refs/archive/scenario/<slug>` or
   * `<slug>.<n>`) was taken by another commit before its write (`archiveScenario`: `details.ref`;
   * a retry takes the next generation). Nothing was created. And a withdraw, decline or merge of a
   * proposal whose archive ref holds another commit than its head (`ProposalArchiveConflictDetails`):
   * nothing was written. And `setInstructionWarnings` on a `c4visual.json` the app cannot read
   * (`SettingsUnreadableDetails`): nothing was written. And `confirmDocument` for a text that changed
   * since it was shown (`DocumentConfirmRefusedDetails`): nothing was recorded.
   */
  conflict: 409,
  /**
   * The proposal exists, but its head commit is not in the repository: its branch (open) or its
   * archive ref (closed) is gone and the stored head commit is missing too, as after a partial
   * restore (a git backup older than the database). There is nothing to review until the
   * repository is restored with its `refs/archive/*`.
   */
  proposal_head_missing: 404,
  /**
   * A proposal refresh's conflict resolutions are unusable (ADR-0023 "Refresh and scope"): they
   * must cover exactly the conflicted paths, never keep conflict markers and never edit a `.bpmn`.
   * `details` is `InvalidResolutionDetails` (`reason` from `INVALID_RESOLUTION_REASONS`, `path`).
   */
  invalid_resolution: 422,
  /**
   * The proposal is still open: only a merged, declined or withdrawn proposal's texts are redacted
   * (`redactProposal`). An open one is withdrawn or declined first. Also a scenario that
   * open proposals target is not archived (`archiveScenario`, `ScenarioProposalsOpenDetails`),
   * and a scenario whose proposal for `main` is still open is not proposed again
   * (`proposeScenario`, `ScenarioProposalOpenDetails`).
   */
  proposal_open: 409,
  /**
   * The ref a new scenario would start from shares no history with `main` (no merge base, or no
   * `main` yet): the rule of a pushed scenario (ADR-0024). Nothing was created. Also a scenario
   * proposed for `main` that shares no history with it (`proposeScenario`).
   */
  unrelated_histories: 422,
  /**
   * An imported spreadsheet is unusable as a whole (the import): `details` is
   * `InvalidImportDetails` (`reason` from `INVALID_IMPORT_REASONS`; `sheet` and `maxRows` for
   * `too_many_rows`).
   */
  invalid_import: 422,
  /**
   * The OIDC login routes (`oidcLogin`, `oidcCallback`) while OIDC is not configured
   * (`C4V_OIDC_*` unset): the install signs in with the local admin only.
   */
  oidc_disabled: 404,
  /**
   * Another write holds the ref for longer than the request waits: a scenario archive
   * (`archiveScenario`) while a git push that registers proposals for the scenario is still
   * running. `details` is `ScenarioBusyDetails` (`ref`, `retryAfterSeconds`). Nothing
   * changed; the same request is retried after a short while.
   */
  ref_busy: 409,
  /**
   * "Vorschlag nachziehen" (`followScenarioProposal`) only fast-forwards: the proposal made
   * from the scenario has commits the scenario head does not contain (fixes after a Rückfrage, a
   * refresh from `main`) and the scenario moved too, so the proposal cannot follow it. Nothing
   * moved; there is no merge. `details` is `ProposalDivergedDetails`.
   */
  proposal_diverged: 409,
  /**
   * Too many requests from one address within a minute: the public demo's limits
   * (`C4V_PUBLIC_DEMO`, ADR-0037) on new visitor sessions (`publicDemoSession`), the requests of
   * visitor sessions and the local admin's sign-in attempts (`login`). The answer carries
   * `Retry-After` in seconds; nothing was done. The local login's own throttle, on every
   * install, is `too_many_attempts`.
   */
  rate_limited: 429,
  /**
   * The user name and password are right, but the password is a one-time password (a new local
   * account, or one an admin reset, ADR-0038): no session starts. The sign-in page asks for a new
   * password and signs in with `loginWithNewPassword`.
   */
  password_change_required: 403,
  /**
   * A new password of a local account breaks the password rules (ADR-0038). `details` is
   * `InvalidPasswordDetails` (`reason` from `PASSWORD_PROBLEMS`). Nothing changed.
   */
  invalid_password: 422,
  /**
   * Local accounts are off in this install (`C4V_LOCAL_ACCOUNTS`, ADR-0038): none is created,
   * changed or signed in. `listLocalAccounts` still answers, with `enabled: false`.
   */
  local_accounts_disabled: 409,
  /**
   * Local password work: too many failed checks from the caller's address within the
   * window, or too much password work queued. A refused check starts no verification; refused
   * hashing stores no new password (a preceding current-password check may have succeeded).
   * `details` is `TooManyAttemptsDetails` (`retryAfterSeconds`); the answer carries the same number
   * as `Retry-After`.
   */
  too_many_attempts: 429,
  /**
   * An AI use was asked for while an admin has the AI switched off or no key is configured
   * (ADR-0013): nothing was sent to the provider. `details` is `AiUnavailableDetails`
   * (`availability`).
   */
  ai_unavailable: 409,
  /**
   * A token limit of the AI settings would be exceeded (ADR-0045: per value stream report, the
   * reports' month; #577: per draft, the drafts' month; the install's month): refused before the request was sent for generation.
   * `details` is `AiBudgetExhaustedDetails` (`scope`).
   */
  ai_budget_exhausted: 409,
  /**
   * The AI produced no usable value stream report (ADR-0045): it declined, its answer was cut off
   * or not the agreed JSON, no point named a valid element, or the provider failed. Nothing was
   * stored; the tokens it used are counted. `details` is `AiReportFailedDetails` (`reason`).
   */
  ai_report_failed: 502,
  /**
   * The file is no picture the store takes (ADR-0049 §6): `details` is `InvalidPictureDetails`
   * (`reason` from `INVALID_PICTURE_REASONS`). Nothing was stored.
   */
  invalid_picture: 422,
  /** No picture of this address was ever stored here, e.g. after a restore of the repository alone. */
  picture_not_found: 404,
  /** The picture was stored and then removed by an admin: every text that names it gets this. */
  picture_removed: 410,
  /** An admin removed this content for good: it is refused until an admin allows it again. */
  picture_refused: 409,
  /**
   * The picture does not fit into what the pictures of documents may take together. `details` is
   * `PictureStoreFullDetails` (`maxTotalBytes`). Nothing was stored.
   */
  picture_store_full: 409,
  /**
   * A Word file that is not read: `details` is `InvalidWordFileDetails` (`reason` from
   * `INVALID_WORD_FILE_REASONS`). Nothing of it was kept.
   */
  invalid_word_file: 422,
  /** No such import, file or picture of an import: saved, discarded, over, or another person's. */
  word_import_not_found: 404,
  /** The import, or all of the install together, takes no more. `details` is `WordImportFullDetails`. */
  word_import_full: 409,
  /**
   * A file that no draft takes (#577): `details` is `InvalidDraftFileDetails`. Nothing of it was kept or sent.
   */
  invalid_draft_file: 422,
  /** No such draft, file or picture of a draft: saved, discarded, over, or another person's. */
  document_draft_not_found: 404,
  /** This draft, this person or the install has as much as it may. `details` is `DocumentDraftFullDetails`. */
  document_draft_full: 409,
  /** The source has a prepared state nobody has decided on. `details` is its `KnowledgeOpenState`. */
  knowledge_state_open: 409,
  /** The prepared state or the one in use is not the one the person looked at: nothing was used. */
  knowledge_state_changed: 409,
  /**
   * Of a prepared state: other answers would hold than the person saw, or they did not say which they saw; nothing was used. Of a source: somebody else has changed an answer or a
   * fact since the person saw it, and to something else than they say; it was not written, and nothing was prepared.
   */
  knowledge_answers_changed: 409,
  /** One of the two questions is not answered (on what basis a copy is kept, whether excerpts may go to an AI): nothing comes in. */
  knowledge_answers_missing: 422,
  /** The system or module has `KNOWLEDGE_SOURCES_MAX` sources. */
  knowledge_sources_full: 409,
  /** The change would take the texts of all sources over `C4V_KNOWLEDGE_TEXT_MAX_MB`: nothing of it is kept. */
  knowledge_texts_full: 409,
  /** The answer to „Dürfen Auszüge an eine KI gehen?“ is no, and the request came with an API token (ADR-0053 §6). */
  knowledge_not_for_ai: 403,
  /** The address is on none of the hosts the install may read from. */
  knowledge_host_not_allowed: 422,
  /** A site is being read already, one in the whole install at a time. */
  knowledge_site_busy: 409,
  /** Nothing can be read: the knowledge container is not set up, not connected, or of another version. */
  knowledge_no_container: 409,
  /** Another file is on its way or being read; there is one place in the whole install. The page waits and asks again. */
  knowledge_busy: 409,
  knowledge_page_gone: 410,
  /**
   * Somebody else has changed the same since the person saw it (`seen` of the request), and to something else than they say: nothing was written (#1047). Never for a request without
   * `seen`, so a page of an earlier version does not meet it.
   */
  changed_meanwhile: 409,
} as const satisfies { readonly [C in ApiErrorCode]: number };

export const ApiErrorCode = z.enum(API_ERROR_CODES);

/**
 * The one error body of every route and status. `message` is English developer text (logs,
 * debugging); the web app shows a localized text chosen by `code`. `details` is code-specific,
 * e.g. the validation issues of `bad_request`.
 */
export const ApiError = z.object({
  code: ApiErrorCode,
  message: z.string(),
  details: z.unknown().optional(),
});

export type ApiError = z.infer<typeof ApiError>;

/** Builds an error body; `details` is left out when undefined. */
export function apiError(code: ApiErrorCode, message: string, details?: unknown): ApiError {
  return details === undefined ? { code, message } : { code, message, details };
}
