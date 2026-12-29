# MCP endpoint and git over HTTP

The two endpoints beside the REST API.

## MCP endpoint

**MCP endpoint** (`routes/mcp.ts`, `mcp/context.ts`, ADR-0013): `POST /mcp`
(`<C4V_PUBLIC_URL>/mcp`) serves the read tools of `@c4visual/mcp` and `propose_change` over
**Streamable HTTP, stateless**: every request gets a new `createMcpServer(ctx)` and `WebStandardStreamableHTTPServerTransport` (no session id,
`enableJsonResponse`: JSON answers, no SSE), closed after the answer. `GET` and `DELETE /mcp`
answer 405 (`Allow: POST`). Body limit `MCP_BODY_LIMIT` (8 MiB; `validate_dsl` takes up to 5 MB).
- **Auth:** the same access control as REST (route role `viewer`, token scope `read`):
  `Authorization: Bearer <API token>` or the session cookie; 401 without either (or with an
  invalid token, never retried with the cookie), every 401 with `WWW-Authenticate: Bearer
  realm="C4visual"` (ADR-0024) and, with MCP sign-in on, `resource_metadata` (ADR-0034, see
  [mcp-sign-in.md](mcp-sign-in.md)), 403 without a role. `/mcp` also takes an OAuth access token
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
  lists the commit's workspace files (the files the model is compiled from) and the texts of documents with
  `ModelService.listFiles` (`ls-tree -l`, no blob read), `size` = the blob's bytes (the
  UTF-8 bytes of the LF text for the LF blobs the app writes); `readFile` reads that one blob
  (`ModelService.readFile`), and says `unreadable` for a document's text that is not UTF-8 or too large, so
  a tool never takes it for a missing file. They ask for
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
  and a keyuser outside their departments get `forbidden` and nothing is created. `authorizeMcp` alone decides; after its no,
  `whyDeniedMcp` says which it is (#760): the token first, then what is left with every scope, since a viewer's token never has
  `propose`; of the paths only those the caller sent. A refusal of the service (`outsideScopeDepartment`,
  `outsideScopeProposal`) names no path, as a proposal may hold other people's. An Expert's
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
- **Documents** (`mcp/documents.ts`, `test/mcp-documents.test.ts`, #580): `documentStates` is `DocumentApprovals.statesAt`, `documentRecord`
  `approvalAt`, `versionsAt` (the newest version) and, for a version that takes reports, `ReaderReportService.open`, whose entry of the document
  itself is what its page shows. All three also answer with names, so each field is picked by hand; the test looks for names, report texts and pictures in the
  answers of every read tool. `appPage` writes the addresses `/r/<ref>/e/documents/<key>` and `/r/<ref>/process/<id>?step=<step>`.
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

## Git over smart HTTP

**Git over smart HTTP** (`routes/git.ts`, ADR-0024): `<C4V_PUBLIC_URL>/git/c4visual.git`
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

## Git pushes

**Git pushes** (`git/`, ADR-0024 "Push rules" and "Push mechanism"):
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
  on `main` and scenarios, `propose` here), which `ui:gitPush.rule.tokenScope` names by its label
  (`ui:scope.*`, "Propose" / „Vorschlagen“; pinned in `test/git-push-authorization.test.ts`). **No ADR-0026 replay**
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
 the pushed head, not gated, is compiled here once, under the push's lock (see "Change summary of files" in [proposals.md](proposals.md); a failure is logged and the push stands). Then the audit port records a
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
- **A push intent is kept until its push is settled** (`ProposalRecovery.recoverPush`, called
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
