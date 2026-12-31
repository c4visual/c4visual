import {
  AUDIT_MAX_PATHS,
  AUDIT_PAGE_DEFAULT,
  AuditAiCheck,
  AuditAiSwitches,
  AuditAreaSwitch,
  AuditBriefing,
  AuditColourProfile,
  AuditDocumentConfirmation,
  AuditDocumentDraft,
  type AuditEntry,
  AuditInvitationMail,
  type AuditKind,
  AuditKnowledgeSource,
  AuditLogin,
  AuditPendingInvitation,
  AuditPicture,
  AuditProcessComment,
  type AuditQuery,
  AuditReaderReport,
  AuditReviewStatus,
  type AuditTransport,
  type AuditUser,
  AuditValueStreamIdeaDraft,
  AuditValueStreamReport,
  AuditValueStreamReportSchedule,
  isTokenScope,
  isUserRole,
  LocalAccountAction,
  MailKind,
  PROPOSAL_EDITABLE_FIELDS,
  PROPOSAL_REDACTABLE_FIELDS,
  type ProposalEditableField,
  type ProposalRedactableField,
  ProposalStatus,
  type TokenScope,
} from "@c4visual/api-contract";
import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { PUBLIC_DEMO_PROVIDER } from "../auth/public-demo.ts";
import type { Database } from "../db/client.ts";
import { apiTokens, auditEvents, proposals, users } from "../db/schema.ts";
import type { AuditEvent, RecordAudit } from "../write/audit.ts";

// The audit log's table (ADR-0021 "One audit port"): the app's `RecordAudit` port inserts here,
// the admins' route reads, and the daily prune deletes what is older than the retention.

type NewAuditRow = typeof auditEvents.$inferInsert;

const PROPOSAL_REF = /^proposal\/([1-9][0-9]{0,14})$/;

/**
 * The port of the app: every event becomes one row. With the caller's transaction `tx` the row is
 * inserted in it, under a savepoint: it commits only with the caller's write, and a failed insert
 * rolls back only itself, so the caller's transaction goes on. A failed insert rejects (the caller
 * logs).
 */
export function databaseAudit(db: Database): RecordAudit {
  return (event, tx) =>
    tx === undefined
      ? insertAuditEvent(db, event)
      : tx.transaction((savepoint) => insertAuditEvent(savepoint, event));
}

/** Stores one event; the acting token's current name is copied in the same statement. */
export async function insertAuditEvent(db: Database, event: AuditEvent): Promise<void> {
  const tokenId = event.actor?.tokenId ?? null;
  await db.insert(auditEvents).values({
    ...rowOf(event),
    tokenName:
      tokenId === null
        ? null
        : sql`(select ${apiTokens.name} from ${apiTokens} where ${apiTokens.id} = ${tokenId})`,
  });
}

