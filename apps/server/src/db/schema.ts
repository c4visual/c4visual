// Drizzle schema. After changing it, run `pnpm --filter @c4visual/server db:generate` and commit
// the new migration in drizzle/.
//
// Root invariant 1: these tables hold app data and derived caches only. Architecture facts live
// in the company git repository, never here.

import {
  type AiSettings,
  AUDIENCES,
  AUDIT_EVENT_TYPES,
  AUDIT_TRANSPORTS,
  type DictionaryColumn,
  type DictionaryReport,
  DOCUMENT_APPROVAL_STATES,
  DOCUMENT_DRAFT_FILE_TYPES,
  DOCUMENT_DRAFT_STATES,
  DOCUMENT_DRAFT_USES,
  type DocumentDraftFailure,
  type DocumentDraftResult,
  type DocumentDraftSubject,
  type EditPreview,
  INTERVIEW_BRIEFING_ACTIONS,
  INTERVIEW_BRIEFING_MAX_BYTES,
  INTERVIEW_DOCUMENT_LIMITS,
  INTERVIEW_FOCUS_AREAS,
  INTERVIEW_FOCUS_NOTE_MAX,
  INTERVIEW_INVITE_EMAIL_MAX,
  INTERVIEW_PROCESS_KEY_MAX,
  INTERVIEW_STATUSES,
  type InterviewProposalEvidenceRecord,
  KNOWLEDGE_BASES,
  KNOWLEDGE_END_REASONS,
  KNOWLEDGE_FILE_REASONS,
  KNOWLEDGE_HOLDS,
  KNOWLEDGE_JOB_KINDS,
  KNOWLEDGE_JOB_REASONS,
  KNOWLEDGE_JOB_STATUSES,
  KNOWLEDGE_LANES,
  KNOWLEDGE_OUTDATED_MONTHS,
  KNOWLEDGE_PREPARERS,
  KNOWLEDGE_PUBLISHERS,
  KNOWLEDGE_RHYTHMS,
  KNOWLEDGE_SOURCE_KINDS,
  KNOWLEDGE_UNREAD_CODES,
  type KnowledgeConfirmation,
  type KnowledgeFileAnswers,
  type KnowledgeFilesAnswers,
  type KnowledgeLost,
  type KnowledgeOriginal,
  type KnowledgeReport,
  type KnowledgeSiteClosed,
  MAIL_KINDS,
  type MediaWikiRun,
  OPEN_INTERVIEW_STATUSES,
  ORIGINS,
  PICTURE_PURPOSES,
  PICTURE_TYPES,
  PROCESS_COMMENT_KINDS,
  PROCESS_COMMENT_STATES,
  PROPOSAL_EVENT_TYPES,
  PROPOSAL_ORIGINS,
  PROPOSAL_REDACTABLE_FIELDS,
  PROPOSAL_REVIEW_STATES,
  PROPOSAL_STATUSES,
  type ProfileColours,
  READER_REPORT_KINDS,
  READER_REPORT_STATES,
  type SiteLicence,
  type TestCaseDraftResult,
  type TestCaseDraftSubject,
  THEME_PREFERENCES,
  UI_LOCALES,
  VALUE_STREAM_REPORT_RUN_OUTCOMES,
  VALUE_STREAM_REPORT_RUN_REASONS,
  type ValueStreamDraftRefusal,
  type ValueStreamImpact,
  type ValueStreamReportCut,
  type ValueStreamReportPoint,
  type WordLost,
} from "@c4visual/api-contract";
import type { CompileResult } from "@c4visual/engine";
import type {
  DiffSummary,
  DocumentFactPart,
  DocumentTargetFacts,
  EditOperation,
  InterviewOperation,
  OperationSummary,
} from "@c4visual/model";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  index,
  integer,
  json,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { KnownBudgetUsage } from "../ai/budget-request.ts";
import {
  INTERVIEW_SUBMISSION_STATES,
  type InterviewConfirmationSnapshot,
  type InterviewSubmissionIntent,
} from "../ai/interview-submit-types.ts";
import {
  type InterviewSessionContent,
  type InterviewSessionOpenPoint,
  SESSION_REPLAN_STATES,
  SESSION_TURN_STATES,
  SESSION_TURN_STOP_REASONS,
} from "../ai/session-types.ts";
import { TOKEN_SCOPES } from "../auth/permissions.ts";
import { ROLES } from "../auth/roles.ts";
import type { ProposalPushPlan } from "../proposals/push-plan.ts";

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

/**
 * People who can log in: the local bootstrap admin (provider `local`), OIDC users and local
 * accounts (provider `local-account`, ADR-0038; their credential is in `local_accounts`).
 */
export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /**
     * `local` for the bootstrap admin, `local-account` for a local account (ADR-0038); the issuer
     * URL (normalized) for OIDC users.
     */
    provider: text("provider").notNull(),
    /** The local username (the bootstrap admin's or a local account's), or the OIDC `sub` claim. */
    subject: text("subject").notNull(),
    displayName: text("display_name"),
    /**
     * From the `email` claim: for display, and the address notification mails go to (ADR-0036);
     * never an identity key.
     */
    email: text("email"),
    /** IdP groups (or app roles) from the last OIDC login; `role_mappings` match against them. */
    groups: text("groups").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    lastLoginAt: timestamptz("last_login_at"),
    /**
     * No notification mail goes to this account (ADR-0036): set when an admin ends its sessions
     * (the leaver step, `endUserSessions`), cleared by its next sign-in. The stored `groups` may
     * still map to a role then; a session or token is needed to use it, a mail is not.
     */
    mailPaused: boolean("mail_paused").notNull().default(false),
  },
  (table) => [unique("users_provider_subject_key").on(table.provider, table.subject)],
);

/**
 * The credential and state of a local account (ADR-0038): one row per `users` row of provider
 * `local-account`, gone with it. App data (invariant 1). The password is stored as a scrypt hash
 * (`auth/password.ts`), never in the clear; the audit log and the logs never carry either.
 */
export const localAccounts = pgTable("local_accounts", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  passwordHash: text("password_hash").notNull(),
  /**
   * The password is a one-time password (a new account, or after an admin's reset): the sign-in
   * starts no session with it, the person sets a new one first.
   */
  mustChangePassword: boolean("must_change_password").notNull().default(true),
  /** Since when the account cannot sign in; `null`: it can. */
  disabledAt: timestamptz("disabled_at"),
  passwordChangedAt: timestamptz("password_changed_at").notNull().defaultNow(),
});

/** `'a', 'b'` for a check constraint over a closed list of words. */
function sqlList(values: readonly string[]) {
  return sql.raw(values.map((value) => `'${value}'`).join(", "));
}

const roleList = sqlList(ROLES);

/**
 * Admin-configured mapping of an IdP group (or app role) to a role (ADR-0008). A user's
 * effective grants are their `role_assignments` plus every mapping whose group they are in.
 * `keyuser` mappings, and only those, carry a department scope.
 */
export const roleMappings = pgTable(
  "role_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Matched exactly (case-sensitive) against `users.groups`. */
    idpGroup: text("idp_group").notNull(),
    role: text("role", { enum: ROLES }).notNull(),
    department: text("department"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    unique("role_mappings_group_role_department_key")
      .on(table.idpGroup, table.role, table.department)
      .nullsNotDistinct(),
    check("role_mappings_role_check", sql`${table.role} in (${roleList})`),
    check(
      "role_mappings_department_check",
      sql`(${table.department} is not null) = (${table.role} = 'keyuser')`,
    ),
  ],
);

/** Role grants (ADR-0008). Only `keyuser` grants carry a department scope. */
export const roleAssignments = pgTable(
  "role_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role", { enum: ROLES }).notNull(),
    /** A department id of the model (`departments/<id>/`); `null` for an unscoped role. */
    department: text("department"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    unique("role_assignments_user_role_department_key")
      .on(table.userId, table.role, table.department)
      .nullsNotDistinct(),
    check("role_assignments_role_check", sql`${table.role} in (${roleList})`),
    check(
      "role_assignments_department_check",
      sql`${table.department} is null or ${table.role} = 'keyuser'`,
    ),
  ],
);

/** Server-side login sessions. Only a SHA-256 hash of the token is stored; the cookie holds it. */
export const sessions = pgTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    expiresAt: timestamptz("expires_at").notNull(),
    /** ID token of an OIDC login, sent as `id_token_hint` on RP-initiated logout. */
    idToken: text("id_token"),
  },
  (table) => [
    index("sessions_user_id_idx").on(table.userId),
    index("sessions_expires_at_idx").on(table.expiresAt),
  ],
);

const scopeList = sql.raw(TOKEN_SCOPES.map((scope) => `'${scope}'`).join(", "));

/**
 * MCP clients that registered themselves (OAuth 2.0 Dynamic Client Registration, ADR-0034): public
 * clients only, without a secret. A client no connection uses is pruned (auth/oauth.ts).
 */
export const oauthClients = pgTable(
  "oauth_clients",
  {
    /** The `client_id` handed out at registration: random, not a secret. */
    id: text("id").primaryKey(),
    /** The client's own `client_name` (unverified), shown on the consent page; `null` if none. */
    name: text("name"),
    /** Its registered redirect URIs; an authorization request must name one of them. */
    redirectUris: text("redirect_uris").array().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /** The last approved authorization; `null` until the first. */
    lastAuthorizedAt: timestamptz("last_authorized_at"),
  },
  (table) => [index("oauth_clients_created_at_idx").on(table.createdAt)],
);

/**
 * OAuth authorization codes (ADR-0034): one per approval on the consent page, redeemed once at the
 * token endpoint with the PKCE verifier. Only a SHA-256 hash of the code is stored. A redeemed code
 * stays until it expires, so a second redemption can end the connection the first one gave.
 */
export const oauthCodes = pgTable(
  "oauth_codes",
  {
    codeHash: text("code_hash").primaryKey(),
    clientId: text("client_id")
      .notNull()
      .references(() => oauthClients.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The redirect URI of the authorization request; the token request must repeat it. */
    redirectUri: text("redirect_uri").notNull(),
    /** The PKCE `code_challenge` (S256 only). */
    codeChallenge: text("code_challenge").notNull(),
    /** The scopes the user approved (`read`, `propose`). */
    scopes: text("scopes").array().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    expiresAt: timestamptz("expires_at").notNull(),
    /** When the code was redeemed; `null` before. */
    usedAt: timestamptz("used_at"),
    /** The connection (`api_tokens.id`) the redemption created; no foreign key, it may be gone. */
    tokenId: uuid("token_id"),
  },
  (table) => [
    index("oauth_codes_expires_at_idx").on(table.expiresAt),
    check(
      "oauth_codes_scopes_check",
      sql`cardinality(${table.scopes}) > 0 and ${table.scopes} <@ array['read', 'propose']::text[]`,
    ),
  ],
);

/**
 * API tokens for the CLI and MCP clients. Only a SHA-256 hash of the token is stored. A row with
 * an `oauth_client_id` is an OAuth connection of an MCP client (ADR-0034): `token_hash` is its
 * current access token (valid until `access_expires_at`), `refresh_token_hash` its current refresh
 * token, and `expires_at` ends the connection. Listed and revoked like any token.
 */
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    tokenHash: text("token_hash").notNull().unique("api_tokens_token_hash_key"),
    /**
     * ADR-0024: a non-empty subset of `read`, `propose`, `commit`, fixed at creation. No default:
     * every insert names them. Tokens from before the column got all three (migration 0003).
     */
    scopes: text("scopes").array().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /** `null` = no expiry. */
    expiresAt: timestamptz("expires_at"),
    lastUsedAt: timestamptz("last_used_at"),
    /** ADR-0034: the MCP client of an OAuth connection; `null` for an API token. */
    oauthClientId: text("oauth_client_id").references(() => oauthClients.id, {
      onDelete: "cascade",
    }),
    /** ADR-0034: when the connection's current access token (`token_hash`) expires. */
    accessExpiresAt: timestamptz("access_expires_at"),
    /** ADR-0034: the connection's current refresh token, replaced on every refresh. */
    refreshTokenHash: text("refresh_token_hash").unique("api_tokens_refresh_token_hash_key"),
    /**
     * ADR-0034: the refresh token before the last refresh; presented again, it ends the connection.
     * `oauth_refresh_history` holds every replaced one since migration 0048; this column still
     * covers a connection last refreshed before it.
     */
    previousRefreshTokenHash: text("previous_refresh_token_hash"),
  },
  (table) => [
    index("api_tokens_user_id_idx").on(table.userId),
    index("api_tokens_previous_refresh_token_hash_idx").on(table.previousRefreshTokenHash),
    // `<@` is false for null elements, so this also refuses nulls.
    check(
      "api_tokens_scopes_check",
      sql`cardinality(${table.scopes}) > 0 and ${table.scopes} <@ array[${scopeList}]::text[]`,
    ),
    // An OAuth connection has all three, an API token none of them.
    check(
      "api_tokens_oauth_check",
      sql`(${table.oauthClientId} is null) = (${table.accessExpiresAt} is null) and (${table.oauthClientId} is null) = (${table.refreshTokenHash} is null) and (${table.oauthClientId} is null or ${table.expiresAt} is not null)`,
    ),
  ],
);

/**
 * The refresh tokens an OAuth connection replaced (ADR-0034, update 2026-12-08): one row per
 * rotation, the SHA-256 hash of the superseded token. Any of them presented again means it was
 * copied, and the connection ends. Gone with the connection; at most
 * `MAX_SUPERSEDED_REFRESH_TOKENS` (`auth/oauth.ts`) per connection.
 */
