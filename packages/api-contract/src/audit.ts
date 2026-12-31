import { z } from "zod";
import { AI_CONNECTION_OUTCOMES, AI_SWITCHES } from "./ai-settings";
import { Area } from "./areas";
import { Origin } from "./changes";
import { ColourProfileAction, ColourProfileId } from "./colour-profiles";
import { InterviewBriefingAction, InterviewBriefingVersionNumber } from "./interview-briefing";
import { KnowledgeAction } from "./knowledge";
import { LocalAccountAction } from "./local-accounts";
import { MailKind } from "./mail";
import { PictureAction, PictureHash } from "./pictures";
import { ElementKeySchema, IsoDateTime, queryList } from "./primitives";
import { ProcessCommentId, ProcessKeySchema, ProcessStepId } from "./process-comments";
import {
  CommentId,
  ProposalEditableField,
  ProposalNumber,
  ProposalRedactableField,
  ProposalStatus,
} from "./proposals";
import { ReaderReportId, ReaderReportState } from "./reader-reports";
import { UserRole } from "./roles";
import { TokenScope } from "./scopes";

// The audit log (ADR-0021 "One audit port", ADR-0024): who changed which ref or access setting,
// when and through which origin. Admins only, from a login session only; no IP addresses.

/**
 * What an audit event records: a ref update (a commit, a branch created or deleted, a merge), an
 * API token created or revoked, a role mapping created or deleted, a closed proposal's texts
 * redacted, a direct role assignment created or deleted, the login sessions of one
 * person ended by an admin, a comment on a closed proposal deleted by an admin, an
 * admin's "Jetzt spiegeln" (`mirror-sync`: actor and time only, ADR-0031), an open
 * proposal's title or description changed by its author or a reviewer (`proposal-edit`),
 * an admin's "Verbindung prüfen" of the AI provider (`ai-connection-check`: actor, time and
 * outcome; never the key or a provider text), notification mails queued for one person
 * (`mail-queue`: kind, proposal and recipient user id; never address or text), test mails
 * (`mail-test`: actor and time), local-account changes (`local-account`: action and user,
 * never password), sign-ins (`login`: actor and method; `login-failed`: a count per minute,
 * no actor, attempted name or address), colour profiles (`colour-profile`, ADR-0039: action,
 * profile id and name, never its colours) and changes of the interview's project briefing
 * (`interview-briefing-change`: action and version, never a text) and invitations that wait for
 * a person's first sign-in (`interview-pending`: action, pending id, department, and on a bind the
 * person and interview; never the address) and invitation mails queued (`interview-mail`: the
 * invitation's id, department and person when known; never the address or the text), deleted
 * process comments (`process-comment-delete`, ADR-0044: the comment's id, its process and the
 * reply's id; never the text), value stream reports made by the AI (`value-stream-report`,
 * ADR-0045: the report's id, value stream and commit; never its text; actor `null` for a scheduled
 * one), an admin's change of a value stream's weekly report schedule
 * (`value-stream-report-schedule`, #398: value stream and weekday, `null` when turned off) and
 * changes of a process's review status (`process-review-status`, #402, ADR-0046: the process
 * key, the old and new status, the actor's role, the ref and the commit; never the process's
 * name) and pictures an admin removed or allowed again (`picture`, ADR-0049: the action and the
 * hash), documents somebody confirmed with „Gilt weiterhin“ (`document-confirmation`, #571: the document's key, the
 * ref, its head and how the text reads since; never the text or its name), reports of readers deleted for good
 * (`reader-report-delete`, ADR-0052: id, place and state, never the text; that somebody reports is never recorded)
 * and changes of the help shown to them (`reader-report-help`) and drafts of documents the AI was asked for (`document-draft`, #577:
 * the document or the place by key, the ref and its head; never a file's name, the note or a text) and changes of knowledge
 * sources (`knowledge-source`, ADR-0053: the action, the source's id and name and its system; never a page) and draft proposals
 * the AI was asked for from an idea of a value stream review (`value-stream-idea-draft`, #690: the value stream and the commit
 * whose facts were sent; never the idea or the draft). One event per action except collapsed failed sign-ins.
 */
