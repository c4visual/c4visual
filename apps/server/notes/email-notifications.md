# Email notifications ([ADR-0036](../../../docs/adr/0036-email-notifications.md))

`mail/`; off unless `config.mail` has both `smtp` (`C4V_SMTP_URL` or its `_FILE`, parsed by
`parseSmtpUrl`) and `from` (`C4V_MAIL_FROM`); with both, `C4V_PUBLIC_URL` is required (a startup
error names the variable, never a value). nodemailer (MIT-0), a server dependency only.

- **Reads the timeline, changes no write path.** `MailService.scan` reads the
  `proposal_events` after the cursor (`mail_cursor`, one row, locked `for update`) that have no
  `mail_scanned_events` row yet, asks `candidatesOf` who an event concerns and `recipientOf`
  whether a mail may go to them, and writes the event's `mail_scanned_events` row, one
  `mail_outbox` row per recipient and a `mail-queue` audit event (kind, proposal, recipient's
  user id; `actor` `null`) in one transaction. `ProposalService`, the git hook and the interview
  submit know nothing of mail: a new channel that writes the timeline is covered at once. The
  first run only sets the cursor to the newest event.
- **Per-event read tracking.** Writers reserve event ids before committing, so a higher id may
  become visible first. The cursor advances immediately over contiguous read ids and deletes
  their read rows. An unread event, including one within the two-second settling window, holds
  the cursor. A missing id holds it until the following event's read row is more than 24 hours
  old. A backdated repair therefore leaves time for an earlier writer to commit, while an id
  left unused after a rollback eventually drops out of the scan.
- **Who** (`mail/recipients.ts`): `created` → only noted (`noteCreated`), see „Whose turn it is“ below; `commented` by someone else → the author (`changes-requested` or
  `commented`); `commented` by the author → everyone with a standing Rückfrage comment
  (`author-replied`); `merged`, `declined`, and `refreshed` by someone else → the author.
  `recipientOf` needs an address (`users.email`), the account not paused (`users.mail_paused`:
  an admin ended its sessions, the leaver step, and it has not signed in since), the kind's
  switch not `false` (`user_preferences.mail_review` / `mail_activity`; `null` is on), and the
  right to open the proposal: `authorizeChange` `read` with a role (the review URL), else the
  interview participant's live proposal access (`/interviews/<id>/proposal`: not revoked, the
  proposal `open`, no `close_intent`, as `ai/proposal-access.ts`). `review-requested` and `review-conflict` also need
  the row's `duty` (the Expert or admin role, or the KeyUser role for that department) and an `open` proposal. The author of an interview's
  proposal gets `changes-requested` only, and only with `interviews.mail_notifications` (stored
  by the begin route from `BeginInterviewRequest.mailNotifications`, only while mail is on). It
  runs at queue time and again at delivery; a row that no longer qualifies is deleted.
- **Digest** (`deliver`): the unsent rows of one user and proposal go out as one mail once the
  oldest is `MAIL_DIGEST_MS` (10 min) old, counted from the event's `at`, and no row of that
  pair was sent within the window (a sent row stays a day as that mark). `drop` deletes and logs
  what is 24 hours past its window. An interview's proposal whose submission has not completed
  waits (its rows keep their claim).
- **One delivery routine for the three queues** (`mail/delivery.ts`, `deliverAll`): the digest
  (`MailService.digestMail`), the invitations (`mail/invitation-mails.ts`) and the scheduled
  reports (`mail/value-stream-report-mails.ts`) each describe a waiting mail (`WaitingMail`:
  `claim`, `prepare`, `retry`, `sent`); claim time, backoff, the round's end and the log lines are
  decided there only. A delivery claims its rows by moving `next_attempt_at` two minutes ahead, so
  a second process or a crashed round leaves them alone; `prepare` then reads the recipient again
  and deletes what no longer qualifies. A failure sets `attempts` and the backoff (1 min doubling
  to 1 h) on that mail's rows and ends the queue's round (the next round tries the next waiting
  mail: a dead server is asked once per round and queue). A new kind of mail adds a `WaitingMail`,
  never a claim or retry of its own.
