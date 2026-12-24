# Rules

- **Git is the source of truth** (root invariant 1). Tables hold app data and caches only;
  `compiled_models` and `search_index` must be rebuildable from git.
- Every route declares its required role and its token scope (`tokenScope`: `read`, `propose`,
  `commit`, or `none` for session only; ADR-0024), enforced centrally: register routes only with
  `addContractRoute` or `addRoute` (`routes/descriptors.ts`). `auth/access.ts` refuses a route
  without a role or a valid token scope at startup and, before the handler runs, answers in this
  order: 401 (no valid session or API token), 403 `forbidden` "Origin not allowed" (a session
  cookie on a request other than GET, HEAD or OPTIONS whose `Origin` is another origin's,
  `sameOriginRequest`, see "Sign-in hardening"), 403 `session_required` (a token on a
  `none` route), 403 `forbidden` (role too low), 403 `forbidden` with `details.scope` (the token
  lacks the route's scope; sessions carry every scope). Public routes declare `none` and authenticate
  nobody; a public request other than GET, HEAD or OPTIONS gets the `Origin` check too, with or
  without a cookie (the sign-in routes set or clear it; the request's own host passes over either
  scheme), unless its descriptor says `crossOrigin` (the OAuth token, registration and revocation
  endpoints). A route whose scope depends on the body (a proposal refresh: `propose` without
  conflicts, `commit` with resolutions) declares the lowest scope it needs, and its handler
  refuses the higher case with `requireTokenScope(request, scope)` (`auth/access.ts`): 403
  `forbidden` with `MissingScopeDetails { scope }`, the same answer as the hook. `commitEdits`
  keeps `commit` also on a proposal ref, although an append is a `propose` (ADR-0024): it is the
  Experts' direct-commit route, so a token with only `propose` appends through the proposal
  routes (`commitToProposal`; `createProposal` from operations). Uploads need no such split: a
  staged upload goes to `commitUpload` (`commit`) or `proposeUpload` (`propose`).
- **Contract routes** (`ROUTES` of `@c4visual/api-contract`, imported as `API`) are registered
  with `addContractRoute(app, API.x, handler, { bodyLimit?, logLevel? })`: path, role and success status come
  from the descriptor, `parseRequest` runs before the handler (one `bad_request` with every
  issue), the handler gets the typed `ParsedRequest` and returns the typed `RouteResponse`.
  Handlers and services throw `ApiProblem(code, message, details?)`; the error handler sends it
  with `API_ERROR_STATUS[code]`. Only codes the route declares (`routeErrorCodes(route)`: its
  `errors` and the codes common to its kind, kept in the route config as `declaredErrors`):
  another code is logged at error and answered 500 `internal_error` naming it
  (`config.undeclaredErrors` `fail`: tests and `pnpm dev`), or logged at warn and sent as thrown
  (`log`: `NODE_ENV=production`, the Docker image). A new code a handler can throw goes into the
  route's `errors` in the same change. A `WorkspaceError` `git-failed` becomes 503
  `service_unavailable`. A `WorkspaceError` for one workspace file the server cannot read
  (`invalid-path` with `reason: "unsupported-name"`: a control character or backslash in a tree's
  file name, or a name that is not valid UTF-8; `invalid-encoding`: content that is not UTF-8)
  stays 500 `internal_error`, logged as `request failed` like every 500, and its answer carries
  `details: { reason, path }` (`unreadableFileDetails` in `errors.ts`; `reason` is
  `unsupported-name` or `invalid-encoding`, the path of a name that is not UTF-8 its lossy text
  with U+FFFD): only on a route that passed a role check (`request.auth`), never on a public
  route or for the public demo's visitor, and for no other `invalid-path` (`outside-objects`
  names a directory of the server). No write or push repairs such a ref: the recipe with git on
  the volume is docs/operate/backup.md, "A file the app cannot read"
  (`test/unreadable-file-details.test.ts`). A handler that returns `undefined` answers 204 (logout: `NoContent` or
  200 `{ endSessionUrl }`); a 302 route's handler (the OIDC redirects) returns the reply it
  redirected. A response that has started (headers sent or the socket destroyed: a stream whose
  client went away never ends) counts as answered, never followed by a 204. Server-only routes (the MCP endpoint, git over smart HTTP, the OAuth endpoints, the
  web app's assets, the logo) keep the local `RouteDescriptor` table and `addRoute`; the auth
  routes are contract routes. The app serves every contract route
  (`test/contract-routes.test.ts`).
  Departments go out as org keys (`org:einkauf`); the database stores ids. Role mappings are the
  exception: they take and answer the plain department id (`DepartmentId`), as the grants store
  it. Dates go out as ISO text (`toISOString()`).
- **No view route** (the cheap, reversible default):
  the server serves no derived views. The web app derives and lays them out in its view worker
  and the VS Code extension in its language server, both from the compiled model of
  `GET …/model`. No client asked the server for a view, and serving one would put view derivation
  and ELK layout per request on the server (and a direct `@c4visual/views` dependency; today it
  reaches the views only through `@c4visual/mcp`). So `GET /api/v1/refs/:ref/views/:type` and its
  `ViewParams` / `ViewQuery` / `ViewResponse` left the contract. A later
  server-side view (an export, a picture for MCP) maps its query onto the views' `ViewRequest` in
  a story of its own.
- **Effective grants** (`auth/grants.ts`) = direct `role_assignments` ∪ `role_mappings` whose
  IdP group is in `users.groups` (groups of the last OIDC login). Resolved per request, so
  mapping changes apply at once; `role` = highest, `departments` = all keyuser scopes.
- **Live login revalidation**: `resolveSession` carries an optional internal
  `AuthContext.sessionHash`, never a DTO/log field. `resolveSessionHash(db, hash, Date | clock?)`
  (and `resolveSession(db, token, Date | clock?)`) checks the exact login before and after loading
  effective roles; its default clock stays live, while an explicit Date preserves an as-of lookup.
  The access hook's cookie path passes its clock (`deps.now`): one injected clock governs
  session and API token expiry, and a login (`beginSession`, local and OIDC) starts its session
  on it; the identity route's live recheck (`livePrincipalOf`) reads it too. So a test's session expires on the test's clock (a session from `sessionFor`, on the
  system clock, holds for any earlier injected time). `livePrincipalOf(request, db, grantsOf?, clock?)`
  refuses API tokens/missing bindings, rereads current grants, then current roles and the same
  login in one statement (`resolveUserSessionHash`), with the clock checked after it, so a
  logout, expiry or role withdrawal during the grant await is seen. Two statements in all:
  `invitationGrantSource` joins the policy into its one query. Its Principal retains only the
  descriptor's transport-bound grants and has no session hash. This refresh grants nothing: consumers still use `authorizeChange`.
  Long-running interview services must use it rather than a captured request principal. It is a
  read-time check, not a transaction lock or a substitute for the durable lifecycle/generation
  fence or canonical proposal capability/write checks. Do not log AuthContext.
- **One authorization function** ([ADR-0021](../../../docs/adr/0021-one-write-path.md)):
  every write route, MCP tool, git hook and the interview calls
  `authorizeChange(principal, { action, target?, paths, transport, maintainedBy? })` (`auth/permissions.ts`)
  → `{ allowed: true }` or `{ allowed: false, reason }` (`role`, `department`, `token-scope`,
  `ref`, `path`, `transport`); no channel checks roles on its own. A handler gets the principal
  with `principalOf(request)` (`auth/access.ts`), which is `principalFromAuth(auth, transport)`:
  `{ userId, role | null, departments, scopes, grants, tokenId }`, only the grants bound to the
  transport. **The transport comes from the route's descriptor** (`transport`, default `rest`;
  `/mcp` is `mcp`), never from a request. Rules (the scope rule):
  - `read`: viewer and up, every ref.
  - `propose` onto `main` or `scenario/*` (no `target`: no ref check): keyusers only on
    `departments/<id>/**` of their departments (matched by segment, case-sensitive), experts and
    admins on any workspace path.
  - `commit` onto `main` or `scenario/*`: experts and admins, over `rest` or `git` only.
  - `merge` into `main` or `scenario/*`: experts and admins, over `rest` only.
  - **Token scopes** (`read`, `propose`, `commit`; a merge needs `commit`) cap the role: an
    Expert `[read, propose]` token never commits or merges. Sessions carry all scopes, a token
    the scopes it was created with (`AuthContext.scopes`, `api_tokens.scopes`). An API token never
    acts over `interview`: the access hook answers 403 `session_required` before loading
    grants, and `authorizeChange` refuses `transport` before role or grant rights count.
  - **Grants** (ADR-0017 invitations): `read` and `propose`
    on one department's `departments/<id>/**`, over their transport only, onto `main` only.
    Grants add to the role (a choice where ADR-0021 is silent): when the role refuses on
    `department`, a grant may still allow (a keyuser of `einkauf` invited to the Vertrieb
    interview proposes on `departments/vertrieb/**` over `interview`); role and grants are
    checked one after the other, never merged into one department set.
  - **Paths** are normalized (`normalizeWorkspacePath`: backslashes, `.`), then must pass
    `isSafeWorkspacePath` from `@c4visual/model` (no `..`, no `.git` segment in any letter case
    nor its NTFS/HFS+ aliases such as `.git.` or `git~1`, no `:`, control characters, over
    512 characters); absolute paths are refused (`path`) for everyone, before any other check.
  - **The `setMaintainedBy` exception** ([ADR-0026](../../../docs/adr/0026-keyuser-maintained-by.md)):
    `ChangeRequest.maintainedBy` (`MaintainedByChange { path, departments }`) names `catalog/`
    paths whose change is departments' maintenance of Stammdaten groups and nothing else. For a
    `propose` (never over `git`) such a path counts as a path of those departments: allowed when
    every department named is in the scope checked (the role's departments, or the grants'
    departments, still checked one after the other). Experts and admins need no exception; token
    scopes still cap it; entries for other paths, department paths or without a department are
    ignored. Only `write/maintained-by.ts` builds the entries, never a request:
    - **From the server's own plan** (`maintainedByOfPlan(operations, applied, extraPaths)`):
      a changed `catalog/` file that every operation editing it is a `setMaintainedBy`, that no
      operation creates or deletes and no `extraChanges` path names. `previewEdits`,
      `proposeOperations` (also interview principals) and `commitEdits` onto a proposal ref (via
      `ProposalService.append`) pass it; a commit onto `main` or a scenario has none (Experts).
      So a Vertrieb KeyUser's `setMaintainedBy` of `org:vertrieb` on `data:kunde.kontakt` is
      allowed on `catalog/masterdata.c4v`, the same for `org:einkauf` is 403 `department` with
      that path, and so is the batch once another operation edits that file or another catalog
      file. Uploads, the editor, MCP `propose_change`, modeler saves and git pushes send files and
      stay path-limited: a KeyUser typing the same change into the catalog is refused.
    - **The proposal-scope replay** (`replayMaintainedBy`, `ProposalService` `append`,
      `authorizeAppend`, `refresh`; never the push rules): for a principal below `expert`, when
      `changedPaths(mergeBase(target, head), head)` has a `catalog/` path and the proposal stored
      a `setMaintainedBy` (`proposal_operations`), the stored `setMaintainedBy` operations are
      replayed in their stored order on the files at the merge base
      (`ModelService.applyOperations`, in the compile pool like `planEdits`). A catalog path the replay edits and leaves exactly
      as at the head is a `setMaintainedBy` change with the departments of the operations that
      edit it; a failed replay or another file (an Expert changed more there, or resolved a
      conflict on that statement differently) leaves it to the path rule, so the author can no
      longer add commits or refresh and the proposal stays open for review. An added change keeps
      the exception on a path only when both the replay and the added change's plan have it
      (`combineMaintainedBy`); a commit from files never has it, so it must not touch that file.
    - Below `expert`, `proposeOperations`' one-department rule also counts the departments the
      batch's `setMaintainedBy` operations name (`maintainedDepartments`).
  - `canWritePaths(auth, paths)` (`auth/scope.ts`) is the `propose` path check alone, for callers
    that ask only about paths.
