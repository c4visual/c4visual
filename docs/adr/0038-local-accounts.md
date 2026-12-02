# ADR-0038: Local accounts managed by an admin

- **Status:** Accepted (the details following
  [ADR-0008](0008-roles-department-scope-oidc.md), [ADR-0021](0021-one-write-path.md),
  [ADR-0024](0024-api-tokens-and-git-access.md) and core invariant 8)
- **Date:** 2026-11-14
- **Updated:** 2026-11-15, await stand-in credential initialization before attempts (following
  this decision's one-scrypt contract); 2026-11-27, the quick start's logins come with the demo
  load as ready accounts (see "The quick start's logins" below).
- **Touches:** [ADR-0008](0008-roles-department-scope-oidc.md) (a third way to sign in beside OIDC
  and the bootstrap admin; roles and department scope unchanged),
  [ADR-0024](0024-api-tokens-and-git-access.md) and [ADR-0034](0034-mcp-oauth.md) (tokens and MCP
  sign-in work for a local account as for anyone), [ADR-0037](0037-public-read-only-demo.md) (a
  public demo has no local accounts).

## Context

[ADR-0008](0008-roles-department-scope-oidc.md) makes OpenID Connect the sign-in and keeps one
local bootstrap admin from the environment for first setup and break-glass access. The release
review of 2026-11-14 found what that means for a company without an identity provider (no Entra
ID, Keycloak or AD FS): the install has exactly one account. A pilot cannot try roles, department
scope or the review of a proposal by a second person, and a small company that starts with the
tool has nobody but "admin" in its history.

## Decision

- **Local accounts are app data in PostgreSQL.** A local account is a row of `users` (provider
  `local-account`, the user name as `subject`, display name, optional email, created, last
  sign-in) with its credential in `local_accounts` (scrypt hash with the parameters of the
  bootstrap admin, `must_change_password`, `disabled_at`). They are users like any other: roles
  and department scope are the existing direct role assignments (Administration · Direkte
  Rollen), and no authorization path knows them (invariant 8). Nothing of it lives in git
  (invariant 1).
- **Admins manage them**, on the Administration tab "Lokale Konten", from a login session only
  (ADR-0024): list (name, user name, roles, last sign-in, status), "Konto anlegen" (user name,
  name, optional email, the first role and department), "Passwort zurücksetzen", "Deaktivieren" /
  "Aktivieren", "Löschen". The page is built from the parts of "Direkte Rollen" and the token
  page's shown-once dialog; it has no look of its own.
- **One-time passwords.** The server generates the initial password (four groups of five
  characters, about 99 bits) and shows it once; only its hash is stored. A sign-in with a one-time
  password starts **no session**: the server answers `password_change_required`, the sign-in page
  shows "Neues Passwort festlegen", and a second request with the one-time password and the new
  one replaces it and starts the session (`POST /api/v1/auth/login/password`). So no session ever
  exists that must be fenced off from the rest of the API, and every route keeps its one check
  (following invariant 8: the alternative, a session that may only change its
  password, would need a new rule in the access hook). A reset gives a new one-time password and
  ends the person's sessions; API tokens stay.
- **Disable, not delete.** "Deaktivieren" ends the person's sessions, revokes their API tokens
  and MCP connections (one `token-revoke` event each) and refuses the sign-in; "Aktivieren" lets
  them in again with the password they had, tokens do not come back. "Löschen" exists only for an
  account that never signed in; any other is disabled, so the audit log and the authorship of its
  changes keep their person. An admin neither resets, disables nor deletes their own account
  (another admin, or the
  bootstrap admin, can). A reset counts because it ends every session of the account, also the
  one that asks for it, before the one-time password is read; an admin changes their own
  password under Konto · "Passwort ändern".
- **The person changes their own password** under Konto · "Passwort ändern" (current and new
  password). Their other sessions end; the one that changed it stays.
- **The sign-in page** shows the user name and password form when local accounts are on: alone,
  or beside the company sign-in button when OIDC is configured (then nothing redirects to the
  IdP automatically). The bootstrap admin from the environment keeps working as break-glass
  access, is checked first, and is not listed as an account; no account may take its user name.
- **On by default only without OIDC.** `C4V_LOCAL_ACCOUNTS` = `auto` (the default: on exactly
  while no OIDC provider is configured), `true`, `false`. With OIDC and `auto`, the tab explains
  that accounts come from the company login and how to turn local ones on on purpose. While they
  are off, no local account signs in or is managed, and at startup their sessions and API tokens
  end like those of any sign-in provider that is no longer configured. The rows stay:
  turning the setting on again lets the people in.
- **Password rules** (current NIST guidance, SP 800-63B): at least 12 characters, at most 256,
  not the user name, not one of a small built-in list of the most common passwords (also no
  short block repeated), not the password it replaces. No composition rules, no forced rotation,
  no email reset (an admin resets). The list is built in: no download, no request to another
  service. The same function (`passwordProblem`, `@c4visual/api-contract`) checks in the web app
  and on the server, which decides.
- **One check, one gate.** A user name and password is checked in one place
  (`auth/local-accounts.ts`, `Credentials`): the bootstrap admin's hash, an account's, or a
  stand-in hash for an unknown user name or accounts switched off. A disabled account still
  verifies its stored hash before refusal. `createCredentials` awaits one stand-in hash at
  startup, with the app's configured scrypt parameters, before returning credentials; `buildApp`
  awaits it before accepting requests. After initialization every credential verification
  performs one scrypt run, including the first unknown name. Initialization is separate work,
  not another KDF inside that first attempt. With both local methods off, no stand-in is prepared
  and verification refuses without a KDF. These counts do not promise equal end-to-end request
  timings. Hashing a new password goes through the same place. The login throttle (one verification at a
  time, a failure limit per client address, 429 with `Retry-After`) wraps both sign-in routes
  and current-password checks. All new-password hashing (first sign-in, own change, create and
  reset) shares its one-worker queue, limited to eight waiters: local accounts add no second
  path beside it. A user name is lower-case (`a-z 0-9 . _ - @`, 2
  to 64 characters); the sign-in trims and lower-cases what was typed.
- **Notification mails** ([ADR-0036](0036-email-notifications.md), merged while this was built)
  treat a local account like any user: they go to the optional email the admin typed, and a
  reset or "Deaktivieren" pauses them with the sessions (`users.mail_paused`) until the person's
  next sign-in, so a disabled account that keeps its roles gets no mail (following ADR-0036's leaver rule).
- **Sessions, tokens, MCP** as for OIDC users: API tokens by role, MCP sign-in (ADR-0034) with a
  local sign-in in front of the consent page.
- **Audit:** one `local-account` event per change with its action (`create`, `password-reset`,
  `disable`, `enable`, `delete`, `password-change`), the account and its user name, never a
  password or a hash; the first role of a new account is also a `role-assignment-create` event.
  Deleting a never-signed-in account records one `role-assignment-delete` for each direct role
  actually removed, with its assignment id, role and department (following the existing direct-role audit behavior). The role facts come from the same SQL
  transaction as the user deletion; audit delivery retains the existing best-effort post-commit
  behavior. Refused/repeated deletion records no removal, and an already deleted role is not
  counted again.
  Sign-ins are recorded: a `login` event on starting the session and failed local
  sign-ins as one `login-failed` count per minute, without attempted names or addresses.
- **Interviews:** an invitation goes to a local account like to any known account (someone who
  signed in once).
- **The quick start's logins** (amendment of 2026-11-27; approach A decided by the maintainer).
  The quick start (`compose.quickstart.yaml`, for trying C4visual on one machine) has one login
  per role for the demo company's people. They exist only where the demo company is: the server
  creates them as the last step of a successful "Beispielunternehmen laden", and only when the
  quick start hands it their list (`C4V_QUICKSTART_LOGINS`: `logins.tsv` in the quick start's
  secrets volume, each password in `login-<user name>` beside it, read at startup). Only
  `compose.quickstart.yaml` sets the variable, never `compose.yaml` or the image; a public demo
  refuses it (ADR-0037), and so does an install whose local accounts are off. The accounts are
  **ready**: their password is the one the quick start generated and printed, with no one-time
  password to replace. This is the one exception to "One-time passwords" above, and it holds
  because the passwords never left the machine but through the quick start's own log, which also
  holds the admin's. Each account goes through the local-accounts service like an admin's "Konto
  anlegen" (user, credential and first role in one transaction; the rules of user names and
  passwords; not the bootstrap admin's user name) and is audited like it (`local-account`
  `create` and `role-assignment-create`), with the admin who loaded the demo as the actor. An
  account of that user name stays as it is, also a reset or disabled one; a restart creates none,
  and a quick start whose `main` got another first state ("Eigenes Unternehmen anlegen", an
  import, an upload, a save) never has them, since the demo loads only onto an empty repository.
  The quick start's former `logins` service, which created them at every start through the API
  and a first sign-in, is gone. A failure while creating them is logged and leaves the loaded demo
  as it is; the admin then creates the accounts under "Lokale Konten".
- **No self-registration and no second factor** in this decision. Both are named as known limits
  in the security page and the sign-in guide, with the advice to use the company login where one
  exists.

## Consequences

- A company without an identity provider works with several people from the first day: the quick
  start has two people in five minutes, and a pilot shows roles, department scope and a review.
- The app now stores password hashes. The security page says so: scrypt, the rules, what an
  admin can and cannot see (never a password; a one-time password once), and the limit on
  sign-in attempts through the shared throttle.
- Passwords are a weaker sign-in than a company login with its second factor and its offboarding.
  The docs say to prefer the company login where one exists, and `auto` turns local accounts off
  as soon as OIDC is configured.
- Offboarding a local account is one click ("Deaktivieren"), where a company login needs the IdP
  and the app.
- A new sign-in provider value (`local-account`) joins `local` and the OIDC issuers in the rules
  for stale sessions and tokens.

## Alternatives considered

- **More bootstrap accounts in the environment** (`C4V_USERS=…`): no schema, but every new
  colleague needs a restart and a password in a file, and nobody changes their own password.
- **A bundled identity provider** (Keycloak in `compose.yaml`): real OIDC, but a second product to
  run, back up and update, for companies that chose the tool because it is one container.
- **Self-registration with admin approval:** less work for the admin, more attack surface (an
  open form on an install that may be reachable from the internet), and no need at this size.
- **Passwordless links by email:** needs working mail in every install, which is optional.
- **A session restricted to "change your password":** see "One-time passwords" above.
