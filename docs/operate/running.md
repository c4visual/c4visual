# Running C4visual

<p class="lead">Run C4visual day to day: logs, health, compiling and hardening, API tokens, MCP clients, the audit log and requests about personal data.</p>

The install and upgrades are in [Install C4visual](install.md), backups in [Backup and
restore](backup.md), git access and the push mirror in [Git access, VS Code and the push
mirror](git-and-mirror.md), sign-in, roles and leavers in [Sign-in and roles](sign-in.md).

Labels in `„…“` are quoted as the English interface shows them, with the German one beside it.

## Operations

### Logs

- `docker compose logs -f c4visual` shows the server's log, one JSON object per line (pino). The
  level comes from `C4V_LOG_LEVEL` (`fatal`, `error`, `warn`, `info` (the default), `debug`,
  `trace` or `silent`).
- Logs carry user ids, never names, passwords, tokens or model content. Each request's
  `remoteAddress` is the connecting address: behind the reverse proxy the proxy's, unless
  `C4V_TRUST_PROXY` names it ([Reverse proxy](reverse-proxy.md)).
- A [report of a reader](#in-a-report-of-a-reader) leaves no request line. One that was refused or failed is logged as `refused`
  with the route and the status, without a person or an address.
- Worth an alert: `audit record failed` (error: an audit event could not be stored, the change it
  records stands), `mirror push failed` (warn: see [Push mirror](git-and-mirror.md#push-mirror)),
  `health check: database unavailable` and `database unavailable` (error: the database did not
  answer, see [Health](#health); a client that closes its connection in the middle of a request
  does not log it), `git failed` (error: a git command failed; the message names the cause, e.g.
  a full disk or a lock file), `repository maintenance failed` (warn, see
  [Repository upkeep](#repository-upkeep)) and `compile cache: prune failed` (warn).
- Worth a look when they repeat (all error; no text is lost): `document approvals not recorded` (tried again up to four times), `document approvals: some
  documents not recorded` and `document approvals: sweep failed` (a text the department approved can read „Taken over“ until a key user
  chooses „Still valid“); `pushed merges not recorded` (the versions of a document can say that the list may be incomplete); `document search: sweep failed` and `document search: texts not indexed` (the next search takes longer);
  `document search: text not searchable` (this one text is found by its name only); `reader reports: upkeep failed` (closed reports stay
  longer than 90 days); `reader reports not moved` (reports of an ended scenario or proposal move at the next look); `word imports: prune
  failed` (Word files stay longer than a day).
- For the [knowledge sources](../model/knowledge-sources.md): `knowledge search: index not brought up to date` (error: the search may miss new
  pages); `knowledge: update not begun` and `knowledge: looking for updates failed` (error: a wiki is not read again); `knowledge: tidying up
  failed` (error: deleted content stays in the database longer); `knowledge job failed` (warn, with the `reason`); `the knowledge container is
  of another version …` (warn: upgrade both); `somebody asks for jobs of the knowledge container with a wrong credential …` (warn). The
  container has a log of its own: `docker compose logs knowledge` ([When it does not work](knowledge-container.md#when-it-does-not-work)).
- A start that fails logs `startup failed` (fatal) and the container restarts. For the usual
  database causes the line says what is wrong in plain words: a refused password (changed in
  `.env` after the database volume was created), a database that does not exist, a host that
  is not reachable, does not answer within 5 seconds (a firewall that drops the connection) or
  does not resolve. A database error in the log carries its code as `err.code` (a PostgreSQL
  SQLSTATE, or the connection's failure such as `ECONNREFUSED`; `ETIMEDOUT` also stands for the
  server's own 5-second connect timeout).
- Sign-in attempts on the local admin: `local login failed` (warn, a wrong user name or
  password) and `local login throttled` (warn: an attempt refused by the limit, `reason`
  `limited` for the address's failures or `busy` for too many at once), both with the
  `clientAddress`. Many of them from one address is someone guessing
  ([The local admin](sign-in.md#the-local-admin)). `cross-origin request refused` (warn) is a
  change sent from a page of another origin, with that origin
  ([Reverse proxy](reverse-proxy.md)).
- An answer that took longer than a second is logged at info as `slow request`, with what it
  waited for: `eventLoopLagMs` (the server was busy), `poolWaitMs` (all 10 database connections
  were in use; `poolUsedUp` then names the routes that held them), `poolHeldMs` (the time it held
  database connections: its queries, a lock wait, or work done inside an open transaction) and
  `childProcesses` (git). A request whose client gave up (closed the connection before the answer)
  is logged with `aborted: true` and `statusCode: null` once it has run a second, with the figures
  gathered until then. Only the route pattern is logged, never the path's ids or the request's
  content. Event streams (the interview) are left out.

Compose gives **every service** Docker's `local` logging driver: automatic rotation/compression,
by default five 20 MB files per container. Use `docker compose logs`, not the daemon's private
log files ([Docker local driver](https://docs.docker.com/engine/logging/drivers/local/)). Recreate
existing containers after changing logging settings. Optional per-service memory and PID budgets
are documented beside [Sizing](install.md#sizing); they need to fit your model and workers.

### Support file

When somebody outside helps you with a problem, they need the version, what works and what does not, and the last errors. The log is not made for that: it has user ids, addresses and what somebody
opened. The **support file** has none of it. It is made of numbers, times and fixed words: versions, the state of the database and the repository, what is set up (the names of the variables, never a value),
the state of the parts, and each warning and error once, with how often and when.

**What it does not have:** names, addresses, texts and files of the company, passwords and keys, elements and scenarios, and the wording of errors that are not C4visual's own. **What it does say:** which
parts of C4visual you use, how large the disk and the memory are, how many emails and reading jobs for knowledge sources wait, and when something failed. Read it before you pass it on. It is sent nowhere by itself.

**In the app:** Administration · „Support file“ („Support-Datei“) puts it together, shows all of it and lets you download or copy it. Only admins see the page. The warnings and errors go back to the last start of the server. A
line in the server's log says who put one together, unless `C4V_LOG_LEVEL` leaves out the level `info`.

**On the server**, also when C4visual does not start: this command writes it and changes nothing. Without its database nobody can sign in, so then only the command helps.

```sh
docker compose logs --no-log-prefix --no-color c4visual | docker compose run --rm --no-deps -T c4visual node support.mjs --log > support.txt
```

- **The log** is the one Docker keeps for this container, over restarts. A container that was made anew, as after a change in `.env`, begins with an empty one.
- **Database and repository** are checked at that moment, from a second container with the same settings. If the settings are wrong, the file names the variables.
- **`support.txt` stays empty** when a value is missing without which Compose starts nothing at all: a password, the session secret or the address. Its own message then names the variable. Set it in `.env` and run the command again.
- **What only the running server knows** is missing: the state of the knowledge container, email, the mirror and the AI assistant.
- **`not listed`** stands for a message or a code that the file does not know. The line of the log with the same time has it.
- **On a [quick start](../getting-started/quick-start.md)** write `docker compose -f compose.quickstart.yaml` in both places. A `compose.quickstart.yaml` from 0.6.6 or earlier has to be replaced by the new one first.
- **In PowerShell** the same line works. On [Kubernetes](kubernetes.md#run-it-on-kubernetes) it has another form.
- Without `--log` it does not read a log, and you can leave out the first command and the `|`.

### Health

- `GET /api/v1/health` needs no sign-in. It answers 200 with `{"status":"ok", …}` when the server
  and the database and writable repository respond, else 503. Its `repository` field is
  `{ "status": "ok", "writable": true }` on success; no paths or model content are public. Point your monitoring at it:

  ```sh
  curl -fsS https://c4visual.example.com/api/v1/health
  ```

- The image's healthcheck calls it every 30 seconds, so `docker compose ps` shows the container
  as `healthy` or `unhealthy`.
- A database that hangs (a full disk on its volume, a lock, a frozen VM) does not make requests
  hang: the health check waits 4 seconds for it, a new database connection 5 seconds, a statement
  30 seconds. A request that meets a database that does not answer or is down gets 503
  `service_unavailable` with `dependency: database` (try again), and the log has
  `database unavailable`.
- Database and repository probes run concurrently with a 4-second deadline each (inside Docker's
  5-second probe budget). Git must answer for the existing bare repository, and the service
  account needs read/write/search access to its root, `objects` and `refs` directories. A
  read-only mount or lost directory returns 503 `Repository unavailable`, with
  `health check: repository unavailable` in the log. The probe creates no files, locks or refs;
  concurrent callers share an outstanding Git check, including one that has not settled after
  the HTTP deadline. The access checks run on every call; Git runs again only 15 seconds after
  its last passed check, so calls in a row, which need no sign-in, start no Git process each.
  This checks readiness/access, not free space, every nested object's permissions, backup
  consistency or a guarantee that a later save will succeed.
- Its `compilePool` part counts the compile workers and their queue (busy workers, queued work,
  failures, timeouts, `crashes`, waiting and running times since the start); it holds no model
  content, paths or names. Busy workers never make the server unhealthy.
- It says nothing about the optional [knowledge container](knowledge-container.md), without which the server works on. That one has a health check of its own
  (`docker compose ps`), and Administration · „Knowledge container“ („Wissens-Container“) shows whether it is connected.
- When the compile workers are overloaded, a request answers 503 `service_unavailable` with
  `dependency: compile_pool`, a reason and whether trying again is safe. A compile waits at most
  30 seconds for a worker and runs at most 60. Views and saves go ahead of the interview
  assistant's queued drafts; with more than one worker, interviews never take the last one, and
  neither do one person's compiles: their further ones wait until one of their own has finished,
  so one person's large or broken uploads do not hold up everyone else.

### Repository upkeep

- The server packs the company repository itself: about a minute after each start and then every
  hour it runs `git gc --auto`, which does nothing until enough loose objects have gathered
  (about 6700; every save adds a few) and then packs them. A run that packed logs
  `repository packed` (info) with its duration. Nothing younger than git's two weeks is deleted,
  and saves go on meanwhile. Without it only a `git push` would pack the repository, and an
  install used through the web app alone would grow to many times the packed size and slow down.
- To pack it fully by hand, e.g. before a backup: stop the app, run
  `docker compose run --rm --no-deps -T c4visual git -C /data/repo gc` and start it again
  (the [backup window](backup.md#take-a-backup) has the stop and the start).
- At startup the server deletes lock files that a killed git process left in the repository
  (`refs/…/*.lock`, `packed-refs.lock`: a power loss or an out-of-memory kill in the middle of
  a save) and logs each one at warn (`removed a git lock file …`). While such a file exists,
  saves to that branch answer 503 `Repository unavailable` and the log names the file
  (`git failed`); restarting the app clears it.

### Compiling

The server compiles a workspace once per commit (the result is cached) in worker threads, so a
long compile never holds up other requests, the health check included.

- `C4V_COMPILE_WORKERS` (1-32) sets how many compiles run at once; by default one per CPU of the
  container minus one (a `cpus:` limit counts), at most 4. Each worker starts with the first
  compile that needs it and keeps a compiler in memory, so lower the number on a host short of
  memory.
- `C4V_COMPILE_WORKER_MEMORY_MB` (64-65536, default none) caps each worker's heap. A compile
  that needs more fails (the request answers an error), its worker stops and the next compile
  starts a new one; the server itself keeps running. Keep the workers times the limit below the
  container's memory. The image and `compose.yaml` set no `NODE_OPTIONS`; if you set
  `--max-old-space-size` there yourself, Node applies that size to the workers too, in place of
  this limit.
- A worker that stops on its own (it exited, threw outside a compile or ran out of memory) fails
  only the compile it ran and is replaced. The log shows it at `warn`, as
  `compile worker ran out of memory` or `compile worker stopped unexpectedly`, with `exitCode`,
  `errorCode` (`ERR_WORKER_OUT_OF_MEMORY`), `task` (`interactive` or `interview`) and
  `memoryLimitMb`; the health check's `compilePool.crashes` counts them since the start. Several
  out-of-memory warnings in a row mean a workspace needs more memory per worker: raise the limit
  or lower `C4V_COMPILE_WORKERS`.
- The cached results (one row per compiled commit in PostgreSQL, megabytes for a large model) are
  pruned at startup and every hour: `C4V_COMPILE_CACHE_KEEP` (default 100) newest rows and the
  rows opened within `C4V_COMPILE_CACHE_MAX_AGE_DAYS` (default 7; 0 = no age rule) stay, so an old
  commit that is still opened, say from a link, keeps its row; so do the results of the commits
  branches and tags point to. A pruned commit is compiled again when
  someone opens it.

### Hardening

- **In `compose.yaml`:** non-root user, read-only root file system (only `/data/repo` and a
  `/tmp` tmpfs are writable), all capabilities dropped, `no-new-privileges`, the port bound to
  `127.0.0.1`, PostgreSQL not published at all.
- **The `/tmp` tmpfs:** `/tmp` holds one commit's files while git writes them (an upload commits
  up to `C4V_UPLOAD_MAX_MB`) and each push's hook socket: keep the tmpfs, and a size limit on it
  (`/tmp:size=…`) must be at least `C4V_UPLOAD_MAX_MB`, or commits fail. A restore writes the
  whole repository bundle to `/tmp` (`cat > /tmp/repo.bundle` in
  [Restore](backup.md#restore)), so the limit must also fit the bundle `BUNDLE`
  names (`c4visual-repo-<date>.bundle`), or lift it in `compose.yaml` for the restore.

## API tokens

MCP clients and git sign in with an API token instead of a login session
([ADR-0024](../adr/0024-api-tokens-and-git-access.md)). Every person with a role creates their
own tokens in the app; admins see every token and revoke any of them.

### Create a token

1. Open the account menu (your initials, top right) → „API tokens“ („API-Tokens“). The page lists
   your tokens with „Name“, „Scopes“, „Created“, „Expires“ and „Last used“.
2. „Create token“ („Token anlegen“) asks for:
   - **„Name“:** what the token is for, e.g. `Claude Code laptop` or `CI pipeline`;
   - **„Valid for“** („Gültig“): 30, 90 (the default) or 365 days, or „Other“ („Andere“) for 1 to
     365 days;
   - **„Scopes“** („Berechtigungen“), as far as your role allows: „Read“ („Lesen“, the default)
     reads the model, the diagnostics and the proposals, through the MCP read tools and, for
     Experts and admins, `git clone`; „Propose“ („Vorschlagen“, KeyUsers and up) creates, extends,
     withdraws and comments on change proposals, over MCP and, for Experts and admins, by pushing
     `proposal/*`; „Commit“ („Ändern“, Experts and admins) saves directly to `main` and
     scenarios, creates scenarios and snapshots, merges or declines proposals and pushes `main`
     and `scenario/*` with git. The dialog warns that a token with „Commit“ changes `main`
     without review; create one only where that is needed. The text of a document saved or merged with a token through the API
     reads „Übernommen von …“ (taken over by), never „Freigegeben“ (approved), whoever owns the token. A git push
     counts as the word of the person who pushes.
3. „Token created“ („Token angelegt“) shows the token **once**, with what to paste: the Claude
   Code command, the URL and header for other MCP clients, and for Experts and admins the git
   lines. C4visual keeps only a hash of the token and cannot show it again: a lost token is
   revoked and replaced.

A token never does more than its scopes and its owner's current role: removing a role or a role
mapping takes effect on the token's next request. Tokens from before the scopes (created by
Experts and admins) keep all three scopes after the upgrade; replace them with narrower ones
where a client only reads.

On the same page, „Revoke“ („Widerrufen“) asks first; clients using the token are refused from
their next request. A token that expires within 14 days carries „expires soon“; an expired one
is listed as „expired“ with „Remove“ („Entfernen“) until you remove it or the server deletes it
90 days after its expiry ([Lifetime](#lifetime)).

### Every token: Administration → „API tokens“

The tab Administration → „API tokens“ („API-Tokens“, page „All API tokens“, `/admin/api-tokens`)
lists every user's tokens, your own included: „Person“ with the owner's last sign-in, then the
name, scopes, creation, expiry and last use. „Filter by person or name“ narrows the list.

- „Revoke“ on a token asks first and is recorded in the audit log.
- „Revoke all tokens“ under a person with two or more tokens revokes them all at once, also the
  expired ones, each revoke in the audit log. Use it when someone leaves
  ([Leavers](sign-in.md#leavers-offboarding)).
- „Remove“ deletes an expired token without asking: it cuts off no client.

### Lifetime

- A token keeps the expiry its owner chose (1 to 365 days, default 90) and then answers 401.
- 90 days after its expiry the server deletes the token, at startup and daily (`expired API
  tokens pruned` in the log with the count). Until then the owner and the admins see it as
  „expired“. An expired MCP connection usually goes sooner: the next MCP sign-in approval or
  registration removes expired connections ([ADR-0034](../adr/0034-mcp-oauth.md)); the 90 days
  are its latest date.
- There is **no inactivity pause**: a token keeps working while its owner does not sign in.
- **Groups apply until revoked.** Someone removed from the identity provider keeps, on their
  tokens, the groups of their last sign-in until a token expires or you revoke it. Revoke the
  tokens of people who leave.
- When a person can no longer sign in with the current configuration (the local admin removed
  or renamed, the OIDC issuer changed), the server revokes their tokens at startup, each revoke
  in the audit log. A sign-in method that comes back restores none of them.

## MCP clients

MCP clients (Claude Code, other AI assistants) read the architecture and propose changes through
`<C4V_PUBLIC_URL>/mcp`, over MCP's Streamable HTTP, with an API token in the header
`Authorization: Bearer <token>`. Setting up a client (Claude Code, VS Code, a bridge for other
clients), the tools and their errors are in the Expert tools guide,
[MCP clients](../model/expert-tools.md#5-mcp-clients). „Token created“ shows the URL, the header
and the command for Claude Code:

```sh
claude mcp add --transport http c4visual https://c4visual.example.com/mcp --header "Authorization: Bearer c4v_…"
```

- **Scopes:** every MCP call needs „Read“, so a token for `propose_change` or
  `comment_on_proposal` has „Read“ and „Propose“.
- **OAuth:** clients that sign in with OAuth (Claude Desktop, claude.ai, Claude Code, VS Code)
  need no token: [MCP sign-in](install.md#mcp-sign-in) connects them with the company login.
  Their connections are in the token lists as `<client name> (OAuth)` and are revoked there.
- **Language:** answers are German unless the client asks for English (`?lang=en` on the URL, or
  `Accept-Language`).
- **`C4V_PUBLIC_URL`** must be the address people open the app with: `propose_change` answers
  with the proposal's review link under it, and a request whose `Origin` header names another
  address is refused (403). Clients outside a browser send no `Origin`.
- A 401 on `/mcp` carries `WWW-Authenticate: Bearer realm="C4visual"` and, with MCP sign-in on,
  `resource_metadata="<C4V_PUBLIC_URL>/.well-known/oauth-protected-resource/mcp"`.

What the tools may change: `propose_change` never changes `main` or a scenario. It creates a
change proposal (origin „MCP“) within the caller's department scope (Experts and admins: any
file), refused when it adds errors, and answers with the proposal's review URL. Clients pass
`base`, the commit `get_file` answered: a file someone changed since then is refused
(`ref_changed`) rather than overwritten, and replacing or deleting a whole file without `base` is
refused (`base_required`). `list_proposals` and `get_proposal` (scope „Read“) show proposals with
their review comments and the files they change, and `propose_change` with `proposal` adds a commit
to the caller's own open proposal instead of opening a new one (Experts and admins: any open
proposal). `comment_on_proposal` (scope „Propose“) adds the caller's comment to an open proposal;
the author's comment answers a Rückfrage, as in the app. `compare_refs` (scope „Read“) compares
two refs as the scenario diff view does and creates nothing.

## Audit log

C4visual records who changed what, when and through which channel
([ADR-0021](../adr/0021-one-write-path.md), [ADR-0024](../adr/0024-api-tokens-and-git-access.md)),
one event per action. The model content itself stays in git; the log adds who wrote it through
which channel. **No IP addresses** are stored, and the log holds no file content.

### Read it: Administration → „Audit log“

The tab Administration → „Audit log“ („Protokoll“, `/admin/audit`) shows the events newest first,
50 at a time („Load more“). Filter by „Type“ („Art“), „Origin“ („Herkunft“), „Person“, „Ref“ and
„Period“ („Zeitraum“: 24 hours, 7 days, 30 days or all); „Reset filters“ clears them. The page
header says how long events are kept. Only admins read the log, and only from a login session:
API tokens cannot read it.

### What it records

By the types of the „Type“ filter:

- **„Model“ and „Proposals“** („Modell“, „Vorschläge“): every ref update, whatever made it: a
  commit from the editor, the process editor, a form, an upload, the review, MCP or a git push;
  a proposal created, extended, merged, declined or withdrawn; a scenario created, refreshed from
  `main` or archived; a snapshot created. The event holds the user, the API token if one was
  used, the transport (REST, MCP, git, interview), the origin, the ref, the commits before and
  after, and up to 200 changed paths (with their number). Also every redaction of a closed proposal's title,
  description or decline reason (the admin, the proposal, the fields and its status, never the
  text) and every comment an admin deletes on a merged, declined or withdrawn proposal (the admin,
  the proposal, the comment's id and its status, never the text; deletes of comments on open
  proposals are not recorded). Also every change of an open proposal's title or description with
  „Edit title“ (who, the proposal and which of the two texts, never an earlier or the new text).
- **„API tokens“** („API-Tokens“): every token created or revoked, also by an admin (one event per
  token when all tokens of a person are revoked at once), also by the server at startup when the
  owner's sign-in method is gone.
- **„Role mapping“ and „Direct roles“** („Rollen-Zuordnung“, „Direkte Rollen“): every role mapping
  created or deleted, every direct role assigned or removed.
- **„Sessions“** („Sitzungen“): every sign-in, with the person and whether it was the local
  admin's password or single sign-on; failed sign-ins of the local admin, as one event per
  minute with their number (the server itself is the actor: nobody signed in; no user name tried
  and no address); every end of a person's login sessions by an admin (one event with the
  count). Failed single sign-on attempts happen at your IdP and are in its log.
- **„Interviews“ and „Interview AI settings“** („Interviews“, „Interview-KI-Einstellungen“): an
  interview invited or cancelled, its proposal access revoked; a change of the interview AI
  settings and every „Check connection“ with its answer, a change of the project briefing, each
  AI review of a value stream (by a person or the weekly schedule) and each change of a value
  stream's review schedule ([AI assistant](ai-assistant.md)).
  Also each draft of a document or of test cases somebody asked the AI for (the person, the document or the process and step, and
  the version; never a file's name, the note or a text), and each draft proposal asked for from an idea of a review (the person, the
  value stream and the version; never the idea or the draft).
- **„Mirror“** („Spiegelung“): each „Sync now“ ([Push mirror](git-and-mirror.md#push-mirror)).
- **„Email“** („E-Mail“): each notification mail queued for a person (its kind, the proposal and
  the recipient, never the address or the text) and each test mail an admin sent
  ([Email notifications](email-notifications.md)).
- **„Colour profiles“** („Farbprofile“): each colour profile created, changed or deleted and each
  change of the company default, with the profile's name, never its colours
  ([Colours](customization.md#colours)).
- **„Features“** („Funktionen“): each area an admin switched off or on, with its name
  ([Features on or off](customization.md#features-on-or-off)).
- **„Process status“** („Prozessstatus“): each change of a process's review status through the
  app (the status chip, a form commit, a merged proposal): the person and their role, the
  process key (never its name), the old and new status, the ref, the commit and the channel. The
  process page's „Status history“ shows these changes to everyone who reads the process
  ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)).
- **„Pictures“** („Bilder“): each picture of a document or a knowledge source an admin deleted for good, tidied up or allowed again,
  with the picture's hash, never the picture ([In a picture of a document](#in-a-picture-of-a-document)).
- **„Documents“** („Dokumente“): each time somebody said with „Still valid“ that the text of a document still holds, with
  the document's key and the version, never its text.
- **„Local accounts“** („Lokale Konten“): each local account an admin creates, resets, disables,
  enables or deletes, with the account's user name ([Sign-in](sign-in.md#without-a-company-login)).
- **„Process comments“** („Prozesskommentare“): each deleted comment on a process or reply: the
  person, the comment's id, the reply's id and the process, never the text
  ([Comments on processes](../adr/0044-comments-on-processes-are-app-data.md)).
- **„Knowledge sources“** („Wissensquellen“): each source an Expert added, changed, moved to another system or deleted, each answer to its two questions, each reading of a site
  that was started or continued, each new state put into use or refused, and each page taken out for good, with the source's name and its system, never which page.
- **„Reports from readers“** („Hinweise von Lesern“): each report deleted for good, with the person who deleted it and the
  place it was about, never the text; and each change of „Where to get help?“. That somebody sent a report is not recorded.

A record that fails is logged at error (`audit record failed`) and the change it records stands.

### Retention

`C4V_AUDIT_RETENTION_DAYS` (0-3650, default 365; `0` keeps events forever). Older events are
deleted at startup and daily (`audit log pruned` in the log with the count). The events are part
of the database backup, so a restored dump brings back events up to the retention of the next
start. The retention does not touch the list of commits C4visual wrote itself (`app_commits`:
commit ids only, no person), so the scenario and snapshot comparison keeps recognising an element
renamed in C4visual as one change also after the audit event of that commit is deleted. Nor does it touch
where a branch stood before somebody pushed a merge made with a git client (`pushed_merges`: two commit
ids, no person and no time), so the history of a document stays the same.

### Works council (Betriebsrat)

The log records the actions of named employees and can be evaluated per person, so in Germany it
is a technical device suited to monitor behaviour or performance in the sense of **BetrVG §87(1)
no. 6**, which needs the works council's co-determination, usually as a works agreement
(Betriebsvereinbarung), before it is used. Agree on its purpose (traceability of architecture
changes and access settings, not performance control), who reads it (admins only), the retention
(`C4V_AUDIT_RETENTION_DAYS`) and how employees are informed. The GDPR applies as well (purpose,
retention, information of the people concerned); include the log in the record of processing
activities.

The AI uses are a second point for the works council: [AI in C4visual](ai-assistant.md#ai-in-c4visual) lists each with what is sent, what is kept
and who may use it. One point to name: the conversation of a sent
interview is deleted after its period, not everything is. The summary of the changes and the open points stay with the proposal without a time limit. The names under instructions and the reports of readers are a third ([Before the first import](documents.md#before-the-first-import)).

This note is no legal advice; ask your data protection officer.

## Personal data

Requests to remove personal data (a data-protection request) concern texts people wrote in the
app. The architecture files and git's history are another matter (below).

### In a proposal comment

- **An open proposal:** on its review page, „Delete“ („Löschen“) on the comment, then confirm
  („Delete this comment?“). Admins may delete any comment there; such deletes are not recorded in
  the audit log.
- **A merged, declined or withdrawn proposal:** as an admin, the same „Delete“ („Löschen“) on
  the comment, then confirm. The box for new comments and „Edit“ stay hidden there. Alternatively,
  without the page: create a token with „Read“ and „Propose“
  ([Create a token](#create-a-token)), look up the comment's `id` and delete it:

  ```sh
  curl -fsS -H "Authorization: Bearer $TOKEN" \
    https://c4visual.example.com/api/v1/proposals/42/comments
  curl -fsS -X DELETE -H "Authorization: Bearer $TOKEN" \
    https://c4visual.example.com/api/v1/proposals/42/comments/<comment id>
  ```

  Other users cannot delete comments on closed proposals. Each such delete is one event in the
  audit log (who, which proposal, which comment, the proposal's status, never the text), stored
  together with the delete. If the event cannot be stored, the delete still happens and the server
  logs `audit record failed`, as for every event. Revoke the token when you are done.

Either way, the comment keeps its place in the thread („This comment was deleted.“), its text is
emptied in the database, and who deleted it when is kept. Database backups made before still hold
the text until they are rotated out.

### In a proposal's title, description or decline reason

Open the merged, declined or withdrawn proposal's review page. Its closing note offers „Redact
personal data:“ („Personenbezogene Daten schwärzen:“) with „Redact title“, „Redact description“
and „Redact reason“; each asks first and then „Redact“ („Schwärzen“). Only admins can, from a
login session.

- The text is replaced with the fixed text `[redacted]` in the database, the reason also in the
  proposal's timeline; the app shows „Title redacted“ („Titel geschwärzt“) and the like instead.
  It cannot be undone.
- Open proposals are not redacted: withdraw or decline them first.
- Each redaction is one event in the audit log (who, which proposal, which fields, never the
  text), and the audit log no longer shows a redacted title.
- Database backups made before still hold the text until they are rotated out.

### In a picture of a document

A screenshot or a photo can show names, addresses or people. As an admin, open **Administration →
Pictures** („Bilder“), pick the list „All“ („Alle“) and choose „Delete for good“ („Endgültig löschen“) at the
picture. The page shows each picture with the files that name it.

- The content is deleted from the database at once, wherever the picture is named, also in older versions,
  scenarios and snapshots. A document then says that the picture was removed.
- The same content is refused from then on, also from another person, until an admin chooses „Allow
  again“ („Wieder erlauben“). That does not bring it back.
- Each deletion is one event in the audit log (who and the picture's hash, never the picture).
- Database backups made before still hold the picture until they are rotated out, and so does every archive
  of documents somebody downloaded.
- A name in the *text* of a document is another matter: git keeps it ([below](#git-keeps-its-history)).

„Unused“ („Ungenutzt“) on the same page is for tidying up: pictures nobody uploaded in the last 30 days and
no document names today. Deleting them frees space and blocks nothing.

The pictures of [knowledge sources](customization.md#knowledge-sources) have lists of their own there: choose „Knowledge sources“ („Wissensquellen“) on top. A picture
deleted for good is refused in both.

### In the approval of a document

Every text of a document names who approved it or took it over, and who confirmed it last, to everyone who reads the model, and on its
print. These records do not expire, the versions also name who wrote each text, and the app has no action that removes a name from it: an instruction on the
shop floor must still say who stands behind it. It is worth a word with the works council before the first
documents come in ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)).

### In a comment on a process

On the process page, „Delete“ („Löschen“) on the comment, or „Delete reply“ („Antwort löschen“) on
a reply. An admin deletes any comment and reply, also a comment with replies; a comment's author
only while nobody replied, a reply's author always. The texts of the comment and its replies are emptied in the database, and
each delete is one event in the audit log (who and which process, never the text). These
comments never reach a mail or the AI provider
([ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)). Database backups made before
still hold the text until they are rotated out.

### In a report of a reader

With „Wrong or missing?“ („Stimmt nicht oder fehlt?“) every reader reports a mistake or a gap without their name
([ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)). Neither the name nor the address nor the time is stored, only the
day. The text itself may hold a name: a key user of the department, an Expert or an admin deletes such a report with
„Delete for good …“ („Endgültig löschen …“) in the menu of the report. The audit log records the deletion
without the text. Database backups made before still hold it until they are rotated out.

People may still guess who wrote a report, from its words or its moment. The server log names who opened which page and when, so an admin
who watches a page live and reads the log could work it out as well. Say so when you introduce it, also to the works council. If a reverse proxy stands in front, check what its access
log keeps.

### In a page of a knowledge source

A manual or a wiki can name people, too. An Expert or admin opens the page and chooses „Remove page for good“ („Seite endgültig entfernen“)
([Knowledge about your systems](../model/knowledge-sources.md#keep-it-in-order)). It disappears at once from all sources of the system and its modules, with every page of the
same text. When a new edition of the file comes in, look again: with another text the page counts as a new one. Database backups made
before still hold it until they are rotated out.

### Git keeps its history

The texts above live in PostgreSQL, but git commit messages cannot be redacted without rewriting
history. Unless the author wrote their own message, a proposal's commits carry its title
(proposals from MCP also carry the description), and a merge commit's subject is the title unless
the Expert changed the merge message; redacting in the app does not change any of them. Rewriting
history changes every later commit id, breaks every clone, snapshot tag and archived proposal
head, and is not supported by C4visual. When a commit message holds personal data, ask your data
protection officer; keep such data out of titles and commit messages in the first place.

### Email notifications

When mail is configured, C4visual uses the email address from a person's sign-in for four
kinds of mail: about proposals, a weekly summary of what waits, an invitation to an interview (also to an address whose person has
not signed in yet, as the Expert or admin entered it), and the weekly value stream reviews. What a
mail contains, who receives one and what the database keeps is in [Email notifications](email-notifications.md#personal-data-and-the-audit-log).
A redaction or a deleted comment does not reach a mail that was already sent.

### Leavers (offboarding)

The steps are in [Sign-in and roles](sign-in.md#leavers-offboarding): among them, revoke the
person's tokens on „All API tokens“, since tokens do not stop when someone stops signing in. The
person's MCP connections (`<client name> (OAuth)`, [MCP sign-in](install.md#mcp-sign-in)) are
in the same list and go with „Revoke all tokens“.
