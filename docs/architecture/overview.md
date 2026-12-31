# Architecture overview

How C4visual is built: its context and containers, the compile pipeline, storage, permissions, the
key flows, rendering and deployment. The decisions behind it are the [ADRs](../adr/README.md), linked
where they apply.

## 1. Context

One C4visual install serves one company ([ADR-0001](../adr/0001-self-hosted-single-tenant.md)).

| Actor / system | Interaction |
|---|---|
| **Management** (role `viewer`) | Reads landscape, capability map, process map and overviews; comments on processes |
| **KeyUser** (role `keyuser`, scoped to departments) | Reads everything; proposes changes to their department; approves its documents ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)); sets its processes' review status ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)) |
| **Expert** (role `expert`) | Uploads/edits DSL and BPMN, reviews proposals, merges, manages scenarios |
| **Admin** (role `admin`) | Users, role mapping, departments, settings, AI enablement |
| OIDC provider | Login: Microsoft Entra ID, Keycloak, ADFS, any OIDC-compliant IdP |
| External git remote *(optional)* | Push mirror of the company repo (GitHub, GitLab, Azure DevOps) |
| SMTP server *(optional, off by default)* | Notification mails about change proposals, interview invitations and scheduled value stream reviews (ADR-0036) |
| Anthropic API *(optional, off by default)* | Interview assistant and AI drafting of DSL changes (ADR-0017); the AI review of a value stream and the draft proposals from its ideas (ADR-0045) |
| MCP clients | Claude, Copilot etc. query the model and propose changes |
| Anonymous visitors *(public demo only)* | Read the demo company as one shared `viewer` ([ADR-0037](../adr/0037-public-read-only-demo.md)) |

## 2. Containers

```mermaid
flowchart LR
  users(["Management · KeyUser · Expert · Admin"])
  subgraph install["C4visual install (one per company, Docker)"]
    web["Web app<br/>React SPA"]
    srv["API server<br/>Fastify · auth · compile cache · MCP endpoint"]
    repo[("Company git repo<br/>catalog/ · departments/ · *.bpmn")]
    db[("PostgreSQL<br/>users · roles · sessions · comments · reports · caches")]
  end
  idp["OIDC provider"]
  mirror["External git remote<br/>(optional mirror)"]
  llm["Anthropic API<br/>(optional)"]
  mcp["MCP clients"]
  cli["c4visual CLI<br/>(CI, local folders)"]
  vsc["VS Code extension<br/>(local checkout)"]

  users --> web --> srv
  srv --> repo
  srv --> db
  srv --> idp
  srv -.-> mirror
  srv -.-> llm
  mcp --> srv
```

- **Web app** (`apps/web`): static SPA served by the server. Runs view derivation and layout in Web
  Workers. The Monaco DSL editor runs the Langium language server in a worker.
- **API server** (`apps/server`): Fastify. Owns the git repo, compiles workspaces and plans edit
  operations with `packages/engine` in worker threads (off the event loop), caches results by
  commit SHA, enforces roles and department scope, exposes the REST API (`packages/api-contract`)
  and the MCP endpoint (Streamable HTTP, `POST /mcp`).
- **Company git repo**: a bare repository on a volume. The single source of truth for architecture
  facts ([ADR-0004](../adr/0004-app-managed-git-repository.md)).
- **PostgreSQL**: app data + derived caches only (the compiled models, and `document_texts` for the search in
  documents). Can be rebuilt from git, except the app data:
  users and roles, local accounts, MCP connections, proposal metadata and comments, comments on
  processes and steps (`element_comments`, [ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)),
  the reports of readers, without who sent them (`reader_reports`,
  [ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)), colour profiles (`colour_profiles`, [ADR-0039](../adr/0039-colour-profiles-are-app-settings.md)), the areas that are
  switched off (`areas_off`, [ADR-0055](../adr/0055-areas-switched-off.md)), AI
  settings, the pictures and approvals of documents (`pictures`, `document_approvals`, `document_facts`,
  `document_confirmations`,
  [ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)), Word files on their way to becoming
  documents (`word_import*`, a day at most), value stream reports with their drafts and schedules
  (`value_stream_report*`, [ADR-0045](../adr/0045-value-stream-ai-review-report.md)), interviews and
  their invitations, the mail outbox and the audit log ([Backup and restore](../operate/backup.md)).
- **Help** (`apps/docs`): the documentation site, built into the image and served by the server
  under `/help` ([ADR-0011](../adr/0011-i18n-de-en.md)).
- **CLI** (`apps/cli`): validates and compiles a folder or git ref offline (CI pipelines, consultants'
  laptops), diffs two refs, imports a spreadsheet into a folder, exports views, the AI context
  pack and the dbt file, and serves MCP over stdio.
- **VS Code extension** (`apps/vscode`): the language server and preview on a local checkout,
  published on the Visual Studio Marketplace ([ADR-0047](../adr/0047-vscode-extension-on-the-marketplace.md)).
  It bundles the same packages as the CLI (dsl, engine, views) and does not need the CLI.

## 3. The company workspace (repo layout)

```
c4visual.json                    # { "dslVersion": "0", "defaultLocale": "de" } and the other settings
catalog/                         # owned by IT/Experts: shared elements
  organization.c4v               #   company, legal entities, sites
  systems.c4v                    #   systems with modules/containers
  masterdata.c4v                 #   Stammdaten + transaction data
  interfaces.c4v
  capabilities.c4v
  ot.c4v                         #   shop-floor zones and assets
  value-streams.c4v              #   value streams and their stages (spec 1.3)
  schemas/*.c4v                  #   physical schemas, tables, columns (spec 1.2)
  **/*.md                        #   texts of guides to systems (spec 1.6)
departments/
  <department-id>/               # owned by that department (KeyUser scope)
    <any-name>.c4v               #   department block: roles, usage, local elements, processes
    processes/*.bpmn             #   BPMN 2.0 files referenced by its processes
    **/*.md                      #   texts of its work instructions and test cases (spec 1.6)
```