export const AUDIT_EVENT_TYPES = [
  "ref-update",
  "token-create",
  "token-revoke",
  "role-mapping-create",
  "role-mapping-delete",
  "proposal-redact",
  "role-assignment-create",
  "role-assignment-delete",
  "sessions-end",
  "comment-delete",
  "ai-settings-change",
  "interview-invite",
  "interview-cancel",
  "interview-proposal-revoke",
  "mirror-sync",
  "proposal-edit",
  "ai-connection-check",
  "mail-queue",
  "mail-test",
  "local-account",
  "login",
  "login-failed",
  "colour-profile",
  "interview-briefing-change",
  "interview-pending",
  "interview-mail",
  "process-comment-delete",
  "value-stream-report",
  "value-stream-report-schedule",
  "process-review-status",
  "picture",
  "document-confirmation",
  "reader-report-delete",
  "reader-report-help",
  "document-draft",
  "knowledge-source",
  "area-switch",
  "value-stream-idea-draft",
] as const;

export const AuditEventType = z.enum(AUDIT_EVENT_TYPES);

export type AuditEventType = z.infer<typeof AuditEventType>;

/**
 * The `kind` filter, the audit page's "Art": `model` = ref updates outside `proposal/*` (`main`,
 * scenarios); `proposals` = ref updates of `proposal/*` branches, merges of a proposal,
 * `proposal-redact`, `comment-delete` and `proposal-edit` events; `role-mappings`,
 * `role-assignments` and `api-tokens` = their create/delete/revoke events;
 * `sessions` = `sessions-end`, `login` and `login-failed`; `mirror` = `mirror-sync`;
 * `mail` = `mail-queue` and `mail-test` (ADR-0036); `local-accounts` = `local-account` (ADR-0038);
 * `colour-profiles` = `colour-profile` (ADR-0039); `process-comments` = `process-comment-delete`
 * (ADR-0044); `review-status` = `process-review-status` (#402); `pictures` = `picture` (ADR-0049);
 * `documents` = `document-confirmation` (#571); `reader-reports` = `reader-report-delete` and
 * `reader-report-help` (ADR-0052); `knowledge` = `knowledge-source` (ADR-0053); `areas` = `area-switch`
 * (ADR-0055).
 */
export const AUDIT_KINDS = [
  "model",
  "proposals",
  "role-mappings",
  "api-tokens",
  "role-assignments",
  "sessions",
  "ai-settings",
  "interviews",
  "mirror",
  "mail",
  "local-accounts",
  "colour-profiles",
  "process-comments",
  "review-status",
  "pictures",
  "documents",
  "reader-reports",
  "knowledge",
  "areas",
] as const;

export const AuditKind = z.enum(AUDIT_KINDS);

export type AuditKind = z.infer<typeof AuditKind>;

/**
 * How the request reached the server (ADR-0021), derived from the endpoint, never sent by a
 * client. `null` on an event of the server itself (startup).
 */
export const AUDIT_TRANSPORTS = ["rest", "mcp", "git", "interview"] as const;

export const AuditTransport = z.enum(AUDIT_TRANSPORTS);

export type AuditTransport = z.infer<typeof AuditTransport>;

/** Paths stored per ref update at most; `pathCount` has the full number. */
export const AUDIT_MAX_PATHS = 200;

/** Default page size of `listAuditEvents`. */
export const AUDIT_PAGE_DEFAULT = 50;

/** Largest page of `listAuditEvents`. */
export const AUDIT_PAGE_MAX = 200;

/** Default `C4V_AUDIT_RETENTION_DAYS`: events older than this are deleted (0 = never). */
export const AUDIT_RETENTION_DEFAULT_DAYS = 365;

/** An event's id: decimal text, increasing in the order the events were recorded. */
export const AuditEventId = z.string().regex(/^[1-9][0-9]{0,17}$/, "Expected an audit event id");

export type AuditEventId = z.infer<typeof AuditEventId>;

