import { ROUTES as API, type PublicDemoLinks } from "@c4visual/api-contract";
import { type GitRunner, type GitWorkspace, WorkspaceError } from "@c4visual/workspace";
import { fastifyCompress } from "@fastify/compress";
import { fastifyCookie } from "@fastify/cookie";
import { DrizzleQueryError } from "drizzle-orm";
import { type FastifyInstance, fastify } from "fastify";
import { expireBudgetReservations } from "./ai/budget.ts";
import { scheduleBudgetExpiry } from "./ai/budget-expiry.ts";
import {
  DOCUMENT_DRAFT_PRUNE_INTERVAL_MS,
  type DocumentDraftLimits,
  DocumentDraftService,
} from "./ai/document-draft.ts";
import { DOCUMENT_DRAFT_TIMEOUT_MS, DraftRuns } from "./ai/draft-runs.ts";
import { InterviewAgent } from "./ai/interview-agent.ts";
import { InterviewAnthropic } from "./ai/interview-anthropic.ts";
import { InterviewDraftService, interviewPreviewPoolKey } from "./ai/interview-drafts.ts";
import { InterviewSubmissionRecovery } from "./ai/interview-submission-recovery.ts";
import { InterviewSubmissionService } from "./ai/interview-submit.ts";
import { invitationGrantSource } from "./ai/invitations.ts";
import { deleteExpiredPendingInvitations } from "./ai/pending-invitations.ts";
import { AiProviderStatus } from "./ai/provider-status.ts";
import {
  maintainInterviewSessions,
  scheduleInterviewMaintenance,
} from "./ai/session-maintenance.ts";
import { InterviewSessionStore } from "./ai/session-store.ts";
import type { InterviewReplan } from "./ai/session-types.ts";
import { aiUses, readAiSettings } from "./ai/settings.ts";
import { TestCaseDraftService } from "./ai/test-case-drafts.ts";
import { ValueStreamDraftService } from "./ai/value-stream-draft.ts";
import {
  followValueStreamRenames,
  VALUE_STREAM_REPORT_TIMEOUT_MS,
  ValueStreamReportService,
} from "./ai/value-stream-report.ts";
import {
  scheduleValueStreamReports,
  ValueStreamReportScheduler,
} from "./ai/value-stream-report-schedule.ts";
import { registerAnonymousRoutes } from "./anonymous-routes.ts";
import { readAreasOff } from "./areas/areas.ts";
import { AUDIT_PRUNE_INTERVAL_MS, scheduleAuditPrune } from "./audit/prune.ts";
import { databaseAudit, hasRefUpdate, pruneAuditEvents } from "./audit/store.ts";
import { type GrantSource, livePrincipalOf, registerAccessControl } from "./auth/access.ts";
import { pruneExpiredApiTokens } from "./auth/api-tokens.ts";
import { loginStateCookie, sessionCookie } from "./auth/cookie.ts";
import { createCredentials } from "./auth/local-accounts.ts";
import { createLocalAdmin, type LocalAdmin } from "./auth/local-admin.ts";
import type { FailedLoginAuditSchedule } from "./auth/login-audit.ts";
import { createLoginThrottle } from "./auth/login-throttle.ts";
import { createOidcClient, normalizeIssuer } from "./auth/oidc.ts";
import type { ScryptParams } from "./auth/password.ts";
import {
  createPublicDemo,
  type PublicDemoLimits,
  retirePublicDemoVisitor,
  upsertPublicDemoVisitor,
} from "./auth/public-demo.ts";
import { revokeStaleApiTokens, revokeStaleSessions } from "./auth/sessions.ts";
import { scheduleTokenPrune, TOKEN_PRUNE_INTERVAL_MS } from "./auth/token-prune.ts";
import { ProcessCommentService } from "./comments/service.ts";
import type { Config } from "./config.ts";
import type { Database } from "./db/client.ts";
import { isDatabaseUnavailableError } from "./db/errors.ts";
import { readDemoTexts } from "./demo/demo-approvals.ts";
import { readDemoKnowledge } from "./demo/demo-knowledge.ts";
import { readDemoPictures } from "./demo/demo-pictures.ts";
import {
  PublicDemoCommits,
  requireNoForeignAppData,
  requirePublicDemoContent,
} from "./demo/public-demo-content.ts";
import { approvedAudit, DocumentApprovals } from "./documents/approvals.ts";
import { ChangeOrigins } from "./documents/change-origins.ts";
import { DocumentConfirmations } from "./documents/confirmations.ts";
import { DocumentSearch } from "./documents/search.ts";
import { ApiProblem, apiError, codeForStatus, unreadableFileDetails } from "./errors.ts";
import { defaultGitHooks, type GitHooks } from "./git/receive.ts";
import { KnowledgeAnchors } from "./knowledge/anchors.ts";
import { KnowledgeEntrance } from "./knowledge/entrance.ts";
import { KnowledgeFiles } from "./knowledge/files.ts";
import { PageChecker } from "./knowledge/page-checker.ts";
import { KnowledgeSourceService } from "./knowledge/sources.ts";
import {
  KNOWLEDGE_TIDY_INTERVAL_MS,
  KnowledgeTidy,
  knowledgePictureUses,
} from "./knowledge/tidy.ts";
import { sourcesToUpdate } from "./knowledge/updates.ts";
import { FilePassages } from "./knowledge-jobs/file-passage.ts";
import { knowledgeGuard } from "./knowledge-jobs/guard.ts";
import { knowledgeJobHandlers } from "./knowledge-jobs/kinds.ts";
import { ContainerPresence } from "./knowledge-jobs/presence.ts";
import { Seldom } from "./knowledge-jobs/seldom.ts";
import {
  KNOWLEDGE_WATCH_MS,
  KnowledgeJobs,
  type KnowledgeJobsOptions,
} from "./knowledge-jobs/service.ts";
import { KNOWLEDGE_UPDATES_INTERVAL_MS, SiteUpdates } from "./knowledge-jobs/site-updates.ts";
import { KnowledgeSites, type OnSiteRest } from "./knowledge-jobs/sites.ts";
import type { LoadMonitor } from "./load-monitor.ts";
import { serializeError } from "./logging.ts";
import { MailService } from "./mail/mail-service.ts";
import type { MailTransport } from "./mail/transport.ts";
import { isOfDemo } from "./mcp/knowledge.ts";
import { type MirrorPush, MirrorService, mirroredAudit } from "./mirror/mirror-service.ts";
import { databaseAppCommits, type RecordAppCommit } from "./model/app-commits.ts";
import { COMPILE_CACHE_PRUNE_INTERVAL_MS, scheduleCachePrune } from "./model/cache-prune.ts";
import type { CompareDiagramsFunction } from "./model/compare-diagrams.ts";
import { CompileCache } from "./model/compile-cache.ts";
import { CompileCallers } from "./model/compile-callers.ts";
import { CompilePool, CompilePoolError } from "./model/compile-pool.ts";
import { compilePoolProblem } from "./model/compile-pool-problem.ts";
import type { DiagramBranchesFunction, DiagramNodesFunction } from "./model/diagram-nodes.ts";
import { DirectCommitIntents } from "./model/direct-commit-intents.ts";
import { engineVersion } from "./model/engine-version.ts";
import {
  type ApplyOperationsFunction,
  type CompileFunction,
  ModelService,
} from "./model/model-service.ts";
import { openRepository, requireRepositoryHistory } from "./model/repository.ts";
import { repositoryHealth } from "./model/repository-health.ts";
import { scheduleRepositoryMaintenance } from "./model/repository-maintenance.ts";
import { workspaceLocaleReader } from "./model/workspace-locale.ts";
import {
  documentPictureUses,
  PICTURE_RECOUNT_INTERVAL_MS,
  PictureService,
} from "./pictures/service.ts";
import { ProposalService } from "./proposals/proposal-service.ts";
import { appCommitsAmong, openProposalsTargeting } from "./proposals/store.ts";
import {
  READER_REPORT_UPKEEP_INTERVAL_MS,
  ReaderReportService,
  settledAudit,
} from "./reader-reports/service.ts";
import { registerAiSettingsRoutes } from "./routes/ai-settings.ts";
import { registerApiTokenRoutes } from "./routes/api-tokens.ts";
import { registerAreaRoutes } from "./routes/areas.ts";
import { registerAuditRoutes } from "./routes/audit.ts";
import { registerAuthRoutes } from "./routes/auth.ts";
import { registerBrandingRoutes } from "./routes/branding.ts";
import { registerColourProfileRoutes } from "./routes/colour-profiles.ts";
import { registerCommitRoutes } from "./routes/commits.ts";
import { registerCompareRoutes } from "./routes/compare.ts";
import { registerDemoRoutes } from "./routes/demo.ts";
import { undeclaredProblem } from "./routes/descriptors.ts";
import { registerDocumentDraftRoutes } from "./routes/document-drafts.ts";
import { registerDocumentRoutes } from "./routes/documents.ts";
import { registerEditRoutes } from "./routes/edits.ts";
import { registerGitRoutes } from "./routes/git.ts";
import { registerHealthRoutes } from "./routes/health.ts";
import { registerImportRoutes } from "./routes/imports.ts";
import { registerInstructionWarningsRoutes } from "./routes/instruction-warnings.ts";
import { registerInterviewBriefingRoutes } from "./routes/interview-briefing.ts";
import { registerInterviewDraftRoutes } from "./routes/interview-drafts.ts";
import { registerInterviewProposalRoutes } from "./routes/interview-proposals.ts";
import { registerInterviewSessionRoutes } from "./routes/interview-sessions.ts";
import { registerInterviewStreamRoutes } from "./routes/interview-stream.ts";
import { registerInterviewSubmissionRoutes } from "./routes/interview-submit.ts";
import { registerInterviewRoutes } from "./routes/interviews.ts";
import { registerKnowledgeRoutes } from "./routes/knowledge.ts";
import { registerKnowledgeContainerRoutes } from "./routes/knowledge-container.ts";
import { registerKnowledgeJobRoutes } from "./routes/knowledge-jobs.ts";
import { registerKnowledgeUploadRoutes } from "./routes/knowledge-uploads.ts";
import { registerLocalAccountRoutes } from "./routes/local-accounts.ts";
import { registerMailRoutes } from "./routes/mail.ts";
import { registerMcpRoutes } from "./routes/mcp.ts";
import { registerMirrorRoutes } from "./routes/mirror.ts";
import { registerModelRoutes } from "./routes/model.ts";
import { oauthServer, registerOAuthRoutes } from "./routes/oauth.ts";
import { registerOidcRoutes } from "./routes/oidc.ts";
import { registerPictureRoutes } from "./routes/pictures.ts";
import { registerPreferenceRoutes } from "./routes/preferences.ts";
import { registerProcessCommentRoutes } from "./routes/process-comments.ts";
import { registerProposalRoutes } from "./routes/proposals.ts";
import { registerReaderReportRoutes } from "./routes/reader-reports.ts";
import { RequestMemory } from "./routes/request-memory.ts";
import { registerRequestOutcomeRoute } from "./routes/request-outcome.ts";
import { registerRoleAssignmentRoutes } from "./routes/role-assignments.ts";
import { registerRoleMappingRoutes } from "./routes/role-mappings.ts";
import { registerScenarioRoutes } from "./routes/scenarios.ts";
import { registerSnapshotRoutes } from "./routes/snapshots.ts";
import { registerSupportFileRoute } from "./routes/support-file.ts";
import { registerTestCaseDraftRoutes } from "./routes/test-case-drafts.ts";
import { registerUploadRoutes } from "./routes/uploads.ts";
import { registerValueStreamReportRoutes } from "./routes/value-stream-reports.ts";
import { registerWaitingRoutes } from "./routes/waiting.ts";
import { registerWordImportRoutes } from "./routes/word-imports.ts";
import { schedule } from "./schedule.ts";
import { KnowledgeSearch } from "./search/knowledge-search.ts";
import { Meaning } from "./search/meaning.ts";
import { PassageIndex } from "./search/passage-index.ts";
import { SupportLog } from "./support/log.ts";
import { SupportFile } from "./support/support-file.ts";
import { StagedUploads } from "./upload/staged-uploads.ts";
import { buildInfo } from "./version.ts";
import { WaitingService } from "./waiting/service.ts";
import { VersionTexts } from "./waiting/version-texts.ts";
import { registerSecurityHeaders } from "./web/security-headers.ts";
import { registerSpa } from "./web/spa.ts";
import {
  WORD_IMPORT_PRUNE_INTERVAL_MS,
  type WordImportLimits,
  WordImportService,
} from "./word-imports/service.ts";
import { type RecordAudit, recordAuditSafely } from "./write/audit.ts";
import {
  ImportReader,
  type ReadImportFunction,
  type ReadWordFunction,
} from "./write/import-reader.ts";

