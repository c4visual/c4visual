# CLAUDE.md

Guidance for Claude Code in this repository. Keep it current: when a decision, command or milestone
changes, update this file in the same change. Package-specific rules live in the `CLAUDE.md` of each
package and app.

**Keep every `CLAUDE.md` short**: each package and app `CLAUDE.md` is an entry file (purpose,
commands, package-wide rules, a map, an index) of at most about 16 KB, because it is loaded into every
agent that touches the package. Feature detail lives in `<package>/notes/<topic>.md`, linked from the
index: add to the matching note, start a new note for a new feature (and link it), and put only a rule
that holds across the package into `CLAUDE.md` itself. Never append change logs to either.

## What we're building

**C4visual** merges department architecture files into one **company architecture** for
manufacturing SMEs (200–1500 employees, ERP-centric). Departments describe their roles, processes
(BPMN), system usage and local tools. IT maintains a catalog of systems, Stammdaten (master data),
interfaces, capabilities and shop-floor (OT) assets. C4visual merges everything, finds gaps
(Medienbrüche, missing leading systems, shadow IT) and renders audience-specific views for
**Management**, **KeyUsers** and **Experts**.

It adapts the C4 model idea ("one model, many views", inspired by Structurizr) but uses its own DSL
(`.c4v`) and a modern UI. Self-hosted, one install per company. MIT licensed.

## Status

