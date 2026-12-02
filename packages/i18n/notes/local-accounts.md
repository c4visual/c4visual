# Local accounts (ADR-0038)

`ui.admin.localAccounts.*` and `ui.admin.tabs.localAccounts` are Administration · Lokale Konten:
the page (`title`, `subtitle`, `note`, `off.auto` / `off.false` with `<code>` and `<a>`, `column.*`,
`state.*`, `action.*` with a `…Named` twin taking `person`, `status.*`), the create dialog
(`create.*`), the shown-once state (`oneTime.*`, `once` with `<b>`) and the confirmations
(`confirm.<reset|disable|enable|delete>.{title,description,confirm}`, `description` takes
`person`). `ui.account.password.*` is Konto · Passwort ändern and the new-password fields of the
sign-in page; `problem.<PasswordProblem|mismatch|missing>` are the rule sentences (`too_short`
takes `min`, `too_long` `max`). `ui.shell.signIn.newPassword.*` is "Neues Passwort festlegen",
`ui.shell.signIn.local.accountsTitle` the form's heading beside the company sign-in. The audit
sentences are `ui.admin.audit.what.localAccount*` (`person`, `username` in `<code>`), the kind
`ui.admin.audit.kind.localAccounts`.
