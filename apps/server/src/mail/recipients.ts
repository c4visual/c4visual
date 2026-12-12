import { type MailKind, mailTopicOf, type UiLocale } from "@c4visual/api-contract";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { loadAuthContext } from "../auth/grants.ts";
import { authorizeChange, principalFromAuth } from "../auth/permissions.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import {
  interviewSessions,
  interviews,
  proposalComments,
  proposalEvents,
  roleAssignments,
  roleMappings,
  userPreferences,
  users,
} from "../db/schema.ts";
import { proposalReviewUrl } from "../mcp/context.ts";
import type { ProposalRow } from "../proposals/store.ts";
import type { MailReason } from "./texts.ts";

// Who gets which notification (ADR-0036 "Who gets what"). Two steps: `candidatesOf` names the
// people an event concerns, `recipientOf` decides for one of them whether a mail may go out. The
// second runs when the event is queued and again right before the mail is sent, so a role, a
// switch or the proposal's status that changed in between counts.

/** A `proposal_events` row as the notifications read it. */
export interface NotifiedEvent {
  readonly type: string;
  /** Who did it; `null`: the server (the startup reconcile). */
  readonly actor: string | null;
  readonly data: Record<string, unknown>;
}

/** One notification an event asks for: for whom, about what, and the comment it is about. */
export interface Candidate {
  readonly userId: string;
  readonly kind: MailKind;
  readonly comment: number | null;
}

type ProposalFacts = Pick<
  ProposalRow,
  "number" | "createdBy" | "targetRef" | "origin" | "originRef" | "status"
>;

/** The comment a `commented` event names (`CommentId`: the row id as decimal text). */
function commentOf(data: Record<string, unknown>): number | null {
  const id = data.comment;
  return typeof id === "string" && /^[1-9][0-9]{0,14}$/.test(id) ? Number(id) : null;
}

/** Every account whose effective role is Expert or admin: the reviewers. */
export async function reviewers(db: Database): Promise<string[]> {
  return accountsWithRole(db, ["expert", "admin"]);
}

/** Every account with a direct or mapped role among `roles`, by id. */
export async function accountsWithRole(
  db: Database,
  roles: readonly ("expert" | "admin")[],
): Promise<string[]> {
  const list = sql.join(
    roles.map((role) => sql`${role}`),
    sql`, `,
  );
  const rows = await db
    .select({ id: users.id })
    .from(users)
    .where(
      sql`exists (select 1 from ${roleAssignments} where ${roleAssignments.userId} = ${users.id} and ${roleAssignments.role} in (${list})) or exists (select 1 from ${roleMappings} where ${roleMappings.idpGroup} = any(${users.groups}) and ${roleMappings.role} in (${list}))`,
    )
    .orderBy(users.id);
  return rows.map((row) => row.id);
}

/** Everyone who asked a Rückfrage on the proposal that still stands (not deleted). */
async function askers(db: Database, number: number, except: string): Promise<string[]> {
  const rows = await db
    .selectDistinct({ author: proposalComments.author })
    .from(proposalComments)
    .where(
      and(
        eq(proposalComments.number, number),
        eq(proposalComments.requestsChanges, true),
        isNull(proposalComments.deletedAt),
        ne(proposalComments.author, except),
      ),
    )
    .orderBy(proposalComments.author);
  return rows.map((row) => row.author);
}

/**
 * The people a timeline event concerns, never the one who did it:
 *
 * - `created`: the reviewers (Experts and admins) → `review-requested`;
 * - `commented` by someone else: the author → `changes-requested` (a Rückfrage) or `commented`;
 * - `commented` by the author: everyone who asked a Rückfrage → `author-replied`;
 * - `merged`, `declined`, and `refreshed` by someone else: the author.
 *
 * Every other event (a commit, a restarted review, a withdrawal, the reconcile) mails nobody.
 */
export async function candidatesOf(
  db: Database,
  event: NotifiedEvent,
  proposal: ProposalFacts,
): Promise<Candidate[]> {
  const author = proposal.createdBy;
  const byAuthor = event.actor === author;
  switch (event.type) {
    case "created":
      return (await reviewers(db))
        .filter((userId) => userId !== event.actor)
        .map((userId) => ({ userId, kind: "review-requested", comment: null }));
    case "commented": {
      const comment = commentOf(event.data);
      if (!byAuthor) {
        const kind = event.data.requestsChanges === true ? "changes-requested" : "commented";
        return [{ userId: author, kind, comment }];
      }
      return (await askers(db, proposal.number, author)).map((userId) => ({
        userId,
        kind: "author-replied",
        comment,
      }));
    }
    case "merged":
    case "declined":
    case "refreshed":
      return byAuthor ? [] : [{ userId: author, kind: event.type, comment: null }];
    default:
      return [];
  }
}

/** A person a mail may go to, with what the mail needs. */
export interface Recipient {
  readonly userId: string;
  /** From sign-in (`users.email`). Used for the mail only: never logged, audited or answered. */
  readonly address: string;
  readonly displayName: string | null;
  /** The language stored with the preferences; `null`: none chosen. */
  readonly locale: UiLocale | null;
  /** Where the mail's one link goes. */
  readonly url: string;
  /**
   * Konto → "Benachrichtigungen", where they turn the mails off: `/account/notifications`, or for
   * an account without a role (whose `/account` shows no page) `/interviews/notifications`.
   */
  readonly settingsUrl: string;
  readonly reason: MailReason;
}