C4visual's current release is 0.4.5 (tag `v0.4.5`, 2026-12-21; the first was 0.1.1 on 2026-12-02;
[releases](https://github.com/c4visual/c4visual/releases), [CHANGELOG.md](CHANGELOG.md)); the
root `package.json` carries the released version. The language is at spec 1.5
([ADR-0002](docs/adr/0002-own-dsl-with-langium.md), [ADR-0048](docs/adr/0048-a-step-calls-a-process.md); built in
milestone v0.5.0, release 0.4.5 has spec 1.4):
minor versions only add, and the reserved-word list stays at 57 words; an archived process is
`lifecycle "end_of_life"` (ADR-0009 update 2026-12-06). The product covers the
company landscape, value streams with the process map, process journeys, Stammdaten, capabilities, KPIs and reports, the business data
model, physical sources and the declared DWH; editing through the DSL editor, guided forms, the
process editor, uploads, git and MCP, always on the one write path; change proposals with review;
scenarios and snapshots; the optional interview assistant; the spreadsheet import; the CLI and
the VS Code extension; the demo company. [docs/product/roadmap.md](docs/product/roadmap.md) says
what it covers and lists ideas for later; [docs/process/release.md](docs/process/release.md) is
the release runbook. Still open: drizzle-kit 1.0, the IIS and AD FS checks on real hosts, and
stronger ordered-scale tints for the capability heatmap.

## Read before changing things

Human contributors start with [CONTRIBUTING.md](CONTRIBUTING.md); these files are working notes
for AI-assisted development. Community reports are refined by maintainers before receiving `status:ready`.

| Doc | Answers |
|---|---|
| [docs/architecture/overview.md](docs/architecture/overview.md) | Containers, compile pipeline, git storage, auth, deployment |
| [docs/operate/install.md](docs/operate/install.md) | Docker image + `compose.yaml`: install and upgrades; beside it `backup.md` (backup and restore), `sign-in.md`, `ai-assistant.md`, `git-and-mirror.md`, `running.md`, `public-demo.md` (ADR-0037) and `security.md` (the security and data-flow overview for evaluators: update it when storage, an outbound connection, a header or a limit changes); [docs/getting-started/quick-start.md](docs/getting-started/quick-start.md) with `compose.quickstart.yaml` for trying it |
| [docs/reference/language-specification.md](docs/reference/language-specification.md) | The language: constructs, scoping, merge semantics, diagnostics |
| [docs/product/views.md](docs/product/views.md) | Audience modes, the views and the editing screens |
| [docs/reference/glossary.md](docs/reference/glossary.md) | German ↔ English domain terms ↔ DSL keywords |
| [docs/adr/README.md](docs/adr/README.md) | Why things are as they are |
| [examples/muster-fertigung/](examples/muster-fertigung/README.md) | Reference workspace + expected diagnostics |
| [examples/demo-company/](examples/demo-company/README.md) | The larger demo company people see (demo load, `pnpm demo`, quick start, screenshots) + its expected diagnostics |

ADRs are binding. To deviate, write a new ADR that supersedes the old one; never contradict one
silently.

## Decisions at a glance

| ADR | Decision |
|---|---|
| [0001](docs/adr/0001-self-hosted-single-tenant.md) | Self-hosted, one install per company (Docker image + PostgreSQL + git volume); Kubernetes reference manifests beside `compose.yaml` (`deploy/kubernetes/base`, kustomize): the same single instance (one replica, `Recreate`), image, hardening and variables, no ingress or Secret values in the base, tested in CI on kind (2026-12-12) |
| [0002](docs/adr/0002-own-dsl-with-langium.md) | Own DSL (`.c4v`) built with Langium; English keywords; spec 1.0 at the first release: minor versions only add, a breaking change needs a new major version, a raised `dslVersion` and a migration note |
| [0003](docs/adr/0003-catalog-departments-local-elements.md) | `catalog/` (IT) + `departments/<id>/` (department-owned); `local` elements for shadow IT; the namespaces `schema:` (schemas, tables, columns), `valueStream:` and `stage:` in `catalog/` only, never in a department, never `local` |
| [0004](docs/adr/0004-app-managed-git-repository.md) | App-managed git is the source of truth; tags = snapshots; branches = Ist/Soll scenarios + change proposals |
| [0005](docs/adr/0005-master-data-attribute-groups.md) | Stammdaten = objects with attribute groups; exactly one leading system per group |
| [0006](docs/adr/0006-bpmn-files-and-bpmn-js.md) | BPMN 2.0 files + bpmn-js; task → system/data links live in the DSL by BPMN element ID |
| [0007](docs/adr/0007-editing-dsl-and-guided-forms.md) | Experts edit DSL; KeyUsers use guided forms → targeted text edits → change proposals (except a process's review status, ADR-0046) |
| [0008](docs/adr/0008-roles-department-scope-oidc.md) | Roles viewer/keyuser/expert/admin + department scope; OIDC (Entra ID, Keycloak, ADFS) |
| [0009](docs/adr/0009-first-class-domain-concepts.md) | First-class: org structure + capabilities, interfaces, OT; portfolio data as properties, a set of well-known keys (lifecycle, owners, criticality, hosting, cost, dates) typed by convention in one table of `packages/model`; date-relative findings take the date as an argument, never in a compile; `code` (text; sites and legal entities) is the org element's physical code; `lifecycle` and `lifecycle_until` also on processes, `end_of_life` an archived process (`isArchivedProcess`), left out of the process list, map, hand-offs, value-stream findings, Medienbrüche and the matrix, an active process's `triggers` naming one C4V-VS-009 (2026-12-06); `review_status` (draft, in_review, approved, rework) on processes, none „ohne Status“, never approved (2026-12-12) |
| [0010](docs/adr/0010-typescript-monorepo-stack.md) | TypeScript monorepo: React, React Flow + ELK, bpmn-js, Langium, Fastify, PostgreSQL/Drizzle |
| [0011](docs/adr/0011-i18n-de-en.md) | UI in German + English from day one; DSL keywords English; docs by audience: reference pages English, every guide also German below `docs/de/`; one documentation site (`apps/docs`, VitePress) on GitHub Pages and as the in-app help under `/help` (2026-12-01); Getting started and Use are German and English in full, their reader guides set app labels in bold and every bold text is an i18n label (2026-12-01); Model and Operate German and English too, Reference English in the German site's frame (2026-12-01) |
| [0012](docs/adr/0012-ui-design-direction.md) | Modern, audience-adaptive UI: shadcn/ui + Tailwind |
| [0013](docs/adr/0013-mcp-server-and-ai-assistance.md) | MCP server + opt-in AI drafting (always as proposals); an admin's connection check may send one token count without install data also while AI is off; KPI and data-model read tools `explain_measure`, `get_data_object`, `get_fact`, `get_context_pack` (whole pack or one chunk) for every reading role, and the AI context pack in `packages/context-pack` (model, i18n, diagnostic-text): Markdown and JSON, a header chunk (currency, fiscal year) and one per Stammdaten object, fact and KPI, byte-identical per commit and locale, no records; it leaves the install only when a user downloads it or an MCP client asks; the physical read tools `get_join_path`, `find_source`, storage, joins and lineage in `explain_measure`, `get_fact`, `get_data_object`, and a physical chunk per fact and system, under the same leaving rule; the read tool `get_process_map` (a value stream's map as data) and a process's `handOffs` in `get_element` and `get_process_journey` (ADR-0043), there also a step's called process and a process's calling steps (ADR-0048), the context pack unchanged; the read tool `get_value_stream_maturity` (a value stream's rule-based maturity score 1.0–10.0, its dimensions and the elements that lost points, per ref, #396), the context pack unchanged; a second AI use, the value stream review report (ADR-0045), and its read tool `get_value_stream_report` (`REPORT_TOOL_NAMES`, server only; no MCP tool starts one) |
| [0014](docs/adr/0014-mit-license-dependency-policy.md) | MIT; permissive dependencies only |
| [0015](docs/adr/0015-derived-views.md) | Views are derived from the model, not declared in the DSL |
| [0016](docs/adr/0016-mpl-build-time-tools.md) | MPL-2.0 allowed for unmodified build/test-time tools (`lightningcss` via Vite); CC0-1.0 allowed; a CI-only tool runs as its publisher's official image pinned by digest, unmodified, telemetry off, never shipped or bundled, its licence closure recorded (the `dbt parse` image, the Skopeo and Trivy precedents); the `dbt parse` image is dbt Labs' dbt-core 1.12 image by digest plus one hash-pinned `dbt-postgres` install (`ci-images/dbt`, `pnpm dbt-parse`, `--network none`); the Kubernetes tools: kustomize and kubeconform as official images by digest (`ci-images/kustomize`, `ci-images/kubeconform`), kind as its release binary by SHA-256 with its node image by digest (`KIND` in `scripts/k8s-smoke.mjs`, bumped by hand) (2026-12-12) |
| [0017](docs/adr/0017-interview-assistant.md) | Interview assistant: one department proposal; its own layout, scoped post-submit comments, server-only settings and bounded lifecycle/budgets; limits sized from measured cost (18 M per interview, 200 M per month, cache reads at full weight), refused before anything is sent, and the assistant opens after Begin; one draft step per answer (`draft_operations`), later answers send only what changed; an admin's versioned project briefing with department notes and the inviter's focus steer the questions as a delimited second system block, data, never facts; the notice names them, consent is an explicit checkbox; the focus `kpis-and-reports` „Kennzahlen und Berichte“: KPI and report operations in the own department (no data links), fields per ADR-0041, other departments' KPIs reach the provider as key, name and aliases only, accepted on scripted tests, live runs only with the maintainer's explicit cost approval; another department as a read-only report recipient, other departments as key and name, notice version 5; a department's own KPI is drafted also beside another department's similar one, which C4V-KPI-008 flags; the interview places its processes on the value streams and names their follow-ups (`setProcessStage`, `addFollowUp`, `removeFollowUp`, `declineHandOff`, own processes only, a follow-up an existing process of any department), value streams and other departments' processes (key, name, stage) reach the provider, the focus `value-stream` „Prozesskette und Übergaben“, notice version 6 (2026-12-06); an invitation for an email address that has not signed in waits apart from `interviews` and becomes an ordinary one at the first single sign-on whose `email` claim equals it (never an unverified one), the audit never holds the address (2026-12-10); a process interview: an invitation names one process of the department (`process:<id>`, checked on `main` at invitation time, never archived), the provider receives that process in full (steps, links, hand-offs, findings, the maturity score's points once they exist), the prompt validates then enriches it, the focus is soft (the review marks operations on other processes), a drawn diagram's change an open point; notice version 7; the deep link `/r/main/review/interviews?inviteDepartment=…&inviteProcess=…` (2026-12-12); a process it creates is `review_status "draft"`, it proposes `in_review` at most, never `approved` (2026-12-12); the briefing's notes on any org element of `main`, an interview receiving its ancestors', sites', legal entities', the company's and its own note with their origins (≤ 8 KB, the farthest ancestors dropped first), only `main`'s departments briefed or invited, said on the page and in the invite dialog (2026-12-12) |
| [0018](docs/adr/0018-more-permissive-licenses.md) | MIT-0, Unlicense, BlueOak-1.0.0 allowed; CC-BY-4.0 only for build-time data (`caniuse-lite`; the codicon font file per ADR-0027) |
| [0019](docs/adr/0019-ofl-font-files.md) | OFL-1.1 allowed for unmodified font files bundled with the SPA and the VS Code extension (IBM Plex; bpmn-js's BPMN icon font as named files); not for code |
| [0020](docs/adr/0020-self-hosted-ci-runners.md) | CI on self-hosted Docker runners while the repo is private; back to GitHub-hosted when it goes public; the public repo `c4visual/c4visual` runs on GitHub-hosted runners: every Linux job's `runs-on` comes from the repository variable `CI_RUNNER` (`self-hosted` here, unset there), a `windows` job, the DCO check and the arm64 start of the image (`images.yml`, `ubuntu-24.04-arm`; 2026-12-24) only there |
| [0021](docs/adr/0021-one-write-path.md) | One write path for every channel: `FileChanges`, one CAS commit per save, "no new errors" gate (a refresh: errors new against both heads), `authorizeChange`, origin trailers, audit; origin `ai` for a draft proposal from a value stream report's idea (proposals only, 2026-12-12); its one commit exception below `expert` is ADR-0046 |
| [0022](docs/adr/0022-semantic-edit-operations.md) | One additive edit vocabulary and planned-path authorization; interview-only own-department free text and a confirmed submit of 1–200 operations, with durable cross-store recovery; import routes 1–500; `renameProcess`; the data-model operations: department `addMeasure`, `addReport`, `setMeasureField`, `setReportField` (own folder, no exception), catalog `addField`, `attributesToFields`, `setElementField` kind `field`, `setGrain`, `setPartOf`, `setSnapshot`, promote and map carry fields; the physical catalog operations `addSchema`, `addTable` (with its columns), `addColumn`, `setSchemaField`, `setTableField`, `setColumnField` (closed lists), Experts and admins only, no department or interview variant; the value stream operations (ADR-0043): catalog `addValueStream`, `addStage` (Experts and admins), department `setProcessStage`, `addFollowUp`, `removeFollowUp`, `declineHandOff` (planned path; in the interview for the own department's processes, ADR-0017 2026-12-06); department `removeProcess` (the process, its `.bpmn` file through the engine's `workspacePaths` hint, with `removeReferences` the own department's `triggers`/`notTriggers`; another department's references break and the gate refuses; never in the interview; the editor's `refactor` code action, 2026-12-06); `archiveProcess` and `restoreProcess` (a process's `lifecycle "end_of_life"` set and removed, department operations on the planned path, never in the interview, #272, 2026-12-06); AI drafts from a report's idea: the subset `VALUE_STREAM_DRAFT_OPERATIONS` only, through `proposeOperations` with origin `ai` (#399, 2026-12-12); department `setProcessReviewStatus` (set or remove, refused on an archived process) and `addProcess`'s `reviewStatus` (#402, 2026-12-12); `linkStep`'s optional `calls` (ADR-0048: a process of any department, read-only), cleared by `removeProcess` with `removeReferences` too, never in an AI draft (the interview's own `linkStep` form, an idea's draft refused, 2026-12-23) |
| [0023](docs/adr/0023-change-proposal-workflow.md) | Change proposals: numbered `proposal/<n>` branches, metadata in PostgreSQL, merge commits with CAS on both heads, refresh by merge, anchored comments with Rückfrage, one `ProposalService`; a refresh's resolutions may also edit non-conflicted workspace text files of the merge result (no `.bpmn`, no new, deleted or moved file) |
| [0024](docs/adr/0024-api-tokens-and-git-access.md) | API tokens for every role with scopes read/propose/commit (≤ 365 days, admin revoke); git clone/push over smart HTTP with pre-receive validation |
| [0025](docs/adr/0025-bpmn-modeler-saves.md) | Modeler saves rewrite the `.bpmn` only when the drawing changed (`saveXML({ format: true })`, ids and vendor extensions kept, comments and formatting not); link-only saves touch only the `.c4v`; linking a task to a process (`calls`, ADR-0048) in the process editor draws it as a call activity, clearing gives its type back, in place by a command of our own, a drawing change; undo leaves the link; never events, gateways, sub-processes, a task behind an event-based gateway or a file without a drawing (2026-12-23); the interview regenerates only a diagram it generated itself, never a drawn one |
| [0026](docs/adr/0026-keyuser-maintained-by.md) | KeyUser operation proposals (forms, interview) may add or remove their own department in a catalog group's `maintainedBy` (`setMaintainedBy`); uploads, the editor and git stay path-limited; the second exception beside it is ADR-0041 |
| [0027](docs/adr/0027-codicon-font-file.md) | CC-BY-4.0 allowed for Monaco's unmodified codicon font file only, attributed in the third-party notices |
| [0028](docs/adr/0028-monaco-without-monaco-languageclient.md) | Browser editor: monaco-editor + our own thin LSP client; no monaco-languageclient (LGPL `jschardet`, size) |
| [0029](docs/adr/0029-diagnostic-text-package.md) | `packages/diagnostic-text`: the one diagnostic message renderer (`renderDiagnostic`) for mcp, cli, web and server |
| [0030](docs/adr/0030-handovers-follow-sequence-flow-reachability.md) | Handovers, Medienbrüche and C4V-PR-005 follow sequence-flow reachability, across pools along message flows whatever the drawn order of the pools (no handover between exclusive or parallel branches); every writer whose write reaches the step hands over, after a join one per branch and over a loop flow (reaching definitions); the writer is a step with a system (by-hand steps are passed through), object and group count for each other, link events are edges and a chain of automated interfaces through a hub carries a handover; the display order stays the drawn `stepOrder` |
| [0031](docs/adr/0031-push-mirror.md) | Push mirror: push only, `main` + `scenario/*` + `snapshot/*` forced and pruned within them; https URL and token from the environment only, header via `GIT_CONFIG_*`; status in memory, admin + session only; an outbound proxy only as `C4V_MIRROR_PROXY` → `http.proxy` |
| [0032](docs/adr/0032-spreadsheet-import.md) | Spreadsheet import (`.xlsx`, `.csv`, own reader on `fflate` + `saxen`; `.xls` and `.ods` too, own readers): rows become edit operations on the one write path, Experts/admins over `rest`, commit or proposal, server-set origin `import`; additive (never deletes, empty cell leaves, list cells only add, no ID renamed), match by ID then normalized catalog name; up to 500 operations per import (ADR-0022 amendment); the template round-trips (0 operations), its `.csv` guards `=`, `+`, `-`, `@` with an apostrophe that the import drops for every format, a list item that holds `,` or `;` is written and read in double quotes; the Stammdaten sheet also sets transaction data's `origin` (its L, "Art" Bewegungsdaten; never replaced); KeyUsers import their own department's local tools (systems and interfaces sheets → `addLocalSystem`/`addLocalInterface` in `departments/<id>/`, never changing one, always a proposal); it also reads a list form, "Führendes System" and "Konsumenten" as the matrix's L and Cs; the reader, rows and planning loop in `packages/import`, shared with `c4visual import` on a local folder; an inventory from zero: the systems sheet creates the departments and sites it names by display name (`ensureDepartment`, `addSite`) and reads "Genutzt von" (`addUsage`), a capabilities sheet (`addCapability`, `supportCapability`), a starter capability map as a second template, and on a `main` without a commit the import is the first commit with `c4visual.json` and the company; the sheets `measures` (the Kennzahlenhandbuch, each row into the department it names, never creating one) and `fields`, additive (issues `department_changed`, `field_changed`), ≤ 500 operations, importers unchanged; the handbook is the template's `measures` sheet from the read-scoped template route (one writer), column ids in api-contract, business columns round-trip, data-link columns display-only; the `tables` sheet (a filtered schema list, `INFORMATION_SCHEMA` aliases, the request's system parameter, rows without mapping and key skipped and counted, limits unchanged, not in `LOCAL_IMPORT_SHEET_KINDS`); a damaged file is refused, never read in part, a UTF-8 byte-order mark is binding, and the server reads each file in a worker thread of its own (2026-12-24) |
| [0033](docs/adr/0033-vite-ssr-build-for-node-apps.md) | Node apps (cli, server, the VS Code extension's host and language server) bundled by Vite's SSR build: every dependency inlined, Node built-ins imported, one file per entry, not minified, no source maps |
| [0034](docs/adr/0034-mcp-oauth.md) | MCP sign-in: C4visual is the OAuth 2.1 authorization server of `/mcp` in front of the install's sign-in (metadata RFC 9728/8414, anonymous registration of public clients, consent page on every authorization, code + PKCE S256, `read`/`propose` limited by the role); access token 1 h and `/mcp` only, rotating refresh token, connection 90 days, one `api_tokens` row per approval (listed, revoked like tokens); `C4V_MCP_OAUTH=false` turns it off; no redirect to a client before the signed-in user's allow or deny, every refusal is an error on the consent page; every refresh token a connection replaced ends it when presented again (`oauth_refresh_history`, at most 4096 per connection, then the connection ends; 2026-12-08) |
| [0035](docs/adr/0035-read-only-demo-refs.md) | A read-only demo beside real data: ref kind `demo` (`refs/demo/<slug>`: `demo/main`, `demo/ist-2026-q3`, `demo/soll-2027`), loaded once by an admin in one create-only ref transaction (`POST /api/v1/admin/demo-refs`); no write path, push, clone or mirror reaches it (amends ADR-0004) |
| [0036](docs/adr/0036-email-notifications.md) | Email notifications for proposals, off by default: `C4V_SMTP_URL` (or `_FILE`), `C4V_MAIL_FROM`, links from `C4V_PUBLIC_URL`, environment only; nodemailer (MIT-0); the notifications read `proposal_events` into a persisted outbox (no write path calls them), one mail per recipient and proposal per 10 minutes, retried 24 h; new proposal → Experts and admins, Rückfrage/comment/merge/decline/refresh by others → the author, the author's reply → who asked, never one's own action, only who may open the proposal (checked when queued and when sent; a review request only to an Expert or admin about an open proposal), an interview's author only with the consent beside the data notice; an admin's "end sessions" pauses a person's mails until their next sign-in (`users.mail_paused`, the leaver step); text + simple HTML in the recipient's language, no workspace content, ≤ 200 characters of a comment; opt-out in Konto → "Benachrichtigungen" (preferences `mailReview`, `mailActivity`), Administration → "E-Mail" with the test mail; audit `mail-queue`/`mail-test` without address or text; an Expert's or admin's interview invitation (a known account or a pending address) goes out once by mail while it still waits (`interview_invitation_mails`, no address or text stored, audit `interview-mail`; 2026-12-11); a value stream review its weekly schedule made mails the Experts and admins, one it skipped for the budget the admins, at most once a week (2026-12-12) |
| [0037](docs/adr/0037-public-read-only-demo.md) | Public read-only demo (`C4V_PUBLIC_DEMO=true`): anonymous visitors are one shared user with a real `viewer` grant and a one-hour session (`POST /api/v1/auth/demo-session`), narrowed in the access hook to the scope `read` and to `GET` reads over REST (`visitorMayCall`); starts only on the demo company (content compared with the image's demo layer) and never with OIDC, a mirror, an AI key, mail (ADR-0036), git HTTP or MCP sign-in; local admin only with `C4V_PUBLIC_DEMO_ADMIN_LOGIN`; request limits (429 `rate_limited`), `noindex` by default |
| [0038](docs/adr/0038-local-accounts.md) | Local accounts for installs without a company login (`C4V_LOCAL_ACCOUNTS` = `auto`: on exactly without OIDC, `true`, `false`; never in a public demo): app data in PostgreSQL (`users` provider `local-account` + `local_accounts`: scrypt hash, one-time flag, disabled), roles from direct role assignments, no authorization path knows them; admins manage them on Administration · Lokale Konten (create with a generated one-time password shown once, reset, disable/enable, delete only before the first sign-in); a one-time password starts no session (`password_change_required`, then `POST /api/v1/auth/login/password`); password rules: 12+ characters, not the user name, not a common one, no composition rules; one credential check with one scrypt run per attempt, the one call the login throttle wraps; both sign-in routes, current-password checks and new-password hashing share one bounded queue; an admin neither resets, disables nor deletes their own account; no self-registration, no MFA; the quick start's logins are ready accounts that only its demo load creates (`C4V_QUICKSTART_LOGINS`, set only by `compose.quickstart.yaml`) |
| [0039](docs/adr/0039-colour-profiles-are-app-settings.md) | Colour profiles of „Einfärben nach“ are app settings in PostgreSQL (`colour_profiles`), never architecture facts: a fixed palette of ten colours as diagram-ui tokens (tint, border, text per theme, contrast-tested), no free colour; „Standard“ built in (never edited); admins save, rename, duplicate, delete and pick the company default (session only, audited with the name only); everyone picks a profile beside „Einfärben nach“ (a preference, never a permission); views stay pure, the renderer applies the colours (canvas, legend, presentation, web exports); the CLI keeps Standard; the data model diagram uses them under the pseudo-property `leadingSystem` (system keys as values); „Standard“ has fixed default colours for the well-known values (lifecycle, criticality, hosting, disposition; aliases take their value's), a saved profile overrides them value by value, and every „Einfärben nach“ view uses the profile with its picker, the capability map's property colourings included; the defaults are a renderer's table in `@c4visual/views/export`, also the CLI's; in „Standard“ the system colourings (data model, lineage) colour a card by its system's kind, the landscape's levels: Ebene 4 blue, Ebene 3 teal, Shopfloor green, extern grey, a profile overrides single systems, the legend lists the kinds present; the process map colours by „Status“, „Lebenszyklus“, „Abteilung“ (`review_status`, `lifecycle`, `processDepartment`), Standard's status and department colours, the selection's looks on top (2026-12-12) |
| [0040](docs/adr/0040-business-data-model.md) | The business data model: every new statement keyword a soft keyword (`SOFT_KEYWORDS` in `packages/model` beside `DSL_RESERVED_WORDS`, an `Id` datatype rule at every id, key, BPMN id and `Value`; `reservedWords()` = grammar keywords minus `SOFT_KEYWORDS`, the reserved-word list stays at 1.0), written as spec 1.1; namespaces `field:<object>.<field>` (keyed per object across its groups, `DataField` no `DataElement`), `measure:<id>` and `report:<id>` (global ids in a department block, owner the department, never `local`; amends ADR-0003 and ADR-0005); field paths: a start field of the fact or a `partOf` ancestor, one many-to-one `->` hop per reference (one level in `scope-levels.ts`); `formula` a grammar expression over measure references, numbers and `+ - * / ( )` (nesting ≤ 32); org dimensions `type site`/`type legalEntity`; additivity derived (additive, semi-additive over time, non-additive); the derived model in `packages/model`; a MetricFlow mapping table (`by` as `meta`, no time windows, record counts `agg: sum, expr: 1`, a `partOf` ancestor's count `count_distinct` on its key column, `overTime average` skipped and listed, the projection in `packages/model/src/analysis/metricflow.ts`); never records, samples or counts |
| [0041](docs/adr/0041-keyuser-fields-of-department-data.md) | KeyUser operation proposals (forms, interview) may add and describe the fields of their department's data: catalog master-data groups whose `maintainedBy` names the department and transaction data its own process steps `writes` (lines through their header), the relation read before the batch; `addField` with id, name, `description`, code list, `aliases`, `caveat` and `setElementField` kind `field` for `description`, code list, `aliases`, `caveat`; never `type`, `key`, `references`, `unit`, `leading` or structure (`grain`, `partOf`, `snapshot`); ADR-0026's three conditions and proposal replay generalized (`write/maintained-by.ts`); uploads, the editor, MCP, git and the import stay path-limited; KPIs and reports need no exception |
| [0042](docs/adr/0042-physical-sources-and-dwh.md) | Physical sources and the declared DWH: `schema` = one physical schema of one system or container in `catalog/` only (never `local`), keys `schema:<schema>.<table>.<column>` (a physical rename edits the quoted name, an id rename is F2), names compared and quoted per dialect (from the container's `technology` or a closed `dialect`; none = SRC-020, no SQL text); `maps` a field path (identity and canonical form), `references` a physical key whose `maps` names the role; joins: `references` wins, else business-key pairs over every key field, "not derivable" never guessed; `history` only on business-key joins, half-open, NULL-safe; `holds site \| legalEntity` with the org code `code`, `kind date`; roles derived; `loadsFrom` transitive, column lineage derived, rhythm from the interface, storage checks at system level (C4V-SRC-001 to -020); `dbt`, `landing`; soft keywords, spec 1.2 (§17 frozen, §18 new, 57 reserved words); the dbt export for one target system (`c4v_` prefixes, never `models:`, the pin moves with dbt's support window) and MetricFlow (dimension models per table × role, skip list, a resolution test, no `mf validate-configs`: BSL) |
| [0043](docs/adr/0043-value-streams-and-process-hand-offs.md) | Value streams and process hand-offs, spec 1.3: `valueStream <id> { stage … }` in `catalog/` only (never `local`), the written order the stage order, any number per install, Order-to-Cash a starter file, not built in; keys `valueStream:<id>`, `stage:<stream>.<stage>`; a process names `stage <stream>.<stage>` (one per stream), `triggers` its follow-ups (any department, read-only), predecessors derived; hand-off hints (C4V-VS-004) from transaction data written by one process and read by another on a common stream, never backwards, no management/support process, nothing reachable along `triggers`; `notTriggers` declines one in git, never app data; soft keywords, 57 reserved words; codes `C4V-VS-001`–`008` fire only once a workspace has a value stream (placement and hints); a department sets them for its own processes only; the process map derived; an AI review report per value stream as app data (ADR-0045): a shared process's other value streams named in a point (`alsoAffects`), since `triggers`, `notTriggers` and steps are global; targets (spec 1.4, update 2026-12-12): `expects`/`avoids` by category or system and `guideline` on a value stream and its stages (catalog only, soft keywords), a stage's `expects` replaces the stream's, `avoids` adds up; C4V-VS-010 (info) for a step outside its stage's target, only on a stream that states one; the maturity dimension `targetFit` („Zielbild“, 15 beside the others' 100) only then; a direct `calls` between two processes answers their hint, and one from an active process with a stage keeps C4V-VS-006 silent for the called one (ADR-0048, update 2026-12-23) |
| [0044](docs/adr/0044-comments-on-processes-are-app-data.md) | Comments on processes and steps are app data in PostgreSQL (`element_comments` + replies), never in git: anchored by `process:<id>` and an optional step (BPMN or DSL id), the head of `main` and a content fingerprint („Prozess seither geändert“); kinds Änderungswunsch/Frage/Hinweis/Problem, states offen/erledigt/verworfen; every reading role writes (scope `propose`), Experts, admins and the department's KeyUsers resolve, the author deletes before a reply, admins always (soft, audited without text); a rename onto `main` (editor save, proposal merge) moves them in the same write, a push's never; removed or archived processes keep them; the overview „Kommentare“ (Architektur, Experts and admins) with the guarded CSV, the MCP read tool `list_process_comments`; never sent to an AI provider, no mail; `main` only, the public demo reads |
| [0045](docs/adr/0045-value-stream-ai-review-report.md) | AI review report per value stream (strengths, weaknesses, ideas, each `{ text, dimension, severity, refs, alsoAffects? }`): on demand by Experts and admins (REST session only, no MCP start) or weekly by an admin's schedule per value stream (author `schedule`, no session, only when `main` moved), only while AI is on; sends the stream's model context only (`valueStreamReviewContext`, byte-identical per commit and locale, no records; a step's linked process by key and name, never a missing hand-off, update 2026-12-23); refs outside the context dropped, nothing valid fails; app data `value_stream_reports` per stream, commit, locale, prompt version and model (cached, „veraltet“ when `main` moved), never git; read by every reader of the stream (`get_value_stream_report`); the score stays rule-based; budget `reportTokenLimit` 200,000 and `reportMonthlyTokenLimit` 5,000,000 on the interview's ledger, sized from a live run on the demo company (2026-12-12); audit `value-stream-report`; an idea → a draft change proposal (#399, update 2026-12-12): Experts and admins, session only, the report budget; the AI answers only `setProcessStage`, `addStage`, `addFollowUp`, `removeFollowUp`, `declineHandOff`, `linkStep`, `setLanePerformer`, `removeStep` (`removeStep` only on a process with BPMN; anything else, or a process outside the report's context, refuses the whole draft), planned and gated on `main` (`planEdits`), with the impact on every value stream a changed process stands on (score before/after, follow-ups and hints that appear or disappear, „betrifft auch“); app data `value_stream_report_drafts`; only an Expert's „Vorschlag erstellen“ makes an ordinary proposal, origin `ai`, author the AI on the Expert's behalf, re-planned (409 `ref_changed`) when `main` moved |
| [0046](docs/adr/0046-keyusers-commit-process-review-status.md) | KeyUsers commit the review status of their own department's processes directly (the first direct-commit exception to ADR-0007): route `setProcessReviewStatus`, exactly one server-planned `setProcessReviewStatus`, `authorizeChange`'s `reviewStatus` exception (own department's paths, `rest`, scope `commit`), gate and CAS as always; every change an audit event `process-review-status`, the process page's „Statusverlauf“ (log, else git history); never on an archived process or in the public demo |
| [0047](docs/adr/0047-vscode-extension-on-the-marketplace.md) | The VS Code extension on the Visual Studio Marketplace (supersedes D3, `.vsix` only): `release.yml`'s job `extension` after the GitHub release (`needs: publish`, tag push only, `contents: read` + `id-token: write`) uploads the release's signed `.vsix` with plain HTTPS requests (`scripts/publish-extension.mjs`), no vsce or vsce-sign; Trusted Publishing (OIDC, no secret), switched on by the repository variable `VSCODE_MARKETPLACE=trusted-publishing`, without it skipped with a notice; an existing version is a success (re-runnable); only `major.minor.patch` publishes, a prerelease stays on GitHub; the extension's version is the release's, a newer one than the server is fine within a language major (the push gate refuses what the server does not know); the listing from `apps/vscode/package.json`, `README.md`, `media/icon.png` and the release sections of `CHANGELOG.md`; Open VSX not for now (owner, 2026-12-13) |
| [0048](docs/adr/0048-a-step-calls-a-process.md) | A step calls a process, spec 1.5: `calls <process>` on a `step` (one target, any department, read-only; soft keyword, 57 reserved words), with or without BPMN; „Genutzt von“ derived; the step keeps its own links and every finding about them, data is not followed into the called process; a direct call answers C4V-VS-004 in both directions, and one from an active process with a stage keeps C4V-VS-006 silent for the called process (maturity: `handOffsResolved`, `coreProcessesPlaced`), never a follow-up or a stage; C4V-PR-010 (a loop) and C4V-PR-011 (an archived target) are warnings, an archived caller's calls count for nothing; `calledElement` in a `.bpmn` is never read |

## Architecture map

```
apps/web ──► packages/diagram-ui ──► packages/views ──┐
   │                                                   │
   ├──► packages/api-contract ◄── apps/server          ├──► packages/model   (pure domain core)
   ├──► packages/i18n                 │                │
   └──► working-copy worker ──────────┼──► packages/engine ──► packages/dsl  ──┤
apps/cli ─────────────────────────────┤        │                               │
apps/vscode                      │        └──────────► packages/bpmn ─────┘
                                      ├──► packages/workspace   (fs + git IO, Node only)
                                      ├──► packages/import      (spreadsheet import, Node only)
                                      └──► packages/mcp         (MCP tools, transport-agnostic)

mcp, cli, web, server, vscode ──► packages/diagnostic-text ──► model, i18n   (diagnostic messages)
packages/mcp ──► packages/api-contract   (the draft tools' zod schemas, ADR-0022)
packages/mcp ──► packages/context-pack ──► model, i18n, diagnostic-text   (the AI context pack, ADR-0013; get_context_pack)
apps/cli, apps/web ──► packages/context-pack   (c4visual export context; the Exportieren menu)
packages/import ──► api-contract, model, i18n   (the spreadsheet import, ADR-0032; server and cli)
apps/vscode ──► dsl, engine, workspace, views, diagram-ui, model, i18n   (language server and preview)
apps/docs ──► diagram-ui   (the documentation site's theme: IBM Plex and the colour tokens)
```

| Package | Responsibility | May depend on |
|---|---|---|
| `packages/model` | Domain model types, merge, validation rules, analyses, diff | — |
| `packages/dsl` | Langium grammar, scoping, LSP, AST → model builder, text-edit API | model |
| `packages/bpmn` | BPMN 2.0 parsing, step order, link checks | model |
| `packages/engine` | Pure compile pipeline: `FileSet → { model, diagnostics }` | model, dsl, bpmn |
| `packages/views` | View graphs per view type/audience + deterministic ELK layout; `previewTarget` (model element → view request); the Architektur tables (interface catalogue, process × system matrix, KPI catalogue, report inventory and coverage report with `tableTexts`, bus matrix, field lists and coverage over `semanticModel`; the Datenquellen list, a table's columns, the loads, source coverage and „Gespeichert in“ over `semanticModel.physical`: `src/tables/`, not views) and `tableCsv`, the CSV text of a download with the ADR-0032 formula guard (`guardCsvFormula`: the same rule as `guardFormula` in `packages/import`; change them together) | model; engine in tests only |
| `packages/diagram-ui` | React Flow rendering, bpmn-js wrappers; the theme (design tokens, IBM Plex fonts: `@c4visual/diagram-ui/theme*.css`) | views, model, i18n |
| `packages/workspace` | Read/write workspace files: folder or git (plumbing, refs, CAS) | — |
| `packages/import` | The spreadsheet import (ADR-0032): `.xlsx`/`.csv` reader, rows → edit operations, the planning loop, the template; not isomorphic, never in the browser | api-contract, model, i18n |
| `packages/mcp` | MCP tool definitions | engine, model, i18n, diagnostic-text, api-contract (ADR-0022), context-pack (`get_context_pack`); views in tests only |
| `packages/api-contract` | zod schemas for web ↔ server and the MCP draft tools | model |
| `packages/diagnostic-text` | The one diagnostic message renderer: `renderDiagnostic(diagnostic, locale, resolveKey)` (ADR-0029) | model, i18n |
| `packages/context-pack` | The AI context pack (ADR-0013): a compiled model + locale → a header chunk and one chunk per Stammdaten object, fact and KPI, then one physical chunk per fact and system (FROM, JOIN lines, columns, KPI SQL), Markdown and JSON, byte-identical per commit and locale, no records; a value stream's review context (ADR-0045) | model, i18n, diagnostic-text (the review's finding messages) |
| `packages/i18n` | de/en resources: UI, diagnostics, glossary | — |
| `apps/web` | React SPA; the working-copy compile worker | diagram-ui, views, model, api-contract, i18n, diagnostic-text, dsl (the editor), engine (working-copy worker: compiles and the process editor's link operations; „Eigenes Unternehmen anlegen“'s `scaffoldFiles`, loaded on demand), bpmn (the process editor's task list, the save bar's counts and the save's `diffBpmn` and orphan check, the review's diagram changes and the roles note's lane names (`parseBpmn`), on the main thread), context-pack (the „Exportieren“ menu's AI context pack in Expert mode, loaded on demand) |
| `apps/server` | Fastify API, auth, git store, compile cache, MCP endpoint, serves SPA | engine, workspace, mcp, api-contract, model, bpmn, i18n, diagnostic-text, import, context-pack (the value stream review's context, ADR-0045) |
| `apps/cli` | `c4visual` CLI: validate, build, export (shared SVG renderer; `export context`, the AI context pack), diff, import, init, mcp (stdio); a folder or a git ref (`--ref`) | engine, workspace, mcp, views, model, i18n, diagnostic-text, import, api-contract (`refKind` for `mcp --ref`, `diffChangeCount` for `diff`, the import's types), context-pack (`export context`) |
| `apps/docs` | The documentation site (VitePress, a dev dependency): the user docs below `docs/` in five parts, GitHub Pages and the in-app help under `/help` (served by apps/server from the image) | diagram-ui (theme CSS only); at build time also dsl's generated TextMate grammar, apps/web's two font guards and its favicon, apps/server's rule for the help's file names |
| `apps/vscode` | VS Code extension: language server and preview on a local checkout, bundled into a `.vsix` by its own packer (no `@vscode/vsce`, ADR-0014) | dsl, engine, workspace, views, diagram-ui, model, i18n, diagnostic-text |

No cycles. Internal deps are declared as `workspace:*` in each `package.json`. **`model`, `dsl`,
`bpmn`, `engine`, `views`, `diagnostic-text`, `context-pack` are isomorphic**: no Node or DOM APIs and no IO, so
they run in browser workers, the server, the CLI and VS Code alike. `scripts/architecture.test.mjs`
reads the table and this list and checks every import against them (Testing).

## Core invariants (do not break)

1. **Git is the source of truth.** Architecture facts live only in `.c4v`/`.bpmn` files in the
   company's git repo. PostgreSQL holds derived data (compiled-model cache keyed by commit SHA)
   and app data (users, role assignments, sessions, comments, proposal metadata).
2. **Pure, deterministic pipeline.** Same files → same model, diagnostics and layout. Sort
   everything by stable keys; never depend on file-system order, `Date.now()` or randomness.
3. **IDs are stable keys** across versions, diffs, comments and permissions. Renaming an ID is a
   refactoring (the F2 rename, `renameDeclaration` in `packages/dsl`, which rewrites every reference
   and reports `renamedKeys`), never a silent edit.
4. **UI edits are targeted text edits.** Guided forms, BPMN linking and AI produce minimal
   `TextEdit`s through the `dsl` edit API, preserving the author's formatting and comments. Never
   regenerate or pretty-print whole files. Qualifier: `.c4v` edits are targeted `TextEdit`s;
   `.bpmn` files saved by the modeler follow [ADR-0025](docs/adr/0025-bpmn-modeler-saves.md)
   (re-serialised only when the drawing changed).
5. **Catalog + departments.** `catalog/` declares shared elements. `departments/<id>/` references
   them and may declare `local` elements, which stay review items until promoted or mapped.
6. **Exactly one leading system per Stammdaten attribute group.** Violations are errors.
7. **BPMN stays pure.** No custom extension attributes required; semantics live in the DSL and
   reference BPMN element IDs.
8. **Authorization is server-side.** Audience modes (Management/KeyUser/Expert) are presentation
   presets, not security. Roles + department scope are enforced in the API and MCP layer.
9. **Every user-facing string exists in German and English.** Diagnostics carry a stable code +
   params; the text comes from `packages/i18n`.
10. **AI never commits.** AI output is parsed, validated and submitted as a change proposal. AI
    features are off until an admin enables them.

## Working on stories

Work is tracked as GitHub Issues. Protocol: [docs/process/workflow.md](docs/process/workflow.md).

- **Outside contributors** work in a fork and open a pull request against `main`; every commit
  carries a DCO sign-off (`git commit -s`, [CONTRIBUTING.md](CONTRIBUTING.md)). Never push to
  `main` directly.
- **The maintainer's story commands:** `/story-next` lists startable stories, `/story-start <n>`
  claims one (the pushed branch `story/<n>` is the lock), `/story-finish` verifies, rebases and
  opens the PR. Parallel sessions each work on one story in their own git worktree.
- Stay within the story's scope; new findings become new issues.
- **The owner reviews and squash-merges every PR** (since the first release tag, `v0.1.1`). A
  session, the maintainer's included, stops at an open PR with green CI and never merges it.
- Shared hot spots (this file, the spec, the example workspace, i18n, diagnostic codes, ADR
  numbers) follow the rules in the workflow doc.
- CI runs on GitHub-hosted runners. The maintainer's private archive runs it on self-hosted
  runners instead (ADR-0020: the repository variable `CI_RUNNER` is `self-hosted`, `pnpm
  ci-runner status|up`); a session there never runs `pnpm ci-runner down|remove`, which stops CI
  for every session.
- On one machine, at most one full server suite runs at a time; beside another, a session runs
  only the server test files it changed ([docs/process/workflow.md](docs/process/workflow.md)).

## Commands

```sh
corepack enable        # once per machine (or: npm i -g pnpm); pnpm version comes from package.json
pnpm install
pnpm lint              # biome check (lint + format check)
pnpm format            # biome check --write
pnpm typecheck         # turbo → tsc --noEmit per package
pnpm test              # turbo → vitest per package, then the tests in scripts/
pnpm build             # turbo → bundles apps
pnpm generate          # turbo → Langium codegen in packages/dsl
pnpm dev               # turbo → web + server in watch mode
pnpm check-licenses    # dependency licenses vs. ADR-0014/0016/0018/0019/0027 (also runs in CI)
node scripts/text-widths.mjs advances [--check] | measure   # IBM Plex advances for packages/views; measure needs Chromium
pnpm third-party-notices --out <file> --sbom <file.cdx.json>   # license texts of what the Docker image ships
pnpm docker-smoke      # build the image, run compose.yaml, smoke-test it, tear down, then the
                       # quick start on that image and port (project <project>-quickstart) (CI job docker)
                       # --upgrade-from <version|previous>: instead fill that release's image and start
                       # the new one on its volumes (project <project>-upgrade; same CI job)
pnpm e2e               # Playwright E2E against compose.yaml, then down (CI job e2e)
                       # both take --project <name> --image <tag> --port <n>; parallel sessions pass
                       # their own: --project c4visual-e2e-<n> --image c4visual:e2e-<n> --port <free>
                       # pnpm e2e --retake-guides: the changed pictures of docs/img/ taken again, as CI compares them
                       # both end by removing their stack, volumes and the image they built
                       # (--keep-image leaves the image for a run with --no-build)
pnpm dbt-parse          # dbt parse on the dbt export's fixture project in the CI-only image of ci-images/dbt (ADR-0016)
pnpm k8s-smoke [--cluster <name>] [--port <n>] [--image <tag>] [--render-only]   # the Kubernetes base: kustomize + kubeconform, then a kind cluster with the built image (CI job kubernetes); parallel sessions pass their own
pnpm ci-runner up|status|prune|down|remove   # CI's self-hosted runners in Docker (ADR-0020); status shows each daemon's disk usage, prune trims the build caches
pnpm eval-interview --help   # explicit cost acknowledgement + model/token/turn/time caps; live runs refuse CI
node scripts/compile-loop.mjs [--runs 20] [--compiles 400] [--node-flag F]   # machine check, no API call: native crashes of Node in the server's compile worker (in the image too)
pnpm --filter c4visual-docs dev|build   # the documentation site (apps/docs): dev server on port 5174 (base /help/, proxied from the web dev server); build into apps/docs/dist/site (base from C4V_DOCS_BASE, /help/ in the image)
pnpm demo up|down|status   # hands-on prototype: the demo company, 2 KeyUser proposals, 1 interview proposal, a login per role (docs/getting-started/tour.md)
pnpm --filter @c4visual/<pkg> <script>   # run a script in one package
```

## Conventions

- **TypeScript** strict, ESM only, Node 24+. Internal packages are source packages (`exports` →
  `src/index.ts`, no build step); only apps are bundled.
- **Names:** packages `@c4visual/<dir>`; files `kebab-case.ts`; types `PascalCase`; no default
  exports.
- **Lint/format:** Biome only (no ESLint/Prettier) for code, JSON and YAML. Excluded: generated
  code (`src/generated/`), Markdown (keeps tables compact; write docs tidily by hand) and
  `pnpm-workspace.yaml` (rewritten by pnpm itself).
- Biome's `noUndeclaredEnvVars` warns on `process.env.NAME` (turbo.json declares none): pass
  `process.env` on as a whole, as `scripts/e2e.mjs` does.
- **Cross-platform scripts:** the main dev machine is Windows. No bash-only npm scripts (`rm -rf`,
  `export X=`); use Node scripts or cross-platform tools.
- **Domain language:** code identifiers are English (`MasterData`, `AttributeGroup`,
  `leadingSystem`). Established German terms (Stammdaten, Medienbruch, Werk) may appear in docs,
  i18n and example data. See the [glossary](docs/reference/glossary.md).
- **DSL identifiers:** ASCII `lower_snake_case` by convention; transliterate umlauts
  (`stückliste` → `stueckliste`). Display names are free Unicode text.
- **Diagnostics:** codes `C4V-<AREA>-<NNN>` (e.g. `C4V-MD-001`), registered in
  [language-specification.md §15](docs/reference/language-specification.md#15-diagnostics), `packages/i18n` and
  [docs/reference/diagnostics.md](docs/reference/diagnostics.md). Never reuse or renumber a code.
- **Commits:** Conventional Commits with package scope: `feat(dsl): …`, `fix(server): …`,
  `docs(adr): …`. Every commit is signed off (`git commit -s`, DCO, CONTRIBUTING.md; the `dco` job checks it on c4visual/c4visual).
- **Files:** `.c4v` = DSL, `.bpmn` = BPMN 2.0 XML. LF line endings (enforced by `.gitattributes`).
  A `generate` script that writes committed files ends with `node ../../scripts/normalize-eol.mjs
  <out dir>`, because generators write CRLF on Windows.

## Testing

- Vitest in every package; Playwright E2E for `apps/web`. Tests live in `<pkg>/test/*.test.ts`.
- `examples/muster-fertigung` is the **golden fixture**: the engine must compile it with exactly
  the expected diagnostics listed in its README. Extend it in the same change as any new language
  feature. `examples/demo-company` is the larger demo company everyone sees; it
  compiles with exactly its README's expected diagnostics (`packages/engine/test/demo-layer.test.ts`),
  and a rule change that moves one of its findings updates that README in the same change.
- `test` inputs include `$TURBO_ROOT$/examples/**` (root `turbo.json`), so example edits rerun
  tests; a package `turbo.json` setting its own `test.inputs` replaces that list (keep
  `$TURBO_DEFAULT$`). A test that reads a file outside its package and its dependencies names it
  there (`packages/i18n/turbo.json`: `docs/reference/glossary.md`), never a file of an app; a PR
  that changes such a file then runs that package's tests in CI (`scripts/ci-scope.mjs`); a
  file the root `turbo.json` names (`examples/**`) runs the full suite.
- `test`, `typecheck` and `build` depend on `transit`, a no-op task (no package has the script)
  that depends on its package's `generate` and on `^transit`. The chain runs through every
  internal dependency, also through packages without a `generate` script (engine, mcp), so a task
  waits for every `generate` it reaches (`@c4visual/dsl#generate` for cli, mcp, server, web, …)
  and its hash changes with any direct or transitive internal dependency. Add no per-package
  `@c4visual/dsl#generate` dependencies; `scripts/turbo-graph.test.mjs` checks the graph with
  `turbo run … --dry=json`.
- Rules get focused unit tests with tiny fixtures (one test file per rule). Git code is tested
  against real temporary repositories, never the developer's repos.
- CI runs `pnpm test` on GitHub-hosted runners (the maintainer's private archive on self-hosted
  ones, [docs/process/ci-runner.md](docs/process/ci-runner.md), ADR-0020), for pull requests and
  `main` only: the server's tests in the job `server`, the rest in `verify`, each test step
  capped at one runner's 4 CPUs (4 Vitest workers). A pull request tests only
  the affected packages (`turbo --affected`) and skips server, docker and e2e when it changes only
  docs; `main` runs everything. Every test must finish well inside its timeout also when
  other jobs run beside it. A slow test does less work (lay out or boot once per file, one case per
  view), it does not get a higher timeout.
- `scripts/ci.test.mjs`, `scripts/e2e.test.mjs` and `scripts/ci-runner.test.mjs` pin lines of
  `.github/workflows/ci.yml` and `.github/runner/compose.yaml`: change them together. The build
  cache each runner daemon keeps (15 GB) stands in four places that
  `scripts/ci-runner.test.mjs` holds together: the daemons' `daemon.json` in the runner's
  `compose.yaml`, `job-completed.sh`, the last step of the jobs `docker`, `e2e` and `kubernetes`, and
  `pnpm ci-runner prune` ([docs/process/ci-runner.md](docs/process/ci-runner.md), "Disk space").
- `scripts/claude-md.test.mjs` pins the architecture map's `packages/mcp ──► packages/api-contract`
  line, the e2e/docker-smoke options in Commands and the matching bullet in
  [docs/process/workflow.md](docs/process/workflow.md) (with the `DEFAULTS` of `scripts/e2e.mjs` and
  `scripts/docker-smoke.mjs`): change them together.
- `scripts/architecture.test.mjs` (rules in `scripts/architecture.mjs`) holds the sources to the
  architecture: workspace imports as the package table above allows, only through `exports` and
  declared in `dependencies`, none of which is unused, and an `import()` only of a plain string; no
  relative import out of a package; no cycle between packages or, at runtime, files; no Node, DOM or
  network API, clock, randomness, `Intl` or `localeCompare` in the isomorphic packages; and the list
  of files that may move a git ref (ADR-0021). A new dependency changes the table in the same change, a new caller of a commit
  function joins the list once it authorizes and gates first.
- `scripts/quick-start.test.mjs` pins [docs/getting-started/quick-start.md](docs/getting-started/quick-start.md) to
  `compose.quickstart.yaml` (the commands' file and services, 127.0.0.1, no required variable,
  the image's command, `compose.yaml`'s PostgreSQL digest, image and hardening, the build from a
  checkout with `compose.build.yaml`) and the README's quick start section: change them together.
  `compose.yaml` and `compose.quickstart.yaml` pull `ghcr.io/c4visual/c4visual:<root version>` by
  default (`scripts/version.test.mjs`); `compose.build.yaml` layered over either builds from the
  checkout, as `pnpm docker-smoke`, `pnpm e2e` and `pnpm demo` do (`scripts/compose-stack.mjs`,
  for the build only: every other command runs the stack's own tag and never pulls). `scripts/quick-start-smoke.mjs` runs the quick start
  (CI job `docker`, after `docker-smoke`'s own checks).
- The upgrade test (`docker-smoke --upgrade-from previous`, [ci-runner.md](docs/process/ci-runner.md))
  runs on `main`, on tags and on pull requests that change a file of `UPGRADE_FILES`
  (`scripts/ci-scope.mjs`). New stored data that a later version must still read joins its seeding
  (`fillRelease`, `checkUpgraded`), a new place that reads it joins `UPGRADE_FILES`.
- `scripts/docs.test.mjs` checks that every relative link in `README.md` and `docs/` resolves (with
  its heading anchor), that no user doc links into a `CLAUDE.md`, `docs/process/`
  or `docs/design/` (the indexes only in their contributors section), that the docs index lists
  every user doc, and the README's "Start here" entry per audience. A new guide goes into the index
  and into the documentation site's structure (`apps/docs/.vitepress/structure.ts`, also checked
  there, with the site's home pages) in the same change. It also pins [docs/operate/security.md](docs/operate/security.md):
 its sections, the Content-Security-Policy directives against
  `apps/server/src/web/security-headers.ts`, its variables against `.env.example` and its list of
  what the AI sends and when the provider is contacted against `docs/operate/ai-assistant.md`:
  change them together. It keeps the reference pages complete as well: `docs/reference/diagnostics.md`
  lists every code of spec §15 with its severity, `configuration.md` every variable of
  `.env.example`, the server's `envSchema`, the compose files and the Dockerfile's `ARG`s, and
  `cli.md` every command and option of `apps/cli/src/args.ts`: a new code, variable or option
  adds its row there in the same change.
- `apps/cli/test/tutorial.test.ts` replays [docs/model/tutorial.md](docs/model/tutorial.md)
  (every command's output, file by file onto `examples/tutorial`): change them together.
- `packages/engine/test/spec-example.test.ts` compiles the example of spec §17 with zero diagnostics,
  `spec-example-1-2.test.ts` the one of §18, `spec-example-1-3.test.ts` and `spec-example-1-4.test.ts` the
  one of §19 and `spec-example-1-5.test.ts` the one of §20 (the spec is an engine test input,
  `packages/engine/turbo.json`): a language change that adds a finding there updates that section in
  the same change. `packages/context-pack/test/spec-example-dbt.test.ts` checks §18's dbt sentence
  (the spec is a test input there too).
- `apps/server/test/migration-journal.test.ts` pins the migration journal (entries strictly
  increasing in `idx` and `when`: installs skip a migration that sorts before their last applied
  one) and each migration's `when` and file hash (`apps/server/test/migration-hashes.json`): a
  new migration adds its entry, a committed one never changes, neither its file nor its `when`
  (the downgrade guard refuses a database whose applied `when` values the build does not know).
- `scripts/base-images.test.mjs` pins the digest-pinned `FROM` line of the Dockerfile,
  `compose.yaml`'s postgres image, the Dependabot `docker`/`docker-compose` entries, the steps of
  `.github/workflows/images.yml`, the runner daemon's `127.0.0.1:2375` in
  `.github/runner/compose.yaml` (the scan's `DOCKER_HOST`) and the majors of the tag-only images
  (`compose.dev.yaml`, `ci.yml`'s service, the E2E mocks, the runner, `.node-version`), and
  the pins of every workflow's actions (commit SHA with a version comment, one version of each
  action), `release.yml`'s QEMU and BuildKit images (version and digest), Dependabot's cooldown,
  the Kubernetes base's postgres image (the same digest as `compose.yaml`'s) and the kustomize and kubeconform images: change them together.
- `scripts/kubernetes.test.mjs` holds `deploy/kubernetes/base` to `compose.yaml` and
  `.env.example` (the ConfigMap's and Secret's keys, the hardening, one replica): a new
  deployment variable adds its key to `config.env` or `secret.example.yaml` in the same change.
- `scripts/release.test.mjs` pins lines of `.github/workflows/release.yml` (the dry run's
  missing writes, the publisher's order: push by digest, sign, add the version tag, create the
  release; the copy and its digest checks; the `release-publication` artifact) and
  `scripts/release.mjs`'s checks, including that CHANGELOG.md's Unreleased section is valid
  release notes (every entry under one of its `###` change headings).
  `scripts/release-publication.test.mjs` pins the absence checks in
  `scripts/release-publication.mjs` (no GitHub release, no registry version tag) that the
  publisher's preflight runs. Change them together
  ([docs/process/release.md](docs/process/release.md)).

## Checklist: adding a DSL concept

1. Spec ([docs/reference/language-specification.md](docs/reference/language-specification.md)) → 2. grammar + scoping (`dsl`) → 3. model types
+ builder → 4. rules and analyses (`model`) → 5. de/en messages (`i18n`) → 6. view support (`views`,
`diagram-ui`) if visual → 7. extend the example + expected diagnostics → 8. tests.

## Dependencies and licensing

- MIT project. Allowed: MIT, MIT-0, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD, CC0-1.0, Unlicense,
  BlueOak-1.0.0 ([ADR-0018](docs/adr/0018-more-permissive-licenses.md)). `elkjs` (EPL-2.0)
  is fine unmodified. Font files bundled with the SPA and the VS Code extension may be OFL-1.1
  when unmodified, code may not ([ADR-0019](docs/adr/0019-ofl-font-files.md)). Monaco's codicon font file may be CC-BY-4.0 when
  unmodified, with its attribution in the third-party notices
  ([ADR-0027](docs/adr/0027-codicon-font-file.md)). No GPL, LGPL, AGPL, SSPL or BSL. See
  [ADR-0014](docs/adr/0014-mit-license-dependency-policy.md).
- `pnpm check-licenses` enforces this in CI; named exceptions (elkjs, bpmn.io, `lightningcss` per
  [ADR-0016](docs/adr/0016-mpl-build-time-tools.md), `caniuse-lite` per ADR-0018, IBM's font
  packages `@ibm/plex-sans` and `@ibm/plex-mono` per ADR-0019) live in `scripts/check-licenses.mjs`.
  A file under another license inside a package (`codicon.ttf` in `monaco-editor` per ADR-0027,
  the BPMN icon font in `bpmn-js` per ADR-0019) is a named entry in `scripts/embedded-licenses.mjs`:
  check-licenses fails when the file moved, and the third-party notices print its attribution.
- Fonts load from the app's own origin only, never from a CDN; the web build fails on a font URL
  to another origin (`apps/web/vite-plugins/same-origin-fonts.ts`) and on a font file that is
  neither IBM Plex nor named in `scripts/embedded-licenses.mjs`
  (`apps/web/vite-plugins/font-license-guard.ts`). The IBM Plex packages'
  install telemetry is dropped: `pnpm-workspace.yaml` overrides `@ibm/telemetry-js` to `-` and
  sets `allowBuilds: false` for both packages (ADR-0019).
- `pnpm-workspace.yaml` overrides `cross-spawn@<7.1.0` to `^7.1.2` (command injection on Windows, Dependabot alert 10) and `glob@>=13.0.5 <14.0.6` to `^14.0.6` (alert 9), both pulled in by build and test tools. Drop them once no dependency asks for the old ranges.
- Monaco Editor 0.58.0 pins DOMPurify 3.4.17. Its scoped workspace override uses 3.5.0 for
  CVE-2026-144292. Remove the override when Monaco ships a fixed dependency.
- `pnpm-workspace.yaml` overrides `vscode-languageclient>minimatch` to `^11.0.8`: the client
  (11.0.0, bundled into the `.vsix`) asks for minimatch ^10, which has a glob-pattern denial of
  service below 11.0.1 and quadratic compile time and cache growth below 11.0.8 (Dependabot alerts 3, 11–13). minimatch 11 has no `makeRe()`, so
  `patches/vscode-languageclient@11.0.0.patch` (`patchedDependencies`) checks `set.length === 0`
  instead; `apps/vscode/test/language-client-minimatch.test.ts` runs the client's glob matching
  on it. The Dockerfile copies `patches/` before `pnpm fetch`. Drop the override and the patch once
  vscode-languageclient depends on minimatch ≥ 11.0.8 (a client bump needs a new patch or none).
- `pnpm-workspace.yaml` overrides `vscode-languageserver>vscode-languageserver-protocol` to
  `~3.18.5`, Langium's protocol range, so one `vscode-jsonrpc` is installed and Langium's
  `ResponseError`s reach clients as errors, not as results (`packages/dsl/test/lsp-request-errors.test.ts`
  fails when the copies split). Since Langium 4.5.0 and `vscode-languageserver` 11.0.2 (which pins
  protocol 3.18.7) the two agree; the override stays as a guard against a later drift (owner, 2026-12-12).
- `pnpm-workspace.yaml` overrides `vitepress>vite` to `^6.4.4`: VitePress 1.6.4 asks for vite ^5.4
  (with esbuild 0.21), whose development server has nine Dependabot alerts fixed only in vite 6.4.4;
  vite 6 builds the same site and modules and runs `pnpm --filter c4visual-docs dev`. Drop the
  override once VitePress depends on vite ≥ 6.4.4.
- `apps/docs` builds with VitePress 1 (MIT), a dev dependency: its tree is MIT, ISC, BSD and
  Apache-2.0 plus the CC0-1.0 icon set `@iconify-json/simple-icons` (2026-12-01, all on the
  allowlist). The browser bundle the image ships as the help (Vue, VitePress's client,
  `@vueuse`, minisearch, mark.js, focus-trap) is in the image's third-party notices through
  `pnpm third-party-notices --modules apps/docs/dist/modules.json` (the Dockerfile).
- `bpmn-js` uses the bpmn.io license: **the bpmn.io watermark must stay visible.**
- No `@vscode/vsce`: its dependency `@vscode/vsce-sign` is proprietary. `apps/vscode` writes the
  `.vsix` with its own packer (fflate) and ships the bundled packages' notices in it; the release
  publishes it on the Visual Studio Marketplace with plain HTTPS requests, no registry tool
  ([ADR-0047](docs/adr/0047-vscode-extension-on-the-marketplace.md)).
- Ask before adding a runtime dependency to an isomorphic package (bundle size, browser support).
- No Structurizr or LikeC4 runtime dependencies; interop is a roadmap import/export feature.
- Dependabot (`.github/dependabot.yml`) opens weekly PRs: npm minor/patch as one group, each major
  on its own, GitHub Actions as one group, each new version after a cooldown of 3 days (none for
  the Node and PostgreSQL images, whose tags are rebuilt often). The CI-only tools' Dockerfiles
  live in `ci-images/`, not `.github/`, where GitHub refused the `docker` entry's PRs; the
  Dockerfile's Node image has an entry of its own.
  Base images (the Dockerfile's `node:24-trixie-slim`,
  `compose.yaml`'s `postgres:17`, the scan's Trivy) are pinned by digest; Dependabot's `docker`
  and `docker-compose` entries propose new digests weekly and ignore majors, which are bumped by
  hand (a PostgreSQL major needs a dump/restore). `compose.quickstart.yaml` pins the same
  `postgres:17` digest twice (services `quickstart` and `postgres`); `scripts/quick-start.test.mjs`
  holds both to `compose.yaml`'s, so they move in the same PR. Dependabot's `docker-compose`
  entry reads every root `compose*.yaml` and rewrites each `image:` line of the old digest, so its
  PR moves all three (per dependabot-core's source): should one leave the file behind, copy the
  digest by hand. `deploy/kubernetes/base/postgres.yaml` pins it too; its `docker` entry shares the
  multi-ecosystem group `postgres` with the compose entry, so the same PR moves it
  (`scripts/base-images.test.mjs` fails when it does not: copy the digest there by hand).
  `.github/workflows/images.yml` rebuilds the image without cache every Monday and scans it with
  Trivy. A Playwright bump also needs `pnpm ci-runner up` (the runner image installs
  Chromium's system packages for that version), and a Chromium or runner-image change may need
  the guide screenshots (`docs/img/`, compared pixel for pixel; the README's in `docs/img/readme/`)
  retaken with `pnpm e2e --retake-guides` and the BpmnView screenshot baselines from the failed e2e
  job's `playwright-report` (apps/web/CLAUDE.md, Screenshot baselines and Guide screenshots).
  `vscode-languageclient` is ignored there and bumped by hand with its patch: pnpm refuses an
  unused patch (ERR_PNPM_UNUSED_PATCH). An IBM Plex bump also needs `node scripts/text-widths.mjs
  advances` (`scripts/text-widths.test.mjs` fails otherwise) and `node scripts/text-widths.mjs
  measure` (packages/views' text-width fixture).

## Release

- **Identity.** The root `package.json` version is canonical; all app/package manifests
  match it, and a chosen non-placeholder release has a matching CHANGELOG heading
  (`scripts/version.test.mjs`). Source images stamp `C4V_VERSION` (matching version/tag or
  development label) and `C4V_COMMIT` (full source SHA) as build arguments; .git stays out of
  Docker. Compose-stack builds resolve the checked-out SHA before building. Runtime health,
  sessions/About, startup log and MCP identify the same build. Public version fingerprinting is
  an explicit trade-off, documented in the security guide.
- **Workflow.** `release.yml` builds multi-architecture OCI output and artifacts.
  **Manual dispatch always rehearses**, including when a tag ref is selected: no login, push,
  release, signature or OIDC request. Only a push event plus a `v*` tag reaches the isolated
  publisher, after canonical version/changelog and actual exact-head CI/Images gates (the CI
  jobs of `REQUIRED_CI` in `scripts/release.mjs`: verify, server, docker, e2e, kubernetes and
  extension; the last two run their smoke tests on every non-PR run). Existing
  GitHub releases (including drafts, from the write-permitted publisher's paginated listing) or
  registry version tags refuse publication; auth/network/malformed responses fail closed. The
  publisher pushes by digest with no tag, verifies the remote index, signs the digest and
  `SHA256SUMS`, only then adds the version tag and creates the GitHub release last, so a
  failure before the tag leaves no pullable version and a rerun is safe. It never clobbers or
  replaces a publication. After the release, the job `extension` (`needs: publish`) uploads the
  release's `.vsix` to the Visual Studio Marketplace
  ([ADR-0047](docs/adr/0047-vscode-extension-on-the-marketplace.md)): idempotent and
  re-runnable alone, skipped with a notice without `VSCODE_MARKETPLACE`, a prerelease never.
  The preparation chooses no version, tag, date, support policy or
  go-public setting; [docs/process/release.md](docs/process/release.md) is the owner's runbook.
- **Pinned tools.** Every action in every workflow is pinned by commit SHA with a version comment;
  the privileged QEMU emulator (`tonistiigi/binfmt`) and BuildKit (`moby/buildkit`, which
  writes the SBOM and provenance) by version and digest, bumped by hand (Dependabot does not read
  action inputs). `ci-images/skopeo/Dockerfile` (official stable container, Apache-2.0, digest
  pinned, Dependabot) is an isolated CI tool: each scan reads a materialized single-platform
  Docker-save archive whose config hash/architecture matches the original OCI; the original OCI
  and attestations remain publication inputs. `release.yml` keeps no build-cache prune of its
  own: the runner's `job-completed.sh` trims it after every job.
- **Image name and attestations.** The OCI export is named from the canonical metadata image
  reference (lowercase repository and encoded imageTag), shared with the publisher; naming
  performs no push or Git tag. Every generated SPDX/SLSA statement binds its subject digest to its
  exact platform image; outer OCI attachment alone is insufficient.
- **Inventories.** `scripts/sbom.mjs` writes deterministic CycloneDX 1.6 with npm purls
  from the same package records as the notices. The image carries `/app/c4visual.cdx.json`; the
  CLI and VS Code build inventories from their actual bundled module sets, with a sidecar for each
  release asset and an embedded copy in the `.vsix`. Keep their turbo inputs current.
- **Release notes.** `prepare` copies the CHANGELOG section (`Unreleased` while the version is
  `0.0.0`) byte for byte into the GitHub release body. It refuses text before the first `###`
  heading and any heading other than Added, Changed, Deprecated, Removed, Fixed and Security,
  except a first `### Upgrade notes` block: exactly `Database schema` (`unchanged` | `migrates
  forward (backup first)`), `PostgreSQL image`, `Configuration`, `Manual steps`, none empty
  (`upgradeNotesOf`, the metadata's `upgradeNotes`); the CHANGELOG lint (`changelogProblems` in
  `scripts/release.test.mjs`) requires it in every release after 0.3.4 and a non-empty Unreleased.

## Operations

Operations: reference Compose rotates both services' logs with the `local` driver;
optional memory/PID limits are sized in docs/operate/install.md. Public health also checks repository
readiness without writing. Backup examples keep a private matching pair outside the checkout;
partial-restore diagnostics and create-only archive recovery recipes preserve closed history.
