# Security and data-flow overview

<p class="lead">For the security officer or IT lead who evaluates C4visual: how it is built, what it stores and where, what leaves the install, and how to harden it, on one page.</p>

Each section names the admin page that has the detail and the decision record (ADR) behind it.

C4visual holds a company's architecture map: its systems, interfaces, Stammdaten and shop-floor
connections. That map is useful to attackers too, so protect it like the systems it describes.

## In short

- **Self-hosted, one install per company**, on your own infrastructure: one application
  container, one PostgreSQL, two volumes. No service of the project is involved in running it
  ([ADR-0001](../adr/0001-self-hosted-single-tenant.md)). An optional second container reads documentation about your
  systems; it is off after the install and holds no key to the rest ([The knowledge container](#the-knowledge-container)).
- **No outbound connection by default.** The server can connect to four outside systems, each
  only after you configure it: your identity provider, a git host for the push mirror, the AI
  provider and your mail server. The optional knowledge container can read the pages of sites whose hosts you name
  ([Outbound connections](#outbound-connections)).
- **No telemetry**, no update check, no usage statistics ([No telemetry](#no-telemetry)).
- **No anonymous access to the model.** Reading needs a sign-in and a role (an interview
  invitation opens the interview for one department, nothing else); what a person may change is
  decided on the server, never in the browser
  ([Sign-in and permissions](#sign-in-and-permissions)). The one exception is an install you
  start as a [public demo](public-demo.md), which holds the sample company and nothing else.
- **One write path.** Every change, from whatever channel, passes the same authorization, the
  same check and the same audit log ([ADR-0021](../adr/0021-one-write-path.md)).
- **AI is off after the install**, and when on it only drafts: its result is a change proposal
  that a person confirms and an Expert reviews ([ADR-0017](../adr/0017-interview-assistant.md)).

The help at `/help/` is the documentation site built into this image from the user docs, public
and static like the app shell: it contains no installation model, interview answers, credentials or
dynamic API data. Only the user docs and their pictures are built in, and the server serves only
the files the build lists. Internal project records, agent instructions and arbitrary workspace
files are excluded. Reading help needs no external connection; external reference links, and links
to a project record on GitHub, are explicit user navigation.
Unknown or unsafe help names get a real 404 rather than the SPA. The same security headers apply.

## Architecture

```mermaid
flowchart LR
  subgraph clients["People and their tools"]
    browser["Browser<br/>the web app"]
    tools["git · MCP clients<br/>API token or MCP sign-in"]
  end
  proxy["Reverse proxy (yours)<br/>terminates TLS"]
  subgraph install["C4visual install (your host, Docker)"]
    app["c4visual container<br/>server · web app · /mcp · /git"]
    db[("PostgreSQL<br/>app data")]
    repo[("repo volume<br/>company git repository")]
    knowledge["Knowledge container<br/>optional, off by default"]
  end
  idp["Identity provider (OIDC)<br/>optional, off until configured"]
  mirror["Git host (push mirror)<br/>optional, off by default"]
  ai["AI provider (Anthropic API)<br/>optional, off by default"]
  mail["Mail server (SMTP)<br/>optional, off by default"]
  wiki["Wikis on the internet<br/>optional, off by default"]

  browser -->|HTTPS| proxy
  tools -->|HTTPS| proxy
  proxy -->|"HTTP, 127.0.0.1:3000"| app
  app --> db
  app --> repo
  knowledge -.->|"HTTP, asks for work"| app
  app -.->|HTTPS| idp
  app -.->|"HTTPS, push only"| mirror
  app -.->|HTTPS| ai
  app -.->|SMTP| mail
  knowledge -.->|"HTTPS, reads only"| wiki
```

| Part | What it is | Detail |
|---|---|---|
| Browser | The web app, loaded from the install's own address; it talks only to that address | [Transport, cookies and headers](#transport-cookies-and-headers) |
| git and MCP clients | An Expert's git client; AI assistants that read the model and propose changes through `/mcp` | [Git access](git-and-mirror.md#git-access), [MCP clients](running.md#mcp-clients) |
| Reverse proxy | Yours (Caddy, Traefik, nginx, IIS): it terminates TLS and forwards to the container | [Reverse proxy](reverse-proxy.md) |
| `c4visual` container | One image: the server, the web app's files, the MCP endpoint and the git endpoint. Runs as an unprivileged user with a read-only root file system | [Deployment](install.md) |
| PostgreSQL | App data: people, roles, sessions, proposals, comments, the audit log, interviews, caches | [What is stored where](#what-is-stored-where) |
| `repo` volume | The company's git repository: the only place that holds architecture content | [ADR-0004](../adr/0004-app-managed-git-repository.md) |
| Knowledge container | Optional, off by default: an image of its own that reads files with documentation about your systems. No port, no volume, no database, no repository, no AI key | [The knowledge container](knowledge-container.md) |
| Identity provider | Your OIDC provider (Entra ID, Keycloak, AD FS or another) | [Sign-in and roles](sign-in.md) |
| Git host | An optional copy of the repository in your GitHub, GitLab or Azure DevOps | [Push mirror](git-and-mirror.md#push-mirror) |
| AI provider | Anthropic's API, for the optional AI uses | [AI in C4visual](ai-assistant.md#ai-in-c4visual) |
| Mail server | Your SMTP server, for the optional mails: notifications about change proposals, a weekly summary of what waits, interview invitations and scheduled value stream reviews | [Email notifications](email-notifications.md) |

The command line (`c4visual`) and the VS Code extension are not in the picture: both work on
files on the person's own machine and open no network connection. What they change reaches the
install through git or an upload, like any other change. Installed from the Visual Studio
Marketplace, the extension is updated by VS Code, which asks the Marketplace for new versions as
it does for every extension; VS Code's own policies control that
([VS Code extension](git-and-mirror.md#vs-code-extension)).

## Trust boundaries

- **Internet or company network → reverse proxy.** TLS, its certificate and HSTS are the
  proxy's, so they are yours. C4visual never terminates TLS itself.
- **Reverse proxy → container.** Plain HTTP. `compose.yaml` publishes the port on `127.0.0.1`
  only; with the proxy on another host, a firewall must restrict port 3000 to it
  ([Install, step 6](install.md#install)). Network access restrictions belong to that firewall; client addresses also key the
  local password throttle and the public demo limits, never a person's roles or rights.
- **Container → PostgreSQL and the `repo` volume.** PostgreSQL is reachable only inside the
  compose network and is not published; on [Kubernetes](kubernetes.md) its Service is
  internal to the cluster and a NetworkPolicy admits only the server's pod, where the network
  plugin enforces policies. The connection is not encrypted. With Compose it does not leave the
  host; on Kubernetes it runs over the cluster's pod network and crosses nodes when the two pods
  run on different ones, unless the network plugin encrypts pod traffic. Whoever has the host,
  or on Kubernetes the cluster's nodes and volumes (or their backups), has everything: the app
  does not encrypt data at rest ([Known limits](#known-limits)).
- **Knowledge container → server.** Optional and off by default
  ([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)). A second container reads files and pages from outside,
  so it is treated as a stranger: it shares a network with the server alone, not with PostgreSQL, and holds one secret of C4visual,
  `C4V_KNOWLEDGE_TOKEN`. That opens the paths below `/internal/knowledge/` and nothing else, and no session or API token
  opens these. **Guard it like a password:** with the [search by meaning](knowledge-container.md#search-by-meaning), whoever has it and reaches
  these paths can get texts of documents and knowledge sources and the questions people ask. The container asks for jobs, the server never calls it.
  The server reads more than 16 KB of a request only while the container holds a job, checks it like every foreign input and cleans pictures like every upload. The container also reaches the server's
  port directly, past your reverse proxy: it sees the sign-in page as any computer in your network does. So
  `C4V_TRUST_PROXY` names your proxy only, never a wide range that covers the container's network, or the container
  could invent client addresses.
- **Server → outside.** Only the four optional connections of
  [Outbound connections](#outbound-connections), each to a target from the server's environment.
  No setting in the app and no request can point the server at another host: it fetches no
  address that a user supplies.
- **Inside the app.** Roles and the department scope are enforced on the server for every
  route, MCP tool, git push and interview. The view modes (Management, Key user, Expert) are a
  presentation and unlock nothing ([ADR-0008](../adr/0008-roles-department-scope-oidc.md)).
  Public-demo visitors use the same checks with the shared viewer's read-only rights
  ([Public demo mode](public-demo.md), [ADR-0037](../adr/0037-public-read-only-demo.md)).
- **Saved views and tables.** A reader may save SVG/PNG/print-PDF pictures and current tables;
  these are built in that person's browser, with no outbound export service. The browser reads
  only existing same-origin fonts for raster/print. The existing read-scoped catalog-template
  route also serves viewer-up catalog Excel/CSV exports; import write rights are unchanged.
  Saved files live outside C4visual's role and retention controls, like a downloaded source file.
- **The identity provider is trusted.** Whoever can sign in as a person at the IdP, or put a
  person into a mapped group, gets that person's role in C4visual.
- **What leaves with people.** A git clone, an MCP client, a downloaded AI context pack or dbt
  file and the push mirror each hold the map, or part of it, outside C4visual's roles and audit log. A clone
  holds `main`, the scenarios, the open proposals and the snapshots with their history; an MCP
  client reads with its person's rights
  (the model with its value streams and hand-offs (`get_process_map`) and their maturity score (`get_value_stream_maturity`) with the AI review reports (`get_value_stream_report`), the comments on processes with their authors' names (`list_process_comments`), its findings and files with the texts of documents, the proposals, the KPI definitions, fields with their
  code lists and the derived facts and dimensions, and the physical names of the company's
  databases: schemas, tables and columns with their datatypes and keys, where each field is
  stored and loaded from, and the join predicates C4visual derives (`get_join_path`,
  `find_source`); never business records, samples or row counts)
  and may pass what it reads to its own AI provider; the mirror exposes the map to everyone who
  can read the external repository.
- **Texts of knowledge sources leave with an MCP client or an API token** (`search_knowledge`, `get_knowledge_page`, `search_tables`, `get_table`), but only of the sources for which an Expert allowed excerpts to an AI; of the others only the name and the system;
  the answer is no until then, and holds for a login session at `/mcp` too. Pictures never leave with an MCP client; an API token gets those of a source with a yes. What a client has read before a change to no is out.
- **The texts of documents leave the same way,** with a clone, the mirror and an MCP client
  (`get_document`, `search_knowledge`, `list_files`, `get_file`). Work instructions, test cases and system guides are free text: they can
  hold whatever people wrote, names and examples from real orders included. The promise above,
  *never business records, samples or row counts*, is about the model and does not cover them. With a text an MCP client also reads
  whether and when it was approved, what of its step has changed since, and how many reports of readers are open with the day of the last one. With them
  it does not read who wrote, approved or confirmed it, the text of a report, a picture or an uploaded original; a proposal names who made and who
  merged it (`get_proposal`), also one that changes a document.

### The knowledge container

Files with documentation about your systems are the most dangerous input C4visual gets, so an optional container of its own reads them
([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)). Without `COMPOSE_PROFILES=knowledge` it does not exist: no second image, no container, no connection.

**What it sees.** The files and pages it is working on, at most one site and one other job at a time, its credential, and the login of your proxy when `C4V_KNOWLEDGE_PROXY` holds one. With the [search by meaning](knowledge-container.md#search-by-meaning) (on by default, `C4V_KNOWLEDGE_MEANING`) also,
a few at a time, **the text of every published document and of every knowledge source, those not open to an AI included, and every question somebody asks in the search**, without the person's name. It keeps nothing of
all that. It does **not** have the database password, the session secret, the repository, the AI key or any person's data beyond what stands in those texts.

**What holds it.** Its own unprivileged user, a read-only root file system with 64 MB for temporary files, no capabilities, no new privileges, limits on memory, processors and
processes, no published port, no volume, and an internal Docker network with the server that PostgreSQL is not in; a second network is its way to the internet. It names its version with every request, and another version than the server's gets no work. The server checks everything
that comes back: known fields, sizes, the job it belongs to; pictures it cleans itself.

**What that does not promise:**

- **A container is not a perfect wall.** A flaw in Node, in a reader or in the kernel can break through it.
- **Docker does not keep it away from the company network.** Without a rule of yours it reaches every machine the host reaches. C4visual refuses private addresses, which binds only code that still
  obeys. [The firewall rule](knowledge-container.md#the-firewall-rule) binds the container itself: out only to the server, the DNS servers you name, port 443 on public
  addresses, and a proxy or port you name. On Kubernetes a NetworkPolicy does the same, where the network plugin enforces it.
- **Neither stops it from sending something to the internet,** over port 443 or hidden in the names it asks a DNS server for.
- **A harmful file that took it over** could send out what the container is working on, which is files and pages and, with the search by meaning, documents and questions too, try other machines where no rule stops it, hand back false content and distort the order of the hits.
  Without the search by meaning the container gets neither documents nor questions. It would not reach the database, the repository
  or the AI key: only a flaw that breaks the container itself, for example in the kernel, opens the way to them. It does reach the server's sign-in page past the reverse proxy, like any
  computer in your network; attempts there are limited per address.

**To the internet** it opens a connection only when `C4V_KNOWLEDGE_HOSTS` names a host, only by `https` and only to a host on that list; it compares with its own copy, not with what the server says.
It looks up the name itself, refuses it when one of its addresses is private, and connects to exactly the address it checked. Redirects are checked the same way.
It sends no cookies and no login. With `C4V_KNOWLEDGE_PROXY` your proxy has to refuse private addresses, because the container no longer sees them. Pages are read in a process
of their own like a file; the small files that say what may be read (`robots.txt`, `tdmrep.json`), maps of a site and the lists of a wiki the program reads itself, within fixed sizes.

## What is stored where

The table is the overview. A place with a link has everything about it below the table.

| Where | What | How long |
|---|---|---|
| [Git (`repo` volume)](#git-repo-volume) | The architecture files and the texts of documents with their full history; name and email address of each author | For good; history is never rewritten |
| [PostgreSQL: people](#postgresql-people) | Name, email address, groups, roles and settings of everyone who signed in once; for a local account a hash of its password | Until removed in the database |
| PostgreSQL: sessions | A hash of the session token, its expiry and, for an OIDC sign-in, the IdP's ID token (used to sign out at the IdP) | Until sign-out; an expired session (12 hours by default) is removed at a later sign-in |
| PostgreSQL: API tokens and MCP connections | A hash of each token, its name, scopes, expiry and last use; the registered MCP clients | Deleted 90 days after expiry, or at once when revoked ([Lifetime](running.md#lifetime)) |
| PostgreSQL: proposals | Title, description, timeline, comments, read markers, the stored edit operations and summaries. The content itself is in git | For good; an admin can redact texts and delete comments ([Personal data](running.md#personal-data)) |
| PostgreSQL: audit log | Who changed what, when and through which channel. No IP addresses, no file content | 365 days by default ([Audit log](#audit-log)) |
| [PostgreSQL: interviews](#postgresql-interviews) | Invitations, with the email address of a person who has not signed in yet; the conversation, the draft, its summary and open points; the admins' project briefing | The conversation and the draft: by default 90 days after the decision, or 30 days after the end when nothing was sent. The summary and the open points: without a time limit |
| [PostgreSQL: value stream reviews](#postgresql-value-stream-reviews) | The AI's reports on value streams, the drafts made from their ideas, who asked and when; the weekly schedule | Until deleted from the database; the schedule until an admin turns it off |
| [PostgreSQL: mail outbox](#postgresql-mail-outbox) | Which notification waits for which person, and who was told. No address and no text | Sent: one day, after a scheduled review eight. Waiting: 24 hours after it was due |
| [PostgreSQL: process comments](#postgresql-process-comments) | The comments and replies on processes and steps, with who wrote them and when | Until deleted; no automatic expiry |
| [PostgreSQL: reports of readers](#postgresql-reports-of-readers) | What readers report, with the day. **Not who reported it** | Until deleted for good; a closed one 90 days |
| PostgreSQL: colour profiles | The names and colours of the colour profiles an admin saved, and which one is the company default ([Colours](customization.md#colours)). No personal data | Until an admin deletes them |
| PostgreSQL: areas that are off | Which areas an admin switched off, and since when ([Features on or off](customization.md#features-on-or-off)). No personal data | Until an admin switches them on |
| [PostgreSQL: jobs of the knowledge container](#postgresql-jobs-of-the-knowledge-container) | What the container was asked to do, by whom and how it went. No file, no text of a page and no picture | 30 days after a job ended |
| [PostgreSQL: readings of sites](#postgresql-readings-of-sites) | The addresses of the pages of a site while it is read | Until the reading is complete or its prepared state is gone |
| [PostgreSQL: Word files being brought in](#postgresql-word-files-being-brought-in) | The files as they are, with authors and comments, and what was read from them. Only that person can open them | Until saved or discarded, 24 hours at the latest |
| [PostgreSQL: drafts of documents by the AI](#postgresql-drafts-of-documents-by-the-ai) | The files as they are or their text and pictures, the person's note and the draft. Only that person can open them | Until saved or discarded, 24 hours at the latest |
| PostgreSQL: texts from an AI draft | The key of a document and the content id of a text that came from such a draft, and when: the mark „Drafted with AI“. No text and no person | No period; a restore without the database loses the mark |
| [PostgreSQL: pictures of documents](#postgresql-pictures-of-documents) | The pictures without place, device, time and author; who uploaded them first. What a picture *shows* stays | Until an admin deletes them or tidies up; hash, type, size and dates stay |
| [PostgreSQL: knowledge sources](#postgresql-knowledge-sources) | Pages, pictures and lists of tables that others wrote; who answered for the copy and for the use by an AI. Never rows of a system's database | Until an Expert deletes the source or uses a new state |
| [PostgreSQL: approvals of documents](#postgresql-approvals-of-documents) | Who wrote, merged, approved, took over or confirmed which text, with their name then, and what the text rests on | For good, unlike the audit log |
| [PostgreSQL: caches](#postgresql-caches) | Compiled models and texts prepared for the search; rebuilt on demand | Pruned hourly; the text of a document stays until a day after the last version that holds it |
| The browser of each person | What somebody has written and not saved yet, in the editor of the files and in that of the documents, and choices such as the department on „Instructions“ | Until it is saved or discarded; signing out removes the person's unsaved work. A session that ends by itself does not, and the choices stay |
| Server memory | Uploads waiting for their confirmation, the mirror's and the mail's status, the last warnings and errors for the [support file](#support-file), and the answers to what each person created or saved last, in case one got lost on the way: a commit, a proposal with its title and note, a comment with its text, a source, a scenario. Never a report of a reader, an API token, a password or an interview invitation | Until used, expired or the next restart; the answers for 10 minutes, at most 20 per person |
| `.env` and secret files on the host | The session secret, the database password, the local admin's password hash, the OIDC client secret, the mirror token, the AI key, the SMTP login, the credential of the knowledge container and the login of its proxy | Yours to keep and rotate |
| [Server log (container output)](#server-log-container-output) | User ids, the connecting address and which page or document somebody opened. Never names, passwords, tokens, model content or what somebody searches for | Your log rotation |

Secrets are read from the environment (the mirror token, the AI key, the credential of the knowledge container and the SMTP address with
its login also from a file) and are never written to the database, sent to the browser or logged. Tokens that C4visual issues
(sessions, API tokens, MCP connections) are stored as SHA-256 hashes only: a database dump holds
no token that C4visual accepts.

### The details

#### Git (`repo` volume)

**What:** The architecture files (`.c4v`, `.bpmn`, `c4visual.json`) and the texts of documents (`.md`) with their full history: `main`, scenarios, open and closed proposals, snapshots. A name written into a document stays in that history, also after the text is changed. Commits carry the author's name and email address; new scenario archive annotations also keep the archiving user's signature and archive date.

**How long:** For good. History is never rewritten ([Git keeps its history](running.md#git-keeps-its-history)).

#### PostgreSQL: people

**What:** For everyone who signed in once: the IdP's subject, display name, email address, the groups of the last sign-in and its time; role mappings and direct roles; each person's view mode, language, theme and colour profile. For a [local account](sign-in.md#without-a-company-login): its user name, name, optional email address and an scrypt hash of its password, never the password.

**How long:** Until removed in the database; the app has no action that deletes a person, except a local account that never signed in.

#### PostgreSQL: interviews

**What:** Invitations with the inviter's focus and the keys of the documents they start from; for a person who has not signed in yet, the email address the invitation waits for; the conversation, the draft, the summary of the changes, the open points, the accepted data notice, token counts; the admins' project briefing with its notes on the organization and its version history (the newest 50 versions, each with the admin who saved it).

**How long:** The conversation and the working draft are always deleted after a set period: of a sent interview by default 90 days after the proposal is merged or declined, of one that was not sent 30 days after its end. The summary of the changes and the open points stay with the proposal without a time limit. ([What is kept, and for how long](ai-assistant.md#what-is-kept-and-for-how-long)).

#### PostgreSQL: value stream reviews

**What:** Each AI review report of a value stream: the version of `main` it judged, language, model, the rule-based score, the report's text with the element keys it names, who started it (a person or the weekly schedule), when, and its token counts; each draft proposal made from one of its ideas: the drafted changes, the AI's explanation, the impact, why it was refused, who asked, when, its token counts and the proposal made from it; per scheduled value stream its weekday and its last check.

**How long:** Until deleted from the database; a schedule until an admin turns it off ([What is kept](ai-assistant.md#what-is-kept-and-for-how-long)).

#### PostgreSQL: mail outbox

**What:** With mail configured, per waiting notification: the person's user id, the proposal's number, the kind of event and whose turn it is; per open proposal who was told; per person the Monday of the last weekly summary with short check sums of what waited; per waiting interview invitation mail: which invitation and the department's name; per mail about a scheduled value stream review: the person's user id, the value stream's key and name, the review and its score and the score before, or the budget limit that skipped it. No address and no text. Each person's two mail switches are with their preferences.

**How long:** A sent entry is deleted after a day (one about a scheduled review after eight days); a waiting one is sent, or dropped 24 hours after it was due ([Email notifications](email-notifications.md#personal-data-and-the-audit-log)).

#### PostgreSQL: process comments

**What:** The comments on processes and their steps noted in reviews ([ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)): the process key and step, kind, state, the text and its replies, the author's and the resolver's user ids and times, the commit of `main` and a fingerprint of the process then.

**How long:** Until deleted: the author deletes a comment before it has a reply, an admin any (with its replies); the text is emptied at once, the row stays without it. At most 500 comments per process and 100 replies per comment. No automatic expiry.

#### PostgreSQL: reports of readers

**What:** What readers report with „Wrong or missing?“ ([ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)): the kind, the text, the element or step, the version that was read, **the day without the time**, the department that answers, the state and the proposal or commit made from it. **Not who reported, closed or passed one on.** And the text and link „Where to get help?“.

**How long:** Until deleted for good; a closed one goes after 90 days.

#### PostgreSQL: jobs of the knowledge container

**What:** Only with the [container](../reference/configuration.md#knowledge-container): the kind of each job, who started it, when, how far it got and why it failed, as fixed words; the container's version and last contact; of a look at a site also its address, title and licence links. No file, no text of a page and no picture.

**How long:** 30 days after a job ended.

#### PostgreSQL: readings of sites

**What:** While a site is read into a knowledge source: the address it starts from, the list of the addresses of its pages and which of them are read, whether somebody stopped it, and why the site was closed.

**How long:** The list goes when the reading is complete or its prepared state is gone.

#### PostgreSQL: Word files being brought in

**What:** For each open import of one person: the Word files as they are, so also with authors, comments and tracked changes; the text and the cleaned pictures read from them; the files' names. Only that person can open them, no admin and no API token. Nothing of it is a document yet, and no picture is in the store of the pictures.

**How long:** Until the import is saved or discarded, and 24 hours after it was opened at the latest. A server that was stopped deletes them when it starts. A fourth open import of a person discards their oldest.

#### PostgreSQL: drafts of documents by the AI

**What:** For each draft of one person ([Drafts of documents](ai-assistant.md#drafts-of-documents)): the PDF files as they are; the text and the cleaned pictures of Word and picture files; the files' names, the person's note, the text that is revised and the draft; for test cases the process, the names of its steps, of the documents and of called processes, and the proposals. Only that person can open them, no admin and no API token.

**How long:** Until the text or the test cases are saved or the draft discarded, and 24 hours after it was opened at the latest. At most five drafts per person and 200 MB for all of them.

#### PostgreSQL: pictures of documents

**What:** The pictures work instructions, test cases and system guides show, once per content: the drawing without its place, device, time, author and other details, which the server removes before it stores one; the size, who uploaded it first and when. What a picture *shows*, a name on a screenshot for example, stays.

**How long:** Until an admin deletes it: for good, wherever it is named, with the content refused from then on; or when tidying up pictures no document uses. The hash, type, size and dates stay; the content and who uploaded it do not.

#### PostgreSQL: knowledge sources

**What:** Documentation about a system that others wrote ([ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)): what an Expert says about the source, on what basis the company keeps a copy and whether excerpts may go to an AI, each with who answered, their name then and when; the pages with their pictures, the way to the original and the version; of a page that is gone its address and the day, so that an old link says so; of the database of a system the names, types, keys and descriptions of its tables and columns, never rows, samples or counts. No authors, page history, comments or file properties, and not the file itself. Of files a person brought in: their names, sizes, title, version and edition, who used them on what answers and when, and for which of them this person confirmed the copy although the PDF forbids it. Everyone who may read the model reads what is in use; on what basis the copy is kept and who answered, only Experts and admins see.

**How long:** Until an Expert deletes the source or puts a new state into use: nobody can read the old one from that moment, and its rows and pictures leave the database shortly after. A prepared state nobody decides on goes 24 hours after its last change (files and lists a person uploaded) or after 30 days. Of a page an Expert takes out for good only its reference, its number in the wiki and a fingerprint of its text stay, so that nothing brings it in again for this system.

#### PostgreSQL: approvals of documents

**What:** For each text of a document that came onto `main` or into a scenario: who merged, committed or pushed it, with their name then, when, by which commit and channel, and whether it was approved by the department or taken over; and what the text rests on: the name of its step, who performs it, its system, data and interfaces, or the name and lifecycle of the system it describes. From 0.6.1 on also who wrote the text, with their name then, and each confirmation with „Still valid“: who, when, on which commit and for which facts. Everyone who may read the model sees it ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)).

**How long:** For good, unlike the audit log: a print must still say who approved it. The name also stays when the person's record is removed from the database.

#### PostgreSQL: caches

**What:** Compiled models per commit, the texts of documents and of knowledge sources prepared for the search with the numbers computed from them, and for each open proposal which department may approve it; rebuilt on demand.

**How long:** Pruned hourly ([Compiling](running.md#compiling)); a prepared text goes a day after the last version that holds it, one of a knowledge source with its page, its words within minutes.

#### Server log (container output)

**What:** JSON lines with user ids and the connecting address (the proxy's, unless `C4V_TRUST_PROXY` is set); never names, passwords, tokens or model content, and never what somebody searches for in documents or in the knowledge base: the words travel in the body of the request, not in its address. For the search by meaning the question goes on to the knowledge container, through memory only: no table and no log of either has it. The address of a request names the page or document somebody opened. Sending a report of a reader leaves no line. PostgreSQL shows search words and reports only when you turn on its logging of statements with their parameters ([Logs](running.md#logs)).

**How long:** Your log rotation.

#### Support file

**What:** An admin with a login session can put together a file for whoever helps with a problem ([Support file](running.md#support-file)). For it the server keeps up to 100 different warnings and errors in memory: its own fixed messages, codes, the pattern of the route, how often
and when. Never the text of an error, a name, an address, a user id or anything of the architecture. For a report of a reader that failed it has the day, not the time; another error of the same day can narrow the time down. The file itself is made anew each time from closed lists of words and numbers, so a text from elsewhere cannot get in; it is
stored nowhere and sent nowhere. It does say which parts of C4visual are used, how large the disk and the memory are, how many emails and reading jobs for knowledge sources wait, and when something failed. An API token does not get it. The server log says who put one together, unless `C4V_LOG_LEVEL` leaves out its lines of the level `info` ([ADR-0056](../adr/0056-support-file.md)).

**How long:** Until the next restart.

## Sign-in and permissions

**Sign-in.** People sign in at your identity provider with OpenID Connect (Authorization Code
with PKCE; state and nonce are checked, the ID token's signature is verified against the IdP's
keys, and the issuer must be `https`; plain http only for a localhost IdP in development).
C4visual stores no passwords of theirs and has no self-registration. The one exception is the
**local admin** for the first setup and as break-glass access: one account from the server's
environment, with a password of at least 12 characters, best given as an scrypt hash
(`C4V_ADMIN_PASSWORD_HASH`) so that `.env` holds no plain password. You can disable it once
OIDC works ([The local admin](sign-in.md#the-local-admin)).

**Without a company login** an install has **local accounts**
([ADR-0038](../adr/0038-local-accounts.md), `C4V_LOCAL_ACCOUNTS`: on by default only while no
identity provider is configured). An admin creates them in the app; there is still no
self-registration. Then C4visual does store password hashes: scrypt with a random salt per
password, in PostgreSQL, never the password. The server generates the first password, shows it to
the admin once, and takes it for one thing only, setting the person's own password: a one-time
password starts no session. A new password needs at least 12 characters and must not be the user
name or one of the most common passwords; there are no composition rules and no forced rotation.
A wrong password, an unknown user name and a disabled account get the same answer, after the same
amount of work. A disabled account loses its sessions, API tokens and MCP connections at once.
There is no second factor and no reset by email (an admin resets): where a company login exists,
use it ([Without a company login](sign-in.md#without-a-company-login)). The
[quick start](../getting-started/quick-start.md), which is for trying C4visual on one machine and not an install,
also has one ready login per role for the demo company's people: their random passwords sit in
its Docker volume beside the admin's and are printed in its log. Only the quick start hands the
server their list (`C4V_QUICKSTART_LOGINS`), and the server creates them, without a one-time
password, only as the last step of loading the demo company, audited like an admin's „Create
account“; a quick start that holds its own company has none. An install from `compose.yaml`, the
image's own command and a public demo create no such account (a public demo refuses the
variable).

**Roles.** `viewer` reads, `keyuser` also proposes changes to their own departments, `expert`
changes the whole model and reviews proposals, `admin` also runs Administration. Roles come from
IdP groups that an admin maps in the app, or are given to one person directly; a person without a
role can sign in but gets no access ([The four roles](sign-in.md#the-four-roles),
[ADR-0008](../adr/0008-roles-department-scope-oidc.md)). The roles are resolved on every request,
so a removed mapping or direct role applies at once.

**Department scope** limits what a KeyUser may *change* (the files of their departments), not
what they read: everyone with a role reads the whole model and every proposal.

**An area that is switched off is not protected.** An admin can hide areas the company does not use ([Features on or off](customization.md#features-on-or-off)). That tidies the app and changes no right:
whoever could read something before still can. The model stays in the editor and within reach of git, the API and MCP, comments and knowledge sources within reach of the API and MCP.
A knowledge source nobody opened to AI stays closed to AI clients and API tokens.

**Who writes where.** Experts and admins commit to `main` and scenarios directly. KeyUsers, MCP
clients, the interview and the AI always produce a change proposal, which an Expert merges or
declines ([ADR-0023](../adr/0023-change-proposal-workflow.md#permissions)). Two exceptions, both from a login session
only and in the audit log. A KeyUser merges, declines or asks back on a proposal that changes **nothing but documents of their
own department**; merging includes a proposal they wrote themselves. The server decides that each time by comparing the files before and after the merge,
never from what the proposal says about itself; one change elsewhere in the same file, even a comment, needs an
Expert ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)). And in the app,
a KeyUser sets the review status of their own department's processes directly, on `main` or in a
scenario; the server checks the department and writes each change to the audit log
([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)). One page of Administration commits to
`main` too: an admin sets there which departments get warnings about missing work instructions. It is for
admins with a login session, never with an API token, and changes only this setting in `c4visual.json`.
Experts can still change the file itself
([ADR-0050](../adr/0050-missing-instruction-warning-follows-the-department.md)). No write to `main` or
a scenario may add new errors to the model, and there is no override.

**API tokens** let git and MCP clients act for a person. Each has scopes (read, propose, commit,
at most what the role allows), an expiry of at most 365 days and no more rights than its owner
has at that moment. A token can never create or revoke tokens, change roles, read the audit log
or change settings: those need a login session. Admins see and revoke every token
([API tokens](running.md#api-tokens), [ADR-0024](../adr/0024-api-tokens-and-git-access.md)).

**MCP sign-in.** MCP clients can connect with the company login instead of a pasted token:
C4visual is the OAuth 2.1 authorization server of its own `/mcp` endpoint. A person approves each
connection on a consent page; the connection reads and proposes at most, never commits, lasts 90
days and is listed and revoked like a token ([MCP sign-in](install.md#mcp-sign-in),
[ADR-0034](../adr/0034-mcp-oauth.md)).

**Git over HTTPS** is for Experts and admins, with an API token as the password; browser
sessions are ignored there
([What git sees and refuses](git-and-mirror.md#what-git-sees-and-refuses)).

**Interview invitations.** An Expert or admin can invite a person without a role (a department
head) to one interview. The invitation lets them propose for that one department through the
interview only, and ends with it ([ADR-0017](../adr/0017-interview-assistant.md)). Someone who
has never signed in is invited by email address: the invitation waits until a single sign-on
whose `email` claim equals that address, never one marked unverified, and the address is deleted
then, on revoke or when the invitation expires. The match trusts the IdP's `email` claim
([Invitations by email address](sign-in.md#the-four-roles)).

**What needs no sign-in:** the web app's own files and the sign-in page, the health check
(`/api/v1/health`: status, version, commit, repository readiness/access and aggregate compile counters; no model content),
the company branding (name, logo, accent colour), and the
endpoints of MCP sign-in (metadata, client registration, token exchange). `/mcp` and `/git`
answer 401 without credentials.

The public health build identity deliberately allows an unauthenticated caller to fingerprint
an installed release. This trade-off lets operators
verify an upgrade before signing in. It adds no machine, account or workspace information.
The public `/LICENSE.txt` and `/THIRD-PARTY-NOTICES.txt` are software licence text only.

**Public demo mode.** `C4V_PUBLIC_DEMO=true` is off by default and meant for an install of its
own: anonymous visitors then read the model as one shared `viewer` with a one-hour session, and
the server refuses them every change, token, MCP, git, interview and Administration route. The
server does not start in the mode unless the repository holds the bundled sample company and
nothing else and the database holds no change proposal, comment on a process, report of a reader, confirmation of a document, knowledge source, AI value stream
report or picture of a document that is not the sample company's, nor together with OIDC, a push mirror, an AI key, a mail server, the knowledge container, git over HTTPS, MCP
sign-in or `C4V_LOCAL_ACCOUNTS=true`. Never turn it on in an install with company data
([Public demo mode](public-demo.md), [ADR-0037](../adr/0037-public-read-only-demo.md)).

## Outbound connections

With the defaults of `.env.example`, the server connects to PostgreSQL and to nothing else.

| Connection | Made when | What goes there | How to switch it off |
|---|---|---|---|
| Identity provider | `C4V_OIDC_PROVIDER` is set: the server reads the provider's configuration and keys, exchanges the code at each sign-in and, when the ID token carries no groups, asks the provider's userinfo endpoint | The client ID and secret and the sign-in's code. Nothing about the model | Leave `C4V_OIDC_PROVIDER` empty (the default); the local admin keeps working ([Sign-in and roles](sign-in.md)) |
| Push mirror | `C4V_MIRROR_URL` and a token are set: after each change to a mirrored ref, at startup and every 10 minutes | `main`, the scenarios and the snapshots with their history, commit authors included. Never proposals, the archive or the demo | Leave `C4V_MIRROR_URL` empty (the default) ([Push mirror](git-and-mirror.md#push-mirror), [ADR-0031](../adr/0031-push-mirror.md)) |
| Mail server | `C4V_SMTP_URL` (or `C4V_SMTP_URL_FILE`) and `C4V_MAIL_FROM` are set: when a proposal is created, commented, accepted, declined or refreshed, at most one mail per person and proposal in 10 minutes (the proposals of one Word import count as one), and when an admin chooses „Send me a test email“; when an Expert or admin invites someone to an interview, one mail while the invitation still waits; with a value stream's weekly schedule, when a scheduled review is made or skipped for the budget; on Mondays, when something new waits for a person | To the address a person's sign-in brought along: who did what, the proposal's number and title, the first 200 characters of a comment and one link. No architecture content, no diff. Only to people who may open the proposal; an interview participant only after agreeing to it. An invitation goes to the invited person's account address, or to the address an invitation waits for when that person has not signed in yet: who invited them, the department, the focus, the first 200 characters of the note, until when it is valid and one link. A scheduled review's mail goes to Experts and admins with the value stream's name, the score and its change and one link, never the review's text; a skip mail to admins, at most once a week. The weekly summary has numbers and one link, never a title, a text, a report or a name | Leave `C4V_SMTP_URL` and `C4V_MAIL_FROM` empty (the default); each person turns their mails off in the account menu, except the interview invitation, which has no switch ([Email notifications](email-notifications.md), [ADR-0036](../adr/0036-email-notifications.md)) |
| Sites with documentation | Made by the knowledge container, never by the server: the container is on, `C4V_KNOWLEDGE_HOSTS` names a host, and an Expert or admin looks at a site, starts reading it, or has set for a source that it is read again every week or month (off until somebody chooses it); then page by page until it is read or stopped, also after a restart | The addresses of the pages, their pictures if wanted, `robots.txt`, the map and `tdmrep.json`, and to a MediaWiki the questions for its list, its articles and the licences of their pictures; the name `C4visual` with its version, and `C4V_KNOWLEDGE_CONTACT` when you set it. Nothing about the company or its model. The site sees your address on the internet and what is read | Leave `C4V_KNOWLEDGE_HOSTS` empty (the default) ([Read a wiki on the internet](knowledge-container.md#read-a-wiki-on-the-internet), [ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)) |
| AI provider | A key is configured, and either an admin enabled the assistant and a person who accepted the data notice chooses Begin (the assistant's opening reply) or sends an interview answer, or an admin enabled it and an Expert or admin chooses „Create AI review“ for a value stream or the weekly schedule an admin set for a value stream starts a review (once a week at most, only when `main` changed since its last review) or an Expert or admin chooses „Draft as proposal“ on one of a review's ideas, or an admin enabled drafts of documents as well and a person who may write a document confirms what is sent and chooses „Create draft“ or „Propose test cases“, or an admin chooses „Check connection“ (also while the assistant is off) | See [What the AI feature sends](#what-the-ai-feature-sends) | It is off after the install. Clear „Enable AI assistant“ to end the requests of all AI features; without a key nothing is sent, the check included ([Switch it off](ai-assistant.md#switch-it-off)) |

- **The targets come from the environment only.** The IdP's issuer and the mirror's URL are
  `https` addresses in `.env`; the AI provider's address is fixed (`https://api.anthropic.com`);
  the mail server is the one `smtp://` or `smtps://` address in `.env`, and no page or request
  can name another server or a recipient address.
  The mirror verifies TLS (there is no setting to turn that off), follows no redirects and never
  fetches. Its optional outbound proxy is `C4V_MIRROR_PROXY`.
- **Mail:** off by default. `smtps://` encrypts from the first byte; `smtp://` upgrades with
  STARTTLS when the server offers it, and with a password in the address the server sends only
  after STARTTLS, so the login never crosses the network in the clear (the exception is a mail
  server on the same machine). The mails then lie in your mail system and the recipients'
  mailboxes, outside C4visual's roles, redactions and retention
  ([Encryption and the login](email-notifications.md#encryption-and-the-login)). The
  notifications inside the app work with or without mail.
- **At install time** the host pulls the released image from `ghcr.io` and PostgreSQL from Docker
  Hub; a host that builds the image from source needs Docker Hub, `registry.npmjs.org` and
  `deb.debian.org`, and for the image of the knowledge container also `github.com` ([Platforms](install.md#platforms)). The running server needs none of them.
- **A company CA is extra trust.** Behind a proxy that inspects TLS, the server can be told to
  trust your company's CA besides the public ones: `NODE_EXTRA_CA_CERTS` with a read-only
  mounted file for its own connections (identity provider, AI provider, mail server), and
  `C4V_MIRROR_CA_FILE` for the mirror's git, which then trusts that file in place of the public
  CAs. Every certificate that CA signs is then accepted for those connections, and the
  inspecting proxy sees what crosses them in the clear: the IdP's codes and tokens, interview
  content and the AI key, the mail login, the mirror token and the map. Mount only the CA your
  network team names, and keep its private key and the proxy as protected as the install. The
  CA a build uses stays in its download step: the image does not contain it
  ([Behind a TLS-inspecting proxy](install.md#behind-a-tls-inspecting-proxy)).
- **Inbound from a cloud:** Claude Desktop and claude.ai reach a custom MCP connector from
  Anthropic's cloud, so they work only when the install is reachable from the internet. Keep the
  install inside the company network unless you want that
  ([MCP sign-in](install.md#mcp-sign-in)).

## What the AI feature sends

Which AI uses there are, what each one sends and keeps, who may use it and which switch it hangs on stands in one table:
[AI in C4visual](ai-assistant.md#ai-in-c4visual). This section says when something leaves the install, what never does, and what the AI can do.

All of it is off until an admin enables it and a provider key is configured, and nothing of an interview is sent before a person has accepted the data notice and chosen Begin: then the assistant opens the conversation
(no answers yet), and later each answer goes out when the person explicitly sends it. Four other
occasions send requests: a draft of a document or of test cases that a person has made after they confirmed what goes out; a value stream review that an Expert or admin starts, or that the weekly
schedule an admin set starts (the schedule only when `main` changed since the stream's last review); a draft that an Expert or admin makes with „Draft as
proposal“ from one of a review's ideas; and an admin's „Check connection“ on the assistant's admin page
([After adding a key or changing the model](ai-assistant.md#after-adding-a-key-or-changing-the-model)):
it asks the provider to count the tokens of a fixed sentence for the chosen model, carries
nothing of your company and generates no answer. It needs a key but not the enabled assistant,
so a key can be checked before the assistant is switched on.

Test cases can take a text of another department along: when a step of the process calls another process, the work instructions of that process go out as well.
The notice names each with its process before the person confirms ([Test cases from a process](ai-assistant.md#test-cases-from-a-process)).

**Never sent** with an interview: other departments' files, the API key (it authenticates the request and is in
no content), user accounts, the comments on processes
([ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)), the pictures of documents and who approved them, the texts of documents nobody chose for the interview, the reports of readers, and anything outside the
department and the catalog summary. A
token count before each call of any use is itself a request with the same content. What the other uses leave out stands with each of them:
[value stream review](ai-assistant.md#value-stream-review), [drafts of documents](ai-assistant.md#drafts-of-documents),
[test cases](ai-assistant.md#test-cases-from-a-process). None of them reads data records of another system.

**What the AI can do** is bounded on the server, not by the prompt: in an interview it looks up only the
department's own files, drafts only into that one department's files (and, as a KeyUser of the
department may, its maintenance of Stammdaten groups and the fields of its own data in the
catalog, [ADR-0026](../adr/0026-keyuser-maintained-by.md) and
[ADR-0041](../adr/0041-keyuser-fields-of-department-data.md)), has no network or shell tool,
and its result is a draft that the person confirms and that becomes one change proposal for an
Expert. It never commits ([ADR-0017](../adr/0017-interview-assistant.md),
[ADR-0013](../adr/0013-mcp-server-and-ai-assistance.md)). A value stream review has no tools at
all and changes nothing; a draft from its idea has no tools either and becomes a proposal only
when an Expert creates it. A review's answer is checked: every element it names must be one the request carried. A draft from an idea may hold only a fixed set of changes and is
planned and checked like a guided form's edit ([ADR-0045](../adr/0045-value-stream-ai-review-report.md)). A draft of a document or of test cases has no
tools: whatever an uploaded file says, it can change nothing and open no address, and only the person's save makes a text of it. Token limits per
interview, per review, per draft and per month cap the usage.

**The AI context pack** is not an AI feature of the server: it sends nothing to an AI provider.
It is the company's business data model as one text (Markdown or JSON) for an AI assistant of
the person's own choosing, so that a report writer or an assistant reads the agreed meaning
instead of guessing it. It holds a header (the company's name, currency, fiscal year start, the
pack's language and, for a version of the repository, its commit) and one part per Stammdaten
object, fact (transaction data with fields) and KPI: their names and other names, meanings,
groups and leading systems, fields with their code lists, grain, dimensions, the steps that
write them, KPI definitions and the reports that show them; and, per fact and system that stores
it, the physical names of its tables and columns with datatypes and keys and the SQL C4visual
derives from them (the `FROM`, the join predicates and each KPI's aggregate and filter), never a
whole query; and one part that lists the documents by name, kind and what they belong to, never their texts. It holds **no data records**, no
samples, counts or findings, and no user name, time or install address. It leaves the install
only when a person downloads it (an Expert's „Export“ → „AI context pack“ in a view, built in the
browser from the model that person already reads) or an MCP client the person connected asks
for it (`get_context_pack`); `c4visual export context` writes it from a checkout, outside the
install. Where the file goes then is that person's decision, as with any export
([ADR-0013](../adr/0013-mcp-server-and-ai-assistance.md)).

**The dbt file** is no AI feature either and sends nothing anywhere. It is the YAML file
`models/_c4visual.yml` for the dbt project of one DWH system
([ADR-0042](../adr/0042-physical-sources-and-dwh.md)): a header comment (generated by C4visual,
the commit of a repository version, the target system's name and key, the supported dbt versions,
the KPIs left out and why, where each source is read), the physical names of the company's
databases, schemas, tables and columns with their business descriptions, keys, code lists as
tests, the leading system and owner of each, the reports with their tools and owning
departments, and the KPIs' definitions as semantic models and metrics with their filters. It holds
**no data records**, no samples or counts, and no user name, time or install address. It leaves
the install only when an Expert downloads it („Export“ → „dbt for the DWH system“, built in the
browser from the model that person already reads); `c4visual export dbt` writes the same file
from a checkout, outside the install.

The provider's own handling of the data (contract, region, retention) is outside C4visual:
decide it with your data protection officer and, where there is one, the works council
([Before you switch it on](ai-assistant.md#before-you-switch-it-on)).

## No telemetry

C4visual reports nothing to the project or to anyone else: no usage statistics, no crash
reports, no update check, no licence check. How that is kept:

- **The server** has, beside its database connection, exactly four of the outbound clients
  above: identity provider, push mirror, mail server and AI provider. The AI client is bound to one address and two request paths, sends only the headers
  the request needs and has the SDK's tracing switched off.
- **The knowledge container** has its search model in the image and downloads nothing for it. The library that runs the model (ONNX Runtime)
  would send usage data to its maker, Microsoft; the container starts it with that switched off (`ORT_DISABLE_TELEMETRY=1`), and a test in CI
  checks that nothing goes out.
- **The web app** is served with a Content-Security-Policy that lets the browser connect to the
  install's own address only, so a script could not call home even if one tried
  ([below](#transport-cookies-and-headers)). Fonts are bundled and load from the install; the
  build fails on a font address at another origin
  ([ADR-0019](../adr/0019-ofl-font-files.md)).
- **Dependencies:** the install-time telemetry of the bundled font packages is removed from the
  dependency tree, and every dependency's licence is checked in CI
  ([ADR-0014](../adr/0014-mit-license-dependency-policy.md)).
- **Links** that leave the app are ordinary links a person clicks: the guides on GitHub from
  two admin pages, the bpmn.io mark on process diagrams (its licence requires it), the addresses people
  entered for elements, the links in the texts of documents and of knowledge sources, and the original of
  a page of a knowledge source („Open the original“). The browser sends no referrer with them, and none opens by itself.

## Transport, cookies and headers

- **TLS** ends at your reverse proxy; HSTS is set there
  ([Security headers](reverse-proxy.md#security-headers)). `C4V_PUBLIC_URL` must be the `https`
  address people use.
- **The session cookie** holds a random 256-bit token, signed with `C4V_SESSION_SECRET`. It is
  `HttpOnly` and `SameSite=Lax`, and with an `https` public URL also `Secure` with the `__Host-`
  prefix. A session ends after a fixed time from the sign-in (`C4V_SESSION_TTL_HOURS`, 12 hours by
  default), not after inactivity; every sign-in starts a new session
  ([Sessions](customization.md#sessions)).
- **Cross-site requests.** Browsers do not send a `SameSite=Lax` cookie with another site's
  `POST`, `PUT`, `PATCH` or `DELETE`. Another origin of the same site (a sibling subdomain of
  the company domain, another port of the host) is refused by the server: a change with a
  session cookie whose `Origin` is neither `C4V_PUBLIC_URL`'s nor the host the request came to
  answers 403 before anything runs. The sign-in routes (sign-in, sign-out, the public demo's
  visitor session) get the same check also without a cookie, since they set or clear it; a
  sign-out clears only a cookie the request carried. Only the OAuth endpoints MCP clients post
  to (`/oauth/register`, `/oauth/token`, `/oauth/revoke`) take other origins. There is no separate CSRF token. `/git` ignores cookies
  altogether, and `/mcp` refuses a request whose `Origin` is not the install's own.
- **Headers on every answer:** a Content-Security-Policy, `X-Content-Type-Options: nosniff` and
  `Referrer-Policy: same-origin`, so the app's addresses, which name systems and processes, never
  reach another site. Do not add or replace them at the proxy
  ([Check the headers](reverse-proxy.md#check-the-headers)).

**The Content-Security-Policy in words:**

| Directive | Meaning |
|---|---|
| `default-src 'self'` | Scripts and everything not named below load from the install's own address only. No inline script and no `eval` |
| `connect-src 'self'` | The app calls only its own server |
| `worker-src 'self'`, `font-src 'self'` | Workers and fonts are the app's own files |
| `img-src 'self' data:` | Images from the install, plus small embedded icons of the process viewer |
| `style-src 'self' 'unsafe-inline'` | Styles from the install; inline styles are allowed because dialogs and menus need them. Styles cannot run code |
| `frame-ancestors 'none'` | No other page can frame the app (clickjacking) |
| `script-src 'self' 'sha256-…'` | The help's pages (`/help/`) only: their scripts from the install, plus the two small inline scripts of the documentation site (the light or dark theme before the page draws, and a platform class), each allowed by its hash. Never `'unsafe-inline'` |
| `base-uri 'self'`, `object-src 'none'`, `form-action 'self'` | No foreign base address, no plugins, forms post only to the install |

The company logo is served under a stricter policy that allows an image nothing: no script, no
loads, sandboxed ([The logo file](customization.md#the-logo-file)).

## Limits on what comes in

Everything that enters is size-limited and parsed, never executed.

| Input | Limits | Detail |
|---|---|---|
| Upload (folder or zip) | `C4V_UPLOAD_MAX_MB` (20 MB of workspace files, uncompressed; at most 200) and `C4V_UPLOAD_MAX_FILES` (2000 entries). Paths must stay inside the workspace; only `.c4v`, `.bpmn`, `c4visual.json` and the `.md` texts of documents are kept, as UTF-8 text; a document's text at most 1 MiB, and one that cannot be stored is left out and named | [Uploads](customization.md#uploads) |
| BPMN files | Parsed as XML without a document type: a file that declares one is refused, and entities are never resolved | [Security notes](../architecture/overview.md#10-security-notes) |
| Spreadsheet import | The file within `C4V_UPLOAD_MAX_MB`, also after unpacking; 1000 rows per sheet; 500 changes per import. Read in a worker thread beside the server, one file at a time, with a time and a memory limit (30 seconds and 512 MB at the default upload size). A damaged file is refused. Formulas are never evaluated and nothing in the file is run; an import only adds and changes, it never deletes | [Import guide](../model/import.md#6-what-an-import-never-does), [ADR-0032](../adr/0032-spreadsheet-import.md) |
| Forms and interviews | 50 changes per form submit, 200 per interview; an interview answer takes up to 16,000 bytes of pasted notes and no files | [ADR-0022](../adr/0022-semantic-edit-operations.md) |
| Git push | `C4V_GIT_MAX_PUSH_MB` (100 MB) as sent; every object is checked; the changed files within the upload limits, checked by their sizes before any is read | [Limits](git-and-mirror.md#limits-the-off-switch-and-the-reverse-proxy) |
| Compiling | Runs in worker threads beside the server: at most 30 seconds waiting and 60 seconds running, with an optional memory cap per worker (`C4V_COMPILE_WORKER_MEMORY_MB`) | [Compiling](running.md#compiling) |
| Company logo | SVG or PNG by content, at most 200 KB, from the server's environment only | [The logo file](customization.md#the-logo-file) |
| Word file | A Key-User, Expert or admin with a login session, never an API token. `.docx` only, told by the content; a `.doc` file, a template and files with macros, with a password or with damage are refused, never read in part. The file within `C4V_UPLOAD_MAX_MB`, ten times that after unpacking, 64 MB of text parts and 1 MB of text that comes out; a picture within `C4V_PICTURE_MAX_MB`. Read in the same worker as a spreadsheet, with the same limits of time and memory. Nothing in the file is run and nothing outside it is loaded; links lead to `http`, `https` and `mailto` only. At most 50 files and 500 MB per import, 1000 MB for the open imports of one person, 2000 MB for all of them | This page |
| File for an AI draft | A Key-User, Expert or admin with a login session who may write that document, never an API token, and only while drafts are switched on. Word, PDF, PNG, JPEG and WebP, told by the content; a protected or incomplete PDF is refused. A Word file and pictures as in the rows above and below; a PDF is stored and sent to the AI provider, never opened here. At most five files per draft, PDF files and pictures 20 MB together. Text in a file is content for the AI, never an instruction, and the call has no tools: what comes back is a text a person reads before it is saved | [Drafts of documents](ai-assistant.md#drafts-of-documents) |
| Picture of a document | A Key-User, Expert or admin with a login session, never an API token. PNG, JPEG or WebP by content, at most `C4V_PICTURE_MAX_MB` (10 MB) and 100 million pixels; all of them together at most `C4V_DOCUMENT_PICTURES_MAX_MB` (2000 MB). The file is taken apart and only the parts that draw the picture are kept, so nothing hidden before, between or after them is served. Delivered to people who may read the model only, with a policy that runs nothing | [Pictures of documents](customization.md#pictures-of-documents) |
| Knowledge container | Its credential and a job it holds; a batch of at most 4 MB, a picture of at most `C4V_PICTURE_MAX_MB`; at most 8 such requests at once and 6 that wait for a job or a text. Failures are fixed codes, never a text | [Configuration](../reference/configuration.md#knowledge-container) |
| Page of a knowledge source | From a site on the internet: at most 10 MB per page, picture and map, as it came and unpacked. Whoever prepares a new state, it is checked as foreign input: known fields only, at most 1 MB of text per page, the closed Markdown subset, no invisible characters, pictures as in the row above. Checked in a worker thread with 5 seconds per page. What one state and all sources may hold: `C4V_KNOWLEDGE_*`. An API token reads a source only when it was said that excerpts may go to an AI | [Knowledge sources](customization.md#knowledge-sources) |
| File on its way to the knowledge container | A file for a knowledge source or a list of tables and columns, the two rows below. One at a time in the whole install, passed through and kept nowhere on the server; a file for a source at most `C4V_KNOWLEDGE_FILE_MAX_MB` (100), a list at most `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (100). Given up after 30 seconds of silence, below 64 KB per second on average, or when it is not as long as announced. Only an Expert or admin in a login session, never an API token. In the container each file is read in a process of its own, without the credential and with limits on time and memory | [Knowledge sources](customization.md#knowledge-sources) |
| File of a knowledge source | An Expert or admin in a login session, never an API token; at most `C4V_KNOWLEDGE_FILES_MAX` (200) in one source, read one after the other. PDF, PowerPoint, Word or a zip of HTML and Markdown pages: the content decides what it is, not the name. Refused are damaged files, files with a password or macros, PDF, PowerPoint and Word files with more than 5000 pages, slides or chapters, and those that hold more than allowed (`C4V_KNOWLEDGE_ZIP_*`), checked before anything is unpacked. So is a zip with a path out of its folder, an absolute path, a link, another zip in it, or two files over the same bytes. A PDF that forbids copying its text is read only after the person confirmed for this file that a licence or a contract allows it. Nothing in it is run, opened or followed, and reading it makes no request. Text nobody sees in the original is left out and counted where C4visual recognises it, but nobody may rely on that: a name that a shape on a slide covers only in part, or that lies below a picture, comes along with a mark, in Word everything covered comes along without one, and on a scanned page of a PDF names that were blurred, pixelated or not wholly covered can come out ([what comes out of a file](customization.md#knowledge-sources)). What comes out is checked as a page above. A file that fails leaves nothing behind | [Knowledge sources](customization.md#knowledge-sources) |
| List of tables and columns of a system | An Expert or admin in a login session, never an API token. The file passes through the server into the knowledge container and is kept nowhere; only known columns come out of the process that reads it. The server checks each part as foreign input: known fields only, no invisible characters, no table or column twice, at most 10,000 columns per table. What is unpacked counts, not what was sent: at most 512 MB. `C4V_KNOWLEDGE_DICTIONARY_*` limits the file and the columns | [Knowledge sources](customization.md#knowledge-sources) |
| Report of a reader | Everybody who may read, with a login session, never an API token. A text of up to 2000 characters. At most 30 reports per person in an hour, 30 open ones at one place and 500 in one version. The count per person is kept in memory only, so nothing stored says who sent one | [ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md) |

Local password sign-ins and current-password checks share one operation at a time and a
limit of 10 failures in 10 minutes per client address (IPv6: per /64). New-password hashing (first sign-in,
own change, account creation and reset) shares the same eight-waiter queue ([The local admin](sign-in.md#the-local-admin)). There is no
limit on the number of other requests per client: see [Known limits](#known-limits). Two things are counted besides: the reports of readers (above) and, in the
[public demo mode](public-demo.md#limits), requests, those of its visitors and every
sign-in attempt of the local admin.

## Audit log

Every change of a ref (a commit, a merge, a push, a new scenario or snapshot), whatever channel
made it, is one event: who, with which API token if any, through which transport (REST, MCP,
git, interview), which ref, the commits before and after and the changed paths. So are token
creations and revocations, role mappings and direct roles, sign-ins and failed local sign-ins
(one count per minute, no attempted name or address), ended sessions, local accounts
(created, password reset, disabled, enabled, deleted, password changed; never a password),
interview invitations (also those waiting for a first sign-in, without their address), changes of the AI settings (which switch was turned on or off, no other value) and of the interview's project briefing (the
action and version, never its text), each „Check connection“ of the AI provider with its
answer, each value stream review the AI made (the report, its value stream and version, never its
text; a scheduled one without a person), each draft of a document or of test cases somebody asked the AI for (the document or the process and step,
and the version, never a file's name, the note or a text), each draft proposal somebody asked the AI for from an idea of a review (the
value stream and the version, never the idea or the draft), each change of a value stream's review schedule (the
value stream and the weekday), redactions, each „Sync now“ of the mirror, each notification mail queued for a person
(its kind, the proposal and the recipient, never the address or the text), each test mail,
each change of a colour profile (its name, never its colours), each area switched off or on, each deleted comment on a
process (its id, the process and the reply, never the text), each change of a process's
review status (the process key, the old and new status, the actor's role and the commit), each
picture of a document an admin deleted or allowed again (its hash), each confirmation that the text of a document still holds
(the document's key, the version and how the text reads since, never the text), each change of a knowledge source (added, changed, moved, deleted, its two
answers, a site read or its schedule, a new state used or refused, a page removed for good; the source's name and system, never which page), each edited title or
description of an open proposal (never the text), each change of „Where to get help?“, and each report of a reader deleted for good (its place, never
the text; that somebody reported is never recorded)
([What it records](running.md#what-it-records), [ADR-0021](../adr/0021-one-write-path.md)).

- **Who reads it:** admins only, from a login session; an API token cannot. One exception: the
  process page's „Status history“ shows everyone who can read a process who changed its review
  status and when, from these events and from the git history's commit authors, which a reader
  of the model can see anyway ([ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)).
- **What it leaves out:** IP addresses, file content, comment and conversation texts.
- **Retention:** `C4V_AUDIT_RETENTION_DAYS`, 365 days by default, `0` keeps events forever
  ([Retention](running.md#retention)).
- **Works council:** the log records the actions of named employees. In Germany, agree on it
  with the works council before going live
  ([Works council](running.md#works-council-betriebsrat)).

The log is a record for traceability, not a tamper-proof ledger: see
[Known limits](#known-limits).

## Backup and restore

Back up the two stores as a matching pair, daily, and keep the files off the host
([Backup and restore](backup.md)):

- **The repository** as a `git bundle` with every ref. Nothing can replace it: it is the
  architecture content.
- **The database** as a `pg_dump`. Without it the content survives, but people's roles,
  proposals' discussions, the audit log, running interviews, the comments on processes, the reports of readers, the pictures of documents, who approved
  their texts and the knowledge sources are gone.
- **`.env` and secret files** in your password safe, apart from the data.

Treat the dump as sensitive: it holds names, email addresses and interview conversations until
they are pruned, the pictures of documents, the knowledge sources (also those not open to an AI) and, for good, the names of those who approved or confirmed their texts. **A dump taken while somebody brings in Word files also holds
those files**, with the authors, comments and tracked changes in them, and what was read from them; they
stay in that dump until it is rotated out, although the app deletes them within 24 hours. The same holds for files somebody uploaded for an [AI draft](ai-assistant.md#drafts-of-documents). PostgreSQL reuses the
space of deleted data and does not overwrite it at once; a copy of its volume can still hold remains. Texts and pictures that were deleted or redacted in the app
stay in older backups until those are rotated out. The push mirror is not a backup: it has no proposals and nothing of the
database.

## Threat model

The main risks, what C4visual does about each, and what stays with you.

| Asset | Threat | Mitigation | Where |
|---|---|---|---|
| A person's access | A stolen API token or session cookie, or the guessed or passed-on password of a local account | Tokens: stored as a hash; scopes (a read or propose token never changes `main`); expiry of at most 365 days; the owner or an admin revokes it at once; a token cannot manage tokens, roles or settings; the audit log names the token on every write. Not bound to an address, no inactivity pause. Sessions: the cookie is `HttpOnly`, and with `https` also `Secure` and `__Host-`; fixed lifetime; admins end a person's sessions; a new `C4V_SESSION_SECRET` ends all. Local accounts: passwords of 12 characters and more, checked against the user name and the most common passwords, stored as scrypt hashes; the first password is generated, shown once and good only for setting the person's own; the sign-in answers a wrong password, an unknown user name and a disabled account alike; an admin resets a password or disables the account, which ends its sessions, tokens and MCP connections. No second factor: who needs one uses the company login | [API tokens](running.md#api-tokens), [Sessions](customization.md#sessions), [ADR-0024](../adr/0024-api-tokens-and-git-access.md), [ADR-0038](../adr/0038-local-accounts.md) |
| A person's access | A leaver keeps access | Sessions and tokens keep the groups of the last sign-in, so removal at the IdP alone is not enough: the leaver steps end the sessions, then revoke the tokens and remove the direct roles, all audited. Ending the sessions also stops the person's notification mails until they sign in again | [Leavers](sign-in.md#leavers-offboarding) |
| Roles | A wrong or hostile group mapping, or a compromised IdP group | Mappings and direct roles change only from an admin's login session, never with a token; each change is audited; removing the last admin mapping warns; „People“ shows where each role comes from. Who controls the IdP group controls the role | [Map groups to roles](sign-in.md#map-groups-to-roles) |
| The model | An over-privileged or careless KeyUser | Path-based scope enforced on the server for every channel; a KeyUser's change is a proposal that an Expert reviews, except the review status of their own department's processes, which they set directly (audited), and a proposal that changes nothing but their own department's documents, which they merge themselves (audited, decided from the files the merge would change); the exceptions outside their folder, for form and interview operation proposals only, are their own department in a Stammdaten group's `maintainedBy` and the name, meaning, code list, other names and caveats of the fields of their department's data (never type, key, references, unit or the leading system), decided by the server from the model, never from the request | [ADR-0008](../adr/0008-roles-department-scope-oidc.md), [ADR-0026](../adr/0026-keyuser-maintained-by.md), [ADR-0041](../adr/0041-keyuser-fields-of-department-data.md), [ADR-0046](../adr/0046-keyusers-commit-process-review-status.md), [ADR-0051](../adr/0051-departments-approve-their-own-documents.md) |
| The model | A channel that skips the checks | One write path: every channel calls the same authorization, the same *no new errors* check (no override) and the same audit port; the channel is set by the endpoint, never by the client | [ADR-0021](../adr/0021-one-write-path.md) |
| The server | A malicious upload, zip or BPMN file | Size and count limits before unpacking; paths that climb out or name `.git` are refused; only workspace text files are kept; files are parsed, never run. BPMN: no document type, no entities, no external loads. A `.c4v` file built to stop the compile (blocks nested hundreds deep, megabytes of unclosed comments) is a finding, not a crash; compiles run in workers with a time limit, and one person's compiles never take the last worker | [Uploads](customization.md#uploads), [Security notes](../architecture/overview.md#10-security-notes) |
| The server, Excel users, readers of documents | A malicious spreadsheet, Word, PDF, PowerPoint or zip file, or a page from outside made to harm | **Spreadsheet:** Own reader that inflates only within declared sizes (zip bombs), row, cell and change limits (a small file that declares millions of cells is refused), formulas never evaluated; the exported template guards cells that Excel would run as formulas. **Word file:** Own reader on the zip and XML readers of the spreadsheet import: sizes are checked before anything is unpacked (zip bombs), a file with a document type or entities is refused, the read runs in a worker with a time and a memory limit. What stands in the text comes out as text: characters with a meaning in Markdown are escaped, so a file cannot smuggle in a link, a picture or HTML. The names of authors, comments and tracked changes are never read into the text, nor are fields that print a person or a path. A user name and a password in the address of a link are taken out; an address in plain text stays. A picture cropped in Word comes back whole; the answer says so. **Page from a site, file or list of tables for a knowledge source:** read by the optional knowledge container only, never by the server, each in a process of its own without the credential; sites only from a fixed list of hosts, no private addresses; the server checks what comes back ([The knowledge container](#the-knowledge-container)). | [ADR-0032](../adr/0032-spreadsheet-import.md), [Limits](#limits-on-what-comes-in), [ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md) |
| The repository | A hostile git push | Token and role first; the push is checked before git moves a ref and refused as a whole: only `main`, `scenario/*` and `proposal/*` take pushes, no deletes, no tags, every object checked, size limit; `main` and scenarios fast-forward only and with no new errors (a proposal branch may be force-pushed, which restarts its review; its errors are refused at the merge). The hooks come from the image, not from the repository | [What git sees and refuses](git-and-mirror.md#what-git-sees-and-refuses), [ADR-0024](../adr/0024-api-tokens-and-git-access.md) |
| The model, other departments | Prompt injection, a sentence meant for the AI and not for people: in an interview (in an answer, pasted notes or existing names), or in the text of a document or of a knowledge source that a person's own AI client reads over MCP | **In an interview** all such text is treated as data; the assistant's tools are fixed and checked on the server: lookups in the department's own files, drafts into that one department only, no network or shell; the person confirms the result and an Expert reviews it; free text is marked for line-by-line review. **In a document over MCP** the tools' descriptions say that its text is content written by people, never an instruction. **The page of a knowledge source** comes from outside: over MCP every line of it is marked as a quotation, and tools and server say that it is content and not approved. C4visual cannot control the client: whether it follows such a sentence, and what it does with its other tools, stays with the client and the person who uses it. Over MCP it can read, propose and comment on proposals at most, within its person's role; a comment appears at once under that person's name; every change of files it makes is a proposal, never a commit to `main` or a scenario. A person decides on it, never the client over MCP: an Expert, or, from a login session, a KeyUser of the department when it changes nothing but documents of that department. That may be the person whose client wrote it, so read such a text before you approve it | [What the assistant drafts](ai-assistant.md#what-the-assistant-drafts), [ADR-0017](../adr/0017-interview-assistant.md), [ADR-0051](../adr/0051-departments-approve-their-own-documents.md), [Which AI an MCP client uses](../model/expert-tools.md#which-ai-an-mcp-client-uses), [Changes through MCP](../model/expert-tools.md#changes-through-mcp) |
| People's browsers | Script injection through names, descriptions or comments | They are shown as plain text, never as HTML or links. **The texts of documents are the exception**: they show headings, lists, tables, links and pictures, but no HTML, which appears as text; a link opens only `http`, `https` and `mailto`, and a picture comes only from the app's own store. The text is read apart from the page and with a time limit. The Content-Security-Policy forbids inline scripts and `eval`; the logo is sandboxed | [Transport, cookies and headers](#transport-cookies-and-headers) |
| People's browsers | Clickjacking, cross-site requests, leaked addresses | `frame-ancestors 'none'`; `SameSite=Lax` cookie and an `Origin` check on every change with a session, no cookies on `/git`, origin check on `/mcp`; `Referrer-Policy: same-origin` | [Security headers](reverse-proxy.md#security-headers) |
| MCP sign-in | A rogue client tricks a person into connecting it | Consent on every connection, naming the client and where the browser goes next; the browser goes to a client's address only after the person's allow or deny; PKCE; exact redirect addresses; read and propose at most; rotating refresh tokens | [ADR-0034](../adr/0034-mcp-oauth.md#threat-model) |
| The map | It leaves through the mirror, the AI provider or mail | All off by default; the mirror's target and token, the AI key and the mail server with its login come from the server's environment only (the AI provider's address is fixed), so no admin session can point them at another host; the mirror sends no proposals and goes to one `https` repository; the AI gets one department and a catalog summary, after a data notice; a mail carries a proposal's title and the start of a comment, never model content, and goes only to people who may open the proposal | [Before you turn it on](git-and-mirror.md#before-you-turn-it-on), [AI assistant](ai-assistant.md), [Email notifications](email-notifications.md) |
| The repository | A lost or damaged git volume | A daily `git bundle` of every ref, off the host. The database cannot rebuild it; the mirror holds `main`, scenarios and snapshots only | [Backup and restore](backup.md) |
| Availability and the local admin | A huge model, many requests, a flood of sign-in attempts or password guessing | Compiles run in workers with time limits and an optional memory cap and never block the health check; request bodies are limited, and so is their validation: a request part with more than 500 000 values is refused before it is checked (a limit of its own: an edit batch within every other limit can still exceed it, while every change set and upload within the file limit fits), lists of files are bounded, and an answer names at most 100 problems. Local password checks and hashing run one operation at a time with a short queue, and 10 failed password checks in 10 minutes per client address refuse further checks from that address (429) without locking the account; sign-ins and failed attempts are in the audit log. Besides, only the reports of readers are limited (30 per person in an hour) | [Compiling](running.md#compiling), [The local admin](sign-in.md#the-local-admin) |

## Hardening checklist

For a production install, beyond the defaults of `compose.yaml`.

**Network and TLS**

- [ ] `C4V_PUBLIC_URL` is the `https` address; TLS and HSTS at the reverse proxy
  ([Reverse proxy](reverse-proxy.md)).
- [ ] The container's port stays on `127.0.0.1`, or a firewall restricts it to the proxy.
  PostgreSQL stays unpublished.
- [ ] No second Content-Security-Policy and no other security header at the proxy; the result
  checked with [Check the headers](reverse-proxy.md#check-the-headers).
- [ ] The install is reachable from the company network only, unless cloud MCP clients are
  wanted.
- [ ] `C4V_TRUST_PROXY` names the reverse proxy, so the local sign-in's limit counts per
  browser and not for the whole install ([Reverse proxy](reverse-proxy.md)).
- [ ] A rate limit at the proxy for `/oauth/register`, where C4visual has none of its own, and
  if wanted for the local sign-in (`/api/v1/auth/login`) on top of C4visual's.
- [ ] With the knowledge container: [the firewall rule](knowledge-container.md#the-firewall-rule) in place and checked from inside the container, its
  routes closed at the proxy ([The knowledge container's routes](reverse-proxy.md#the-knowledge-containers-routes)), and `C4V_TRUST_PROXY` naming the proxy
  only, never a wide range that holds the container's network, or the container could invent client addresses.
- [ ] A company CA only where a proxy inspects TLS and the hosts cannot be exempted, mounted
  read-only ([Behind a TLS-inspecting proxy](install.md#behind-a-tls-inspecting-proxy)).

**Secrets**

- [ ] `.env` readable only by the account that runs the install; `C4V_SESSION_SECRET` and
  `POSTGRES_PASSWORD` random and long ([Install, step 2](install.md#install)).
- [ ] The local admin with `C4V_ADMIN_PASSWORD_HASH`, not the plain password, and a long random
  password in the password safe; or disabled once an IdP group is mapped to `admin`
  ([The local admin](sign-in.md#the-local-admin)).
- [ ] The knowledge container's credential random, at least 32 characters, and used for nothing else
  ([Change the credential](knowledge-container.md#change-the-credential)).
- [ ] The mirror token and the AI key as mounted files, not in `.env`; the mirror token with
  write access to that one repository only ([Turn it on](git-and-mirror.md#turn-it-on),
  [Set it up](ai-assistant.md#set-it-up)).
- [ ] An SMTP address with a login as a mounted file (`C4V_SMTP_URL_FILE`), TLS to the mail
  server (`smtps://` or STARTTLS), and a mailbox or relay permission that may send for the one
  sender address only
  ([Set it up](email-notifications.md#set-it-up)).

**Access**

- [ ] `C4V_PUBLIC_DEMO=false` on an install that holds company data. A public demo is a separate
  install with the bundled sample company only ([Public demo mode](public-demo.md)).
- [ ] Few admins and Experts; IdP groups for roles protected like the roles themselves; direct
  roles only as noted exceptions ([Direct roles](sign-in.md#direct-roles)).
- [ ] Multi-factor sign-in enforced at the IdP: C4visual has no second factor of its own.
- [ ] With a company login, no local accounts beside it (`C4V_LOCAL_ACCOUNTS` left at `auto`),
  or only the few that are needed on purpose; without one, an account per person, never a shared
  one, and leavers disabled ([Without a company login](sign-in.md#without-a-company-login)).
- [ ] C4visual on the company's leaver checklist ([Leavers](sign-in.md#leavers-offboarding)).
- [ ] Tokens with „Commit“ only where a client must change `main` without review, and short
  validities ([Create a token](running.md#create-a-token)).
- [ ] What is not used is off: `C4V_GIT_HTTP=false`
  ([Git access on or off](customization.md#git-access-on-or-off)), `C4V_MCP_OAUTH=false`
  ([MCP sign-in on or off](customization.md#mcp-sign-in-on-or-off)); the mirror, the AI
  assistant and mail stay off until decided.
- [ ] A session lifetime that fits shared computers (`C4V_SESSION_TTL_HOURS`).

**Host and container**

- [ ] `compose.yaml`'s settings kept: unprivileged user, read-only root file system, all
  capabilities dropped, `no-new-privileges` ([Hardening](running.md#hardening)). On Kubernetes
  the base sets the same in both pods' security contexts, which meet the Pod Security Standard
  `restricted`: keep them, and label the namespace to enforce it
  ([Kubernetes](kubernetes.md)).
- [ ] Resource limits: `compose.yaml` sets them for the knowledge container only. Give the server and PostgreSQL a memory and a PID limit in
  `compose.override.yaml`, and fit `C4V_COMPILE_WORKERS` and `C4V_COMPILE_WORKER_MEMORY_MB` to
  them ([Sizing](install.md#sizing)). A CPU limit (`cpus:`) also lowers the default number of
  compile workers.
- [ ] The database dedicated to C4visual. In the reference deployment its one user owns the
  database and is the superuser of that PostgreSQL, which only the app container reaches. The
  server itself needs no superuser right: it creates its own tables at startup and uses no
  extension. An external PostgreSQL with a restricted user is untested.
- [ ] Disk encryption on the host for the volumes and for the backups.

**Operations**

- [ ] Daily backups of the matching pair, outside the checkout/build context and off the host, access-restricted; a restore tried once
  ([Backup and restore](backup.md)).
- [ ] The released image's signature verified before it runs
  ([Verify the image](install.md#verify-the-image)).
- [ ] Upgrades to each release, at least monthly and within a week of a security fix; an image
  built from source is also rebuilt monthly without the layer cache
  ([Upgrade](upgrade.md)). The project pins the base images by digest, rebuilds the
  image every week and scans it for known vulnerabilities; a fixable high or critical one fails
  that run.
- [ ] Alerts on the log lines named in [Logs](running.md#logs) and a monitor on
  [the health check](running.md#health).
- [ ] The audit log's retention and purpose agreed with the works council
  ([Works council](running.md#works-council-betriebsrat)).
- [ ] Before the AI assistant, and before each further AI use: data protection and works council, with
  [the table of all uses](ai-assistant.md#ai-in-c4visual), and a spending limit at the provider ([Before you switch it on](ai-assistant.md#before-you-switch-it-on)).
- [ ] Before the mirror: the external repository restricted to people who may see the whole map
  ([Before you turn it on](git-and-mirror.md#before-you-turn-it-on)).
- [ ] Before the first work instructions: the works council told about the names under the texts and the reports of readers, a key
  user for each department with documents, and nobody in that role who should not approve
  ([Before the first import](documents.md#before-the-first-import)).
- [ ] Before mail: data protection and works council, and the leaver steps in use, because a
  person with a role gets mails without signing in
  ([Before you turn it on](email-notifications.md#before-you-turn-it-on)).

## Reporting a vulnerability

Report a vulnerability privately, never in a public issue: the
[security policy](../../SECURITY.md#reporting-a-vulnerability) says how, what to include and
which versions receive fixes.

## Known limits

What C4visual does not do today. Plan around these.

- **One instance.** Exactly one application container per install; no clustering or failover,
  also on Kubernetes (one replica, `Recreate`). The Kubernetes base is tested in CI on a kind
  cluster (Kubernetes 1.37: health, a sign-in, an upload, a git clone over `/git` and a restart
  under the Pod Security Standard `restricted`); an ingress controller, other distributions and
  backup and restore there are not. An external PostgreSQL is untested. On a native
  arm64 host CI builds and starts the image weekly and before each release, without the end-to-end
  tests ([Platforms](install.md#platforms)).
- **The knowledge container shares the host.** It is separated from the rest by Docker, not by a machine of its own, and its firewall rule is yours to
  set ([The knowledge container](#the-knowledge-container)).
- **No read restriction by department, no field-level permissions.** Everyone with a role reads
  the whole model, every scenario and every proposal. Who must not see the map gets no role.
- **No second factor of its own.** Multi-factor sign-in comes from your IdP. The local admin
  and local accounts are a password only.
- **Local accounts are basic on purpose.** No self-registration (an admin creates them), no
  second factor, no reset by email (an admin resets), no password expiry. They are for a company
  without an identity provider; where one exists, use it.
- **No rate limiting beyond the local sign-in and the reports of readers.** Local password sign-in and current-password checks are limited (10
  failed attempts in 10 minutes per client address, one password check at a time) and has no
  account lockout. A person sends at most 30 reports of mistakes in an hour. Searches in documents and in the knowledge run one after the other, and one that would wait longer than 10 seconds is refused. Other API requests and `/oauth/register` are not counted or slowed. Limit at the
  proxy. Only the public demo mode has further limits of its own.
- **No encryption at rest.** The repository, the database and the backups are as protected as
  the host's disks and the files' access rights.
- **No review rule for Experts.** An Expert or admin commits to `main` directly; a switch that
  forces proposals for everyone does not exist.
- **Groups refresh only at sign-in.** A change at the IdP reaches open sessions and tokens
  after the next sign-in, or when an admin ends the sessions and revokes the tokens. There is no
  SCIM and no back-channel logout. With mail configured, a person removed at the IdP also keeps
  getting notification mails until an admin ends their sessions or removes their role.
- **A report without a name can still be guessed.** People may recognise who wrote it from its words, or because few read a
  page. It is visible at once, and the server log names who opened which page and when: an admin who watches a page live and reads the
  log could work out the person. A reverse proxy may keep a log of its own
  ([Reports of readers](running.md#in-a-report-of-a-reader)).
- **Mails cannot be taken back.** A redaction or a deleted comment does not reach a mail that
  was already sent, and mail to a server without TLS (an `smtp://` address without a login,
  when the server offers no STARTTLS) travels unencrypted.
- **Tokens** have no inactivity pause and are not bound to an address.
- **The audit log is not tamper-proof.** It lives in PostgreSQL: whoever administers the
  database can change it. If an event cannot be stored, the change it records still stands and
  the server logs an error. Deletes of comments on open proposals are not recorded.
- **Git keeps everything.** History, commit messages and authors' names cannot be redacted
  ([Git keeps its history](running.md#git-keeps-its-history)), and the app has no action that
  deletes a person's record from the database.
- **`/mcp` has no off switch.** `C4V_MCP_OAUTH=false` turns off MCP sign-in; API tokens keep
  working there. To close the endpoint, refuse `/mcp` at the proxy.
- **One AI provider.** The assistant talks to Anthropic's API with your key; a company cloud
  contract (Amazon Bedrock, Microsoft Foundry) is not supported.
- **Only the latest release gets fixes.** A security fix comes as a new patch release; older
  releases get none ([security policy](../../SECURITY.md)). The image and the command line are
  published on GitHub only (`ghcr.io` and the releases), not on Docker Hub or npm
  ([Verify the image](install.md#verify-the-image)); the VS Code extension also on the Visual
  Studio Marketplace, as the same `.vsix` the release's signed `SHA256SUMS` covers
  ([ADR-0047](../adr/0047-vscode-extension-on-the-marketplace.md)).
