# CI runners

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

CI (`.github/workflows/ci.yml`) of the public repository `c4visual/c4visual`, and of every fork,
runs on **GitHub-hosted runners** (`ubuntu-latest`, 4 vCPUs, free for public repositories). No
outside pull request runs code on the maintainer's machine. The maintainer's private archive runs
the same workflows on four self-hosted runners instead ([ADR-0020](../adr/0020-self-hosted-ci-runners.md));
their setup is in [Private archive: self-hosted runners](#private-archive-self-hosted-runners).

**Which runners a job gets**: the repository variable `CI_RUNNER` decides
for every Linux job of `ci.yml`, `images.yml` (but its job `arm64`, below) and `release.yml`. Without it (the public
repository, every fork) a job asks for `ubuntu-latest`; with `self-hosted`, set on
the private repository (`gh variable set CI_RUNNER --body self-hosted`), for
`[self-hosted, c4visual]`. On GitHub-hosted runners, and only there, the job `windows` also
checks the generated code, the script tests and the command line's tests (some run only on Windows)
on `windows-latest`, `e2e` installs
the browsers' system packages (`playwright install-deps chromium firefox webkit`) and the weekly
scan reaches the runner's Docker daemon through its socket. The job `dco` checks the sign-off of a
pull request's commits on the public repository only.

## What a pull request runs and what `main` runs

CI runs **once per commit**: for pull requests, for `main` after a merge, and by
hand ("Run workflow"). A push to a branch without a PR starts nothing; story branches get CI when
`/story-finish` opens their PR.

**Drafts run nothing.** A draft pull request skips every job (job-level
`if: github.event_name != 'pull_request' || !github.event.pull_request.draft`; a skipped job
counts as passed). Marking it ready for review (`ready_for_review`) starts the run. Sessions open
their PR as a draft, apply their review round and mark it ready once, so a story usually costs one
CI run instead of one per push.

**Which `main` a pull request is tested with.** The run tests the merge commit that GitHub has stored for the pull
request, and that can be older than `main`: on 2026-12-28 a run tested the merge with a `main` from 20 minutes
before, three merges back. A re-run tests the same merge again, "ready for review" may; a push to the branch renews it.
Merging `main` into a branch is therefore needed for a conflict, and when the pull request must be tested with
something that has just been merged (`gh pr update-branch <n>`), but not to "stay current".

**Every merge gets its own finished run.** Pull requests merged within a few minutes were not tested
together. A push to a pull request cancels its older run, but on `main` the concurrency group holds
the commit too, so a batch of merges runs CI once per merge and a failure names the merge that
caused it. It costs about 40 runner minutes per merge on GitHub-hosted runners, free for the public
repository; a pull request opened right after a batch may wait for a runner.

A pull request checks what its changes can break, and `main` keeps checking everything.
[`scripts/ci-scope.mjs`](../../scripts/ci-scope.mjs) compares the PR's merge commit with its base
(the merge commit's first parent; the jobs that need it check out two commits deep) and picks one
of three scopes:

| Scope | The PR changes | `verify` runs | `web`, `server` run | `docker`, `e2e` |
|---|---|---|---|---|
| `docs` | only Markdown (`**/*.md`) and `docs/**` that no test reads | lint, generated code, the tests in `scripts/`, the documentation site's build, licenses | green after the `Scope` step | green after the `Scope` step |
| `affected` | only files in `packages/*`, `apps/*`, `scripts/`, `.github/` and docs, and files a package's own `turbo.json` names (`docs/reference/language-specification.md`, `docs/reference/glossary.md` …) | lint, generated code, `turbo run typecheck --affected` and `turbo run test --affected` without the web app and the server against the base, the tests of the packages that name a changed file, the tests in `scripts/`, the documentation site's build, licenses | the tests of the web app, or the server, when the PR affects it or changes a file its `turbo.json` names | run |
| `full` | anything else: `examples/`, root configuration, the lockfile, the Dockerfile, or a file the root `turbo.json` names | everything but the tests of the web app and the server, as on `main` | their tests | run |

- **`main` and "Run workflow"** always run the scope `full`: what `pnpm typecheck` and `pnpm test`
  run (split between `verify`, `web` and `server`) and the jobs `docker` and `e2e`. Whatever a PR's scope
  missed shows up there right after the merge.
- **`turbo --affected`** takes the packages with a changed file plus everything that depends on
  them. It maps a file only to the package it lies in, so a test that reads a file elsewhere names
  it as a `$TURBO_ROOT$/…` input in its `turbo.json` ([testing.md](testing.md#task-inputs-and-the-task-graph-turborepo)). `ci-scope.mjs`
  reads those inputs. One of the root `turbo.json` (`examples/**`, which every package's tests
  read) picks `full`. One of a package's own `turbo.json` (its `test` task's inputs) in `docs/`
  or `scripts/` picks `affected` and adds that package to the scope's `filter` (`--filter=<name>`
  per package): a spec-only PR tests i18n and the server, a glossary-only PR i18n,
  `docs/model/tutorial.md` the CLI. A root file outside them stays `full`, also when a
  package names it (`LICENSE` for the VS Code extension). `verify` tests the
  filter's packages in the step "Test the packages that read a changed file outside them" (a package
  the `--affected` step tested already comes from turbo's cache), `web` and `server` run all their
  tests when the filter names them. Only the package that names the file reads it, so the filter
  leaves out its dependents and dependencies; `docker` and `e2e` run as in every scope
  `affected`.
- **Docs a test reads are not docs only.** The files the tests in `scripts/` name (the root
  `CLAUDE.md` and `README.md`, `docs/process/workflow.md`, `docs/adr/` …) give the scope
  `affected`, so docker and e2e still run. So do Markdown files inside a package that its own
  code or tests name in a quoted string (`apps/vscode/README.md`, which the extension packs), and
  the help pages that `apps/web/e2e`, `scripts/docker-smoke.mjs` and
  `scripts/quick-start-smoke.mjs` open (`/help/operate/accessibility` →
  `docs/operate/accessibility.md`, `${prefix}use/faq` → both FAQ pages). A file counts when the
  checkout or the PR's base has it, so deleting or renaming one is not docs only either.
- **Skipped steps report success.** Every job (`verify`, `web`, `server`, `docker`, `e2e`) computes the
  scope in its own first step `Scope`, so no job waits for another one in the runner queue (but
  `server-tests`, which judges the halves of `server`, and `verified`, which judges `verify` and `web`). On a
  docs-only PR, web, server, docker and e2e skip their other steps and end green after a few seconds;
  the PR stays mergeable. If `ci-scope.mjs` fails, the scope stays empty and every job runs
  everything.
- Lint (`biome check .`), the generated-code check and the license check cover the whole
  repository in every scope; they take seconds. The documentation site is built in every scope too.

## The job `web`

**The web app's tests have a job of their own** since 2026-12-31 (#994), "Web tests". In `verify` they took more than half of the
step `Test`: with two packages at a time they started after three to five minutes and then ran on alone, with two workers on
four processors. On a slow runner the job was stopped by its 15 minutes, with every test passed. In 16 full runs up to that day, and the stopped one:

| Seconds | Median | Longest green | The stopped run |
|---|---|---|---|
| Step `Test` of `verify` | 520 | 676 | 802 |
| ... the web app's tests | 315 | 420 | 499 |
| ... the longest other package (`views`) | 86 | 120 | 128 |

- **The required check** keeps its name, **Lint, typecheck, test, licenses**, and is the job `verified`: green only when `verify`
  and `web` both succeeded. It works like **Server tests** below, with `always()` and another name on a draft. `verify` itself is
  shown as "Lint, typecheck, package tests, licenses", which is no required check.
- **What makes it red:** every outcome of either job but success: failed, cancelled, stopped by its limit or never started. A job that the
  scope leaves out is not one of these: it runs, skips its steps and succeeds. The step "A new version is published before it is
  merged" ([release.md](release.md)) is in `verify`, so this check holds a release pull request back. The release's own gate (`REQUIRED_CI`)
  asks for this name too.
- **A red check:** open the one of the two that failed, and re-run only the failed jobs.
- **The web app's typecheck** stays in `verify`. So do the builds of the extension and the command line on `main`, which wait
  neither for the web app's tests nor for the server's.
- **Cost:** one more install, about 20 seconds, and one more runner.

## The job `server` and the test caps

**The server's tests run in two halves** since 2026-12-28, on two machines, each with its own PostgreSQL:
one machine took 9 to 15 minutes for the same tests and was stopped at the limit of 15 twice that day.

- **Which half runs a file:** the job `server` is a matrix (`half: [1, 2]`) and passes Vitest `--shard=1/2` or
  `--shard=2/2`. Vitest orders the test files by a hash of their paths and cuts the list in two, so every file
  is in exactly one half, on pull requests and on `main`. It counts files, not time: by the times of
  2026-12-28 the second half has about 58 % of the test time. A third part is one more number in the matrix and in
  `scripts/ci.test.mjs`.
- **The required check** is the job `server-tests`, named **Server tests**. It waits for both halves and is green only
  when GitHub reports both as successful: a half that failed, was cancelled, ran into its limit or was skipped makes it red. It
  runs with `always()`, because GitHub counts a skipped required check as passed. A draft skips all three jobs, the check under
  another name ("Server tests (draft)"): GitHub creates the check only when both halves have ended, and until then a
  skipped one of the draft would stand for it on the same commit;
  on a docs-only pull request both halves end green after `Scope`, and so does the check.
- **A red check:** open the failed half, and re-run only the failed jobs. One half's failure does not stop the other.
- **The turbo cache** keeps the halves apart, because the arguments after `--` are part of a task's hash.
- **Cost:** a second install, PostgreSQL and test setup, and a few seconds for the check, which queues for a runner after the
  halves. It does so in a cancelled run too, and the next run of the pull request starts only after it: with no
  runner free, a second push waits that much longer. (Skipping the check there would count as passed when somebody
  cancels a run by hand.) A run asks for one runner more; the public repository gets at most 20 jobs at once.

`scripts/ci.test.mjs` holds these rules: it lists both halves with Vitest and compares them with the files on disk, and
compares turbo's two hashes. `pnpm test` on your machine runs the whole suite as before.

**They have a job of their own**. `@c4visual/server#test` is the longest
package test (159 files; 179 s of the 189 s step `Test` in run 43498037040) and sits deepest in
turbo's task graph, so with a concurrency cap it starts last. The job `server` installs on
its own runner and runs only `turbo run test --filter=@c4visual/server` with its shard (on a pull request with
`--affected`, so it runs only when the PR changes the server or a package it depends on);
`verify` runs the other packages' tests with `--filter=!@c4visual/server --filter=!@c4visual/web`, and typechecks every
package, those two among them. The PostgreSQL service and `C4V_TEST_DATABASE_URL` moved to
`server`. On the archive's self-hosted runners the second job
costs no paid minutes (ADR-0020), only runner capacity: a run there asks for more than the four runners, so a
second PR's run queues until one is free. That is accepted: `e2e` sets a run's wall time (216-555
s on `main` before this change, against 125-238 s for `verify`), so the extra job lengthens no run,
and neither test job has to share its runner's share of the machine with the other.

**Every test step is capped at one runner's CPUs**: a GitHub-hosted Linux runner has 4, so 4
Vitest workers per job. `verify` runs at most 2 packages at a time (`--concurrency=2`) with at
most 2 workers each (`-- --maxWorkers=2`, which overrides each package's `vitest.config.ts`), the
tests in `scripts/` with 4; `web` and `server` run one package with 4. On the four self-hosted runners of
one 32-thread machine the share was 8 workers per job. Before, `pnpm test` started up to 10 packages at
once, each with up to "cores - 1" workers (31 on the archive's machine) unless its config set fewer (server
8, web 6, diagram-ui 4): with four jobs on the machine, the tests ran 20 to 80 times slower than on
an idle machine and test after test needed a fix to stay inside its 5 s timeout.
`scripts/ci.test.mjs` checks that every test step stays within 32 / 4 threads. The caps apply in CI
only; `pnpm test` locally keeps the packages' own limits.

Timings (seconds):

| | Before: one job, no caps | After: `verify` + `server`, capped |
|---|---|---|
| 20 runs on `main` (2026-11-12/13): step `Test` / job `verify` | 88-189 / 125-238 | - |
| run 43498037040: server / web tests inside `Test` | 179 / 128 (189 in all) | - |
| Same 13 minutes, machine at 100 % CPU: job `verify` | 332 (main, run 43501250685) | 324 (run 43501266941) |
| ... step `Test` of `verify` | 263 (server 252, web 140) | 253 (web 186, from second 67) |
| ... the server's tests | inside `Test` | job 272, step 240, Vitest 236 |
| ... `e2e` | 789 | 747 |

The two runs of the last rows ran side by side while about twelve local sessions tested in their
own worktrees, so most of the load came from outside CI. Under that load the caps neither sped the
tests up nor slowed them down: `verify` ended 8 s earlier, and in both runs the server test
"500 operations are previewed and committed as one commit" (`apps/server/test/import-limit.test.ts`)
ran out of its 30 s; the branch's run also timed out the interview persona
runner's mock path (15 s). What the caps change is CI's own share: before, one `verify` could start 10 packages
with up to 31 workers each, so four jobs at once asked for several hundred processes; now a run
asks for at most 8 test workers per job. `e2e` still sets a run's wall time.

**PostgreSQL for the server tests**. Most server tests run on PGlite inside the test process; the
files `apps/server/test/*-postgres.test.ts` and the last case of `bundle.test.ts` need a real
PostgreSQL and are skipped unless `C4V_TEST_DATABASE_URL` is set. The job `server` provides one, on
either kind of runner: a `services:` entry `postgres` (`postgres:17`, the version of
`compose.yaml`) that the runner starts in its Docker daemon before the first step, waits for until
`pg_isready` reports it healthy, and removes after the job. It is published on the runner's
`127.0.0.1:5432`, and its data directory is a tmpfs. The job's `env` sets
`C4V_TEST_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/postgres`, so each of its test
steps runs these tests (`apps/server/turbo.json` lets the variable through turbo's strict env
mode). Each test file creates and drops a database of its own, and every runner has a server of its
own. Locally the same tests run against `compose.dev.yaml` (`apps/server/CLAUDE.md`).
`scripts/ci.test.mjs` pins the service and the variable.

## The jobs `docker` and `e2e`

The CI job `docker` runs [`scripts/docker-smoke.mjs`](../../scripts/docker-smoke.mjs)
(`pnpm docker-smoke`): it builds the image, starts the stack of
[`compose.yaml`](../../compose.yaml) ([install.md](../operate/install.md)) and checks
health, the web app, a login, an upload with its documents (listed with git's blob ids, each text
read back), the MCP endpoint, a PostgreSQL restart under the running
server (health 503 meanwhile, then the first signed-in request), a git clone, push and fetch with an API
token, change proposals (one open with a comment, one declined), and default-off/keyless AI
settings. It creates two real deterministic own-department drafts, pauses one and explicitly
confirms/submits the other with AI disabled, without calling a provider. It quiesces the app,
verifies the backup helper's actual read-only repository mount and restores the matching pair into
fresh volumes ([backup and restore](../operate/backup.md)). Main,
proposals/archive refs/comments, accepted interview content/consent/turn IDs and the actual durable
submission receipt/evidence must match; accounting restore uses a clearly fictional unknown-charge
fixture, not provider usage. Restored admin settings, paused history and repeated submission
receipts remain usable with AI off and no key. This smoke proves deterministic creation/restore,
not model quality or every recovery fault. The CI job `e2e`
([`scripts/e2e.mjs`](../../scripts/e2e.mjs), `pnpm e2e`) starts the same stack and runs the
Playwright suite of `apps/web` against it in a browser. Both start the stack through
[`scripts/compose-stack.mjs`](../../scripts/compose-stack.mjs) and take `--port`, `--project` and
`--image`, so parallel runs on one machine use their own compose project, image tag and port. Both
build the image themselves; on the self-hosted runners each runner's Docker daemon keeps the
layer cache between runs, and nothing else: a run ends, passed or failed, by removing its
stack, its volumes, the images compose built for it (the E2E's mock IdP and mock provider) and the
image it built (`stack.remove`; the smoke test's image goes after its quick start, which runs on
it). `--keep-image` leaves the image for a run with `--no-build`: the job `e2e` starts every stack
from one build (`pnpm e2e --keep-image`, then the runs with `--no-build`), and its last step
removes `c4visual:e2e`. The job `docker` does the same with `c4visual:smoke` for its two steps, the
smoke test and the upgrade below. The last step of both jobs cuts the
daemon's build cache back to 15 GB, also after a failed or cancelled run
([Disk space](#disk-space)).

A browser that dies in the job `e2e` fails its test with „Target crashed“. On a self-hosted
runner, whether the kernel killed it for memory shows in the runner's cgroup: `docker exec c4visual-ci-runner-<n>-1
grep oom_kill /sys/fs/cgroup/memory.events` counts every process of that runner any OOM killer
ended since the runner started. `/dev/shm` (Docker's 64 MB) is not it: Playwright launches Chromium
with `--disable-dev-shm-usage`. The public-demo run prints the browser's own output
(`DEBUG=pw:browser`), where Chromium says why a renderer ended.

**The upgrade from each tested release.** After the smoke test, the job `docker` does what every
install does with a release, also one that skips some
(`node scripts/docker-smoke.mjs --upgrade-from tested --no-build`), once per starting release:

- It starts the published image of that release from its tag's own `compose.yaml` (with its
  PostgreSQL digest) and fills it through its API, with the smoke test's own seeding: the tag's
  example workspace, a local account, an API token and a pushed commit, an open proposal with a
  comment, a declined one, a submitted and a paused interview. Two things need SQL: a stored value
  stream report (a fictional row, no provider call), and an interview left in `submitting` (a
  trigger stops the submission after its proposal commit, as a server that stops at that moment
  would). It describes a process as the assistant does, through the route for a process
  description, so its stored draft holds the description, the generated diagram and the summary.
  Then the rest of the app data (`seedAppData` in
  [`scripts/upgrade-data.mjs`](../../scripts/upgrade-data.mjs)): group mappings, own settings, colour
  profiles, process comments, an MCP client's connection, a queue of mails that nobody sends. **Every
  table has to hold a row**, before the upgrade and after it, or is named with its reason in
  `UNSEEDED_TABLES`. What the release cannot store yet is named in the log and tried after the upgrade.
- With the app stopped, the filled database is dumped with the backup guide's command and restored into an empty one beside it. Every row of every table has
  to be back. The tables that had none are named in the log.
- Then this checkout's `compose.yaml` and the image just built start on the same volumes, with only
  `C4V_IMAGE` changed in the env file. The test waits for the work of the first start (the records of
  who stands behind the texts, the search index), and one document whose records were taken away has
  them again from git. Then every stored row and every ref has to be as before, new tables start
  empty, and once the mail rounds have looked at the old proposals, nobody is mailed about them. Main,
  the session, the account's sign-in, git with the old token, the proposals, comments, interviews and
  the report have to be there, the workspace compiles without a new error, the interrupted submission is finished with the commit the old version
  wrote, and both old proposals merge. What the upgrade notes promise is asserted too: coming from
  before 0.6.1, no `C4V-DOC-006` appears until a department has a work instruction. An error line in
  the new version's log fails the test.
- Stored rows may gain columns, never lose or change one. A migration that does so on purpose
  changes the check in `scripts/docker-smoke.mjs` in the same pull request.
- **The starting releases** come from `CHANGELOG.md` (`testedReleases` and `previousReleases` in
  [`scripts/upgrade-from.mjs`](../../scripts/upgrade-from.mjs)): the newest release and the last one of
  each earlier minor, down to the oldest tested release
  ([release.md](release.md#which-releases-upgrade-directly)). The newest is the root version as soon as the registry has its image, also while
  `## Unreleased` is still empty; on the commit that is tagged, whose version is not out yet, it is the newest stable
  release below it. A version whose image the registry does not have yet is passed over for the one before it; any other answer of
  the registry fails the step. `--upgrade-from previous` tests the newest only, `--upgrade-from
  0.4.4,0.5.0` the ones named. The step downloads the images from ghcr.io and the tags' files from the
  public repository, and removes the images it downloaded.
- **When:** on every run that is not a pull request, so on the commit a release is
  tagged on, whose run is started by hand, and on a pull request that changes the migrations or the schema, the code
  that reads stored interviews, reports, proposals, comments, mails, sessions, tokens and git refs, the schemas of
  `packages/api-contract` it checks them with, the replay of edit operations, the
  Dockerfile, `compose.yaml` or `compose.build.yaml`, the test's scripts, or the job's lines in
  `ci.yml` (`UPGRADE_FILES` in `scripts/ci-scope.mjs`, printed as `upgrade=true`). It takes a
  minute to a minute and a half per starting release on an image that is already built.

Locally: `pnpm docker-smoke --upgrade-from previous` with a `--project`, `--image` and `--port` of
your own; it builds the image unless `--no-build` is given and runs as the compose project
`<project>-upgrade`.

After the upgrade, the job `docker` runs `dbt parse` on the dbt export's fixture project
(`packages/context-pack/test/dbt-fixture`) with deprecations as errors
([`scripts/dbt-parse.mjs`](../../scripts/dbt-parse.mjs), `pnpm dbt-parse`). It builds the
CI-only image of `ci-images/dbt` (dbt Labs' dbt-core image by digest plus a hash-pinned
`dbt-postgres`, [ADR-0016](../adr/0016-mpl-build-time-tools.md)), copies the fixture into a
container with `docker cp` (the daemon cannot see the runner's checkout), runs it without network
and with dbt's usage reporting off, and removes the container and the image; the build cache keeps
the layers, so a later run downloads nothing.

## The job `kubernetes`

The CI job `kubernetes` runs [`scripts/k8s-smoke.mjs`](../../scripts/k8s-smoke.mjs)
(`pnpm k8s-smoke`) on the Kubernetes base `deploy/kubernetes/base`
([kubernetes.md](../operate/kubernetes.md), ADR-0001): it renders the base with kustomize
and validates it with kubeconform (both as the CI-only images of `ci-images/kustomize` and
`ci-images/kubeconform`, ADR-0016; the files reach the containers by `docker cp`), builds the image
as `docker` does, creates a one-node kind cluster in the runner's Docker daemon (the kind binary
checked against its SHA-256, the node image by digest), loads the image into it and applies the
base with an overlay of throwaway secrets in a namespace under the Pod Security Standard
`restricted`. It reaches the server through a NodePort that kind publishes on `127.0.0.1` and
checks health, the pod's user and read-only root file system, a sign-in, an upload, a git clone
over `/git` with an API token, a restart and a second clone. Then it adds the optional component of the
knowledge container (ADR-0053) to the running install and checks from inside what its NetworkPolicy, which kind
enforces, lets it reach; `kubectl` is the one inside the kind
node (`docker exec`). The script deletes the cluster and the images, passed or failed; the job's
last step deletes them again after a cancelled run and trims the build cache to 15 GB. Locally
`--render-only` stops after the render and the validation; `--cluster`, `--image` and `--port` keep
parallel runs apart ([workflow.md](workflow.md#3-work)).

It does not follow the scope: `scripts/ci-scope.mjs` prints `kubernetes=true` for every run that
is not a pull request, and for a pull request only when it changes `deploy/kubernetes/`, the
Dockerfile or `.dockerignore`, a root `compose*.yaml`, `ci-images/kustomize/` or
`ci-images/kubeconform/`, `scripts/k8s-smoke.mjs` or `scripts/compose-stack.mjs`, or the job's own
lines in `ci.yml` (compared with the base). Otherwise the job ends green after its `Scope` step.

## The job `extension`

The CI job `extension` ("VS Code extension smoke test") builds the `.vsix`, installs it into an
empty profile of a checksummed VS Code under Xvfb and checks the example's findings and the preview
([`extension-host.mjs`](../../apps/vscode/smoke/extension-host.mjs),
[what it covers](../../apps/vscode/notes/manual-smoke-in-a-real-vs-code.md)). It takes one to two
minutes beside `e2e`, so it lengthens no run. Like `kubernetes` it does not follow the scope:
`scripts/ci-scope.mjs` prints `extension=true` for every run that is not a pull request, and for a
pull request only when it changes `apps/vscode/`, `packages/`, `examples/muster-fertigung/`, the
installed packages (`pnpm-lock.yaml`, `pnpm-workspace.yaml`, `patches/`), what the packer reads
from the repository's root (`package.json`, `LICENSE`, `CHANGELOG.md` and the notices' scripts, the
`$TURBO_ROOT$` build inputs of `apps/vscode/turbo.json`) or the job's own lines in `ci.yml`.
Otherwise it ends green after its `Scope` step, so it can be a required check. A release needs it
green on its commit (`REQUIRED_CI`, [release.md](release.md)).

## The weekly image scan

`.github/workflows/images.yml` runs every Monday at 04:17 UTC and by hand ("Run workflow" on
`main`). It rebuilds both images, the server's and the knowledge container's, without the layer cache of their own stages, then runs Trivy
(`ci-images/trivy/Dockerfile`, pinned by digest) as a container in the runner's Docker daemon, which
it reaches through the daemon's socket (on the archive's runners through `127.0.0.1:2375`). A HIGH
or CRITICAL finding with a fix in either fails the run; compose.yaml's PostgreSQL image is reported only. The
reports are kept for 30 days as the artifact `trivy-reports` ([Artifacts](#artifacts)). A run that
fails usually waits for Dependabot's next digest PR (`docker`, `docker-compose`) or an npm bump.

**The job `arm64`** of the same workflow builds both images on GitHub's native arm64 runner
(`ubuntu-24.04-arm`, free for public repositories, so only on `c4visual/c4visual`) and runs
`scripts/docker-smoke.mjs` on it: `compose.yaml` with its health, sign-in, upload, git, backup and
restore checks, then the quick start, and then [the upgrade from each tested release](#the-jobs-docker-and-e2e), the same ones as on x86-64. `release.yml` only builds the arm64 images, under emulation. A
release needs both jobs green on its commit (`REQUIRED_IMAGES` in `scripts/release.mjs`). It costs
no pull request any time.

## Browser system packages on GitHub-hosted runners

**The apt step on GitHub-hosted runners stops after 5 minutes.** On the public repository the
`e2e` step "Install browser system packages on a GitHub-hosted runner"
(`playwright install-deps chromium firefox webkit`) downloads 176 MB with apt. Measured over the
E2E jobs of 200 runs (2026-12-05 to 2026-12-08): 130 of 136 finished steps took 18 to 75 s, the
median 25 s. In one window on 2026-12-07 a runner's path to the Ubuntu mirror was slow and the
step took 3 to 25 minutes, so two jobs hit the job's limit of 25 minutes without a failing test
(issue 358). The step therefore carries `timeout-minutes: 5`. When it times out, the cause is the
mirror, not the change: rerun the job. The rest of the job takes 9 to 14 minutes.

**The downloaded packages are cached.** On 2026-12-08 the mirror was slow for every runner, the
step timed out on every attempt and a rerun did not help (issue 376). So `e2e` keeps apt's
downloaded archives with `actions/cache`, the only use of it in the workflows, on GitHub-hosted
runners only:

- **What.** The complete `.deb` files of `/var/cache/apt/archives` (about 176 MB), never
  `partial/`. Before the apt step the newest saved set is restored and copied there, and apt
  downloads only what is missing. After it, also when it failed or timed out (`always()`), the
  set is collected and saved, so a slow window fills the cache across attempts: each rerun starts
  with what the attempts before it fetched. After a complete install `apt-get autoclean` first
  drops the versions the package index no longer offers.
- **Key.** `apt-archives-<ImageOS>-playwright-<version>-<hash>`: the runner's Ubuntu release
  (`ubuntu26`), the Playwright version (both decide the package list) and the SHA-256 of the
  sorted file names and sizes. The restore asks for a key that never exists and takes the newest
  of the prefix (`restore-keys`). A set equal to the restored one is not saved again, so an
  unchanged package list adds no entry.
- **Trust.** apt checks every archive's size and checksum against its signed package index before
  using it and downloads the package again when they differ. A cached file is as trustworthy as a
  downloaded one.
- **Scope.** A cache saved by a pull request's run is visible to that pull request only, one
  saved on `main` to every pull request. The cache therefore works for everyone after the first
  run on `main` that saves it; until then each pull request fills its own.
- **Quota.** A repository has 10 GB of cache; GitHub removes entries nobody read for 7 days and,
  over the quota, the least recently used. List and clear by hand:
  `gh cache list --repo c4visual/c4visual --key apt-archives-` and `gh cache delete <id or key>`
  (`gh cache delete --all` clears everything; the next run downloads and saves again).
- **Failures.** The helper steps carry `continue-on-error`: a cache that cannot be restored or
  saved leaves the job as it was without it. The cap of 5 minutes stays.

## Artifacts

Self-hosted runners save Actions **minutes**, not Actions **storage**. Every
`actions/upload-artifact` stores its files on GitHub, wherever the job ran, and they count
against the account's included storage (2 GB on GitHub Free) for as long as the artifact is
kept. The one use of `actions/cache`, the browsers' system packages of `e2e` on GitHub-hosted
runners ([above](#browser-system-packages-on-github-hosted-runners)), has its own quota of 10 GB per repository
and is no artifact.

**Why the rule is needed.** A private repository's artifact storage is small (2 GB on the plan in
use). An e2e run's `review-screenshots` (about 19.5 MB) and `guide-screenshots` (about 1.8 MB),
uploaded on every run for 14 days, and a `.vsix` and command line kept for 90 days, stand at
well over 10 GB at several dozen e2e runs a day.

**The rule for an upload**, which `scripts/ci.test.mjs` pins for every upload of `ci.yml` and
`images.yml` (a new one joins its list):

| Kind | When | Retention |
|---|---|---|
| A failure's files (`playwright-report`, `review-screenshots`, `guide-screenshots`, `extension-host-smoke`) | only when the step it explains failed | 5 days |
| A build people download (`c4visual-vscode`, `c4visual-cli`) | `main` only | 7 days: only the latest build matters, a release carries its own copies |
| A scheduled report (`trivy-reports`) | every run | 30 days |

Nothing uploads on a green run just in case: a spec's review PNGs stay in
`apps/web/test-results` after a local `pnpm e2e`. `release.yml` keeps its own short retention
([release.md](release.md)). Deleting old artifacts by hand (repo → Actions → a run → Artifacts,
or `gh api repos/{owner}/{repo}/actions/artifacts`) frees the storage.

## Private archive: self-hosted runners

Everything below this heading is about the maintainer's private archive: four self-hosted GitHub
Actions runners in Docker on the maintainer's machine. The stack lives in
[`.github/runner/`](../../.github/runner/) and is managed with
[`scripts/ci-runner.mjs`](../../scripts/ci-runner.mjs).

### Why

The archive is a private repository. There, GitHub's standard runner has 2 vCPUs, and every minute counts
against the account's included usage (about 2,000 Linux minutes a month on GitHub Free). CI
once ran 488 times in two days at about 8.3 billable minutes per run. Measured on the
dev machine (i9-13900K, 32 threads) in a fresh container:

| Step of the job `verify` | GitHub-hosted (2 vCPU) | Self-hosted |
|---|---|---|
| Typecheck | 21 s | 2.5 s |
| Test | 188-196 s | 16 s (26 s at `--concurrency=2`) |
| Whole job | 3.5-4 min | under 1 min |

The `e2e` job also lost its outliers of 11-15 minutes: `playwright install --with-deps` sometimes
spent 764 s in apt on GitHub's runner. Self-hosted runner minutes are free.

### Commands

Run from the repository root. Needs Docker Desktop (or Docker Engine) and the GitHub CLI, logged
in with admin rights on the repository. Every command but `prune` first reads the repository with
`gh repo view` and stops unless it is private: the compose project `c4visual-ci` is the same in
every checkout, so a command run in a checkout of the public repository would otherwise act on
this machine's runners (and `up` would register them there).

```sh
pnpm ci-runner up       # build the image, start the runners, register new ones, wait until online
pnpm ci-runner status   # containers, each daemon's disk usage, and the runners as GitHub sees them
pnpm ci-runner prune    # trim each daemon's build cache to 15 GB now, drop untagged images
pnpm ci-runner down     # stop the runners; they stay registered and show as offline
pnpm ci-runner remove   # deregister the runners and delete their containers and volumes
```

`up` is safe to repeat: it recreates only what changed and registers only runners GitHub doesn't
know (new ones, ones removed by hand, or ones GitHub dropped after 14 days offline). The runners
are called `<host name>-1` … `<host name>-4` and carry the label `c4visual`, which every Linux
job asks for while `CI_RUNNER` is `self-hosted` (`["self-hosted", "c4visual"]`).

The containers restart with Docker (`restart: unless-stopped`). With Docker Desktop set to start
at login, the runners come back after a reboot without any command.

**Run `pnpm ci-runner up` again after** a Playwright upgrade in `apps/web` (the image installs
Chromium's system packages for that version) and after a change in `.github/runner/`. A runner
whose container is recreated while it runs a job fails that job; re-run it. A Chromium or
runner-image change may also need the BpmnView screenshot baselines retaken from the failed e2e
job's `playwright-report` artifact ([e2e.md](../../apps/web/notes/e2e.md), Screenshot baselines).

### How it works

- **One Docker daemon per runner.** Each runner container shares the network namespace of its own
  `docker:dind` container, which listens on `127.0.0.1:2375` only. The jobs `docker` and `e2e`
  start `compose.yaml` there with fixed project names (`c4visual-smoke`, `c4visual-e2e`), image
  tags and ports on 127.0.0.1; with a daemon each, four jobs never collide.
- **Caches that persist** (volumes per runner): the work directory with Node from
  `actions/setup-node` and pnpm's store (`work-N`), `~/.cache` with Playwright's Chromium
  (`cache-N`), and Docker's images and build cache (`docker-N`, the cache up to 15 GB:
  [Disk space](#disk-space)). `actions/checkout` still cleans the checkout, so every job starts
  from the commit.
- **Image.** [`.github/runner/Dockerfile`](../../.github/runner/Dockerfile): the official
  `ghcr.io/actions/actions-runner` plus the Docker Compose plugin and Chromium's system packages.
  The runner updates itself when GitHub releases a new version.
- **Registration.** The entrypoint keeps the runner's registration in its volume `state-N`. A new
  runner waits until `pnpm ci-runner up` drops a registration token there (valid for an hour);
  the token never becomes part of the container's configuration.
- **Clean-up hooks.** Before each job, `job-started.sh` removes containers and volumes a cancelled
  job left in the runner's daemon, a `postgres` service container among them. The hook runs before
  the runner initializes the job's service containers ("Set up runner" comes before "Initialize
  containers" in the job log), so it never removes the service of the job that is starting; a
  change that moves the clean-up later, into a step or into `job-completed.sh`, must keep that
  order. After each job, `job-completed.sh` drops untagged images and cuts the build cache back to
  15 GB ([Disk space](#disk-space)).

### Disk space

**Why a limit is needed.** Every image build adds layers to BuildKit's cache (the `COPY` of the
sources and everything after it differ per commit). BuildKit collects the cache by itself, but it
sizes that collection from the disk the daemon sees, and a DinD daemon sees Docker's whole data
disk: on a 1 TB disk `docker buildx inspect` reports a reserved space near 94 GiB and a maximum
near 750 GiB. Without a limit each of the four daemons keeps about 100 GB before it removes
anything, none knows about the other three, and a cache that is never a week old survives
`docker builder prune --filter until=168h`. Left alone, the four caches fill Docker's data disk
and the system drive within days.

**What limits it now.** One size, 15 GB of build cache per daemon, in four places
(`scripts/ci-runner.test.mjs` checks that they agree):

| Where | What it does |
|---|---|
| `.github/runner/compose.yaml`, `configs.daemon` | Each daemon's `daemon.json`: `builder.gc` with `defaultReservedSpace` and `defaultMaxUsedSpace` of 15 GB. BuildKit removes the least recently used entries above that after a build, whatever the disk's size. |
| `ci.yml`, last step of `docker`, `e2e` and `kubernetes` | `docker builder prune --force --reserved-space 15GB`, also after a failed or cancelled run (`if: always()`); `continue-on-error`, so it never fails a job. |
| `job-completed.sh` | The same prune after every job of every workflow (the weekly image scan has no such step), and `docker image prune` for images a rebuild left untagged. |
| `pnpm ci-runner prune` | The same two commands in every daemon, by hand. |

The 15 GB hold what the latest builds used (the base image, pnpm's store, the layers), so the next
build stays fast. The four daemons together stay near 70 GB: the cache and about 1.3 GB of images
each.

**Check.** `pnpm ci-runner status` prints each daemon's build cache, images and volumes, and warns
when a cache is over twice the limit (Docker counts the limit in GiB, so up to 16.1 GB is normal):

```text
Docker daemons (each keeps up to 15GB of build cache):
  docker-1  build cache 13.43GB (184 entries), images 1.242GB, volumes 48MB
  docker-4  build cache 117.8GB (6159 entries), images 1.242GB, volumes 0B
  ! docker-4: the build cache is over twice its limit of 15GB: the daemon does not collect it. ...
```

A warning means the daemon runs without the limit (it was created; `pnpm ci-runner up`
recreates it) or its collection fails. One daemon in detail, and what the host's Docker holds
(the daemons' data are the volumes `c4visual-ci_docker-N` there):

```sh
docker compose -p c4visual-ci exec docker-1 docker -H tcp://127.0.0.1:2375 system df
docker compose -p c4visual-ci exec docker-1 docker -H tcp://127.0.0.1:2375 buildx inspect   # "GC Policy": 15GiB
docker system df -v
```

**Prune by hand.** `pnpm ci-runner prune` is safe while jobs run: Docker skips what a running build
or container uses. To drop a daemon's whole cache (the next build in it takes a few minutes
longer):

```sh
docker compose -p c4visual-ci exec docker-1 docker -H tcp://127.0.0.1:2375 builder prune --all --force
```

The last resort is `pnpm ci-runner remove` and `pnpm ci-runner up`: it deletes every volume (the
caches of pnpm and Playwright too) and registers the runners again.

**Shrink Docker Desktop's data disk on Windows.** Pruning frees space inside the disk; the file
`%LOCALAPPDATA%\Docker\wsl\disk\docker_data.vhdx` keeps its size until it is compacted. Do it when
no CI run and no session needs Docker, since it stops Docker for a few minutes:

1. Tell the disk which blocks are free (the data disk is mounted without `discard`, so compacting
   alone finds little):

   ```sh
   docker run --rm --privileged -v /trim alpine fstrim -v /trim
   ```

2. Quit Docker Desktop (tray icon, "Quit Docker Desktop"), then stop WSL: `wsl --shutdown`.
3. Compact the file in an elevated PowerShell:

   ```powershell
   Optimize-VHD -Path "$env:LOCALAPPDATA\Docker\wsl\disk\docker_data.vhdx" -Mode Full
   ```

   Without the Hyper-V PowerShell module (Windows Home), use `diskpart` instead:
   `select vdisk file="<path>\docker_data.vhdx"`, `attach vdisk readonly`, `compact vdisk`,
   `detach vdisk`.
4. Start Docker Desktop. The runners come back by themselves (`restart: unless-stopped`); check
   with `pnpm ci-runner status`.

Docker Desktop's "Clean / Purge data" (Troubleshoot) is not the way: it deletes every image and
volume of every project on the machine, the runners' registrations among them.

### When CI doesn't start

Jobs wait in the queue ("Waiting for a runner to pick up this job") while no runner is online.
Check `pnpm ci-runner status`; if the containers are down, `pnpm ci-runner up`. Logs:
`docker compose -p c4visual-ci logs runner-1`.

If the machine is off for longer, switch CI to GitHub-hosted runners without a PR: delete the
variable (`gh variable delete CI_RUNNER`) or set it to anything else, and re-run the waiting
jobs. Every job then runs on `ubuntu-latest` with the Playwright system packages and the scan's
socket (see the top of this page), and the job `windows` runs too. On a private repository those
runners have 2 vCPUs and their minutes count, and the test caps are sized for this machine: a
slow run may need `--concurrency=2` with fewer Vitest workers. The last steps of
`docker` and `e2e` (image removal, build cache trim) do no harm there: such a runner is thrown
away after the job. Its e2e job may fail on the BpmnView screenshot baselines (another image, other
fonts), which are then retaken from that job's `playwright-report` artifact ([e2e.md](../../apps/web/notes/e2e.md),
Screenshot baselines). `gh variable set CI_RUNNER --body self-hosted` switches back.

### Security and licenses

- **Private repository only.** Self-hosted runners run the code of every PR on this machine.
  That is acceptable while only the project's own sessions and Dependabot open PRs. **The public
  repository runs on GitHub-hosted runners** (free and 4 vCPUs for public repositories): it has no
  `CI_RUNNER` variable, and no self-hosted runner is registered there; `pnpm ci-runner` refuses
  every command but `prune` on a repository that is not private. Before the private
  repository's visibility would ever change, its runners are removed (`pnpm ci-runner remove`),
  see ADR-0020.
- The runners have passwordless sudo in their container, and the `docker:dind` containers are
  privileged (they need it to run Docker). Neither publishes a port.
- Licenses: the runner (`actions/runner`) is MIT; `docker:dind` and `docker:cli` (Moby, Compose)
  are Apache-2.0, and so is the weekly scan's Trivy (`aquasec/trivy`); the action `actions/cache`
  of the job `e2e` is MIT. They are development
  infrastructure: nothing of them enters C4visual's dependencies or its image, so ADR-0014 and
  `pnpm check-licenses` are not affected. Docker Desktop's own subscription terms apply to the
  host as before.
