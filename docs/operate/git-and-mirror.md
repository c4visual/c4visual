# Git access, VS Code and the push mirror

<p class="lead">The two ways the company repository leaves the app: Experts clone and push it with git, and the push mirror keeps a copy in your own git host.</p>

The company repository lives inside C4visual
([ADR-0004](../adr/0004-app-managed-git-repository.md)). The install and upgrades are in [Install
and upgrade](install.md), backups in [Backup and restore](backup.md); API tokens, logs and the
audit log in [Running C4visual](running.md).
How Experts work with git, VS Code, the command line and MCP clients is in the
[Expert tools guide](../model/expert-tools.md).

Labels in `„…“` are quoted as the English interface shows them, with the German one beside it.

## Git access

Experts and admins clone, fetch and push the company repository with standard git over HTTPS
([ADR-0024](../adr/0024-api-tokens-and-git-access.md)). Viewers and KeyUsers read in the app and
through MCP instead.

### Give an Expert git access

1. The Expert signs in to the app and opens the account menu (their initials, top right) →
   „API tokens“ („API-Tokens“) → „Create token“ („Token anlegen“).
2. A name that says what the token is for (`Laptop git`), a validity („Valid for“: 30, 90 or 365
   days, or „Other“ for 1 to 365) and the scopes: „Read“ („Lesen“) is enough to clone and fetch;
   „Propose“ („Vorschlagen“) adds pushes of proposals; „Commit“ („Ändern“) adds pushes to `main`
   and to scenarios. A token never does more than its owner's role allows.
3. „Token created“ („Token angelegt“) shows the token once, with the clone command and, for the
   scopes chosen, the push lines. C4visual keeps only a hash: a lost token is revoked and replaced.
4. Clone without the token in the URL:

   ```sh
   git clone https://c4visual.example.com/git/c4visual.git
   ```

   git asks for a user name (any) and a password (the token). Let git's credential helper keep it:
   Git Credential Manager on Windows, `osxkeychain` on macOS, `libsecret` or `store` on Linux. A
   token in the URL would end up in the clone's `.git/config`.

When the token expires, the Expert creates a new one and git asks again. Tokens, their lifetime
and how admins revoke them: [API tokens](running.md#api-tokens).

### What git sees and refuses

- **Who:** experts and admins with a token that has „Read“. Viewers and KeyUsers get 403, and so
  does a token without „Read“. A missing, expired or revoked token gets 401 with
  `WWW-Authenticate: Basic realm="C4visual"`, so git asks its credential helper. Session cookies
  and bearer tokens are ignored on `/git`: a browser session can never fetch or push.
- **What a clone sees:** the branches `main`, `scenario/*` and `proposal/*` and the `snapshot/*`
  tags. Archived proposals (`refs/archive/*`), the read-only demo (`refs/demo/*`) and any other
  ref are not advertised. That keeps
  clones tidy; it is no secrecy, since every reader may read every ref. The texts of documents are files
  (`.md`) in the clone; their pictures and approvals lie in the database and are not, nor are the knowledge sources.
- **Protocols:** git's smart HTTP with protocol v0 and v2 (`Git-Protocol` header; v2 is git's
  default since 2.26), so any current git client works. The dumb HTTP protocol is not served.
