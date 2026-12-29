import type { UiLocale, ValueStreamReportRunReason } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { and, asc, eq, gt, isNull, lt } from "drizzle-orm";
import { readAreasOff } from "../areas/areas.ts";
import { loadAuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import { userPreferences, users, valueStreamReportMails } from "../db/schema.ts";
import { deliverAll, isDue, MAIL_BATCH, type MailDelivery, type WaitingMail } from "./delivery.ts";
import { accountsWithRole, isMailAddress } from "./recipients.ts";
import {
  type RenderedMail,
  type ReportSkipReason,
  renderValueStreamReportAvailable,
  renderValueStreamReportSkipped,
} from "./texts.ts";

// The mails of the scheduled value stream reports (#398, ADR-0036 update 2026-12-12): who gets
// them, checked when queued and again when sent. Nothing of the report's text: the stream's name,
// the score and its change, and the link.

/** What a scheduled report mail is about. */
export type ValueStreamReportMailKind = "report-available" | "report-skipped";

/** A skip mail goes to a person at most once in this window. */
export const REPORT_SKIP_MAIL_WINDOW_MS = 7 * 24 * 60 * 60_000;
/** A sent row is kept this long: the mark of the last skip mail. */
export const REPORT_MAIL_KEEP_MS = 8 * 24 * 60 * 60_000;

/** The role a kind needs: Experts and admins hear of a report, admins of a skipped one. */
function roleOf(kind: ValueStreamReportMailKind): "expert" | "admin" {
  return kind === "report-available" ? "expert" : "admin";
}

/** A person a scheduled report mail may go to. */
export interface ReportMailRecipient {
  readonly userId: string;
  /** From sign-in. Used for the mail only: never logged, audited or answered. */
  readonly address: string;
  readonly displayName: string | null;
  readonly locale: UiLocale | null;
}

/**
 * Whether `userId` may get a mail of `kind`: an address from sign-in, mails not paused (the
 * leaver step), the switch „Aktivitäten“ (`mail_activity`) not off, and the role: Expert or admin
 * for `report-available`, admin for `report-skipped`. `null`: no mail.
 */
export async function reportMailRecipient(
  db: Database,
  userId: string,
  kind: ValueStreamReportMailKind,
): Promise<ReportMailRecipient | null> {
  const [user] = await db
    .select({
      email: users.email,
      mailPaused: users.mailPaused,
      displayName: users.displayName,
      locale: userPreferences.locale,
      mailActivity: userPreferences.mailActivity,
    })
    .from(users)
    .leftJoin(userPreferences, eq(userPreferences.userId, users.id))
    .where(eq(users.id, userId));
  if (!user || user.mailPaused || !isMailAddress(user.email)) return null;
  if (user.mailActivity === false) return null;
  const auth = await loadAuthContext(db, userId, "session");
  if (auth.role === null || !hasRole(auth.role, roleOf(kind))) return null;
  return {
    userId,
    address: user.email,
    displayName: user.displayName,
    locale: user.locale ?? null,
  };
}

/** The people a kind's mail goes to now, by id. */
export async function reportMailRecipients(
  db: Database,
  kind: ValueStreamReportMailKind,
): Promise<string[]> {
  const candidates = await accountsWithRole(
    db,
    kind === "report-available" ? ["expert", "admin"] : ["admin"],
  );
  const kept: string[] = [];
  for (const userId of candidates)
    if ((await reportMailRecipient(db, userId, kind)) !== null) kept.push(userId);
  return kept;
}

/** Queues `report-available` for every Expert and admin who may get it; answers how many. */
export async function queueReportAvailable(
  db: Database,
  report: {
    readonly reportId: string;
    readonly valueStream: string;
    readonly valueStreamName: string;
    readonly score: number | null;
    readonly previousScore: number | null;
  },
  now: Date,
): Promise<number> {
  const recipients = await reportMailRecipients(db, "report-available");
  if (recipients.length === 0) return 0;
  await db.insert(valueStreamReportMails).values(
    recipients.map((userId) => ({
      kind: "report-available" as const,
      userId,
      valueStream: report.valueStream,
      valueStreamName: report.valueStreamName,
      reportId: report.reportId,
      score: report.score,
      previousScore: report.previousScore,
      createdAt: now,
    })),
  );
  return recipients.length;
}

/**
 * Queues `report-skipped` for every admin who may get it and has had none queued within
 * {@link REPORT_SKIP_MAIL_WINDOW_MS}: at most one a week per person. Answers how many.
 */
export async function queueReportSkipped(
  db: Database,
  skip: {
    readonly valueStream: string;
    readonly valueStreamName: string;
    readonly reason: ValueStreamReportRunReason;
  },
  now: Date,
): Promise<number> {
  let queued = 0;
  const since = new Date(now.getTime() - REPORT_SKIP_MAIL_WINDOW_MS);
  for (const userId of await reportMailRecipients(db, "report-skipped")) {
    const [recent] = await db
      .select({ id: valueStreamReportMails.id })
      .from(valueStreamReportMails)
      .where(
        and(
          eq(valueStreamReportMails.userId, userId),
          eq(valueStreamReportMails.kind, "report-skipped"),
          gt(valueStreamReportMails.createdAt, since),
        ),
      )
      .limit(1);
    if (recent !== undefined) continue;
    await db.insert(valueStreamReportMails).values({
      kind: "report-skipped",
      userId,
      valueStream: skip.valueStream,
      valueStreamName: skip.valueStreamName,
      reason: skip.reason,
      createdAt: now,
    });
    queued += 1;
  }
  return queued;
}

type ReportMailRow = typeof valueStreamReportMails.$inferSelect;

/**
 * Sends the due mails of the scheduled value stream reports, one per row, oldest first: the
 * recipient is read again (role, address, pause, the activity switch); a row that no longer
 * qualifies is deleted. A sent row stays {@link REPORT_MAIL_KEEP_MS} as the mark of the last skip
 * mail; an unsent one is dropped after the drop limit. Answers how many were sent.
 */
export async function deliverReportMails(delivery: MailDelivery): Promise<number> {
  const { db, log } = delivery;
  const now = delivery.now();
  await db
    .delete(valueStreamReportMails)
    .where(lt(valueStreamReportMails.sentAt, new Date(now.getTime() - REPORT_MAIL_KEEP_MS)));
  const dropped = await db
    .delete(valueStreamReportMails)
    .where(
      and(
        isNull(valueStreamReportMails.sentAt),
        lt(valueStreamReportMails.createdAt, new Date(now.getTime() - delivery.dropAfterMs)),
      ),
    )
    .returning({
      userId: valueStreamReportMails.userId,
      kind: valueStreamReportMails.kind,
      valueStream: valueStreamReportMails.valueStream,
    });
  for (const row of dropped) log.warn(row, "value stream report mail dropped after 24 hours");
  // The link would lead to a page that is switched off (ADR-0055). They wait, and are dropped as others that cannot be sent.
  if ((await readAreasOff(db)).includes("valueStreams")) return 0;
  const due = await db
    .select({ id: valueStreamReportMails.id })
    .from(valueStreamReportMails)
    .where(
      and(isNull(valueStreamReportMails.sentAt), isDue(valueStreamReportMails.nextAttemptAt, now)),
    )
    .orderBy(asc(valueStreamReportMails.id))
    .limit(MAIL_BATCH);
  return deliverAll(
    delivery,
    due.map(({ id }) => reportMail(delivery, id)),
  );
}

function reportMail(delivery: MailDelivery, id: number): WaitingMail<ReportMailRow> {
  const { db } = delivery;
  const thisRow = eq(valueStreamReportMails.id, id);
  return {
    name: "report mail",
    failedMessage: "report mail failed",
    claim: (now, until) =>
      db
        .update(valueStreamReportMails)
        .set({ nextAttemptAt: until })
        .where(
          and(
            thisRow,
            isNull(valueStreamReportMails.sentAt),
            isDue(valueStreamReportMails.nextAttemptAt, now),
          ),
        )
        .returning(),
    async prepare(rows) {
      const [row] = rows;
      const recipient =
        row === undefined ? null : await reportMailRecipient(db, row.userId, row.kind);
      if (row === undefined || recipient === null) {
        await db.delete(valueStreamReportMails).where(thisRow);
        return null;
      }
      const mail = renderReportMail(delivery, row, {
        locale: await delivery.localeOf(recipient.locale),
        recipient: recipient.displayName,
      });
      // Log lines name the kind, the value stream and the user id, never the address.
      const ids = { kind: row.kind, valueStream: row.valueStream, userId: row.userId };
      return { rows, to: recipient.address, mail, ids };
    },
    retry: (_rows, failure) => db.update(valueStreamReportMails).set(failure).where(thisRow),
    sent: (_rows, at) =>
      db.update(valueStreamReportMails).set({ sentAt: at, nextAttemptAt: null }).where(thisRow),
  };
}

function renderReportMail(
  { baseUrl, product }: MailDelivery,
  row: ReportMailRow,
  to: { readonly locale: Locale; readonly recipient: string | null },
): RenderedMail {
  const shared = {
    ...to,
    product,
    name: row.valueStreamName,
    settingsUrl: `${baseUrl}/account/notifications`,
  };
  if (row.kind === "report-skipped")
    return renderValueStreamReportSkipped({
      ...shared,
      reason: (row.reason ?? "month") as ReportSkipReason,
      url: `${baseUrl}/admin/ai-settings`,
    });
  // The process map with the maturity panel open on the report (`report=`, #399).
  const stream = encodeURIComponent(row.valueStream.slice(row.valueStream.indexOf(":") + 1));
  const report = row.reportId === null ? "" : `&report=${row.reportId}`;
  return renderValueStreamReportAvailable({
    ...shared,
    score: row.score,
    previousScore: row.previousScore,
    url: `${baseUrl}/r/main/process?stream=${stream}${report}`,
  });
}
