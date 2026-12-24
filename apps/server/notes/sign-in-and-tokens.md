# Sessions, sign-in and tokens

Sessions, the local admin, local accounts, OIDC, API tokens and the leaver step. The login throttle and the Origin check: [sign-in-hardening.md](sign-in-hardening.md); MCP sign-in: [mcp-sign-in.md](mcp-sign-in.md).

## Sessions

Sessions: random 256-bit token in a signed, HttpOnly, SameSite=Lax cookie (Secure +
`__Host-` prefix when `C4V_PUBLIC_URL` is https); the database stores only its SHA-256.
Absolute expiry (`C4V_SESSION_TTL_HOURS`); login always issues a new session. Startup revokes
the sessions (`revokeStaleSessions`) and API tokens (`revokeStaleApiTokens`, one warn line per
token: user id, token id and name, provider) of users whose provider is no longer
configured (local username, OIDC issuer). A provider that comes back restores neither.

## Local admin password

Local admin password: scrypt (`node:crypto`) + `timingSafeEqual`; the check always runs scrypt
so timing doesn't reveal whether the username matched.

## Local accounts

**Local accounts** ([ADR-0038](../../../docs/adr/0038-local-accounts.md)):
- **Setting:** `C4V_LOCAL_ACCOUNTS` = `auto` (default), `true`, `false` →
  `config.localAccounts { setting, enabled }`; `auto` is on exactly while `config.oidc` is
  `null` (`localAccountsEnabled` of the contract). Never on in a public demo (ADR-0037):
  `auto` is off there and `true` refuses to start.
- **Data:** a `users` row of provider `local-account` (`LOCAL_ACCOUNT_PROVIDER`, subject = the
  user name) and its `local_accounts` row (`password_hash` scrypt, `must_change_password`,
  `disabled_at`, `password_changed_at`; migration `0035_local_accounts`, which also adds the
  audit type). Roles are `role_assignments` like anyone's: no authorization path reads
  `local_accounts` (invariant 8).
- **Initialization and one check** (`auth/local-accounts.ts`, `createCredentials`):
  the async factory prepares one stand-in hash with the app's scrypt parameters before it
  returns credentials. `buildApp` awaits it at startup, before requests; failure rejects startup.
  This is separate from per-request work. With both local accounts and the bootstrap admin off,
  it prepares no stand-in and verification refuses without a KDF. Otherwise, after initialization
  `verify(username, password)` answers `admin`, `account` or `refused` after one scrypt call:
  the bootstrap admin's hash (checked first, `safeEqual` on the name as typed), an account's
  stored hash (including disabled accounts, refused only after verification), or the stand-in
  hash for an unknown name or accounts off. Names are looked up trimmed and lower-cased.
  `verifyAccount(userId, password)` follows the same rule for an own-account check; `hash`
  hashes a new password with the app's parameters. KDF counts do not guarantee equal request
  timings. `test/credential-kdf.test.ts` counts calls at the real `crypto.scrypt` boundary,
  separating startup from cold/warm attempts and preserving configured and stored-hash costs.
  The app shares one throttle across `checkCredentials` (both sign-ins), `verifyAccount`
  (own password change), and every `hash` call (create, reset, first sign-in and own change).
  Checks count failures per client address; hashing uses the same gate without counting failures.
- **Sign-in** (`routes/auth.ts`): `login` starts a session for the admin or an account; an
  account with `must_change_password` gets 403 `password_change_required` and **no session**.
  `loginWithNewPassword` (`POST /api/v1/auth/login/password`) verifies the same way, applies
  `passwordProblem` (422 `invalid_password`), replaces the hash by compare-and-swap on the hash
  it verified (`replacePassword`), ends the person's other sessions and starts the session;
  both routes start an account's session only through `signInLocalAccount`: one transaction
  that holds the account's row (`FOR SHARE`, after the user's row) while the account still has
  the verified hash (the new one after a change) and is enabled, records the sign-in and inserts
  the session. A disable, reset or change that came in during the scrypt check updates that row
  first, so it either waits and then ends the new session, or the sign-in finds the row changed
  and answers 401 `invalid_credentials` ("local login refused: the account changed", warn);
  the admin's credentials are refused there like wrong ones. A wrong password, an unknown user
  and a disabled account answer the same 401 `invalid_credentials` ("local login failed" at
  warn). `Session.localAccount` and `AuthMethods.localAccounts` are sent only when `true`. In a
  public demo the demo's sign-in limits come first (429 `rate_limited`): on `login` while a
  local admin signs in, on `loginWithNewPassword` always, though it then refuses every attempt
  (a demo has no local accounts). With neither a local admin nor local accounts (an OIDC-only
  install), `login` refuses without a scrypt run, and `loginWithNewPassword` does so whenever
  local accounts are off.