- **`grantAware` routes** (`grantAware` in the route's descriptor, contract or server): the
  access hook loads the caller's grants (`AppDependencies.grants`, a `GrantSource`; default none)
  and also admits a principal holding a grant bound to the route's transport, with or without a
  role (grants add to the role: a viewer with the grant passes a keyuser-level route); the
  handler then must call `authorizeChange` for the concrete action and target. Without a
  matching grant the route's role decides as before; every other route checks the role alone
  and answers 403 to a caller without a role. Startup refuses a route with an unknown transport.
- **The write gate** (`write/gate.ts`, "no new errors"): `writeGate(base, staged, { renamedKeys,
  movedPaths })` compares the base compile with the staged one through `diagnosticsDelta` from
  `@c4visual/model` (code, severity, target, params, file; ranges ignored), after mapping the
  base findings through the renamed keys and moved paths (`movedPathsOf`, merged with a client's
  recorded moves, below). Inherited errors
  never block; an introduced error does; new warnings and infos never block; `base` `null` is
  the empty tree. `requireGate(gate)` throws 422 `compile_errors` with `details.introduced`
  (`CompileErrorsDetails`). `ModelService.compileOverlay` returns the gate of its change set.
  No override, for any role. A proposal refresh gates against both heads (`refreshGate`,
  `proposals/refresh.ts`; [ADR-0021](../../../docs/adr/0021-one-write-path.md#the-no-new-errors-gate)
  "Proposal refresh").
- **A client's renamed keys** (`write/renamed-keys.ts`): the gate trusts `renamedKeys`, so
  every key map a client sends is checked first. `requireGenuineRenames(base, staged,
  renamedKeys)` runs `renamedKeysProblem` of `@c4visual/model` (base model → staged model; `null`
  = the empty tree): a pair holds only when `from` is declared before and not after, `to` after
  and not before, both of one namespace and kind, the map injective, and a part following its
  owner's pair (or keeping its owner). Else 422 `invalid_changes` `invalid-renamed-key` with
  `details { from, to, check }` (`RENAMED_KEY_CHECKS`). It runs after the overlay compile and
  before `requireGate` in `commitChanges` and in `ProposalService.create`/`append` for a change
  set from files (no `operations`), so a map that renames nothing (`data:old -> data:victim`
  with both still declared, the swap `a -> b, b -> a`) can neither make a new error look
  inherited nor write a misleading trailer. A planner's keys (operations: `promoteLocal`,
  `mapLocal`, a rename) skip it: `mapLocal` maps onto an existing key, and the server planned
  them. Known edge: deleting `b` and renaming `a` to `b` in one save is refused
  (`to-declared-before`; the editor's text says to save in two steps). A pushed commit's
  `C4visual-Renamed-Key` trailer maps nothing: the review and merge read the app's commits only
  (`appCommitsOf`, ADR-0021, ADR-0024), and check their composed pairs with the same checker
  (`renamedKeysOf`; `test/git-push-proposals.test.ts` pins that a forged trailer hides no
  error).
- **A client's recorded moves** (ADR-0021 update 2026-11-12): `commitChanges`,
  `createProposal` and `commitToProposal` take `movedPaths` (the editor's moves, also of a file
  edited in the same save) and hand them to `compileOverlay`, which checks them after the
  `missing-delete` check (`movedPathsProblem` of `api-contract`: each `from` a deleted path, each
  `to` an upsert of a path the base lacks, no `to` twice; else 422 `invalid_changes`
  `invalid-moved-path`, `details.path` the entry's `from`) and gates with `withMovedPaths(reported,
  movedPathsOf(changes, base))`. Nothing else sends them (pushes, uploads, MCP, edit operations).
  A `staged` compile is used as it is (its callers record no moves). The commit records each entry
  in a `C4visual-Moved-Path: <from> -> <to>` trailer (ADR-0021 update 2026-11-12 "merge
  gate"), and the review's and the merge's gate (`changesBetween(fromSide, toSide, renamedKeys,
  moves)`) map them: `proposalMoves(workspace, range, appCommits)` (review.ts) reads the trailers
  of the range the renamed keys come from (`mergeBase..head`; the app's commits only, never a
  push's), and `recordedMovesOf` (write/trailers.ts) composes them oldest first (`a -> b`, `b ->
  c` is `a -> c`; moved back, a path created meanwhile, a malformed value left out) and keeps a
  move only when the source is in the before side and not the after side, the target in the
  after side and not the before side, and no other move names its target; the kept moves are
  merged with `movedPathsOf` (`withMovedPaths`). A path containing ` -> ` gets no trailer (pairs by
  content only). The scenario compare maps them too ("Comparing refs" below); the refresh
  gate passes none (its head side already holds a moved file).
- **Commits and the audit port:** `ModelService.commitFiles(request, { origin, renamedKeys?,
  movedPaths?, actor })` appends the `C4visual-Origin: <origin>` trailer, one `C4visual-Renamed-Key:
  <from> -> <to>` per renamed key and one `C4visual-Moved-Path: <from> -> <to>` per recorded move
  (`write/trailers.ts`, each sorted, own last paragraph; a line of the client's message that git
  reads as the end of the message, `# ------------------------ >8 ------------------------`, is
  indented by one space, so git never reads the client's paragraph before it as the trailers),
  and after
  a successful compare-and-swap calls the **`recordAudit` port** (`write/audit.ts`,
  `AppDependencies.recordAudit`) once with a `ref-update` event: actor (user, token, transport),
  origin, ref, old → new commit, the changed paths (sorted); `auditOld` overrides `old` when the
  action began before the commit (a proposal create: `null`). The app's port is the audit log
  (below); a failed record is logged at error (`audit record failed`) and the commit stands.
  Origins come from `ORIGINS` of `@c4visual/api-contract`. Callers authorize and gate before they
  commit. A deleted branch (a closed proposal) is an event with `new: null`. A ref the server
  creates without content (a snapshot, `ModelService.createSnapshot`) is an event with origin
  `ref`, `old: null`, `new` the tagged commit and no paths.
- **The audit log** (ADR-0021 "One audit port", `audit/store.ts`): the app's `recordAudit`
  (`AppDependencies.recordAudit`, default `databaseAudit(db)`; tests pass their own to collect or
  fail) inserts one `audit_events` row (migration `0007_audit_events`) per event, **one event per
  action**. Events (`write/audit.ts`, types = the contract's `AUDIT_EVENT_TYPES`): `ref-update`
  (every ref write: `commitFiles`, `ProposalService`'s branch creates and deletes, git
  `post-receive`, `createScenario`, `archiveScenario` and `createSnapshot` with origin `ref` and
  no paths, migration
  `0023_ref_origin` widening the `audit_events` `origin` check; a proposal never carries `ref`, so
  `proposals.origin` and its check use the contract's `PROPOSAL_ORIGINS`, typed `ProposalOrigin`;
 `proposal?` names the proposal a merge brought in), `token-create` and
  `token-revoke` (id, name, owner; scopes and expiry on create), `role-mapping-create` and
  `role-mapping-delete` (the mapping as it was), `role-assignment-create` and
  `role-assignment-delete` (migration `0010_role_assignment_audit`: the assignment as it
  was; `details.ownerId` is the user it is for), `proposal-redact` (`proposal`, `fields`,
  the proposal's `status`; never a text), `sessions-end` (migration
  `0011_sessions_end_audit`: `details.ownerId` is the user whose sessions ended, `count` how many
  were open; recorded also when none was), `comment-delete` (migration
  `0012_comment_delete_audit`: an admin's delete of a comment on a merged, declined or withdrawn
  proposal; `proposal`, `comment` (its API id) and the proposal's `status`, never the text;
  deletes on open proposals are not recorded), `mirror-sync` (migration
  `0024_mirror_sync_audit`: an admin's "Jetzt spiegeln"; actor and time, `details` `{}`, never the
  URL, token or error; kind `mirror`), `proposal-edit` (migration
  `0031_proposal_edit_audit`: the author's or a reviewer's edit of an open proposal's title or
  description; `proposal` and `fields`, the names of the texts that changed, never a text; kind
  `proposals`; recorded in the edit's transaction), `ai-connection-check` (migration
  `0033_ai_connection_check_audit`: an admin's "Verbindung prüfen"; `details` `{ outcome }`, never
  the key, the model or a provider text; kind `ai-settings`), `login` and `login-failed` (migration `0036_login_audit`: a sign-in, actor the user, `details` `{ method, count: 1 }` with
  `method` `local` or `oidc`; failed local password sign-ins of one minute, `actor: null`,
  `details` `{ method: "local", count }`; never a user name tried or an address; kind
  `sessions`). An actor is `{ userId, tokenId, transport }`;
  `actor: null` is the server itself (the startup revokes, one `token-revoke` each; the
  branch deletion of a crashed close the startup reconcile finishes when its intent names no
  actor and transport, one `ref-update`; the reconcile's deletion of a crashed create's
  branch and of a closed proposal's branch a partial restore left, one `ref-update` each;
  the startup repairs: the branch of a create that stopped after its first commit, none → head,
  and the target's update of a crashed merge whose intent names no actor).
  Columns: `at` (database clock), `type`, `actor_id`, `token_id`, `token_name` (the acting token's
  name, copied by a subquery in the insert, so it survives a revoke), `transport`, `origin`, `ref`,
  `old_commit`, `new_commit`, `details` (`jsonb`: a ref update's `paths`, at most `AUDIT_MAX_PATHS`
  200, sorted, and `pathCount`; the token's or mapping's fields). No foreign keys: events outlive
  users. **No IP addresses**, no file content. New call sites use `recordAuditSafely(recordAudit,
  event, log, context)`, which logs a failure at error and never rejects, so the write stands.
  A database write passes its transaction: `recordAudit(event, tx)` makes the app's port insert
  in it under a savepoint, so the event commits only with the write and a failed insert rolls
  back only itself (`ProposalService.deleteComment` on a closed proposal, through
  `recordAuditSafely`; the `RecordAudit` fakes of tests ignore `tx`).
  - **Route** `listAuditEvents` (`GET /api/v1/admin/audit`, admin, `tokenScope: none`,
    `routes/audit.ts`): filters `kind` (`model`: ref updates outside `proposal/*`; `proposals`:
    of `proposal/*` or naming a proposal, `proposal-redact`, `comment-delete` and
    `proposal-edit`; `role-mappings`;
    `api-tokens`; `role-assignments`;
    `sessions`: `sessions-end`, `login`, `login-failed`),
    `type`, `origin`,
    `transport`, `ref` (exact), `actor` (user id), `since` (inclusive), `until` (exclusive); AND
    between filters, OR within a list. Newest first by `id` (recording order); `cursor` = the
    last id of the page before, `limit` 1-200 (default 50), `nextCursor` `null` on the last
    page. Display names are joined in: the actor, a token event's owner and a role-assignment
    event's user (`details.ownerId`, `AuditUser { id,
    displayName, deleted }`; a missing user is `deleted: true`), the proposal of a
    `proposal/<n>` ref or of `details.proposal` (`{ number, title }`). The answer carries
    `retentionDays`.
  - **Route** `listAuditUsers` (`GET /api/v1/admin/users`, admin, `tokenScope: none`,
    `routes/audit.ts`, `listAuditUsers` in `audit/store.ts`): the people of the audit
    page's PERSON filter, `{ users: AuditUser[] }`: every row of `users`, plus each distinct
    `actor_id` of `audit_events` with no user row (`deleted: true`, `displayName` `null`). Sorted
    in JS, the same on every host: named users by display name (`Intl.Collator("en")`, base
    sensitivity: case and accents ignored), then users without a name, then the deleted; ties by
    id. Token owners and assigned users of `details` are not listed: the filter is `actor` only.
  - **Retention:** `C4V_AUDIT_RETENTION_DAYS` (0-3650, default `AUDIT_RETENTION_DEFAULT_DAYS`
    365, 0 = forever) → `config.auditRetentionDays`. `pruneAuditEvents(db, days)` deletes rows
    with `at < now() - days`; `scheduleAuditPrune` runs it in `onReady` (awaited, after the cache
    prune) and every `AUDIT_PRUNE_INTERVAL_MS` (24 h, `AppDependencies.auditPruneIntervalMs`;
    `unref`'d, stopped on close, never overlapping); `audit log pruned` (info, `deleted`) when it
    deleted rows, `audit log: prune failed` at error, and the server starts anyway.
- **App commits** (`model/app-commits.ts`; following ADR-0021 and
  ADR-0024: only the commits the app wrote carry trailers the app trusts): `ModelService`'s
  `commitFiles` and `commitMerge` call `recordAppCommit` (`ModelServiceOptions.recordAppCommit`,
  the app's `databaseAppCommits(db)`, default `noAppCommits`) after the compare-and-swap, before
  and independent of the audit event, so a failed audit record keeps it; its own failure is logged
  at error (`app commit record failed`) and the commit stands. `appCommitPlanned` keeps a content
  write (`pathCount` > 0) through an app origin (`upload`, `editor`, `form`, `bpmn`, `review`,
  `merge`, `mcp`, `interview`, `import`; not `git`, not `ref`) as one `app_commits` row
  (`commit` primary key, `planned`: `form`, `review` or `import` onto `main` or a scenario; a
  commit written again stays planned only while every write was, `planned and excluded.planned`).
  No person, no time: the audit retention does not apply. Migration `0030_app_commits` creates
  the table and fills it from the `ref-update` rows the audit log still holds, by the rule
  `appWrittenCommits` read them by before (`test/app-commits-migration.test.ts`).
- Sessions: random 256-bit token in a signed, HttpOnly, SameSite=Lax cookie (Secure +
  `__Host-` prefix when `C4V_PUBLIC_URL` is https); the database stores only its SHA-256.
  Absolute expiry (`C4V_SESSION_TTL_HOURS`); login always issues a new session. Startup revokes
  the sessions (`revokeStaleSessions`) and API tokens (`revokeStaleApiTokens`, one warn line per
  token: user id, token id and name, provider) of users whose provider is no longer
  configured (local username, OIDC issuer). A provider that comes back restores neither.
- Local admin password: scrypt (`node:crypto`) + `timingSafeEqual`; the check always runs scrypt
  so timing doesn't reveal whether the username matched.
- **Local accounts** ([ADR-0038](../../../docs/adr/0038-local-accounts.md)):
  - **Setting:** `C4V_LOCAL_ACCOUNTS` = `auto` (default), `true`, `false` →
    `config.localAccounts { setting, enabled }`; `auto` is on exactly while `config.oidc` is
    `null` (`localAccountsEnabled` of the contract). Never on in a public demo (ADR-0037):
    `auto` is off there and `true` refuses to start.
  - **Data:** a `users` row of provider `local-account` (`LOCAL_ACCOUNT_PROVIDER`, subject = the
    user name) and its `local_accounts` row (`password_hash` scrypt, `must_change_password`,
    `disabled_at`, `password_changed_at`; migration `0035_local_accounts`, which also adds the
    audit type). Roles are `role_assignments` like anyone's: no authorization path reads
    `local_accounts` (invariant 8).
  - **Initialization and one check** (`auth/local-accounts.ts`, `createCredentials`):
    the async factory prepares one stand-in hash with the app's scrypt parameters before it
    returns credentials. `buildApp` awaits it at startup, before requests; failure rejects startup.
    This is separate from per-request work. With both local accounts and the bootstrap admin off,
    it prepares no stand-in and verification refuses without a KDF. Otherwise, after initialization
    `verify(username, password)` answers `admin`, `account` or `refused` after one scrypt call:
    the bootstrap admin's hash (checked first, `safeEqual` on the name as typed), an account's
    stored hash (including disabled accounts, refused only after verification), or the stand-in
    hash for an unknown name or accounts off. Names are looked up trimmed and lower-cased.
    `verifyAccount(userId, password)` follows the same rule for an own-account check; `hash`
    hashes a new password with the app's parameters. KDF counts do not guarantee equal request
    timings. `test/credential-kdf.test.ts` counts calls at the real `crypto.scrypt` boundary,
    separating startup from cold/warm attempts and preserving configured and stored-hash costs.
    The app shares one throttle across `checkCredentials` (both sign-ins), `verifyAccount`
    (own password change), and every `hash` call (create, reset, first sign-in and own change).
    Checks count failures per client address; hashing uses the same gate without counting failures.
  - **Sign-in** (`routes/auth.ts`): `login` starts a session for the admin or an account; an
    account with `must_change_password` gets 403 `password_change_required` and **no session**.
    `loginWithNewPassword` (`POST /api/v1/auth/login/password`) verifies the same way, applies
    `passwordProblem` (422 `invalid_password`), replaces the hash by compare-and-swap on the hash
    it verified (`replacePassword`), ends the person's other sessions and starts the session;
    both routes start an account's session only through `signInLocalAccount`: one transaction
    that holds the account's row (`FOR SHARE`, after the user's row) while the account still has
    the verified hash (the new one after a change) and is enabled, records the sign-in and inserts
    the session. A disable, reset or change that came in during the scrypt check updates that row
    first, so it either waits and then ends the new session, or the sign-in finds the row changed
    and answers 401 `invalid_credentials` ("local login refused: the account changed", warn);
    the admin's credentials are refused there like wrong ones. A wrong password, an unknown user
    and a disabled account answer the same 401 `invalid_credentials` ("local login failed" at
    warn). `Session.localAccount` and `AuthMethods.localAccounts` are sent only when `true`. In a
    public demo the demo's sign-in limits come first (429 `rate_limited`): on `login` while a
    local admin signs in, on `loginWithNewPassword` always, though it then refuses every attempt
    (a demo has no local accounts). With neither a local admin nor local accounts (an OIDC-only
    install), `login` refuses without a scrypt run, and `loginWithNewPassword` does so whenever
    local accounts are off.
  - **Admin routes** (`routes/local-accounts.ts`, admin, `tokenScope: none`): list (empty with
    `enabled: false` while off), create (the user name must not be the bootstrap admin's, else
    and when taken 409 `conflict`; user, credential and first role in one transaction; the
    one-time password from `generateOneTimePassword`: four groups of five characters from an
    alphabet without look-alikes, about 99 bits, in the answer only), reset (new one-time
    password, `endUserSessions`; the admin's own account 409 `conflict`, because the reset would
    end the session that asks before the password is read), disable (in this order: the flag,
    sessions ended with their unlinked OAuth codes by `endUserSessions`, API tokens revoked with one
    `token-revoke` event each; the admin's own account
    409), enable, delete
    (only with `last_login_at` null, else 409; the admin's own 409). Every write answers 409
    `local_accounts_disabled` while the setting is off.
  - **Own password** (`changePassword`, role `authenticated`, session only): 404 for anyone but
    a local account; verifies the current password (401 `invalid_credentials`), applies the
    rules, replaces the hash and deletes the person's other sessions (the caller's
    `sessionHash` stays).
  - **Audit:** one `local-account` event per change (`action`, the account's user as `ownerId`,
    its `username`; never a password or hash), plus `role-assignment-create` for a new account's
    role, and one `role-assignment-delete` per direct assignment actually removed with an unused
    account. A SQL-only transaction locks the local user, preserves the never-signed-in
    guard, deletes roles with `RETURNING` and deletes the user; rollback preserves both. Audit is
    the existing best-effort post-commit port, not an atomic audit guarantee. An already removed
    role, refused or repeated deletion emits no additional role-deletion event. No log line
    carries a password (`test/local-accounts.test.ts` checks the logs).
  - **Mail** (ADR-0036): a local account is a recipient like any user, with the optional email
    of "Konto anlegen". Reset and disable go through `endUserSessions`, which pauses the
    person's mails (`users.mail_paused`); `recordLocalSignIn` ends the pause, as the admin's and
    an OIDC user's sign-in do. A one-time password alone (no session) ends no pause.
  - **The quick start's logins**: the one ready account without a one-time password,
    created only by a successful demo load with `C4V_QUICKSTART_LOGINS`
    ([demo company](demo-company.md)); `createLocalAccount`'s `mustChangePassword: false` has no
    other caller.
  - **Stale providers:** `staleUserCondition` treats local accounts as stale while they are off,
    so startup ends their sessions and revokes their tokens; the rows stay.
  - Tests: `test/local-accounts.test.ts`; `test/config.test.ts` (the setting, the public demo).
- **OIDC** (`auth/oidc.ts`, `routes/oidc.ts`): Authorization Code + PKCE S256 with
  openid-client; lazy, cached discovery; state, nonce and verifier in a signed 10-minute cookie;
  ID token signatures checked against the JWKS. Users are keyed by normalized issuer + `sub`.
  The routes are the contract's `oidcLogin` and `oidcCallback` (status 302, registered with
  `addContractRoute`; 404 `oidc_disabled` without OIDC), browser navigations that answer with
  redirects; failures go to the SPA's `/login?error=<code>&returnTo=<path>` (the contract's
  `loginPageHref` and `OIDC_LOGIN_ERRORS`: `oidc_unavailable`, `oidc_state`, `oidc_denied`,
  `oidc_failed`), so a retry still leads to the deep link; `returnTo` (URL-encoded,
  `safeReturnTo`) is left out only when the login state cookie is missing, expired or invalid.
  **A stale callback in a signed-in browser**: an `oidc_state` callback (no login
  state, or one whose `state` differs: an older sign-in's IdP page from another tab, the back
  button or a second click) whose request carries a valid session (`resolveSession` on the
  session cookie and `deps.now`, the access hook's lookup) shows no error: it redirects to the
  pending login's `returnTo` when the state cookie was there, else `/` (never the query's), starts
  no session and logs `oidc callback with a stale login state in a signed-in browser` (info,
  `userId`, `code`). Every other failure, and `oidc_state` without a valid session, is unchanged.
  The web's `oidc_state` text names the usual causes (expired, started again in another tab).
  The sign-in page's path, params and `safeReturnTo` (app-relative, no `//`, backslashes or
  control characters, never `/login`) come from `@c4visual/api-contract` (`sign-in.ts`),
  the web app reads them from there too. Logout (contract `logout`, `addContractRoute`) of an
  OIDC session answers 200 `{ endSessionUrl }` (RP-initiated logout), otherwise 204 (the handler
  returns `undefined`). An end-session URL the contract's `EndSessionUrl` refuses (http at a
  non-loopback host: the discovered endpoint is not bound to the issuer rule) is logged as "oidc
  end session URL refused" and answered 204, so the web's sign-out still ends. Never log claims, tokens or the callback query (the request serializer
  redacts it).
  - **URLs to register at the IdP:** the callback `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback`
    and the post-logout redirect `<C4V_PUBLIC_URL>/login?signedOut=true` (default of
    `C4V_OIDC_POST_LOGOUT_REDIRECT_URL`, the contract's `SIGNED_OUT_PAGE`): the web app shows
    "signed out" there and waits for a click; `/` would need a session and send the browser back
    to the IdP. Entra ID needs the exact URL, query included, as a Web redirect URI.
  - **Local admin sign-in with OIDC on:** `<C4V_PUBLIC_URL>/login?method=local` (the sign-in page
    otherwise goes straight to the IdP; the form also shows after a failed OIDC login).
- **API tokens** ([ADR-0024](../../../docs/adr/0024-api-tokens-and-git-access.md); `c4v_` + 256
  bits, SHA-256 stored like sessions): every role manages its own from a login session
  (contract routes `listApiTokens`, `createApiToken`, `revokeApiToken`: role `viewer`,
  `tokenScope: none`, so a token never creates, lists or revokes tokens; an unknown id, also one
  that is not a UUID, is 404 `not_found`). A create checks its login again after the insert
  (`livePrincipalOf`) and withdraws the token with 401 `unauthenticated` when it ended meanwhile:
  an offboarding or a disable ends sessions before it revokes tokens, so no token outlives it. `POST /api/v1/api-tokens` `{ name,
  expiresInDays? (1-365, default 90), scopes? }`: `scopes` a non-empty list of distinct
  `TokenScope`s, default `[read]`, at most `ROLE_TOKEN_SCOPES` of the caller's role (viewer
  `read`; keyuser `read`, `propose`; expert and admin all), else 400 `bad_request` with
  `details.issues` and `details.allowed`. Scopes are stored once each in `TOKEN_SCOPES` order
  (`api_tokens.scopes`, a check constraint keeps them a non-empty subset) and fixed at creation;
  list and create answers carry them. `Authorization: Bearer` beats the cookie and an invalid
  one is never retried with it (401 `WWW-Authenticate: Bearer realm="C4visual",
  error="invalid_token"`). A token acts with the owner's grants as resolved on each request
  (a dropped role applies at once; a risen role adds no scope) ∩ its scopes:
  `AuthContext { via: "token", tokenId, scopes }`; sessions have `tokenId: null` and every
  scope. Tokens from before migration `0003_api_token_scopes` (all created by experts and
  admins) got all three scopes.