function rowOf(event: AuditEvent): NewAuditRow {
  const { actor } = event;
  const acting: NewAuditRow = {
    type: event.type,
    actorId: actor?.userId ?? null,
    tokenId: actor?.tokenId ?? null,
    transport: actor?.transport ?? null,
  };
  switch (event.type) {
    case "ref-update":
      return {
        ...acting,
        origin: event.origin,
        ref: event.ref,
        oldCommit: event.old,
        newCommit: event.new,
        details: {
          paths: event.paths.slice(0, AUDIT_MAX_PATHS),
          pathCount: event.paths.length,
          ...(event.proposal === undefined ? {} : { proposal: event.proposal }),
        },
      };
    case "token-create":
      return {
        ...acting,
        details: {
          tokenId: event.tokenId,
          name: event.tokenName,
          ownerId: event.actor.userId,
          scopes: [...event.scopes],
          expiresAt: event.expiresAt?.toISOString() ?? null,
        },
      };
    case "token-revoke":
      return {
        ...acting,
        details: { tokenId: event.tokenId, name: event.tokenName, ownerId: event.ownerId },
      };
    case "role-mapping-create":
    case "role-mapping-delete":
      return {
        ...acting,
        details: {
          mappingId: event.mappingId,
          group: event.group,
          role: event.role,
          department: event.department,
        },
      };
    case "role-assignment-create":
    case "role-assignment-delete":
      return {
        ...acting,
        // `ownerId`: the user the assignment is for, joined like a token's owner.
        details: {
          assignmentId: event.assignmentId,
          ownerId: event.userId,
          role: event.role,
          department: event.department,
        },
      };
    case "proposal-redact":
      return {
        ...acting,
        details: { proposal: event.proposal, fields: [...event.fields], status: event.status },
      };
    case "proposal-edit":
      // Never a text: the proposal and the names of the texts that changed only.
      return { ...acting, details: { proposal: event.proposal, fields: [...event.fields] } };
    case "sessions-end":
      // `ownerId`: the user whose sessions ended, joined like a token's owner.
      return { ...acting, details: { ownerId: event.userId, count: event.count } };
    case "interview-invite":
    case "interview-cancel":
    case "interview-proposal-revoke":
      return {
        ...acting,
        details: {
          interviewId: event.interviewId,
          ownerId: event.userId,
          department: event.department,
        },
      };
    case "ai-settings-change":
      return { ...acting, details: event.switches === undefined ? {} : { ...event.switches } };
    case "mirror-sync":
    case "mail-test":
    case "reader-report-help":
      return { ...acting, details: {} };
    case "ai-connection-check":
      // The outcome only: never the key, the model or a provider text.
      return { ...acting, details: { outcome: event.outcome } };
    case "value-stream-report":
      // Which report of which value stream and commit: never its text (ADR-0045).
      return {
        ...acting,
        details: {
          reportId: event.reportId,
          valueStream: event.valueStream,
          commit: event.commit,
        },
      };
    case "value-stream-idea-draft":
      return { ...acting, details: { valueStream: event.valueStream, commit: event.commit } };
    case "value-stream-report-schedule":
      // The value stream and the weekday (`null`: off), nothing else (#398).
      return {
        ...acting,
        details: { valueStream: event.valueStream, weekday: event.weekday },
      };
    case "interview-pending":
      // Never the address: the pending id, its department, and on a bind whose invitation.
      return {
        ...acting,
        details: {
          action: event.action,
          pendingId: event.pendingId,
          department: event.department,
          ownerId: event.userId,
          interviewId: event.interviewId,
        },
      };
    case "interview-mail":
      // Never the address or the text: which invitation, its department and the invitee if known.
      return {
        ...acting,
        details: {
          interviewId: event.interviewId,
          pendingId: event.pendingId,
          department: event.department,
          ownerId: event.userId,
        },
      };
    case "interview-briefing-change":
      // The action and version only: never the briefing's or a note's text.
      return {
        ...acting,
        details: {
          action: event.action,
          version: event.version,
          restoredFrom: event.restoredFrom,
        },
      };
    case "login":
      return { ...acting, details: { method: event.method, count: 1 } };
    case "login-failed":
      // The number only: never the user name tried or the address.
      return { ...acting, details: { method: event.method, count: event.count } };
    case "mail-queue":
      // `ownerId`: the recipient, joined like a token's owner. Never the address or the text.
      return {
        ...acting,
        details: { proposal: event.proposal, kind: event.kind, ownerId: event.userId },
      };
    case "local-account":
      // `ownerId`: the account's user, joined like a token's owner. Never a password.
      return {
        ...acting,
        details: { ownerId: event.userId, username: event.username, action: event.action },
      };
    case "colour-profile":
      // The action, id and name only: never the profile's colours (ADR-0039).
      return {
        ...acting,
        details: { action: event.action, profileId: event.profileId, name: event.name },
      };
    case "area-switch":
      return { ...acting, details: { area: event.area, on: event.on } };
    case "picture":
      return { ...acting, details: { action: event.action, hash: event.hash } };
    case "knowledge-source":
      return {
        ...acting,
        details: {
          action: event.action,
          source: event.source,
          element: event.element,
          name: event.name,
        },
      };
    case "reader-report-delete":
      // Never the text (ADR-0052).
      return {
        ...acting,
        details: {
          id: event.report,
          element: event.element,
          step: event.step,
          state: event.state,
        },
      };
    case "document-confirmation":
      // The key only: never the document's name or text (#571).
      return {
        ...acting,
        ref: event.ref,
        newCommit: event.commit,
        details: { document: event.document, state: event.state },
      };
    case "document-draft":
      // The keys only: never a file's name, the note or a text (#577).
      return {
        ...acting,
        ref: event.ref,
        newCommit: event.commit,
        details: { element: event.element, step: event.step },
      };
    case "process-comment-delete":
      // Never the comment's text: its id, its process and the reply's id only (ADR-0044).
      return {
        ...acting,
        details: { comment: event.comment, process: event.process, reply: event.reply },
      };
    case "process-review-status":
      // The process key and the statuses only: never the process's name (#402, ADR-0046).
      return {
        ...acting,
        ref: event.ref,
        newCommit: event.commit,
        details: { process: event.process, old: event.old, new: event.new, role: event.role },
      };
    case "comment-delete":
      // Never the comment's text: its id, the proposal and the proposal's status only.
      return {
        ...acting,
        details: { proposal: event.proposal, comment: event.comment, status: event.status },
      };
  }
}

