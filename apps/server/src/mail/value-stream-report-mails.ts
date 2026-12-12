import type { UiLocale, ValueStreamReportRunReason } from "@c4visual/api-contract";
import { and, eq, gt } from "drizzle-orm";
import { loadAuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import { userPreferences, users, valueStreamReportMails } from "../db/schema.ts";
import { accountsWithRole, isMailAddress } from "./recipients.ts";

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
