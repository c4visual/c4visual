# ADR-0034: MCP sign-in with the company login (OAuth 2.1)

- **Status:** Accepted
- **Date:** 2026-11-13
- **Amended 2026-11-14 (following RFC 9700 §4.11.2):** the authorization endpoint and the consent page's
  check no longer redirect to the client for any error. Clients register anonymously, so "an
  unknown client or URI is never redirected to" did not hold: an attacker registered
  `https://evil.example/cb` first, and `/oauth/authorize?…&response_type=token` then forwarded
  anyone's browser there without sign-in or consent. Every refusal is now an error text on the
  consent page; the browser goes to the redirect URI only with a signed-in user's allow or deny
  ("The flow" step 2 and the threat table's "Open redirect" row say so).
- **Amended 2026-12-02:** a client without a connection is deleted 30 days after its last
  connection could have ended (120 days after its last approval), no longer 30 days after its
  last approval. A connection lasts 90 days, so the old rule had always deleted the client by the
  time its connection ended, and the promised one-click approval after 90 days found no client
  (the "Tokens and lifetimes" table says so).
- **Amended 2026-12-08:** every refresh token a connection replaced ends it when presented again,
  not only the one before the last refresh. The server kept one previous hash, so someone who
  copied a refresh token and refreshed twice kept the connection: the rightful client's next
  refresh then got `invalid_grant` and nothing ended. The replaced hashes now stand in
  `oauth_refresh_history`, one row per refresh, gone with the connection, at most 4096 per
  connection: a connection that replaced that many ends on its next refresh (the token endpoint
  has no request limit, so this cap bounds the table). A client's revocation with a replaced
  refresh token ends the connection too ("The flow" step 5, the "Tokens and lifetimes" table,
  the audit line and Consequences say so).
- **Extends:** [ADR-0024](0024-api-tokens-and-git-access.md) ("MCP authentication": OAuth 2.1
  later, `resource_metadata` in the 401) and [ADR-0008](0008-roles-department-scope-oidc.md)
  (sign-in through the company IdP). API tokens stay as ADR-0024 has them, for git, the CLI and
  clients without OAuth.

## Context

ADR-0024 gave every role API tokens for MCP clients and left OAuth 2.1 for later: a user
creates a token, copies it and pastes it into the client's configuration. Non-technical users
(KeyUsers, Management) should connect Claude Desktop, claude.ai, Claude Code or VS Code with one
click and their company login instead.

The MCP authorization specification makes the MCP server an OAuth 2.1 resource server: a 401
names the protected resource metadata (RFC 9728), that metadata names the authorization server,
and the client registers itself there (dynamic client registration, RFC 7591), sends the user to
the authorization endpoint with PKCE and gets an access token for the MCP server's URL (resource
indicator, RFC 8707).

The company IdPs C4visual supports (Entra ID, Keycloak, AD FS) cannot be that authorization
server: Entra ID and AD FS offer no dynamic client registration, so every MCP client would need
an app registration by IT, and their tokens' audience and claims are the IdP's, not C4visual's
roles and department scope. The maintainer that **C4visual is the OAuth 2.1
authorization server in front of the configured IdP**.

## Decision

### Roles

- **`/mcp` is the protected resource.** Its metadata is served at
  `<C4V_PUBLIC_URL>/.well-known/oauth-protected-resource/mcp` (RFC 9728's path-aware form, resource
  `<C4V_PUBLIC_URL>/mcp`) and at `/.well-known/oauth-protected-resource` (resource
  `<C4V_PUBLIC_URL>`), both naming `<C4V_PUBLIC_URL>` as the only authorization server, scopes
  `read` and `propose`, bearer tokens in the header. Every 401 of `/mcp` carries
  `WWW-Authenticate: Bearer realm="C4visual", resource_metadata="…/oauth-protected-resource/mcp"`
  (with `error="invalid_token"` for an invalid, expired or revoked token).
- **C4visual is the authorization server** (issuer `<C4V_PUBLIC_URL>`, metadata at
  `/.well-known/oauth-authorization-server`, RFC 8414). It authenticates the user with the
  install's own sign-in, OIDC or the local admin, exactly as for the web app: the consent page
  needs a login session. IdP tokens never reach an MCP client, and the IdP needs no change.
- `C4V_MCP_OAUTH=false` turns it off: no metadata, no OAuth endpoints, no `resource_metadata`,
  `/mcp` refuses OAuth access tokens. API tokens keep working. On by default.

### The flow

