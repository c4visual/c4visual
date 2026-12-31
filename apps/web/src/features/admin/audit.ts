/**
 * Presentation rules of "Protokoll" (docs/design/README.md, "Administration · Protokoll"): the
 * search params, the query of `GET /api/v1/admin/audit` they make, and what a row says (who,
 * what, through which origin, at which commit). Pure functions; no React.
 */
import {
  type AiSwitch,
  type Area,
  type AuditEntry,
  AuditKind,
  type AuditQuery,
  type AuditUser,
  type ColourProfileAction,
  type KnowledgeAction,
  type LocalAccountAction,
  type MailKind,
  Origin,
  type PictureAction,
  type ProposalEditableField,
  type ProposalRedactableField,
  refKind,
} from "@c4visual/api-contract";
import { z } from "zod";
import { shortHash } from "./short-hash";

/** ZEITRAUM: "24 Stunden | 7 Tage | 30 Tage | Alle". */
export const AUDIT_PERIODS = ["24h", "7d", "30d", "all"] as const;

export type AuditPeriod = (typeof AUDIT_PERIODS)[number];

/** The period the page opens with. */
export const DEFAULT_AUDIT_PERIOD: AuditPeriod = "30d";

const HOUR_MS = 60 * 60 * 1000;

const PERIOD_MS = {
  "24h": 24 * HOUR_MS,
  "7d": 7 * 24 * HOUR_MS,
  "30d": 30 * 24 * HOUR_MS,
  all: undefined,
} as const satisfies Record<AuditPeriod, number | undefined>;

/**
 * Search params of `/admin/audit`: period, ART (`kind`), HERKUNFT (`origin`), REF and PERSON
 * (`actor`, a user id), all optional, so links can be shared (`/admin/audit?origin=git&ref=main`).
 * Unknown or invalid values are dropped, so old links still open the page.
 */
export const AuditSearch = z.object({
  period: z.enum(AUDIT_PERIODS).optional().catch(undefined),
  kind: AuditKind.optional().catch(undefined),
  origin: Origin.optional().catch(undefined),
  ref: z.string().min(1).max(256).optional().catch(undefined),
  actor: z.uuid().optional().catch(undefined),
});

export type AuditSearch = z.infer<typeof AuditSearch>;

/**
 * `validateSearch` of the route. An invalid value stays in the result as `undefined`: the router
 * lays the validated search over the raw one, so a missing key would keep the raw value.
 */
export function parseAuditSearch(search: Record<string, unknown>): AuditSearch {
  return AuditSearch.parse(search);
}

/** The search for the URL: without `undefined` entries and without the default period. */
export function compactAuditSearch(search: AuditSearch): AuditSearch {
  return Object.fromEntries(
    Object.entries(search).filter(
      ([key, value]) =>
        value !== undefined && !(key === "period" && value === DEFAULT_AUDIT_PERIOD),
    ),
  ) as AuditSearch;
}

/** Whether any filter differs from the page's defaults ("Filter zurücksetzen"). */
export function isAuditFiltered(search: AuditSearch): boolean {
  return Object.keys(compactAuditSearch(search)).length > 0;
}

/**
 * The query of the first page: the filters, and `since` from the period counted back from `now`.
 * Later pages keep that `since` and add the cursor, so the window does not move while paging.
 */
export function auditQuery(search: AuditSearch, now: number): AuditQuery {
  const window = PERIOD_MS[search.period ?? DEFAULT_AUDIT_PERIOD];
  return {
    ...(search.kind === undefined ? {} : { kind: [search.kind] }),
    ...(search.origin === undefined ? {} : { origin: [search.origin] }),
    ...(search.ref === undefined ? {} : { ref: search.ref }),
    ...(search.actor === undefined ? {} : { actor: search.actor }),
    ...(window === undefined ? {} : { since: new Date(now - window).toISOString() }),
  };
}

/**
 * WER: a person's name, a deleted user, the public demo's visitor (named in the UI language) or the
 * server itself (`actor` `null`).
 */
export type AuditPerson =
  | { readonly kind: "name"; readonly name: string }
  | { readonly kind: "deleted" }
  | { readonly kind: "visitor" }
  | { readonly kind: "server" };