/** The filters and page of `listAuditEvents` (the contract's parsed `AuditQuery`). */
export type AuditFilter = AuditQuery;

/** One page of the log, newest first; `nextCursor` `null` on the last page. */
export interface AuditPage {
  readonly events: AuditEntry[];
  readonly nextCursor: string | null;
}

const actorUser = alias(users, "actor_user");
const ownerUser = alias(users, "owner_user");

const isRefUpdate = eq(auditEvents.type, "ref-update");
const isRedaction = eq(auditEvents.type, "proposal-redact");
const isCommentDelete = eq(auditEvents.type, "comment-delete");
const isProposalEdit = eq(auditEvents.type, "proposal-edit");
const isMailQueue = eq(auditEvents.type, "mail-queue");
/** Events of a proposal that name it in `details.proposal` rather than by their ref. */
const namesItsProposal = or(isRedaction, isCommentDelete, isProposalEdit, isMailQueue) as SQL;
const onProposalRef = sql`${auditEvents.ref} like 'proposal/%'`;
const namesProposal = sql`${auditEvents.details} -> 'proposal' is not null`;

/** The `kind` filter as conditions on the row. */
const KIND_CONDITIONS: Readonly<Record<AuditKind, SQL>> = {
  model: and(isRefUpdate, sql`not (${onProposalRef})`) as SQL,
  proposals: or(
    and(isRefUpdate, or(onProposalRef, namesProposal)),
    isRedaction,
    isCommentDelete,
    isProposalEdit,
  ) as SQL,
  "role-mappings": inArray(auditEvents.type, ["role-mapping-create", "role-mapping-delete"]),
  "api-tokens": inArray(auditEvents.type, ["token-create", "token-revoke"]),
  "role-assignments": inArray(auditEvents.type, [
    "role-assignment-create",
    "role-assignment-delete",
  ]),
  sessions: inArray(auditEvents.type, ["sessions-end", "login", "login-failed"]),
  "ai-settings": inArray(auditEvents.type, [
    "ai-settings-change",
    "ai-connection-check",
    "interview-briefing-change",
    "value-stream-report",
    "value-stream-report-schedule",
    "value-stream-idea-draft",
    "document-draft",
  ]),
  interviews: inArray(auditEvents.type, [
    "interview-invite",
    "interview-cancel",
    "interview-proposal-revoke",
    "interview-pending",
    "interview-mail",
  ]),
  mirror: eq(auditEvents.type, "mirror-sync"),
  mail: inArray(auditEvents.type, ["mail-queue", "mail-test"]),
  "local-accounts": eq(auditEvents.type, "local-account"),
  "colour-profiles": eq(auditEvents.type, "colour-profile"),
  "process-comments": eq(auditEvents.type, "process-comment-delete"),
  "review-status": eq(auditEvents.type, "process-review-status"),
  pictures: eq(auditEvents.type, "picture"),
  documents: eq(auditEvents.type, "document-confirmation"),
  "reader-reports": inArray(auditEvents.type, ["reader-report-delete", "reader-report-help"]),
  knowledge: eq(auditEvents.type, "knowledge-source"),
  areas: eq(auditEvents.type, "area-switch"),
};

/** Display names compare without case and accents, the same on every host. */
const NAME_ORDER = new Intl.Collator("en", { sensitivity: "base" });

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Named users first, then users without a display name, then deleted ones. */
const rankOf = (user: AuditUser) => (user.deleted ? 2 : user.displayName === null ? 1 : 0);

/**
 * The people the audit page's PERSON filter offers: every user, and every actor of a
 * stored event who no longer exists (`deleted`, no name; the rows outlive users, no foreign key).
 * Sorted by display name, the users without one after them, the deleted ones last; ties by id.
 */
