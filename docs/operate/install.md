# Install C4visual

<p class="lead">Run C4visual for your company with Docker Compose or on Kubernetes: the requirements, the sizing, the install in seven steps, MCP sign-in and a network behind a TLS-inspecting proxy.</p>

C4visual runs on your own infrastructure, one install per company. The reference deployment is
[`compose.yaml`](../../compose.yaml) in the repository root; a cluster runs the same with the
[Kubernetes](kubernetes.md) reference manifests. To look around first, on one machine and without
configuring anything, take the [quick start](../getting-started/quick-start.md).

## What you install

| Part | What it is |
|---|---|
| `c4visual` service | One image: the API server, the web app, the MCP endpoint (`/mcp`) and the git endpoint (`/git/c4visual.git`), plus `git` (2.38 or newer; the server refuses to start with an older one). Node 24 on Debian, runs as the unprivileged user `node` (uid 1000) with a read-only root file system. Listens on port 3000; health check on `/api/v1/health` |
| `postgres` service | PostgreSQL 17: users, role assignments and mappings, sessions, API tokens, proposals, the audit log, caches |
| `knowledge` service | Optional, off by default: a second image that reads documentation about your systems for the knowledge base ([The knowledge container](knowledge-container.md)). An install that does not switch it on neither pulls nor starts it |
| `repo` volume | `/data/repo`, the company repository (bare git): **the source of truth** for all architecture content |
| `postgres` volume | The database files |
| Reverse proxy (yours) | TLS termination (Caddy, nginx, IIS with ARR, Traefik), forwards to `127.0.0.1:3000`; see [Reverse proxy](reverse-proxy.md) |

The image also contains `THIRD-PARTY-NOTICES.txt` (the licences of every bundled npm package),
`LICENSE` and `c4visual.cdx.json` (the CycloneDX inventory of the bundled npm packages, for image
scanners) in `/app`. The browser reads the notices at `/THIRD-PARTY-NOTICES.txt` and the MIT
licence at `/LICENSE.txt`; **About C4visual** in the account menu links to them.

