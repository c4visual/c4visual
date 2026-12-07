#!/usr/bin/env bash
# Starts this runner (ADR-0020, docs/process/ci-runner.md). Its registration with the repository
# (.runner, .credentials, .credentials_rsaparams) lives in the volume /runner-state, so a
# restarted or recreated container comes back as the same runner. Without one, the runner waits
# for `pnpm ci-runner up` to drop a registration token into /runner-state/token, registers and
# keeps the registration. The token never becomes part of the container's configuration.
set -euo pipefail

state=/runner-state
files=(.runner .credentials .credentials_rsaparams)
cd /home/runner

if [[ ! -f "$state/.runner" ]]; then
  echo "Not registered yet: waiting for a registration token from pnpm ci-runner up ..."
  until [[ -s "$state/token" ]]; do sleep 2; done
  token=$(<"$state/token")
  rm -f "$state/token"
  # A container that was registered before still holds that registration here (a stop and start
  # keeps it), and config.sh refuses a directory that is already configured.
  rm -f "${files[@]}"
  ./config.sh --unattended --replace \
    --url "$RUNNER_URL" --token "$token" \
    --name "$RUNNER_NAME" --labels "$RUNNER_LABELS" --work /home/runner/_work
  cp "${files[@]}" "$state/"
else
  cp "${files[@]/#/$state/}" .
fi

exec ./run.sh