export async function listAuditUsers(db: Database): Promise<AuditUser[]> {
  const [known, gone] = await Promise.all([
    db
      .select({ id: users.id, displayName: users.displayName, provider: users.provider })
      .from(users),
    db
      .selectDistinct({ id: sql<string>`${auditEvents.actorId}` })
      .from(auditEvents)
      .where(
        and(
          isNotNull(auditEvents.actorId),
          sql`not exists (select 1 from ${users} where ${users.id} = ${auditEvents.actorId})`,
        ),
      ),
  ]);
  const people: AuditUser[] = [
    ...known.map(({ provider, ...user }) => ({ ...user, deleted: false, ...visitorOf(provider) })),
    ...gone.map(({ id }) => ({ id, displayName: null, deleted: true })),
  ];
  return people.sort(
    (a, b) =>
      rankOf(a) - rankOf(b) ||
      NAME_ORDER.compare(a.displayName ?? "", b.displayName ?? "") ||
      byId(a.id, b.id),
  );
}

/**
 * One page of the audit log, newest first (by recording order), with the actors', token owners',
 * assigned users', ended sessions' users' and proposals' display names joined in (a redacted title
 * as `null`). Filters combine with AND, the values of one list with OR.
 */
export async function listAuditEvents(db: Database, query: AuditFilter): Promise<AuditPage> {
  const limit = query.limit ?? AUDIT_PAGE_DEFAULT;
  const conditions: SQL[] = [];
  if (query.kind) {
    conditions.push(or(...query.kind.map((kind) => KIND_CONDITIONS[kind])) as SQL);
  }
  if (query.type) conditions.push(inArray(auditEvents.type, query.type));
  if (query.origin) conditions.push(inArray(auditEvents.origin, query.origin));
  if (query.transport) conditions.push(inArray(auditEvents.transport, query.transport));
  if (query.ref !== undefined) conditions.push(eq(auditEvents.ref, query.ref));
  if (query.actor !== undefined) conditions.push(eq(auditEvents.actorId, query.actor));
  if (query.since !== undefined) conditions.push(gte(auditEvents.at, new Date(query.since)));
  if (query.until !== undefined) conditions.push(lt(auditEvents.at, new Date(query.until)));
  if (query.cursor !== undefined) conditions.push(lt(auditEvents.id, Number(query.cursor)));

  const rows = await db
    .select({
      event: auditEvents,
      actorUserId: actorUser.id,
      actorName: actorUser.displayName,
      actorProvider: actorUser.provider,
      ownerUserId: ownerUser.id,
      ownerName: ownerUser.displayName,
      ownerProvider: ownerUser.provider,
      proposalNumber: proposals.number,
      proposalTitle: sql<
        string | null
      >`case when 'title' = any(${proposals.redactedFields}) then null else ${proposals.title} end`,
    })
    .from(auditEvents)
    .leftJoin(actorUser, eq(actorUser.id, auditEvents.actorId))
    .leftJoin(ownerUser, sql`${ownerUser.id} = (${auditEvents.details} ->> 'ownerId')::uuid`)
    .leftJoin(
      proposals,
      or(
        and(
          isRefUpdate,
          or(
            eq(proposals.ref, auditEvents.ref),
            sql`${proposals.number} = (${auditEvents.details} ->> 'proposal')::bigint`,
          ),
        ),
        and(
          namesItsProposal,
          sql`${proposals.number} = (${auditEvents.details} ->> 'proposal')::bigint`,
        ),
      ),
    )
    .where(conditions.length === 0 ? undefined : and(...conditions))
    .orderBy(desc(auditEvents.id))
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    events: page.map(entryOf),
    nextCursor: rows.length > limit && last !== undefined ? String(last.event.id) : null,
  };
}

interface JoinedRow {
  readonly event: typeof auditEvents.$inferSelect;
  readonly actorUserId: string | null;
  readonly actorName: string | null;
  readonly actorProvider: string | null;
  readonly ownerUserId: string | null;
  readonly ownerName: string | null;
  readonly ownerProvider: string | null;
  readonly proposalNumber: number | null;
  readonly proposalTitle: string | null;
}

const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** `visitor: true` for the public demo's shared visitor (ADR-0037), else nothing. */
function visitorOf(provider: string | null): { readonly visitor?: true } {
  return provider === PUBLIC_DEMO_PROVIDER ? { visitor: true } : {};
}

function userOf(
  id: string,
  joinedId: string | null,
  displayName: string | null,
  provider: string | null,
): AuditUser {
  return {
    id,
    displayName: joinedId === null ? null : displayName,
    deleted: joinedId === null,
    ...visitorOf(provider),
  };
}