/** A whole number from the query string (text) or a client (number). */
const queryInt = (min: number, max: number) =>
  z
    .union([
      z.number(),
      z
        .string()
        .regex(/^[0-9]{1,6}$/, "Expected an integer")
        .transform(Number),
    ])
    .pipe(z.number().int().min(min).max(max));

/**
 * Query of `listAuditEvents`; every filter is optional and they combine with AND, the values of
 * one list filter with OR. `actor` is a user id; `ref` a short ref name, matched exactly; `since`
 * (inclusive) and `until` (exclusive) bound the time. `cursor` is the `nextCursor` of the page
 * before; `limit` 1 to `AUDIT_PAGE_MAX`, `AUDIT_PAGE_DEFAULT` when left out.
 */
export const AuditQuery = z.strictObject({
  kind: queryList(AuditKind).optional(),
  type: queryList(AuditEventType).optional(),
  origin: queryList(Origin).optional(),
  transport: queryList(AuditTransport).optional(),
  ref: z.string().min(1).max(256).optional(),
  actor: z.uuid().optional(),
  since: IsoDateTime.optional(),
  until: IsoDateTime.optional(),
  cursor: AuditEventId.optional(),
  limit: queryInt(1, AUDIT_PAGE_MAX).optional(),
});

export type AuditQuery = z.infer<typeof AuditQuery>;

/**
 * A person in the audit log, with the display name of their last sign-in (`null` if the IdP sent
 * none). `deleted`: the user no longer exists ("Gelöschter Benutzer"); the id stays.
 * `visitor: true`: the shared visitor of a public demo (ADR-0037), whom the app names in the
 * admin's language; left out for everyone else.
 */
export const AuditUser = z.object({
  id: z.uuid(),
  displayName: z.string().nullable(),
  deleted: z.boolean(),
  visitor: z.literal(true).optional(),
});

export type AuditUser = z.infer<typeof AuditUser>;

/** The API token the actor used, with its name when it was recorded (`null` if unknown). */
export const AuditToken = z.object({ id: z.uuid(), name: z.string().nullable() });

export type AuditToken = z.infer<typeof AuditToken>;

/**
 * The proposal a ref update concerns (the proposal of a `proposal/*` ref, or the one a merge
 * brought into its target), a `proposal-redact` event redacted, a `comment-delete` event
 * deleted a comment of or a `proposal-edit` event changed the texts of. `title` is the current one;
 * `null` if the proposal is not stored or its title was redacted.
 */
export const AuditProposal = z.object({
  number: ProposalNumber,
  title: z.string().nullable(),
});

export type AuditProposal = z.infer<typeof AuditProposal>;

/** The token a `token-create` or `token-revoke` event is about. */
export const AuditApiToken = z.object({
  id: z.uuid(),
  /** The owner's label when the event was recorded. */
  name: z.string().nullable(),
  owner: AuditUser,
  /** Set on `token-create`. */
  scopes: z.array(TokenScope).nullable(),
  /** Set on `token-create`. */
  expiresAt: IsoDateTime.nullable(),
});

export type AuditApiToken = z.infer<typeof AuditApiToken>;

/** The role mapping a `role-mapping-create` or `role-mapping-delete` event is about. */
export const AuditRoleMapping = z.object({
  id: z.uuid(),
  group: z.string(),
  role: UserRole,
  department: z.string().nullable(),
});

export type AuditRoleMapping = z.infer<typeof AuditRoleMapping>;

/**
 * The direct role assignment a `role-assignment-create` or `role-assignment-delete` event is about:
 * whose it is (`user`), the role and its department, as it was.
 */
export const AuditRoleAssignment = z.object({
  id: z.uuid(),
  user: AuditUser,
  role: UserRole,
  department: z.string().nullable(),
});

export type AuditRoleAssignment = z.infer<typeof AuditRoleAssignment>;

/**
 * The login sessions a `sessions-end` event ended: whose (`user`) and how many were open
 * (0: none was).
 */
export const AuditSessions = z.object({
  user: AuditUser,
  count: z.int().min(0),
});

export type AuditSessions = z.infer<typeof AuditSessions>;

/**
 * What a `proposal-redact` event redacted: the fields whose text was replaced, in
 * `PROPOSAL_REDACTABLE_FIELDS` order, never the text itself.
 */