export const oauthRefreshHistory = pgTable(
  "oauth_refresh_history",
  {
    refreshTokenHash: text("refresh_token_hash").primaryKey(),
    tokenId: uuid("token_id")
      .notNull()
      .references(() => apiTokens.id, { onDelete: "cascade" }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [index("oauth_refresh_history_token_id_idx").on(table.tokenId)],
);

/**
 * A user's own presentation preferences (`routes/preferences.ts`): the audience mode, the UI
 * language and the theme, each `null` when not chosen. App data (invariant 1), never a permission
 * (ADR-0008). One row per user, written whole by `PUT /api/v1/me/preferences`; gone with the user.
 * `mail_review` and `mail_activity` are the switches of Konto → "Benachrichtigungen" (ADR-0036):
 * `null` means on, only `false` turns a kind of mail off. `colour_profile` is the colour profile
 * picked beside „Einfärben nach“ (ADR-0039): `standard` or a `colour_profiles` id, no foreign key
 * (a deleted profile falls back to the company default in the client), `null` for the default.
 */
export const userPreferences = pgTable(
  "user_preferences",
  {
    userId: uuid("user_id")
      .primaryKey()
      .references(() => users.id, { onDelete: "cascade" }),
    audience: text("audience", { enum: AUDIENCES }),
    locale: text("locale", { enum: UI_LOCALES }),
    theme: text("theme", { enum: THEME_PREFERENCES }),
    mailReview: boolean("mail_review"),
    mailActivity: boolean("mail_activity"),
    colourProfile: text("colour_profile"),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (table) => [
    check(
      "user_preferences_audience_check",
      sql`${table.audience} is null or ${table.audience} in (${sqlList(AUDIENCES)})`,
    ),
    check(
      "user_preferences_locale_check",
      sql`${table.locale} is null or ${table.locale} in (${sqlList(UI_LOCALES)})`,
    ),
    check(
      "user_preferences_theme_check",
      sql`${table.theme} is null or ${table.theme} in (${sqlList(THEME_PREFERENCES)})`,
    ),
  ],
);

/**
 * The colour profiles of „Einfärben nach“ (ADR-0039, `routes/colour-profiles.ts`): app settings,
 * presentation only (invariant 1), never a permission. `colours` maps property key → value →
 * palette colour (`PALETTE_COLOURS`); a value left out keeps its Standard look. The built-in
 * „Standard“ has no row. At most one row is the company default (`is_default`); none means
 * „Standard“. Names are unique without case.
 */
export const colourProfiles = pgTable(
  "colour_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    colours: jsonb("colours").$type<ProfileColours>().notNull().default({}),
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("colour_profiles_name_unique").on(sql`lower(${table.name})`),
    uniqueIndex("colour_profiles_one_default").on(table.isDefault).where(sql`${table.isDefault}`),
  ],
);

/**
 * Compile cache (model/compile-cache.ts): the engine's `CompileResult` per commit SHA and engine
 * version. Derived from git, so it may be truncated at any time. `json`, not `jsonb`: `jsonb`
 * reorders object keys, and the pipeline's output order is part of its determinism.
 */
export const compiledModels = pgTable(
  "compiled_models",
  {
    commitSha: text("commit_sha").notNull(),
    engineVersion: text("engine_version").notNull(),
    result: json("result").$type<CompileResult>().notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /**
     * The last read of the row, written at most once a day per row: the prune's age rule
     * counts from it, so an old commit that is still opened stays. Migration
     * `0029_compiled_models_last_used` set it to `created_at` for the rows before it.
     */
    lastUsedAt: timestamptz("last_used_at").notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.commitSha, table.engineVersion] }),
    // The prune's `keepNewest` (newest `created_at` first) and its age rule.
    index("compiled_models_engine_version_created_at_idx").on(table.engineVersion, table.createdAt),
    index("compiled_models_engine_version_last_used_at_idx").on(
      table.engineVersion,
      table.lastUsedAt,
    ),
  ],
);

/**
 * Event types stored in `proposal_events`: the timeline's (`PROPOSAL_EVENT_TYPES`) and
 * `close_intent`, which a close (merge, decline, withdraw) records before it writes git, so the
 * startup reconcile can finish it after a crash (ADR-0023). Close intents are not part of the
 * timeline.
 */
export const STORED_PROPOSAL_EVENT_TYPES = [...PROPOSAL_EVENT_TYPES, "close_intent"] as const;

export type StoredProposalEventType = (typeof STORED_PROPOSAL_EVENT_TYPES)[number];

/**
 * Change proposals (ADR-0023): the metadata of `proposal/*` branches. Git holds the content and
 * the heads; `head_commit` is a cache, and the branch (or, closed, `refs/archive/proposal/<n>`)
 * wins. `departments` are department ids (the API sends org keys).
 */
export const proposals = pgTable(
  "proposals",
  {
    /**
     * `#<n>`: from the identity (`nextval`, then inserted), never reused; numbers git already
     * knows are skipped.
     */
    number: bigint("number", { mode: "number" }).primaryKey().generatedByDefaultAsIdentity(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    status: text("status", { enum: PROPOSAL_STATUSES }).notNull().default("open"),
    /** `changes_requested` while an Expert's 'Rückfrage' is open; `null` otherwise. */
    reviewState: text("review_state", { enum: PROPOSAL_REVIEW_STATES }),
    /** `main` or `scenario/<slug>`, fixed at creation. */
    targetRef: text("target_ref").notNull(),
    /** The branch: `proposal/<n>`, or `proposal/<slug>` for one registered from a git push. */
    ref: text("ref").notNull().unique("proposals_ref_key"),
    /** The target head it was created on or last refreshed onto. */
    baseCommit: text("base_commit").notNull(),
    /** The last head the app wrote or saw. */
    headCommit: text("head_commit").notNull(),
    origin: text("origin", { enum: PROPOSAL_ORIGINS }).notNull(),
    /** What the origin refers to, e.g. the interview; `null` if nothing. */
    originRef: text("origin_ref"),
    /** A create sent again (`requestId`) finds its proposal: scoped to the creator and the original parsed body. */
    requestId: uuid("request_id"),
    requestHash: text("request_hash"),
    /**
     * The scenario a proposal of origin `scenario` was made from (`scenario/<slug>`, ADR-0023
     * update 2026-11-12), and its head then (`sourceHead`), where `proposal/<n>` started; both
     * `null` for every other proposal. Not `originRef`, which scopes grant-only readers.
     */
    sourceRef: text("source_ref"),
    sourceHead: text("source_head"),
    /**
     * Department ids whose files the proposal changes, and those its stored `setMaintainedBy`
     * operations name while it changes a catalog file (`proposalScope`); sorted.
     */
    departments: text("departments").array().notNull().default(sql`'{}'::text[]`),
    /** It changes a file under `catalog/`. */
    touchesCatalog: boolean("touches_catalog").notNull().default(false),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    mergedAt: timestamptz("merged_at"),
    mergedBy: uuid("merged_by").references(() => users.id),
    /** The merge commit on the target. */
    mergeCommit: text("merge_commit"),
    closedAt: timestamptz("closed_at"),
    /** Who declined or withdrew it; `null` after a reconcile. */
    closedBy: uuid("closed_by").references(() => users.id),
    /** A decline's reason. */
    closeReason: text("close_reason"),
    /**
     * The texts an admin redacted (`PROPOSAL_REDACTABLE_FIELDS`, in that order): they hold
     * `PROPOSAL_REDACTED_TEXT`, and so does the `reason` of the proposal's events.
     */
    redactedFields: text("redacted_fields", { enum: PROPOSAL_REDACTABLE_FIELDS })
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
  },
  (table) => [
    index("proposals_status_idx").on(table.status, table.number),
    index("proposals_target_ref_idx").on(table.targetRef),
    index("proposals_created_by_idx").on(table.createdBy),
    uniqueIndex("proposals_created_by_request_id_unique")
      .on(table.createdBy, table.requestId)
      .where(sql`${table.requestId} is not null`),
    check(
      "proposals_request_check",
      sql`(${table.requestId} is null) = (${table.requestHash} is null)`,
    ),
    check("proposals_status_check", sql`${table.status} in (${sqlList(PROPOSAL_STATUSES)})`),
    check(
      "proposals_review_state_check",
      sql`${table.reviewState} is null or ${table.reviewState} in (${sqlList(PROPOSAL_REVIEW_STATES)})`,
    ),
    check("proposals_origin_check", sql`${table.origin} in (${sqlList(PROPOSAL_ORIGINS)})`),
    index("proposals_source_ref_idx").on(table.sourceRef),
    check(
      "proposals_source_check",
      sql`(${table.sourceRef} is null) = (${table.sourceHead} is null)`,
    ),
  ],
);

/**
 * The timeline of a proposal (`ProposalEvent` of the API) plus close intents. `data` holds the
 * type's fields (commit, origin, reason, …).
 */
export const proposalEvents = pgTable(
  "proposal_events",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    number: bigint("number", { mode: "number" })
      .notNull()
      .references(() => proposals.number, { onDelete: "cascade" }),
    type: text("type", { enum: STORED_PROPOSAL_EVENT_TYPES }).notNull(),
    at: timestamptz("at").notNull().defaultNow(),
    /** Who did it; `null` for the startup reconcile. */
    actor: uuid("actor").references(() => users.id),
    data: json("data").$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index("proposal_events_number_idx").on(table.number, table.id),
    check(
      "proposal_events_type_check",
      sql`${table.type} in (${sqlList(STORED_PROPOSAL_EVENT_TYPES)})`,
    ),
  ],
);

/** The proposal writes that move a branch before their records: {@link proposalWriteIntents}. */
export const PROPOSAL_WRITE_KINDS = ["append", "refresh", "follow"] as const;

/** Authorized pre-receive decisions. The proposal row/event transaction consumes each intent. */
export const proposalPushIntents = pgTable("proposal_push_intents", {
  branch: text("branch").primaryKey(),
  actor: uuid("actor")
    .notNull()
    .references(() => users.id),
  plan: jsonb("plan").$type<ProposalPushPlan>().notNull(),
});

/**
 * A proposal write's intent (ADR-0023 update 2026-12-02), as a close records its `close_intent`:
 * written before the branch moves from `parent` to `commit` (an append's or a refresh's commit
 * once its object exists, a follow's scenario head), removed in the one transaction that stores
 * the write's records (operations, row, event). One left behind (the transaction failed after the
 * ref moved, or the process stopped) is finished from it by the next read or write of the
 * proposal and by the startup reconcile, or dropped when the branch never reached `commit`.
 * `actor` and `data` (origin, token id, transport, the review-state reset, an append's
 * operations, a refresh's target head, a follow's base) are what the records need. Never shown
 * by the API.
 */
export const proposalWriteIntents = pgTable(
  "proposal_write_intents",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    number: bigint("number", { mode: "number" })
      .notNull()
      .references(() => proposals.number, { onDelete: "cascade" }),
    kind: text("kind", { enum: PROPOSAL_WRITE_KINDS }).notNull(),
    /** The branch head the write started from. */
    parent: text("parent").notNull(),
    /** The head the write moves the branch to. */
    commit: text("commit").notNull(),
    actor: uuid("actor")
      .notNull()
      .references(() => users.id),
    data: json("data").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("proposal_write_intents_number_idx").on(table.number, table.id),
    check(
      "proposal_write_intents_kind_check",
      sql`${table.kind} in (${sqlList(PROPOSAL_WRITE_KINDS)})`,
    ),
  ],
);

/**
 * Comments on proposals (ADR-0023): one thread per proposal, oldest first by `id`. Plain text,
 * never rendered as HTML and never logged. `element_key` anchors a comment to an element
 * (`element:erp.pps`); the column is generic, so comments on any element can follow later
 * without a migration. A deleted comment keeps its place (soft delete): `deleted_at` and
 * `deleted_by` are set and its text is emptied.
 */