Catalog files may be split and named freely; only the folder decides ownership. See
[language specification §3](../reference/language-specification.md#3-files-and-workspace-layout).

## 4. Compile pipeline (`packages/engine`)

```mermaid
flowchart LR
  F["FileSet<br/>files at a git ref"] --> P["Parse<br/>Langium"]
  P --> L["Link<br/>typed namespaces,<br/>department-local first"]
  L --> B["Build<br/>AST → model partials<br/>+ provenance"]
  B --> M["Merge<br/>company model"]
  M --> X["BPMN link<br/>bpmn-moddle"]
  X --> V["Validate<br/>domain rules"]
  V --> R["CompileResult<br/>model + diagnostics"]
```

- **Input:** `FileSet` = POSIX path → content, read by `packages/workspace` from a folder or git
  ref, and beside it the list of the documents' texts (path, content id, whether readable): a text is no compile
  input ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)). The engine itself does no IO.
- **Output:** `CompileResult { model: CompanyModel, diagnostics: Diagnostic[], stepSequences,
  bpmnCoverage, stats }` (`stepSequences` = BPMN step order and flow graph per process, the input
  of the process rules and the journey view; handovers follow the flows, ADR-0030),
  JSON-serializable and deterministic (sorted by stable keys). An unsupported `dslVersion` in
  `c4visual.json` yields only C4V-FILE-005. A `.c4v` or `.bpmn` file outside the layout is
  reported as C4V-FILE-006, a department `.bpmn` file no process names as C4V-PR-008.
- **Element keys:** `<namespace>:<path>`, e.g. `element:erp.pps`, `data:material.dispo`,
  `org:einkauf`, `process:o2c`, `role:vertrieb.innendienst`, `interface:erp_mes_fa`,
  `capability:beschaffung`, `field:kunde.nummer`, `measure:nettoumsatz`,
  `report:monatsbericht` (ADR-0040), `schema:erp_dbo.rechnungskopf.nummer` (ADR-0042),
  `valueStream:auftragsabwicklung`, `stage:auftragsabwicklung.auftrag` (ADR-0043),
  `document:einkauf.bestellung_anlegen` (ADR-0049). Keys are used in URLs, comments, diffs, MCP
  and permissions.
- **Provenance:** every element knows its file, source range, owning department (or catalog) and
  whether it is `local`.
- **Analyses** (pure functions over the compiled model in `packages/model`, no compile stage;
  views, findings and MCP call them):
  - *Process journey:* ordered steps → systems → interfaces, including Medienbruch detection
  - *Master-data lineage:* per object/group: leading system, consumers, carrying interfaces, gaps
  - *Capability coverage:* capability → supporting systems/modules, gaps and overlaps
  - *OT boundary:* interfaces crossing ISA-95 levels, direct OT → level-4 connections
  - *Value streams:* the process map, predecessors and follow-ups, hand-off hints and the
    rule-based maturity score per value stream (ADR-0043)
  - *Linked processes:* the process a step calls and, derived from it, where a process is used; the
    data is not followed into the called process
    ([ADR-0048](../adr/0048-a-step-calls-a-process.md))
  - *Business data model:* facts, dimensions and their roles, KPI lineage and, over the physical
    layer, join paths and column lineage (ADR-0040, ADR-0042)

The server caches `CompileResult` by commit SHA (PostgreSQL + in-memory LRU). The table is pruned at
startup and every hour: it keeps the newest rows, the rows opened within an age
(`last_used_at`), and the results of the commits branches and tags point to. The CLI and the browser editor run the same
engine.

- **Incremental compile:** `createCompiler({ session? })` keeps one workspace compiled across
  changes (`load(files)`, `update({ upsert, delete })`) for the live preview, the process editor
  and working copies. It links on a `dsl` workspace session, which can be a language server's, so
  an edit re-parses only the changed files: only relinked `.c4v` files get a new partial model,
  and a BPMN file is re-parsed only when its content changed. Merge, BPMN links and rules run on
  the whole model every time, so each result deep-equals `compile()` of the same files.

## 5. Storage and versioning (`packages/workspace`)

| Ref | Meaning | Lifetime |
|---|---|---|
| `main` | Current state of the company (Ist) | permanent |
| `scenario/<slug>` | To-be scenario (Soll), e.g. `scenario/erp-2027` | long-lived |
| `proposal/<n>` | Change proposal #`<n>` by a KeyUser or Expert, or from an interview | until merged/closed |
| `proposal/<slug>` | Change proposal pushed by git (slug with a letter), registered with a number | until merged/closed |
| `refs/archive/proposal/<n>` | Head of a closed proposal; never listed or cloned | permanent |
| `refs/archive/scenario/<slug>` | Head of an archived scenario; a slug archived again takes `<slug>.<n>` (n ≥ 2); never listed or cloned | permanent |
| tag `snapshot/<slug>` | Frozen, named version, e.g. `snapshot/ist-2026-q4` | permanent |
| `refs/demo/<slug>` | Read-only demo company beside real data (ADR-0035); listed, never written, cloned, pushed or mirrored | permanent |

- Bare repository, **no working tree**. Writes use git plumbing (`hash-object`, `mktree`,
  `commit-tree`) and `update-ref <ref> <new> <expected-old>`, a compare-and-swap that makes
  concurrent writes safe (retry on conflict).
- Merges of proposals/scenarios use `git merge-tree --write-tree` (git ≥ 2.38), still without a
  working tree. Conflicts are shown in the UI and resolved by an Expert.
- **Proposals (** [ADR-0023](../adr/0023-change-proposal-workflow.md)**).** Numbers come from a
  PostgreSQL identity, skipping any number already used in git (branch, archive ref or merge
  trailer); metadata, events, comments and stored operations live in PostgreSQL, the
  content and the heads in git. A merge is a merge commit (first parent the target head, trailer
  `C4visual-Proposal: <n>`) with CAS on the reviewed proposal and target heads. A refresh merges
  the target into the proposal, never rebases. Scope checks use
  `changedPaths(mergeBase(target, head), head)`; `isAncestor` tells a fast-forward from a
  rewrite, and closing a proposal moves its head with `createRef` and `deleteBranch` (both with
  compare-and-swap) to `refs/archive/proposal/<n>`. The full API is in
  [`packages/workspace/CLAUDE.md`](../../packages/workspace/CLAUDE.md).
  `ProposalService` (`apps/server/src/proposals/`) is the only writer of proposal branches.