function entryOf(row: JoinedRow): AuditEntry {
  const { event } = row;
  const details = event.details;
  const isRef = event.type === "ref-update";
  const isToken = event.type === "token-create" || event.type === "token-revoke";
  const isMapping = event.type === "role-mapping-create" || event.type === "role-mapping-delete";
  const isAssignment =
    event.type === "role-assignment-create" || event.type === "role-assignment-delete";
  const isRedact = event.type === "proposal-redact";
  const isSessions = event.type === "sessions-end";
  const isCommentDelete = event.type === "comment-delete";
  const isProposalEdit = event.type === "proposal-edit";
  const isMailQueue = event.type === "mail-queue";
  const mailKind = MailKind.safeParse(details.kind);
  const paths = isRef && Array.isArray(details.paths) ? details.paths.filter(isString) : [];
  const ownerId = text(details.ownerId);
  const tokenId = text(details.tokenId);
  const mappingId = text(details.mappingId);
  const assignmentId = text(details.assignmentId);
  const role = details.role;
  return {
    id: String(event.id),
    at: event.at.toISOString(),
    type: event.type,
    actor:
      event.actorId === null
        ? null
        : userOf(event.actorId, row.actorUserId, row.actorName, row.actorProvider),
    token: event.tokenId === null ? null : { id: event.tokenId, name: event.tokenName },
    transport: event.transport,
    origin: event.origin,
    ref: event.ref,
    old: event.oldCommit,
    new: event.newCommit,
    paths,
    pathCount: typeof details.pathCount === "number" ? details.pathCount : paths.length,
    proposal:
      isRef || isRedact || isCommentDelete || isProposalEdit || isMailQueue
        ? proposalOf(row)
        : null,
    apiToken:
      isToken && tokenId !== null && ownerId !== null
        ? {
            id: tokenId,
            name: text(details.name),
            owner: userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
            scopes: Array.isArray(details.scopes)
              ? details.scopes.filter((scope): scope is TokenScope => isTokenScope(scope))
              : null,
            expiresAt: text(details.expiresAt),
          }
        : null,
    roleMapping:
      isMapping && mappingId !== null && typeof role === "string" && isUserRole(role)
        ? {
            id: mappingId,
            group: text(details.group) ?? "",
            role,
            department: text(details.department),
          }
        : null,
    roleAssignment:
      isAssignment &&
      assignmentId !== null &&
      ownerId !== null &&
      typeof role === "string" &&
      isUserRole(role)
        ? {
            id: assignmentId,
            user: userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
            role,
            department: text(details.department),
          }
        : null,
    redaction: isRedact ? redactionOf(details.fields) : null,
    sessions:
      isSessions && ownerId !== null
        ? {
            user: userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
            count: typeof details.count === "number" ? details.count : 0,
          }
        : null,
    comment: isCommentDelete ? commentOf(details) : null,
    ...(isProposalEdit ? { edit: editOf(details.fields) } : {}),
    ...(event.type === "ai-connection-check" ? { aiCheck: aiCheckOf(details) } : {}),
    ...(event.type === "ai-settings-change" ? aiSwitchesOf(details) : {}),
    ...(event.type === "value-stream-report"
      ? { valueStreamReport: valueStreamReportOf(details) }
      : {}),
    ...(event.type === "value-stream-report-schedule"
      ? { valueStreamReportSchedule: valueStreamReportScheduleOf(details) }
      : {}),
    ...(event.type === "interview-briefing-change" ? { briefing: briefingOf(details) } : {}),
    ...(event.type === "interview-pending"
      ? { pendingInvitation: pendingInvitationOf(details, ownerId, row) }
      : {}),
    ...(event.type === "interview-mail"
      ? { invitationMail: invitationMailOf(details, ownerId, row) }
      : {}),
    ...(event.type === "login" || event.type === "login-failed" ? { login: loginOf(details) } : {}),
    ...(isMailQueue && ownerId !== null && mailKind.success
      ? {
          mail: {
            kind: mailKind.data,
            user: userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
          },
        }
      : {}),
    ...(event.type === "local-account" ? { account: accountOf(details, row) } : {}),
    ...(event.type === "colour-profile" ? { colourProfile: colourProfileOf(details) } : {}),
    ...(event.type === "value-stream-idea-draft"
      ? { valueStreamIdeaDraft: AuditValueStreamIdeaDraft.safeParse(details).data ?? null }
      : {}),
    ...(event.type === "area-switch"
      ? { areaSwitch: AuditAreaSwitch.safeParse(details).data ?? null }
      : {}),
    ...(event.type === "picture" ? { picture: pictureOf(details) } : {}),
    ...(event.type === "knowledge-source" ? { knowledgeSource: knowledgeSourceOf(details) } : {}),
    ...(event.type === "document-confirmation"
      ? { documentConfirmation: documentConfirmationOf(details) }
      : {}),
    ...(event.type === "document-draft" ? { documentDraft: documentDraftOf(details) } : {}),
    ...(event.type === "reader-report-delete" ? { readerReport: readerReportOf(details) } : {}),
    ...(event.type === "process-comment-delete"
      ? { processComment: processCommentOf(details) }
      : {}),
    ...(event.type === "process-review-status" ? { reviewStatus: reviewStatusOf(details) } : {}),
    ...((event.type === "interview-invite" ||
      event.type === "interview-cancel" ||
      event.type === "interview-proposal-revoke") &&
    ownerId !== null &&
    typeof details.interviewId === "string" &&
    typeof details.department === "string"
      ? {
          interview: {
            id: details.interviewId,
            user: userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
            department: details.department,
          },
        }
      : {}),
  };
}

