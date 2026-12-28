# ADR-0024: External access: API tokens with scopes and git over smart HTTP

- **Status:** Accepted
- **Date:** 2026-11-05
- **Extends:** [ADR-0004](0004-app-managed-git-repository.md) (Expert clone and push over smart
  HTTP), [ADR-0008](0008-roles-department-scope-oidc.md) (API tokens for CLI and MCP clients) and
  [ADR-0013](0013-mcp-server-and-ai-assistance.md) (authentication of the MCP endpoint). Builds on
  [ADR-0021](0021-one-write-path.md) (`authorizeChange`, transports, the gate, `recordAudit`) and
  [ADR-0023](0023-change-proposal-workflow.md) (`ProposalService`, git-pushed proposals).
  Qualifies ADR-0021's "each save is one commit on the edited ref, authored by the user" for git
  pushes: a push may carry many commits, keeps the author the client wrote and is gated at its
  tip only.
- **Extended by:** [ADR-0034](0034-mcp-oauth.md): MCP sign-in with the company
  login, OAuth 2.1 with C4visual as the authorization server; its connections are rows of
  `api_tokens`, listed and revoked like tokens.
- **Updated:** 2026-11-14, a link to the push mirror's ADR, and the edit of an open proposal's
  title and description in the `propose` scope (see
  [Update 2026-11-14](#update-2026-11-14)); 2026-12-28, texts a token reads only with a "yes" (see
  [Update 2026-12-28](#update-2026-12-28-texts-that-are-not-open-to-ai))

## Context

Without scopes, only Experts and admins would create API tokens, each acting with all of its
owner's rights. Three ways lead in from outside the browser: MCP clients for every role (the read tools need
only `viewer`), MCP `propose_change`, and git clone and push for Experts. Before they land
we need one answer to:

- who may create a token, and what a token may do compared with its owner's session;
- how an MCP client learns that it must authenticate;
- how long a token lives, and what happens when its owner leaves the company;
- how git reaches the bare repository through the customer's reverse proxy, and how a push, which
  bypasses the upload checks, still passes `authorizeChange`, the "no new errors" gate and the
  audit (ADR-0021).

A token that carries all of an Expert's rights turns every MCP configuration and every CI secret
into a key that can merge into `main`.

## Decision

### API tokens for every role

- **Any role creates its own tokens**, from a login session only. A token never creates, lists or
  revokes tokens.
- A token has **scopes**: a non-empty subset of `read`, `propose` and `commit`. The owner's role
  limits the choice: **viewer `read`; keyuser `read` and `propose`; expert and admin all three.**
  The default is **`[read]`**. A scope above the owner's role is refused at creation (400).
- Each action needs its own scope; scopes do not imply each other.
- **Effective rights = the owner's current grants ∩ the token's scopes ∩ the transport rules.**
  - *Current grants* are resolved per request, as for a session (role assignments plus the role
    mappings of the groups from the owner's last OIDC sign-in), with the same department scope.
    A role that drops takes effect on the next request; a role that rises gives a token no scope
    it was not created with.
  - *Transport rules* are ADR-0021's: `commit` only over `rest` and `git`; MCP always proposes
    (invariant 10), so a `commit` scope adds nothing on `/mcp`; tokens never act over the
    `interview` transport.
- **Session-only routes:** tokens never reach the token routes, the role mappings, the admin token
  overview, the audit log or the settings (AI enablement and other admin settings). Such a route
  answers a token with 403 `session_required`. A missing scope answers 403 `forbidden` with
  `details.scope`.

### The scope of each action

| Scope | Actions |
|---|---|
| `read` | Every read route (refs, model, diagnostics, elements, files, proposals, their reviews and comments), with the content of a knowledge source or data dictionary only where its answer on AI is "yes" ([update 2026-12-28](#update-2026-12-28-texts-that-are-not-open-to-ai)); previews that write nothing (upload staging, edit previews); the `/mcp` tools that read (`validate_dsl` included); git clone and fetch |
| `propose` | Proposal create from any channel (an upload or an "Als Vorschlag speichern" save, edit operations, MCP `propose_change`), append, withdraw, a refresh without conflicts, the edit of an open proposal's title and description (`editProposal`); comments (write, edit and delete, mark a Rückfrage); git push to `proposal/<slug>` or an open `proposal/<n>` |
| `commit` | `commitChanges`, `commitEdits`, uploads to `main` or a scenario, creating scenarios and snapshots, `mergeProposal`, `declineProposal`, a refresh with resolutions; git push to `main` or `scenario/*` |
| none (session only) | Token routes, role mappings, the admin token overview, the audit log, settings |

- **A `[read, propose]` token can never change `main` or a scenario**, also when its owner is an
  Expert: it cannot commit, merge, decline or resolve, and it cannot push to `main` or
  `scenario/*`. This matches ADR-0023's permission matrix.
- Every route descriptor declares its scope (`tokenScope: read | propose | commit | none`); the
  server refuses to start with a route that declares no `tokenScope` (`none` means session only).
  A session carries all three scopes.

### MCP authentication

- `/mcp` accepts `Authorization: Bearer <token>` or the session cookie (same origin, ADR-0013). A
  401 answer carries **`WWW-Authenticate: Bearer realm="C4visual"`**, so a client knows to send a
  bearer token.
- **Tokens now, OAuth 2.1 later.** Every role gets
  `read` tokens for MCP clients now. OAuth 2.1 with the company IdP (protected-resource metadata
  at `/.well-known/oauth-protected-resource`, the MCP authorization spec) is a separate, later
  issue; it will add `resource_metadata` to the 401 header and keep tokens for git, the CLI and
  clients without OAuth. The `propose` and `commit` scopes come from the same day's
  decision. *Done by [ADR-0034](0034-mcp-oauth.md).*

### Token lifecycle

- A token is `c4v_` plus 256 random bits, shown once at creation; the database keeps only its
  SHA-256, its name, scopes, owner, creation and expiry time and a coarse `last_used_at`.
- **A token keeps the expiry its owner chose, at most 365 days** (default 90). There is no token
  without an expiry. Scopes and expiry are fixed at creation; to change them, the owner creates a
  new token and revokes the old one.
- **There is no inactivity pause** and no `C4V_TOKEN_OWNER_LOGIN_MAX_DAYS` setting: a token does
  not stop working because its owner has not signed in for a while.
- Owners list and revoke their own tokens. **Admins list every token** (owner, name, scopes,
  created, last used, expiry) **and revoke any of them**, from a session. A revoked or expired
  token answers 401 on its next request.
- Creating and revoking a token, also by an admin, calls the `recordAudit` port (ADR-0021).

### Offboarding

- Offboarding relies on **the company's own leaver process plus admin revoke**: the leaver
  checklist says to revoke the person's C4visual tokens in the admins' token overview, and to
  remove direct role assignments. `deployment.md` will carry this leaver note (story
  server-admin-token-overview).
- **The risk, stated plainly:** OIDC groups are refreshed only at sign-in. A person removed from
  the IdP can no longer sign in, but the groups of their last sign-in stay stored, so **their
  tokens keep the grants of that last sign-in until each token expires (at most 365 days) or an
  admin revokes it.** Removing a role mapping or a direct role assignment in C4visual takes effect
  at once; removing the person only in the IdP does not.
- **A removed sign-in provider takes its users' tokens with it**. Each start revokes the sessions and the API tokens of the users who can no
  longer sign in with the configuration: local users other than the configured local admin, and
  OIDC users of an issuer that is no longer configured (all of them when OIDC is disabled). It
  logs one line per revoked token (owner's user id, token name, provider). Revoked tokens are not
  restored when the provider comes back; their owners create new ones. Kept, they would act for
  owners who can no longer sign in to revoke them. Each startup revocation also reaches
  `recordAudit` as one `token-revoke` event (token id and name, owner) whose actor is `null`: the
  server itself.

### Git over smart HTTP

**Endpoint and authentication**

- The repository is served at **`<C4V_PUBLIC_URL>/git/c4visual.git`** over git's **smart HTTP**
  protocol: `GET info/refs?service=…`, `POST git-upload-pack` and `POST git-receive-pack`, with
  git's media types. Fetches speak **protocol v0 and v2** (the `Git-Protocol` header); pushes use
  v0, which is all git offers for push. The dumb HTTP protocol is not served.
- The server spawns **`git upload-pack` and `git receive-pack` with `--stateless-rpc`** itself,
  with config keys from an allow-list and a minimal environment (no `DATABASE_URL`, no secrets).
  Request bodies are streamed and gzip bodies inflated; nothing is buffered whole, and response
  compression skips `/git`.
- **Authentication is HTTP Basic with a token as the password**; the user name is ignored. A
  missing or invalid token answers 401 with `WWW-Authenticate: Basic realm="C4visual"`. **Cookies
  are ignored** on `/git`, so a browser session can never push. Bearer headers are not accepted
  there.
- A deployment variable (`C4V_GIT_HTTP`) turns the git endpoint off.

**Clone and fetch**

- **Experts and admins** clone and fetch with the `read` scope (the roadmap's "for Experts").
  Viewers and keyusers get 403; they read through the app and MCP.
- Only managed refs are advertised: `main`, `scenario/*`, `proposal/*` and the `snapshot/*` tags.
  `refs/archive/*` and unmanaged refs are hidden (`transfer.hideRefs`). Hiding keeps clones tidy;
  it is not secrecy, because every reader may read every ref (ADR-0008).

**Push rules** (`receive-pack`, experts and admins)

- **`main` and `scenario/*`:** the token needs `commit`, and `authorizeChange(principal,
  { action: commit, target, paths, transport: git })` runs on the changed paths.
  - **Fast-forward only, no deletes.** A new `scenario/<slug>` must descend from `main`.
  - The change must be one a `FileChanges` could express (ADR-0021): workspace files only, safe
    paths, regular files (no symlinks or submodules), the upload size limits.
  - **The ADR-0021 gate** compiles the pushed tip against the old tip (a new scenario: against the
    `main` commit it branches from) and refuses an introduced error. Only the tip is gated;
    commits in between may carry errors. A push carries no `renamedKeys` (ADR-0021).
- **`proposal/<slug>`** (a slug with a letter) goes **through `ProposalService`** (ADR-0023): the
  token needs `propose`; `authorizeChange` (`propose`, transport `git`) runs on
  `changedPaths(mergeBase(target, head), head)`; the first push registers a proposal with a number
  and prints its link; a force push restarts the review; a push to a closed proposal, a delete and
  a push that creates `proposal/<n>` are refused. No gate; the merge refuses errors.
  - **The target** of a git-pushed proposal is fixed at its first push (ADR-0023) and is `main`
    by default. The push option `target=scenario/<slug>` on the first push (receive-pack runs
    with `receive.advertisePushOptions`) names an existing scenario instead; an unknown scenario,
    another ref or a later push naming another target is refused with a clear message (matches proposals targeting `main` or a scenario elsewhere).
  - A force push needs git to allow non-fast-forwards, so receive-pack runs without
    `receive.denyNonFastForwards` (git has no per-ref setting for it): the hook alone refuses
    non-fast-forwards of `main` and `scenario/*`.
- **An existing open `proposal/<n>`** (an app proposal, for example a KeyUser's that an Expert
  fetched and fixed) takes pushes under the same rules as `proposal/<slug>`, through
  `ProposalService`: the token needs `propose`, `authorizeChange` runs on
  `changedPaths(mergeBase(target, head), head)` against the proposal's stored target, a force
  push restarts the review, and a push to a closed proposal or a delete is refused. This is
  ADR-0023's "Add commits (push)".
- **Tags** (`snapshot/*` included; snapshots are made in the app) and **unmanaged refs**
  (`refs/archive/*`, any other branch or namespace) are refused.
- A push is judged as a whole: one refused ref refuses the push, and the refusal names the rule.
  git updates each ref with compare-and-swap against the old value, so a push and a concurrent
  app write to the same ref never both win.
- Pushed commits keep the author and committer the client wrote; the server cannot add trailers
  without changing their ids. The audit event names the token owner who pushed, origin `git`.

**Push mechanism**

- The server runs `git -c core.hooksPath=<hooks dir> -c receive.fsckObjects=true
  -c receive.maxInputSize=<limit> receive-pack --stateless-rpc <repo>`. **`core.hooksPath` is set
  on the command line** and points into the read-only image; the repository holds no hooks and its
  config sets no hook path. The size limit is configurable (`C4V_GIT_MAX_PUSH_MB`).
- For each push the server opens a **per-push local socket** (a Unix socket, or a named pipe on
  Windows) with a one-time secret, bound to that push's principal, token and transport. The hooks
  are thin wrappers around a script that uses Node built-ins only.
- **`pre-receive`** sends the ref updates and git's quarantine location over the socket. The
  server reads the pushed objects from the quarantine, applies the push rules and answers accept
  or refuse with its messages (git prints them as `remote:` lines). No socket, a wrong secret or no
  answer means refused (fail closed).
- **Refused objects are dropped:** git deletes the quarantine when `pre-receive` refuses, so
  refused objects never land in the repository, the clones or the mirror.
- **`post-receive`** calls back once the refs moved: `recordAudit` per ref (origin `git`, transport
  `git`, token id), proposal registration and events through `ProposalService`, the compile
  cache and the mirror push. A failure there is logged and does not undo the push.

## Consequences

- Every role can connect an MCP client with a `read` token; least privilege is the default, and
  only a deliberately created `commit` token can change `main`.
- `api_tokens` gains `scopes` (existing tokens, all created by Experts and admins, get all three);
  `RouteDescriptor` gains `tokenScope`; `session_required` joins the API error codes. Routes added
  later declare their scope in their own story.
- A token outlives its owner's employment unless someone revokes it. The admins' all-tokens list
  and the company's leaver process are the only cut-off besides expiry and the removal of the
  owner's sign-in provider from the configuration, and `deployment.md` must say so (story
  server-admin-token-overview).
- An Expert's clone puts the whole architecture map on their machine. Clone is limited to Experts
  and admins, and a token for it is visible and revocable in the admin overview.
- Pushed commits are authored as the client says, so ADR-0004's "authored by the authenticated
  user" and ADR-0021's "each save is one commit on the edited ref, authored by the user" hold for
  app-written commits only. A push may carry many commits and is gated at its tip; the audit is
  the record of who pushed. Pushed commits carry no `C4visual-Origin` trailer.
- A push that renames an element by hand counts its findings as introduced (ADR-0021); the push
  report explains it.
- The Docker image ships the hook wrappers and the hook script; the server needs a writable place
  for the per-push sockets. Reverse proxies must pass `/git` unbuffered and allow large request
  bodies up to the push limit.

## Alternatives considered

- **OAuth 2.1 now** (MCP authorization with the company IdP): the standard for MCP clients, but
  every IdP (Entra ID, Keycloak, ADFS) needs its own registration and support for dynamic client
  registration varies, and git clients cannot use it. Later, as a separate issue.
- **Tokens without scopes** (the behaviour): every MCP configuration or CI secret of an Expert
  could merge into `main`; a read-only client would carry write rights it never needs.
- **Pausing tokens whose owner has not signed in for 30 days** (`C4V_TOKEN_OWNER_LOGIN_MAX_DAYS`):
  rejected by the maintainer. It breaks CI and MCP tokens of people who rarely open the UI,
  and offboarding belongs to the company's process.
- **Capping tokens at 90 days:** rejected by the maintainer; renewing every quarter churns
  CI and MCP configurations for little gain over admin revoke.
- **`git http-backend` as CGI:** it does the same `--stateless-rpc` calls behind a CGI layer, with
  configuration through environment variables and no clean place for our authentication and the
  per-push socket. Spawning `upload-pack` and `receive-pack` directly is simpler and portable.
- **AGit flow (`refs/for/<target>`):** "push to create a review" without a branch, but it needs
  the `proc-receive` hook and a convention few Experts know; `proposal/<slug>` branches
  (ADR-0023) can be cloned and updated like any branch.
- **SSH:** a second port, key management and host keys, and the customer's reverse proxy cannot
  terminate it. HTTPS reuses the existing proxy, TLS and tokens.
- **Session cookies for git:** git clients do not hold them, and a browser could be driven to push
  (CSRF).
- **Hooks that read the database:** the hook would need `DATABASE_URL` and secrets, and
  authorization would live in two places. **Hooks inside the repository:** a restored bundle or
  anyone with volume access could change them.
- **Accept the push, then revert:** the refused content would be visible in the history, in
  clones and in the mirror.

## Update 2026-11-14

Update 2026-11-14 (a clarification that changes no decision): the mirror that
`post-receive` pushes to, and that refused objects never reach, is decided in
[ADR-0031](0031-push-mirror.md): which refs it carries, how the credential reaches git, and that a
failed mirror push never undoes the push to the app.

Update 2026-11-14 (a note, no new decision; following
[ADR-0023](0023-change-proposal-workflow.md)): the `propose` scope also covers the edit of an open
proposal's title and description (`editProposal`, over `rest`), as ADR-0023 "Permissions" records
it (a row and a note). It changes no file and no ref, so a `[read, propose]` token still can never
change `main` or a scenario.

## Update 2026-12-28 (texts that are not open to AI)

[ADR-0053](0053-knowledge-base-about-the-systems.md) §6, #657. The scope `read` opened every read route. Documentation from
outside and data dictionaries carry an answer to the question whether excerpts may go to an AI, by default "no".

- **With "no" no API token reads the content,** whatever its scopes and its owner's role, and `/mcp` gives it to nobody, also
  not to a request with a session cookie. Behind a token stands an AI client as often as a script, and the server cannot tell them
  apart.
- **With "yes"** the scope `read` is enough. There is no new scope.
- **Bringing in and maintaining** them is session only.