- **Admin routes** (`routes/local-accounts.ts`, admin, `tokenScope: none`): list (empty with
  `enabled: false` while off), create (the user name must not be the bootstrap admin's, else
  and when taken 409 `conflict`; user, credential and first role in one transaction; the
  one-time password from `generateOneTimePassword`: four groups of five characters from an
  alphabet without look-alikes, about 99 bits, in the answer only), reset (new one-time
  password, `endUserSessions`; the admin's own account 409 `conflict`, because the reset would
  end the session that asks before the password is read), disable (in this order: the flag,
  sessions ended with their unlinked OAuth codes by `endUserSessions`, API tokens revoked with one
  `token-revoke` event each; the admin's own account
  409), enable, delete
  (only with `last_login_at` null, else 409; the admin's own 409). Every write answers 409
  `local_accounts_disabled` while the setting is off.
- **Own password** (`changePassword`, role `authenticated`, session only): 404 for anyone but
  a local account; verifies the current password (401 `invalid_credentials`), applies the
  rules, replaces the hash and deletes the person's other sessions (the caller's
  `sessionHash` stays).
- **Audit:** one `local-account` event per change (`action`, the account's user as `ownerId`,
  its `username`; never a password or hash), plus `role-assignment-create` for a new account's
  role, and one `role-assignment-delete` per direct assignment actually removed with an unused
  account. A SQL-only transaction locks the local user, preserves the never-signed-in
  guard, deletes roles with `RETURNING` and deletes the user; rollback preserves both. Audit is
  the existing best-effort post-commit port, not an atomic audit guarantee. An already removed
  role, refused or repeated deletion emits no additional role-deletion event. No log line
  carries a password (`test/local-accounts.test.ts` checks the logs).
- **Mail** (ADR-0036): a local account is a recipient like any user, with the optional email
  of "Konto anlegen". Reset and disable go through `endUserSessions`, which pauses the
  person's mails (`users.mail_paused`); `signInLocalAccount` ends the pause, as the admin's and
  an OIDC user's sign-in do. A one-time password alone (no session) ends no pause.
- **The quick start's logins**: the one ready account without a one-time password,
  created only by a successful demo load with `C4V_QUICKSTART_LOGINS`
  ([demo company](demo-company.md)); `createLocalAccount`'s `mustChangePassword: false` has no
  other caller.
- **Stale providers:** `staleUserCondition` treats local accounts as stale while they are off,
  so startup ends their sessions and revokes their tokens; the rows stay.
- Tests: `test/local-accounts.test.ts`; `test/config.test.ts` (the setting, the public demo).

## OIDC