/** A user as the log names them: the display name of their last sign-in, else the id. */
export function auditPerson(user: AuditUser | null): AuditPerson {
  if (user === null) return { kind: "server" };
  if (user.deleted) return { kind: "deleted" };
  if (user.visitor === true) return { kind: "visitor" };
  return { kind: "name", name: user.displayName ?? user.id };
}

/**
 * WAS, the sentence of an event, as an i18n key under `admin.audit.what` and its parts. The
 * parts are company data (ref names, proposal titles, token names, groups): the page puts them
 * in unchanged.
 */
export type AuditWhat =
  /** `main` or a scenario: changed, created or deleted. */
  | { readonly key: "refChanged" | "refCreated" | "refDeleted"; readonly ref: string }
  /** A proposal branch: created, changed or deleted; `title` `null` when it is not stored. */
  | {
      readonly key: "proposalCreated" | "proposalChanged" | "proposalDeleted";
      readonly number: number;
      readonly title: string | null;
    }
  /** A merge of a proposal into its target. */
  | {
      readonly key: "proposalMerged";
      readonly number: number;
      readonly title: string | null;
      readonly ref: string;
    }
  /** A token created or revoked: the caller's own, or someone else's (`owner`). */
  | {
      readonly key: "tokenCreated" | "tokenRevoked";
      readonly token: string | null;
      readonly owner: AuditPerson | undefined;
    }
  | {
      readonly key: "mappingCreated" | "mappingDeleted";
      readonly group: string;
      readonly role: NonNullable<AuditEntry["roleMapping"]>["role"];
      readonly department: string | null;
    }
  /** A direct role assignment created or deleted: whose, which role. */
  | {
      readonly key: "assignmentCreated" | "assignmentDeleted";
      readonly person: AuditPerson;
      readonly role: NonNullable<AuditEntry["roleAssignment"]>["role"];
      readonly department: string | null;
    }
  /**
   * An admin redacted texts of a closed proposal: which fields; `title` `null` when it is
   * not stored or was redacted.
   */
  | {
      readonly key: "proposalRedacted";
      readonly number: number;
      readonly title: string | null;
      readonly fields: readonly ProposalRedactableField[];
    }
  /**
   * The author or a reviewer changed an open proposal's title or description: which
   * texts; `title` is the current one, `null` when the proposal is not stored or it was redacted
   * later. Never an earlier text (the log has none).
   */
  | {
      readonly key: "proposalEdited";
      readonly number: number;
      readonly title: string | null;
      readonly fields: readonly ProposalEditableField[];
    }
  /** An admin ended every login session of one person: whose, and how many. */
  | { readonly key: "sessionsEnded"; readonly person: AuditPerson; readonly count: number }
  /**
   * An admin deleted a comment on a closed proposal: in which proposal; `title` `null`
   * when it is not stored or was redacted. Never the comment's text (the log has none).
   */
  | { readonly key: "commentDeleted"; readonly number: number; readonly title: string | null }
  /** Somebody said that a document's text still holds (#571): its key. */
  | { readonly key: "documentConfirmed"; readonly document: string }
  | { readonly key: "documentDrafted"; readonly place: string }
  | {
      readonly key: "processCommentDeleted" | "processCommentReplyDeleted";
      /** The comment's process key (ADR-0044). */
      readonly process: string;
    }
  /** An event whose details are missing (none should be). */
  | {
      readonly key: "interviewInvited" | "interviewCancelled" | "interviewProposalRevoked";
      readonly person: AuditPerson;
      readonly department: string;
    }
  /**
   * An invitation that waits for a person's first sign-in (ADR-0017, 2026-12-10): an Expert
   * created or revoked it (the log has no address), or the person's first sign-in bound it.
   */
  | { readonly key: "pendingInvited" | "pendingRevoked"; readonly department: string }
  | { readonly key: "pendingBound"; readonly person: AuditPerson; readonly department: string }
  /** An invitation mail was queued (ADR-0036, 2026-12-11): to a known account, or an address. */
  | { readonly key: "invitationMailed"; readonly person: AuditPerson; readonly department: string }
  | { readonly key: "invitationMailedAddress"; readonly department: string }
  | { readonly key: "aiSettingsChanged" }
  /** They turned a switch. `aiSwitchedUnseen`: the request did not say what its sender saw (#1047). */
  | {
      readonly key: "aiSwitched" | "aiSwitchedUnseen";
      readonly on: readonly AiSwitch[];
      readonly off: readonly AiSwitch[];
    }
  /** An admin pressed "Verbindung prüfen": the check's outcome; the log has no key. */
  | {
      readonly key: "aiConnectionChecked";
      readonly outcome: NonNullable<AuditEntry["aiCheck"]>["outcome"];
    }
  /**
   * An admin saved, restored (from `restoredFrom`) or reset the interview's project briefing
   * (ADR-0017, 2026-11-16): the version it made; the log has no text.
   */
  | {
      readonly key: "briefingSaved" | "briefingRestored" | "briefingReset";
      readonly version: number;
      readonly restoredFrom: number | null;
    }
  /**
   * The AI made a value stream's review report (ADR-0045): which value stream, on which commit of
   * `main`; the log has no text of it.
   */
  | {
      readonly key: "valueStreamReportMade" | "valueStreamIdeaDrafted";
      readonly valueStream: string;
      readonly commit: string;
    }
  /**
   * An admin scheduled a value stream's AI report weekly on `weekday` (1 Monday … 7 Sunday), or
   * turned the schedule off (#398).
   */
  | {
      readonly key: "valueStreamScheduleSet";
      readonly valueStream: string;
      readonly weekday: number;
    }
  | { readonly key: "valueStreamScheduleOff"; readonly valueStream: string }
  /** An admin pressed "Jetzt spiegeln"; the log has no URL, token or error. */
  | { readonly key: "mirrorSynced" }
  /** The actor signed in: with the local admin's password, or with single sign-on. */
  | { readonly key: "signedInLocal" | "signedInOidc" }
  /** Failed local admin sign-ins of one minute: how many; the log has no name or address. */
  | { readonly key: "signInFailed"; readonly count: number }
  /**
   * The server queued a notification mail (ADR-0036): for whom, about which proposal and what
   * kind; `title` `null` when the proposal is not stored or was redacted. Never the address or
   * the mail's text (the log has none).
   */
  | {
      readonly key: "mailQueued";
      readonly person: AuditPerson;
      readonly kind: MailKind;
      readonly number: number;
      readonly title: string | null;
    }
  /** An admin pressed "Testmail an mich senden" (ADR-0036); the log has no address. */
  | { readonly key: "mailTested" }
  /**
   * A local account changed (ADR-0038): created, reset, disabled, enabled or deleted by an admin,
   * or its password changed by its person (`Own`: the actor is the account). Never a password.
   */
  | {
      readonly key:
        | "localAccountCreated"
        | "localAccountPasswordReset"
        | "localAccountDisabled"
        | "localAccountEnabled"
        | "localAccountDeleted"
        | "localAccountPasswordChanged"
        | "localAccountPasswordChangedOwn";
      readonly person: AuditPerson;
      readonly username: string;
    }
  /**
   * An admin saved, changed, deleted or made the company default a colour profile (ADR-0039):
   * its name as it was. Never its colours (the log has none).
   */
  | {
      readonly key:
        | "colourProfileCreated"
        | "colourProfileUpdated"
        | "colourProfileDeleted"
        | "colourProfileDefault";
      readonly name: string;
    }
  /** An admin switched an area off or on for everybody (ADR-0055). */
  | { readonly key: "areaSwitchedOn" | "areaSwitchedOff"; readonly area: Area }
  /**
   * A process's review status set or removed (#402, ADR-0046): the process by its key (the page
   * names it from `main`), the status before and after (`null` „ohne Status“), and how it came.
   */
  | {
      readonly key: "reviewStatusSet" | "reviewStatusRemoved";
      readonly process: string;
      readonly old: string | null;
      readonly new: string | null;
      readonly channel: AuditEntry["transport"];
    }
  /** A picture deleted for good, an unused one tidied up, or one allowed again (ADR-0049): its hash. */
  | {
      readonly key: "pictureRemoved" | "pictureRemovedUnused" | "pictureAllowed";
      readonly hash: string;
    }
  /** A report of a reader deleted for good (ADR-0052): the place it was about, never its text. */
  | { readonly key: "readerReportDeleted"; readonly place: string }
  | { readonly key: "readerReportHelp" }
  /** What somebody did to a knowledge source (ADR-0053), by its name then and the key of its system. */
  | {
      readonly key: (typeof KNOWLEDGE_WHAT)[KnowledgeAction];
      readonly name: string;
      readonly element: string;
    }
  | { readonly key: "unknown" };

