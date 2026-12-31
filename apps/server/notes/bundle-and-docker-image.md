# Bundle and Docker image

- **`pnpm build`** (`vite.config.ts`, the CLI's approach): Vite's SSR build (Rolldown), every
  dependency inlined, Node built-ins imported, no code splitting, not minified, `envDir: false`
  (a local `.env` never reaches a build). `dist/server.mjs` (entry `src/main.ts`) plus
  `dist/drizzle/` and `dist/git-hook.mjs` (copied unchanged by the
  `c4visual:copy-runtime-files` plugin), then
  `dist/hash-password.mjs` (`vite build --mode hash-password`, entry `src/cli/hash-password.ts`),
  `dist/support.mjs` (`vite build --mode support`, entry `src/cli/support.ts`, ADR-0056),
  `dist/compile-worker.mjs` (`vite build --mode compile-worker`, entry
  `src/model/compile-worker.ts`; `server.mjs` starts it by the name `COMPILE_WORKER_BUNDLE`)
  `dist/import-worker.mjs` (`vite build --mode import-worker`, entry
  `src/write/import-worker.ts`; started by the name `IMPORT_WORKER_BUNDLE`)
  `dist/page-worker.mjs` (`vite build --mode page-worker`, entry `src/knowledge/page-worker.ts`; `PAGE_WORKER_BUNDLE`)
  and `dist/vector-worker.mjs` (`vite build --mode vector-worker`, entry `src/search/vector-worker.ts`; `VECTOR_WORKER_BUNDLE`).
  One file per entry keeps the engine version's bundle hash (of `compile-worker.mjs`) covering
  the whole compiler. Exports `BUNDLE_FILE`, `COMPILE_WORKER_FILE`, `IMPORT_WORKER_FILE`,
  `HASH_PASSWORD_FILE`, `GIT_HOOK_SCRIPT_FILE`, `MIGRATIONS_DIR`, `HASH_PASSWORD_MODE`,
  `COMPILE_WORKER_MODE`, `IMPORT_WORKER_MODE`, `PAGE_WORKER_FILE`, `PAGE_WORKER_MODE`, `VECTOR_WORKER_FILE`, `VECTOR_WORKER_MODE`.
- **Image** (root `Dockerfile`, ADR-0001): build stage = `pnpm install --frozen-lockfile`, the web
  and server builds and `pnpm third-party-notices`; both start from the stage `base`
  (`node:24-trixie-slim`, pinned by digest); runtime = `base` + git (no
  npm, corepack or yarn), user `node`, `WORKDIR /app`: `server.mjs`, `compile-worker.mjs`,
  `import-worker.mjs`, `page-worker.mjs`, `hash-password.mjs`, `support.mjs`, `git-hook.mjs`, `git-hooks/` (mode 755), `drizzle/`, `web/` (the SPA),
  `demo/demo-company/` and `demo/demo-company-layer/` (the demo company, side by
  side as in the repository), `THIRD-PARTY-NOTICES.txt`, `LICENSE`. It sets
  `C4V_HOST=0.0.0.0`, `C4V_PORT=3000`, `C4V_REPO_PATH=/data/repo`, `C4V_WEB_DIR=/app/web`,
  `C4V_DEMO_DIR=/app/demo/demo-company-layer`, `NODE_ENV=production`; healthcheck
  `GET /api/v1/health` every 30 s (the route logs at `warn`, so the probe adds no request logs).
  `CMD ["node", "server.mjs"]`.
- **Deployment** (root `compose.yaml`, root `.env.example`, docs/operate/install.md): the
  app service passes every other server variable from `.env` by name; `DATABASE_URL` is built
  from `POSTGRES_PASSWORD`. **A new env variable** goes into `src/config.ts`,
  `apps/server/.env.example`, the `environment:` of `compose.yaml` and the root `.env.example`
  (or the image's `ENV` if the image fixes it); `scripts/deployment.test.mjs` fails otherwise.
  The one exception is a variable only the quick start sets (`QUICK_START_ONLY` there:
  `C4V_QUICKSTART_LOGINS`): `src/config.ts`, `apps/server/.env.example` (commented out)
  and the `environment:` of `compose.quickstart.yaml`'s c4visual service, never `compose.yaml`,
  the root `.env.example` or the image.
- `pnpm docker-smoke` (root, `scripts/docker-smoke.mjs`, CI job `docker`) builds the image and
  checks the running stack, a PostgreSQL restart under it, a git clone, push and fetch with an API token, backup and restore
  included. `--upgrade-from previous` fills the last released image and starts the new one on its
  volumes (the same CI job; docs/process/ci-runner.md): a migration, or a change to how a stored
  interview, report or proposal is read, runs it before the pull request. It runs the host's git (no system or global config, the token in an
  `http.extraHeader`).
