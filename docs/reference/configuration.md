# Configuration

<p class="lead">Every environment variable of C4visual, with its default and what it does, and the settings kept in the workspace.</p>

C4visual reads its configuration from the environment at startup. With the reference
`compose.yaml`, you write the variables into a file `.env` beside it; the
[`.env.example`](../../.env.example) in the repository is the commented template. On Kubernetes,
the same variables go into the ConfigMap `c4visual-config` and the Secret `c4visual-secrets` of
the reference manifests ([Kubernetes](../operate/kubernetes.md)). How to install:
[Install C4visual](../operate/install.md).

## How the values work

- **Empty is unset.** `C4V_LOG_LEVEL=` means the default applies.
- **A restart applies a change:** `docker compose up -d` after editing `.env`; on Kubernetes,
  `kubectl apply -k` restarts the server for a changed ConfigMap, and a changed Secret needs
  `kubectl rollout restart deployment/c4visual`.
- **A wrong value stops the server** at startup, with a message that names the variable. It never
  starts with a setting it could not read.
- **Secrets** (passwords, `C4V_SESSION_SECRET`) contain no spaces or quotes. Generate one with
  `openssl rand -base64 48 | tr -d '/+='`.
- **A `$` needs single quotes.** Compose replaces `$NAME` in an unquoted or double-quoted value,
  by nothing when `NAME` is unset. A value with a `$`, such as a password, also inside
  `C4V_SMTP_URL` or `C4V_MIRROR_PROXY`, goes in single quotes, which Compose takes literally:
  `C4V_ADMIN_PASSWORD='…'`.
- **`_FILE` variables** name a file *inside the container* that holds the secret, such as a
  Docker secret you mount with a Compose override. Set the value or its file, never both.
- **Keep `.env` private.** It holds secrets; git ignores it.

