# Testing

> **For contributors:** an internal project record. User docs start at the [docs index](../README.md).

How the tests are built, what each task depends on, and which test holds which files together. How
to run them beside other sessions is in [workflow.md](workflow.md#3-work); what CI runs, and where, is
in [ci-runner.md](ci-runner.md). Package-specific test rules live in each package's `CLAUDE.md` and
its `notes/tests.md`.

## Rules

- Vitest in every package, Playwright E2E for `apps/web`. Tests live in `<pkg>/test/*.test.ts`.
- **Rules get focused unit tests with tiny fixtures**, one test file per rule.
- **Git code runs against real temporary repositories**, never the developer's repos.
- **Time:** every test finishes well inside its timeout, also when other jobs run beside it. A slow
  test does less work (lay out or boot once per file, one case per view); it never gets a higher
  timeout. A timeout seen beside other suites or CI jobs is rerun alone before it counts.
  **What may have a time of its own in the server's tests** is set before the test is slow, not when it fails: `UPLOAD_TIMEOUT` (15 s) for server
  tests whose steps each commit, merge or push through git, `EXAMPLE_UPLOAD_TIMEOUT` (30 s) for one that writes the example many
  times over or once in full, and a number of its own for a test of speed with a large
  workspace or of the built bundle. A file sets it for all its tests
  (`vi.setConfig`) only when most of them commit. Every other server test has Vitest's 5 seconds. CI takes three to four times as long
  as a fast machine, so aim at one second.
- **A test proves the branch it names:** it fails once the rule is taken out. Look at least once.
- **One full server suite at a time** on one machine; beside another, a session runs only the server
  test files it changed ([workflow.md](workflow.md#3-work)).

## Fixtures

- `examples/muster-fertigung` is the **golden fixture**: the engine compiles it with exactly the
  expected diagnostics listed in its README. Extend it in the same change as any new language feature.
- `examples/demo-company` is the larger demo company everyone sees. It compiles with exactly its
  README's expected diagnostics (`packages/engine/test/demo-layer.test.ts`); a rule change that moves
  one of its findings updates that README in the same change.
- `examples/skill-cases` lies over the demo company for the twelve cases of the ready-made skills ([skill-cases.md](skill-cases.md)); `packages/engine/test/skill-cases.test.ts`
  keeps the findings and the step they speak of.
- `apps/cli/test/tutorial.test.ts` replays [docs/model/tutorial.md](../model/tutorial.md) (every
  command's output, file by file onto `examples/tutorial`): change them together.
- The spec's examples compile with zero diagnostics: `packages/engine/test/spec-example.test.ts` (§17),
  `spec-example-1-2.test.ts` (§18), `spec-example-1-3.test.ts` and `spec-example-1-4.test.ts` (§19),
  `spec-example-1-5.test.ts` (§20) and `spec-example-1-6.test.ts` (§21). A language change that adds a
  finding there updates that section in the same change. `packages/context-pack/test/spec-example-dbt.test.ts` checks §18's dbt
  sentence. The spec is a test input of both packages.

## Task inputs and the task graph (Turborepo)

- `test` inputs include `$TURBO_ROOT$/examples/**` (root `turbo.json`), so example edits rerun tests.
  A package `turbo.json` that sets its own `test.inputs` replaces that list: keep `$TURBO_DEFAULT$`.
- A test that reads a file outside its package and its dependencies names it in the package's
  `turbo.json` (`packages/i18n/turbo.json`: `docs/reference/glossary.md`), never a file of an app. A
  pull request that changes such a file then runs that package's tests in CI
  (`scripts/ci-scope.mjs`); a file the root `turbo.json` names (`examples/**`) runs the full suite.
- `test`, `typecheck` and `build` depend on `transit`, a no-op task (no package has the script) that
  depends on its package's `generate` and on `^transit`. The chain runs through every internal
  dependency, also through packages without a `generate` script (engine, mcp), so a task waits for
  every `generate` it reaches (`@c4visual/dsl#generate` for cli, mcp, server, web, …) and its hash
  changes with any direct or transitive internal dependency. Add no per-package
  `@c4visual/dsl#generate` dependencies: `scripts/turbo-graph.test.mjs` checks the graph with
  `turbo run … --dry=json`.
- A `generate` script that writes committed files ends with
  `node ../../scripts/normalize-eol.mjs <out dir>`, because generators write CRLF on Windows.
- Biome's `noUndeclaredEnvVars` warns on `process.env.NAME`: pass `process.env` on as a whole, as
  `scripts/e2e.mjs` does. Biome leaves out `pnpm-workspace.yaml`, because pnpm rewrites it.

## Files that change together

Tests in `scripts/` (and a few in packages) hold files together that no compiler connects. Change
the files of a row in one pull request. A test of a single script has no row.

| Test | Holds together |
|---|---|
| `scripts/claude-md.test.mjs` | The root `CLAUDE.md`: its size and that of every package's and app's `CLAUDE.md`, one short row per ADR, the architecture map's `packages/mcp ──► packages/api-contract` line, no accepted ADR marked proposed, the `--project`, `--image` and `--port` options in Commands; the matching bullet in [workflow.md](workflow.md) with the `DEFAULTS` of `scripts/e2e.mjs` and `scripts/docker-smoke.mjs` |
| `scripts/tracked-files.test.mjs` | `.gitignore` and everything git tracks: no report of a test run, and no path of a home folder in a JSON file |
| `scripts/architecture.test.mjs` (rules in `scripts/architecture.mjs`) | The sources and the root `CLAUDE.md`'s package table and list of isomorphic packages, see [below](#the-architecture-check) |
| `scripts/ci.test.mjs`, `scripts/e2e.test.mjs`, `scripts/ci-runner.test.mjs` | Lines of `.github/workflows/ci.yml` and `.github/runner/compose.yaml`; that CI's two halves of the server's tests run every file of `apps/server/test` exactly once ([ci-runner.md](ci-runner.md#the-job-server-and-the-test-caps)); the 15 GB of build cache in its four places ([Disk space](ci-runner.md#disk-space)) |
| `scripts/base-images.test.mjs` | Every image and action pin: the Dockerfile's `FROM`, `compose.yaml`'s and the Kubernetes base's postgres digest (the same), the kustomize and kubeconform images, the majors of the tag-only images (`compose.dev.yaml`, `ci.yml`'s service, the E2E mocks, the runner, `.node-version`), every workflow's actions (commit SHA with a version comment, one version of each), `release.yml`'s QEMU and BuildKit images; also Dependabot's `docker` and `docker-compose` entries and its cooldown, the steps of `images.yml` and the runner daemon's `127.0.0.1:2375` in `.github/runner/compose.yaml` (the scan's `DOCKER_HOST`) |
| `scripts/quick-start.test.mjs` | [quick-start.md](../getting-started/quick-start.md), `compose.quickstart.yaml` (the commands' file and services, 127.0.0.1, no required variable, the image's command, `compose.yaml`'s PostgreSQL digest, image and hardening, the build from a checkout with `compose.build.yaml`), `compose.quickstart.knowledge.yaml` (`compose.yaml`'s hardening and networks, the credential in a volume of its own) with its section in [knowledge-container.md](../operate/knowledge-container.md#quick-start) in both languages, and the README's quick start section |
| `scripts/version.test.mjs` | The root version, every manifest's, the `CHANGELOG.md` heading and the default image tag `ghcr.io/c4visual/c4visual:<root version>` of `compose.yaml`, `compose.quickstart.yaml` and the Kubernetes base; the knowledge container's of `compose.yaml`, `compose.quickstart.knowledge.yaml` and its Kubernetes component |
| `scripts/kubernetes.test.mjs` | `deploy/kubernetes/base`, the component of the knowledge container, `compose.yaml` and `.env.example` (the ConfigMap's and Secret's keys, the hardening, one replica): a new deployment variable adds its key to `config.env` or `secret.example.yaml` |
| `scripts/docs.test.mjs` | The documentation, see [below](#the-documentation-check) |
| `scripts/docs-labels.test.mjs` | The UI labels the guides name („…“, in the reader guides bold; `docs/getting-started`, `docs/use`, `docs/de` and some pages of `docs/model` and `docs/operate`) and `ui.json` and `enums.json` of `packages/i18n`: a renamed label changes the guides that name it, in both languages |
| `scripts/guides.test.mjs` | Each German guide below `docs/de/` and the sections of its English page; the README's "Start here" entries for the bilingual guides |
| `scripts/deployment.test.mjs` | The server's variables (`apps/server/src/config.ts`), `compose.yaml`, the Dockerfile, the root `.env.example` and `apps/server/.env.example`; the backup, install and proxy examples in `docs/operate/` with the server's limits and security headers |
| `scripts/customization-doc.test.mjs`, `scripts/sign-in-doc.test.mjs`, `scripts/backup-procedure.test.mjs` | [customization.md](../operate/customization.md) with the branding code and its variables; [sign-in.md](../operate/sign-in.md) with the reference workspace's departments; the commands of the English and German backup guide |
| `scripts/demo.test.mjs` | The demo's users, refs and seeded proposals (`scripts/demo.mjs`) and the tour in both languages; the README, the root `CLAUDE.md` and [demo.md](../operate/demo.md), which name `pnpm demo` |
| `scripts/export-tokens.test.mjs` | The colours of `packages/diagram-ui/src/theme/tokens.css` and `packages/views/src/export/themes.ts` |
| `scripts/diagnostic-renderer.test.mjs` | Only `packages/diagnostic-text` renders diagnostic messages ([ADR-0029](../adr/0029-diagnostic-text-package.md)) |
| `scripts/release.test.mjs` | Lines of `.github/workflows/release.yml` (the dry run's missing rights, which job calls which script and with which permissions, the `release-publication` artifact), `scripts/release.mjs`'s checks, and that `CHANGELOG.md`'s Unreleased section is valid release notes ([release.md](release.md#release-notes)) |
| `scripts/release-order.test.mjs` | The order of a release: published first, merged by the owner afterwards. The check in `ci.yml` (`scripts/release-order.mjs`), that no job of `release.yml` and none of its scripts asks for `main` or a branch, and the order of the steps in [release.md](release.md#ordered-release-day-checklist) |
| `scripts/publish-release.test.mjs` | The publisher (`scripts/publish-release.mjs`): its exact commands and their order for one image and for two, a failure at each and the re-run, and that the dry run's rehearsal sends the same ones to a registry on 127.0.0.1 only ([release.md](release.md#what-the-dry-run-covers-of-the-publisher)) |
| `scripts/release-publication.test.mjs` | The absence checks of `scripts/release-publication.mjs` (no GitHub release, no registry version tag but this run's own, an image's first `latest`) that the publisher's preflight runs |
| `apps/server/test/migration-journal.test.ts` | The migration journal and `apps/server/test/migration-hashes.json`: entries strictly increasing in `idx` and `when` (an install skips a migration that sorts before its last applied one), each with its `when` and file hash. A new migration adds its entry; a committed one never changes, neither its file nor its `when` (the downgrade guard refuses a database whose applied `when` values the build does not know). New stored data also joins the [upgrade test](#tests-on-a-running-stack), which fails on a table it does not fill |
| `apps/server/test/schema-snapshot.test.ts` | `apps/server/src/db/schema.ts` and the newest drizzle snapshot: a changed schema without its migration fails |

### The architecture check

`scripts/architecture.test.mjs` reads the package table and the isomorphic packages from the root
`CLAUDE.md`, so there is no second list. It checks that

- workspace imports are those the table allows, go only through `exports`, are declared in
  `dependencies` and none of those is unused; an `import()` takes a plain string only;
- no relative import leaves its package, and there is no cycle between packages or, at runtime, files;
  the server's `db/schema.ts` is on none through type imports either;
- the isomorphic packages use no Node, DOM or network API, clock, randomness, `Intl` or
  `localeCompare`;
- only the listed files may move a git ref ([ADR-0021](../adr/0021-one-write-path.md)).

A new dependency changes the table in the same change; a new caller of a commit function joins the
list once it authorizes and gates first.

### The documentation check

`scripts/docs.test.mjs` checks

- that every relative link in `README.md` and `docs/` resolves, with its heading anchor; that no user
  doc links into a `CLAUDE.md`, `docs/process/` or `docs/design/` (the indexes only in their
  contributors section); that the docs index lists every user doc; and the README's "Start here" entry
  per audience. A new guide goes into the index and into the documentation site's structure
  (`apps/docs/.vitepress/structure.ts`, also checked there, with the site's home pages);
- [security.md](../operate/security.md): its sections, the Content-Security-Policy directives against
  `apps/server/src/web/security-headers.ts`, its variables against `.env.example`, and its list of what
  the AI sends and when the provider is contacted against
  [ai-assistant.md](../operate/ai-assistant.md);
- that the reference pages are complete: `diagnostics.md`, German and English, has the entries that
  `node scripts/diagnostics-page.mjs` writes from `packages/i18n` for every code of spec §15, `configuration.md` every variable of `.env.example`, the server's `envSchema`, the compose
  files and the Dockerfile's `ARG`s, `cli.md` every command and option of `apps/cli/src/args.ts`. A new
  code, variable or option adds its row in the same change.

## Tests on a running stack

- `pnpm docker-smoke`, `pnpm e2e` and `pnpm demo` build the image from the checkout: they layer
  `compose.build.yaml` over the stack's file (`scripts/compose-stack.mjs`), for the build only. Every
  other command runs the stack's own tag and never pulls.
- `scripts/quick-start-smoke.mjs` runs the quick start after `docker-smoke`'s own checks.
- **The upgrade test** (`docker-smoke --upgrade-from tested`,
  [ci-runner.md](ci-runner.md#the-jobs-docker-and-e2e)) runs on `main` and on pull requests
  that change a file of `UPGRADE_FILES` (`scripts/ci-scope.mjs`). It compares every stored
  row, and fails on a table without one: new stored data joins its seeding (`fillRelease`,
  `checkUpgraded`, `scripts/upgrade-data.mjs`) or, when losing it costs nobody anything,
  `UNSEEDED_TABLES` with the reason. A new place that reads stored data joins `UPGRADE_FILES`.
- `node scripts/compile-loop.mjs [--runs 20] [--compiles 400] [--node-flag F]` checks a machine for
  native crashes of Node in the server's compile worker, without any API call; it runs in the image too.
  It posts the workspace's files and the list of its documents, as the server does.
- `pnpm eval-interview` runs the interview persona evaluation. A live run costs money: it needs the
  explicit cost acknowledgement and the model, token, turn and time caps, and refuses CI.
- `pnpm eval-drafts` measures the drafts of documents over fictional cases, once each, under the same rule: a live run needs
  `--ack-api-cost` and the maintainer's approval; `--estimate` sends nothing. With `--test-cases` it measures drafted test cases over five processes of the demo company.