- **Content** (`mail/texts.ts`): the `mail` section of `ui.json`, in the recipient's stored
  locale, else `workspaceLocaleReader`'s, else German; a comment's first 200 characters as one
  line, nothing of a deleted one; a redacted title reads "(Titel geschwärzt)"; every value is
  HTML-escaped in the HTML part. The settings link is `/account/notifications`, for an account
  without a role `/interviews/notifications`.
- **Never an address or the login** in a log line, an audit row, the status or an error:
  `sanitizeMailError` removes the SMTP user and password (plain, percent-encoded, base64, both
  together as `AUTH PLAIN` sends them), a cut-off start of it after `AUTH <mechanism>` and every address. Log lines name the proposal and the recipient's user id.
- **Routes** (`routes/mail.ts`): `mailStatus` and `sendTestMail` (admins, session only; the
  test goes to the caller's own address at once, `conflict` when off or without an address, one
  `mail-test` audit event) and `myMail` (every signed-in user: `configured`, their own
  address and `interviewConsent`: whether one of their interviews has `mail_notifications`, from
  `MailService.interviewConsentOf`). The session answers carry `mail: true` only while
  mail is on.
- **Rounds:** `start` (onReady) runs one round and then one every 30 s (`unref`); `tick` chains
  rounds, so tests call it and move the clock (`deps.now`, `deps.mail`: `transport`,
  `digestMs`, `settleMs`, `retryMs`). `stop()` waits for the running round, which ends after the
  mail being sent (`deliverAll` checks `stopped` between mails).
- **Tests:** `test/mail-service.test.ts` (who gets what, opt-out, interview consent, digest,
  retries and drop, content and language, audit; rows written as `ProposalService` writes them),
  `test/mail-queues.test.ts` (invitation and report mails: what is checked again when a mail goes
  out; the claim of all three queues after a round that ended half-way), both on the harness of
  `test/mail-fixture.ts`; `test/mail-delivery.test.ts` (the shared routine on a queue in memory),
  `test/mail-transport.test.ts` (nodemailer against `test/fake-smtp.ts`, a fake SMTP server on
  loopback), `test/mail-config.test.ts`, `test/mail-routes.test.ts`.

