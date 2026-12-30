# Email notifications

<p class="lead">Tell people by email that a change proposal waits for them: what is sent to whom, the SMTP setup, the test mail and the status page.</p>

A reviewer hears about a new proposal, an author about a Rückfrage, a comment, the acceptance or
the decline ([ADR-0036](../adr/0036-email-notifications.md)). It is **off** until you name your
SMTP server in the environment. Logs, the audit log and personal data are in [Running
C4visual](running.md).

Labels in `„…“` are quoted as the English interface shows them, with the German one beside it.

## What is sent, to whom

A mail goes to the email address a person's sign-in brought along (the `email` claim of your
identity provider), or, for a [local account](sign-in.md#without-a-company-login), to the address
an admin typed when creating it (an account without one gets no mail). An interview invitation for
someone who has not signed in yet goes to the address it was made for. The local admin has no
address and gets no mail.

| What happened | Who gets a mail |
|---|---|
| A new proposal (from the app, an MCP client, a git push or an interview) | every Expert and admin, not its author. A proposal that changes nothing but documents of one department goes to the **key users of that department** instead. If the author is its only key user, or it has none, the Experts and admins get it |
| Somebody else has to decide on an open proposal now, because a commit was added or its target moved | those who decide now, once for each proposal |
| A proposal its department could approve conflicts with its target | every Expert and admin, once for each proposal |
| Something new came under „To do“ in the last week (knowledge sources left out) | the key users of the department; for documents about systems and departments without a key user the Experts and admins. **One summary on Monday**, with numbers only |
| Somebody who may decide on the proposal marked a comment as Rückfrage („Changes requested“): an Expert, an admin or, for documents of their department, a key user | the proposal's author |
| Someone else commented | the author |
| The author replied | everyone who asked a Rückfrage on that proposal |
| The proposal was accepted or declined | the author |
| Someone brought in Word files | the key users of the departments concerned, else every Expert and admin, not the person who brought them in: **one mail for the whole import**, with the number of proposals and a link to them |
| Proposals of a Word import were accepted or declined | their author, collected in the same way |
| An Expert updated the proposal to the current state (a refresh) | the author |
| An Expert or admin invited someone to an interview | the invited person: their account's address, or the address an invitation for someone who has not signed in yet waits for |
| A value stream's weekly schedule made an AI review (subject *Value stream report available*) | every Expert and admin who keeps „Activity on my proposals“ on |
| A value stream's weekly schedule skipped a review because a token limit refuses it (subject *Report skipped: budget exhausted*) | every admin who keeps „Activity on my proposals“ on, at most once a week |

- **Never about one's own action**, and only to people who may open the proposal: their role is
  checked when the mail is queued and again when it is sent. A review request also goes out only
  while the proposal is still open and the person still decides on it. C4visual needs a moment to work out who does; if it cannot within ten
  minutes, it asks the Experts.
- **One mail per person and proposal in 10 minutes.** Everything that happens on one proposal
  within 10 minutes arrives as one mail, 10 minutes after the first event. A Rückfrage with three
  comments is one mail, not three. The proposals of one Word import count as one here: at most one mail per person
  and import in 10 minutes. A comment on one of them is a mail of its own.
- **A mail contains** who did what, the proposal's number and title, the first 200 characters of
  the comment it is about, one link to the proposal, and a footer that says why the person got
  it and where to turn it off. It contains no architecture content, no diff and no decline
  reason. Plain text with a simple HTML part, in the person's language (their choice in the app,
  else the workspace's `defaultLocale`, else German).
- **Interview participants** get no mail unless they tick „Let me know by email when IT requests
  changes to my proposal“ („Per E-Mail Bescheid geben, wenn es zu meinem Vorschlag eine Rückfrage
  gibt“) when they start the interview. It is off by default, and it covers only the Rückfrage.
- **Each person turns mails off** in the account menu (their initials, top right) →
  „Notifications“ („Benachrichtigungen“): one switch for review requests and the weekly summary (key users, Experts and admins),
  one for activity on their own proposals. Both are on by default. An interview participant
  without another role who did not tick the box sees no switch there, only that no mail was
  agreed.

- **The weekly summary** comes on Mondays from 05:00 UTC, and only when something was added since the Monday before: a document to approve, a Rückfrage, a
  reader's report, a changed step. It names how many of each wait, on `main` and in scenarios together, and has one link. It never contains a title, a text, a report or
  a name. Reports and changed steps send no mail of their own. **Knowledge sources never cause a mail:** an update that failed or waits for a decision stands only
  under „To do“ in „Review“, so Experts look there. The first Monday after the upgrade, after you turned mail on or after a person got their role
  only takes note of what waits. While C4visual is still working out what waits, for example right after you connected an existing repository, the summary waits, too. After six hours the log says
  `summary mails are late`, and the summary goes out as soon as everything is known, until Friday 05:00 UTC. After that it is left out, the log says so, and the one on the next Monday tells what was added.

- **An interview invitation** goes out once, shortly after the invitation, while it still waits:
  not for a KeyUser's own interview, not once the person has begun, not after a revoke or the
  expiry, and not to a paused account. It says who invited them, for which department, the focus
  and the first 200 characters of the note, until when the invitation is valid and the link to
  „My Interviews“ („Meine Interviews“). It is in the person's language, for an address that has
  not signed in yet in the workspace's. It has no switch: it is the invitation itself. Without
  mail, the invitation dialog gives a text to send instead.

- **A scheduled value stream review** ([Weekly reviews](ai-assistant.md#weekly-reviews)) mails
  the Experts and admins who keep „Activity on my proposals“ on: the value stream's name, its
  maturity score and the change since the previous review, and one link that opens the review
  on the process map. It never contains the review's text. A review the schedule skipped for the
  budget mails those of them who are admins, each at most once a week, with the value stream, the limit that
  refused it and a link to „AI assistant“. A review started by hand mails nobody, nor does a
  quiet week (`main` unchanged) or a schedule that rests while the assistant or value streams are off. Both are in
  the person's language, else the workspace's.

The in-app notifications (the numbers at „Review“ and „My area“, „To do“, the unread markers, „My proposals“) work with or
without mail.

## What changes with release 0.6.1

Does your install send mails already? Then more people get some from 0.6.1 on, above all your **key users**. An install without mail sends none of these; the other changes of 0.6.1 come there too.

| New or different | Who gets it | The first one comes |
|---|---|---|
| **A document waits for approval.** Somebody proposed a change of nothing but documents of one department | The key users of that department. Until now they got no mail about proposals of other people. Experts and admins get this one only when the department has no key user besides the author | With the first such proposal after the upgrade, some ten minutes after it was sent. Whoever wrote it gets none |
| **Such a proposal needs an Expert after all**: it is in conflict, or somebody added more than documents | Experts and admins, once for each reason | When it happens for the first time |
| **The weekly summary**: how much waits under „To do“ („Zu erledigen“) | Key users, Experts and admins, each only when something was added for them since the last Monday | On the **second** Monday after the upgrade at the earliest, from 05:00 UTC (in Germany 6 a.m. in winter, 7 a.m. in summer). The first Monday only takes note |

**The upgrade itself sends no mail** about what is already open that day. You find it under „To do“ and in „Review“ („Prüfung“). A mail that was already waiting to
be sent still goes out, to whoever decides now.

**Check that your key users can be reached.** When none of a department's key users has an email address, or all of them turned the
mails off, nobody gets a mail about such a proposal. Up to 0.6.0 every Expert and admin got one. It then waits under „To do“ and in the list at
„Review“ until somebody looks there.

*Before you upgrade:* make sure that the key users have an email address. Tell your key users that these mails will come, and what for. Update your record of processing activities, and tell the works council if you have one
([what else to tell it](documents.md#who-approved-a-text-is-visible-to-everyone)).

**Who turns them off, and where:**

- *Each person for themselves:* account menu (the initials, top right) → „Notifications“ („Benachrichtigungen“) → „Review requests“
  („Prüfanfragen“). This one switch covers both the approvals and the weekly summary. It is on until the person turns it off.
- *An admin for everybody:* only all mails together, [as below](#turn-it-off). There is no switch for one kind of mail, and an admin cannot set
  the switch of another person.
- *Whoever should not approve texts* must not have the role key user for the department. Then they get none of its mails either.

## Before you turn it on

- **Data protection.** Mail adds a processing of names and addresses and sends proposal titles
  and the start of comments through your mail system. Tell the people concerned, add it to the
  record of processing activities, and involve the works council if you have one, as for the
  [audit log](running.md#audit-log). This note is no legal advice.
- **Addresses come from sign-in, with two exceptions.** If mails should reach people, your
  identity provider must send the `email` claim ([Sign-in](sign-in.md)); the claim is read at each
  sign-in. The first exception is an interview invitation for someone who has not signed in yet:
  the Expert or admin who invites them types the address, and only the invitation goes to it. The
  second is a [local account](sign-in.md#without-a-company-login), in an install without a company
  login: its optional address is what the admin typed in „Create account“ („Konto anlegen“).
- **Leavers.** A person gets mails as long as their account has a role, and a role from an IdP
  group mapping stays with the account after you removed the person in the IdP: C4visual learns
  the groups only at sign-in. So take the [leaver steps](sign-in.md#leavers-offboarding) for
  someone who left: removing a direct role stops their mails, and „End sessions“ („Sitzungen
  beenden“, step 1) stops them for every account, mapped roles included, until the person signs
  in again. The same holds for a guest account with an external address. For a local account,
  „Disable“ („Deaktivieren“) and „Reset password“ end its sessions and so stop its mails the
  same way.
- **The server connects out to your SMTP server**, and to nothing else for mail. Allow that
  connection in your firewall.

## Set it up

1. Create a mailbox or a relay permission for C4visual on your mail server, with a sender address
   it may use (for example `c4visual@example.com`).
2. In `.env` next to `compose.yaml` set:

   | Variable | Value |
   |---|---|
   | `C4V_SMTP_URL` | `smtp://[user:password@]host[:port]` (STARTTLS, port 587 unless you name one) or `smtps://[user:password@]host[:port]` (TLS from the start, port 465). Percent-encode special characters in the user name and password (`@` is `%40`, `:` is `%3A`, `/` is `%2F`) |
   | `C4V_SMTP_URL_FILE` | Instead of `C4V_SMTP_URL`: the path inside the container of a file that holds the URL (a Docker secret, mounted with a Compose override). Set only one of the two |
   | `C4V_MAIL_FROM` | The sender: `c4visual@example.com` or `C4visual <c4visual@example.com>` |
   | `C4V_PUBLIC_URL` | Already set for the install: the links in the mails start with it |

3. Restart: `docker compose up -d`. A value the server cannot use stops the start and names the
   variable, never the value.
4. Sign in as an admin with a company account (one that has an email address), open
   „Administration“ → „Email“ („E-Mail“) and press „Send me a test email“ („Testmail an mich
   senden“). The page says whether your SMTP server took the mail; if not, it shows the server's
   answer.

Mail runs only with both `C4V_SMTP_URL` (or its file) and `C4V_MAIL_FROM`. With one of them the
page names the missing variable and nothing is sent.

### Encryption and the login

- `smtps://` encrypts from the first byte. `smtp://` starts plain and upgrades with STARTTLS when
  the server offers it.
- With a password in an `smtp://` URL, C4visual sends **only** after STARTTLS, so the login never
  crosses the network in the clear. A server without STARTTLS then fails with a TLS error: use
  `smtps://`, or a relay that needs no login. The exception is a server on the same machine
  (`localhost`, `127.0.0.1`).
- A mail server whose certificate a company CA signed needs that CA in the container: mount the
  PEM file and set `NODE_EXTRA_CA_CERTS` to its path in `compose.override.yaml`, as
  [Behind a TLS-inspecting proxy](install.md#behind-a-tls-inspecting-proxy) shows.
- The login is read at startup and kept in memory. It is in no page, no API answer, no log line
  and no audit entry; an SMTP error is shown without it and without any mail address.

## The status page

„Administration“ → „Email“ („E-Mail“), for admins:

| Field | Shows |
|---|---|
| „State“ („Zustand“) | „Off“ („Aus“): not configured. „Ready“ („Bereit“): configured, nothing sent since the server started. „Delivered“ („Zugestellt“): the last mail went out. „Failing“ („Fehlgeschlagen“): the last delivery failed |
| „SMTP server“ | Host and port, never the login |
| „Sender“ („Absender“) | `C4V_MAIL_FROM` |
| „Links start with“ („Links beginnen mit“) | `C4V_PUBLIC_URL` |
| „Waiting“ („Wartend“) | Notifications in the outbox: waiting for their 10 minutes, or for a retry |
| „Last success“ („Letzter Erfolg“) | When the last mail was handed to your SMTP server (since the server started) |

When a delivery fails, C4visual retries that mail by itself: after one minute, then two, four and
so on up to one hour, for 24 hours. A failed delivery also ends the round; the next waiting mail
is tried in the next round, 30 seconds later. After that the notification is dropped and the log has a line `mail
notification dropped after 24 hours` with the proposal and the person's user id. A failing mail
server never stops or slows anyone's work in the app.

The log lines are `mail sent`, `mail delivery failed` (with the server's answer, sanitised) and
`mail round failed`; none carries an address.

## Personal data and the audit log

- The **audit log** („Administration“ → „Audit log“ („Protokoll“), kind „Email“) records that a
  mail was queued, with its kind, the proposal and the recipient, and each test mail with the
  admin who sent it. It never records an address or a mail's text.
- The **outbox** in the database holds, per waiting notification, the person's user id, the
  proposal's number, the kind and whose turn it is; no address and no text. For each open proposal it keeps who was told, for the
  weekly summary per person the Monday and short check sums of what waited then. A sent entry is deleted after a day, a
  waiting one with its person or proposal. A waiting invitation mail holds only which invitation
  and the department's name; it is deleted once sent or with its invitation, and its queueing is
  in the audit log (kind „Interviews“), without the address. A waiting mail about a scheduled
  value stream review holds the person's user id, the value stream's key and name and the scores
  (or the limit that skipped it); a sent one is kept eight days as the mark of the weekly skip
  mail. The review it is about is in the audit log (kind „Interview AI settings“) without a person.
- The mails themselves are in your mail system and the recipients' mailboxes, under your mail
  retention. Redacting a proposal's title or deleting a comment in C4visual
  ([Personal data](running.md#personal-data)) does not reach mails already sent.

## Try it with a local mail catcher

To see the mails without a real mail server, run [Mailpit](https://mailpit.axllent.org/) (MIT
licence), which accepts every mail and shows it in a web page.

For an install from `compose.yaml` (the network is named after the Compose project; `docker
network ls` shows it):

```sh
docker run -d --rm --name mailpit --network c4visual_default \
  -p 127.0.0.1:8025:8025 axllent/mailpit
```

```sh
# .env
C4V_SMTP_URL=smtp://mailpit:1025
C4V_MAIL_FROM=C4visual <c4visual@example.com>
```

Then `docker compose up -d`, press „Send me a test email“, and open `http://localhost:8025`. For
local development (`pnpm dev`) publish the SMTP port as well (`-p 127.0.0.1:1025:1025`, without
`--network`) and set `C4V_SMTP_URL=smtp://localhost:1025` and `C4V_PUBLIC_URL` in
`apps/server/.env`. Stop the catcher with `docker stop mailpit`.

## Turn it off

Remove `C4V_SMTP_URL` (or `C4V_SMTP_URL_FILE`) and `C4V_MAIL_FROM` from `.env` and restart.
Nothing is sent while it is off. When mail is turned on again, what happened in the last 24 hours
is still mailed; anything older is skipped, and so is what changed meanwhile about who decides on open proposals.