const KNOWLEDGE_WHAT = {
  create: "knowledgeCreate",
  change: "knowledgeChange",
  delete: "knowledgeDelete",
  basis: "knowledgeBasis",
  "ai-yes": "knowledgeAiYes",
  "ai-no": "knowledgeAiNo",
  use: "knowledgeUse",
  refuse: "knowledgeRefuse",
  move: "knowledgeMove",
  "remove-page": "knowledgeRemovePage",
  "read-site": "knowledgeReadSite",
  "update-site": "knowledgeUpdateSite",
  schedule: "knowledgeSchedule",
  "correct-file": "knowledgeCorrectFile",
} as const satisfies Record<KnowledgeAction, string>;

const PICTURE_WHAT = {
  remove: "pictureRemoved",
  "remove-unused": "pictureRemovedUnused",
  allow: "pictureAllowed",
} as const satisfies Record<PictureAction, string>;

const COLOUR_PROFILE_WHAT = {
  create: "colourProfileCreated",
  update: "colourProfileUpdated",
  delete: "colourProfileDeleted",
  default: "colourProfileDefault",
} as const satisfies Record<ColourProfileAction, string>;

const LOCAL_ACCOUNT_WHAT = {
  create: "localAccountCreated",
  "password-reset": "localAccountPasswordReset",
  disable: "localAccountDisabled",
  enable: "localAccountEnabled",
  delete: "localAccountDeleted",
  "password-change": "localAccountPasswordChanged",
} as const satisfies Record<LocalAccountAction, string>;

