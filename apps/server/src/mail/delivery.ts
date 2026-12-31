import type { Locale } from "@c4visual/i18n";
import { type Column, isNull, lte, or } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import type { SupportMessage } from "../support/messages.ts";
import type { RenderedMail } from "./texts.ts";

// How a queued mail goes out, the same for every queue (ADR-0036): claim its rows, read who and
// what it is about now, send it, mark it sent or keep it for a later try. A queue (the proposal
// digest in mail-service.ts, invitation-mails.ts, value-stream-report-mails.ts) says what its rows
// are; when they are claimed, retried and logged is decided here.

/** The wait after a first failed delivery; it doubles per failure, up to {@link MAIL_RETRY_MAX_MS}. */
export const MAIL_RETRY_MS = 60_000;
export const MAIL_RETRY_MAX_MS = 60 * 60_000;
/** Mails sent per queue and round at most; the next round takes the rest. */
export const MAIL_BATCH = 200;
/** How long a delivery holds its rows; a crashed delivery's rows are due again after it. */
const CLAIM_MS = 2 * 60_000;

export interface MailLog {
  info(object: object, message: string): void;
  warn(object: object, message: string): void;
  error(object: object, message: string): void;
}

/** What a queue needs of the running {@link MailService}; there is none while mail is off. */
export interface MailDelivery {
  readonly db: Database;
  readonly log: MailLog;
  /** The product name the mails carry. */
  readonly product: string;
  /** `C4V_PUBLIC_URL` without a trailing slash: what the links start with. */
  readonly baseUrl: string;
  readonly retryMs: number;
  /** A mail still unsent this long after it was due is dropped. */
  readonly dropAfterMs: number;
  now(): Date;
  /** The server is stopping: the round ends after the mail being sent. */
  stopped(): boolean;
  /** The language of a mail: the recipient's own, else the workspace's, else German. */
  localeOf(chosen: Locale | null | undefined): Promise<Locale>;
  /** Sends one mail and notes the outcome for the status; `null`: sent, else what went wrong. */
  send(to: string, mail: RenderedMail): Promise<string | null>;
}

/** A mail ready to be sent, and the claimed rows it is about. */
export interface PreparedMail<Row> {
  readonly rows: readonly Row[];
  readonly to: string;
  readonly mail: RenderedMail;
  /** What the log names it by: ids only, never an address. */
  readonly ids: object;
  /** More for the log line of a sent mail. */
  readonly sentDetails?: object;
}

/** One waiting mail of a queue. */
export interface WaitingMail<Row extends { readonly attempts: number }> {
  /** What the log calls it: "`<name>` sent". */
  readonly name: string;
  /** The log line of a failed delivery. */
  readonly failedMessage: SupportMessage;
  /** Sets `next_attempt_at` of its due rows to `until`; empty when another delivery has them. */
  claim(now: Date, until: Date): Promise<readonly Row[]>;
  /**
   * Reads who gets the claimed rows' mail now and renders it; `null` when there is nothing to
   * send. It deletes the rows that no longer qualify itself.
   */
  prepare(rows: readonly Row[], now: Date): Promise<PreparedMail<Row> | null>;
  /** Stores the failed attempt of the mail's rows and when they are due again. */
  retry(
    rows: readonly Row[],
    failure: { readonly attempts: number; readonly nextAttemptAt: Date },
  ): Promise<unknown>;
  /** Marks the mail's rows as sent, or deletes them. */
  sent(rows: readonly Row[], at: Date): Promise<unknown>;
}

/** Whether a row waits for nothing: no claim and no backoff, or one that is over. */
export function isDue(nextAttemptAt: Column, now: Date) {
  return or(isNull(nextAttemptAt), lte(nextAttemptAt, now));
}

/**
 * Sends the waiting mails one after the other and answers how many went out. Stops at the first
 * failed delivery: only that mail waits for the backoff, the next round starts with the next one,
 * so a dead SMTP server is asked once per round and queue, not once per waiting mail.
 */
export async function deliverAll<Row extends { readonly attempts: number }>(
  delivery: MailDelivery,
  waiting: readonly WaitingMail<Row>[],
): Promise<number> {
  let sent = 0;
  for (const mail of waiting) {
    // A stop waits for this round: it ends after the mail being sent, not after the backlog.
    if (delivery.stopped()) break;
    const outcome = await deliverOne(delivery, mail);
    if (outcome === "sent") sent += 1;
    if (outcome === "failed") break;
  }
  return sent;
}

async function deliverOne<Row extends { readonly attempts: number }>(
  delivery: MailDelivery,
  waiting: WaitingMail<Row>,
): Promise<"sent" | "skipped" | "failed"> {
  const { log } = delivery;
  const now = delivery.now();
  // The claim: another process, or a round after a crash, leaves these rows alone meanwhile.
  const claimed = await waiting.claim(now, new Date(now.getTime() + CLAIM_MS));
  if (claimed.length === 0) return "skipped";
  const prepared = await waiting.prepare(claimed, now);
  if (prepared === null) return "skipped";
  const { rows, ids } = prepared;
  const error = await delivery.send(prepared.to, prepared.mail);
  if (error !== null) {
    const attempts = Math.max(...rows.map((row) => row.attempts)) + 1;
    const retryInMs = Math.min(delivery.retryMs * 2 ** (attempts - 1), MAIL_RETRY_MAX_MS);
    const nextAttemptAt = new Date(delivery.now().getTime() + retryInMs);
    await waiting.retry(rows, { attempts, nextAttemptAt });
    log.warn({ ...ids, attempts, retryInMs, error }, waiting.failedMessage);
    return "failed";
  }
  await waiting.sent(rows, delivery.now());
  log.info({ ...ids, ...prepared.sentDetails }, `${waiting.name} sent`);
  return "sent";
}
