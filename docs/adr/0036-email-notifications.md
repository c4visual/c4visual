# ADR-0036: Email notifications for proposals, configured by the environment

- **Status:** Accepted (the points of detail are in [Further decisions](#further-decisions))
- **Date:** 2026-11-14
- **Updates:** [ADR-0023](0023-change-proposal-workflow.md) ("Notifications are in-app only" and its
  rejected alternative "E-mail notifications": the in-app notifications stay, mail is an optional
  addition) and [ADR-0017](0017-interview-assistant.md) (an optional mail choice beside the
  interview's data notice). Builds on [ADR-0001](0001-self-hosted-single-tenant.md) (one install,
  the company's own mail server), [ADR-0008](0008-roles-department-scope-oidc.md) (roles decide
  who may open a proposal), [ADR-0011](0011-i18n-de-en.md) (German and English),
  [ADR-0021](0021-one-write-path.md) (the audit port),
  [ADR-0024](0024-api-tokens-and-git-access.md) (the leaver checklist) and the secret model of
  [ADR-0031](0031-push-mirror.md) (outbound traffic with a credential is configured by the
  environment only).

## Context

A change proposal waits for people: a reviewer for a new proposal, an author for a Rückfrage, a
comment, the acceptance or the decline. ADR-0023 kept notifications inside the app (the review
badge, unread markers, "Meine Vorschläge") and rejected mail at first: "needs SMTP configuration and
more personal data; in-app first". People who do not have the app open then learn nothing. The
competitor analysis of 2026-11-14 ranked mail as needed before the first public release, and
the maintainer decided to build it.

Mail is outbound traffic with a credential and with personal data (an address, a name, a
proposal's title), from a server that so far "connects out only to the OIDC provider and, when
configured, the AI provider and the push mirror's git host". Before it lands we need one answer
to: where the SMTP server and its login come from; who gets a mail about what; how a busy review
does not become a storm of mails; what a mail contains; how a person turns it off; and what the
log and the audit may hold.

## Decision

### Off by default, configured by the environment only

| Variable | Meaning |
|---|---|
| `C4V_SMTP_URL` | `smtp://[user:password@]host[:port]` (STARTTLS, default port 587) or `smtps://[user:password@]host[:port]` (TLS from the first byte, default port 465). No path, query or fragment. |
| `C4V_SMTP_URL_FILE` | A file that holds that URL (a Docker secret), read at startup. Only one of the two. |
| `C4V_MAIL_FROM` | The sender: `name@example.com` or `Name <name@example.com>`. |
| `C4V_PUBLIC_URL` | What the links in the mails start with. Required once both of the above are set. |

- Mails are sent only with both an SMTP URL and a sender. With one of them alone mail stays off
  and Administration → "E-Mail" names the missing variable (as the mirror does). An invalid value
  is a startup error that names the variable, never the value, a path or file contents.
- Nothing is stored and nothing is set in the UI: no route takes an SMTP server, a login or a
  recipient address, so an admin session cannot point the server's mail elsewhere.
- **The login never reaches the browser, the logs or the audit.** An SMTP error is shown and
  logged as one sanitised line: the user name and password are removed in every form a server
  could echo (plain, percent-encoded, base64), and so is every mail address.
- With a password in an `smtp://` URL the mail is sent only after STARTTLS (`requireTLS`), so the
  login never crosses the network in the clear; the exception is a server on this machine
  (`localhost`, `127.0.0.1`, `::1`: a local relay or a mail catcher).
- **Library:** `nodemailer` (MIT-0, allowed by [ADR-0018](0018-more-permissive-licenses.md); no
  dependencies), a dependency of `apps/server` only. One connection per mail, 10 s to connect and
  greet, 20 s per answer, no file or URL access, no nodemailer logger.

### Who gets what

A recipient needs an email address from sign-in (`users.email`) and must be allowed to open the
proposal. Nobody gets a mail about their own action, and no mail goes to an account whose
sessions an admin ended until it signs in again (below).

| Event (the proposal's timeline) | Recipient | Kind |
|---|---|---|
| A proposal is created (the app, MCP, a git push, an interview), or somebody else has to decide on it now | whoever decides, not its author: Experts and admins, or the department's KeyUsers ([update 2026-12-27](#update-2026-12-27--whoever-decides-hears-of-it-and-a-weekly-summary)) | `review-requested` |
| A proposal its department could approve conflicts with its target | Experts and admins | `review-conflict` |
| A comment marked as Rückfrage, by someone else | the author | `changes-requested` |
| Another comment by someone else | the author | `commented` |
| A comment by the author | everyone who asked a Rückfrage on it (not deleted) | `author-replied` |
| The proposal is accepted (merged) by someone else | the author | `merged` |
| The proposal is declined | the author | `declined` |
| Someone else refreshes the proposal | the author | `refreshed` |

- **"Allowed to open"** is the server's own answer when the mail is queued and again when it is
  sent: with a role, `authorizeChange` (`read` on the proposal's target), and the mail links to
  the review page; without a role, the participant of the interview the proposal came from while
  that proposal access is not revoked and the proposal is open with no close under way (the
  app's own rule for that page), and the mail links to the interview's proposal page.
- **A review request is checked as one** both times: `review-requested` goes only to an account
  that still decides on the proposal, and only while it is open. A reviewer demoted
  during the 10 minutes gets none, and nobody is asked to review a proposal that was merged,
  declined or withdrawn meanwhile.
- **Ending a person's sessions pauses their mails.** When an admin ends all sessions of a person
  (Administration → "Rollen", step 1 of the leaver checklist in
  [sign-in.md](../operate/sign-in.md#leavers-offboarding)), the account is marked
  (`users.mail_paused`) and gets no mail, queued or new, until it signs in again; the sign-in
  clears the mark. The reason: a role from an IdP group mapping lives on in the groups stored at
  the last sign-in, and a mail, unlike every other use of a role, needs neither a session nor a
  token.
- **Interview participants** get no mail unless they agreed: beside the interview's data notice
  the participant may tick "Per E-Mail Bescheid geben, wenn es zu meinem Vorschlag eine Rückfrage
  gibt" (default off, offered only while mail is configured, stored as
  `interviews.mail_notifications`). With it, the author of an interview's proposal gets the
  Rückfrage mail only; without it, nothing. The reviewers get their mails about an interview's
  proposal as about any other.
- Every other timeline event (a commit, a restarted review, a withdrawal, the startup reconcile)
  sends no mail.

### Digest, not a storm

- Events of one proposal for one recipient within **10 minutes** become one mail: the mail goes
  out once the oldest waiting event is 10 minutes old, and not before the last mail to that
  person about that proposal is 10 minutes old too. So there is **at most one mail per recipient
  and proposal per 10 minutes**.
- **Asynchronous, with a small persisted outbox** (`mail_outbox` in PostgreSQL): the notifications
  read the proposals' timeline (`proposal_events`) after a stored cursor (`mail_cursor`) and write
  one outbox row per recipient; the cursor, the rows and their audit events commit together. No
  write path calls the notifications, so **a failing SMTP server never fails or slows the user's
  action**, and every channel that writes the timeline is covered without a call of its own.
- **Retries:** a failed delivery waits one minute, doubling up to one hour; a row is dropped and
  logged (proposal, kind, recipient's user id) 24 hours after it was due. The first failed mail
  ends a round and only its own rows wait for the backoff; the next round (30 seconds later)
  starts with the next waiting mail. So a dead server is asked once per round, not once per
  waiting mail.
- The first start with mail configured only sets the cursor to the newest event: nothing from
  before is mailed. An event older than 24 hours is never mailed (mail was off meanwhile).

### Content

- Plain text plus a simple HTML part (no images, no styles beyond the font), in the recipient's
  language: their stored preference, else the workspace's `defaultLocale`, else German.
  The texts are the `mail` section of `packages/i18n` (de and en).
- A mail says who did what, the proposal's number and title (as stored: a redacted title reads as
  in the app) and carries **one link** to the review page.
- **No workspace content, no diff, no decline reason, and of a comment at most its first 200
  characters** (one line; nothing of a deleted comment).
- A footer says why the person got the mail (they review proposals; it is their proposal; they
  agreed in the interview) and links to where they turn it off.
- The subject starts with the company's name (`C4V_BRAND_NAME`), else "C4visual". The mails carry
  `Auto-Submitted: auto-generated`, so out-of-office replies stay away.

### Opt-out per person

- **Konto → "Benachrichtigungen"** (`/account/notifications`; for an account without a role, which
  has no account pages, the same page at `/interviews/notifications`): one switch per kind of
  mail, stored through the preferences API as `mailReview` ("Prüfanfragen": proposals that wait
  for a decision, replies to one's Rückfrage and the weekly summary; shown to KeyUsers, Experts and admins) and `mailActivity` ("Aktivität zu
  meinen Vorschlägen"). **Default on** while the server has mail configured: a missing field means
  on, only `false` turns a kind off. The account menu shows the entry only while mail is
  configured (the session's `mail`). An account without a role that did not agree beside an
  interview's data notice gets no mail, so the page shows a note that no mail was agreed instead
  of the switch (`myMail`'s `interviewConsent`).
- **Administration → "E-Mail"** (`/admin/mail`, the mirror page's pattern): whether mail is
  configured, the SMTP host and the sender (never the login), what the links start with, how many
  notifications wait, the last success and the last failure's sanitised message, and **"Testmail
  an mich senden"**: one mail to the calling admin's own address, sent at once, answered with the
  outcome. Admins only, session only.
- Both pages are built from approved parts only (the API token page's panel and status line, the
  mirror page's note, facts and chips, the interview settings' checkbox row); no new token,
  colour or shape ([docs/design/README.md](../design/README.md)).

### Privacy

- Addresses are used only for these mails. They are never logged, never audited and never
  answered to anyone but their owner (Konto → "Benachrichtigungen" shows a person their own).
- The audit records that a mail was queued (`mail-queue`: the kind, the proposal and the
  recipient's **user id**) and that an admin sent a test mail (`mail-test`: actor and time):
  never the address or the text. Both are in the audit page's kind "E-Mail".
- The outbox holds user ids, proposal numbers and kinds, no address and no text; a row goes with
  its user or proposal, and a sent row is deleted after a day.
- The operations guide documents what a mail contains and who receives it
  ([Email notifications](../operate/email-notifications.md), and "Personal data" in
  [running.md](../operate/running.md)).

## Further decisions
Following the ADRs named above and the cheap safe default:

- **"A refresh that needs them"** is a refresh by someone else: an Expert brought the author's
  proposal up to date (possibly resolving conflicts), which the author should look at. A refresh
  by the author is their own action. (ADR-0023: conflicts are resolved by Experts; a KeyUser
  cannot act on "your proposal needs a refresh", so that is no mail.)
- **The digest window starts with the first waiting event** and the mail goes out when it ends
  (not "the first event at once, the rest later"): "events … within 10 minutes become
  one mail" read literally. A mail is therefore up to 10 minutes late.
- **The notifications read the timeline** instead of being called by `ProposalService`: one
  place, every channel, and no write path can be slowed or failed by mail.
- **The author's reply** goes to everyone whose Rückfrage on the proposal still stands, also
  after the review state was reset; a comment by a third person goes to the author only.
- **`C4V_PUBLIC_URL` is required with mail**: a mail whose link starts with
  `http://localhost:3000` helps nobody, and a startup error says so at once.
- **STARTTLS is required for a password on `smtp://`**, except to this machine.
- **The interview's mail choice is offered at the first start only**; accepting a changed notice
  later keeps what was chosen then. With mail off, a choice sent by a client is not stored.
- **An interview's author with a role** (a KeyUser who started their own interview) follows the
  same rule as an invitee: the Rückfrage mail only, and only with the choice ticked.
- **Reviewers are every account whose effective role is Expert or admin** (direct roles and IdP
  group mappings), as the review badge counts them. An account that should get no mail loses its
  role, turns the switch off, or has its sessions ended by an admin (next point).
- **Ending a person's sessions pauses their mails until they sign in again** (following [ADR-0024](0024-api-tokens-and-git-access.md)'s leaver checklist): the checklist's
  existing step is the stop, with no new admin action. A direct role is removed by an admin, but
  a mapped role cannot be: the stored groups change only at the next sign-in, which a leaver
  never makes. Rejected: a time bound on the last sign-in (it would also silence a reviewer who
  works by API token or git only) and clearing the stored groups (it would also take the role
  from the person's tokens, which the checklist handles on its own in step 2).
- **The check when the mail is sent is the full one**, not only "has a role": a review request
  needs the Expert or admin role and an open proposal, a participant's mail needs the app's own
  rule for the interview's proposal page.
- **The test mail is not queued**: the admin wants the outcome, so it is sent at once and
  answered with the SMTP server's sanitised message.
- **No mail in a public demo** ([ADR-0037](0037-public-read-only-demo.md), which landed beside
  this decision): the mode refuses to start with `C4V_SMTP_URL`, `C4V_SMTP_URL_FILE` or
  `C4V_MAIL_FROM`, as it refuses the mirror and the AI key ("no other way in or out"). Nobody
  there has an address from sign-in anyway.
- **No per-install switch in the UI and no digest setting**: the environment turns mail on, each
  person turns it off; the window is fixed at 10 minutes.

## Update 2026-12-11 — the interview invitation by mail

A person invited to an interview, above all one who has never signed in
([ADR-0017, update 2026-12-10](0017-interview-assistant.md)), had to be told by IT by hand. While
mail is on, the invitation now goes out by mail (story #386).

- **When:** an Expert or admin invites a known account (`createInterviewInvitation`) or an
  address (`createPendingInterviewInvitation`). A KeyUser's own interview gets none. Queued in
  the same request, in `interview_invitation_mails`: which invitation (an interview or a pending
  invitation, never both) and the department's display name; no address, no text.
- **Who, read when it goes out:** a known account's invitation while it is `invited` and
  unexpired, to the account's address unless the account is paused (`users.mail_paused`); a
  pending invitation while unexpired, to the address it waits for. A bound, revoked or expired
  invitation sends nothing (its row goes with it). There is no switch: the mail is the invitation
  itself, sent once.
- **Content:** who invited, the department, the focus areas, the note's first 200 characters as
  one line, the expiry (date and time in UTC) and one link to My Interviews (`C4V_PUBLIC_URL` +
  `/interviews`), in the account's language, for an address the workspace's, else German; the
  same escaping as every mail. No workspace content.
- **Delivery:** each round after the notifications; one mail per invitation; the claim, backoff
  (1 min doubling to 1 h) and 24-hour drop of a notification. The row is deleted once sent.
- **Audit:** `interview-mail` with the actor (who invited), the invitation's id, department and the
  invitee's user id when known; never the address or the text. It is listed with the interview
  events (kind `interviews`): `mail-queue` names a proposal, which an invitation does not have.

Following this decision's rules (environment only, no workspace content, never an address in a
log or the audit) and ADR-0017's (the invitation grants nothing the mail could widen).

## Update 2026-12-12 — the scheduled value stream review by mail

A value stream's weekly AI review ([ADR-0045, update 2026-12-12](0045-value-stream-ai-review-report.md#update-2026-12-12--the-weekly-schedule))
is made by the server, not by a person who waits for it, so the Experts hear of it by mail
(story #398). No other report mails: one started by hand is read where it was started.

- **Two kinds**, outside the proposals' `MAIL_KINDS` (they concern no proposal) and queued in
  `value_stream_report_mails` by the schedule's check, one row per recipient: *report available*
  (the review, the value stream's key and display name then, the score and the previous review's
  score) and *report skipped* (the value stream and the token limit that refused it). No address,
  no text.
- **Who, checked when queued and again when sent:** an address, the account not paused, the
  activity switch (`mail_activity`) not off, and the role: Expert or admin for *report available*,
  admin for *report skipped*. A skip mail goes to a person at most once in seven days; a sent row
  is kept eight days as that mark.
- **Content:** the stream's name, the score at the review's commit and its change against the
  previous review (both rounded as the app shows them, „kein früherer Bericht zum Vergleich“ when
  there is none), one link to the stream on the process map (`/r/main/process?stream=<id>&report=<report>`, the maturity panel open on it), for a
  skip the limit and a link to Administration → KI-Assistent. Never the review's text. The
  recipient's language, else the workspace's, else German; the same escaping as every mail.
- **Delivery:** each round after the invitations: claim, backoff and the 24-hour drop of a
  notification. **Audit:** no `mail-queue` event (it names a proposal); the review itself is the
  `value-stream-report` event, with the server as its actor.

## Update 2026-12-27 — one mail for a Word import

An import of fifty Word files makes up to fifty proposals
([ADR-0023, update 2026-12-27](0023-change-proposal-workflow.md#update-2026-12-27)), and each asked every Expert and
admin for a review by a mail of its own.

- **Collected per person and import** instead of per proposal: `review-requested` for the reviewers, `merged` and
  `declined` for the author. The window is the digest's: 10 minutes after the first event, and at most one mail per
  person and import in 10 minutes. A comment, a Rückfrage, a reply and a refresh stay mails about their proposal.
- **Content:** who did what to how many proposals, no title, and one link to the list of proposals filtered by the
  import.
- **Who, checked again when it is sent:** every proposal as before, so one that was closed meanwhile is not counted. The
  switches are the same. `mail-queue` is audited per proposal as before.
- **No new table and no new setting:** the outbox rows are the same; only which of them make one mail differs. Rows that
  wait during the upgrade go out as they would have.

## Update 2026-12-27 — whoever decides hears of it, and a weekly summary

Since [ADR-0051](0051-departments-approve-their-own-documents.md) a department approves its own documents, but the mails
still went to the Experts (story #573).

**Whose turn it is.** Each open proposal is somebody's: the **Experts'** and admins', a **department's**, when it changes nothing
but its documents and it has a KeyUser other than the proposal's author, or the Experts' **because of a conflict**, when the department could approve it otherwise.
The server decides it as ADR-0051 says, from the kept answer for the present heads.

- **Whoever's turn it is gets the mail about a new proposal**, not its author. An Expert gets none for what a department
  approves, unless they are a KeyUser of it.
- **What the only KeyUser of a department proposes is the Experts' turn**, as before this update. Whoever saves a text as a proposal wants a second
  look, and there is nobody else in the department to give it. This asks the Experts and takes nothing away: the author may still approve it
  ([ADR-0051](0051-departments-approve-their-own-documents.md) §2), and „Speichern und freigeben“ asks nobody.
- **When a later commit or a moved target changes whose turn it is**, those now responsible get that mail, **once for each
  proposal and side**, however often it goes back and forth. A conflict is a side of its own with a mail of its own (`review-conflict`). After
  the refresh it is the department's again, which has had its mail.
- **Checked twice**, when the mail is queued and when it is sent. A mail that still waits for somebody whose turn it is no more is taken
  back; if nobody of them had it, they are told should it be their turn again. While the answer is being worked out no mail goes out; after ten
  minutes without one the Experts are asked, as before.
- **A role that is given or taken is no news about a proposal.** Otherwise one click of an admin would send a mail for every open one.
  The list „Zu erledigen“ and the summary tell those who are responsible now.
- **What is open on the day of the upgrade is only taken note of**, and so is what is open when mail is first switched on and what changed while
  mail was off for more than a day. Mails to the Experts that wait at that moment go to whoever decides.
- **One Word import stays one mail** for each person, now to the KeyUsers of the departments it concerns. It waits until
  it is known for all its proposals who decides.

**The weekly summary.** On Monday from 05:00 UTC everyone who has something **new** under „Zu erledigen“ since the Monday before gets one mail: the
number of each kind and one link, **never a title, a text, a report or a name**. For KeyUsers it is about their departments, for Experts and
admins about systems and departments without a KeyUser, on `main` and in the scenarios together.

- Reports of readers and changed steps send no mail of their own: they come by the dozen while a process is being redrawn, and a mail about a
  report would carry its moment ([ADR-0052](0052-readers-report-mistakes-without-a-name.md)).
- The first Monday a person is known only takes note, so nobody hears of an old pile. So does one after a Monday that was left out.
- Stored per person: the Monday, short hashes of the entries that waited, whether a mail waits. No text, no address.
- The switch „Prüfanfragen“ turns it off as well. No `mail-queue` event, which names a proposal.

**Content.** The mail may say that a document waits for approval. It carries the proposal's title as before, never the
document's text and not the department's name.

## Consequences

- An install that sets no `C4V_SMTP_URL` behaves exactly as before: no outbound connection, no
  outbox rows, no menu entry.
- The server now holds one more credential (the SMTP login) and connects out to one more host.
  `docs/operate/install.md` lists it.
- Mail delivery is "at least once" in one case: a crash between the SMTP server's "queued" and
  the row being marked sent repeats that mail after two minutes.
- Other notification channels (chat, webhooks) stay out of scope.

## Alternatives considered

- **Calling the notifications from every write path** (`ProposalService`, the git hook, the
  interview submit): rejected, more places to forget and a mail problem inside a user's request.
- **Sending the first event at once and bundling the rest:** rejected, a Rückfrage with three
  comments would still be two mails.
- **Mail settings in the UI, stored in the database:** rejected as for the mirror (ADR-0031): an
  admin session could point the server's mail and its login at another host.
- **A minimal own SMTP client on `net`/`tls`:** kept as the fallback of the issue had nodemailer's
  licence not passed; it passes (MIT-0).
- **Mail on by default for interview participants:** rejected, an invitee has no role and no
  earlier relation to the app; the mail is their own choice beside the notice.