1. **Registration** (`POST /oauth/register`, RFC 7591, anonymous): public clients only. Whatever
   `token_endpoint_auth_method` a client asks for, it gets `none` and no secret. Grant types
   `authorization_code` and `refresh_token`, response type `code`. 1 to 10 redirect URIs, each
   - `https` with a host, or `http` on a loopback host (`localhost`, `127.0.0.1`, `[::1]`), or a
     native app's private-use scheme (`cursor://…`, `com.example.app:/…`);
   - never `javascript:`, `data:`, `file:`, `blob:`, `about:`, `vbscript:`, `filesystem:`, `ws:`,
     `wss:` or `ftp:`, no fragment, no user info, at most 2000 characters.

   `client_name` is kept (control characters dropped, at most 80 characters) and shown as the
   client's own, unverified claim.
2. **Authorization** (`GET /oauth/authorize`, OAuth 2.1 §4.1.1): the client must be known and
   the redirect URI must match a registered one exactly, except that a loopback `http` URI may
   use another port (RFC 8252 §7.3). Then `response_type=code`, a PKCE `code_challenge` with
   **`code_challenge_method=S256` (plain is refused)** and a `resource` that names this server, if
   given. **Any problem goes to the consent page's error** (`/oauth/consent?error=<reason>`, the
   contract's `OAUTH_REFUSALS`) and is **never redirected to the client** (no open redirect): a
   registered redirect URI is not a trusted one, since anyone may register a client (update
   2026-11-14, RFC 9700 §4.11.2: the server may tell the user instead of redirecting). The
   consent page's check refuses the same way (`bad_request` with the reason), also when the
   user's role allows none of the requested scopes. A valid request goes to the web app's consent page
   `/oauth/consent?request=<the parameters as base64url JSON>` (the router would turn a bare
   `state=123` into a number).
3. **Consent** (`/oauth/consent`, session only, viewer and up): without a session the sign-in
   opens and comes back. The page names the client, the signed-in user, what the connection may
   do and the host the browser goes to next, and asks to allow or deny. It is shown **on every
   authorization**, also for a client the user approved before: with dynamic registration anyone
   can register a client with their own redirect URI and send a user the link, and the user's
   session would otherwise approve it silently (the confused deputy of the MCP security best
   practices). The page's API (`oauthAuthorization`, `decideOAuthAuthorization`) is session
   only: an API token or an OAuth access token never approves a client. Deny answers
   `access_denied`; allow answers the code. Both add `iss` (RFC 9207).
4. **Token** (`POST /oauth/token`, form body): `authorization_code` with the client's
   `client_id`, the same `redirect_uri` and the PKCE `code_verifier`; `refresh_token` with the
   client's `client_id`. No client authentication beyond the `client_id`: the clients are public,
   PKCE protects the code. Answers `no-store`.
5. **Revocation** (`POST /oauth/revoke`, RFC 7009): an access or refresh token of the client ends
   the whole connection, also a refresh token the connection has replaced (update 2026-12-08).
   200 also for an unknown token.

### Scopes

- An MCP client may ask for `read` and `propose`. `commit` is not offered: MCP always proposes
  (ADR-0024, invariant 10). Unknown scopes (`offline_access`, `openid`) are ignored; a request
  without a known scope gets `read`.
- **The user's role limits what is granted**, as for API tokens: viewer `read`; keyuser, expert
  and admin `read` and `propose`. A request whose scopes the role allows none of is refused on
  the consent page (`bad_request`, reason `invalid_scope`) and is not redirected to the client
  (update 2026-11-14). The consent page shows the granted scopes, the token answer names
  them.
- **Effective rights = the user's current grants ∩ the connection's scopes ∩ the transport rules**
  (ADR-0024), resolved on every request: a role that drops applies at once, the department scope
  is the user's.

### Tokens and lifetimes

| What | Lifetime | Notes |
|---|---|---|
| Authorization code | 5 minutes, once | A second redemption ends the connection the first one created (RFC 6749 §4.1.2) |
| Access token | 1 hour | `c4va_` + 256 random bits; accepted **on `/mcp` only** (its audience), every other route answers 401 `invalid_token` |
| Refresh token | Until the connection ends | `c4vr_` + 256 random bits; **rotated** on every refresh. A replaced one presented again, however many refreshes ago it was replaced, means it was copied: the connection ends. A connection replaces at most 4096; the refresh after that ends it (update 2026-12-08) |
| Connection | **90 days from the approval** | Refreshes do not extend it; the user approves again (one click). Matches the API token default |
| Registered client | While a connection uses it | Never approved: deleted after 24 hours. Without a connection: deleted 30 days after its last connection could have ended, 120 days after its last approval (amended 2026-12-02). At most 1000 never-approved registrations; more answer 503 until some are pruned |

- Only SHA-256 hashes of codes and tokens are stored. Tokens are opaque (not JWTs): the server
  looks each up, so a revoke applies on the next request.
- **Each approval is one connection, a row of `api_tokens`** (the client, the current access and
  refresh token hashes; the hashes of the refresh tokens it replaced in `oauth_refresh_history`,
  update 2026-12-08): the token pages list it as `<client name> (OAuth)` with its scopes,
  its end and its last use. Approving the same client again replaces the user's earlier
  connection to it.
