# Tests

## Route tests and listening servers

- **Owned PostgreSQL cleanup:** pooled opt-in fixtures close their apps and pools, then
  `test/owned-postgres.ts` waits through `pg_stat_activity` for zero backends in the exact
  validated random fixture database before an ordinary `DROP DATABASE`. `pg-pool.end()` alone
  can resolve before client disconnect callbacks finish; `WITH (FORCE)` could terminate those
  clients and emit an unhandled error after every assertion passed. The existing hook timeout
  bounds the condition wait. Query, drop and admin close errors still fail; no idle error listener
  or disposal retry is added. Controlled ordering/error regressions live in
  `test/owned-database-disposal.test.ts`; live driver proof remains the opt-in PostgreSQL files in CI.

- Route tests with Fastify `inject` via `test/helpers.ts` (`useTestServer`, `login`,
  `sessionFor`); real git in temp dirs. Every test server gets its own repository path
  (`server.repoPath`, created on first use, removed after the test) unless the test passes its
  own `config.repoPath`. After each test the apps close, then the after-hook waits for the route
  handlers of those apps still running (Fastify's `fastify.request.handler` tracing channel:
  `start`, then `end`, or `asyncEnd` for a handler that returned a promise) before it removes the
  repositories and the database is emptied: a timed-out case left its request writing into the
  next case's teardown, and that case failed with `internal_error` (`test/test-server.test.ts`). `deps` overrides app dependencies (a counting `compile`, a
  `compilePool`, the upload clock, cache sizes). The servers of a file compile in one shared
  `CompilePool` of size 1 (started by the first compile, closed after the last test): a pool per
  server would load the compiler into a new thread for every test. Their interview drafts,
  submissions and recovery use it too, as `deps.interviewPool` (owned by the caller, not closed
  by the app), unless a test passes its own `interviewPool` or `compilePool`: before, every
  app started an interview pool of its own. A spy on that shared pool is restored after its test
  (`vi.restoreAllMocks()` in `afterEach`). A file whose tests only read shares one repository:
  `useSharedRepository(seed)` seeds it before the first test (`seed` gets the workspace and the
  path, for `writeCommits`) and removes it after the last (`test/model-routes.test.ts` and
  `test/mcp.test.ts`, whose servers also share its opened workspace as `deps.workspace`), or,
  cheaper, `useSeededRepository(seed)`'s `shared` (`test/workspace-route.test.ts` on the example,
  compared with `GitWorkspace.readFiles` read once in `beforeAll`; `test/git-http.test.ts`).
