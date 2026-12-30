# Working on stories (parallel sessions)

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

[CONTRIBUTING.md](../../CONTRIBUTING.md) is this page's public version without the session
protocol. A change to the labels, the shared-file rules, the Definition of Ready or the Definition
of Done goes into both pages; `scripts/docs.test.mjs` compares their label and shared-file rows
and the lengths of both lists.

Work is tracked as **GitHub Issues** on `c4visual/c4visual`. Several Claude Code sessions can
work at the same time, each on one story, each in its own **git worktree**. This page is the
protocol every session follows. The slash commands `/story-next`, `/story-start <n>` and
`/story-finish` (in `.claude/commands/`) automate it.

## Why issues, not files

Each session works on its own branch. A status kept in repo files would differ per branch, and two
sessions could claim the same story without seeing each other. Issues live outside the branches, so
every session sees the same state immediately.

## Tracking model

| Concept | Where |
|---|---|
| Story | One issue, created from the **Story** template (`.github/ISSUE_TEMPLATE/story.yml`) |
| Milestone | GitHub milestones ([roadmap](../product/roadmap.md)) |
| Dependencies | "Blocked by" list in the issue body (`- #12`); a story is startable when all are closed |
| Status | Labels, see below. Done = issue closed by a merged PR |
| Area | `area:*` labels, one per package or app touched |

**Labels**

| Label | Meaning |
|---|---|
| `type:story` · `type:bug` · `type:chore` · `type:spike` | Kind of work |
| `status:ready` | Refined, dependencies listed, can be started when unblocked |
| `status:in-progress` | Claimed by a session (see the claim comment) |
| `status:review` | PR open, waiting for the merge |
| `status:blocked` | Waiting for something outside the dependency list (decision, external input) |
| `area:<package>` | `dsl`, `model`, `bpmn`, `engine`, `views`, `diagram-ui`, `workspace`, `mcp`, `api-contract`, `diagnostic-text`, `context-pack`, `i18n`, `web`, `server`, `cli`, `vscode`, `docs`, `infra` |

## Lifecycle

```
status:ready ──claim──► status:in-progress ──PR──► status:review ──merge──► closed
```

### 1. Pick (`/story-next`)

Startable = open, `status:ready`, in the current milestone, and every "Blocked by" issue closed.
Prefer stories whose `area:*` labels don't overlap with stories already `status:in-progress`.

### 2. Claim (`/story-start <n>`)

All sessions act as the same GitHub user, so assignment can't tell them apart. **The branch is the
lock:**

1. `git fetch origin` and check that no remote branch `story/<n>` exists. If one does, the story is
   taken: stop.
2. Create a worktree on a new branch `story/<n>` from `origin/main`:
   `git worktree add ../C4visual-story-<n> -b story/<n> origin/main`
3. In the worktree, make a claim commit with a unique session marker:
   `git commit -s --allow-empty -m "chore: claim #<n> (<session marker>)"`, then
   `git push -u origin story/<n>`. **If the push is rejected, another session won the race:
   remove the worktree and stop.**
4. Update the issue: label `status:ready` → `status:in-progress`, self-assign, and comment
   `Claimed by session <marker>, branch story/<n>`.
5. Run `pnpm install` in the worktree (the pnpm store is shared, so this is fast) and continue
   the work there.

### 3. Work

- Stay inside the story's scope and its `area:*` packages. Anything else becomes a new issue, not
  a drive-by change.
- Commit often with Conventional Commits (`feat(dsl): …`), signed off (`git commit -s`, DCO, CONTRIBUTING.md; the `dco` job checks it on c4visual/c4visual). Push the branch regularly so progress is
  visible and survives a crashed session. A branch push runs no CI: CI starts with the PR,
  or by hand with "Run workflow". The public repository runs it on GitHub-hosted runners;
  the maintainer's private archive runs it on self-hosted runners ([ci-runner.md](ci-runner.md)),
  where a PR whose checks wait for a runner needs `pnpm ci-runner status`.