/** The method and count of a `login` or `login-failed` event. */
function loginOf(details: Record<string, unknown>): AuditEntry["login"] {
  const login = AuditLogin.safeParse({ method: details.method, count: details.count });
  return login.success ? login.data : null;
}

/** The account and action of a `local-account` event (ADR-0038). */
function accountOf(details: Record<string, unknown>, row: JoinedRow): AuditEntry["account"] {
  const ownerId = text(details.ownerId);
  const username = text(details.username);
  const action = LocalAccountAction.safeParse(details.action);
  return ownerId !== null && username !== null && action.success
    ? {
        user: userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
        username,
        action: action.data,
      }
    : null;
}

/** The comment, process and reply of a `process-comment-delete` event (ADR-0044). */
function processCommentOf(details: Record<string, unknown>): AuditEntry["processComment"] {
  const comment = AuditProcessComment.safeParse({
    id: details.comment,
    process: details.process,
    reply: details.reply ?? null,
  });
  return comment.success ? comment.data : null;
}

/** The action, id and name of a `colour-profile` event (ADR-0039). */
function colourProfileOf(details: Record<string, unknown>): AuditEntry["colourProfile"] {
  const profile = AuditColourProfile.safeParse({
    action: details.action,
    id: details.profileId,
    name: details.name,
  });
  return profile.success ? profile.data : null;
}

/** The source of a `knowledge-source` event (ADR-0053). */
function knowledgeSourceOf(details: Record<string, unknown>): AuditEntry["knowledgeSource"] {
  const source = AuditKnowledgeSource.safeParse(details);
  return source.success ? source.data : null;
}

/** The action and hash of a `picture` event (ADR-0049). */
function pictureOf(details: Record<string, unknown>): AuditEntry["picture"] {
  const picture = AuditPicture.safeParse(details);
  return picture.success ? picture.data : null;
}

/** The document of a `document-confirmation` event, and how its text reads since (#571). */
function documentConfirmationOf(
  details: Record<string, unknown>,
): AuditEntry["documentConfirmation"] {
  const confirmation = AuditDocumentConfirmation.safeParse(details);
  return confirmation.success ? confirmation.data : null;
}

/** What a `document-draft` event was about (#577). */
function documentDraftOf(details: Record<string, unknown>): AuditEntry["documentDraft"] {
  const draft = AuditDocumentDraft.safeParse(details);
  return draft.success ? draft.data : null;
}

/** The report of a `reader-report-delete` event (ADR-0052): never its text. */
function readerReportOf(details: Record<string, unknown>): AuditEntry["readerReport"] {
  const report = AuditReaderReport.safeParse(details);
  return report.success ? report.data : null;
}

/** The process, statuses and role of a `process-review-status` event (#402). */
function reviewStatusOf(details: Record<string, unknown>): AuditEntry["reviewStatus"] {
  const change = AuditReviewStatus.safeParse({
    process: details.process,
    old: details.old ?? null,
    new: details.new ?? null,
    role: details.role ?? null,
  });
  return change.success ? change.data : null;
}

/** The outcome of an `ai-connection-check` event. */
function aiCheckOf(details: Record<string, unknown>): AuditEntry["aiCheck"] {
  const check = AuditAiCheck.safeParse({ outcome: details.outcome });
  return check.success ? check.data : null;
}

