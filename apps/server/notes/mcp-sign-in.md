# MCP sign-in ([ADR-0034](../../../docs/adr/0034-mcp-oauth.md))

C4visual is the OAuth 2.1 authorization server of its own `/mcp`, in front of the install's
sign-in (OIDC or the local admin): MCP clients connect with the company login instead of a pasted
API token. On unless `C4V_MCP_OAUTH=false` (`config.mcpOAuth`); off, none of the routes below is
registered, `/mcp`'s 401s carry no `resource_metadata` and access control refuses `c4va_` tokens.

- **`auth/oauth.ts`** (the logic, on `oauth_clients`, `oauth_codes` and `api_tokens`, migration
  `0028_mcp_oauth`, and on `oauth_refresh_history`, migration `0048_oauth_refresh_history`): `registerClient` (RFC 7591, public clients only: `token_endpoint_auth_method`
  always `none`; `redirectUriProblem`: https, loopback http, a native app's private-use scheme,
  never `javascript:`/`data:`/`file:`/…, no fragment or user info, at most 10 URIs of at most
  2000 characters; `client_name` at most 80 characters, control characters dropped; 503
  `temporarily_unavailable` at `MAX_UNUSED_CLIENTS` never-approved registrations);
  `checkAuthorization` (an unknown client or an unregistered redirect URI is `invalid`, never
  redirected to; `redirectUriRegistered` lets a loopback http URI change its port, RFC 8252; then
  `response_type=code`, PKCE S256 only, a `resource` naming `<issuer>` or `<issuer>/mcp`, else an
  error for the redirect URI; `resource` loses trailing slashes by a loop, linear in its length); `requestedScopes` / `grantableScopes` (`read`, `propose` of the
  contract's `OAUTH_SCOPES`; unknown scopes ignored, none known → `read`; viewer `read`, keyuser
  and up both); `issueCode` (5 minutes, once; marks the client approved before it prunes, so the
  prune never deletes the client being approved; `null` for a client gone since the check, which
  the consent route answers `invalid_client`; the route checks the approving login again after
  the insert and discards the code with 401 when it ended meanwhile, `discardCode`); `redeemCode`
  (client, redirect URI, PKCE; a second redemption deletes the connection the first created;
  replaces the user's earlier connection to the client; the replacement, the new connection
  and the code's link to it are one transaction, serialized per user and client by a
  transaction-scoped advisory lock (`pg_advisory_xact_lock` on `connectionLockKey`, so of two
  codes exchanged at once the second replaces the first's connection; checked on real PostgreSQL
  by the opt-in `test/oauth-exchange-postgres.test.ts`, `C4V_TEST_DATABASE_URL`, which holds the
  lock from a third connection until both exchanges wait for it, since PGlite runs one
  transaction at a time), that then locks the code's row, so a code
  deleted while it was redeemed, by `endUserSessions` or `revokeUserApiTokens`, which delete the
  user's codes not linked to a connection (`deleteUnlinkedOAuthCodes`, in `auth/sessions.ts`)
  before tokens, answers `invalid_grant` and leaves the existing connection as it was; a linked code stays, so a second redemption after an
  offboarding still ends its connection); `refreshConnection` (rotation; any refresh
  token the connection replaced, presented again, deletes the connection, see "Replaced refresh
  tokens" below); `revokeConnectionToken` (RFC 7009; also with a replaced refresh token of the
  same client);
  `resolveOAuthAccessToken` (the owner's current grants, the connection's scopes, `via: "token"`,
  `last_used_at` as for API tokens); `pruneOAuth` (expired codes and connections, clients never
  approved within 24 hours, clients without a connection 30 days after their last connection
  could have ended, that is 120 days after their last approval, so a client whose 90-day
  connection ended is still there when its user approves it again; on every registration and
  approval).
- **A connection is a row of `api_tokens`** with `oauth_client_id`: `token_hash` is the current
  access token (`c4va_`, valid until `access_expires_at`, 1 hour), `refresh_token_hash` the
  current refresh token (`c4vr_`), `previous_refresh_token_hash` the one before, `expires_at` the
  connection's end (90 days after the approval, not extended by refreshes), `name`
  `<client name> (OAuth)`. A check constraint keeps the OAuth columns all set or all null. So the
  token routes list and revoke connections unchanged (owner, admin, all of a user, the startup
  revocation of a removed provider); `resolveApiToken` skips these rows.
