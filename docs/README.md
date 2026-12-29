# Documentation

Four parts, by what you want to do. The [README](../README.md#start-here) names the page to start
with for each audience: admins, Experts, key users, department heads and Management. The same
pages, without the project internals, are the documentation site (built by `apps/docs`): on GitHub
Pages and, in every install, as the help under `/help`.

## Use C4visual

For everyone who reads or changes the company architecture in the app.

| Page | Answers |
|---|---|
| [getting-started/what-is-c4visual.md](getting-started/what-is-c4visual.md) · [Deutsch](de/getting-started/what-is-c4visual.md) | What C4visual is and is not, what you get, how it works and who does what (German and English) |
| [getting-started/tour.md](getting-started/tour.md) · [Deutsch](de/getting-started/tour.md) | A 30-minute tour of the demo company with one login per role: `pnpm demo` and the in-app demo load, the views, as-is and to-be, a snapshot, a KeyUser's proposals and Rückfrage, an instruction revised for a new ERP, the Expert's review and editor, updating a scenario and proposing it for `main`, the spreadsheet import, why the interview needs an AI key, the admin's audit log, local accounts and offboarding (German and English; [tour shortcut](product/try-it.md)) |
| [getting-started/rollout.md](getting-started/rollout.md) · [Deutsch](de/getting-started/rollout.md) | Coordinate an introduction with IT and departments: an actual empty-import path, pilot, a project briefing for the interviews, review, snapshot and explicit planning checkpoints rather than a duration promise |
| [use/faq.md](use/faq.md) · [Deutsch](de/use/faq.md) | Common questions about roles, proposals, instructions, interviews, supported imports/exports, the demo and offline help |
| [use/troubleshooting.md](use/troubleshooting.md) · [Deutsch](de/use/troubleshooting.md) | Sign-in without a role, hidden actions, refused saves/imports, Word files and pictures, interview ownership, ended sessions, failed drawings and useful information for IT |
| [use/read-the-architecture.md](use/read-the-architecture.md) · [Deutsch](de/use/read-the-architecture.md) | Reading the views, for Management and every reader: the landscape and its groupings, a process journey, the Stammdaten map, the capability map, the audience modes, the ref switcher (Ist / Soll / Stand), the diagnostics, instructions and how to say that one is wrong, Ctrl+K, DE/EN, colouring with the company's colour profiles, presenting full screen, the interface and process tables, exporting a picture or table (German and English) |
| [use/process-map.md](use/process-map.md) · [Deutsch](de/use/process-map.md) | Reading the process map: the value streams and their stages, the departments' rows, a process's predecessors and follow-ups, the hand-off hints from the data flows, colouring by review status, the maturity score and the AI review, comments and open-comment counts, Vorher / Nachher on a process page, discussing an area full screen, exporting the map (German and English) |
| [use/kpis.md](use/kpis.md) · [Deutsch](de/use/kpis.md) | KPIs and where the numbers come from: the KPI list, a KPI's page and the way of its number, the reports, how far the KPIs are traced to a source, the lineage diagram, the database tables, what depends on a system, the data model and the bus matrix (German and English) |
| [use/keep-your-department-current.md](use/keep-your-department-current.md) · [Deutsch](de/use/keep-your-department-current.md) | Keeping a department current, for KeyUsers: Mein Bereich and what waits there, writing, approving and confirming instructions, the reports of readers, each form of Änderung vorschlagen (propose change), roles and Stammdaten maintenance, a new process, the process editor (BPMN links to systems and data), deleting and archiving a process, its review status, upload scope and limits, following proposals, answering a Rückfrage (German and English) |
| [use/work-instructions.md](use/work-instructions.md) · [Deutsch](de/use/work-instructions.md) | For project teams and key users: from Word files on a drive to instructions at their process step: what belongs here and what stays in document control, no processes yet, converting old `.doc` files, instructions for a new system in a scenario, which are ready, the test day, one scenario per go-live date, closing the old folder (German and English) |
| [use/write-instructions.md](use/write-instructions.md) · [Deutsch](de/use/write-instructions.md) | One page for authors: Word templates, the headings, how long, pictures, what the import takes over and what it leaves out (German and English) |
| [use/ai-drafts.md](use/ai-drafts.md) · [Deutsch](de/use/ai-drafts.md) | For key users and project teams: a draft of an instruction from files, a revision when the step has changed, test cases proposed by the AI, what to check before the approval, and the purchasing example (German and English) |
| [use/interview.md](use/interview.md) · [Deutsch](de/use/interview.md) | The department interview, for department heads: the invitation, its focus or the one process it is about, the data notice and the consent tick, answering, the draft and its open points, pausing, reviewing and sending, a Rückfrage, what the AI sees; how a KeyUser starts one and an Expert invites (German and English) |
| [use/review-and-decide.md](use/review-and-decide.md) · [Deutsch](de/use/review-and-decide.md) | For Experts: review, comment on and merge change proposals, update them and resolve conflicts, promote or map local elements, look after the guides to systems, invite to interviews and review their proposals, work through the comments on processes (German and English) |
| [use/scenarios.md](use/scenarios.md) · [Deutsch](de/use/scenarios.md) | For Experts: create scenarios and snapshots, show their changes and compare any two refs, which instructions a change touches, update a scenario from `main` and resolve conflicts, propose it for `main` and what happens after the merge, archive a scenario (German and English) |
| [model/import.md](model/import.md) · [Deutsch](de/model/import.md) | For Experts: import systems, interfaces and a Stammdaten matrix from Excel or CSV: the prefilled template and its „Guide“ sheet, the columns and value formats, the matrix with L and C, how rows match the catalog, what an import never does, the preview and its row reasons, the 500-change limit, one commit or one proposal |
| [model/knowledge-sources.md](model/knowledge-sources.md) · [Deutsch](de/model/knowledge-sources.md) | For IT, as Experts: which manuals, wikis and lists of tables fit which system, what to clear before copying, how to bring them in, and what is better written by yourselves |
| [model/expert-tools.md](model/expert-tools.md) · [Deutsch](de/model/expert-tools.md) | For Experts: the web editor, git clone and push (also as proposals), the VS Code extension, the command line in CI, MCP clients (Claude Code, VS Code, others) and their tools, the AI context pack, the dbt file for a dbt project (supported dbt versions, target system, prefixes, skipped KPIs) |

## Run C4visual

For admins who install, configure and operate C4visual.

| Page | Answers |
|---|---|
| [getting-started/quick-start.md](getting-started/quick-start.md) · [Deutsch](de/getting-started/quick-start.md) | C4visual with the demo company on your own machine: Docker, three commands, nothing to configure, a few minutes for the first start while it downloads the released image; signing in, loading the demo company, one ready login per role, two minutes to look around, stopping and removing it |
| [operate/demo.md](operate/demo.md) · [Deutsch](de/operate/demo.md) | For the admin preparing a team exercise: dedicated seeded demo, fresh test install or read-only demo beside real data; gives non-IT readers the address first |
| [operate/install.md](operate/install.md) · [Deutsch](de/operate/install.md) | Platforms and sizing, the Docker install, the first login and the demo company, starting over, verifying the image, the build from source, MCP sign-in, a TLS-inspecting proxy |
| [operate/reverse-proxy.md](operate/reverse-proxy.md) · [Deutsch](de/operate/reverse-proxy.md) | What the reverse proxy must do, its security headers, complete examples for Caddy, Traefik, nginx and IIS, checking the headers, the routes of the knowledge container |
| [operate/kubernetes.md](operate/kubernetes.md) · [Deutsch](de/operate/kubernetes.md) | The Kubernetes reference manifests: what the cluster needs, the install with an overlay, running it, backup, upgrade |
| [operate/upgrade.md](operate/upgrade.md) · [Deutsch](de/operate/upgrade.md) | From one release to the next: the upgrade notes, skipping releases, the steps, going back, how often, a new PostgreSQL major version |
| [operate/changelog.md](operate/changelog.md) · [Deutsch](de/operate/changelog.md) | What changed in each release, newest first, from the project's `CHANGELOG.md`: the steps an upgrade needs, such as a setting to change first, and the link to the releases on GitHub |
| [operate/backup.md](operate/backup.md) · [Deutsch](de/operate/backup.md) | What to back up, a matching backup of the repository and the database, the restore, a partial restore and its log lines, recovering an archived scenario or a closed proposal, interview recovery after a restore |
| [operate/sign-in.md](operate/sign-in.md) · [Deutsch](de/operate/sign-in.md) | Local accounts without a company login, the local admin, a role and department plan with a worked example, Entra ID, Keycloak and AD FS step by step, role mappings, direct roles, leavers |
| [operate/customization.md](operate/customization.md) · [Deutsch](de/operate/customization.md) | What an admin can customise: roles and department scope, view modes, which areas are on, languages, upload and compile limits, session lifetime, audit retention, git on or off, where the workspace starts, who is warned about missing work instructions, where readers get help, the company branding (name, logo, accent colour and its contrast rule) and the colour profiles of „Einfärben nach“ |
| [operate/ai-assistant.md](operate/ai-assistant.md) · [Deutsch](de/operate/ai-assistant.md) | The AI assistant, for the interviews and the value stream reviews: deciding with data protection and the works council, what is sent, the value stream review and its drafts and weekly schedule, the project briefing with notes on the organization and the interview focus, what it costs, what is kept and for how long, setup |
| [operate/documents.md](operate/documents.md) · [Deutsch](de/operate/documents.md) | Before the first work instructions come in: who can approve, the works council and the names under the texts, what the reports of readers store, names in texts and pictures, picture limits, the archive of the documents beside the backup, a read-only account for a shared terminal, what stays in document control |
| [operate/knowledge-container.md](operate/knowledge-container.md) · [Deutsch](de/operate/knowledge-container.md) | The optional second container that reads documentation about your systems: switching it on and off, its credential, sizing, hosts without internet, upgrading both together, the firewall rule, single containers (Unraid), Kubernetes |
| [operate/helpdesk-assistant.md](operate/helpdesk-assistant.md) · [Deutsch](de/operate/helpdesk-assistant.md) | Connecting your IT helpdesk's own assistant over MCP: an account that only reads, the tools it needs, how it answers, and what stays a risk |
| [operate/email-notifications.md](operate/email-notifications.md) · [Deutsch](de/operate/email-notifications.md) | Email notifications about proposals, a weekly summary of what waits, interview invitations and weekly value stream reviews: what is sent to whom, what changes with 0.6.1 and who turns it off, the SMTP setup, the test mail, the status page, personal data, a local mail catcher |
| [operate/git-and-mirror.md](operate/git-and-mirror.md) · [Deutsch](de/operate/git-and-mirror.md) | Git access over HTTPS for admins (limits, off switch, reverse proxy), rolling out the VS Code extension, the push mirror |
| [operate/running.md](operate/running.md) · [Deutsch](de/operate/running.md) | Logs, health, compiling, hardening, MCP clients, API tokens, personal data, the audit log |
| [operate/accessibility.md](operate/accessibility.md) · [Deutsch](de/operate/accessibility.md) | The accessibility statement: the target, what was tested, keyboard paths, the known limits and where to report a problem |
| [operate/public-demo.md](operate/public-demo.md) · [Deutsch](de/operate/public-demo.md) | The public demo mode: anonymous visitors read the demo company and change nothing; what the server refuses, the setup, the request limits and the reverse proxy, search engines, logs, upgrades |
| [operate/security.md](operate/security.md) · [Deutsch](de/operate/security.md) | For security officers and IT leads who evaluate C4visual: the architecture in one diagram, trust boundaries, what is stored where, sign-in and permissions in short, the outbound connections and their off switches, what the AI feature sends, no telemetry, cookies and the Content-Security-Policy, input limits, the audit log, a threat model, a hardening checklist, the known limits |
| [operate/interview-submission-recovery.md](operate/interview-submission-recovery.md) · [Deutsch](de/operate/interview-submission-recovery.md) | What to do when the outcome of an interview submission is unknown |

## Reference

For Experts who write the workspace files, and for looking things up.

| Page | Answers |
|---|---|
| [model/tutorial.md](model/tutorial.md) · [Deutsch](de/model/tutorial.md) | Your first workspace step by step: `c4visual init`, the catalog, a department, a process with BPMN, the first findings |
| [model/concepts.md](model/concepts.md) · [Deutsch](de/model/concepts.md) | The ideas behind the model: the workspace and its layout, catalog and departments, who may change what, `local` elements and their promotion, Stammdaten and leading systems, processes and BPMN (value streams, review status, archiving), scenarios and snapshots, KPIs, reports and fields, physical sources and the data warehouse, where to start (empty, example, demo) |
| [model/language.md](model/language.md) · [Deutsch](de/model/language.md) | A guided introduction to the `.c4v` language: declarations, identifiers and references, the catalog, a department, processes and BPMN, documents, KPIs and the data layer |
| [model/value-streams.md](model/value-streams.md) · [Deutsch](de/model/value-streams.md) | Value streams and hand-offs: declaring a value stream and its stages, the Order-to-Cash template, placing a process on a stage, naming its follow-ups, answering the hand-off hints in `.c4v` and in Vorher / Nachher, the targets of a value stream and its stages, the checks, the maturity score, the AI review report, the CLI and MCP |
| [model/linked-processes.md](model/linked-processes.md) · [Deutsch](de/model/linked-processes.md) | A step that a process of its own describes: the goods receipt in `.c4v` and in the forms, when a role, a linked process, a sub-process or a follow-up fits, how deep to go, what is not checked across the link, deleting and archiving |
| [reference/language-specification.md](reference/language-specification.md) | The `.c4v` language: constructs, scoping, merge semantics, diagnostics |
| [reference/configuration.md](reference/configuration.md) | Every environment variable with its default: required values, image and port, logging, limits, git and MCP, sign-in, AI, mirror, mail, branding, public demo |
| [reference/cli.md](reference/cli.md) | Every command and option of the `c4visual` command line, with its exit codes |
| [reference/diagnostics.md](reference/diagnostics.md) · [Deutsch](de/reference/diagnostics.md) | Every finding by its code: what it means, why it matters and how to fix it |
| [reference/glossary.md](reference/glossary.md) | German ↔ English ↔ DSL terms |
| [Muster Fertigung](../examples/muster-fertigung/README.md) | The reference workspace and the diagnostics it is expected to produce |
| [Demo company](../examples/demo-company/README.md) | The larger demo company that the demo load, `pnpm demo`, the quick start and the screenshots show: 20 departments along lead-to-cash, its layout and its expected findings |

## Project internals (contributors)

For people who work on C4visual itself. These pages record the product spec, the architecture,
the decisions and the design; they are not user guides, and the pages above do not link into
`process/` or `design/`.

| Page | Answers |
|---|---|
| [product/roadmap.md](product/roadmap.md) | What C4visual covers today and ideas for later |
| [product/views.md](product/views.md) | The product spec of the audience modes, views and editing screens |
| [architecture/overview.md](architecture/overview.md) | Containers, compile pipeline, git storage, auth, deployment |
| [adr/README.md](adr/README.md) | Architecture decision records: why things are as they are |
| [design/README.md](design/README.md) · [design/interview.md](design/interview.md) | The UI design reference: tokens, components, screens and rules |
| [process/workflow.md](process/workflow.md) | How the maintainer works on issues; beside it in `process/`: [testing](process/testing.md), [dependencies](process/dependencies.md), the [CI runners](process/ci-runner.md) and the [release runbook](process/release.md) |

## Languages

Every guide (Getting started, Use, Model and Operate) and the page on the diagnostics are in German and English: the German page
sits below `de/` at the English page's path, `de/use/interview.md` for `use/interview.md`. The
other reference pages (the language specification, configuration, command line and glossary)
are in English; the German help shows them in its own frame ([ADR-0011](adr/0011-i18n-de-en.md)). German domain terms are kept
where they are established in the target market (see the [glossary](reference/glossary.md)).
