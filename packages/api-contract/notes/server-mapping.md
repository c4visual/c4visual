# Server mapping

`apps/server` registers every contract route with `addContractRoute(app, ROUTES.x, handler)`
(`url: route.path`, the route's role, token scope, `grantAware` and status, `parseRequest`
before the handler; with the option `fileLimits`, `fileListsTooLarge` before that: more file
entries than the configured `maxFiles` is 413 `payload_too_large` on `commitChanges`,
`previewEdits`, `commitEdits`, `createProposal`, `createAndMergeProposal`, `commitToProposal` and `stageUpload`, and the
option on a route without file lists (`hasFileLists`) throws when it is registered), the token, role-mapping
and auth routes included (`logout` answers 204 when
its handler returns `undefined`; the OIDC routes return the reply they redirected). Departments
go out as org keys, health failures as `service_unavailable`, and Fastify's `maxParamLength` is
raised so long element keys fit.
`apps/server/test/contract-routes.test.ts` checks that the app serves every route listed here.
