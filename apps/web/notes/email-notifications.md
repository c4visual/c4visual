# Email notifications (ADR-0036)

Built from approved parts only (docs/design/README.md "Konto · Benachrichtigungen" and
"Administration · E-Mail"); nothing adds a token, a colour or a shape.

- **Konto · Benachrichtigungen** (`features/account/notifications-page.tsx`,
  `notifications-query.ts`; `/account/notifications`, and `/interviews/notifications` in the
  participant shell for an account without a role): the API token page's header and panel, the
  status line above the body, and the interview settings' checkbox row. `myMailQuery`
  (`ROUTES.myMail`) says whether the server sends mails and the caller's own address; while it
  does not, the page says so and shows no switch. An account without a role and without
  `interviewConsent` sees the `noConsent` line instead of the switches.
  "Prüfanfragen" for KeyUsers, Experts and admins (`ROUTES.mergeProposal.role`, since a KeyUser approves documents), "Aktivität zu
  meinen Vorschlägen" for everyone; its hint names what the server sends: every kind of activity
  (`activityHint`) with a role, only the Rückfrage on the interview's proposal
  (`activityHintInterview`) without one. A switch is on unless the stored preference is `false`
  (`mailSwitchOn`); `useSetMailSwitch` writes through the preferences route from the stored set
  (`readUserPreferencesForWrite`, the audience provider's rule and mutation scope
  `user-preferences`), storing "on" as
  the missing field.
- **Administration · E-Mail** (`features/admin/mail-page.tsx`, `mail-query.ts`; `/admin/mail`,
  the last tab): the mirror page's parts: the off note with the variables still to set
  (`MAIL_VARIABLES`) and the guide link (the installed help in the reader's language,
  `docsUrl`, a new tab), the Status panel's facts (state chip, SMTP host, sender,
  link base, waiting notifications, last success), the failing note. "Testmail an mich senden" is
  the header's primary action while configured, disabled without an address of one's own
  (`recipientAddress`); the answer shows as the status line, the SMTP server's sanitised message
  or the request's failure. Non-admins get the admin-only note and fetch nothing.
- **Entries:** the account menu's "Benachrichtigungen" (bell icon) and the palette's entry only
  while `session.mail` is true; the palette's "E-Mail" for admins.
- **The interview's mail choice** (`features/interviews/participant-page.tsx`): a checkbox under
  the data notice, off by default, shown at the first start only and only while `session.mail`;
  "Interview beginnen" then sends `mailNotifications` with the notice version.
- **Audit page:** `mail-queue` reads "hat für … eine E-Mail zu Vorschlag … vorgemerkt (…)" with
  the kind's word (`admin.audit.mailKind.*`), `mail-test` "hat eine Testmail an die eigene
  Adresse gesendet"; kind "E-Mail".
- Texts: `account.notifications.*`, `admin.mail.*`, `admin.tabs.mail`,
  `interview.participant.mailConsent*`, `shell.account.notifications`, `shell.palette.*`.
  Tests: `test/account-notifications.test.tsx`, `test/admin-mail.test.tsx`, and the mail cases
  of `test/admin-audit.test.tsx` and `test/interview-participant.test.tsx`.
