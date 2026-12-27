import { z } from "zod";
import { IsoDateTime } from "./primitives";

// Email notifications (ADR-0036): what a mail is about, the admins' status and the test
// mail. Mail is configured by the server's environment only; these schemas carry no SMTP URL, no
// credential, no address and no request field that could point a mail elsewhere.

/**
 * The environment variables of the notifications, for a page that names what to set. `url` or
 * `urlFile` (one only) holds the SMTP URL with its credentials; `publicUrl` is what the links in
 * the mails start with.
 */
export const MAIL_VARIABLES = {
  url: "C4V_SMTP_URL",
  urlFile: "C4V_SMTP_URL_FILE",
  from: "C4V_MAIL_FROM",
  publicUrl: "C4V_PUBLIC_URL",
} as const;

/** The variables mail needs to run: the SMTP URL (or its `_FILE`) and the sender. */
export const MAIL_REQUIRED_VARIABLES = [MAIL_VARIABLES.url, MAIL_VARIABLES.from] as const;

export const MailRequiredVariable = z.enum(MAIL_REQUIRED_VARIABLES);

export type MailRequiredVariable = z.infer<typeof MailRequiredVariable>;

/**
 * What a notification is about (ADR-0036 "Who gets what"). To whoever decides on it (Experts and admins, or the KeyUsers of the
 * department that approves it, ADR-0051): `review-requested`, a proposal waits. To Experts and admins: `review-conflict`, a proposal
 * of a department conflicts with its target. To who asked: `author-replied`, the author answered their Rückfrage. To
 * the proposal's author: `changes-requested` (a Rückfrage), `commented` (a comment by someone
 * else), `merged`, `declined` and `refreshed` (someone else brought the proposal up to date).
 */
export const MAIL_KINDS = [
  "review-requested",
  "changes-requested",
  "commented",
  "author-replied",
  "merged",
  "declined",
  "refreshed",
  "review-conflict",
] as const;

export const MailKind = z.enum(MAIL_KINDS);

export type MailKind = z.infer<typeof MailKind>;

/**
 * The two switches of Konto → "Benachrichtigungen": `review` covers `review-requested`, `review-conflict` and
 * `author-replied` (what waits for a reviewer) and the weekly summary, `activity` everything on one's own proposals.
 */
export const MAIL_TOPICS = ["review", "activity"] as const;

export type MailTopic = (typeof MAIL_TOPICS)[number];

/** The switch a kind belongs to. */
export function mailTopicOf(kind: MailKind): MailTopic {
  return kind === "review-requested" || kind === "review-conflict" || kind === "author-replied"
    ? "review"
    : "activity";
}

/**
 * `off`: not configured; `idle`: configured, nothing sent since the server started; `ok`: the last
 * delivery succeeded; `failing`: it failed (queued mails are retried for 24 hours).
 */
export const MAIL_STATES = ["off", "idle", "ok", "failing"] as const;

export const MailState = z.enum(MAIL_STATES);

export type MailState = z.infer<typeof MailState>;

/**
 * Answer of `mailStatus`. Never the SMTP URL's credentials, an address of a recipient or a text.
 *
 * - `configured`: mails are sent (both `C4V_SMTP_URL` and `C4V_MAIL_FROM` are set); `missing`: the
 *   required variables still to set (empty when `configured`).
 * - `host`: the SMTP server's host and port (`mail.example.com:587`), `null` while unset; `from`:
 *   the sender as configured.
 * - `publicUrl`: what the links in the mails start with.
 * - `queued`: the notifications waiting in the outbox (for their digest, or for a retry).
 * - `lastSuccessAt`: when the last mail was handed to the SMTP server; `lastError`: the last
 *   failure's sanitised message and when the current run of failures began (`null` after a
 *   success). Both live in memory: `null` after a restart.
 * - `recipientAddress`: whether the caller's own account has an email address from sign-in (the
 *   test mail needs one).
 */
export const MailStatusResponse = z.object({
  state: MailState,
  configured: z.boolean(),
  missing: z.array(MailRequiredVariable),
  host: z.string().nullable(),
  from: z.string().nullable(),
  publicUrl: z.string(),
  queued: z.int().min(0),
  lastSuccessAt: IsoDateTime.nullable(),
  lastError: z.object({ message: z.string(), since: IsoDateTime }).nullable(),
  recipientAddress: z.boolean(),
});

export type MailStatusResponse = z.infer<typeof MailStatusResponse>;

/**
 * Answer of `myMail` (Konto → "Benachrichtigungen"): whether the server sends mails at all, and
 * the caller's own address from sign-in (`null`: the account has none, so it gets no mail).
 * `interviewConsent` is whether the caller agreed, beside the data notice of one of their
 * interviews, to the mail about a Rückfrage on its proposal (`interviews.mail_notifications`): an
 * account without a role gets no other mail, so without it the page shows no switch.
 */
export const MyMailResponse = z.object({
  configured: z.boolean(),
  address: z.string().nullable(),
  interviewConsent: z.boolean(),
});

export type MyMailResponse = z.infer<typeof MyMailResponse>;

/**
 * Answer of `sendTestMail`: `sent` is whether the SMTP server took the mail; `error` is its
 * sanitised message when it did not (no credential, no address).
 */
export const TestMailResponse = z.object({
  sent: z.boolean(),
  error: z.string().nullable(),
});

export type TestMailResponse = z.infer<typeof TestMailResponse>;