- `pnpm e2e` and `pnpm docker-smoke` start `compose.yaml` as a compose project with fixed defaults
  (`c4visual-e2e`, image `c4visual:e2e`, port 3998; `c4visual-smoke`, `c4visual:smoke`, 3999).
  Sessions running them at the same time each pass their own `--project`, `--image` and `--port`
  (`pnpm e2e --project c4visual-e2e-<n> --image c4visual:e2e-<n> --port <free port>`), so none
  tears down or rebuilds another's stack. Each run ends, passed or failed, by removing its stack,
  its volumes and the image it built; `--keep-image` leaves the image for a later run with
  `--no-build`. `pnpm e2e` also takes the port below `--port` for its
  mock OIDC provider, and with `--interview-mock` the port above for its stand-in AI.
  `pnpm docker-smoke` then runs the quick start on the same image and port as the compose
  project `<project>-quickstart` (`scripts/quick-start-smoke.mjs`). With `--upgrade-from tested`
  it tests an upgrade instead, as the project `<project>-upgrade`
  ([ci-runner.md](ci-runner.md#the-jobs-docker-and-e2e)).
  `pnpm k8s-smoke` (the Kubernetes base in a kind cluster) defaults to the cluster
  `c4visual-k8s`, image `c4visual:k8s-smoke` and port 3990; a parallel session passes its own
  `--cluster`, `--image` and `--port`.
  `pnpm demo` (`c4visual-demo`) holds ports 4100 and 4101 while it runs, so pick a
  `--port` whose own port and the ones beside it stay clear of them.
- Local tests share one machine with the other sessions and the CI runners: at most one full
  server suite (`pnpm test`, or a turbo run that includes `@c4visual/server`) runs at a time.
  While another session runs one, run only the server test files you changed and leave the rest
  to CI; rerun a timeout seen beside other suites alone before it counts, and never raise a
  timeout for it. Another session's suite shows as a `node` process whose command line runs
  vitest from that session's worktree (`Get-CimInstance Win32_Process -Filter "Name='node.exe'"`).
  CI's `server` jobs do not count toward the one slot, since no session can schedule them, but they
  load the same cores: a timeout seen while they run is also rerun alone. One suite alone keeps
  the CPU at 88 %; two side by side pushed up to 19 tests over their timeouts
  ([measurement](../../apps/server/notes/tests.md)).
- How tests are built and which files a test holds together: [testing.md](testing.md). Allowed
  licences, overrides and what a version bump needs: [dependencies.md](dependencies.md).
- If you learn the story is wrong or blocked: comment on the issue, set `status:blocked`, and stop.
  Don't silently widen the scope.

### 4. Finish (`/story-finish`)

1. Rebase on `origin/main`. Resolve conflicts; for `pnpm-lock.yaml`, take main's version and run
   `pnpm install` again.
2. `pnpm lint && pnpm typecheck && pnpm test` must pass. `pnpm test` takes the one full-suite
   slot (step 3, local tests): while another session's full server suite runs, wait for it, or
   run `pnpm turbo run test --filter="...[origin/main]" --filter="!@c4visual/server"` and only
   the server test files you changed, and leave the full server suite to CI's `server` job.
3. Check the Definition of Done (below) and tick the acceptance criteria in the issue.
4. Push and open a PR titled `<type>(<area>): <summary> (#<n>)` with `Closes #<n>`, using the PR
   template, as a **draft** (`gh pr create --draft`): CI skips drafts. When the work and any review
   round are done, mark it ready (`gh pr ready <n>`), which starts the one CI run. Merge
   `origin/main` into the branch only for a conflict: the PR's run tests the merge with a recent `main`, which
   can be older than the run ([ci-runner.md](ci-runner.md#what-a-pull-request-runs-and-what-main-runs)),
   and the run on `main` after the merge tests the result. When another
   merge since then touched the same screens or files, update the branch first
   (`gh pr update-branch <n>`; re-running the old run tests the old merge again). Wait for the checks with `gh pr checks <n> --watch` (one blocking
   command), not by polling. Label the issue `status:review`, remove `status:in-progress`.
5. **Merge.** A story session stops at an open PR with green CI. The coordinating session reads the PR
   and squash-merges it when all required checks are green, on the owner's standing word, with a
   Conventional Commit subject (`gh pr merge <n> --squash --delete-branch`). The squash also removes the
   claim commit from history. Nobody pushes to `main` directly. The story session answers review comments
   with new commits on the same branch.
   - **What waits for the owner:** releases, tags, ADRs and changes to security or access rights. The PR
     says so in its first lines, and is merged after the owner's yes.
   - **The release pull request:** only the owner merges it, never the coordinating session or a side session, and only after its version is
     published ([release.md](release.md#ordered-release-day-checklist), step 8). It stays a draft until then.
   - **The owner does not review every change personally.** Nothing we publish may say otherwise.
   - **Stacked PRs:** the base PR is merged first. Then the session rebases each child onto
     `main` (`git rebase --onto origin/main <old base head> story/<n>`), retargets it to `main` and
     waits for CI.
6. Once the PR is open and green: `git worktree remove ../C4visual-story-<n>` (the branch stays on
   `origin` for review; a later review round checks it out in a new worktree). The merge
   deletes the branch.

## Measuring workspace test coverage

The **Workspace coverage** workflow runs weekly, on manual dispatch, and for changes to the
reporting workflow or script. Its `workspace-coverage` artifact contains `summary.md` and
`summary.json`. To reproduce the report after a frozen install, run
`node scripts/workspace-coverage.mjs` with `C4V_TEST_DATABASE_URL` pointing to a disposable
PostgreSQL database, as in the server suite. The files are written under `coverage/workspaces/`.

The workflow measures in five parts side by side, about 10 minutes in all: three shares of the server's tests, the web app, and
everything else (`partsOf` in `scripts/workspace-coverage.mjs`; a new workspace falls into the last one). Its job `coverage` then has Vitest merge the
server's shares, writes the one report and compares it once. One after the other they took 39 minutes, 22 of them the server's. When a part
comes near its limit of 45 minutes, split it further there and in the matrix of `coverage.yml`; a test holds both together.

Each workspace's own Vitest suite uses V8 to measure its `src/**/*.{ts,tsx,mjs}`, including files the
suite never loads. Generated directories and TypeScript declarations are excluded. The docs
app has no test suite. Root scripts, browser runs and external child processes are outside
the counts. A cross-package integration test counts only toward the owning suite's measured
sources. The overall percentages divide summed covered counts by summed totals. Inspect
the per-file missed branch outcomes and line numbers for recovery, imports or editor changes.
The ordinary views suite enforces its two-second overview layout budget. The instrumented
run repeats both layouts and checks their geometry and determinism, omitting only that elapsed-time
assertion. The import suite's limit for a PDF page made to cost time is omitted there in the same way,
and the files `*-speed.test.ts`, which check nothing but a time, are left out.

The run then compares each workspace with the committed baseline `scripts/coverage-baseline.json` and
fails on a clear drop: more than one percentage point and more than five lines or branches. It also fails for a workspace without
a baseline, so that a new one gets its own
(`node scripts/coverage-baseline.mjs`). Pull requests have no such gate. When the run fails, look at
the workspace's uncovered branches in `summary.md` and add the missing tests. If the lower number is
right, for example after a well-covered part was removed, unpack the run's artifact into
`coverage/workspaces/`, run `node scripts/coverage-baseline.mjs --update` and say why in the pull
request. For a new workspace, and now and then to raise the baseline, run it with `--raise` instead: that takes only what is
higher or new, from a run on `main`.

## Shared files (conflict hot spots)

Many stories touch the same few files. Rules:

| File | Rule |
|---|---|
| Root `CLAUDE.md` | Only change it if the story changes a convention or a command; keep edits small and local, detail goes to the document that owns it (`scripts/claude-md.test.mjs` limits its size) |
| `docs/reference/language-specification.md` | Only the story that owns a language change edits the relevant section |
| `examples/muster-fertigung/**` | Additions only, plus updating the expected diagnostics list; rebase right before the PR |
| `packages/i18n` resources | Add keys in sorted position; never reformat files |
| Diagnostic codes `C4V-*` | The code is **reserved in the issue** when the story is refined, so two stories never pick the same number |
| ADR numbers | Take the next free number on `main` at PR time; renumber on rebase if someone was faster |
| `pnpm-lock.yaml` | Never hand-edit; regenerate after rebase |
| `apps/server/drizzle` migrations | Never edit a committed migration. The journal's entries stay strictly increasing in `idx` and `when`: after a rebase onto a `main` that gained a migration, delete your own and generate it again (`pnpm --filter @c4visual/server db:generate`), then add its `when` and hash to `apps/server/test/migration-hashes.json`. A committed entry's `when` never changes either (the downgrade guard refuses installs that applied it); installs skip a migration that sorts before their last applied one (`test/migration-journal.test.ts`) |

## Definition of Ready

- Problem and outcome described; acceptance criteria are testable.
- `area:*` labels set; "Blocked by" list complete; milestone set.
- Shared files the story will touch are named; diagnostic codes reserved if needed.
- Small enough for one PR (rule of thumb: one session, at most one or two packages).

## Definition of Done

- Acceptance criteria met and ticked; tests cover them.
- `pnpm lint`, `pnpm typecheck`, `pnpm test` pass (beside another full server suite, as step 4.2
  says).
- Spec, example workspace, i18n (de + en) and the package's `notes/` (and its short `CLAUDE.md` for
  a package-wide rule only) updated where affected.
- A change that a user or an operator notices has its entry under Unreleased in
  [CHANGELOG.md](../../CHANGELOG.md); a migration, a changed variable, another PostgreSQL image or a manual
  step also corrects the four upgrade notes there ([release notes](release.md#release-notes)).
- No ADR contradicted; new decisions recorded as ADRs.
- PR links the issue with `Closes #<n>`.
