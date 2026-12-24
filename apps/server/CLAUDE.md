# apps/server

Fastify API server: authentication, git-backed workspace, compile cache, REST API, MCP endpoint and
the static SPA. It is the one place where roles, department scope and token scopes are enforced
(root invariant 8) and where every channel writes through the one write path (ADR-0021). It never
holds architecture facts outside git, never derives or lays out views and never lets a
client decide its own authorization. The detail of every topic lives in [notes/](notes/); read the
matching note before changing that code.

Stack: Fastify 5, zod 4 (`@c4visual/api-contract`), openid-client 6, PostgreSQL 17+ with Drizzle
(node-postgres; migrations in `drizzle/`), pino, git CLI through `@c4visual/workspace`,
`@c4visual/engine`, `@c4visual/mcp` (Streamable HTTP), `@c4visual/import`.

## Run

```sh
docker compose -f compose.dev.yaml up -d        # PostgreSQL 17 (repo root)
cp apps/server/.env.example apps/server/.env    # then edit; .env is git-ignored
pnpm --filter @c4visual/server dev              # node --watch; creates .data/repo, migrates, :3000
pnpm --filter @c4visual/web build               # optional: the server then serves the SPA at :3000
pnpm --silent --filter @c4visual/server hash-password   # hash for C4V_ADMIN_PASSWORD_HASH
pnpm --filter @c4visual/server db:generate      # after editing src/db/schema.ts
pnpm --filter @c4visual/server build            # dist/: the four bundles and drizzle/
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
  interview calls `authorizeChange(principal, …)`; no channel checks roles on its own. The
  transport comes from the route's descriptor, never from a request. Token scopes cap the role;
  an API token never acts over `interview`. Grants add to the role and are checked after
  it, never merged into one department set. Paths are normalized and must pass
  `isSafeWorkspacePath`; absolute paths are refused first.
- **`setMaintainedBy` and field exceptions** (ADR-0026, ADR-0041): their entries are built only
  by `write/maintained-by.ts` from the server's own plan or the proposal replay, never from a
  request, the field operations' departments read on the planned-on model; uploads, editor, MCP,
  modeler saves and pushes stay path-limited ([notes/edits.md](notes/edits.md)).
- **The review status exception** (ADR-0046): `ChangeRequest.reviewStatus` is set only by
  `write/review-status.ts` for its own plan of one `setProcessReviewStatus`, never from a request
  ([notes/edits.md](notes/edits.md)).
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
  its journal `when`; add a new one and its entry in `test/migration-hashes.json`
  (`test/migration-journal.test.ts`). Of two branches with a migration, the second to merge
  deletes and regenerates its own on `main`. Keep the downgrade guard (`refuseNewerDatabase`).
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
- **Concurrency**: at most one full server suite on the machine; beside another, run only
  the server test files you changed, and rerun a timeout alone before it counts.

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
src/comments/        process comments (ADR-0044): service, fingerprint
src/routes/          one file per route group; descriptors.ts (addContractRoute, addRoute)
src/upload/          extract, staged uploads, commit/propose
src/git/             smart-HTTP pushes: receive, hook channel, push policy, messages, git-hook.mjs
src/mcp/             McpContext of a request
src/ai/              interview assistant: settings, budgets, invitations, sessions, drafts, agent,
                     submit, recovery, eval; the value stream reports and their idea drafts (ADR-0045)
src/audit/           audit_events store and prune
src/mirror/          push mirror service
src/mail/            email notifications
src/branding/        logo type check
src/demo/            demo company layer and loader, public demo content
src/web/             SPA serving, security headers, curated help
src/db/              schema, client (pool, timeouts), migrate (+ downgrade guard), wait, errors
src/cli/             hash-password
src/quickstart/      the quick start's logins: its list (C4V_QUICKSTART_LOGINS), created on a demo load
git-hooks/           pre-receive, post-receive sh wrappers (LF, mode 755)
drizzle/             generated migrations (commit them)
vite.config.ts       the bundles (pnpm build → dist/)
```

## Notes

- [Stack](notes/stack.md): read before adding or changing a runtime dependency.
- [Structure](notes/structure.md): read before moving or adding a module (the full source tree).
- [Rules](notes/rules.md): read before changing routes, access, authorization, the write gate, commits, audit, sessions, OIDC, local accounts, tokens, ModelService, compile cache/pool, uploads, saves, scenarios, SPA, compression, headers, MCP or git HTTP/pushes.
- [Running locally](notes/running-locally.md): read before changing env handling, migrations, database timeouts, the native TS start or repository upkeep.
- [Bundle and Docker image](notes/bundle-and-docker-image.md): read before changing `vite.config.ts`, the Dockerfile, deployment or docker-smoke.
- [Error log privacy](notes/error-log-privacy.md): read before changing `logging.ts` or database error codes and startup hints.
- [Tests](notes/tests.md): read before writing or changing server tests, fixtures, timeouts or test databases.
- [Edits (ADR-0022)](notes/edits.md): read before changing `write/edits.ts` or `routes/edits.ts`.
- [Spreadsheet import (ADR-0032)](notes/spreadsheet-import.md): read before changing
  `write/imports.ts` or `routes/imports.ts`.