export function auditWhat(entry: AuditEntry): AuditWhat {
  switch (entry.type) {
    case "ref-update":
      return refWhat(entry);
    case "token-create":
    case "token-revoke": {
      const token = entry.apiToken;
      if (token === null) return { key: "unknown" };
      const own = entry.actor !== null && entry.actor.id === token.owner.id;
      return {
        key: entry.type === "token-create" ? "tokenCreated" : "tokenRevoked",
        token: token.name,
        owner: own ? undefined : auditPerson(token.owner),
      };
    }
    case "role-mapping-create":
    case "role-mapping-delete": {
      const mapping = entry.roleMapping;
      if (mapping === null) return { key: "unknown" };
      return {
        key: entry.type === "role-mapping-create" ? "mappingCreated" : "mappingDeleted",
        group: mapping.group,
        role: mapping.role,
        department: mapping.department,
      };
    }
    case "role-assignment-create":
    case "role-assignment-delete": {
      const assignment = entry.roleAssignment;
      if (assignment === null) return { key: "unknown" };
      return {
        key: entry.type === "role-assignment-create" ? "assignmentCreated" : "assignmentDeleted",
        person: auditPerson(assignment.user),
        role: assignment.role,
        department: assignment.department,
      };
    }
    case "proposal-redact": {
      const { proposal, redaction } = entry;
      if (proposal === null || redaction === null) return { key: "unknown" };
      return {
        key: "proposalRedacted",
        number: proposal.number,
        title: proposal.title,
        fields: redaction.fields,
      };
    }
    case "sessions-end": {
      const { sessions } = entry;
      if (sessions === null) return { key: "unknown" };
      return { key: "sessionsEnded", person: auditPerson(sessions.user), count: sessions.count };
    }
    case "interview-invite":
    case "interview-cancel":
    case "interview-proposal-revoke":
      return entry.interview == null
        ? { key: "unknown" }
        : {
            key:
              entry.type === "interview-invite"
                ? "interviewInvited"
                : entry.type === "interview-cancel"
                  ? "interviewCancelled"
                  : "interviewProposalRevoked",
            person: auditPerson(entry.interview.user),
            department: entry.interview.department,
          };
    case "interview-pending": {
      const pending = entry.pendingInvitation;
      if (pending == null) return { key: "unknown" };
      if (pending.action === "bind")
        return pending.user === null
          ? { key: "unknown" }
          : {
              key: "pendingBound",
              person: auditPerson(pending.user),
              department: pending.department,
            };
      return {
        key: pending.action === "create" ? "pendingInvited" : "pendingRevoked",
        department: pending.department,
      };
    }
    case "interview-mail": {
      const mail = entry.invitationMail;
      if (mail == null) return { key: "unknown" };
      return mail.user === null
        ? { key: "invitationMailedAddress", department: mail.department }
        : {
            key: "invitationMailed",
            person: auditPerson(mail.user),
            department: mail.department,
          };
    }
    case "ai-settings-change":
      return entry.aiSwitches == null
        ? { key: "aiSettingsChanged" }
        : {
            key: entry.aiSwitches.unseen ? "aiSwitchedUnseen" : "aiSwitched",
            ...{ on: entry.aiSwitches.on, off: entry.aiSwitches.off },
          };
    case "ai-connection-check":
      return entry.aiCheck == null
        ? { key: "unknown" }
        : { key: "aiConnectionChecked", outcome: entry.aiCheck.outcome };
    case "interview-briefing-change": {
      const { briefing } = entry;
      if (briefing == null) return { key: "unknown" };
      return {
        key:
          briefing.action === "save"
            ? "briefingSaved"
            : briefing.action === "restore"
              ? "briefingRestored"
              : "briefingReset",
        version: briefing.version,
        restoredFrom: briefing.restoredFrom,
      };
    }
    case "mirror-sync":
      return { key: "mirrorSynced" };
    case "value-stream-report":
      return entry.valueStreamReport == null
        ? { key: "unknown" }
        : {
            key: "valueStreamReportMade",
            valueStream: entry.valueStreamReport.valueStream,
            commit: entry.valueStreamReport.commit,
          };
    case "value-stream-idea-draft":
      return entry.valueStreamIdeaDraft == null
        ? { key: "unknown" }
        : { key: "valueStreamIdeaDrafted", ...entry.valueStreamIdeaDraft };
    case "value-stream-report-schedule": {
      const schedule = entry.valueStreamReportSchedule;
      if (schedule == null) return { key: "unknown" };
      return schedule.weekday === null
        ? { key: "valueStreamScheduleOff", valueStream: schedule.valueStream }
        : {
            key: "valueStreamScheduleSet",
            valueStream: schedule.valueStream,
            weekday: schedule.weekday,
          };
    }
    case "login":
      if (entry.login == null) return { key: "unknown" };
      return { key: entry.login.method === "local" ? "signedInLocal" : "signedInOidc" };
    case "login-failed":
      return entry.login == null
        ? { key: "unknown" }
        : { key: "signInFailed", count: entry.login.count };
    case "mail-test":
      return { key: "mailTested" };
    case "mail-queue": {
      const { proposal, mail } = entry;
      if (proposal === null || mail == null) return { key: "unknown" };
      return {
        key: "mailQueued",
        person: auditPerson(mail.user),
        kind: mail.kind,
        number: proposal.number,
        title: proposal.title,
      };
    }
    case "process-comment-delete":
      return entry.processComment == null
        ? { key: "unknown" }
        : {
            key:
              entry.processComment.reply === null
                ? "processCommentDeleted"
                : "processCommentReplyDeleted",
            process: entry.processComment.process,
          };
    case "process-review-status": {
      const change = entry.reviewStatus;
      if (change == null) return { key: "unknown" };
      return {
        key: change.new === null ? "reviewStatusRemoved" : "reviewStatusSet",
        process: change.process,
        old: change.old,
        new: change.new,
        channel: entry.transport,
      };
    }
    case "document-confirmation":
      return entry.documentConfirmation == null
        ? { key: "unknown" }
        : { key: "documentConfirmed", document: entry.documentConfirmation.document };
    case "document-draft":
      return entry.documentDraft == null
        ? { key: "unknown" }
        : {
            key: "documentDrafted",
            place: [entry.documentDraft.element, entry.documentDraft.step]
              .filter((part) => part !== null)
              .join(" · "),
          };
    case "knowledge-source": {
      const source = entry.knowledgeSource;
      return source == null
        ? { key: "unknown" }
        : { key: KNOWLEDGE_WHAT[source.action], name: source.name, element: source.element };
    }
    case "reader-report-help":
      return { key: "readerReportHelp" };
    case "reader-report-delete":
      return entry.readerReport == null
        ? { key: "unknown" }
        : {
            key: "readerReportDeleted",
            place: [entry.readerReport.element, entry.readerReport.step]
              .filter((part) => part !== null)
              .join(" · "),
          };
    case "picture":
      return entry.picture == null
        ? { key: "unknown" }
        : { key: PICTURE_WHAT[entry.picture.action], hash: shortHash(entry.picture.hash) };
    case "area-switch":
      return entry.areaSwitch == null
        ? { key: "unknown" }
        : {
            key: entry.areaSwitch.on ? "areaSwitchedOn" : "areaSwitchedOff",
            area: entry.areaSwitch.area,
          };
    case "colour-profile":
      return entry.colourProfile == null
        ? { key: "unknown" }
        : {
            key: COLOUR_PROFILE_WHAT[entry.colourProfile.action],
            name: entry.colourProfile.name,
          };
    case "local-account": {
      const { account } = entry;
      if (account == null) return { key: "unknown" };
      const own = account.action === "password-change" && entry.actor?.id === account.user.id;
      return {
        key: own ? "localAccountPasswordChangedOwn" : LOCAL_ACCOUNT_WHAT[account.action],
        person: auditPerson(account.user),
        username: account.username,
      };
    }
    case "proposal-edit": {
      const { proposal, edit } = entry;
      if (proposal === null || edit == null) return { key: "unknown" };
      return {
        key: "proposalEdited",
        number: proposal.number,
        title: proposal.title,
        fields: edit.fields,
      };
    }
    case "comment-delete": {
      const { proposal, comment } = entry;
      if (proposal === null || comment === null) return { key: "unknown" };
      return { key: "commentDeleted", number: proposal.number, title: proposal.title };
    }
  }
}

