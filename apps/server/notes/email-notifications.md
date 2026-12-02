# Email notifications ([ADR-0036](../../../docs/adr/0036-email-notifications.md))

`mail/`; off unless `config.mail` has both `smtp` (`C4V_SMTP_URL` or its `_FILE`, parsed by
`parseSmtpUrl`) and `from` (`C4V_MAIL_FROM`); with both, `C4V_PUBLIC_URL` is required (a startup
error names the variable, never a value). nodemailer 10 (MIT-0), a server dependency only.

- **Reads the timeline, changes no write path.** `MailService.scan` reads the
  `proposal_events` after the cursor (`mail_cursor`, one row, locked `for update`) that have no
  `mail_scanned_events` row yet, asks `candidatesOf` who an event concerns and `recipientOf`
  whether a mail may go to them, and writes the event's `mail_scanned_events` row, one
  `mail_outbox` row per recipient and a `mail-queue` audit event (kind, proposal, recipient's
  user id; `actor` `null`) in one transaction. `ProposalService`, the git hook and the interview
  submit know nothing of mail: a new channel that writes the timeline is covered at once. The
  first run only sets the cursor to the newest event.
- **Per event, not one position:** ids are taken when an event is written and become visible at
  commit, so an event can commit after one with a higher id was read; it is still read in a later
  round. The cursor moves only over the events at its front, in id order, that are read and
  older than 24 hours (never mailed), and the `mail_scanned_events` rows at or below it are
  deleted. It stops at the first unread event (a later batch or one still settling) or one not
  yet that old, whatever follows: an old event written beside a settling one (a repair) never
  carries it past the settling one. An event that commits later below the cursor would need a
  transaction about as long as 24 hours. An event younger than `MAIL_SETTLE_MS` (2 s) is left
  for a later round, with the rest of its transaction.
- **Who** (`mail/recipients.ts`): `created` → the accounts whose effective role is Expert or
  admin, without the actor; `commented` by someone else → the author (`changes-requested` or
  `commented`); `commented` by the author → everyone with a standing Rückfrage comment
  (`author-replied`); `merged`, `declined`, and `refreshed` by someone else → the author.
  `recipientOf` needs an address (`users.email`), the account not paused (`users.mail_paused`:
  an admin ended its sessions, the leaver step, and it has not signed in since), the kind's
  switch not `false` (`user_preferences.mail_review` / `mail_activity`; `null` is on), and the
  right to open the proposal: `authorizeChange` `read` with a role (the review URL), else the
  interview participant's live proposal access (`/interviews/<id>/proposal`: not revoked, the
  proposal `open`, no `close_intent`, as `ai/proposal-access.ts`). `review-requested` also needs
  the Expert or admin role and an `open` proposal. The author of an interview's
  proposal gets `changes-requested` only, and only with `interviews.mail_notifications` (stored
  by the begin route from `BeginInterviewRequest.mailNotifications`, only while mail is on). It
  runs at queue time and again at delivery; a row that no longer qualifies is deleted.
- **Digest** (`deliver`): the unsent rows of one user and proposal go out as one mail once the
  oldest is `MAIL_DIGEST_MS` (10 min) old, counted from the event's `at`, and no row of that
  pair was sent within the window (a sent row stays a day as that mark). A delivery claims its
  rows by moving `next_attempt_at` two minutes ahead, so a second process or a crashed round
  leaves them alone. A failure sets `attempts` and the backoff (1 min doubling to 1 h) on that
  mail's rows and ends the round (the next round tries the next waiting mail: a dead server is
  asked once per round); `drop` deletes and logs what is 24 hours past its window. An interview's proposal
  whose submission has not completed waits (its rows keep their claim).
- **Content** (`mail/texts.ts`): the `mail` section of `ui.json`, in the recipient's stored
  locale, else `workspaceLocaleReader`'s, else German; a comment's first 200 characters as one
  line, nothing of a deleted one; a redacted title reads "(Titel geschwärzt)"; every value is
  HTML-escaped in the HTML part. The settings link is `/account/notifications`, for an account
  without a role `/interviews/notifications`.
- **Never an address or the login** in a log line, an audit row, the status or an error:
  `sanitizeMailError` removes the SMTP user and password (plain, percent-encoded, base64) and
  every address. Log lines name the proposal and the recipient's user id.
- **Routes** (`routes/mail.ts`): `mailStatus` and `sendTestMail` (admins, session only; the
  test goes to the caller's own address at once, `conflict` when off or without an address, one
  `mail-test` audit event) and `myMail` (every signed-in user: `configured`, their own
  address and `interviewConsent`: whether one of their interviews has `mail_notifications`, from
  `MailService.interviewConsentOf`). The session answers carry `mail: true` only while
  mail is on.
- **Rounds:** `start` (onReady) runs one round and then one every 30 s (`unref`); `tick` chains
  rounds, so tests call it and move the clock (`deps.now`, `deps.mail`: `transport`,
  `digestMs`, `settleMs`, `retryMs`). `stop()` waits for the running round, which ends after the
  mail being sent (`deliver` checks `stopped` between groups).
- **Tests:** `test/mail-service.test.ts` (who gets what, opt-out, interview consent, digest,
  retries and drop, content and language, audit; rows written as `ProposalService` writes them),
  `test/mail-transport.test.ts` (nodemailer against `test/fake-smtp.ts`, a fake SMTP server on
  loopback), `test/mail-config.test.ts`, `test/mail-routes.test.ts`.