- The commit author is the authenticated user for app-written commits; pushed commits keep the
  author the client wrote ([ADR-0024](../adr/0024-api-tokens-and-git-access.md)). AI
  commits name the AI and the requesting user.
- **One commit per save** ([ADR-0021](../adr/0021-one-write-path.md)): every
  channel's change becomes `FileChanges { upsert: [{ path, content }], delete: [path] }`, and the
  server commits it on the edited ref with compare-and-swap: on the base commit the client loaded
  for saves that send `FileChanges`, on the re-planned head for edit operations
  ([ADR-0022](../adr/0022-semantic-edit-operations.md)); 409
  `ref_changed` if the ref moved. App-written commits end with the trailers
  `C4visual-Origin: <origin>`, one `C4visual-Renamed-Key: <from> -> <to>` per renamed element key,
  one `C4visual-Moved-Path: <from> -> <to>` per move the client recorded (the review and the
  merge of a proposal map them, and the scenario compare) and, on proposal merges,
  `C4visual-Proposal: <n>`.
- **Audit** ([ADR-0021](../adr/0021-one-write-path.md)): every ref update calls one
  `recordAudit` port (user, token, transport, origin, ref, old -> new, changed paths); token and
  role-mapping changes, admin redactions of a closed proposal's texts, admin deletes of
  a closed proposal's comments (in the delete's transaction) and edits of an open
  proposal's title or description (in the edit's transaction) too. Events are
  app data for admins (`audit_events`, `GET /api/v1/admin/audit`), kept 365 days by default
  (`C4V_AUDIT_RETENTION_DAYS`). Beside them, outside that retention, `app_commits` lists the
  commits the app wrote (commit id and whether it was planned from edit operations, no person): only their rename and move trailers count in the compare and a scenario proposal's
  review; and `pushed_merges` where a ref stood before an update that brought merges made with a git client (two commit ids, no person, no time),
  for the history of documents.
