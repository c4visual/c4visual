#!/usr/bin/env bash
# Runs before every job (ACTIONS_RUNNER_HOOK_JOB_STARTED). This runner's Docker daemon serves only
# this runner, one job at a time, so anything still there is left over from a cancelled job (a
# compose stack of docker-smoke or e2e, with its volumes, or the postgres service container of
# verify): remove it, so every job starts clean. The runner calls this hook before it initializes
# the job's own service containers, so verify's fresh postgres service is never removed here.
# Images and the build cache stay. Never fails the job.
set -uo pipefail

containers=$(docker ps --all --quiet 2>/dev/null)
if [[ -n "$containers" ]]; then
  echo "Removing containers left over from an earlier job"
  # shellcheck disable=SC2086 # one id per word
  docker rm --force --volumes $containers >/dev/null
fi
docker volume prune --all --force >/dev/null 2>&1
docker network prune --force >/dev/null 2>&1
exit 0
