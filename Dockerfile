# C4visual: one image with the API server, the web app (SPA) and the MCP endpoint, plus git
# (ADR-0001, overview §9). The reference deployment is compose.yaml; see
# docs/operate/install.md.
#
#   docker compose build                     (or: docker build -t c4visual:local .)
#
# A second, optional image comes from the same file: the knowledge container (ADR-0053), which reads files and
# pages from outside. It has a stage of its own; without a target the build gives the server.
#
#   docker build --target knowledge -t c4visual-knowledge:local .
#
# Stages: `build` installs the workspace with pnpm (corepack), bundles apps/web and apps/server,
# builds the documentation site (apps/docs) for /help and writes the third-party notices; `runtime`
# is Node 24 + git with the bundles, the help and the git hooks only, run as the unprivileged
# `node` user. `knowledge` is Node 24 with the bundles of the knowledge container, its search model and
# the library that runs it.

# All stages start from `base`: Node 24 on Debian trixie, pinned by digest, so every build
# gets the same base image. Dependabot (.github/dependabot.yml, `docker`) proposes the new digest
# when the tag is rebuilt with Debian or Node fixes; majors are bumped by hand
# (docs/operate/upgrade.md). The E2E's mock images (apps/web/e2e/compose.*.yaml)
# and the CI runner (.github/runner/Dockerfile) use the same tag.
FROM node:24-trixie-slim@sha256:fc3d17e5f2086c620cceb5410af6a7b1e44e6e3079865fbd991101784c896fe6 AS base

FROM base AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
    CI=true
RUN corepack enable
WORKDIR /src