- **Listening servers:** most tests drive the app with `inject()`, but the files that call
  `app.listen({ host: "127.0.0.1", port: 0 })` (or a raw node server's `listen`) need local TCP
  sockets: `test/mcp-propose.test.ts`, `test/mcp-proposals.test.ts`, `test/git-http.test.ts` and
  every other file that calls `.listen(` (`grep -l '\.listen(' test/` lists them, also
  `interview-invitations`, `proposal-head-missing`, `test-server`, `bundle` and
  `mock-oidc-server`). Inside a sandbox that blocks local sockets (an agent's command sandbox)
  they do not fail: they hang until the test timeout, so run them outside it. The after-hook
  closes a listening app's open connections (`app.server.closeAllConnections()` right after
  `app.close()`, what Fastify's `forceCloseConnections: true` does): `close()` alone waits for a
  busy connection, so the client of a timed-out test held the hook for its whole timeout (`test/test-server.test.ts`).

## Warm-up and arranged state

- **Warm-up, once per file:** the first app a test process builds costs about
  a second of CPU more than the next ones (its modules' code runs, every route's schemas compile
  and its startup work runs for the first time), several on a loaded machine, and the first
  compile through the pool loads the whole compiler from the sources into the worker thread a
  second time. `useTestServer({ warm, compiles })` moves both into `beforeAll`, out of the
  file's first test. `warm` builds, readies and closes one app on the file's first database and
  empties it again with `useTestDatabases().recycle()` (the one database hook: the warm-up app's
  startup writes the AI settings' row, which the first test does not see;
  `test/test-server.test.ts`). `compiles` compiles a one-file workspace with the compiler the
  servers use; given files, a second hook then compiles them (`test/mcp.test.ts`: the example).
  `compileInProcess` sits beside `compiles` for a file whose pool warm-up does not fit a hook:
  its servers compile and plan with the engine's `compile` and `applyOperations` on the test's
  thread (loaded already) instead of the pool, since starting the worker from the sources took
  longer than a hook's 10 s under a parallel full run; the pool keeps its own tests
  (`test/compile-pool.test.ts`, `test/native-start.test.ts`) and every other file. Every step is a
  hook of its own, built to fit vitest's default 10 s, so one hook never holds two slow steps
  (`test/mcp.test.ts` also compiles its in-process reference in a hook apart from the seed's).
  Those 10 s are every hook's timeout, also under `pnpm test` and in CI ("Hook timeout" below). The files that use it:
  - `warm` and `compiles`: `test/append-operations.test.ts`, `test/edits.test.ts`,
    `test/git-foreign-owner.test.ts`, `test/git-push.test.ts`,
    `test/git-push-proposals.test.ts`, `test/git-push-rules.test.ts`,
    `test/interview-agent-fixture.ts`, `test/interview-drafts.test.ts`,
    `test/interview-invitations.test.ts`, `test/interview-participation.test.ts`,
    `test/interview-proposal-access.test.ts`, `test/interview-review.test.ts`,
    `test/interview-submit.test.ts`, `test/interview-unknown-performer.test.ts`,
    `test/interview-workflow-fixture.ts`, `test/maintained-by-scope.test.ts`, `test/mcp.test.ts`
    (the example's files), `test/mcp-proposals.test.ts`, `test/mcp-propose-stale-base.test.ts`,
    `test/model-routes.test.ts`, `test/proposal-merge.test.ts`,
    `test/proposal-refresh.test.ts`, `test/proposal-review.test.ts`,
    `test/proposal-routes.test.ts`, `test/proposals.test.ts`, `test/propose-operations.test.ts`,
    `test/renamed-keys-gate.test.ts`, `test/test-server.test.ts`, `test/upload-proposals.test.ts` and
    `test/uploads.test.ts`;
  - `warm`, `compiles` and `compileInProcess`: `test/audit.test.ts` (one test compiles: no
    worker for it), `test/commits.test.ts`, `test/compare.test.ts`,
    `test/mcp-propose.test.ts`, `test/scenario-archive-race.test.ts` and
    `test/snapshots.test.ts`;
  - `warm` alone: `test/ai-budget-startup.test.ts`, `test/git-http.test.ts`, `test/mirror.test.ts`,
    `test/mirror-routes.test.ts`, `test/proposal-comments.test.ts` (its servers compile from a
    cache of the file, so no worker would be used), `test/scenarios.test.ts`,
    `test/word-imports.test.ts`, `test/session-locale.test.ts` (its first test built the process's first app and timed
    out at 5 s beside other CI jobs), `test/trailers.test.ts` and `test/workspace-route.test.ts`.
  The other files call `useTestServer()` without a warm-up. A file whose tests also need
  databases without a server takes them from the servers' pool, `startServer.newDatabase()`
  (`test/audit.test.ts`), rather than from a `useTestDatabases()` of its own: each pool
  boots a PGlite in `beforeAll`, empties its databases after each test and closes them after the
  last, so a second one doubled the hooks' database work.
- **Cold startup recovery:** the interrupted-submission startup case arranges consent,
  the actual partial Git CAS failure and its preconditions, and an unready peer in a dedicated
  `beforeEach`. The test itself retains the original 5 s budget for the real cold `app.ready()`
  recovery, canonical metadata/content assertions, generic reconciliation and close. The peer gets
  a `compilePool` of its own, not the file's shared one. Do not warm the peer worker or
  move readiness/recovery assertions into setup. A phase-only diagnostic measured 938 ms of
  arrangement within a passing 2357 ms body; it did not identify the cause of the earlier
  full-suite timeout. The suite-wide measurement is "Local test concurrency" below.
- **Interview tests under load:** the interview fixtures (`test/interview-submit.test.ts`,
  `test/interview-drafts.test.ts`, `test/interview-agent-fixture.ts`,
  `test/interview-review.test.ts`, `test/interview-workflow-fixture.ts`) copy their seeded
  repository with `answerRepeats` and `followRefs` (below; about 10 git processes in a submit test
  where there were 30, and 20 in a workflow test where there were 90 to 130), the gated
  tests of `test/interview-drafts.test.ts` share one gated worker (`deps.interviewPool`, its gate
  opened again after each test), and `test/interview-persona-runner.test.ts` builds one persona
  runtime for the file (a `refsFollowed(repeatsAnswered(…))` runner through
  `createPersonaRuntime({ gitRunner })`: history reads come from memory (object reads from the
  workspace's own), every read of refs from
  one listing of all refs that follows the `update-ref`s the runner runs itself; `GitWorkspace`
  checks ref names without a process: 46 git processes per batch, where there were
  343 and then 71; the database emptied with `emptyTables` and the proposal branches deleted after
  each test; a new admin login per run; the batch runner the CLI imports lazily loaded in
  `beforeAll`). `refsFollowed` (`test/git-seed.ts`, compared with git itself in
  `test/git-seed.test.ts`, whose real-git cases copy one repository seeded for the file)
  is only for a repository that no other process writes, or whose other writes go through
  `writeCommits`, which forgets the listings kept of it (`refsMovedOutside`). No case waits
  on wall time, and no interview test uses `vi.waitFor` or `expect.poll`: `eventually(condition)`
  (`test/waiting.ts`, re-exported by `test/helpers.ts`; the opt-in PostgreSQL tests import it
  from there, without loading the server) checks again until the test's own timeout, where those
  gave up after one second. A promise a test starts and awaits later goes through
  `useInflight()`'s `track`, which settles it before the app closes and the database is emptied:
  a failed or timed-out case left it running into that teardown, where it rejected with nobody to
  handle it ("No such interview"). The PostgreSQL tests settle theirs in the test's own `finally`.
  A promise that may reject while the test still awaits another step is handled from its start
  (`awaitedLater(promise)`, `test/waiting.ts`; `track` does the same): in
  `test/interview-draft-auth-postgres.test.ts` the publication held behind a row lock rejected
  before the releasing `COMMIT` was answered, and vitest failed a run whose tests all passed with
  an unhandled rejection (`writer_lost`; `test/waiting.test.ts`).
  A short deadline is set only where the test wants it to fire (`textDeliveryTimeoutMs: 500` in
  the agent's delivery-timeout case, not in its reject case), and a test that counts text flushes
  freezes `performance.now`. The persona runner's complete batches (three interviews each, the
  CLI's fixed repetitions) stay the slowest cases, run after its two short cases (which pay for
  the code the batches share running for the first time): about 3.5 and 3.0 s alone, 8.0 and
  6.4 s of their 15 s with two runs of seven interview files and four other suites side by side.
  Under load (two runs of five interview files and one of six other suites) "full opt-in" takes
  about 9 s of its 15 s; alone about 3 s. What remains is SQL of the turn and the submit (about
  2,000 statements per batch, each locked session read with its whole content), not test setup;
  see "Fence probes and locked reads": 152 locked transactions per batch, 32 of them without
  content, 134, 69 of them with content. What sets the case's time is the load beside it, not
  these reads: a review probe costs 3.4–3.8 ms where the locked `readForReview` costs 7.9 ms
  (PGlite, 23–33 KB content), about 0.07 s of a batch's 18 checks. A further cut: `submission()`
  and the other locked reads that never use the content could run `lockedLean`.
  A scripted turn that needs several tools uses them in one assistant message where the case is
  not about the order of generations (`test/interview-process-diagram.test.ts`): each
  generation is a provider call with its own budget admission and liveness checks.
- **Arranged once per file:** a state that every test of a file starts from is arranged
  once in `beforeAll`, through the real requests, and copied into each test, where every test
  arranged it again before (about a second of each test on a loaded machine).
  `snapshotTables(client)` (`test/helpers.ts`) keeps the rows of every app table and the identity
  sequences as one SQL script; `restoreTables(client, snapshot)` puts them into a test's database
  after `app.ready()` (its startup revokes the sessions of `test`-provider logins) and before the
  test's first request. `seeded().copy({ forFile: true })` keeps a repository that a `beforeAll`
  arranges in until the file's last test, and `copy({ from })` copies it for one test (no git
  process). Login cookies stay valid in every test's app: they all sign with `SESSION_SECRET`. The
  arranging `beforeAll` ends with `startServer.recycle()` (`useTestServer`'s): it closes the
  arranging app and returns its database to the pool, emptied, so the first test gets it and boots
  no second PGlite inside its 5 s (`test/test-server.test.ts`). Used by `test/interview-review.test.ts` (a
  submitted interview proposal), `test/interview-submit.test.ts` (an accepted role, and on top of
  it, for the 200-operation describe, its four corrections: `startFrom`; `startEachFrom(steps)`
  for a describe whose tests ran the same consent or submit first, or for one test whose
  arrangement was most of its time: the moved-main collision test starts from the drafted file,
  its consent and the colleague's commit on main, and keeps the submit;
  `confirmedTest(name, fn)` for a test that starts from the accepted role's explicit consent,
  arranged once for the file), `test/interview-drafts.test.ts` (an owner, and an Expert owner,
  who hold the writer lease), `test/interview-agent-fixture.ts` and
  `test/interview-workflow-fixture.ts` (the owner who holds the lease; `useAgentState(work)` keeps what a
  file's tests go on from, such as a first answer or a merged proposal:
  `test/interview-agent-documents.test.ts`), and `test/mcp-knowledge-search.test.ts` (`useArrangedWorld` in
  `test/knowledge-world.ts`: an install with knowledge sources, its repository copied and its compiled models
  and search index kept in the tables). A case of two gated
  writes is two tests: the Expert's amendment and the merge in `test/interview-review.test.ts`,
  the write gate and the submit of in `test/interview-drafts.test.ts`.
- **The start of a test's install in a hook:** where every test needs one of its own, `beforeEach` starts it and brings in
  what all of them begin with (`test/knowledge-updates.test.ts`, `test/demo-questions.test.ts`). A hook has 10 seconds of its own, and the
  test keeps its 5 for what it checks. Vitest's report adds both: `--testTimeout=500` shows which tests need longer themselves.
- **Git beside the server of `knowledgeWorld`** (`test/knowledge-world.ts`): the server asks git for its refs once and then follows
  its own moves (`refsFollowed`); before, each request started two processes. Whoever moves a ref beside it opens the
  repository with `besideTheServer(w.server)`, uses `writeCommits`, or calls `refsMovedOutside(repoPath)` after a `git` of its own.
  Otherwise the server goes on with the old ref.

## Load, timeouts and concurrency

- **Load:** git processes are expensive on Windows, and `pnpm test` runs every package's
  tests at once. Seed once per file what the tests only read; give a test that uploads through
  git a timeout that fits (`UPLOAD_TIMEOUT` 15 s, for example for `test/uploads.test.ts`, the
  example upload, the proposal files and the other tests that commit through git;
  `EXAMPLE_UPLOAD_TIMEOUT` 30 s for what writes the example many times over: the 500-operation
  import, the demo load and seed, and an interview over the example
  (`test/interview-unknown-performer.test.ts`); both from `test/model-fixtures.ts`), never a
  higher global default. Measured (a commit takes 5 to 7 git processes for
  any number of files): the slowest upload test takes 1.7 s on CI and up to 5.0 s on a fully
  loaded Windows machine, too close to Vitest's default of 5 s to drop `UPLOAD_TIMEOUT`; the
  example upload (2.5 s on CI, 7.6 s loaded) moved from 30 s to 15 s: six times its CI maximum
  and about twice its loaded one. `vitest.config.ts` runs at most 8 test processes and passes
  `--liftoff-only` (no TurboFan for PGlite's WebAssembly: about a tenth less CPU, no slower).
  Several servers in one test that need no data of their own share one `database`: each further
  test database boots PGlite (the login methods in `test/oidc.test.ts`). Several settings of the server are one case each
  (`test.each`), not a loop of servers in one test.
- **The same workspace is compiled once per file** (`test/answering-repeats.ts`, used by `useTestServer`): every test has a
  server and a database of its own, so each compiled the seeded workspace again, more than a second for the demo
  company. Every caller gets a copy, as from the worker. A test that counts compiles or wants a real one passes its
  own `compile` or `compilePool`.
- **Hook timeout:** every hook has vitest's default 10 s, under `pnpm test`,
  in CI's `server` job and for a file run directly: the `test` script is `vitest run`, and
  `vitest.config.ts` sets no `hookTimeout`. `test/database.setup.ts` migrates once per run
  (booting PGlite and migrating in each file's hook took more than 10 s on GitHub's runners), and
  nothing holds the slowest hooks near 10 s under load: git's
  flushes to disk ("Git flushes" below) and arrangements of several steps in one hook
  (`test/interview-review.test.ts` arranges its submitted interview in four hooks,
  `test/interview-drafts.test.ts` its two owners in one each). Measured on 2026-11-14 on the
  development machine (32 logical CPUs, Windows 11) with every hook timed in its test process and
  three runs side by side (24 test processes):

  | Run | `beforeAll` | `beforeEach` | `afterEach` / `afterAll` | Tests |
  |---|---|---|---|---|
  | Before: 16 hook-heavy files | 321 hooks, at most 8.6 s, 9 over 5 s | 288, at most 2.7 s | at most 0.2 s | one 5 s case timed out in each run |
  | Before, again: 16 files (the seed, interview, upload, proposal, scenario, mirror and warm-up files) | 336, at most 7.8 s, 8 over 5 s, 16 over 2 s | 114, at most 2.9 s | at most 1.4 s | 7 of 1,098 timed out, 56 over 5 s, at most 11.2 s |
  | After: the same 16 files | 351, at most 2.2 s, 2 over 2 s | 114, at most 1.6 s | at most 0.1 s | none of 1,101 failed, at most 3.5 s |
  | After: those and the nine real-PostgreSQL files (a PostgreSQL 17 in Docker, the CPU at 74–100 %) | 384, at most 3.1 s (the migration of `test/interview-submission-postgres.test.ts`), 27 over 2 s, none over 5 s | 195, at most 1.1 s | at most 0.4 s | none of 1,206 failed, at most 3.3 s |

  One run of 69 hook- and git-heavy files alone (8 processes): 338 `beforeAll` hooks, at most
  2.0 s (`compiles`: the pool's worker loads the compiler); none of 841 tests failed. A hook after
  a test with fake timers reads the fake clock (`test/interview-agent.test.ts`: "12 s"), so it is
  not counted. No hook timeout flag is set, since the slowest hook takes less than a third of its 10 s under that load. A hook is
  built for 10 s (one slow step per hook, `compileInProcess` where the pool's start does not
  fit), a hook that needs more does less work, and no timeout is raised.
- **Git flushes:** the test repositories run git without its flushes to disk. Git flushes
  every pack it writes (`fast-import`: the pack and its index), and Git for Windows also every
  loose object (`hash-object -w`, `mktree`, `commit-tree`, `merge-tree --write-tree`, an unpacked
  push: one flush per process, whatever `core.fsync` says, until `core.fsyncObjectFiles=false`;
  checked with `GIT_TRACE2_EVENT` on Git for Windows 2.46.2 and on the CI runner's git 2.56.1).
  With three runs of 16 files side by side, the git processes that write stood still at the same
  moments in all three runs (`fast-import`, `mktree` and `hash-object -w` took 0.6–0.9 s on
  average and up to 7.7 s, a read beside them 40–60 ms), and no longer once nothing was flushed:
  the flushes of all processes wait for the same disk. The disk's busy time, which "Local test
  concurrency" sampled, did not show it. `test/git-seed.ts` turns the flushes off in two ways:
  - `unflushed(runner)` adds git's own test switch, `GIT_TEST_FSYNC=false`, to the environment
    of every process a `GitRunner` starts: `writeCommits`, the copies and `shared` of
    `useSeededRepository`, the seed of `useSharedRepository`, and the repository a test server
    opens or creates itself (`AppDependencies.gitRunner`, which `useTestServer` sets and main.ts
    never does: it passes `workspace`). A file that creates a repository of its own and writes
    to it passes `{ runner: unflushed() }` to `GitWorkspace.init`, as the empty installs of
    `test/git-push-fixtures.ts` and `test/git-push.test.ts`, `local()` of
    `test/git-hook.test.ts` and `test/interview-proposal-postgres.test.ts` do.
  - `withoutFsync(gitDir)` writes `core.fsync=none` into the repository's `config`, for the
    service processes of a push, which no runner starts: `createBareRepository` calls it, so
    every seeded repository and its copies have it, and so do the remotes of
    `test/mirror.test.ts`. A repository that a test server or a file creates itself has the
    variable but not this config: a file that pushes into one calls `withoutFsync` after the
    `GitWorkspace.init` (the three push files above). On Windows it also writes
    `core.fsyncObjectFiles=false`; git elsewhere answers that key with a deprecation warning on
    stderr. `mktree` reads no config, so only the variable reaches it.

  After, in the same three runs: a git process takes 51 ms on average (161 ms before) and 1.6 s
  at most, and the slowest test 3.5 s (11.2 s). The server's own repositories keep git's
  defaults. `test/git-seed.test.ts` checks the variable, the config and, with real git, that no
  pack is flushed; `test/test-server.test.ts` that a server's own repository takes
  `deps.gitRunner`.
- **Local test concurrency:** at most one full server suite runs on
  the machine at a time (`pnpm test` or a turbo run that includes `@c4visual/server`). While
  another session runs one, a session runs only the server test files it changed
  (`pnpm --filter @c4visual/server exec vitest run test/<file>.test.ts`) and leaves the rest to
  CI's `server` job; a timeout seen beside other suites is rerun alone before it counts, and it
  never raises a timeout. CI's own `server` jobs do not count toward the slot (no session
  schedules them), but a timeout seen while they run is rerun alone too. Measured on the development machine (32 logical CPUs, 128 GB,
  Windows 11), mostly while twelve other sessions ran their own tests beside
  the measurement. Each suite ran from its own worktree. A reporter summed each file's import
  (vitest's collect: the server's modules loaded in the file's own process), its
  `beforeAll`/`afterAll` (the warm-up app, the compile pool, seeds, the database) and its tests
  (with `beforeEach`/`afterEach`). A preload counted every git process from spawn to exit, and a
  sampler read CPU, disk and memory every 2 s. Times are per suite, summed over its files:

  | Suites side by side | Beside them | CPU | Wall | Tests over their timeout | Import | `beforeAll`/`afterAll` | Tests | A git process (median / mean) |
  |---|---|---|---|---|---|---|---|---|
  | 1 | nearly nothing (15 node processes) | 88 % | 190 s | 0 | 443 s | 147 s | 840 s | 38 / 52 ms |
  | 1 | other sessions (56 node processes) | 95 % | 341 s | 2 | 894 s | 284 s | 1,297 s | |
  | 2 | fewer other sessions (five rounds, 27–36) | 91–97 % | 217–320 s | 0–8 | 522–762 s | 176–241 s | 930–1,447 s | 41–71 / 57–103 ms |
  | 2 | other sessions (72) | 99 % | 498–501 s | 8, 19 | 1,362–1,410 s | 393 s | 1,889–1,963 s | |
  | 3 | other sessions (70) | 99 % | 610–614 s | 13, 15, 28 | 1,696–1,732 s | 500–513 s | 2,415–2,459 s | 153–161 / 194–205 ms |

  One suite alone already keeps the CPU at 88 % (eight test processes, their compile workers and
  about 10,000 git processes); every suite or session beside it shares the same cores. Fixture
  startup (import and the file hooks) is two fifths to a half of a file's time, and it slows down
  as much as the product work: from one suite on a quiet machine to three beside other sessions, imports
  took 3.9 times as long, hooks 3.4 times and tests 2.9 times, and a git process about four
  times as long. The disk was busy 3–12 % of the time (queue at most 4 in nine samples of ten), and
  at least 35 GB of memory stayed free: the slowdown is CPU, from the processes and the module
  loading, not IO (as sampled then found git's flushes, which the disk's busy time does
  not show: "Git flushes" above). Most timeouts were 5 s cases of the scenario, snapshot and mirror files
  and 15 s cases of `append-operations`, `mcp-propose-stale-base`, `mcp-proposals`,
  `moved-paths-gate` and the insertion matrix of `proposal-refresh`, split (see
  Refresh: its slowest test then took 2.5–5.9 s of 15 s with two suites side by side, the
  unsplit matrix 4.9–8.2 s in the same rounds, and 15 s with three). proposal-merge,
  proposal-refresh, propose-operations, uploads and proposals passed in all five rounds of two
  suites side by side (the criterion 4, with a second server suite as the load beside instead
  of a whole `pnpm test`).

## Git processes

- **Git processes:** on a loaded Windows machine every git process costs 150 ms to a
  second, and a test's time is mostly the git processes it starts (a review 13 to 17, a
  `ProposalService.create` about 20, a seed through `GitWorkspace.commit` 5 or 6, `git init` and
  opening the repository 3 more). `test/git-seed.ts` cuts what a test does not test:
  `useSeededRepository(seed)` seeds a bare repository once per file (`git init --template=` and
  one `git fast-import` in `beforeAll`; `seed` may be an async function, for the example's files)
  and `copy()` gives each test its own copy (files copied, no git process; the open check
  answered by `knownBare`); pass `repoPath` as `config.repoPath` and `workspace` as
  `deps.workspace`. Tests that only read take `shared` instead, the seeded repository itself,
  opened. `writeCommits(gitDir, entries)` writes commits (a parent, a second parent, files and
  deletes, `entries` for what no `files` text holds (`SeedTreeEntry`: raw bytes in mode 100644
  or a symlink in 120000), over the parent's tree, or on no ref; `time` fixes the commit
  time, so two repositories seeded alike share the commit id), sets refs and writes annotated tags
  (`{ tag, at }`, as a snapshot) in one `git fast-import` (no compare-and-swap; packed, so
  `git prune` keeps them unless `loose`); `createBareRepository(gitDir)` is its `git init` (with the config of "Git flushes");
  `seedProposal(server, …)` writes an open proposal as the create leaves it (branch with one
  commit and the origin trailer, row with the departments of its paths and its `description`,
  `created` event, no compile), for the tests of what comes after a create; with `head` it writes
  only the row and the event for a branch the file's seed already holds (`proposalCommit` is that
  branch's seed entry, a state that tests share is seeded once per file, e.g. the half-done
  merges of `test/proposal-merge.test.ts` and the conflicted proposal of
  `test/proposal-refresh.test.ts`, with one test reaching it for real and checking the seeded rows
  against it; the proposals that `test/mcp-proposals.test.ts`, `test/mcp-propose-stale-base.test.ts`
  and `test/upload-proposals.test.ts` add commits to or refuse, where a case does at most one
  write); with `operations` (`StoredOperations`) it stores them with the head as
  `proposeOperations` does and the row's scope is `proposalScope` (`test/maintained-by-scope.test.ts` seeds its `setMaintainedBy` proposal this way; its first test
  checks the seed against the plan in the compile pool). `seedProposals(server, […])` writes
  several with one `git fast-import`, and `closed: { status }` seeds one as a withdraw or decline
  leaves it (the head on its archive ref, no branch, the row closed by its creator, its close
  intent and close event), for the tests of what comes after a close; `refsOf(gitDir)`
  lists every ref with one `for-each-ref`, where each `resolve` runs two. `pushing(…, { seeded })`
  (`test/git-push-fixtures.ts`, `useSeededBase(options)`) runs the push tests on such a copy
  (`test/git-push.test.ts`, `test/git-push-rules.test.ts` and `test/git-push-proposals.test.ts`; a new install's first push still starts from an empty repository). With a copy
  per test, a server per case is cheap: split a test of several cases rather than let it near its
  timeout. A test that only reads rows can answer git without a process (`noRefs` in
  `test/proposal-activity.test.ts`: no branch exists), and reads a timeline from
  `proposal_events` rather than through
  `ProposalService.get`, which runs git (`test/proposals.test.ts`; its reconcile cases check the
  repaired rows, events and refs, and leave the review of closed proposals at their archive refs,
  and of one whose head is missing, to `test/proposal-review.test.ts`). No proposal test waits on
  anything but its git processes (a close holds no database transaction while git runs; a
  test that failed at 15.0-15.4 s hit its timeout, it did not hang): a slow one starts fewer of
  them, or is split in two.
  A file whose servers compile the same workspaces in every test compiles each once, before the
  first test (a cache by file set as `deps.compile`; `test/proposal-comments.test.ts`, which
  also passes `repeatsAnswered(runner)` to `copy({ runner })`, reads a review state from the row
  instead of a detail request that reads git, and runs one commit per test;
  `test/git-seed.test.ts` pins `repeatsAnswered`).
- `useSeededRepository(seed, { answerRepeats: true })` copies answer a repeated git call from
  memory where git's answer cannot change (`repeatsAnswered`): `cat-file`, `ls-tree`,
  `diff-tree`, `merge-base` and `merge-tree` of full object ids; never refs, failures or a
  missing object. The service repeats these within a request and across a test's requests (a
  refresh runs `merge-base` and `merge-tree` of the same heads twice): about a third of a
  proposal test's processes. Ref names are checked without a process. the
  product answers the repeats of its own `cat-file`, `ls-tree`, `diff-tree` and `merge-base` by
  full id itself (`GitWorkspace`'s bounded memory, `objectCacheBytes`, 16 MiB by default), so
  `repeatsAnswered` keeps those only across repositories (the `across` map of the copies below);
  without one (`repeatsAnswered(runner)`), only `log`, `rev-list`, `merge-tree` and `version`.
  A clean proposal review, an append and a refresh on one server without test memory started 17,
  21 and 25 git processes, and 16, 12 and 13 after it.
  A test's own `runner` then sees only the calls the copy does not answer. The object reads are
  answered across the copies of one seeded repository and its `shared` one: an object id
  names the same content everywhere, and a copy only adds objects, so every test no longer reads
  its template's tree again; `merge-tree --write-tree` stays an answer of its own repository (it
  writes objects the other copies lack). With `followRefs` as well, each copy answers the ref
  listings and the checks of plain ref names from one listing that follows its own `update-ref`s
  (`refsFollowed`); `writeCommits` forgets it (`refsMovedOutside`), so a test moves `main`
  "outside" with `writeCommit` only, never with a git process or workspace of its own. The
  proposal files seed with `answerRepeats` (`test/append-operations.test.ts`, `main`, an
  open and a withdrawn operation proposal seeded once per file, their rows with `seedProposals`
  and `head`, 60 git processes for its six tests where its five ran 307; `test/proposal-review.test.ts`,
  `test/proposal-routes.test.ts`, `test/proposal-comments.test.ts`, `test/proposal-merge.test.ts`,
  `test/proposal-refresh.test.ts`, `test/edits.test.ts`, `test/git-push-proposals.test.ts`,
  `test/maintained-by-scope.test.ts`), but for a test that prunes objects: git's answer for
  a commit that is gone is "missing", which a remembered read would hide
  (`seededPrunable` in `test/proposal-review.test.ts`). `log` and `rev-list` of full ids or a
  range `<id>..<id>` are answered too: the history of a commit never changes (a range's
  renamed-key trailers, the commits since a fork), but never with an option that reads refs
  (`--all`, `--branches`, `--decorate`, a format with `%d`, `%D` or `%(describe`, …); so is
  `version`, once for the file (every
  app's startup asks). `refsFollowed` also follows a ref moved to an annotated tag that `mktag`
  wrote on a commit (a snapshot), where it listed again before, and keeps the branch `HEAD` names
  (`deleteBranch` asks) until a command that may move a ref.
- **Process counts per request:** `test/proposal-git-processes.test.ts` pins, by
  command, the git processes of one request on a workspace that read nothing before (no
  `answerRepeats`):
  the conflicts route 6 (was 11), a refresh preview 10 (16), a refresh 13 (20), an append 11
  (15), a reconcile of three open rows 1 (4), `GET /api/v1/refs` 2 (12) and
  `POST /api/v1/snapshots` 5 (6: no `cat-file` for the tagged commit). The polls answered
  from the heads alone run the one `for-each-ref`: the conflicts route with a matching ETag
  (a conflicted proposal's conflicts are 9, and spies show no merge and no read of a
  blob, a tree or a diff), and a review with a matching ETag or from the review cache (a
  review is 12). The service reads a
  proposal's branch and its target with one `for-each-ref` (`GitWorkspace.resolveAll`), the
  refresh core asks `merge-base` in `merge-tree`'s order (one answer), the reconcile lists the
  branches and the archive refs once (`listRefs`) and the ref list takes the heads' dates and
  authors from its listing (`listRefHeads`). A change that adds a process to one of them updates
  the count there, with the reason.
- **Ref reads followed:** the real-git files that timed out under parallel load seed with
  `answerRepeats` and `followRefs` (`test/snapshots.test.ts`, `test/renamed-keys-gate.test.ts`,
  `test/interview-unknown-performer.test.ts`, `test/proposal-refresh.test.ts` and its
  `test/proposal-insertion-fixtures.ts`, `test/scenarios.test.ts`,
  `test/scenario-proposals.test.ts`, `test/scenario-refresh.test.ts`,
  `test/scenario-archive-race.test.ts`, `test/compare.test.ts`, `test/demo.test.ts`,
  `test/demo-seed.test.ts`, `test/mirror.test.ts`, `test/import-limit.test.ts`, and the six files of
  `test/document-approvals-fixtures.ts`, whose slowest test went from 12 to 4 s; a test that pushes needs a seed without
  them, since a push moves the branch in a process of its own). Git processes
  per case, before → after: the demo load 92 → 31, the demo seed 69 → 22, a scenario proposal
  73 → 28, an archive of a slug archived before 37 → 14, compare's mapLocal case 75 → 32.
  Tests of several cases are split, one gated write or push each where it fits:
  - `test/snapshots.test.ts`: main's snapshot and a scenario's with a note are two tests
    (25 → 6 and 4). A `beforeAll` of the file lists the refs and takes one snapshot on a copy kept
    for the file, so the first run of those routes lands in a hook, not in the first test; its
    database comes from a `useTestDatabases()` of its own, emptied after the hook, so the first
    test still gets the pool's booted PGlite (a second boot would land in it instead).
  - The insertion matrix of `test/proposal-refresh.test.ts`: each merge order is two tests (see
    Refresh; 51–84 per case → 18–39 per test). Its servers also compile from a cache of the file
    by file set, as `test/proposal-comments.test.ts` does: both merge orders of a case compile the
    same workspaces, and the walkthrough compiles the whole example.
  - `test/renamed-keys-gate.test.ts` seeds its base once (it committed it through `commitFiles`
    in every test), warms up, seeds the proposal it appends to and runs at most two gated writes
    per test (22–50 → 1–7).
  - `test/mirror.test.ts` pushes once per test: the startup push alone, then a scenario and a
    snapshot, each pushed by the audit trigger after a startup push answered without git
    (`deps.mirror.push`). A push is several git processes on both sides, and three in one test
    hit its 5 s. That the startup push sent nothing is read from the relay's request list
    (`relay.authorizations`), not from a `for-each-ref` of the remote: one git process less in
    each of the two cases that timed out beside other CI jobs.
  - `test/scenarios.test.ts`: an archive name taken by another commit and one taken by the head
    itself are two tests.
  - `test/compare.test.ts` also compiles and plans through a cache of the file (both are pure).
    The mapLocal case planned the same operation on the same base three times: the preview, the
    commit's re-plan and the proposal's create.

  `test/import-limit.test.ts` planned 250 new systems and 250 new interfaces, whose two files grew with each operation: 16 to
  30 s in CI (#866). Its 500 operations now mostly change small files: 3.9 s in CI.
- **What a request costs in git:** resolving a ref name runs one process
  (`for-each-ref`; the name is checked in-process), a full commit id one (`cat-file`) the
  first time and none once this `GitWorkspace` has read it (its bounded memory by object id) or the server has compiled it (`ModelService.resolve` asks the compile cache first);
  reading a file or listing files reads the tree (`ls-tree`, `cat-file`) on top, again only the
  first time for a tree or blob id; a `ProposalService.append` runs about 12 (the counts under `repeatsAnswered` above) and a decline about 10 (measured
  took the ref name checks out and, not remeasured since), a withdrawal 6 and a
  create 16 (10 and 20; neither remeasured). So a test reads a ref by name once and its commit id after that where the ref is
  not what it tests (the diagnostics filters, the MCP callers), checks refs with one `refsOf`,
  and runs one gated write of the service: the refusal and the write, the compare-and-swap and
  the append, the create and the append are tests of their own (`test/proposal-routes.test.ts`;
  an append's proposal is seeded with `seedProposal`).

## SPA, paths and git over HTTP

- `test/spa.test.ts` serves a temporary build (cache headers, deep links, JSON 404s, raw-socket
  traversal attempts, missing build); `testConfig` points `webDir` at a missing folder.
  `test/security-headers.test.ts` pins the headers on the shell, assets (304 included), build
  files, API answers (401, 404, 400) and `/mcp`, with and without a build. MCP: `test/mcp.test.ts`
  seeds the example once per file (`writeCommits`), listens on port 0 and runs the SDK's
  `StreamableHTTPClientTransport` against it (`get_process_journey` `o2c` compared with the same
  call on an in-memory host over a direct compile, made once per file; a session on `main`, then a
  viewer and API tokens on its commit id; languages), plus `list_files`/`get_file` on a seeded
  commit (a README is neither listed nor readable), 401/403/405/Origin and tool failures;
  `test/mcp-context.test.ts` covers `authorizeMcp` and `mcpLocale`, plus `proposeRefusal`,
  `proposalReviewUrl` and the append's `expectedHead` (`base` first);
  `test/mcp-propose.test.ts` runs `propose_change` over Streamable HTTP on a seeded tiny
  workspace: a keyuser's `[read, propose]` token creates proposal 1 (row with origin `mcp`, the
  branch, the review URL, audit actor with the token id and transport `mcp`; `main` unchanged),
  the refusals that create nothing (another department, the catalog, a `[read]` token, a viewer,
  an added error and a breaking delete: `compile_errors`), an Expert's catalog change as a
  proposal, and `compileOverlay` with deletes; `test/mcp-propose-stale-base.test.ts` reads
  a file with `get_file` at A, lets a collaborator commit B to it and expects `ref_changed` naming
  the file for the client's `content` with `base` = A (`base_required` without `base`) and no
  proposal row, a proposal on B when only another file changed, and `ref_changed` for an append
  whose proposal moved on.
- Path rules: `test/path-rules.test.ts` runs one shared list of paths through model's
  `isSafeWorkspacePath`, workspace's copy (`isNormalizedWorkspacePath`, `normalizeWorkspacePath`)
  and the server's `normalizeWorkspacePath` (`auth/permissions.ts`),
  and expects the same answers; it pins the two rules only model has (`:` that is no drive letter,
  `MAX_PATH_LENGTH`). The server is the one package that depends on both.
- Git over smart HTTP: `test/git-http.test.ts` clones and fetches with the git CLI against a
  listening server, v0 and v2 (`GIT_TRACE_PACKET` shows the protocol; the URL's credentials
  answer the Basic challenge; the client runs without system or global config, and without
  `git maintenance` after a fetch): a single-branch clone of `main` (with the snapshot tag git
  follows), and, in a test of its own (each starts about ten git processes), a fetch of
  every advertised ref into a clone of `main` that `useSeededRepository` wrote with the same commit
  (the scenario's commit is new, archived and unmanaged refs never arrive), both on one shared
  read-only repository seeded with one `git fast-import`; the empty repository of a new
  install; and, through `inject()`, the 401s (no, wrong, user-only, bearer credentials; a valid
  session cookie alone), viewer and keyuser 403, a token without `read`, the v0 and v2
  advertisements, a gzip `ls-refs` body, 415s, receive-pack's scope and advertisement, the JSON
  404s and `C4V_GIT_HTTP=false`. The upload-pack body cap: the 413 through `inject()` (git
  killed; a gzip body counted inflated), a body that does not inflate, a client over a socket
  that stops sending and reads the 413, and one that keeps sending, which loses its kept-alive
  connection after a 50 ms `gitFetch.lingerMs` (without keep-alive the 413 says
  `connection: close` and the client ends it itself). No log line holds the token or its
  `Authorization` header.
- A repository directory of another owner (#378): `test/git-foreign-owner.test.ts` runs one
  `ls-remote` and one push to `main` with the git CLI against a listening server whose pack
  services assume a foreign owner. It mocks `node:child_process` and adds git's test variable
  `GIT_TEST_ASSUME_DIFFERENT_OWNER=1` to exactly the processes started with `--stateless-rpc`
  (what they start inherits it; the client runs through `execFile` and is left alone), since no
  test can change a directory's owner without root. A control (`receive-pack --advertise-refs` on the folder
  with the variable) expects git's "detected dubious ownership"; the fixture's explanation is in
  packages/workspace/notes/tests.md.
- Git pushes: `test/git-push.test.ts` and `test/git-push-rules.test.ts` push with the git CLI
  against a listening server (`test/git-push-fixtures.ts`: a seeded `main` with an inherited
  error, a token, a clone made from the repository's folder; `PUSH_TIMEOUT` 30 s per test): an
  accepted fast-forward (audit, cache, the hook's environment through
  `test/fixtures/env-hook.mjs`), a new scenario, each rule refused with nothing landing (the
  ref, the objects, no audit; German and English), keyuser and read tokens 403, the Expert
  `[read, propose]` token, the pack size limit and fsck, an upload racing the push (exactly one
  write) and 503 without the hooks; the accepted pushes check the summary lines and links
  (English, German) and that reading the pushed tip is a cache hit. `test/git-push-messages.test.ts`
  pins the lines without git: refusals in German and English, the 20-error limit over several
  refs with its truncation lines and the validate hint, the summary lines, `refLink` and
  `pushSummary` on real compiles. `test/git-hook.test.ts` pushes over git's local transport
  through the real wrappers and script against `openHookChannel`: accepted, refused, no
  variables, no socket, a closed channel, a wrong secret, no answer in time; the channel's
  one-call rules; the push options of both hooks; the hook files (LF, executable, built-ins only)
  and `parseRefUpdates`. `test/git-push-proposals.test.ts` pushes proposal branches: a
  new `proposal/<slug>` registered (row, event, title from its one commit, labels, audit, review
  link), `-o title=` and `-o description=` on a branch of several commits, ignored by a later push
  (`pushTexts`), an Expert's fast-forward and force push on a KeyUser's app proposal (`committed`,
  `review_restarted`, the Rückfrage), a branch that merged `main` (scope and base from the merge
  base, not stale), no gate (a `[read, propose]` token's error lands, the merge refuses it), a
  forged `C4visual-Renamed-Key` trailer that renames nothing (`renamedKeysProblem` refuses it;
  review `canMerge` false and the merge refuse the error), a push
  whose record failed (registered by the next push), `-o target=scenario/<slug>` and an unknown
  target (German), a fixed target, a delete and a closed proposal, `no-changes` and an unrelated
  history, `pushTarget`, and `lockPush` holding a withdraw and a second push.
  `test/git-push-unconfirmed.test.ts` kills `post-receive` after git moved the refs
  (`test/fixtures/killed-post-receive-hook.mjs`): over HTTP, `main`'s and a new proposal's updates
  are audited and the proposal registered once receive-pack exited; over git's local transport
  into a session the test closes itself, close records an update once (not again after a
  `post-receive` that answered, nor on a second close) and nothing for a ref no longer at the
  pushed commit.

## Write path and token scopes

- Write path (ADR-0021): `test/permissions.test.ts` is the table of `authorizeChange` (role ×
  action × target × paths × transport × scopes; the grant-only Vertrieb invitee, the Expert
  `[read, propose]` token); `test/write-gate.test.ts` runs the gate on real compiles (inherited,
  added, renamed, moved); `test/renamed-keys-gate.test.ts` a fake rename between two declared keys
  (`data:old -> data:victim`) refused with `invalid-renamed-key` on `commitChanges`,
  `createProposal` and `commitToProposal`, nothing written, and a genuine rename next to a new
  error that still answers `compile_errors` with only the new finding;
  `test/moved-paths-gate.test.ts` a file moved and edited in one save with an inherited error,
  refused without `movedPaths` and committed with them (`commitChanges`, `createProposal`,
  `commitToProposal`), and entries without a matching delete and upsert (not deleted, not
  upserted, onto an existing file) refused with `invalid-moved-path`, nothing written, and a
  proposal created with the move whose commit carries the `C4visual-Moved-Path` trailer, whose
  review shows no introduced error (`canMerge`) and which merges;
  `test/trailers.test.ts` the trailers (parsed by `git interpret-trailers`; `renamedKeysOf` and
  `composeRenames` are tested in `packages/model/test/renamed-keys.test.ts`),
  `appCommitsOf` (no push's commit), the `C4visual-Moved-Path` trailers (sorted, after
  the renamed keys, none for a path with ` -> `), `recordedMovesOf` (composed, the endpoint check,
  moved back, created meanwhile, two onto one target), `proposalMoves` (the app's commits of the
  range only) and the audit events of `commitFiles`;
  `test/access.test.ts` the
  `grantAware` routes and the startup checks; `test/commits.test.ts` `commitChanges` on real git
  (first save, modify, delete, a move as delete plus upsert, renamedKeys with trailers and the
  `invalid-renamed-key` refusals of keys the change does not rename, ref_changed
  and races, the refusals, viewer and keyuser 403, the token scope); `test/edits.test.ts` the edit
  routes on real git (viewer 403; a Vertrieb KeyUser previews its department, gets 403 with the
  path on Einkauf's and may not commit; `invalid_edit`; an Expert commit with origin, cache and
  audit; a head moved in other files (commits) and in the planned file (409 with the new preview,
  which then commits); a CAS race through a git runner that moves `main` right before the
  commit's `update-ref` (the retry commits the same plan; every compile stays in the pool);
  an introduced error; a `mapLocal` and a `promoteLocal` (its catalog file refused to
  an Einkauf KeyUser) with origin `review` and the Renamed-Key trailer; an append on a proposal
  ref and a stray proposal branch; ADR-0026: a Vertrieb KeyUser's `setMaintainedBy` of
  `org:vertrieb` on `data:kunde.kontakt` previews and proposes, over REST and from the interview,
  `org:einkauf` and a second edit of the same or another catalog file are 403). Extend the table
  with every new rule. `test/permissions.test.ts` also covers the `maintainedBy` exception (own
  department alone or with its files, other departments, other catalog files, `git`, `commit`,
  token scopes, an interview grant apart from the role), `test/maintained-by.test.ts` the plan and
  combine helpers, and `test/maintained-by-scope.test.ts` the proposal's life (files of the
  department in scope, a commit from files to the catalog file refused, an Expert's Einkauf
  `setMaintainedBy` stored and putting the author out of scope, a clean refresh replayed on the
  new base, an Expert's wider catalog change ending the author's refresh).
  `test/propose-operations.test.ts`: `createProposal` from operations (a Vertrieb local tool: one
  commit on `main`, only `departments/vertrieb/**`, origin `form`, the note as description, the
  operations stored; two departments and a foreign department 403, an Expert may span them; an
  introduced C4V-PR-001 422, `invalid_edit`, a foreign base and a missing target; a moved `main`
  re-planned on its head; operations plus a new `departments/vertrieb/processes/x.bpmn` as one
  proposal, a foreign or planned extra path refused) and `proposeOperations` for a Vertrieb
  interview invitee (grant on `interview` only). `test/append-operations.test.ts`:
  `commitToProposal` from operations (the author's commit after a Rückfrage, one commit on
  the proposal head with origin `form`, the operations stored, the Rückfrage ended; a stale head,
  a colleague's append, a second department, a planner's refusal and a withdrawn proposal
  refused; a KeyUser's `setMaintainedBy` on the catalog through operations, ADR-0026), on a
  proposal seeded once per file that its first test checks against the plan.
- Token scopes (ADR-0024): `test/token-scopes.test.ts` runs the access hook alone (a bare
  Fastify app, every contract and server route with its real descriptor, a `preHandler` that
  answers before any handler): a session passes every route (`git` routes answer it 401: they read
  no cookie), a token of each scope (Basic on `git` routes, Bearer elsewhere) exactly the
  routes of that scope (`forbidden` with `details.scope`, `session_required` on `none`), an
  Expert `[read, propose]` token is refused on every `commit` route (`declineProposal`,
  `commitEdits`, `commitUpload`, `commitChanges`, `mergeProposal`).
  `test/api-tokens.test.ts`: create per role × scope set, the scope list rules, session-only
  token routes, the role drop, and a token from before migration 0003 on a database booted from
  the data directory before it (`databaseBefore`, booted in `beforeAll`), then migrated and
  resolved with `resolveApiToken` (no server on it); `test/mcp.test.ts` runs the
  read tools with a viewer's `[read]` token.

## Proposals

- Proposal routes: `test/proposal-routes.test.ts` over `inject`: 401 and 403 per role, keyuser
  scope and the session author on create, CAS and withdraw (archive, CAS delete, close fields,
  event, audit), decline (keyuser 403, Expert `[read, propose]` token 403 `scope: commit`, a
  `[read, commit]` token declines), `proposal_changed` and `proposal_not_open`, filters and cursor
  paging on seeded rows (a counting `GitRunner`: one listing per page, whatever its size), the
  refs' labels, and a grant-only principal (a `rest`-bound grant from `deps.grants`) reading its
  own proposal but not another. Tests that do not create seed rows, branches and `created` events
  directly (no compile) after `app.ready()`, since the startup reconcile repairs open rows.
- Comments: `test/proposal-comments.test.ts` over `inject` on seeded proposals: every role reads and
  writes, token scopes, the text rules, no comment text in the logs, `commentCount` and the
  `commented` events, own vs foreign edits and deletes, admin deletes, closed proposals (admins'
  deletes only), anchors (one compile per side), the Rückfrage transitions (set, kept, reset by the
  author's comment and commit, deletes) and a grant-only invitee.
- Activity: `test/proposal-activity.test.ts` over `inject` on seeded rows and events (no git
  process: a `GitRunner` answers that no branch exists; no compile): the read marker only moves
  forward and goes with its proposal, `unread` per reader (new proposals, own vs others' comments,
  edits, close intents, commits, `reconciled`, a token read), `awaitingReview` per role (own, closed
  and Rückfrage proposals left out), `mineWithNews` (any status, cleared by a detail read), 401, a
  `[read]` token and a grant-only invitee, and `openProposalsWithMergedIntent` (the newest close
  intent decides; closed rows left out).
- Merge: `test/proposal-merge.test.ts` over `inject` on proposals seeded as the create leaves them
  (`seedProposal`), one case per test: clean (parents, the Expert as author, trailers, archive, row,
  `merged` event, both audits, `proposal_not_open` after), stale but clean (`ref_changed` and
  `proposal_changed` with nothing landing, then the merge of the reviewed heads), a content
  conflict, a `.bpmn` changed on both sides that merge-tree merges, an introduced error, a rename
  whose element carries an inherited error (refused without its `C4visual-Renamed-Key` trailer,
  merged with it, the merged review maps it too), a forged rename (`data:old ->
  data:victim`, both still declared: 422 `compile_errors`), two Experts
  at once (on one proposal: one merge, one `proposal_not_open`; on one target head: one
  `ref_changed`), keyuser 403 and an Expert `[read, propose]` token 403 (`[read, commit]` merges), a
  crash after the target moved (a `GitRunner` refusing archive refs; the reconcile finishes it from
  the intent's commit, no trailer lookup), seeded crash rows (an intent without its commit: the
  trailer; a decline intent that never reached git: removed), a branch deletion that fails after the
  target moved (`failingRunner`; the next decline, or a second merge, finishes the merge and answers
  `proposal_not_open`; while it still fails, a decline and a withdraw are refused and the row stays
  open; a deletion that fails once: the merge's retry finishes it and answers 200 merged; the detail
  route's read finishes it, and while it still fails the detail answers it open and the review
  route's read finishes it later; the list, which then runs only its branch listing, the
  activity, the conflicts and the refresh preview finish it too; so does the refs route:
  while the close still fails the branch keeps its label and the row stays open, once it
  finishes the branch is neither listed nor labelled, the other proposal keeps its label and a
  later `refLabels` runs no git, the case moving the app clock past the backoff first; while it
  keeps failing the listings back off, two listings run git for it once, the activity runs
  none, one warn and info after it; a read still tries at once; the list finishes it once
  `STUCK_CLOSE_LIST_BACKOFF_MS` has passed on the app clock, one millisecond short still skips;
  without its branch and archive ref, two listings run git for it once, one warn, info
  after the backoff;
  a form-edit preview on its ref finishes it and answers 404
  `ref_not_found`), seeded half-done merges
  finished by the next write (a withdraw: the trailer; a comment: no branch, the archive ref; a decline: a merged intent that
  never reached git goes and the decline closes), and the cache (the review's merge compile reused,
  the merge commit's model served without a compile).
- `test/refresh-texts.test.ts`: `conflictTexts`, `conflictBlobs`, `markedPaths`, `takenBlobs` and
  `resolvedFiles` without git on made-up stages: a README, a file moved aside, a rename, a
  `.bpmn`, a symlink and a binary blob; a taken text that is not UTF-8 or missing is refused.
- Refresh: `test/proposal-refresh.test.ts` over `inject` on proposals seeded as the create leaves
  them (`seedProposal`; `main` moved with `writeCommit`): clean by the author (parents, author,
  message without a proposal trailer, base, row, `refreshed` event, audit; then `up-to-date`), the
  KeyUser's scope after main changed the catalog (row and a following commit see only
  `departments/vertrieb/**`), the Rückfrage (kept by an Expert's refresh, reset by the author's), an
  error neither head has, renamed keys (seed `plm`: main's new error on the element a
  proposal renames with its trailer is introduced but does not block, main's use of the old key
  in the same move does, in the preview and the refused refresh; the same change without the
  trailer blocks on both); conflicts: refused without resolutions and shown by the conflicts route
  (texts, markers, the target's other change in `targetOnly`; a clean merge's `targetOnly` without a
  README, with a deletion, without a file both changed, `[]` before main moved; a file only
  the proposal changed in `proposalOnly`, one both changed cleanly in `bothChanged`; a README
  both added and a rename conflict at main's new path show every side's text; its ETag of
  both heads, 304 on a match also for another reader, 401 before it, a new tag and body when the
  target or the branch moves, 409 `proposal_not_open` once closed), take the
  proposal side (then `canMerge`), take the target side, an edited text (CRLF → LF; markers
  refused), exactly the conflicts (`not-conflicted`, `unresolved`, `duplicate-path`, an empty list,
  a clean merge), a `.bpmn` with two non-overlapping edits (`whole-file`; take a side); the rights
  (an author resolving 403, another keyuser, a viewer, 401; an Expert `[read, propose]` token:
  `scope: commit` with resolutions, a clean refresh without); closed proposals and the conflicts of
  a clean merge for a viewer; and a `GitRunner` that moves `main` or the branch right before the
  merge commit (`ref_changed`, `proposal_changed`, nothing lands); the preview: the verdict
  of a clean merge with the errors the refresh then refuses (named, nothing written), per resolution
  (taken, an edited text with a new error), the refresh's refusals (`merge_conflict`, conflict
  markers, `ref_changed`), an author resolving 403 and an Expert `[read]` token; edits of the
  merge result: a clean merge with a reference error whose preview names the file
  (`editable`), an edit that passes the gate checked again and is written in the merge commit
  (audited paths), one that still errs refused, and the refusals (an author 403, a `[read,
  propose]` token 403, both heads' CAS, a side taken `not-conflicted`, a README, a missing file
  and `.git/config` `not-in-merge`, a `.bpmn` `whole-file`, markers, twice, `..` 400); the
  scenario's in `scenario-refresh.test.ts`. A
  real common-base insertion matrix in both merge orders (`proposal-insertion-fixtures.ts`):
  distinct existing-kind anchors and separated same-kind gaps merge cleanly; adjacent/shared gaps,
  missing kinds, empty/compact blocks and the original golden walkthrough retain visible conflicts.
  Explicit edited refresh keeps both additions while main stays unchanged until merge; final
  checks include unchanged other files and ignored README bytes (read through raw Git). See
  [declaration insertion](../../../packages/dsl/notes/declaration-insertion.md) for why these
  conflicts stay visible.
  Each case and order is two tests, three for a conflicting case: the first merge and the
  other proposal's review; then, from the seed's merge of the same proposal (`merged`, a merge
  commit whose tree the first test checks against the real merge's), the other's refused merge,
  refused refresh and conflicts (`INSERTION_EXPECTED` names the conflicting cases), and its
  preview, refresh and final merge. The seed's copies answer repeats and follow their refs
  (`answerRepeats`, `followRefs`). As one test a case and order ran 51 to 83 git processes, three
  merges, a review, a preview and a refresh, and hit its 15 s with two server suites side by side;
  now a test runs 12 to 34.
- Review: `test/proposal-review.test.ts` over `inject` on proposals seeded as the create leaves
  them (`seedProposal`; loose objects for the partial restore, which prunes the head): stale but
  clean (only the proposal's change against the moved target, `canMerge`), a content conflict and a
  `.bpmn` changed on both sides (merge-tree alone is clean), an error the merge introduces (main
  drops a system the proposal starts to use), a rename in two commits with trailers whose element
  carries an inherited error (unchanged, `canMerge`; the same change without trailers introduces
  it; a push-registered proposal's trailer maps nothing), a forged rename (`data:old ->
  data:victim`: the victim's MD-001 introduced, `canMerge` false), merged (a merge commit
  written with `commitMerge`,
  archive ref, branch gone; also without a stored merge commit) and withdrawn, every role and a
  viewer's `[read]` token (401, 403 without a role, 404), and the cache: a counting `compile` and
  `mergeCacheStats` and `reviewCacheStats` (one review and one merge compile for two reviews, 304
  on the ETag, a new ETag, review and compile when the target moves), and a counting `GitRunner`
  on a seed that answers no repeat: a repeated review without the ETag runs exactly the git
  processes of a 304 (the heads), a moved target a `merge-tree` again.
  `test/review-cache.test.ts`: the key (number, base, status, both heads, merge commit, compiler,
  the app's commits in any order and their planned flag), a shared review in flight, a failed one
  not kept, the bound.
- Upload proposals: `test/upload-proposals.test.ts` over `inject` on real git and PGlite (`main`
  from a copy of the file's seeded repository): a keyuser stages and proposes (origin `upload`, the
  description, the trailer, the audit, no `compileOverlay` while proposing: a spy), cannot
  commit; viewers 403; the department scope at stage and again at propose (the grant moved in
  between); a moved `main` gives a stale proposal; title rules; a scenario deleted and created
  again from `main` with git alone after staging: `invalid_changes` `base-not-on-target`, and the
  upload is used up; errors, `no-changes` and an empty `main`; onto a proposal ref (seeded
  as the service writes it, without a compile): the append on the staged head, `proposal_changed`
  using the upload up, author or reviewer only, unregistered and missing branches; tokens: a
  keyuser `[read]` and `[read, propose]` token stage alike and only the second proposes, an
  Expert `[read, propose]` token proposes but never commits.
- Proposals: `test/proposals.test.ts` drives `app.proposals` on real git and PGlite (seeded with
  `writeCommits`, so seed messages and the audit stay as given; the proposals the tests after a
  create start from with `seedProposals`): create (trailers, cache, audit, the number skips), every
  refusal, append (CAS, reviewer, scope that ended, scope after a merge of main), a grant-only
  Vertrieb invitee (its create and its append in two tests), get and list (the withdrawn one
  seeded closed), withdraw and decline (a recording `GitRunner` shows the close intent exists
  before git writes), each reconcile case (with and without a branch, and a partial
  restore whose heads are missing from the repository) and the git version check. Two seeds with
  the same tree, parents, author and second get the same id: `writeCommits` gives every commit a
  second of its own, `GitWorkspace.commit` seeds in one test need distinct trees.

## Model, uploads and OIDC

- Model and upload tests use `test/model-fixtures.ts` (`readTree`, `zipBase64`, `rawZipBase64`
  for hostile zips, `filesBody`, `stage`, `commitStaged`, `getJson`, `countingCompile`).
  `test/upload-example.test.ts` uploads `examples/muster-fertigung` into an empty repository
  and checks the model, the README's expected diagnostics and the preview's names (every element
  is new). Don't pin BPMN step names or other model details there that the engine may change;
  compare with a direct `compile()` instead. `test/preview-names.test.ts` covers `previewNames`
  with tiny hand-built models.
- OIDC: `test/mock-oidc-provider.ts` is an in-process IdP (`node:http`, RS256 via
  `node:crypto`, independent of openid-client) with knobs for bad nonce/audience/signature, IdP
  errors and userinfo-only claims, and an end-session endpoint that redirects only to exactly
  registered post-logout URLs (`postLogoutRedirectUris`, default `SIGNED_OUT_URL`; the advertised
  URL can be swapped with `endSessionEndpoint`);
  `oidcLogin(app)` (`test/oidc-login.ts`, with `startOidcLogin`/`finishOidcLogin`) drives the
  whole browser round trip. With `signInForm` the provider shows a sign-in page where the browser
  picks a user registered over `PUT /mock/users`, by the user's button (display name and username) or by typing the username into the field the E2E specs fill in: the IdP of the compose E2E, started by
  `test/mock-oidc-server.ts` (options from `MOCK_OIDC_*`) in the container of
  `apps/web/e2e/compose.oidc.yaml`. Both files use Node built-ins and erasable TypeScript only (no
  vitest, no packages), so the container runs them with plain `node`;
  `test/mock-oidc-server.test.ts` checks that.

## PostgreSQL, PGlite and migrations

- PostgreSQL: in-process **PGlite** (real Postgres compiled to WASM, Apache-2.0). No Docker
  needed, in CI either. `test/database.setup.ts` runs the migrations once per run and saves the
  data directory (`inject("migratedDatabase")`); `useTestDatabases` boots databases from it, the
  first one in `beforeAll`. Every database a test asks for has the schema and no rows (two in one
  test are two instances): after the test its `public` tables are truncated and the next test of
  the file gets it, since a boot costs more CPU than most tests; one the test closed is replaced
  (`test/test-databases.test.ts`). Don't keep state outside the tables (settings, other schemas)
  in a test database. The data directory is kept small, since a boot's CPU grows with it (`TEST_DATABASE`: 1 MB WAL segments, `shared_buffers` 16 MB, no `template0`/`template1`: 15 MB
  instead of 41 MB, about half the CPU per boot). So a test database has only the database
  `postgres` and cannot `create database`; a test that needs one uses a real PostgreSQL
  (`C4V_TEST_DATABASE_URL`, below).
- A test of a migration starts on the schema before it: list the migration's tag in
  `TEST_DATABASE.before`, and the same setup run saves the data directory before it (same small
  settings, `inject("databasesBefore")`); `databaseBefore(tag)` in `test/helpers.ts` boots one,
  in the test file's `beforeAll` (a PGlite boot alone took seconds on a loaded machine),
  and the file closes it. Never `new PGlite()` (a full initdb) and the migrations inside a test:
  seconds on a loaded runner. Check the migrated rows with the functions the server uses
  rather than booting a server on the database. Rows written before the migrate go in with
  the old columns: `db.insert(<table>)` names every column of today's table and fails on one a
  later migration adds, so `users` and `interviews` rows come from `insertUserBefore` and
  `insertInterviewBefore` (`test/helpers.ts`, `users.mail_paused`,
  `interviews.mail_notifications`), other tables from their own `sql` insert.
- `test/postgres.test.ts` runs against a real PostgreSQL through node-postgres when
  `C4V_TEST_DATABASE_URL` is set (e.g. `postgres://c4visual:c4visual@localhost:5432/postgres`
  with `compose.dev.yaml`); it creates and drops its own database. Skipped otherwise. Its
  proposals run over HTTP on the pool's own connections: eight creates at once, a merge and a
  decline of one proposal at once, two merges and a late decline, one winner each. One proposal
  is closed after the other: closes at once also meet at git's `packed-refs.lock`.
  A limit that several writes share (the picture store, open reports, all Word imports) is proven here only: PGlite runs
  transactions one after the other, so such a test passes there without the lock. `meeting` holds the table until every
  write waits, so the outcome does not depend on the machine's speed.
- Every such file creates its database with `createOwnedPostgresDatabase` (`test/owned-postgres.ts`), whose commits do not wait
  for the disk (`synchronous_commit = off`): that wait was most of the time of the tests with many writes. Other
  connections see a commit at the same moment as before.
- CI runs the server's tests in a job of their own, `server`, with at most 8 Vitest workers,
 and sets `C4V_TEST_DATABASE_URL` there, against a disposable `postgres:17`
  service (docs/process/ci-runner.md), so `test/postgres.test.ts`, every
  `test/*-postgres.test.ts` and the last case of `test/bundle.test.ts` run on every change to
  the server, next to the other jobs on the shared machine. They follow the same timing rules as
  the PGlite tests: a database, its migrations and a warm app or compile pool are set up once
  per file in `beforeAll`, and a test does not raise its timeout.

## Audit, compile cache and compile pool

- `test/audit.test.ts`: a commit and a proposal create through the routes are one event
  each in `GET /api/v1/admin/audit` (names, token name, `old: null` for the create); a merge's
  event names its proposal (inserted through the port lands); role-mapping and token
  changes one event each, refusals none; access (expert 403, token 403 `session_required`, 401,
  bad queries 400); the filters, AND/OR, `since`/`until` and cursor paging on inserted rows; 200
  paths kept of 250 with the count; a deleted user; pruning (by age, 0 keeps all, at startup, the
  daily schedule with fake timers and a failure); a failed insert (the table renamed away: logged
  at error, the role mapping and the commit stand); the startup revoke as the server's event.
- `test/compile-cache.test.ts` covers the cache and `prune` on hand-inserted rows (fixed `now`, a
  counting `refCommits`); `test/cache-prune.test.ts` what its schedule logs and the app's
  prune at startup, on the timer and on failure, with a repository stand-in that only lists refs
  (no git process). `test/token-prune.test.ts` covers `pruneExpiredApiTokens` (the 90-day
  boundary, a token without expiry) and `scheduleTokenPrune` (startup with its log line,
  the timer and a failure). `test/schedule.test.ts` holds the timer of every recurring job
  (`src/schedule.ts`: the interval, the start delay, overlap, failure, stop; fake timers).
- `test/compile-pool-scheduling.test.ts`: deterministic one-worker three-session saturation,
  2/3-worker reservation, delayed real termination (physical/session/global quotas retained),
  abort/deadline recovery, native exit/crash reentrant queues, clone failures and close-retiring.
  The existing shared-read test also proves draft cancellation does not abort cached compiles;
  a route timeout returns the safe 503 body and a following read retries successfully.
- `test/compile-pool.test.ts`: the pool against the stand-in worker
  `test/fixtures/compile-worker.ts` (commands in the `FileSet`: echo, hold, throw, exit, crash, …)
  and `test/fixtures/compile-gate.ts` (shared memory: compiles started, a gate that holds them
  with `Atomics.wait`, as a long compile blocks its thread); the example's `compile()` result
  through `structuredClone` (`toStrictEqual`: what a worker's answer goes through); and the app:
  `/api/v1/health` answers while a compile holds its worker, two requests share the one compile,
  and closing the app stops the pool (on a `useSharedRepository` seeded before the test). It
  starts no real compile worker: loading the compiler from the sources into a thread takes
  seconds on a loaded machine. `test/native-start.test.ts` and every test compiling
  through `useTestServer`'s pool (all but the `compileInProcess` files) run it.

## Global setups and bundles

- `test/global.setup.ts` runs the global setups (bundles, database) at the same time.
- `test/bundle.test.ts` also pins the compiler boundary: the real Langium grammar/service
  symbols appear in `compile-worker.mjs` and stay out of `server.mjs`. Path-only callers use
  `@c4visual/engine/classify`; compiler imports belong in the compile worker.
- `test/bundle.setup.ts` builds the four bundles once per run into a temp folder;
  `test/bundle.test.ts` checks the layout (bundles, migrations, `git-hook.mjs` byte for byte
  where `defaultGitHooks()` of `server.mjs` looks), built-in-only imports,
  `compile-worker.mjs` against `compile()` on the example, `import-worker.mjs` against
  `readImportFile` on the workbook fixtures, `hash-password.mjs`, a refused
  config, and a start that creates the repository and fails only at the database. With
  `C4V_TEST_DATABASE_URL` it also starts `server.mjs` against a real PostgreSQL (health, app
  shell).

## Counting git processes

A list or detail of proposals leaves missing answers of who approves them to the background (ADR-0051), whose git calls
land beside whatever a test counts next. A file that counts the processes of requests calls `useHeldApprovals()`
(`test/held-approvals.ts`), so it counts the request's own only.
