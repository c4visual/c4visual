# Local accounts (ADR-0038)

`local-accounts.ts`: people an admin creates in the app, for an install without a company login.

- **Setting:** `LOCAL_ACCOUNT_SETTINGS` (`auto`, `true`, `false`; `C4V_LOCAL_ACCOUNTS`) and
  `localAccountsEnabled(setting, oidcConfigured)`: `auto` is on exactly without OIDC.
- **Schemas:** `LocalAccountUsername` (2-64 characters of `a-z 0-9 . _ - @`, lower case, starting
  and ending with a letter or digit; `normalizeLocalUsername` trims and lower-cases what a sign-in
  typed), `LocalAccount { id, username, displayName, email, roles, createdAt, lastLoginAt,
  disabled, mustChangePassword }` (never a password or hash; `roles` are the person's direct role
  assignments), `LocalAccountsResponse { enabled, setting, oidc, accounts }`,
  `CreateLocalAccountRequest { username, displayName, email?, role, department? }` (the
  department rule of the role assignments; no password field: the server generates it),
  `LocalAccountPassword { account, password }` (the one-time password, in the create and reset
  answers only), `ChangePasswordRequest { currentPassword, newPassword }`,
  `LoginWithNewPasswordRequest { username, password, newPassword }`.
- **Password rules:** `passwordProblem(password, username, current?)` answers the first rule a
  new password breaks (`PASSWORD_PROBLEMS`: `too_short` below `LOCAL_PASSWORD_MIN` 12 characters,
  `too_long` above `LOCAL_PASSWORD_MAX` 256, `is_username`, `common` (a small built-in list of
  12+ character passwords, compared without case, or one block of up to 4 characters repeated),
  `unchanged`) or `undefined`. Characters are code points. The web app and the server both call
  it; the server decides (`invalid_password` with `InvalidPasswordDetails { reason }`).
- **Routes** (appended): `listLocalAccounts`, `createLocalAccount` (201), `resetLocalAccountPassword`,
  `disableLocalAccount`, `enableLocalAccount`, `deleteLocalAccount` (204) under
  `/api/v1/admin/local-accounts[/:id[/password|/disable|/enable]]`, admin and `tokenScope: none`;
  `changePassword` (`POST /api/v1/account/password`, role `authenticated`, session only, 204);
  `loginWithNewPassword` (`POST /api/v1/auth/login/password`, public, answers `Session`).
  `login` also answers 403 `password_change_required` for an account that holds a one-time
  password: no session starts.
- **Errors** (appended): `password_change_required` (403), `invalid_password` (422),
  `local_accounts_disabled` (409: every write while the setting is off).
- **Session and methods:** `Session.localAccount` (optional, `true` only for a local account:
  Konto · Passwort ändern) and `AuthMethods.localAccounts` (optional, `true` while local
  accounts are on: the sign-in page shows the form for everyone). Both absent otherwise, so
  older answers and exact-equality tests keep their shape.
- **Audit:** type `local-account`, kind `local-accounts`, `AuditEntry.account`
  (`AuditLocalAccount { user, username, action }`, `LOCAL_ACCOUNT_ACTIONS`: `create`,
  `password-reset`, `disable`, `enable`, `delete`, `password-change`), left out on other events.
