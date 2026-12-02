# MCP sign-in (ADR-0034)

`oauth.ts`: `OAUTH_SCOPES` / `OAuthScope` (`read`, `propose`: what an MCP client may get;
`commit` adds nothing on `/mcp`), `OAuthAuthorizationQuery` (the authorization request's
parameters as optional strings of at most 4096 characters: `response_type`, `client_id`,
`redirect_uri`, `code_challenge`, `code_challenge_method`, `state`, `scope`, `resource`; strict:
`/oauth/authorize` drops the unknown ones OAuth ignores before it builds the consent page's URL),
`OAuthConsent` (`{ status: "consent", client: { name | null, redirectTarget },
scopes }`, scopes never empty), `OAuthRedirect` (`{ status: "redirect", redirectTo }`),
`OAuthDecisionRequest` (strict, the query plus
`decision` `allow` | `deny`), `OAUTH_REFUSALS` / `OAuthRefusal` (`invalid_client`, `invalid_redirect_uri`,
`unsupported_response_type`, `invalid_request`, `invalid_target`, `invalid_scope`: every refusal
is an error on the consent page, never a redirect to the client; `oauthAuthorization`
answers `OAuthConsent` only, the redirect comes with the decision)
and `OAuthRefusedDetails` (`{ reason }`, the `details` of the `bad_request` for a request the
server never redirects). `encodeAuthorizationRequest` / `decodeAuthorizationRequest`: the consent
page's `request` parameter, the query as base64url JSON (the web router would turn a bare
`state=123` into a number), `null` above `MAX_ENCODED_AUTHORIZATION_REQUEST` (1800) or when it is
no such query. Routes `oauthAuthorization` (`GET /api/v1/oauth/authorization`, query; answers
`OAuthConsent`) and `decideOAuthAuthorization` (`POST`, body; answers `OAuthRedirect`): viewer, session only
(`tokenScope: none`), errors `not_found` (MCP sign-in off). The OAuth protocol endpoints
(metadata, `/oauth/authorize`, `/oauth/register`, `/oauth/token`, `/oauth/revoke`) speak OAuth's
wire format and are server-only routes (apps/server, "MCP sign-in").