- **Settings of the workspace** are no variables: they stand in `c4visual.json`
  ([below](#settings-in-the-workspace)).

## Required

| Variable | What it is |
|---|---|
| `C4V_PUBLIC_URL` | The address users open, through your reverse proxy, without a path, query or fragment: `https://c4visual.example.com` (C4visual refuses to start otherwise; a trailing `/` is fine). With `https`, the session cookie is `Secure`. The sign-in's redirect addresses, the MCP endpoint (`<C4V_PUBLIC_URL>/mcp`) and the links in mails start with it. |
| `POSTGRES_PASSWORD` | The password of the PostgreSQL user `c4visual`, set when the database volume is created. Letters, digits, `-` and `_`. Changing it later needs `ALTER USER` in the database. |
| `C4V_SESSION_SECRET` | Signs the session cookie: at least 32 characters. Changing it signs everyone out. |

## Image and port

| Variable | Default | What it does |
|---|---|---|
| `C4V_IMAGE` | `ghcr.io/c4visual/c4visual:<version>` | The image to run. The default is the released image of the version the `compose.yaml` belongs to; set the version you install, or `c4visual:local` for an image built from your checkout with `compose.build.yaml` ([Build the image from source](../operate/install.md#build-the-image-from-source)). |
| `C4V_VERSION` | `dev` | The version an image built from your checkout reports: for a release tag, its version or tag. A build argument of `compose.build.yaml`, not a runtime setting; a released image carries its own. |
| `C4V_COMMIT` | – | The commit an image built from your checkout reports. Never in `.env`: the build command passes it, `docker compose -f compose.yaml -f compose.build.yaml build --build-arg C4V_COMMIT=$(git rev-parse HEAD)`. A released image carries its own. |
| `C4V_BIND_ADDRESS` | `127.0.0.1` | The host address Docker publishes the server on. Keep `127.0.0.1` when the reverse proxy runs on the same host. |
| `C4V_HTTP_PORT` | `3000` | The host port Docker publishes the server on. |

## Logging and the reverse proxy

| Variable | Default | What it does |
|---|---|---|
| `C4V_LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` or `silent`. |
| `C4V_TRUST_PROXY` | empty | Your reverse proxy's addresses or CIDR ranges, comma-separated, as the container sees them. Only these may name the browser's address (`X-Forwarded-For`). The request log then shows the browser, and the sign-in limit of the password sign-ins (the local admin and the local accounts) counts per browser instead of for the whole install. |

## Sessions, uploads and compiling

| Variable | Default | What it does |
|---|---|---|
| `C4V_SESSION_TTL_HOURS` | `12` | How long a session lasts from sign-in, in hours (at most 720). |
| `C4V_UPLOAD_MAX_MB` | `20` | The largest upload: the uncompressed size of its `.c4v`, `.bpmn` and `c4visual.json` files and the `.md` texts of its documents, in MB (1–200). It also limits each Word file and each spreadsheet somebody brings in. The reverse proxy must allow request bodies of twice this plus 1 MB. |
| `C4V_UPLOAD_MAX_FILES` | `2000` | The most files or zip entries in one upload (1–100000). |
| `C4V_PICTURE_MAX_MB` | `10` | The largest picture of a document, in MB (1–50). The reverse proxy must allow request bodies of 1.4 times this plus 1 MB, which the default of `C4V_UPLOAD_MAX_MB` covers. |
| `C4V_DOCUMENT_PICTURES_MAX_MB` | `2000` | What the pictures of all documents may take together in the database, in MB (1–3500). A new picture over it is refused; stored ones stay. |
| `C4V_KNOWLEDGE_MAX_PAGES` | `20000` | The most pages one state of a knowledge source may have (1–20000). Reading a site stops there, and what was read can be used as incomplete; a file that no longer fits is not read at all. |
| `C4V_KNOWLEDGE_TEXT_MAX_MB` | `250` | What the texts of all knowledge sources may take together, in MB (1–250), a new state that is being prepared included. |
| `C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB` | `1000` | What the pictures of one state of a source may take together, in MB (1–1000). |
| `C4V_KNOWLEDGE_PICTURES_MAX_MB` | `3000` | What the pictures of all knowledge sources may take together in the database, in MB (1–3000), apart from the pictures of documents. |
| `C4V_KNOWLEDGE_FILE_MAX_MB` | `100` | The largest file somebody may bring into a knowledge source, in MB (1–200). The reverse proxy must allow request bodies of this size. The highest value is reckoned, not measured: a file has to fit into a part of `C4V_KNOWLEDGE_MEMORY`, so raise that with it. |
| `C4V_KNOWLEDGE_FILES_MAX` | `200` | The most files one knowledge source may hold (1–1000), those that stay with a new edition included. Each new one is sent and read on its own, one after the other. |
| `C4V_KNOWLEDGE_ZIP_MAX_FILES` | `50000` | The most files in one zip of web pages (1–200000), checked before anything is unpacked. |
| `C4V_KNOWLEDGE_ZIP_MAX_MB` | `1024` | What a zip, PowerPoint or Word file may hold once it is unpacked, in MB (1–4096). |
| `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` | `100` | The largest file with the tables and columns of a system, in MB as it is sent (1–250). The reverse proxy must allow request bodies of this size. A CSV packed with gzip is about a sixth to a tenth of the plain one. |
| `C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS` | `1000000` | The most columns one such list may have (1–3000000). One with more is refused as a whole. A workbook ends at 200,000 (`.xlsx`, `.xls`) or 50,000 (`.ods`), whatever is set here. |
| `C4V_KNOWLEDGE_MEANING` | `true` | Whether the search in the knowledge base also goes by meaning, so that a German question finds an English page. A small model in the [knowledge container](#knowledge-container) does that; nothing leaves the install. `false`, or no container: by words only. |
| `C4V_COMPILE_WORKERS` | CPUs − 1, 1 to 4 | Worker threads that compile workspaces (1–32). Each keeps a compiler in memory. A `cpus:` limit of the container counts. |
| `C4V_COMPILE_WORKER_MEMORY_MB` | none | Each compile worker's memory limit in MB (64–65536). A compile that needs more fails alone, instead of the whole server. Keep workers × limit below the container's memory, with room for the import worker beside them ([Sizing](../operate/install.md#sizing)). |
| `C4V_COMPILE_CACHE_KEEP` | `100` | How many compiled versions the cache in PostgreSQL keeps (0–100000). Versions that branches and tags point to are always kept. |
| `C4V_COMPILE_CACHE_MAX_AGE_DAYS` | `7` | Compiled versions younger than this are kept too (0–3650; `0`: no age rule). |

## Git access and MCP sign-in

| Variable | Default | What it does |
|---|---|---|
| `C4V_GIT_HTTP` | on | `false` turns off git clone and push at `<C4V_PUBLIC_URL>/git/c4visual.git`. |
| `C4V_GIT_MAX_PUSH_MB` | `100` | The largest pack one push may send, in MB (1–10240). The reverse proxy must allow request bodies of this size on `/git`. |
| `C4V_MCP_OAUTH` | on | `false` turns off sign-in with the company login for MCP clients; API tokens keep working. |

More: [Git, VS Code and the mirror](../operate/git-and-mirror.md),
[MCP sign-in](../operate/install.md#mcp-sign-in).

## Audit log

| Variable | Default | What it does |
|---|---|---|
| `C4V_AUDIT_RETENTION_DAYS` | `365` | Days the audit log keeps an event (0–3650; `0`: forever). Older events are deleted at startup and daily. Agree on it with your works council. |

## Sign-in

### Local admin

The local admin is for the first setup and as break-glass access. Leave all three empty to turn it
off.

| Variable | Default | What it does |
|---|---|---|
| `C4V_ADMIN_USERNAME` | `admin` in `.env.example` | The local admin's user name. Changing or removing it ends the old admin's sessions at the next start. |
| `C4V_ADMIN_PASSWORD_HASH` | empty | The password's hash (recommended): `docker compose run --rm --no-deps c4visual node hash-password.mjs` makes it. |
| `C4V_ADMIN_PASSWORD` | empty | The password itself, at least 12 characters. Set this or the hash, not both. |

### Local accounts

| Variable | Default | What it does |
|---|---|---|
| `C4V_LOCAL_ACCOUNTS` | `auto` | Accounts admins create in the app for people without a company login. `auto`: on while no company login is configured. `true`: on, also beside it. `false`: off. A public demo (`C4V_PUBLIC_DEMO=true`) never has them, whatever the value. |

### Company login (OpenID Connect)

Empty `C4V_OIDC_PROVIDER` turns the company login off. Step-by-step setup for Entra ID, Keycloak
and AD FS: [Sign-in](../operate/sign-in.md#connect-the-identity-provider).

| Variable | Default | What it does |
|---|---|---|
| `C4V_OIDC_PROVIDER` | empty | `entra-id` (Microsoft Entra ID) or `generic` (Keycloak, AD FS, any OpenID Connect provider). |
| `C4V_OIDC_ENTRA_TENANT_ID` | – | `entra-id`: the directory (tenant) ID, a GUID. |
| `C4V_OIDC_ISSUER` | – | `generic`: the issuer exactly as in its `/.well-known/openid-configuration`, `https` only. With `entra-id`, for a national cloud instead of the tenant ID. |
| `C4V_OIDC_CLIENT_ID` | – | The client (application) ID. Required with a provider. |
| `C4V_OIDC_CLIENT_SECRET` | empty | The client secret; empty for a public client. Entra ID secrets expire: renew them in time. |
| `C4V_OIDC_REDIRECT_URL` | `<C4V_PUBLIC_URL>/api/v1/auth/oidc/callback` | The redirect address registered at the provider. |
| `C4V_OIDC_POST_LOGOUT_REDIRECT_URL` | `<C4V_PUBLIC_URL>/login?signedOut=true` | Where the provider sends the browser after signing out. |
| `C4V_OIDC_SCOPES` | `openid profile email` | Space- or comma-separated; must include `openid`. |
| `C4V_OIDC_GROUPS_CLAIM` | `groups` | The claim with the user's groups or app roles, matched against the role mappings. A dotted path reaches a nested claim: `realm_access.roles` for Keycloak's realm roles. |
| `NODE_EXTRA_CA_CERTS` | – | A PEM file inside the container with your company's CA, trusted beside the public ones for the server's own connections: the identity provider, the mail server and the AI provider, also behind a TLS-inspecting proxy. Not for the push mirror (`C4V_MIRROR_CA_FILE`). The [knowledge container](../operate/knowledge-container.md#read-a-wiki-on-the-internet) needs it on its own service when a proxy inspects its connections. See [an internal CA](../operate/sign-in.md#idp-with-an-internal-ca) and [a TLS-inspecting proxy](../operate/install.md#behind-a-tls-inspecting-proxy). |

## AI assistant

The AI assistant (the interview, and the AI review of a value stream with its draft proposals) is
off until an admin turns it on in the app. Before you set a key:
[AI assistant](../operate/ai-assistant.md).

| Variable | Default | What it does |
|---|---|---|
| `ANTHROPIC_API_KEY` | empty | The provider key. |
| `ANTHROPIC_API_KEY_FILE` | empty | Or the file inside the container that holds it. Set one of the two. |
| `C4V_AI_MODEL` | `claude-opus-5-6` | The model of a new install. The install stores it at the first start and keeps it over upgrades; after that the setting „Model“ in the app counts. [What the default model asks for](../operate/ai-assistant.md#what-the-default-model-asks-for) |

## Push mirror

A copy of the company repository in your own git host, pushed after each change. It runs only
with both a URL and a token. Read [Push mirror](../operate/git-and-mirror.md#push-mirror) first:
whoever reads the mirror sees the whole architecture.

| Variable | Default | What it does |
|---|---|---|
| `C4V_MIRROR_URL` | empty | The repository's `https` address, without a user name or password. |
| `C4V_MIRROR_TOKEN` | empty | An access token with write access to that repository, force pushes allowed. |
| `C4V_MIRROR_TOKEN_FILE` | empty | Or the file inside the container that holds it. |
| `C4V_MIRROR_USERNAME` | `x-access-token` | The user name sent with the token; GitHub, GitLab and Azure DevOps accept the default. |
| `C4V_MIRROR_CA_FILE` | the image's public CAs | A PEM file inside the container with the CA of your git host's certificate. |
| `C4V_MIRROR_PROXY` | none | An outbound HTTP proxy for the mirror: `http://[user[:password]@]host[:port]`. `HTTPS_PROXY` and `NO_PROXY` are not used. |

## Email notifications

Off unless both the SMTP server and the sender are set. What is sent to whom: [Email
notifications](../operate/email-notifications.md).

| Variable | Default | What it does |
|---|---|---|
| `C4V_SMTP_URL` | empty | `smtp://[user:password@]host[:port]` (STARTTLS, port 587) or `smtps://…` (TLS, port 465). Percent-encode special characters. |
| `C4V_SMTP_URL_FILE` | empty | Or the file inside the container that holds it. |
| `C4V_MAIL_FROM` | empty | The sender: `C4visual <c4visual@example.com>`. Your SMTP server must be allowed to send for it. |

## Company branding

Each value is checked at startup. Details: [Customising](../operate/customization.md#company-branding).

| Variable | Default | What it does |
|---|---|---|
| `C4V_BRAND_NAME` | none | The company name in the sidebar, the browser tab and on the sign-in page: one line, at most 80 characters. |
| `C4V_BRAND_LOGO_FILE` | the C4visual mark | An SVG or PNG file inside the container, at most 200 KB. |
| `C4V_BRAND_ACCENT` | the C4visual blue | The accent colour as `"#rrggbb"`, in quotes. It must reach a contrast of 4.5:1 against the light surfaces. |

## Public demo

Leave these empty in an install for your company. Details: [Public
demo](../operate/public-demo.md).

| Variable | Default | What it does |
|---|---|---|
| `C4V_PUBLIC_DEMO` | `false` | `true`: anyone who opens the address reads the demo company without signing in and changes nothing. Refuses to start together with a company login, a mirror, an AI key, mail, local accounts, git access, MCP sign-in or the credential of the knowledge container. |
| `C4V_PUBLIC_DEMO_ADMIN_LOGIN` | `false` | `true`: the local admin may sign in, to load the demo company. Empty it again afterwards. |
| `C4V_PUBLIC_DEMO_NOINDEX` | `true` | `false`: search engines may index the demo. |
| `C4V_PUBLIC_DEMO_IMPRINT_URL` | – | The operator's Impressum (legal notice), linked from the demo's banner: an http(s) URL or a path starting with `/`. Only with `C4V_PUBLIC_DEMO=true`. |
| `C4V_PUBLIC_DEMO_PRIVACY_URL` | – | The operator's privacy notice, linked from the demo's banner, like `C4V_PUBLIC_DEMO_IMPRINT_URL`. |
| `C4V_PUBLIC_DEMO_OTHER_LANGUAGE_URL` | – | Where the demo runs in the other language, as an install of its own: an http(s) URL, linked from the banner as „Demo in English“ or „Demo auf Deutsch“. Only with `C4V_PUBLIC_DEMO=true`. |

## Knowledge container

An optional second container reads documentation about your systems from outside
([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)). Leave everything here empty without it: its image is
then not pulled, nothing of it runs and nothing new leaves the install. The guide:
[The knowledge container](../operate/knowledge-container.md).

| Variable | Default | What it does |
|---|---|---|
| `COMPOSE_PROFILES` | empty | `knowledge` switches the container on. Docker Compose reads this variable itself. |
| `C4V_KNOWLEDGE_TOKEN` | empty | The credential with which the container asks the server for work, the same for both: at least 32 characters. It opens only the container's own routes. With the search by meaning these give out texts of documents and knowledge sources and the questions people ask, so guard it like a password. Without it the server gives no work, and both logs and the page **Administration → Knowledge container** say so. Refused in a [public demo](#public-demo). |
| `C4V_KNOWLEDGE_TOKEN_FILE` | empty | Or the file inside both containers that holds it. |
| `C4V_KNOWLEDGE_IMAGE` | `ghcr.io/c4visual/c4visual-knowledge:<version>` | The image, always of the server's version: another version gets no work. |
| `C4V_KNOWLEDGE_MEMORY` | `2g` | The most memory the container may use. Below 1.5 GB there is no search by meaning; `1g` is enough for reading alone. |
| `C4V_KNOWLEDGE_CPUS` | `2` | The most processors it may use, not more than the host has. |
| `C4V_KNOWLEDGE_HOSTS` | empty | The hosts whose pages the container may read on the internet, separated by commas: exact names without `https://`, path or `*`, with a port when it is not 443 (`wiki.example.com, images.example.com:8443`). The same value for both containers; the container goes by its own. Empty: nothing on the internet is read. A name with other letters is written as `xn--…`. See [Read a wiki on the internet](../operate/knowledge-container.md#read-a-wiki-on-the-internet). |
| `C4V_KNOWLEDGE_CONTACT` | empty | Read by the container alone: a mail or web address that goes out with every request to a site, so that its operator can reach you. |
| `C4V_KNOWLEDGE_PROXY` | empty | Read by the container alone: `http://[user:password@]host[:port]`, the way to the internet over your proxy. The proxy has to refuse private addresses then. |
| `C4V_KNOWLEDGE_SERVER_URL` | `http://c4visual:3000` | Read by the container alone: the server's address as the container reaches it. `compose.yaml` sets it; set it yourself where you start the two containers one by one. |

## Set by the image

`compose.yaml` and the image set these; keep them as they are.

| Variable | Value in the image | What it is |
|---|---|---|
| `C4V_HOST` | `0.0.0.0` | The address the server listens on inside the container |
| `C4V_PORT` | `3000` | The port the server listens on inside the container |
| `C4V_REPO_PATH` | `/data/repo` | The company repository, on the `repo` volume |
| `C4V_WEB_DIR` | `/app/web` | The web app's files |
| `C4V_DEMO_DIR` | `/app/demo/demo-company-layer` | The demo company |
| `DATABASE_URL` | the `postgres` service | The PostgreSQL connection, `postgres://…` |
| `NODE_ENV` | `production` | Node's mode |
| `C4V_QUICKSTART_LOGINS` | only in the quick start | The file the quick start writes its logins to ([Try it in 5 minutes](../getting-started/quick-start.md)) |

## Settings in the workspace

These settings are about your architecture, not about the server. They stand in the file `c4visual.json` at
the top of the company repository, so the app, the command line and VS Code read the same ones. Experts change
the file in the editor or over git; a change applies with its commit, without a restart. The rules in full:
[language specification §3](language-specification.md#3-files-and-workspace-layout).

| Setting | Default | What it does |
|---|---|---|
| `dslVersion` | required: `"0"` | The version of the file format. Leave it as it is. |
| `defaultLocale` | none; the app then falls back to German | The workspace's language, `"de"` or `"en"` ([Languages](../operate/customization.md#languages)). |
| `currency` | `"EUR"` | The currency of the yearly costs, as three letters such as `"CHF"`. |
| `fiscalYearStart` | `1` | The month your fiscal year starts in, from `1` (January) to `12`. |
| `workInstructionWarnings` | `"automatic"` for every department | Which departments get a warning when a process on a value stream has no work instruction: `"automatic"`, `"always"` or `"never"`. Admins set it in the app, see [Warnings about missing work instructions](../operate/customization.md#warnings-about-missing-work-instructions). |

```json
{
  "dslVersion": "0",
  "defaultLocale": "de",
  "currency": "CHF",
  "fiscalYearStart": 4,
  "workInstructionWarnings": {
    "company": "automatic",
    "departments": { "vertrieb": "never", "service": "always" }
  }
}
```

`departments` names each department by its id, the name of its folder. Except for `dslVersion`, a value that is
wrong or missing means the default, without an error.
