# apps/server

Fastify API server: authentication, git-backed workspace, compile cache, REST API, MCP endpoint and
the static SPA. It is the one place where roles, department scope and token scopes are enforced
(root invariant 8) and where every channel writes through the one write path (ADR-0021). It never
holds architecture facts outside git, never derives or lays out views and never lets a
client decide its own authorization. The detail of every topic lives in [notes/](notes/).

Stack: Fastify 5, zod 4 (`@c4visual/api-contract`), openid-client 6, PostgreSQL 17+ with Drizzle
(node-postgres; migrations in `drizzle/`), pino, git CLI through `@c4visual/workspace`,
`@c4visual/engine`, `@c4visual/mcp` (Streamable HTTP), `@c4visual/import`.

## Run

```sh
docker compose -f compose.dev.yaml up -d        # PostgreSQL 17 (repo root)
cp apps/server/.env.example apps/server/.env    # then edit
pnpm --filter @c4visual/server dev              # node --watch; creates .data/repo, migrates, :3000
pnpm --filter @c4visual/web build               # optional: the SPA at :3000
pnpm --silent --filter @c4visual/server hash-password   # hash for C4V_ADMIN_PASSWORD_HASH
pnpm --filter @c4visual/server db:generate      # after editing src/db/schema.ts
pnpm --filter @c4visual/server build            # dist/: the bundles and drizzle/
pnpm --filter @c4visual/server exec vitest run test/<file>.test.ts   # one file (see Concurrency)
```

## Rules

- **Git is the source of truth** (root invariant 1): tables hold app data and caches only;
  `compiled_models` must be rebuildable from git.
- **Routes:** register only with `addContractRoute` (contract routes, `API.x`) or `addRoute`
  (server-only table in `routes/descriptors.ts`). Every route declares its role and `tokenScope`
  (`read`/`propose`/`commit`/`none` = session only, ADR-0024); `auth/access.ts` refuses a route
  without them at startup and enforces them centrally (401, Origin 403, `session_required`, role,
  scope). A body-dependent scope declares the lowest and the handler calls `requireTokenScope`.
- **Errors:** handlers and services throw `ApiProblem(code, …)`; only codes the route declares
  (`routeErrorCodes`); a new code goes into the route's `errors` in the same change.
- **Wire format:** departments go out as org keys (`org:einkauf`; role mappings take plain ids),
  dates as ISO text; the database stores ids.
- **No view route**: the server serves no derived views; web and VS Code derive them from
  `GET …/model`. A server-side view needs a story of its own.
- **One authorization function** (ADR-0021): every write route, MCP tool, git hook and the
  interview calls `authorizeChange(principal, …)`; no channel allows what it refuses. Floors beside it
  only narrow: `requireReviewer`, `requireRest`, the few others listed in ADR-0021. The
  transport comes from the route's descriptor, never from a request. Token scopes cap the role;
  an API token never acts over `interview`. Grants add to the role and are checked after
  it, never merged into one department set. Paths are normalized and must pass
  `isSafeWorkspacePath`; absolute paths are refused first.
- **`setMaintainedBy` and field exceptions** (ADR-0026, ADR-0041): their entries are built only
  by `write/maintained-by.ts` from the server's own plan or the proposal replay, never from a
  request, the field operations' departments read on the planned-on model; uploads, editor, MCP,
  modeler saves and pushes stay path-limited ([notes/edits.md](notes/edits.md)).
- **Two more exceptions**, never from a request: `reviewStatus` (ADR-0046) only by
  `write/review-status.ts`, `documentsOf` (ADR-0051) only by `ProposalService`
  from `proposals/document-approval.ts` ([proposals](notes/proposals.md)).
- **`grantAware` routes:** the handler must call `authorizeChange` for the concrete action and
  target.
- **Write gate** ("no new errors", `write/gate.ts`): inherited errors never block, introduced ones
  always do (422 `compile_errors`); no override for any role. A proposal refresh gates against
  both heads.