- **Scenarios and snapshots** (a clarification of 2026-11-11, following ADR-0008 and ADR-0021, recorded in
  [ADR-0004](../adr/0004-app-managed-git-repository.md#update-2026-11-11)): Experts and admins
  create `scenario/<slug>` and tag `snapshot/<slug>` and archive a scenario. Archiving moves the
  head to `refs/archive/scenario/<slug>` (create-only) and deletes the branch (both with
  compare-and-swap) and is refused while an open proposal targets the scenario. Each creation and
  archive is audited with the server-set origin `ref`, which no client may send; these ref changes
  write no content, so the gate does not run. Snapshots are never moved or deleted.
  `POST /api/v1/scenarios` `{ name, from }` creates `scenario/<name>` at the commit of
  `main`, a scenario or a snapshot, create-only (409 `conflict` if it exists); the base must share
  a merge base with `main`, the push rule (422 `unrelated_histories`).
  `POST /api/v1/snapshots { name, ref, note? }` tags the head of `main` or a scenario as
  `snapshot/<name>` with the caller as tagger and the note in the tag message; `GET /api/v1/refs`
  lists each snapshot with that date, author and note, read from the tag.
  `POST /api/v1/scenarios/:slug/archive` archives `scenario/<slug>`: 409
  `proposal_open` while an open proposal targets it (the check and the archive run under the
  scenario's key in the proposal service, under which every proposal create writes its row after
  checking its target, so a proposal created meanwhile is refused with 404 `ref_not_found` or
  holds the archive back; the archive waits for that key a bounded time, then answers 409
  `ref_busy` with a retry hint); otherwise creating the archive ref and
  deleting the branch run as one `update-ref` transaction (`GitWorkspace.archiveBranch`), both
  against the head just read,
  so a head that moved meanwhile is 409 `ref_changed` and neither ref changes. A slug re-created
  after its archive and archived again takes the next free generation,
  `refs/archive/scenario/<slug>.<n>` (ADR-0004 clarification 2026-11-12), so a re-used slug
  is never refused for good.
  "Aus main aktualisieren" ([ADR-0023 update 2026-11-12](../adr/0023-change-proposal-workflow.md#update-2026-11-12)) brings
  `main`'s later commits into a scenario: `GET /api/v1/scenarios/:slug/refresh` shows the conflicts
  and the files each side changed, `POST …/refresh/preview` the gate's verdict, and
  `POST …/refresh { from?, expectedHead, expectedMainHead, resolutions? }` writes one merge commit
  on `scenario/<slug>` (parents: the scenario head, the source's head; tree from `git merge-tree`;
  compare-and-swap on both heads, 409 `ref_changed`; origin `merge`, audited). Never a rebase; the
  source `from` is `main` by default or another scenario ([ADR-0023 update 2026-11-14](../adr/0023-change-proposal-workflow.md#update-2026-11-14)), which
  the conflicts route takes as `?from=`; 422 `invalid_changes` `up-to-date` when the source brings
  nothing in.
  Conflicts are resolved per file as for a proposal refresh, and an error blocks only when it is
  new against both heads ([ADR-0021](../adr/0021-one-write-path.md#update-2026-11-12-scenario-refresh)).
  Experts and admins with the `commit` scope only; MCP and the interview never refresh a scenario.
  `POST /api/v1/scenarios/:slug/proposals { title, description?, expectedHead }` (ADR-0023
  update 2026-11-12, "Als Vorschlag für main") creates `proposal/<n>` at the scenario's head with target
  `main` and origin `scenario` through `ProposalService`, a copy of the scenario that the merge
  brings into `main` as one merge commit; the scenario stays. Experts and admins only; one open
  proposal per scenario (409 `proposal_open`), 422 when the scenario changes nothing against its
  merge base with `main`, 409 `ref_changed` when the scenario moved since the dialog showed
  `expectedHead`. `GET /api/v1/scenarios/:slug/proposal` names the newest proposal made
  from the current scenario for the scenario note ("Vorschlag #n für main ist offen.", "Mit
  Vorschlag #n in main übernommen."). `POST /api/v1/scenarios/:slug/proposal/follow
  { expectedHead, expectedProposalHead }` ("Vorschlag nachziehen") fast-forwards the open
  proposal to the scenario head (compare-and-swap on both heads, a `committed` event with origin
  `scenario`, audited); when both moved, 409 `proposal_diverged` and nothing moves. Experts and
  admins, scope `propose`; the GET answer carries `follow { head, scenarioHead, state }` while the
  proposal is open.
- **Demo company**: `POST /api/v1/admin/demo` (admins) loads Muster
  Antriebstechnik in German or English (the German files with other texts, #1027) onto an empty repository: the predecessor state onto `main`, the snapshot
  `snapshot/ist-2026-q3`, the demo company onto `main`, the scenario `scenario/soll-2027` and
  its overlay, each step through its own write path (upload with the gate, origin `upload`; the
  snapshot and scenario services, origin `ref`) and audited. Refused (409 `conflict`) once any
  ref exists or a push mirror is configured; there is no remove action, starting over means new
  volumes. The image carries the example and the demo layer below `/app/demo`.
- **Demo beside real data** ([ADR-0035](../adr/0035-read-only-demo-refs.md)):
  `POST /api/v1/admin/demo-refs` (admins) writes the same demo as read-only refs `refs/demo/*`
  (`demo/main`, `demo/ist-2026-q3`, `demo/soll-2027`) in one ref transaction, beside the
  company's refs. The ref switcher lists them under "Demo"; no write path, push or mirror reaches
  them, and clones never see them. Refused once a demo ref exists; no remove action.
- **Git access** ([ADR-0024](../adr/0024-api-tokens-and-git-access.md)): Experts and
  admins clone and fetch `<C4V_PUBLIC_URL>/git/c4visual.git` over smart HTTP (protocol v0 and v2;
  `upload-pack` and `receive-pack --stateless-rpc` spawned by the server) with an API token as the
  Basic password; cookies are ignored. Pushes to `main` and `scenario/*` are fast-forward only,
  never delete and pass `authorizeChange` and the "no new errors" gate in `pre-receive`, which
  calls the server back over a per-push local socket while the pushed objects sit in git's
  quarantine; refused objects are dropped. `core.hooksPath` is set on the command line (the
  repository holds no hooks), with `receive.fsckObjects` and a size limit. Pushes to
  `proposal/<slug>` and open `proposal/<n>` go through `ProposalService`; tags and unmanaged refs
  are refused; `post-receive` records the audit event per ref, and when it never called back
  (the hook killed after git moved the refs), the push session records each moved ref once
  receive-pack exited.
- **Semantic diff** between any two refs is computed on compiled models (`packages/model` diff):
  elements added, removed or changed by key, with the changed fields and their values. Relations
  are key fields, so changed relations are field changes (an interface's target, a step's system).
  Given the change's renamed keys (an edit plan's, a proposal's trailers), a renamed element is one
  changed element with a `key` change instead of a removal plus an addition, and references that
  only follow the new key (an interface's `source`, a part's `parent`) are no change.
  A value scale (`propertyScale`) is no element; the diff lists the scales added, removed or
  changed by property, with their values, and they count as changes beside the elements.
  This powers upload previews, proposal reviews and Ist/Soll comparison:
  `GET /api/v1/compare?base=&head=&mode=fork|direct` diffs the merge base of two
  refs against `head` (`fork`, the default: only what a scenario changes, also after `main` moved)
  or the two as given (`direct`, e.g. a snapshot against `main`), from the compile cache. Its
  renamed keys and recorded moves are the trailers of the commits the app wrote (the `app_commits`
  record, not a push's), and `baseCommitsSinceFork` counts the commits `base` gained
  since the merge base.
- **Push mirror** (optional, [ADR-0031](../adr/0031-push-mirror.md)): push only,
  never pull. After each ref update of `main`, `scenario/*` or `snapshot/*`, at startup and in a
  10-minute sweep, the server force-pushes exactly those namespaces (pruned within them, never
  `proposal/*` or `refs/archive/*`) to one `https://` remote set by `C4V_MIRROR_URL` and
  `C4V_MIRROR_TOKEN` / `C4V_MIRROR_TOKEN_FILE`; the environment is the only configuration.
  The token reaches git only as a `GIT_CONFIG_*` header in the push's environment
  (`protocol.allow=never` + https, no redirects). Single-flight with backoff; the status lives in
  memory and only admins see it, from a session. A failed push is logged and never undoes a
  write. The mirror is not a PostgreSQL backup, and the external repository exposes the map.

## 6. Authentication and authorization

- OIDC Authorization Code + PKCE (`openid-client`). Entra ID preset; any OIDC IdP by configuration.
  A local bootstrap admin (from env vars) exists for first setup and break-glass access.
- **Local accounts** ([ADR-0038](../adr/0038-local-accounts.md)) for an install without a company
  login (`C4V_LOCAL_ACCOUNTS`, `auto`: on exactly without OIDC): an admin creates them in the app,
  PostgreSQL holds their scrypt hash, and their roles are direct role assignments like anyone's.
  A one-time password starts no session; the person sets their own first.
- Server-side sessions (PostgreSQL), HttpOnly + SameSite cookies. API tokens for MCP clients and
  git; `POST /mcp` accepts an API token, an OAuth access token or the session cookie, `/git` only
  a token.
- **MCP sign-in** ([ADR-0034](../adr/0034-mcp-oauth.md)): C4visual is the OAuth 2.1
  authorization server of `/mcp` in front of the install's sign-in. MCP clients register
  themselves, the user allows them on the consent page `/oauth/consent` with a session, and the
  client gets an access token for `/mcp` only (1 hour) and a rotating refresh token; a connection
  ends after 90 days and is listed and revoked like an API token.
- IdP group claims map to roles and departments (configured by the admin).
- **Public demo** ([ADR-0037](../adr/0037-public-read-only-demo.md)): with
  `C4V_PUBLIC_DEMO=true` anonymous visitors get a one-hour session of one shared user with the
  role viewer, narrowed by the same access check to reads over REST. The mode starts only on the
  demo company and never together with OIDC, a push mirror, an AI key, a mail server, git access
  or MCP sign-in.

| Action | viewer | keyuser | expert | admin |
|---|:-:|:-:|:-:|:-:|
| Read the whole company model, all refs | ✓ | ✓ | ✓ | ✓ |
| Comment | ✓ | ✓ | ✓ | ✓ |
| Report a mistake without a name ([ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)) | ✓ | ✓ | ✓ | ✓ |
| Read and settle such reports, KeyUsers those of own department | | ✓ | ✓ | ✓ |
| Propose changes to own department(s) | | ✓ | ✓ | ✓ |
| Commit the review status of own department's processes ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)) | | ✓ | ✓ | ✓ |
| Merge, decline and ask back on a proposal of nothing but own department's documents ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md), login session only) | | ✓ | ✓ | ✓ |
| Upload / commit to `main` and scenarios, merge other proposals | | | ✓ | ✓ |
| Save as proposal instead of committing ("Als Vorschlag speichern") | | | ✓ | ✓ |
| Create snapshots and scenarios | | | ✓ | ✓ |
| Load the demo company into an empty install | | | | ✓ |
| Set who is warned about missing work instructions on its page, one commit to `main` ([ADR-0050](../adr/0050-missing-instruction-warning-follows-the-department.md); Experts can edit the file) | | | | ✓ |
| Users, role mapping, departments, settings, AI | | | | ✓ |

Interview invitees (ADR-0017) hold no role and so no column: they hold a transport-bound
grant for one department, described under **One authorization function** and **Proposals** below.

Department scope is **path-based**: a KeyUser of `einkauf` may change files under
`departments/einkauf/**`. Shared elements are requested via `local` declarations, not by editing
the catalog. See [ADR-0008](../adr/0008-roles-department-scope-oidc.md). Two narrow exceptions,
both for operation proposals from the guided forms and the interview only: a proposal may add or
remove the KeyUser's own department in a catalog group's `maintainedBy` (`setMaintainedBy`,
[ADR-0026](../adr/0026-keyuser-maintained-by.md)), and it may add and describe the fields of the
department's data ([ADR-0041](../adr/0041-keyuser-fields-of-department-data.md)): `addField` and
`setElementField` on a field, with name, meaning, code list, other names and caveats only, on a
catalog group the department `maintainedBy` or catalog transaction data its own process steps
`writes` (a line through its header). Type, key, references, unit, the leading system and the
record structure stay with IT, and so do physical schemas: neither exception covers the schema
operations (`addSchema`, `addTable`, `addColumn` and their field setters,
[ADR-0042](../adr/0042-physical-sources-and-dwh.md)). The server reads whose data it is on the files it plans on (the
target's head, the merge base for a proposal's replay), never on the batch's result, so a batch
cannot open a group for itself. Uploads, the editor, MCP `propose_change` and git stay
path-limited.

**API tokens** ([ADR-0024](../adr/0024-api-tokens-and-git-access.md)). Every role
creates its own tokens from a session, with scopes `read`, `propose` and `commit` (viewer: `read`;
keyuser: `read`, `propose`; expert and admin: all), `[read]` by default. Effective rights = the
owner's current grants ∩ the scopes ∩ the transport rules. `read` covers reads, previews, the MCP
read tools and git fetch; `propose` covers proposal create, append, withdraw, comments, a clean
refresh and pushes to `proposal/<slug>`; `commit` covers direct commits and uploads to `main` or a
scenario, merge, decline, a refresh with resolutions and pushes to `main` or `scenario/*`. So a
`[read, propose]` token never changes `main`. Token, role-mapping, role-assignment, audit and
settings routes are session only (403 `session_required`). A 401 on `/mcp` carries
`WWW-Authenticate: Bearer realm="C4visual"` and, with MCP sign-in on, `resource_metadata`
(ADR-0034).
A token keeps the expiry its owner chose (at most 365 days) with no inactivity pause; admins list
and revoke every token, also all tokens of one person at once. OIDC groups refresh only at
sign-in, so a person removed from the IdP keeps the grants of their last sign-in on their tokens
until a token expires or an admin revokes it: offboarding relies on the company's leaver process
plus admin revoke, and admins remove a leaver's direct role assignments and end their login
sessions in Administration, so open sessions stop carrying the IdP groups of the
last sign-in at once. Startup revokes the sessions and tokens of users whose sign-in provider is no longer
configured.

**One authorization function** ([ADR-0021](../adr/0021-one-write-path.md)): every
route, MCP tool, git hook and the interview call `authorizeChange(principal, { action, target,
paths, transport })` with `action` `read | propose | commit | merge`.

- **Who writes where:** Experts and admins commit to `main` and `scenario/*` directly (editor,
  forms, modeler, uploads, git push); every Expert save dialog also offers "Als Vorschlag
  speichern". KeyUsers propose, except a process's review status in their own department, which
  they commit directly ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)). AI
  and MCP always propose (invariant 10): MCP and the interview never write directly to `main` or a scenario; their result is committed to a proposal
  branch, and a person merges it: an Expert, or a KeyUser when it changes nothing but documents of their department (below). An interview proposal gets a light review: the department head
  confirms the summary at the end of the interview, and the Expert merges the one proposal with
  its plain-language summary in one click (ADR-0017). An admin "protect main" switch is
  backlog.
- **Principal:** a role or none, departments, token scopes (a session has all) and
  transport-bound grants. The **transport** (`rest | mcp | git | interview`) comes from the
  endpoint, never from the client. An ADR-0017 invitation is a grant of `read` and `propose` on one
  department over the `interview` transport only.
- **`grantAware` routes** admit a `role: null` principal with a matching grant; the handler then
  calls `authorizeChange`. Every other route refuses principals without a role.

**Proposals.** Every role reads and comments; KeyUsers create and update proposals within
their departments; Experts and admins also refresh with conflict resolutions, decline, merge and
mark a comment as a Rückfrage; a KeyUser merges, declines and asks back when the proposal changes nothing but documents
of their department, decided by the server from the merge result
([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)); the author withdraws. Merge, decline and resolve need a token with
the `commit` scope, so a `[read, propose]` token never changes a target. Grant-based principals
(ADR-0017 interview invitations, no role) read and propose only for their one department over the
interview transport. The full matrix is in
[ADR-0023](../adr/0023-change-proposal-workflow.md#permissions).

## 7. Key flows

**Upload.** An Expert uploads `.c4v`/`.bpmn`/`.md` files or a zip → the server overlays them on the
target ref's tree → compiles → shows diagnostics and the semantic diff → on confirmation (and no
errors) commits to the target ref. The upload uses the "no new errors" gate of the edit
flow below instead of "no errors". A KeyUser stages an upload of their own department's
files the same way and sends it as a proposal (`proposeUpload`, origin `upload`, the staged
compile reused): a new `proposal/<n>` on the staged base, or, staged onto a proposal ref, one more
commit of that proposal on the staged head. Experts may send theirs as a proposal too; only they
commit.

**Edit.** The write path every channel shares
([ADR-0021](../adr/0021-one-write-path.md)): the editor, modeler and upload send
`FileChanges` against a base commit; forms and review actions send edit operations that the
server plans into `FileChanges` ([ADR-0022](../adr/0022-semantic-edit-operations.md)); the
spreadsheet import sends a file whose rows the server turns into edit operations
([ADR-0032](../adr/0032-spreadsheet-import.md)); MCP, git push, the interview and merge
produce `FileChanges` on the server → `authorizeChange` on the changed paths, the target ref and
the transport → compile the result → the **"no new errors" gate**: `diagnosticsDelta(base,
result, { renamedKeys, movedPaths })` compares findings by code, severity, target, params and file
(ranges ignored; the file not for a finding on a renamed key), after mapping the base findings
through the renamed keys and moved paths (pairs of identical content, plus the moves the editor
recorded); an introduced error refuses the write (422
`compile_errors` with `details.introduced`), inherited errors do not, and there is no override →
one commit with the trailers, compare-and-swap on the base (for edit operations: on the
re-planned head; 409 `ref_changed`) → `recordAudit`. Experts commit to `main` or a scenario,
everyone else gets a proposal. The gate covers uploads, editor
saves, form commits, proposal create, append, merge and refresh (an error blocks a refresh only
when it is new against the proposal head and the target head), pushes to `main` and `scenario/*`,
MCP `propose_change` and the spreadsheet import's commit and proposal; pushes to proposal branches may carry errors, and their merge refuses
them.

**Editor and modeler save.** The DSL editor and the BPMN modeler (process editor) of an
Expert save with `commitChanges`: `POST /api/v1/refs/:ref/commits` onto `main` or a scenario with
`{ expectedParent, changes, message?, renamedKeys?, movedPaths?, origin: editor | bpmn | form }` (`form`: the texts of documents alone,
from the page that writes them), where
`expectedParent` is the commit the client loaded (`null` only for the first save onto a `main`
that does not exist yet). The server is stateless and checks everything again: `checkFileChanges`
with the upload limits (422 `invalid_changes`, 413) → `authorizeChange` (`commit` over `rest`:
expert or admin, token scope `commit`; 403) → the head must still be `expectedParent` (409
`ref_changed`; the client reloads, the server never moves the change onto a newer head) → overlay
and compile (a delete of a missing path or a set equal to the head is `invalid_changes`) → the
client's `renamedKeys` must be genuine renames of the change (`renamedKeysProblem`: old key gone,
new key new, same kind, injective, parts following their owner; else `invalid_changes`
`invalid-renamed-key`; also on `createProposal` and `commitToProposal`), and each entry of
the client's `movedPaths` must pair a deleted path with an upsert of a new path (else
`invalid_changes` `invalid-moved-path`) → the gate with those `renamedKeys` (from the rename
refactoring) and the moved paths (the editor's recorded moves merged with `movedPathsOf`; 422
`compile_errors`) → one commit by the user with compare-and-swap on that head, the
`C4visual-Origin`, `C4visual-Renamed-Key` and `C4visual-Moved-Path` trailers and a default
message naming the files → the staged compile cached for the new commit → `recordAudit` → 201
`{ ref, commit, files }`. Saves to
a proposal ref go through `commitToProposal`; KeyUsers and "Als Vorschlag speichern" create a
proposal.

**Guided edit.** A form or a review-queue action expresses semantic edit operations (e.g.
`addUsage`: "role `einkaeufer` uses `dms`") → `previewEdits`: `engine.applyOperations` (in the
server's compile workers) plans each one with `packages/dsl` (minimal `TextEdit`s against the
concrete syntax tree, plus `renamedKeys`), compiles once and answers the changed elements, the
diagnostics delta, the summaries and a `planHash` → `authorizeChange` runs on the planned paths →
at submit the server re-plans on the current head: an Expert's `commitEdits` lands only if the
`planHash` is unchanged (else `409 ref_changed` with a new preview); a KeyUser's operations
become a `proposal/*` branch that stores the operations and their summaries (on the author's own
proposal ref, one more commit of it: `commitToProposal` with `source: "operations"`, planned on
the previewed head) → compile + diff → an
Expert reviews and merges. Promote and map commit with origin `review` and `C4visual-Renamed-Key`
trailers. Planners refuse files with a syntax error (C4V-SYN-001, -003, -004, -005, -006 or -007). Contract:
[ADR-0022](../adr/0022-semantic-edit-operations.md).

**Spreadsheet import.** An Expert or admin brings a system inventory, an interface list, a
Stammdaten matrix, a capability map, the KPI handbook, the fields or a filtered schema list from
`.xlsx`, `.xls` or `.ods` (up to seven sheets: systems, Stammdaten, interfaces, capabilities,
measures, fields and tables) or `.csv` into the catalog
([ADR-0032](../adr/0032-spreadsheet-import.md)). The server reads the file
(`packages/import`, its own reader on `fflate` + `saxen`, shared with the CLI; the file and the needed zip
entries' declared uncompressed sizes within `C4V_UPLOAD_MAX_MB`, checked before anything is
inflated and never inflated past them; at most 1000 rows per sheet), matches each row by ID,
then by normalized name among catalog elements, and turns it into edit operations (`addSystem`,
`addInterface`, `addMasterData`, `addMasterDataGroup`, `setElementField`, `setProperty`,
`addTransactionData`, `setOrigin`; also `ensureDepartment` and `addSite` for the
departments and sites a systems sheet names, `addUsage` for its "Genutzt von" column, and
`addCapability` and `supportCapability` for a capabilities sheet, `addMeasure` and
`setMeasureField` for the measures sheet (into the departments it names), `addField` for the
fields sheet, and `addSchema`, `addTable`, `addColumn` and `setColumnField` for the tables sheet;
on a `main` without a commit the import is the first commit, with `c4visual.json` and the company) →
`previewImport` plans them with `applyOperations` on the ref's head and answers each row as
`neu`, `ändern` (old → new), `unverändert` or `übersprungen` with its issues (sheet, row, column)
plus the findings delta and a `planHash` → `commitImport` (scope `commit`, onto `main` or a
scenario) sends the same file again, re-plans on the head and lands only on an unchanged
`planHash` (else 409 `ref_changed` with a new preview); `proposeImport` (scope `propose`) creates
a proposal from the re-plan. Both pass `authorizeChange` on the planned paths over `rest` only,
the gate without override and `recordAudit`, with the server-set origin `import`. The import is
additive: it never deletes, an empty cell leaves the value, a filled list cell (`tags`, `sites`,
`carries`, a matrix's "Pflege") only adds the items the list lacks, a matrix C adds a consumer and
a changed L of an existing group is a row issue, no ID is renamed, and a name equal to a `local`
element only gives an info (no automatic `mapLocal`). The template (`importTemplate`) is the
open ref's catalog with IDs, as an `.xlsx` (the content sheets and "Anleitung") or a `.csv` per
kind, headers in the UI language; it re-imports with zero operations. Rows with issues are skipped and listed; the
rest is one commit or one proposal of 1–500 operations (the import routes only; the interview's
submit allows 200, every other channel stays at 50; the preview shows any count, a submit of 0 is `no-changes`). Viewers, MCP, git and interview grants never
import, and KeyUsers never import into the catalog. A KeyUser imports the department's local tools
(ADR-0032 update 2026-11-14): `previewLocalImport` and `proposeLocalImport` (role
`keyuser`, a `department` in the body) read a systems and an interfaces sheet as
`addLocalSystem` and `addLocalInterface` of that department, matched against its own `local`
elements and never changing one (`local_changed`), always as a proposal with every planned path in
`departments/<id>/`. `c4visual import <file> [folder]` runs the same reader, rows and planning loop
on a local folder: a preview, `--apply` writes the files; the change then reaches the
server by git push or upload.

**BPMN linking.** bpmn-js modeler with a side panel: selecting a task offers systems and data
objects; choices become `linkStep`/`setLanePerformer` operations on the department's `.c4v` file.
The browser applies them to its working copy with the same `packages/dsl` planners, without a
server call per change. The editor saves the planned `.c4v` and, if the drawing changed, the
`.bpmn` as one `FileChanges` (`commitChanges` or a proposal, origin `bpmn`,
[ADR-0021](../adr/0021-one-write-path.md)/[ADR-0025](../adr/0025-bpmn-modeler-saves.md)),
not through the edit routes; on `ref_changed` it re-applies the operations to the new head.

**Interview.** The draft tools' inputs are the same operations (`InterviewOperationSchema`
from `packages/api-contract`: `EditOperationSchema` plus the free-text fallback), applied to a
working copy after every answer; submit creates one operation proposal, with a generated `.bpmn`
as an extra file. The AI uses an operation wherever one fits; for anything else
`writeDepartmentText` writes DSL text into a new or existing `.c4v` file of the interview's own
department (`departments/<id>/**`, create or append, never the catalog or other departments),
and the summaries mark those parts "Freitext" / "free text" for the Expert's review.

**Change proposal.** Any channel (upload, editor, form, BPMN modeler, review action, MCP, git
push, interview, spreadsheet import) hands its change to `ProposalService` → it numbers the proposal, creates
`proposal/<n>` at the base commit and commits → the review page shows the semantic diff and the
diagnostics delta from the target head to the merge result (merge base to head on conflicts) →
reviewer and author talk in one comment thread, anchored to changed elements; an Expert's Rückfrage
shows the author "changes requested" until they reply, commit or refresh → a stale proposal is
refreshed by merging the target in, conflicts resolved per file by an Expert → the Expert merges
(merge commit, CAS on both heads, no new errors) or declines, or the author withdraws → the head is
archived and the branch deleted. Notifications are in-app; an install with an SMTP server also
sends mails ([ADR-0036](../adr/0036-email-notifications.md)). See
[ADR-0023](../adr/0023-change-proposal-workflow.md).

**MCP.** Tools in `packages/mcp` run against the compiled model of a ref, with the caller's
permissions. Write tools only create proposals, add to them or comment on them; they never
commit (invariant 10). `propose_change` takes the `base` commit the client read (get_file): a change to a file that differs between `base` and the head is refused
with `ref_changed` instead of undoing a collaborator's change, and replacing or deleting an
existing file without `base` with `base_required` (ADR-0021). `comment_on_proposal` adds a
comment to an open proposal, through the same `ProposalService.addComment` as the web app.
`compare_refs` reads the semantic diff of two refs through the same `compareRefModels` as
`GET /api/v1/compare`; like every MCP tool, it creates no ref. `get_context_pack` serves the AI
context pack (`packages/context-pack`, ADR-0013): the business data model of a commit as Markdown
or JSON chunks, byte-identical per commit and locale, no records; the CLI's `export context` and
the web's export menu write the same.

**Process review.** Comments on processes and steps are app data on `main`
([ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)): anchored by `process:<id>` and an
optional step, the head of `main` and a content fingerprint, moved with a rename onto `main` in the
same write, never sent to the AI. A process's review status is the property `review_status` in
its `.c4v` file; a KeyUser of its department commits it directly with exactly one server-planned
`setProcessReviewStatus` through `authorizeChange`, the gate and compare-and-swap, audited as
`process-review-status` ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)).

**Documents.** The declaration is DSL, the text a `.md` file, both in git; pictures, approvals and reports are app data
([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)). A picture is stored first (`PictureService`) and the text names it
by its hash. A text comes in from the app's editor, a Word file (`word-imports/`), an upload or git, always through the write path above. Each
update of `main` or a scenario records who stands behind a new text and what its steps looked like (`DocumentApprovals`); from that the
server tells „Schritt seit der Freigabe geändert“, the affected documents and what waits. A proposal of nothing but one department's documents
is decided by its KeyUsers ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)), worked out from the merge result, never from
the request. A reader's report stores no person and no time
([ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)).

**Value stream review.** An Expert or admin asks for an AI review of one value stream (REST session
only, while AI is on): the server builds the stream's review context (`valueStreamReviewContext`
in `packages/context-pack`, the model only), checks the token budget before sending, drops refs
outside the context and stores the report as app data per stream, commit, locale, prompt version
and model; a weekly schedule makes one when `main` changed. An idea becomes a draft of value
stream operations, planned and gated on `main` with its impact on every affected stream; only an
Expert's „Vorschlag erstellen“ turns it into an ordinary proposal of origin `ai`
([ADR-0045](../adr/0045-value-stream-ai-review-report.md)).

## 8. Rendering

- `packages/views` turns `CompanyModel` + `ViewRequest { type, focus, audience, filters }` into a
  `ViewGraph` (nodes, edges, groups, badges, legend) and computes the layout with elkjs (layered,
  compound nodes). Inputs are sorted so layouts are stable.
- `packages/diagram-ui` renders `ViewGraph`s with React Flow and BPMN with bpmn-js plus overlays
  (system/data badges per task).
- `packages/diagnostic-text` renders diagnostics (code + params) as text in German or English for
  the web, the CLI, MCP and the server: one `renderDiagnostic`, the caller says how element keys
  read ([ADR-0029](../adr/0029-diagnostic-text-package.md)).
- Views are derived, not declared ([ADR-0015](../adr/0015-derived-views.md)). The view
  catalog is in [views.md](../product/views.md).

## 9. Deployment

- One Docker image (server + SPA + help + MCP endpoint, includes `git`) and PostgreSQL.
  `compose.yaml` is the reference deployment; `deploy/kubernetes/base` (kustomize) runs the same
  image, settings and single instance on Kubernetes (one replica, `Recreate`,
  [ADR-0001](../adr/0001-self-hosted-single-tenant.md)); install, upgrades and backups are in
  [operate/install.md](../operate/install.md), login setup in
  [operate/sign-in.md](../operate/sign-in.md).
- The image (`Dockerfile`): Node 24 + git, the server and web app bundles, the third-party
  notices; runs as a non-root user with a read-only root file system.
- Volumes: `/data/repo` (bare git repo) and the PostgreSQL data directory.
- TLS terminates at the customer's reverse proxy (Caddy, Traefik, nginx, IIS ARR).
- Backups: `git bundle` of the repo + `pg_dump`. The repo alone is enough to restore all
  architecture content, except the pictures of documents and who approved their texts, which only the dump holds.
- No telemetry. Outbound connections only to the IdP and, if configured, the mirror remote
  ([ADR-0031](../adr/0031-push-mirror.md) adds `ca-certificates` to the runtime image for it),
  the Anthropic API and the company's SMTP server for notification mails
  ([ADR-0036](../adr/0036-email-notifications.md): off by default, `C4V_SMTP_URL` and
  `C4V_MAIL_FROM` from the environment only; the notifications read the proposals' timeline into
  a persisted outbox, so no write waits for a mail).

## 10. Security notes

An architecture map is a map for attackers too: it lists systems, interfaces and OT connections.

- No anonymous access, except in the opt-in public demo (`C4V_PUBLIC_DEMO=true`,
  [ADR-0037](../adr/0037-public-read-only-demo.md)), where visitors are one shared `viewer`
  narrowed to `GET` reads and the scope `read`, rate-limited, on the demo company only. Every API
  route and MCP tool declares its required role; only routes flagged `grantAware` also admit
  role-less principals with a matching grant (interview invitees).
- No channel bypasses the write path ([ADR-0021](../adr/0021-one-write-path.md)):
  every write goes through `authorizeChange`, the "no new errors" gate (no override) and
  `recordAudit`. The transport is derived by the server and never trusted from the client. Audit
  events are visible to admins only and store no IP addresses.
- Sign-ins are audited (who, local admin or OIDC); the local admin's failed ones as one event a
  minute with their number, without the name tried or an address.
- Every password sign-in (the local admin and the local accounts) is throttled in memory (`apps/server/src/auth/login-throttle.ts`): one
  scrypt check at a time with at most 8 waiting, so sign-in attempts cannot occupy libuv's
  thread pool, and 10 failures per client address (`request.ip`, `C4V_TRUST_PROXY`) in a fixed
  10-minute window; what is refused answers 429 `too_many_attempts` with `Retry-After` and
  checks nothing. No account lockout.
- A request that changes something with a session cookie must come from the app's own origin:
  `Origin` is the public URL's or the request's own host, else 403 before the handler
  (`sameOriginRequest` in `apps/server/src/auth/access.ts`). The public sign-in routes get the
  check without a cookie too; only the OAuth endpoints (`crossOrigin`) skip it. `SameSite=Lax` alone lets sibling
  subdomains and other ports of the host post the routes without a JSON body.
- MCP sign-in never redirects to a client's redirect URI before a signed-in user's allow or
  deny: clients register anonymously ([ADR-0034](../adr/0034-mcp-oauth.md)).
- Secrets only via environment variables or files; never logged, never committed.
- The optional push mirror copies `main`, `scenario/*` and `snapshot/*` to the company's git host
  ([ADR-0031](../adr/0031-push-mirror.md)): whoever can read that repository sees the map without
  C4visual's roles or audit. Its URL and token come from the environment only, so no admin
  session can point them at another host.
- AI (the interview assistant and the value stream review) is off by default; when enabled, the
  admin sees which data leaves the install.
- Uploaded files are size-limited and parsed; BPMN XML is parsed with external entities disabled.
- Every answer carries a Content-Security-Policy (own origin only, no inline scripts or `eval`,
  `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`,
  so the app cannot be framed and its URLs, which name systems and processes, never leak to
  other sites (`apps/server/src/web/security-headers.ts`). The company logo (the branding, from
  the environment) comes from the app's own origin under a stricter policy that allows an image
  nothing (no scripts, no loads, `sandbox`).