- [Proposals (ADR-0023)](notes/proposals.md): read before changing `proposals/` or the proposal routes.
- [Process comments (ADR-0044)](notes/process-comments.md): read before changing `comments/`, `routes/process-comments.ts` or the rename listeners of `ModelService`.
- [Snapshots (ADR-0004)](notes/snapshots.md): read before changing `routes/snapshots.ts`.
- [Email notifications (ADR-0036)](notes/email-notifications.md): read before changing `mail/`.
- [Colour profiles (ADR-0039)](notes/colour-profiles.md): read before changing `routes/colour-profiles.ts` or the profile preference.
- [Push mirror (ADR-0031)](notes/push-mirror.md): read before changing `mirror/`.
- [Comparing refs](notes/comparing-refs.md): read before changing `routes/compare.ts` or
  `model/compare.ts`.
- [Company branding](notes/company-branding.md): read before changing `C4V_BRAND_*` or `branding/`.
- [User preferences](notes/user-preferences.md): read before changing `routes/preferences.ts`.
- [MCP sign-in (ADR-0034)](notes/mcp-sign-in.md): read before changing the OAuth endpoints or `auth/oauth`.
- [Sign-in hardening](notes/sign-in-hardening.md): read before changing the login throttle, the login audit or the Origin check.
- [Demo company](notes/demo-company.md): read before changing `demo/` or `routes/demo.ts`.
- [Public demo (ADR-0037)](notes/public-demo.md): read before changing `C4V_PUBLIC_DEMO` or `auth/public-demo`.
- [Running build identity](notes/running-build-identity.md): read before changing `version.ts` or the build stamps.
- [Curated static help](notes/curated-static-help.md): read before changing `web/help.ts`.
- [Raw proposal file-range metadata](../../packages/api-contract/notes/raw-proposal-file-range-metadata.md): read before changing the review's `textFiles`.
- [Operations readiness and partial restores](notes/operations-readiness-and-partial-restores.md): read before changing the health probes or `model/repository-health.ts`.
- [Token setup availability metadata](notes/token-setup-availability-metadata.md): read before changing `describeSession`'s `mcpOAuth`/`gitHttp`.
- [AI: interview assistant (ADR-0013, ADR-0017)](notes/ai-interview-assistant-adr-0017.md): read before changing anything in `ai/` or the AI settings routes.
- [Value stream reports (ADR-0045)](notes/value-stream-reports.md): read before changing `ai/value-stream-report.ts`, `ai/value-stream-draft.ts` (an idea → a draft proposal, #399), their routes, `value_stream_reports`, `value_stream_report_drafts` or the ledger's report counters.
- [Interview project briefing and focus (ADR-0017, 2026-11-16/17)](notes/interview-briefing-and-focus.md): read before changing `ai/briefing.ts`, the briefing routes, the interview focus or the prompt's context block.
- [Concrete interview SDK boundary](notes/concrete-interview-sdk-boundary.md): read before changing `ai/interview-anthropic.ts`.
- [Interview provider coordinator](notes/interview-provider-coordinator.md): read before changing `ai/interview-agent.ts`.
- [Interview invitations](notes/interview-invitations.md): read before changing `ai/invitations.ts`.
- [Interview sessions](notes/interview-sessions.md): read before changing `interview_sessions`, turn claims or retention.
- [Submitted interview conversation](notes/submitted-interview-conversation.md): read before changing `ai/proposal-access.ts`.
- [Validated interview drafts](notes/validated-interview-drafts.md): read before changing `ai/interview-drafts.ts`.
- [Identity-scoped participant metadata](notes/identity-scoped-participant-metadata.md): read before changing `identitySession`.
- [Deterministic interview confirmation and submit](notes/deterministic-interview-confirmation-and-submit.md): read before changing `ai/interview-submit.ts`.
- [Interview POST/SSE transport](notes/interview-post-sse-transport.md): read before changing `routes/interview-stream.ts`.
- [Durable interview submission recovery](notes/durable-interview-submission-recovery.md): read before changing `ai/interview-submission-recovery.ts`.
- [Pasted-note integration](notes/pasted-note-integration.md): read before changing pasted notes in interview turns.
- [Interview review disclosure](notes/interview-review-disclosure.md): read before changing `ai/interview-review.ts`.
- [Consent-bound participant findings](notes/consent-bound-participant-findings.md): read before changing the draft's `preview.findings`.
- [Interview list display names](notes/interview-list-display-names.md): read before changing interview titles or list rows.
- [Private offline interview scorer](notes/private-offline-interview-scorer.md): read before changing `ai/eval/interview-score.ts`.
- [Offline interview workflow scoring](notes/offline-interview-workflow-scoring.md): read before changing `ai/eval/interview-workflow.ts`.
- [Opt-in persona evaluation](notes/opt-in-persona-evaluation.md): read before changing `ai/eval/persona-*` or `pnpm eval-interview`.
- [Interview quality evidence](notes/interview-quality-evidence.md): read before changing the persona test's saved report.
