# ADR-0020: CI on self-hosted Docker runners while the repository is private

- **Status:** Accepted
- **Date:** 2026-11-05

## Context

The repository is private until a public release (ADR-0014 assumes it public). For private
repositories GitHub's standard Linux runner has 2 vCPUs, and every minute counts against the
account's included usage (GitHub Free: $12 a month, about 2,000 minutes at $0.006). With parallel
story sessions, CI ran 488 times in two days at about 8.3 billable minutes per run, and the slow
runner forced workarounds: `--concurrency=2` for the tests and building the Docker image
once per run and moving it through the Actions cache.

The dev machine (i9-13900K, 32 threads, 128 GB) runs the `verify` job in under a minute against
3.5-4 minutes on GitHub (tests 16 s against about 190 s). Self-hosted runner minutes are free
(GitHub announced a $0.002/min charge for March 2026 and postponed it).

## Decision

- **CI runs on self-hosted runners** in Docker on the maintainer's machine: `.github/runner/` (image,
  compose stack), managed with `pnpm ci-runner up|status|down|remove`
  ([docs/process/ci-runner.md](../process/ci-runner.md)). Four runners, each with its own Docker
  daemon (`docker:dind`) and persistent caches. Every job asks for `[self-hosted, c4visual]`
  (since 2026-12-01 through the variable `CI_RUNNER`, see the update below).
- **CI runs once per commit:** for pull requests, for pushes to `main` and by hand
  (`workflow_dispatch`), no longer for every branch push next to its PR.
- The workarounds for the 2-vCPU runner go: `Test` runs `pnpm test`, and the jobs `docker` and
  `e2e` build the image themselves with the runner's warm layer cache (a separate image job would upload a tarball over the home uplink instead).
- **Only while the repository is private.** Before it goes public, CI moves back to GitHub-hosted
  runners and the self-hosted runners are removed: on a public repository anyone's pull request
  would run code on this machine, and GitHub-hosted runners are free there with 4 vCPUs.

## Consequences

- CI is about four times faster and costs no Actions minutes; jobs keep caches between runs.
- CI depends on the maintainer's machine: while it is off, jobs wait in the queue. Falling back is a PR
  that sets `runs-on: ubuntu-latest` again (its own CI then runs on GitHub's runners).
- Tests now run beside up to three other jobs on one machine; they must still finish well inside
  their timeouts ([testing.md](../process/testing.md#rules)).
- The runner image must follow Playwright upgrades (`pnpm ci-runner up` rebuilds it).
- Licenses: `actions/runner` is MIT, the Docker images Apache-2.0; as development infrastructure
  they are outside ADR-0014's dependency policy and the image's third-party notices.

## Alternatives considered

- **Stay on GitHub-hosted runners and pay for minutes:** slower (2 vCPUs) and, at the observed
  pace, roughly $360 a month.
- **Larger GitHub-hosted runners:** need a paid plan and cost more per minute.
- **One shared Docker daemon for all runners** (socket mount): parallel jobs would collide on the
  compose project names, ports and image tags of `docker-smoke`/`e2e`, and the socket gives jobs
  root on the Docker host.
- **Ephemeral runners** (a fresh container per job): cleaner state, but no caches between jobs and
  a token from the API for every job.


## Update 2026-11-15: release preparation

Owner-created `v*` tags trigger no CI run of their own (update 2026-12-27). Ordinary branch
pushes do not add duplicate runs either. The separate release workflow runs on those tag pushes
and by manual dispatch; a manual release run always rehearses without a login at ghcr.io, publication,
OIDC or signing, even when the selected ref is an existing tag (what it publishes to instead: update
2026-12-28). Its two jobs use the private
self-hosted runners until the owner performs the all-workflow hosted-runner move. The release
preparation changes neither repository visibility nor the current pre-release merge policy.

## Update 2026-12-01: the public repository runs on GitHub-hosted runners

The maintainer decided to publish C4visual in a new public repository,
`c4visual/c4visual`, with fresh history. **The public repository runs on GitHub-hosted runners
only**, as the decision above requires: no outside pull request runs code on the maintainer's
machine. The private repository keeps its self-hosted runners.

One set of workflows serves both. Every Linux job of `ci.yml`, `images.yml` and `release.yml`
takes its runner from the repository variable `CI_RUNNER`: `[self-hosted, c4visual]` when it is
`self-hosted`, `ubuntu-latest` otherwise. The private repository sets it
(`gh variable set CI_RUNNER --body self-hosted`); the public repository and forks leave it unset.
On hosted runners `e2e` installs Chromium's system packages, the weekly scan reaches the Docker
daemon through its socket, and a job `windows` (`windows-latest`) checks the generated code and
the script tests. The job `dco` checks the sign-off of a pull request's commits only there, too. Falling back from the self-hosted runners is now unsetting the variable,
not a pull request ([ci-runner.md](../process/ci-runner.md), "When CI doesn't start"). A measured hosted run of every workflow belongs to the first runs of
the public repository.

## Update 2026-12-24: one job on GitHub's arm64 runner

`images.yml` gained the job `arm64`, which starts the image on a native arm64 machine
(`ubuntu-24.04-arm`). It is the one Linux job that does not follow `CI_RUNNER`: the self-hosted
runners are amd64, so the job exists only on `c4visual/c4visual` and is skipped elsewhere. A release
needs it green (`REQUIRED_IMAGES` in `scripts/release.mjs`); releases come from the public
repository only. The job `windows` now also runs the command line's tests.

## Update 2026-12-27: a release tag starts no CI run

A `v*` tag no longer starts CI. The release requires a finished green run on exactly the tagged commit
(`preflight` in `scripts/release.mjs`), which is the run on `main` from before the tag, or one started by
hand on that commit. The run a tag started was never waited for: it cost a second full run and could only turn red after the publication.

## Update 2026-12-28: a manual release run rehearses the publisher

A manual release run used to skip every publishing step. It now runs them against a throwaway registry on its
job's loopback address, without signatures and without a GitHub release (issue #647,
[release.md](../process/release.md#what-the-dry-run-covers-of-the-publisher)). It still reaches ghcr.io with no
login and no write.