- **Replaced refresh tokens** (ADR-0034 update 2026-12-08): `oauth_refresh_history` holds the
  SHA-256 hash of every refresh token a connection replaced (primary key the hash, `token_id` →
  `api_tokens` with cascade on delete, so every way a connection ends takes its history along:
  revoke, replacement, expiry prune, offboarding). `refreshConnection` rotates and inserts the
  replaced hash in one transaction; the guarded `UPDATE` (the presented hash is still the
  current one) decides the winner of two refreshes at once and holds the row lock until the
  insert, so a refresh that lost inserts nothing. A presented token that is not current is
  looked up in the history and in `previous_refresh_token_hash` (`supersededBy`; the column
  covers a connection last refreshed before migration 0048, whose history starts empty): found,
  the connection is deleted (`reason: "replay"`), as before whatever `client_id` came with it.
  `MAX_SUPERSEDED_REFRESH_TOKENS` (4096; an hourly refresh over 90 days is about 2,160) is the
  table's only bound, since `/oauth/token` has no request limit: the count runs in the rotation's
  transaction, and a rotation that finds the history full deletes the connection instead
  (`reason: "limit"`, `invalid_grant`). Both reasons are the audit event `token-revoke` with
  actor `null` and a warning log line with the token and user ids, never token material.
- **`routes/oauth.ts`** (`registerOAuthRoutes`; `oauthServer(publicUrl)`: issuer =
  `C4V_PUBLIC_URL` without a trailing slash, resource `<issuer>/mcp`):
  `GET /.well-known/oauth-protected-resource/mcp` and `/.well-known/oauth-protected-resource`
  (RFC 9728), `GET /.well-known/oauth-authorization-server` (RFC 8414), `POST /oauth/register`
  (JSON, 16 KB), `GET /oauth/authorize` (checks the request: `invalid` →
  `/oauth/consent?error=<reason>`, valid → `/oauth/consent?request=<encodeAuthorizationRequest>`;
  a repeated parameter or a request above `MAX_ENCODED_AUTHORIZATION_REQUEST` →
  `?error=invalid_request`), the contract routes `oauthAuthorization` (answers the consent only)
  and `decideOAuthAuthorization` (the consent page's API: viewer, session only; `bad_request`
  with `OAuthRefusedDetails` for every refusal, also `invalid_scope` when the role allows none
  of the scopes). **No request is redirected to the client before the decision** (ADR-0034
  update 2026-11-14): `checkAuthorization` knows `consent` and `invalid` only, and
  `redirectWith` is called only for the code and `access_denied`. Clients register anonymously,
  so an error redirect was an open redirect to any registered URL. `POST /oauth/token` and `POST /oauth/revoke` (form bodies,
  through a content-type parser registered in their own plugin scope only, so no other route
  parses a form; a repeated parameter is `invalid_request`, and so is any value that is not text,
  as a JSON body of the app's default parser can carry; `client_id` from the form or a Basic
  header; answers `no-store`). OAuth errors are `{ error, error_description }` (RFC 6749 §5.2),
  not `ApiError`.
- **Audit:** a new connection is `token-create` (actor the user, transport `rest`); a replaced
  connection, a client's revocation and a second code redemption's victim are `token-revoke`; a
  replayed refresh token and a connection at the limit of replaced refresh tokens are
  `token-revoke` with actor `null` (and a warning log line).
- **Access control** (`auth/access.ts`): `registerAccessControl`'s `resourceMetadataUrl` (from
  `app.ts`, `null` when off). A `c4va_` bearer is resolved on `mcp` routes only; elsewhere it is
  401 `invalid_token`. `mcpChallenge` builds the `/mcp` 401 header with `resource_metadata`.
- **Connecting Claude Desktop** (the steps of docs/operate/install.md, "MCP sign-in"):
  Settings → Connectors → "Add custom connector", name `C4visual`, URL `<C4V_PUBLIC_URL>/mcp`
  (no OAuth client id or secret: Claude registers itself), "Add", then "Connect": the browser
  opens the consent page, the user signs in with the company login if needed, checks the client
  name, the scopes and the target host (`claude.ai`) and clicks "Erlauben" / "Allow". Claude Code:
  `claude mcp add --transport http c4visual <C4V_PUBLIC_URL>/mcp`, then `/mcp` →
  "Authenticate" in a session. The connection then shows in "API-Tokens" as `Claude (OAuth)`
  (Claude's `client_name`); revoking it there disconnects the client.
- **Tests:** `test/oauth.test.ts` (metadata, the 401 header, registration rules, the authorize
  route, the limit of unapproved registrations, the consent API, a login that ended while its
  approval was stored, codes (redirect URI, resource, client), PKCE, an access token's end with its
  connection, refresh by the client it was given to, refresh rotation and replay, also of a token replaced several
  refreshes ago, the limit with the history filled by one `insert … generate_series`, the history
  gone with an expired connection, the 90 days, the revokes, the
  replaced connection; the clock moved through `deps.now`),
  `test/oauth-refresh-history-migration.test.ts` (a database upgraded from 0047: a connection
  still ends on its previous refresh token, another starts its history), `test/oauth-sdk.test.ts` (the MCP
  SDK's own OAuth client against a listening server and the mock IdP: discovery, registration,
  the consent after an OIDC sign-in, the code exchange, `listTools`), `test/config.test.ts`
  (`C4V_MCP_OAUTH`); the browser flow against the compose stack's mock IdP is
  `apps/web/e2e/mcp-oauth.spec.ts`.
