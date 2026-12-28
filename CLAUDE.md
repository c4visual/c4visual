# CLAUDE.md

When a decision, a command or a convention changes, update it here in the same change.

**Every `CLAUDE.md` stays short**, because it loads into every agent there
(`scripts/claude-md.test.mjs` limits the size: this file 20 KB, each package's and app's 16 KB). This
file holds what every session needs. Detail goes to the document that owns it: a decision into its ADR,
tests, CI, dependencies and releases into `docs/process/`, a feature into `<package>/notes/<topic>.md`
(linked from the package's index; a new feature gets a new note). Only a rule that holds across a
package goes into its `CLAUDE.md`. No change logs, no dated amendments, no numbers another file owns.

## What we're building

**C4visual** merges department architecture files into one **company architecture** for
manufacturing SMEs (200–1500 employees, ERP-centric). Departments describe their roles, processes
(BPMN), system usage and local tools. IT maintains a catalog of systems, Stammdaten (master data),
interfaces, capabilities and shop-floor (OT) assets. C4visual merges everything, finds gaps
(Medienbrüche, missing leading systems, shadow IT) and renders audience-specific views for
**Management**, **KeyUsers** and **Experts**.

It takes the C4 idea "one model, many views" with its own DSL (`.c4v`). Self-hosted, MIT.

**Status:** released; version in the root `package.json`, [changes](CHANGELOG.md),
[roadmap](docs/product/roadmap.md).

## Read before changing things

| Doc | Answers |
|---|---|
| [docs/architecture/overview.md](docs/architecture/overview.md) | Containers, compile pipeline, git storage, auth, deployment |
| [docs/reference/language-specification.md](docs/reference/language-specification.md) | The language: constructs, scoping, merge semantics, diagnostics |
| [docs/product/views.md](docs/product/views.md) · [docs/design/README.md](docs/design/README.md) | Audience modes, views and editing screens · the approved designs |
| [docs/reference/glossary.md](docs/reference/glossary.md) | German ↔ English domain terms ↔ DSL keywords |
| [docs/operate/install.md](docs/operate/install.md) | Install and upgrade; its neighbours cover backup, running, sign-in, AI, git and mirror. Update [security.md](docs/operate/security.md) when storage, an outbound connection, a header or a limit changes |
| [docs/process/workflow.md](docs/process/workflow.md) | Stories, parallel sessions, shared files, Definition of Done |
| [docs/process/testing.md](docs/process/testing.md) | Test rules, task inputs, **which files a test holds together** |
| [docs/process/dependencies.md](docs/process/dependencies.md) | Licences, overrides and patches, what a version bump needs |
| [docs/process/ci-runner.md](docs/process/ci-runner.md) · [release.md](docs/process/release.md) | What CI runs and where · the release runbook |
| [examples/muster-fertigung/](examples/muster-fertigung/README.md) · [demo-company/](examples/demo-company/README.md) | The golden fixture · the demo company people see |

## Decisions

ADRs are binding; never contradict one silently. A dated update may extend a decision within its scope
and corrects the text in force; a reversal needs a new ADR ([the rule](docs/adr/README.md)). Each row is
only the decision: read the ADR before changing what it covers.

| ADR | Decision |
|---|---|
| [0001](docs/adr/0001-self-hosted-single-tenant.md) | Self-hosted, one single-instance install per company: Docker image, PostgreSQL, git volume, plus an optional knowledge container; also on Kubernetes |
| [0002](docs/adr/0002-own-dsl-with-langium.md) | Own DSL built with Langium, English keywords. Minor spec versions only add; a breaking change needs a new major |
| [0003](docs/adr/0003-catalog-departments-local-elements.md) | `catalog/` is IT's, `departments/<id>/` the department's; shadow IT is `local` |
| [0004](docs/adr/0004-app-managed-git-repository.md) | An app-managed git repository is the source of truth; branches are scenarios and proposals, tags snapshots |
| [0005](docs/adr/0005-master-data-attribute-groups.md) | Stammdaten are objects with attribute groups, each with exactly one leading system |
| [0006](docs/adr/0006-bpmn-files-and-bpmn-js.md) | BPMN 2.0 files with bpmn-js; links live in the DSL by BPMN element id |
| [0007](docs/adr/0007-editing-dsl-and-guided-forms.md) | Experts edit DSL; KeyUsers use guided forms that become change proposals |
| [0008](docs/adr/0008-roles-department-scope-oidc.md) | Roles viewer, keyuser, expert, admin with department scope; OIDC. Everyone reads everything |
| [0009](docs/adr/0009-first-class-domain-concepts.md) | Org, capabilities, interfaces and OT are first-class; portfolio data are well-known properties. A process with `lifecycle "end_of_life"` is archived |
| [0010](docs/adr/0010-typescript-monorepo-stack.md) | TypeScript monorepo: React, React Flow + ELK, bpmn-js, Langium, Fastify, PostgreSQL/Drizzle |
| [0011](docs/adr/0011-i18n-de-en.md) | UI and guides in German and English, reference pages English; one documentation site, also the in-app help |
| [0012](docs/adr/0012-ui-design-direction.md) | Audience-adaptive UI on shadcn/ui and Tailwind |
| [0013](docs/adr/0013-mcp-server-and-ai-assistance.md) | MCP server and opt-in AI, always as proposals. The AI context pack leaves only when a user or MCP client asks |
| [0014](docs/adr/0014-mit-license-dependency-policy.md) | MIT; permissive dependencies only |
| [0015](docs/adr/0015-derived-views.md) | Views are derived from the model, not declared |
| [0016](docs/adr/0016-mpl-build-time-tools.md) | MPL-2.0 for unmodified build tools, CC0-1.0; CI-only tools as pinned official images, never shipped |
| [0017](docs/adr/0017-interview-assistant.md) | Interview assistant: one person, one department, one confirmed proposal. New data sent raises the notice version; live runs need the maintainer's cost approval |
| [0018](docs/adr/0018-more-permissive-licenses.md) | MIT-0, Unlicense, BlueOak-1.0.0 allowed; CC-BY-4.0 for build-time data only |
| [0019](docs/adr/0019-ofl-font-files.md) | OFL-1.1 for unmodified bundled font files, never code |
| [0020](docs/adr/0020-self-hosted-ci-runners.md) | The public repository runs CI on GitHub-hosted runners, the private archive on its own (`CI_RUNNER`) |
| [0021](docs/adr/0021-one-write-path.md) | One write path for every channel: `authorizeChange`, the "no new errors" gate, one compare-and-swap commit, audit |
| [0022](docs/adr/0022-semantic-edit-operations.md) | One closed, additive vocabulary of edit operations, authorized on the planned paths |
| [0023](docs/adr/0023-change-proposal-workflow.md) | Change proposals: `proposal/<n>` branches, merge commits, refresh by merge, comments; one `ProposalService` |
| [0024](docs/adr/0024-api-tokens-and-git-access.md) | API tokens with scopes; git over smart HTTP with pre-receive validation |
| [0025](docs/adr/0025-bpmn-modeler-saves.md) | A save rewrites a `.bpmn` only when the drawing changed; the interview never redraws a drawn diagram |
| [0026](docs/adr/0026-keyuser-maintained-by.md) | KeyUser operation proposals may set their own department in a catalog group's `maintainedBy` |
| [0027](docs/adr/0027-codicon-font-file.md) | CC-BY-4.0 for Monaco's unmodified codicon font only |
| [0028](docs/adr/0028-monaco-without-monaco-languageclient.md) | monaco-editor with our own LSP client, no monaco-languageclient |
| [0029](docs/adr/0029-diagnostic-text-package.md) | `packages/diagnostic-text` is the one diagnostic message renderer |
| [0030](docs/adr/0030-handovers-follow-sequence-flow-reachability.md) | Handovers and Medienbrüche follow sequence-flow reachability, not the drawn order |
| [0031](docs/adr/0031-push-mirror.md) | Push-only mirror, set by the environment |
| [0032](docs/adr/0032-spreadsheet-import.md) | Spreadsheet import: rows become edit operations; additive, never deletes |
| [0033](docs/adr/0033-vite-ssr-build-for-node-apps.md) | Vite's SSR build bundles the Node apps |
| [0034](docs/adr/0034-mcp-oauth.md) | C4visual is the OAuth 2.1 server of its `/mcp`, in front of the install's sign-in |
| [0035](docs/adr/0035-read-only-demo-refs.md) | A read-only demo in `refs/demo/*` that no write path, push or mirror reaches |
| [0036](docs/adr/0036-email-notifications.md) | Email notifications, off by default, no workspace content |
| [0037](docs/adr/0037-public-read-only-demo.md) | Public demo: visitors as one read-only viewer, on the demo company only |
| [0038](docs/adr/0038-local-accounts.md) | Local accounts for installs without a company login |
| [0039](docs/adr/0039-colour-profiles-are-app-settings.md) | Colour profiles are app settings with a fixed palette, never architecture facts |
| [0040](docs/adr/0040-business-data-model.md) | KPIs, reports and fields in the DSL. New keywords are soft: the reserved-word list never grows. Never records, samples or counts |
| [0041](docs/adr/0041-keyuser-fields-of-department-data.md) | KeyUser operation proposals may add and describe fields of their department's data, never type, key or structure |
| [0042](docs/adr/0042-physical-sources-and-dwh.md) | Physical schemas and the declared DWH in `catalog/` only; joins derived, never guessed; dbt and MetricFlow export |
| [0043](docs/adr/0043-value-streams-and-process-hand-offs.md) | Value streams in the catalog; processes name their stage and follow-ups, the map is derived |
| [0044](docs/adr/0044-comments-on-processes-are-app-data.md) | Comments on processes are app data, never in git or sent to the AI provider; MCP clients may read them |
| [0045](docs/adr/0045-value-stream-ai-review-report.md) | AI review report per value stream as app data; the score stays rule-based, ideas become proposals at most |
| [0046](docs/adr/0046-keyusers-commit-process-review-status.md) | KeyUsers commit their processes' review status directly, an exception to ADR-0007 |
| [0047](docs/adr/0047-vscode-extension-on-the-marketplace.md) | The release publishes the VS Code extension, without vsce |
| [0048](docs/adr/0048-a-step-calls-a-process.md) | A step may call one process (`calls`), never a follow-up; the step keeps its own links |
| [0049](docs/adr/0049-documents-belong-to-processes-and-steps.md) | `document`: instructions, test cases and system guides as Markdown in git, never merged by lines, no compile input; pictures and approvals are app data |
| [0050](docs/adr/0050-missing-instruction-warning-follows-the-department.md) | Who is warned about missing work instructions (C4V-DOC-006) is set in `c4visual.json`; default: departments that have one |
| [0051](docs/adr/0051-departments-approve-their-own-documents.md) | A KeyUser merges, declines and asks back on a proposal of nothing but the own department's documents, decided from the merge result, session only |
| [0052](docs/adr/0052-readers-report-mistakes-without-a-name.md) | Readers report mistakes without a name: no person, no time, only the day |
| [0053](docs/adr/0053-knowledge-base-about-the-systems.md) | Knowledge about the systems: outside documentation and a data dictionary as app data, never approved, never in git or the compile; an optional second container reads it |

## Architecture map

```
apps/web ──► packages/diagram-ui ──► packages/views ──► packages/model   (pure domain core)
server, cli, vscode, web's worker ──► packages/engine ──► dsl, bpmn ──► packages/model
packages/mcp ──► packages/api-contract   (the draft tools' zod schemas, ADR-0022)
```

| Package | Responsibility | May depend on |
|---|---|---|
| `packages/model` | Domain model types, merge, validation rules, analyses, diff | — |
| `packages/dsl` | Langium grammar, scoping, LSP, AST → model builder, text-edit API | model |
| `packages/bpmn` | BPMN 2.0 parsing, step order, link checks, generated diagrams | model |
| `packages/engine` | Pure compile pipeline: `FileSet → { model, diagnostics }` | model, dsl, bpmn |
| `packages/views` | View graphs, deterministic ELK layout, the Architektur tables and their CSV | model; engine in tests only |
| `packages/diagram-ui` | React Flow rendering, bpmn-js wrappers, the theme (tokens, fonts) | views, model, i18n |
| `packages/workspace` | Workspace files in a folder or git (plumbing, refs, CAS); Node only | — |
| `packages/import` | The spreadsheet import and the Word reader; Node only, never in the browser | api-contract, model, i18n |
| `packages/mcp` | MCP tool definitions, transport-agnostic | engine, model, i18n, diagnostic-text, api-contract, context-pack; views in tests only |
| `packages/api-contract` | zod schemas for web ↔ server and the MCP draft tools | model |
| `packages/diagnostic-text` | The one diagnostic message renderer | model, i18n |
| `packages/context-pack` | The AI context pack, the dbt export, a value stream's review context | model, i18n, diagnostic-text |
| `packages/markdown` | The closed Markdown subset: tree, parser, check and cleaning of foreign texts | — |
| `packages/i18n` | de/en resources: UI, diagnostics, glossary | — |
| `apps/web` | React SPA; the working-copy compile worker | diagram-ui, views, model, api-contract, i18n, diagnostic-text, dsl, engine, bpmn, context-pack, markdown |
| `apps/server` | Fastify API, auth, git store, compile cache, MCP endpoint; serves the SPA | engine, workspace, mcp, api-contract, model, bpmn, i18n, diagnostic-text, import, context-pack |
| `apps/cli` | The `c4visual` command line, on a folder or a git ref | engine, workspace, mcp, views, model, i18n, diagnostic-text, import, api-contract, context-pack |
| `apps/knowledge` | The optional second container (ADR-0053): does the server's jobs, reads foreign files | api-contract |
| `apps/docs` | The documentation site (VitePress), also the help under `/help` | diagram-ui (theme CSS only) |
| `apps/vscode` | VS Code extension: language server and preview | dsl, engine, workspace, views, diagram-ui, model, i18n, diagnostic-text |

No cycles. Internal deps are declared as `workspace:*` in each `package.json`. **`model`, `dsl`,
`bpmn`, `engine`, `views`, `diagnostic-text`, `context-pack`, `markdown` are isomorphic**: no Node or DOM APIs, no
IO, clock or randomness, so they run in browser workers, the server, the CLI and VS Code alike.
`scripts/architecture.test.mjs` checks every import against the table and this list: a new dependency
changes the table.

## Core invariants (do not break)

1. **Git is the source of truth.** Architecture facts live only in `.c4v`/`.bpmn` files and the texts
   of documents only in `.md` files, in the company's git repo. PostgreSQL holds derived data (the
   compiled-model cache) and app data (users, roles, sessions, comments, reports, proposal
   metadata, the documents' pictures and approvals, the knowledge base).
2. **Pure, deterministic pipeline.** Same files → same model, diagnostics and layout. Sort by stable
   keys; never depend on file-system order, `Date.now()` or randomness.
3. **IDs are stable keys** across versions, diffs, comments and permissions. Renaming an ID is a
   refactoring (F2, `renameDeclaration` in `packages/dsl`, which rewrites every reference and reports
   `renamedKeys`), never a silent edit.
4. **UI edits are targeted text edits.** Forms, BPMN linking and AI produce minimal `TextEdit`s
   through the `dsl` edit API and keep the author's formatting and comments. Never regenerate or
   pretty-print a `.c4v` file; a `.bpmn` file follows ADR-0025.
5. **Catalog + departments.** `catalog/` declares shared elements. `departments/<id>/` references
   them and may declare `local` elements, which stay review items until promoted or mapped.
6. **Exactly one leading system per Stammdaten attribute group.** Violations are errors.
7. **BPMN stays pure.** No custom extension attributes required; semantics live in the DSL.
8. **Authorization is server-side**, in the API and MCP layer. Audience modes are
   presentation presets, not security.
9. **Every user-facing string exists in German and English.** Diagnostics carry a stable code +
   params; the text comes from `packages/i18n`.
10. **AI never commits.** AI output is parsed, validated and submitted as a change proposal. AI
    features are off until an admin enables them.

## Working on stories

Work is tracked as GitHub Issues: [workflow.md](docs/process/workflow.md). `/story-next` lists startable
stories, `/story-start <n>` claims one (the pushed branch `story/<n>` is the lock), `/story-finish`
verifies, rebases and opens the PR. Contributors work in a fork ([CONTRIBUTING.md](CONTRIBUTING.md)).

- One story per session, each in its own git worktree. Stay in its scope; new findings become new issues.
- **The owner reviews and squash-merges every PR.** A session stops at an open PR with green CI; it never
  merges and never pushes to `main`.
- Shared hot spots (this file, the spec, the example workspace, i18n, diagnostic codes, ADR numbers,
  migrations) follow the rules in the workflow doc.
- One full server suite at a time on one machine; beside another, run only the server test files you
  changed. Never raise a timeout: a slow test does less work.

## Commands

```sh
corepack enable        # once per machine
pnpm install
pnpm lint              # biome check (lint + format check); pnpm format writes
pnpm typecheck         # tsc --noEmit per package
pnpm test              # vitest per package, then scripts/
pnpm build             # bundles apps
pnpm generate          # Langium codegen in packages/dsl
pnpm dev               # web + server in watch mode
pnpm --filter @c4visual/<pkg> <script>   # one package; the documentation site is c4visual-docs
pnpm check-licenses    # licences (docs/process/dependencies.md)
pnpm docker-smoke      # build the image, run compose.yaml and the quick start; --upgrade-from <tested|previous|version>
pnpm e2e               # Playwright against compose.yaml; --retake-guides takes docs/img/ again
                       # parallel sessions give both their own --project <name> --image <tag> --port <n>
pnpm k8s-smoke         # the Kubernetes base in a kind cluster; its own --cluster, --image, --port
pnpm dbt-parse         # dbt parse on the dbt export's fixture project
pnpm demo up|down|status   # the demo company with a login per role (docs/getting-started/tour.md)
pnpm ci-runner status|up|prune   # the private archive's runners; never down|remove: it stops all sessions' CI
```

## Conventions

- **TypeScript** strict, ESM only, Node 24+. Internal packages are source packages (`exports` →
  `src/index.ts`, no build step); only apps are bundled.
- **Names:** packages `@c4visual/<dir>`; files `kebab-case.ts`; types `PascalCase`; no default exports.
- **Biome only**, no ESLint or Prettier. It leaves out `src/generated/`, Markdown (write it tidily by
  hand) and `pnpm-workspace.yaml`; pass `process.env` on as a whole
  ([testing.md](docs/process/testing.md)).
- **Cross-platform scripts:** the main dev machine is Windows: Node scripts, no bash-only npm scripts.
- **Domain language:** code identifiers are English (`MasterData`, `leadingSystem`). Established German
  terms (Stammdaten, Medienbruch, Werk) may appear in docs, i18n and example data.
- **DSL identifiers:** ASCII `lower_snake_case`, umlauts transliterated (`stueckliste`); display names
  are free text.
- **Diagnostics:** `C4V-<AREA>-<NNN>`, registered in the spec's §15, `packages/i18n` and
  [diagnostics.md](docs/reference/diagnostics.md). Never reuse or renumber a code.
- **Commits:** Conventional Commits with package scope (`feat(dsl): …`), signed off (`git commit -s`).
- **Files:** LF line endings, also from a `generate` script ([testing.md](docs/process/testing.md)).
- **Tests** live in `<pkg>/test/*.test.ts` (Vitest), one file per rule with tiny fixtures; git code runs
  against real temporary repositories, never the developer's repos.
- **Dependencies:** permissive licences only; no GPL, LGPL, AGPL, SSPL or BSL. The bpmn.io watermark stays
  visible; fonts load from the app's own origin. Ask before adding a runtime dependency to an isomorphic
  package.

## Checklist: adding a DSL concept

1. Spec → 2. grammar + scoping (`dsl`) → 3. model types + builder → 4. rules and analyses (`model`) →
5. de/en messages (`i18n`) → 6. view support (`views`, `diagram-ui`) if visual → 7. extend
`examples/muster-fertigung` + expected diagnostics; the demo company, tutorial and spec examples as in
[testing.md](docs/process/testing.md#fixtures) → 8. tests.
