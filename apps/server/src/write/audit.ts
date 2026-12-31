import type {
  AiConnectionOutcome,
  Area,
  AuditAiSwitches,
  AuditPendingInvitationAction,
  ColourProfileAction,
  ColourProfileId,
  DocumentApprovalState,
  InterviewBriefingAction,
  KnowledgeAction,
  LocalAccountAction,
  MailKind,
  Origin,
  PictureAction,
  ProposalEditableField,
  ProposalRedactableField,
  ProposalStatus,
  ReaderReportState,
  TokenScope,
  UserRole,
} from "@c4visual/api-contract";
import type { Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";

/** Who changed something: the user and, for an API token, which one. */
export interface AuditActor {
  readonly userId: string;
  /** `null` for a session. */
  readonly tokenId: string | null;
  /** How the request reached the server (from the endpoint). */
  readonly transport: Transport;
}

/**
 * One ref update (ADR-0021 "One audit port"): who moved which ref from which commit to which,
 * through which origin, and the paths the change set named. Recorded after the compare-and-swap
 * succeeded, one event per action.
 */
export interface RefUpdateEvent {
  readonly type: "ref-update";
  /**
   * `null` when the server itself moved the ref: the startup reconcile finishing a crashed close
   * whose intent names no actor and transport. Every channel a person uses names one.
   */
  readonly actor: AuditActor | null;
  readonly origin: Origin;
  /** Short branch name (`main`, `scenario/erp-2027`, `proposal/7`). */
  readonly ref: string;
  /** The commit the ref pointed to before; `null` if the update created it. */
  readonly old: string | null;
  /** The commit it points to now; `null` if the update deleted it (a closed proposal). */
  readonly new: string | null;
  /** Upserted and deleted paths, sorted; none for a deleted branch. */
  readonly paths: readonly string[];
  /**
   * The proposal a merge brought into `ref` (its `C4visual-Proposal` trailer). Events of a
   * `proposal/*` ref need none: the audit log finds the proposal by its ref.
   */
  readonly proposal?: number;
  /**
   * Recorded later, for a merge the process stopped right after: which roles the actor had when they merged is
   * not known any more (`documents/approvals.ts`). Not stored.
   */
  readonly recovered?: true;
}

/**
 * A created API token (ADR-0024): who created which token with which scopes and expiry. Always
 * the owner's own (tokens are created from the owner's session). No secret.
 */
export interface TokenCreateEvent {
  readonly type: "token-create";
  readonly actor: AuditActor;
  readonly tokenId: string;
  /** The owner's label ("Laptop"), shown in the audit log. */
  readonly tokenName: string;
  readonly scopes: readonly TokenScope[];
  readonly expiresAt: Date | null;
}

/**
 * A revoked API token (ADR-0024: revoking a token, also by an admin, calls the audit port): who
 * revoked which token of whom. Recorded after the delete, one event per token; the owner's own
 * revoke has `actor.userId === ownerId`. `actor` is `null` when the server itself revoked it (at
 * startup, because the owner's sign-in provider is no longer configured). No secret.
 */
export interface TokenRevokeEvent {
  readonly type: "token-revoke";
  readonly actor: AuditActor | null;
  /** The revoked token's id. */
  readonly tokenId: string;
  /** Its label ("Laptop"), shown in the audit log. */
  readonly tokenName: string;
  /** The user the token belonged to. */
  readonly ownerId: string;
}

/** A role mapping an admin created or deleted (ADR-0008): the mapping as it was. */
export interface RoleMappingEvent {
  readonly type: "role-mapping-create" | "role-mapping-delete";
  readonly actor: AuditActor;
  readonly mappingId: string;
  /** The IdP group or app role value. */
  readonly group: string;
  readonly role: UserRole;
  /** The department of a keyuser mapping; `null` otherwise. */
  readonly department: string | null;
}

/**
 * A direct role assignment an admin created or deleted (ADR-0008): whose it is and the
 * assignment as it was.
 */
export interface RoleAssignmentEvent {
  readonly type: "role-assignment-create" | "role-assignment-delete";
  readonly actor: AuditActor;
  readonly assignmentId: string;
  /** The user the assignment is for. */
  readonly userId: string;
  readonly role: UserRole;
  /** The department of a keyuser assignment; `null` otherwise. */
  readonly department: string | null;
}

/**
 * An admin redacted texts of a closed proposal for a data-protection request: which
 * proposal, which fields (`PROPOSAL_REDACTABLE_FIELDS` order) and the proposal's status. Never
 * the text, neither the old nor the redacted one.
 */
export interface ProposalRedactEvent {
  readonly type: "proposal-redact";
  readonly actor: AuditActor;
  readonly proposal: number;
  readonly fields: readonly ProposalRedactableField[];
  readonly status: Exclude<ProposalStatus, "open">;
}

/**
 * An admin ended every login session of one user (offboarding): whose, and how many were
 * open (0: none). One event per action, also when none was open. No session token or hash.
 */
export interface SessionsEndEvent {
  readonly type: "sessions-end";
  readonly actor: AuditActor;
  /** The user whose sessions were ended. */
  readonly userId: string;
  readonly count: number;
}

/**
 * An admin deleted a comment on a merged, declined or withdrawn proposal for a data-protection
 * request: which proposal, which comment and the proposal's status. Never the
 * comment's text. Recorded in the soft delete's transaction (`RecordAudit`'s `tx`).
 */
export interface CommentDeleteEvent {
  readonly type: "comment-delete";
  readonly actor: AuditActor;
  readonly proposal: number;
  /** The comment's API id (`CommentId`). */
  readonly comment: string;
  readonly status: Exclude<ProposalStatus, "open">;
}

/**
 * The author or a reviewer changed an open proposal's title or description: which
 * proposal and which texts (`PROPOSAL_EDITABLE_FIELDS` order). Never the text, neither the old nor
 * the new one: a later redaction would not reach it. Recorded in the edit's transaction
 * (`RecordAudit`'s `tx`).
 */
export interface ProposalEditEvent {
  readonly type: "proposal-edit";
  readonly actor: AuditActor;
  readonly proposal: number;
  readonly fields: readonly ProposalEditableField[];
}

/** Every event of the port; its types are the contract's `AUDIT_EVENT_TYPES`. */
export interface AiSettingsChangeEvent {
  readonly type: "ai-settings-change";
  readonly actor: AuditActor;
  /** What was turned on or off by it, and nothing else of the settings; without a switch it is left out. */
  readonly switches?: AuditAiSwitches;
}

/**
 * An admin saved, restored or reset the interview's project briefing (ADR-0017, update
 * 2026-11-16): who, when, the action and the version it made. Never the briefing's or a note's
 * text, nor their departments.
 */
export interface InterviewBriefingChangeEvent {
  readonly type: "interview-briefing-change";
  readonly actor: AuditActor;
  readonly action: InterviewBriefingAction;
  readonly version: number;
  readonly restoredFrom: number | null;
}

/**
 * An admin pressed "Jetzt spiegeln" (ADR-0031): who and when only. Never the URL, the
 * token, a header or an error text. Automatic mirror pushes are not audited (their ref update is).
 */
export interface MirrorSyncEvent {
  readonly type: "mirror-sync";
  readonly actor: AuditActor;
}

/**
 * An admin pressed "Verbindung prüfen": who, when and the check's outcome. Never the key,
 * the model, a provider message or a provider body. A throttled press checks nothing and is not
 * recorded.
 */
export interface AiConnectionCheckEvent {
  readonly type: "ai-connection-check";
  readonly actor: AuditActor;
  readonly outcome: Exclude<AiConnectionOutcome, "throttled">;
}

/**
 * A sign-in that started a login session: who (`actor`, always a session over `rest`)
 * and how, with a local password or the company login (OIDC). No address.
 */
export interface LoginEvent {
  readonly type: "login";
  readonly actor: AuditActor;
  readonly method: "local" | "oidc";
}

/**
 * Failed local password sign-ins, collapsed: one event per minute with their number
 * (`auth/login-audit.ts`). Nobody signed in, so there is no actor; never the user name tried, the
 * password or the address (the log line `local login failed` has the address).
 */
export interface LoginFailedEvent {
  readonly type: "login-failed";
  readonly actor: null;
  readonly method: "local";
  readonly count: number;
}

/**
 * A notification mail was queued for one person (ADR-0036): what it is about, the proposal and
 * the recipient's user id. Never the address or the mail's text. The server queues it (`actor`
 * `null`), in the outbox row's transaction (`RecordAudit`'s `tx`).
 */
export interface MailQueueEvent {
  readonly type: "mail-queue";
  readonly actor: null;
  readonly kind: MailKind;
  readonly proposal: number;
  /** The recipient. */
  readonly userId: string;
}

/**
 * An admin pressed "Testmail an mich senden" (ADR-0036): who and when only. Never the address,
 * the SMTP server or an error text.
 */
export interface MailTestEvent {
  readonly type: "mail-test";
  readonly actor: AuditActor;
}

/**
 * A local account changed (ADR-0038): an admin created, reset, disabled, enabled or deleted it,
 * or its person changed the password (`action`). `userId` is the account's user, `username` its
 * user name as it was (a deleted account keeps it in the log). Never a password or its hash.
 */
export interface LocalAccountEvent {
  readonly type: "local-account";
  readonly actor: AuditActor;
  readonly action: LocalAccountAction;
  readonly userId: string;
  readonly username: string;
}

/**
 * An admin removed a picture for good, tidied up an unused one or allowed a removed content again
 * (ADR-0049 §6): the action and the picture's hash. Never the picture. Recorded in the change's transaction
 * (`RecordAudit`'s `tx`).
 */
export interface PictureEvent {
  readonly type: "picture";
  readonly actor: AuditActor;
  readonly action: PictureAction;
  readonly hash: string;
}

/**
 * An Expert named, changed or deleted a knowledge source, answered one of its two questions, or used or refused a prepared
 * state (ADR-0053): the source by its id and the name it had. Never a page's title or text, nor the text of an answer.
 */
export interface KnowledgeSourceEvent {
  readonly type: "knowledge-source";
  /** `null`: the schedule an Expert has set. */
  readonly actor: AuditActor | null;
  readonly action: KnowledgeAction;
  readonly source: string;
  readonly element: string;
  readonly name: string;
}

/**
 * An admin saved, changed, deleted or made the company default a colour profile (ADR-0039):
 * the action, the profile's id (`standard` for the built-in one made the default) and its name.
 * Never its colours.
 */
export interface ColourProfileEvent {
  readonly type: "colour-profile";
  readonly actor: AuditActor;
  readonly action: ColourProfileAction;
  readonly profileId: ColourProfileId;
  readonly name: string;
}

/** An admin switched an area off or on for the whole company (ADR-0055). */
export interface AreaSwitchEvent {
  readonly type: "area-switch";
  readonly actor: AuditActor;
  readonly area: Area;
  readonly on: boolean;
}

/**
 * A comment on a process (or one of its replies) was deleted (ADR-0044): by its author or an
 * admin. Which comment, its process and, for a reply, the reply's id; never the text. Recorded
 * in the soft delete's transaction (`RecordAudit`'s `tx`).
 */
export interface ProcessCommentDeleteEvent {
  readonly type: "process-comment-delete";
  readonly actor: AuditActor;
  /** The comment's API id (`ProcessCommentId`). */
  readonly comment: string;
  /** The process key the comment pointed at when it was deleted. */
  readonly process: string;
  /** The deleted reply's API id; `null` when the comment itself was deleted. */
  readonly reply: string | null;
}

/**
 * A report of a reader deleted for good (ADR-0052): its random id, the place it was about and its state, never the text. That
 * somebody reports is never an event.
 */
export interface ReaderReportDeleteEvent {
  readonly type: "reader-report-delete";
  readonly actor: AuditActor;
  readonly report: string;
  readonly element: string;
  readonly step: string | null;
  readonly state: ReaderReportState;
}

/** An admin changed „Wo gibt es Hilfe?“ (ADR-0052): actor and time only. */
export interface ReaderReportHelpEvent {
  readonly type: "reader-report-help";
  readonly actor: AuditActor;
}

export interface InterviewInvitationEvent {
  readonly type: "interview-invite" | "interview-cancel" | "interview-proposal-revoke";
  readonly actor: AuditActor;
  readonly interviewId: string;
  readonly userId: string;
  readonly department: string;
}

/**
 * An invitation that waits for a person's first sign-in (ADR-0017, update 2026-12-10): created or
 * revoked by an Expert, or bound by the person's first single sign-on (`actor` is then that
 * person, `userId` and `interviewId` the invitation it became). Never the address.
 */
export interface PendingInvitationEvent {
  readonly type: "interview-pending";
  readonly actor: AuditActor;
  readonly action: AuditPendingInvitationAction;
  readonly pendingId: string;
  readonly department: string;
  readonly userId: string | null;
  readonly interviewId: string | null;
}

/**
 * An invitation mail was queued (ADR-0036, update 2026-12-11): for a known account's invitation
 * (`interviewId`, `userId` the invitee) or a pending one (`pendingId`, `userId` `null`); `actor` is
 * whoever invited. Never the address or the text.
 */
export interface InvitationMailEvent {
  readonly type: "interview-mail";
  readonly actor: AuditActor;
  readonly interviewId: string | null;
  readonly pendingId: string | null;
  readonly department: string;
  readonly userId: string | null;
}

/**
 * The AI made a value stream's review report (ADR-0045): its id, the value stream and the commit
 * of `main` it judged. Never the report's text; a stored report returned again records nothing.
 */
export interface ValueStreamReportEvent {
  readonly type: "value-stream-report";
  /** `null`: the weekly schedule made it (#398). */
  readonly actor: AuditActor | null;
  readonly reportId: string;
  readonly valueStream: string;
  readonly commit: string;
}

/**
 * An Expert asked the AI for a draft proposal from an idea of a value stream's review (#690): the value stream and the commit of
 * `main` whose facts were sent. Never the idea or the draft. Recorded before the call, so also when it fails; a stored draft
 * returned again records nothing.
 */
export interface ValueStreamIdeaDraftEvent {
  readonly type: "value-stream-idea-draft";
  readonly actor: AuditActor;
  readonly valueStream: string;
  readonly commit: string;
}

/**
 * An admin set a value stream's weekly report schedule (#398): the value stream and the weekday
 * (1 Monday … 7 Sunday), `null` when turned off. Nothing else.
 */
export interface ValueStreamReportScheduleEvent {
  readonly type: "value-stream-report-schedule";
  readonly actor: AuditActor;
  readonly valueStream: string;
  readonly weekday: number | null;
}

/**
 * A process's review status changed through an operation (#402, ADR-0046): the direct commit of
 * `setProcessReviewStatus`, an Expert's form commit holding it, or the merge of a proposal that
 * stored it (`actor.transport` then the proposal's channel). The process key, never its name; the
 * old and new status (`null` „ohne Status“), the actor's role then, the ref and the commit.
 */
export interface ProcessReviewStatusEvent {
  readonly type: "process-review-status";
  readonly actor: AuditActor;
  readonly role: UserRole | null;
  readonly process: string;
  readonly old: string | null;
  readonly new: string | null;
  /** Short branch name (`main`, `scenario/erp-2027`). */
  readonly ref: string;
  readonly commit: string;
}

/**
 * Somebody said with „Gilt weiterhin“ that a document's text still holds (#571): the document's key, never its name or
 * text, how the text reads since, the ref and the head it was said on. Recorded in the insert's transaction.
 */
export interface DocumentConfirmationEvent {
  readonly type: "document-confirmation";
  readonly actor: AuditActor;
  readonly document: string;
  readonly state: DocumentApprovalState;
  readonly ref: string;
  readonly commit: string;
}

/**
 * Somebody asked the AI for a draft of a document (#577): the document that is revised or the place a new one is for, by
 * key, the ref and the head whose facts were sent. Never a file's name, the note or a text.
 */
export interface DocumentDraftEvent {
  readonly type: "document-draft";
  readonly actor: AuditActor;
  readonly element: string;
  readonly step: string | null;
  readonly ref: string;
  readonly commit: string;
}

export type AuditEvent =
  | DocumentDraftEvent
  | KnowledgeSourceEvent
  | DocumentConfirmationEvent
  | ValueStreamReportEvent
  | ValueStreamIdeaDraftEvent
  | ValueStreamReportScheduleEvent
  | ProcessReviewStatusEvent
  | InterviewInvitationEvent
  | InvitationMailEvent
  | PendingInvitationEvent
  | RefUpdateEvent
  | TokenCreateEvent
  | TokenRevokeEvent
  | RoleMappingEvent
  | RoleAssignmentEvent
  | ProposalRedactEvent
  | SessionsEndEvent
  | CommentDeleteEvent
  | AiSettingsChangeEvent
  | AiConnectionCheckEvent
  | InterviewBriefingChangeEvent
  | MirrorSyncEvent
  | ProposalEditEvent
  | LoginEvent
  | LoginFailedEvent
  | MailQueueEvent
  | MailTestEvent
  | LocalAccountEvent
  | ColourProfileEvent
  | AreaSwitchEvent
  | ProcessCommentDeleteEvent
  | PictureEvent
  | ReaderReportDeleteEvent
  | ReaderReportHelpEvent;

/**
 * The audit port: every ref update, every token, role-mapping and role-assignment change, every
 * proposal redaction, every end of a user's sessions, every admin delete of a comment on a
 * closed proposal, every edit of an open proposal's title or description and every sign-in (the
 * local admin's failed ones per minute) calls it (ADR-0021, ADR-0024). The app's port stores the
 * events (`audit/store.ts`) for admins, 365 days by default. No IP addresses.
 *
 * The caller logs a failure as an error (`audit record failed`) and the write stands;
 * `recordAuditSafely` does that. A database write may pass its transaction as `tx`: the
 * app's port then inserts the event in it, under a savepoint, so the event commits only with the
 * write, and a failed record rolls back only itself.
 */
export type RecordAudit = (event: AuditEvent, tx?: Database) => Promise<void>;

/** A port that records nothing, for services built without one (their unit tests). */
export const noAudit: RecordAudit = async () => {};

interface ErrorLog {
  error(object: object, message: string): void;
}

/**
 * Calls the port and never rejects: a failed record is logged at error (`audit record failed`,
 * with the event's type and `context`), and the write it records stands.
 */
export async function recordAuditSafely(
  recordAudit: RecordAudit,
  event: AuditEvent,
  log: ErrorLog,
  context: Record<string, unknown> = {},
): Promise<void> {
  try {
    await recordAudit(event);
  } catch (error) {
    log.error({ err: error, auditType: event.type, ...context }, "audit record failed");
  }
}
