# Routes, access and authorization

How a route is declared, who may call it, and the one authorization function every channel uses. Tokens and sign-in: [sign-in-and-tokens.md](sign-in-and-tokens.md).

## Git is the source of truth

**Git is the source of truth** (root invariant 1). Tables hold app data and caches only;
`compiled_models` must be rebuildable from git.

## Every route declares role and scope

Every route declares its required role and its token scope (`tokenScope`: `read`, `propose`,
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

## Contract routes

**Contract routes** (`ROUTES` of `@c4visual/api-contract`, imported as `API`) are registered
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

## No view route

**No view route** (the cheap, reversible default):
the server serves no derived views. The web app derives and lays them out in its view worker
and the VS Code extension in its language server, both from the compiled model of
`GET …/model`. No client asked the server for a view, and serving one would put view derivation
and ELK layout per request on the server (and a direct `@c4visual/views` dependency; today it
reaches the views only through `@c4visual/mcp`). So `GET /api/v1/refs/:ref/views/:type` and its
`ViewParams` / `ViewQuery` / `ViewResponse` left the contract. A later
server-side view (an export, a picture for MCP) maps its query onto the views' `ViewRequest` in
a story of its own.

## Effective grants

**Effective grants** (`auth/grants.ts`) = direct `role_assignments` ∪ `role_mappings` whose
IdP group is in `users.groups` (groups of the last OIDC login). Resolved per request, so
mapping changes apply at once; `role` = highest, `departments` = all keyuser scopes.

## Live login revalidation

**Live login revalidation**: `resolveSession` carries an optional internal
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

## One authorization function

**One authorization function** ([ADR-0021](../../../docs/adr/0021-one-write-path.md)):
every write route, MCP tool, git hook and the interview calls
`authorizeChange(principal, { action, target?, paths, transport, maintainedBy? })` (`auth/permissions.ts`)
→ `{ allowed: true }` or `{ allowed: false, reason }` (`role`, `department`, `token-scope`,
`ref`, `path`, `transport`); no channel allows what it refuses. A workflow step may have a floor
beside it, which only narrows. "Experts and admins only" goes through `requireReviewer` (a scenario's
proposal, a counter-change, a Rückfrage, the import, the interview roster), "REST only" through
`requireRest`. The other floors stay with their step: `requireLocalImporter` and the template's reading
role (`write/imports.ts`), the proposal service's author, reviewer and admin checks
(`isAuthorOrReviewer`, the admin-only redaction), the role `admin` of `setInstructionWarnings`
(ADR-0050), and the process comments' `mayResolve` and
author-or-admin deletes (`comments/service.ts`: app data, so no `authorizeChange`). A handler gets the principal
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
- `merge` with `documentsOf` (ADR-0051): a KeyUser's session (never a token) into `main` or a scenario over `rest`, when the department is
  theirs and holds every path. Only `ProposalService` sets it, from `proposals/document-approval.ts`
  ([proposals.md](proposals.md#a-department-approves-its-own-documents)).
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

## `grantAware` routes

**`grantAware` routes** (`grantAware` in the route's descriptor, contract or server): the
access hook loads the caller's grants (`AppDependencies.grants`, a `GrantSource`; default none)
and also admits a principal holding a grant bound to the route's transport, with or without a
role (grants add to the role: a viewer with the grant passes a keyuser-level route); the
handler then must call `authorizeChange` for the concrete action and target. Without a
matching grant the route's role decides as before; every other route checks the role alone
and answers 403 to a caller without a role. Startup refuses a route with an unknown transport.
