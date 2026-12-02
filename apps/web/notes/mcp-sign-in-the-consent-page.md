# MCP sign-in: the consent page (ADR-0034)

`features/oauth/consent-page.tsx` (`ConsentPage`), route `routes/oauth.consent.tsx`. The server's
authorization endpoint `GET /oauth/authorize` sends the browser here; the route's guard
(`requireSession`) signs the user in first and comes back with the same `request`. The page
decodes `request` (`decodeAuthorizationRequest`), asks `oauthAuthorization` once (no retry, no
refetch) and shows, in the sign-in page's `StatusPanel` (`brand`, no shell, the `Access` design):
the title „MCP-Client verbinden“, the client's own name in bold (`shell.oauth.unnamed` without
one) with the signed-in user's display name, the granted scopes as a list (`shell.oauth.scope.*`),
the redirect target host in bold, a neutral note (`surface-subtle`: allow only what you started,
90 days, revoke under „API-Tokens“) and „Erlauben“ (primary) / „Ablehnen“ (secondary). The
`redirect` answer of the decision (`decideOAuthAuthorization`) is followed at once with
`browserNavigation.replace` (Back does not return to the page). **Only the decision redirects**
(ADR-0034 update 2026-11-14): anyone may register a client and its redirect URI, so the
check (`oauthAuthorization`) answers a consent or an error, and the page has no code path that
leaves for the client before a click. A missing or broken `request`, the server's `error`
(any of `OAUTH_REFUSALS`) and a `bad_request` show `shell.oauth.invalid` and never redirect; a
`bad_request` with `details.reason` `invalid_scope` (the role allows none of the requested
scopes) shows `shell.oauth.refused.scope` instead, since starting again would not help; a 404
(MCP sign-in off) `shell.oauth.unavailable`; other failures `shell.oauth.failed` with "Neu
laden". Tests: `test/oauth-consent.test.tsx`; E2E `e2e/mcp-oauth.spec.ts`.