- **The admins' token overview** (ADR-0024; contract routes `listAllApiTokens`,
  `revokeAnyApiToken`: `GET`/`DELETE /api/v1/admin/api-tokens[/:id]`, role `admin`,
  `tokenScope: none`): every user's tokens, oldest first, expired ones included until the prune deletes them 90 days
  after expiry, each with
  `owner { id, displayName, email, lastLoginAt }` (the last sign-in helps to spot leavers);
  revoking deletes the row, so the token answers 401 from its next request; an unknown or non-UUID
  id is 404. Tokens keep the expiry their owner chose (at most 365 days): no inactivity pause, no
  setting for one. Every create calls the audit port with a `token-create` event (`actor`,
  `tokenId`, `tokenName`, `scopes`, `expiresAt`) and every revoke, the owner's own too, with a
  `token-revoke` event (`actor`, `tokenId`, `tokenName`, `ownerId`; never the secret); a failed
  record is logged at error (`audit record failed`) and the write stands. Role-mapping creates
  and deletes call it too (`role-mapping-create`, `role-mapping-delete`). `AppDependencies.now`
  is the tokens' clock (creation, expiry, last use, the prune's cutoff) and, the
  sessions' (login and expiry check) for tests; a session from `sessionFor`/`createSession`
  without a time stays on the system clock.
- **Pruning expired tokens** (as the compile-cache
  prune): `pruneExpiredApiTokens(db, now)` deletes `api_tokens` rows, MCP connections included,
  whose `expires_at` lies more than `EXPIRED_TOKEN_RETENTION_DAYS` (90, fixed, no setting) days
  before `now`; a row without an expiry stays. `scheduleTokenPrune` (`auth/token-prune.ts`) runs
  it in `onReady` (awaited, after the audit prune) and every `TOKEN_PRUNE_INTERVAL_MS` (24 h,
  `AppDependencies.tokenPruneIntervalMs`; `unref`'d, stopped on close, never overlapping) on the
  `deps.now` clock; `expired API tokens pruned` (info, `deleted`) when it deleted rows, `API
  tokens: prune failed` at warn, and the server starts anyway. No audit event: an expired token
  cuts off no client. Expired connections usually go sooner, through `pruneOAuth` at the next MCP
  registration or approval (ADR-0034).
- **Offboarding a leaver** (admin, `tokenScope: none`,
  both from the Administration pages):
  - `revokeUserApiTokens` (`DELETE /api/v1/admin/users/:id/api-tokens`, `routes/api-tokens.ts`,
    `revokeUserApiTokens` in `auth/api-tokens.ts`): deletes the user's MCP authorization codes
    that no connection is linked to (`oauth_codes.token_id` null, ADR-0034:
    `deleteUnlinkedOAuthCodes`), then every token of one user in one
    statement, and answers `{ revoked }` (0 when there were none); an unknown or non-UUID user is
    404 `not_found`. One `token-revoke` event per token (sorted by id), as revoking them one at a
    time would record; info log `all api tokens of a user revoked by an admin` (owner id, count).
  - Direct role assignments (`routes/role-assignments.ts`; `listRoleAssignments`,
    `createRoleAssignment`, `deleteRoleAssignment` under `/api/v1/admin/role-assignments`): the
    list joins each assignment's user (`AdminUser`: `ApiTokenOwner` plus `local`, the provider
    `local`) and lists every user (oldest first) for the create dialog. A create needs a known
    user (404 `not_found`), the department rule of the mappings (contract) and is 409 `conflict`
    for the same user, role and department twice; a delete of an unknown or non-UUID id is 404.
    Grants are resolved per request, so a change applies at the user's next request, on their
    tokens too. Each create and delete is one `role-assignment-create` / `-delete` event. No guard
    against removing one's own admin role (as for mappings: the web dialog warns); the local
    admin's assignment comes back at its next sign-in (`upsertLocalAdmin`).
  - `endUserSessions` (`DELETE /api/v1/admin/users/:id/sessions`,
    `routes/role-assignments.ts`, `endUserSessions` in `auth/sessions.ts`): deletes every login
    session of one user in one statement, then the user's MCP authorization codes that no
    connection is linked to (`deleteUnlinkedOAuthCodes`: a pending code would still give a
    connection; a linked one stays, so presenting it again still ends its connection), and answers `{ ended }` (0 when none was open); each
    cookie answers 401 from its next request, so the IdP groups of the last sign-in stop counting
    at once. An unknown or non-UUID user is 404 `not_found`. One `sessions-end` event with the
    count, also for 0; info log `all sessions of a user ended by an admin`. API tokens stay (their
    own step), and there is no RP-initiated logout at the IdP: the person can sign in again while
    the IdP lets them. An admin may end their own sessions (the web dialog warns). It also sets
    `users.mail_paused` (ADR-0036): no notification mail to the account until its next sign-in
    (`upsertOidcUser`, `upsertLocalAdmin` clear it), because a group-mapped role lives on in the
    stored groups and a mail needs no session or token.
  - `userAccess` (`GET /api/v1/admin/users/:id/access`, `routes/role-assignments.ts`): what
    the admins' person view needs beyond the lists of direct roles and tokens: the person
    (`AdminUser`), the `groups` of their last sign-in (deduplicated, sorted), the role mappings
    whose group is one of them (matched exactly, as `effectiveRoles` does; sorted as
    `listRoleMappings`) and `sessions`, the login sessions not yet expired on the `deps.now`
    clock. An unknown or non-UUID user is 404 `not_found`. Read only, no audit event.