export const proposalComments = pgTable(
  "proposal_comments",
  {
    /** The API's `CommentId` is its decimal text. */
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    number: bigint("number", { mode: "number" })
      .notNull()
      .references(() => proposals.number, { onDelete: "cascade" }),
    /** The element the comment points at; `null` for the thread as a whole. */
    elementKey: text("element_key"),
    body: text("body").notNull(),
    author: uuid("author")
      .notNull()
      .references(() => users.id),
    /** An Expert's or admin's 'Rückfrage': it set the review state `changes_requested`. */
    requestsChanges: boolean("requests_changes").notNull().default(false),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    editedAt: timestamptz("edited_at"),
    deletedAt: timestamptz("deleted_at"),
    /** The author or an admin. */
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (table) => [index("proposal_comments_number_idx").on(table.number, table.id)],
);

/**
 * Comments on model elements (ADR-0044): remarks on a process (`element_key` `process:<id>`) or
 * one of its steps (`step`: its BPMN element id or DSL step id), noted while it is reviewed. App
 * data (invariant 1), never in git; anchored by the stable key (invariant 3), which a rename on
 * `main` moves in the same write (`comments/service.ts`, `followRenames`). The key column is
 * generic, so comments on other elements can follow without a migration. `commit` is the head of
 * `main` it was written on, `fingerprint` the process's content then (`comments/fingerprint.ts`),
 * so the analysis tells whether the process changed since. Plain text, never rendered as HTML and
 * never logged. A deleted comment (soft delete) keeps its row for its replies' order: its text is
 * emptied and `deleted_at`/`deleted_by` set.
 */
export const elementComments = pgTable(
  "element_comments",
  {
    /** The API's `ProcessCommentId` is its decimal text. */
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    elementKey: text("element_key").notNull(),
    step: text("step"),
    kind: text("kind", { enum: PROCESS_COMMENT_KINDS }).notNull(),
    state: text("state", { enum: PROCESS_COMMENT_STATES }).notNull().default("open"),
    body: text("body").notNull(),
    author: uuid("author")
      .notNull()
      .references(() => users.id),
    commit: text("commit").notNull(),
    fingerprint: text("fingerprint").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /** Who set the state last (Experts, admins, the department's KeyUsers) and when. */
    stateChangedAt: timestamptz("state_changed_at"),
    stateChangedBy: uuid("state_changed_by").references(() => users.id),
    deletedAt: timestamptz("deleted_at"),
    /** The author or an admin. */
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (table) => [
    index("element_comments_element_key_idx").on(table.elementKey, table.id),
    check("element_comments_kind_check", sql`${table.kind} in (${sqlList(PROCESS_COMMENT_KINDS)})`),
    check(
      "element_comments_state_check",
      sql`${table.state} in (${sqlList(PROCESS_COMMENT_STATES)})`,
    ),
  ],
);

/**
 * The replies of an element comment (ADR-0044), oldest first by `id`: plain text, soft-deleted
 * like the comment (text emptied). Gone with their comment's row.
 */
export const elementCommentReplies = pgTable(
  "element_comment_replies",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    comment: bigint("comment", { mode: "number" })
      .notNull()
      .references(() => elementComments.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    author: uuid("author")
      .notNull()
      .references(() => users.id),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    deletedAt: timestamptz("deleted_at"),
    deletedBy: uuid("deleted_by").references(() => users.id),
  },
  (table) => [index("element_comment_replies_comment_idx").on(table.comment, table.id)],
);

/**
 * Reports of readers (ADR-0052): something is wrong or missing at an element or a step. **No column names a person or a
 * time**: not who reported, closed or passed one on, only the day. The id is random. `element_key`, `step`, `read_ref`
 * and `commit` are what was read and never change; `ref` is the version the report belongs to now, `department` who answers
 * for it (`null`: the Experts). Written by `reader-reports/service.ts` only.
 *
 * **`department` is an org key (`org:lager`), other than in every other table**, which hold the id: it follows a rename of the department as
 * `element_key` follows one of its element. Whoever compares it with a role's or a proposal's department takes the prefix off first.
 */
export const readerReports = pgTable(
  "reader_reports",
  {
    id: uuid("id").primaryKey(),
    kind: text("kind", { enum: READER_REPORT_KINDS }).notNull(),
    state: text("state", { enum: READER_REPORT_STATES }).notNull().default("open"),
    text: text("text").notNull(),
    elementKey: text("element_key").notNull(),
    step: text("step"),
    readRef: text("read_ref").notNull(),
    commit: text("commit").notNull(),
    ref: text("ref").notNull(),
    department: text("department"),
    day: date("day", { mode: "string" }).notNull(),
    /** The day it was set to done or dismissed: it is deleted `READER_REPORT_LIMITS.keptDays` later. */
    closedOn: date("closed_on", { mode: "string" }),
    /** The proposal, or the commit of an Expert, made from it. */
    proposal: bigint("proposal", { mode: "number" }),
    answerCommit: text("answer_commit"),
  },
  (table) => [
    index("reader_reports_ref_idx").on(table.ref, table.state),
    check("reader_reports_kind_check", sql`${table.kind} in (${sqlList(READER_REPORT_KINDS)})`),
    check("reader_reports_state_check", sql`${table.state} in (${sqlList(READER_REPORT_STATES)})`),
    check(
      "reader_reports_closed_check",
      sql`(${table.state} = 'open') = (${table.closedOn} is null)`,
    ),
  ],
);

/** „Wo gibt es Hilfe?“ (ADR-0052): one row at most, set by an admin and shown to everyone who reports. */
export const readerReportHelp = pgTable(
  "reader_report_help",
  {
    id: integer("id").primaryKey().default(1),
    text: text("text"),
    link: text("link"),
  },
  (table) => [check("reader_report_help_one_row", sql`${table.id} = 1`)],
);

/**
 * The areas that are switched off (ADR-0055), one row each; without a row an area is on. So everything is on after an upgrade, an area that comes later too,
 * and two admins who switch two areas do not overwrite each other. A name this version does not know has no effect (`areas/areas.ts`).
 */
export const areasOff = pgTable("areas_off", {
  area: text("area").primaryKey(),
  since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
});

/** PostgreSQL's `bytea`; the drivers give a `Buffer` or, in tests, a `Uint8Array`. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });

/**
 * The pictures of texts (ADR-0049 §6), once per content: `hash` is the SHA-256 of the stored bytes,
 * from which place, device and the like were removed (`pictures/clean.ts`). A text names a picture by
 * the hash; which texts do is read from git, never stored. A removed picture keeps its row without the
 * bytes, so every version that names it learns that it was removed; `refused`: removed for good, the
 * same content is refused.
 */
export const pictures = pgTable(
  "pictures",
  {
    hash: text("hash").primaryKey(),
    purpose: text("purpose", { enum: PICTURE_PURPOSES }).notNull(),
    type: text("type", { enum: PICTURE_TYPES }).notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    /** The size of the content, also after it was removed. */
    bytes: integer("bytes").notNull(),
    content: bytea("content"),
    createdAt: timestamptz("created_at").notNull(),
    /** Who uploaded it first; `null` once that user is gone. */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** The last upload of the same content: a draft in a browser may name it since then. */
    uploadedAt: timestamptz("uploaded_at").notNull(),
    removedAt: timestamptz("removed_at"),
    refused: boolean("refused").notNull().default(false),
  },
  (table) => [
    index("pictures_uploaded_at_idx").on(table.uploadedAt),
    check("pictures_hash_check", sql`${table.hash} ~ '^[0-9a-f]{64}$'`),
    check("pictures_purpose_check", sql`${table.purpose} in (${sqlList(PICTURE_PURPOSES)})`),
    check("pictures_type_check", sql`${table.type} in (${sqlList(PICTURE_TYPES)})`),
    check(
      "pictures_removed_check",
      sql`(${table.content} is null) = (${table.removedAt} is not null) and (not ${table.refused} or ${table.removedAt} is not null)`,
    ),
  ],
);

/**
 * How many pictures of a purpose are stored and what they take together, kept by `pictures/service.ts` in the transaction of
 * every change: adding them all up for each upload would grow with the store. Derived; `recount` corrects it.
 */
export const pictureTotals = pgTable(
  "picture_totals",
  {
    purpose: text("purpose", { enum: PICTURE_PURPOSES }).primaryKey(),
    count: integer("count").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
  },
  (table) => [
    check("picture_totals_purpose_check", sql`${table.purpose} in (${sqlList(PICTURE_PURPOSES)})`),
  ],
);

/** The states that are not decided yet: a source has one of them at most. */
export const KNOWLEDGE_OPEN_STATUSES = ["filling", "complete", "stopped"] as const;
/** `failed`: ended by itself and cannot be used; `gone`: replaced or refused, on its way out. */
export const KNOWLEDGE_STATE_STATUSES = [
  ...KNOWLEDGE_OPEN_STATUSES,
  "failed",
  "live",
  "gone",
] as const;

/**
 * Knowledge sources (ADR-0053): documentation about a system that others wrote, hanging on the key of a system or module.
 * `knowledge/sources.ts` writes it, and `knowledge/entrance.ts` alone `live_state`: every way of reading starts there, so
 * one change of this row replaces everything a source shows. The two answers name who gave them as an approval does:
 * the id until that account is gone, and the name of that day for good.
 */
export const knowledgeSources = pgTable(
  "knowledge_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    element: text("element").notNull(),
    kind: text("kind", { enum: KNOWLEDGE_SOURCE_KINDS }).notNull(),
    name: text("name").notNull(),
    publisher: text("publisher", { enum: KNOWLEDGE_PUBLISHERS }).notNull(),
    version: text("version"),
    language: text("language"),
    licence: text("licence"),
    rightsHolder: text("rights_holder"),
    /** The key of a department or role. */
    responsible: text("responsible"),
    /** The original does not exist any more. */
    ended: boolean("ended").notNull().default(false),
    /** Months after which its pages may be out of date. */
    outdatedMonths: integer("outdated_months").notNull().default(KNOWLEDGE_OUTDATED_MONTHS),
    /** On what basis the company keeps a copy; `null` until it is answered, and then nothing may come in. */
    basis: text("basis", { enum: KNOWLEDGE_BASES }),
    basisText: text("basis_text"),
    basisBy: uuid("basis_by").references(() => users.id, { onDelete: "set null" }),
    basisByName: text("basis_by_name"),
    basisAt: timestamptz("basis_at"),
    /** Whether excerpts may go to an AI. */
    ai: boolean("ai").notNull().default(false),
    aiBy: uuid("ai_by").references(() => users.id, { onDelete: "set null" }),
    aiByName: text("ai_by_name"),
    aiAt: timestamptz("ai_at"),
    /** The state in use. No foreign key: states name their source, and the two would hold each other. */
    liveState: uuid("live_state"),
    /** How often a site is read again by itself, and when the next time is; both or neither. */
    updateEvery: text("update_every", { enum: KNOWLEDGE_RHYTHMS }),
    updateDueAt: timestamptz("update_due_at"),
    /** Since when updates of the schedule come to nothing; it goes when one is in use, or when a person acts. */
    updateHaltedAt: timestamptz("update_halted_at"),
    createdAt: timestamptz("created_at").notNull(),
    /** Set when it is deleted: nobody reads it from then on, and its rows go in batches. */
    deletedAt: timestamptz("deleted_at"),
  },
  (table) => [
    index("knowledge_sources_element_idx").on(table.element),
    check(
      "knowledge_sources_kind_check",
      sql`${table.kind} in (${sqlList(KNOWLEDGE_SOURCE_KINDS)})`,
    ),
    check(
      "knowledge_sources_publisher_check",
      sql`${table.publisher} in (${sqlList(KNOWLEDGE_PUBLISHERS)})`,
    ),
    check(
      "knowledge_sources_update_check",
      sql`(${table.updateEvery} is null and ${table.updateDueAt} is null) or (${table.updateEvery} in (${sqlList(KNOWLEDGE_RHYTHMS)}) and ${table.updateDueAt} is not null)`,
    ),
    check(
      "knowledge_sources_basis_check",
      sql`(${table.basis} is null and ${table.basisText} is null and ${table.basisAt} is null) or (${table.basis} in (${sqlList(KNOWLEDGE_BASES)}) and ${table.basisText} <> '' and ${table.basisAt} is not null)`,
    ),
  ],
);

/**
 * The states of a source: the one in use, at most one that is prepared, and those on their way out. Pages and bytes are counted
 * with every batch, never added up again. `picture_bytes`: what the pictures of the state take.
 */
export const knowledgeStates = pgTable(
  "knowledge_states",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: uuid("source")
      .notNull()
      .references(() => knowledgeSources.id),
    status: text("status", { enum: KNOWLEDGE_STATE_STATUSES }).notNull(),
    preparedKind: text("prepared_kind", { enum: KNOWLEDGE_PREPARERS }).notNull(),
    preparedBy: uuid("prepared_by").references(() => users.id, { onDelete: "set null" }),
    preparedByName: text("prepared_by_name"),
    /** From files a person uploaded: only that person sees it, and it lives 24 hours. */
    uploaded: boolean("uploaded").notNull(),
    /** The state in use when this one was opened: what it is compared with. */
    base: uuid("base"),
    lastBatch: integer("last_batch").notNull().default(0),
    /** Pages that took too long to check: too many of them end the state. */
    slowPages: integer("slow_pages").notNull().default(0),
    /** Or the tables of a dictionary. */
    pages: integer("pages").notNull().default(0),
    /** Of a dictionary. */
    columns: integer("columns").notNull().default(0),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
    pictureBytes: bigint("picture_bytes", { mode: "number" }).notNull().default(0),
    report: jsonb("report").$type<KnowledgeReport>().notNull(),
    /** Of a dictionary, whose `report` stays empty. */
    dictionary: jsonb("dictionary").$type<DictionaryReport>(),
    /** What whoever prepared it said about these very files; the source says it from the moment the state is in use. */
    answers: jsonb("answers").$type<KnowledgeFileAnswers | KnowledgeFilesAnswers>(),
    /** Why it stopped or failed: a code. */
    reason: text("reason", { enum: KNOWLEDGE_END_REASONS }),
    createdAt: timestamptz("created_at").notNull(),
    changedAt: timestamptz("changed_at").notNull(),
    endedAt: timestamptz("ended_at"),
    /** When it came into use. */
    usedAt: timestamptz("used_at"),
  },
  (table) => [
    uniqueIndex("knowledge_states_open")
      .on(table.source)
      .where(sql`${table.status} in (${sqlList(KNOWLEDGE_OPEN_STATUSES)})`),
    index("knowledge_states_source_idx").on(table.source),
    index("knowledge_states_status_idx").on(table.status),
    check(
      "knowledge_states_status_check",
      sql`${table.status} in (${sqlList(KNOWLEDGE_STATE_STATUSES)})`,
    ),
    check(
      "knowledge_states_prepared_kind_check",
      sql`${table.preparedKind} in (${sqlList(KNOWLEDGE_PREPARERS)})`,
    ),
  ],
);

/**
 * The content of pages, apart from their place: a page that stays costs the next state one short row, not its text. A row goes
 * when no state has it any more.
 */
export const knowledgePages = pgTable(
  "knowledge_pages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    source: uuid("source")
      .notNull()
      .references(() => knowledgeSources.id),
    reference: text("reference").notNull(),
    /** The number a MediaWiki gives it for good. */
    pageId: bigint("page_id", { mode: "number" }),
    title: text("title").notNull(),
    text: text("text").notNull(),
    bytes: integer("bytes").notNull(),
    original: jsonb("original").$type<KnowledgeOriginal>().notNull(),
    version: text("version"),
    date: date("date"),
    revision: text("revision"),
    lost: jsonb("lost").$type<readonly KnowledgeLost[]>().notNull(),
    /** Why this page of a file has no text. */
    unread: text("unread", { enum: KNOWLEDGE_UNREAD_CODES }),
    /** The addresses its text names, so that a page that stays brings them along unread. */
    pictures: text("pictures").array().notNull(),
    /** The SHA-256 of everything above: a page with another one has changed. */
    fingerprint: text("fingerprint").notNull(),
    /** The SHA-256 of the text as it is written, but for where its links lead: another one is another text to a reader, too. */
    contentHash: text("content_hash"),
    /** The SHA-256 of the text alone, spaces aside: finds the page under another name. `null` without a text. */
    textHash: text("text_hash"),
  },
  (table) => [
    index("knowledge_pages_source_idx").on(table.source),
    index("knowledge_pages_text_hash_idx").on(table.textHash),
  ],
);

/** The reading of a site that fills a prepared state (#662). Whether it goes on just now says its job, not this row. */
export const knowledgeSites = pgTable("knowledge_sites", {
  state: uuid("state")
    .primaryKey()
    .references(() => knowledgeStates.id, { onDelete: "cascade" }),
  start: text("start").notNull(),
  pictures: boolean("pictures").notNull(),
  /** Seconds between two requests, as the look found it. */
  pause: integer("pause").notNull(),
  /** How a MediaWiki is read; empty: the site is none. */
  mediaWiki: jsonb("media_wiki").$type<MediaWikiRun>(),
  /** What the site said about its rights in this reading; the one of the state in use is for the next one to compare, so it may have its name from a reading before (`putInUse`, #1017). */
  licence: jsonb("licence").$type<SiteLicence>(),
  /** Of a MediaWiki: its list has come to its end. Before that a missing article means nothing. */
  isListed: boolean("is_listed").notNull().default(false),
  /** Articles whose revision is that of the state in use are not asked for again. */
  onlyChanged: boolean("only_changed").notNull().default(false),
  /** It reads again what is in use, and goes live by itself unless something speaks against it (#663). */
  isUpdate: boolean("is_update").notNull().default(false),
  /** What does; `null` until that was looked at. */
  heldFor: text("held_for", { enum: KNOWLEDGE_HOLDS }).array(),
  /** Somebody stopped it; otherwise it came to a stop by itself. */
  byPerson: boolean("by_person").notNull().default(false),
  /** What the site said that ended it. */
  closed: jsonb("closed").$type<KnowledgeSiteClosed>(),
  startedAt: timestamptz("started_at").notNull(),
});

/**
 * The pages of a site by their address, in the order they were found: the server decides what is read next. They go when the reading is complete, but for the redirects of a wiki
 * read page by page (#836) and the articles that wait for their address (#935, `forgetList` in `knowledge/moved.ts`), which stay with their state.
 */