declare module "fastify" {
  interface FastifyInstance {
    /** The compiled model of any ref (model/model-service.ts), shared with the MCP endpoint. */
    readonly models: ModelService;
    /** Word files on their way to becoming documents; saving one has no route yet (#564). */
    readonly wordImports: WordImportService;
    /** The one entrance for content from outside (knowledge/entrance.ts, ADR-0053). */
    readonly knowledgeEntrance: KnowledgeEntrance;
    readonly knowledgeUpdates: SiteUpdates;
    /** Drafts of documents by the AI (#577); tests wait for its calls. */
    readonly documentDrafts: DocumentDraftService;
    readonly draftRuns: DraftRuns;
    /** Trusted session/worker draft host for the provider loop; not a client-selected transport. */
    readonly interviewDrafts: InterviewDraftService;
    /**
     * Private concrete provider coordinator; the AI routes supply its authenticated HTTP transport.
     */
    readonly interviewAgent: InterviewAgent;
    /** Change proposals (proposals/proposal-service.ts): the one writer of `proposal/*`. */
    readonly proposals: ProposalService;
    /** The push mirror (mirror/mirror-service.ts, ADR-0031): its status and "Jetzt spiegeln". */
    readonly mirror: MirrorService;
    /** Email notifications (mail/mail-service.ts, ADR-0036): the outbox, its rounds, the status. */
    readonly mail: MailService;
    /** Who stands behind the texts of documents (documents/approvals.ts, ADR-0049 §7). */
    readonly documentApprovals: DocumentApprovals;
    /** The reports of readers (reader-reports/service.ts, ADR-0052). */
    readonly readerReports: ReaderReportService;
    /** What waits for whom (#573). */
    readonly waiting: WaitingService;
    /** Finds words in documents (documents/search.ts, #566). */
    readonly documentSearch: DocumentSearch;
    /** The passages the search of the knowledge base looks through (search/passage-index.ts, #665). */
    readonly passageIndex: PassageIndex;
    /** Finds passages, tables and documents for people and AI clients (search/knowledge-search.ts). */
    readonly knowledgeSearch: KnowledgeSearch;
    /** The search by meaning (search/meaning.ts). */
    readonly knowledgeMeaning: Meaning;
    /** The jobs of the knowledge container (ADR-0053 §3). */
    readonly knowledgeJobs: KnowledgeJobs;
    /** Files on their way into the container (ADR-0053 §8). */
    readonly knowledgeFiles: FilePassages;
  }
}

