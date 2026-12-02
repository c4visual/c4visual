# Expert setup and proposal ordering

Session.mcpOAuth is optional installation capability metadata. True means native MCP OAuth sign-in
is configured; older missing means the UI must not advertise it. It grants no permission and
changes no request or auth rule. compareRefs keeps existing kind order, then orders canonical
numeric proposal names by digit length/lexical value without floating-point precision loss.
Numeric proposal refs precede nonnumeric names so the comparator remains a total order; other
kinds keep lexical ordering. Existing Session callers and schemas remain compatible.

### Private scenario archive index

`ArchivedScenarioInfo` extends the unchanged archive response with positive `generation` and
nullable `archivedAt` (trusted annotated-object date, `null` for a legacy direct commit); name,
archive-ref slug and generation must agree. `ArchivedScenariosResponse` is strict `{ archives }`.
`RestoreScenarioRequest` is strict `{ archiveRef, expectedCommit }`: no replacement name. The
server verifies exact raw source identity as well as the expected peeled commit and creates only
the absent original scenario. Both routes are Expert/admin-only, not grant-aware. Immutable commit
opening uses the existing read-only URL; `RefKind`, `/refs` and public read models are unchanged.
