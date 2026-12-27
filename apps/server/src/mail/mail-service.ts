import {
  MAIL_VARIABLES,
  type MailKind,
  type MailRequiredVariable,
  type MailState,
  type ValueStreamReportRunReason,
} from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import {
  and,
  asc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  notExists,
  sql,
} from "drizzle-orm";
import type { MailConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import {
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
} from "../db/schema.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import {
  deliverAll,
  isDue,
  MAIL_BATCH,
  MAIL_RETRY_MS,
  type MailDelivery,
  type MailLog,
  type PreparedMail,
  type WaitingMail,
} from "./delivery.ts";
import {
  type Decided,
  isApproval,
  type NotNow,
  noteCreated,
  notNowOf,
  Patience,
  tellDuties,
} from "./duties.ts";
import { dueImportMails, importMail, notOfImport } from "./import-mails.ts";
import {
  deliverInvitationMails,
  type QueuedInvitation,
  queueInvitationMail,
} from "./invitation-mails.ts";
import { candidatesOf, isMailAddress, recipientOf } from "./recipients.ts";
import { deliverSummaryMails, type SummaryMemory, type WaitingForAll } from "./summaries.ts";
import { type DigestItem, renderDigest, renderTestMail } from "./texts.ts";
import { type MailTransport, sanitizeMailError, smtpTransport } from "./transport.ts";
import {
  deliverReportMails,
  queueReportAvailable,
  queueReportSkipped,
} from "./value-stream-report-mails.ts";

/** Events of one proposal for one person within this window become one mail (ADR-0036). */
export const MAIL_DIGEST_MS = 10 * 60_000;
/** How often the timeline is read and due mails are sent. */
export const MAIL_POLL_MS = 30_000;
/** A notification is dropped this long after it was due (ADR-0036: retried for 24 hours). */
export const MAIL_DROP_AFTER_MS = 24 * 60 * 60_000;
/** An event younger than this is left for a later round, with the rest of its transaction. */
export const MAIL_SETTLE_MS = 2_000;
/** Events read per round at most; the next round takes the rest. */
const SCAN_BATCH = 200;

type OutboxRow = typeof mailOutbox.$inferSelect;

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
  /** Who decides on open proposals (`ProposalService.decided`); default: always the Experts. */
  readonly decided?: Decided;
  /** What waits for each person (`WaitingService.everything`); without it no weekly summary. */
  readonly waiting?: WaitingForAll;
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