/** The switches of an `ai-settings-change` event; one of a version before says nothing of them. */
function aiSwitchesOf(details: Record<string, unknown>): Pick<AuditEntry, "aiSwitches"> {
  const switches = AuditAiSwitches.safeParse(details);
  return switches.success ? { aiSwitches: switches.data } : {};
}

/** The report of a `value-stream-report` event (ADR-0045): never its text. */
function valueStreamReportOf(details: Record<string, unknown>): AuditEntry["valueStreamReport"] {
  const report = AuditValueStreamReport.safeParse({
    id: details.reportId,
    valueStream: details.valueStream,
    commit: details.commit,
  });
  return report.success ? report.data : null;
}

/** The value stream and weekday of a `value-stream-report-schedule` event (#398). */
function valueStreamReportScheduleOf(
  details: Record<string, unknown>,
): AuditEntry["valueStreamReportSchedule"] {
  const schedule = AuditValueStreamReportSchedule.safeParse({
    valueStream: details.valueStream,
    weekday: details.weekday ?? null,
  });
  return schedule.success ? schedule.data : null;
}

/** The action and version of an `interview-briefing-change` event (ADR-0017, 2026-11-16). */
function briefingOf(details: Record<string, unknown>): AuditEntry["briefing"] {
  const briefing = AuditBriefing.safeParse({
    action: details.action,
    version: details.version,
    restoredFrom: details.restoredFrom ?? null,
  });
  return briefing.success ? briefing.data : null;
}

/**
 * The pending invitation of an `interview-pending` event: action, id and department, and on a
 * bind whose invitation it became. Never the address (the log has none).
 */
function pendingInvitationOf(
  details: Record<string, unknown>,
  ownerId: string | null,
  row: JoinedRow,
): AuditEntry["pendingInvitation"] {
  const pending = AuditPendingInvitation.safeParse({
    id: details.pendingId,
    action: details.action,
    department: details.department,
    user:
      ownerId === null ? null : userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
    interviewId: details.interviewId ?? null,
  });
  return pending.success ? pending.data : null;
}

/** The invitation of an `interview-mail` event; never the address (the log has none). */
function invitationMailOf(
  details: Record<string, unknown>,
  ownerId: string | null,
  row: JoinedRow,
): AuditEntry["invitationMail"] {
  const mail = AuditInvitationMail.safeParse({
    interviewId: details.interviewId ?? null,
    pendingId: details.pendingId ?? null,
    department: details.department,
    user:
      ownerId === null ? null : userOf(ownerId, row.ownerUserId, row.ownerName, row.ownerProvider),
  });
  return mail.success ? mail.data : null;
}

/** The comment of a `comment-delete` event: its id and the proposal's status. */
function commentOf(details: Record<string, unknown>): AuditEntry["comment"] {
  const id = text(details.comment);
  const status = ProposalStatus.safeParse(details.status);
  return id !== null && status.success ? { id, status: status.data } : null;
}

/** The fields of a `proposal-redact` event, in `PROPOSAL_REDACTABLE_FIELDS` order. */
function redactionOf(fields: unknown): AuditEntry["redaction"] {
  const stored = Array.isArray(fields) ? fields : [];
  const known = PROPOSAL_REDACTABLE_FIELDS.filter((field: ProposalRedactableField) =>
    stored.includes(field),
  );
  return known.length === 0 ? null : { fields: known };
}

