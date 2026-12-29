# Install and upgrade

<p class="lead">Run C4visual for your company with Docker Compose or on Kubernetes: the requirements, the install, the reverse proxy, MCP sign-in, a network behind a TLS-inspecting proxy and upgrades.</p>

C4visual runs on your own infrastructure, one install per company. The reference deployment is
[`compose.yaml`](../../compose.yaml) in the repository root; a cluster runs the same with the
[Kubernetes](#kubernetes) reference manifests. To look around first, on one machine and without
configuring anything, take the [quick start](../getting-started/quick-start.md).

## What you install

| Part | What it is |
|---|---|
| `c4visual` service | One image: the API server, the web app, the MCP endpoint (`/mcp`) and the git endpoint (`/git/c4visual.git`), plus `git` (2.38 or newer; the server refuses to start with an older one). Node 24 on Debian, runs as the unprivileged user `node` (uid 1000) with a read-only root file system. Listens on port 3000; health check on `/api/v1/health` |
| `postgres` service | PostgreSQL 17: users, role assignments and mappings, sessions, API tokens, proposals, the audit log, caches |
| `knowledge` service | Optional, off by default: a second image that reads documentation about your systems for the knowledge base ([The knowledge container](knowledge-container.md)). An install that does not switch it on neither pulls nor starts it |
| `repo` volume | `/data/repo`, the company repository (bare git): **the source of truth** for all architecture content |
| `postgres` volume | The database files |
| Reverse proxy (yours) | TLS termination (Caddy, nginx, IIS with ARR, Traefik), forwards to `127.0.0.1:3000`; see [Reverse proxy](#reverse-proxy) |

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
| Windows Server | Its own container runtime runs Windows containers only, not the Linux image: run C4visual in a Linux VM (Hyper-V, VMware) and, if you like, IIS on Windows as the [reverse proxy](#iis) in front of it |
| Docker Desktop (Windows, macOS) | For trying C4visual and for development, not for production. Docker Desktop needs a paid subscription in companies above its free-use size |
| Instances | Exactly one `c4visual` container per install (staged uploads and the mirror status live in its memory), with the `postgres` service of `compose.yaml`, or on [Kubernetes](#kubernetes) exactly one pod of the Deployment `c4visual` with the StatefulSet `c4visual-postgres`; CI applies those manifests to a kind cluster (Kubernetes 1.37) and checks health, a sign-in, an upload, a git clone over `/git` and a restart, but no ingress controller or other distribution. Podman, Swarm and an external PostgreSQL are not part of the reference deployment and are untested |
| Reverse proxy | Any proxy that terminates TLS and forwards HTTP/1.1 to port 3000, streaming request and response bodies on `/git` and passing `text/event-stream` answers unbuffered: [Caddy, Traefik, nginx and IIS](#reverse-proxy) below |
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
  3000 MB of pictures and 250 MB of texts, with a search index of about four times the texts, and about 120 MB for a list of 1,000,000 columns.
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

6. **Reverse proxy.** Set up TLS and forwarding as in [Reverse proxy](#reverse-proxy) below, then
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
     `snapshot/ist-2026-q3` and the scenario `scenario/soll-2027`. Only admins see the button,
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
([Upgrade](#upgrade)), and do not let a tool update it unattended, since database migrations only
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
newest security updates between two releases, see [Upgrade](#upgrade)), build the image with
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

The proxy terminates TLS and forwards everything to `http://127.0.0.1:3000` (`C4V_HTTP_PORT`). The
server needs no special request headers; it builds its own links (the OIDC redirect URLs, the
links in MCP and git answers, the code on a printed document) from `C4V_PUBLIC_URL`, and `https`
there makes the session cookie `Secure`. What the proxy must do:

- **Headers:** the server sends its own `Content-Security-Policy`, `X-Content-Type-Options` and
  `Referrer-Policy` with every answer: do not override them, and do not add a second CSP or an
  `X-Frame-Options` at the proxy (browsers enforce every policy they get, so a second one can
  break the app). HSTS (`Strict-Transport-Security`) belongs at the proxy, since TLS ends there.
  Details: [Security headers](#security-headers).
- **Body size:** allow request bodies of at least twice `C4V_UPLOAD_MAX_MB` plus 1 MB for uploads
  (41 MB with the default of 20; the examples use 64 MB for headroom), at least 1.4 times
  `C4V_PICTURE_MAX_MB` plus 1 MB for pictures (15 MB with the default of 10), and at least
  `C4V_GIT_MAX_PUSH_MB` (default 100) on `/git`. With the knowledge container also at least
  `C4V_KNOWLEDGE_FILE_MAX_MB` and `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (default 100 each); the examples need a change for that
  ([Large files for the container](#the-knowledge-containers-routes)).
- **`/git`** ([Git access](git-and-mirror.md#git-access)): streamed in both directions, unbuffered
  and uncompressed, with the `Authorization` header passed untouched; a large first clone or push
  takes minutes, so allow 300 seconds between two reads. A proxy that runs its own Basic
  authentication must leave `/git` to C4visual.
- **Streaming answers:** an interview answer comes as `text/event-stream`; the proxy must pass it
  on as it arrives, without buffering or compressing it.
- **Read timeout:** „Create AI review“ and „Draft as proposal“ on a value stream
  ([AI assistant](ai-assistant.md)) are one request each that takes up to two minutes. Allow at
  least 180 seconds between two reads on everything; a proxy's 60-second default answers
  `504` instead. Caddy, the Traefik example and the IIS example need nothing; the nginx example
  sets it.
- **MCP sign-in** ([below](#mcp-sign-in)): `/.well-known/oauth-protected-resource`,
  `/.well-known/oauth-authorization-server` and `/oauth/` go to C4visual like everything else. A
  proxy that answers `/.well-known/` itself (beyond its own ACME challenges) must pass these on.
- **Compression:** the server compresses its API answers from 1 KB on (brotli or gzip, when the
  browser accepts it), so a large model (megabytes of JSON) loads quickly without compression at
  the proxy. `/git`, the streamed answers and the web app's files go out uncompressed. A proxy
  that compresses must leave `/git` and `text/event-stream` alone.
- **Client addresses in the log:** behind the proxy, the server's request log shows the proxy's
  address (`remoteAddress`). To see the browser's address there, the proxy sends
  `X-Forwarded-For` (Caddy and Traefik do by default, the nginx example below sets it; check
  that another proxy does) and `C4V_TRUST_PROXY` names the proxy's address or range as the server sees it,
  for example `C4V_TRUST_PROXY=172.18.0.1`. With `compose.yaml` and the proxy on the same host,
  that is the gateway of the compose network `c4visual_default`:
  `docker network inspect c4visual_default --format '{{(index .IPAM.Config 0).Gateway}}'`. The
  header of anyone else is ignored, so a client that reaches port 3000 directly cannot fake its
  address. Two things use it: the log, and the sign-in limit of every password sign-in, the local
  admin's and the local accounts' (10 failed attempts in 10 minutes per client address, an IPv6 client counted by its /64,
  [The local admin](sign-in.md#the-local-admin)). Without
  `C4V_TRUST_PROXY` every browser has the proxy's address, and that limit counts for the whole
  install. Nothing else is allowed or refused by address, and the audit log stores none.
- **Sign-in limit at the proxy (optional):** C4visual limits the local sign-in itself; a limit
  on `/api/v1/auth/login` at the proxy stops a flood before it reaches the server. In nginx,
  for example, with these lines in the `http` block, which count an IPv6 client by its /64, the
  network of one connection, as the server does:

  ```nginx
  map $binary_remote_addr $client_key {
      default                         $binary_remote_addr;
      "~(?s)^(?<client_net>.{8}).{8}$" $client_net;
  }
  limit_req_zone $client_key zone=c4vlogin:1m rate=30r/m;
  ```

  and `limit_req zone=c4vlogin burst=10 nodelay;` in a `location = /api/v1/auth/login`
  that forwards like the rest.
- **One address.** The app's pages send their changes with the browser's `Origin` header, and
  the server takes a change from a login session only when that origin is `C4V_PUBLIC_URL`'s or
  the host the request came to. Other origins, also other names and ports of the same domain,
  get 403 `Origin not allowed`, and the server logs `cross-origin request refused` with the
  origin. If every save fails like that after a proxy change, `C4V_PUBLIC_URL` does not match
  the address people open.

Each example below is complete for `c4visual.example.com`; replace the name and the certificate
paths.

**Tested:** the Caddy, Traefik and nginx examples run as written, each in front of a
`compose.yaml` stack, and pass the checks of [Check the headers](#check-the-headers), the redirect
from http to https, both sign-ins, MCP sign-in, an upload, git clone and push on `/git`, and an
interview answer streamed unbuffered. The IIS example is untested on a real IIS server.


### Security headers

The server sets these headers on every answer (the app shell, its files, the API, `/mcp` and
`/git`), so the proxy passes them on unchanged:

| Header | Value |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; …` (the company logo gets a stricter one) |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `same-origin` |

The proxy adds only `Strict-Transport-Security` (HSTS): the server sees plain HTTP behind the
proxy, so only the proxy knows that the browser came over HTTPS. Each example below sets
`max-age=31536000` (one year), without `includeSubDomains` or `preload`, which would bind every
other name of the company domain to HTTPS too; add them only if your company's HSTS policy says
so.

Leave every other security header out of the proxy. Hardening snippets and guides add them in
bulk, and each of these does harm here:

- **A second `Content-Security-Policy`.** A browser enforces every policy it receives, so a
  response may only do what all of them allow: a generic `default-src 'self'` without
  `style-src 'unsafe-inline'` breaks the dialogs and menus, one without `img-src data:` the
  process view's subprocess breadcrumbs. Replacing the server's policy instead loses
  `frame-ancestors 'none'` and the logo's stricter policy.
- **`X-Frame-Options`.** The server's `frame-ancestors 'none'` already forbids framing, and
  browsers ignore `X-Frame-Options` when a CSP has `frame-ancestors`; a second header only adds a
  second place to keep right.
- **Another `Referrer-Policy`.** `no-referrer` makes the browser send `Origin: null` with a
  same-origin `POST`, which the MCP endpoint refuses (`403`).
- **`X-Content-Type-Options` again.** Harmless, but the server already sends it; a copy at the
  proxy is one more place to keep in step.

Where these come from, per proxy:

- **Caddy:** a shared snippet such as `(security_headers)` with `header { … }`, pulled in with
  `import`. Depending on `defer`, Caddy sends such a header beside the server's or instead of it;
  either way, keep only the HSTS line.
- **Traefik:** a `headers` middleware with `contentSecurityPolicy`, `frameDeny`,
  `customFrameOptionsValue`, `contentTypeNosniff`, `browserXssFilter` or `referrerPolicy`, often
  attached to the entry point for every router. Give C4visual's router a middleware with only the
  `sts*` options, as below.
- **nginx:** an `include` of a hardening file (the `snippets/security-headers.conf` of many
  guides, H5BP's `h5bp/security/*.conf`) with `add_header X-Frame-Options`,
  `add_header Content-Security-Policy` and the like, often in `nginx.conf`'s `http` block, which
  every `server` inherits. nginx also drops the inherited `add_header` lines in any block that has
  an `add_header` of its own: if you add one inside a `location`, repeat the HSTS line there.
- **IIS:** response headers set for the whole server in IIS Manager (*HTTP Response Headers* at
  the server node) are inherited by the site. Remove them in the site's `web.config` with
  `<remove name="X-Frame-Options" />` (and likewise for a CSP), as the example does for
  `X-Powered-By`.

After the setup, [check the headers](#check-the-headers) through the proxy.

### Caddy

Caddy gets and renews a certificate by itself (or uses yours, below), streams request and
response bodies and has no body limit by default, so it needs nothing special for `/git` or the
streamed answers. Do not add an `encode` directive (it would compress `/git`). `Caddyfile`:

```caddy
c4visual.example.com {
	# With the company's own certificate instead of an automatic one:
	# tls /etc/caddy/tls/c4visual.example.com.crt /etc/caddy/tls/c4visual.example.com.key
	header Strict-Transport-Security "max-age=31536000"
	reverse_proxy 127.0.0.1:3000
}
```

### Traefik

The example is for Traefik 3.6.4 or later. Traefik 3 streams request and response bodies,
passes `text/event-stream` answers on as they arrive and sets no body limit, as long as no
`buffering` or `compress` middleware sits on the router; add neither. Two entry point settings
need changing: Traefik reads a whole request, body included, within 60 seconds by default
(`readTimeout`), too short for a large push, and 3.6.4 to 3.6.6 refuse an encoded slash in the
path by default, which the app's URLs carry (`/api/v1/refs/scenario%2Fsoll-2027/model`).
3.6.7 and later allow it again by default; the `encodedCharacters` lines stay so the example
also runs on 3.6.4 to 3.6.6. On a 3.x release before 3.6.4, drop the two `encodedCharacters`
lines: those releases do not know the setting and refuse to start with it, and they pass
encoded slashes by default. The example assumes Traefik runs on the host (`127.0.0.1:3000` is
C4visual's port there) and reads its routes from a file. The static configuration,
`/etc/traefik/traefik.yml`:

```yaml
entryPoints:
  web:
    address: ":80"
    http:
      redirections:
        entryPoint:
          to: websecure
          scheme: https
  websecure:
    address: ":443"
    http:
      encodedCharacters:
        allowEncodedSlash: true   # /api/v1/refs/scenario%2Fsoll-2027/...
    transport:
      respondingTimeouts:
        readTimeout: 600s         # a whole request, body included: a large push takes minutes

providers:
  file:
    filename: /etc/traefik/c4visual.yml
```

The routes, `/etc/traefik/c4visual.yml`:

```yaml
http:
  routers:
    c4visual:
      rule: Host(`c4visual.example.com`)
      entryPoints: [websecure]
      middlewares: [c4visual-hsts]
      service: c4visual
      tls: {}
  middlewares:
    c4visual-hsts:
      headers:
        # Strict-Transport-Security only: the server sends its other headers itself.
        stsSeconds: 31536000
  services:
    c4visual:
      loadBalancer:
        servers:
          - url: http://127.0.0.1:3000

tls:
  certificates:
    - certFile: /etc/traefik/tls/c4visual.example.com.crt
      keyFile: /etc/traefik/tls/c4visual.example.com.key
```

With Let's Encrypt or the company's ACME server instead of a certificate file, replace `tls: {}`
with `tls: { certResolver: <name> }` and drop the `tls` block at the end. Traefik reloads the
routes file on its own; a change to `traefik.yml` needs a restart.

### nginx

The server marks its streamed answers with `X-Accel-Buffering: no`, so nginx passes them on
unbuffered; `/git` gets its own `location` with buffering, compression and the body limit
switched to fit git. `proxy_http_version 1.1` lets nginx stream a push that git sends in chunks
(with HTTP/1.0 to the server, nginx buffers such a body whatever `proxy_request_buffering` says).
A file in `/etc/nginx/conf.d/` (or a site in `sites-available/`):

```nginx
server {
  listen 80;
  server_name c4visual.example.com;
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  server_name c4visual.example.com;
  ssl_certificate     /etc/nginx/tls/c4visual.example.com.crt;
  ssl_certificate_key /etc/nginx/tls/c4visual.example.com.key;
  add_header Strict-Transport-Security "max-age=31536000" always;

  client_max_body_size 64m;    # at least 2 x C4V_UPLOAD_MAX_MB + 1 MB and 1.4 x C4V_PICTURE_MAX_MB + 1 MB

  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_read_timeout 180s;   # an AI value stream review takes up to two minutes
  }

  location /git/ {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 300s;   # a large first clone takes a while
    client_max_body_size 100m; # at least C4V_GIT_MAX_PUSH_MB
    gzip off;
  }
}
```

Check and load it with `nginx -t && systemctl reload nginx`.

### IIS

IIS 10 on Windows Server forwards with two Microsoft add-ons: **URL Rewrite** 2.1 and
**Application Request Routing (ARR)** 3.0. Install both, then:

1. **Enable the proxy** (server level, an elevated prompt). `responseBufferLimit` 0 passes `/git`
   and the streamed answers on as they arrive; `timeout` allows a large clone or push; the host
   header stays the one the browser sent. These settings apply to every site of this IIS server.
   In IIS Manager (the server node, *Application Request Routing Cache* → *Server Proxy
   Settings*), leave **Include TCP port from client IP** off: `X-Forwarded-For` then names the
   client's address alone.

   ```bat
   %windir%\system32\inetsrv\appcmd.exe set config -section:system.webServer/proxy /enabled:"True" /preserveHostHeader:"True" /responseBufferLimit:"0" /timeout:"00:05:00" /commit:apphost
   ```

2. **Create a site** `c4visual` with an empty folder (for example `C:\inetpub\c4visual`), an
   `https` binding for `c4visual.example.com` with the certificate, and only **Anonymous
   Authentication** enabled: Basic or Windows authentication on the site would take the
   `Authorization` header that git and the API tokens need.

3. **Put this `web.config` into the site's folder.** The rule forwards `{UNENCODED_URL}` (path and
   query exactly as sent) rather than the decoded path, because the app's URLs carry encoded
   slashes (`/api/v1/refs/scenario%2Fsoll-2027/model`); `allowDoubleEscaping` lets such paths
   and a `+` through request filtering. `maxAllowedContentLength` is in bytes: 128 MB covers an
   upload (2 x `C4V_UPLOAD_MAX_MB` + 1 MB) and a push (`C4V_GIT_MAX_PUSH_MB`). Compression is off,
   so `/git` and the streamed answers are not compressed.

   ```xml
   <?xml version="1.0" encoding="UTF-8"?>
   <configuration>
     <system.webServer>
       <rewrite>
         <rules>
           <rule name="C4visual" stopProcessing="true">
             <match url=".*" />
             <action type="Rewrite" url="http://127.0.0.1:3000{UNENCODED_URL}" appendQueryString="false" />
           </rule>
         </rules>
       </rewrite>
       <security>
         <requestFiltering allowDoubleEscaping="true">
           <requestLimits maxAllowedContentLength="134217728" />
         </requestFiltering>
       </security>
       <urlCompression doStaticCompression="false" doDynamicCompression="false" />
       <httpProtocol>
         <customHeaders>
           <remove name="X-Powered-By" />
           <add name="Strict-Transport-Security" value="max-age=31536000" />
         </customHeaders>
       </httpProtocol>
     </system.webServer>
   </configuration>
   ```

4. **Check it:** `https://c4visual.example.com/api/v1/health` answers `{"status":"ok", …}`, and an
   Expert's `git clone https://c4visual.example.com/git/c4visual.git` asks for the API token
   ([Git access](git-and-mirror.md#git-access)).

When C4visual runs in a Linux VM, use the VM's address instead of `127.0.0.1` in the rule, set
`C4V_BIND_ADDRESS=<Docker-host-internal-LAN-IP>` and allow port 3000 only from the IIS server.

### Check the headers

From any machine that reaches the proxy, ask for the app shell's headers:

```sh
curl -sI https://c4visual.example.com/
```

The answer should contain each of these lines exactly once (the CSP is longer than shown), and
no `x-frame-options`:

```text
strict-transport-security: max-age=31536000
content-security-policy: default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; ...
x-content-type-options: nosniff
referrer-policy: same-origin
```

A missing `strict-transport-security` means the proxy does not set it (nginx: an `add_header`
in a `location`, see above); a second `content-security-policy` or an `x-frame-options` comes
from a hardening snippet at the proxy. In PowerShell, call `curl.exe -sI ...` (plain `curl` is
an alias of `Invoke-WebRequest` in Windows PowerShell 5.1).

### The knowledge container's routes

Only with the optional [knowledge container](knowledge-container.md). It asks the server for work below `/internal/knowledge/`, inside the host, and
never through the proxy. Those routes open to its credential only; closing them at the proxy keeps everybody else from even trying. Add to the
example you use:

**Caddy**, before `reverse_proxy`:

```caddy
	respond /internal/* 404
```

**Traefik**, the router's rule in `c4visual.yml`:

```yaml
      rule: Host(`c4visual.example.com`) && !PathPrefix(`/internal/`)
```

**nginx**, beside the other `location` blocks:

```nginx
  location /internal/ {
    return 404;
  }
```

**IIS**, as the first rule in `web.config` (untested on a real IIS server, like the example):

```xml
           <rule name="Knowledge container" stopProcessing="true">
             <match url="^internal/" />
             <action type="CustomResponse" statusCode="404" statusReason="Not Found" statusDescription="Not Found" />
           </rule>
```

Check it from another machine. It must answer 404, and `docker compose logs c4visual` shows no request:

```sh
curl -s -o /dev/null -w '%{http_code}\n' -X POST https://c4visual.example.com/internal/knowledge/jobs/wait
```

**Large files for the container.** Files for knowledge sources go through the proxy and the server to the container, up to 100 MB each. C4visual stores
such a file nowhere, but a proxy may:

- **nginx** refuses it with 413 at the example's limit, and with a higher limit alone it collects the whole file on its own disk first. Set
  `client_max_body_size 110m;` for the server, and add `proxy_request_buffering off;` to `location /`, as `location /git/` has it.
- **Caddy and Traefik** pass it on as it arrives with the examples above.
- **IIS:** the example's limit of 128 MB is enough. We have not checked whether IIS puts the file on its disk for a moment.

Tried with a file of 100 MB through nginx, Caddy and Traefik.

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
([Reverse proxy](#reverse-proxy)), which C4visual also limits itself.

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
it automatically, so the commands of [Install](#install) and [Upgrade](#upgrade) stay as they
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

Beside `compose.yaml`, each release carries Kubernetes reference manifests: a
[kustomize](https://kustomize.io/) base in
[`deploy/kubernetes/base`](../../deploy/kubernetes/base/kustomization.yaml). It runs the same
image with the same settings as the Compose install, and the same single instance. Your install
keeps only an overlay of its own (namespace, hostname, the Secret, storage class, ingress, CA
bundle, resources) that names the base of the release it runs. There is no Helm chart.

| Part | What it is |
|---|---|
| Deployment `c4visual` | The server, **exactly one replica** with the `Recreate` strategy: the old pod stops before the new one starts. Runs as uid and gid 1000 with a read-only root file system, every capability dropped, no privilege escalation and the `RuntimeDefault` seccomp profile; `/tmp` is an `emptyDir`, and the pod's pause process is PID 1 (`shareProcessNamespace`, the `init: true` of `compose.yaml`), which reaps git's processes. Startup and readiness probes on `/api/v1/health`, a liveness probe on the port alone: a database outage takes the pod out of service and never restarts it. Requests 500m CPU and 512 MiB, limited to 2 GiB |
| PersistentVolumeClaim `c4visual-repo` | `ReadWriteOnce`, 5 GiB, mounted at `/data`: the server creates the company repository in `/data/repo` at its first start |
| Service `c4visual` | Port 3000 (`http`) inside the cluster |
| StatefulSet `c4visual-postgres` | PostgreSQL 17, `compose.yaml`'s image by the same digest, as the image's user `postgres` (uid 999) under the same restrictions, its data in the volume claim `data` (10 GiB, `ReadWriteOnce`), stopped with a fast shutdown. A startup probe gives a first start or a crash recovery up to 30 minutes before the liveness probe counts. Requests 250m CPU and 256 MiB, limited to 1 GiB |
| Service `c4visual-postgres` | Headless: the server reaches the database as `c4visual-postgres:5432` |
| NetworkPolicy `c4visual-postgres` | Only the server's pod reaches PostgreSQL (where the cluster's network plugin enforces policies) |
| ConfigMap `c4visual-config` | Every non-secret variable of `compose.yaml`, empty ([`config.env`](../../deploy/kubernetes/base/config.env)); empty counts as unset, as in `.env` |
| Component `knowledge` | **Optional, not in the base:** the knowledge container as a Deployment without a Service, with a NetworkPolicy of its own ([The knowledge container](knowledge-container.md#kubernetes)) |
| Secret `c4visual-secrets` | **Not in the base.** You create it; [`secret.example.yaml`](../../deploy/kubernetes/base/secret.example.yaml) names its keys: `POSTGRES_PASSWORD`, `C4V_SESSION_SECRET`, the local admin's password or hash, and the secrets of OIDC, the mirror, mail and the AI provider. The component `knowledge` needs `C4V_KNOWLEDGE_TOKEN` too |

The base has no namespace, no ingress (installs differ; an example follows) and no
`HorizontalPodAutoscaler`. Every key of the ConfigMap and the Secret is a variable of
[Configuration](../reference/configuration.md) and of `.env.example`, which explain them; the
server reads both as environment variables, and the Deployment builds `DATABASE_URL` from
`POSTGRES_PASSWORD`.

**Exactly one instance.** Staged uploads and the push mirror's status live in the server's memory,
and the repository volume is `ReadWriteOnce`: never scale the Deployment above one replica, add
no autoscaler, and keep `Recreate`. During an upgrade or a restart the app is away for the
seconds the new pod needs. High availability, more than one replica and an external PostgreSQL
are not part of the reference deployment.

**Tested:** CI's job `kubernetes` renders the base with kustomize, validates it with kubeconform
against the schemas of Kubernetes 1.37 (strict: an unknown field fails), and applies it to a
one-node [kind](https://kind.sigs.k8s.io/) cluster (Kubernetes 1.37) in a namespace under the Pod
Security Standard `restricted`, with the image built from the same commit and an overlay like the
one below, a NodePort in place of the ingress. It waits until `/api/v1/health` answers ok, checks
the pod's user and read-only root file system, signs in as the local admin, commits an upload,
clones the repository over `/git` with an API token, restarts the server and clones again (`pnpm
k8s-smoke` runs the same on a machine with Docker). Not covered: an ingress controller and the
ingress example, a storage class other than kind's local path, other Kubernetes versions and
distributions, the backup and restore below, OIDC and the push mirror on Kubernetes.

### What the cluster needs

- Kubernetes with a default StorageClass that provides `ReadWriteOnce` volumes (or name one in
  the overlay), and `kubectl` 1.27 or newer, whose built-in kustomize (`kubectl apply -k`) reads
  the base. The base uses only the stable APIs `v1`, `apps/v1` and `networking.k8s.io/v1`.
- An ingress controller or gateway that terminates TLS and meets the rules of
  [Reverse proxy](#reverse-proxy): `/git` streamed both ways, `text/event-stream` passed on
  unbuffered and uncompressed, request bodies of 64 MB (100 MB on `/git`), 300 seconds between
  two reads, HSTS only.
- The nodes pull `ghcr.io/c4visual/c4visual` and `postgres` (Docker Hub), as in
  [Platforms](#platforms). The sizing of [Sizing](#sizing) applies to the two pods.
- **Room for the database.** Its volume has 10 GiB. That is little when you fill
  [knowledge sources](customization.md#knowledge-sources) up to their limits, and a full volume stops the database. A larger one, for example 20 GiB,
  goes into the overlay **before the first install**: a patch like the one for the storage class below, with the path
  `/spec/volumeClaimTemplates/0/spec/resources/requests/storage`. Kubernetes does not let you change that line in an existing
  StatefulSet: there, enlarge the claim `data-c4visual-postgres-0` itself, if the storage class allows it, and leave the overlay as it is.

### Install on Kubernetes

1. **A namespace** under the Pod Security Standard `restricted`, which both pods meet:

   ```sh
   kubectl create namespace c4visual
   kubectl label namespace c4visual pod-security.kubernetes.io/enforce=restricted
   ```

2. **The Secret.** Write the values into a private env file, `secrets.env`, outside any git
   repository: `POSTGRES_PASSWORD` (letters, digits, `-` and `_`), `C4V_SESSION_SECRET` (at least
   32 characters; generate both as in [Install](#install), step 2) and the local admin's
   `C4V_ADMIN_PASSWORD_HASH`. The hash comes from the image, which asks for the password:

   ```sh
   docker run --rm -it ghcr.io/c4visual/c4visual:<version> node hash-password.mjs
   kubectl create secret generic c4visual-secrets --namespace c4visual --from-env-file=secrets.env
   ```

   A secret manager (Sealed Secrets, External Secrets, SOPS) may create it instead, under the
   same name and keys. A key the Secret leaves out stays unset.

3. **Your overlay**, in a folder of its own (a git repository of the install, without the
   Secret). `kustomization.yaml` names the base of the release you install, by its tag (a
   release tag is never moved), and pins the image's digest from [Verify the image](#verify-the-image):

   ```yaml
   apiVersion: kustomize.config.k8s.io/v1beta1
   kind: Kustomization
   namespace: c4visual
   resources:
     - https://github.com/c4visual/c4visual//deploy/kubernetes/base?ref=v<version>
     - ingress.yaml
   images:
     - name: ghcr.io/c4visual/c4visual
       digest: sha256:<digest>       # the release's IMAGE-DIGEST
   configMapGenerator:
     - name: c4visual-config
       behavior: merge               # the base's ConfigMap with these values
       literals:
         - C4V_PUBLIC_URL=https://c4visual.example.com
         - C4V_ADMIN_USERNAME=admin
     - name: company-ca              # only with a company CA, see c4visual-patch.yaml
       files:
         - company-ca.pem
   patches:
     - path: c4visual-patch.yaml
     # The storage class of both volumes (leave out for the cluster's default).
     - target:
         kind: PersistentVolumeClaim
         name: c4visual-repo
       patch: |-
         - op: add
           path: /spec/storageClassName
           value: fast-ssd
     - target:
         kind: StatefulSet
         name: c4visual-postgres
       patch: |-
         - op: add
           path: /spec/volumeClaimTemplates/0/spec/storageClassName
           value: fast-ssd
   ```

   Without network access to GitHub, copy `deploy/kubernetes/base` of the release tag's checkout
   beside the overlay and name it as `../base` instead. Every other variable goes into the
   `literals` the same way (OIDC: [Sign-in and roles](sign-in.md); `C4V_TRUST_PROXY`: the
   ingress controller's pod range). `c4visual-patch.yaml` gives the server's Node connections
   (identity provider, AI provider, mail server) the company CA that signed their certificates,
   and other resources; leave out what you do not need. The push mirror runs git, which does not
   read `NODE_EXTRA_CA_CERTS`: for a git host behind the company CA also put
   `C4V_MIRROR_CA_FILE=/etc/c4visual/ca/company-ca.pem` (the same mounted file) into `literals`:

   ```yaml
   apiVersion: apps/v1
   kind: Deployment
   metadata:
     name: c4visual
   spec:
     template:
       spec:
         containers:
           - name: c4visual
             env:
               - name: NODE_EXTRA_CA_CERTS
                 value: /etc/c4visual/ca/company-ca.pem
             volumeMounts:
               - name: company-ca
                 mountPath: /etc/c4visual/ca
                 readOnly: true
             resources:
               requests:
                 cpu: "1"
                 memory: 1Gi
               limits:
                 memory: 3Gi
         volumes:
           - name: company-ca
             configMap:
               name: company-ca
   ```

   A file a variable names inside the container, such as `C4V_BRAND_LOGO_FILE` or
   `C4V_MIRROR_TOKEN_FILE`, is mounted the same way: from a ConfigMap, or from a Secret of its own
   for a token, with the path in `literals`.

4. **The ingress**, `ingress.yaml`. An example for [Traefik](#traefik) 3 as the ingress
   controller (k3s ships it), whose `websecure` entry point carries the `readTimeout` and
   `encodedCharacters` settings of the Traefik section above, with an HSTS middleware and the
   certificate in the TLS Secret `c4visual-tls`. The entry point settings are not part of the
   ingress: they belong to Traefik's own installation.

   On k3s, Traefik's static configuration comes from a `HelmChartConfig` in `kube-system` (drop
   the second line before Traefik 3.6.4, as above); with Traefik's Helm chart elsewhere, put the
   same two lines into its values:

   ```yaml
   apiVersion: helm.cattle.io/v1
   kind: HelmChartConfig
   metadata:
     name: traefik
     namespace: kube-system
   spec:
     valuesContent: |-
       additionalArguments:
         - "--entryPoints.websecure.transport.respondingTimeouts.readTimeout=600s"
         - "--entryPoints.websecure.http.encodedCharacters.allowEncodedSlash=true"
   ```

   The ingress:

   ```yaml
   apiVersion: networking.k8s.io/v1
   kind: Ingress
   metadata:
     name: c4visual
     annotations:
       traefik.ingress.kubernetes.io/router.entrypoints: websecure
       traefik.ingress.kubernetes.io/router.middlewares: c4visual-hsts@kubernetescrd
   spec:
     ingressClassName: traefik
     tls:
       - hosts:
           - c4visual.example.com
         secretName: c4visual-tls
     rules:
       - host: c4visual.example.com
         http:
           paths:
             - path: /
               pathType: Prefix
               backend:
                 service:
                   name: c4visual
                   port:
                     name: http
   ---
   # Strict-Transport-Security only: the server sends its other headers itself.
   apiVersion: traefik.io/v1alpha1
   kind: Middleware
   metadata:
     name: hsts
   spec:
     headers:
       stsSeconds: 31536000
   ```

   Traefik streams `/git` and the streamed answers by itself; add no `buffering` or `compress`
   middleware. Another controller or a Gateway API route needs its own settings for the same
   rules ([Reverse proxy](#reverse-proxy)); with an NGINX-based one, request and response
   buffering off on `/git`, a body limit of at least 100 MB and read and send timeouts of 300
   seconds. The example is not part of the smoke test.

5. **Apply and check:**

   ```sh
   kubectl apply -k .
   kubectl --namespace c4visual rollout status statefulset/c4visual-postgres
   kubectl --namespace c4visual rollout status deployment/c4visual
   kubectl --namespace c4visual port-forward service/c4visual 3000:3000   # in a second terminal:
   curl http://127.0.0.1:3000/api/v1/health                                # {"status":"ok", ...}
   ```

   Then continue with [Install](#install), step 7: the first login at `C4V_PUBLIC_URL`.

### Run it on Kubernetes

- **Logs:** `kubectl --namespace c4visual logs deployment/c4visual` (and `statefulset/c4visual-postgres`).
- **A changed Secret** reaches the server at its next start: `kubectl --namespace c4visual
  rollout restart deployment/c4visual`. A changed ConfigMap value restarts it by itself (the
  ConfigMap's name changes with its content).
- **Hash a password or run a command** in the running server:
  `kubectl --namespace c4visual exec -it deployment/c4visual -- node hash-password.mjs`.
- **Backup:** the same matching pair as in [Backup and restore](backup.md): with the server
  scaled to zero, a one-off pod of the C4visual image that mounts `c4visual-repo` read-only at
  `/data` writes the bundle, and the PostgreSQL pod the dump; then scale back to one. The pod
  below, `backup-pod.yaml`, meets the Pod Security Standard `restricted` like the base:

  ```yaml
  apiVersion: v1
  kind: Pod
  metadata:
    name: c4visual-backup
    namespace: c4visual
  spec:
    restartPolicy: Never
    securityContext:
      runAsNonRoot: true
      runAsUser: 1000
      runAsGroup: 1000
      seccompProfile:
        type: RuntimeDefault
    containers:
      - name: backup
        image: ghcr.io/c4visual/c4visual:<version>   # the server's image, with its digest
        command: ["sleep", "3600"]
        securityContext:
          allowPrivilegeEscalation: false
          readOnlyRootFilesystem: true
          capabilities:
            drop: ["ALL"]
        volumeMounts:
          - name: repo
            mountPath: /data
            readOnly: true
    volumes:
      - name: repo
        persistentVolumeClaim:
          claimName: c4visual-repo
          readOnly: true
  ```

  ```sh
  kubectl --namespace c4visual scale deployment/c4visual --replicas 0
  kubectl apply -f backup-pod.yaml
  kubectl --namespace c4visual wait --for=condition=Ready pod/c4visual-backup
  kubectl --namespace c4visual exec c4visual-backup -- git -C /data/repo bundle create - --all > c4visual-repo.bundle
  kubectl --namespace c4visual exec statefulset/c4visual-postgres -- pg_dump -U c4visual -d c4visual -Fc > c4visual-db.dump
  kubectl --namespace c4visual delete pod c4visual-backup
  kubectl --namespace c4visual scale deployment/c4visual --replicas 1
  ```

  The guide's restore works the same way. Both are untested on Kubernetes; try a restore once
  before you rely on them.

### Upgrade on Kubernetes

An upgrade is the base of the new release. Read its release notes and take a backup as in
[Upgrade](#upgrade), then change `?ref=v<version>` (or your copy of the base) and the image's
digest in the overlay, compare the new base's `config.env` and `secret.example.yaml` with your
overlay and Secret for new variables, and apply it. With the [knowledge container](knowledge-container.md#kubernetes), change the
`?ref=` of its component and the digest of its image in the same step: another version than the server's gets no work.

```sh
kubectl apply -k .
kubectl --namespace c4visual rollout status deployment/c4visual
```

The old pod stops before the new one starts (`Recreate`); the server migrates the database at
startup. The release notes name every change to the base in its changelog entry. A new
PostgreSQL major changes the StatefulSet's image and needs the dump and restore of
[Upgrade](#upgrade), into a new volume.

## Upgrade

On Kubernetes, the steps are those of [Upgrade on Kubernetes](#upgrade-on-kubernetes); read the
release notes the same way. With the [knowledge container](knowledge-container.md#upgrade-both-together) switched on, the steps below take
both images; without it there is nothing to do for it.

Before you upgrade, read the new release's entry in the [changelog](changelog.md): it names the
steps an upgrade needs, such as a setting to change before the new version starts. From the
release after 0.3.4 on, each entry opens with `Upgrade notes`, four lines that say whether the
database schema migrates, whether the PostgreSQL image changes, which configuration changes and
which manual steps there are (`unchanged` and `none` are written out). Read them for every
release you skip over, too.

**You may skip releases.** The server applies all pending database migrations in order, whatever version
you come from. An upgrade in one step is tested from version 0.4.0 on: each release starts on the data of
the last release of every minor version since then. From an older version it works the same way but is not
tested, so take the backup of step 1 and, if you can, try the upgrade on a restored copy first.

1. Read the release notes and **take a backup** ([Backup and restore](backup.md#take-a-backup)). Database migrations only go forward; a
   rollback means going back to the old release first (check out its tag, set the old `C4V_IMAGE`, and the old
      `C4V_KNOWLEDGE_IMAGE` if `.env` has one; built from source: set the old `C4V_VERSION` and build again) and then restoring that backup. An older version refuses to start on a database that a
   newer version migrated: with `restart: unless-stopped` its container then restarts in a loop,
   and `docker compose logs c4visual` shows `startup failed` with `The database was migrated by a
   newer C4visual than this build`. Start the newer version again, or restore the backup.
2. Get the new release, set `C4V_IMAGE` in `.env` to its version
   (`ghcr.io/c4visual/c4visual:<new version>`), and `C4V_KNOWLEDGE_IMAGE` too if it is set there, pull its image and
   [verify](#verify-the-image) it, then start it:

   ```sh
   git fetch --tags
   git checkout <new release tag>
   docker compose pull
   docker compose up -d
   ```

   Built [from source](#build-the-image-from-source): set `C4V_VERSION` in `.env` to the new
   version (or its tag) and rebuild instead of pulling; the build command stamps the new commit.
   A `C4V_COMMIT` line in `.env` has no effect; you can delete it. With the knowledge container, build
   [both images](knowledge-container.md#build-both-from-source).

   ```sh
   docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)
   docker compose up -d
   ```

   The server applies pending database migrations at startup and recompiles
   cached models with the new engine on first access. Compare `.env.example` with your `.env` for
   new variables.

   Your own Compose settings (resource limits, the company CA, the AI key file, the mirror token)
   belong in the one `compose.override.yaml` next to `compose.yaml`, which `docker compose up -d`
   reads by itself. An install that was started with extra files (`-f compose.ai.yaml`,
   `-f compose.mirror.yaml`) loses their mounts with the plain command, and the server then
   refuses to start: move their lines into `compose.override.yaml` before you upgrade.
3. Check `docker compose ps` and `docker compose logs c4visual`. The `server ready` line,
   public `/api/v1/health` and account menu’s About dialog identify the same running version and
   full commit; MCP initialization reports that version. A development image reads `<root version>-dev+<12 commit digits>`;
   an unstamped build explicitly reads `dev+unknown` and reports a null commit. Old images (and a
   source build's cache) stay on the disk until `docker image prune` (and `docker builder prune`)
   remove them.
4. Then update the `c4visual` command line and the VS Code extension to the same release
   ([Expert tools](../model/expert-tools.md)). The server comes first: newer tools may accept files
   that an older server still refuses.

**Your architecture files.** An upgrade never rewrites the `.c4v`, `.bpmn` and `.md` files in the git
repository. A workspace that compiles keeps compiling with later releases; a release that changes
the language says so in its release notes, and a breaking change comes with a new major version
of the language and a migration note for existing files (the
[compatibility promise](../reference/language-specification.md) of the language reference).

**How often.** Upgrade to each release, at least once a month, and within a week of a release
that names a security fix ([security policy](../../SECURITY.md): only the latest release gets
fixes). The base images are pinned by digest: the Dockerfile's Node 24 image
(`node:24-trixie-slim@sha256:…`) and `compose.yaml`'s PostgreSQL 17 image
(`postgres:17@sha256:…`). Nothing in your install changes between upgrades. When Debian, Node or
PostgreSQL publish fixes, Dependabot proposes the new digests to the project within a week, and a
weekly rebuild scans the image for known vulnerabilities (Trivy); the next release brings the
fixes. An image built from source can take Debian's security updates between releases: once a
month, rebuild it without the layer cache, so the image applies them to the runtime base
packages, as well as reinstalling git and its certificates. This includes fixes published before
the upstream Node image is rebuilt:

```sh
docker compose -f compose.yaml -f compose.build.yaml build --no-cache --build-arg C4V_COMMIT=$(git rev-parse HEAD) c4visual
docker compose up -d
```

A new Node major comes with C4visual itself: a newer release changes the Dockerfile, and the
upgrade above applies it.

**PostgreSQL major versions** (e.g. 17 → 18) need a dump and restore: back up, change the image
in `compose.yaml` (tag and digest; `docker buildx imagetools inspect postgres:18` prints the
digest), then [restore](backup.md#restore) into the new, empty volume.