export const knowledgeSitePages = pgTable(
  "knowledge_site_pages",
  {
    state: uuid("state")
      .notNull()
      .references(() => knowledgeSites.state, { onDelete: "cascade" }),
    /** As the page's key in its source. */
    key: text("key").notNull(),
    address: text("address").notNull(),
    place: bigint("place", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    isDone: boolean("is_done").notNull().default(false),
    /** Of an article of a MediaWiki, as its list has them; page by page, the number of the article a redirect at this address led to. */
    pageId: bigint("page_id", { mode: "number" }),
    revision: text("revision"),
  },
  (table) => [
    primaryKey({ columns: [table.state, table.key] }),
    index("knowledge_site_pages_next_idx").on(table.state, table.isDone, table.place),
  ],
);

/**
 * Pages an Expert took out for good, below one system (`root`): nothing brings them in again for it and its modules. No title, no text and no person; the
 * audit log says who. `wiki`: where the articles of the wiki stand in which its number means something, `https://wiki.example.com/de/$1`, or the host in which its address does (`rowsOf`
 * in `knowledge/removed.ts`); before 0.6.6 the host for both. `null` for a page of a file, which has its place in the
 * next edition, too, where it is another one, so only its text finds it, and for a page that went along with one of the same text.
 */
export const knowledgeRemovedPages = pgTable(
  "knowledge_removed_pages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    root: text("root").notNull(),
    reference: text("reference").notNull(),
    wiki: text("wiki"),
    pageId: bigint("page_id", { mode: "number" }),
    textHash: text("text_hash"),
    removedAt: timestamptz("removed_at").notNull(),
  },
  (table) => [index("knowledge_removed_pages_root_idx").on(table.root)],
);

/**
 * The bytes of the texts of all sources, open states included and each text once, in one row; changed in the transaction that adds or
 * deletes pages. Derived: `recountTexts` corrects it.
 */
export const knowledgeTotals = pgTable(
  "knowledge_totals",
  {
    id: integer("id").primaryKey().default(1),
    textBytes: bigint("text_bytes", { mode: "number" }).notNull(),
  },
  (table) => [check("knowledge_totals_one_row", sql`${table.id} = 1`)],
);

/** The tree of a state: each page with its place in it (`key`) and its address (`address`). */
export const knowledgeStatePages = pgTable(
  "knowledge_state_pages",
  {
    state: uuid("state")
      .notNull()
      .references(() => knowledgeStates.id),
    /**
     * Where it stands in this state: made of its reference (`pageKey`). Whoever sends pages names them by it, and so do the links in texts. The pages of a file
     * that another one may replace have a mark before it, and before their address, while that one is read (`knowledge/aside.ts`).
     */
    key: text("key").notNull(),
    /** What people and AI clients name it by, over all states of the source ({@link newAddress} in `knowledge/addresses.ts`). */
    address: text("address").notNull(),
    page: bigint("page", { mode: "number" })
      .notNull()
      .references(() => knowledgePages.id),
    /** The key of the page above as it was sent, `null` at the top. */
    parent: text("parent"),
    /** Where it stands: as `parent`, but at the top when that page is missing or below this one (`settle`). */
    below: text("below"),
    position: integer("position").notNull(),
    /** Pages right below it, counted once when the state is complete. */
    children: integer("children").notNull().default(0),
    /** When it was last read or found unchanged. */
    readAt: timestamptz("read_at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.state, table.key] }),
    index("knowledge_state_pages_level_idx").on(
      table.state,
      table.below,
      table.position,
      table.key,
    ),
    index("knowledge_state_pages_page_idx").on(table.page),
    uniqueIndex("knowledge_state_pages_address_idx").on(table.state, table.address),
  ],
);

/**
 * Addresses that led to a page once, and since when they do not: whoever follows an old link learns that much. No title, no text and no reference, since the page
 * may have been taken out for one of them. A page of a wiki that comes back leaves this table.
 */
export const knowledgeGonePages = pgTable(
  "knowledge_gone_pages",
  {
    source: uuid("source")
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: "cascade" }),
    address: text("address").notNull(),
    goneAt: timestamptz("gone_at").notNull(),
  },
  (table) => [primaryKey({ columns: [table.source, table.address] })],
);

/**
 * The tables of dictionaries, one row each with all columns in one value: millions of columns stay few rows, and one that did not change
 * costs the next state one short row. A row goes when no state has it any more.
 */
export const knowledgeTables = pgTable(
  "knowledge_tables",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    source: uuid("source")
      .notNull()
      .references(() => knowledgeSources.id),
    /** Made of the three names: its address, the same in every state. */
    key: text("key").notNull(),
    database: text("database"),
    schema: text("schema"),
    name: text("name").notNull(),
    columns: jsonb("columns").$type<readonly DictionaryColumn[]>().notNull(),
    columnCount: integer("column_count").notNull(),
    /** Its name as the search compares it, the names of its columns, each between two line breaks, and which of them are keys. */
    foldedName: text("folded_name").notNull(),
    foldedNames: text("folded_names").notNull(),
    foldedKeys: text("folded_keys").array().notNull(),
    /** The descriptions of its columns the same way, a line each. */
    foldedTexts: text("folded_texts").notNull(),
    /** The SHA-256 of the columns: a table with another one has changed. */
    fingerprint: text("fingerprint").notNull(),
  },
  (table) => [index("knowledge_tables_source_idx").on(table.source)],
);

/** The tables of a state. */
export const knowledgeStateTables = pgTable(
  "knowledge_state_tables",
  {
    state: uuid("state")
      .notNull()
      .references(() => knowledgeStates.id),
    key: text("key").notNull(),
    table: bigint("table", { mode: "number" })
      .notNull()
      .references(() => knowledgeTables.id),
  },
  (table) => [
    primaryKey({ columns: [table.state, table.key] }),
    index("knowledge_state_tables_table_idx").on(table.table),
  ],
);

/** What stands in the database of the status of a file; that it has no text is told by its numbers. */
export const KNOWLEDGE_FILE_ROW_STATUSES = [
  "waiting",
  "reading",
  "read",
  "failed",
  "left-out",
] as const;

/** What a state held before one of its files was read: with it a file that fails leaves no trace. */
export interface BeforeFile {
  readonly lastBatch: number;
  readonly slowPages: number;
  readonly report: KnowledgeReport;
  /** The file that was read before and stays until this one is read (`knowledge/aside.ts`): what its row said, and the bytes of its pictures. */
  readonly old?: {
    readonly bytes: number;
    readonly title: string;
    readonly version: string | null;
    readonly edition: string | null;
    readonly pictures: boolean;
    readonly restricted: boolean;
    readonly copyConfirmed: boolean;
    readonly pages: number;
    readonly total: number | null;
    readonly textless: number;
    readonly tables: number;
    readonly pictureCount: number;
    readonly report: KnowledgeReport | null;
    /** Only 0.6.6 wrote it: {@link textsSetAside} is asked instead. */
    readonly textBytes?: number;
    readonly pictureBytes: number;
  };
}

/** The files of one upload (#661), in the order they were chosen. Never their bytes: these pass through. */
export const knowledgeStateFiles = pgTable(
  "knowledge_state_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    state: uuid("state")
      .notNull()
      .references(() => knowledgeStates.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    name: text("name").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull(),
    title: text("title").notNull(),
    version: text("version"),
    edition: date("edition"),
    pictures: boolean("pictures").notNull(),
    status: text("status", { enum: KNOWLEDGE_FILE_ROW_STATUSES }).notNull(),
    reason: text("reason", { enum: KNOWLEDGE_FILE_REASONS }),
    /** The PDF says that its text must not be copied. */
    restricted: boolean("restricted").notNull().default(false),
    /** The person confirmed for this file that they may copy it all the same. */
    copyConfirmed: boolean("copy_confirmed").notNull().default(false),
    /** Pages the reader sent, and how many it says there are. */
    pages: integer("pages").notNull().default(0),
    total: integer("total"),
    textless: integer("textless").notNull().default(0),
    tables: integer("tables").notNull().default(0),
    pictureCount: integer("picture_count").notNull().default(0),
    /** While it is read. */
    before: jsonb("before").$type<BeforeFile>(),
    /** What it brought into the report of the state. */
    report: jsonb("report").$type<KnowledgeReport>(),
  },
  (table) => [
    uniqueIndex("knowledge_state_files_name_idx").on(table.state, table.name),
    check(
      "knowledge_state_files_status_check",
      sql`${table.status} in (${sqlList(KNOWLEDGE_FILE_ROW_STATUSES)})`,
    ),
  ],
);

/** The files a confirmation names. */
export type ConfirmedFiles = KnowledgeConfirmation["files"];

/**
 * Who used which files on what answers, and for which of them a person confirmed the right to a copy the PDF forbids. One row for each state that came into
 * use; it goes with the source and with nothing else.
 */
export const knowledgeConfirmations = pgTable(
  "knowledge_confirmations",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    source: uuid("source")
      .notNull()
      .references(() => knowledgeSources.id, { onDelete: "cascade" }),
    by: uuid("by").references(() => users.id, { onDelete: "set null" }),
    byName: text("by_name"),
    at: timestamptz("at").notNull(),
    answers: jsonb("answers").$type<KnowledgeFilesAnswers>().notNull(),
    files: jsonb("files").$type<ConfirmedFiles>().notNull(),
  },
  (table) => [index("knowledge_confirmations_source_idx").on(table.source)],
);

/** The pictures of a state, from the moment they are sent; their content is in {@link pictures}. */
export const knowledgeStatePictures = pgTable(
  "knowledge_state_pictures",
  {
    state: uuid("state")
      .notNull()
      .references(() => knowledgeStates.id),
    hash: text("hash").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.state, table.hash] }),
    index("knowledge_state_pictures_hash_idx").on(table.hash),
  ],
);

/**
 * Who let a text in (ADR-0049 §7): one row for each time a document was new or its text changed on
 * `main` or in a scenario, with the document's key and the content id as they were at `commit`. An approval
 * counts in every version that contains its commit; a renamed document finds its earlier ones by the
 * renames the app recorded. Written by `documents/text-records.ts` only, never changed afterwards, except
 * that the record of a write replaces one made from the same commit alone, and it does not expire.
 */
export const documentApprovals = pgTable(
  "document_approvals",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    document: text("document").notNull(),
    content: text("content").notNull(),
    commit: text("commit").notNull(),
    state: text("state", { enum: DOCUMENT_APPROVAL_STATES }).notNull(),
    /** Who merged, committed or pushed it; `null` once that user is gone, or when nobody is known. */
    personId: uuid("person_id").references(() => users.id, { onDelete: "set null" }),
    /** Their name then: a print must still say who approved it. */
    personName: text("person_name"),
    /** Who wrote the text last before it was let in (ADR-0051), as the two above; both `null` when that is not known. */
    writerId: uuid("writer_id").references(() => users.id, { onDelete: "set null" }),
    writerName: text("writer_name"),
    /** `null` for a record made from the commit alone. */
    transport: text("transport", { enum: AUDIT_TRANSPORTS }),
    at: timestamptz("at").notNull(),
    /** Made later, from the commit alone: after a crash, for an adopted repository, for the demo. */
    fromCommit: boolean("from_commit").notNull(),
  },
  (table) => [
    unique("document_approvals_key").on(table.document, table.content, table.commit),
    index("document_approvals_content_idx").on(table.content),
    check(
      "document_approvals_state_check",
      sql`${table.state} in (${sqlList(DOCUMENT_APPROVAL_STATES)})`,
    ),
  ],
);

/**
 * What can be searched of a document's text (documents/search.ts, #566), one row for each content id, so every version
 * that holds the text shares it. Derived from git: a search and the hourly sweep make what is missing, so it may
 * be truncated at any time. `plain` is what a reader sees, `words` the same lines folded, `headings` the folded headings.
 */
export const documentTexts = pgTable("document_texts", {
  content: text("content").primaryKey(),
  /** `SEARCH_FORMAT` of the build that wrote it: a row of another number counts as missing. */
  format: integer("format").notNull(),
  plain: text("plain").notNull(),
  words: text("words").notNull(),
  headings: text("headings").notNull(),
  /** When a ref last held the text, to about half a day: the sweep deletes a row a day after it. */
  lastUsedAt: timestamptz("last_used_at").notNull().defaultNow(),
});

/**
 * The passages the search of the knowledge base looks through (search/index.ts, #665): of the pages of sources, and of the documents
 * on `main`. Derived: what is missing the server makes itself, so the three tables may be truncated together at any time. They hang on the content, so a page
 * that stays in the next edition keeps its own, and they go with it.
 */
export const searchPassages = pgTable(
  "search_passages",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    page: bigint("page", { mode: "number" }).references(() => knowledgePages.id, {
      onDelete: "cascade",
    }),
    /** Or a document's text under one name: its content id and the hash of the name, since the name is searched, too. */
    document: text("document"),
    /** `PASSAGE_FORMAT` of the build that wrote it: one of another number is used until it is made again. */
    format: integer("format").notNull(),
    number: integer("number").notNull(),
    /** The title of the page and the headings above it. */
    path: text("path").array().notNull(),
    /** The number of the heading it stands below, counted in the page's text from 1; 0 before the first. */
    heading: integer("heading").notNull(),
    text: text("text").notNull(),
    /** How many words it has, those of its path twice. */
    length: integer("length").notNull(),
    /** Its words in their basic form, each once, and beside each how often it stands there. */
    terms: text("terms").array().notNull(),
    times: integer("times").array().notNull(),
  },
  (table) => [
    // Without the list of entries that wait to be sorted in: until it is worked off, every search reads through it.
    index("search_passages_terms_idx").using("gin", table.terms).with({ fastupdate: false }),
    index("search_passages_page_idx").on(table.page),
    index("search_passages_document_idx").on(table.document),
    check(
      "search_passages_owner_check",
      sql`(${table.page} is null) <> (${table.document} is null)`,
    ),
  ],
);

/** What a passage means, as the numbers of a model (`KNOWLEDGE_VECTOR_BYTES`): derived like the passage, and gone with it. */
export const searchVectors = pgTable("search_vectors", {
  passage: bigint("passage", { mode: "number" })
    .primaryKey()
    .references(() => searchPassages.id, { onDelete: "cascade" }),
  /** Two models cannot be compared: one of another model counts as missing. */
  model: text("model").notNull(),
  vector: bytea("vector").notNull(),
});

/** In how many passages each word stands. The sweep counts anew once passages have gone, so no word of a deleted page stays. */
export const searchTerms = pgTable("search_terms", {
  term: text("term").primaryKey(),
  passages: integer("passages").notNull(),
});

