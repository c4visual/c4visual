#!/usr/bin/env bash
# Runs after every job (ACTIONS_RUNNER_HOOK_JOB_COMPLETED): drops the images a rebuild left
# untagged and cuts the build cache back to 15 GB, least recently used entries first, so
# the daemon's volume doesn't grow without bound. The same size as the daemon's own garbage
# collection (compose.yaml, configs.daemon) and the last step of ci.yml's jobs docker, e2e and
# kubernetes; this hook also covers the jobs without that step (the weekly image scan). Never
# fails the job.
set -uo pipefail

docker image prune --force >/dev/null 2>&1
docker builder prune --force --reserved-space 15GB >/dev/null 2>&1
exit 0
