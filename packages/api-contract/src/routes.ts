import {
  AiConnectionCheckRequest,
  AiConnectionCheckResponse,
  AiSettingsResponse,
  UpdateAiSettingsRequest,
} from "./ai-settings";
import {
  AdminApiTokensResponse,
  ApiTokenParams,
  ApiTokensResponse,
  CreateApiTokenRequest,
  CreatedApiToken,
} from "./api-tokens";
import { AreaParams, AreasResponse, SwitchAreaRequest } from "./areas";
import { AuditEventsResponse, AuditQuery, AuditUsersResponse } from "./audit";
import {
  AuthMethods,
  HealthResponse,
  LoginRequest,
  LogoutResponse,
  OidcLoginQuery,
  Session,
} from "./auth";
import { BrandingResponse } from "./branding";
import {
  ColourProfile,
  ColourProfileParams,
  ColourProfilesResponse,
  SaveColourProfileRequest,
  SetDefaultColourProfileRequest,
  UpdateColourProfileRequest,
} from "./colour-profiles";
import { CommitChangesRequest, CommitChangesResponse, CommitTargetParams } from "./commits";
import { CompareQuery, CompareResponse } from "./compare";
import {
  DiagnosticsQuery,
  DiagnosticsResponse,
  ElementParams,
  ElementResponse,
  FileParams,
  FileResponse,
  ModelResponse,
  WorkspaceResponse,
} from "./compiled";
import { CounterChangePreview, CreateCounterChangeRequest } from "./counter-change";
import { DemoLanguagesResponse, LoadDemoRequest } from "./demo";
import { NoContent, Redirect, type RouteDescriptor } from "./descriptor";
import {
  AddDocumentDraftFileRequest,
  CreateDocumentDraftRequest,
  DocumentDraft,
  DocumentDraftFile,
  DocumentDraftFileParams,
  DocumentDraftParams,
  DocumentDraftPictureParams,
  DocumentDraftsResponse,
  KeepDraftPicturesRequest,
  MarkAiTextsRequest,
  StartDocumentDraftRequest,
} from "./document-drafts";
import {
  AffectedDocumentsResponse,
  ConfirmDocumentParams,
  ConfirmDocumentRequest,
  ConfirmDocumentResponse,
  DocumentChangeOriginsResponse,
  DocumentLinkParams,
  DocumentLinkQuery,
  DocumentLinkResponse,
  DocumentParams,
  DocumentSearchParams,
  DocumentSearchRequest,
  DocumentSearchResponse,
  DocumentStatesParams,
  DocumentStatesResponse,
  DocumentTextResponse,
  DocumentVersionsResponse,
} from "./documents";
import {
  CommitEditsRequest,
  CommitEditsResponse,
  CommitToProposalBody,
  CreateProposalBody,
  EditPreview,
  EditTargetParams,
  PreviewEditsRequest,
} from "./edits";
import {
  CommitImportRequest,
  CommitImportResponse,
  ImportPreview,
  ImportTargetParams,
  ImportTemplateFile,
  ImportTemplateQuery,
  PreviewImportRequest,
  PreviewLocalImportRequest,
  ProposeImportRequest,
  ProposeLocalImportRequest,
} from "./import";
import {
  SetInstructionWarningsRequest,
  SetInstructionWarningsResponse,
} from "./instruction-warnings";
import {
  InterviewBriefingResponse,
  InterviewBriefingVersion,
  InterviewBriefingVersionParams,
  ReplaceInterviewBriefingQuery,
  UpdateInterviewBriefingRequest,
} from "./interview-briefing";
import {
  CorrectInterviewDraftRequest,
  InterviewDraftResponse,
  SetInterviewProcessRequest,
} from "./interview-drafts";
import {
  CreateInterviewProposalCommentRequest,
  RevokedInterviewProposalAccess,
} from "./interview-proposals";
import { InterviewProposalReview } from "./interview-review";
import {
  AcquireInterviewWriterRequest,
  BeginInterviewRequest,
  InterviewHeartbeatResponse,
  InterviewSessionResponse,
  InterviewWriterRequest,
  InterviewWriterResponse,
} from "./interview-sessions";
import { InterviewStreamEvent, InterviewTurnRequest } from "./interview-stream";
import {
  ConfirmInterviewRequest,
  InterviewConfirmation,
  InterviewSubmission,
  PrepareInterviewConfirmationRequest,
  ReopenInterviewRequest,
  SubmitInterviewRequest,
} from "./interview-submit";
import {
  CreateInterviewInvitationRequest,
  CreatePendingInterviewInvitationRequest,
  InterviewDocumentChoicesQuery,
  InterviewDocumentChoicesResponse,
  InterviewInvitation,
  InterviewInvitationResponse,
  InterviewInvitationsResponse,
  InterviewKnownUsersResponse,
  InterviewListQuery,
  InterviewParams,
  OwnInterviewResponse,
  PendingInterviewInvitationResponse,
  PendingInterviewInvitationsResponse,
  StartOwnInterviewRequest,
} from "./interviews";
import {
  CreateKnowledgeSourceRequest,
  KnowledgeAiRequest,
  KnowledgeChangesQuery,
  KnowledgeChangesResponse,
  KnowledgeFilePlace,
  KnowledgePage,
  KnowledgePageInUse,
  KnowledgePageParams,
  KnowledgePictureParams,
  KnowledgeSource,
  KnowledgeSourceParams,
  KnowledgeSourcesQuery,
  KnowledgeSourcesResponse,
  KnowledgeStateResponse,
  KnowledgeTreeQuery,
  KnowledgeTreeResponse,
  KnowledgeUploadParams,
  KnowledgeUploadResponse,
  KnowledgeWhichQuery,
  MoveKnowledgeSourceRequest,
  PlaceDictionaryFileRequest,
  RefuseKnowledgeStateRequest,
  SetKnowledgeBasisRequest,
  UpdateKnowledgeSourceRequest,
  UseKnowledgeStateRequest,
} from "./knowledge";
import { KnowledgeContainerResponse } from "./knowledge-container";
import {
  DictionaryDifferencesQuery,
  DictionaryDifferencesResponse,
  DictionarySearchRequest,
  DictionarySearchResponse,
  DictionaryTableParams,
  DictionaryTableQuery,
  DictionaryTableResponse,
} from "./knowledge-dictionary";
import {
  ChangeKnowledgeFileRequest,
  KnowledgeFileParams,
  KnowledgeFilesResponse,
  OpenKnowledgeFilesRequest,
  PlaceKnowledgeFileRequest,
} from "./knowledge-files";
import {
  KnowledgeIndexResponse,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
} from "./knowledge-search";
import {
  KnowledgeSiteLook,
  KnowledgeSiteLookParams,
  KnowledgeSiteResponse,
  LookAtKnowledgeSiteRequest,
  StartKnowledgeSiteRequest,
} from "./knowledge-site";
import {
  KnowledgeUpdates,
  ScheduleKnowledgeUpdatesRequest,
  StartKnowledgeUpdateRequest,
} from "./knowledge-updates";
import {
  ChangePasswordRequest,
  CreateLocalAccountRequest,
  LocalAccount,
  LocalAccountParams,
  LocalAccountPassword,
  LocalAccountsResponse,
  LoginWithNewPasswordRequest,
} from "./local-accounts";
import { MailStatusResponse, MyMailResponse, TestMailResponse } from "./mail";
import { MirrorStatusResponse } from "./mirror";
import {
  OAuthAuthorizationQuery,
  OAuthConsent,
  OAuthDecisionRequest,
  OAuthRedirect,
} from "./oauth";
import {
  DocumentArchiveFile,
  DocumentArchiveQuery,
  PictureFile,
  PictureParams,
  PicturePurposeQuery,
  PicturesQuery,
  PicturesResponse,
  PictureUpload,
  RemovePicturesRequest,
  RemovePicturesResponse,
  UploadedPicture,
} from "./pictures";
import { UpdateUserPreferencesRequest, UserPreferences } from "./preferences";
import {
  CreateProcessCommentReplyRequest,
  CreateProcessCommentRequest,
  ProcessComment,
  ProcessCommentCountsResponse,
  ProcessCommentParams,
  ProcessCommentReplyParams,
  ProcessCommentsQuery,
  ProcessCommentsResponse,
  SetProcessCommentStateRequest,
} from "./process-comments";
import {
  PreviewRefreshRequest,
  ProposalConflicts,
  RefreshPreview,
  RefreshProposalRequest,
  RefreshProposalResponse,
} from "./proposal-refresh";
import { ProposalReview } from "./proposal-review";
import {
  CommentParams,
  CreateAndMergeProposalResponse,
  CreateCommentRequest,
  DeclineProposalRequest,
  EditCommentRequest,
  EditProposalRequest,
  FollowScenarioProposalRequest,
  MergeImportProposalsRequest,
  MergeImportProposalsResponse,
  MergeProposalRequest,
  MergeProposalResponse,
  ProposalActivity,
  ProposalComment,
  ProposalCommentsResponse,
  ProposalDetail,
  ProposalParams,
  ProposalSummary,
  ProposalsQuery,
  ProposalsResponse,
  ProposeScenarioRequest,
  RedactProposalRequest,
  ScenarioProposalResponse,
} from "./proposals";
import {
  AnswerReaderReportRequest,
  CreateReaderReportRequest,
  OpenReaderReportsResponse,
  PassReaderReportRequest,
  ReaderReportHelp,
  ReaderReportParams,
  ReaderReportsParams,
  ReaderReportsQuery,
  ReaderReportsResponse,
  SetReaderReportHelpRequest,
  SetReaderReportStateRequest,
} from "./reader-reports";
import { RefInfo, RefParams, RefsResponse } from "./refs";
import { RepeatParams, RequestOutcome } from "./repeats";
import {
  ProcessReviewHistory,
  ProcessReviewHistoryParams,
  ProcessReviewStatusParams,
  SetProcessReviewStatusRequest,
  SetProcessReviewStatusResponse,
} from "./review-status";
import {
  CreateRoleAssignmentRequest,
  EndUserSessionsResponse,
  RevokeUserApiTokensResponse,
  RoleAssignment,
  RoleAssignmentParams,
  RoleAssignmentsResponse,
  UserAccess,
  UserParams,
} from "./role-assignments";
import {
  CreateRoleMappingRequest,
  RoleMapping,
  RoleMappingParams,
  RoleMappingsResponse,
} from "./role-mappings";
import {
  ArchivedScenario,
  ArchivedScenariosResponse,
  CreateScenarioRequest,
  PreviewScenarioRefreshRequest,
  RefreshedScenario,
  RefreshScenarioRequest,
  RestoreScenarioRequest,
  ScenarioConflicts,
  ScenarioParams,
  ScenarioRefreshPreview,
  ScenarioRefreshQuery,
} from "./scenarios";
import { CreateSnapshotRequest } from "./snapshots";
import { SupportFileResponse } from "./support-file";
import {
  StartTestCaseDraftRequest,
  TestCaseDraft,
  TestCaseDraftBasis,
  TestCaseDraftIdParams,
  TestCaseDraftParams,
  TestCaseDraftQuery,
} from "./test-case-drafts";
import {
  CommitUploadRequest,
  CommitUploadResponse,
  ProposeUploadParams,
  ProposeUploadRequest,
  UploadParams,
  UploadPreview,
  UploadRequest,
  UploadTargetParams,
} from "./upload";
import {
  CreateValueStreamDraftProposalRequest,
  CreateValueStreamDraftProposalResponse,
  CreateValueStreamIdeaDraftRequest,
  CreateValueStreamIdeaDraftResponse,
  CreateValueStreamReportRequest,
  CreateValueStreamReportResponse,
  SetValueStreamReportScheduleRequest,
  SetValueStreamReportScheduleResponse,
  ValueStreamIdeaDraft,
  ValueStreamIdeaDraftParams,
  ValueStreamReport,
  ValueStreamReportParams,
  ValueStreamReportSchedulesResponse,
  ValueStreamReportsQuery,
  ValueStreamReportsResponse,
} from "./value-stream-reports";
import { WaitingCountResponse, WaitingParams, WaitingQuery, WaitingResponse } from "./waiting";
/**
 * Every route of the API. The server registers one handler per entry; the keys are stable names
 * for code, tests and docs. Per-ref routes carry the ref in the path (`/api/v1/refs/:ref/…`),
 * per-proposal routes the number (`/api/v1/proposals/:number/…`). New routes are appended.
 *
 * Every route declares its token scope (ADR-0024): `read` for reads and previews that write
 * nothing (upload staging, edit previews), `propose` for proposal writes and comments, `commit`
 * for writes to `main` or a scenario and for closing a proposal as a reviewer, `none` for
 * session-only and public routes.
 */
import {
  AddWordImportFileRequest,
  ProposedDocumentsQuery,
  ProposedDocumentsResponse,
  SaveWordImportRequest,
  SaveWordImportResponse,
  WordImport,
  WordImportFileParams,
  WordImportFileText,
  WordImportOriginalFile,
  WordImportParams,
  WordImportPictureFile,
  WordImportPictureParams,
  WordImportProposalsResponse,
} from "./word-imports";