/** The texts a `proposal-edit` event changed, in `PROPOSAL_EDITABLE_FIELDS` order. */
function editOf(fields: unknown): AuditEntry["edit"] {
  const stored = Array.isArray(fields) ? fields : [];
  const known = PROPOSAL_EDITABLE_FIELDS.filter((field: ProposalEditableField) =>
    stored.includes(field),
  );
  return known.length === 0 ? null : { fields: known };
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

/**
 * The proposal of a ref update, a redaction or a comment delete: joined, else named by the event
 * or its `proposal/<n>` ref.
 */
function proposalOf(row: JoinedRow): AuditEntry["proposal"] {
  if (row.proposalNumber !== null) {
    return { number: row.proposalNumber, title: row.proposalTitle };
  }
  const named = row.event.details.proposal;
  if (typeof named === "number") return { number: named, title: null };
  const match = PROPOSAL_REF.exec(row.event.ref ?? "");
  return match?.[1] === undefined ? null : { number: Number(match[1]), title: null };
}

/**
 * Deletes the events older than `retentionDays` (by the database's clock); 0 keeps every event.
 * Returns how many were deleted.
 */
export async function pruneAuditEvents(db: Database, retentionDays: number): Promise<number> {
  if (retentionDays === 0) return 0;
  const result = (await db.execute(
    sql`with deleted as (delete from ${auditEvents} where ${auditEvents.at} < now() - make_interval(days => ${retentionDays}::int) returning 1) select count(*)::int as n from deleted`,
  )) as unknown as { rows: { n: number }[] };
  return Number(result.rows[0]?.n ?? 0);
}

/**
 * Whether the log holds a `ref-update` that moved `ref` (a short name: `main`, `proposal/7`) to
 * `commit`: the repair of a write that a crash cut off between git and the database
 * records its event only when this says no. A row the retention pruned counts as missing; the
 * repairs run at the next start or the proposal's next read, long before that.
 */
export async function hasRefUpdate(db: Database, ref: string, commit: string): Promise<boolean> {
  const [row] = await db
    .select({ id: auditEvents.id })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.type, "ref-update"),
        eq(auditEvents.ref, ref),
        eq(auditEvents.newCommit, commit),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * When the branch `ref` (a short name, `scenario/<slug>`) was last created, or `null` when the
 * audit log holds no creation of it (never created through the app or a push, or pruned): the
 * newest `ref-update` row with `old` `null` and a `new` commit through the API's ref management
 * (origin `ref`) or a push (`git`), the ADR-0004 update 2026-11-11 events. A slug archived and
 * created again is a new scenario from then on (ADR-0023 update 2026-11-12). One query.
 */
export async function branchCreatedAt(db: Database, ref: string): Promise<Date | null> {
  const [row] = await db
    .select({ at: auditEvents.at })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.type, "ref-update"),
        eq(auditEvents.ref, ref),
        isNull(auditEvents.oldCommit),
        isNotNull(auditEvents.newCommit),
        inArray(auditEvents.origin, ["ref", "git"]),
      ),
    )
    .orderBy(desc(auditEvents.id))
    .limit(1);
  return row?.at ?? null;
}

/** A `process-review-status` event as the „Statusverlauf“ reads it (#402). */
export interface ReviewStatusLogEntry {
  readonly commit: string;
  readonly at: Date;
  /** The process key the event names (an earlier key of a renamed process too). */
  readonly process: string;
  readonly old: string | null;
  readonly new: string | null;
  /** The actor's display name; `null` for a deleted user or one without a name. */
  readonly person: string | null;
  readonly transport: AuditTransport | null;
}

/**
 * The `process-review-status` events of `processes` (a process's keys, its earlier ones too),
 * newest first, at most `limit`; with `commits` only those whose commit is one of them. The
 * actor's display name is joined in (#402, ADR-0046). The „Statusverlauf“ shows them to every
 * reader of the process: the person, the channel and the statuses, nothing else of the log.
 */
export async function reviewStatusLog(
  db: Database,
  processes: readonly string[],
  options: { readonly commits?: readonly string[]; readonly limit: number },
): Promise<ReviewStatusLogEntry[]> {
  if (processes.length === 0 || options.commits?.length === 0) return [];
  const rows = await db
    .select({
      commit: auditEvents.newCommit,
      at: auditEvents.at,
      details: auditEvents.details,
      person: actorUser.displayName,
      transport: auditEvents.transport,
    })
    .from(auditEvents)
    .leftJoin(actorUser, eq(actorUser.id, auditEvents.actorId))
    .where(
      and(
        eq(auditEvents.type, "process-review-status"),
        options.commits === undefined
          ? undefined
          : inArray(auditEvents.newCommit, [...options.commits]),
        inArray(sql<string>`${auditEvents.details} ->> 'process'`, [...processes]),
      ),
    )
    .orderBy(desc(auditEvents.id))
    .limit(options.limit);
  const entries: ReviewStatusLogEntry[] = [];
  for (const row of rows) {
    const details = (row.details ?? {}) as Record<string, unknown>;
    if (row.commit === null || typeof details.process !== "string") continue;
    entries.push({
      commit: row.commit,
      at: row.at,
      process: details.process,
      old: typeof details.old === "string" ? details.old : null,
      new: typeof details.new === "string" ? details.new : null,
      person: row.person ?? null,
      transport: row.transport ?? null,
    });
  }
  return entries;
}
