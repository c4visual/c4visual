# Helpers

- `RouteDescriptor { method, path, role, tokenScope, grantAware?, status, request?: { params?,
  query?, body? }, response, errors }`. `status` is 200, 201, 204 (`response: NoContent`) or 302
  (`response: Redirect`: a browser navigation answered with a redirect, the OIDC routes).
  `errors` lists route-specific codes; generic ones (`bad_request`, `request_failed`,
  `internal_error`, `unauthenticated`, `forbidden`, `session_required` on `tokenScope: none`
  routes, `payload_too_large`, `unsupported_media_type`) are implied.
- Token scopes (`src/scopes.ts`, ADR-0024): `TOKEN_SCOPES` (`read`, `propose`, `commit`;
  `TokenScope`), `ROUTE_TOKEN_SCOPES` (plus `none`; `RouteTokenScope`), `ROLE_TOKEN_SCOPES` and
  `allowedTokenScopes(role)` (the same table: what a token of each role may carry: viewer `read`,
  keyuser `read` and `propose`, expert and admin all three; clients and the server call
  `allowedTokenScopes`), `DEFAULT_TOKEN_SCOPES` (`[read]`), `isTokenScope`, `isRouteTokenScope`
  and `MissingScopeDetails`. The token routes are contract routes too (`listApiTokens`,
  `createApiToken`, `revokeApiToken`, above).
- Types: `RouteInput<R>` (what a client sends), `ParsedRequest<R>` (what a handler gets),
  `RouteResponse<R>`.
- `routeUrl(route, { params, query })`: encodes params (integers as decimal text), sorts query
  keys, repeats lists.
- `parseRequest(route, { params, query, body })`: validates all parts and returns the data or one
  `bad_request` `ApiError` with `details.issues: ValidationIssue[]`.
- `apiError(code, message, details?)`, `API_ERROR_STATUS[code]`, `roleAllows(required, role)`,
  `hasRole`.
- `routeErrorCodes(route)`: every code a route may answer, its `errors` and the ones its kind of
  route may answer anyway (`RouteDescriptor.errors`), each once; the server checks thrown
  `ApiProblem`s against it.