function refWhat(entry: AuditEntry): AuditWhat {
  const ref = entry.ref;
  if (ref === null) return { key: "unknown" };
  const change = entry.old === null ? "Created" : entry.new === null ? "Deleted" : "Changed";
  const proposal = entry.proposal;
  if (proposal !== null && refKind(ref) === "proposal") {
    return { key: `proposal${change}`, number: proposal.number, title: proposal.title };
  }
  if (proposal !== null && change === "Changed") {
    return { key: "proposalMerged", number: proposal.number, title: proposal.title, ref };
  }
  return { key: `ref${change}`, ref };
}

/**
 * STAND of a ref update: the ref (linked while it exists), the commit before (`null`: the ref was
 * created, "neu") and after (`null`: deleted). `undefined` for the other events ("–"). The ref
 * exists while `refs`, the names of the refs there are now, lists it: a proposal's branch is gone
 * once the proposal is closed, a scenario once deleted, though the events before still name it.
 * Without the list (loading, failed) the event alone decides: not after it deleted the ref.
 */
export interface AuditCommits {
  readonly ref: string;
  readonly exists: boolean;
  readonly old: string | null;
  readonly new: string | null;
  /** A review status change (#402): its one commit, no `old → new`. */
  readonly single?: true;
}

export function auditCommits(
  entry: AuditEntry,
  refs?: ReadonlySet<string>,
): AuditCommits | undefined {
  if (entry.type === "process-review-status" && entry.ref !== null && entry.new !== null) {
    const exists = refs === undefined || refs.has(entry.ref);
    return { ref: entry.ref, exists, old: null, new: entry.new, single: true };
  }
  if (entry.type !== "ref-update" || entry.ref === null) return undefined;
  const exists = entry.new !== null && (refs === undefined || refs.has(entry.ref));
  return { ref: entry.ref, exists, old: entry.old, new: entry.new };
}

/** The changed paths of a ref update ("3 Dateien") and how many were not stored ("und 14 weitere"). */
export function auditPaths(entry: AuditEntry): {
  readonly paths: readonly string[];
  readonly total: number;
  readonly more: number;
} {
  return {
    paths: entry.paths,
    total: entry.pathCount,
    more: Math.max(0, entry.pathCount - entry.paths.length),
  };
}