**OIDC** (`auth/oidc.ts`, `routes/oidc.ts`): Authorization Code + PKCE S256 with
openid-client; lazy, cached discovery; state, nonce and verifier in a signed 10-minute cookie;
ID token signatures checked against the JWKS. Users are keyed by normalized issuer + `sub`.
The routes are the contract's `oidcLogin` and `oidcCallback` (status 302, registered with
`addContractRoute`; 404 `oidc_disabled` without OIDC), browser navigations that answer with
redirects; failures go to the SPA's `/login?error=<code>&returnTo=<path>` (the contract's
`loginPageHref` and `OIDC_LOGIN_ERRORS`: `oidc_unavailable`, `oidc_state`, `oidc_denied`,
`oidc_failed`), so a retry still leads to the deep link; `returnTo` (URL-encoded,
`safeReturnTo`) is left out only when the login state cookie is missing, expired or invalid.
**A stale callback in a signed-in browser**: an `oidc_state` callback (no login
state, or one whose `state` differs: an older sign-in's IdP page from another tab, the back
button or a second click) whose request carries a valid session (`resolveSession` on the
session cookie and `deps.now`, the access hook's lookup) shows no error: it redirects to the
pending login's `returnTo` when the state cookie was there, else `/` (never the query's), starts
no session and logs `oidc callback with a stale login state in a signed-in browser` (info,
`userId`, `code`). Every other failure, and `oidc_state` without a valid session, is unchanged.
The web's `oidc_state` text names the usual causes (expired, started again in another tab).
The sign-in page's path, params and `safeReturnTo` (app-relative, no `//`, backslashes or
control characters, never `/login`) come from `@c4visual/api-contract` (`sign-in.ts`),
the web app reads them from there too. Logout (contract `logout`, `addContractRoute`) of an
OIDC session answers 200 `{ endSessionUrl }` (RP-initiated logout), otherwise 204 (the handler
returns `undefined`). An end-session URL the contract's `EndSessionUrl` refuses (http at a
non-loopback host: the discovered endpoint is not bound to the issuer rule) is logged as "oidc
end session URL refused" and answered 204, so the web's sign-out still ends. Never log claims, tokens or the callback query (the request serializer
redacts it).
- **URLs to register at the IdP:** the callback `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback`
  and the post-logout redirect `<C4V_PUBLIC_URL>/login?signedOut=true` (default of
  `C4V_OIDC_POST_LOGOUT_REDIRECT_URL`, the contract's `SIGNED_OUT_PAGE`): the web app shows
  "signed out" there and waits for a click; `/` would need a session and send the browser back
  to the IdP. Entra ID needs the exact URL, query included, as a Web redirect URI.
- **Local admin sign-in with OIDC on:** `<C4V_PUBLIC_URL>/login?method=local` (the sign-in page
  otherwise goes straight to the IdP; the form also shows after a failed OIDC login).

## API tokens

**API tokens** ([ADR-0024](../../../docs/adr/0024-api-tokens-and-git-access.md); `c4v_` + 256
bits, SHA-256 stored like sessions): every role manages its own from a login session
(contract routes `listApiTokens`, `createApiToken`, `revokeApiToken`: role `viewer`,
`tokenScope: none`, so a token never creates, lists or revokes tokens; an unknown id, also one
that is not a UUID, is 404 `not_found`). A create checks its login again after the insert
(`livePrincipalOf`) and withdraws the token with 401 `unauthenticated` when it ended meanwhile:
an offboarding or a disable ends sessions before it revokes tokens, so no token outlives it. `POST /api/v1/api-tokens` `{ name,
expiresInDays? (1-365, default 90), scopes? }`: `scopes` a non-empty list of distinct
`TokenScope`s, default `[read]`, at most `ROLE_TOKEN_SCOPES` of the caller's role (viewer
`read`; keyuser `read`, `propose`; expert and admin all), else 400 `bad_request` with
`details.issues` and `details.allowed`. Scopes are stored once each in `TOKEN_SCOPES` order
(`api_tokens.scopes`, a check constraint keeps them a non-empty subset) and fixed at creation;
list and create answers carry them. `Authorization: Bearer` beats the cookie and an invalid
one is never retried with it (401 `WWW-Authenticate: Bearer realm="C4visual",
error="invalid_token"`). A token acts with the owner's grants as resolved on each request
(a dropped role applies at once; a risen role adds no scope) ∩ its scopes:
`AuthContext { via: "token", tokenId, scopes }`; sessions have `tokenId: null` and every
scope. Tokens from before migration `0003_api_token_scopes` (all created by experts and
admins) got all three scopes.

## The admins' token overview

**The admins' token overview** (ADR-0024; contract routes `listAllApiTokens`,
`revokeAnyApiToken`: `GET`/`DELETE /api/v1/admin/api-tokens[/:id]`, role `admin`,
`tokenScope: none`): every user's tokens, oldest first, expired ones included until the prune deletes them 90 days
after expiry, each with
`owner { id, displayName, email, lastLoginAt }` (the last sign-in helps to spot leavers);
revoking deletes the row, so the token answers 401 from its next request; an unknown or non-UUID
id is 404. Tokens keep the expiry their owner chose (at most 365 days): no inactivity pause, no
setting for one. Every create calls the audit port with a `token-create` event (`actor`,
`tokenId`, `tokenName`, `scopes`, `expiresAt`) and every revoke, the owner's own too, with a
`token-revoke` event (`actor`, `tokenId`, `tokenName`, `ownerId`; never the secret); a failed
record is logged at error (`audit record failed`) and the write stands. Role-mapping creates
and deletes call it too (`role-mapping-create`, `role-mapping-delete`). `AppDependencies.now`
is the tokens' clock (creation, expiry, last use, the prune's cutoff) and, the
sessions' (login and expiry check) for tests; a session from `sessionFor`/`createSession`
without a time stays on the system clock.