The server sends no telemetry. It connects only to PostgreSQL, the configured sign-in provider
and, when you configure them, the AI provider, the [push mirror](git-and-mirror.md#push-mirror)'s
git host and your SMTP server ([Email notifications](email-notifications.md)). The optional [knowledge container](knowledge-container.md)
reads the sites you name in `C4V_KNOWLEDGE_HOSTS`, over https; without a name there it opens no connection to the internet. The full account
for a security review: [Security](security.md).

Every setting is an environment variable: [Configuration](../reference/configuration.md). Backups
have a page of their own: [Backup and restore](backup.md).

## Requirements

### Platforms

| What | Supported |
|---|---|
| Host | A Linux server or VM on x86-64 (amd64), for example Ubuntu 24.04 LTS, Debian 12 or 13, or RHEL 9, with Docker Engine 23 or newer (a build from source needs its BuildKit) and the Docker Compose plugin v2. The released image is published for linux/amd64 and linux/arm64. CI tests every change on x86-64 Linux; on a native arm64 host it builds and starts the image weekly and before each release, without the end-to-end tests |
| Windows Server | Its own container runtime runs Windows containers only, not the Linux image: run C4visual in a Linux VM (Hyper-V, VMware) and, if you like, IIS on Windows as the [reverse proxy](reverse-proxy.md#iis) in front of it |
| Docker Desktop (Windows, macOS) | For trying C4visual and for development, not for production. Docker Desktop needs a paid subscription in companies above its free-use size |
| Instances | Exactly one `c4visual` container per install (staged uploads and the mirror status live in its memory), with the `postgres` service of `compose.yaml`, or on [Kubernetes](kubernetes.md) exactly one pod of the Deployment `c4visual` with the StatefulSet `c4visual-postgres`; CI applies those manifests to a kind cluster (Kubernetes 1.37) and checks health, a sign-in, an upload, a git clone over `/git` and a restart, but no ingress controller or other distribution. Podman, Swarm and an external PostgreSQL are not part of the reference deployment and are untested |
| Reverse proxy | Any proxy that terminates TLS and forwards HTTP/1.1 to port 3000, streaming request and response bodies on `/git` and passing `text/event-stream` answers unbuffered: [Caddy, Traefik, nginx and IIS](reverse-proxy.md) |
| Browsers | Current Edge, Chrome, Firefox and Safari. The end-to-end tests run in Chromium |
| Network, install | The host pulls the released image from `ghcr.io` (two with the [knowledge container](knowledge-container.md)) and the `postgres` image from Docker Hub over HTTPS. A [build from source](#build-the-image-from-source) also needs Docker Hub (the `node` image), `registry.npmjs.org` (pnpm and the npm packages) and `deb.debian.org` (git and the CA certificates), and for the image of the knowledge container `github.com` (its search model). Behind a company proxy, configure it in Docker's proxy settings for the daemon (image pulls) and for a build; a proxy that inspects TLS also needs its CA in a build ([Behind a TLS-inspecting proxy](#behind-a-tls-inspecting-proxy)) |
| Network, runtime | Users reach the reverse proxy over HTTPS. The server connects out only to the OIDC provider and, when configured, the AI provider, the push mirror's git host and your SMTP server ([Email notifications](email-notifications.md)). The mirror can reach its git host through an outbound HTTP proxy: `C4V_MIRROR_PROXY` ([Through an outbound proxy](git-and-mirror.md#through-an-outbound-proxy)). The optional [knowledge container](knowledge-container.md#read-a-wiki-on-the-internet) reads the sites you name in `C4V_KNOWLEDGE_HOSTS`, over https; without a name there it opens no connection to the internet |

### Sizing

One install serves the whole company: a few hundred viewers, a few dozen KeyUsers and a handful of
Experts.

| | Minimum | Recommended |
|---|---|---|
| CPU | 2 vCPU | 4 vCPU |
| RAM | 2 GB | 4 GB |
| Disk | 20 GB | 40 GB |

- **CPU** sets how many workspaces compile at the same time: one compile worker per CPU of the
  container minus one, at most 4 (`C4V_COMPILE_WORKERS`, [Operations](running.md#operations)). A
  compile runs once per commit; everything else is light.
- **RAM:** measured on the reference workspace (Muster Fertigung, 117 elements), the
  server used about 100 MB idle and about 160 MB after its first compile, PostgreSQL about 60 MB.
  Each compile worker keeps a compiler in memory, and a company model is larger than the example,
  so the recommendation leaves room for four workers and the operating system. On a host short of
  memory, lower `C4V_COMPILE_WORKERS`. `C4V_COMPILE_WORKER_MEMORY_MB` (64 to 65536, default no
  limit) caps each worker's heap: a compile that needs more fails and its worker is replaced,
  instead of one very large workspace running the whole server out of memory. Keep the workers
  times the limit below the container's memory ([Compiling](running.md#compiling)). The import
  of spreadsheets and Word files reads one file at a time in a worker of its own with up to 512 MB of heap, or 16 MB for
  each MB of `C4V_UPLOAD_MAX_MB` when that is more (above 32): count it beside the compile workers.
- **Disk:** the image is about 360 MB, but building it from source needs the base images, the
  pnpm store and the build cache: keep 10 GB free for Docker (`docker image prune` and
  `docker builder prune` reclaim space after upgrades). The pictures of documents can take much room: up to
  [`C4V_DOCUMENT_PICTURES_MAX_MB`](customization.md#pictures-of-documents) (2000 MB by default) in PostgreSQL and
  about as much again in every dump you keep. [Knowledge sources](customization.md#knowledge-sources) can take more: by default up to
  3000 MB of pictures and 250 MB of texts, with a search index that takes several times the size of the texts, and about 120 MB for a list of 1,000,000 columns.
  While people bring in Word files, the files and what was read from
  them take up to 2000 MB more for at most 24 hours. The rest is small: the company
  repository is megabytes; PostgreSQL holds the compile cache (one row per compiled commit,
  megabytes for a large model, 100 kept by default), the audit log and the interview texts. API
  tokens are deleted 90 days after they expired, at startup and daily (`expired API tokens
  pruned` in the log with the count); the period is fixed ([Lifetime](running.md#lifetime)).
  An expired MCP connection goes at the latest then, usually sooner: the next MCP sign-in
  approval or registration removes expired connections.
- **With the optional [knowledge container](knowledge-container.md#sizing)** add 2 GB of RAM, or 1 GB without the search by meaning, and
  about 620 MB of disk for its image. The example for a 4 GB host below has no room for it.
- **Backups** need space off the host for one bundle and one dump per day under your retention
  policy ([Backup and restore](backup.md)).

Optional resource limits belong in `compose.override.yaml` beside `compose.yaml` (Compose
loads it automatically). For a **4 GB host**, this is a starting budget, not a measured maximum:

```yaml
services:
  c4visual:
    mem_limit: 2g
    pids_limit: 256
  postgres:
    mem_limit: 1g
    pids_limit: 128
```

Leave the remaining RAM for the host, Docker and filesystem cache. Start with two compile workers
and `C4V_COMPILE_WORKER_MEMORY_MB=512` within the app's 2 GB budget; worker heaps do not include
all process/native memory. Measure your model and concurrent imports before raising either.
A container memory limit may kill its process; a PID limit also counts Node threads and Git
children. Raise these optional values if legitimate work reaches them, and monitor OOM/PID
failures. A minimum 2 GB host needs smaller measured budgets, not these 4 GB examples.

## Install

Needs a host as above and a DNS name with a TLS certificate at your reverse proxy. The install
runs the released, signed image `ghcr.io/c4visual/c4visual:<version>` from the GitHub Container
Registry; [building it from source](#build-the-image-from-source) instead is possible.

1. **Get the release.** The checkout of a release tag holds `compose.yaml`, `.env.example` and the
   files the [backup](backup.md) uses. The [releases](https://github.com/c4visual/c4visual/releases)
   list the tags with their notes; `<version>` below is the tag without its `v`.

   ```sh
   git clone https://github.com/c4visual/c4visual.git c4visual
   cd c4visual
   git checkout <release tag>
   ```

2. **Configure.** Copy the example and fill in the three required values; every variable is
   explained in [`.env.example`](../../.env.example). Keep `.env` private.

   ```sh
   cp .env.example .env
   openssl rand -base64 48 | tr -d '/+='    # run twice: POSTGRES_PASSWORD and C4V_SESSION_SECRET
   ```

   - `C4V_PUBLIC_URL`: the URL users open, e.g. `https://c4visual.example.com`.
   - `POSTGRES_PASSWORD`: letters, digits, `-` and `_` only (it becomes part of a connection URL).
     It is set when the database volume is created; changing it later needs `ALTER USER` in the
     database.
   - `C4V_SESSION_SECRET`: signs the session cookie; changing it logs everyone out.

   Compose refuses to start while one of them is empty.

   Also set `C4V_IMAGE` to the release you install, `ghcr.io/c4visual/c4visual:<version>`:
   `.env` then names the version you run, and an upgrade changes it there.

3. **Pull the image** and check its signature as in [Verify the image](#verify-the-image) below.
   The image carries its version and commit, so the About dialog, `/api/v1/health` and the
   `server ready` log name exactly this release.

   ```sh
   docker compose pull
   ```

4. **Set up the local admin** (first setup and break-glass access, [ADR-0008](../adr/0008-roles-department-scope-oidc.md)).
   Create a password hash (the command asks for the password, at least 12 characters) and put it
   into `.env` as `C4V_ADMIN_PASSWORD_HASH`; keep `C4V_ADMIN_USERNAME=admin` or choose another
   name:

   ```sh
   docker compose run --rm --no-deps c4visual node hash-password.mjs
   ```

   **The interactive prompt displays the password.** Use it only in a private terminal with
   recording/screen sharing off. To keep the password out of terminal echo and shell history,
   use Bash's hidden prompt and the CLI's piped input instead (no password in command arguments):

   ```bash
   read -r -s -p 'Admin password: ' C4V_SETUP_PASSWORD; printf '\n'
   printf '%s' "$C4V_SETUP_PASSWORD" | docker compose run --rm --no-deps -T c4visual node hash-password.mjs
   unset C4V_SETUP_PASSWORD
   chmod 600 .env
   ```

   The hash contains no `$`, so it needs no quoting. (`C4V_ADMIN_PASSWORD` with the plain password
   works too, but leaves the password in `.env`. Compose replaces `$NAME` in an unquoted value, so
   a password with a `$` goes in single quotes, which Compose takes literally:
   `C4V_ADMIN_PASSWORD='…'`. The same holds for a password in `C4V_SMTP_URL` or `C4V_MIRROR_PROXY`.) Everyone else gets their sign-in later, in
   [Sign-in and roles](sign-in.md): through your identity provider, or, in a company without
   one, with [local accounts](sign-in.md#without-a-company-login) that you create in the app
   (`C4V_LOCAL_ACCOUNTS`, on by default while no identity provider is configured).

5. **Start**

   ```sh
   docker compose up -d
   docker compose ps                         # both services "healthy" after a few seconds
   curl http://127.0.0.1:3000/api/v1/health  # {"status":"ok", "version":..., "commit":...}
   ```

   The first start creates the empty company repository in the `repo` volume and the database
   tables. On a fresh `postgres` volume, PostgreSQL first initialises its data directory with a
   temporary server that answers only on its Unix socket; the healthcheck asks over TCP
   (`pg_isready -h 127.0.0.1`), so `c4visual` starts only once the real server is up. Should the
   database still not answer, the server retries its first connection for about 30 seconds before
   it gives up (log line `database not reachable yet, retrying`, with the cause as `err.code`,
   e.g. `ECONNREFUSED`, or `ETIMEDOUT` for a host that does not answer at all; each attempt then
   waits 5 seconds, about a minute and a half altogether). A start that fails for the database
   says why in its `startup failed` line, e.g. `PostgreSQL refused the password of user
   "c4visual"` when `POSTGRES_PASSWORD` changed after the volume was created, or `PostgreSQL at
   postgres:5432 did not answer within 5 s` when a firewall drops the connection.

6. **Reverse proxy.** Set up TLS and forwarding as in [Reverse proxy](reverse-proxy.md), then
   open `C4V_PUBLIC_URL` in a browser: the sign-in page appears. If the proxy runs on another host,
   bind the Docker host's **internal LAN address** (for example `C4V_BIND_ADDRESS=10.20.0.10`)
   in `.env` and run `docker compose up -d` again. Allow port 3000 only from the proxy.
   Docker-published ports can bypass ufw's normal input rules; firewalld's Docker zone permits
   forwarding too. With Docker's iptables backend, apply the restriction in `DOCKER-USER`,
   before Docker's own chains; an nftables backend needs its documented equivalent. Do not
   disable Docker's firewall management. Check from a host other than the proxy that access is
   refused ([Docker firewall behaviour](https://docs.docker.com/engine/network/packet-filtering-firewalls/),
   [iptables and DOCKER-USER](https://docs.docker.com/engine/network/firewall-iptables/)).

   Open the app at `C4V_PUBLIC_URL`, not at the server's own port. With `https` in
   `C4V_PUBLIC_URL` the session cookie is `Secure`, and a browser on plain http drops it: a
   sign-in at `http://<server>:3000` succeeds on the server and comes back to the sign-in form
   with „Signed in, but the browser did not keep the session.“ („Die Anmeldung war erfolgreich,
   aber der Browser hat die Sitzung nicht behalten.“). The server logs `local login over plain
   http`. Only `http://localhost:3000` and `http://127.0.0.1:3000` on the server itself work
   beside an https address, because browsers treat them as secure.

7. **First login.** Open `C4V_PUBLIC_URL` and log in as the local admin. If OIDC is already
   configured, the sign-in page goes straight to the IdP: open `<C4V_PUBLIC_URL>/login?method=local`
   instead. The landscape is empty („There is no model at this ref yet. An expert can upload the
   architecture files.“). Start with your own workspace or with the demo company:

   For the order from inventory to department input, review and the first snapshot, use the
   [rollout checkpoints](../getting-started/rollout.md); the [demo setup guide](demo.md) is for team exercises.

   - **Your workspace, in one step:** „Eigenes Unternehmen anlegen“ („Set up your own company“)
     beside the demo button asks for the company name and commits the files of
     `c4visual init` as the first state of `main`: `c4visual.json`, the company in
     `catalog/organization.c4v`, a commented `catalog/systems.c4v` and the department IT, by
     default with the value stream Order-to-Cash as a template. Experts
     and admins see it while `main` has no commit. Then add systems with the import below, the
     editor or the forms.
   - **Your workspace from files:** switch the mode in the top bar from Management (the admin's
     default, which offers no upload) to Expert. The empty landscape then names the three ways to
     start:
     - **From a spreadsheet:** „Aus Tabelle übernehmen“ („Import from spreadsheet“) takes your
       list of systems from Excel or CSV as the first commit and adds `c4visual.json`, the
       company (named after `C4V_BRAND_NAME`), and the departments and sites the list names. Its
       template and a starter capability map download from the dialog
       ([import guide](../model/import.md#starting-an-empty-install)).
     - **Upload:** „Hochladen“ („Upload“) takes a zip with `c4visual.json`, `catalog/` and
       `departments/`, or single `.c4v`, `.bpmn` and `.md` files placed into one folder you type.
       `c4visual.json` itself arrives only inside a zip. How to write a workspace:
       [the tutorial](../model/tutorial.md).
     - **The editor:** Architektur → Editor (Architecture → Editor), „Neue Datei“ („New
       file“): create `c4visual.json` with `{ "dslVersion": "0" }`, then
       `catalog/organization.c4v` with `company <id> "<Name>" { }`, then save.
   - **The demo company, for a test install:** „Beispielunternehmen laden“ under the text of the
     empty landscape loads Muster Antriebstechnik onto `main`, with the snapshot
     `snapshot/ist-2026-q3` and the scenario `scenario/soll-2027`, in English or in German ([which one](demo.md#english-or-german)). Only admins see the button,
     and only while the repository has no branch or tag; it is refused while a
     [push mirror](git-and-mirror.md#push-mirror) is configured, since the mirror would publish
     the demo to your git host. The demo commits stay in the history for good: there is no
     *remove demo*, because git is the source of truth. A test install that is to become the
     production install starts over (below).
   - **The demo company beside your data, for an install in use:** once the repository has refs,
     admins find „Beispielunternehmen daneben laden“ („Load the demo company alongside“) at the
     foot of the ref switcher. It loads the same demo read-only as `demo/main`,
     `demo/ist-2026-q3` and `demo/soll-2027`, listed under „Demo“: your own refs stay as they
     are, nobody can edit, push or clone the demo, and the push mirror never sends it to your git
     host. Its pictures take about half a megabyte of your picture store. It loads once and stays in the repository
     ([ADR-0035](../adr/0035-read-only-demo-refs.md)).

   **Starting over** (a test install, or after the demo): this deletes the company repository and
   the database, with every user, role, API token, proposal and the audit log. Keep `.env`; take a
   [backup](backup.md) first if anything in it is worth keeping.

   ```sh
   docker compose down -v      # stops the stack and deletes the repo and postgres volumes
   docker compose up -d        # new, empty volumes: the landscape is empty again
   ```

   Then continue with step 7. Next: [Sign-in and roles](sign-in.md) connects your identity provider
   and maps groups to roles and departments.

### Verify the image

The release workflow signs each image and the release's checksum file with Sigstore's keyless
signing: the signature names the workflow and the tag that published it. Check the image with
[cosign](https://docs.sigstore.dev/cosign/system_config/installation/) 3 (cosign 2 cannot read the
bundle format) before you start it:

```sh
cosign verify \
  --certificate-identity "https://github.com/c4visual/c4visual/.github/workflows/release.yml@refs/tags/v<version>" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  ghcr.io/c4visual/c4visual:<version>
```

It prints the verified signature with the image's digest, the same as the release's asset
`IMAGE-DIGEST`. To run exactly that digest, name it in `.env`:
`C4V_IMAGE=ghcr.io/c4visual/c4visual:<version>@sha256:<digest>`. A release tag is never moved
or reused. The image of the [knowledge container](knowledge-container.md) is checked the same way under its name,
`ghcr.io/c4visual/c4visual-knowledge`; its digest is the asset `KNOWLEDGE-IMAGE-DIGEST`.

The tag `latest` is the one that moves: it names the newest stable release, never a release
candidate. It is for container platforms that find an update by watching one tag, such as Unraid. For a
company install, name the version: `.env` then says what you run, and an upgrade happens when you
decide. With `latest`, too, read the release notes and take a backup before each update
([Upgrade](upgrade.md)), and do not let a tool update it unattended, since database migrations only
go forward.

The command line `c4visual.mjs` and the VS Code extension `c4visual-vscode-<version>.vsix` are
assets of the same release, with their notices and inventories
([Expert tools](../model/expert-tools.md#get-the-extension)). `SHA256SUMS` lists every
asset; check its signature, then the files you downloaded beside it:

```sh
gh release download v<version> --repo c4visual/c4visual   # or from the releases page
cosign verify-blob --bundle SHA256SUMS.sigstore.json \
  --certificate-identity "https://github.com/c4visual/c4visual/.github/workflows/release.yml@refs/tags/v<version>" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" SHA256SUMS
sha256sum --check --ignore-missing SHA256SUMS
```

### Build the image from source

To run the code of a checkout instead of the released image (a patch of your own, or Debian's
newest security updates between two releases, see [Upgrade](upgrade.md)), build the image with
`compose.build.yaml` over `compose.yaml`. Set `C4V_IMAGE=c4visual:local` in `.env`, so that every
other command runs the image you built. For a release tag's checkout set `C4V_VERSION` to the
matching root `package.json` version (or its `v` tag); otherwise leave it as `dev`. The server
refuses a conflicting release version and names it in its list of configuration errors.

The build command stamps the commit you checked out (`C4V_COMMIT`), so the About dialog,
`/api/v1/health` and the `server ready` log name exactly this build. Docker excludes `.git`, so the
commit is a build argument, not something the image finds out; it is not kept in `.env`, where it
would still name the previous checkout after an upgrade. The same command works in PowerShell. Run
it in place of step 3:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
```

The build takes a few minutes and needs the network of [Platforms](#platforms). In the checkout
of `v0.1.1`, `compose.yaml` still carries the build itself and there is no `compose.build.yaml`:
there, leave out both `-f` options.

## Reverse proxy

What the proxy must do, with complete examples, stands on a page of its own: [Reverse proxy](reverse-proxy.md).

<a id="security-headers"></a>[Security headers](reverse-proxy.md#security-headers) ·
<a id="caddy"></a>[Caddy](reverse-proxy.md#caddy) ·
<a id="traefik"></a>[Traefik](reverse-proxy.md#traefik) ·
<a id="nginx"></a>[nginx](reverse-proxy.md#nginx) ·
<a id="iis"></a>[IIS](reverse-proxy.md#iis) ·
<a id="check-the-headers"></a>[Check the headers](reverse-proxy.md#check-the-headers) ·
<a id="the-knowledge-containers-routes"></a>[The knowledge container's routes](reverse-proxy.md#the-knowledge-containers-routes)

## MCP sign-in

MCP clients such as Claude, Claude Code and VS Code connect to `<C4V_PUBLIC_URL>/mcp` with the
company login: no API token to create, copy or paste ([ADR-0034](../adr/0034-mcp-oauth.md)).
C4visual is the OAuth 2.1 authorization server in front of your sign-in (OIDC, the local admin or
local accounts);
the identity provider needs no new app registration. It is on by default.

How a connection works:

- The client finds C4visual in the answer of `/mcp`, registers itself and opens C4visual's
  consent page „Connect an MCP client“ („MCP-Client verbinden“) in the browser. Without a session
  the usual sign-in comes first.
- The page names the client (as the client calls itself), the signed-in person, what the
  connection may do and the host the browser goes to next. „Allow“ („Erlauben“) connects it,
  „Deny“ („Ablehnen“) does not. The page shows on every connection, also for a client approved
  before.
- **What it may do** is what the person's role allows, never more: viewers „Read“ („Lesen“),
  KeyUsers, Experts and admins also „Propose“ („Vorschlagen“). MCP never changes `main` or a
  scenario directly.
- **How long:** the client renews its access every hour by itself; the connection ends 90 days
  after it was allowed, and the person allows it again with one click. It ends earlier when a renewal
  is repeated with a token that was already replaced, for example because two processes share one
  stored token or the answer to a renewal was lost: the person then allows the client again. The log
  says `oauth connection ended: a replaced refresh token was used again`.
- **Revoking:** each connection is in the person's „API tokens“ („API-Tokens“) as
  `<client name> (OAuth)`, for example `Claude (OAuth)`, and in Administration → „API tokens“
  (page „All API tokens“); revoking it there
  disconnects the client at once. The leaver steps ([Running C4visual](running.md#leavers-offboarding))
  cover connections like tokens.

### Connect Claude Desktop or claude.ai

1. In Claude, open Settings → Connectors and choose *Add custom connector*.
2. Name: `C4visual`. Remote MCP server URL: `<C4V_PUBLIC_URL>/mcp`, for example
   `https://c4visual.example.com/mcp`. Leave the OAuth client ID and secret empty: Claude
   registers itself.
3. Choose *Add*, then *Connect* next to the new connector. The browser opens C4visual's consent
   page; sign in with the company login if asked.
4. Check that the client is `Claude` and the target `claude.ai`, then choose „Allow“
   („Erlauben“). The browser goes back to Claude, and the connector shows as connected.
5. In a chat, enable the connector under the tools menu and ask, for example, *Welche Systeme
   nutzt der Vertrieb?*

Claude Desktop and claude.ai reach custom connectors from Anthropic's cloud, not from the
person's computer: the server must then be reachable from the internet at `C4V_PUBLIC_URL`. For
an install that only the company network reaches, use a client that runs on the computer
(Claude Code, VS Code), or a local bridge (`mcp-remote`, see
[MCP clients](../model/expert-tools.md#5-mcp-clients)).

### Connect Claude Code or VS Code

- **Claude Code:** `claude mcp add --transport http c4visual https://c4visual.example.com/mcp`,
  then in a Claude Code session `/mcp`, choose `c4visual` and *Authenticate*: the browser opens
  the consent page as above, and the redirect goes back to Claude Code on `localhost`.
- **VS Code:** add the server with its URL only (`"type": "http"`, `"url": "…/mcp"`, no
  `headers`); VS Code asks to sign in when it first starts the server.

Clients that cannot sign in with OAuth keep using an API token
([Running C4visual](running.md#mcp-clients)).

### Turn it off

`C4V_MCP_OAUTH=false` in `.env`, then `docker compose up -d`: the metadata and the `/oauth/`
endpoints answer 404, existing connections stop working, and API tokens work as before.
`C4V_MCP_OAUTH=true` (or empty) turns it on again; connections that have not ended work again.

The registration endpoint (`POST /oauth/register`) is open to anyone who reaches the server, as
the MCP specification expects; nothing it stores grants access without a person's „Allow“.
Never-approved registrations are deleted after 24 hours, and at most 1000 are kept. A rate limit
on `/oauth/register` at the proxy is your choice, as is one on `/api/v1/auth/login`
([Reverse proxy](reverse-proxy.md)), which C4visual also limits itself.

A registered client's address is where the browser goes after „Allow“ or „Deny“, never before:
a connection request that is incomplete or wrong shows „This connection request is invalid.
Start the connection again in the MCP client.“ („Diese Verbindungsanfrage ist ungültig. Starten
Sie die Verbindung im MCP-Client neu.“) on C4visual's own page instead of sending the browser to
the client. So a link to your C4visual never forwards anyone to a foreign page without a
signed-in person's decision.

## Behind a TLS-inspecting proxy

Some company networks open HTTPS at a proxy and sign it again with a company certificate
authority (CA). Node, and with it pnpm and the C4visual server, trusts only the public CAs it
ships with, so three things fail until they know the company CA:

| What | How it fails |
|---|---|
| Building the image [from source](#build-the-image-from-source) | `pnpm fetch` stops with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY` (or `SELF_SIGNED_CERT_IN_CHAIN`) |
| A local `pnpm install`, to build the command line or the VS Code extension from source | The same error on your machine |
| The server's outbound connections | „Check connection“ on Administration · AI assistant answers „No connection“; the OIDC sign-in, a test mail or a mirror push fails with a certificate error in `docker compose logs c4visual` |

Where your policy allows, exempting these hosts from the inspection (`registry.npmjs.org`,
`api.anthropic.com`, your identity provider, mail server and git host) is the simpler fix.
Otherwise ask your network team for the proxy's CA certificate in PEM form: a text file that
begins with `-----BEGIN CERTIFICATE-----`, with the root and any intermediate CAs one after the
other. It holds no secret key, but keep it outside the checkout, for example at
`/etc/c4visual/company-ca.pem`. Image pulls from `ghcr.io` and Docker Hub are the Docker
daemon's: Docker Desktop uses the Windows or macOS certificate store; on Linux add the CA to the
host's store (`update-ca-certificates` on Debian and Ubuntu) and restart Docker. The Debian
packages of a build come over plain http, which the inspection does not touch.

**Run and build with the CA.** One `compose.override.yaml` next to `compose.yaml` (Compose reads
it automatically, so the commands of [Install](#install) and [Upgrade](upgrade.md) stay as they
are) gives the CA to the server and, for a build from source, to the build. With the released
image, leave out the `build` and `secrets` parts:

```yaml
services:
  c4visual:
    build:
      secrets:
        - company_ca          # the build: pnpm fetch trusts the CA
    environment:
      NODE_EXTRA_CA_CERTS: /etc/c4visual/company-ca.pem   # the server's own connections
    volumes:
      - type: bind
        source: /etc/c4visual/company-ca.pem
        target: /etc/c4visual/company-ca.pem
        read_only: true
secrets:
  company_ca:
    file: /etc/c4visual/company-ca.pem
```

- **The build from source** takes the CA as the optional build secret `company_ca`. A build names
  the override file itself, since `-f` options switch off reading it:
  `docker compose -f compose.yaml -f compose.build.yaml -f compose.override.yaml build`, with the
  commit as in [Build the image from source](#build-the-image-from-source). The `Dockerfile` sets
  `NODE_EXTRA_CA_CERTS` to it for its one download step (`pnpm fetch`, which also fetches pnpm),
  in the build stage only. A build secret is mounted for that step and stored nowhere: no layer,
  no build cache and not the image carry the CA, and a build without the secret runs exactly as
  before. Without Compose: `docker build --secret id=company_ca,src=/etc/c4visual/company-ca.pem
  --build-arg C4V_COMMIT=$(git rev-parse HEAD) -t c4visual:local .`
- **The server** trusts the CA for Node's connections, the AI provider, your identity provider
  and the mail server, through `NODE_EXTRA_CA_CERTS` and the read-only mount. Node adds the file
  to its public CAs and reads it once at start: restart the service after changing it
  (`docker compose up -d --force-recreate c4visual`). The file must be readable by the image's
  `node` user (uid 1000); a missing or unreadable file leaves only the public CAs, and the
  connections keep failing.
- **The push mirror** runs git, which does not read `NODE_EXTRA_CA_CERTS`: when the proxy also
  inspects the connection to your git host, set `C4V_MIRROR_CA_FILE=/etc/c4visual/company-ca.pem`
  in `.env`. That file then replaces the public CAs for the mirror's pushes
  ([Turn it on](git-and-mirror.md#turn-it-on)).

The [quick start](../getting-started/quick-start.md) runs the same way: put the `environment` and
`volumes` lines into an override file of its own and start it with both files, as its
[AI assistant note](../getting-started/quick-start.md#trying-the-ai-assistant) shows.

**A local `pnpm install`.** Building the command line or the VS Code extension from a checkout
([Expert tools](../model/expert-tools.md#get-the-command-line)) installs the packages on your
own machine. Point `NODE_EXTRA_CA_CERTS` at the PEM file in that shell first:

```sh
export NODE_EXTRA_CA_CERTS=/etc/c4visual/company-ca.pem
pnpm install
```

In PowerShell: `$env:NODE_EXTRA_CA_CERTS = "C:\certs\company-ca.pem"`. On Windows the CA usually
sits in the Windows certificate store already, which Node does not read: export it from
`certmgr.msc` (Trusted Root Certification Authorities, the CA, All Tasks → Export, *Base-64
encoded X.509*) and point the variable at that file.

What trusting a company CA means for the install's connections:
[Security and data-flow overview](security.md#outbound-connections).

## Kubernetes

The reference manifests and how to install, run and upgrade with them stand on a page of their own: [Kubernetes](kubernetes.md).

<a id="what-the-cluster-needs"></a>[What the cluster needs](kubernetes.md#what-the-cluster-needs) ·
<a id="install-on-kubernetes"></a>[Install on Kubernetes](kubernetes.md#install-on-kubernetes) ·
<a id="run-it-on-kubernetes"></a>[Run it on Kubernetes](kubernetes.md#run-it-on-kubernetes) ·
<a id="upgrade-on-kubernetes"></a>[Upgrade on Kubernetes](kubernetes.md#upgrade-on-kubernetes)

## Upgrade

The steps from one release to the next stand on a page of their own: [Upgrade](upgrade.md).