export const AuditRedaction = z.object({
  fields: z.array(ProposalRedactableField).min(1),
});

export type AuditRedaction = z.infer<typeof AuditRedaction>;

/**
 * What a `proposal-edit` event changed: the texts that differ from before, in
 * `PROPOSAL_EDITABLE_FIELDS` order, never the text itself, neither the old nor the new one (a
 * later redaction would not reach it).
 */
export const AuditProposalEdit = z.object({
  fields: z.array(ProposalEditableField).min(1),
});

export type AuditProposalEdit = z.infer<typeof AuditProposalEdit>;

/**
 * The comment a `comment-delete` event deleted: its id and the proposal's status at the
 * delete (merged, declined or withdrawn), never the comment's text.
 */
export const AuditComment = z.object({
  id: CommentId,
  status: ProposalStatus,
});

export type AuditComment = z.infer<typeof AuditComment>;

/**
 * What a `process-comment-delete` event deleted (ADR-0044): the comment's id, its process, and
 * the reply's id when a reply was deleted. Never the text.
 */
export const AuditProcessComment = z.object({
  id: ProcessCommentId,
  process: ProcessKeySchema,
  reply: ProcessCommentId.nullable(),
});

export type AuditProcessComment = z.infer<typeof AuditProcessComment>;

/**
 * What an `ai-connection-check` event found: the check's outcome, never `throttled` (such
 * a press checks nothing and is not recorded), the key, the model or a provider text.
 */
export const AuditAiCheck = z.object({
  outcome: z.enum(AI_CONNECTION_OUTCOMES).exclude(["throttled"]),
});

export type AuditAiCheck = z.infer<typeof AuditAiCheck>;

/**
 * A `value-stream-report` event (ADR-0045): the AI made the review report `id` of `valueStream`
 * on `commit`. Never the report's text; a stored report returned again records nothing.
 */
export const AuditValueStreamReport = z.object({
  id: z.uuid(),
  valueStream: z.string(),
  commit: z.string(),
});

export type AuditValueStreamReport = z.infer<typeof AuditValueStreamReport>;

/**
 * What a `value-stream-idea-draft` event was about (#690): the value stream whose review held the idea, and the commit of
 * `main` whose facts were sent. Never the idea or the draft; a stored draft returned again records nothing.
 */
export const AuditValueStreamIdeaDraft = z.object({ valueStream: z.string(), commit: z.string() });

export type AuditValueStreamIdeaDraft = z.infer<typeof AuditValueStreamIdeaDraft>;

/**
 * A `value-stream-report-schedule` event (#398): an admin set `valueStream`'s weekly report to
 * `weekday` (1 Monday … 7 Sunday), or turned it off (`null`). Nothing else.
 */
export const AuditValueStreamReportSchedule = z.object({
  valueStream: z.string(),
  weekday: z.int().min(1).max(7).nullable(),
});

export type AuditValueStreamReportSchedule = z.infer<typeof AuditValueStreamReportSchedule>;

/**
 * What an `interview-briefing-change` event did (ADR-0017, update 2026-11-16): saved, restored
 * (`restoredFrom`) or reset the project briefing, and the version it made. Never a text.
 */
export const AuditBriefing = z.object({
  action: InterviewBriefingAction,
  version: InterviewBriefingVersionNumber,
  restoredFrom: InterviewBriefingVersionNumber.nullable(),
});

export type AuditBriefing = z.infer<typeof AuditBriefing>;

/**
 * What happened to an invitation that waits for a person's first sign-in (ADR-0017, update
 * 2026-12-10): an Expert created or revoked it, or the person's first single sign-on bound it.
 */
export const AUDIT_PENDING_INVITATION_ACTIONS = ["create", "revoke", "bind"] as const;

export const AuditPendingInvitationAction = z.enum(AUDIT_PENDING_INVITATION_ACTIONS);

export type AuditPendingInvitationAction = z.infer<typeof AuditPendingInvitationAction>;

