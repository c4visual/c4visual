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
  `bad_request` `ApiError` with `details.issues: ValidationIssue[]`. A validation's work stays
  bounded: a part with more than `REQUEST_VALUES_MAX` (500 000) values, every array item and
  object entry counted without recursion, is one issue at its root and its schema never runs. The
  cap is a limit of its own, not implied by the others: every change set and upload within
  `maxFiles` fits (the largest, `maxFiles` upserts with `FILE_CHANGES_MAX` renamed keys, holds
  about 400 000), but an edit batch within every per-operation, step and read limit can still
  count more than 500 000 values and is then refused by this cap alone; the answer
  carries at most `REQUEST_ISSUES_MAX` (100) issues, with `details.issueCount` the total when
  there were more. A failure carries `oversized` (a part over the value budget), so a caller
  skips any second look at the entries (the server's `writeDepartmentText` fallback in
  `addContractRoute`, which also skips a list longer than `EDIT_LIMITS.operations`;
  `apps/server/test/contract-route-limits.test.ts`).
- `apiError(code, message, details?)`, `API_ERROR_STATUS[code]`, `roleAllows(required, role)`,
  `hasRole`.
- `routeErrorCodes(route)`: every code a route may answer, its `errors` and the ones its kind of
  route may answer anyway (`RouteDescriptor.errors`), each once; the server checks thrown
  `ApiProblem`s against it.