/** How many passages {@link searchTerms} has counted, and their words together, in one row. */
export const searchTotals = pgTable(
  "search_totals",
  {
    id: integer("id").primaryKey().default(1),
    passages: bigint("passages", { mode: "number" }).notNull(),
    words: bigint("words", { mode: "number" }).notNull(),
  },
  (table) => [check("search_totals_one_row", sql`${table.id} = 1`)],
);

/** The facts of one step or element as stored: `changed` says whether the version before had others. */
export interface StoredFactPart extends DocumentFactPart {
  readonly changed: boolean | null;
}

/** What became of a `describes` line, in a row of {@link documentFactRows} without facts. */
const DOCUMENT_LINE_MARKS = ["given-up", "kept"] as const;

/**
 * What a text rests on (ADR-0049 §7), one row for each `describes` line: the facts as of `commit`, the
 * commit of its approval, or, with `added`, the one that attached the text to this step, process or
 * system later. Keys as they were then.
 */
export const documentFactRows = pgTable(
  "document_facts",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    document: text("document").notNull(),
    content: text("content").notNull(),
    commit: text("commit").notNull(),
    target: text("target").notNull(),
    /** The step the line names; empty for a whole process and for a system. */
    step: text("step").notNull().default(""),
    added: boolean("added").notNull(),
    /**
     * For a row that holds no facts but what became of the line (#571). `given-up`: the document does not name it any more
     * although the step was still there, so the step no longer concerns the text, also when it goes later. `kept`: a merge
     * brought such a row, but the document names the line still.
     */
    line: text("line", { enum: DOCUMENT_LINE_MARKS }),
    parts: json("parts").$type<readonly StoredFactPart[]>().notNull(),
    /** As in {@link documentApprovals}: read from the commit alone, later. */
    fromCommit: boolean("from_commit").notNull(),
  },
  (table) => [
    unique("document_facts_key").on(
      table.document,
      table.content,
      table.commit,
      table.target,
      table.step,
    ),
    index("document_facts_content_idx").on(table.content),
    check(
      "document_facts_line_check",
      sql`${table.line} is null or ${table.line} in (${sqlList(DOCUMENT_LINE_MARKS)})`,
    ),
  ],
);

/**
 * „Gilt weiterhin“ (#571): somebody said that a text still holds for what it describes, as of `commit`, the head of the
 * version it was said on. `facts` are those of all its `describes` lines there, with the keys of then. `state` as in
 * {@link documentApprovals}: „Übernommen“ when an Expert said it for a department without a KeyUser.
 */
export const documentConfirmations = pgTable(
  "document_confirmations",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    document: text("document").notNull(),
    content: text("content").notNull(),
    commit: text("commit").notNull(),
    state: text("state", { enum: DOCUMENT_APPROVAL_STATES }).notNull(),
    personId: uuid("person_id").references(() => users.id, { onDelete: "set null" }),
    /** Their name then, as in {@link documentApprovals}. */
    personName: text("person_name").notNull(),
    at: timestamptz("at").notNull(),
    facts: json("facts").$type<readonly DocumentTargetFacts[]>().notNull(),
  },
  (table) => [
    // A second click on the same version says nothing new.
    unique("document_confirmations_key").on(
      table.document,
      table.content,
      table.commit,
      table.personId,
      table.state,
    ),
    index("document_confirmations_content_idx").on(table.content),
    check(
      "document_confirmations_state_check",
      sql`${table.state} in (${sqlList(DOCUMENT_APPROVAL_STATES)})`,
    ),
  ],
);

/**
 * Which commit brought a change since an approval (documents/change-origins.ts, #571), as found in the history of the
 * version `head`; `commit` `null`: not found in as many versions as are looked at. Derived from git and kept, since it
 * compiles older versions; it may be truncated at any time.
 */
export const documentChangeOrigins = pgTable(
  "document_change_origins",
  {
    content: text("content").notNull(),
    /** The commit of the approval or confirmation the text is compared with. */
    basis: text("basis").notNull(),
    /** A hash of what changed, from what to what. */
    change: text("change").notNull(),
    head: text("head").notNull(),
    commit: text("commit"),
    at: timestamptz("at"),
    proposal: bigint("proposal", { mode: "number" }),
  },
  (table) => [
    primaryKey({ columns: [table.content, table.basis, table.change, table.head] }),
    check(
      "document_change_origins_commit_check",
      sql`(${table.commit} is null) = (${table.at} is null)`,
    ),
  ],
);

/**
 * Where `main` or a scenario stood before an update that brought merges made outside the app (`documents/pushed-merges.ts`, #650): git
 * does not say it, and the audit log forgets it with its retention. Kept as long as the repository, so it says neither who nor
 * when.
 */
export const pushedMerges = pgTable("pushed_merges", {
  /** The order of the updates: of two that brought one merge the first counts. */
  id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
  /** The commit the update moved the ref to: such a merge, or a commit that contains it. The migration took over every update. */
  head: text("head").notNull().unique("pushed_merges_head_key"),
  /** The commit the ref stood on before; `null`: the update created it, or nobody recorded what brought its merges. */
  stoodOn: text("stood_on"),
});

/**
 * Word files on their way to becoming documents (ADR-0049), each import for the person who opened it only.
 * Working data: everything is deleted when the import is saved or discarded, and when its time is
 * over (`word-imports/service.ts`). `bytes`: what its files, texts and pictures take together.
 */
export const wordImports = pgTable(
  "word_imports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamptz("created_at").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    index("word_imports_created_by_idx").on(table.createdBy),
    index("word_imports_expires_at_idx").on(table.expiresAt),
  ],
);

/** One Word file of an import, as it was brought in, with what was read from it. */
export const wordImportFiles = pgTable(
  "word_import_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    import: uuid("import")
      .notNull()
      .references(() => wordImports.id, { onDelete: "cascade" }),
    /** The order in which they were added. */
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    bytes: integer("bytes").notNull(),
    content: bytea("content").notNull(),
    markdown: text("markdown").notNull(),
    lost: jsonb("lost").$type<WordLost[]>().notNull(),
  },
  (table) => [index("word_import_files_import_idx").on(table.import, table.position)],
);

/**
 * The pictures of an import's files, once per import, cleaned as those in {@link pictures} and named
 * by the same hash. They enter that store only when the import is saved.
 */
export const wordImportPictures = pgTable(
  "word_import_pictures",
  {
    import: uuid("import")
      .notNull()
      .references(() => wordImports.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    type: text("type", { enum: PICTURE_TYPES }).notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    bytes: integer("bytes").notNull(),
    content: bytea("content").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.import, table.hash] }),
    check("word_import_pictures_type_check", sql`${table.type} in (${sqlList(PICTURE_TYPES)})`),
  ],
);

/**
 * Drafts the AI is asked for, of a document (#577) or of test cases (#578): working data of one person until the text is saved, the draft is
 * discarded or its time is over. No text of it is a document yet.
 */
export const documentDrafts = pgTable(
  "document_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamptz("created_at").notNull(),
    expiresAt: timestamptz("expires_at").notNull(),
    use: text("use", { enum: DOCUMENT_DRAFT_USES }).notNull().default("document"),
    /** `main` or a scenario. */
    ref: text("ref").notNull(),
    subject: jsonb("subject").$type<DocumentDraftSubject | TestCaseDraftSubject>().notNull(),
    state: text("state", { enum: DOCUMENT_DRAFT_STATES }).notNull().default("open"),
    note: text("note").notNull().default(""),
    /** The text that is revised, as it was sent. */
    base: text("base"),
    failure: jsonb("failure").$type<DocumentDraftFailure>(),
    result: jsonb("result").$type<DocumentDraftResult | TestCaseDraftResult>(),
    bytes: bigint("bytes", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    index("document_drafts_created_by_idx").on(table.createdBy),
    index("document_drafts_expires_at_idx").on(table.expiresAt),
    check("document_drafts_use_check", sql`${table.use} in (${sqlList(DOCUMENT_DRAFT_USES)})`),
    check(
      "document_drafts_state_check",
      sql`${table.state} in (${sqlList(DOCUMENT_DRAFT_STATES)})`,
    ),
  ],
);

/** One uploaded file of a draft. */
export const documentDraftFiles = pgTable(
  "document_draft_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    draft: uuid("draft")
      .notNull()
      .references(() => documentDrafts.id, { onDelete: "cascade" }),
    /** The order in which they were added. */
    position: bigint("position", { mode: "number" }).generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    type: text("type", { enum: DOCUMENT_DRAFT_FILE_TYPES }).notNull(),
    bytes: integer("bytes").notNull(),
    /** Of a PDF only: a Word file is kept as its text, a picture among the pictures. */
    content: bytea("content"),
    /** What names the file's pictures: the text of a Word file, or the one picture of a picture file. */
    markdown: text("markdown").notNull(),
    lost: jsonb("lost").$type<WordLost[]>().notNull(),
  },
  (table) => [
    index("document_draft_files_draft_idx").on(table.draft, table.position),
    check(
      "document_draft_files_type_check",
      sql`${table.type} in (${sqlList(DOCUMENT_DRAFT_FILE_TYPES)})`,
    ),
  ],
);

/** The pictures of a draft's files, as {@link wordImportPictures} keeps those of an import. */
export const documentDraftPictures = pgTable(
  "document_draft_pictures",
  {
    draft: uuid("draft")
      .notNull()
      .references(() => documentDrafts.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    type: text("type", { enum: PICTURE_TYPES }).notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    bytes: integer("bytes").notNull(),
    /** The person's choice of the last start: only a chosen one is sent, and only that one may stand in the text. */
    chosen: boolean("chosen").notNull().default(true),
    content: bytea("content").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.draft, table.hash] }),
    check("document_draft_pictures_type_check", sql`${table.type} in (${sqlList(PICTURE_TYPES)})`),
  ],
);

/**
 * Texts that came from a draft of the AI (#577), by the document's key when it was saved and git's content id: „Mit KI
 * entworfen“ belongs to this version of the text only. Written before the save, so a text nobody saved may be here.
 */
export const documentAiTexts = pgTable(
  "document_ai_texts",
  {
    document: text("document").notNull(),
    content: text("content").notNull(),
    at: timestamptz("at").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.content, table.document] }),
    check(
      "document_ai_texts_content_check",
      sql`${table.content} ~ '^[0-9a-f]{40}([0-9a-f]{24})?$'`,
    ),
  ],
);

/**
 * Read markers (ADR-0023 "notifications are in-app only"): per proposal and user, the newest
 * `proposal_events` id the user saw when they last opened the proposal's detail. A proposal is
 * unread for a user while its timeline has a newer event by someone else (or by nobody: the
 * startup reconcile). Event ids, not times: the identity orders events without a clock.
 */