- **Client key maps and moves:** every `renamedKeys` a client sends passes `requireGenuineRenames`
  before `requireGate`; `movedPaths` are checked by `movedPathsProblem`. Only the
  app's own commits' trailers are trusted (`appCommitsOf`, app commits), never a push's.
- **Commits:** callers authorize and gate before they commit through `ModelService.commitFiles`
  (origin from `ORIGINS`, renamed-key and moved-path trailers); a file that newly calls it or a
  ref-writing `GitWorkspace` method joins the list in `scripts/architecture.test.mjs`. Every
  ref write records one audit event per action; new call sites use `recordAuditSafely` (a failed
  record never fails the write); a database write passes its transaction to `recordAudit`.
- **Audit content:** no IP addresses, no file content, never a comment or proposal text, a mirror
  URL or token, or a user name tried; no foreign keys (events outlive users).
- **`ModelService`** is the only way to a ref's compiled model (shared cache and ref rules); it
  does no authorization, so check roles and scope first. Its results are shared: read-only.
- **Compile cache column is `json`, not `jsonb`** (key order = determinism); a failed compile is
  never cached.
- **Compile pool:** only `model/compile-worker.ts` imports the engine runtime; scheduling metadata
  never enters `ApplyOptions` or the isomorphic packages.
- **`ProposalService`** is the only writer of `proposal/*` and `refs/archive/proposal/<n>`; every
  channel calls it with a `Principal` and the transport, never a session; its logs hold numbers
  and commit ids only.
- **Edits:** forms and the review queue send edit operations, never text; edit functions take a
  `Principal` and transport, never a session (ADR-0022).
- **Sessions and secrets:** the database stores only the SHA-256 of session and API tokens; login
  always issues a new session; the password check always runs scrypt (no timing leak). Never log
  `AuthContext` or its session hash. Long-running interview services use `livePrincipalOf`, not a
  captured request principal.
- **Logging privacy**: never log SQL, credentials, transcript/provider blocks or database
  error messages outside `err`; do not import Fastify internals or undeclared transitive packages.