export const ROUTES = {
  /** Database and writable-repository readiness, for container health checks. */
  health: {
    method: "GET",
    path: "/api/v1/health",
    role: "public",
    tokenScope: "none",
    status: 200,
    response: HealthResponse,
    errors: ["service_unavailable"],
  },
  /**
   * How a save of the caller's own ended whose answer got lost (`once` routes, #939): `:id` is what its `REPEAT_HEADER`
   * said. Waits a few seconds for a save that still runs. 404 `not_found`: the server knows nothing of it. It never
   * arrived, it was minutes ago, the server started again, or the caller's rights changed since.
   */
  requestOutcome: {
    method: "GET",
    path: "/api/v1/requests/:id",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: RepeatParams },
    response: RequestOutcome,
    errors: ["not_found"],
  },
  /**
   * User name and password: the local bootstrap admin (`C4V_ADMIN_*`) or a local account
   * (ADR-0038). Starts a new session and sets the session cookie. An account that holds a
   * one-time password gets `password_change_required` and no session (`loginWithNewPassword`).
   * Throttled: 429 `too_many_attempts` (`TooManyAttemptsDetails`, `Retry-After`) after
   * `LOGIN_MAX_FAILURES` failed attempts from one address, or while too many logins wait. In a
   * public demo (ADR-0037) the attempts, right or wrong, are also limited per address and
   * minute: 429 `rate_limited`.
   */
  login: {
    method: "POST",
    path: "/api/v1/auth/login",
    role: "public",
    tokenScope: "none",
    status: 200,
    request: { body: LoginRequest },
    response: Session,
    errors: [
      "invalid_credentials",
      "password_change_required",
      "rate_limited",
      "too_many_attempts",
    ],
  },
  /**
   * Ends the session, if any, and clears the cookie. Public, so a stale cookie can be cleared.
   * 204 without a body, or for an OIDC session at an IdP with an end-session endpoint 200
   * `{ endSessionUrl }` for the browser to open (RP-initiated logout; `LogoutResponse`).
   */
  logout: {
    method: "POST",
    path: "/api/v1/auth/logout",
    role: "public",
    tokenScope: "none",
    status: 200,
    response: LogoutResponse,
    errors: [],
  },
  /** The caller: user, role and department scopes. 401 without a session. */
  session: {
    method: "GET",
    path: "/api/v1/session",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    response: Session,
    errors: [],
  },
  /** Session identity only; a roleless account gains no workspace access. */
  identitySession: {
    method: "GET",
    path: "/api/v1/identity",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    response: Session,
    errors: [],
  },
  /** Branches and tags: main, scenarios, proposals, snapshots. */
  refs: {
    method: "GET",
    path: "/api/v1/refs",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    response: RefsResponse,
    errors: [],
  },
  /** The compiled company model at a ref. */
  model: {
    method: "GET",
    path: "/api/v1/refs/:ref/model",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: RefParams },
    response: ModelResponse,
    errors: ["ref_not_found"],
  },
  /** Diagnostics at a ref, filtered by severity, department and code. */
  diagnostics: {
    method: "GET",
    path: "/api/v1/refs/:ref/diagnostics",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: RefParams, query: DiagnosticsQuery },
    response: DiagnosticsResponse,
    errors: ["ref_not_found"],
  },
  /** One element by key, with its diagnostics. */
  element: {
    method: "GET",
    path: "/api/v1/refs/:ref/elements/:key",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: ElementParams },
    response: ElementResponse,
    errors: ["ref_not_found", "element_not_found"],
  },
  /**
   * One workspace file at a ref (a BPMN diagram for the journey's BPMN pane, DSL source). Readable
   * by every role, like the model it compiles into.
   */
  file: {
    method: "GET",
    path: "/api/v1/refs/:ref/files/:path",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: FileParams },
    response: FileResponse,
    errors: ["ref_not_found", "file_not_found"],
  },
  /**
   * Stages files or a zip onto a branch: compile + diff preview, nothing committed yet. A missing
   * `main` starts from an empty tree (first upload); any other missing branch is `ref_not_found`.
   * KeyUsers stage within their departments (they propose), Experts anywhere; onto a proposal ref
   * its author or a reviewer, as for `commitToProposal` (`proposal_not_found`: no open proposal
   * on that branch; `proposal_head_missing`: its branch and head commit are gone, a partial
   * restore). The token scope is `read` (a preview writes nothing); the next step checks
   * its own.
   */
  stageUpload: {
    method: "POST",
    path: "/api/v1/refs/:ref/uploads",
    role: "keyuser",
    tokenScope: "read",
    status: 201,
    request: { params: UploadTargetParams, body: UploadRequest },
    response: UploadPreview,
    errors: [
      "ref_not_found",
      "invalid_upload",
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
    ],
  },
  /**
   * Commits a staged upload: refused with errors, if the upload changes nothing
   * (`invalid_upload`), or if the branch moved since staging.
   */
  commitUpload: {
    method: "POST",
    path: "/api/v1/refs/:ref/uploads/:uploadId/commit",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: UploadParams, body: CommitUploadRequest },
    response: CommitUploadResponse,
    errors: ["upload_not_found", "ref_changed", "compile_errors", "invalid_upload"],
  },
  /**
   * Every workspace file of a ref in one answer, sorted by path: what the editor and the process
   * editor load. Readable by every role, like the file route. A missing `main` is the empty tree
   * (`commit: null`, no files); any other missing ref is `ref_not_found`.
   */
  workspace: {
    method: "GET",
    path: "/api/v1/refs/:ref/workspace",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: RefParams },
    response: WorkspaceResponse,
    errors: ["ref_not_found"],
  },
  // Change proposals (ADR-0023). Every role reads and comments. The reads and the comment routes
  // are grantAware (ADR-0021): they also admit a grant-only principal with a grant bound to `rest`
  // for its own grant's proposals. No grant source binds one to `rest` today: an ADR-0017 invitee's
  // grants are bound to `interview`, and the invitee reads and comments on its proposal through
  // the session-only interview routes (`interviewProposal`, `interviewProposalComments`, ...).
  // The flag stays so a `rest`-bound grant needs no route change. Token scopes (ADR-0024): reads `read`; create, append, withdraw
  // and comments `propose`; decline (like merge and a refresh with resolutions) `commit`.
  /**
   * Proposals, newest number first or `sort=updated`, filtered and paged, with the totals per
   * status. grantAware.
   */
  listProposals: {
    method: "GET",
    path: "/api/v1/proposals",
    role: "viewer",
    tokenScope: "read",
    grantAware: true,
    status: 200,
    request: { query: ProposalsQuery },
    response: ProposalsResponse,
    errors: [],
  },
  /** One proposal with its description and timeline, also when closed. grantAware. */
  proposal: {
    method: "GET",
    path: "/api/v1/proposals/:number",
    role: "viewer",
    tokenScope: "read",
    grantAware: true,
    status: 200,
    request: { params: ProposalParams },
    response: ProposalDetail,
    errors: ["proposal_not_found"],
  },
  /** The proposal's one comment thread, oldest first, deleted comments in place. grantAware. */
  proposalComments: {
    method: "GET",
    path: "/api/v1/proposals/:number/comments",
    role: "viewer",
    tokenScope: "read",
    grantAware: true,
    status: 200,
    request: { params: ProposalParams },
    response: ProposalCommentsResponse,
    errors: ["proposal_not_found"],
  },
  /**
   * Creates proposal `proposal/<n>` against `main` or a scenario, from a change set on
   * `baseCommit` (`CreateProposalRequest`) or from edit operations (`source: "operations"`,
   * `CreateOperationsProposalRequest`: re-planned on the target's current head, a planner's
   * refusal is `invalid_edit`). KeyUsers within their departments (from operations: one
   * department), Experts and admins anywhere (`forbidden`). Refused when the base is not on the
   * target (`invalid_changes`, `base-not-on-target`), the change set is unusable (also a
   * `movedPaths` entry that pairs no deleted path with an upsert of a new path:
   * `invalid-moved-path`), or it introduces errors (inherited ones on moved files and
   * renamed keys don't block). `ref_changed`: from operations, a document's text in `extraChanges` changed on
   * the target since `base`, so nothing is overwritten unasked (#568).
   */
  createProposal: {
    method: "POST",
    path: "/api/v1/proposals",
    role: "keyuser",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { body: CreateProposalBody },
    response: ProposalSummary,
    errors: [
      "ref_not_found",
      "ref_changed",
      "invalid_changes",
      "compile_errors",
      "invalid_edit",
      "conflict",
    ],
  },
  /**
   * Adds a commit to an open proposal: its author within scope, or an Expert or admin. CAS on
   * `expectedHead` (`proposal_changed`); the write gate, `renamedKeys` and `movedPaths` as on
   * create. The commit is a change set
   * (`CommitToProposalRequest`) or edit operations (`source: "operations"`,
   * `CommitOperationsToProposalRequest`: planned on `expectedHead`, a planner's refusal is
   * `invalid_edit`; a KeyUser's proposal stays in one department, `forbidden`; `extraChanges`
   * authorized and stored as `extraPaths`). A branch that is
   * gone together with the head commit (a partial restore) is `proposal_head_missing`.
   */
  commitToProposal: {
    method: "POST",
    path: "/api/v1/proposals/:number/commits",
    role: "keyuser",
    tokenScope: "propose",
    once: true,
    status: 200,
    request: { params: ProposalParams, body: CommitToProposalBody },
    response: ProposalSummary,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "invalid_changes",
      "compile_errors",
      "proposal_head_missing",
      "invalid_edit",
    ],
  },
  /**
   * The author closes an open proposal; its head is archived, the branch deleted. Never an
   * interview proposal (`origin: interview`): `forbidden` for everyone, a reviewer declines it
   * (ADR-0023 "Permissions").
   * `proposal_changed`: the branch is gone (only after a crash, until the startup reconcile closes
   * it) or moved while it was deleted; `proposal_head_missing`: the branch is gone together with
   * the head commit (a partial restore), so there is no head to archive; `conflict`
   * (`ProposalArchiveConflictDetails`): its archive ref holds another commit, nothing is written.
   */
  withdrawProposal: {
    method: "POST",
    path: "/api/v1/proposals/:number/withdraw",
    role: "keyuser",
    tokenScope: "propose",
    once: true,
    status: 200,
    request: { params: ProposalParams },
    response: ProposalSummary,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
      "conflict",
    ],
  },
  /**
   * A reviewer closes an open proposal with a reason; its head is archived, the branch deleted. An Expert or
   * admin, or from a session a KeyUser who may merge it (ADR-0051, `forbidden` otherwise).
   * `proposal_changed`, `proposal_head_missing` and `conflict` as on withdraw.
   */
  declineProposal: {
    method: "POST",
    path: "/api/v1/proposals/:number/decline",
    role: "keyuser",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: ProposalParams, body: DeclineProposalRequest },
    response: ProposalSummary,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
      "conflict",
    ],
  },
  /**
   * Adds a comment to an open proposal. `element_not_found`: the `elementKey` anchor is not an
   * element the proposal changes; `proposal_changed`: the anchor cannot be checked because the
   * proposal's branch or a commit it compares is gone (only after a crash, until the startup
   * reconcile closes it); `proposal_head_missing`: the branch is gone and so is the proposal's
   * head commit (a partial restore); `requestsChanges` needs the rights of a merge and is `forbidden` for
   * the proposal's creator. grantAware.
   */
  createComment: {
    method: "POST",
    path: "/api/v1/proposals/:number/comments",
    role: "viewer",
    tokenScope: "propose",
    grantAware: true,
    once: true,
    status: 201,
    request: { params: ProposalParams, body: CreateCommentRequest },
    response: ProposalComment,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "element_not_found",
      "proposal_changed",
      "proposal_head_missing",
    ],
  },
  /** Edits the text of one's own comment on an open proposal (others: `forbidden`). grantAware. */
  editComment: {
    method: "PATCH",
    path: "/api/v1/proposals/:number/comments/:commentId",
    role: "viewer",
    tokenScope: "propose",
    grantAware: true,
    status: 200,
    request: { params: CommentParams, body: EditCommentRequest },
    response: ProposalComment,
    errors: ["proposal_not_found", "proposal_not_open", "comment_not_found"],
  },
  /**
   * Soft-deletes one's own comment on an open proposal; admins delete any (`forbidden` for
   * others). Admins also delete any comment on a merged, declined or withdrawn proposal, for a
   * data-protection request; anyone else's delete there is `proposal_not_open`. An admin's delete
   * on a merged, declined or withdrawn proposal is one `comment-delete` audit event (proposal,
   * comment id, status; never the text), in the delete's transaction. grantAware.
   */
  deleteComment: {
    method: "DELETE",
    path: "/api/v1/proposals/:number/comments/:commentId",
    role: "viewer",
    tokenScope: "propose",
    grantAware: true,
    status: 204,
    request: { params: CommentParams },
    response: NoContent,
    errors: ["proposal_not_found", "proposal_not_open", "comment_not_found"],
  },
  /**
   * Plans edit operations (1-50, ADR-0022) on the ref's head and previews the result: files,
   * semantic diff, introduced and resolved findings, summaries and the `planHash`. Writes
   * nothing. The server authorizes the planned paths (`forbidden` outside the caller's
   * departments); a planner's refusal is `invalid_edit`. A proposal ref's head is read as
   * `commitEdits` reads it, so a form edit's preview answers its commit's codes: a closed
   * proposal has no branch (`ref_not_found`), a branch without an open proposal is
   * `proposal_not_open`, an open proposal whose branch is gone is `proposal_changed`, and
   * `proposal_head_missing` when its head commit is gone too (a partial restore). `extraChanges`
   * are planned and authorized with the operations; an unusable set is `invalid_changes`.
   */
  previewEdits: {
    method: "POST",
    path: "/api/v1/refs/:ref/edits/preview",
    role: "keyuser",
    tokenScope: "read",
    status: 200,
    request: { params: EditTargetParams, body: PreviewEditsRequest },
    response: EditPreview,
    errors: [
      "ref_not_found",
      "invalid_edit",
      "invalid_changes",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
    ],
  },
  /**
   * Re-plans the operations on the current head and commits them, only if the re-plan's
   * `planHash` equals the previewed one; otherwise `ref_changed` with the new preview
   * (`EditsChangedDetails`). Refused for an unusable change set or one that changes nothing
   * (`invalid_changes`, 413) and when the plan introduces errors (`compile_errors`). A lost
   * compare-and-swap re-plans, up to three times, then answers `ref_changed` with the last
   * preview. On a proposal ref the commit is appended to the proposal (ADR-0023): a closed
   * proposal has no branch (`ref_not_found`), a branch without an open proposal is
   * `proposal_not_open`, and a proposal head that keeps moving ends as `proposal_changed`. An open
   * proposal whose branch is gone answers as `commitToProposal`: `proposal_changed`, and
   * `proposal_head_missing` when its head commit is gone too (a partial restore). `extraChanges`
   * are part of the plan and its `planHash`, every path they name is authorized, and on a
   * proposal ref they are stored as the operations' `extraPaths`.
   */
  commitEdits: {
    method: "POST",
    path: "/api/v1/refs/:ref/edits",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: EditTargetParams, body: CommitEditsRequest },
    response: CommitEditsResponse,
    errors: [
      "ref_not_found",
      "ref_changed",
      "invalid_changes",
      "compile_errors",
      "invalid_edit",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
    ],
  },
  /**
   * Commits a change set from the DSL editor or the BPMN modeler onto `main` or a scenario
   * (ADR-0021): one commit by the caller, compare-and-swap on `expectedParent` (`ref_changed`
   * when the branch moved; the client reloads). Experts and admins with the token scope
   * `commit`. Refused for an unusable change set (`invalid_changes`, 413; also a `renamedKeys`
   * pair that is no genuine rename, `invalid-renamed-key`, and a `movedPaths` entry that pairs no
   * deleted path with an upsert of a new path, `invalid-moved-path`) and when it introduces
   * errors (`compile_errors`; inherited ones don't block, also not on a recorded move of a file
   * edited as well). Saves to proposal refs use
   * `commitToProposal`: `:ref` is a `WritableRef`, so a proposal ref is `bad_request` before
   * anything reads it, never `ref_not_found`, and this route answers no proposal codes.
   */
  commitChanges: {
    method: "POST",
    path: "/api/v1/refs/:ref/commits",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 201,
    request: { params: CommitTargetParams, body: CommitChangesRequest },
    response: CommitChangesResponse,
    errors: ["ref_not_found", "ref_changed", "invalid_changes", "compile_errors"],
  },
  // API tokens (ADR-0024): every role manages its own, from a login session only (`tokenScope:
  // none`: a token never lists, creates or revokes tokens). Role mappings (ADR-0008) and the
  // admins' token overview (ADR-0024): admins only, also session only.
  /** The caller's own tokens, oldest first; never the secrets. */
  listApiTokens: {
    method: "GET",
    path: "/api/v1/api-tokens",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    response: ApiTokensResponse,
    errors: [],
  },
  /**
   * Creates a token for the caller, with its secret shown once in the answer. Scopes `[read]` by
   * default; a scope above the caller's role (`allowedTokenScopes`) is `bad_request` with
   * `details { issues, allowed }`.
   */
  createApiToken: {
    method: "POST",
    path: "/api/v1/api-tokens",
    role: "viewer",
    tokenScope: "none",
    status: 201,
    request: { body: CreateApiTokenRequest },
    response: CreatedApiToken,
    errors: [],
  },
  /** Revokes one of the caller's own tokens; another user's token is `not_found`. */
  revokeApiToken: {
    method: "DELETE",
    path: "/api/v1/api-tokens/:id",
    role: "viewer",
    tokenScope: "none",
    status: 204,
    request: { params: ApiTokenParams },
    response: NoContent,
    errors: ["not_found"],
  },
  /** Every role mapping, sorted by group, role and department. Admins only. */
  listRoleMappings: {
    method: "GET",
    path: "/api/v1/admin/role-mappings",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: RoleMappingsResponse,
    errors: [],
  },
  /**
   * Maps an IdP group to a role (a KeyUser mapping with its department). Applies to every user at
   * their next request, with the groups of their last sign-in. A duplicate is `conflict`.
   */
  createRoleMapping: {
    method: "POST",
    path: "/api/v1/admin/role-mappings",
    role: "admin",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { body: CreateRoleMappingRequest },
    response: RoleMapping,
    errors: ["conflict"],
  },
  /** Deletes a role mapping; the users lose its role at their next request. */
  deleteRoleMapping: {
    method: "DELETE",
    path: "/api/v1/admin/role-mappings/:id",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: RoleMappingParams },
    response: NoContent,
    errors: ["not_found"],
  },
  /**
   * Every user's API tokens with their owners, oldest first (ADR-0024: the admins' overview, for
   * offboarding). Admins only, session only.
   */
  listAllApiTokens: {
    method: "GET",
    path: "/api/v1/admin/api-tokens",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: AdminApiTokensResponse,
    errors: [],
  },
  /**
   * Revokes any user's token: it answers 401 from its next request on. Recorded through the audit
   * port. An unknown id is `not_found`.
   */
  revokeAnyApiToken: {
    method: "DELETE",
    path: "/api/v1/admin/api-tokens/:id",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: ApiTokenParams },
    response: NoContent,
    errors: ["not_found"],
  },
  /**
   * Revokes every API token of one user at once (offboarding a leaver): each answers 401 from
   * its next request on, and each revoke is one `token-revoke` audit event. A user without tokens
   * answers `{ revoked: 0 }`; an unknown user is `not_found`. Admins only, session only.
   */
  revokeUserApiTokens: {
    method: "DELETE",
    path: "/api/v1/admin/users/:id/api-tokens",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: UserParams },
    response: RevokeUserApiTokensResponse,
    errors: ["not_found"],
  },
  /**
   * Ends every login session of one user at once (offboarding a leaver): each session's
   * cookie answers 401 from its next request on, so the groups of the person's last sign-in stop
   * counting at once. One `sessions-end` audit event with the count, also when none was open
   * (`{ ended: 0 }`). API tokens stay (`revokeUserApiTokens`); the person can sign in again
   * while the IdP lets them. An unknown user is `not_found`. Admins only, session only; an admin
   * who ends their own sessions is signed out too.
   */
  endUserSessions: {
    method: "DELETE",
    path: "/api/v1/admin/users/:id/sessions",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: UserParams },
    response: EndUserSessionsResponse,
    errors: ["not_found"],
  },
  /**
   * One person's access beyond their direct roles and tokens (offboarding): the IdP groups
   * of their last sign-in, the role mappings matching them and how many login sessions are open.
   * An unknown user is `not_found`. Admins only, session only.
   */
  userAccess: {
    method: "GET",
    path: "/api/v1/admin/users/:id/access",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: UserParams },
    response: UserAccess,
    errors: ["not_found"],
  },
  /**
   * Every direct role assignment with its user, and every known user (for the create dialog).
   * Admins only, session only.
   */
  listRoleAssignments: {
    method: "GET",
    path: "/api/v1/admin/role-assignments",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: RoleAssignmentsResponse,
    errors: [],
  },
  /**
   * Gives one user a role directly, whatever their IdP groups (a KeyUser assignment with its
   * department). Applies from the user's next request, also on their API tokens. A duplicate is
   * `conflict`, an unknown user `not_found`. Recorded through the audit port.
   */
  createRoleAssignment: {
    method: "POST",
    path: "/api/v1/admin/role-assignments",
    role: "admin",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { body: CreateRoleAssignmentRequest },
    response: RoleAssignment,
    errors: ["conflict", "not_found"],
  },
  /**
   * Removes a direct role assignment; the user loses its role from their next request, unless a
   * role mapping gives it to them. Recorded through the audit port.
   */
  deleteRoleAssignment: {
    method: "DELETE",
    path: "/api/v1/admin/role-assignments/:id",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: RoleAssignmentParams },
    response: NoContent,
    errors: ["not_found"],
  },
  /**
   * What merging the proposal would change on the current target head (ADR-0023 "Merge"): both
   * heads, the merge base, staleness, the merge-tree conflicts, the files, the semantic diff and
   * the diagnostics delta of the merge result against the target head (on conflicts: of the head
   * against the merge base), the names, and the merge check `canMerge`. Closed proposals render
   * from their archived head. ETag over status, both heads and the engine version. grantAware.
   * A proposal whose head commit is not in the repository (after a partial restore) answers
   * `proposal_head_missing`.
   */
  proposalReview: {
    method: "GET",
    path: "/api/v1/proposals/:number/review",
    role: "viewer",
    tokenScope: "read",
    grantAware: true,
    status: 200,
    request: { params: ProposalParams },
    response: ProposalReview,
    errors: ["proposal_not_found", "proposal_head_missing"],
  },
  /**
   * The caller's proposal activity (in-app notifications, ADR-0023): how many proposals wait for
   * their review (Experts and admins; 0 below) and how many of their own have news. Cheap enough
   * to poll. A grant-only principal counts only its own grant's proposals. grantAware.
   */
  proposalActivity: {
    method: "GET",
    path: "/api/v1/proposals/activity",
    role: "viewer",
    tokenScope: "read",
    grantAware: true,
    status: 200,
    response: ProposalActivity,
    errors: [],
  },
  /**
   * The audit log (ADR-0021, ADR-0024): ref updates, token, role-mapping and role-assignment
   * changes, proposal redactions, sessions ends and admin comment deletes, newest first, with the
   * actors' display names; filters and cursor paging in `AuditQuery`. Admins only, session only (a
   * token never reads the audit log). No IP addresses are stored.
   */
  listAuditEvents: {
    method: "GET",
    path: "/api/v1/admin/audit",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { query: AuditQuery },
    response: AuditEventsResponse,
    errors: [],
  },
  /**
   * The people the audit log's PERSON filter offers: id and display name of every user,
   * and of every actor of a stored event who no longer exists (`deleted`), sorted by name.
   * Admins only, session only, like the audit log itself.
   */
  listAuditUsers: {
    method: "GET",
    path: "/api/v1/admin/users",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: AuditUsersResponse,
    errors: [],
  },
  /**
   * Sends a staged upload for review (ADR-0021: KeyUsers always propose): onto `main` or a
   * scenario a new proposal with origin `upload` on the staged base (stale if the branch moved
   * since; never `ref_changed`), onto a proposal ref one more commit with compare-and-swap on the
   * staged head (`proposal_changed`; `proposal_head_missing` when the proposal's branch is gone
   * together with its head commit, a partial restore). The staged compile is reused.
   * Refused with errors (`compile_errors`), without changes (`invalid_upload` `no-changes`) and
   * outside the caller's scope (`forbidden`).
   */
  proposeUpload: {
    method: "POST",
    path: "/api/v1/refs/:ref/uploads/:uploadId/propose",
    role: "keyuser",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { params: ProposeUploadParams, body: ProposeUploadRequest },
    response: ProposalSummary,
    errors: [
      "upload_not_found",
      "ref_not_found",
      "compile_errors",
      "invalid_upload",
      "invalid_changes",
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
    ],
  },
  /**
   * Merges an open proposal into its target (ADR-0023 "Merge"): a merge commit by the caller with
   * the parents [target head, proposal head] and the trailers `C4visual-Proposal: <n>` and
   * `C4visual-Origin: merge`; then the head is archived and the branch deleted. Compare-and-swap
   * on both reviewed heads: `proposal_changed` or `ref_changed` when either moved (nothing
   * retries). Refused on conflicts (`merge_conflict`, `MergeConflictDetails`), when the merge
   * result introduces errors against the target head (`compile_errors`), and when the target
   * already holds the proposal head (`invalid_changes`, `no-changes`). A branch that is gone
   * together with the head commit (a partial restore) is `proposal_head_missing`; an archive ref
   * that holds another commit is `conflict` (`ProposalArchiveConflictDetails`), before the target
   * moves. An Expert or admin, or from a session a KeyUser when it changes nothing but documents of a department of
   * theirs (ADR-0051, `ProposalApproval`; `forbidden` with `expertsOnly` or `department` otherwise).
   */
  mergeProposal: {
    method: "POST",
    path: "/api/v1/proposals/:number/merge",
    role: "keyuser",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: ProposalParams, body: MergeProposalRequest },
    response: MergeProposalResponse,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "compile_errors",
      "invalid_changes",
      "proposal_head_missing",
      "conflict",
    ],
  },
  /**
   * What a counter-change of a merged proposal would change on its target now ("Gegenänderung
   * vorschlagen", ADR-0023 update 2026-11-15): the revert of the merge commit's
   * first-parent diff laid onto the target's current head, as files or as conflicting paths, and
   * an open counter-change. Moves no ref, so the token scope is `read`; Experts and admins over
   * REST only. `proposal_not_found`; `proposal_open` (`CounterChangeOpenDetails`): the proposal
   * is still open; `invalid_changes` (`no-changes`): it was declined or withdrawn,
   * (`base-not-on-target`): its merge commit is not on the target's history; `ref_not_found`: its
   * target is gone; `proposal_head_missing`: its merge commit is gone (a partial restore).
   */
  previewCounterChange: {
    method: "GET",
    path: "/api/v1/proposals/:number/counter-change",
    role: "expert",
    tokenScope: "read",
    status: 200,
    request: { params: ProposalParams },
    response: CounterChangePreview,
    errors: [
      "proposal_not_found",
      "proposal_open",
      "invalid_changes",
      "ref_not_found",
      "proposal_head_missing",
    ],
  },
  /**
   * "Gegenänderung vorschlagen" (ADR-0023 update 2026-11-15): a new proposal `proposal/<n>`
   * on the target's current head whose one commit takes back what the merge of the merged
   * proposal brought in, origin `review` (set by the server), `counters` naming the original. It
   * goes through the one write path as `createProposal` does (limits, `authorizeChange`, the
   * gate); the original stays as it was. Experts and admins over REST with the token scope
   * `propose`. Refused, nothing created: `ref_changed` (`{ expected, actual }`): the target head
   * is no longer `expectedTargetHead`; `merge_conflict` (`MergeConflictDetails`): later changes
   * on the target touched the same lines or the same `.bpmn`; `proposal_open`
   * (`CounterChangeOpenDetails`): a counter-change of it is open, or it is open itself;
   * `invalid_changes` (`no-changes`): the target holds none of the merge any more, or it was never
   * merged, (`base-not-on-target`) as for the preview; `compile_errors` (`introduced`): taking it
   * back brings new errors; `ref_not_found`, `proposal_not_found`, `proposal_head_missing` as
   * for the preview.
   */
  createCounterChange: {
    method: "POST",
    path: "/api/v1/proposals/:number/counter-change",
    role: "expert",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { params: ProposalParams, body: CreateCounterChangeRequest },
    response: ProposalSummary,
    errors: [
      "proposal_not_found",
      "proposal_open",
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "invalid_changes",
      "compile_errors",
      "payload_too_large",
      "proposal_head_missing",
    ],
  },
  /**
   * Brings a stale proposal up to date (ADR-0023 "Refresh and scope"): a merge commit on the
   * proposal branch by the caller with the parents [proposal head, target head] and the trailer
   * `C4visual-Origin: merge`; no rebase. The proposal's base becomes the target head.
   * Compare-and-swap on both heads (`proposal_changed`, `ref_changed`; nothing retries). Without
   * resolutions: the proposal's author in scope, or an Expert, with the `propose` scope; a
   * conflicted merge is `merge_conflict` (`MergeConflictDetails`). With `resolutions` (one per
   * conflicted path, `invalid_resolution` otherwise): Experts and admins with the `commit` scope
   * only (the handler refuses a token without it: 403 `details.scope`). Refused when there is
   * nothing to bring in (`invalid_changes` `up-to-date`) and when the result introduces errors
   * that neither the proposal head nor the target head has (`compile_errors`). A branch that is
   * gone together with the head commit (a partial restore) is `proposal_head_missing`.
   */
  refreshProposal: {
    method: "POST",
    path: "/api/v1/proposals/:number/refresh",
    role: "keyuser",
    tokenScope: "propose",
    once: true,
    status: 200,
    request: { params: ProposalParams, body: RefreshProposalRequest },
    response: RefreshProposalResponse,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "invalid_resolution",
      "compile_errors",
      "invalid_changes",
      "proposal_head_missing",
    ],
  },
  /**
   * The gate's verdict on a refresh before it is sent: the refresh's checks on the same
   * body (both heads, compare-and-swap; the resolutions as `refreshProposal` checks them) and the
   * "no new errors" gate on the merge result, answered as `RefreshPreview` instead of refused as
   * `compile_errors`. Writes nothing, so the token scope is `read` (as `previewEdits`); the role
   * rights are the refresh's (resolutions: Experts and admins). A conflicted merge without
   * resolutions is `merge_conflict`.
   */
  previewRefresh: {
    method: "POST",
    path: "/api/v1/proposals/:number/refresh/preview",
    role: "keyuser",
    tokenScope: "read",
    status: 200,
    request: { params: ProposalParams, body: PreviewRefreshRequest },
    response: RefreshPreview,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "invalid_resolution",
      "invalid_changes",
      "proposal_head_missing",
    ],
  },
  /**
   * What a refresh of the open proposal onto its target's current head conflicts on: per path the
   * kind, the merge base's, the proposal's and the target's text and git's merge with conflict
   * markers, plus both heads for the refresh's compare-and-swap. `[]` when it merges cleanly.
   * Every role reads it; resolving is for Experts (`refreshProposal`). `proposal_changed`: the
   * branch is gone; `proposal_head_missing`: so is the head commit (a partial restore).
   * ETag over both heads. grantAware.
   */
  proposalConflicts: {
    method: "GET",
    path: "/api/v1/proposals/:number/conflicts",
    role: "viewer",
    tokenScope: "read",
    grantAware: true,
    status: 200,
    request: { params: ProposalParams },
    response: ProposalConflicts,
    errors: [
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "ref_not_found",
      "proposal_head_missing",
    ],
  },
  /**
   * Redacts texts of a merged, declined or withdrawn proposal for a data-protection request:
   * each named field (`title`, `description`, the decline `reason`, also in the timeline)
   * becomes `PROPOSAL_REDACTED_TEXT` and is listed in `redacted`; an empty or already redacted one
   * stays as it is. One `proposal-redact` audit event names the fields that changed, never their
   * text. An open proposal is `proposal_open`. Git commit messages are not rewritten. Admins
   * only, session only.
   */
  redactProposal: {
    method: "POST",
    path: "/api/v1/proposals/:number/redact",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: ProposalParams, body: RedactProposalRequest },
    response: ProposalSummary,
    errors: ["proposal_not_found", "proposal_open"],
  },
  /**
   * Changes an open proposal's title, description or both (ADR-0023 "Permissions"): its
   * author, or an Expert or admin; anyone else is `forbidden` (`role`), also the participant of an
   * interview proposal (reviewers only, ADR-0017). A text left out stays; the title is the
   * default subject of the merge commit. One `proposal-edit` audit event names the texts that
   * changed, never their text; nothing changed, no event. A closed proposal is
   * `proposal_not_open`, so a redacted text never changes.
   */
  editProposal: {
    method: "PATCH",
    path: "/api/v1/proposals/:number",
    role: "keyuser",
    tokenScope: "propose",
    status: 200,
    request: { params: ProposalParams, body: EditProposalRequest },
    response: ProposalSummary,
    errors: ["proposal_not_found", "proposal_not_open"],
  },
  /** Session-only configuration; remains reachable while AI is disabled or missing its key. */
  aiSettings: {
    method: "GET",
    path: "/api/v1/admin/ai",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: AiSettingsResponse,
    errors: [],
  },
  updateAiSettings: {
    method: "PUT",
    path: "/api/v1/admin/ai",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: UpdateAiSettingsRequest },
    response: AiSettingsResponse,
    errors: ["changed_meanwhile"],
  },
  /**
   * "Verbindung prüfen": one token-count request to the provider with the configured key,
   * the body's model and effort, and the answer as an `AiConnectionOutcome`; no output tokens, no
   * interview budget. At most one provider request per `AI_CONNECTION_CHECK_INTERVAL_SECONDS`
   * (`throttled` before that). One `ai-connection-check` audit event per check that ran (actor,
   * time, outcome; never the key or a provider text). Admins only, session only.
   */
  checkAiConnection: {
    method: "POST",
    path: "/api/v1/admin/ai/check",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: AiConnectionCheckRequest },
    response: AiConnectionCheckResponse,
    errors: [],
  },
  /**
   * The interview's project briefing (ADR-0017, update 2026-11-16): the current version and the
   * kept history. Admins only, session only; the interview itself reads it on the server only.
   */
  interviewBriefing: {
    method: "GET",
    path: "/api/v1/admin/ai/briefing",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: InterviewBriefingResponse,
    errors: [],
  },
  /** One kept version with its texts (`not_found`: never saved, or no longer kept). */
  interviewBriefingVersion: {
    method: "GET",
    path: "/api/v1/admin/ai/briefing/versions/:version",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewBriefingVersionParams },
    response: InterviewBriefingVersion,
    errors: ["not_found"],
  },
  /**
   * Saves the briefing and the department notes as a new version, unless they equal the current
   * one. One `interview-briefing-change` audit event per new version, never with its text. New
   * interviews use it from their first answer; a running interview keeps the one it started with.
   */
  updateInterviewBriefing: {
    method: "PUT",
    path: "/api/v1/admin/ai/briefing",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: UpdateInterviewBriefingRequest },
    response: InterviewBriefingResponse,
    errors: ["conflict"],
  },
  /** Saves a copy of a kept version as the new current one (`restoredFrom`); `conflict`: another one than `replaces` is current. */
  restoreInterviewBriefing: {
    method: "POST",
    path: "/api/v1/admin/ai/briefing/versions/:version/restore",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewBriefingVersionParams, query: ReplaceInterviewBriefingQuery },
    response: InterviewBriefingResponse,
    errors: ["not_found", "conflict"],
  },
  /** Empties the briefing and every note as a new version; the history stays. `conflict`: another version than `replaces` is current. */
  resetInterviewBriefing: {
    method: "DELETE",
    path: "/api/v1/admin/ai/briefing",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { query: ReplaceInterviewBriefingQuery },
    response: InterviewBriefingResponse,
    errors: ["conflict"],
  },
  /**
   * The push mirror's status (ADR-0031): whether it is configured, the target URL, the
   * state, the last attempt, success and sanitised error, and the refs of the last success. Never
   * a token. Admins only, session only (a token gets 403 `session_required`), as the AI settings.
   */
  mirrorStatus: {
    method: "GET",
    path: "/api/v1/admin/mirror",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: MirrorStatusResponse,
    errors: [],
  },
  /**
   * The support file for whoever helps with a problem (ADR-0056): put together anew with each call and kept nowhere. The server log says who asked. Admins only, session
   * only.
   */
  makeSupportFile: {
    method: "POST",
    path: "/api/v1/admin/support-file",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: SupportFileResponse,
    errors: [],
  },
  /**
   * "Jetzt spiegeln": cancels a backoff wait and starts a push (right after a running one), then
   * answers at once with the status (`running`); the page reads `mirrorStatus` until it ended.
   * One `mirror-sync` audit event (actor and time, no URL, token or error text). `conflict`: the
   * mirror is off (not configured); nothing is audited. Admins only, session only.
   */
  syncMirror: {
    method: "POST",
    path: "/api/v1/admin/mirror/sync",
    role: "admin",
    tokenScope: "none",
    once: true,
    status: 200,
    response: MirrorStatusResponse,
    errors: ["conflict"],
  },
  /**
   * The knowledge container (ADR-0053 §3): whether it is there, its version, its open jobs and the last self-test.
   * Never the credential. Admins only, session only, as the mirror's status.
   */
  knowledgeContainer: {
    method: "GET",
    path: "/api/v1/admin/knowledge-container",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: KnowledgeContainerResponse,
    errors: [],
  },
  /**
   * „Selbsttest starten“: a job that travels the whole way to the container and back. One at a time: while one waits
   * or runs, nothing new starts. `conflict`: the container is not connected. Admins only, session only.
   */
  startKnowledgeSelfTest: {
    method: "POST",
    path: "/api/v1/admin/knowledge-container/self-test",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: KnowledgeContainerResponse,
    errors: ["conflict"],
  },
  /** How far the index of the search in the knowledge base is (#665). Admins only, session only. */
  knowledgeIndex: {
    method: "GET",
    path: "/api/v1/admin/knowledge-index",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: KnowledgeIndexResponse,
    errors: [],
  },
  /** „Suche neu aufbauen“: throws the index away and makes it again. Until it is there, searches find less and say so. */
  rebuildKnowledgeIndex: {
    method: "POST",
    path: "/api/v1/admin/knowledge-index/rebuild",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: KnowledgeIndexResponse,
    errors: [],
  },
  /**
   * Email notifications (ADR-0036): whether they are configured, the SMTP host and the
   * sender, how many notifications wait in the outbox, and the last success and failure. Never a
   * credential or a recipient's address. Admins only, session only, as the mirror's status.
   */
  mailStatus: {
    method: "GET",
    path: "/api/v1/admin/mail",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: MailStatusResponse,
    errors: [],
  },
  /**
   * "Testmail an mich senden": sends one mail to the calling admin's own address from sign-in and
   * answers whether the SMTP server took it (`sent`), with its sanitised message when not. One
   * `mail-test` audit event (actor and time, no address). `conflict`: mail is off, or the
   * caller's account has no email address; nothing is sent or audited then. Takes no input: the
   * recipient is always the caller. Admins only, session only.
   */
  sendTestMail: {
    method: "POST",
    path: "/api/v1/admin/mail/test",
    role: "admin",
    tokenScope: "none",
    once: true,
    status: 200,
    response: TestMailResponse,
    errors: ["conflict"],
  },
  createInterviewInvitation: {
    method: "POST",
    path: "/api/v1/interview-invitations",
    role: "expert",
    tokenScope: "none",
    status: 201,
    request: { body: CreateInterviewInvitationRequest },
    response: InterviewInvitationResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  listInterviewInvitations: {
    method: "GET",
    path: "/api/v1/interview-invitations",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { query: InterviewListQuery },
    response: InterviewInvitationsResponse,
    errors: [],
  },
  createPendingInterviewInvitation: {
    method: "POST",
    path: "/api/v1/interview-invitations/pending",
    role: "expert",
    tokenScope: "none",
    status: 201,
    request: { body: CreatePendingInterviewInvitationRequest },
    response: PendingInterviewInvitationResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  listPendingInterviewInvitations: {
    method: "GET",
    path: "/api/v1/interview-invitations/pending",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { query: InterviewListQuery },
    response: PendingInterviewInvitationsResponse,
    errors: [],
  },
  revokePendingInterviewInvitation: {
    method: "DELETE",
    path: "/api/v1/interview-invitations/pending/:id",
    role: "expert",
    tokenScope: "none",
    status: 204,
    request: { params: InterviewParams },
    response: NoContent,
    errors: ["not_found"],
  },
  listInterviewKnownUsers: {
    method: "GET",
    path: "/api/v1/interview-invitations/users",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { query: InterviewListQuery },
    response: InterviewKnownUsersResponse,
    errors: [],
  },
  startOwnInterview: {
    method: "POST",
    path: "/api/v1/interviews",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { body: StartOwnInterviewRequest },
    response: OwnInterviewResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  interviewDocumentChoices: {
    method: "GET",
    path: "/api/v1/interviews/documents",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { query: InterviewDocumentChoicesQuery },
    response: InterviewDocumentChoicesResponse,
    errors: ["not_found"],
  },
  myInterviews: {
    method: "GET",
    path: "/api/v1/interviews",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { query: InterviewListQuery },
    response: InterviewInvitationsResponse,
    errors: [],
  },
  interviewParticipation: {
    method: "GET",
    path: "/api/v1/interviews/:id/participation",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: InterviewInvitation,
    errors: ["not_found"],
  },
  cancelInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/cancel",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: InterviewInvitation,
    errors: ["not_found", "conflict"],
    grantAware: true,
  },
  interviewTurn: {
    method: "POST",
    path: "/api/v1/interviews/:id/turn",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: InterviewTurnRequest },
    // A text/event-stream response carries one InterviewStreamEvent per data frame.
    response: InterviewStreamEvent,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  interviewSession: {
    method: "GET",
    path: "/api/v1/interviews/:id",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: InterviewSessionResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  beginInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/begin",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: BeginInterviewRequest },
    response: InterviewSessionResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  acquireInterviewWriter: {
    method: "POST",
    path: "/api/v1/interviews/:id/writer",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: AcquireInterviewWriterRequest },
    response: InterviewWriterResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  heartbeatInterviewWriter: {
    method: "POST",
    path: "/api/v1/interviews/:id/heartbeat",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: InterviewWriterRequest },
    response: InterviewHeartbeatResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  pauseInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/pause",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: InterviewWriterRequest },
    response: InterviewSessionResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  resumeInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/resume",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: InterviewWriterRequest },
    response: InterviewSessionResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  myInterviewProposals: {
    method: "GET",
    path: "/api/v1/interview-proposals",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { query: ProposalsQuery },
    response: ProposalsResponse,
    errors: ["service_unavailable"],
  },
  interviewProposal: {
    method: "GET",
    path: "/api/v1/interviews/:id/proposal",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: ProposalDetail,
    errors: ["not_found", "proposal_not_found", "service_unavailable"],
  },
  interviewProposalReview: {
    method: "GET",
    path: "/api/v1/interviews/:id/proposal/review",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: ProposalReview,
    errors: ["not_found", "proposal_not_found", "proposal_head_missing", "service_unavailable"],
  },
  proposalInterview: {
    method: "GET",
    path: "/api/v1/proposals/:number/interview",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: ProposalParams },
    response: InterviewProposalReview,
    errors: ["proposal_not_found", "service_unavailable"],
  },
  interviewProposalComments: {
    method: "GET",
    path: "/api/v1/interviews/:id/proposal/comments",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: ProposalCommentsResponse,
    errors: ["not_found", "proposal_not_found", "service_unavailable"],
  },
  createInterviewProposalComment: {
    method: "POST",
    path: "/api/v1/interviews/:id/proposal/comments",
    role: "authenticated",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { params: InterviewParams, body: CreateInterviewProposalCommentRequest },
    response: ProposalComment,
    errors: ["not_found", "proposal_not_found", "proposal_not_open", "service_unavailable"],
  },
  revokeInterviewProposalAccess: {
    method: "POST",
    path: "/api/v1/interviews/:id/proposal-access/revoke",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: RevokedInterviewProposalAccess,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  acquireInterviewReviewWriter: {
    method: "POST",
    path: "/api/v1/interviews/:id/review/writer",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: AcquireInterviewWriterRequest },
    response: InterviewWriterResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  prepareInterviewConfirmation: {
    method: "POST",
    path: "/api/v1/interviews/:id/confirmation/prepare",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: PrepareInterviewConfirmationRequest },
    response: InterviewConfirmation,
    errors: [
      "not_found",
      "conflict",
      "invalid_edit",
      "compile_errors",
      "invalid_changes",
      "service_unavailable",
    ],
  },
  confirmInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/confirmation",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: ConfirmInterviewRequest },
    response: InterviewConfirmation,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  reopenInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/confirmation/reopen",
    role: "authenticated",
    tokenScope: "none",
    status: 204,
    request: { params: InterviewParams, body: ReopenInterviewRequest },
    response: NoContent,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  submitInterview: {
    method: "POST",
    path: "/api/v1/interviews/:id/submit",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: SubmitInterviewRequest },
    response: InterviewSubmission,
    errors: [
      "not_found",
      "conflict",
      "invalid_edit",
      "compile_errors",
      "invalid_changes",
      "service_unavailable",
    ],
  },
  interviewSubmission: {
    method: "GET",
    path: "/api/v1/interviews/:id/submission",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: InterviewSubmission,
    errors: ["not_found", "conflict", "service_unavailable"],
  },
  interviewDraftPreview: {
    method: "GET",
    path: "/api/v1/interviews/:id/draft",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams },
    response: InterviewDraftResponse,
    errors: ["not_found", "conflict", "service_unavailable"],
    grantAware: true,
  },
  correctInterviewDraft: {
    method: "POST",
    path: "/api/v1/interviews/:id/draft",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: CorrectInterviewDraftRequest },
    response: InterviewDraftResponse,
    errors: [
      "not_found",
      "conflict",
      "invalid_edit",
      "compile_errors",
      "invalid_changes",
      "service_unavailable",
    ],
    grantAware: true,
  },
  setInterviewProcess: {
    method: "POST",
    path: "/api/v1/interviews/:id/draft/process",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: InterviewParams, body: SetInterviewProcessRequest },
    response: InterviewDraftResponse,
    errors: [
      "not_found",
      "conflict",
      "invalid_edit",
      "compile_errors",
      "invalid_changes",
      "service_unavailable",
    ],
    grantAware: true,
  },
  /**
   * Creates the Soll scenario `scenario/<name>` at the commit of `from` (`main`, a scenario or a
   * snapshot's tagged commit), without git (ADR-0004, ADR-0008). Experts and admins with the
   * token scope `commit` (ADR-0024), over REST only: MCP and the interview never create refs
   * (ADR-0013). Writes no content, so no gate runs; the server audits it with the origin `ref`.
   * `ref_not_found`: `from` does not exist; `conflict`: `scenario/<name>` exists already;
   * `unrelated_histories`: `from` shares no history with `main` (the push rule).
   */
  createScenario: {
    method: "POST",
    path: "/api/v1/scenarios",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 201,
    request: { body: CreateScenarioRequest },
    response: RefInfo,
    errors: ["ref_not_found", "conflict", "unrelated_histories"],
  },
  /** Private archive metadata, separate from normal refs and Git advertisements. */
  archivedScenarios: {
    method: "GET",
    path: "/api/v1/scenarios/archived",
    role: "expert",
    tokenScope: "read",
    status: 200,
    response: ArchivedScenariosResponse,
    errors: [],
  },
  /** Recreate only the original absent name, with exact source-object CAS and a ref audit. */
  restoreScenario: {
    method: "POST",
    path: "/api/v1/scenarios/:slug/restore",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 201,
    request: { params: ScenarioParams, body: RestoreScenarioRequest },
    response: RefInfo,
    errors: ["ref_not_found", "ref_changed", "conflict", "ref_busy", "unrelated_histories"],
  },
  /**
   * Archives the scenario `scenario/<slug>` (ADR-0004 update 2026-11-11, ADR-0008): its head
   * is kept under `refs/archive/scenario/<slug>` (`<slug>.<n>` for a slug archived again)
   * and the branch is deleted, both with compare-and-swap in one step, so the ref list and git
   * clones no longer show it while its history stays. Experts and admins with the token scope `commit`, over REST only (MCP and the
   * interview manage no refs, ADR-0013). Writes no content, so no gate runs; audited with the
   * origin `ref`. `ref_not_found`: no such scenario; `proposal_open`: open proposals target it
   * (`ScenarioProposalsOpenDetails`); `ref_changed`: it moved meanwhile (`{ expected, actual }`);
   * `conflict`: the archive name it picked was taken by another commit meanwhile (`{ ref }`);
   * `ref_busy`: a git push registering proposals for it held it longer than the archive waits
   * (`ScenarioBusyDetails`), nothing changed and a retry after `retryAfterSeconds` helps.
   */
  archiveScenario: {
    method: "POST",
    path: "/api/v1/scenarios/:slug/archive",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: ScenarioParams },
    response: ArchivedScenario,
    errors: ["ref_not_found", "proposal_open", "ref_changed", "conflict", "ref_busy"],
  },
  /**
   * Takes a snapshot (ADR-0004): the annotated tag `snapshot/<name>` on the head of `ref`
   * (`main` or a scenario; a proposal, a snapshot or a commit id is `bad_request`), the caller as
   * tagger, the note in the tag message. Experts and admins over REST (`authorizeChange`: a
   * `commit` onto `ref`). Create-only: an existing `snapshot/<name>` is `conflict` with
   * `details.ref`, a missing branch `ref_not_found`. Audited with the origin `ref`. No route moves
   * or deletes a snapshot. Answers the new snapshot as `GET /api/v1/refs` lists it.
   */
  createSnapshot: {
    method: "POST",
    path: "/api/v1/snapshots",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 201,
    request: { body: CreateSnapshotRequest },
    response: RefInfo,
    errors: ["ref_not_found", "conflict"],
  },
  /**
   * The semantic diff of two refs: `fork` (the default) compares the merge
   * base of `base` and `head` with `head`, `direct` the two as given. From the compile cache by
   * commit, so a repeated call compiles nothing; a key the app renamed between the two (its
   * `C4visual-Renamed-Key` trailers) is one changed element. Readable by every role, like the
   * models. `ref_not_found`: `base` or `head` does not exist (`details.ref`);
   * `unrelated_histories`: `fork` mode, and the two share no history.
   */
  compare: {
    method: "GET",
    path: "/api/v1/compare",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { query: CompareQuery },
    response: CompareResponse,
    errors: ["ref_not_found", "unrelated_histories"],
  },
  /**
   * The documents that the change between two refs touches, with the reasons, and how far each is (#574): the same versions
   * as `compare` with the same query. A proposal is compared with its target.
   */
  affectedDocuments: {
    method: "GET",
    path: "/api/v1/compare/documents",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { query: CompareQuery },
    response: AffectedDocumentsResponse,
    errors: ["ref_not_found", "unrelated_histories"],
  },
  /**
   * The company branding: name, logo URL and accent from the server's environment
   * (`C4V_BRAND_*`), validated at startup; each `null` when unset. Public, so the sign-in page
   * shows the brand too; it holds nothing the environment did not publish on purpose. The logo
   * itself comes from `BRAND_LOGO_PATH` on the app's own origin. No severity colours.
   */
  branding: {
    method: "GET",
    path: "/api/v1/branding",
    role: "public",
    tokenScope: "none",
    status: 200,
    response: BrandingResponse,
    errors: [],
  },
  /**
   * What refreshing the scenario `scenario/<slug>` from the source's current head would conflict
   * on (ADR-0023 update 2026-11-12; the source `from`, `main` when absent or another
   * scenario), for the dialog of "Aus main aktualisieren": both heads for the refresh's
   * compare-and-swap, per conflicted path the merge base's, the scenario's and the source's text
   * and git's merge with markers, and the files each side changed. `conflicts` is `[]` when the
   * merge is clean or the source brings nothing in. Experts and admins over REST, like the
   * refresh (KeyUsers, viewers and grant-only principals: 403); it writes nothing, so the token
   * scope is `read`. `ref_not_found`: no such scenario, or no source.
   */
  scenarioConflicts: {
    method: "GET",
    path: "/api/v1/scenarios/:slug/refresh",
    role: "expert",
    tokenScope: "read",
    status: 200,
    request: { params: ScenarioParams, query: ScenarioRefreshQuery },
    response: ScenarioConflicts,
    errors: ["ref_not_found"],
  },
  /**
   * The gate's verdict on a scenario refresh before it is sent: the refresh's checks on
   * the same body (both heads, compare-and-swap; the resolutions as `refreshScenario` checks them)
   * and its gate on the merge result (an error blocks only when new against both heads),
   * answered as `ScenarioRefreshPreview` instead of refused as `compile_errors`. Experts and
   * admins over REST; writes nothing, so the token scope is `read` (as `previewRefresh`).
   */
  previewScenarioRefresh: {
    method: "POST",
    path: "/api/v1/scenarios/:slug/refresh/preview",
    role: "expert",
    tokenScope: "read",
    status: 200,
    request: { params: ScenarioParams, body: PreviewScenarioRefreshRequest },
    response: ScenarioRefreshPreview,
    errors: [
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "invalid_resolution",
      "invalid_changes",
    ],
  },
  /**
   * "Aus main aktualisieren" (ADR-0023 update 2026-11-12, ADR-0004): a merge commit on
   * `scenario/<slug>` by the caller with the parents [scenario head, the source's head] and the
   * trailer `C4visual-Origin: merge`; no rebase, no fast-forward, no `C4visual-Proposal`. The
   * source is `from`: `main` when absent, or another scenario (ADR-0023 update
   * 2026-11-14). Compare-and-swap on both heads (`ref_changed` `{ expected, actual }`;
   * nothing retries). Experts and admins with the token scope `commit`, over REST only (MCP and the
   * interview never refresh a scenario, ADR-0013). Conflicts: without `resolutions`
   * `merge_conflict` (`MergeConflictDetails`), with them one per conflicted path
   * (`invalid_resolution` otherwise: markers refused, a `.bpmn`, a binary file or a symlink takes
   * a side only). Refused when the source brings nothing in (`invalid_changes` `up-to-date`) and
   * when the result introduces an error neither head has (`compile_errors`; ADR-0021 update
   * 2026-11-12 "scenario refresh", no override). Audited with the origin `merge`.
   */
  refreshScenario: {
    method: "POST",
    path: "/api/v1/scenarios/:slug/refresh",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: ScenarioParams, body: RefreshScenarioRequest },
    response: RefreshedScenario,
    errors: [
      "ref_not_found",
      "ref_changed",
      "merge_conflict",
      "invalid_resolution",
      "compile_errors",
      "invalid_changes",
    ],
  },
  /** In which languages the demo company can be loaded here (#1027), for the dialogs of the two loads. */
  demoLanguages: {
    method: "GET",
    path: "/api/v1/admin/demo",
    role: "admin",
    tokenScope: "read",
    status: 200,
    response: DemoLanguagesResponse,
    errors: [],
  },
  /**
   * "Beispielunternehmen laden": loads the demo company onto an empty
   * repository: the predecessor state onto `main`, the snapshot `snapshot/ist-2026-q3`, the golden
   * example onto `main`, the scenario `scenario/soll-2027` and its overlay, each through its own
   * write path (uploads with the gate, the snapshot and scenario services) and audited. Answers
   * the ref list after the load. `conflict` with `DemoRefusedDetails`: a ref exists already
   * (`not-empty`) or a push mirror is configured (`mirror-configured`); nothing is written then.
   * Only these refusals are `conflict`. Every step is checked in memory before the first write,
   * with its write path's code and details: `compile_errors`, `invalid_upload` or
   * `payload_too_large` (the upload limits) write nothing either, nor does `picture_store_full` (the
   * demo's documents bring their pictures). Only a concurrent write can
   * still fail a later step, and the steps before it stay: `ref_changed` (another write moved a
   * ref, or created the snapshot or scenario, while the load ran: `{ ref }` for those) or
   * `ref_not_found` (a step's source vanished). Admins only, over REST.
   */
  loadDemo: {
    method: "POST",
    path: "/api/v1/admin/demo",
    role: "admin",
    tokenScope: "commit",
    once: true,
    status: 201,
    request: { body: LoadDemoRequest },
    response: RefsResponse,
    errors: [
      "conflict",
      "ref_changed",
      "compile_errors",
      "invalid_upload",
      "payload_too_large",
      "picture_store_full",
      "ref_not_found",
    ],
  },
  /**
   * The demo beside real data (ADR-0035): writes the demo company of `loadDemo` as the
   * read-only refs `demo/main` (the golden example on its predecessor state), `demo/ist-2026-q3`
   * (that predecessor state) and `demo/soll-2027` (the scenario with its overlay), below
   * `refs/demo/`, in one ref transaction, all or nothing. The company's own refs stay untouched,
   * a push mirror never sees the demo, and no write path, push or route moves a demo ref. Answers
   * the ref list after the load. `conflict` with `DemoRefsRefusedDetails` (`demo-present`): a demo
   * ref exists already, also when another load created one meanwhile; `picture_store_full`: no room
   * for the demo's pictures. No ref is written then. Admins only, over REST.
   */
  loadDemoRefs: {
    method: "POST",
    path: "/api/v1/admin/demo-refs",
    role: "admin",
    tokenScope: "commit",
    once: true,
    status: 201,
    request: { body: LoadDemoRequest },
    response: RefsResponse,
    errors: ["conflict", "picture_store_full"],
  },
  /**
   * "Als Vorschlag für main" (ADR-0023 update 2026-11-12): a new proposal `proposal/<n>`
   * at the head of `scenario/<slug>`, target `main`, origin `scenario` (set by the server), the
   * row naming the scenario and that head (`ProposalSummary.source`). A copy of the scenario at
   * that moment: fixes go onto the proposal, the scenario stays. Experts and admins over REST with
   * the token scope `propose`; KeyUsers, grant-only principals, MCP and the interview never (403).
   * No gate at creation: the merge gate decides. `ref_not_found`: no such scenario, or no `main`;
   * `ref_changed` (`{ expected, actual }`): the scenario head is no longer the
   * `expectedHead` the dialog showed; `proposal_open`: a proposal made from this scenario is still
   * open (`ScenarioProposalOpenDetails`); `invalid_changes` (`no-changes`): the scenario changes
   * nothing against its merge base with `main` (e.g. right after its proposal was merged);
   * `unrelated_histories`: the scenario shares no history with `main`.
   */
  proposeScenario: {
    method: "POST",
    path: "/api/v1/scenarios/:slug/proposals",
    role: "expert",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { params: ScenarioParams, body: ProposeScenarioRequest },
    response: ProposalSummary,
    errors: [
      "ref_not_found",
      "ref_changed",
      "proposal_open",
      "invalid_changes",
      "unrelated_histories",
    ],
  },
  /**
   * The newest proposal made from the current `scenario/<slug>` (ADR-0023 update
   * 2026-11-12, "Proposals of the current scenario"): the scenario note's "Vorschlag #n für main
   * ist offen." / "Mit Vorschlag #n in main übernommen.". Every role that reads the scenario;
   * not grantAware. `ref_not_found` (`{ ref }`): no such scenario.
   */
  scenarioProposal: {
    method: "GET",
    path: "/api/v1/scenarios/:slug/proposal",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: ScenarioParams },
    response: ScenarioProposalResponse,
    errors: ["ref_not_found"],
  },
  /**
   * "Vorschlag nachziehen" (ADR-0023 update 2026-11-12, "A copy at that moment"): moves
   * the open proposal made from the current `scenario/<slug>` to the scenario head, a
   * fast-forward of `proposal/<n>` (a `committed` event with origin `scenario`, as a fast-forward
   * push records one), compare-and-swap on both heads the Expert saw. Only a fast-forward: when
   * the proposal has commits of its own and the scenario moved too, 409 `proposal_diverged`
   * (`ProposalDivergedDetails`) and nothing moves; there is no merge. Experts and admins over REST
   * with the token scope `propose`, as `proposeScenario`. No gate: the merge gate decides.
   * `ref_not_found` (`{ ref }`): no such scenario; `ref_changed` (`{ expected, actual }`): the
   * scenario head is no longer `expectedHead`; `proposal_not_found`: no open proposal from the
   * current scenario; `proposal_not_open`: it closed before the lock was taken;
   * `proposal_changed`: its head is no longer `expectedProposalHead`; `proposal_head_missing`:
   * its branch and head commit are gone; `invalid_changes` (`no-changes`): the proposal already
   * contains the scenario head.
   */
  followScenarioProposal: {
    method: "POST",
    path: "/api/v1/scenarios/:slug/proposal/follow",
    role: "expert",
    tokenScope: "propose",
    once: true,
    status: 200,
    request: { params: ScenarioParams, body: FollowScenarioProposalRequest },
    response: ProposalSummary,
    errors: [
      "ref_not_found",
      "ref_changed",
      "proposal_not_found",
      "proposal_not_open",
      "proposal_changed",
      "proposal_head_missing",
      "proposal_diverged",
      "invalid_changes",
    ],
  },
  // Import from a spreadsheet (ADR-0032): Experts and admins over REST, onto `main` or a
  // scenario. Not grantAware: interview grants, KeyUsers and viewers get 403; no MCP tool imports.
  // Each request sends the file again (the server is stateless between preview and submit) and
  // answers `invalid_import` (422, `InvalidImportDetails`) for a file it cannot use and 413
  // `payload_too_large` for one over `C4V_UPLOAD_MAX_MB`; while too many others are read, a
  // retryable `service_unavailable`.
  /**
   * Reads the file, matches its rows against the ref's head (by ID, then normalized name among
   * catalog elements), turns them into edit operations and plans them (`ImportPreview`): per row
   * its action (`new`, `changed`, `unchanged`, `skipped`), changes, issues and notes; the plan's
   * `EditPreview` with its `planHash`, or `null` for 0 or more than
   * `IMPORT_LIMITS.maxOperations` operations. A row a planner refuses becomes `planner_failed`
   * and the rest is planned again without it. Writes nothing (token scope `read`).
   */
  previewImport: {
    method: "POST",
    path: "/api/v1/refs/:ref/import/preview",
    role: "expert",
    tokenScope: "read",
    status: 200,
    request: { params: ImportTargetParams, body: PreviewImportRequest },
    response: ImportPreview,
    errors: ["ref_not_found", "invalid_import", "service_unavailable"],
  },
  /**
   * Re-plans the file on the ref's current head and commits it as one commit with the origin
   * `import` (audited), only if the re-plan's `planHash` equals the previewed one; otherwise
   * `ref_changed` with the new preview (`ImportChangedDetails`). Refused with more than
   * `IMPORT_LIMITS.maxOperations` operations (413 `payload_too_large`,
   * `ImportOperationLimitDetails`), with none (`invalid_changes` `no-changes`) and when the plan
   * introduces an error (`compile_errors`, no override). A lost compare-and-swap re-plans, up to
   * three times, then answers `ref_changed` with the last preview.
   */
  commitImport: {
    method: "POST",
    path: "/api/v1/refs/:ref/import",
    role: "expert",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: ImportTargetParams, body: CommitImportRequest },
    response: CommitImportResponse,
    errors: [
      "ref_not_found",
      "ref_changed",
      "invalid_import",
      "invalid_changes",
      "compile_errors",
      "service_unavailable",
    ],
  },
  /**
   * Re-plans the file on the target's current head (`base` on its history) and creates a change
   * proposal `proposal/<n>` onto `:ref` with the origin `import`, without a `planHash` check (an
   * Expert reviews the result), storing the operations and their summaries. Refused as
   * `commitImport` for the operation limit, no operations and an introduced error;
   * `invalid_changes` `base-not-on-target` when `base` is not on the target's history.
   */
  proposeImport: {
    method: "POST",
    path: "/api/v1/refs/:ref/import/proposals",
    role: "expert",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { params: ImportTargetParams, body: ProposeImportRequest },
    response: ProposalSummary,
    errors: [
      "ref_not_found",
      "invalid_import",
      "invalid_changes",
      "compile_errors",
      "service_unavailable",
    ],
  },
  // A department's import of local tools (ADR-0032 update 2026-11-14): KeyUsers and up over
  // REST, the rows of a systems and an interfaces sheet as `local` elements in
  // `departments/<id>/**`, always as a proposal. Not grantAware, no MCP tool. A KeyUser imports
  // into their own departments only (403 `forbidden` `department`); every planned path must lie in
  // the department's folder, for every role (403 `forbidden` `department`, `paths`).
  /**
   * Reads the file, matches its rows against the department's `local` elements on the ref's head
   * (by ID, then normalized name) and plans `addLocalSystem` and `addLocalInterface` for new rows
   * (`ImportPreview`); a row that would change an existing local tool is skipped (`local_changed`).
   * `element_not_found` (`{ element }`): the ref has no such department. Writes nothing.
   */
  previewLocalImport: {
    method: "POST",
    path: "/api/v1/refs/:ref/import/local/preview",
    role: "keyuser",
    tokenScope: "read",
    status: 200,
    request: { params: ImportTargetParams, body: PreviewLocalImportRequest },
    response: ImportPreview,
    errors: ["ref_not_found", "element_not_found", "invalid_import", "service_unavailable"],
  },
  /**
   * Re-plans the file on the target's current head (`base` on its history) and creates a change
   * proposal `proposal/<n>` onto `:ref` with the origin `import`, as `proposeImport` does (the
   * operation limit, no operations, an introduced error).
   */
  proposeLocalImport: {
    method: "POST",
    path: "/api/v1/refs/:ref/import/local/proposals",
    role: "keyuser",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { params: ImportTargetParams, body: ProposeLocalImportRequest },
    response: ProposalSummary,
    errors: [
      "ref_not_found",
      "element_not_found",
      "invalid_import",
      "invalid_changes",
      "compile_errors",
      "service_unavailable",
    ],
  },
  /**
   * The import template, filled from the ref's compiled catalog with IDs, so an
   * unchanged template imports with zero operations: an `.xlsx` with the sheets "Systeme",
   * "Schnittstellen", "Stammdaten" and "Anleitung", or the `.csv` of one content kind. Sheet names,
   * headers and the guide follow `locale`. Answers the file's bytes (`ImportTemplateFile`) as an
   * attachment, for the links "Vorlage herunterladen (.xlsx · .csv)" of the import dialog. Any ref
   * or commit; every reading role over REST, not grantAware, token scope `read`.
   */
  importTemplate: {
    method: "GET",
    path: "/api/v1/refs/:ref/import/template",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: RefParams, query: ImportTemplateQuery },
    response: ImportTemplateFile,
    errors: ["ref_not_found"],
  },
  /**
   * The caller's own preferences: the audience mode, the UI language and the theme as last
   * stored, a field missing when none is. Every signed-in user, also one without a role yet;
   * session only (a token gets 403 `session_required`): they are the app's presentation, not data
   * a CLI or MCP client needs.
   */
  userPreferences: {
    method: "GET",
    path: "/api/v1/me/preferences",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    response: UserPreferences,
    errors: [],
  },
  /**
   * Replaces the caller's preferences as a whole (`UpdateUserPreferencesRequest`: a field left out
   * is cleared) and answers them as stored. Nothing is audited: a preference is no permission and
   * no architecture fact. Session only, as `userPreferences`.
   */
  updateUserPreferences: {
    method: "PUT",
    path: "/api/v1/me/preferences",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    request: { body: UpdateUserPreferencesRequest },
    response: UserPreferences,
    errors: [],
  },
  /**
   * Konto → "Benachrichtigungen" (ADR-0036): whether the server sends notification mails, and the
   * caller's own email address from sign-in. Every signed-in user, their own only; session only,
   * as `userPreferences` (the switches themselves are preferences: `mailReview`, `mailActivity`).
   */
  myMail: {
    method: "GET",
    path: "/api/v1/me/mail",
    role: "authenticated",
    tokenScope: "none",
    status: 200,
    response: MyMailResponse,
    errors: [],
  },
  // MCP sign-in (ADR-0034): the web app's consent page `/oauth/consent`, where the authorization
  // endpoint `GET /oauth/authorize` of C4visual's OAuth 2.1 server sends the browser. Viewer and
  // up (MCP needs viewer), session only: an API token or an OAuth access token never approves a
  // client.
  /**
   * Checks an MCP client's authorization request and answers the consent to show. A request the
   * server refuses (`OAUTH_REFUSALS`: an unknown client, an unregistered redirect URI, a wrong
   * `response_type`, no PKCE, a foreign `resource`, no scope the role allows) is `bad_request`
   * with `OAuthRefusedDetails`, never a redirect to the client; `not_found` while MCP
   * sign-in is off.
   */
  oauthAuthorization: {
    method: "GET",
    path: "/api/v1/oauth/authorization",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { query: OAuthAuthorizationQuery },
    response: OAuthConsent,
    errors: ["not_found"],
  },
  /**
   * The user's decision on the request: `allow` issues an authorization code for the scopes the
   * consent showed and answers the redirect with it; `deny` answers the redirect with
   * `access_denied`. Checks the request again, with the errors of `oauthAuthorization`.
   */
  decideOAuthAuthorization: {
    method: "POST",
    path: "/api/v1/oauth/authorization",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { body: OAuthDecisionRequest },
    response: OAuthRedirect,
    errors: ["not_found"],
  },
  // Sign-in: the server served these before the contract described them. The
  // sign-in page reads the login methods; the OIDC routes are browser navigations.
  /** The login methods of this install, for the sign-in page. */
  authMethods: {
    method: "GET",
    path: "/api/v1/auth/methods",
    role: "public",
    tokenScope: "none",
    status: 200,
    response: AuthMethods,
    errors: [],
  },
  /**
   * Starts an OIDC login (Authorization Code + PKCE): a redirect to the IdP, which comes back to
   * `oidcCallback`. A browser navigation; a failure redirects to the sign-in page
   * (`loginPageHref({ error, returnTo })`, `oidc_unavailable` when discovery failed). 404
   * `oidc_disabled` without OIDC.
   */
  oidcLogin: {
    method: "GET",
    path: "/api/v1/auth/oidc/login",
    role: "public",
    tokenScope: "none",
    status: 302,
    request: { query: OidcLoginQuery },
    response: Redirect,
    errors: ["oidc_disabled"],
  },
  /**
   * Where the IdP sends the browser back (registered at the IdP). Its query is the IdP's
   * authorization response, which the server reads as it came. Starts the session and redirects
   * to the login's `returnTo`; a failure redirects to the sign-in page with `oidc_state`,
   * `oidc_denied` or `oidc_failed` (`OIDC_LOGIN_ERRORS`). 404 `oidc_disabled` without OIDC.
   */
  oidcCallback: {
    method: "GET",
    path: "/api/v1/auth/oidc/callback",
    role: "public",
    tokenScope: "none",
    status: 302,
    response: Redirect,
    errors: ["oidc_disabled"],
  },
  /**
   * The public demo (`C4V_PUBLIC_DEMO`, ADR-0037): starts a session of the shared visitor, a
   * viewer who reads and nothing else, and sets the session cookie. No input and no credentials.
   * A caller whose cookie already holds a live session gets that session described, and no new
   * one. 404 `not_found` when the install is no public demo; 429 `rate_limited` (with
   * `Retry-After`) for more new sessions from one address, or in all, than a minute allows.
   */
  publicDemoSession: {
    method: "POST",
    path: "/api/v1/auth/demo-session",
    role: "public",
    tokenScope: "none",
    status: 200,
    response: Session,
    errors: ["not_found", "rate_limited"],
  },
  // Local accounts (ADR-0038): people an admin creates in the app, for an install without a
  // company login. The admin routes are session only; while `C4V_LOCAL_ACCOUNTS` is off every
  // write answers `local_accounts_disabled`.
  /**
   * Every local account, sorted by user name, with whether local accounts are on (`enabled`,
   * `setting`, `oidc`). The bootstrap admin is not an account and not listed. Admins only.
   */
  listLocalAccounts: {
    method: "GET",
    path: "/api/v1/admin/local-accounts",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: LocalAccountsResponse,
    errors: [],
  },
  /**
   * Creates a local account with its first role (a direct role assignment) and a one-time
   * password the server generates, shown once in the answer. A taken user name (also the
   * bootstrap admin's) is `conflict`. One `local-account` audit event (`create`) and one
   * `role-assignment-create`.
   */
  createLocalAccount: {
    method: "POST",
    path: "/api/v1/admin/local-accounts",
    role: "admin",
    tokenScope: "none",
    status: 201,
    request: { body: CreateLocalAccountRequest },
    response: LocalAccountPassword,
    errors: ["conflict", "local_accounts_disabled", "too_many_attempts"],
  },
  /**
   * "Passwort zurücksetzen": a new one-time password, shown once in the answer, and the person's
   * login sessions end. API tokens stay. An unknown account is `not_found`. The admin's own
   * account is `conflict`: the reset would end the session that asks for it, before the password
   * is read (their own password is `changePassword`).
   */
  resetLocalAccountPassword: {
    method: "POST",
    path: "/api/v1/admin/local-accounts/:id/password",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: LocalAccountParams },
    response: LocalAccountPassword,
    errors: ["not_found", "conflict", "local_accounts_disabled", "too_many_attempts"],
  },
  /**
   * "Deaktivieren": the account cannot sign in any more; its login sessions end and its API
   * tokens and MCP connections are revoked (one `token-revoke` event each). The admin's own
   * account is `conflict`. Disabling a disabled account changes nothing and answers it.
   */
  disableLocalAccount: {
    method: "POST",
    path: "/api/v1/admin/local-accounts/:id/disable",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: LocalAccountParams },
    response: LocalAccount,
    errors: ["not_found", "conflict", "local_accounts_disabled"],
  },
  /** "Aktivieren": a disabled account can sign in again, with the password it had. */
  enableLocalAccount: {
    method: "POST",
    path: "/api/v1/admin/local-accounts/:id/enable",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: LocalAccountParams },
    response: LocalAccount,
    errors: ["not_found", "local_accounts_disabled"],
  },
  /**
   * "Löschen": only an account that never signed in (`lastLoginAt` `null`), with its roles. One
   * that signed in once is `conflict`: it is disabled instead, so the audit log and the authorship
   * of its changes keep their person.
   */
  deleteLocalAccount: {
    method: "DELETE",
    path: "/api/v1/admin/local-accounts/:id",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: LocalAccountParams },
    response: NoContent,
    errors: ["not_found", "conflict", "local_accounts_disabled"],
  },
  /**
   * Konto · "Passwort ändern": the caller's own password, for a local account only (anyone else:
   * `not_found`). A wrong current password is `invalid_credentials`, a new one that breaks the
   * rules `invalid_password`. The caller's other login sessions end; this one stays.
   */
  changePassword: {
    method: "POST",
    path: "/api/v1/account/password",
    role: "authenticated",
    tokenScope: "none",
    status: 204,
    request: { body: ChangePasswordRequest },
    response: NoContent,
    errors: [
      "not_found",
      "invalid_credentials",
      "invalid_password",
      "local_accounts_disabled",
      "too_many_attempts",
    ],
  },
  /**
   * The sign-in of a local account with a new password ("Neues Passwort festlegen", the step
   * after `password_change_required`): checks user name and password like `login`, replaces the
   * password and starts the session. The bootstrap admin's credentials are `invalid_credentials`
   * here: its password is the environment's, and so is every attempt while local accounts are
   * off. In a public demo (ADR-0037) the attempts are limited as those of `login`: 429
   * `rate_limited`. Every install shares the local login's `too_many_attempts` throttle;
   * new-password hashing shares the same bounded queue.
   */
  loginWithNewPassword: {
    method: "POST",
    path: "/api/v1/auth/login/password",
    role: "public",
    tokenScope: "none",
    status: 200,
    request: { body: LoginWithNewPasswordRequest },
    response: Session,
    errors: ["invalid_credentials", "invalid_password", "rate_limited", "too_many_attempts"],
  },
  /**
   * Administration · Arbeitsanweisungen (ADR-0050): which departments are told about missing work
   * instructions. Writes `workInstructionWarnings` of `c4visual.json` on `main` as one commit through the
   * one write path: planned again when `main` moves (`ref_changed` after the last attempt), and the rest
   * of the file stays as written. No `main` is `ref_not_found`, a key that is no department on `main`
   * `element_not_found`, a file the app cannot read `conflict` (`SettingsUnreadableDetails`). Audited as
   * `ref-update`. Admins only; Experts can still edit the file itself.
   */
  setInstructionWarnings: {
    method: "PUT",
    path: "/api/v1/admin/instruction-warnings",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: SetInstructionWarningsRequest },
    response: SetInstructionWarningsResponse,
    errors: [
      "ref_not_found",
      "ref_changed",
      "element_not_found",
      "conflict",
      "invalid_changes",
      "compile_errors",
    ],
  },
  /** Administration · Funktionen (ADR-0055): the areas, and what there is of each. Everybody else reads what is off with the session. */
  areas: {
    method: "GET",
    path: "/api/v1/admin/areas",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: AreasResponse,
    errors: [],
  },
  /** Switches an area off or on for the whole company; `not_found` for one without a switch. It hides, and no other route answers differently because of it but the lists of work. Audited. */
  switchArea: {
    method: "PUT",
    path: "/api/v1/admin/areas/:area",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: AreaParams, body: SwitchAreaRequest },
    response: NoContent,
    errors: ["not_found"],
  },
  /**
   * The colour profiles of „Einfärben nach“ (ADR-0039): the saved ones by name and the company
   * default. Presentation only, so every reading role, also over a token with `read` and the
   * public demo's visitor (ADR-0037); the built-in „Standard“ is not listed.
   */
  listColourProfiles: {
    method: "GET",
    path: "/api/v1/colour-profiles",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    response: ColourProfilesResponse,
    errors: [],
  },
  /**
   * Administration · Farben: saves a new profile (also "Duplizieren": the copy's colours under a
   * new name). A name another profile has (case ignored) or „Standard“ is `conflict`. Audited
   * (`colour-profile`, the name only, never the colours).
   */
  createColourProfile: {
    method: "POST",
    path: "/api/v1/admin/colour-profiles",
    role: "admin",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { body: SaveColourProfileRequest },
    response: ColourProfile,
    errors: ["conflict"],
  },
  /**
   * Writes what somebody changed of a saved profile's name and colours against what they saw (rename, a colour, „Zurücksetzen“ and
   * „Alles auf Standard zurücksetzen“). An unknown profile is `not_found`; `standard` and a name
   * taken are `conflict`; `changed_meanwhile`: somebody else has changed the same (#1047).
   */
  updateColourProfile: {
    method: "PUT",
    path: "/api/v1/admin/colour-profiles/:id",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: ColourProfileParams, body: UpdateColourProfileRequest },
    response: ColourProfile,
    errors: ["not_found", "conflict", "changed_meanwhile"],
  },
  /**
   * Deletes a saved profile; when it was the company default, „Standard“ is the default again.
   * People who picked it see the default. An unknown profile is `not_found`, `standard`
   * `conflict`.
   */
  deleteColourProfile: {
    method: "DELETE",
    path: "/api/v1/admin/colour-profiles/:id",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: ColourProfileParams },
    response: NoContent,
    errors: ["not_found", "conflict"],
  },
  /**
   * "Als Unternehmensstandard festlegen": the profile everyone sees who has not picked one
   * (`standard` for the built-in colours). An unknown profile is `not_found`. Answers the list.
   */
  setDefaultColourProfile: {
    method: "PUT",
    path: "/api/v1/admin/colour-profile-default",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: SetDefaultColourProfileRequest },
    response: ColourProfilesResponse,
    errors: ["not_found"],
  },
  // Knowledge sources (ADR-0053): documentation others wrote. Reading follows the source's answer on AI; everything that
  // changes something is an Expert's in a login session.
  /** The sources of a system and its modules, or of a module and its system; none below `demo/*`. */
  knowledgeSources: {
    method: "GET",
    path: "/api/v1/knowledge/sources",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { query: KnowledgeSourcesQuery },
    response: KnowledgeSourcesResponse,
    errors: ["ref_not_found"],
  },
  /** One source, by the id its pages' addresses carry: they name no system, so they survive a rename. */
  knowledgeSource: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeSource,
    errors: ["not_found"],
  },
  /** Names a source of a system or module that `ref` (`main` or a scenario) has. */
  createKnowledgeSource: {
    method: "POST",
    path: "/api/v1/knowledge/sources",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { body: CreateKnowledgeSourceRequest },
    response: KnowledgeSource,
    errors: ["ref_not_found", "element_not_found", "knowledge_sources_full"],
  },
  /** Changes what is said of a source. Its kind only while it has no content (`conflict`). */
  updateKnowledgeSource: {
    method: "PUT",
    path: "/api/v1/knowledge/sources/:id",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, body: UpdateKnowledgeSourceRequest },
    response: KnowledgeSource,
    errors: ["not_found", "conflict", "knowledge_answers_changed"],
  },
  /** Deletes a source with everything in it: nobody reads it from then on. */
  deleteKnowledgeSource: {
    method: "DELETE",
    path: "/api/v1/knowledge/sources/:id",
    role: "expert",
    tokenScope: "none",
    status: 204,
    request: { params: KnowledgeSourceParams },
    response: NoContent,
    errors: ["not_found"],
  },
  setKnowledgeBasis: {
    method: "PUT",
    path: "/api/v1/knowledge/sources/:id/basis",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, body: SetKnowledgeBasisRequest },
    response: KnowledgeSource,
    errors: ["not_found", "knowledge_answers_changed"],
  },
  setKnowledgeAi: {
    method: "PUT",
    path: "/api/v1/knowledge/sources/:id/ai",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, body: KnowledgeAiRequest },
    response: KnowledgeSource,
    errors: ["not_found", "knowledge_answers_changed"],
  },
  /** One level of a source's tree. */
  knowledgeTree: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/pages",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: KnowledgeSourceParams, query: KnowledgeTreeQuery },
    response: KnowledgeTreeResponse,
    errors: ["not_found", "knowledge_not_for_ai"],
  },
  knowledgePage: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/pages/:page",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: KnowledgePageParams, query: KnowledgeWhichQuery },
    response: KnowledgePage,
    errors: ["not_found", "knowledge_page_gone", "knowledge_not_for_ai"],
  },
  /** Which page in use a changed page of the prepared state is compared with. Asked apart from the page, whose text waits for no comparison. */
  knowledgePageInUse: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/state/pages/:page/in-use",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgePageParams },
    response: KnowledgePageInUse,
    errors: ["not_found"],
  },
  /**
   * The search of the knowledge base (#665, ADR-0053 §10): documents on `main`, dictionaries and pages from outside, each with places of its own. A token
   * gets only what is open to an AI. It only reads; `POST` for the reason `searchDocuments` gives, and the visitor of a public demo may call it, too.
   */
  searchKnowledge: {
    method: "POST",
    path: "/api/v1/knowledge/search",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { body: KnowledgeSearchRequest },
    response: KnowledgeSearchResponse,
    errors: ["ref_not_found", "service_unavailable"],
  },
  /** Tables of a dictionary by name. It only reads; `POST` for the reason `searchDocuments` gives: what somebody searches for stands in no address. */
  searchDictionary: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/tables/search",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: KnowledgeSourceParams, body: DictionarySearchRequest },
    response: DictionarySearchResponse,
    errors: ["not_found", "knowledge_not_for_ai"],
  },
  dictionaryTable: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/tables/:table",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DictionaryTableParams, query: DictionaryTableQuery },
    response: DictionaryTableResponse,
    errors: ["not_found", "knowledge_not_for_ai", "ref_not_found"],
  },
  /** Where a version's model and the list say something different, for those who maintain the model. */
  dictionaryDifferences: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/differences",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, query: DictionaryDifferencesQuery },
    response: DictionaryDifferencesResponse,
    errors: ["not_found", "ref_not_found"],
  },
  /** A picture a page of the source shows. `picture` does not know it, so an answer on AI cannot be passed by. */
  knowledgePicture: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/pictures/:hash",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: KnowledgePictureParams, query: KnowledgeWhichQuery },
    response: PictureFile,
    errors: ["not_found", "knowledge_not_for_ai", "picture_not_found", "picture_removed"],
  },
  /** Hangs a source on another system or module, for one whose own is gone. */
  moveKnowledgeSource: {
    method: "PUT",
    path: "/api/v1/knowledge/sources/:id/element",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, body: MoveKnowledgeSourceRequest },
    response: KnowledgeSource,
    errors: [
      "not_found",
      "ref_not_found",
      "element_not_found",
      "knowledge_sources_full",
      "conflict",
    ],
  },
  /**
   * Takes a page out for good, everywhere below its system: nothing brings it in again. Only what tells it again stays (for a wiki its reference
   * and page number, for all a fingerprint of its text). `prepared`: a page of the state nobody has decided on.
   */
  removeKnowledgePage: {
    method: "DELETE",
    path: "/api/v1/knowledge/sources/:id/pages/:page",
    role: "expert",
    tokenScope: "none",
    status: 204,
    request: { params: KnowledgePageParams, query: KnowledgeWhichQuery },
    response: NoContent,
    errors: ["not_found"],
  },
  /** The prepared state with its report. */
  knowledgeState: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/state",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeStateResponse,
    errors: ["not_found"],
  },
  /** Which pages of the prepared state are new or changed, and which of the state in use fall away. */
  knowledgeChanges: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/state/changes",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, query: KnowledgeChangesQuery },
    response: KnowledgeChangesResponse,
    errors: ["not_found"],
  },
  /** „Neuen Stand verwenden“: everything the source shows changes in one step. */
  useKnowledgeState: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/state/use",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: KnowledgeSourceParams, body: UseKnowledgeStateRequest },
    response: KnowledgeSource,
    errors: [
      "not_found",
      "knowledge_state_changed",
      "knowledge_answers_changed",
      "knowledge_answers_missing",
    ],
  },
  refuseKnowledgeState: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/state/refuse",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 204,
    request: { params: KnowledgeSourceParams, body: RefuseKnowledgeStateRequest },
    response: NoContent,
    errors: ["not_found", "knowledge_state_changed"],
  },
  /** Reading a site on the internet into a source of the kind `wiki` (#662): what is possible, and how far a reading is. */
  knowledgeSite: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/site",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeSiteResponse,
    errors: ["not_found"],
  },
  /** Asks the container to look at an address before anything is read: what the site forbids, and how many pages it has. */
  lookAtKnowledgeSite: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/site/look",
    role: "expert",
    tokenScope: "none",
    status: 201,
    request: { params: KnowledgeSourceParams, body: LookAtKnowledgeSiteRequest },
    response: KnowledgeSiteLook,
    errors: ["not_found", "knowledge_no_container", "knowledge_host_not_allowed"],
  },
  knowledgeSiteLook: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/site/look/:look",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSiteLookParams },
    response: KnowledgeSiteLook,
    errors: ["not_found"],
  },
  /**
   * Reads what was looked at into a new prepared state, in the background. `conflict`: the look was too long ago or ended without a yes;
   * `knowledge_site_busy`: another site is being read.
   */
  startKnowledgeSite: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/site/start",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: KnowledgeSourceParams, body: StartKnowledgeSiteRequest },
    response: KnowledgeSiteResponse,
    errors: [
      "not_found",
      "conflict",
      "knowledge_answers_missing",
      "knowledge_state_open",
      "knowledge_no_container",
      "knowledge_host_not_allowed",
      "knowledge_site_busy",
    ],
  },
  /** Stops the reading; what was read stays, and it can go on. */
  pauseKnowledgeSite: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/site/pause",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeSiteResponse,
    errors: ["not_found"],
  },
  continueKnowledgeSite: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/site/continue",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeSiteResponse,
    errors: [
      "not_found",
      "knowledge_no_container",
      "knowledge_host_not_allowed",
      "knowledge_site_busy",
    ],
  },
  /** Reading a site again (#663): the schedule, what it waits for, and why a finished update did not go live by itself. */
  knowledgeUpdates: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/updates",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeUpdates,
    errors: ["not_found"],
  },
  /** `conflict`: what is in use was not read from a site, or the original does not exist any more. */
  scheduleKnowledgeUpdates: {
    method: "PUT",
    path: "/api/v1/knowledge/sources/:id/updates",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams, body: ScheduleKnowledgeUpdatesRequest },
    response: KnowledgeUpdates,
    errors: ["not_found", "conflict"],
  },
  /** „Jetzt aktualisieren“. As `startKnowledgeSite`, without a look: the site is read as the state in use was. */
  startKnowledgeUpdate: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/updates/start",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: KnowledgeSourceParams, body: StartKnowledgeUpdateRequest },
    response: KnowledgeUpdates,
    errors: [
      "not_found",
      "conflict",
      "knowledge_answers_missing",
      "knowledge_state_open",
      "knowledge_no_container",
      "knowledge_host_not_allowed",
      "knowledge_site_busy",
    ],
  },
  /**
   * A place for the file of a dictionary. It answers at once what a large upload would hear late or never: no container, busy, too large, or
   * a prepared list nobody has decided on. A login session only.
   */
  placeDictionaryFile: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/dictionary",
    role: "expert",
    tokenScope: "none",
    status: 201,
    request: { params: KnowledgeSourceParams, body: PlaceDictionaryFileRequest },
    response: KnowledgeFilePlace,
    errors: [
      "not_found",
      "knowledge_state_open",
      "knowledge_answers_changed",
      "knowledge_no_container",
      "knowledge_busy",
      "payload_too_large",
    ],
  },
  /** The files of the prepared state, each with what was read of it, and who confirmed the ones in use. A login session only. */
  knowledgeFiles: {
    method: "GET",
    path: "/api/v1/knowledge/sources/:id/files",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeSourceParams },
    response: KnowledgeFilesResponse,
    errors: ["not_found"],
  },
  /**
   * Opens a prepared state for these files, with both answers for them; nothing is read yet. `conflict`: the source is none of files.
   * `payload_too_large`: more files than one upload may have.
   */
  openKnowledgeFiles: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/files",
    role: "expert",
    tokenScope: "none",
    status: 201,
    request: { params: KnowledgeSourceParams, body: OpenKnowledgeFilesRequest },
    response: KnowledgeFilesResponse,
    errors: [
      "not_found",
      "conflict",
      "knowledge_state_open",
      "knowledge_answers_changed",
      "payload_too_large",
    ],
  },
  /**
   * A place for one of these files, as `placeDictionaryFile`. Sent again, what was read of it before goes. `conflict`: the file was left out, and the page
   * does not know it (`leftOut`).
   */
  placeKnowledgeFile: {
    method: "POST",
    path: "/api/v1/knowledge/sources/:id/files/:file/place",
    role: "expert",
    tokenScope: "none",
    status: 201,
    request: { params: KnowledgeFileParams, body: PlaceKnowledgeFileRequest },
    response: KnowledgeFilePlace,
    errors: [
      "not_found",
      "conflict",
      "knowledge_no_container",
      "knowledge_busy",
      "payload_too_large",
    ],
  },
  /**
   * Corrects title, version and day of the edition of a file, or leaves it out. `conflict`: a file is being read. One in use is corrected for everybody at
   * once, by whoever maintains sources; `conflict` then: it does not say `was` any more, or should be left out. Of a prepared one only what differs from `was` is written, and
   * `changed_meanwhile` says that the same was changed in another window or together with the file in use (#1047).
   */
  changeKnowledgeFile: {
    method: "PUT",
    path: "/api/v1/knowledge/sources/:id/files/:file",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeFileParams, body: ChangeKnowledgeFileRequest },
    response: KnowledgeFilesResponse,
    errors: ["not_found", "conflict", "changed_meanwhile", "knowledge_texts_full"],
  },
  /**
   * The bytes of one file (`application/octet-stream`), whatever it is for: it passes through the server into the knowledge container and is
   * kept nowhere. The small request before it said how long the file is and got the place, for this person and half a minute;
   * `not_found` without one. Answers when the container has the last byte; reading goes on as the job.
   */
  sendKnowledgeFile: {
    method: "PUT",
    path: "/api/v1/knowledge/uploads/:place",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: KnowledgeUploadParams },
    response: KnowledgeUploadResponse,
    errors: [
      "not_found",
      "conflict",
      "knowledge_state_open",
      "knowledge_answers_missing",
      "knowledge_answers_changed",
    ],
  },
  // The pictures of documents (ADR-0049 §6), stored outside git once per content.
  /**
   * Stores a picture and answers its address. The server tells the type by the content and removes
   * what does not belong to the drawing, such as the place and device of a photo; the same content
   * again answers the stored one. Session only. Over the limit of one picture: `payload_too_large`
   * with `PictureTooLargeDetails`.
   */
  uploadPicture: {
    method: "POST",
    path: "/api/v1/pictures",
    role: "keyuser",
    tokenScope: "none",
    status: 201,
    request: { body: PictureUpload },
    response: UploadedPicture,
    errors: ["invalid_picture", "picture_refused", "picture_store_full"],
  },
  /** A picture's bytes (`PictureFile`), for every role that reads the model. */
  picture: {
    method: "GET",
    path: "/api/v1/pictures/:hash",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: PictureParams },
    response: PictureFile,
    errors: ["picture_not_found", "picture_removed"],
  },
  /** Administration · Bilder: the unused, all or the removed pictures, and how full the store is. */
  listPictures: {
    method: "GET",
    path: "/api/v1/admin/pictures",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { query: PicturesQuery },
    response: PicturesResponse,
    errors: [],
  },
  /** A picture of `listPictures`, whatever it was stored for: an admin has to see what they delete. */
  adminPicture: {
    method: "GET",
    path: "/api/v1/admin/pictures/:hash",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { params: PictureParams },
    response: PictureFile,
    errors: ["picture_not_found", "picture_removed"],
  },
  /** Removes pictures for good, or tidies up unused ones. Audited per picture (`picture`). */
  removePictures: {
    method: "POST",
    path: "/api/v1/admin/pictures/remove",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: RemovePicturesRequest },
    response: RemovePicturesResponse,
    errors: [],
  },
  /** Allows the content of a picture removed for good again; it is not brought back. Audited. */
  allowPicture: {
    method: "POST",
    path: "/api/v1/admin/pictures/:hash/allow",
    role: "admin",
    tokenScope: "none",
    status: 204,
    request: { params: PictureParams, query: PicturePurposeQuery },
    response: NoContent,
    errors: ["picture_not_found"],
  },
  /** A document's text at a ref or commit, with its pictures, its approval and what it rests on. */
  documentText: {
    method: "GET",
    path: "/api/v1/refs/:ref/documents/:key",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DocumentParams },
    response: DocumentTextResponse,
    errors: ["ref_not_found", "element_not_found"],
  },
  /** The versions of a document's text at a ref or commit, each with who stands behind it. */
  documentVersions: {
    method: "GET",
    path: "/api/v1/refs/:ref/documents/:key/versions",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DocumentParams },
    response: DocumentVersionsResponse,
    errors: ["ref_not_found", "element_not_found"],
  },
  /**
   * How every text of a version stands: approved or taken over, and whether its step or system changed since (#571). A
   * request of its own beside the lists that show it, which never wait for it.
   */
  documentStates: {
    method: "GET",
    path: "/api/v1/refs/:ref/documents/states",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DocumentStatesParams },
    response: DocumentStatesResponse,
    errors: ["ref_not_found"],
  },
  /**
   * Since when a document's step or system is not what its text was approved for, from the history of the version. Looked up
   * when somebody opens the document, and kept; it may compile older versions, so nothing else waits for it.
   */
  documentChangeOrigins: {
    method: "GET",
    path: "/api/v1/refs/:ref/documents/:key/changes",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DocumentParams },
    response: DocumentChangeOriginsResponse,
    errors: ["ref_not_found", "element_not_found"],
  },
  /**
   * „Gilt weiterhin“ (ADR-0049 §7, #571): a KeyUser of the owning department says that the text still holds for the
   * step as it is now; an Expert or admin does for a document of the catalog and for a department without a KeyUser
   * (`forbidden`: `department`), on `main` and in a scenario. App data, no commit. From a login session
   * only. `conflict` (`DocumentConfirmRefusedDetails`) when the text or the step changed since the page was loaded. With
   * nothing to confirm it records nothing and answers what holds.
   */
  confirmDocument: {
    method: "POST",
    path: "/api/v1/refs/:ref/documents/:key/confirmation",
    role: "keyuser",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: ConfirmDocumentParams, body: ConfirmDocumentRequest },
    response: ConfirmDocumentResponse,
    errors: ["ref_not_found", "element_not_found", "conflict"],
  },
  /**
   * Where the document of a key is today, on `main` and in a scenario: what a printed code opens (#559). The code
   * holds the key and no version, so a key of long ago leads to today's document through the renames the app
   * recorded. Nothing found is an answer, no error.
   */
  documentLink: {
    method: "GET",
    path: "/api/v1/documents/:key",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DocumentLinkParams, query: DocumentLinkQuery },
    response: DocumentLinkResponse,
    errors: [],
  },
  /**
   * „Testfälle entwerfen“ (#578): what the test cases of a process leave open, by the rule, and the documents a draft would send.
   * It sends nothing. Whoever may write the department's documents on `main` or in the scenario, session only.
   * `ai_unavailable`: drafts are switched off.
   */
  testCaseDraftBasis: {
    method: "GET",
    path: "/api/v1/refs/:ref/processes/:process/test-case-draft",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: TestCaseDraftParams, query: TestCaseDraftQuery },
    response: TestCaseDraftBasis,
    errors: ["ref_not_found", "element_not_found", "ai_unavailable"],
  },
  /**
   * Asks the AI for test cases, in the background: `testCaseDraft` tells how far it is. It changes nothing. `ref_changed`: the
   * version is no longer at `commit`, so the texts may be others than the notice named, and nothing was sent. `conflict`: it is
   * being made, or proposals for the process wait already. `invalid_edit`: a process without steps.
   */
  startTestCaseDraft: {
    method: "POST",
    path: "/api/v1/refs/:ref/processes/:process/test-case-draft",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: TestCaseDraftParams, body: StartTestCaseDraftRequest },
    response: TestCaseDraft,
    errors: [
      "ref_not_found",
      "element_not_found",
      "ref_changed",
      "conflict",
      "invalid_edit",
      "document_draft_full",
      "ai_unavailable",
      "ai_budget_exhausted",
    ],
  },
  /** One draft of test cases, of the caller only. */
  testCaseDraft: {
    method: "GET",
    path: "/api/v1/test-case-drafts/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: TestCaseDraftIdParams },
    response: TestCaseDraft,
    errors: ["document_draft_not_found"],
  },
  /** Deletes a draft of test cases, once they are saved or nobody wants them; a running call ends. */
  discardTestCaseDraft: {
    method: "DELETE",
    path: "/api/v1/test-case-drafts/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: TestCaseDraftIdParams },
    response: NoContent,
    errors: ["document_draft_not_found"],
  },
  /**
   * Finds documents of a version by their names and the words of their texts (#566). It only reads; `POST`, because
   * what somebody searches for must stand in no address: a server and its proxy log addresses. The one `POST` the
   * visitor of a public demo may call (ADR-0037). 503 `service_unavailable` when the searches before it take too long.
   */
  searchDocuments: {
    method: "POST",
    path: "/api/v1/refs/:ref/documents/search",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: DocumentSearchParams, body: DocumentSearchRequest },
    response: DocumentSearchResponse,
    errors: ["ref_not_found", "service_unavailable"],
  },
  /**
   * The documents of a version as one zip (`DocumentArchiveFile`, an attachment): the Markdown
   * files at their paths and the pictures they name in `pictures/`, with links that work. A picture
   * that was removed or is not stored is named in the text at its place. More than a zip file holds
   * (4 GB) is `payload_too_large`.
   */
  documentArchive: {
    method: "GET",
    path: "/api/v1/refs/:ref/documents/archive",
    role: "expert",
    tokenScope: "read",
    status: 200,
    request: { params: RefParams, query: DocumentArchiveQuery },
    response: DocumentArchiveFile,
    errors: ["ref_not_found", "payload_too_large"],
  },
  // Word files on their way to becoming documents (ADR-0049). Login sessions only, and each import only
  // for the person who opened it: for everyone else it does not exist (`word_import_not_found`).
  /** Opens an import without files. A person's fourth one discards their oldest. */
  createWordImport: {
    method: "POST",
    path: "/api/v1/word-imports",
    role: "keyuser",
    tokenScope: "none",
    once: true,
    status: 201,
    request: {},
    response: WordImport,
    errors: [],
  },
  /** An import with its files, without their texts. */
  wordImport: {
    method: "GET",
    path: "/api/v1/word-imports/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WordImportParams },
    response: WordImport,
    errors: ["word_import_not_found"],
  },
  /**
   * Reads a Word file (`.docx`) and adds it. Over the limit of an upload: `payload_too_large` with
   * `PayloadTooLargeDetails`. While others are read, a retryable `service_unavailable`.
   */
  addWordImportFile: {
    method: "POST",
    path: "/api/v1/word-imports/:id/files",
    role: "keyuser",
    tokenScope: "none",
    status: 201,
    request: { params: WordImportParams, body: AddWordImportFileRequest },
    response: WordImportFileText,
    errors: [
      "invalid_word_file",
      "word_import_not_found",
      "word_import_full",
      "service_unavailable",
    ],
  },
  /** A file of an import with its text. */
  wordImportFile: {
    method: "GET",
    path: "/api/v1/word-imports/:id/files/:file",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WordImportFileParams },
    response: WordImportFileText,
    errors: ["word_import_not_found"],
  },
  /** The Word file itself, as a download (`WordImportOriginalFile`). */
  wordImportOriginal: {
    method: "GET",
    path: "/api/v1/word-imports/:id/files/:file/original",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WordImportFileParams },
    response: WordImportOriginalFile,
    errors: ["word_import_not_found"],
  },
  /** A picture of an import (`WordImportPictureFile`). It is in no picture store yet. */
  wordImportPicture: {
    method: "GET",
    path: "/api/v1/word-imports/:id/pictures/:hash",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WordImportPictureParams },
    response: WordImportPictureFile,
    errors: ["word_import_not_found"],
  },
  /** Takes one file out of an import, with the pictures only it shows. `conflict` while the import is being saved. */
  removeWordImportFile: {
    method: "DELETE",
    path: "/api/v1/word-imports/:id/files/:file",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: WordImportFileParams },
    response: NoContent,
    errors: ["word_import_not_found", "conflict"],
  },
  /**
   * The caller's proposals of an import with the files each holds, also when the import is gone; of an import that is not
   * the caller's, or that nobody knows: none.
   */
  wordImportProposals: {
    method: "GET",
    path: "/api/v1/word-imports/:id/proposals",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WordImportParams },
    response: WordImportProposalsResponse,
    errors: [],
  },
  /**
   * Makes proposals of an import's files, never a commit: one per process, one per department for its documents
   * without a process, one per system. A proposal that cannot be made is listed with its error and stops no other.
   * Works for a limited time and lists what is left (`waiting`). `conflict` while another save of it runs.
   */
  saveWordImport: {
    method: "POST",
    path: "/api/v1/word-imports/:id/proposals",
    role: "keyuser",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: WordImportParams, body: SaveWordImportRequest },
    response: SaveWordImportResponse,
    errors: ["word_import_not_found", "ref_not_found", "invalid_changes", "conflict"],
  },
  /** The documents that the open proposals for a ref add or change, so that nobody brings one in twice. */
  proposedDocuments: {
    method: "GET",
    path: "/api/v1/proposed-documents",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { query: ProposedDocumentsQuery },
    response: ProposedDocumentsResponse,
    errors: [],
  },
  /**
   * Merges marked proposals of one Word import, one after the other, each as `mergeProposal` does: its own checks,
   * its own merge commit and audit entries. Only proposals of that import that hold nothing but documents; from a
   * login session. One that is refused stays open and is listed with its error; the others go on. Works for a
   * limited time and lists what is left (`waiting`).
   */
  mergeImportProposals: {
    method: "POST",
    path: "/api/v1/proposals/merge-import",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { body: MergeImportProposalsRequest },
    response: MergeImportProposalsResponse,
    errors: [],
  },
  /**
   * „Speichern und freigeben“ (#570, ADR-0051): `createProposal` and `mergeProposal` in one request, each with all its
   * checks, its gate and its audit entries. What refuses the create refuses the request and nothing is written. The merge
   * is onto the version the caller saw (`baseCommit`, `base`), at the head the create made; what refuses it
   * (`forbidden`, `ref_changed` when the target moved, `compile_errors` …) is in the answer, and the proposal stays open.
   * From a login session, by an Expert, an admin or a KeyUser who may merge it.
   */
  createAndMergeProposal: {
    method: "POST",
    path: "/api/v1/proposals/create-and-merge",
    role: "keyuser",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { body: CreateProposalBody },
    response: CreateAndMergeProposalResponse,
    errors: [
      "ref_not_found",
      "ref_changed",
      "invalid_changes",
      "compile_errors",
      "invalid_edit",
      "conflict",
    ],
  },
  /** Deletes an import with everything in it. `conflict` while it is being saved. */
  discardWordImport: {
    method: "DELETE",
    path: "/api/v1/word-imports/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: WordImportParams },
    response: NoContent,
    errors: ["word_import_not_found", "conflict"],
  },
  // Drafts of documents made by the AI (#577, ADR-0013): one person's working data, from a login session only. Nothing
  // goes to the provider before `startDocumentDraft`, and the AI saves nothing.
  /** The caller's drafts, and whether a new one could start. */
  documentDrafts: {
    method: "GET",
    path: "/api/v1/document-drafts",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    response: DocumentDraftsResponse,
    errors: [],
  },
  /** Opens a draft for a place or for a document that is revised. `invalid_edit`: its text is kept elsewhere (`url`). */
  createDocumentDraft: {
    method: "POST",
    path: "/api/v1/document-drafts",
    role: "keyuser",
    tokenScope: "none",
    once: true,
    status: 201,
    request: { body: CreateDocumentDraftRequest },
    response: DocumentDraft,
    errors: [
      "ref_not_found",
      "element_not_found",
      "forbidden",
      "invalid_edit",
      "ai_unavailable",
      "document_draft_full",
    ],
  },
  /** A draft with its files and, once it is ready, its text. */
  documentDraft: {
    method: "GET",
    path: "/api/v1/document-drafts/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: DocumentDraftParams },
    response: DocumentDraft,
    errors: ["document_draft_not_found"],
  },
  /** Deletes a draft with everything in it, also while it is being made. */
  discardDocumentDraft: {
    method: "DELETE",
    path: "/api/v1/document-drafts/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: DocumentDraftParams },
    response: NoContent,
    errors: ["document_draft_not_found"],
  },
  /** Adds a Word, PDF or picture file, told by its content. `conflict` while the draft is being made. */
  addDocumentDraftFile: {
    method: "POST",
    path: "/api/v1/document-drafts/:id/files",
    role: "keyuser",
    tokenScope: "none",
    status: 201,
    request: { params: DocumentDraftParams, body: AddDocumentDraftFileRequest },
    response: DocumentDraftFile,
    errors: [
      "invalid_draft_file",
      "document_draft_not_found",
      "document_draft_full",
      "conflict",
      "service_unavailable",
    ],
  },
  /** Takes a file out of a draft. */
  removeDocumentDraftFile: {
    method: "DELETE",
    path: "/api/v1/document-drafts/:id/files/:file",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: DocumentDraftFileParams },
    response: NoContent,
    errors: ["document_draft_not_found", "conflict"],
  },
  /** A picture of a draft's files. It is in no picture store yet. */
  documentDraftPicture: {
    method: "GET",
    path: "/api/v1/document-drafts/:id/pictures/:hash",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: DocumentDraftPictureParams },
    response: WordImportPictureFile,
    errors: ["document_draft_not_found"],
  },
  /** Sends the files, the note, the present text and the facts of the model to the provider, and answers at once with `running`: `documentDraft` tells when it is ready or why it failed. `ai_budget_exhausted` and `ai_unavailable`: nothing was sent. `invalid_edit`: a new document without a file. `conflict`: it is being made already, or it is ready; another one is a new draft. */
  startDocumentDraft: {
    method: "POST",
    path: "/api/v1/document-drafts/:id/start",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: DocumentDraftParams, body: StartDocumentDraftRequest },
    response: DocumentDraft,
    errors: [
      "document_draft_not_found",
      "ref_not_found",
      "element_not_found",
      "forbidden",
      "conflict",
      "document_draft_full",
      "invalid_edit",
      "ai_unavailable",
      "ai_budget_exhausted",
    ],
  },
  /** Puts pictures of a draft into the picture store, before the text that names them is saved. */
  keepDraftPictures: {
    method: "POST",
    path: "/api/v1/document-drafts/:id/pictures",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: DocumentDraftParams, body: KeepDraftPicturesRequest },
    response: NoContent,
    errors: ["document_draft_not_found", "picture_refused", "picture_store_full"],
  },
  /** Remembers that these texts came from an AI draft, before they are saved (`MarkAiTextsRequest`). */
  markAiTexts: {
    method: "POST",
    path: "/api/v1/document-ai-texts",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { body: MarkAiTextsRequest },
    response: NoContent,
    errors: ["forbidden"],
  },
  // Comments on processes and steps (ADR-0044): app data, every reading role reads and writes
  // them, so the role is `viewer`; resolving (Experts, admins, the process department's KeyUsers)
  // and deleting (the author before a reply, admins always) are decided by the handler. Token
  // scopes: reads `read`, writes `propose`, as proposal comments. The public demo's visitor only
  // reads (ADR-0037).
  /**
   * The comments on `main`'s processes, oldest first, deleted ones left out: of one `process`, or
   * of all; `state` keeps those in any of the given states. Each says whether its process
   * changed since it was written (`changedSince`, against the answer's `commit`).
   */
  listProcessComments: {
    method: "GET",
    path: "/api/v1/process-comments",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { query: ProcessCommentsQuery },
    response: ProcessCommentsResponse,
    errors: [],
  },
  /** The open comments per process key, for the process map's cards. */
  processCommentCounts: {
    method: "GET",
    path: "/api/v1/process-comments/open-counts",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    response: ProcessCommentCountsResponse,
    errors: [],
  },
  /**
   * Writes a comment on a process of `main`'s head, or on one of its steps. `ref_not_found`:
   * `main` has no commit yet; `element_not_found`: no such process on `main`, or the process has
   * no such step (a DSL step or a flow node of its BPMN file); `conflict`: the process holds
   * `PROCESS_COMMENT_LIMITS.comments` live comments.
   */
  createProcessComment: {
    method: "POST",
    path: "/api/v1/process-comments",
    role: "viewer",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { body: CreateProcessCommentRequest },
    response: ProcessComment,
    errors: ["ref_not_found", "element_not_found", "conflict"],
  },
  /**
   * Adds a reply to a comment's thread; answers the comment with its replies. `conflict`: the
   * comment holds `PROCESS_COMMENT_LIMITS.replies` live replies.
   */
  replyToProcessComment: {
    method: "POST",
    path: "/api/v1/process-comments/:id/replies",
    role: "viewer",
    tokenScope: "propose",
    once: true,
    status: 201,
    request: { params: ProcessCommentParams, body: CreateProcessCommentReplyRequest },
    response: ProcessComment,
    errors: ["comment_not_found", "conflict"],
  },
  /**
   * Sets a comment's state (offen, erledigt, verworfen): Experts, admins and KeyUsers of the
   * process's department; anyone else is `forbidden`. Records who and when.
   */
  setProcessCommentState: {
    method: "PUT",
    path: "/api/v1/process-comments/:id/state",
    role: "viewer",
    tokenScope: "propose",
    status: 200,
    request: { params: ProcessCommentParams, body: SetProcessCommentStateRequest },
    response: ProcessComment,
    errors: ["comment_not_found"],
  },
  /**
   * Soft-deletes a comment: its author while it has no reply (`conflict` once one exists),
   * admins always; anyone else is `forbidden`. One `process-comment-delete` audit event, never
   * the text.
   */
  deleteProcessComment: {
    method: "DELETE",
    path: "/api/v1/process-comments/:id",
    role: "viewer",
    tokenScope: "propose",
    status: 204,
    request: { params: ProcessCommentParams },
    response: NoContent,
    errors: ["comment_not_found", "conflict"],
  },
  /** Soft-deletes a reply: its author or an admin (`forbidden` otherwise); audited as a comment. */
  deleteProcessCommentReply: {
    method: "DELETE",
    path: "/api/v1/process-comments/:id/replies/:replyId",
    role: "viewer",
    tokenScope: "propose",
    status: 204,
    request: { params: ProcessCommentReplyParams },
    response: NoContent,
    errors: ["comment_not_found"],
  },
  // Reports of readers (ADR-0052): something is wrong or missing at an element or a step. From a login session only,
  // and no answer names who reported. Every role sends one and sees that some are open; who reads them is decided by the
  // handler, which answers `not_found` for a report the caller may not read.
  /**
   * How many reports are open at each place of a version, and the help text of the dialog. All places at once: an address
   * with one of them would write into the log who looked at it.
   */
  openReaderReports: {
    method: "GET",
    path: "/api/v1/refs/:ref/reader-reports/open",
    role: "viewer",
    tokenScope: "none",
    status: 200,
    request: { params: ReaderReportsParams },
    response: OpenReaderReportsResponse,
    errors: ["ref_not_found"],
  },
  /**
   * Reports something. The server writes no request line for it (ADR-0052 §3). `ref_changed`: the version does not hold the commit
   * that was read; `element_not_found`: no such element or step in it; `conflict`: the place or the
   * version holds the most open ones (`READER_REPORT_LIMITS`); `rate_limited`: the person sent `perHour` within an hour.
   */
  createReaderReport: {
    method: "POST",
    path: "/api/v1/refs/:ref/reader-reports",
    role: "viewer",
    tokenScope: "none",
    status: 204,
    request: { params: ReaderReportsParams, body: CreateReaderReportRequest },
    response: NoContent,
    errors: ["ref_not_found", "ref_changed", "element_not_found", "conflict", "rate_limited"],
  },
  /** The reports the caller may read, of one version or of all: KeyUsers their departments', Experts and admins every one. */
  listReaderReports: {
    method: "GET",
    path: "/api/v1/reader-reports",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { query: ReaderReportsQuery },
    response: ReaderReportsResponse,
    errors: [],
  },
  /** Offen, erledigt or verworfen. A closed report is deleted after `READER_REPORT_LIMITS.keptDays`. */
  setReaderReportState: {
    method: "PUT",
    path: "/api/v1/reader-reports/:id/state",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: ReaderReportParams, body: SetReaderReportStateRequest },
    response: NoContent,
    errors: ["not_found"],
  },
  /** Passes a report to another department of `main` (`element_not_found`) or to the Experts. */
  passReaderReport: {
    method: "PUT",
    path: "/api/v1/reader-reports/:id/department",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: ReaderReportParams, body: PassReaderReportRequest },
    response: NoContent,
    errors: ["not_found", "element_not_found"],
  },
  /** Remembers the proposal or the commit made from a report, so the app can offer to close it once that is in. */
  answerReaderReport: {
    method: "PUT",
    path: "/api/v1/reader-reports/:id/answer",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: ReaderReportParams, body: AnswerReaderReportRequest },
    response: NoContent,
    errors: ["not_found", "proposal_not_found", "ref_not_found"],
  },
  /** Deletes a report for good, at any time; one audit event without the text. */
  deleteReaderReport: {
    method: "DELETE",
    path: "/api/v1/reader-reports/:id",
    role: "keyuser",
    tokenScope: "none",
    status: 204,
    request: { params: ReaderReportParams },
    response: NoContent,
    errors: ["not_found"],
  },
  /** „Wo gibt es Hilfe?“, shown in the dialog to everyone. `changed_meanwhile`: somebody else has changed it since it was seen (`seen`, #1047). */
  setReaderReportHelp: {
    method: "PUT",
    path: "/api/v1/admin/reader-report-help",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: SetReaderReportHelpRequest },
    response: ReaderReportHelp,
    errors: ["changed_meanwhile"],
  },
  /** The same for the page of Administration, which has no version. */
  readerReportHelp: {
    method: "GET",
    path: "/api/v1/admin/reader-report-help",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: ReaderReportHelp,
    errors: [],
  },
  /**
   * A value stream's AI review reports (#397, ADR-0045): the newest whole, the list with their
   * scores, `main`'s commit (a report of another is „veraltet“) and whether a new one could start.
   * Everyone who reads the value stream reads its reports.
   */
  valueStreamReports: {
    method: "GET",
    path: "/api/v1/value-stream-reports",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { query: ValueStreamReportsQuery },
    response: ValueStreamReportsResponse,
    errors: [],
  },
  /** One report by its id; `not_found` for an unknown one. */
  valueStreamReport: {
    method: "GET",
    path: "/api/v1/value-stream-reports/:id",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: ValueStreamReportParams },
    response: ValueStreamReport,
    errors: ["not_found"],
  },
  /**
   * „KI-Bewertung erstellen“: an AI review of the value stream on `main`'s head, in `locale`.
   * Experts and admins, session only (an API token never spends the AI budget). A stored report
   * of the same commit, locale, prompt version and model is returned without a provider call
   * (`cached`). `element_not_found`: `main` has no such value stream; `ai_unavailable`: AI is off
   * or has no key; `ai_budget_exhausted`: a token limit refuses it before generation;
   * `ai_report_failed`: no usable report. One `value-stream-report` audit event per report made.
   */
  createValueStreamReport: {
    method: "POST",
    path: "/api/v1/value-stream-reports",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { body: CreateValueStreamReportRequest },
    response: CreateValueStreamReportResponse,
    errors: [
      "ref_not_found",
      "element_not_found",
      "ai_unavailable",
      "ai_budget_exhausted",
      "ai_report_failed",
    ],
  },
  /**
   * „Als Vorschlag entwerfen“ (#399): the AI turns the idea at `idea` of the report into edit
   * operations (`VALUE_STREAM_DRAFT_OPERATIONS` only), planned on `main`'s head through the one
   * write path, with the impact on every value stream a changed process stands on. Experts and
   * admins, session only; the report budget of ADR-0045. A refused draft is stored and answered
   * (`status: "refused"`, nothing else made); a ready draft of the same idea, commit, prompt
   * version and model is returned without a provider call (`cached`). `not_found`: no such report
   * or idea; the rest as `createValueStreamReport`.
   */
  createValueStreamIdeaDraft: {
    method: "POST",
    path: "/api/v1/value-stream-reports/:id/drafts",
    role: "expert",
    tokenScope: "none",
    status: 200,
    request: { params: ValueStreamReportParams, body: CreateValueStreamIdeaDraftRequest },
    response: CreateValueStreamIdeaDraftResponse,
    errors: [
      "not_found",
      "ref_not_found",
      "element_not_found",
      "ai_unavailable",
      "ai_budget_exhausted",
      "ai_report_failed",
    ],
  },
  /** One draft by its id (Experts and admins); `not_found` for an unknown one. */
  valueStreamIdeaDraft: {
    method: "GET",
    path: "/api/v1/value-stream-report-drafts/:id",
    role: "expert",
    tokenScope: "read",
    status: 200,
    request: { params: ValueStreamIdeaDraftParams },
    response: ValueStreamIdeaDraft,
    errors: ["not_found"],
  },
  /**
   * „Vorschlag erstellen“ from a ready draft (#399): an ordinary change proposal onto `main` with
   * origin `ai` (ADR-0023), titled from the idea, its description quoting the idea, linking the
   * report and listing the impact; author „C4visual AI on behalf of“ the Expert. Re-planned on
   * `main`'s head: a plan or impact other than `planHash`'s is `ref_changed`
   * (`ValueStreamDraftChangedDetails`, the draft re-planned, no proposal); a refused re-plan is
   * `invalid_edit` or `compile_errors`. A draft that already has a proposal answers it.
   * `conflict`: the draft was refused.
   */
  createValueStreamDraftProposal: {
    method: "POST",
    path: "/api/v1/value-stream-report-drafts/:id/proposal",
    role: "expert",
    tokenScope: "none",
    once: true,
    status: 200,
    request: { params: ValueStreamIdeaDraftParams, body: CreateValueStreamDraftProposalRequest },
    response: CreateValueStreamDraftProposalResponse,
    errors: [
      "not_found",
      "conflict",
      "ref_not_found",
      "ref_changed",
      "invalid_edit",
      "invalid_changes",
      "compile_errors",
      "payload_too_large",
    ],
  },
  /**
   * Every value stream's weekly report schedule (#398, ADR-0045 update 2026-12-12) with its last
   * check, whether the job runs now (AI on with a key) and whether mail is set up. Admins, session
   * only.
   */
  valueStreamReportSchedules: {
    method: "GET",
    path: "/api/v1/admin/value-stream-report-schedules",
    role: "admin",
    tokenScope: "none",
    status: 200,
    response: ValueStreamReportSchedulesResponse,
    errors: [],
  },
  /**
   * Sets a value stream's schedule: weekly on a weekday, or off (`weekday: null`). Admins, session
   * only; one `value-stream-report-schedule` audit event (value stream and weekday, nothing else).
   * `element_not_found`: turning one on for a value stream `main` does not have.
   */
  setValueStreamReportSchedule: {
    method: "PUT",
    path: "/api/v1/admin/value-stream-report-schedules",
    role: "admin",
    tokenScope: "none",
    status: 200,
    request: { body: SetValueStreamReportScheduleRequest },
    response: SetValueStreamReportScheduleResponse,
    errors: ["element_not_found"],
  },
  /**
   * Sets or removes a process's review status on `main` or a scenario and commits it directly
   * (#402, ADR-0046): the server plans one `setProcessReviewStatus` itself (nothing else in the
   * batch) and asks `authorizeChange` for a `commit` with that exception, so Experts and admins
   * and the KeyUsers of the process's department commit; a KeyUser of another department is
   * `forbidden` (`department`). The one write path otherwise: the "no new errors" gate
   * (`compile_errors`), compare-and-swap with re-planning (`ref_changed` after the last attempt),
   * the commit's author and origin trailer (`form`), the audit's `ref-update` and one
   * `process-review-status` event. An archived process is `invalid_edit` (`archived_process`), a
   * process not declared in a department file `invalid_edit` too, and so is a workspace with its
   * own `propertyScale review_status` (`own_review_scale`, #424). The same status as before
   * writes nothing (`commit` `null`). Token scope `commit`: KeyUsers set it from their session
   * only; a KeyUser's token is refused (`token-scope`) whatever its scopes (#424).
   */
  setProcessReviewStatus: {
    method: "POST",
    path: "/api/v1/refs/:ref/elements/:key/review-status",
    role: "keyuser",
    tokenScope: "commit",
    once: true,
    status: 200,
    request: { params: ProcessReviewStatusParams, body: SetProcessReviewStatusRequest },
    response: SetProcessReviewStatusResponse,
    errors: ["ref_not_found", "ref_changed", "compile_errors", "invalid_edit"],
  },
  /**
   * The „Statusverlauf“ of a process (#402): every change of its review status on the ref's
   * history, newest first, at most `REVIEW_HISTORY_MAX`. Changes the audit log recorded
   * (`process-review-status`) name the actor and channel; others (a plain git push, the editor)
   * come from the git history with the commit's author. For everyone who reads the ref.
   */
  processReviewHistory: {
    method: "GET",
    path: "/api/v1/refs/:ref/elements/:key/review-history",
    role: "viewer",
    tokenScope: "read",
    status: 200,
    request: { params: ProcessReviewHistoryParams },
    response: ProcessReviewHistory,
    errors: ["ref_not_found", "not_found"],
  },
  /**
   * „Zu erledigen“ (#573): what waits for a department (`for=org:lager`: its KeyUsers, Experts and admins) or for the Experts
   * (`for=experts`) in a version, and in numbers in the other open ones. Compiles nothing: `complete` says whether everything was known.
   */
  waiting: {
    method: "GET",
    path: "/api/v1/refs/:ref/waiting",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WaitingParams, query: WaitingQuery },
    response: WaitingResponse,
    errors: ["ref_not_found"],
  },
  /** How many entries wait for the departments the caller is a KeyUser of: the number at „Mein Bereich“. */
  waitingCount: {
    method: "GET",
    path: "/api/v1/refs/:ref/waiting/count",
    role: "keyuser",
    tokenScope: "none",
    status: 200,
    request: { params: WaitingParams },
    response: WaitingCountResponse,
    errors: ["ref_not_found"],
  },
} as const satisfies Readonly<Record<string, RouteDescriptor>>;

export type RouteName = keyof typeof ROUTES;