/** `C4V_PUBLIC_URL` as the start of a link: `https://c4v.example/` → `https://c4v.example`. */
function withoutTrailingSlash(url: string): string {
  let end = url.length;
  while (end > 0 && url[end - 1] === "/") end -= 1;
  return url.slice(0, end);
}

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
  private readonly db: Database;
  private readonly log: MailLog;
  private readonly recordAudit: RecordAudit;
  /** What the queues send with; `null`: mail is off. */
  private readonly delivery: MailDelivery | null;
  private readonly now: () => Date;
  private readonly digestMs: number;
  private readonly pollMs: number;
  private readonly settleMs: number;
  private readonly dropAfterMs: number;
  private readonly decided: Decided;
  private readonly waiting: WaitingForAll | undefined;
  private readonly notNow: NotNow;
  private readonly patience = new Patience();
  /** Since when the weekly look waits for a complete list. */
  private readonly summaries: SummaryMemory = {};
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private chain: Promise<void> = Promise.resolve();
  private lastSuccessAt: Date | null = null;
  private lastError: { message: string; since: Date } | null = null;

  constructor(options: MailServiceOptions) {
    this.config = options.config;
    this.publicUrl = options.publicUrl;
    this.db = options.db;
    this.log = options.log;
    this.recordAudit = options.recordAudit;
    this.now = options.now ?? (() => new Date());
    this.digestMs = options.digestMs ?? MAIL_DIGEST_MS;
    this.pollMs = options.pollMs ?? MAIL_POLL_MS;
    this.settleMs = options.settleMs ?? MAIL_SETTLE_MS;
    this.dropAfterMs = options.dropAfterMs ?? MAIL_DROP_AFTER_MS;
    this.decided =
      options.decided ??
      (async (rows) => new Map(rows.map(({ number }) => [number, { expertsOnly: "content" }])));
    this.waiting = options.waiting;
    this.notNow = notNowOf({
      db: this.db,
      decided: this.decided,
      now: this.now,
      patience: this.patience,
      patienceMs: this.digestMs,
    });
    this.delivery = this.deliveryOf(options);
  }

  private deliveryOf(options: MailServiceOptions): MailDelivery | null {
    const { smtp, from } = this.config;
    if (smtp === null || from === null) return null;
    const transport = options.transport ?? smtpTransport(smtp);
    return {
      db: this.db,
      log: this.log,
      product: options.product ?? "C4visual",
      baseUrl: withoutTrailingSlash(this.publicUrl),
      retryMs: options.retryMs ?? MAIL_RETRY_MS,
      dropAfterMs: this.dropAfterMs,
      now: this.now,
      stopped: () => this.stopped,
      localeOf: async (chosen) => chosen ?? (await options.workspaceLocale()) ?? FALLBACK_LOCALE,
      send: async (to, mail) => {
        try {
          await transport({ from, to, ...mail });
        } catch (error) {
          const message = sanitizeMailError(error, smtp);
          this.lastError = { message, since: this.lastError?.since ?? this.now() };
          return message;
        }
        this.lastSuccessAt = this.now();
        this.lastError = null;
        return null;
      },
    };
  }

  /** Whether mails are sent: both `C4V_SMTP_URL` (or its `_FILE`) and `C4V_MAIL_FROM` are set. */
  get enabled(): boolean {
    return this.delivery !== null;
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
        await this.tellDuties();
        await this.deliver();
        await this.deliverInvitations();
        await this.deliverReportMails();
        await this.deliverSummaries();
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
        .limit(SCAN_BATCH);
      let queued = 0;
      for (const event of events) {
        if (now.getTime() - event.at.getTime() < this.settleMs) continue;
        await tx.insert(mailScannedEvents).values({ eventId: event.id, readAt: now });
        if (!(NOTIFYING_EVENTS as readonly string[]).includes(event.type)) continue;
        if (now.getTime() - event.at.getTime() > this.dropAfterMs) continue;
        if (event.type === "created") {
          if (event.proposal.status === "open")
            await noteCreated(tx, event.proposal.number, event.at);
          continue;
        }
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
          await this.recordQueued(tx, {
            kind: candidate.kind,
            proposal: event.proposal.number,
            userId: candidate.userId,
          });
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
        .limit(SCAN_BATCH);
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

  /** Kind, proposal and recipient's user id only: never the address or the text. */
  private recordQueued(
    tx: Database,
    mail: { readonly kind: MailKind; readonly proposal: number; readonly userId: string },
  ): Promise<void> {
    return recordAuditSafely(
      (audit) => this.recordAudit(audit, tx),
      { type: "mail-queue", actor: null, ...mail },
      this.log,
      { proposal: mail.proposal },
    );
  }

  /** Tells whoever has to decide on an open proposal now and was not told yet (`duties.ts`); answers how many mails it queued. */
  tellDuties(): Promise<number> {
    return tellDuties({
      db: this.db,
      decided: this.decided,
      now: this.now(),
      patience: this.patience,
      patienceMs: this.digestMs,
      pauseMs: this.dropAfterMs,
      queued: (tx, mail) => this.recordQueued(tx, mail),
      mayTell: async (tx, userId, proposal, kind, duty) =>
        (await recipientOf(tx, this.publicUrl, userId, proposal, kind, duty)) !== null,
    });
  }

  /** The weekly summary of what waits (`summaries.ts`). */
  async deliverSummaries(): Promise<number> {
    const { delivery, waiting } = this;
    return delivery === null || waiting === undefined
      ? 0
      : deliverSummaryMails(delivery, waiting, this.summaries);
  }

  /**
   * Sends every due mail, first those about a Word import (`import-mails.ts`), then the digests, each oldest first,
   * and answers how many went out ({@link deliverAll}: a failed delivery ends the queue's round).
   */
  async deliver(): Promise<number> {
    const { delivery } = this;
    if (delivery === null) return 0;
    const now = this.now();
    await this.drop(now);
    const window = new Date(now.getTime() - this.digestMs);
    const due = await this.db
      .select({ userId: mailOutbox.userId, proposal: mailOutbox.proposal })
      .from(mailOutbox)
      .innerJoin(proposals, eq(proposals.number, mailOutbox.proposal))
      .where(and(isNull(mailOutbox.sentAt), notOfImport))
      .groupBy(mailOutbox.userId, mailOutbox.proposal)
      .having(
        and(
          sql`min(${mailOutbox.createdAt}) <= ${window}`,
          sql`coalesce(max(${mailOutbox.nextAttemptAt}), ${now}) <= ${now}`,
          sql`not exists (select 1 from ${mailOutbox} as sent where sent.user_id = ${mailOutbox.userId} and sent.proposal = ${mailOutbox.proposal} and sent.sent_at > ${window})`,
        ),
      )
      .orderBy(sql`min(${mailOutbox.createdAt})`, mailOutbox.userId, mailOutbox.proposal)
      .limit(MAIL_BATCH);
    const imports = await dueImportMails(this.db, now, window);
    const sent = await deliverAll(delivery, [
      ...imports.map((due) => importMail(delivery, due.userId, due.import, this.notNow)),
      ...due.map(({ userId, proposal }) => this.digestMail(delivery, userId, proposal)),
    ]);
    // A sent row is the mark of the last mail: it is needed for one window, and kept for a day.
    await this.db
      .delete(mailOutbox)
      .where(lt(mailOutbox.sentAt, new Date(now.getTime() - MAIL_DROP_AFTER_MS)));
    return sent;
  }

  /**
   * Queues the mail of an invitation an Expert or admin just made (ADR-0036, update 2026-12-11):
   * for a known account's invitation or a pending one, never both. Nothing while mail is off.
   * Answers whether a mail was queued.
   */
  async queueInvitation(invitation: QueuedInvitation): Promise<boolean> {
    if (!this.enabled) return false;
    return queueInvitationMail(this.db, invitation, this.now());
  }

  /** Sends the invitation mails that are due ({@link deliverInvitationMails}). */
  async deliverInvitations(): Promise<number> {
    return this.delivery === null ? 0 : deliverInvitationMails(this.delivery);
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

  /** Sends the due mails of the scheduled value stream reports ({@link deliverReportMails}). */
  async deliverReportMails(): Promise<number> {
    return this.delivery === null ? 0 : deliverReportMails(this.delivery);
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
    const { delivery } = this;
    const to = await this.addressOf(userId);
    if (delivery === null || to === null) return null;
    const [preferences] = await this.db
      .select({ locale: userPreferences.locale })
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    const mail = renderTestMail({
      locale: await delivery.localeOf(preferences?.locale),
      product: delivery.product,
      url: `${delivery.baseUrl}/admin/mail`,
    });
    const error = await delivery.send(to, mail);
    return { sent: error === null, error };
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

  /** The digest of one person about one proposal: every unsent row of the pair. */
  private digestMail(
    delivery: MailDelivery,
    userId: string,
    number: number,
  ): WaitingMail<OutboxRow> {
    const idsOf = (rows: readonly OutboxRow[]) =>
      inArray(
        mailOutbox.id,
        rows.map((row) => row.id),
      );
    return {
      name: "mail",
      failedMessage: "mail delivery failed",
      claim: async (now, until) => {
        const rows = await this.db
          .update(mailOutbox)
          .set({ nextAttemptAt: until })
          .from(proposals)
          .where(
            and(
              eq(proposals.number, mailOutbox.proposal),
              notOfImport,
              eq(mailOutbox.userId, userId),
              eq(mailOutbox.proposal, number),
              isNull(mailOutbox.sentAt),
              isDue(mailOutbox.nextAttemptAt, now),
            ),
          )
          .returning(getTableColumns(mailOutbox));
        return rows.sort((a, b) => a.id - b.id);
      },
      prepare: (rows) => this.prepareDigest(delivery, rows, userId, number),
      retry: (rows, failure) => this.db.update(mailOutbox).set(failure).where(idsOf(rows)),
      sent: (rows, at) =>
        this.db.update(mailOutbox).set({ sentAt: at, nextAttemptAt: null }).where(idsOf(rows)),
    };
  }

  private async prepareDigest(
    delivery: MailDelivery,
    rows: readonly OutboxRow[],
    userId: string,
    number: number,
  ): Promise<PreparedMail<OutboxRow> | null> {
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
    if (!proposal) return null;
    // Not visible yet: the claim keeps the rows until a later round.
    if (proposal.pending) return null;

    const kept: OutboxRow[] = [];
    let recipient: Awaited<ReturnType<typeof recipientOf>> = null;
    const verdicts = new Map<string, Awaited<ReturnType<typeof recipientOf>>>();
    const later = await this.notNow(rows, [proposal.row]);
    for (const row of rows) {
      if (later.has(row.id)) continue;
      const about = `${row.kind} ${row.duty}`;
      if (!verdicts.has(about)) {
        verdicts.set(
          about,
          await recipientOf(this.db, this.publicUrl, userId, proposal.row, row.kind, row.duty),
        );
      }
      const verdict = verdicts.get(about) ?? null;
      if (verdict === null) continue;
      recipient = verdict;
      kept.push(row);
    }
    const gone = rows
      .filter((row) => !kept.includes(row) && !later.has(row.id))
      .map((row) => row.id);
    if (gone.length > 0) await this.db.delete(mailOutbox).where(inArray(mailOutbox.id, gone));
    if (recipient === null || kept.length === 0) return null;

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
      ...(isApproval(row) ? { approval: true } : {}),
      actor: row.actor === null ? null : (nameOf.get(row.actor) ?? null),
      comment: row.comment === null ? null : (bodyOf.get(row.comment) ?? null),
    }));
    const mail = renderDigest({
      locale: await delivery.localeOf(recipient.locale),
      product: delivery.product,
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
    return {
      rows: kept,
      to: recipient.address,
      mail,
      ids: { proposal: number, userId },
      sentDetails: { events: kept.length },
    };
  }
}