export interface AppDependencies {
  /** Private concrete SDK injection for local scripted HTTP tests; never a provider/endpoint setting. */
  readonly interviewAnthropic?: InterviewAnthropic;
  /** The same for the value stream reports (ADR-0045); default: a client with their timeout. */
  readonly reportAnthropic?: InterviewAnthropic;
  /** The provider client of the drafts of documents (#577). Default: `interviewAnthropic`, else its own. */
  readonly documentDraftAnthropic?: InterviewAnthropic;
  /** The limits of those drafts. Default: `DOCUMENT_DRAFT_LIMITS`. */
  readonly documentDraftLimits?: DocumentDraftLimits;
  /** How often the report schedules are checked (#398); default hourly. */
  readonly valueStreamReportScheduleIntervalMs?: number;
  /** Trusted moved-main worker/path/gate adapter; absent means nonempty draft remains stale. */
  readonly interviewReplan?: InterviewReplan;
  /** A migrated database (see db/migrate.ts). */
  readonly db: Database;
  /**
   * Runs once the app's own close hooks have finished: main.ts closes the database pool here, so
   * the hooks that finish database work at shutdown (the failed-login audit flush, a running
   * mail round, the submission recovery, the prunes) still reach the database.
   */
  readonly afterClose?: () => Promise<void>;
  /**
   * Logs every answer slower than 1 s (`SLOW_REQUEST_MS`) with what it waited for; main.ts
   * passes the one that watches the database pool. Default: none.
   */
  readonly loadMonitor?: LoadMonitor;
  /** Log destination (one JSON line per call); stdout by default. */
  readonly logStream?: { write(line: string): void };
  /** scrypt cost for startup password hashes and new local passwords; tests lower it. */
  readonly scryptParams?: ScryptParams;
  /**
   * The local admin's credential check. Default: `config.localAdmin` with `scryptParams`. Tests
   * hold a check to see the login throttle's queue.
   */
  readonly localAdmin?: LocalAdmin | null;
  /**
   * How long failed local admin sign-ins are collected into one `login-failed` audit event.
   * Default: one minute (`LOGIN_FAILED_AUDIT_MS`).
   */
  readonly failedLoginAuditMs?: number;
  /** Internal audit-only scheduler for deterministic tests; never an environment setting. */
  readonly failedLoginAuditSchedule?: FailedLoginAuditSchedule;
  /** The company repository; default: opened (or created) at `config.repoPath` on first use. */
  readonly workspace?: GitWorkspace;
  /**
   * Starts the git processes of the repository the app opens itself (without `workspace`);
   * default `processGitRunner`. main.ts passes `workspace`; the tests pass a runner whose
   * processes flush nothing to disk.
   */
  readonly gitRunner?: GitRunner;
  /** Compiler version for the compile cache key; default: `engineVersion()`. */
  readonly engineVersion?: string;
  /**
   * Compiles and plans edit operations off the event loop (model/compile-pool.ts). Default: a pool
   * of `config.compileWorkers` compile workers, unless `compile` and `applyOperations` are both
   * given. The app closes it.
   */
  readonly compilePool?: CompilePool;
  /**
   * The pool of the interview drafts, submissions and their recovery. Default: `compilePool`, else
   * a pool of `config.compileWorkers` that the app closes. The caller owns and closes one it
   * passes: tests share one per file, since every new pool loads the compiler into a new worker
   * thread.
   */
  readonly interviewPool?: CompilePool;
  /** Default: the compile pool's. Tests count calls or compile in their own thread. */
  readonly compile?: CompileFunction;
  /** Plans edit operations. Default: the compile pool's. Tests count or hold plans. */
  readonly applyOperations?: ApplyOperationsFunction;
  /** Internal worker port for selected immutable diagram pairs; injectable in tests. */
  readonly compareDiagrams?: CompareDiagramsFunction;
  /** Internal worker port for the flow nodes of one BPMN file; injectable in tests. */
  readonly diagramNodes?: DiagramNodesFunction;
  readonly diagramBranches?: DiagramBranchesFunction;
  /**
   * Reads an imported spreadsheet. Default: an `ImportReader` that the app closes. Tests read in
   * their own thread: every read of the reader loads the import into a new one.
   */
  readonly readImport?: ReadImportFunction;
  /** Reads a Word file, as {@link readImport} reads a spreadsheet; by default the same `ImportReader`. */
  readonly readWord?: ReadWordFunction;
  /** The size limits of Word imports. Default: `WORD_IMPORT_LIMITS`. */
  readonly wordImportLimits?: WordImportLimits;
  /** Checks pages from outside; default a worker thread. */
  readonly pageChecker?: Pick<PageChecker, "check" | "close">;
  /** How long one request starts new steps: proposals of a Word import, or merges of them. */
  readonly stepsBudgetMs?: number;
  /** Compile results kept in memory (LRU). Default: {@link DEFAULT_COMPILE_CACHE_SIZE}. */
  readonly compileCacheSize?: number;
  /**
   * How often `compiled_models` is pruned after the prune at startup. Default:
   * {@link COMPILE_CACHE_PRUNE_INTERVAL_MS}.
   */
  readonly compileCachePruneIntervalMs?: number;
  /**
   * The repository's `git gc --auto` schedule. Defaults:
   * {@link REPOSITORY_MAINTENANCE_START_DELAY_MS} after the server is ready, then every
   * {@link REPOSITORY_MAINTENANCE_INTERVAL_MS}.
   */
  readonly repositoryMaintenance?: {
    readonly startDelayMs?: number;
    readonly intervalMs?: number;
  };
  /** How long the health check waits for the database. Default: {@link HEALTH_DATABASE_TIMEOUT_MS}. */
  readonly healthDatabaseTimeoutMs?: number;
  readonly healthRepositoryTimeoutMs?: number;
  /**
   * Whether the audit log holds a `ref-update` of `ref` to `commit`: the repair of a
   * merge or a create that a crash cut off records the event only when it is missing. Default:
   * the `audit_events` table with the default audit port; with a `recordAudit` of its own and
   * none given here, "recorded" (nothing is repaired twice into a port the app cannot read).
   */
  readonly refUpdateRecorded?: (ref: string, commit: string) => Promise<boolean>;
  readonly uploads?: {
    /** How long a staged upload can be committed. Default: {@link DEFAULT_UPLOAD_TTL_MS}. */
    readonly ttlMs?: number;
    /** Staged uploads kept at most. Default: {@link DEFAULT_STAGED_UPLOADS}. */
    readonly capacity?: number;
    /** Clock of the staged uploads (expiry). */
    readonly now?: () => number;
  };
  /**
   * Transport-bound grants of a user (ADR-0021), read on `grantAware` routes. Default:
   * live database invitations; tests may replace the source.
   */
  readonly grants?: GrantSource;
  /**
   * The audit port of every ref update and token and role-mapping change (ADR-0021, ADR-0024).
   * Default: the audit log in the database (`databaseAudit`). Tests pass their own to see the
   * events or make the record fail.
   */
  readonly recordAudit?: RecordAudit;
  /**
   * The port that records a commit the app wrote (`app_commits`). Default: the table
   * (`databaseAppCommits`). Tests pass their own to hold the record back.
   */
  readonly recordAppCommit?: RecordAppCommit;
  /**
   * How often the audit log is pruned after the prune at startup. Default:
   * {@link AUDIT_PRUNE_INTERVAL_MS} (daily).
   */
  readonly auditPruneIntervalMs?: number;
  /**
   * The approvals of documents (ADR-0049 §7): how often texts without a record are looked for after the first
   * time at startup (hourly), and how long that waits for a write to finish its own record (30 s).
   */
  readonly documentApprovals?: {
    readonly sweepIntervalMs?: number;
    readonly settleMs?: number;
    readonly retryAfterMs?: readonly number[];
  };
  /** How long a search in documents waits for those before it (#566). Default: ten seconds. */
  readonly documentSearchWaitMs?: number;
  /** How long a proposal list waits for its merge checks. Default: `CONFLICT_CHECK_WAIT_MS`. */
  readonly conflictWaitMs?: number;
  /**
   * How often API tokens that expired long ago are deleted after the prune at startup.
   * Default: {@link TOKEN_PRUNE_INTERVAL_MS} (daily).
   */
  readonly tokenPruneIntervalMs?: number;
  /**
   * How often interrupted interview submissions are recovered after the run when the app is
   * ready. Default: {@link SUBMISSION_RECOVERY_INTERVAL_MS}.
   */
  readonly submissionRecoveryIntervalMs?: number;
  /**
   * Clock of API tokens: creation, expiry, last use and the prune. Default: the system
   * clock. Tests move it to check expiry.
   */
  readonly now?: () => Date;
  /** The public demo's request limits (ADR-0037). Default: the constants of auth/public-demo.ts. */
  readonly publicDemoLimits?: PublicDemoLimits;
  /** The kinds of jobs of the knowledge container. Default: `KNOWLEDGE_JOB_HANDLERS`. */
  readonly knowledgeHandlers?: KnowledgeJobsOptions["handlers"];
  /** git pushes (ADR-0024): C4visual's hooks and how long a hook waits for the server. */
  readonly gitPush?: {
    /** Default: `defaultGitHooks()`, next to the running module. */
    readonly hooks?: GitHooks;
    /** Default: 5 minutes. */
    readonly hookTimeoutMs?: number;
  };
  /** git fetches: the cap of a `POST git-upload-pack` body. Default: 64 MiB. */
  readonly gitFetch?: {
    readonly maxRequestBytes?: number;
    /**
     * How long a client still sending a refused body keeps the connection after the 413.
     * Default: 2 seconds (`LINGER_MS`).
     */
    readonly lingerMs?: number;
  };
  /** The push mirror (ADR-0031); the URL and the token always come from `config.mirror`. */
  readonly mirror?: {
    /** Default: `GitWorkspace.pushMirror`. Tests count or fail pushes. */
    readonly push?: MirrorPush;
    /** The sweep and the longest backoff. Default: 10 minutes. */
    readonly sweepIntervalMs?: number;
    /** The wait after a first failure. Default: 30 seconds. */
    readonly backoffMs?: number;
    /** A push's limit. Default: 5 minutes. */
    readonly timeoutMs?: number;
  };
  /**
   * Email notifications (ADR-0036); the SMTP server and the sender always come from
   * `config.mail`. Tests pass a transport that records or refuses the mails, and their windows.
   */
  readonly mail?: {
    /** Default: SMTP as configured (nodemailer). */
    readonly transport?: MailTransport;
    /** The digest window. Default: 10 minutes. */
    readonly digestMs?: number;
    /** How young an event may be before it is read. Default: 2 seconds. */
    readonly settleMs?: number;
    /** The wait after a first failed delivery. Default: 1 minute. */
    readonly retryMs?: number;
  };
}

export const DEFAULT_COMPILE_CACHE_SIZE = 16;
/** How often interrupted interview submissions are recovered once the app is ready. */
export const SUBMISSION_RECOVERY_INTERVAL_MS = 60_000;

export const DEFAULT_UPLOAD_TTL_MS = 30 * 60_000;
export const DEFAULT_STAGED_UPLOADS = 16;
/** Element keys travel in the path, URL-encoded; Fastify's default allows 100 characters. */
const MAX_PARAM_LENGTH = 1024;

/** Never logged even if a serializer starts including headers. */
const REDACTED_LOG_PATHS = [
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
];

/**
 * Response compression (`@fastify/compress`): the API's answers from
 * {@link COMPRESS_THRESHOLD_BYTES} on, when the client accepts br or gzip. Compressed are JSON
 * (`application/json`, `+json` types) and the types the plugin's media type list marks compressible
 * (the import template's CSV, the SVG logo). Never the web app's files (registered before the
 * plugin), `text/event-stream` (the interview stream; its route also opts out) or `/git` (its routes
 * opt out: git negotiates its own encodings, and pack data is compressed already).
 */
export const COMPRESSED_TYPES = /^application\/(?:[\w.-]+\+)?json(?:\s*;|$)/i;
/** Smaller answers go out as they are: compressing them saves less than it costs. */
export const COMPRESS_THRESHOLD_BYTES = 1024;

/** URLs whose query carries secrets (the OIDC authorization code and state). */
const SECRET_QUERY_PATHS = new Set<string>([API.oidcCallback.path]);

interface LoggedRequest {
  readonly method?: string;
  readonly url?: string;
  readonly host?: string;
  readonly ip?: string;
  readonly socket?: { readonly remotePort?: number } | null;
}

/** Fastify's default request serializer, minus secret query strings. */
function serializeRequest(request: LoggedRequest) {
  let url = request.url;
  const query = url?.indexOf("?") ?? -1;
  if (url !== undefined && query !== -1 && SECRET_QUERY_PATHS.has(url.slice(0, query))) {
    url = `${url.slice(0, query)}?[redacted]`;
  }
  return {
    method: request.method,
    url,
    host: request.host,
    remoteAddress: request.ip,
    remotePort: request.socket?.remotePort,
  };
}

function statusOf(error: unknown): number {
  if (typeof error === "object" && error !== null && "statusCode" in error) {
    const { statusCode } = error;
    if (typeof statusCode === "number") return statusCode;
  }
  return 500;
}

/**
 * The public demo's legal pages for its banner (ADR-0037 amendment 2026-12-20): only those the
 * operator set; `null` without a public demo or without either.
 */
function publicDemoLinksOf(demo: Config["publicDemo"]): PublicDemoLinks | null {
  if (demo === null || (demo.imprintUrl === null && demo.privacyUrl === null)) return null;
  return {
    ...(demo.imprintUrl === null ? {} : { imprint: demo.imprintUrl }),
    ...(demo.privacyUrl === null ? {} : { privacy: demo.privacyUrl }),
  };
}

/**
 * Builds the Fastify app without listening, so tests can drive it with `inject()`. Database
 * queries run only from `ready()` on; migrate before that.
 */
