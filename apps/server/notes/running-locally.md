# Running locally

```sh
docker compose -f compose.dev.yaml up -d        # PostgreSQL 17 (repo root)
cp apps/server/.env.example apps/server/.env    # then edit; .env is git-ignored
pnpm --filter @c4visual/server dev              # node --watch; creates .data/repo, migrates, :3000
pnpm --filter @c4visual/web build               # optional: the server then serves the SPA at :3000
pnpm --silent --filter @c4visual/server hash-password   # hash for C4V_ADMIN_PASSWORD_HASH
pnpm --filter @c4visual/server db:generate      # after editing src/db/schema.ts
pnpm --filter @c4visual/server build            # dist/: the four bundles and drizzle/ (below)
```

- **Env:** `apps/server/.env.example` is the reference for every variable; `src/config.ts` must
  stay in sync. Real env vars win over `.env`. `apps/server/turbo.json` passes `DATABASE_URL` and
  `C4V_*` through turbo's strict env mode for `dev` and hashes `C4V_TEST_DATABASE_URL` for
  `test`. Waiting for `@c4visual/dsl#generate`, which the server reaches only through `engine`
  and `mcp`, comes from the root `turbo.json` (the `transit` chain).
- **Migrations** are generated with drizzle-kit from `src/db/schema.ts` and applied by the server
  at startup (`migrateDatabase`). Never edit a committed migration; add a new one.
  `MIGRATIONS_FOLDER` is `drizzle/` next to the running module if it has `meta/_journal.json`
  (the bundle's `dist/drizzle`), else `apps/server/drizzle`.
  - **Journal order**: drizzle's migrator reads only the newest applied row and applies a
    journal entry only when its `when` is later, so a migration that sorts before the last
    applied one is skipped on every existing install without an error, while fresh databases
    (every test, CI) get it. `test/migration-journal.test.ts` fails when the entries are not
    strictly increasing in `idx` and `when`, when a tag's number is not its position, when the
    folder and the journal differ, and when a migration's `when` or SHA-256 differs from
    `test/migration-hashes.json` (a new migration adds its entry there; a changed entry means a
    committed migration or its journal entry was edited). One exception, made once before the
    first public release: `0030_app_commits.sql` lost an issue number from its SQL comment, so its
    recorded SHA-256 changed while its `when` and its SQL stayed. Drizzle's migrator never compares
    the hash of an applied migration and the downgrade guard compares `when` values only, so no
    install notices it. A committed entry's `when` never
    changes, also not when a journal conflict is resolved by hand: the downgrade guard below
    refuses every install whose applied `created_at` this build's journal no longer holds. Two story branches that each generate a migration: the one
    that merges second deletes its own and generates it again on `main`
    ([workflow.md](../../../docs/process/workflow.md), shared files).
  - **Oldest release**: after the downgrade guard, `refuseTooOldDatabase(db)` refuses a database whose
    last migration is older than that of the oldest release an install may upgrade from in one step
    (`OLDEST_RELEASE` in `src/db/oldest-release.ts`; [release.md](../../../docs/process/release.md#which-releases-upgrade-directly)).
    A database without an applied migration passes: drizzle makes its table before the one
    transaction, so a first start that ended in between leaves an empty one.
  - **Downgrade guard**: `migrateDatabase` first runs `refuseNewerDatabase(db)`: when
    `drizzle.__drizzle_migrations` exists, every row's `created_at` must be a `when` of this
    build's journal (`readMigrationFiles`), else it throws a plain `Error` ("The database was
    migrated by a newer C4visual than this build: n of its m applied migrations are unknown
    here …"), which `waitForDatabase` rethrows at once and `main.ts` logs as `startup failed`
    before it exits 1. The sets are compared, not the maxima (a patch build whose own migration
    is newer than the database's last would pass and migrate onto an unknown schema) and not the
    hashes (a reformatted file would refuse a legitimate upgrade). It reads the migration files
    before it connects, so a missing folder still fails at once. The guard is in the first
    release so that 1.0 already refuses a database of 1.1 (`test/migration-guard.test.ts`).
  - The migration runs on a pool of its own (`connectDatabase(url, undefined, {
    statementTimeouts: false })`, one connection, closed after): a migration of a large table
    may run longer than a request's statement timeout allows.
  - The app's pool closes last on shutdown: `main.ts` passes `afterClose: () =>
    database.close()`, which `buildApp` registers as its first `onClose` hook, so it runs after
    every other one (Fastify runs close hooks in reverse order). The hooks that still write (the
    failed-login flush, a running mail round, the submission recovery, the prunes) reach the
    database; a hook `main.ts` added after `buildApp` would run before them all.
- **Database timeouts** (`db/client.ts` `DATABASE_TIMEOUTS`): the pool connects within
  5 s (`connectionTimeoutMillis`, also the wait for one of its 10 connections), PostgreSQL
  cancels a statement after 30 s (`statement_timeout`, which also ends a lock wait), node-postgres
  gives up on a query after 40 s (`query_timeout`, for a server that does not answer at all) and
  PostgreSQL ends a session idle in a transaction for 5 min
  (`idle_in_transaction_session_timeout`; above the interview provider's 120 s deadline, though
  no transaction spans a provider call). The app's error handler answers
  `isDatabaseUnavailableError` (`db/errors.ts`: connection codes, SQLSTATE 57014, 25P03,
  57P01/02/03, 53300, class 08, node-postgres's code-less timeout messages) as 503
  `service_unavailable` with `dependency: database`, logged `database unavailable` (error);
  the interview routes keep their `interview_storage` 503, any other failed statement stays 500.
  Fastify's own request errors (status 400–499) are excluded and keep their 4xx answer without an
  error line: a client that hangs up inside its request body reaches the handler as
  `ECONNRESET` "aborted" with status 400, which is no database failure.
  `GET /api/v1/health` waits `HEALTH_DATABASE_TIMEOUT_MS` (4 s, below the image's 5 s
  `HEALTHCHECK`; `deps.healthDatabaseTimeoutMs`) for its `select 1`
  (`test/database-errors.test.ts`).
- **TypeScript runs natively** (Node type stripping): relative imports carry `.ts`, and only
  erasable syntax is allowed (`erasableSyntaxOnly`). The workspace packages import without an
  extension (or with `.js`, Langium style), so `dev` and `start` run Node with
  `--import ./src/resolve-hooks.ts` (`module.registerHooks`: for a relative import from a `.ts`
  file that names no file, it tries `.ts`, `/index.ts`, or `.js` → `.ts`).
  `test/native-start.test.ts` loads the whole server that way and compiles in a compile worker.
  A worker thread inherits `--import`, but Vitest's processes have none, so the compile worker
  from the sources starts through `model/compile-worker-source.ts`, which registers the hooks
  before it imports the engine; `write/import-worker-source.ts` does the same for the import worker.
  The bundle needs no hooks.
- **Repository:** `C4V_REPO_PATH` (default `.data/repo`, git-ignored; `/data/repo` in Docker). A
  missing or empty directory becomes a new bare repository with `HEAD` → `main` at startup
  (`model/repository.ts`); anything else that is not a bare repository stops the server. So
  does git older than 2.38 (`requireSupportedGit`, `GitTooOldError`: proposal merges and
  refreshes need `git merge-tree --write-tree`).
- **Repository upkeep**. `scheduleRepositoryMaintenance`
  (`model/repository-maintenance.ts`) runs `GitWorkspace.maintain()` (`git gc --auto`, in the
  foreground) `REPOSITORY_MAINTENANCE_START_DELAY_MS` (1 min) after the app is ready and then
  every `REPOSITORY_MAINTENANCE_INTERVAL_MS` (1 h; `deps.repositoryMaintenance`): the app's
  writes leave loose objects and only a push's `receive-pack` ever ran `gc --auto`. Runs never
  overlap, the timers are `unref`'d, `stop` (on close) waits for a running gc so no git process
  outlives the app; `repository packed` (info, `durationMs`) when git packed, `repository
  maintenance failed` (warn) on a failure. Not at startup itself: the migration, the reconcile
  and the prunes run without a gc beside them, and a test server never starts one.
  `removeStaleRepositoryLocks` (`model/repository.ts`, `main.ts` before the migration) deletes
  `packed-refs.lock` and every `*.lock` below `refs/` that a killed git left, each logged at
  warn; only `main.ts` calls it (one server per install, so nothing writes the repository then),
  never `buildApp`. A lock that appears later makes `GitWorkspace` retry the ref update once and
  then throw `git-failed` (`details.reason` `locked`): 503 "Repository unavailable" with
  `git failed` in the log, no longer a 409 `ref_changed` whose `expected` equals `actual`
  (`test/repository-maintenance.test.ts`).