## Pruning expired tokens

**Pruning expired tokens** (as the compile-cache
prune): `pruneExpiredApiTokens(db, now)` deletes `api_tokens` rows, MCP connections included,
whose `expires_at` lies more than `EXPIRED_TOKEN_RETENTION_DAYS` (90, fixed, no setting) days
before `now`; a row without an expiry stays. `scheduleTokenPrune` (`auth/token-prune.ts`) runs
it in `onReady` (awaited, after the audit prune) and every `TOKEN_PRUNE_INTERVAL_MS` (24 h,
`AppDependencies.tokenPruneIntervalMs`; `unref`'d, stopped on close, never overlapping) on the
`deps.now` clock; `expired API tokens pruned` (info, `deleted`) when it deleted rows, `API
tokens: prune failed` at warn, and the server starts anyway. No audit event: an expired token
cuts off no client. Expired connections usually go sooner, through `pruneOAuth` at the next MCP
registration or approval (ADR-0034).

## Offboarding a leaver

**Offboarding a leaver** (admin, `tokenScope: none`,
both from the Administration pages):
- `revokeUserApiTokens` (`DELETE /api/v1/admin/users/:id/api-tokens`, `routes/api-tokens.ts`,
  `revokeUserApiTokens` in `auth/api-tokens.ts`): deletes the user's MCP authorization codes
  that no connection is linked to (`oauth_codes.token_id` null, ADR-0034:
  `deleteUnlinkedOAuthCodes`), then every token of one user in one
  statement, and answers `{ revoked }` (0 when there were none); an unknown or non-UUID user is
  404 `not_found`. One `token-revoke` event per token (sorted by id), as revoking them one at a
  time would record; info log `all api tokens of a user revoked by an admin` (owner id, count).
- Direct role assignments (`routes/role-assignments.ts`; `listRoleAssignments`,
  `createRoleAssignment`, `deleteRoleAssignment` under `/api/v1/admin/role-assignments`): the
  list joins each assignment's user (`AdminUser`: `ApiTokenOwner` plus `local`, the provider
  `local`) and lists every user (oldest first) for the create dialog. A create needs a known
  user (404 `not_found`), the department rule of the mappings (contract) and is 409 `conflict`
  for the same user, role and department twice; a delete of an unknown or non-UUID id is 404.
  Grants are resolved per request, so a change applies at the user's next request, on their
  tokens too. Each create and delete is one `role-assignment-create` / `-delete` event. No guard
  against removing one's own admin role (as for mappings: the web dialog warns); the local
  admin's assignment comes back at its next sign-in (`upsertLocalAdmin`).
- `endUserSessions` (`DELETE /api/v1/admin/users/:id/sessions`,
  `routes/role-assignments.ts`, `endUserSessions` in `auth/sessions.ts`): deletes every login
  session of one user in one statement, then the user's MCP authorization codes that no
  connection is linked to (`deleteUnlinkedOAuthCodes`: a pending code would still give a
  connection; a linked one stays, so presenting it again still ends its connection), and answers `{ ended }` (0 when none was open); each
  cookie answers 401 from its next request, so the IdP groups of the last sign-in stop counting
  at once. An unknown or non-UUID user is 404 `not_found`. One `sessions-end` event with the
  count, also for 0; info log `all sessions of a user ended by an admin`. API tokens stay (their
  own step), and there is no RP-initiated logout at the IdP: the person can sign in again while
  the IdP lets them. An admin may end their own sessions (the web dialog warns). It also sets
  `users.mail_paused` (ADR-0036): no notification mail to the account until its next sign-in
  (`upsertOidcUser`, `upsertLocalAdmin` clear it), because a group-mapped role lives on in the
  stored groups and a mail needs no session or token.
- `userAccess` (`GET /api/v1/admin/users/:id/access`, `routes/role-assignments.ts`): what
  the admins' person view needs beyond the lists of direct roles and tokens: the person
  (`AdminUser`), the `groups` of their last sign-in (deduplicated, sorted), the role mappings
  whose group is one of them (matched exactly, as `effectiveRoles` does; sorted as
  `listRoleMappings`) and `sessions`, the login sessions not yet expired on the `deps.now`
  clock. An unknown or non-UUID user is 404 `not_found`. Read only, no audit event.
