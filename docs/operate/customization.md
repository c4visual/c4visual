# Customising C4visual

<p class="lead">Decide what C4visual looks like and how it behaves in your company: who may do what, view modes and languages, limits, sessions and the audit log, git and MCP sign-in, where the workspace starts, colours and your company's branding.</p>

The install itself is in [Install C4visual](install.md), the sign-in in [Sign-in and
roles](sign-in.md), every variable in [Configuration](../reference/configuration.md).

Labels in `„…“` are quoted as the English interface shows them, with the German one beside it.

## Where the settings live

Three kinds of setting, three places:

- **The server's environment**, in `.env` next to `compose.yaml`. Every variable is explained in
  [`.env.example`](../../.env.example); an empty value counts as unset, so the default applies.
  The server reads them at startup and checks each one: an invalid value stops it with a message
  that names the variable (`docker compose logs c4visual`, the lines below
  `Invalid configuration:`). The lines after them say where to fix it: `.env` for compose,
  `apps/server/.env` for local development, and this page for a `C4V_BRAND_*` value.
- **The app**, for what an admin assigns there (role mappings, direct roles, the areas that are on and the
  colour profiles) and what each person chooses for themselves (view mode, language, theme, colour
  profile).
- **The workspace**, in the company repository: `c4visual.json` holds the workspace's language
  (`defaultLocale`), its currency, the start of the fiscal year and who gets warnings about missing work
  instructions ([Settings in the workspace](../reference/configuration.md#settings-in-the-workspace)).

### At a glance

| Setting | Where | Default | Section |
|---|---|---|---|
| Roles and department scope | The app: Administration, from IdP groups | No role, no access | [Roles and department scope](#roles-and-department-scope) |
| View mode | Each person, in the top bar | From the role | [View modes](#view-modes) |
| Features on or off | The app: Administration → „Features“ | Everything is on | [Features on or off](#features-on-or-off) |
| Language | Each person (app); `--lang` (command line); the display language (VS Code) | The browser's language, else the workspace's (`defaultLocale`), else German | [Languages](#languages) |
| Upload limits | `C4V_UPLOAD_MAX_MB`, `C4V_UPLOAD_MAX_FILES` | 20 MB, 2000 files | [Uploads](#uploads) |
| Limits for pictures | `C4V_PICTURE_MAX_MB`, `C4V_DOCUMENT_PICTURES_MAX_MB` | 10 MB each, 2000 MB together | [Pictures of documents](#pictures-of-documents) |
| Limits for knowledge sources | `C4V_KNOWLEDGE_MAX_PAGES`, `C4V_KNOWLEDGE_TEXT_MAX_MB`, `C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB`, `C4V_KNOWLEDGE_PICTURES_MAX_MB`, `C4V_KNOWLEDGE_FILE_MAX_MB`, `C4V_KNOWLEDGE_FILES_MAX`, `C4V_KNOWLEDGE_ZIP_MAX_FILES`, `C4V_KNOWLEDGE_ZIP_MAX_MB`, `C4V_KNOWLEDGE_DICTIONARY_MAX_MB`, `C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS` | 20,000 pages and 1000 MB of pictures per source; 250 MB of text and 3000 MB of pictures together; 100 MB per file, 200 files per source; 50,000 files and 1024 MB per zip; 100 MB and 1,000,000 columns per list of tables | [Knowledge sources](#knowledge-sources) |
| Git push limit | `C4V_GIT_MAX_PUSH_MB` | 100 MB | [Git pushes](#git-pushes) |
| Compiling | `C4V_COMPILE_WORKERS`, `C4V_COMPILE_WORKER_MEMORY_MB`, `C4V_COMPILE_CACHE_KEEP`, `C4V_COMPILE_CACHE_MAX_AGE_DAYS` | CPUs minus one (1 to 4), no memory limit, 100 rows, 7 days | [Compiling](#compiling) |
| Session lifetime | `C4V_SESSION_TTL_HOURS` | 12 hours | [Sessions](#sessions) |
| Audit log retention | `C4V_AUDIT_RETENTION_DAYS` | 365 days | [Audit log retention](#audit-log-retention) |
| Git access on or off | `C4V_GIT_HTTP` | On | [Git access on or off](#git-access-on-or-off) |
| MCP sign-in on or off | `C4V_MCP_OAUTH` | On | [MCP sign-in on or off](#mcp-sign-in-on-or-off) |
| Workspace start | The app (upload, demo company, „Eigenes Unternehmen anlegen“) or `c4visual init` | An empty repository | [Where the workspace starts](#where-the-workspace-starts) |
| Warnings about missing work instructions | The app: Administration → „Work instructions“, kept in `c4visual.json` | „Automatic“: once a department has a work instruction of its own | [Warnings about missing work instructions](#warnings-about-missing-work-instructions) |
| Where readers get help | The app: Administration → „Reports“ | None: the line is left out | [Help for readers](#help-for-readers) |
| Company name | `C4V_BRAND_NAME` | None | [Company branding](#company-branding) |
| Company logo | `C4V_BRAND_LOGO_FILE` | The C4visual mark | [Company branding](#company-branding) |
| Accent colour | `C4V_BRAND_ACCENT` | C4visual's blue | [Company branding](#company-branding) |
| Colours of „Einfärben nach“ | The app: Administration → „Colours“; each person picks a profile | „Standard“ | [Colours](#colours) |

### Applying a change

- **A variable in `.env`:** edit it, then `docker compose up -d`. Compose recreates the
  `c4visual` container with the new environment; open sessions survive (they live in the
  database). Check `docker compose ps` and, if the service keeps restarting,
  `docker compose logs c4visual` for the variable the server refused.
- **A file the server reads at startup** (the logo): `docker compose restart c4visual`. The
  environment did not change, so `docker compose up -d` alone would keep the running container.
- **What the app shows** (the branding): the app reads it when a page loads, so people see a
  change after they reload the page.

## Roles and department scope

There is no environment variable for roles: an admin maps IdP groups to roles in the app, or gives
one person a role directly. [Sign-in and roles](sign-in.md) has the full guide; in short:

- **Four roles** ([The four roles](sign-in.md#the-four-roles)): `viewer` reads everything, comments and
  reports mistakes without a name, `keyuser` also proposes changes for their own departments, sets the review status
  of their processes and approves their documents directly, `expert` changes the whole model, reviews proposals and keeps the knowledge sources, `admin` also
  runs Administration (roles, local accounts, the AI assistant, email, colour profiles,
  warnings about missing work instructions, pictures, help for readers, which areas are on, the knowledge container). The highest role a person has wins.
- **Department scope** applies to Key-Users only: a Key-User proposes changes to the files of
  their departments (`departments/<id>/`, `<id>` being the department's id), by form, process
  editor, upload or interview, and may add or remove their department as a maintainer of a
  Stammdaten attribute group (`maintainedBy`) and add and describe the fields of their
  department's data ([ADR-0041](../adr/0041-keyuser-fields-of-department-data.md)); they set the
  review status and the comment states of their departments' processes directly. Two KeyUser mappings for one person add up.
- **Reading is not restricted by department.** Every person with a role reads the whole company
  model. A person without one lands on „My Interviews“ („Meine Interviews“) with only their own
  invitations/history; with no entries it explains the missing role. A workspace link shows the
  „No access“ („Kein Zugriff“) page.
- **Where to set them:** [Map groups to roles](sign-in.md#map-groups-to-roles) for the IdP
  groups (which claim carries them: `C4V_OIDC_GROUPS_CLAIM`, default `groups`), and
  [Direct roles](sign-in.md#direct-roles) for the few people outside the groups.

## View modes

The „View mode“ („Ansichtsmodus“) in the top bar decides how much technical detail the views show:
„Management“ the company-wide picture without ids or protocols, „Key user“ („Key-User“) a
department's processes, systems and Stammdaten, „Expert“ everything down to the source in the
files. The [viewing guide](../use/read-the-architecture.md#choose-how-much-detail-you-see) describes them for
readers.

- **A mode is a presentation, not a permission.** What a person may see and change is decided by
  their role on the server, the same in every mode; switching a viewer to „Expert“ shows more
  detail but unlocks no action.
- **The start mode follows the role:** viewers and admins start in „Management“, Key-Users in
  „Key user“, Experts in „Expert“. Each person switches freely; C4visual keeps the choice with
  their account (in the database, `user_preferences`), so it is their mode in every browser after
  sign-in. Until they pick one, the role's mode applies.
- **No setting.** There is no company-wide default mode and no way to hide a mode; since a mode
  grants nothing, there is nothing to lock.

## Features on or off

Your company does not use an area of C4visual? Switch it off under **Administration → „Features“** („Funktionen“). It then
disappears from the app, for everybody and in every view mode. After the install everything is on, and an upgrade switches nothing off.

| Area | What disappears |
|---|---|
| „Value streams“ | The process map with the maturity score, „What helps next?“ and the AI review. „Processes“ then shows the list of processes |
| „KPIs and reports“ | The KPIs, the reports and where their numbers come from |
| „Capabilities“ | The capability map |
| „Comments on processes“ | The comments beside a process, the list of all comments, and the question about open comments when somebody sets a process to „Approved“ |
| „Knowledge about systems“ | The knowledge sources and data dictionaries of the systems, with their hits in the search and their entries under „To do“. Your own documents about a system stay |

- **Nothing is deleted.** The page shows how much there is. Switch the area on again, and everything is there as before.
- **It tidies up, it does not protect.** What a person may read is decided by their role. The editor, git, the API and MCP
  clients give what they gave before. So never switch an area off to hide something from somebody.
- **What stays:** the findings, all of them under „Diagnostics“, and open proposals. Another page may still name a KPI, a report or a capability, without a link. The command line
  and AI clients go on computing the maturity score as before.
- **An old link** says that the area is switched off and who can switch it on.
- **The weekly AI review rests** while value streams are off. Its schedule stays; what came due meanwhile is checked once when
  they are on again, and a review is made if `main` has changed. Websites in knowledge sources are still updated, because AI clients read them.
- **When it applies:** for you at once, for others while they move through the app, which can take some minutes. A page somebody
  has open stays open.
- **The demo shows everything:** the read-only demo company and a public demo ignore these switches.
- **Who may do it:** admins in the app, never with an API token. Each change is in the audit log (type „Features“).

The page also names the switches that are elsewhere, with their state: the AI assistant, the warnings about missing instructions,
email, the mirror, the knowledge container and its search by meaning.

## Languages

C4visual speaks German and English. Names and descriptions in the model (systems, processes,
departments) appear as the company wrote them; they are never translated.

| Where | Language |
|---|---|
| The app | The person's choice („Language“, „Sprache“: DE / EN in the top bar), which their browser remembers; on a first visit the first German or English language of the browser's settings; else, once signed in, the `defaultLocale` of `c4visual.json` on `main`; else German |
| The command line (`c4visual`) | `--lang de` or `--lang en`; else the `defaultLocale` of the workspace's `c4visual.json`; else `LC_ALL`, `LC_MESSAGES` or `LANG` (`de…` is German, anything else English); else the operating system's language; else English |
| The VS Code extension | VS Code's display language: German for every German variant, else English |
| MCP clients | `?lang=en` (or `de`) on the endpoint URL, else the client's `Accept-Language`, else German ([MCP clients](running.md#mcp-clients)) |
| Git push messages | German, or English when git's locale asks for it (`LANGUAGE=en`) ([Git access](git-and-mirror.md#git-access)) |

- **`defaultLocale`** in `c4visual.json` (`"de"` or `"en"`) is the workspace's language: the
  command line uses it, and `c4visual init` writes it („Eigenes Unternehmen anlegen“ in the app
  writes the language the app is shown in). The app reads it from `main` after sign-in,
  for a person whose browser asks for neither German nor English and who has not chosen a
  language; it is not kept as their choice, so a change on `main` shows the next time the app
  reads the session (a reload at the latest). The sign-in page comes before the session: there the
  fallback is German.
- **No server setting.** There is no environment variable for the language and no way to switch
  a language off.

## Limits

### Uploads

An upload is a folder or a zip of workspace files, from the app („Upload“, „Hochladen“).

- `C4V_UPLOAD_MAX_MB` (1 to 200, default 20): the total uncompressed size of the upload's
  `.c4v`, `.bpmn` and `c4visual.json` files and of the `.md` texts of documents, in MB. A document's text
  may have at most 1 MiB, whatever this limit is. The same number limits each Word file somebody brings in, and the file of a spreadsheet
  import.
- `C4V_UPLOAD_MAX_FILES` (1 to 100000, default 2000): the number of files or zip entries.
- **The reverse proxy** must allow request bodies of twice `C4V_UPLOAD_MAX_MB` plus 1 MB (41 MB
  with the default), see [Reverse proxy](reverse-proxy.md).
- **`/tmp`:** a commit writes its files to the container's `/tmp` tmpfs. If you give it a size
  limit (in `compose.yaml` or an override), make it at least `C4V_UPLOAD_MAX_MB`, or commits fail.
- What an upload may change depends on the role: a Key-User's upload stays inside their own
  departments' folders.

### Pictures of documents

The pictures of work instructions, test cases and system guides are kept in the database, once per
content.

- `C4V_PICTURE_MAX_MB` (1 to 50, default 10): the largest single picture, in MB. The reverse proxy must
  allow request bodies of 1.4 times this plus 1 MB (15 MB with the default), which the default upload limit covers.
- `C4V_DOCUMENT_PICTURES_MAX_MB` (1 to 3500, default 2000): what all of them may take together, in MB. When it
  is reached, a new picture is refused with a plain message and everything stored stays. The database
  and each dump of it grow by the same amount, so plan the disk and the backups for it.
- PNG, JPEG and WebP are taken, told by the content and not by the file's name; at most 16,384 pixels a
  side and 100 million in all. SVG and animated WebP are refused.
- An admin sees how full the store is under **Administration → Pictures** („Bilder“), tidies up the
  pictures no document uses and deletes one for good ([Personal data](running.md#personal-data)).

### Knowledge sources

Documentation about a system that others wrote is kept in the database, apart from the company's own documents.

What to bring in, what to clear before copying and how to do it: [Knowledge about your systems](../model/knowledge-sources.md). New content needs the
[knowledge container](knowledge-container.md).

These limits hold for the sources. For the first four each default is also the highest value.

- `C4V_KNOWLEDGE_MAX_PAGES` (1 to 20000, default 20000) and `C4V_KNOWLEDGE_SOURCE_PICTURES_MAX_MB` (1 to 1000, default 1000): what one
  source may hold. A new state that is prepared counts for itself, beside the one in use.
- `C4V_KNOWLEDGE_TEXT_MAX_MB` (1 to 250, default 250) and `C4V_KNOWLEDGE_PICTURES_MAX_MB` (1 to 3000, default 3000): what the texts and the
  pictures of all sources may take together, in MB, prepared states included. A page or picture that stays the same counts once. They
  do not count against the pictures of documents. One picture may be as large as `C4V_PICTURE_MAX_MB` allows. **Administration → Pictures** shows
  them under „Knowledge sources“.
- `C4V_KNOWLEDGE_FILE_MAX_MB` (1 to 200, default 100): the largest file somebody may bring in. The reverse proxy must let a request of this size
  through. A file is read in a part of the knowledge container's memory: with files over 100 MB, raise `C4V_KNOWLEDGE_MEMORY`, too.
- `C4V_KNOWLEDGE_FILES_MAX` (1 to 1000, default 200): how many files one source may hold, those that stay with a new edition included. They are read one after the other.
- `C4V_KNOWLEDGE_ZIP_MAX_FILES` (1 to 200000, default 50000) and `C4V_KNOWLEDGE_ZIP_MAX_MB` (1 to 4096, default 1024): what one zip of web pages may hold, by
  number and unpacked. It is checked before anything is unpacked. The second one holds for PowerPoint and Word files, too, which are zips inside.
- `C4V_KNOWLEDGE_DICTIONARY_MAX_MB` (1 to 250, default 100) and `C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS` (1 to 3000000, default 1000000): the file with
  [all tables and columns of a system](../model/import.md#all-tables-and-columns-of-a-system) and what it may hold. A list with more columns is refused
  as a whole. Its tables count for none of the limits above. The reverse proxy must let the file through; packed with gzip it is much smaller. A list of 1,000,000
  columns takes about 120 MB in the database, one of 3,000,000 about 300 MB.
- When one of the first four is reached, reading a site stops, and an Expert decides whether to use what was read. Of files, one that no longer fits is left out as a whole, and the others stay. For the two that hold for all sources, deleting
  one that nobody needs makes room about a minute later. The database and each dump of it grow with the sources, so plan the disk and
  the backups for them.

**What comes out of a PDF file.** Headings, lists, tables and pictures come from the marks the file has, otherwise from where the text stands. A table that is not certain stays as it is printed, line by line.
Where the order of the text on a page can be read in two ways, the page says so and names the place in the original. Text nobody sees on the page, such as a name below a black bar, is left out and counted where C4visual is certain. In doubt it stays, with a mark, and on a scanned page names that somebody made unreadable can still come out ([what has to be out of the file before](../model/knowledge-sources.md#bring-in-files)).
A scanned page comes as a picture; what a scanner has recognised stands below it and says that it may be wrong. For each file the app says how many pages have no text and what is missing. We tried
files from LibreOffice, browsers, TeX and several PDF programs, not files saved by Microsoft Office itself. A sheet whose table goes over the width of two pages stays split: the second page has values without
the names of their rows.

**What comes out of the other files.**

- *PowerPoint* (`.pptx`): one page per slide with its title, texts, tables, pictures and notes. A slide that is hidden in the presentation is marked. What stands beside the slide is left out and counted. A cropped picture comes whole, and the app says so. A text whose box lies wholly below one rectangle or ellipse that lets nothing through is left out and counted. When it is covered only in part, by a picture, by another form or only for a while in the show, the whole text comes along, and the app says so: take out of the file before what nobody may read. Charts, drawings and formulas are missing, and the app says how many.
- *Word* (`.docx`): one page per main chapter. Text boxes, footnotes and formulas are missing and counted, hidden text too.
- *Zip* with HTML or Markdown pages and their pictures, such as a wiki saved as files: the folders become the table of contents, and links between the pages work. PDF, PowerPoint and Word files in it are not read; the app gives their number, and you choose them directly.

Headers and footers of PDF, PowerPoint and Word files are left out and counted, and the app says when a mark such as *confidential* stands in one. It does not find every such mark.

Older formats (`.ppt`, `.doc`, `.chm`) and files with macros are refused, and the app says how to save them.

### Git pushes

`C4V_GIT_MAX_PUSH_MB` (1 to 10240, default 100) caps the size of one git push. git refuses a
larger push before C4visual checks it, and the reverse proxy must allow request bodies of this size
on `/git` ([Limits, the off switch and the reverse proxy](git-and-mirror.md#limits-the-off-switch-and-the-reverse-proxy)).

### Compiling

The server compiles each version of the model it shows in worker threads, and keeps the results in
the database:

- `C4V_COMPILE_WORKERS` (1 to 32): the number of compile workers. Default: the container's CPUs
  minus one (a `cpus:` limit counts), at least 1, at most 4. Each worker keeps a compiler in
  memory, so more workers need more memory ([Sizing](install.md#sizing)).
- `C4V_COMPILE_WORKER_MEMORY_MB` (64 to 65536): each worker's heap limit in MB. A compile that
  needs more fails and its worker is replaced, so one very large workspace cannot run the whole
  server out of memory. Default: none (the server's own limit).
- `C4V_COMPILE_CACHE_KEEP` (0 to 100000, default 100) and `C4V_COMPILE_CACHE_MAX_AGE_DAYS` (0 to
  3650, default 7; 0 = no age rule): what the compile cache keeps when it is pruned, at startup
  and every hour. The newest rows and the rows opened within the age stay, and so do the results
  of the commits that branches and tags point to. A pruned version is compiled again when someone
  opens it. [Compiling](running.md#compiling) shows how to watch it.

## Sessions

`C4V_SESSION_TTL_HOURS` (more than 0, at most 720; default 12): how long a sign-in lasts, counted
from the sign-in, not from the last click. After it, the person signs in again (with OIDC usually
without typing anything, the IdP still knows them). A shorter lifetime ends sessions on shared
computers sooner, and a session keeps the IdP groups of its sign-in until it ends, so a shorter
lifetime also brings group changes in sooner. A change applies to new sign-ins.

To end a person's sessions at once, use Administration (see
[Leavers](sign-in.md#leavers-offboarding)). Changing `C4V_SESSION_SECRET` logs everyone out.

## Audit log retention

`C4V_AUDIT_RETENTION_DAYS` (0 to 3650, default 365; 0 keeps events forever): how many days the
audit log keeps an event. Older events are deleted at startup and daily. The audit log records the
actions of named employees: agree on the retention with your works council before you go live
([Retention](running.md#retention), [Works council](running.md#works-council-betriebsrat)).

## Git access on or off

Experts and admins can clone, fetch and push the company repository over HTTPS with an API token
(`<C4V_PUBLIC_URL>/git/c4visual.git`, [Git access](git-and-mirror.md#git-access)). It is on by
default.

- `C4V_GIT_HTTP=false` turns it off: every `/git` path then answers 404, and a new API token comes
  without git lines. Editing in the app, MCP and the [push mirror](git-and-mirror.md#push-mirror)
  keep working.
- `C4V_GIT_HTTP=true` (or empty) turns it back on.

## MCP sign-in on or off

MCP clients (Claude, Claude Code, VS Code) can connect to `<C4V_PUBLIC_URL>/mcp` with the company
login instead of a pasted API token ([MCP sign-in](install.md#mcp-sign-in)). It is on by
default.

- `C4V_MCP_OAUTH=false` turns it off: the sign-in's metadata and `/oauth/` endpoints answer 404
  and existing connections stop working. API tokens on `/mcp` keep working.
- `C4V_MCP_OAUTH=true` (or empty) turns it back on; connections that have not ended work again.

## Where the workspace starts

A new install starts with an empty company repository: the landscape says there is no model yet.
Three ways to fill it:

| Start from | How | Good for |
|---|---|---|
| Your own company | `c4visual init <dir> --name "<company>"` on your machine, then an Expert uploads the folder („Upload“) or pushes it with git; or in the app on an empty install, „Set up your own company“ („Eigenes Unternehmen anlegen“) on the empty landscape (Experts and admins), which commits the same files as the first state of `main`, by default with the value stream Order-to-Cash as a template | The production install: a workspace without findings, with the company, a commented system and the IT department (with Order-to-Cash: one info per stage until processes stand on it) |
| The reference workspace | `c4visual init --example <dir>`, uploaded the same way | Learning the language: Muster Fertigung GmbH with nearly every construct and intentional findings |
| The demo company | „Load the demo company“ („Beispielunternehmen laden“) under the text of the empty landscape | A test install: Muster Antriebstechnik, a larger company (20 departments, 79 processes), with a snapshot of an earlier state and a Soll scenario |
| The demo beside your data | „Load the demo company alongside“ („Beispielunternehmen daneben laden“) at the foot of the ref switcher | An install in use: the same demo read-only as `demo/*`, next to your own refs |

- **The demo company** is for admins only, and only while the repository has no branch or tag. It
  is refused while a [push mirror](git-and-mirror.md#push-mirror) is configured (the mirror would
  publish it). Its commits stay in the history for good: a test install that is to become the
  production install starts over with new volumes (step 7 of [Install](install.md#install)).
  The image brings the demo along (`C4V_DEMO_DIR`, set by the image: keep it).
- **The demo beside your data** is for admins too, once the repository has refs (an empty one is
  refused: use „Load the demo company“ there), and loads once.
  It never touches your refs: `demo/main`, `demo/ist-2026-q3` and `demo/soll-2027` are
  read-only, never cloned and never mirrored, so a configured mirror does not refuse it. Only its pictures
  go into your picture store, about half a megabyte
  ([ADR-0035](../adr/0035-read-only-demo-refs.md)).
- **`c4visual init`** never overwrites a file. How to get the command line and write the first
  department: [the tutorial](../model/tutorial.md); the options side by side:
  [Start a workspace](../model/concepts.md#start-a-workspace).
- **The workspace's language:** `c4visual init` writes the language it runs in (`--lang`, else
  the environment, see [Languages](#languages)) to `c4visual.json` as `defaultLocale`; the
  reference workspace's is German.

## Warnings about missing work instructions

C4visual can warn when a process on a value stream has no work instruction. Not every department writes work
instructions, so you decide who gets this warning: **Administration → „Work instructions“**
(„Arbeitsanweisungen“).

| Choice | What a department gets |
|---|---|
| „Automatic“ („Automatisch“), the default | The warnings, once it has a work instruction of its own |
| „Always“ („Immer“) | The warnings from the start |
| „Never“ („Nie“) | No warning |

1. Under „Whole company“ („Ganzes Unternehmen“), choose what applies to every department.
2. Under „Departments“ („Abteilungen“), change single departments. „As the company (Automatic)“ means: no
   choice of its own. Beside each department you see how many warnings it has now.
3. „Save“ („Speichern“) saves all your changes together.

- **What counts as a work instruction:** a text in C4visual or a link to another system. A test case does not
  count.
- **With its first work instruction**, a department in „Automatic“ also gets the warnings for its other
  processes on value streams. Tell the department before it starts, or choose „Never“ for it.
- **The page of a process** on a value stream says in any case when a work instruction is missing.
- **Nothing is blocked.** Saving, proposals and merging work with these warnings.
- **One save for everything:** each save makes a new version of `main`. The AI reviews of the value streams
  then read „outdated“ („veraltet“), and a weekly review runs again and uses tokens
  ([Weekly reviews](ai-assistant.md#weekly-reviews)). So make all changes first, then save once.
- **Scenarios** keep the choice they have. A scenario takes over the new one when you refresh it from `main`.
- **Where it is kept:** in `c4visual.json` in the company repository, so the command line and VS Code show the
  same warnings ([Settings in the workspace](../reference/configuration.md#settings-in-the-workspace)). Use
  them from release 0.6.1 on: older ones ignore the choice and show every warning.
- **Who may change it:** the page is for admins. Experts can still change the file itself in the editor. Each
  save is in the audit log and in the history of `main`.

## Help for readers

With „Wrong or missing?“ („Stimmt nicht oder fehlt?“) readers report mistakes in instructions. They get no reply, so the
dialog can say where to get help at once: **Administration → „Reports“** („Hinweise“). Enter a text, such as the phone number
of the IT hotline, a link, or both. A link starts with `https://`, `http://` or `mailto:`. Without an entry the line is left
out. What happens with the reports is in [Work through the reports of readers](../use/keep-your-department-current.md#work-through-the-reports-of-readers).

## Colours

„Colour by“ („Einfärben nach“) on the landscape colours the systems by a property, and on the
capability map, the data model and the lineage diagram the tiles and cards. Which colour a
value gets comes from a colour profile, an app setting in the database and not in the workspace:
a change needs no proposal, and every scenario and snapshot shows the same colours
([ADR-0039](../adr/0039-colour-profiles-are-app-settings.md)).

- „Standard“ is built in and cannot be changed or deleted. It has fixed colours for the values
  of the well-known properties: „Lifecycle“ Planned blue, Active green, Phasing out amber, End of
  life grey; „Criticality“ Low green, Medium amber, High orange, Critical red (also for the
  German words niedrig, mittel, hoch, kritisch); „Hosting“ On-premises blue, Private cloud
  indigo, SaaS teal, Hybrid violet, External provider pink; „Strategy“ Keep blue, Invest green,
  Migrate amber, Retire red. Every other value keeps the neutral look (or the light-to-strong
  tint of a property with a `propertyScale`). „Colours“ shows them under „View“ on „Standard“.
- Administration → „Colours“ („Farben“) → „New profile“, or „Duplicate“ on a profile, saves a
  named profile. „Edit“ lists the choices of „Colour by“ („Hosting“, „Lifecycle“, „Criticality“,
  „Strategy“ and every property with a `propertyScale`) with their values. Pick one of the ten
  palette colours per value, or „Standard“ to show it as „Standard“ does (its fixed colour, named
  beside it, or the neutral look), then „Save“. „not set“ always stays a neutral grey. The
  palette is fixed: each colour is checked for readable text and a visible border in the light
  and the dark theme, so no profile can make a card unreadable.
  While there are unsaved colours, the bar with „Not saved“, „Discard“ and „Save“ stays at the
  bottom of the window, and leaving the page, opening another profile or „Discard“ asks first.
- „Reset“ beside a property puts its values back to Standard; „Reset all to Standard“ does it for
  the whole profile.
- „Make company default“ picks the profile everyone sees. Each person can pick another one in
  „Colour profile“ beside „Colour by“: a preference of their account, like the view mode, never a
  permission. Picking the entry marked as the company default there stores no choice: that person
  follows the company default, also when it changes later. When a profile is deleted, whoever
  picked it sees the company default again. When you yourself see another profile than the
  company default, „Colours“ says so, with „Follow the company default“.
- The process map's „Colour by“ (2026-12-12) uses the same profiles: „Review status“ with
  Standard's Draft blue, In review amber, Approved green, Needs rework red („no status“ stays
  neutral), „Lifecycle“ as above, and „Department“, which gives each department a colour of its
  own in the order of the map's rows (blue, teal, violet, amber, green, pink, indigo, orange). A
  profile overrides any of them value by value; the departments are filed under the key
  `processDepartment`.
- The system colourings of the data model and the lineage diagram (colour by the leading system
  or the system) colour each card in „Standard“ by its system's kind, as the landscape draws its
  levels: Ebene 4 (business) blue, Ebene 3 (operations) teal, the shop floor green, external
  systems grey; the legend lists the kinds shown. A profile gives single systems a colour of their
  own under „Leading system (data model)“, and the legend names them.
- The colours show on the landscape, in its legend, while presenting and in every picture
  exported from the app (SVG, PNG, PDF). `c4visual export` on the command line has no database
  and keeps the Standard colours.
- Every new, changed and deleted profile and every change of the company default is one event of
  the audit log (type „Colour profiles“), with the profile's name and never its colours.

## Company branding

Three optional settings put the company's name, logo and accent colour into the app. They live in
the environment only (there is no admin page for them), each is checked at startup, and an
invalid value stops the server with a message that names the variable. Without them the app looks
as it always does.

| Variable | Value | Checked at startup |
|---|---|---|
| `C4V_BRAND_NAME` | The company name, e.g. `Muster Fertigung GmbH` | One line, at most 80 characters (spaces at either end are dropped) |
| `C4V_BRAND_LOGO_FILE` | The path of the logo file **inside the container**, e.g. `/etc/c4visual/logo.svg` | An absolute path to a readable file of at most 200 KB that is an SVG or a PNG |
| `C4V_BRAND_ACCENT` | The accent colour as `#rrggbb`, in quotes: `C4V_BRAND_ACCENT="#005a9c"` | A contrast of at least 4.5:1 against the light surfaces and the accent's own tint |

**Severity colours never change.** The colours of errors, warnings, information and OK stay the
same whatever the branding, so a finding looks the same in every install; so does the white text
on accent-coloured buttons.

### Where it shows

- **The logo** sits 24px high (at most 112px wide) left of the name C4visual, in place of the
  C4visual mark: in the sidebar's header, on the sign-in page, and in the header of the interview
  page that an invited department head without a role sees. When the menu is collapsed to its
  64px icon rail (on any page), the rail shows the logo alone (28px high, at most 44px wide). Its
  alternative text for screen readers is the company name, else
  „Company logo“ („Firmenlogo“). Without a logo, the C4visual mark shows.
- **The company name** shows at the foot of the wide sidebar and in the browser tab, after the
  page's name: `C4visual · <name>` (plain `C4visual` without a name), for example
  `Order-to-Cash · C4visual · <name>`. On the icon rail, the name is the
  tooltip of the logo (or the mark), as the rail's entries show their names when you point at
  them.
- **The accent colour** replaces C4visual's blue in the light and the dark theme: buttons, links,
  the focus ring, the active sidebar item, chips and toggles, and the tint behind them.
- The sign-in page shows the branding too: the app reads it without a session.

### The logo file

- **SVG or PNG, at most 200 KB.** The server checks the type by the file's **content**, not its
  name: a PNG by its signature, an SVG as UTF-8 text whose root element is `<svg>` in the SVG
  namespace (`xmlns="http://www.w3.org/2000/svg"`). A JPEG renamed to `.png`, or an SVG without
  the namespace, is refused.
- **The same file for both themes.** Pick a logo with a transparent background that reads on the
  light sidebar and on the dark one.
- **Shape:** the logo is drawn 24px high and at most 112px wide, so a logo wider than about 4.5
  times its height is drawn smaller. A PNG of at least 48px height stays sharp on high-resolution
  screens.
- **Self-contained:** the browser shows the SVG as an image, so it loads nothing else (no web
  fonts, no linked images). Convert text to paths and embed images.
- The server serves the logo from its own address (`/api/v1/branding/logo`), so browsers fetch
  nothing from elsewhere.

### The accent colour and its contrast

- **Quote it.** Write `C4V_BRAND_ACCENT="#005a9c"`. Without quotes, the `#` can start a comment in
  a `.env` file, and the accent is silently unset: the app keeps its blue and the server reports
  nothing.
- **4.5:1 against the light surfaces.** The configured colour is the accent of the light theme. It
  must reach a contrast of 4.5:1 (WCAG AA for text) against every light surface (the page
  `#f5f5f2`, the sidebar `#fbfbf9`, the cards `#ffffff` and the subtle surface `#f7f7f5`) and
  against its own light tint, the background of the active sidebar item: the colour mixed 9 parts
  white to 1 part colour. The tint is usually the hardest of these.
- **The dark theme shows a lighter variant.** No colour reaches 4.5:1 against both the white and
  the graphite surfaces, so the dark theme shows the colour mixed with white, at least half, until
  it reaches 4.5:1 against every dark surface and the dark tint. The dark accent therefore differs
  from the configured hex: `#005a9c` shows as `#80adce` in the dark theme. The dark hover and the
  dark focus line are derived from that lighter variant. The configured colour itself stays the
  fill behind white text (buttons) in both themes.
- **Only the light check refuses.** The dark variant reaches the contrast by construction. The
  refusal names the contrast it found and the surface, and asks for a darker colour (or, against a
  dark surface, a lighter one). For example, `C4V_BRAND_ACCENT="#0088cc"`:

  ```text
  Invalid configuration:
    C4V_BRAND_ACCENT: contrast 3.44:1 against the light surface accent-tint (#e6f3fa) is below 4.5:1; choose a darker colour
  Docker (compose.yaml): fix .env next to compose.yaml; .env.example explains every variable, docs/operate/install.md the installation.
  Local development: fix apps/server/.env; apps/server/.env.example explains every variable.
  Branding (C4V_BRAND_*): see docs/operate/customization.md, section Company branding.
  ```

  A colour can pass against the page and still fail against its tint: `#2e7d32` reaches 4.69:1
  against the page but 4.49:1 against its tint, and is refused. Pick a darker shade of the company
  colour; the tone stays recognisable.

### Set it up

1. **Put the logo on the host** in a folder of its own, outside the checkout, readable by the
   image's `node` user (uid 1000), e.g. `/srv/c4visual/branding/logo.svg`.
2. **Mount the folder** with a `compose.override.yaml` next to `compose.yaml`. Compose reads that
   file automatically on every command, so the mount cannot be forgotten on the next
   `docker compose up -d`. If you already have one (for a company CA, say), add the volume to it:

   ```yaml
   services:
     c4visual:
       volumes:
         - type: bind
           source: /srv/c4visual/branding
           target: /etc/c4visual/branding
           read_only: true
   ```

   Mount the folder rather than the file: a file mount keeps showing the old file once a new one
   replaces it. A host path in `C4V_BRAND_LOGO_FILE` mounts nothing: the variable names the path
   inside the container.
3. **Set the variables** in `.env`, the accent in quotes:

   ```sh
   C4V_BRAND_NAME=Muster Fertigung GmbH
   C4V_BRAND_LOGO_FILE=/etc/c4visual/branding/logo.svg
   C4V_BRAND_ACCENT="#005a9c"
   ```

   A name with spaces needs no quotes; quote it if it contains a `#`.
4. **Restart:** `docker compose up -d`, then `docker compose ps`. If `c4visual` keeps restarting,
   `docker compose logs c4visual` names the variable it refused; fix it and run
   `docker compose up -d` again.
5. **Check it:** `curl -fsS https://c4visual.example.com/api/v1/branding` answers the three values
   without a sign-in, e.g. `{"name":"Muster Fertigung GmbH","logoUrl":"/api/v1/branding/logo?v=…","accent":"#005a9c"}`;
   a `null` is a variable the server did not get. Then reload the app.

**Changing the logo** later: replace the file in the folder and run
`docker compose restart c4visual`; browsers fetch the new one at their next reload (its address
changes with its content). **Removing the branding:** empty the variables (and drop the mount),
then `docker compose up -d`.