- **New env variable:** `src/config.ts`, `apps/server/.env.example`, `compose.yaml`'s
  `environment:` and the root `.env.example` (or the image's `ENV`) and its row in
  `docs/reference/configuration.md` in the same change (`scripts/deployment.test.mjs`,
  `scripts/docs.test.mjs`).
- **Migrations:** generated by drizzle-kit from `src/db/schema.ts`; never edit a committed one or
  its journal `when`; add a new one and its entry in `test/migration-hashes.json`. Of two branches with a migration, the second to merge
  deletes and regenerates its own on `main`. Keep the downgrade guard (`refuseNewerDatabase`). New
  stored data joins the [upgrade test](../../docs/process/testing.md#tests-on-a-running-stack).
- **Correlated subqueries:** in the select list of a one-table select and in `returning`,
  Drizzle writes columns bare, so a subquery there qualifies its columns by hand
  (`sql.raw`, as `commentCount` in `src/proposals/store.ts`).
- **TypeScript runs natively:** relative imports carry `.ts`; erasable syntax only.
- **Repository locks:** only `main.ts` calls `removeStaleRepositoryLocks`, never `buildApp`.
- **Tests** live in `test/*.test.ts`: route tests over `inject` via `test/helpers.ts`, real git in
  temp dirs, PGlite (never `new PGlite()` plus migrations inside a test; a migration test boots
  `databaseBefore(tag)`). Seed and warm up once per file; a slow test does less work and never
  gets a higher timeout or global default. Files that `.listen(` hang in a sandbox that
  blocks local sockets: run them outside it.
- **Concurrency**: one full server suite on the machine at a time; beside another, run only
  the test files you changed ([workflow.md](../../docs/process/workflow.md#3-work)).

## Map

```
src/main.ts          entry: config → repo → git ≥ 2.38 → stale locks → database (wait, migrate) → listen
src/app.ts           buildApp(config, deps): the app without listening (tests use inject)
src/config.ts        env parsing (zod), every variable in .env.example
src/errors.ts        error body, ApiProblem
src/logging.ts       root error serializer (safe SQL errors)
src/load-monitor.ts  slow-request log
src/resolve-hooks.ts Node resolve hooks for the workspace TS sources (dev, start)
src/locale.ts        Accept-Language and c4visual.json locale
src/version.ts       build identity
src/auth/            access hook, grants, permissions (authorizeChange), sessions, OIDC, local admin
                     and accounts, API tokens, OAuth, login throttle, public demo
src/model/           ModelService, compare, compile cache/pool/worker, app commits, repository, upkeep
src/write/           the write path: gate, renamed keys, trailers, audit port, commits, edits,
                     imports, maintained-by, scenarios
src/proposals/       ProposalService (its parts: core, recovery, interview-submission), store,
                     comments, review, refresh
src/comments/, reader-reports/, pictures/, knowledge/, knowledge-jobs/, documents/, search/, waiting/, word-imports/
                     one feature each, with its note below
src/routes/          one file per route group; descriptors.ts (addContractRoute, addRoute)
src/upload/          extract, staged uploads, commit/propose
src/git/             smart-HTTP pushes: receive, hook channel, push policy, messages, git-hook.mjs
src/mcp/             McpContext of a request
src/ai/              interview assistant and its eval; value stream reports (ADR-0045); document drafts
src/audit/           audit_events store and prune
src/mirror/          push mirror service
src/mail/            email notifications
src/branding/        logo type check
src/demo/            demo company layer and loader, public demo content
src/web/             SPA serving, security headers, curated help
src/db/              schema, client (pool, timeouts), migrate (+ downgrade guard), wait, errors
src/cli/             hash-password, support
src/support/         the support file
src/quickstart/      the quick start's logins
git-hooks/           pre-receive, post-receive sh wrappers (LF, mode 755)
drizzle/             generated migrations (commit them)
vite.config.ts       the bundles (pnpm build → dist/)
```

## Notes

Read the note before changing what its line names.

- [Stack](notes/stack.md): a runtime dependency.
- [Structure](notes/structure.md): the full source tree; before adding or moving a module.
- [Routes, access and authorization](notes/routes-and-access.md): a route, its role and scope, grants, `authorizeChange`.
- [Sessions, sign-in and tokens](notes/sign-in-and-tokens.md): sessions, OIDC, local accounts, API tokens, offboarding.
- [Write gate, commits and saves](notes/write-gate-and-commits.md): the gate, renamed keys, moves, commits, uploads, editor and modeler saves.
- [Audit log](notes/audit.md).
- [ModelService and compile cache](notes/model-and-compile-cache.md): also the compile pool and the read routes.
- [Scenarios](notes/scenarios.md): create, archive, refresh, the scenario as a proposal, counter-changes.
- [Configuration, logs, SPA and headers](notes/spa-headers-and-logs.md): also compression and client addresses.
- [MCP endpoint and git over HTTP](notes/mcp-and-git-http.md): `/mcp`, clone and push.
- [Running locally](notes/running-locally.md): env, migrations, timeouts, TS start, repository upkeep.
- [Bundle and Docker image](notes/bundle-and-docker-image.md): `vite.config.ts`, the Dockerfile, deployment or docker-smoke.
- [Error log privacy](notes/error-log-privacy.md): `logging.ts` or database error codes and startup hints.
- [Tests](notes/tests.md): before changing server tests, fixtures or test databases.
- [Edits (ADR-0022)](notes/edits.md): `write/edits.ts`, its routes.
- [Spreadsheet import](notes/spreadsheet-import.md), [lost answers](notes/lost-answers.md).
- [Word files](notes/word-imports.md).
- [Proposals (ADR-0023)](notes/proposals.md): `proposals/` or the proposal routes.
- [Process comments (ADR-0044)](notes/process-comments.md): `comments/`, its routes or the rename listeners.
- [Reports of readers (ADR-0052)](notes/reader-reports.md): `reader-reports/` or an `anonymous` route.
- [Pictures](notes/pictures.md).
- Knowledge [sources](notes/knowledge.md), [files](notes/knowledge-files.md): `knowledge/`.
- [Approvals and facts of documents](notes/document-approvals.md): `documents/`.
- [What waits](notes/what-waits.md).
- [Jobs of the knowledge container (ADR-0053)](notes/knowledge-jobs.md): `knowledge-jobs/` or its routes.
- Search [in documents](notes/document-search.md) (`documents/search*`), [in knowledge](notes/knowledge-search.md) (`search/`).
- [Snapshots](notes/snapshots.md).
- [Email notifications (ADR-0036)](notes/email-notifications.md): `mail/`.
- [Colour profiles (ADR-0039)](notes/colour-profiles.md): its routes or the profile preference.
- [Push mirror (ADR-0031)](notes/push-mirror.md).
- [Support file (ADR-0056)](notes/support-file.md): `support/`, or a new warning or error.
- [Comparing refs](notes/comparing-refs.md).
- [Company branding](notes/company-branding.md): `C4V_BRAND_*` or `branding/`.
- [User preferences](notes/user-preferences.md).
- [MCP sign-in (ADR-0034)](notes/mcp-sign-in.md): the OAuth endpoints or `auth/oauth`.
- [Sign-in hardening](notes/sign-in-hardening.md): the login throttle, the login audit or the Origin check.
- [Demo company](notes/demo-company.md): `demo/`.
- [Public demo (ADR-0037)](notes/public-demo.md): `C4V_PUBLIC_DEMO` or `auth/public-demo`.
- [Running build identity](notes/running-build-identity.md): `version.ts` or the build stamps.
- [Curated static help](notes/curated-static-help.md).
- [File-range metadata](../../packages/api-contract/notes/raw-proposal-file-range-metadata.md): the review's `textFiles`.
- [Operations readiness and partial restores](notes/operations-readiness-and-partial-restores.md): the health probes.
- [Token setup metadata](notes/token-setup-availability-metadata.md): `describeSession`'s `mcpOAuth`/`gitHttp`.
- [AI: interview assistant (ADR-0017)](notes/ai-interview-assistant-adr-0017.md): `ai/`, the AI settings.
- [Value stream reports (ADR-0045)](notes/value-stream-reports.md): `ai/value-stream-*.ts`, the ledger's report counters.
- [AI drafts](notes/document-drafts.md): `ai/document-draft*`, `test-case*`.
- [Interview briefing and focus](notes/interview-briefing-and-focus.md): `ai/briefing.ts`.
- [Interview SDK boundary](notes/concrete-interview-sdk-boundary.md): `ai/interview-anthropic.ts`.
- [Interview provider](notes/interview-provider-coordinator.md): `ai/interview-agent.ts`.
- [Interview invitations](notes/interview-invitations.md).
- [Interview sessions](notes/interview-sessions.md): `interview_sessions`, turn claims or retention.
- [Submitted conversation](notes/submitted-interview-conversation.md): `ai/proposal-access.ts`.
- [Interview drafts](notes/validated-interview-drafts.md): `ai/interview-drafts.ts`.
- [Participant metadata](notes/identity-scoped-participant-metadata.md): `identitySession`.
- [Interview confirmation and submit](notes/deterministic-interview-confirmation-and-submit.md): `ai/interview-submit.ts`.
- [Interview POST/SSE transport](notes/interview-post-sse-transport.md): `routes/interview-stream.ts`.
- [Interview submission recovery](notes/durable-interview-submission-recovery.md): `ai/interview-submission-recovery.ts`.
- [Pasted notes](notes/pasted-note-integration.md) in interview turns.
- [Interview review disclosure](notes/interview-review-disclosure.md): `ai/interview-review.ts`.
- [Participant findings](notes/consent-bound-participant-findings.md): the draft's `preview.findings`.
- [List names](notes/interview-list-display-names.md).
- [Interview scorer](notes/private-offline-interview-scorer.md): `ai/eval/interview-score.ts`.
- [Workflow scoring](notes/offline-interview-workflow-scoring.md): `ai/eval/interview-workflow.ts`.
- [Opt-in persona evaluation](notes/opt-in-persona-evaluation.md): `ai/eval/persona-*` or `pnpm eval-interview`.
- [Interview quality](notes/interview-quality-evidence.md).