/** A plausible address: one `@` with something on both sides, no spaces or line breaks. */
export function isMailAddress(value: string | null | undefined): value is string {
  return typeof value === "string" && /^[^\s<>@]+@[^\s<>@]+$/.test(value) && value.length <= 254;
}

/**
 * The part of a participant's proposal access that the proposal itself decides
 * (`interviewProposalCondition` in `ai/proposal-access.ts`): open, and no close under way.
 */
async function participantMayOpen(db: Database, proposal: ProposalFacts): Promise<boolean> {
  if (proposal.status !== "open") return false;
  const [closing] = await db
    .select({ id: proposalEvents.id })
    .from(proposalEvents)
    .where(and(eq(proposalEvents.number, proposal.number), eq(proposalEvents.type, "close_intent")))
    .limit(1);
  return closing === undefined;
}

/**
 * Whether `userId` may get a mail of `kind` about `proposal`, and where its link goes. `null`:
 * no mail. The rules (ADR-0036):
 *
 * - an email address from sign-in;
 * - the mails are not paused: an admin ended the account's sessions (the leaver step) and it has
 *   not signed in since (`users.mail_paused`). A role from an IdP group mapping lives on in the
 *   groups stored at the last sign-in, so the role alone does not say that a leaver left;
 * - the kind's switch of Konto → "Benachrichtigungen" is not off;
 * - they may open the proposal: with a role, by `authorizeChange` (`read` on the target) → the
 *   review page; without one, as the participant of the interview the proposal came from, while
 *   that access is not revoked and the proposal is open with no close under way (the rule of
 *   `ai/proposal-access.ts`) → the interview's proposal page;
 * - a review request (`review-requested`) goes only to who is still an Expert or admin, and only
 *   while the proposal is open: nobody is asked to review what was merged, declined or withdrawn
 *   meanwhile;
 * - the author of an interview's proposal gets the Rückfrage mail only, and only when they agreed
 *   to it beside the interview's data notice (`interviews.mail_notifications`).
 */
export async function recipientOf(
  db: Database,
  publicUrl: string,
  userId: string,
  proposal: ProposalFacts,
  kind: MailKind,
): Promise<Recipient | null> {
  const [user] = await db
    .select({
      email: users.email,
      mailPaused: users.mailPaused,
      displayName: users.displayName,
      locale: userPreferences.locale,
      mailReview: userPreferences.mailReview,
      mailActivity: userPreferences.mailActivity,
    })
    .from(users)
    .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
    .where(eq(users.id, userId));
  if (!user || user.mailPaused || !isMailAddress(user.email)) return null;
  const topic = mailTopicOf(kind);
  if ((topic === "review" ? user.mailReview : user.mailActivity) === false) return null;

  const isAuthor = proposal.createdBy === userId;
  const fromInterview = proposal.origin === "interview" && proposal.originRef !== null;
  let interview:
    | { readonly id: string; readonly consent: boolean; readonly access: boolean }
    | undefined;
  if (isAuthor && fromInterview) {
    const [row] = await db
      .select({
        id: interviews.id,
        consent: interviews.mailNotifications,
        status: interviews.status,
        proposalNumber: interviewSessions.proposalNumber,
        revokedAt: interviewSessions.proposalAccessRevokedAt,
      })
      .from(interviews)
      .leftJoin(interviewSessions, eq(interviewSessions.interviewId, interviews.id))
      .where(
        and(sql`${interviews.id}::text = ${proposal.originRef}`, eq(interviews.userId, userId)),
      );
    // No such interview of theirs: nothing says they agreed.
    if (!row) return null;
    interview = {
      id: row.id,
      consent: row.consent,
      access:
        row.status === "submitted" &&
        row.proposalNumber === proposal.number &&
        row.revokedAt === null,
    };
    if (kind !== "changes-requested" || !interview.consent) return null;
  }

  const auth = await loadAuthContext(db, userId, "session");
  if (kind === "review-requested") {
    if (auth.role === null || !hasRole(auth.role, "expert") || proposal.status !== "open") {
      return null;
    }
  }
  const reads =
    auth.role !== null &&
    authorizeChange(principalFromAuth(auth, "rest"), {
      action: "read",
      target: proposal.targetRef,
      paths: [],
      transport: "rest",
    }).allowed;
  const base = publicUrl.replace(/\/+$/, "");
  let url: string;
  if (reads) url = proposalReviewUrl(publicUrl, proposal.targetRef, proposal.number);
  else if (interview?.access && (await participantMayOpen(db, proposal))) {
    url = `${base}/interviews/${interview.id}/proposal`;
  } else return null;

  return {
    userId,
    address: user.email,
    displayName: user.displayName,
    locale: user.locale,
    url,
    settingsUrl: `${base}${auth.role === null ? "/interviews" : "/account"}/notifications`,
    reason: interview ? "interview" : isAuthor ? "activity" : "review",
  };
}
