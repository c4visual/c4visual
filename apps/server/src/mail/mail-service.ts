import {
  INTERVIEW_FOCUS_AREAS,
  type InterviewFocusArea,
  MAIL_VARIABLES,
  type MailKind,
  type MailRequiredVariable,
  type MailState,
  type ValueStreamReportRunReason,
} from "@c4visual/api-contract";
import { getResources, type Locale } from "@c4visual/i18n";
import { and, asc, eq, gt, inArray, isNull, lt, lte, notExists, or, sql } from "drizzle-orm";
import type { MailConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import {
  interviewInvitationMails,
  interviewPendingInvitations,
  interviewSubmissionAttempts,
  interviews,
  mailCursor,
  mailOutbox,
  mailScannedEvents,
  proposalComments,
  proposalEvents,
  proposals,
  userPreferences,
  users,
  valueStreamReportMails,
} from "../db/schema.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { candidatesOf, isMailAddress, recipientOf } from "./recipients.ts";
import {
  type DigestItem,
  type ReportSkipReason,
  renderDigest,
  renderInvitation,
  renderTestMail,
  renderValueStreamReportAvailable,
  renderValueStreamReportSkipped,
} from "./texts.ts";
import { type MailTransport, sanitizeMailError, smtpTransport } from "./transport.ts";
import {
  queueReportAvailable,
  queueReportSkipped,
  REPORT_MAIL_KEEP_MS,
  reportMailRecipient,
} from "./value-stream-report-mails.ts";

/** Events of one proposal for one person within this window become one mail (ADR-0036). */
export const MAIL_DIGEST_MS = 10 * 60_000;
/** How often the timeline is read and due mails are sent. */
export const MAIL_POLL_MS = 30_000;
/** A notification is dropped this long after it was due (ADR-0036: retried for 24 hours). */
export const MAIL_DROP_AFTER_MS = 24 * 60 * 60_000;
/** The wait after a first failed delivery; it doubles per failure, up to {@link MAIL_RETRY_MAX_MS}. */
export const MAIL_RETRY_MS = 60_000;
export const MAIL_RETRY_MAX_MS = 60 * 60_000;
/** An event younger than this is left for a later round, with the rest of its transaction. */
export const MAIL_SETTLE_MS = 2_000;
/** How long a delivery holds its rows; a crashed delivery's rows are due again after it. */
const CLAIM_MS = 2 * 60_000;
/** Events read and mails sent per round at most; the next round takes the rest. */
const BATCH = 200;

interface MailLog {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface MailServiceOptions {
  readonly config: MailConfig;
  /** `C4V_PUBLIC_URL`: what the links in the mails start with. */
  readonly publicUrl: string;
  /** The company's name (`C4V_BRAND_NAME`); `null`: "C4visual". */
  readonly product: string | null;
  readonly db: Database;
  readonly log: MailLog;
  readonly recordAudit: RecordAudit;
  /** `defaultLocale` of `c4visual.json` on `main`: the language of a person who chose none. */
  readonly workspaceLocale: () => Promise<Locale | undefined>;
  /** Default: SMTP as configured ({@link smtpTransport}). */
  readonly transport?: MailTransport;
  readonly now?: () => Date;
  readonly digestMs?: number;
  readonly pollMs?: number;
  readonly settleMs?: number;
  readonly retryMs?: number;
  readonly dropAfterMs?: number;
}

/** What `MailService.status` reports (Administration → "E-Mail"). Never a credential or address. */
export interface MailStatus {
  readonly state: MailState;
  readonly configured: { readonly url: boolean; readonly from: boolean };
  readonly missing: readonly MailRequiredVariable[];
  /** `host:port` of the SMTP server; `null`: unset. */
  readonly host: string | null;
  readonly from: string | null;
  readonly publicUrl: string;
  /** Notifications waiting in the outbox. */
  readonly queued: number;
  readonly lastSuccessAt: Date | null;
  readonly lastError: { readonly message: string; readonly since: Date } | null;
}

/** The answer of a test mail: whether the SMTP server took it, else its sanitised message. */
export interface TestMailResult {
  readonly sent: boolean;
  readonly error: string | null;
}

const FALLBACK_LOCALE: Locale = "de";

/** The timeline events that may ask for a mail (`candidatesOf`). */
const NOTIFYING_EVENTS = ["created", "commented", "merged", "declined", "refreshed"] as const;

/**
 * Email notifications for proposals (ADR-0036): off unless `C4V_SMTP_URL` and `C4V_MAIL_FROM` are
 * set.
 *
 * - **Reads the timeline, changes no write path:** every channel (the app, MCP, git pushes, the
 *   interview) writes its `proposal_events`; `scan` reads the events it has not read yet and
 *   writes one outbox row per recipient, the event's `mail_scanned_events` row and a `mail-queue`
 *   audit event in one transaction. Read per event, not after one position: an event that
 *   commits after one with a higher id was read is still read. A failing SMTP server never fails
 *   or slows the action that caused the mail.
 * - **Digest:** `deliver` sends the rows of one person and proposal as one mail once the oldest
 *   is `digestMs` old, and not before the last mail to them about it is that old too: at most one
 *   mail per recipient and proposal per window.
 * - **Checked again when sent:** the recipient's address, pause, switch and right to open the
 *   proposal, for a review request also the reviewer's role and the proposal being open
 *   (`recipientOf`); a row that no longer qualifies is deleted without a mail.
 * - **Retries:** a failed delivery waits a minute, doubling up to an hour; a row is dropped and
 *   logged 24 hours after it was due.
 * - **Status in memory** (`status`): the last success and failure, gone with a restart.
 *
 * `tick` runs one round; `start` runs one at once and then every `pollMs`.
 */
export class MailService {
  private readonly config: MailConfig;
  private readonly publicUrl: string;
  private readonly product: string;
  private readonly db: Database;
  private readonly log: MailLog;
  private readonly recordAudit: RecordAudit;
  private readonly workspaceLocale: () => Promise<Locale | undefined>;
  private readonly transport: MailTransport | null;
  private readonly now: () => Date;
  private readonly digestMs: number;
  private readonly pollMs: number;
  private readonly settleMs: number;
  private readonly retryMs: number;
  private readonly dropAfterMs: number;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private chain: Promise<void> = Promise.resolve();
  private lastSuccessAt: Date | null = null;
  private lastError: { message: string; since: Date } | null = null;

  constructor(options: MailServiceOptions) {
    this.config = options.config;
    this.publicUrl = options.publicUrl;
    this.product = options.product ?? "C4visual";
    this.db = options.db;
    this.log = options.log;
    this.recordAudit = options.recordAudit;
    this.workspaceLocale = options.workspaceLocale;
    this.now = options.now ?? (() => new Date());
    this.digestMs = options.digestMs ?? MAIL_DIGEST_MS;
    this.pollMs = options.pollMs ?? MAIL_POLL_MS;
    this.settleMs = options.settleMs ?? MAIL_SETTLE_MS;
    this.retryMs = options.retryMs ?? MAIL_RETRY_MS;
    this.dropAfterMs = options.dropAfterMs ?? MAIL_DROP_AFTER_MS;
    const { smtp, from } = this.config;
    this.transport =
      smtp === null || from === null ? null : (options.transport ?? smtpTransport(smtp));
  }

  /** Whether mails are sent: both `C4V_SMTP_URL` (or its `_FILE`) and `C4V_MAIL_FROM` are set. */
  get enabled(): boolean {
    return this.transport !== null;
  }

  /** Runs a round now and then every `pollMs`. Does nothing while mail is off. */
  start(): void {
    if (!this.enabled || this.timer !== null || this.stopped) return;
    void this.tick();
    this.timer = setInterval(() => void this.tick(), this.pollMs);
    this.timer.unref();
  }

  /** Stops the rounds and waits for a running one. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    await this.chain;
  }

  /**
   * One round, after any running one: reads new events into the outbox, sends what is due and
   * removes what is over. Never rejects: a failure is logged and the next round tries again.
   */
  tick(): Promise<void> {
    const round = this.chain.then(async () => {
      if (!this.enabled || this.stopped) return;
      try {
        await this.scan();
        await this.deliver();
        await this.deliverInvitations();
        await this.deliverReportMails();
      } catch (error) {
        this.log.error({ err: error }, "mail round failed");
      }
    });
    this.chain = round;
    return round;
  }

  /**
   * Reads the events after the cursor not read yet and queues one notification per recipient;
   * answers how many it queued. The first run only sets the cursor to the newest event: nothing
   * from before mail was configured is sent. An event older than the drop limit is skipped; the
   * cursor moves over the read events at its front, never over an id not yet visible.
   */
  async scan(): Promise<number> {
    const now = this.now();
    return this.db.transaction(async (tx) => {
      const [cursor] = await tx.select().from(mailCursor).for("update");
      if (!cursor) {
        const [newest] = await tx
          .select({ id: sql<number>`coalesce(max(${proposalEvents.id}), 0)`.mapWith(Number) })
          .from(proposalEvents);
        await tx
          .insert(mailCursor)
          .values({ lastEventId: newest?.id ?? 0 })
          .onConflictDoNothing();
        return 0;
      }
      const events = await tx
        .select({
          id: proposalEvents.id,
          type: proposalEvents.type,
          at: proposalEvents.at,
          actor: proposalEvents.actor,
          data: proposalEvents.data,
          proposal: proposals,
        })
        .from(proposalEvents)
        .innerJoin(proposals, eq(proposals.number, proposalEvents.number))
        .where(
          and(
            gt(proposalEvents.id, cursor.lastEventId),
            notExists(
              tx
                .select({ one: sql`1` })
                .from(mailScannedEvents)
                .where(eq(mailScannedEvents.eventId, proposalEvents.id)),
            ),
          ),
        )
        .orderBy(asc(proposalEvents.id))
        .limit(BATCH);
      let queued = 0;
      for (const event of events) {
        if (now.getTime() - event.at.getTime() < this.settleMs) continue;
        await tx.insert(mailScannedEvents).values({ eventId: event.id, readAt: now });
        if (!(NOTIFYING_EVENTS as readonly string[]).includes(event.type)) continue;
        if (now.getTime() - event.at.getTime() > this.dropAfterMs) continue;
        for (const candidate of await candidatesOf(tx, event, event.proposal)) {
          const recipient = await recipientOf(
            tx,
            this.publicUrl,
            candidate.userId,
            event.proposal,
            candidate.kind,
          );
          if (recipient === null) continue;
          await tx.insert(mailOutbox).values({
            userId: candidate.userId,
            proposal: event.proposal.number,
            kind: candidate.kind,
            actor: event.actor,
            comment: candidate.comment,
            // The window starts with the event, not with the round that read it.
            createdAt: event.at,
          });
          queued += 1;
          // Kind, proposal and recipient's user id only: never the address or the text.
          await recordAuditSafely(
            (audit) => this.recordAudit(audit, tx),
            {
              type: "mail-queue",
              actor: null,
              kind: candidate.kind,
              proposal: event.proposal.number,
              userId: candidate.userId,
            },
            this.log,
            { proposal: event.proposal.number },
          );
        }
      }
      // The cursor moves over the read events at its front, in id order, and their read rows go.
      // It stops at the first unread event (a later batch, or still settling) and at a gap in
      // the ids: an id taken by a transaction that has not committed yet is invisible here, and
      // its event must still be read. A gap is passed once the event after it was read a drop
      // limit ago: an event committed after that began before it, and is past the limit itself.
      const cutoff = now.getTime() - this.dropAfterMs;
      const front = await tx
        .select({ id: proposalEvents.id, readAt: mailScannedEvents.readAt })
        .from(proposalEvents)
        .leftJoin(mailScannedEvents, eq(mailScannedEvents.eventId, proposalEvents.id))
        .where(gt(proposalEvents.id, cursor.lastEventId))
        .orderBy(asc(proposalEvents.id))
        .limit(BATCH);
      let last = cursor.lastEventId;
      for (const event of front) {
        if (event.readAt === null) break;
        if (event.id !== last + 1 && event.readAt.getTime() >= cutoff) break;
        last = event.id;
      }
      if (last > cursor.lastEventId) {
        await tx.update(mailCursor).set({ lastEventId: last });
        await tx.delete(mailScannedEvents).where(lte(mailScannedEvents.eventId, last));
      }
      return queued;
    });
  }

  /**
   * Sends every due digest, oldest first, and answers how many mails went out. Stops at the first
   * failed delivery: only that mail's rows wait for the backoff, the next round starts with the
   * next waiting mail, so a dead SMTP server is asked once per round, not once per waiting mail.
   */
  async deliver(): Promise<number> {
    const transport = this.transport;
    const from = this.config.from;
    if (transport === null || from === null) return 0;
    const now = this.now();
    await this.drop(now);
    const window = new Date(now.getTime() - this.digestMs);
    const due = await this.db
      .select({ userId: mailOutbox.userId, proposal: mailOutbox.proposal })
      .from(mailOutbox)
      .where(isNull(mailOutbox.sentAt))
      .groupBy(mailOutbox.userId, mailOutbox.proposal)
      .having(
        and(
          sql`min(${mailOutbox.createdAt}) <= ${window}`,
          sql`coalesce(max(${mailOutbox.nextAttemptAt}), ${now}) <= ${now}`,
          sql`not exists (select 1 from ${mailOutbox} as sent where sent.user_id = ${mailOutbox.userId} and sent.proposal = ${mailOutbox.proposal} and sent.sent_at > ${window})`,
        ),
      )
      .orderBy(sql`min(${mailOutbox.createdAt})`, mailOutbox.userId, mailOutbox.proposal)
      .limit(BATCH);
    let sent = 0;
    for (const group of due) {
      // A stop waits for this round: it ends after the mail being sent, not after the backlog.
      if (this.stopped) break;
      const outcome = await this.deliverGroup(transport, from, group.userId, group.proposal);
      if (outcome === "sent") sent += 1;
      if (outcome === "failed") break;
    }
    // A sent row is the mark of the last mail: it is needed for one window, and kept for a day.
    await this.db
      .delete(mailOutbox)
      .where(lt(mailOutbox.sentAt, new Date(now.getTime() - MAIL_DROP_AFTER_MS)));
    return sent;
  }

  /**
   * Queues the mail of an invitation an Expert or admin just made (ADR-0036, update 2026-12-11):
   * for a known account's invitation or a pending one, never both. Nothing while mail is off.
   * Answers whether a mail was queued. No address and no text are stored: the recipient is read
   * from the invitation when the mail goes out.
   */
  async queueInvitation(invitation: {
    readonly interviewId?: string;
    readonly pendingId?: string;
    readonly departmentName: string;
  }): Promise<boolean> {
    if (!this.enabled) return false;
    const inserted = await this.db
      .insert(interviewInvitationMails)
      .values({
        interviewId: invitation.interviewId ?? null,
        pendingId: invitation.pendingId ?? null,
        departmentName: invitation.departmentName,
        createdAt: this.now(),
      })
      .onConflictDoNothing()
      .returning({ id: interviewInvitationMails.id });
    return inserted.length > 0;
  }

  /**
   * Sends the invitation mails that are due, one per invitation, as long as the invitation still
   * waits: a known account's while it is `invited`, unexpired, with an address and not paused; a
   * pending one while unexpired. A row whose invitation no longer qualifies is deleted; a sent row
   * too. A failure backs off as a notification does and ends the round; a row still unsent 24
   * hours after it was queued is dropped. Answers how many were sent.
   */
  async deliverInvitations(): Promise<number> {
    const transport = this.transport;
    const from = this.config.from;
    if (transport === null || from === null) return 0;
    const now = this.now();
    const dropped = await this.db
      .delete(interviewInvitationMails)
      .where(lt(interviewInvitationMails.createdAt, new Date(now.getTime() - this.dropAfterMs)))
      .returning({
        interviewId: interviewInvitationMails.interviewId,
        pendingId: interviewInvitationMails.pendingId,
      });
    for (const row of dropped)
      this.log.warn(
        { interviewId: row.interviewId, pendingId: row.pendingId },
        "invitation mail dropped after 24 hours",
      );
    const due = await this.db
      .select({ id: interviewInvitationMails.id })
      .from(interviewInvitationMails)
      .where(
        or(
          isNull(interviewInvitationMails.nextAttemptAt),
          lte(interviewInvitationMails.nextAttemptAt, now),
        ),
      )
      .orderBy(asc(interviewInvitationMails.id))
      .limit(BATCH);
    let sent = 0;
    for (const { id } of due) {
      if (this.stopped) break;
      const outcome = await this.deliverInvitation(transport, from, id);
      if (outcome === "sent") sent += 1;
      if (outcome === "failed") break;
    }
    return sent;
  }

  private async deliverInvitation(
    transport: MailTransport,
    from: string,
    id: number,
  ): Promise<"sent" | "skipped" | "failed"> {
    const now = this.now();
    // The claim: another process, or a round after a crash, leaves this row alone meanwhile.
    const [row] = await this.db
      .update(interviewInvitationMails)
      .set({ nextAttemptAt: new Date(now.getTime() + CLAIM_MS) })
      .where(
        and(
          eq(interviewInvitationMails.id, id),
          or(
            isNull(interviewInvitationMails.nextAttemptAt),
            lte(interviewInvitationMails.nextAttemptAt, now),
          ),
        ),
      )
      .returning();
    if (!row) return "skipped";
    const recipient = await this.invitationRecipient(row, now);
    if (recipient === null) {
      await this.db.delete(interviewInvitationMails).where(eq(interviewInvitationMails.id, id));
      return "skipped";
    }
    const locale = recipient.locale ?? (await this.workspaceLocale()) ?? FALLBACK_LOCALE;
    const labels = getResources(locale, "ui").interview.focus.area;
    const mail = renderInvitation({
      locale,
      product: this.product,
      recipient: recipient.displayName,
      inviter: recipient.inviter,
      department: row.departmentName,
      expiresAt: recipient.expiresAt,
      focusAreas: INTERVIEW_FOCUS_AREAS.filter((area) => recipient.focusAreas.includes(area)).map(
        (area: InterviewFocusArea) => labels[area],
      ),
      note: recipient.focusNote,
      url: `${this.publicUrl.replace(/\/+$/, "")}/interviews`,
    });
    // Log lines name the invitation, never the address.
    const ids = { interviewId: row.interviewId, pendingId: row.pendingId };
    try {
      await transport({ from, to: recipient.address, ...mail });
    } catch (error) {
      const attempts = row.attempts + 1;
      const retryInMs = Math.min(this.retryMs * 2 ** (attempts - 1), MAIL_RETRY_MAX_MS);
      const message = this.failed(error);
      await this.db
        .update(interviewInvitationMails)
        .set({ attempts, nextAttemptAt: new Date(this.now().getTime() + retryInMs) })
        .where(eq(interviewInvitationMails.id, id));
      this.log.warn({ ...ids, attempts, retryInMs, error: message }, "invitation mail failed");
      return "failed";
    }
    this.succeeded();
    await this.db.delete(interviewInvitationMails).where(eq(interviewInvitationMails.id, id));
    this.log.info(ids, "invitation mail sent");
    return "sent";
  }

  /**
   * Queues „Wertstrom-Bericht verfügbar“ about a report the weekly schedule made (#398) for every
   * Expert and admin who keeps the activity mails on. Nothing while mail is off. Answers how many.
   */
  async queueValueStreamReport(report: {
    readonly reportId: string;
    readonly valueStream: string;
    readonly valueStreamName: string;
    readonly score: number | null;
    readonly previousScore: number | null;
  }): Promise<number> {
    if (!this.enabled) return 0;
    return queueReportAvailable(this.db, report, this.now());
  }

  /**
   * Queues „Bericht übersprungen: Budget erschöpft“ (#398) for every admin who keeps the activity
   * mails on and had none within a week. Nothing while mail is off. Answers how many.
   */
  async queueValueStreamReportSkipped(skip: {
    readonly valueStream: string;
    readonly valueStreamName: string;
    readonly reason: ValueStreamReportRunReason;
  }): Promise<number> {
    if (!this.enabled) return 0;
    return queueReportSkipped(this.db, skip, this.now());
  }

  /**
   * Sends the due mails of the scheduled value stream reports, one per row, oldest first: the
   * recipient is read again (role, address, pause, the activity switch); a row that no longer
   * qualifies is deleted. A sent row stays {@link REPORT_MAIL_KEEP_MS} as the mark of the last
   * skip mail; an unsent one is dropped after the drop limit. A failure backs off as a
   * notification does and ends the round. Answers how many were sent.
   */
  async deliverReportMails(): Promise<number> {
    const transport = this.transport;
    const from = this.config.from;
    if (transport === null || from === null) return 0;
    const now = this.now();
    await this.db
      .delete(valueStreamReportMails)
      .where(lt(valueStreamReportMails.sentAt, new Date(now.getTime() - REPORT_MAIL_KEEP_MS)));
    const dropped = await this.db
      .delete(valueStreamReportMails)
      .where(
        and(
          isNull(valueStreamReportMails.sentAt),
          lt(valueStreamReportMails.createdAt, new Date(now.getTime() - this.dropAfterMs)),
        ),
      )
      .returning({
        userId: valueStreamReportMails.userId,
        kind: valueStreamReportMails.kind,
        valueStream: valueStreamReportMails.valueStream,
      });
    for (const row of dropped)
      this.log.warn(row, "value stream report mail dropped after 24 hours");
    const due = await this.db
      .select({ id: valueStreamReportMails.id })
      .from(valueStreamReportMails)
      .where(
        and(
          isNull(valueStreamReportMails.sentAt),
          or(
            isNull(valueStreamReportMails.nextAttemptAt),
            lte(valueStreamReportMails.nextAttemptAt, now),
          ),
        ),
      )
      .orderBy(asc(valueStreamReportMails.id))
      .limit(BATCH);
    let sent = 0;
    for (const { id } of due) {
      if (this.stopped) break;
      const outcome = await this.deliverReportMail(transport, from, id);
      if (outcome === "sent") sent += 1;
      if (outcome === "failed") break;
    }
    return sent;
  }

  private async deliverReportMail(
    transport: MailTransport,
    from: string,
    id: number,
  ): Promise<"sent" | "skipped" | "failed"> {
    const now = this.now();
    // The claim: another process, or a round after a crash, leaves this row alone meanwhile.
    const [row] = await this.db
      .update(valueStreamReportMails)
      .set({ nextAttemptAt: new Date(now.getTime() + CLAIM_MS) })
      .where(
        and(
          eq(valueStreamReportMails.id, id),
          isNull(valueStreamReportMails.sentAt),
          or(
            isNull(valueStreamReportMails.nextAttemptAt),
            lte(valueStreamReportMails.nextAttemptAt, now),
          ),
        ),
      )
      .returning();
    if (!row) return "skipped";
    const recipient = await reportMailRecipient(this.db, row.userId, row.kind);
    if (recipient === null) {
      await this.db.delete(valueStreamReportMails).where(eq(valueStreamReportMails.id, id));
      return "skipped";
    }
    const base = this.publicUrl.replace(/\/+$/, "");
    const locale = recipient.locale ?? (await this.workspaceLocale()) ?? FALLBACK_LOCALE;
    const settingsUrl = `${base}/account/notifications`;
    const mail =
      row.kind === "report-available"
        ? renderValueStreamReportAvailable({
            locale,
            product: this.product,
            recipient: recipient.displayName,
            name: row.valueStreamName,
            score: row.score,
            previousScore: row.previousScore,
            // The process map with the maturity panel open on the report (`report=`, #399).
            url: `${base}/r/main/process?stream=${encodeURIComponent(row.valueStream.slice(row.valueStream.indexOf(":") + 1))}${row.reportId === null ? "" : `&report=${row.reportId}`}`,
            settingsUrl,
          })
        : renderValueStreamReportSkipped({
            locale,
            product: this.product,
            recipient: recipient.displayName,
            name: row.valueStreamName,
            reason: (row.reason ?? "month") as ReportSkipReason,
            url: `${base}/admin/ai-settings`,
            settingsUrl,
          });
    // Log lines name the kind, the value stream and the user id, never the address.
    const ids = { kind: row.kind, valueStream: row.valueStream, userId: row.userId };
    try {
      await transport({ from, to: recipient.address, ...mail });
    } catch (error) {
      const attempts = row.attempts + 1;
      const retryInMs = Math.min(this.retryMs * 2 ** (attempts - 1), MAIL_RETRY_MAX_MS);
      const message = this.failed(error);
      await this.db
        .update(valueStreamReportMails)
        .set({ attempts, nextAttemptAt: new Date(this.now().getTime() + retryInMs) })
        .where(eq(valueStreamReportMails.id, id));
      this.log.warn({ ...ids, attempts, retryInMs, error: message }, "report mail failed");
      return "failed";
    }
    this.succeeded();
    await this.db
      .update(valueStreamReportMails)
      .set({ sentAt: this.now(), nextAttemptAt: null })
      .where(eq(valueStreamReportMails.id, id));
    this.log.info(ids, "report mail sent");
    return "sent";
  }

  /** Who an invitation mail goes to, read when it goes out; `null`: it no longer qualifies. */
  private async invitationRecipient(
    row: typeof interviewInvitationMails.$inferSelect,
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
      const [inviter] = await this.db
        .select({ displayName: users.displayName })
        .from(users)
        .where(eq(users.id, id));
      return inviter?.displayName ?? null;
    };
    if (row.pendingId !== null) {
      const [pending] = await this.db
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
    const [invited] = await this.db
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

  /** Whether the transport is configured, the outbox's size and the last success and failure. */
  async status(): Promise<MailStatus> {
    const { smtp, from } = this.config;
    const [count] = await this.db
      .select({ queued: sql<number>`count(*)`.mapWith(Number) })
      .from(mailOutbox)
      .where(isNull(mailOutbox.sentAt));
    const missing: MailRequiredVariable[] = [];
    if (smtp === null) missing.push(MAIL_VARIABLES.url);
    if (from === null) missing.push(MAIL_VARIABLES.from);
    return {
      state: !this.enabled
        ? "off"
        : this.lastError !== null
          ? "failing"
          : this.lastSuccessAt !== null
            ? "ok"
            : "idle",
      configured: { url: smtp !== null, from: from !== null },
      missing,
      host: smtp === null ? null : `${smtp.host}:${smtp.port}`,
      from,
      publicUrl: this.publicUrl,
      queued: count?.queued ?? 0,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
    };
  }

  /** The address a test mail to `userId` would go to: theirs from sign-in, else `null`. */
  async addressOf(userId: string): Promise<string | null> {
    const [user] = await this.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, userId));
    return isMailAddress(user?.email) ? user.email : null;
  }

  /**
   * Whether `userId` agreed, beside the data notice of one of their interviews, to the mail about
   * a Rückfrage on its proposal (`interviews.mail_notifications`, the condition of `recipientOf`).
   */
  async interviewConsentOf(userId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ id: interviews.id })
      .from(interviews)
      .where(and(eq(interviews.userId, userId), eq(interviews.mailNotifications, true)))
      .limit(1);
    return row !== undefined;
  }

  /**
   * "Testmail an mich senden": one mail to `userId`'s own address, sent at once (no outbox), in
   * their language. `null` when mail is off or the account has no address.
   */
  async sendTest(userId: string): Promise<TestMailResult | null> {
    const transport = this.transport;
    const from = this.config.from;
    const to = await this.addressOf(userId);
    if (transport === null || from === null || to === null) return null;
    const [preferences] = await this.db
      .select({ locale: userPreferences.locale })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    const mail = renderTestMail({
      locale: preferences?.locale ?? (await this.workspaceLocale()) ?? FALLBACK_LOCALE,
      product: this.product,
      url: `${this.publicUrl.replace(/\/+$/, "")}/admin/mail`,
    });
    try {
      await transport({ from, to, ...mail });
    } catch (error) {
      return { sent: false, error: this.failed(error) };
    }
    this.succeeded();
    return { sent: true, error: null };
  }

  private succeeded(): void {
    this.lastSuccessAt = this.now();
    this.lastError = null;
  }

  private failed(error: unknown): string {
    const message = sanitizeMailError(error, this.config.smtp);
    this.lastError = { message, since: this.lastError?.since ?? this.now() };
    return message;
  }

  /** Deletes and logs what waited longer than the drop limit past its digest window. */
  private async drop(now: Date): Promise<void> {
    const limit = new Date(now.getTime() - this.digestMs - this.dropAfterMs);
    const dropped = await this.db
      .delete(mailOutbox)
      .where(and(isNull(mailOutbox.sentAt), lt(mailOutbox.createdAt, limit)))
      .returning({
        userId: mailOutbox.userId,
        proposal: mailOutbox.proposal,
        kind: mailOutbox.kind,
      });
    for (const row of dropped) {
      // The recipient's user id, never the address.
      this.log.warn(
        { proposal: row.proposal, userId: row.userId, kind: row.kind },
        "mail notification dropped after 24 hours",
      );
    }
  }

  private async deliverGroup(
    transport: MailTransport,
    from: string,
    userId: string,
    number: number,
  ): Promise<"sent" | "skipped" | "failed"> {
    const now = this.now();
    // The claim: another process, or a round after a crash, leaves these rows alone meanwhile.
    const rows = await this.db
      .update(mailOutbox)
      .set({ nextAttemptAt: new Date(now.getTime() + CLAIM_MS) })
      .where(
        and(
          eq(mailOutbox.userId, userId),
          eq(mailOutbox.proposal, number),
          isNull(mailOutbox.sentAt),
          or(isNull(mailOutbox.nextAttemptAt), sql`${mailOutbox.nextAttemptAt} <= ${now}`),
        ),
      )
      .returning();
    if (rows.length === 0) return "skipped";
    rows.sort((a, b) => a.id - b.id);
    const [proposal] = await this.db
      .select({
        row: proposals,
        // An interview's proposal is private until its submission completed (ADR-0017).
        // Qualified by hand: in a select list of one table Drizzle writes bare column names,
        // which inside the subquery would bind to the attempt's own columns where names match.
        pending: sql<boolean>`exists (select 1 from ${interviewSubmissionAttempts} where ${sql.raw(
          `"interview_submission_attempts"."proposal_number" = "proposals"."number" and "interview_submission_attempts"."state" <> 'completed'`,
        )})`.mapWith(Boolean),
      })
      .from(proposals)
      .where(eq(proposals.number, number));
    if (!proposal) return "skipped";
    // Not visible yet: the claim keeps the rows until a later round.
    if (proposal.pending) return "skipped";

    const kept: typeof rows = [];
    let recipient: Awaited<ReturnType<typeof recipientOf>> = null;
    const verdicts = new Map<MailKind, Awaited<ReturnType<typeof recipientOf>>>();
    for (const row of rows) {
      if (!verdicts.has(row.kind)) {
        verdicts.set(
          row.kind,
          await recipientOf(this.db, this.publicUrl, userId, proposal.row, row.kind),
        );
      }
      const verdict = verdicts.get(row.kind) ?? null;
      if (verdict === null) continue;
      recipient = verdict;
      kept.push(row);
    }
    const gone = rows.filter((row) => !kept.includes(row)).map((row) => row.id);
    if (gone.length > 0) await this.db.delete(mailOutbox).where(inArray(mailOutbox.id, gone));
    if (recipient === null || kept.length === 0) return "skipped";

    const actorIds = [...new Set(kept.flatMap((row) => (row.actor === null ? [] : [row.actor])))];
    const commentIds = [
      ...new Set(kept.flatMap((row) => (row.comment === null ? [] : [row.comment]))),
    ];
    const actors =
      actorIds.length === 0
        ? []
        : await this.db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, actorIds));
    const comments =
      commentIds.length === 0
        ? []
        : await this.db
            .select({ id: proposalComments.id, body: proposalComments.body })
            .from(proposalComments)
            .where(
              and(inArray(proposalComments.id, commentIds), isNull(proposalComments.deletedAt)),
            );
    const nameOf = new Map(actors.map((actor) => [actor.id, actor.displayName]));
    const bodyOf = new Map(comments.map((comment) => [comment.id, comment.body]));
    const items: DigestItem[] = kept.map((row) => ({
      kind: row.kind,
      actor: row.actor === null ? null : (nameOf.get(row.actor) ?? null),
      comment: row.comment === null ? null : (bodyOf.get(row.comment) ?? null),
    }));
    const mail = renderDigest({
      locale: recipient.locale ?? (await this.workspaceLocale()) ?? FALLBACK_LOCALE,
      product: this.product,
      recipient: recipient.displayName,
      proposal: {
        number,
        // A redacted title reads as in the app ("Titel geschwärzt"), never as the stored marker.
        title: proposal.row.redactedFields.includes("title") ? null : proposal.row.title,
      },
      items,
      url: recipient.url,
      settingsUrl: recipient.settingsUrl,
      reason: recipient.reason,
    });
    const keptIds = kept.map((row) => row.id);
    try {
      await transport({ from, to: recipient.address, ...mail });
    } catch (error) {
      const attempts = Math.max(...kept.map((row) => row.attempts)) + 1;
      const retryInMs = Math.min(this.retryMs * 2 ** (attempts - 1), MAIL_RETRY_MAX_MS);
      const message = this.failed(error);
      await this.db
        .update(mailOutbox)
        .set({ attempts, nextAttemptAt: new Date(this.now().getTime() + retryInMs) })
        .where(inArray(mailOutbox.id, keptIds));
      this.log.warn(
        { proposal: number, userId, attempts, retryInMs, error: message },
        "mail delivery failed",
      );
      return "failed";
    }
    this.succeeded();
    await this.db
      .update(mailOutbox)
      .set({ sentAt: this.now(), nextAttemptAt: null })
      .where(inArray(mailOutbox.id, keptIds));
    this.log.info({ proposal: number, userId, events: kept.length }, "mail sent");
    return "sent";
  }
}
