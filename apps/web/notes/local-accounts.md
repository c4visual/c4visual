# Local accounts (ADR-0038)

Following the maintainer's decision and docs/design/README.md
("Administration · Lokale Konten", words only): built from the parts of "Direkte Rollen" and the
token page's shown-once dialog, no look of its own.

- **`/admin/local-accounts`** (`features/admin/local-accounts-page.tsx`,
  `routes/admin.local-accounts.tsx`): the `AdminPage` frame (tab "Lokale Konten" after "Direkte
  Rollen", palette entry), the note, the panel "Konten" with the table (PERSON with the chip "Ihr
  Konto" on the session's own row, BENUTZERNAME, ROLLEN as chips through `useMappingRole`, LETZTE
  ANMELDUNG, STATUS, the row actions; no fixed minimum width, so at 1024px the date and the
  buttons wrap inside the card rather than off its edge; the row actions stay sticky at
  the card's right edge, as the matrix's frozen column, and draw the table's line at their left
  edge through `data-covered` while columns lie under them). While the answer says `enabled: false`, the page shows
  `OffNote` instead (`off.auto` with the link to "Rollen-Zuordnung", `off.false`) and no action.
- **Rules** (`features/admin/local-accounts.ts`, pure, plus the queries): `accountState`
  (`disabled` wins, then `oneTime`, else `active`), `accountActions(account, self)` (reset and
  disable or enable; delete only with `lastLoginAt` `null`; the own row has no action: the
  server refuses to reset, disable or delete the caller's account, and a reset would sign the
  admin out before the one-time password is read), `createAccountProblem` and `accountActionProblem` (how a failed call reads),
  `localAccountsQuery`, `useCreateLocalAccount` and `useLocalAccountAction` (both `gcTime: 0`:
  the mutation cache keeps no one-time password; a change reloads the list, "Direkte Rollen" and
  the audit log).
- **Dialogs** (`features/admin/local-account-dialogs.tsx`): `CreateLocalAccountDialog` (the form
  with `RoleFields`, then `OneTimePassword` in the same dialog: user name, one-time password and
  the sign-in page's address, each a `CodeBlock` with `CopyButton`; while it shows, only × and
  "Fertig" close, as "Token angelegt") and `LocalAccountActionDialog` (one confirmation for
  reset, disable, enable and delete; after a reset it shows `OneTimePassword`; a 404 closes and
  the page says the account was gone; a delete refused with 409 says to disable instead). While
  either request runs, nothing closes the dialog („Abbrechen“ disabled, Esc and a click outside
  prevented): a close would drop the answer and its one-time password, though the server acted.
  A row button's accessible name starts with its visible label (WCAG 2.5.3): „Passwort
  zurücksetzen: Anna Weber“.
- **Sign-in** (`components/auth/sign-in-page.tsx`): `signInPlan` reads `AuthMethods.localAccounts`
  (`accounts`): the form then always shows, beside the OIDC button when there is one, and nothing
  redirects to the IdP. `LocalLoginForm` turns a `password_change_required` answer into
  `NewPasswordForm` ("Neues Passwort festlegen"), which keeps the typed user name and one-time
  password in its state only, checks the new password with `newPasswordProblems`, and signs in
  with `useLoginWithNewPassword` (`lib/auth.ts`, `gcTime: 0`). `invalid_password` marks the field
  with the server's rule, `invalid_credentials` says the one-time password no longer counts, and to sign in with the new one if it was set just now.
- **Konto · Passwort ändern** (`features/account/password-page.tsx`, `routes/account.password.tsx`):
  the form only for `session.localAccount`; anyone else reads that the password is not managed
  here. `features/account/password.ts` has the form rules (`newPasswordProblems`: the contract's
  `passwordProblem` plus `missing` and `mismatch`; `serverPasswordProblem`; `passwordProblemText`),
  `features/account/new-password-fields.tsx` the two fields both forms share. The session carries
  no user name, so `is_username` is the server's to say. A throttled check (429
  `too_many_attempts`: the login throttle or the full hashing queue) reads
  `account.password.tooManyAttempts` with the wait in whole minutes from `retryAfterSeconds`, as
  the sign-in does. The account menu and the palette offer
  "Passwort ändern" to a local account only. With a role the menu/palette keep `/account/password`;
  without one the menu uses `/interviews/password`, reusing the same page in `ParticipantShell`.
  The parent `requireIdentity` guard admits any signed-in identity, independent of interview grants;
  `/account` keeps its role guard. No palette, company navigation, ref/model or grant lookup is
  added to the participant shell. A nonlocal direct visit reads the existing explanation.
- **A lost answer** (#1020, [lost answers](../../server/notes/lost-answers.md)): a password may be changed, an account created or a password reset although the page got no answer, and the browser may have sent the request
  twice by itself. So it says that nobody knows and what to try first (`account.password.unknown`, `shell.signIn.newPassword.unknown`, `admin.localAccounts.create.unknown`, `…confirm.reset.unknown`), and `wrongCurrent`, `expired` and
  `usernameTaken` name the case that it was done just now.
- **Protokoll:** ART "Lokale Konten" (`local-accounts`); `auditWhat` reads a `local-account`
  event by its action (`localAccountCreated`, `…PasswordReset`, `…Disabled`, `…Enabled`,
  `…Deleted`, `…PasswordChanged`, and `…PasswordChangedOwn` when the actor is the account).
- **Tests:** `test/local-accounts-rules.test.ts` (plan, states, actions, problems, password
  rules, audit sentences), `test/local-accounts.test.tsx` (the page, the dialogs, the sign-in
  with a one-time password, the password page), `test/roleless-password.test.tsx` (menu with/without
  grants, own password, nonlocal refusal and company-query privacy; `mockApi`'s
  `loginWithNewPassword` starts the session it answers), E2E `e2e/demo/local-accounts.spec.ts` (project `demo`, whose stack sets
  `C4V_LOCAL_ACCOUNTS=true` beside the mock IdP: `DEMO_SETTINGS` in `scripts/e2e.mjs`). The
  admin declines the proposal in Expert mode (admins start in Management mode, which has no
  review action) and then puts Management back and clears the stored mode
  (`PUT /api/v1/me/preferences {}`): the guides' screenshots follow on that stack in the admin's
  default mode. The roleless account's participant-shell check signs in in a browser context of
  its own: the admin's landscape keeps loading and polling (`/api/v1/refs`, the model,
  the proposals' activity), and on a shared page those requests were counted as the account's
  company reads.
