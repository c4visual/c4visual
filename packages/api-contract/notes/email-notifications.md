# Email notifications (ADR-0036)

`mail.ts`: `MAIL_VARIABLES` (`C4V_SMTP_URL`, its `_FILE`, `C4V_MAIL_FROM`, `C4V_PUBLIC_URL`),
`MAIL_REQUIRED_VARIABLES` / `MailRequiredVariable` (the URL and the sender), `MAIL_KINDS` /
`MailKind` (`review-requested`, `changes-requested`, `commented`, `author-replied`, `merged`,
`declined`, `refreshed`, `review-conflict`), `MAIL_TOPICS` / `MailTopic` with `mailTopicOf` (the switch a kind
belongs to: `review` or `activity`), `MAIL_STATES` / `MailState` (`off`, `idle`, `ok`,
`failing`), `MailStatusResponse` (`state`, `configured`, `missing`, `host`, `from`,
`publicUrl`, `queued`, `lastSuccessAt`, `lastError { message, since }`, `recipientAddress`),
`TestMailResponse` (`sent`, `error`) and `MyMailResponse` (`configured`, the caller's own
`address`). No field for a login, a server or a recipient to set. `mailStatus`
(`GET /api/v1/admin/mail`) and `sendTestMail` (`POST /api/v1/admin/mail/test`, no body,
`conflict` when off or the caller has no address) are admin and session only; `myMail`
(`GET /api/v1/me/mail`) is `authenticated` and session only. `UserPreferences` has the switches
`mailReview` and `mailActivity` (missing means on), `Session` the optional `mail` (set while
mail is configured), `BeginInterviewRequest` the optional `mailNotifications`. The audit log has
`mail-queue` (`AuditMail`: the kind and the recipient as `AuditUser`, with `proposal`) and
`mail-test`, and the kind `mail`. Tests: `test/mail.test.ts`.