/**
 * An `interview-pending` event: the action, the pending invitation's id and its department; on a
 * bind also the person it became an invitation for and that interview's id. Never the address.
 */
export const AuditPendingInvitation = z.object({
  id: z.uuid(),
  action: AuditPendingInvitationAction,
  department: z.string(),
  user: AuditUser.nullable(),
  interviewId: z.uuid().nullable(),
});

export type AuditPendingInvitation = z.infer<typeof AuditPendingInvitation>;

/**
 * An `interview-mail` event (ADR-0036, update 2026-12-11): an invitation mail was queued for the
 * invitation `interviewId` of a known account (`user`) or the pending invitation `pendingId` of an
 * address (`user` `null`). Never the address or the text.
 */
export const AuditInvitationMail = z.object({
  interviewId: z.uuid().nullable(),
  pendingId: z.uuid().nullable(),
  department: z.string(),
  user: AuditUser.nullable(),
});

export type AuditInvitationMail = z.infer<typeof AuditInvitationMail>;

/** What a `knowledge-source` event did to which source (ADR-0053), by the name it had then. Never a page. */
export const AuditKnowledgeSource = z.object({
  action: KnowledgeAction,
  source: z.uuid(),
  element: z.string(),
  name: z.string(),
});

export type AuditKnowledgeSource = z.infer<typeof AuditKnowledgeSource>;

/** How a sign-in happened: a local password, or the company login (OIDC). */
export const AUDIT_LOGIN_METHODS = ["local", "oidc"] as const;

/**
 * The sign-in of a `login` or `login-failed` event: the method, and how many attempts
 * the event stands for (1 on `login`; on `login-failed` the failed local admin attempts of one
 * minute). Never a user name tried, a password or an address.
 */
export const AuditLogin = z.object({
  method: z.enum(AUDIT_LOGIN_METHODS),
  count: z.int().min(1),
});

export type AuditLogin = z.infer<typeof AuditLogin>;

/**
 * The notification a `mail-queue` event queued (ADR-0036): what it is about and for whom
 * (`user`), never the address or the mail's text.
 */
export const AuditMail = z.object({
  kind: MailKind,
  user: AuditUser,
});

export type AuditMail = z.infer<typeof AuditMail>;

/**
 * What a `local-account` event did to which account (ADR-0038): the account's person (`user`,
 * `deleted` after a delete), its user name as it was, and the action. Never a password.
 */
export const AuditLocalAccount = z.object({
  user: AuditUser,
  username: z.string(),
  action: LocalAccountAction,
});

export type AuditLocalAccount = z.infer<typeof AuditLocalAccount>;

/**
 * What a `colour-profile` event did to which profile (ADR-0039): the action, the profile's id
 * (`standard` for the built-in one made the default) and its name as it was then. Never its
 * colours.
 */
export const AuditColourProfile = z.object({
  action: ColourProfileAction,
  id: ColourProfileId,
  name: z.string(),
});

export type AuditColourProfile = z.infer<typeof AuditColourProfile>;

/** Which area an `area-switch` event switched on or off (ADR-0055). */
export const AuditAreaSwitch = z.object({ area: Area, on: z.boolean() });

export type AuditAreaSwitch = z.infer<typeof AuditAreaSwitch>;

/**
 * What a `process-review-status` event changed (#402, ADR-0046): the process (its key, never its
 * name), the status before and after (`null` „ohne Status“), the actor's role then, and the ref
 * and commit of the change (also the entry's `ref` and `new`).
 */
export const AuditReviewStatus = z.object({
  process: z.string().max(400),
  old: z.string().max(200).nullable(),
  new: z.string().max(200).nullable(),
  role: UserRole.nullable(),
});

export type AuditReviewStatus = z.infer<typeof AuditReviewStatus>;

/** What a `picture` event did (ADR-0049) to the picture of this hash. */
export const AuditPicture = z.object({ action: PictureAction, hash: PictureHash });

export type AuditPicture = z.infer<typeof AuditPicture>;

/** What a `document-confirmation` event confirmed (#571), and how the text reads since. */
export const AuditDocumentConfirmation = z.object({
  document: z.string(),
  state: z.enum(["approved", "taken-over"]),
});

