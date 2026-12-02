# syntax=docker/dockerfile:1
#
# The self-hosted GitHub Actions runner of C4visual's CI (ADR-0020, docs/process/ci-runner.md):
# the official runner image (Ubuntu 24.04, git, sudo, Docker CLI and buildx) plus
# - the Docker Compose plugin: scripts/docker-smoke.mjs and scripts/e2e.mjs start compose.yaml;
# - the system packages Chromium needs, so the job `e2e` installs only the browser, into the
#   runner's cache volume, instead of running `playwright install --with-deps` (apt) every time.
# Built by `pnpm ci-runner up`; compose.yaml next to this file runs four of these, each next to
# its own Docker daemon.

ARG RUNNER_VERSION=2.338.2
ARG DOCKER_VERSION=29
ARG NODE_IMAGE=node:24-trixie-slim

FROM docker:${DOCKER_VERSION}-cli AS docker-cli
FROM ${NODE_IMAGE} AS node

FROM ghcr.io/actions/actions-runner:${RUNNER_VERSION}
USER root

COPY --from=docker-cli /usr/local/libexec/docker/cli-plugins/docker-compose \
     /usr/local/lib/docker/cli-plugins/docker-compose

# PLAYWRIGHT_VERSION is apps/web's @playwright/test; `pnpm ci-runner up` passes it, so a Playwright
# upgrade rebuilds this layer. Node is borrowed from the node image for this step only: jobs get
# theirs from actions/setup-node.
ARG PLAYWRIGHT_VERSION
RUN --mount=from=node,source=/usr/local,target=/opt/node \
    test -n "${PLAYWRIGHT_VERSION}" || { echo "PLAYWRIGHT_VERSION is not set (use pnpm ci-runner up)"; exit 1; }; \
    DEBIAN_FRONTEND=noninteractive PATH="/opt/node/bin:${PATH}" \
      npx --yes "playwright@${PLAYWRIGHT_VERSION}" install-deps chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

# The scripts of this directory (CRs dropped in case a Windows checkout added them), and the mount
# points of the runner's volumes, owned by the runner user so the volumes start out writable.
COPY --chmod=755 entrypoint.sh job-started.sh job-completed.sh /opt/c4visual-runner/
RUN sed -i 's/\r$//' /opt/c4visual-runner/*.sh \
 && mkdir -p /home/runner/_work /home/runner/.cache /runner-state \
 && chown runner /home/runner/_work /home/runner/.cache /runner-state

# The runner's Docker daemon listens on 127.0.0.1 of the network namespace both containers share.
ENV DOCKER_HOST=tcp://127.0.0.1:2375 \
    ACTIONS_RUNNER_HOOK_JOB_STARTED=/opt/c4visual-runner/job-started.sh \
    ACTIONS_RUNNER_HOOK_JOB_COMPLETED=/opt/c4visual-runner/job-completed.sh

USER runner
WORKDIR /home/runner
ENTRYPOINT ["/opt/c4visual-runner/entrypoint.sh"]