export async function buildApp(config: Config, deps: AppDependencies): Promise<FastifyInstance> {
  // The warnings and errors for the support file (ADR-0056), read from the lines as they are written.
  const supportLog = new SupportLog();
  const app = fastify({
    // Fastify uses the plugin timeout for onReady too. It covers the whole startup recovery
    // hook, including multiple Git and SQL operations, before listen() can accept requests.
    pluginTimeout: 5 * 60_000,
    logger: {
      level: config.logLevel,
      redact: { paths: REDACTED_LOG_PATHS, censor: "[redacted]" },
      serializers: { req: serializeRequest, err: serializeError },
      hooks: {
        streamWrite: (line) => {
          supportLog.heard(line);
          return line;
        },
      },
      ...(deps.logStream ? { stream: deps.logStream } : {}),
    },
    routerOptions: { maxParamLength: MAX_PARAM_LENGTH },
    // C4V_TRUST_PROXY: the proxies whose X-Forwarded-For names the client (`request.ip`).
    trustProxy: config.trustProxy.length === 0 ? false : [...config.trustProxy],
  });
  // Close hooks run in reverse order of registration: registered first, this one runs last.
  const { afterClose } = deps;
  if (afterClose !== undefined) app.addHook("onClose", () => afterClose());
  const { db } = deps;
  const secure = new URL(config.publicUrl).protocol === "https:";
  const cookie = sessionCookie(secure);
  const localAdmin =
    deps.localAdmin === undefined
      ? createLocalAdmin(config.localAdmin, deps.scryptParams)
      : deps.localAdmin;
  // The one check of a user name and password (ADR-0038): the admin or a local account.
  const loginThrottle = createLoginThrottle(deps.now ? { now: deps.now } : {});
  // Finish the stand-in hash at startup, before any login request can use it.
  const credentials = await createCredentials({
    db,
    localAdmin,
    localAccounts: config.localAccounts.enabled,
    ...(deps.scryptParams ? { scryptParams: deps.scryptParams } : {}),
  });
  const oidc = config.oidc === null ? null : createOidcClient(config.oidc);
  const sessionTtlHours = config.session.ttlHours;
  // The public demo (ADR-0037): its visitor (named at startup) and its request limits.
  const clock = deps.now;
  const publicDemo =
    config.publicDemo === null
      ? null
      : createPublicDemo({
          ...(clock === undefined ? {} : { now: () => clock().getTime() }),
          ...(deps.publicDemoLimits === undefined ? {} : { limits: deps.publicDemoLimits }),
        });

  // The public demo's verified commits: set in `onReady` and after a demo load.
  const publicDemoCommits = config.publicDemo === null ? null : new PublicDemoCommits();

  let repository: Promise<GitWorkspace> | undefined =
    deps.workspace && Promise.resolve(deps.workspace);
  let { compile, applyOperations, compilePool } = deps;
  // Who a compile runs for: the pools let one user hold only some of their workers.
  const compileCallers = new CompileCallers();
  // The app's pools: crashes log at warn, and each worker's heap has the configured cap.
  const poolOptions = {
    size: config.compileWorkers,
    log: app.log,
    caller: compileCallers.current,
    ...(config.compileWorkerMemoryMb === null
      ? {}
      : { memoryLimitMb: config.compileWorkerMemoryMb }),
  };
  if (compile === undefined || applyOperations === undefined) {
    compilePool ??= new CompilePool(poolOptions);
    compile ??= compilePool.compile;
    applyOperations ??= compilePool.applyOperations;
  }
  const interviewPool = deps.interviewPool ?? compilePool ?? new CompilePool(poolOptions);
  if (deps.interviewPool === undefined && interviewPool !== compilePool)
    app.addHook("onClose", () => interviewPool.close());
  if (compilePool !== undefined) {
    const pool = compilePool;
    // After the server stopped answering; workers start only when a compile needs one.
    app.addHook("onClose", () => pool.close());
  }
  const compileCache = new CompileCache({
    db,
    engineVersion: deps.engineVersion ?? (await engineVersion()),
    capacity: deps.compileCacheSize ?? DEFAULT_COMPILE_CACHE_SIZE,
    log: app.log,
  });
  const workspace = () => {
    repository ??= openRepository(config.repoPath, deps.gitRunner);
    return repository;
  };
  const mirror = new MirrorService({
    config: config.mirror,
    workspace,
    log: app.log,
    ...(deps.mirror?.push ? { push: deps.mirror.push } : {}),
    ...(deps.mirror?.sweepIntervalMs === undefined
      ? {}
      : { sweepIntervalMs: deps.mirror.sweepIntervalMs }),
    ...(deps.mirror?.backoffMs === undefined ? {} : { backoffMs: deps.mirror.backoffMs }),
    ...(deps.mirror?.timeoutMs === undefined ? {} : { timeoutMs: deps.mirror.timeoutMs }),
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("mirror", mirror);
  // Before the pool and the other services close: kills a running push, ends the sweep.
  app.addHook("onClose", () => mirror.stop());
  // Every channel's ref updates reach the mirror through the audit port (mirroredAudit).
  // So do the approvals of documents (approvedAudit, ADR-0049 §7), which read the models made below.
  const approvals = new DocumentApprovals({
    db,
    models: () => models,
    log: app.log,
    ...(deps.documentApprovals?.settleMs === undefined
      ? {}
      : { settleMs: deps.documentApprovals.settleMs }),
    ...(deps.documentApprovals?.retryAfterMs === undefined
      ? {}
      : { retryAfterMs: deps.documentApprovals.retryAfterMs }),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const settled = settledAudit(
    approvedAudit(mirroredAudit(deps.recordAudit ?? databaseAudit(db), mirror), approvals),
    () => readerReports,
  );
  const recordAudit: typeof settled = async (event, tx) => {
    await settled(event, tx);
    // Who approves an open proposal may be somebody else now (ADR-0051).
    if (event.type === "ref-update") proposals.refsMoved();
  };
  const auditPrune = scheduleAuditPrune({
    prune: () => pruneAuditEvents(db, config.auditRetentionDays),
    intervalMs: deps.auditPruneIntervalMs ?? AUDIT_PRUNE_INTERVAL_MS,
    log: app.log,
  });
  app.addHook("onClose", () => auditPrune.stop());
  const tokenPrune = scheduleTokenPrune({
    prune: () => pruneExpiredApiTokens(db, deps.now?.()),
    intervalMs: deps.tokenPruneIntervalMs ?? TOKEN_PRUNE_INTERVAL_MS,
    log: app.log,
  });
  app.addHook("onClose", () => tokenPrune.stop());
  const budgetExpiry = scheduleBudgetExpiry({
    expire: () => expireBudgetReservations(db, deps.now?.()),
    log: app.log,
  });
  app.addHook("onClose", () => budgetExpiry.stop());
  const recordAppCommit = deps.recordAppCommit ?? databaseAppCommits(db);
  const directCommits = new DirectCommitIntents(db, recordAppCommit, app.log);
  const models = new ModelService({
    workspace,
    cache: compileCache,
    compile,
    applyOperations,
    compareDiagrams: deps.compareDiagrams ?? (compilePool ?? interviewPool).compareDiagrams,
    diagramNodes: deps.diagramNodes ?? (compilePool ?? interviewPool).diagramNodes,
    diagramBranches: deps.diagramBranches ?? (compilePool ?? interviewPool).diagramBranches,
    recordAudit,
    recordAppCommit,
    directCommits,
    log: app.log,
    // A public demo serves by id only the commits its content check verified (ADR-0037).
    ...(publicDemoCommits === null ? {} : { verifiedCommits: publicDemoCommits }),
  });
  app.decorate("models", models);
  const cachePrune = scheduleCachePrune({
    prune: () => models.pruneCache(config.compileCache),
    intervalMs: deps.compileCachePruneIntervalMs ?? COMPILE_CACHE_PRUNE_INTERVAL_MS,
    log: app.log,
  });
  app.addHook("onClose", () => cachePrune.stop());
  // `git gc --auto` on a timer: no push, no pack otherwise. Stopped before the app's
  // repository goes away: `stop` waits for a running gc.
  const repositoryMaintenance = scheduleRepositoryMaintenance({
    maintain: async () => (await workspace()).maintain(),
    ...(deps.repositoryMaintenance?.startDelayMs === undefined
      ? {}
      : { startDelayMs: deps.repositoryMaintenance.startDelayMs }),
    ...(deps.repositoryMaintenance?.intervalMs === undefined
      ? {}
      : { intervalMs: deps.repositoryMaintenance.intervalMs }),
    log: app.log,
  });
  app.addHook("onClose", () => repositoryMaintenance.stop());
  const refUpdateRecorded =
    deps.refUpdateRecorded ??
    (deps.recordAudit === undefined
      ? (ref: string, commit: string) => hasRefUpdate(db, ref, commit)
      : undefined);
  const proposals = new ProposalService({
    db,
    models,
    workspace,
    limits: config.upload,
    ...(deps.conflictWaitMs === undefined ? {} : { conflictWaitMs: deps.conflictWaitMs }),
    recordAudit,
    ...(refUpdateRecorded === undefined ? {} : { refUpdateRecorded }),
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("proposals", proposals);
  app.addHook("onClose", () => proposals.stop());
  // Comments on processes and steps (ADR-0044): app data that follows a rename onto `main`.
  const processComments = new ProcessCommentService({
    db,
    models,
    recordAudit,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  models.onKeysRenamedOnMain((renamed) => processComments.followRenames(renamed));
  // Reports of readers (ADR-0052): app data without an author.
  const readerReports = new ReaderReportService({
    db,
    models,
    history: (head) => approvals.histories.aside(head),
    recordAudit,
    log: app.log,
    publicDemo: config.publicDemo !== null,
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("readerReports", readerReports);
  models.onKeysRenamedOnMain((renamed) => readerReports.followRenames(renamed));
  const readerReportUpkeep = schedule({
    job: async () => {
      const deleted = await readerReports.upkeep();
      if (deleted > 0) app.log.info({ deleted }, "closed reader reports deleted");
    },
    intervalMs: READER_REPORT_UPKEEP_INTERVAL_MS,
    onError: (error) => app.log.error({ err: error }, "reader reports: upkeep failed"),
  });
  app.addHook("onClose", () => readerReportUpkeep.stop());
  // Texts without an approval get one from their commit: at startup (onReady), then every hour.
  const approvalSweep = approvals.schedule(deps.documentApprovals?.sweepIntervalMs);
  app.decorate("documentApprovals", approvals);
  app.addHook("onClose", async () => {
    await Promise.all([approvals.stop(), approvalSweep.stop()]);
  });
  // „Gilt weiterhin“, and since when a document's step is another one (#571).
  const confirmations = new DocumentConfirmations({
    db,
    models: () => models,
    approvals,
    recordAudit,
    ...(deps.now ? { now: deps.now } : {}),
  });
  const origins = new ChangeOrigins({ db, models: () => models, approvals });
  // The words of the documents (#566): made at startup (onReady), every hour, and by a search that misses one.
  const search = new DocumentSearch({
    db,
    models: () => models,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.documentSearchWaitMs === undefined ? {} : { waitMs: deps.documentSearchWaitMs }),
  });
  const searchSweep = search.schedule();
  app.decorate("documentSearch", search);
  app.addHook("onClose", () => searchSweep.stop());
  // The pictures of documents (ADR-0049 §6).
  const pictures = new PictureService({
    db,
    maxBytes: config.pictures.maxBytes,
    shelves: {
      document: {
        maxTotalBytes: config.pictures.maxTotalBytes,
        uses: documentPictureUses(models),
      },
      knowledge: { maxTotalBytes: config.knowledge.allPictureBytes, uses: knowledgePictureUses },
    },
    recordAudit,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  // Documentation about systems that others wrote (ADR-0053).
  const pageChecker = deps.pageChecker ?? new PageChecker();
  const entrance = new KnowledgeEntrance({
    db,
    pictures,
    checker: pageChecker,
    limits: config.knowledge,
    recordAudit,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("knowledgeEntrance", entrance);
  const uploadedFiles = new KnowledgeFiles({
    db,
    ...{ entrance, pictures, recordAudit },
    limits: config.knowledge,
    held: (tx) => knowledgeJobs.heldSubjects(tx),
    onItsWay: () => {
      const { taken } = knowledgeFiles;
      return taken?.hasBegun === true ? taken.of[0] : undefined;
    },
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  const knowledgeAnchors = new KnowledgeAnchors({ db, models });
  models.onKeysRenamedOnMain((renamed) => knowledgeAnchors.followOnMain(renamed));
  models.onKeysRenamedInScenario((renamed) => knowledgeAnchors.followInScenario(renamed));
  const knowledgeTidy = new KnowledgeTidy({
    db,
    pictures,
    held: () => knowledgeJobs.heldSubjects(),
    rest: () => new Promise((resolve) => setTimeout(resolve, 20)),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const knowledgeUpkeep = schedule({
    job: async () => {
      const deleted = await knowledgeTidy.run();
      if (deleted > 0) app.log.info({ deleted }, "knowledge: states nobody reads deleted");
    },
    intervalMs: KNOWLEDGE_TIDY_INTERVAL_MS,
    onError: (error) => app.log.error({ err: error }, "knowledge: tidying up failed"),
  });
  const pictureRecount = schedule({
    job: async () => {
      await pictures.recount();
      await knowledgeTidy.recountTexts();
    },
    intervalMs: PICTURE_RECOUNT_INTERVAL_MS,
    onError: (error) =>
      app.log.error({ err: error }, "pictures and knowledge texts: counting failed"),
  });
  app.addHook("onClose", async () => {
    knowledgeTidy.stop();
    await Promise.all([knowledgeUpkeep.stop(), pictureRecount.stop(), pageChecker.close()]);
  });
  // The search of the knowledge base (#665): its index makes itself, beside the start and never before it.
  const meaning = new Meaning({
    ...{ db, log: app.log, isOn: config.searchByMeaning },
    isHere: () => knowledgePresence.isHere,
  });
  const passageIndex = new PassageIndex({
    db,
    models: () => models,
    log: app.log,
    changed: (gone) => (gone ? meaning.passagesGone() : meaning.wake()),
  });
  const passageSweep = passageIndex.schedule();
  app.decorate("passageIndex", passageIndex);
  const knowledgeSearch = new KnowledgeSearch({
    db,
    models: () => models,
    index: passageIndex,
    meaning,
    statesOnMain: (commit) => approvals.statesAt("main", commit),
    isDemo: (ref) => isOfDemo(ref, { models, workspace }),
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.documentSearchWaitMs === undefined ? {} : { waitMs: deps.documentSearchWaitMs }),
  });
  app.decorate("knowledgeSearch", knowledgeSearch);
  app.decorate("knowledgeMeaning", meaning);
  app.addHook("onClose", async () => {
    await passageSweep.stop();
    await meaning.close();
  });
  // „Zu erledigen“ (#573): reads what the services above keep.
  const texts = new VersionTexts({
    approvals,
    log: app.log,
    now: deps.now ?? (() => new Date()),
  });
  const waiting = new WaitingService({
    db,
    models,
    proposals,
    reports: readerReports,
    texts,
    knowledge: knowledgeAnchors,
    showsKnowledge: async () => !(await readAreasOff(db)).includes("knowledge"),
    updates: () => sourcesToUpdate(db, deps.now?.() ?? new Date()),
    log: app.log,
  });
  app.decorate("waiting", waiting);
  app.addHook("onClose", () => texts.stop());
  // Email notifications (ADR-0036): reads the proposals' timeline, so no write path calls it.
  const mail = new MailService({
    config: config.mail,
    publicUrl: config.publicUrl,
    product: config.branding.name,
    db,
    log: app.log,
    recordAudit,
    workspaceLocale: workspaceLocaleReader(models, app.log),
    decided: (rows) => proposals.decided(rows),
    waiting: () => waiting.everything(),
    ...(deps.mail?.transport ? { transport: deps.mail.transport } : {}),
    ...(deps.mail?.digestMs === undefined ? {} : { digestMs: deps.mail.digestMs }),
    ...(deps.mail?.settleMs === undefined ? {} : { settleMs: deps.mail.settleMs }),
    ...(deps.mail?.retryMs === undefined ? {} : { retryMs: deps.mail.retryMs }),
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("mail", mail);
  app.addHook("onClose", () => mail.stop());
  const staged = new StagedUploads({
    ttlMs: deps.uploads?.ttlMs ?? DEFAULT_UPLOAD_TTL_MS,
    capacity: deps.uploads?.capacity ?? DEFAULT_STAGED_UPLOADS,
    ...(deps.uploads?.now ? { now: deps.uploads.now } : {}),
  });

  // First, so the auth's queries count to a request's waits too.
  deps.loadMonitor?.register(app);
  // Before the routes: every handler's compiles run for its request's user.
  compileCallers.register(app);
  // Their refusals and failures, without the caller.
  registerAnonymousRoutes(app);
  // Before every route and handler, so each answer carries them (401s and 404s included).
  registerSecurityHeaders(app);
  // Cookie parsing must be in place before the access-control hook runs.
  await app.register(fastifyCookie, { secret: config.session.secret });
  const grantSource = deps.grants ?? invitationGrantSource(db, deps.now);
  // The knowledge container (ADR-0053 §3): it asks for jobs, and only its credential opens their routes.
  const knowledgeClosing = new AbortController();
  const knowledgePresence = new ContainerPresence({
    db,
    version: buildInfo().version,
    configured: config.knowledgeContainer.token !== null,
    now: deps.now ?? (() => new Date()),
    log: app.log,
  });
  app.addHook("onListen", async () => knowledgePresence.opened());
  const onSiteRest: OnSiteRest = (state, how) => siteUpdates.onRest(state, how);
  const knowledgeJobs = new KnowledgeJobs({
    db,
    log: app.log,
    isUpdating: () => knowledgePresence.isUpdating,
    ...(deps.now ? { now: deps.now } : {}),
    handlers:
      deps.knowledgeHandlers ?? knowledgeJobHandlers(db, entrance, uploadedFiles, onSiteRest),
  });
  app.decorate("knowledgeJobs", knowledgeJobs);
  const isKnowledgeConnected = async () => (await knowledgePresence.state()).state === "connected";
  // Reading a site into a source (#662), and reading it again (#663).
  const knowledgeSites = new KnowledgeSites({
    db,
    entrance,
    jobs: knowledgeJobs,
    hosts: config.knowledgeContainer.hosts,
    mostPages: config.knowledge.pages,
    isConnected: isKnowledgeConnected,
    recordAudit,
    onRest: onSiteRest,
    ...(deps.now ? { now: deps.now } : {}),
  });
  const siteUpdates = new SiteUpdates({
    db,
    sites: knowledgeSites,
    entrance,
    hosts: config.knowledgeContainer.hosts,
    isConnected: isKnowledgeConnected,
    recordAudit,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("knowledgeUpdates", siteUpdates);
  const knowledgeUpdateLook = schedule({
    job: () => siteUpdates.run(),
    intervalMs: KNOWLEDGE_UPDATES_INTERVAL_MS,
    onError: (error) => app.log.error({ err: error }, "knowledge: looking for updates failed"),
  });
  app.addHook("onClose", () => knowledgeUpdateLook.stop());
  // Files on their way into the container.
  const knowledgeFiles = new FilePassages({
    jobs: knowledgeJobs,
    state: () => knowledgePresence.state(),
    closing: knowledgeClosing.signal,
  });
  app.decorate("knowledgeFiles", knowledgeFiles);
  // Every few seconds, so a database that is away for an hour must not fill the log.
  const watchErrors = new Seldom(60_000);
  const knowledgeWatch = schedule({
    job: () => {
      knowledgePresence.watch();
      return knowledgeJobs.watch();
    },
    intervalMs: KNOWLEDGE_WATCH_MS,
    onError: (error) => {
      if (watchErrors.may()) app.log.error({ err: error }, "knowledge jobs: watch failed");
    },
  });
  // Before the server waits for its open requests: those of the container end at once.
  app.addHook("preClose", async () => {
    knowledgeClosing.abort();
    knowledgeJobs.close();
  });
  app.addHook("onClose", () => knowledgeWatch.stop());
  const requestMemory = new RequestMemory(() => (deps.now?.() ?? new Date()).getTime());
  app.decorate("requestMemory", requestMemory);
  // A save whose connection was torn has no open request the server would wait for.
  app.addHook("preClose", () => requestMemory.settled());
  registerAccessControl(app, {
    db,
    cookie,
    grants: grantSource,
    publicUrl: config.publicUrl,
    ...(deps.now ? { now: deps.now } : {}),
    // MCP sign-in (ADR-0034): `/mcp` takes OAuth access tokens and its 401s name the metadata.
    resourceMetadataUrl: config.mcpOAuth ? oauthServer(config.publicUrl).resourceMetadataUrl : null,
    publicDemo,
    knowledge: knowledgeGuard({
      token: config.knowledgeContainer.token,
      version: buildInfo().version,
      presence: knowledgePresence,
      jobs: knowledgeJobs,
      closing: knowledgeClosing.signal,
    }),
  });

  app.setErrorHandler((error, request, reply) => {
    // The request's own log is silent there and holds the user id.
    const log = request.routeOptions.config.anonymous === true ? app.log : request.log;
    // The pattern of the route, for the support file: never the address, which names what somebody opened.
    const { url } = request.routeOptions;
    const route = url === undefined ? {} : { route: `${request.method} ${url}` };
    // Deliberate answers; whoever throws a 5xx one has logged its cause.
    if (error instanceof ApiProblem) {
      // A code the contract route does not declare: a 500 in tests and `pnpm dev`.
      const undeclared = undeclaredProblem(request, error, config.undeclaredErrors);
      if (undeclared !== null) return reply.code(500).send(undeclared);
      return reply.code(error.statusCode).send(error.body);
    }
    if (error instanceof CompilePoolError) {
      return reply.code(503).send(compilePoolProblem(error));
    }
    if (
      error instanceof DrizzleQueryError &&
      ["/api/v1/interviews", "/api/v1/interview-invitations", "/api/v1/interview-proposals"].some(
        (prefix) =>
          request.routeOptions.url === prefix || request.routeOptions.url?.startsWith(`${prefix}/`),
      )
    ) {
      // Management/cancellation helpers also touch retained sessions outside the store facade.
      // Never attach the original SQL error: its parameters or constraint detail can be private.
      log.error({ dependency: "interview_storage", ...route }, "Interview SQL operation failed");
      return reply.code(503).send(
        apiError("service_unavailable", "Interview state storage is unavailable", {
          dependency: "interview_storage",
        }),
      );
    }
    const status = statusOf(error);
    // A request error of Fastify itself (4xx) is the client's, whatever code it carries: a client
    // that hangs up inside its body is `ECONNRESET` "aborted" with status 400, not a database.
    const requestError = status >= 400 && status < 500;
    // A database that does not answer: refused, lost or timed-out connections, a
    // statement cancelled for its timeout. "Unavailable, retry", not an internal error.
    if (!requestError && isDatabaseUnavailableError(error)) {
      log.error({ err: error, ...route }, "database unavailable");
      return reply
        .code(503)
        .send(apiError("service_unavailable", "Database unavailable", { dependency: "database" }));
    }
    if (error instanceof WorkspaceError && error.code === "git-failed") {
      log.error({ err: error, ...route }, "git failed");
      return reply.code(503).send(apiError("service_unavailable", "Repository unavailable"));
    }
    if (!requestError || !(error instanceof Error)) {
      log.error({ err: error, ...route }, "request failed");
      // A workspace file the server cannot read (#354): the answer names it, for whoever passed
      // a route's role check and may read the ref. Never for a public route or the public
      // demo's visitor. No retry helps: the file is renamed in the repository itself.
      const unreadable =
        request.auth !== null && request.auth.visitor !== true
          ? unreadableFileDetails(error)
          : null;
      return reply
        .code(500)
        .send(apiError("internal_error", "Internal server error", unreadable ?? undefined));
    }
    // 4xx errors raised by Fastify itself, e.g. an unparsable JSON body.
    return reply.code(status).send(apiError(codeForStatus(status), error.message));
  });
  // The built web app; `null` (logged) if it is missing. Its shell answers what no route matched.
  const spa = await registerSpa(app, config.webDir, {
    noindex: config.publicDemo?.noindex === true,
  });
  app.setNotFoundHandler(
    (request, reply) =>
      spa?.notFound(request, reply) ?? reply.code(404).send(apiError("not_found", "Not found")),
  );

  // Response compression, for the routes added from here on (`compress: false` opts one
  // out): after the web app's, whose files go out as they are. Request bodies are never inflated
  // here: the git routes inflate their own.
  await app.register(fastifyCompress, {
    globalDecompression: false,
    customTypes: COMPRESSED_TYPES,
    threshold: COMPRESS_THRESHOLD_BYTES,
    // zstd is experimental in Node 24; brotli runs at the plugin's quality 4.
    encodings: ["br", "gzip"],
  });
  // The company branding: no session, so the sign-in page shows it too.
  registerBrandingRoutes(app, { branding: config.branding });
  registerHealthRoutes(app, {
    db,
    repository: repositoryHealth(workspace, deps.gitRunner),
    ...(deps.healthDatabaseTimeoutMs === undefined
      ? {}
      : { databaseTimeoutMs: deps.healthDatabaseTimeoutMs }),
    ...(deps.healthRepositoryTimeoutMs === undefined
      ? {}
      : { repositoryTimeoutMs: deps.healthRepositoryTimeoutMs }),
    ...(compilePool === undefined ? {} : { compilePoolStats: () => compilePool.stats }),
  });
  const ai = config.ai;
  let interviewAgent: InterviewAgent | undefined;
  // One provider client for the interviews and the admin's connection check.
  const interviewAnthropic =
    ai.apiKey === null
      ? null
      : (deps.interviewAnthropic ?? new InterviewAnthropic({ apiKey: ai.apiKey }));
  const aiProviderStatus = new AiProviderStatus();
  registerAiSettingsRoutes(app, {
    db,
    disabled: (turnIds) => interviewAgent?.cancelTurns(turnIds),
    draftsDisabled: () => app.draftRuns.switchedOff(),
    recordAudit,
    keyConfigured: ai.apiKey !== null,
    defaultModel: ai.defaultModel,
    anthropic: interviewAnthropic,
    providerStatus: aiProviderStatus,
    ...(deps.now ? { now: deps.now } : {}),
  });
  // The AI review reports of value streams (ADR-0045): their own client for a longer call.
  const reportAnthropic =
    ai.apiKey === null
      ? null
      : (deps.reportAnthropic ??
        deps.interviewAnthropic ??
        new InterviewAnthropic({ apiKey: ai.apiKey, timeoutMs: VALUE_STREAM_REPORT_TIMEOUT_MS }));
  const reportsClosing = new AbortController();
  app.addHook("preClose", async () => reportsClosing.abort());
  const valueStreamReports = new ValueStreamReportService({
    db,
    compiledMain: () => models.getCompiled("main"),
    anthropic: reportAnthropic,
    recordAudit,
    defaultModel: ai.defaultModel,
    providerStatus: aiProviderStatus,
    signal: reportsClosing.signal,
    log: app.log,
    models,
    ...(deps.now ? { now: deps.now } : {}),
  });
  // Ideas of the reports as draft change proposals (#399): the report budget, the one write path.
  const valueStreamDrafts = new ValueStreamDraftService({
    db,
    edits: { models, proposals, limits: config.upload },
    reports: valueStreamReports,
    compiledMain: () => models.getCompiled("main"),
    anthropic: reportAnthropic,
    defaultModel: ai.defaultModel,
    providerStatus: aiProviderStatus,
    signal: reportsClosing.signal,
    recordAudit,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  // The weekly schedules of the reports (#398): checked every hour, a lease per schedule.
  const valueStreamReportScheduler = new ValueStreamReportScheduler({
    db,
    reports: valueStreamReports,
    compiledMain: () => models.getCompiled("main"),
    workspaceLocale: workspaceLocaleReader(models, app.log),
    mail,
    keyConfigured: ai.apiKey !== null,
    defaultModel: ai.defaultModel,
    recordAudit,
    signal: reportsClosing.signal,
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  const valueStreamReportSchedule = scheduleValueStreamReports({
    run: () => valueStreamReportScheduler.runDue(),
    log: app.log,
    ...(deps.valueStreamReportScheduleIntervalMs === undefined
      ? {}
      : { intervalMs: deps.valueStreamReportScheduleIntervalMs }),
  });
  app.addHook("onClose", () => valueStreamReportSchedule.stop());
  models.onKeysRenamedOnMain((renamed) => followValueStreamRenames(db, renamed, app.log));
  registerValueStreamReportRoutes(app, {
    reports: valueStreamReports,
    drafts: valueStreamDrafts,
    schedules: valueStreamReportScheduler,
  });
  // Administration → KI-Assistent → "Projektbriefing" (ADR-0017, update 2026-11-16).
  registerInterviewBriefingRoutes(app, { db, recordAudit });
  // Administration → "Spiegelung": the mirror's status and "Jetzt spiegeln".
  registerMirrorRoutes(app, { mirror, recordAudit });
  registerSupportFileRoute(
    app,
    new SupportFile({
      ...{ db, config, log: supportLog, now: deps.now ?? (() => new Date()), env: process.env },
      ...{ presence: knowledgePresence, jobs: knowledgeJobs, meaning, mail, mirror },
      compilePool: () => compilePool?.stats,
      aiStatus: aiProviderStatus,
    }),
  );
  // Administration → „Wissens-Container“, and what the container itself asks (ADR-0053 §3).
  registerKnowledgeContainerRoutes(app, {
    presence: knowledgePresence,
    jobs: knowledgeJobs,
    meaning,
    version: buildInfo().version,
  });
  registerKnowledgeJobRoutes(app, {
    meaning,
    jobs: knowledgeJobs,
    files: knowledgeFiles,
    closing: knowledgeClosing.signal,
    maxPictureBytes: config.pictures.maxBytes,
  });
  // Administration → "E-Mail" and Konto → "Benachrichtigungen" (ADR-0036).
  registerMailRoutes(app, { mail, recordAudit });
  // A takeover or pause replaces only the writer: its turn and pool slot stop, while a read-only
  // participant preview (own admission key) keeps running. Expiry, revocation and cancellation end
  // the participant's access, so they also cancel that preview.
  const cancelInterviewWork = (id: string, scope: "writer" | "session") => {
    interviewAgent?.cancel(id);
    interviewPool.cancelInterviewSession(id);
    if (scope === "session") interviewPool.cancelInterviewSession(interviewPreviewPoolKey(id));
  };
  const interviewSessions = new InterviewSessionStore({
    db,
    log: app.log,
    keyConfigured: ai.apiKey !== null,
    ...(deps.now ? { now: deps.now } : {}),
    cancelLocal: cancelInterviewWork,
  });
  const interviewMaintenance = scheduleInterviewMaintenance({
    run: async () => {
      await readAiSettings(db, ai.defaultModel);
      await deleteExpiredPendingInvitations(db, deps.now?.() ?? new Date());
      return maintainInterviewSessions(db, interviewSessions);
    },
    log: app.log,
  });
  app.addHook("onClose", () => interviewMaintenance.stop());
  const interviewDrafts = new InterviewDraftService({
    models,
    sessions: interviewSessions,
    pool: interviewPool,
    limits: config.upload,
    log: app.log,
  });
  app.decorate("interviewDrafts", interviewDrafts);
  interviewAgent = new InterviewAgent({
    db,
    sessions: interviewSessions,
    drafts: interviewDrafts,
    anthropic: interviewAnthropic,
    providerFailed: (reason, at) => aiProviderStatus.recordFailure(reason, at),
    compiledCommit: (commit) => models.compiledCommit(commit),
    readBlobs: (ids) => models.readBlobs(ids),
    diagramNodes: async (commit, path) => {
      const xml = await models.readFile(commit, path);
      return xml === null ? null : models.diagramNodes(xml);
    },
    log: app.log,
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("interviewAgent", interviewAgent);
  app.addHook("onClose", () => interviewAgent?.cancelAll());
  const liveInterviewPrincipal = (request: import("fastify").FastifyRequest) =>
    livePrincipalOf(request, db, grantSource, deps.now);
  const interviewSubmissionRecovery = new InterviewSubmissionRecovery({
    db,
    sessions: interviewSessions,
    models,
    pool: interviewPool,
    proposals,
    limits: config.upload,
    log: app.log,
  });
  const interviewSubmissions = new InterviewSubmissionService({
    db,
    sessions: interviewSessions,
    models,
    pool: interviewPool,
    proposals,
    limits: config.upload,
    log: app.log,
    recovery: interviewSubmissionRecovery,
  });
  registerInterviewSubmissionRoutes(app, {
    submissions: interviewSubmissions,
    principal: liveInterviewPrincipal,
  });
  const submissionRecoveryController = new AbortController();
  // Started on ready, after the first run: before it the database may not be migrated yet.
  let submissionRecoveryTimer: NodeJS.Timeout | undefined;
  function startSubmissionRecovery(): void {
    if (submissionRecoveryController.signal.aborted || submissionRecoveryTimer) return;
    submissionRecoveryTimer = setInterval(() => {
      void recoverSubmissions();
    }, deps.submissionRecoveryIntervalMs ?? SUBMISSION_RECOVERY_INTERVAL_MS);
    submissionRecoveryTimer.unref();
  }
  let submissionRecoveryRunning: Promise<void> | undefined;
  function recoverSubmissions(): Promise<void> {
    if (submissionRecoveryController.signal.aborted) return Promise.resolve();
    submissionRecoveryRunning ??= interviewSubmissionRecovery
      .run(submissionRecoveryController.signal)
      .then(() => undefined)
      .catch((error: unknown) => {
        app.log.error({ err: error }, "Interview submission recovery failed");
      })
      .finally(() => {
        submissionRecoveryRunning = undefined;
      });
    return submissionRecoveryRunning;
  }
  app.addHook("preClose", async () => {
    clearInterval(submissionRecoveryTimer);
    submissionRecoveryController.abort();
  });
  app.addHook("onClose", async () => {
    clearInterval(submissionRecoveryTimer);
    await submissionRecoveryRunning;
  });
  registerInterviewDraftRoutes(app, { drafts: interviewDrafts, principal: liveInterviewPrincipal });
  registerInterviewStreamRoutes(app, {
    agent: interviewAgent,
    sessions: interviewSessions,
    drafts: interviewDrafts,
    principal: liveInterviewPrincipal,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerInterviewSessionRoutes(app, {
    db,
    models,
    sessions: interviewSessions,
    ...(deps.interviewReplan ? { replan: deps.interviewReplan } : {}),
    drafts: interviewDrafts,
    principal: liveInterviewPrincipal,
    mail: mail.enabled,
    keyConfigured: ai.apiKey !== null,
    defaultModel: ai.defaultModel,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerInterviewRoutes(app, {
    cancelSession: (id) => cancelInterviewWork(id, "session"),
    mail,
    db,
    models,
    recordAudit,
    keyConfigured: ai.apiKey !== null,
    defaultModel: ai.defaultModel,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerAuthRoutes(app, {
    db,
    cookie,
    localAdmin,
    credentials,
    loginThrottle,
    localAccounts: config.localAccounts.enabled,
    recordAudit,
    oidc,
    sessionTtlHours,
    ...(deps.now ? { now: deps.now } : {}),
    aiState: async () => {
      const settings = await readAiSettings(db, ai.defaultModel);
      const keyConfigured = ai.apiKey !== null;
      return {
        aiAvailable: settings.enabled && keyConfigured,
        aiUses: aiUses(settings, keyConfigured),
      };
    },
    areasOff: () => readAreasOff(db),
    gitHttp: config.gitHttp,
    mcpOAuth: config.mcpOAuth,
    mail: mail.enabled,
    workspaceLocale: workspaceLocaleReader(models, app.log),
    publicUrl: config.publicUrl,
    publicDemo,
    publicDemoLinks: publicDemoLinksOf(config.publicDemo),
    secureCookie: secure,
    ...(deps.failedLoginAuditMs === undefined
      ? {}
      : { failedLoginAuditMs: deps.failedLoginAuditMs }),
    ...(deps.failedLoginAuditSchedule === undefined
      ? {}
      : { failedLoginAuditSchedule: deps.failedLoginAuditSchedule }),
  });
  registerOidcRoutes(app, {
    db,
    cookie,
    stateCookie: loginStateCookie(secure),
    oidc,
    sessionTtlHours,
    publicUrl: config.publicUrl,
    recordAudit,
    interviews: {
      keyConfigured: ai.apiKey !== null,
      cancelLocal: (id) => cancelInterviewWork(id, "session"),
    },
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerApiTokenRoutes(app, { db, recordAudit, ...(deps.now ? { now: deps.now } : {}) });
  registerPreferenceRoutes(app, { db });
  registerAreaRoutes(app, { db, models, recordAudit });
  registerColourProfileRoutes(app, { db, recordAudit });
  registerPictureRoutes(app, { models, pictures, limits: config.pictures });
  registerKnowledgeUploadRoutes(app, { files: knowledgeFiles });
  const knowledgeSourceService = new KnowledgeSourceService({
    db,
    model: async (ref) => {
      const compiled = await models.getCompiled(ref);
      if (compiled === null) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
      return compiled.result.model;
    },
    hasRef: async (ref) => (await models.resolve(ref)) !== null,
    pictures,
    recordAudit,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerKnowledgeRoutes(app, {
    files: knowledgeFiles,
    uploaded: uploadedFiles,
    fileBytes: config.knowledge.fileBytes,
    pictureBytes: config.pictures.maxBytes,
    zip: config.knowledge.zip,
    dictionaryBytes: config.knowledge.dictionaryBytes,
    container: isKnowledgeConnected,
    entrance,
    stopFilling: (state) => knowledgeJobs.stop(state),
    index: passageIndex,
    models: () => models,
    search: knowledgeSearch,
    sites: knowledgeSites,
    updates: siteUpdates,
    sources: knowledgeSourceService,
  });
  registerDocumentRoutes(app, {
    db,
    models,
    approvals,
    confirmations,
    origins,
    pictures,
    search,
  });
  registerRoleMappingRoutes(app, { db, recordAudit });
  registerRoleAssignmentRoutes(app, { db, recordAudit, ...(deps.now ? { now: deps.now } : {}) });
  registerLocalAccountRoutes(app, {
    db,
    recordAudit,
    credentials,
    loginThrottle,
    localAccounts: config.localAccounts,
    oidcConfigured: config.oidc !== null,
    adminUsername: config.localAdmin?.username ?? null,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerRequestOutcomeRoute(app, requestMemory);
  registerAuditRoutes(app, { db, retentionDays: config.auditRetentionDays });
  registerModelRoutes(app, { models, proposals });
  registerUploadRoutes(app, { db, models, staged, limits: config.upload, proposals });
  registerCommitRoutes(app, { db, models, limits: config.upload });
  registerInstructionWarningsRoutes(app, { db, models, limits: config.upload });
  registerScenarioRoutes(app, {
    db,
    models,
    workspace,
    recordAudit,
    limits: config.upload,
    appCommits: (commits) => appCommitsAmong(db, commits),
    openProposalsTargeting: (ref) => openProposalsTargeting(db, ref),
    holdTarget: (ref, task, wait) => proposals.holdTarget(ref, task, wait),
  });
  registerSnapshotRoutes(app, { db, models });
  // "Beispielunternehmen laden": the demo company onto an empty repository.
  registerDemoRoutes(app, {
    db,
    uploads: { models, staged, limits: config.upload, proposals },
    scenarios: { models, workspace, recordAudit },
    models,
    pictures,
    workspace,
    mirrorConfigured: config.mirror.url !== null,
    demoDir: config.demoDir,
    knowledge: { sources: knowledgeSourceService, entrance, files: uploadedFiles },
    records: approvals.records,
    publicDemoCommits,
    recordAudit,
    quickStartLogins: config.quickStartLogins,
    credentials,
    loginThrottle,
  });
  registerCompareRoutes(app, { db, models, workspace, approvals });
  registerEditRoutes(app, { db, models, proposals, limits: config.upload, recordAudit });
  // Import from a spreadsheet (ADR-0032): Experts and admins, onto main or a scenario.
  // A worker starts with each file and ends with it. One reader for both kinds, so one file at a time.
  const importReader = new ImportReader();
  app.addHook("onClose", () => importReader.close());
  registerImportRoutes(app, {
    db,
    models,
    proposals,
    limits: config.upload,
    companyName: config.branding.name,
    readImport: deps.readImport ?? importReader.read,
  });
  // Word files on their way to becoming documents (ADR-0049): KeyUsers, Experts and admins.
  const wordImports = new WordImportService({
    db,
    readWord: deps.readWord ?? importReader.readWord,
    pictures,
    uploads: config.upload,
    pictureLimits: config.pictures,
    ...(deps.wordImportLimits === undefined ? {} : { limits: deps.wordImportLimits }),
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("wordImports", wordImports);
  registerWordImportRoutes(app, {
    db,
    models,
    proposals,
    imports: wordImports,
    workspace,
    uploads: config.upload,
    workspaceLocale: workspaceLocaleReader(models, app.log),
    budgetMs: deps.stepsBudgetMs,
  });
  // Drafts of documents by the AI (#577): their own client for a longer call, their files through the same reader.
  const draftsClosing = new AbortController();
  app.addHook("preClose", async () => draftsClosing.abort());
  const draftRuns = new DraftRuns({
    db,
    anthropic:
      ai.apiKey === null
        ? null
        : (deps.documentDraftAnthropic ??
          deps.interviewAnthropic ??
          new InterviewAnthropic({ apiKey: ai.apiKey, timeoutMs: DOCUMENT_DRAFT_TIMEOUT_MS })),
    log: app.log,
    providerStatus: aiProviderStatus,
    signal: draftsClosing.signal,
    ...(deps.documentDraftLimits === undefined ? {} : { limits: deps.documentDraftLimits }),
    ...(deps.now ? { now: deps.now } : {}),
  });
  const documentDrafts = new DocumentDraftService({
    db,
    runs: draftRuns,
    keyConfigured: ai.apiKey !== null,
    models,
    approvals,
    pictures,
    readWord: deps.readWord ?? importReader.readWord,
    uploads: config.upload,
    pictureLimits: config.pictures,
    recordAudit,
    log: app.log,
    defaultModel: ai.defaultModel,
    ...(deps.documentDraftLimits === undefined ? {} : { limits: deps.documentDraftLimits }),
    ...(deps.now ? { now: deps.now } : {}),
  });
  app.decorate("documentDrafts", documentDrafts);
  app.decorate("draftRuns", draftRuns);
  registerDocumentDraftRoutes(app, { drafts: documentDrafts, uploads: config.upload });
  registerTestCaseDraftRoutes(app, {
    drafts: new TestCaseDraftService({
      db,
      models,
      runs: draftRuns,
      keyConfigured: ai.apiKey !== null,
      recordAudit,
      log: app.log,
      defaultModel: ai.defaultModel,
      ...(deps.documentDraftLimits === undefined ? {} : { limits: deps.documentDraftLimits }),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  });
  app.addHook("onReady", () => draftRuns.endInterrupted());
  const documentDraftPrune = schedule({
    job: async () => {
      const deleted = await draftRuns.prune();
      if (deleted > 0) app.log.info({ deleted }, "document drafts deleted: their time was over");
    },
    intervalMs: DOCUMENT_DRAFT_PRUNE_INTERVAL_MS,
    onError: (error) => app.log.error({ err: error }, "document drafts: prune failed"),
  });
  app.addHook("onClose", async () => {
    documentDraftPrune.stop();
    await draftRuns.settled();
  });
  const wordImportPrune = schedule({
    job: async () => {
      const deleted = await wordImports.prune();
      if (deleted > 0) app.log.info({ deleted }, "word imports deleted: their time was over");
    },
    intervalMs: WORD_IMPORT_PRUNE_INTERVAL_MS,
    onError: (error) => app.log.error({ err: error }, "word imports: prune failed"),
  });
  app.addHook("onClose", () => wordImportPrune.stop());
  registerInterviewProposalRoutes(app, {
    db,
    proposals,
    models,
    engineVersion: models.engineVersion,
    recordAudit,
    ...(deps.now ? { now: deps.now } : {}),
  });
  registerProposalRoutes(app, {
    db,
    proposals,
    models,
    limits: config.upload,
    engineVersion: models.engineVersion,
    stepsBudgetMs: deps.stepsBudgetMs,
  });
  registerProcessCommentRoutes(app, { comments: processComments });
  registerReaderReportRoutes(app, { reports: readerReports });
  registerWaitingRoutes(app, { waiting });
  registerMcpRoutes(app, {
    db,
    models,
    proposals,
    processComments,
    workspace,
    publicUrl: config.publicUrl,
    valueStreamReports,
    approvals,
    readerReports,
    knowledge: { sources: knowledgeSourceService, search: knowledgeSearch, documents: search },
  });
  // Off (C4V_MCP_OAUTH=false): the metadata and the OAuth endpoints answer the JSON 404.
  if (config.mcpOAuth) {
    registerOAuthRoutes(app, {
      db,
      publicUrl: config.publicUrl,
      recordAudit,
      ...(deps.now ? { now: deps.now } : {}),
    });
  }
  // Off (C4V_GIT_HTTP=false): every /git path answers the JSON 404.
  if (config.gitHttp) {
    registerGitRoutes(app, {
      workspace,
      models,
      proposals,
      hooks: deps.gitPush?.hooks ?? defaultGitHooks(),
      maxPushBytes: config.gitMaxPushBytes,
      limits: config.upload,
      recordAudit,
      publicUrl: config.publicUrl,
      ...(deps.gitPush?.hookTimeoutMs === undefined
        ? {}
        : { hookTimeoutMs: deps.gitPush.hookTimeoutMs }),
      ...(deps.gitFetch?.maxRequestBytes === undefined
        ? {}
        : { maxFetchRequestBytes: deps.gitFetch.maxRequestBytes }),
      ...(deps.gitFetch?.lingerMs === undefined ? {} : { fetchLingerMs: deps.gitFetch.lingerMs }),
    });
  }

  app.addHook("onReady", async () => {
    await requireRepositoryHistory(db, workspace);
    await directCommits.recover(workspace);
    if (config.publicDemo !== null && publicDemo !== null) {
      // A public demo (ADR-0037) starts only on the demo company: refuse before anything runs.
      const content = await requirePublicDemoContent(
        await workspace(),
        config.demoDir,
        config.publicDemo.adminLogin,
      );
      // Nor on a database with another install's proposals, comments, AI reports or pictures, which
      // a visitor would read (#420).
      await requireNoForeignAppData(
        db,
        await readDemoPictures(config.demoDir),
        await readDemoKnowledge(config.demoDir),
        await readDemoTexts(config.demoDir),
        content.kind === "demo" ? content.commits : new Set(),
      );
      publicDemoCommits?.update(content);
      publicDemo.setVisitor(await upsertPublicDemoVisitor(db));
      app.log.warn(
        {
          content: content.kind,
          adminLogin: config.publicDemo.adminLogin,
          noindex: config.publicDemo.noindex,
        },
        "public demo: anonymous visitors read this install",
      );
    } else {
      // No public demo (any more): an earlier one's visitor keeps no session and no role.
      await retirePublicDemoVisitor(db);
    }
    // The startup push runs in the background; the status shows `running` until it ended.
    mirror.start();
    // Before the first request: runs of the container that outlived a restart keep their jobs. Without a container
    // nobody has any.
    if (config.knowledgeContainer.token !== null) {
      await knowledgeWatch.run();
      knowledgeWatch.start();
    } else await knowledgeJobs.endAll();
    // The first round runs in the background; it only sets the cursor on a first start.
    mail.start();
    await cachePrune.run();
    cachePrune.start();
    repositoryMaintenance.start();
    await auditPrune.run();
    auditPrune.start();
    await tokenPrune.run();
    tokenPrune.start();
    await readerReportUpkeep.run();
    readerReportUpkeep.start();
    await wordImportPrune.run();
    wordImportPrune.start();
    await pictureRecount.run();
    pictureRecount.start();
    // Not waited for: a large source may be on its way out.
    void knowledgeUpkeep.run();
    knowledgeUpkeep.start();
    // Without the container nothing can be read, and what is due says so.
    if (config.knowledgeContainer.token !== null) knowledgeUpdateLook.start();
    await budgetExpiry.run();
    budgetExpiry.start();
    // Finish canonical interview content before generic proposal reconciliation/retention.
    await recoverSubmissions();
    startSubmissionRecovery();
    // Repairs proposals a crash or a partial restore left half written (ADR-0023).
    await proposals.reconcile().catch((error: unknown) => {
      app.log.error({ err: error }, "proposal reconcile failed");
    });
    proposals.refsMoved();
    // Texts that came in without a record of who let them in (ADR-0049 §7).
    await approvals.sweepAtStart().catch((error: unknown) => {
      app.log.error({ err: error }, "document approvals: sweep failed");
    });
    approvalSweep.start();
    // Later by itself: a start waits for no index, and a search before it makes what it needs.
    searchSweep.start();
    passageSweep.start();
    // Comments a rename left behind when the process stopped before it moved them (#425).
    await processComments.followMissedRenames().catch((error: unknown) => {
      app.log.error({ err: error }, "process comment renames not followed");
    });
    // A turn or a replan a killed process left claimed would lock its interview while the tab's
    // lease lives.
    await interviewSessions
      .releaseOrphanedClaims()
      .then(({ turns, replans }) => {
        if (turns > 0) app.log.warn({ released: turns }, "Orphaned interview turns released");
        if (replans > 0) app.log.warn({ released: replans }, "Orphaned interview replans released");
      })
      .catch(() => {
        app.log.error({ dependency: "interview_storage" }, "Interview turn release failed");
      });
    await interviewMaintenance.run();
    interviewMaintenance.start();
    // The scheduled value stream reports (#398): the first check in the background (a report
    // call takes up to two minutes), then every hour.
    void valueStreamReportSchedule.run();
    valueStreamReportSchedule.start();
    // Users of a sign-in provider that is no longer configured lose their sessions and API
    // tokens; a provider that comes back restores neither. Each token revoke is logged and
    // audited with the server itself as the actor (`actor: null`, ADR-0024 Offboarding).
    const configured = {
      localAdmin: config.localAdmin?.username ?? null,
      oidcIssuer: config.oidc === null ? null : normalizeIssuer(config.oidc.issuer),
      localAccounts: config.localAccounts.enabled,
    };
    await revokeStaleSessions(db, configured);
    for (const token of await revokeStaleApiTokens(db, configured)) {
      app.log.warn(
        {
          userId: token.userId,
          tokenId: token.id,
          tokenName: token.name,
          provider: token.provider,
        },
        "api token revoked: sign-in provider no longer configured",
      );
      await recordAuditSafely(
        recordAudit,
        {
          type: "token-revoke",
          actor: null,
          tokenId: token.id,
          tokenName: token.name,
          ownerId: token.userId,
        },
        app.log,
        { tokenId: token.id },
      );
    }
    if (localAdmin === null && oidc === null && publicDemo === null) {
      // Local accounts alone are no way in: only an admin creates the first one.
      app.log.warn("no login method configured: set C4V_ADMIN_* or C4V_OIDC_*");
    }
    app.log.info(
      {
        ...buildInfo(),
        localAdmin: localAdmin !== null,
        oidc: oidc?.provider ?? null,
        localAccounts: config.localAccounts.enabled,
      },
      "server ready",
    );
  });

  return app;
}