export type AuditDocumentConfirmation = z.infer<typeof AuditDocumentConfirmation>;

/** What a `document-draft` event was about (#577): the document that is revised, or the place a new one is for. */
export const AuditDocumentDraft = z.object({
  element: ElementKeySchema,
  step: ProcessStepId.nullable(),
});

export type AuditDocumentDraft = z.infer<typeof AuditDocumentDraft>;

/**
 * The switches an `ai-settings-change` event turned on or off; left out when it turned none. `unseen`: the request did not say what its sender saw, so it came from a page of a version
 * before 0.6.7 or from a program, and may have turned on again what somebody else had just turned off (#1047).
 */
export const AuditAiSwitches = z.object({
  on: z.array(z.enum(AI_SWITCHES)),
  off: z.array(z.enum(AI_SWITCHES)),
  unseen: z.boolean(),
});

export type AuditAiSwitches = z.infer<typeof AuditAiSwitches>;

/** The report of a reader a `reader-report-delete` event deleted (ADR-0052): never its text. */
export const AuditReaderReport = z.object({
  id: ReaderReportId,
  element: ElementKeySchema,
  step: ProcessStepId.nullable(),
  state: ReaderReportState,
});

export type AuditReaderReport = z.infer<typeof AuditReaderReport>;

/**
 * One audit event. Every event has `actor` (`null`: the server itself, e.g. tokens revoked at
 * startup because their sign-in provider is gone), `token` (when an API token acted) and
 * `transport`. A `ref-update` has `origin`, `ref`, `old` → `new` (`old` `null`: the ref was
 * created; `new` `null`: deleted), up to `AUDIT_MAX_PATHS` changed `paths` (sorted) with their full
 * `pathCount`, and `proposal` when it concerns one. Token events have `apiToken`, role-mapping
 * events `roleMapping`, role-assignment events `roleAssignment`, a `proposal-redact` event
 * `proposal` and `redaction`, a `sessions-end` event `sessions`, a `comment-delete` event
 * `proposal` and `comment`, a `proposal-edit` event `proposal` and `edit`, an
 * `ai-connection-check` event `aiCheck`, an `ai-settings-change` event that turned a switch `aiSwitches`, `login` and `login-failed` events `login`,
 * `mail-queue` events `proposal` and `mail`, `local-account` events `account`,
 * `colour-profile` events `colourProfile`, `interview-briefing-change` events `briefing` and
 * `interview-pending` events `pendingInvitation`, `interview-mail` events `invitationMail` and
 * `process-comment-delete` events `processComment`, `value-stream-report` events
 * `valueStreamReport`, `value-stream-report-schedule` events `valueStreamReportSchedule` and
 * `process-review-status` events `ref`, `new` (the commit) and `reviewStatus`, `picture` events
 * `picture`, `document-confirmation` events `ref`, `new` (the head) and `documentConfirmation`,
 * `reader-report-delete` events `readerReport`, `area-switch` events `areaSwitch`,
 * `value-stream-idea-draft` events `valueStreamIdeaDraft`.
 * Fields of other event types are null or empty; optional fields are left out.
 */
