# Tests

`test/sign-in.test.ts` pins the auth routes, `AuthMethods`, `LogoutResponse`, `EndSessionUrl`,
`oidc_disabled` and the sign-in page helpers.
`test/routes.test.ts` checks the table (roles, unique paths, params ↔ path, 204 ↔ `NoContent`,
302 ↔ `Redirect`,
compatibility with the server skeleton, the proposal routes and their errors), `routeUrl` and
`parseRequest`; `test/schemas.test.ts` accepts and rejects representative payloads per route, and
has one accepted and one refused change set per `invalid_changes` reason;
`test/proposals.test.ts` does the same for the proposal shapes and `RefInfo.proposal`;
`test/scopes.test.ts` pins the token scopes and the role limits; `test/api-tokens.test.ts` the
token shapes and the scope sets each role may create; `test/role-mappings.test.ts` the mapping
shapes and the department rule;
`test/edits.test.ts` has the type test of the edit schemas and one accepted and one refused
operation per variant; `test/scenarios.test.ts` the scenario routes, slug, sources, archive ref and answers;
`test/compare.test.ts` the compare query (the `fork` default), answer and route;
`test/index.test.ts` pins the exports.
`test/request-limits.test.ts` pins the request bounds: a part over `REQUEST_VALUES_MAX` values is
one root issue, the largest configurable upload fits, at most `REQUEST_ISSUES_MAX` issues with
`issueCount`, and one issue (none per item) for a list over `FILE_CHANGES_MAX` and a record over
its bound.