- **The compiled model of a ref is `ModelService`** (`model/model-service.ts`, also
  `app.models`). Every caller (REST, uploads, the MCP endpoint) goes through it, so all
  share the compile cache and the ref rules. It does no authorization: check roles and department
  scope first (invariant 8). A `ref` is a managed ref name (`main`, `scenario/<slug>`,
  `proposal/<id>` → `refs/heads/…`; `snapshot/<slug>` → `refs/tags/…`) or a full commit id;
  other names resolve to `null`.
  - `getCompiled(ref) → { commit, result } | null` (`null`: no such ref). `result` is the
    engine's whole `CompileResult` (model, diagnostics, stepSequences, bpmnCoverage, stats),
    usable as the views `ViewContext`. Shared between callers: read-only.
    `compiledCommit(commit) → CompileResult` is the same for a full commit id the caller knows
    to exist (a proposal row's base and head): no `resolve`, so no git process on a
    cache hit; a commit that is gone throws.
  - `resolve(ref) → commit | null`; `readFiles(commit) → FileSet` (every workspace file of the
    commit's tree, sorted, as `GitWorkspace.readFiles`); `listFiles(commit) → { path, size }[]`
    (its paths and blob sizes, `GitWorkspace.listFiles`: one `ls-tree -l`, no blob read);
    `readFile(commit, path) → string | null` (one file of it, `GitWorkspace.readFile`: that one
    blob); `listRefs() → RefInfo[]` (managed refs, `compareRefs`);
    `engineVersion`; `cacheStats` (`{ memoryHits, databaseHits, compiles }`).
  - **File cache**: `readFiles` and `readFile` of a full commit id answer from an
    in-memory LRU bounded by bytes (`ByteLruCache`, `model/lru.ts`): `fileCacheBytes`, default
    `DEFAULT_FILE_CACHE_BYTES` 64 MiB, counted as the UTF-8 bytes of the key, the paths and the
    texts. A commit's `FileSet` is kept under its id (`readCompiled`, `compileOverlay` and the
    compile on a cache miss read through it too), one file read on its own under
    `<commit>:<path>`; `readFile` answers from the commit's `FileSet` when it is kept. A second
    read starts no git process, concurrent `readFiles` of one commit share one, a failed read and
    an entry larger than the bound are not kept, and a ref name (`main`) is never kept: it may
    move. Shared between callers: read-only. `listFiles` is not cached (its sizes are the stored
    blobs', not the decoded texts').
  - `readCompiled(commit) → { files, result }`: the commit's workspace files (read once) and their
    compile from the compile cache.
  - `compileTree(merge: { ours, theirs, tree }) → { files, result }` (a `MergeTreeResult` fits):
    the workspace files of a merged tree (`readTree`) and their compile, kept in an in-memory LRU
    (`mergeCacheSize`, default `DEFAULT_MERGE_CACHE_SIZE` 16) by `<ours>.<theirs>.<engine
    version>`, single flight per key, a failed compile not kept; never in `compiled_models` (a
    tree is no commit: a merge stores the result for its merge commit). `mergeCacheStats` =
    `{ hits, compiles }`. Compile only clean merges (conflicted trees hold markers).
  - `compileOverlay(base, changes: FileChanges, { renamedKeys?, movedPaths? }) → { baseCommit,
    base, files, changes, stored, movedPaths, gate, result } | null`: lays the change set
    (upserts and deletions) over the tree of `base` (ref, commit id, or `null` for the empty
    tree), compiles and runs the write gate; every upsert is taken as git stores it and reads
    return it (`toStoredText` of `@c4visual/workspace`: no leading BOM, LF), so an upsert that
    differs from the base's file in those alone is `unchanged`, moves (`movedPathsOf`) pair
    those texts, and the compile is the one of the commit's files; `stored` is that change set,
    which the callers commit (`commitChanges`,
    `ProposalService.create` and `append` without a staged compile), so blob, reads, compare and
    cached compile agree; nothing is written or cached; `null` if `base` does not exist; a
    deleted path the base lacks is 422 `invalid_changes` (`missing-delete`), an entry of a
    client's `movedPaths` that is no move of the set `invalid-moved-path`; `movedPaths` of
    the result is `movedPathsOf` merged with the client's (`withMovedPaths`). Callers check the
    `FileChanges` first (`checkFileChanges`).
  - `commitFiles({ ref, expectedParent, changes: FileChanges, author, message, compiled? },
    { origin, renamedKeys?, actor }) → CommitResult`: compare-and-swap commit through
    `GitWorkspace.commit` with the trailers; `compiled` (the staged compile) becomes the new
    commit's cached result; then the audit port. Every commit the app writes passes here (editor,
    forms, import, interview, uploads, proposals), so it refuses a **case twin** first (`write/case-twins.ts`: `caseTwinOf(changes, base paths)` is `findCaseTwin` of
    `@c4visual/model` on the tree the change results in): an upserted path that differs only in
    letter case from another path of that tree, in its file name or a folder, is 422
    `invalid_changes` `unsafe-path` with the path (Windows and macOS would check out one of the
    two). The base's paths come from `readFiles(expectedParent)`, which the caller has read
    already (no git process). A rename that changes only the letter case passes (the old path is
    deleted), and twins the repository already has are refused only when one of them is written.
    Where a commit comes after other writes, the same check runs before them:
    `ProposalService.create` and `append` (`requireNoCaseTwin`, before a number, a row or a branch
    exists) and `stageUpload` (as `invalid_upload`).
    Merges also refuse a case collision new against both parents: `commitMerge` checks
    the exact final workspace paths, including conflict resolutions. `requireNoMergeCaseTwin`
    reconstructs the other parent's names from the already cached base-to-head deltas and the
    first parent's files, so it adds no Git process or compile. The proposal merge checks before
    its close intent too. `findMergeCaseTwin` of model compares canonical prefix spellings in
    each parent separately; unchanged legacy pairs pass, but cannot conceal a new pair or third
    spelling. A refusal has `InvalidChangesDetails { reason: "unsafe-path", path, twin }` and
    changes no refs/rows/events/audit. Names Windows cannot
    check out (device names, `< > " | ? *`, a trailing dot or space) need no tree:
    `checkFileChanges` refuses them in every caller.
  - `commitMerge({ ref, merge, mergeParentRef, resolutions?, author, message, compiled, paths },
    { origin, proposal?, actor }) → CommitResult`: the merge commit of a `MergeTreeResult`, clean
    or conflicted with one `MergeResolution` per conflicted path (a refresh an Expert resolved;
    the caller checks them), parents `[merge.ours, merge.theirs]`, through
    `GitWorkspace.commitMerge`, CAS on `ref` at `merge.ours` and on `mergeParentRef` at
    `merge.theirs` in one ref transaction (a `RefConflict` names the ref that moved); the trailer
    `C4visual-Origin`, plus `C4visual-Proposal: <proposal>` for a merge into the target (a
    refresh names none: the trailer marks merges, and the reconcile and the number check look for
    it); `compiled` (the merged tree's compile) cached for the merge commit; then the audit port
    (`old`: `merge.ours`, `paths` sorted, `proposal` when given). `mergedPaths` is the full
    final file-list from the caller's compiled/resolved files, not the changed-path audit list.
  - `compileResolved(merge, resolved: FileChanges) → { files, result }`: the workspace files of a
    conflicted merged tree with the resolved files laid over it, compiled; not cached (the merge
    commit stores it).
- **Compile cache** (`model/compile-cache.ts`): by commit SHA + engine version, an in-memory LRU
  (16 results) over `compiled_models`. The column is `json`: `jsonb` would reorder object keys and
  break determinism. A SHA either level holds is never compiled again; concurrent requests for one
  SHA share one load or compile; a failed compile is not cached; table errors only log a warning.
  The engine version (`model/engine-version.ts`) hashes the sources and `package.json` of `bpmn`,
  `dsl`, `engine` and `model` (in a bundle: `compile-worker.mjs`, where every compile runs). It
  reads the files all at once and hashes them in a fixed order (package, `package.json`, sorted
  paths): one awaited read after another took seconds and broke `useTestServer`'s 10 s hook
  under load.
- **Cache prune**: `CompileCache.prune(policy, refCommits, now?)` deletes the rows of other
  engine versions, then the rows of this version that are neither among the newest
  `keepNewest` (`created_at`, ties by commit), nor used within `maxAgeDays` (`last_used_at`,
  0 = no age rule), nor a commit of `refCommits()`; it asks for the refs only when some row is outside the
  policy (no git call for a small table). `ModelService.pruneCache(policy)` passes every branch
  and tag commit (`main`, scenarios, open proposals' heads, snapshots). `scheduleCachePrune`
  (`model/cache-prune.ts`) runs it in `onReady` (awaited) and every
  `COMPILE_CACHE_PRUNE_INTERVAL_MS` (1 h, `AppDependencies.compileCachePruneIntervalMs`;
  `unref`'d timer, stopped on close); prunes never overlap, a failure logs `compile cache:
  prune failed` (warn) and the server starts anyway. Policy from `C4V_COMPILE_CACHE_KEEP`
  (default 100) and `C4V_COMPILE_CACHE_MAX_AGE_DAYS` (default 7) → `config.compileCache`.
- **Last use** (migration `0029_compiled_models_last_used`): `compiled_models.last_used_at`
  is set on insert and marked by a read from memory or the table at most once a day per row
  (the memory entry keeps the last mark; the `UPDATE` only matches a mark older than a day, also
  across processes); a failed mark logs `compile cache: use mark failed` (warn). The migration set
  it to `created_at` for older rows. Indexes on `(engine_version, created_at)` (`keepNewest`) and
  `(engine_version, last_used_at)` (the age rule). `CompileCacheOptions.now` is the clock of the
  marks (the app passes none: the prune also runs on the system clock).
- **Compile pool** (`model/compile-pool.ts`): existing `compile` and
  `applyOperations` calls are interactive and remain compatible with `ModelService`. Worker
  messages contain engine inputs only; scheduling metadata never enters `ApplyOptions` or the
  isomorphic packages. `serveCompiles(compile, applyOperations)` compiles/plans off the event
  loop; only `model/compile-worker.ts` imports the engine runtime. The main thread uses the
  lightweight `engine/classify` entry for paths.
  - Interactive tasks precede queued interview tasks, FIFO within each class. A running task is
    not preempted for priority. One worker runs at most one interview before a queued user read
    or save; with multiple workers, at most `size - 1` interviews run, reserving one slot for
    interactive work. The existing `C4V_COMPILE_WORKERS` (1–32) and CPU-based default stay.
    Up to eight interactive requests may wait (`maxQueuedInteractive`). A further request
    that must wait receives a retryable 503 with reason `overloaded`. A request that can
    immediately use a reserved worker still runs. This bound counts jobs, independent of the
    interview cap and the queue deadline.
  - Trusted server-only `applyInterviewOperations(sessionId, files, operations, options?, signal?,
    admission?)` and `compileInterview(sessionId, files, signal?, admission?)` share one session
    lock and a global cap of 8 queued/running interview tasks (`maxInterviewTasks` constructor
    option). With the default `SessionAdmission` `"refuse"` a second job for a session gets
    `session_busy`; capacity gets `overloaded`, both resumable refusals. The
    writer's tasks (turn tools, turn-start preview, corrections, replan, confirmation/submit
    replay) use the interview id; the read-only participant preview GET uses its own key
    `interviewPreviewPoolKey(id)` (`${id}:preview`, `ai/interview-drafts.ts`), still counted
    against the global cap, so a preview and the writer's turn never refuse each other.
    The preview admits with `"wait"` (the planner's `admission` option): a second preview of a
    session (another tab, or a refetch right after a cancelled one) waits FIFO until the key's
    task has settled, or for a cancelled task until its worker has exited, instead of being
    refused. Overlapping participant previews of one unchanged session (same revision,
    generation, accepted base commit and login) share one in-flight pre-draft plan instead
    (`InterviewDraftService.previewFlights`): one pool task, the same answer; a caller's
    abort ends only its own wait (`cancelled`), and the shared task is aborted when every caller
    has aborted. A waiting task counts as queued, against the global cap and its queue
    deadline; abort, `cancelInterviewSession` and close remove it. At most
    `MAX_WAITING_PER_SESSION` (2) tasks wait per key; a further `"wait"` arrival gets the
    retryable `session_busy`, so one session's previews never fill the global cap and refuse the
    writer's turn or another session with `overloaded`. These
    methods grant no access: the interview draft integration must verify the live
    principal/grant/generation before enqueue and application. Ordinary REST/MCP clients cannot
    select task class. Shared cached compiles stay interactive and caller-independent.
  - Every task has a queue deadline (30 s from admission) and execution deadline (60 s from
    dispatch, worker startup included), configurable as positive integer milliseconds via
    `queueWaitMs`/`executionMs` when constructing the pool. Cancellation through `AbortSignal`
    or `cancelInterviewSession` removes queued work; running abort/timeout **terminates the
    worker**. Its physical slot, interview class quota, global admission and session lock stay
    occupied until actual exit. Late replies are ignored. Never recycle a still-running worker
    just because its promise rejected. Revocation/expiry must trigger cancellation; durable
    session fencing is independent.
  - **One caller's share**: a caller's interactive tasks hold at most
    `maxRunningPerCaller` workers (default `defaultRunningPerCaller(size)`: all but one, at least
    one, the interview class's reservation). A further one stays queued within its queue
    deadline while the dispatcher takes the first interactive task whose caller is below the
    limit, else an interview task; nothing is refused for it. A cancelled or timed-out task
    counts until its worker has exited. So one user's slow compiles (hostile uploads, each up to
    `executionMs`) leave a worker to everyone else. The pool reads the caller once, at
    admission, from `CompilePoolOptions.caller`: the app passes `CompileCallers.current`
    (`model/compile-callers.ts`), the user id of the request the call runs in, carried in an
    `AsyncLocalStorage` (hooks `onRequest` and `preValidation`, as the load monitor's; read
    late, since the access-control hook sets `request.auth` after it). No service between a
    route and the pool passes a user along. Work outside a request, routes of role `public` and
    a pool a test injects have no caller and are never held back. The public demo's visitors
    (ADR-0037) share one user id, so together they are one caller: anonymous traffic never
    takes the last worker from the signed-in users. The caller is an opaque key: never logged,
    never in `stats`. A cached compile that several requests wait for (single flight) counts
    for the request that started it. Tests: `test/compile-pool-callers.test.ts` (the pool, and
    `CompileCallers` beside a stand-in for the access hook) and
    `test/compile-callers-app.test.ts` (the real app: the caller its own pool reads during a
    request with a session and with an API token; it records the pools' options through a
    `vi.mock` of `compile-pool.ts`, since a pool never tells its caller).
  - `CompilePoolError` reasons `overloaded`, `session_busy`, `queue_timeout`, `execution_timeout`,
    `cancelled`, `closed` map to HTTP 503 `service_unavailable` with content-free details
    `{ dependency: "compile_pool", reason, retryable }`. Cancellation, close and `execution_timeout`
    are not retryable, and the last has its own message (the content is too complex); other refusals leave the caller able to resume. Compiler-thrown errors retain the original
    name/message/primitive properties; worker errors/exits fail only that task and replace the
    worker. Clone failures release live workers. Close stops queued, active and retiring work.
  - `stats` / optional health `compilePool` expose process-lifetime aggregate class counts,
    physical workers/terminating count, admission limit, completions/failures/overloads,
    cancellations/timeouts and queue/execution latency totals/maxima/sample counts. Latencies
    measure admission→dispatch and dispatch→promise settlement; terminating physical work may
    outlive settlement. No paths, session/user ids, model inputs or error text are exposed.
    `crashes` counts workers that stopped on their own (exit, uncaught error, out of memory),
    not the ones the pool terminated (cancel, timeouts, an uncopyable message) or closed.
    Custom injected compile/plan functions without a pool omit the optional stats.
  - Crash log: the pool takes the app's logger (`log`, `CompilePoolLog`). Each crash
    logs at warn, content-free: `{ exitCode, errorCode, task, memoryLimitMb }` with
    `compile worker ran out of memory` (`ERR_WORKER_OUT_OF_MEMORY`) or
    `compile worker stopped unexpectedly`; the request that ran the task logs its error.
  - Memory limit: `memoryLimitMb` (`C4V_COMPILE_WORKER_MEMORY_MB`, config
    `compileWorkerMemoryMb`, 64-65536, default none) becomes each worker's
    `resourceLimits.maxOldGenerationSizeMb`. A compile past it ends its worker with
    `ERR_WORKER_OUT_OF_MEMORY`: that task fails, the next one gets a new worker, the server's
    heap is untouched. The floor is 64 MB, since a lower limit fails every compile.
  - Workers start on demand and idle workers are unref'd. `compileWorkerUrl()` selects the
    bundled `compile-worker.mjs`, else source entry `compile-worker-source.ts`; the pool imports
    only Node built-ins and types, so native test workers need no resolution hooks.
- **Read routes** (`routes/model.ts`): every role reads every ref. `GET /api/v1/refs` gives each
  proposal ref of an open proposal `proposal: { number, title }` from the table
  (`ProposalService.refLabels`, no git call once the half-done merges are finished, first
  the labels, then the branch listing, so a merge finished there is neither listed nor labelled);
  a proposal branch without a row (an unregistered push) and closed proposals (their branch is
  gone) carry none. Every ref carries its head commit's committer date and author name
  (`committedAt`, `author`; from the ref listing itself, `GitWorkspace.listRefHeads`). Order: `compareRefs`. The model route sends the
  compile result without diagnostics and stats (`model`, `stepSequences`, `bpmnCoverage`); the
  file route sends one workspace file of the ref's tree (`ModelService.readFile(commit, path)`,
  `file_not_found` if the tree has none); the workspace route sends every workspace file of it
  (`ModelService.readFiles(commit)`, sorted by path, `[]` for a tree without any; a missing `main`
  is the empty tree, `{ commit: null, files: [] }` without ETag, saved onto with
  `expectedParent: null` as uploads do) for the editors. Per-ref answers carry
  `ETag: "<commit>.<engineVersion>"` (the workspace route: `"<commit>"`, since it compiles
  nothing; its 304 is answered before the tree is read) and `Cache-Control: private, no-cache`; a
  matching `If-None-Match` gets 304. The diagnostics `department` filter is model's `departmentFindingFilter`
  (the rule of Mein Bereich and `list_diagnostics`): findings located in `departments/<id>/`,
  or about an element declared there, owned by it (`owner`) or Stammdaten it maintains.
- **Spreadsheet reader** (`packages/import`; its files are listed in
  [its CLAUDE.md](../../../packages/import/CLAUDE.md)): `readImportFile({ name, data }, config.upload)`
  → `ImportWorkbook` (`format` `xlsx`, `xls` or `ods` with its `sheets` and `hiddenSheets`, or `csv` with one
  sheet, its `delimiter` and `encoding`); an `ImportSheet` is `{ name, rows, overLimit }`, a row
  `{ number, cells }`
  (only non-blank rows, numbered as the spreadsheet numbers them; cells from column A, `""` for an
  empty one, trailing empties dropped, texts not trimmed). The route stories build on it.
  - By content first: a zip is `.ods` when its `mimetype` entry says
    `application/vnd.oasis.opendocument.spreadsheet`, else `.xlsx`; an OLE2 compound file is
    `encrypted` when its directory has `EncryptedPackage`, else `.xls`; other bytes are CSV only
    under `.csv`, `.tsv` or `.txt`. `.xlsb`, other OpenDocument files and damaged files are
    `unsupported_format`. The same workbook as `.xlsx`, `.xls` and `.ods` reads into the same
    sheets and cell texts (`test/import-read.test.ts`, ADR-0032 update of 2026-11-14).
  - `.xlsx`: `_rels/.rels` → the workbook → its relationships → the visible worksheets in tab order
    and the shared strings; hidden and very hidden worksheets are not read, only named in
    `hiddenSheets` (so the import lists them as ignored, ADR-0032); chart sheets are left out; transitional
    and strict namespaces. Cell text by type: `s`, `inlineStr` (rich text joined, `rPh` dropped,
    `_xHHHH_` undone), `str`, `e`, `d` as written, `b` → `TRUE`/`FALSE`, `n` in its shortest
    form (`String(Number(v))`); a formula gives its cached value; no styles (a date stays its
    serial number). Literal CRLF in XML text reads as LF (Excel writes CRLF).
  - `.ods`: `content.xml` only (with `mimetype` and the manifest: encryption data for
    `content.xml` → `encrypted`). Top-level `table:table`s in order; a table style with
    `table:display="false"` is a hidden sheet. `table:number-rows-repeated` and
    `table:number-columns-repeated` count; an empty repeat only moves on (LibreOffice's trailing
    million rows), a filled one is expanded until the row limit; a filled cell beyond XFD or row
    1048576 is `unsupported_format`. Cell text: `float`/`percentage`/`currency` the
    `office:value` in its shortest form (a 1/0 shown as `TRUE`/`WAHR`/`FALSE`/`FALSCH` is a
    LibreOffice boolean formula → `TRUE`/`FALSE`), `boolean` → `TRUE`/`FALSE`, `date`/`time`
    their ISO value, `string` its `office:string-value` or the paragraphs, `calcext:value-type`
    `error` the shown text; paragraphs joined by LF, white space collapsed (ODF §6.1.2), `text:s`,
    `text:tab`, `text:line-break` kept; annotations, `draw:*` and nested tables not read.
  - `.xls`: the compound file's `Workbook` stream (regular sectors, or the mini stream
    under 4096 bytes; `Book`, BIFF5 and older → `unsupported_format`), BIFF8 records: the globals'
    BoundSheet8 (hsState 1/2 → `hiddenSheets`, chart and macro sheets left out), FilePass →
    `encrypted`, the SST with its Continue records (a string running on starts the next segment
    with a flags byte; rich runs and phonetic data skipped); per worksheet LabelSst, Label, RString,
    Number, RK, MulRk, BoolErr (`TRUE`/`FALSE`, errors as `#DIV/0!`), Formula (cached number,
    boolean, error, or the String record after it); embedded BOF…EOF substreams skipped; rows
    sorted by number. Every sector chain is walked once and bounded by the sector count; a stream
    shorter than its directory entry says, and globals or a worksheet without EOF, are
    `unsupported_format`. A sheet's cells are collected without padding; only the rows `SheetRows`
    keeps are filled up to their last cell.
  - CSV: UTF-16 with a BOM, else UTF-8 (BOM dropped), else Windows-1252 (German Excel, only
    without a BOM: a declared UTF-8 file that is not valid is `unsupported_format`); a NUL byte
    outside UTF-16 is `unsupported_format`. The delimiter is the one of `;`, tab and `,` the
    first non-blank record holds most often outside quotes (tie or none: `;`). RFC 4180 with
    Excel's leniency (text after a closing quote joins the field); a quote never closed is
    `unsupported_format`; CRLF inside quotes becomes LF.
  - Limits: the file within `C4V_UPLOAD_MAX_MB`, and the declared uncompressed sizes of the zip
    entries it inflates (only the parts above) within it before anything is inflated (zip bombs;
    `inflateZipEntry` of `packages/import/src/zip.ts` decodes an entry no further than its
    declared size, and one larger or smaller than declared, one whose CRC-32 is not the declared
    one, a name listed twice and records that
    share or overlap their data are `unsupported_format`) → 413
    `payload_too_large` (`PayloadTooLargeDetails`, `tooLarge` of `upload/extract.ts`); more than
    `IMPORT_LIMITS.maxRows` (1000) non-blank rows after a sheet's first one: `SheetRows` keeps no
    further row and marks the sheet `overLimit`; a CSV file is then `too_many_rows` (`sheet`,
    `maxRows`), a workbook sheet only when the import reads it as content (`requireRowLimit`;
    ADR-0032 lists other sheets as ignored); no filled cell in any visible sheet → `empty` (all 422
    `invalid_import`, `InvalidImportDetails`). One `CellBudget` per file: every kept
    row's cells (column A to its last filled one) count, and past `IMPORT_LIMITS.maxCells`
    (5 million) the file is `unsupported_format`. The bytes do not bound the cells: a repeated
    `.ods` cell in repeated rows, or an `.xlsx` row with one cell in column XFD, is 16384 cells
    per row, which read as gigabytes of rows on the server's own thread before. The budget
    counts the kept cells' characters as well (`IMPORT_LIMITS.maxCharacters`, a shared string
    once per cell), and a workbook cell over `IMPORT_LIMITS.cellCharacters` or a sheet name over
    `IMPORT_LIMITS.sheetName` is `unsupported_format` (spreadsheet-import.md, "Cell bounds"). Past the row
    limit a sheet's later rows are skipped, their cells neither read nor padded nor filled in.
    Each part or substream is read once: an `.xlsx` sheet list naming one part twice, two `.xls`
    BoundSheet8 records of one offset and `.xls` substreams that overlap (a worksheet's records
    lie after the globals and end before the next sheet's substream starts, hidden and chart
    sheets included) are `unsupported_format`.
  - saxen reads no DTD, so entities never expand; character references and the five predefined
    entities are decoded by the reader (saxen's own decoder truncates code points above U+FFFF).
- **Uploads** (`upload/`, overview §7): `files` or `zip` (`readZipDirectory` and
  `inflateZipEntry` of `packages/import`, as the import reads a workbook).
  - Limits: `C4V_UPLOAD_MAX_MB` (uncompressed bytes of the workspace files; zip entries are
    checked by their declared size before anything is inflated, and each is decoded no further
    than it; the directory is read no further than the first file past `C4V_UPLOAD_MAX_FILES`;
    records that share or overlap their data, and an entry larger or smaller than
    declared, are `invalid-zip`)
    and `C4V_UPLOAD_MAX_FILES` (all entries) → 413 `payload_too_large` with `details.limit`. The
    stage route's body limit is twice the size limit plus 1 MiB. `C4V_UPLOAD_MAX_MB` is at
    most 200 (`UPLOAD_MAX_MB_LIMIT`): Fastify decodes a JSON body into one string, so the largest
    body (401 MiB) stays well below Node's longest string (about 512 MiB).
  - Checks → 422 `invalid_upload` with `details.reason` (`InvalidUploadReason`) and `path`:
    `isSafeRelativePath` (zip-slip, absolute, `\`, `:`) and, for workspace files,
    `isSafeWorkspacePath` (no `.git` segment in any letter case, nor its NTFS/HFS+ aliases such as
    `.git.` or `git~1`), both from `@c4visual/model` (`unsafe-path`; other entries of a
    zipped clone's `.git/` are ignored); a workspace file whose name Windows cannot check out
    (`isPortableWorkspacePath`, a device name such as `con` or `aux.c4v`, one of
    `< > " | ? *`, a dot or space at the end of a name) is `unsafe-path` too, and so is, at the
    stage (`stageUpload`, `caseTwinOf`), a changed file that differs only in letter case from
    another file of the upload or of the branch,
    `duplicate-path`, `invalid-zip`, `not-utf8` (well-formed text for `files`),
    `no-workspace-files`, and on commit `no-changes`. Text is stored as git returns it: BOM
    dropped, CRLF → LF. Files outside the layout are `ignored`; a zip wrapped in one top-level
    folder is read relative to it; `__MACOSX/` entries are ignored.
  - Stage (`stageUpload`, keyuser, scope `read`; `main`, `scenario/*` or `proposal/*`):
    `authorizeChange` for the step that follows, on the workspace paths (403 `forbidden` with
    `details.reason`), without the token scope: onto `main` or a scenario a `commit` for experts
    and admins and a `propose` for keyusers (their departments only); onto a proposal ref the
    rights of an append (`ProposalService.authorizeAppend`: an open proposal on that branch from
    `refLabels`, else `proposal_not_found`, a missing branch `ref_not_found`; its author or a
    reviewer; in scope with what it already changes; the branch gone with its head commit 404
    `proposal_head_missing`). Staging writes nothing, so the route's
    scope is `read` (ADR-0024): a `[read]` and a `[read, propose]` token get the same answer from
    the hook and the handler, and the next step checks its scope. Then overlay on the branch (a
    missing `main` is the empty tree, other missing branches 404), compile, the model's `diff`
    (branch → staged, without renamed keys: an upload has none, so a rename is a removal plus an
    addition; `preview.diff`, its keys in `preview.elements`), the write gate
    (`canCommit` = no introduced error and something to write, for a commit or a proposal alike;
    `introduced` = the gate's `introducedErrors`, what a refused send's `compile_errors` names;
    `delta` = the gate's whole delta, `resolved` named from the branch)
    and keep the upload with its compile (`StagedCompile`: base, file changes, gate, result; not
    the tree).
    `previewNames` (`model/preview-names.ts`, shared with the proposal review and the edit
    previews; `elementChanges` gives a diff's keys) names what the preview shows, for clients whose
    model of the branch lacks new elements: `names` (`ModelElement.name`, as the MCP tools'
    `namesOf`) of every diff key, diagnostic target and element key in a key param
    (`diagnosticKeyParams`), from the staged compile, removed elements from the branch;
    `parents` of the parts among them (their parents named too, up to the system) and of every column (its table, spec 1.2); `steps`
    (step names of the named processes, staged). Keys neither model has are left out; all sorted
    by key.
  - Staged uploads live in memory (`StagedUploads`; one process per install, and they are not
    architecture facts yet): 30 minutes, at most 3 per user (`STAGED_UPLOADS_PER_USER`: one more
    drops that user's own oldest, never another user's; a user's session and API tokens count
    together, by the user id `find` binds to) and at most 16 over all users (the oldest of all is
    dropped only when more users stage than fit), bound to the user and
    the ref that staged them. Restoring a preview after a failed commit preserves its original
    expiry and follows the same capacity limit. A restart drops them (`upload_not_found`: stage again).
  - Commit: `compile_errors` (`details.introduced`) if the upload introduces an error (errors the
    branch already has do not block, ADR-0021), `invalid_upload` (`no-changes`) without
    changes, `authorizeChange` again, then CAS on the staged base commit: `ref_changed` (409) if the branch moved. A
    commit or a conflict uses the upload up. Author = the user (`displayName`, else the subject;
    the email, else `<user id>@users.c4visual.invalid`). Message as given, else
    `Upload to <ref>: n added, m modified` and one line per file. The staged compile becomes the
    new commit's cached result, so nothing is compiled after a commit. Origin `upload`. Expert,
    scope `commit`, onto `main` and scenarios only (an upload staged onto a proposal ref is
    `bad_request`).
  - Propose (`proposeUpload`, `POST /api/v1/refs/:ref/uploads/:uploadId/propose`, keyuser, scope
    `propose`, 201 `ProposalSummary`; ADR-0021: KeyUsers always propose): `upload_not_found`,
    title rules (`bad_request`), a missing branch (`ref_not_found`: the first upload into an
    empty `main` is an Expert commit), the gate and `no-changes` as on commit, then
    `ProposalService` with origin `upload`, transport `rest`, author `authorOf` the user and the
    staged compile (`staged`: reused when its base is the service's, so nothing compiles). Onto
    `main` or a scenario `create` on the staged base (`title` required, `description` optional;
    a branch that moved since staging gives a stale proposal, never `ref_changed`); onto a
    proposal ref `append` with `expectedHead` = the staged head (`title` and `description`
    refused; `proposal_changed` when it moved, 404 `proposal_head_missing` when the branch and
    the head commit are gone, the upload is kept, a restore can make it pass). The service
    authorizes again with the caller's token scopes. A proposal, `proposal_changed`,
    `proposal_not_open` or `invalid_changes` `base-not-on-target` (the staged base left the
    target's history) use the upload up; other refusals keep it.
- **Editor and modeler saves** (`commitChanges`, `routes/commits.ts`, `write/commit-changes.ts`,
  overview §7): `POST /api/v1/refs/:ref/commits` (expert; `main` or `scenario/*`: a proposal ref
  is 400 `bad_request` from the params schema, never `ref_not_found`) takes
  `{ expectedParent, changes, message?, renamedKeys?, origin: editor | bpmn }` and answers 201
  `{ ref, commit, files }`. Stateless, in this order: `checkFileChanges` with the upload limits
  (422 `invalid_changes`, 413 `payload_too_large` with `details.limit`; body limit twice the
  size limit plus 1 MiB) → `authorizeChange` (`commit` onto the ref over `rest`, every upserted
  and deleted path; 403 `forbidden` with `details.reason`) → the branch exists (a missing `main` is the empty tree, saved with
  `expectedParent: null`; else 404 `ref_not_found`) and its head is `expectedParent` (else 409
  `ref_changed` with `details { expected, actual }`; never rebased onto a newer head) →
  `compileOverlay` on the head with `renamedKeys` and `movedPaths` (`missing-delete`,
  `invalid-moved-path`); upserts equal to the head's
  file are dropped and an empty rest is `no-changes` → `requireGenuineRenames` (a pair that is no
  genuine rename: `invalid_changes` `invalid-renamed-key`) → `requireGate` (renamed keys and moved
  paths mapped; inherited errors never block) → `commitFiles` with CAS on the head (a race is
  `ref_changed`), author `authorOf` the user, origin `editor` or `bpmn`, the
  `C4visual-Renamed-Key` and `C4visual-Moved-Path` trailers, the staged compile cached, the audit
  port. Default message
  `Editor save to <ref>: 1 added, 2 modified, 1 deleted` (`Process editor save` for `bpmn`),
  then one `<change>: <path>` line per file. Proposal refs are `bad_request` (they take
  `commitToProposal`). The route declares `tokenScope: "commit"`, so the access hook refuses an
  Expert `[read, propose]` token with 403 `forbidden` `details.scope: "commit"` before the
  handler runs; `authorizeChange` checks the scope again.
- **Creating a scenario** (`createScenario`, `routes/scenarios.ts`, `write/scenarios.ts`, ADR-0004
  update 2026-11-11): `POST /api/v1/scenarios` (expert, scope `commit`, not `grantAware`) takes
  `{ name, from }` (`CreateScenarioRequest`: a slug; `main`, `scenario/<slug>` or `snapshot/<slug>`)
  and answers 201 with the new ref's `RefInfo`. In this order: `authorizeChange` (`commit` onto
  `scenario/<name>`, no paths, over the route's transport `rest`; 403 `forbidden` with
  `details.reason`; called with an `mcp` or `interview` principal the service refuses `transport`,
  since MCP and the interview never create refs, ADR-0013) → `from` resolves
  (`ModelService.resolve`, a snapshot peeled to its commit; else 404 `ref_not_found`) → it shares a
  merge base with `main`, the push rule of `git/push-policy.ts` (no `main` or none: 422
  `unrelated_histories`; `main`'s own head needs no git call) → `GitWorkspace.createBranch` with
  compare-and-swap from nothing (an existing scenario, also a concurrent create: 409 `conflict` with
  `details.ref`) → one `ref-update` audit event through `recordAuditSafely`: origin `ref` (set by
  the server, never a `CLIENT_ORIGINS` value), `old: null`, the new commit, no paths. No gate and no
  compile: a new ref writes no content. The audit event also triggers the push mirror
  (`mirroredAudit`, [Push mirror](push-mirror.md)). Tests: `test/scenarios.test.ts` on real copied
  repositories.
- **Archiving a scenario** (`archiveScenario`, same files, ADR-0004 update
  2026-11-11): `POST /api/v1/scenarios/:slug/archive` (expert, scope `commit`, not `grantAware`,
  `ScenarioParams`) answers 200 with `ArchivedScenario { name, archiveRef, commit }`. In this
  order: `authorizeChange` (`commit` onto `scenario/<slug>`, no paths, over `rest`; 403
  `forbidden` with `details.reason`, `transport` for an `mcp` or `interview` principal) → the
  head resolves (404 `ref_not_found`) → under the scenario's key (`holdTarget`, below) no open
  proposal targets the scenario (`openProposalsTargeting` in `proposals/store.ts`: every `open`
  row, also a pending interview submission or an unfinished merge; else 409 `proposal_open` with
  `ScenarioProposalsOpenDetails { ref, proposals }`) → still under the key, the archive name (`nextArchiveRef`, one `listArchiveRefs` of
  `refs/archive/scenario/`, ADR-0004 clarification 2026-11-12): `refs/archive/scenario/<slug>`
  for the slug's first archive, else `<slug>.<n>` with n one above its highest generation (a slug
  re-created by the API or a push and archived again), so a re-used slug is never refused for
  good → `GitWorkspace.archiveBranch` creates that ref at that head and deletes the branch
  against it, both compare-and-swap in one `update-ref`
  transaction (a head that moved or vanished: 409 `ref_changed` `{ expected, actual }`, and
  neither ref changed; an archive name taken between the listing and the write by a different raw
  object, including an annotation at the same peeled head: 409 `conflict` `{ ref }`, nothing changed
  and a retry takes the next generation; only a legacy raw commit equal to this head is reused,
  with `deleteBranch` CAS removing the branch) → one `ref-update` audit event, origin `ref`, the
  old head, `new: null`, no paths. Archive refs are neither listed (`listRefs` reads branches and
  tags) nor advertised (`ADVERTISED_REFS`). **No open proposal targets an archived scenario**:
 `ProposalService.holdTarget(ref, task)` runs `task` under the key `target:<ref>` of
  the service's `KeyedLock` (one server process, ADR-0001). An app create (`create`, uploads,
  forms, MCP) re-resolves a scenario target under that key right before it writes its row (404
  `ref_not_found` when it is gone, nothing written; a head that moved must still have the base on
  its history, else `invalid_changes` `base-not-on-target`, as for a slug archived and created
  again meanwhile); a push registering new proposals for a
  scenario (`-o target=`) holds the key from `pre-receive` to its end (`lockPush`), so an archive
  waits for the record or ran first and the push gets `unknown-target`. The archive waits for the
  key `ARCHIVE_WAIT_MS` (10 s) at most (`KeyedLock.run`'s `waitMs`, `holdTarget`'s
  `wait`): a push whose hooks stall would hold it up to `C4V_GIT_HOOK_TIMEOUT_MS`, so past the
  bound the archive answers 409 `ref_busy` with `ScenarioBusyDetails { ref, retryAfterSeconds: 5 }`,
  nothing changes and the archive that gave up never runs. `main` takes no key. Its
  audit event triggers the push mirror like every ref update (`mirroredAudit`). Tests:
  `test/scenarios.test.ts`; `test/scenario-archive-race.test.ts` injects the race at both ends
  of an app create's row, with a re-created slug and in a push; `test/git-push-proposals.test.ts`
  holds an archive back behind a real `-o target=scenario/…` push.
- **Refreshing a scenario from `main`** ("Aus main aktualisieren", `refreshScenario`,
  `previewScenarioRefresh`, `scenarioConflicts` in `write/scenarios.ts`, routes in
  `routes/scenarios.ts`, ADR-0023 update 2026-11-12, ADR-0004 update 2026-11-12,
  ADR-0021 update 2026-11-12 "scenario refresh"): on the ref-level refresh core of
  `proposals/refresh.ts`, with the scenario as the refreshed branch (`ours`, the first
  parent; "proposal" in the conflict texts and in `take`) and `main` as the head brought in
  (`theirs`, "target"). The source is `from` (ADR-0023 update 2026-11-14): `main` when
  absent, or another scenario, with the same checks, gate and write, its head in place of `main`'s
  (the conflicts route reads it as `?from=`; a moved or archived source is 409 `ref_changed` from
  the CAS, a missing one 404). `POST /api/v1/scenarios/:slug/refresh`
  (expert, scope `commit`, not `grantAware`, body `RefreshScenarioRequest { from?, expectedHead,
  expectedMainHead, resolutions? }`, the proposal refresh's body limit) answers
  `RefreshedScenario { name, commit, mainHead }`. In this order: `authorizeChange` (`commit` onto
  `scenario/<slug>`, no paths, over `rest`; 403 `forbidden` with `details.reason`, `transport` for
  an `mcp` or `interview` principal: MCP and the interview never refresh, ADR-0013) → the
  scenario (404 `ref_not_found`) at `expectedHead` and `main` (404) at `expectedMainHead` (409
  `ref_changed` `{ expected, actual }`, nothing retries) → `planRefreshMerge` (409 `merge_conflict`
  for unrelated histories or conflicts without resolutions, 422 `invalid_changes` `up-to-date` when
  `main`'s head is an ancestor of the scenario head, 422 `invalid_resolution`: markers refused, a
  `.bpmn`, a binary file or a symlink takes a side only, 413 past `maxBytes`) → the gate
  (`refreshGate`: 422 `compile_errors` only for an error new against both heads; on `main`'s side
  the scenario's renamed keys of `mergeBase..head`, from the commits among its
  `C4visual-Renamed-Key` trailers that `app_commits` names as the app's, `appCommitsAmong` of
  `proposals/store.ts`, injected as `appCommits`, so a pushed rename maps nothing; no override) →
  `ModelService.commitMerge` onto `scenario/<slug>` (parents [scenario head, `main`'s head], the
  caller as author, `Merge main into scenario/<slug>` with `C4visual-Origin: merge` and no
  `C4visual-Proposal`, compare-and-swap on both heads in one ref transaction: a head moved inside
  the refresh is 409 `ref_changed` and nothing lands; the result's compile cached, one
  `ref-update` audit event with the origin `merge` and the paths the merge changed). The fork
  compare then counts 0 base commits. `POST …/refresh/preview` (scope `read`) runs the same checks
  with every token scope and answers `ScenarioRefreshPreview` instead of `compile_errors`;
  `GET …/refresh` (scope `read`) checks the rights and both heads and answers `ScenarioConflicts`
  (`refreshConflicts`). No lock: the compare-and-swap decides, also against an archive. Open
  proposals that target the scenario become stale as after any commit on it. Tests:
  `test/scenario-refresh.test.ts` on real copied repositories.
- **A counter-change of a merged proposal** ("Gegenänderung vorschlagen",
  `ProposalService.counterChangePreview` and `createCounterChange`, `proposals/counter-change.ts`,
  routes `previewCounterChange` and `createCounterChange` in `routes/proposals.ts`, ADR-0023
  update 2026-11-15): `GET /api/v1/proposals/:number/counter-change` (expert, scope `read`) and
  `POST` (expert, scope `propose`, 201 `ProposalSummary`). Both refuse every transport but `rest`
  and every principal below Expert in the service (`forbidden` `transport` / `role`), then read the
  proposal (`requireReadable`, a half-done merge finished first; for the `POST` a token's scopes
  do not cap this read, `readingToWrite`: its scope is `propose` alone) and its heads
  (`counterChangeHeads`): open is 409 `proposal_open` `{ proposal }`, declined or withdrawn 422
  `invalid_changes` `no-changes`, the target gone 404 `ref_not_found` `{ ref }`, the merge commit
  (the row's, else the `C4visual-Proposal` trailer on the target) missing 404
  `proposal_head_missing`, not on the target 422 `base-not-on-target`. `planCounterChange` reads
  the workspace files of the merge commit and its first parent, writes an unreachable commit on
  the merge commit with the first parent's files (`writeCommit`, author `C4visual`, date 0, so the
  same inputs give the same commit), merges it into the target head with `mergeTree` (`.bpmn`
  whole) and answers the conflicts, or the workspace files that differ between the target head
  and the merged tree (`readTree`) as `ReviewFile`s and `FileChanges`. The create runs under the
  key `counter-change:<n>`: the target head is the body's `expectedTargetHead` (409
  `ref_changed`), no counter-change of it is open (`counterChangesOf` in `proposals/store.ts`:
  origin `review` and `origin_ref` the number; 409 `proposal_open`), no conflict (409
  `merge_conflict` with `MergeConflictDetails`), something to take back (422 `no-changes`), then
  `createInternal` with origin `review`, `originRef` the number and the message "<title>, Takes
  back #<n> (merge commit <id>)." (limits, `authorizeChange`, the gate, the row, branch and commit,
  the audit event). `summaryOf` sets `counters` from such a row (`counteredBy`: origin `review` and
  a numeric `origin_ref`; a review-queue proposal has none); the detail of a merged proposal lists
  `counterChanges`. No migration. Tests: `test/proposal-counter-change.test.ts` (a later change
  elsewhere kept, the link both ways, one open at a time; a later change of the same lines, a
  moved head, nothing left; KeyUser 403, a `read` token previews but does not create, an open
  proposal 409).
- **A scenario as a proposal for main** (`ProposalService.createFromScenario`, route
  `proposeScenario` in `routes/proposals.ts`, ADR-0023 update 2026-11-12):
  `POST /api/v1/scenarios/:slug/proposals` (expert, scope `propose`, not `grantAware`) answers 201
  with the `ProposalSummary`. The service refuses every transport but `rest` (`forbidden`
  `transport`) and every principal below Expert (`role`) itself, then under the scenario's key
  (`holdTarget`): the scenario and `main` resolve (404 `ref_not_found` `{ ref }`); the scenario head
  is the body's `expectedHead`, the head the dialog showed (409 `ref_changed` `{ expected, actual }`); no proposal made from the current scenario is open (`openProposalsFromScenario` with `branchCreatedAt`, the
  newest audit creation of the branch, origin `ref` or `git`: a proposal from an archived scenario
  of the same slug does not count; 409 `proposal_open` `{ source, proposal }`); a merge base
  (422 `unrelated_histories`); `changedPaths(mergeBase, head)` not empty (422 `invalid_changes`
  `no-changes`); `authorizeChange` (`propose` onto `main`). No gate (the
  scenario head is compiled once after the write, for the change summary, see "Change summary of
  files"; a failure is logged and the proposal stands). Then the number, the row
  (origin `scenario`, `source_ref`, `source_head`, migration `0025_scenario_proposals`) and its
  `created` event (the scenario head) in one transaction, `createBranch` at the head with CAS
  (conflict: row deleted, next number; failure: row deleted), one audit event origin `scenario`,
  no paths. A crash between row and branch is reconcile case (c). The review's renamed keys and
  moves (`appCommits`) add the scenario's app-written commits of `base..sourceHead`
  (`scenarioAppCommits`: the commits with trailers, kept, then on every review `appCommitsAmong` in
  `proposals/store.ts`, shared with the compare route); `appCommitsOf` skips the `created` commit
  of a `scenario` proposal, the scenario's head, which may be a pushed commit, and every
  `committed` event of origin `scenario` (the head "Vorschlag nachziehen" moved to): only
  `app_commits` classifies the scenario's commits, so a pushed one carries no renamed keys and a
  planned one stays planned after a follow. Tests:
  `test/scenario-proposals.test.ts` (merge commit with the scenario kept, 409/422/404, re-created
  slug, 403s, rename counted once, crash then restart).
  `GET /api/v1/scenarios/:slug/proposal` (`scenarioProposal`, viewer, scope `read`, not
  `grantAware`) answers the scenario note: the newest proposal made from the current
  scenario, any status (`newestProposalFromScenario` with `branchCreatedAt`), `null` while none;
  404 `ref_not_found` without the scenario. Tests: the same file (open, withdrawn, merged, a
  re-created slug, every role, an invitee 403). An open one carries `follow` (its branch head,
  the scenario head and `current` / `behind` / `diverged`, two `isAncestor` at most; left out
  while its branch is gone).
- **"Vorschlag nachziehen"** (`ProposalService.followScenario`, route `followScenarioProposal` in
  `routes/proposals.ts`): `POST /api/v1/scenarios/:slug/proposal/follow` (expert, scope
  `propose`, not `grantAware`) fast-forwards the open proposal made from the current scenario to
  the scenario head and answers its `ProposalSummary`. Following
  ADR-0023: fast-forward only, no merge. Order: `rest` and Expert as
  `createFromScenario`; the scenario resolves (404 `ref_not_found`) and is the body's
  `expectedHead` (409 `ref_changed`); an open proposal from the current scenario
  (`openProposalsFromScenario`, 404 `proposal_not_found`); under the proposal's lock it is still
  open (409 `proposal_not_open`), its branch or head commit exists (404 `proposal_head_missing`)
  and the branch is `expectedProposalHead` (409 `proposal_changed`); it does not contain the scenario head yet
  (422 `invalid_changes` `no-changes`); a fast-forward, else 409 `proposal_diverged`
  (`ProposalDivergedDetails`, nothing moves); `authorizeChange` (`propose` onto `main` on
  `changedPaths(mergeBase(main, scenario head), scenario head)`). No gate, as at creation (the
  new head is compiled once after the write, for the change summary, see "Change summary of
  files"). The scope is read first; then
  `GitWorkspace.fastForwardBranch` (CAS on the head read), right after it the one audit event
  (origin `scenario`, no paths), and in one transaction the row's head,
  base (the new merge base with `main`), `source_head` (so `scenarioAppCommits` counts the
  scenario's renames up to it), scope and, for the creator, the reset 'Rückfrage', with a
  `committed` event (origin `scenario`, as a fast-forward push records one). A follow whose
  transaction failed is finished from the write intent it recorded before the fast-forward, by
  the next read or write or the reconcile (`finishWriteIntents`, [proposals.md](proposals.md)
  "Write intents"); the same follow sent
  again (branch, row and `source_head` at the scenario head, `expectedProposalHead` an earlier
  head) answers 200 with the summary and writes nothing. Tests:
  `test/scenario-proposal-follow.test.ts`.
- Config comes from environment variables, parsed and validated at startup. Secrets are never
  logged. The local bootstrap admin (`C4V_ADMIN_*`) and OIDC (`C4V_OIDC_*`, presets `entra-id`
  and `generic`; Entra ID caveats in `.env.example`) come from env; either can be disabled.
- Logs: structured pino. User id only; no names, emails or model content at info level.
- **Web app** (`web/spa.ts`, overview §2): `C4V_WEB_DIR` (default `apps/web/dist` of the checkout;
  the Docker image sets it) is read at startup. Without its `index.html` the server starts, logs
  `web app not built` (warn) and serves only `/api` and `/mcp`; in development Vite serves the SPA
  and proxies `/api`. Otherwise:
  - `GET /assets/*` (route `webAssets`, public): Vite's hashed files with
    `Cache-Control: public, max-age=31536000, immutable` and an ETag. `@fastify/static` runs with
    `serve: false` (its own routes would carry no role) and only provides `reply.sendFile`, which
    rejects `..`, `\` and non-canonical paths; dotfiles are denied. A missing asset is the JSON 404,
    never the app shell.
  - The not-found handler answers GET and HEAD outside `/api`, `/mcp`, `/assets` and
    `/.well-known` (each with or without a sub path) with the top-level file of that name
    (`/favicon.svg`) or else `index.html`, both `Cache-Control: no-cache`. So deep links like
    `/r/scenario%2Ferp-2027/process/o2c` survive a reload. Everything else keeps the JSON 404.
    `/.well-known/` stays JSON so OAuth discovery by MCP clients fails cleanly.
  - All public: the shell holds no model data and shows the login itself.
- **Response compression** (`app.ts`, `@fastify/compress` 9): registered right after the
  web app's routes, so it applies to every route added later (`registerSpa` first: the web app's
  files go out as they are). An answer from `COMPRESS_THRESHOLD_BYTES` (1 KiB) on is compressed
  with br (quality 4) or gzip when the client accepts one (no zstd: experimental in Node 24) and
  its type is JSON (`COMPRESSED_TYPES`: `application/json`, `+json`) or one the plugin's media
  type list marks compressible (the import template's CSV, the SVG logo); smaller answers,
  `text/event-stream` and identity clients get it as is. The ETag stays the same. Request bodies
  are never inflated by it (`globalDecompression: false`): the git routes inflate their own.
  Routes opt out with `addRoute`/`addContractRoute`'s `compress: false`: the git routes (git
  negotiates its own encodings, pack data is compressed already, the answer streams git's stdout)
  and the interview stream (a compressing stream would hold events back). Tests:
  `test/compression.test.ts` (probe routes), the model route in `test/model-routes.test.ts`, no
  `content-encoding` on `/git` in `test/git-http.test.ts`, none on assets in `test/spa.test.ts`.
- **Client addresses in the log** (`config.trustProxy`): `C4V_TRUST_PROXY` lists the
  reverse proxies (IP addresses and CIDR ranges) whose `X-Forwarded-For` names the client; it
  becomes Fastify's `trustProxy`, so `request.ip` (the request log's `remoteAddress`) and
  `request.host` follow the header only for a peer in the list. Empty (the default): nobody is
  trusted. No hop count and no `true`: both trust whoever connects (Fastify 5 ignores a hop count:
  `getTrustProxyFn` fails closed). Readers: the request log, the local login's failure limit and
  the public demo's limits (`request.ip`), and the Origin check of cookie requests
  (`request.host`, `sameOriginRequest`), see "Sign-in hardening". No role or right
  depends on the address and the audit log stores none;
  `request.protocol` is read nowhere (links come from `C4V_PUBLIC_URL`). Tests: the parsing in
  `test/config.test.ts`, the logged address behind a trusted and an untrusted peer in
  `test/logging.test.ts`.
- **Security headers** (`web/security-headers.ts`, overview §10): one `onSend` hook,
  registered before every route, sets `SECURITY_HEADERS` on every answer (shell, `/assets/*`,
  API, MCP, errors, 304s): `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`
  (URLs name refs and elements, so other sites learn nothing; `no-referrer` would make same-origin
  POSTs send `Origin: null`, which `/mcp` refuses) and `CONTENT_SECURITY_POLICY`:
  `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none';
  form-action 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' data:;
  style-src 'self' 'unsafe-inline'`. Why each exception (checked against a stricter policy in
  Chromium with the E2E suite):
  - Scripts get none: the shell has no inline script, the view worker is its own `/assets/` file
    (no `blob:`; a worker's policy is the header on its script), and the web build turns off
    zod's `new Function` probe (`apps/web/src/lib/zod-jitless.ts`). Never add `'unsafe-eval'` or
    inline scripts; a library that needs them is the wrong library.
  - `style-src 'unsafe-inline'`: Radix's modal dialogs and menus (`react-remove-scroll`) insert a
    `<style>` element with computed content (no hash fits; a nonce needs a per-request shell).
    React Flow, bpmn-js (watermark included) and React `style` props use the CSSOM, which CSP
    does not restrict, so they need nothing.
  - `img-src data:`: bpmn-js's stylesheet draws the drill-down breadcrumbs as `data:` SVGs.
  - A change to the policy goes through `test/security-headers.test.ts` (pinned literally), the
    E2E suite, whose page fixture fails on any CSP violation, and the table „The
    Content-Security-Policy in words“ in `docs/operate/security.md`, which
    `scripts/docs.test.mjs` compares with `CONTENT_SECURITY_POLICY`.
- **MCP endpoint** (`routes/mcp.ts`, `mcp/context.ts`, ADR-0013): `POST /mcp`
  (`<C4V_PUBLIC_URL>/mcp`) serves the read tools of `@c4visual/mcp` and `propose_change` over
  **Streamable HTTP, stateless**: every request gets a new `createMcpServer(ctx)` and `WebStandardStreamableHTTPServerTransport` (no session id,
  `enableJsonResponse`: JSON answers, no SSE), closed after the answer. `GET` and `DELETE /mcp`
  answer 405 (`Allow: POST`). Body limit `MCP_BODY_LIMIT` (8 MiB; `validate_dsl` takes up to 5 MB).
  - **Auth:** the same access control as REST (route role `viewer`, token scope `read`):
    `Authorization: Bearer <API token>` or the session cookie; 401 without either (or with an
    invalid token, never retried with the cookie), every 401 with `WWW-Authenticate: Bearer
    realm="C4visual"` (ADR-0024) and, with MCP sign-in on, `resource_metadata` (ADR-0034, see
    "MCP sign-in" below), 403 without a role. `/mcp` also takes an OAuth access token
    (`c4va_…`); no other route does. The tools then ask
    `authorizeMcp` with the token's scopes: a `[read]` token runs the read tools, `propose_change`
    and `comment_on_proposal` need `propose` as well. Every `/mcp` call (`initialize`, `tools/list`, the read tools)
    needs `read`, so an MCP token for proposals is `[read, propose]`; a `[propose]`-only token is
    refused at the hook. The `Authorization` and `Cookie` headers are not passed on to
    the transport. A request with an `Origin` header other than the origin of `C4V_PUBLIC_URL`
    (also `null`) gets 403 (MCP's DNS-rebinding rule); clients outside a browser send none.
  - **`ctx`** (`serverMcpContext`): `authorize` = `authorizeMcp(auth, request)` =
    `authorizeChange` over the `mcp` transport: `read` → viewer and up on every ref (overview
    §6; `validate_dsl`'s overlay paths must be safe), `propose` → keyuser department scope
    onto `main` or a scenario, `comment` → every role that reads, with the `propose`
    scope, anything else denied; MCP never commits (invariant 10). `compiled`, `compileOverlay`
    and `listRefs` go through `ModelService` (shared compile cache, ref rules; a missing `main` is
    `unknown_ref`). `defaultRef` `main`.
    `listRefs` passes a snapshot's `RefInfo.snapshot` on (`createdAt`, `createdBy`, `note`
    left out when `null`); a proposal's title stays REST-only.
    `listFiles` and `readFile` (`list_files`, `get_file`) resolve the ref; `listFiles`
    lists the commit's workspace files (the files the model is compiled from) with
    `ModelService.listFiles` (`ls-tree -l`, no blob read), `size` = the blob's bytes (the
    UTF-8 bytes of the LF text for the LF blobs the app writes); `readFile` reads that one blob
    (`ModelService.readFile`). They ask for
    `read` without paths: reading a file is reading the ref. `compileOverlay` passes the tool's
    `deleted` paths on (`delete`), so `propose_change`'s own gate sees what a delete breaks; a
    deleted path gone from the ref since the tool's `readFile` (`invalid_changes`
    `missing-delete`) becomes `{ refused: "not_found", path }`, which the tool answers as
    `not_found` with the path, not `internal_error`.
    `onError` logs `mcp tool failed` with the tool name; the client sees only `internal_error`.
  - **`propose_change`** (invariant 10): `ctx.propose` (`McpProposals`: `app.proposals`,
    `authorOf` the user, `C4V_PUBLIC_URL`) calls `ProposalService.create` with the caller's
    principal over transport `mcp` (`MCP_TRANSPORT`; its `tokenId` reaches the audit), origin
    `mcp` (`MCP_ORIGIN`), the caller as author, the tool's `baseCommit` (the commit it read and
    compiled) and its `FileChanges`; the commit message is the title. The tool has already
    refused a file that changed since the client's `base` (`ref_changed`) and a whole-file
    replacement or delete without `base` (`base_required`). So the scope check, the
    target rule (`main`, `scenario/*`) and the "no new errors" gate run again in the one write
    path (ADR-0021), and the target never moves. It answers `{ ref: target, commit: head,
    proposal: { number, ref, url } }`, `url` = `proposalReviewUrl` =
    `<C4V_PUBLIC_URL>/r/<target URL-encoded>/review/proposals/<n>` (the proposal's review page).
    `proposeRefusal` turns the service's `ApiProblem`s into the tool's codes: `forbidden` →
    `forbidden`, `ref_not_found` → `unknown_ref`, `invalid_changes` `base-not-on-target` →
    `ref_changed`, `no-changes` → `no_changes`, `unsafe-path`/`not-workspace-file`/`duplicate-path`
    → `invalid_path`, `missing-delete` → `not_found`, `not-unicode` → `invalid_content`,
    `payload_too_large` → `too_large`,
    `compile_errors` → `compile_errors` with `introduced`; anything else throws
    (`internal_error`, logged). The tool is listed for every caller; a viewer, a `[read]` token
    and a keyuser outside their departments get `forbidden` and nothing is created. An Expert's
    MCP change is a proposal too, also on the catalog.
  - **Follow-up on a proposal** (`test/mcp-proposals.test.ts`): `propose_change` with
    `proposal: <n>` reaches `ctx.propose` with `request.proposal`; the context then calls
    `ProposalService.append` (transport and origin `mcp`, the caller as author, `expectedHead` =
    the client's `base` (the proposal head it read), else the proposal head the tool read
    and gated, message = title plus description) and answers `appended`. The service checks the
    open state, author or reviewer and the scope on `changedPaths(mergeBase(target, head), head)`
    plus the change; `authorizeMcp` gets no `ref` for it (the department scope only).
    `proposeRefusal` adds `proposal_not_found` → `not_found`, `proposal_not_open` →
    `proposal_closed`, `proposal_changed` → `ref_changed`, `proposal_head_missing` → `not_found`
    (the branch and the head commit gone). `listProposals` (`list_proposals`) maps the
    tool's query with `proposalsQueryOf` onto `ProposalService.list` (a target that is no writable
    ref or a department that is no org key lists nothing; a cursor the service refuses is
    `invalid_cursor`); `getProposal` (`get_proposal`, also the tool's lookup for `proposal`) is
    `ProposalService.read` (which marks it read for the caller, ADR-0023) plus `comments` and
    `changedFiles` (`ChangedPath` statuses `A`/`M`/`D` as `created`/`updated`/`deleted`;
    none on `proposal_head_missing`, so the thread stays readable after a partial restore),
    `undefined` on `proposal_not_found` or `forbidden`. Readers are the caller's principal over
    `mcp`; `userId` is the caller's, for `mine`. The three are present exactly when `McpProposals`
    is (always on `/mcp`).
  - **Comments** (`test/mcp-proposals.test.ts`): `commentOnProposal`
    (`comment_on_proposal`) is `ProposalService.addComment` with the caller's principal over
    `mcp` (body and anchor as the tool checked them; never a Rückfrage), so the author's comment
    resets an open Rückfrage (ADR-0023) and anyone else's leaves it. `authorizeMcp` grants the
    permission `comment` to every role that reads (`authorizeChange` `read`) with the scope
    `propose` (ADR-0024; a session has every scope): ADR-0023 lets viewers comment, which the
    `propose` permission (keyuser and up) would refuse them. Following
    ADR-0023's permission table and ADR-0024's `propose` scope. `commentRefusal` maps the
    service's problems: `proposal_not_found` → `not_found`, `proposal_not_open` →
    `proposal_closed`, `element_not_found` → `not_found` (`commentElementNotChanged`, naming
    the caller's anchor), `proposal_changed` → `ref_changed`, `forbidden` → `forbidden`;
    anything else throws (`internal_error`, logged).
  - **Language** (`mcpLocale`): `?lang=de|en` on the URL, else `Accept-Language` by quality, else
    German. Node clients send `Accept-Language: *`, so append `?lang=en` for English.
  - **Clients:** use an API token: any role creates one from a login session (`POST
    /api/v1/api-tokens` `{ name, expiresInDays?, scopes? }`, `[read]` and 90 days by default, at
    most 365; the token is shown once) and configures the client with the URL and the header,
    e.g. Claude Code:
    `claude mcp add --transport http c4visual https://c4visual.example.com/mcp --header
    "Authorization: Bearer c4v_…"`. Clients that support only OAuth for remote servers need a
    local bridge that adds the header (e.g. `mcp-remote … --header …`). There is no OAuth
    authorization server (MCP authorization spec) yet. The session cookie suits
    same-origin browser callers and tests.

- **Git over smart HTTP** (`routes/git.ts`, ADR-0024): `<C4V_PUBLIC_URL>/git/c4visual.git`
  (`GIT_REPOSITORY_PATH`), registered in an encapsulated plugin only while `C4V_GIT_HTTP` is on
  (`config.gitHttp`, default true; off, every `/git` path is the JSON 404; the session, identity
  and login answers report it as `gitHttp`, so the token dialog drops its git lines). Routes (descriptors
  `gitInfoRefs`, `gitUploadPack`, `gitReceivePack`, transport `git`, role `expert`):
  - `GET info/refs?service=git-upload-pack` (scope `read`) and `POST git-upload-pack` (scope
    `read`) serve clone and fetch with protocol v0 and v2 (`Git-Protocol: version=2` →
    `protocolV2`). The handler spawns `GitWorkspace.service` (`upload-pack --stateless-rpc`,
    `transfer.hideRefs` = `ADVERTISED_REFS`: `refs` hidden, then `main`, `scenario/*`,
    `proposal/*` and the `snapshot/*` tags shown again, so `refs/archive/*` and unmanaged refs
    stay out) and streams both ways: the request body (gzip inflated with `createGunzip`) is piped
    into git's stdin, git's stdout is the reply; nothing is buffered whole. A v0 advertisement
    gets the `# service=git-upload-pack` pkt-line and a flush first, v2 none. Media types
    `application/x-git-upload-pack-{advertisement,result}` and http-backend's no-cache headers;
    a POST needs `application/x-git-upload-pack-request` and identity or gzip encoding (else 415).
    The plugin's content-type parser hands the body on as a stream, so Fastify's `bodyLimit`
    does not apply. An upload-pack body passes a counting `Transform` instead:
    `MAX_UPLOAD_PACK_REQUEST_BYTES` (64 MiB, counted after gzip is inflated;
    `AppDependencies.gitFetch.maxRequestBytes` overrides it for tests; upload-pack reads wants
    and haves only, so no env variable). The chunk past it kills git and, before git answered,
    turns the reply into 413 `payload_too_large` (`refuseTooLarge`: the output stream fails, the
    error handler answers; logged `git request body too large`); after git answered, the
    connection goes. The rest of a refused body is read and dropped (a socket closed with unread
    input resets, which can lose the 413) for `LINGER_MS` (2 s; `AppDependencies.gitFetch.lingerMs`
    sets it for tests) after the answer, then the connection goes. That body is piped by
    hand into the inflate and limit stages, because a pipeline from `request.raw` would destroy
    the socket the 413 goes out on; a receive-pack body without gzip still runs in one pipeline.
    A closed reply kills git; a non-zero exit logs `git service failed` (exit code, start of
    stderr), a broken body `git request body failed`.
  - `GET info/refs?service=git-receive-pack` (the route's scope is `read`; the handler requires
    `propose` with `requireTokenScope`, so a read token stops at 403 `details.scope`) and `POST
    git-receive-pack` (scope `propose`, the lowest a push needs; `main` and `scenario/*` need
    `commit`, which the push rules check) take pushes, see "Git pushes" below. Their
    advertisement hides no ref, so the hook names the rule a refused ref breaks. Any other
    `service` (or none: the dumb protocol) and every other path under `/git` answer a JSON 404
    (`/git` is in the SPA's `NOT_THE_APP`).
  - **Auth** (`auth/access.ts`, transport `git`): HTTP Basic only, the API token as the password
    (the user name is ignored); cookies and bearer tokens are never read there (a browser session
    never fetches or pushes, and an invalid cookie is not cleared). Every 401 carries
    `WWW-Authenticate: Basic realm="C4visual"` (`GIT_CHALLENGE`), so git asks its credential
    helper. Then the usual checks: 403 `forbidden` below `expert` (viewers and keyusers read in
    the app and over MCP), 403 with `details.scope` without the route's scope.
  - Response compression skips `/git` (`compress: false` on its routes): git negotiates
    its own encodings and the pack data is compressed already. Reverse proxies must pass `/git`
    unbuffered
    (docs/operate/git-and-mirror.md, Git access).
  - **A repository directory of another owner** (#378: the root of an NFS volume owned by
    `nobody`, the server running as uid 1000): both services get `-c safe.directory=<repository>`
    from `GitWorkspace.service` itself (packages/workspace/notes/public-api.md, `service`), since
    they are the only git processes that find the repository themselves and git refuses a foreign
    directory there ("detected dubious ownership"). Everything else passes `--git-dir`: the app's
    reads and writes, the hook callbacks (`quarantined`), the mirror push, and the health probe
    (`GitWorkspace.open`), which therefore never saw this failure. `git-hook.mjs` starts no git.
    `test/git-foreign-owner.test.ts`.

- **Git pushes** (`git/`, ADR-0024 "Push rules" and "Push mechanism"):
  - **receive-pack** runs as `git -c core.hooksPath=<git-hooks> -c receive.fsckObjects=true -c
    receive.maxInputSize=<C4V_GIT_MAX_PUSH_MB> -c receive.denyDeletes=true -c
    receive.advertisePushOptions=true receive-pack --stateless-rpc` (`receivePackConfig`; git's
    deny sits behind the hook's rules, which run first and name the rule). No
    `receive.denyNonFastForwards`: a force push to a proposal restarts its review, and git
    has no per-ref setting, so the hook's `non-fast-forward` rule alone guards `main` and
    scenarios. The repository holds no hooks. `defaultGitHooks()` finds `git-hook.mjs` beside the
    running module (`src/git/` in the sources, beside `server.mjs` in a bundle) and the wrappers in
    the first existing of `<dir>/git-hooks`, `<dir>/../git-hooks` and `<dir>/../../git-hooks`
    (`AppDependencies.gitPush.hooks` overrides). **Fail closed:** without the wrapper files and
    the script, both receive-pack routes answer 503 `service_unavailable` and never start git
    (logged `git push: hooks missing`).
  - **In the image**: `pnpm build` copies `src/git/git-hook.mjs` unchanged into `dist/`
    (`GIT_HOOK_SCRIPT_FILE` of vite.config.ts, test/bundle.test.ts); the Dockerfile copies
    `dist/` to `/app` and `git-hooks/` to `/app/git-hooks` with mode 755 (also from a Windows
    build context) after checking their LF endings. Each push's socket goes to `/tmp` (compose's
    tmpfs), the objects to `/data/repo`, so the read-only container takes pushes;
    `scripts/docker-smoke.mjs` clones, pushes one commit and fetches it there.
  - **The hook channel** (`openHookChannel`, git/hook-channel.ts): per POST a Unix socket in a
    new 0700 directory under the temp dir, or a Windows named pipe `c4visual-git-<hex>`, and a
    256-bit one-time secret. receive-pack gets `C4V_GIT_NODE` (this server's Node),
    `C4V_GIT_HOOK_SCRIPT`, `C4V_GIT_HOOK_SOCKET`, `C4V_GIT_HOOK_SECRET`,
    `C4V_GIT_HOOK_TIMEOUT_MS` (default 5 minutes, `gitPush.hookTimeoutMs`) and the two fallback
    texts `C4V_GIT_HOOK_REFUSED` and `C4V_GIT_HOOK_UNCONFIRMED` in the push's language, nothing
    else of the server's environment (`GitWorkspace.service`). One JSON line each way; each hook
    calls once, `post-receive` only after an accepted `pre-receive`; a wrong secret, a repeat or
    a malformed call is refused. The hook sends git's push options (`GIT_PUSH_OPTION_COUNT`,
    `GIT_PUSH_OPTION_<i>`: `HookCall.pushOptions`, `[]` without `-o`, `null` when git set none).
    The channel closes when receive-pack exits. `git-hook.mjs` (plain JS, Node built-ins only)
    exits 1 without its variables, without a socket, on a broken or missing answer and on its
    timeout; the sh wrappers refuse without `C4V_GIT_NODE`.
  - **pre-receive** (`openPushSession`, git/receive.ts): first the proposal lock of the push's
    `proposal/*` branches and the scenario its `target=` option names (`proposalBranches`,
    `pushTarget`, `ProposalService.lockPush`; held until `post-receive`
    answered, the push was refused, or, without a `post-receive`, until receive-pack exited and the
    session landed what it did not reach), then the pushed
    objects through `GitWorkspace.quarantined` (a push without objects has no quarantine and reads
    the repository), then `judgePush` (git/push-policy.ts) with the push options. A push is judged
    as a whole: one refused ref refuses all, and every refused ref is printed with its rule, `(rule
    <name>)` (`PUSH_RULES`). Per ref, in this order: tags (`tag`), everything but `main`,
    `scenario/<slug>` and `proposal/<id>` (`unmanaged-ref`); for `main` and scenarios: deletes
    (`delete`); a fast-forward of the old tip (`non-fast-forward`), a new scenario's merge base with
    `main` (`no-main`, `scenario-not-from-main`), a new `main` against the empty tree;
    `authorizeChange` (`commit`, the target, every changed path, transport `git`: `role`,
    `token-scope`, `unsafe-path`, `forbidden`); no symlinks or submodules (`symlink`, `submodule`,
    from `changedEntries`); the size limits before any file is read (`sizeProblem`: more changed
    paths than `maxFiles`, or added and modified blobs whose `blobSizes`, each path counted,
    bound their texts above `maxBytes`: `too-large`; a blob's text is at least half its bytes
    after a BOM, as reading turns CRLF into LF, so nothing `checkFileChanges` passes is refused
    there); readable workspace files within the upload limits (`checkFileChanges`
    with `C4V_UPLOAD_*`: `not-workspace-file`, `too-large`, `unreadable`; an empty change set
    passes; `changeOf`); every added or modified path one each checkout can create (`unsafe-path` with the path): no Windows device name, none of `< > " | ? *`, no dot or space
    at the end of a name (`checkFileChanges`), and no case twin among the tip's workspace files
    (`caseTwinOf` on `readFiles(tip)`); a deleted path is not checked, so a push moves such a
    file away; the gate (`compileOverlay` of the base and the change: `compile-errors`,
    each introduced error with file, line, code and its `renderDiagnostic` text, at most
    `MAX_LISTED_ERRORS` (20) over all refs of the push, a ref with more gets a `… and <n> more
    errors` line, then the hint to run `c4visual validate` in the clone). A base whose workspace
    files cannot be read (`compileOverlay` throws `invalid-path` for an unsupported file name, a
    control character or a name that is not UTF-8, or `invalid-encoding`: a repository that got
    such a file past these rules, as after a restore) refuses every push as `unreadable` with the
    path, also the push that removes the file; a name that is not UTF-8 is printed as its lossy
    text (U+FFFD for each invalid byte). Whether such a push may repair the repository is open
    (#354); until then the file is removed in the repository itself. A failure inside the check
    refuses (the `internal` text, logged `git push check failed`). Messages come from `ui:gitPush`
    (git/push-messages.ts) in the language of git's `Accept-Language` (`localeFromAcceptLanguage`,
    default German). An accepted update carries its `PushSummary` (`pushSummary`: changed files;
    elements added, changed and removed by the semantic `diff` of base and tip, elements only: the
    diff's value scale changes are not counted; errors resolved and warnings introduced by
    the gate's delta).
  - **Proposal branches** (`judgeProposalUpdate`, ADR-0023, ADR-0024): `proposal/<id>`
    pushes go through `ProposalService` (`pushedProposal` reads the branch's row, any status).
    In order: deletes (`delete`); a branch whose proposal is closed (`proposal-closed`, with its
    number: the name stays taken, `proposals.ref` is unique); a branch without a row registers a
    proposal, but only a slug with a letter (`proposal-number`: numbers come from the app). The
    target: the stored one; for a new proposal the push option `target=<ref>` (`pushTarget`,
    `TARGET_OPTION`: `main` or `scenario/<slug>`, one value; anything else `invalid-target`), else
    `main`; a missing target branch is `unknown-target`, an option naming another target than the
    stored one `target-fixed`. The base is `mergeBase(targetHead, tip)` (none:
    `proposal-not-from-target`); the proposal's change is `changedEntries(base, tip)`, so what came
    in from the target never counts; a new proposal must change something (`no-changes`). Then the
    creator or a reviewer (`isAuthorOrReviewer`; else `proposal-role`, an interview proposal a
    reviewer only, else `interview-proposal-role`, their texts name who may push, `role`
    is for main and scenarios),
    `authorizeChange` (`propose`, the
    target, those paths, transport `git`; its `role` is `proposal-role` without a number here,
    whose text names key users, experts and admins) and `changeOf` as for `main`. A
    `token-scope` refusal carries the scope it lacks (`PushRefusal.scope`, the action's: `commit`
    on `main` and scenarios, `propose` here), which `ui:gitPush.rule.tokenScope` names as
    `{{scope}}` (pinned in `test/git-push-authorization.test.ts`). **No ADR-0026 replay**
    (ADR-0026 "What stays path-limited"): the push rules pass no `maintainedBy`
    and `authorizeChange` ignores it over `git`, so below `expert` a push to a proposal whose
    change since the base holds a `setMaintainedBy` change in the catalog is `forbidden`
    (`department`), even when the pushed commit touches only the department's files; KeyUsers add
    to such a proposal through the forms (and git is Expert and admin only anyway, ADR-0024).
    Pinned in `test/maintained-by-scope.test.ts`. **No gate**: the merge
    refuses errors. The accepted update (`AcceptedProposalUpdate`) carries the
    `ProposalPushPlan`: `kind` `create` (no row), `commit` (the old tip is an ancestor) or
    `restart` (a force push), number, target, base, the paths since the base, and for a create
    the title and description (one commit on the base: its subject and body; else the slug; the
    push options `title=` and `description=` take their place, `pushTexts`, the last
    non-empty `title=`, cut to 120; each `description=` one line (an empty one a blank line), cut
    to 4000; later pushes ignore both, the cheap safe default; the
    app's `editProposal` changes them); its audit paths are old → tip (a new
    branch: base → tip).
  - **post-receive**: per ref git moved: `main` and scenarios put the gate's compile into the
    compile cache (`ModelService.remember`); proposal branches are recorded by
    `ProposalService.recordPush` (a failure is logged, `git push: the proposal was not recorded`,
    and startup retries it). Before Git may move a proposal ref, pre-receive persists its
    authorized plan and actor in `proposal_push_intents`. Startup replays that plan only
    when the ref points to the exact accepted SHA. The row, event and removal of the intent
    share a transaction. No new commit is required. The service then stores the change summary:
   the pushed head, not gated, is compiled here once, under the push's lock (see "Change
    summary of files"; a failure is logged and the push stands). Then the audit port records a
    `ref-update` (actor: the token's owner, its id, transport `git`; origin `git`; old → new;
    the update's paths). git reports only refs it updated: a ref an app write moved first fails
    its compare-and-swap and is neither moved nor recorded. Each `main` and scenario event also
    triggers the push mirror (`mirroredAudit`, ADR-0024's mirror push in post-receive, ADR-0031).
    Failures are logged and never undo the push. Its answer (`acceptedMessages`) prints `C4visual accepted the push.`, then per
    moved ref one summary line and the link `<C4V_PUBLIC_URL>/r/<branch, URL-encoded>`
    (`refLink`; the landscape); a proposal branch prints its number, what happened (created for
    its target, updated, review restarted) and its changed files, then its review page
    (`proposalReviewUrl`), or `proposalNotRecorded`. Pushed commits keep the client's author
    and carry no trailers (ADR-0024).
  - **A post-receive that never called back** (the hook killed, crashed or timed out after
    git moved the refs): when receive-pack exits, the session's `close` waits for a running
    `post-receive`, then compares every accepted update it did not reach with the ref now
    (`GitWorkspace.resolve`). One at the pushed commit gets what `post-receive` would have done
    (compile cache, `recordPush`, the `ref-update` audit event; logged `git push: post-receive
    did not confirm the ref update`). So does one an app write moved on before the close
    (`pushLanded`): the pushed commit is an ancestor of the ref now
    (`GitWorkspace.isAncestor`) and was not one of its old commit, also for a push that sent no
    objects; the audit row is the push's (`old`, `new` as pushed), never the app write's. One
    elsewhere (git did not move it; a pushed commit the ref's history lacks or the repository
    does not have; a rewind, which cannot be told from a lost update) is not recorded. Each ref
    lands once; without a `post-receive`, the proposal lock is released after.
  - **A pre-receive still running when receive-pack exits** (the client went away and the route
    killed git, or the hook gave up after `C4V_GIT_HOOK_TIMEOUT_MS`): its answer reached nobody,
    so git moved no ref. The session owns it: `close` waits for it (`judging`, as for a running
    `post-receive`) before `landUnconfirmed` and the lock release, and `preReceive` checks
    `closed` after `lockPush`, after `judgePush` and after `preparePush`: it writes no push
    intent, or removes the ones it just wrote (`discardPush`), accepts nothing and logs `git
    push: receive-pack exited during pre-receive; nothing was written`. So no
    `proposal_push_intents` row is written without the proposal lock or for a push that was
    dropped (one would refuse every later write of its proposal with `Unresolved proposal push`
    once the branch moved). `test/git-push-unconfirmed.test.ts`.
  - **A pushed proposal's texts always fit the contract** (`proposals/push-texts.ts`,
    `pushedProposalTexts`): the title is one line (a run of CR and LF becomes a space: git ends a
    line only at LF, so a commit subject may hold a lone CR), without NUL (receive-pack's strict
    fsck refuses a commit with one, `nulInCommit`; not relied on), trimmed and cut to 120, else the slug, cut too; the description loses
    NUL and is cut to 4000. `pushedTitle` applies it in pre-receive, and `persistPush` again
    when it records the plan, so a push intent stored by an older version with such a title is
    recorded at the next startup (the stored plan stays as it is: `discardPush` removes the
    intent by it). The startup reconcile takes each push intent on its own: one that throws is
    logged (`reconcile: could not record a pushed proposal from its push intent; left as it
    is`) and kept, since its push landed, and the reconcile goes on.
    `test/git-push-proposals.test.ts`.
    Pinned in `test/git-push-unconfirmed.test.ts` (`fixtures/killed-post-receive-hook.mjs`).
  - **A push intent is kept until its push is settled** (`ProposalService.recoverPush`, called
    by the startup reconcile, by `lockPush` for the next push of the branch and by
    `requireWritesFinished` before an app write of the proposal): the branch at the plan's
    `head` → the push landed and is recorded (`persistPush`); at its `old` commit → git did not
    move it, and the next push or write removes the intent (the reconcile leaves it); at neither
    (or gone) → when the repository lacks the `head` commit (`GitWorkspace.resolve(<sha>)` is
    `null`), no push of it landed and none can be recorded, so the intent is removed
    (`discardPush`, by branch and exact plan) in every one of the three, logged at warn with
    the branch and both commits (`a push intent whose pushed commit the repository lacks was
    removed`; no audit event: no ref moved), and the push or write goes on. When the repository
    has the commit, on a branch or on none, the intent is kept and every push and write of the
    proposal is refused (`Unresolved proposal push`): only a person can tell what happened. A
    push in flight never meets the removal: its commit is in quarantine, which the server's own
    workspace does not see (pre-receive reads it through `GitWorkspace.quarantined`), but its
    branch is at `old` until git moves it, the objects are in the repository before the ref
    moves, and the branch's lock keeps other pushes and writes away meanwhile.
    `test/git-push-proposals.test.ts`, `test/git-push-unconfirmed.test.ts`.
