import { INTERVIEW_FOCUS_AREAS, type InterviewFocusArea } from "@c4visual/api-contract";
import { getResources, type Locale } from "@c4visual/i18n";
import { and, asc, eq, lt } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import {
  interviewInvitationMails,
  interviewPendingInvitations,
  interviews,
  userPreferences,
  users,
} from "../db/schema.ts";
import { deliverAll, isDue, MAIL_BATCH, type MailDelivery, type WaitingMail } from "./delivery.ts";
import { isMailAddress } from "./recipients.ts";
import { renderInvitation } from "./texts.ts";

// The mails of interview invitations (ADR-0036, update 2026-12-11): one per invitation an Expert
// or admin made. No address and no text are stored: the recipient is read from the invitation when
// the mail goes out.

type InvitationMailRow = typeof interviewInvitationMails.$inferSelect;

/** The invitation a mail is about: a known account's (`interviewId`) or a pending one. */
export interface QueuedInvitation {
  readonly interviewId?: string;
  readonly pendingId?: string;
  readonly departmentName: string;
}

/** Queues the mail of an invitation, once; answers whether it was queued. */
export async function queueInvitationMail(
  db: Database,
  invitation: QueuedInvitation,
  now: Date,
): Promise<boolean> {
  const inserted = await db
    .insert(interviewInvitationMails)
    .values({
      interviewId: invitation.interviewId ?? null,
      pendingId: invitation.pendingId ?? null,
      departmentName: invitation.departmentName,
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: interviewInvitationMails.id });
  return inserted.length > 0;
}

/**
 * Sends the invitation mails that are due, one per invitation, as long as the invitation still
 * waits: a known account's while it is `invited`, unexpired, with an address and not paused; a
 * pending one while unexpired. A row whose invitation no longer qualifies is deleted; a sent row
 * too. A row still unsent 24 hours after it was queued is dropped. Answers how many were sent.
 */
export async function deliverInvitationMails(delivery: MailDelivery): Promise<number> {
  const { db, log } = delivery;
  const now = delivery.now();
  const dropped = await db
    .delete(interviewInvitationMails)
    .where(lt(interviewInvitationMails.createdAt, new Date(now.getTime() - delivery.dropAfterMs)))
    .returning({
      interviewId: interviewInvitationMails.interviewId,
      pendingId: interviewInvitationMails.pendingId,
    });
  for (const row of dropped) log.warn(row, "invitation mail dropped after 24 hours");
  const due = await db
    .select({ id: interviewInvitationMails.id })
    .from(interviewInvitationMails)
    .where(isDue(interviewInvitationMails.nextAttemptAt, now))
    .orderBy(asc(interviewInvitationMails.id))
    .limit(MAIL_BATCH);
  return deliverAll(
    delivery,
    due.map(({ id }) => invitationMail(delivery, id)),
  );
}

function invitationMail(delivery: MailDelivery, id: number): WaitingMail<InvitationMailRow> {
  const { db } = delivery;
  const thisRow = eq(interviewInvitationMails.id, id);
  const remove = () => db.delete(interviewInvitationMails).where(thisRow);
  return {
    name: "invitation mail",
    failedMessage: "invitation mail failed",
    claim: (now, until) =>
      db
        .update(interviewInvitationMails)
        .set({ nextAttemptAt: until })
        .where(and(thisRow, isDue(interviewInvitationMails.nextAttemptAt, now)))
        .returning(),
    async prepare(rows, now) {
      const [row] = rows;
      const recipient = row === undefined ? null : await invitationRecipient(db, row, now);
      if (row === undefined || recipient === null) {
        await remove();
        return null;
      }
      const locale = await delivery.localeOf(recipient.locale);
      const labels = getResources(locale, "ui").interview.focus.area;
      const mail = renderInvitation({
        locale,
        product: delivery.product,
        recipient: recipient.displayName,
        inviter: recipient.inviter,
        department: row.departmentName,
        expiresAt: recipient.expiresAt,
        focusAreas: INTERVIEW_FOCUS_AREAS.filter((area) => recipient.focusAreas.includes(area)).map(
          (area: InterviewFocusArea) => labels[area],
        ),
        note: recipient.focusNote,
        url: `${delivery.baseUrl}/interviews`,
      });
      // Log lines name the invitation, never the address.
      const ids = { interviewId: row.interviewId, pendingId: row.pendingId };
      return { rows, to: recipient.address, mail, ids };
    },
    retry: (_rows, failure) => db.update(interviewInvitationMails).set(failure).where(thisRow),
    sent: remove,
  };
}

/** Who an invitation mail goes to, read when it goes out; `null`: it no longer qualifies. */
async function invitationRecipient(
  db: Database,
  row: InvitationMailRow,
  now: Date,
): Promise<{
  readonly address: string;
  readonly displayName: string | null;
  readonly locale: Locale | null;
  readonly inviter: string | null;
  readonly expiresAt: Date;
  readonly focusAreas: readonly string[];
  readonly focusNote: string | null;
} | null> {
  const inviterName = async (id: string | null) => {
    if (id === null) return null;
    const [inviter] = await db
      .select({ displayName: users.displayName })
      .from(users)
      .where(eq(users.id, id));
    return inviter?.displayName ?? null;
  };
  if (row.pendingId !== null) {
    const [pending] = await db
      .select()
      .from(interviewPendingInvitations)
      .where(eq(interviewPendingInvitations.id, row.pendingId));
    if (!pending || pending.expiresAt <= now || !isMailAddress(pending.email)) return null;
    return {
      address: pending.email,
      displayName: null,
      // Nobody has chosen a language yet: the installation's.
      locale: null,
      inviter: await inviterName(pending.invitedBy),
      expiresAt: pending.expiresAt,
      focusAreas: pending.focusAreas,
      focusNote: pending.focusNote,
    };
  }
  if (row.interviewId === null) return null;
  const [invited] = await db
    .select({
      interview: interviews,
      email: users.email,
      displayName: users.displayName,
      mailPaused: users.mailPaused,
      locale: userPreferences.locale,
    })
    .from(interviews)
    .innerJoin(users, eq(users.id, interviews.userId))
    .leftJoin(userPreferences, eq(userPreferences.userId, interviews.userId))
    .where(eq(interviews.id, row.interviewId));
  if (!invited) return null;
  const waiting = invited.interview.status === "invited" && invited.interview.expiresAt > now;
  if (!waiting || invited.mailPaused || !isMailAddress(invited.email)) return null;
  return {
    address: invited.email,
    displayName: invited.displayName,
    locale: invited.locale ?? null,
    inviter: await inviterName(invited.interview.invitedBy),
    expiresAt: invited.interview.expiresAt,
    focusAreas: invited.interview.focusAreas,
    focusNote: invited.interview.focusNote,
  };
}