- **Pushes** (experts and admins): to `main` and scenarios with a token that has „Commit“, as
  proposals (`proposal/*`) with „Propose“. C4visual checks every push before git moves a ref and
  refuses it as a whole if any ref breaks a rule: only `main`, `scenario/*` and `proposal/*` take
  pushes (no tags, no other branches), `main` and scenarios only fast-forward, workspace files only
  within the upload limits (`C4V_UPLOAD_MAX_*`), and no new errors on `main` and scenarios. A
  refused push writes nothing, and a push and an app write to the same ref never both win
  (compare-and-swap). Pushed commits keep the author the client wrote; the audit log records the
  token's owner. The push that creates a proposal takes the push options
  `-o target=scenario/<name>`, `-o title=<text>` and `-o description=<text>`; later pushes to it
  ignore `title=` and `description=` (the author or an Expert changes the texts in the app, with
  „Edit title“ on the proposal's page) and refuse another target. The rules in full, the messages and proposals by push are in the Expert tools
  guide, [Git: clone and push](../model/expert-tools.md#2-git-clone-and-push).

### Limits, the off switch and the reverse proxy

- **Sizes:** `C4V_GIT_MAX_PUSH_MB` (default 100) caps the size of one push as sent, which git
  compresses. The files a push changes are checked against the upload limits
  (`C4V_UPLOAD_MAX_MB`, `C4V_UPLOAD_MAX_FILES`) by their sizes before any of them is read, so a
  file that compresses well but is far too large is refused without being read. A clone or fetch
  request (the client's wants and haves) may be up to 64 MiB; a larger one answers 413.
- **The hooks:** the image ships the git hooks that run the push checks (`/app/git-hooks`,
  `/app/git-hook.mjs`); they need nothing writable but the repository volume and `/tmp`, so the
  read-only container takes pushes.
- **The repository volume:** its root directory may belong to another user than the server's
  (uid 1000), as the root of an NFS volume often does, as long as the server can read and write
  it. Clone and push work there like the app's own reads and writes.
- **Off switch:** `C4V_GIT_HTTP=false` in `.env`, then `docker compose up -d`. Every `/git` path
  then answers 404, and „Token created“ shows no git lines.
- **Reverse proxy:** pass `/git` through unbuffered and uncompressed, with the `Authorization`
  header untouched: the server streams git's output and reads the request body as it arrives.
  Allow at least `C4V_GIT_MAX_PUSH_MB` as the request body and 300 seconds between two reads (a
  large first clone or push takes minutes). A proxy that runs its own Basic authentication must
  leave `/git` to C4visual. The install guide has a complete configuration for each proxy,
  `/git` included: [Caddy](reverse-proxy.md#caddy) (streams by default; do not add an `encode`
  directive), [Traefik](reverse-proxy.md#traefik) (its entry point's `readTimeout` raised for a
  large push, no `buffering` or `compress` middleware), [nginx](reverse-proxy.md#nginx) (its own
  `location /git/` with `proxy_http_version 1.1`, without which nginx does not stream a push) and
  [IIS](reverse-proxy.md#iis) (ARR's response buffer limit 0).
- **Logs** carry the path and the user id of each git request, never the `Authorization` header or
  the token. Revoking a token stops its fetches and pushes from the next request.

## VS Code extension

Experts can edit a clone of the company repository in VS Code with the same findings as the
server. The extension works on the files on disk only: it never connects to the C4visual server,
needs no setting on the server and no token of its own (the clone does), and nothing reaches the
company repository until the Expert pushes with git. Getting, installing and using it is in the
Expert tools guide, [VS Code](../model/expert-tools.md#3-vs-code).

Each stable release publishes it on the Visual Studio Marketplace (id
`c4visual.c4visual-vscode`, [ADR-0047](../adr/0047-vscode-extension-on-the-marketplace.md)),
so Experts install it from VS Code's Extensions view and VS Code keeps it current. The extension
itself still opens no connection; VS Code asks the Marketplace for updates, as for every extension
installed from there.

The same extension is also one file, `c4visual-vscode-<version>.vsix`: an asset of each
[release](https://github.com/c4visual/c4visual/releases), covered by its signed `SHA256SUMS`
([Verify the image](install.md#verify-the-image)), the CI artifact of a run on `main`, or built
from source. VS Code never updates an extension installed from a file. To roll it out to machines
without Marketplace access (or to VSCodium and other editors built on VS Code), distribute the file the way your company distributes other VS Code
extensions: your software distribution running
`code --install-extension c4visual-vscode-<version>.vsix` (add `--force` to replace a build of
the same version), or a private extension gallery if you run one.

**Versions.** The extension's version is the release's. Within a major version the `.c4v`
language only adds, so an extension newer than your server reads every file the server accepts
and reports the same findings for them; a construct of a newer language version that the server
does not know yet is refused by the server's checks at the push. To keep every machine at your
server's version, hand out that version's `.vsix` and turn off automatic updates for it, or
manage extensions centrally with VS Code's policies (for example `extensions.autoUpdate` and
`extensions.allowed`, which can also pin a version).

## Push mirror

C4visual can keep a copy of the company repository in your GitHub, GitLab or Azure DevOps, next
to your other repositories ([ADR-0031](../adr/0031-push-mirror.md)). It is off until you set
both a URL and a token.

### What it pushes, and when

- **What:** `main`, the scenarios (`scenario/*`) and the snapshots (`snapshot/*` tags). Never the
  proposals (`proposal/*`: unreviewed content, interview drafts), never the archive
  (`refs/archive/*`) and never the read-only demo (`refs/demo/*`). Each push is forced and pruned within those namespaces only: the mirror's
  `main` and scenarios become exactly the app's, an archived scenario disappears from the mirror,
  and every other branch and tag on the mirror stays as it is. A new install whose repository has
  no `main` yet pushes nothing, so it never prunes an existing mirror.
- **Push only:** nothing is ever fetched from the mirror. A commit pushed to the mirror directly is
  overwritten by the next push; experts who want to edit with git push to C4visual
  ([Git access](#git-access)).
- **When:** after each change to `main`, a scenario or a snapshot, whatever made it (the editor,
  forms, merged proposals, uploads, git pushes, creating a scenario or a snapshot, archiving a
  scenario), when the server starts, and every 10 minutes. One push runs at a time; changes during
  a push are sent by one push right after it. Each push sends the current state of all three
  namespaces, so a missed or merged push loses nothing.
- **When it fails:** the change in C4visual stands; a failed push never undoes it. The server logs
  a warning `mirror push failed` with git's message (URLs cut to their host, never the token) and
  tries again after 30 seconds, then after 1, 2, 4 and 8 minutes, and then every 10 minutes until
  a push succeeds. A push that takes longer than 5 minutes is stopped and counts as failed.

### Before you turn it on

- **The mirror is not a PostgreSQL backup.** It holds the architecture files and the history of
  the mirrored refs only: no users, roles, sessions, API tokens, comments, proposal metadata or
  proposal branches, no audit log, no interview data and no knowledge about your systems (knowledge sources, data dictionary). Of the work instructions it holds the texts, not their pictures or who approved them. Back up with `git bundle` and `pg_dump`
  as described in [Backup and restore](backup.md); the mirror does not
  replace that.
- **The external repository exposes the map.** Anyone who can read it sees every system,
  interface and shop-floor connection of the company, without C4visual's login, roles or audit
  log. Restrict it on the git host to people who may see the whole map, and give the token write
  access to that one repository only (force pushes allowed on the mirrored refs).
- **Nobody else pushes to the mirror.** Their commits are overwritten. Branch protection on the
  mirror must let the token force-push `main` and `scenario/*`, and must not refuse tag pushes for
  `snapshot/*`.
- **The demo company needs an install without a mirror.** Loading it is refused once a mirror is
  configured, so a demo never reaches your git host.

### Turn it on

1. Create the mirror repository on your git host (an existing one works too: only the mirrored
   refs are overwritten) and a token for it (below).
2. Set the variables in `.env`; the environment is the only place, there is no setting in the app:

   | Variable | Meaning |
   |---|---|
   | `C4V_MIRROR_URL` | The mirror repository's `https://` URL, e.g. `https://github.com/acme/architektur.git`, `https://gitlab.example.com/it/architektur.git`, `https://dev.azure.com/acme/Architektur/_git/architektur`. No user name or password in it (a configuration error). Only `https` |
   | `C4V_MIRROR_TOKEN` | The access token |
   | `C4V_MIRROR_TOKEN_FILE` | Instead of `C4V_MIRROR_TOKEN`: the path inside the container of a file that holds the token (a Docker secret). Set only one of the two |
   | `C4V_MIRROR_USERNAME` | Optional HTTP Basic user name. Default `x-access-token`, which GitHub, GitLab and Azure DevOps accept with an access token |
   | `C4V_MIRROR_CA_FILE` | Optional: the path inside the container of a PEM file with the CA that signed the git host's certificate (a company CA; include its intermediate CAs). Without it, the image's public CAs (`ca-certificates`) verify the host |
   | `C4V_MIRROR_PROXY` | Optional: the outbound HTTP proxy through which the server reaches the git host, `http://[user[:password]@]host[:port]`, e.g. `http://proxy.example.com:3128` ([below](#through-an-outbound-proxy)) |

3. Restart with `docker compose up -d`. The server pushes at startup; check the result on
   Administration → „Mirror“ ([below](#check-it-administration--mirror)).

A URL without a token, or a token without a URL, is no error: the mirror stays off and the server
logs the missing variable at startup. A URL with another scheme or with user info, both token
variables set, an unreadable token or CA file, a CA file without a PEM certificate, or a proxy that
is no `http://` URL stop the server with a configuration error that names the variable, never its
value. The token file is read at startup: after changing the URL, the token, its file or the proxy,
restart with `docker compose up -d`. TLS is always verified; there is no setting to turn that off.
Redirects are not followed. To turn the mirror off, remove the URL and restart; the mirror
repository keeps what it has.

#### Through an outbound proxy

If the server reaches the git host only through your company's HTTP proxy, set
`C4V_MIRROR_PROXY` ([ADR-0031](../adr/0031-push-mirror.md#update-2026-11-14-outbound-http-proxy)):

- **The format** is `http://host:port`, or `http://user:password@host:port` for a proxy that asks
  for a login. Percent-encode special characters in the user name and password (`@` as `%40`, `:`
  as `%3A`, `/` as `%2F`). No path, query or fragment; only `http://`, not a proxy spoken to over
  https or SOCKS.
- **Only this variable counts.** `HTTPS_PROXY`, `HTTP_PROXY`, `ALL_PROXY` and `NO_PROXY` are
  never used for the mirror, also when the container has them (Docker sets them from the proxy
  settings of its client, `~/.docker/config.json`). Without `C4V_MIRROR_PROXY` the push goes
  direct.
- **TLS stays end to end.** git asks the proxy for a tunnel to the git host (`CONNECT`) and speaks
  https through it: the proxy sees the host name, not the token or the repository. A proxy that
  breaks TLS open (TLS inspection) presents its own certificate and sees the token and the map:
  exempt the git host from the inspection, or, if your policy requires it, put the CA of that
  certificate into `C4V_MIRROR_CA_FILE`.
- **The proxy URL is a secret** when it carries a password: it is shown nowhere in the app (the
  status page names neither the proxy nor its login), logged nowhere (the startup line
  `mirror on` says only whether a proxy is set) and audited nowhere, and git's error messages lose
  it before they reach the log or the status page. Keep it in `.env`, readable only by whoever
  runs the install.
- **When it fails:** a proxy that refuses the login answers 407, and the status page shows git's
  message, e.g. `CONNECT tunnel failed, response 407`. Check the user name, the password and its
  percent-encoding.

**The token, per host.** Give it write access to the mirror repository only:

- **GitHub:** a fine-grained personal access token for that one repository, with *Contents: Read
  and write*. (A GitHub App installation token expires after an hour, and the token is read only
  at startup, so it does not work here.)
- **GitLab:** a project access token of the mirror project with the scope `write_repository` and
  at least the Developer role (Maintainer if `main` is protected).
- **Azure DevOps:** a personal access token with *Code (Read & write)* for the organization; give
  its user Contribute and Force push on the mirror repository only.

A token with an expiry date needs a new token and a restart before it expires; otherwise the
mirror turns to failing on that day.

**Token as a Docker secret.** Keep the token out of `.env` with `compose.override.yaml` next to
`compose.yaml`, the one override file of your install, which Compose reads automatically (if it
exists already, add these lines to it; the token file must be readable by the image's `node`
user):

```yaml
services:
  c4visual:
    secrets:
      - mirror_token
    volumes:
      - /etc/c4visual/company-ca.pem:/etc/c4visual/company-ca.pem:ro   # only for a company CA
secrets:
  mirror_token:
    file: /absolute/private/path/mirror-token
```

Set `C4V_MIRROR_TOKEN_FILE=/run/secrets/mirror_token` (and, for a company CA,
`C4V_MIRROR_CA_FILE=/etc/c4visual/company-ca.pem`) in `.env`, keep `C4V_MIRROR_TOKEN` empty, and
start with `docker compose up -d`. The CA file stays outside the checkout
([Behind a TLS-inspecting proxy](install.md#behind-a-tls-inspecting-proxy); leave out its line here
when the override mounts it already). Do not start with `-f` options instead: they switch off
reading `compose.override.yaml`, and a later `docker compose up -d` (an
[upgrade](upgrade.md)) would start without the token file, so the server refuses to start.

### Check it: Administration → „Mirror“

The page Administration → „Mirror“ („Spiegelung“, `/admin/mirror`) is for admins, from a login
session (API tokens get 403). It shows:

- whether the mirror is configured, and if not, which variables are still to set („The mirror is
  off.“);
- „Target“ (the URL), „Token“ (set or missing, never the token), „State“ („Off“, „Running …“,
  „Up to date“, „Nothing to mirror yet“ or „Failing“), „Last attempt“ and „Last success“. „Nothing
  to mirror yet“ means that the repository is still empty: the target was not contacted, so a
  mistyped address or token shows only with the first push;
- while it fails: since when, and the last error with git's sanitised message;
- „Mirrored refs“: the refs and commits of the last successful push.

„Sync now“ („Jetzt spiegeln“) pushes at once (it also ends a backoff wait) and is recorded in the
audit log (type „Mirror“: who and when, no URL, token or error text). The page can change neither
the URL nor the token. The state lives in the server's memory: a restart forgets it, the page
shows „Running …“ until the startup push ends, and the warnings in the log keep the history of a
failing mirror.