export const AuditEntry = z.object({
  id: AuditEventId,
  at: IsoDateTime,
  type: AuditEventType,
  actor: AuditUser.nullable(),
  token: AuditToken.nullable(),
  transport: AuditTransport.nullable(),
  origin: Origin.nullable(),
  ref: z.string().nullable(),
  old: z.string().nullable(),
  new: z.string().nullable(),
  paths: z.array(z.string()).max(AUDIT_MAX_PATHS),
  pathCount: z.int().min(0),
  proposal: AuditProposal.nullable(),
  apiToken: AuditApiToken.nullable(),
  roleMapping: AuditRoleMapping.nullable(),
  roleAssignment: AuditRoleAssignment.nullable(),
  redaction: AuditRedaction.nullable(),
  sessions: AuditSessions.nullable(),
  comment: AuditComment.nullable(),
  /** Optional for backward-compatible older audit responses. No transcript or draft text. */
  interview: z
    .object({ id: z.uuid(), user: AuditUser, department: z.string() })
    .nullable()
    .optional(),
  /** Set on a `proposal-edit` event only; left out on every other event. */
  edit: AuditProposalEdit.nullable().optional(),
  /** Set on an `ai-connection-check` event only; left out on every other event. */
  aiCheck: AuditAiCheck.nullable().optional(),
  /** Set on an `ai-settings-change` event that turned a switch only; left out on every other event. */
  aiSwitches: AuditAiSwitches.nullable().optional(),
  /** Set on a `login` or `login-failed` event only; left out on every other event. */
  login: AuditLogin.nullable().optional(),
  /** Set on a `mail-queue` event only (ADR-0036); left out on every other event. */
  mail: AuditMail.nullable().optional(),
  /** Set on a `local-account` event only (ADR-0038); left out on every other event. */
  account: AuditLocalAccount.nullable().optional(),
  /** Set on a `colour-profile` event only (ADR-0039); left out on every other event. */
  colourProfile: AuditColourProfile.nullable().optional(),
  /** Set on a `value-stream-idea-draft` event only (#690); left out on every other event. */
  valueStreamIdeaDraft: AuditValueStreamIdeaDraft.nullable().optional(),
  /** Set on an `area-switch` event only (ADR-0055); left out on every other event. */
  areaSwitch: AuditAreaSwitch.nullable().optional(),
  /** Set on an `interview-briefing-change` event only; left out on every other event. */
  briefing: AuditBriefing.nullable().optional(),
  /** Set on an `interview-pending` event only; left out on every other event. */
  pendingInvitation: AuditPendingInvitation.nullable().optional(),
  /** Set on an `interview-mail` event only; left out on every other event. */
  invitationMail: AuditInvitationMail.nullable().optional(),
  /** Set on a `process-comment-delete` event only (ADR-0044); left out on every other event. */
  processComment: AuditProcessComment.nullable().optional(),
  /** Set on a `value-stream-report` event only (ADR-0045); left out on every other event. */
  valueStreamReport: AuditValueStreamReport.nullable().optional(),
  /** Set on a `value-stream-report-schedule` event only (#398); left out on every other event. */
  valueStreamReportSchedule: AuditValueStreamReportSchedule.nullable().optional(),
  /** Set on a `process-review-status` event only (#402); left out on every other event. */
  reviewStatus: AuditReviewStatus.nullable().optional(),
  /** Set on a `picture` event only (ADR-0049); left out on every other event. */
  picture: AuditPicture.nullable().optional(),
  /** Set on a `document-confirmation` event only (#571); left out on every other event. */
  documentConfirmation: AuditDocumentConfirmation.nullable().optional(),
  /** Set on a `reader-report-delete` event only (ADR-0052); left out on every other event. */
  readerReport: AuditReaderReport.nullable().optional(),
  /** Set on a `document-draft` event only (#577); left out on every other event. */
  documentDraft: AuditDocumentDraft.nullable().optional(),
  /** Set on `knowledge-source` events. */
  knowledgeSource: AuditKnowledgeSource.nullable().optional(),
});

export type AuditEntry = z.infer<typeof AuditEntry>;

/**
 * Answer of `listAuditEvents`: one page, newest first. `nextCursor` is `null` on the last page.
 * `retentionDays` is the configured `C4V_AUDIT_RETENTION_DAYS` (0: events are never deleted).
 */
export const AuditEventsResponse = z.object({
  events: z.array(AuditEntry),
  nextCursor: AuditEventId.nullable(),
  retentionDays: z.int().min(0),
});

export type AuditEventsResponse = z.infer<typeof AuditEventsResponse>;

/**
 * Answer of `listAuditUsers`: the people the audit page's PERSON filter offers. Every user
 * who signed in once, and every actor of a stored event who no longer exists (`deleted: true`,
 * `displayName` `null`, the id kept). Sorted by display name (case and accents ignored), the
 * users without one after them, the deleted ones last; ties by id.
 */
export const AuditUsersResponse = z.object({ users: z.array(AuditUser) });

export type AuditUsersResponse = z.infer<typeof AuditUsersResponse>;