export const proposalReads = pgTable(
  "proposal_reads",
  {
    number: bigint("number", { mode: "number" })
      .notNull()
      .references(() => proposals.number, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** The newest event id of the detail the user last read; only ever moves forward. */
    lastEventId: bigint("last_event_id", { mode: "number" }).notNull(),
    readAt: timestamptz("read_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.number, table.userId] })],
);

/**
 * The edit operations behind a proposal's commit (ADR-0022 "Operation-sourced proposals"): one row
 * per commit made from operations (a form's "Vorschlag senden", the interview), with the
 * operations as sent, their summaries (`{ op, params }`) and the paths of the generated files
 * that came with them (`extraChanges`; their content lives only in the commit). App data that
 * explains a proposal; the branch content stays the truth. `json`, not `jsonb`, so the stored
 * operations and summaries keep their key order.
 */
export const proposalOperations = pgTable(
  "proposal_operations",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    number: bigint("number", { mode: "number" })
      .notNull()
      .references(() => proposals.number, { onDelete: "cascade" }),
    /** The proposal commit the operations were planned into. */
    commit: text("commit").notNull(),
    /** The `EditOperation`s, in request order. */
    operations: json("operations").$type<readonly InterviewOperation[]>().notNull(),
    /** One `OperationSummary` per operation, in the same order. */
    summaries: json("summaries").$type<readonly OperationSummary[]>().notNull(),
    /** The `extraChanges` paths (written and deleted), sorted. */
    extraPaths: text("extra_paths").array().notNull().default(sql`'{}'::text[]`),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
  },
  (table) => [index("proposal_operations_number_idx").on(table.number, table.id)],
);

/**
 * What a proposal with a commit of files changes, for its row in the lists: the first
 * lines of the model diff from its base to `commit` (`summarizeDiff` of `@c4visual/model`, at most
 * `PROPOSAL_LIST_SUMMARIES_MAX`, more when all are about documents) and how many lines the diff has (0: it changes no element and
 * no value scale; a changed scale is a line, a row stored by an older version keeps its count). One
 * row per proposal, written with the commit and replaced by the next one, so a list reads it
 * without a compile. Derived from the branch content; a proposal made of operations only has
 * none (its row reads `proposal_operations`). `json`, as the operation summaries.
 */
export const proposalChangeSummaries = pgTable("proposal_change_summaries", {
  number: bigint("number", { mode: "number" })
    .primaryKey()
    .references(() => proposals.number, { onDelete: "cascade" }),
  /** The proposal head the summary was computed for. */
  commit: text("commit").notNull(),
  summaries: json("summaries").$type<readonly DiffSummary[]>().notNull(),
  count: integer("count").notNull(),
  updatedAt: timestamptz("updated_at").notNull().defaultNow(),
});

/**
 * Which department may approve an open proposal (ADR-0051), kept for the pair of heads it was worked out for, so no list
 * compiles (proposals/approval-answers.ts). One row per proposal, replaced for the next pair. Derived from git: it may be
 * truncated at any time, and a merge decides anew. Either `department` or `experts_only` is set.
 */
export const proposalDocumentChecks = pgTable(
  "proposal_document_checks",
  {
    number: bigint("number", { mode: "number" })
      .primaryKey()
      .references(() => proposals.number, { onDelete: "cascade" }),
    head: text("head").notNull(),
    targetHead: text("target_head").notNull(),
    /** The rule and the compiler it was worked out with: another one asks again. */
    version: text("version").notNull(),
    /** The department's id. */
    department: text("department"),
    /** An `ExpertsOnlyReason`. Text without a check: a reason of a newer version counts as no answer. */
    expertsOnly: text("experts_only"),
    /** With `conflict`: the department that could approve it if it did not conflict with its target (#573). */
    conflictDepartment: text("conflict_department"),
    checkedAt: timestamptz("checked_at").notNull(),
  },
  (table) => [
    check(
      "proposal_document_checks_answer_check",
      sql`(${table.department} is null) <> (${table.expertsOnly} is null)`,
    ),
  ],
);

/**
 * The audit log (ADR-0021 "One audit port", `audit/store.ts`): one row per ref update, token
 * create or revoke, role-mapping change, proposal redaction and admin comment delete, for admins. App data, not derived from git: a ref
 * update says who wrote it through which channel, which git history does not. Rows older than
 * `C4V_AUDIT_RETENTION_DAYS` are deleted. No IP addresses. `actor_id` and the owner in `details`
 * have no foreign key: an event outlives its user ("deleted user").
 */
export const auditEvents = pgTable(
  "audit_events",
  {
    /** Increases in recording order: the log's order and its cursor. */
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamptz("at").notNull().defaultNow(),
    type: text("type", { enum: AUDIT_EVENT_TYPES }).notNull(),
    /** The acting user; `null` for the server itself (startup). */
    actorId: uuid("actor_id"),
    /** The API token the actor used; `null` for a session. */
    tokenId: uuid("token_id"),
    /** That token's name when the event was recorded. */
    tokenName: text("token_name"),
    /** `rest`, `mcp`, `git` or `interview`; `null` for the server itself. */
    transport: text("transport", { enum: AUDIT_TRANSPORTS }),
    /** The ref update's origin (`ORIGINS`); `null` for other types. */
    origin: text("origin", { enum: ORIGINS }),
    /** The ref update's short ref name. */
    ref: text("ref"),
    /** The commit before (`null`: created) and after (`null`: deleted) a ref update. */
    oldCommit: text("old_commit"),
    newCommit: text("new_commit"),
    /**
     * The type's fields: a ref update's `paths` (at most `AUDIT_MAX_PATHS`, sorted), `pathCount`
     * and `proposal`; a token event's `tokenId`, `name`, `ownerId` (and `scopes`, `expiresAt` on
     * create); a role-mapping event's `mappingId`, `group`, `role`, `department`; a
     * role-assignment event's `assignmentId`, `ownerId` (the user it is for), `role`,
     * `department`; a redaction's `proposal`, `fields` and the proposal's `status`, never the text;
     * a sessions end's `ownerId` (whose sessions) and `count`; a comment delete's `proposal`,
     * `comment` (its id) and the proposal's `status`, never the text; a sign-in's `method` and
     * `count` (`login`: 1; `login-failed`: the failed attempts of a minute), never a user name
     * tried or an address; a local account event has
     * `ownerId` (the account user), `username` and `action`, never a password.
     */
    details: jsonb("details").$type<Record<string, unknown>>().notNull().default({}),
  },
  (table) => [
    index("audit_events_at_idx").on(table.at),
    index("audit_events_actor_idx").on(table.actorId, table.id),
    index("audit_events_ref_idx").on(table.ref, table.id),
    index("audit_events_type_idx").on(table.type, table.id),
    check("audit_events_type_check", sql`${table.type} in (${sqlList(AUDIT_EVENT_TYPES)})`),
    check(
      "audit_events_transport_check",
      sql`${table.transport} is null or ${table.transport} in (${sqlList(AUDIT_TRANSPORTS)})`,
    ),
    check(
      "audit_events_origin_check",
      sql`${table.origin} is null or ${table.origin} in (${sqlList(ORIGINS)})`,
    ),
  ],
);

/**
 * The commits the app wrote itself (`model/app-commits.ts`): one row per commit of a
 * content write through an app origin, recorded with the commit (`ModelService`), whose
 * `C4visual-Renamed-Key` and `C4visual-Moved-Path` trailers the compare and the review of a
 * scenario's proposal read as the app's (ADR-0021, ADR-0024). Names no person and is kept outside
 * the audit retention, so a rename stays one change after its audit event is pruned. Migration
 * 0030 filled it from the audit log's content writes.
 */
export const appCommits = pgTable("app_commits", {
  commit: text("commit").primaryKey(),
  /**
   * Planned from edit operations: a guided-form, review-queue or import save straight
   * onto `main` or a scenario. `false` once any write of the commit was a client's change set.
   */
  planned: boolean("planned").notNull(),
});

/** Before a direct write moves Git: its trusted classification and the ID of its CAS receipt. */
export const directCommitIntents = pgTable("direct_commit_intents", {
  id: uuid("id").primaryKey(),
  commit: text("commit").notNull(),
  planned: boolean("planned").notNull(),
});

/** Nonsecret installation policy only. Architecture remains in git; provider keys never enter DB. */
export const aiSettings = pgTable(
  "ai_settings",
  {
    id: integer("id").primaryKey(),
    settings: jsonb("settings").$type<AiSettings>().notNull(),
  },
  (table) => [check("ai_settings_singleton", sql`${table.id} = 1`)],
);
/** UTC accounting months; the budget ledger atomically reserves and settles the counters. */
export const aiMonthlyUsage = pgTable(
  "ai_monthly_usage",
  {
    month: text("month").primaryKey(),
    consumedTokens: bigint("consumed_tokens", { mode: "number" }).notNull().default(0),
    reservedTokens: bigint("reserved_tokens", { mode: "number" }).notNull().default(0),
    /** Of the two above, the value stream reports' (ADR-0045), checked against their own limit. */
    reportConsumedTokens: bigint("report_consumed_tokens", { mode: "number" }).notNull().default(0),
    reportReservedTokens: bigint("report_reserved_tokens", { mode: "number" }).notNull().default(0),
    /** Of the first two, the document and test case drafts' (#577), against their own limit. */
    draftConsumedTokens: bigint("draft_consumed_tokens", { mode: "number" }).notNull().default(0),
    draftReservedTokens: bigint("draft_reserved_tokens", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    check(
      "ai_monthly_usage_report",
      sql`${table.reportConsumedTokens} between 0 and 9007199254740991 and ${table.reportReservedTokens} between 0 and 9007199254740991`,
    ),
    check(
      "ai_monthly_usage_draft",
      sql`${table.draftConsumedTokens} between 0 and 9007199254740991 and ${table.draftReservedTokens} between 0 and 9007199254740991`,
    ),
    check("ai_monthly_usage_month", sql`${table.month} ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'`),
    check("ai_monthly_usage_consumed", sql`${table.consumedTokens} between 0 and 9007199254740991`),
    check("ai_monthly_usage_reserved", sql`${table.reservedTokens} between 0 and 9007199254740991`),
  ],
);

/**
 * Internal stable accounting ids: an interview's session UUID, a value stream report's id
 * (ADR-0045, `ai_budget_calls.purpose` `report`) or a draft's id (#577, `draft`). Not an
 * authorization grant.
 */
export const aiInterviewUsage = pgTable(
  "ai_interview_usage",
  {
    interviewId: uuid("interview_id").primaryKey(),
    consumedTokens: bigint("consumed_tokens", { mode: "number" }).notNull().default(0),
    reservedTokens: bigint("reserved_tokens", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    check(
      "ai_interview_usage_consumed",
      sql`${table.consumedTokens} between 0 and 9007199254740991`,
    ),
    check(
      "ai_interview_usage_reserved",
      sql`${table.reservedTokens} between 0 and 9007199254740991`,
    ),
  ],
);
/** An interview turn, a value stream report (ADR-0045), a draft of a document or test cases (#577). */
export const AI_BUDGET_PURPOSES = ["interview", "report", "draft"] as const;
/** Immutable request identity/policy and durable accounting, never prompts, transcripts, credentials or prices. */
export const aiBudgetCalls = pgTable(
  "ai_budget_calls",
  {
    id: uuid("id").primaryKey(),
    interviewId: uuid("interview_id")
      .notNull()
      .references(() => aiInterviewUsage.interviewId),
    month: text("month")
      .notNull()
      .references(() => aiMonthlyUsage.month),
    model: text("model").notNull(),
    /** What the call is for: see `BudgetPurpose` in `ai/budget.ts`. */
    purpose: text("purpose", { enum: AI_BUDGET_PURPOSES }).notNull().default("interview"),
    requestHash: text("request_hash").notNull(),
    estimatedInputTokens: bigint("estimated_input_tokens", { mode: "number" }).notNull(),
    maximumOutputTokens: integer("maximum_output_tokens").notNull(),
    reservedTokens: bigint("reserved_tokens", { mode: "number" }).notNull(),
    interviewLimit: bigint("interview_limit", { mode: "number" }).notNull(),
    monthlyLimit: bigint("monthly_limit", { mode: "number" }).notNull(),
    state: text("state", { enum: ["reserved", "unknown", "settled"] })
      .notNull()
      .default("reserved"),
    chargedTokens: bigint("charged_tokens", { mode: "number" }).notNull().default(0),
    overshootTokens: bigint("overshoot_tokens", { mode: "number" }).notNull().default(0),
    actualUsage: jsonb("actual_usage").$type<KnownBudgetUsage>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    index("ai_budget_calls_expiry").on(table.state, table.expiresAt),
    // An interview's largest counted input (the budget state) is one index lookup, no scan.
    index("ai_budget_calls_interview_input").on(table.interviewId, table.estimatedInputTokens),
    check("ai_budget_calls_state", sql`${table.state} in ('reserved', 'unknown', 'settled')`),
    check("ai_budget_calls_purpose", sql`${table.purpose} in (${sqlList(AI_BUDGET_PURPOSES)})`),
    check("ai_budget_calls_hash", sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "ai_budget_calls_numbers",
      sql`${table.estimatedInputTokens} >= 0 and ${table.maximumOutputTokens} > 0 and ${table.reservedTokens} between 1 and 9007199254740991 and ${table.chargedTokens} between 0 and 9007199254740991 and ${table.overshootTokens} between 0 and 9007199254740991`,
    ),
    check("ai_budget_calls_deadline", sql`${table.expiresAt} > ${table.createdAt}`),
  ],
);

/**
 * The AI review reports of value streams (ADR-0045, #397): app data, never in git. One per value
 * stream, commit of `main`, locale, prompt version and model (a second request returns it). The
 * report holds the AI's text and the element keys it names, validated against the context it was
 * made from; `score` is the rule-based maturity score of #396 at that commit, never the AI's.
 * `author_id` names no foreign key (the report outlives its author's account).
 */
export const valueStreamReports = pgTable(
  "value_stream_reports",
  {
    id: uuid("id").primaryKey(),
    valueStream: text("value_stream").notNull(),
    commit: text("commit").notNull(),
    locale: text("locale", { enum: UI_LOCALES }).notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    score: real("score"),
    report: jsonb("report")
      .$type<{
        readonly overall: string;
        readonly strengths: readonly ValueStreamReportPoint[];
        readonly weaknesses: readonly ValueStreamReportPoint[];
        readonly ideas: readonly ValueStreamReportPoint[];
        /** What the context's caps left out (#423); absent when nothing was. */
        readonly cut?: ValueStreamReportCut;
      }>()
      .notNull(),
    authorKind: text("author_kind", { enum: ["user", "schedule"] }).notNull(),
    authorId: uuid("author_id"),
    createdAt: timestamptz("created_at").notNull(),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull(),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull(),
  },
  (table) => [
    uniqueIndex("value_stream_reports_judged").on(
      table.valueStream,
      table.commit,
      table.locale,
      table.promptVersion,
      table.model,
    ),
    index("value_stream_reports_stream_created").on(table.valueStream, table.createdAt),
    check("value_stream_reports_locale", sql`${table.locale} in (${sqlList(UI_LOCALES)})`),
    check(
      "value_stream_reports_author",
      sql`(${table.authorKind} = 'user' and ${table.authorId} is not null) or (${table.authorKind} = 'schedule' and ${table.authorId} is null)`,
    ),
    check(
      "value_stream_reports_tokens",
      sql`${table.inputTokens} between 0 and 9007199254740991 and ${table.outputTokens} between 0 and 9007199254740991`,
    ),
    check(
      "value_stream_reports_score",
      sql`${table.score} is null or ${table.score} between 1 and 10`,
    ),
  ],
);

/**
 * The draft change proposals the AI made from ideas of value stream reports (#399): app data like
 * the reports, never in git. `draft` is `json` (not `jsonb`): the operations keep their key order,
 * so a re-plan gives the stored `planHash`. One row per „Als Vorschlag entwerfen“; the report lists
 * the newest of each idea. `proposalNumber`: the proposal an Expert made from it.
 */
export const valueStreamReportDrafts = pgTable(
  "value_stream_report_drafts",
  {
    id: uuid("id").primaryKey(),
    reportId: uuid("report_id")
      .notNull()
      .references(() => valueStreamReports.id, { onDelete: "cascade" }),
    idea: integer("idea").notNull(),
    valueStream: text("value_stream").notNull(),
    baseCommit: text("base_commit").notNull(),
    locale: text("locale", { enum: UI_LOCALES }).notNull(),
    promptVersion: text("prompt_version").notNull(),
    model: text("model").notNull(),
    status: text("status", { enum: ["ready", "refused"] }).notNull(),
    draft: json("draft")
      .$type<{
        readonly explanation: string;
        readonly operations: readonly EditOperation[];
        readonly refusal: ValueStreamDraftRefusal | null;
        readonly preview: EditPreview | null;
        readonly impact: readonly ValueStreamImpact[];
      }>()
      .notNull(),
    planHash: text("plan_hash"),
    authorId: uuid("author_id").notNull(),
    createdAt: timestamptz("created_at").notNull(),
    inputTokens: bigint("input_tokens", { mode: "number" }).notNull(),
    outputTokens: bigint("output_tokens", { mode: "number" }).notNull(),
    proposalNumber: bigint("proposal_number", { mode: "number" }),
  },
  (table) => [
    index("value_stream_report_drafts_idea").on(table.reportId, table.idea, table.createdAt),
    uniqueIndex("value_stream_report_drafts_proposal")
      .on(table.proposalNumber)
      .where(sql`${table.proposalNumber} is not null`),
    check("value_stream_report_drafts_locale", sql`${table.locale} in (${sqlList(UI_LOCALES)})`),
    check(
      "value_stream_report_drafts_status",
      sql`(${table.status} = 'ready' and ${table.planHash} is not null) or (${table.status} = 'refused' and ${table.planHash} is null and ${table.proposalNumber} is null)`,
    ),
    check("value_stream_report_drafts_idea_check", sql`${table.idea} between 0 and 1000`),
    check(
      "value_stream_report_drafts_tokens",
      sql`${table.inputTokens} between 0 and 9007199254740991 and ${table.outputTokens} between 0 and 9007199254740991`,
    ),
  ],
);

/**
 * The weekly schedules of the value stream reports (#398, ADR-0045 update 2026-12-12): app data,
 * never in git. A row is a value stream an admin scheduled (no row: off) on an ISO weekday (1
 * Monday … 7 Sunday). `last_run_at` is the check that used the week's run (a report made, `main`
 * unchanged since the last report, a failure, no such stream); a skip (AI off, a token limit)
 * leaves it, so the next hourly check of the week tries again. `last_checked_at`,
 * `last_outcome`, `last_reason` and `last_report_id` are the last check, for the admins.
 * `lease_owner` and `lease_until` are a running check's database lease: another server process
 * leaves the row alone until it ends or the lease expires.
 */
export const valueStreamReportSchedules = pgTable(
  "value_stream_report_schedules",
  {
    valueStream: text("value_stream").primaryKey(),
    weekday: integer("weekday").notNull(),
    updatedAt: timestamptz("updated_at").notNull(),
    lastRunAt: timestamptz("last_run_at"),
    lastCheckedAt: timestamptz("last_checked_at"),
    lastOutcome: text("last_outcome", { enum: VALUE_STREAM_REPORT_RUN_OUTCOMES }),
    lastReason: text("last_reason", { enum: VALUE_STREAM_REPORT_RUN_REASONS }),
    lastReportId: uuid("last_report_id").references(() => valueStreamReports.id, {
      onDelete: "set null",
    }),
    leaseOwner: uuid("lease_owner"),
    leaseUntil: timestamptz("lease_until"),
  },
  (table) => [
    check("value_stream_report_schedules_weekday", sql`${table.weekday} between 1 and 7`),
    check(
      "value_stream_report_schedules_outcome",
      sql`${table.lastOutcome} is null or ${table.lastOutcome} in (${sqlList(VALUE_STREAM_REPORT_RUN_OUTCOMES)})`,
    ),
    check(
      "value_stream_report_schedules_reason",
      sql`${table.lastReason} is null or ${table.lastReason} in (${sqlList(VALUE_STREAM_REPORT_RUN_REASONS)})`,
    ),
  ],
);

/**
 * The mails of the scheduled value stream reports (#398, ADR-0036 update 2026-12-12): one row
 * per recipient. `report-available` goes to Experts and admins about a scheduled report
 * (`report_id`, the stream's name then, the score and the previous report's score; never the
 * report's text); `report-skipped` to admins when a scheduled report was skipped for the budget
 * (`reason`), at most once per person a week: a sent row stays eight days as that mark
 * (`sent_at`). No address and no text are stored: the recipient is read when the mail goes out.
 */
export const valueStreamReportMails = pgTable(
  "value_stream_report_mails",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    kind: text("kind", { enum: ["report-available", "report-skipped"] }).notNull(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    valueStream: text("value_stream").notNull(),
    /** The value stream's display name when the mail was queued. */
    valueStreamName: text("value_stream_name").notNull(),
    reportId: uuid("report_id").references(() => valueStreamReports.id, { onDelete: "cascade" }),
    score: real("score"),
    previousScore: real("previous_score"),
    reason: text("reason", { enum: VALUE_STREAM_REPORT_RUN_REASONS }),
    createdAt: timestamptz("created_at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    /** Not before this: a running delivery's claim, or the backoff after a failure. */
    nextAttemptAt: timestamptz("next_attempt_at"),
    sentAt: timestamptz("sent_at"),
  },
  (table) => [
    check(
      "value_stream_report_mails_kind",
      sql`(${table.kind} = 'report-available' and ${table.reportId} is not null) or (${table.kind} = 'report-skipped' and ${table.reason} is not null)`,
    ),
    index("value_stream_report_mails_user").on(table.userId, table.kind, table.createdAt),
  ],
);

/**
 * Invitation/lifecycle identity only. Session draft and transcript persistence live in the session
 * tables.
 */
export const interviews = pgTable(
  "interviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    department: text("department").notNull(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    status: text("status", { enum: INTERVIEW_STATUSES }).notNull().default("invited"),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    updatedAt: timestamptz("updated_at").notNull().defaultNow(),
    expiresAt: timestamptz("expires_at").notNull(),
    /**
     * The participant agreed, beside the data notice, to a mail about a Rückfrage on the
     * interview's proposal (ADR-0036). Default off: without it an interview's proposal sends its
     * author no mail.
     */
    mailNotifications: boolean("mail_notifications").notNull().default(false),
    /**
     * The inviter's focus (ADR-0017, update 2026-11-17): areas in `INTERVIEW_FOCUS_AREAS` order
     * (empty: none) and a note (`null`: none). Guidance for the interviewer, never a fact.
     */
    focusAreas: text("focus_areas", { enum: INTERVIEW_FOCUS_AREAS })
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    focusNote: text("focus_note"),
    /**
     * The process of a process interview (ADR-0017, update 2026-12-12): `process:<id>`, checked
     * on `main` to be the department's when the invitation was made; `null`: the department
     * interview. Guidance for the interviewer, never a grant.
     */
    process: text("process"),
    /**
     * The documents the interview drafts a process from (ADR-0017, update 2026-12-28): `document:` keys,
     * checked on `main` when the invitation was made; empty: none. Keys only, never a text.
     */
    documents: text("documents").array().notNull().default(sql`'{}'::text[]`),
  },
  (table) => [
    check("interviews_status_check", sql`${table.status} in (${sqlList(INTERVIEW_STATUSES)})`),
    check(
      "interviews_process_check",
      sql`${table.process} is null or (${table.process} ~ '^process:[A-Za-z_][A-Za-z0-9_]*$' and char_length(${table.process}) <= ${sql.raw(String(INTERVIEW_PROCESS_KEY_MAX))})`,
    ),
    check(
      "interviews_documents_check",
      sql`cardinality(${table.documents}) <= ${sql.raw(String(INTERVIEW_DOCUMENT_LIMITS.documents))}`,
    ),
    check(
      "interviews_focus_areas_check",
      sql`${table.focusAreas} <@ array[${sqlList(INTERVIEW_FOCUS_AREAS)}]::text[]`,
    ),
    check(
      "interviews_focus_note_check",
      sql`${table.focusNote} is null or char_length(${table.focusNote}) between 1 and ${sql.raw(String(INTERVIEW_FOCUS_NOTE_MAX))}`,
    ),
    check(
      "interviews_department_check",
      sql`${table.department} ~ '^[A-Za-z_][A-Za-z0-9_]{0,63}$'`,
    ),
    uniqueIndex("interviews_one_open_person_department")
      .on(table.userId, table.department)
      .where(sql`${table.status} in (${sqlList(OPEN_INTERVIEW_STATUSES)})`),
    index("interviews_department_status_idx").on(table.department, table.status),
    index("interviews_expiry_idx").on(table.expiresAt),
  ],
);

/**
 * Invitations that wait for a person's first sign-in (ADR-0017, update 2026-12-10). The address
 * (trimmed, lower case) is the person's only identity until their first single sign-on whose
 * `email` claim equals it binds the row: it then becomes an ordinary `interviews` row for that
 * account and this row is deleted, as it is on revoke and once expired. Kept apart from
 * `interviews`, whose identity, grants, sessions and open-slot index always name an account.
 */
export const interviewPendingInvitations = pgTable(
  "interview_pending_invitations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    department: text("department").notNull(),
    invitedBy: uuid("invited_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    expiresAt: timestamptz("expires_at").notNull(),
    focusAreas: text("focus_areas", { enum: INTERVIEW_FOCUS_AREAS })
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    focusNote: text("focus_note"),
    /** The process of a process interview, as `interviews.process` (ADR-0017, 2026-12-12). */
    process: text("process"),
    /** The documents it starts from, as `interviews.documents` (ADR-0017, 2026-12-28). */
    documents: text("documents").array().notNull().default(sql`'{}'::text[]`),
  },
  (table) => [
    check(
      "interview_pending_invitations_process_check",
      sql`${table.process} is null or (${table.process} ~ '^process:[A-Za-z_][A-Za-z0-9_]*$' and char_length(${table.process}) <= ${sql.raw(String(INTERVIEW_PROCESS_KEY_MAX))})`,
    ),
    check(
      "interview_pending_invitations_documents_check",
      sql`cardinality(${table.documents}) <= ${sql.raw(String(INTERVIEW_DOCUMENT_LIMITS.documents))}`,
    ),
    check(
      "interview_pending_invitations_email_check",
      sql`${table.email} = lower(btrim(${table.email})) and char_length(${table.email}) between 3 and ${sql.raw(String(INTERVIEW_INVITE_EMAIL_MAX))}`,
    ),
    check(
      "interview_pending_invitations_department_check",
      sql`${table.department} ~ '^[A-Za-z_][A-Za-z0-9_]{0,63}$'`,
    ),
    check(
      "interview_pending_invitations_focus_areas_check",
      sql`${table.focusAreas} <@ array[${sqlList(INTERVIEW_FOCUS_AREAS)}]::text[]`,
    ),
    check(
      "interview_pending_invitations_focus_note_check",
      sql`${table.focusNote} is null or char_length(${table.focusNote}) between 1 and ${sql.raw(String(INTERVIEW_FOCUS_NOTE_MAX))}`,
    ),
    uniqueIndex("interview_pending_invitations_email_department").on(table.email, table.department),
    index("interview_pending_invitations_expiry_idx").on(table.expiresAt),
  ],
);

/**
 * Invitation mails waiting to be sent (ADR-0036, update 2026-12-11): one row per invitation an
 * Expert or admin made while mail was on, for a known account (`interview_id`) or an address that
 * waits for its first sign-in (`pending_id`), never both. No address and no text: the recipient
 * is read from the invitation when the mail goes out. A row is deleted once sent, when its
 * invitation is gone (cascade: a bound, revoked or expired one) or 24 hours after it was due.
 */
export const interviewInvitationMails = pgTable(
  "interview_invitation_mails",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    interviewId: uuid("interview_id").references(() => interviews.id, { onDelete: "cascade" }),
    pendingId: uuid("pending_id").references(() => interviewPendingInvitations.id, {
      onDelete: "cascade",
    }),
    /** The department's display name when the invitation was made, for the mail's text. */
    departmentName: text("department_name").notNull(),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /** Failed deliveries so far. */
    attempts: integer("attempts").notNull().default(0),
    /** Not before this: a running delivery's claim, or the backoff after a failure. */
    nextAttemptAt: timestamptz("next_attempt_at"),
  },
  (table) => [
    check(
      "interview_invitation_mails_one_invitation_check",
      sql`(${table.interviewId} is null) <> (${table.pendingId} is null)`,
    ),
    uniqueIndex("interview_invitation_mails_interview").on(table.interviewId),
    uniqueIndex("interview_invitation_mails_pending").on(table.pendingId),
  ],
);

/**
 * The interview's project briefing (ADR-0017, update 2026-11-16): one row per saved version, the
 * newest is the current one (none: no briefing). `department_notes` maps department ids (not org
 * keys) to their note. Admin-written guidance for the interviewer, never architecture facts; the
 * newest `INTERVIEW_BRIEFING_VERSIONS_KEPT` are kept. `actor_id` has no foreign key: a version
 * outlives its admin, as an audit event does.
 */
export const interviewBriefingVersions = pgTable(
  "interview_briefing_versions",
  {
    version: bigint("version", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamptz("at").notNull().defaultNow(),
    actorId: uuid("actor_id"),
    action: text("action", { enum: INTERVIEW_BRIEFING_ACTIONS }).notNull(),
    restoredFrom: bigint("restored_from", { mode: "number" }),
    briefing: text("briefing").notNull(),
    departmentNotes: jsonb("department_notes").$type<Record<string, string>>().notNull(),
  },
  (table) => [
    check(
      "interview_briefing_versions_action_check",
      sql`${table.action} in (${sqlList(INTERVIEW_BRIEFING_ACTIONS)})`,
    ),
    check(
      "interview_briefing_versions_size_check",
      sql`octet_length(${table.briefing}) <= ${sql.raw(String(INTERVIEW_BRIEFING_MAX_BYTES))}`,
    ),
  ],
);

/** Durable ownership and pending content. Pruning clears content, not accounting or identity. */
export const interviewSessions = pgTable(
  "interview_sessions",
  {
    interviewId: uuid("interview_id")
      .primaryKey()
      .references(() => interviews.id, { onDelete: "cascade" }),
    firstStartedAt: timestamptz("first_started_at").notNull(),
    lastParticipantActivityAt: timestamptz("last_participant_activity_at").notNull(),
    deadlineKind: text("deadline_kind", { enum: ["idle", "absolute"] }).notNull(),
    terminalAt: timestamptz("terminal_at"),
    contentPrunedAt: timestamptz("content_pruned_at"),
    noticeVersion: text("notice_version").notNull(),
    noticeAcceptedAt: timestamptz("notice_accepted_at").notNull(),
    originalBaseCommit: text("original_base_commit"),
    acceptedBaseCommit: text("accepted_base_commit"),
    candidateMainCommit: text("candidate_main_commit"),
    revision: bigint("revision", { mode: "number" }).notNull().default(0),
    generation: bigint("generation", { mode: "number" }).notNull().default(0),
    leaseHash: text("lease_hash"),
    leaseExpiresAt: timestamptz("lease_expires_at"),
    activeTurnId: uuid("active_turn_id"),
    replanState: text("replan_state", { enum: SESSION_REPLAN_STATES }).notNull().default("ready"),
    replanClaimId: uuid("replan_claim_id"),
    needsReconfirmation: boolean("needs_reconfirmation").notNull().default(false),
    replanIssues: jsonb("replan_issues")
      .$type<readonly InterviewSessionOpenPoint[]>()
      .notNull()
      .default([]),
    content: jsonb("content").$type<InterviewSessionContent>().notNull(),
    /** Server-owned prepared/confirmed version; no provider/transcript history is copied here. */
    confirmation: jsonb("confirmation").$type<InterviewConfirmationSnapshot>(),
    /**
     * Durable successful association is completed by the submission coordinator; branch deletion
     * is not closure.
     */
    proposalNumber: bigint("proposal_number", { mode: "number" }),
    /** Separately revocable post-submit conversation access; keeps the submission receipt/status. */
    proposalAccessRevokedAt: timestamptz("proposal_access_revoked_at"),
  },
  (table) => [
    check("interview_sessions_deadline_kind", sql`${table.deadlineKind} in ('idle', 'absolute')`),
    check("interview_sessions_generation", sql`${table.generation} between 0 and 9007199254740991`),
    check("interview_sessions_revision", sql`${table.revision} between 0 and 9007199254740991`),
    check(
      "interview_sessions_replan_state",
      sql`${table.replanState} in (${sqlList(SESSION_REPLAN_STATES)})`,
    ),
    check(
      "interview_sessions_lease_pair",
      sql`(${table.leaseHash} is null) = (${table.leaseExpiresAt} is null)`,
    ),
    check(
      "interview_sessions_lease_hash",
      sql`${table.leaseHash} is null or ${table.leaseHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

/** Enduring submission identity. Completed attempts retain uniqueness after proposal closure.
 * Sensitive intent may be pruned with the session; immutable hashes/receipt are retained. */
export const interviewSubmissionAttempts = pgTable(
  "interview_submission_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    interviewId: uuid("interview_id")
      .notNull()
      .references(() => interviewSessions.interviewId, { onDelete: "cascade" }),
    confirmationId: uuid("confirmation_id").notNull(),
    revision: bigint("revision", { mode: "number" }).notNull(),
    generation: bigint("generation", { mode: "number" }).notNull(),
    confirmationHash: text("confirmation_hash").notNull(),
    baseCommit: text("base_commit").notNull(),
    planHash: text("plan_hash").notNull(),
    resultHash: text("result_hash").notNull(),
    contentHash: text("content_hash").notNull(),
    intent: jsonb("intent").$type<InterviewSubmissionIntent>(),
    state: text("state", { enum: INTERVIEW_SUBMISSION_STATES }).notNull().default("pending"),
    /** Reserved before the proposal row/branch exists; deliberately not a FK to a partial row. */
    proposalNumber: bigint("proposal_number", { mode: "number" }),
    proposalCommit: text("proposal_commit"),
    createdAt: timestamptz("created_at").notNull(),
    updatedAt: timestamptz("updated_at").notNull(),
    completedAt: timestamptz("completed_at"),
    /** Separate from participant generation: short cross-process recovery execution claim. */
    executionVersion: bigint("execution_version", { mode: "number" }).notNull().default(0),
    executionTokenHash: text("execution_token_hash"),
    executionExpiresAt: timestamptz("execution_expires_at"),
  },
  (table) => [
    unique("interview_submission_confirmation").on(table.interviewId, table.confirmationId),
    unique("interview_submission_proposal_number").on(table.proposalNumber),
    uniqueIndex("interview_submission_one_live_or_completed")
      .on(table.interviewId)
      .where(sql`${table.state} in ('pending','completed','quarantined')`),
    check(
      "interview_submission_state",
      sql`${table.state} in (${sqlList(INTERVIEW_SUBMISSION_STATES)})`,
    ),
    check("interview_submission_revision", sql`${table.revision} between 0 and 9007199254740991`),
    check(
      "interview_submission_generation",
      sql`${table.generation} between 0 and 9007199254740991`,
    ),
    check(
      "interview_submission_hashes",
      sql`${table.confirmationHash} ~ '^[0-9a-f]{64}$' and ${table.planHash} ~ '^[0-9a-f]{64}$' and ${table.resultHash} ~ '^[0-9a-f]{64}$' and ${table.contentHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "interview_submission_execution",
      sql`(${table.executionTokenHash} is null) = (${table.executionExpiresAt} is null) and (${table.executionTokenHash} is null or ${table.executionTokenHash} ~ '^[0-9a-f]{64}$') and ${table.executionVersion} between 0 and 9007199254740991`,
    ),
    check(
      "interview_submission_pending_intent",
      sql`${table.state} <> 'pending' or ${table.intent} is not null`,
    ),
    check(
      "interview_submission_completed_receipt",
      sql`${table.state} <> 'completed' or (${table.proposalNumber} is not null and ${table.proposalCommit} is not null and ${table.completedAt} is not null)`,
    ),
  ],
);

/** Hash-bound architecture evidence for the actual proposal; no transcript or provider messages. */
export const interviewProposalEvidence = pgTable("interview_proposal_evidence", {
  attemptId: uuid("attempt_id")
    .primaryKey()
    .references(() => interviewSubmissionAttempts.id),
  proposalNumber: bigint("proposal_number", { mode: "number" })
    .notNull()
    .unique()
    .references(() => proposals.number),
  commit: text("commit").notNull(),
  evidence: jsonb("evidence").$type<InterviewProposalEvidenceRecord>().notNull(),
  createdAt: timestamptz("created_at").notNull(),
});

/** Enduring turn request identity prevents retry from silently launching a second model turn. */
export const interviewTurns = pgTable(
  "interview_turns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    interviewId: uuid("interview_id")
      .notNull()
      .references(() => interviewSessions.interviewId, { onDelete: "cascade" }),
    requestId: uuid("request_id").notNull(),
    inputHash: text("input_hash").notNull(),
    generation: bigint("generation", { mode: "number" }).notNull(),
    revision: bigint("revision", { mode: "number" }).notNull(),
    status: text("status", { enum: SESSION_TURN_STATES }).notNull().default("claimed"),
    /** The original stop of a failed turn that a repeated request id answers with. */
    stopReason: text("stop_reason", { enum: SESSION_TURN_STOP_REASONS }),
    createdAt: timestamptz("created_at").notNull(),
    finishedAt: timestamptz("finished_at"),
  },
  (table) => [
    unique("interview_turns_request_key").on(table.interviewId, table.requestId),
    check("interview_turns_state", sql`${table.status} in (${sqlList(SESSION_TURN_STATES)})`),
    check(
      "interview_turns_stop_reason",
      sql`${table.stopReason} is null or (${table.status} = 'failed' and ${table.stopReason} in (${sqlList(SESSION_TURN_STOP_REASONS)}))`,
    ),
    check("interview_turns_hash", sql`${table.inputHash} ~ '^[0-9a-f]{64}$'`),
    check("interview_turns_generation", sql`${table.generation} between 0 and 9007199254740991`),
    check("interview_turns_revision", sql`${table.revision} between 0 and 9007199254740991`),
  ],
);

/**
 * The notification outbox (ADR-0036): one row per notification of one person about one proposal.
 * `mail/mail-service.ts` writes a row for each recipient of a `proposal_events` row, sends the
 * rows of one person and proposal as one mail once the oldest is 10 minutes old and the last mail
 * to them about it is too, retries a failed delivery with backoff and drops a row 24 hours after
 * it was due. A sent row stays (`sent_at`) for a day as the mark of that last mail, then goes.
 * App data (invariant 1): no address, no text; gone with the user or the proposal.
 */
export const mailOutbox = pgTable(
  "mail_outbox",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    /** The recipient. */
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    proposal: bigint("proposal", { mode: "number" })
      .notNull()
      .references(() => proposals.number, { onDelete: "cascade" }),
    kind: text("kind", { enum: MAIL_KINDS }).notNull(),
    /**
     * As what the person is told about a proposal that waits (`review-requested`, `review-conflict`): `proposal_mail_duties.duty` at that
     * moment. `null` for every other kind, and for a row from before #573, which went to the Experts.
     */
    duty: text("duty"),
    /** Who did it; `null` once that user is gone. Never the recipient. */
    actor: uuid("actor").references(() => users.id, { onDelete: "set null" }),
    /** The comment a `commented`, `changes-requested` or `author-replied` row is about. */
    comment: bigint("comment", { mode: "number" }).references(() => proposalComments.id, {
      onDelete: "cascade",
    }),
    createdAt: timestamptz("created_at").notNull().defaultNow(),
    /** Failed deliveries so far. */
    attempts: integer("attempts").notNull().default(0),
    /** Not before this: a running delivery's claim, or the backoff after a failure. */
    nextAttemptAt: timestamptz("next_attempt_at"),
    /** When its mail was handed to the SMTP server; `null` while it waits. */
    sentAt: timestamptz("sent_at"),
  },
  (table) => [
    index("mail_outbox_recipient_idx").on(table.userId, table.proposal, table.id),
    index("mail_outbox_pending_idx").on(table.createdAt).where(sql`${table.sentAt} is null`),
    check("mail_outbox_kind_check", sql`${table.kind} in (${sqlList(MAIL_KINDS)})`),
  ],
);

/**
 * How far the notifications read the proposals' timeline (ADR-0036): every `proposal_events` id
 * up to it is read or past the drop limit. One row, written with the outbox rows in one
 * transaction. Absent until mail first runs: it then starts at the newest event, so nothing from
 * before is mailed. Above it, `mail_scanned_events` holds the events already read.
 */
export const mailCursor = pgTable(
  "mail_cursor",
  {
    id: boolean("id").primaryKey().default(true),
    lastEventId: bigint("last_event_id", { mode: "number" }).notNull(),
    /** When `mail/duties.ts` last looked who decides on the open proposals: after a long pause it only takes note. */
    dutiesAt: timestamptz("duties_at"),
  },
  (table) => [check("mail_cursor_one_row", sql`${table.id}`)],
);

/**
 * Who was told that an open proposal waits for them (#573, ADR-0036 update 2026-12-27, `mail/duties.ts`): one row per open
 * proposal while mail is on, deleted once it is closed. A duty is `experts`, `conflict` (the Experts, because a proposal of a
 * department conflicts with its target) or a department (`org:lager`).
 */
export const proposalMailDuties = pgTable("proposal_mail_duties", {
  number: bigint("number", { mode: "number" })
    .primaryKey()
    .references(() => proposals.number, { onDelete: "cascade" }),
  /** Whose turn it was when last looked; `null`: nobody has been looked up yet. */
  duty: text("duty"),
  /** What the server had decided about the proposal then, whether or not the department has a KeyUser. */
  answer: text("answer"),
  /** Every duty that got its mail: none gets a second one. */
  told: text("told").array().notNull().default(sql`'{}'::text[]`),
  /** The next look only takes note: the proposal was open before anybody could be told. */
  silent: boolean("silent").notNull().default(false),
  /** When the proposal was created: the window of its first mail starts here. */
  at: timestamptz("at").notNull(),
});

/**
 * The weekly summary of what waits (#573, ADR-0036 update 2026-12-27, `mail/summaries.ts`): one row per person who may
 * get it. No text, no address: `seen` holds short hashes of the entries that waited the week before.
 */
export const workSummaryMails = pgTable("work_summary_mails", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  /** The Monday that was handled last. */
  week: timestamptz("week").notNull(),
  /** What waited then; `null`: not looked up yet, so the next Monday only takes note. */
  seen: text("seen").array(),
  /** Since when a mail waits to be sent; `null`: none does. */
  queuedAt: timestamptz("queued_at"),
  attempts: integer("attempts").notNull().default(0),
  /** Not before this: a running delivery's claim, or the backoff after a failure. */
  nextAttemptAt: timestamptz("next_attempt_at"),
});

/**
 * The events above `mail_cursor` whose recipients are in the outbox (ADR-0036), written with
 * those outbox rows in one transaction, so no event is queued twice. Per event, not one
 * position: an event can commit after one with a higher id was read (its transaction took its
 * id earlier), and it is still read then. Rows at or below the cursor are deleted.
 */
export const mailScannedEvents = pgTable("mail_scanned_events", {
  eventId: bigint("event_id", { mode: "number" })
    .primaryKey()
    .references(() => proposalEvents.id, { onDelete: "cascade" }),
  /**
   * When the scan read it (the mail clock): a gap in the ids before it is passed a drop limit
   * later.
   */
  readAt: timestamptz("read_at").notNull(),
});

/**
 * What the knowledge container is asked to do (ADR-0053 §3). Only the server touches these rows; the container
 * learns of a job by asking. Working data without any content: the pages a job reads are in the prepared state
 * that `subject` names, and a file that passes through is kept nowhere.
 */
export const knowledgeJobs = pgTable(
  "knowledge_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind", { enum: KNOWLEDGE_JOB_KINDS }).notNull(),
    lane: text("lane", { enum: KNOWLEDGE_LANES }).notNull(),
    status: text("status", { enum: KNOWLEDGE_JOB_STATUSES }).notNull().default("waiting"),
    /** Its input is a file that passes through, so it is never given out a second time. */
    passesInput: boolean("passes_input").notNull().default(false),
    /** What the job fills, a prepared state; `null`: nothing that stays. */
    subject: uuid("subject"),
    parameters: jsonb("parameters").$type<unknown>().notNull(),
    /** What its kind remembers between two batches. */
    kept: jsonb("kept").$type<unknown>(),
    /** Who started it; `null`: a schedule, or a user that is gone. */
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamptz("created_at").notNull(),
    startedAt: timestamptz("started_at"),
    endedAt: timestamptz("ended_at"),
    /** Names the one run that may send something for the job. */
    lease: uuid("lease"),
    leaseUntil: timestamptz("lease_until"),
    /** The last batch or picture, or when it was given out. */
    progressAt: timestamptz("progress_at"),
    lastBatch: integer("last_batch").notNull().default(0),
    /** Pictures taken since it was given out. */
    pictures: integer("pictures").notNull().default(0),
    /** Failures since the last new batch. */
    failures: integer("failures").notNull().default(0),
    reason: text("reason", { enum: KNOWLEDGE_JOB_REASONS }),
  },
  (table) => [
    index("knowledge_jobs_status_idx").on(table.status, table.lane, table.createdAt),
    index("knowledge_jobs_subject_idx").on(table.subject),
    uniqueIndex("knowledge_jobs_running_idx")
      .on(table.lane)
      .where(sql`${table.status} = 'running'`),
    uniqueIndex("knowledge_jobs_self_test_idx")
      .on(table.kind)
      .where(sql`${table.kind} = 'self-test' and ${table.status} in ('waiting', 'running')`),
    // One site is read at a time in the whole install (#662).
    uniqueIndex("knowledge_jobs_site_idx")
      .on(table.kind)
      .where(sql`${table.kind} = 'site' and ${table.status} in ('waiting', 'running')`),
    check("knowledge_jobs_kind_check", sql`${table.kind} in (${sqlList(KNOWLEDGE_JOB_KINDS)})`),
    check("knowledge_jobs_lane_check", sql`${table.lane} in (${sqlList(KNOWLEDGE_LANES)})`),
    check(
      "knowledge_jobs_status_check",
      sql`${table.status} in (${sqlList(KNOWLEDGE_JOB_STATUSES)})`,
    ),
    check(
      "knowledge_jobs_reason_check",
      sql`${table.reason} is null or ${table.reason} in (${sqlList(KNOWLEDGE_JOB_REASONS)})`,
    ),
    check(
      "knowledge_jobs_lease_check",
      sql`(${table.status} = 'running') = (${table.lease} is not null and ${table.leaseUntil} is not null)`,
    ),
  ],
);

/** The last contact of the knowledge container, one row: "not reachable since" outlives a restart of the server. */
export const knowledgeContainer = pgTable(
  "knowledge_container",
  {
    id: integer("id").primaryKey(),
    version: text("version").notNull(),
    lastContactAt: timestamptz("last_contact_at").notNull(),
  },
  (table) => [check("knowledge_container_one_row_check", sql`${table.id} = 1`)],
);