# Dependencies first: this layer is reused while the lockfile is unchanged. `pnpm fetch` needs the
# files of pnpm-workspace.yaml's patchedDependencies (patches/) too. It is this
# stage's only download (corepack fetches pnpm here, `pnpm install` below is offline). Behind a proxy that
# inspects TLS, the company CA (PEM) comes in as the optional build secret `company_ca`
# (docs/operate/install.md, "Behind a TLS-inspecting proxy"): Node trusts it for this one
# step. A secret is mounted for the step only, so no layer, cache or stage keeps it, and the
# runtime image never sees it; without the secret the step runs as before.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches/ ./patches/
RUN --mount=type=cache,id=c4visual-pnpm-store,target=/pnpm-store \
    --mount=type=secret,id=company_ca,required=false \
    if [ -s /run/secrets/company_ca ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/company_ca; fi \
 && pnpm fetch --frozen-lockfile --store-dir /pnpm-store

COPY . .
RUN --mount=type=cache,id=c4visual-pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm-store

# The bundles: apps/web/dist (index.html, assets/) and apps/server/dist (server.mjs,
# compile-worker.mjs, import-worker.mjs, page-worker.mjs, vector-worker.mjs, hash-password.mjs, support.mjs, git-hook.mjs, drizzle/), and the
# documentation site in apps/docs/dist/site, built for /help (the in-app help; its manifest lists
# the files the server serves, and its Changelog page includes the root CHANGELOG.md, which
# `COPY . .` brings along).
# Then the licenses of every package they include: the help's from the modules of its browser
# bundle (apps/docs/dist/modules.json).
RUN pnpm --filter @c4visual/web --filter @c4visual/server build \
 && C4V_DOCS_BASE=/help/ pnpm --filter c4visual-docs build \
 && pnpm third-party-notices --out /src/THIRD-PARTY-NOTICES.txt --sbom /src/c4visual.cdx.json \
      --modules apps/docs/dist/modules.json

# The knowledge container's program, with the notices and the list of components of what is in it.
RUN pnpm --filter @c4visual/knowledge build
# The library that runs its search model is native and cannot be bundled: the files for this processor, and nothing of what its
# installation needs.
RUN set -eu; \
    from="$(realpath apps/knowledge/node_modules/onnxruntime-node)"; \
    to=/src/apps/knowledge/native/node_modules; \
    native="bin/napi-v6/linux/$(node -p process.arch)"; \
    mkdir -p "$to/onnxruntime-node/$native"; \
    cp -R "$from/package.json" "$from/dist" "$to/onnxruntime-node/"; \
    cp "$from/$native"/* "$to/onnxruntime-node/$native/"; \
    cp -RL "$(dirname "$from")/onnxruntime-common" "$to/onnxruntime-common"

# git runs the hooks' wrappers with sh: LF only (.gitattributes). A build context with CRLF copies
# would refuse every push in the image, so the build stops here instead.
RUN if grep -l "$(printf '\r')" apps/server/git-hooks/*; then \
      echo "apps/server/git-hooks: the files above need LF line endings" >&2; exit 1; \
    fi


# The search model of the knowledge container (ADR-0053 §11), from a release of this repository, `search-model-1`: what counts
# are the checksums here. Rights and times are fixed, so every build makes the same layer.
FROM base AS search-model
ADD --chmod=644 --checksum=sha256:03d923bb1850ebdccb068e2f3abd8aa43fe81c50d07d037ef103fe3d0fb78e3b \
    https://github.com/c4visual/c4visual/releases/download/search-model-1/snowflake-arctic-embed-m-v2.0-int8.onnx \
    /files/model.onnx
ADD --chmod=644 --checksum=sha256:f1cc44ad7faaeec47241864835473fd5403f2da94673f3f764a77ebcb0a803ec \
    https://github.com/c4visual/c4visual/releases/download/search-model-1/snowflake-arctic-embed-m-v2.0-tokenizer.json \
    /files/tokenizer.json
RUN mkdir -p /image/app/model \
 && mv /files/* /image/app/model/ \
 && chmod 755 /image/app /image/app/model \
 && find /image -exec touch --date=@0 {} +


# The knowledge container (ADR-0053): no git, no web app, no database code, no port and no volume. Before `runtime`,
# which stays the last stage: a build without a target gives the server.
FROM base AS knowledge
# First and with `--link`: its layer stays the same, so a new version of the image does not bring these 330 MB again.
COPY --link --from=search-model /image/ /
ARG C4V_VERSION=dev
ARG C4V_COMMIT
ENV C4V_VERSION=${C4V_VERSION} \
    C4V_COMMIT=${C4V_COMMIT}
LABEL org.opencontainers.image.title="C4visual knowledge container" \
      org.opencontainers.image.description="Optional second container of C4visual: reads documentation from outside, without access to its data" \
      org.opencontainers.image.source="https://github.com/c4visual/c4visual" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${C4V_VERSION}" \
      org.opencontainers.image.revision="${C4V_COMMIT}"

# As `runtime`: Debian's security updates, and none of the package managers.
RUN apt-get update \
 && apt-get upgrade -y \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg

ENV NODE_ENV=production
WORKDIR /app
# Owned by root and read-only for the program, which writes to /tmp only.
COPY --from=build /src/apps/knowledge/native/ ./
COPY --from=build /src/apps/knowledge/licences/ ./licences/
COPY --from=build /src/apps/knowledge/dist/ /src/LICENSE ./
USER node
# Whether its work goes on; it asks nobody, so a server that is away does not make it unhealthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 CMD ["node", "health.mjs"]
# A process that reads a hostile file must not be able to open the debugger of the program and ask it for the credential.
CMD ["node", "--disable-sigusr1", "knowledge.mjs"]


FROM base AS runtime
ARG C4V_VERSION=dev
ARG C4V_COMMIT
ENV C4V_VERSION=${C4V_VERSION} \
    C4V_COMMIT=${C4V_COMMIT}
LABEL org.opencontainers.image.title="C4visual" \
      org.opencontainers.image.description="Company architecture maps for manufacturing SMEs: server, web app and MCP endpoint" \
      org.opencontainers.image.source="https://github.com/c4visual/c4visual" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="${C4V_VERSION}" \
      org.opencontainers.image.revision="${C4V_COMMIT}"

# git (>= 2.38) for the company repository; ca-certificates so the push mirror (ADR-0031) verifies
# https to public git hosts (the slim image has none). npm, npx, corepack and yarn are not needed
# at runtime. Debian security updates also refresh base packages when the upstream Node tag
# has not been rebuilt yet; use --no-cache for the scheduled security rebuild.
RUN apt-get update \
 && apt-get upgrade -y \
 && apt-get install -y --no-install-recommends ca-certificates git \
 && rm -rf /var/lib/apt/lists/* \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /usr/local/bin/yarn /usr/local/bin/yarnpkg \
 && mkdir -p /data/repo \
 && chown -R node:node /data

ENV NODE_ENV=production \
    C4V_HOST=0.0.0.0 \
    C4V_PORT=3000 \
    C4V_REPO_PATH=/data/repo \
    C4V_WEB_DIR=/app/web \
    C4V_DEMO_DIR=/app/demo/demo-company-layer

WORKDIR /app
# Owned by root and read-only for the server: only /data/repo is written. The git hooks (ADR-0024):
# receive-pack runs the wrappers in /app/git-hooks (core.hooksPath; mode 755 also from a Windows
# build context), and they run /app/git-hook.mjs beside server.mjs; each push's socket is in /tmp.
COPY --from=build /src/apps/server/dist/ ./
COPY --from=build --chmod=755 /src/apps/server/git-hooks/ ./git-hooks/
COPY --from=build /src/apps/web/dist/ ./web/
COPY --from=build /src/apps/docs/dist/site/ ./web/help/
# The demo company: its workspace and the demo layer on top of it, side by side as in the
# repository (the layer's demo.json names ../demo-company). "Beispielunternehmen laden"
# (POST /api/v1/admin/demo) reads them from C4V_DEMO_DIR.
COPY --from=build /src/examples/demo-company/ ./demo/demo-company/
COPY --from=build /src/examples/demo-company-layer/ ./demo/demo-company-layer/
COPY --from=build /src/THIRD-PARTY-NOTICES.txt /src/LICENSE /src/c4visual.cdx.json ./
COPY --from=build /src/THIRD-PARTY-NOTICES.txt ./web/THIRD-PARTY-NOTICES.txt
COPY --from=build /src/LICENSE ./web/LICENSE.txt

USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.C4V_PORT}/api/v1/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "server.mjs"]