- **Revoking:** the user in „API-Tokens", admins in „API-Tokens (alle)" (one, or all of a user's
  tokens when offboarding), the client at `/oauth/revoke`. A revoked connection's access
  token answers 401 on its next request and its refresh token `invalid_grant`.
- **Audit** (ADR-0021's port): a new connection is a `token-create` (actor the user), its end by
  replacement, revocation, a replayed refresh token or the limit of replaced refresh tokens a
  `token-revoke` (the actor of a replay and of the limit is the server, `null`). Ended connections that expired are deleted without an event.
- ADR-0024's offboarding applies: OIDC groups refresh only at sign-in, so a person removed only in
  the IdP keeps the grants of their last sign-in on their connections until each ends (at most 90
  days) or an admin revokes it. A removed sign-in provider takes its users' connections with it.


### Threat model

| Threat | Answer |
|---|---|
| Token used against another service, or a token of another service used here | Access tokens are opaque and only `/mcp` accepts them; `resource` must name this server; API tokens and OAuth tokens never stand in for each other |
| Code interception (a malicious app on the same machine catches the redirect) | PKCE S256 is required; the code is useless without the verifier, single use, 5 minutes |
| Open redirect, code sent to an attacker | Exact match against the registered redirect URIs (loopback port only relaxed). The browser goes to a redirect URI only with a signed-in user's allow or deny on the consent page, which names the target: no request, valid or not, is redirected to the client before that, because anyone can register a client and its URI (update 2026-11-14) |
| Confused deputy: an attacker registers a client and sends the user the link | Consent on every authorization, naming the client as unverified and the redirect host; the user's session alone never approves |
| CSRF on the consent | The decision is a JSON `POST` (preflighted cross-origin) with the `SameSite=Lax` session cookie; the form parser of the token endpoint serves only the OAuth routes |
| Clickjacking of the consent page | `frame-ancestors 'none'` on every answer |
| Refresh token theft | Rotation; reuse of any refresh token the connection replaced ends the connection (update 2026-12-08) |
| Registration flooding | Small bodies (16 KB), at most 10 redirect URIs, never-approved clients pruned after 24 hours, a cap of 1000; a proxy rate limit on `/oauth/register` is the deployment's choice |
| Token leakage | Hashes at rest, `no-store` answers, `Referrer-Policy: same-origin` |
| More rights than the user | Scopes limited by the role; grants resolved on every request; `commit` never offered |

## Consequences

- A user connects an MCP client with the server URL alone: Claude Desktop and claude.ai custom
  connectors, Claude Code and VS Code find the metadata, register and open the consent page.
- `api_tokens` gains `oauth_client_id`, `access_expires_at`, `refresh_token_hash` and
  `previous_refresh_token_hash`; `oauth_clients` and `oauth_codes` are new, and since 2026-12-08
  `oauth_refresh_history` (`refresh_token_hash`, `token_id`, `created_at`; migration
  `0048_oauth_refresh_history`). `previous_refresh_token_hash` stays: a connection last refreshed
  before that migration still ends on it. The token pages need no
  change to list and revoke connections.
- The reverse proxy must pass `/.well-known/oauth-*` and `/oauth/*` to C4visual. The web app gets
  one page without the shell (`/oauth/consent`, the sign-in page's panel of the `Access` design).
- A connection ends after 90 days; the client then asks the user to approve again.
- The registration endpoint is open to anyone who reaches the server, as the MCP specification
  expects. It stores nothing beyond the client's metadata, and nothing it stores grants access.

## Alternatives considered

- **The IdP as the authorization server** (Entra ID, Keycloak): no dynamic client registration in
  Entra ID and AD FS, one app registration per MCP client, and the IdP's tokens carry neither
  C4visual's roles nor its department scope.
- **Proxying the IdP's authorization flow** (the MCP client's redirect goes through the IdP with
  C4visual's static client id): the IdP's consent would be for C4visual, not for the MCP client,
  and the IdP's tokens would reach the client. C4visual's own session login already does the IdP
  part.
- **Client ID Metadata Documents** (an `https` URL as the client id, fetched by the server): newer
  in the MCP specification, but the server would fetch arbitrary URLs (SSRF) and not every client
  supports it yet. Dynamic registration works with today's clients; metadata documents can be
  added later.
- **JWT access tokens:** no lookup per request, but a revoke would wait for the expiry, and the
  server is the only resource server anyway.
- **Skipping consent for a client the user approved before:** one click less, but with anonymous
  registration it lets a stranger's link connect a client silently.
- **Longer connections or sliding refresh** (365 days like the longest API token): fewer
  approvals, but a stolen refresh token and a leaver's last grants live longer. 90 days matches
  the token default and costs one click per quarter.
