# ADR-0031: Push mirror to the company's git host, configured by the environment

- **Status:** Accepted
- **Date:** 2026-11-11
- **Updated:** 2026-11-14: an outbound HTTP proxy, `C4V_MIRROR_PROXY` as `http.proxy` in
  `GIT_CONFIG_*` ([Update 2026-11-14](#update-2026-11-14-outbound-http-proxy)).
- **Extends:** [ADR-0004](0004-app-managed-git-repository.md) (its optional push mirror). Builds
  on [ADR-0008](0008-roles-department-scope-oidc.md) (admins manage settings),
  [ADR-0021](0021-one-write-path.md) (every ref update, the audit),
  [ADR-0024](0024-api-tokens-and-git-access.md) (`post-receive` runs the mirror push; a failure
  there never undoes the push) and the secret model of
  [ADR-0017](0017-interview-assistant.md) (the AI key comes only from the environment or its
  `_FILE` variant).

## Context

ADR-0004 promises an optional push mirror to an external remote (GitHub, GitLab, Azure DevOps),
and ADR-0024 lists the mirror push among the `post-receive` steps. Companies want a copy of the architecture
repository on their own git host, next to their other repositories, without running a second sync
tool.

A mirror is outbound traffic with a credential, from a server that holds the whole architecture
map. Before it lands we need one answer to:

- which direction it syncs and which refs it carries; the repository also holds proposal branches
  (unreviewed content, interview drafts) and archive refs (closed proposals, archived scenarios);
- where the URL and the credential come from, and how the credential reaches git without landing
  in a process list, a config file, a log, an API response or an audit row;
- how an admin session is kept from turning the server into a tool that sends the map, or a
  request with the token, to another host (SSRF);
- when it pushes, what happens when the remote is down, and what an admin can see and do.

The maintainer decided: the mirror is configured by the environment only, and the UI
shows its status and "Jetzt spiegeln".

## Decision

### Direction and refs

- **Push only, never pull.** The app's bare repository stays the only source of truth
  (ADR-0004, invariant 1); ADR-0004 rejected an external git repository as the source. Nothing is
  ever fetched from the mirror, and nothing pushed to it comes back.
- **Mirrored refs:** `refs/heads/main`, `refs/heads/scenario/*` and `refs/tags/snapshot/*`. Never
  `refs/heads/proposal/*` (unreviewed, possibly an interview's draft) and never `refs/archive/*`.
- **Forced, pruned within those namespaces.** One `git push --force --prune` with exactly these
  refspecs:

  ```
  refs/heads/main:refs/heads/main
  refs/heads/scenario/*:refs/heads/scenario/*
  refs/tags/snapshot/*:refs/tags/snapshot/*
  ```

  `--prune` removes only remote refs that match a destination pattern and have no local
  counterpart, so an archived scenario disappears from the mirror, while the remote's other
  branches and tags are left alone. `--force` makes the mirror equal to the app's state after a
  commit someone pushed to the mirror directly; the mirror is a read-only copy. Never
  `git push --mirror` (it would carry every ref and prune everything else). No client hooks run
  (`--no-verify`).
- Each push sends the current state of all mirrored refs, not one changed ref, so pushes are
  idempotent and a skipped or coalesced trigger loses nothing.

### Configuration (environment only)

| Variable | Meaning |
|---|---|
| `C4V_MIRROR_URL` | The remote's `https://` URL. Empty: no mirror. |
| `C4V_MIRROR_TOKEN` / `C4V_MIRROR_TOKEN_FILE` | The access token, or the path of a file holding it (a Docker secret). Configure only one. |
| `C4V_MIRROR_USERNAME` | Optional user name for HTTP Basic; default `x-access-token`, which GitHub, GitLab and Azure DevOps accept with an access token. |
| `C4V_MIRROR_CA_FILE` | Optional PEM file of an additional CA, for a git host with a company certificate. |
| `C4V_MIRROR_PROXY` | Optional outbound HTTP proxy, `http://[user[:password]@]host[:port]` ([Update 2026-11-14](#update-2026-11-14-outbound-http-proxy)). |

- **https only, URL without userinfo.** A URL with another scheme, without a host, or with a user
  name or password in it is a configuration error at startup (`ConfigError`, as for
  `ANTHROPIC_API_KEY` and its `_FILE` both set). Both token variables set, or an unreadable token
  or CA file, are configuration errors too. A URL without a token, or a token without a URL, is no
  error: the mirror stays off and the status page names the missing variable.
- The token file is read at startup, as the AI key's; changing the token means a restart.
- **Nothing is stored.** URL, token and on/off live only in the environment: no PostgreSQL row,
  no repository config entry (no `git remote add`), no UI to change them. An admin session cannot
  point the mirror, the token or the map at another host. This is the AI key's model (ADR-0017).

### How git gets the credential

The push is one git child process started by `GitWorkspace.pushMirror` in `packages/workspace`
(argument arrays, no shell, as every git process there):

- The URL is a command-line argument; it holds no secret. The token is never an argument, never
  in the URL and never in a file git writes.
- The auth header reaches git only through the child's environment, with git's `GIT_CONFIG_COUNT`
  / `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_VALUE_<n>`: `http.extraHeader` =
  `Authorization: Basic <base64(username:token)>`. Unlike arguments, a process's environment is
  readable only by its own user, and the variables live only as long as the push.
- The rest of that environment is minimal, as for the smart-HTTP services: the platform variables
  `GitWorkspace` already passes, `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=/dev/null`,
  `GIT_TERMINAL_PROMPT=0`, no inherited `GIT_*` (so no `GIT_TRACE*` can print the header) and none
  of the server's secrets (`DATABASE_URL`, the AI key, the session secret).
- **Transports:** `protocol.allow=never` with `protocol.https.allow=always`, so neither the URL
  nor a server answer can make git use `file`, `ext`, `ssh`, `git` or plain `http`.
- **No redirects:** `http.followRedirects=false`, so the header is never replayed to another host.
- `credential.helper` is empty (no stored or prompted credentials); `http.sslVerify` stays on and
  is not configurable. With `C4V_MIRROR_CA_FILE`, `http.sslCAInfo` points at that file.
- A push that runs longer than 5 minutes is killed and counts as failed.
- The Dockerfile adds `ca-certificates` to the runtime image (the slim Node image has none), so
  https to public git hosts verifies.

### When it pushes

- **After each ref update** of `main`, `scenario/*` or `snapshot/*`, from every channel: commits
  on the write path, proposal merges, scenario and snapshot creation, the archive of a scenario
  (its branch is pruned on the mirror), and git pushes in `post-receive` (ADR-0024).
- **At startup** and in a **10-minute sweep**, which catches failed pushes and anything a trigger
  missed.
- **Single-flight:** at most one push runs. A trigger while one runs schedules exactly one
  follow-up push; further triggers coalesce into it.
- **Backoff:** after a failure the next push waits 30 seconds, doubling per failure up to the
  sweep interval; a success resets it. A ref update does not shorten the wait. "Jetzt spiegeln"
  does, but still waits for a running push.
- **A failure never undoes a write.** The push runs after the ref moved, outside the request that
  moved it, and the write's answer does not wait for it. A failed push is logged as a warning with
  a sanitised message: git's stderr, with URLs cut to their host and without the header, the token
  or a base64 form of it.

### Status and access

- **Status lives in memory** in the server's `MirrorService`: `off` / `ok` / `running` /
  `failing`, the last attempt, the last success, the last error (sanitised, and since when), and
  the mirrored refs with their commit ids from the last success. A restart forgets it; the startup
  push fills it again. No PostgreSQL table.
- **Admin only, session only:** `GET /api/v1/admin/mirror` (status; whether URL and token are
  configured, the URL, the variable names; never a token) and `POST /api/v1/admin/mirror/sync`
  ("Jetzt spiegeln") require the `admin` role and a browser session (`tokenScope: "none"`, so a
  token gets 403 `session_required`), as the AI settings (`/api/v1/admin/ai`, ADR-0024). MCP has
  no mirror tool.
- **"Jetzt spiegeln" is audited** as an admin action (actor and time) without values: no URL,
  token, header or error text in the audit row. Automatic pushes are not audited; the ref update
  that triggered them already is (ADR-0021).
- Administration → "Spiegelung" shows these states and "Jetzt spiegeln". Its wording rests on the
  maintainer's approval, and the [design README](../design/README.md#administration--spiegelung-adminmirror) spells it out.

### What the documentation says

`docs/operate/install.md` states both, next to the variables:

- **The mirror is not a PostgreSQL backup.** It holds the architecture files and the history of
  the mirrored refs only: no users, roles, sessions, tokens, comments, proposal metadata or
  proposal branches, no audit rows, no interview data. Backups stay `git bundle` + `pg_dump`.
- **The external repository exposes the map.** Anyone who can read it sees every system,
  interface and OT connection of the company (overview §10), without C4visual's login, roles or
  audit. Restrict it on the git host to people who may see the whole map, and give the token write
  access to that one repository only (force pushes allowed on the mirrored refs).

## Consequences

- A company gets its architecture next to its other repositories with four environment variables
  and one token; the mirror needs no table of its own and no new runtime dependency. (The audited "Jetzt spiegeln" adds the `mirror-sync` audit event type, which takes
  one migration of the audit table's type check, `0024_mirror_sync_audit`; the status itself
  stays in memory.)
- Exactly one outbound destination, fixed by whoever controls the server's environment; the admin
  UI can only read the status and trigger a push. The token never leaves the process environment
  of the server and the push.
- The mirror's state after a restart is unknown until the startup push ends; the page shows
  `running` meanwhile.
- Changing the URL or the token needs a restart (`docker compose up -d` after editing `.env` or
  the secret).
- An archived scenario is pruned from the mirror; its commits stay only in the app's repository.
  Snapshots are never moved or deleted (ADR-0004), so the mirror keeps them.
- Branch protection on the mirror must let the token force-push `main` and `scenario/*`;
  developers must not commit to the mirror (their commits are overwritten).
- Tests push to a local bare remote served over https by a test relay (as
  `test/git-http-relay.ts`) with a test certificate passed as the CA file, so the https-only
  policy, the header and the CA option are exercised; no test opens a `file`, `ssh` or plain
  `http` transport. Server tests check that the token appears in no response, log line or audit
  row, and that non-admins and tokens get 403 (a server test).
- Not covered: SSH, several remotes, pulling from the mirror. (An outbound HTTP proxy was not
  covered either until the [Update 2026-11-14](#update-2026-11-14-outbound-http-proxy).)

## Update 2026-11-14 (outbound HTTP proxy)

Update 2026-11-14 (following this ADR's minimal child environment,
settings from the environment only and git config through `GIT_CONFIG_*`, under the maintainer's standing
instruction of 2026-11-08). A company whose server reaches its git host only through an outbound
HTTP proxy can use the mirror. Every other rule above stays.

- **A dedicated variable, `C4V_MIRROR_PROXY`.** It reaches the push as `http.proxy`, one more
  `GIT_CONFIG_KEY_<n>` / `GIT_CONFIG_VALUE_<n>` pair: never an argument, never a file. Unset, the
  child environment is exactly the one listed above, with no proxy at all.
- **The inherited proxy variables are not passed through.** `HTTPS_PROXY`, `HTTP_PROXY`,
  `ALL_PROXY` and `NO_PROXY` (in any spelling) still never reach the push, also when the server
  has them, for example from Docker's client proxy settings. The mirror has exactly one
  destination, so a `NO_PROXY` list has nothing to choose, and passing the server's whole proxy
  configuration on would break the minimal environment for a setting the admin did not mean for
  the mirror.
- **`http://` only:** `http://[user[:password]@]host[:port]`, with a host, the user name and
  password percent-encoded, and no path, query, fragment, spaces or control characters
  (`checkMirrorProxy` in `packages/workspace`; a `ConfigError` at startup that names the variable,
  never the value). git reaches the proxy over http and tunnels the push with `CONNECT`, so TLS to
  the git host stays end to end: the proxy sees the host name, never the token header or the
  repository. Proxies spoken to over https, SOCKS and a proxy CA are not covered.
- **The proxy URL is a secret.** It may carry the proxy's password, so it appears in no API
  response (the status page does not show it, and `GET /api/v1/admin/mirror` has no field for it),
  no log line (the startup line `mirror on` says only `proxy: true`) and no audit row. A failed
  push's message is sanitised as before, now also without the proxy URL, its password,
  `user:password` or their base64 (the `Proxy-Authorization` form).
- **Changing the proxy needs a restart**, like the URL and the token.
- **Tests** (`packages/workspace/test/mirror.test.ts`) push to the local https relay through a
  local `CONNECT` proxy that requires Basic credentials: the push succeeds, every connection to the
  remote is a `CONNECT`, the proxy never sees the token header, wrong proxy credentials fail with a
  message without them, and an inherited `HTTPS_PROXY` pointing at the proxy is ignored. Server
  tests check that no answer, log line or audit row carries the proxy URL.

Alternative considered: **pass `HTTPS_PROXY` and `NO_PROXY` through**, which git reads natively.
It needs no new variable, but it widens the child's environment with whatever the server
inherited (Docker sets these from the client's proxy settings), so the mirror's route would no
longer be fixed by a setting meant for it, and git's other proxy variables (`ALL_PROXY`, the
lower-case spellings) would follow by the same reasoning.

## Alternatives considered

- **URL and on/off in the UI.** Convenient, but an admin session (or a stolen one) could
  point the token and the map at any host the server reaches: an SSRF and exfiltration path.
- **A credential in the database.** Rotatable without a restart, but a secret in
  PostgreSQL ends up in `pg_dump` backups and widens what a database leak exposes; the AI key
  already follows the environment-only model.
- **Pull or two-way sync.** ADR-0004 rejected an external repository as the source; a pull would
  bypass `authorizeChange`, the gate and the audit (ADR-0021). Experts who want to edit with git
  push to the app (ADR-0024).
- **`git push --mirror`.** One flag, but it pushes `proposal/*` and `refs/archive/*` and prunes
  every other ref on the remote.
- **Token in the URL's userinfo or a credential helper.** The URL lands in the argument list
  (process lists), git's error messages and, with `git remote add`, the repository config; a
  helper is a program or a credential file. The environment header has neither problem.
- **SSH.** Needs key management and `known_hosts`, and `core.sshCommand` runs a program; https
  with a token works with all three target hosts. Backlog if a company needs it.
- **Status in PostgreSQL.** Survives restarts, but nothing needs the history: the startup push
  renews the status, and the audit already holds the manual syncs.