**Interview invitations (ADR-0036, update 2026-12-11).** `routes/interviews.ts` queues one row
in `interview_invitation_mails` (`MailService.queueInvitation`: an interview or a pending
invitation, never both, and the department's display name; nothing while mail is off) when an
Expert or admin invites a known account or an address, never for a KeyUser's own start, and
records `interview-mail` (actor, the invitation's id, department, invitee's user id or `null`).
`tick` runs `deliverInvitations` after `deliver`: rows past `dropAfterMs` are dropped and logged
by invitation id; each due row goes through the shared routine, its recipient read now
(`invitationRecipient`: a known account's interview `invited`, unexpired, address, not paused; a
pending row unexpired), rendered (`renderInvitation`: inviter, department, focus labels, note
excerpt, expiry in UTC, `/interviews` link; the account's locale, else the workspace's) and sent;
the row is deleted once sent or when the invitation no longer qualifies (a bound, revoked or
expired invitation's row goes by cascade). Tests: `test/interview-pending-invitations.test.ts`
(the mail tests at its end), `test/mail-queues.test.ts`.

**Scheduled value stream reports (ADR-0036, update 2026-12-12, #398).** The schedule's check calls
`queueValueStreamReport` (a report made) and `queueValueStreamReportSkipped` (a budget skip);
nothing while mail is off. `mail/value-stream-report-mails.ts`: `reportMailRecipient` (address,
not paused, `mail_activity` not `false`, role Expert+ for `report-available`, admin for
`report-skipped`), `reportMailRecipients` (`accountsWithRole` of `recipients.ts`, then that
check), `queueReportSkipped` (no row of that kind for the person within
`REPORT_SKIP_MAIL_WINDOW_MS`, 7 days). Rows in `value_stream_report_mails`: kind, user, value
stream key and name, report (cascade), score, previous score, reason; no address, no text.
`tick` runs `deliverReportMails` after the invitations: drop unsent after `dropAfterMs`, delete
sent after `REPORT_MAIL_KEEP_MS` (8 days, the skip mark), then each due row through the shared
routine: check the recipient again (else delete), render (`renderValueStreamReportAvailable`: name, score and its change as
the app rounds them, `/r/main/process?stream=<id>&report=<id>`; `renderValueStreamReportSkipped`: the limit,
`/admin/ai-settings`), send, set `sent_at`. No `mail-queue` audit event. Tests:
`test/value-stream-report-schedule.test.ts`, `test/mail-queues.test.ts`.

**One mail about a Word import (ADR-0036, update 2026-12-27, #564).** `mail/import-mails.ts`: outbox rows of the kinds
`review-requested`, `merged` and `declined` about proposals of one import (`origin` `import` with an `originRef`) make one
mail per person and import; `deliver` sends these first and leaves them out of the digests (`notOfImport`). Same window,
claim, backoff, drop and `recipientOf` per row; no column or table of its own. `renderImportMail` says who did what to how
many, without titles; the link is `/r/<target>/review?import=<id>`. Tests: `test/mail-imports.test.ts`.

**Whose turn it is (ADR-0036, update 2026-12-27, #573).** `mail/duties.ts`, after each `scan`. `proposal_mail_duties` has one row for
each open proposal: `duty` (`experts`, `conflict`, `org:<id>`), the `answer` it came from, and the duties already `told`.
- `tellDuties` asks `ProposalService.decided` for all open ones, and opens a transaction only where something differs. A new duty takes back
  the unsent rows of the former one (`mail_outbox.duty`), forgets that it was told if nobody of it had the mail, and queues once for each duty.
- **`silent`: the next answer is only taken note of.** `takeNote` sets it for open proposals without a row whose `created` event was
  read (the upgrade, mail switched on, days without mail) and for all rows after a pause (`mail_cursor.duties_at`). Only a real answer uses
  the silence up, never a stopgap or an older one (`isFailed`): that mistake sent a mail for every open proposal on the day of the upgrade.
- The row of a proposal exists before its `created` event. Never take a proposal without that event for an old one.
- `dutyOf` takes the author: a department whose only KeyUser made the proposal leaves it to the Experts (`hasOtherKeyUser`). The list and the number at „Prüfung“
  follow the same rule. Never use it for a right.
- The answer changes with a commit or the target; that a department got or lost its KeyUser changes `duty` alone and is no news.
- `notNowOf` is the second look before sending: rows whose people have nothing to decide any more, or of whom that is just being worked out, stay.
  For an import `together`: all or none, or it would become several mails.
- `Patience`: how long an answer has been missing counts from this process's first look, in memory, never from the proposal's creation.
- Tests: `test/mail-duties.test.ts`; the harness's `decisions` says who decides.

**The weekly summary (#573).** `mail/summaries.ts`, one row per person in `work_summary_mails`. The first round after Monday 05:00 UTC compares the
hashes of `WaitingService.everything` with `seen`; something new sets `queued_at`. `prepare` reads recipient and numbers again. Nothing is
decided from an incomplete list, neither the look nor the mail: after a start it knows nothing yet. For one that stays incomplete for `PATIENCE_MS` the
log says that the summaries are late (#940). From then on `SummaryMemory.owed` holds who still gets one: looked at every ten minutes, sent once the list is complete, until Friday 05:00 UTC. Their rows have the
week by then and `seen` as it was, so the next Monday tells everything when it never came, or when the process ended before. Tests: `test/mail-summaries.test.ts`.
