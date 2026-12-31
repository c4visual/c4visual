<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/c4visual-wordmark-dark.png">
    <img src="docs/assets/c4visual-wordmark-light.png" width="264" alt="C4visual">
  </picture>
</h1>

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/c4visual/c4visual)](https://github.com/c4visual/c4visual/releases/latest)
[![CI](https://github.com/c4visual/c4visual/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/c4visual/c4visual/actions/workflows/ci.yml)

**One living map of your company's systems, processes and master data, from the ERP down to the
shop floor, kept current by the departments themselves.**

For IT leads, enterprise architects and ERP key users at manufacturing companies with 200 to 1500
employees. Self-hosted, open source (MIT).

Today the architecture lives in Visio files, Excel lists and people's heads. Nobody can say for
sure which system leads the customer master. The Excel list that carries an order from sales to
production, and the tools a department built for itself, stay invisible until something breaks.
And enterprise architecture tools are built for corporations, not for a 600-person machine
builder.

![The company landscape of the demo company Muster Antriebstechnik, coloured by lifecycle: the figures at a glance above the overview by ISA-95 level, the operations level and the shop floor opened with their systems, OT zones and interfaces](docs/img/readme/hero.png)

**Try it** on your own machine with a fictional demo company: Docker and three commands, see
[Try it](#try-it) below.

## What you get

- **See every manual handover in Order-to-Cash.** Each process shows the system every step works
  in and marks where data changes systems by hand, a Medienbruch: the order typed again into
  the assembly plant's ERP, the price list exported to the webshop every month.
  [Picture](docs/img/process-journey-en.png) ·
  [Follow a process](docs/use/read-the-architecture.md#follow-a-process)
- **Walk the value streams with the people who run them.** The process map lines up every
  department's processes along stages such as Order-to-Cash, with their hand-offs and the hints
  where data changes hands without a declared follow-up. A maturity score from 1 to 10, computed
  by fixed rules, shows how far a value stream is modelled; an optional AI review adds strengths,
  weaknesses and ideas. Each process carries a review status from draft to approved, and comments
  on a process or a step keep what a review session found.
  [Picture](docs/img/process-map-status-en.png) ·
  [Read the process map](docs/use/process-map.md)
- **Know the leading system of every piece of master data.** Material, customer and supplier
  master split into attribute groups, each with exactly one leading system, the departments that
  maintain it and the systems that consume it.
  [Picture](docs/img/readme/master-data-matrix.png) ·
  [See who leads which master data](docs/use/read-the-architecture.md#see-who-leads-which-master-data)
- **Departments keep their own part current; IT reviews like a pull request.** A key user
  proposes a change in a guided form, the process editor or an interview with an optional AI
  assistant; IT sees what it would change in the model before merging it. Two things
  need no IT: a department approves its own work instructions and test cases, and sets the review
  status of its processes.
  [Picture](docs/img/readme/proposal-review.png) ·
  [Keep your department current](docs/use/keep-your-department-current.md)
- **Work instructions stand at the step they are about.** Bring them in from Word files or write
  them in the app; test cases stand there too, and guides stand at their system. A text says when its
  step has changed since it was approved. A printout carries a QR code to the version valid today.
  Every reader can say that something is wrong or missing.
  [Picture](docs/img/instructions-en.png) ·
  [Bring your work instructions in](docs/use/work-instructions.md)
- **What others wrote about your systems stands beside your own guides.** A vendor's manuals and
  wiki and the list of a database's tables are found at the system, below your own documents and
  marked with whose they are. One search goes through all of it, inside your install.
  [Knowledge about your systems](docs/model/knowledge-sources.md)
- **Plan the to-be state as a scenario and compare it with today.** A scenario changes a copy of
  the model, and the landscape shows what it adds, changes and removes; a snapshot keeps an
  earlier state to compare with later.
  [Picture](docs/img/compare-snapshot-en.png) ·
  [Scenarios: Ist and Soll](docs/use/scenarios.md)
- **Your data stays with you.** One install per company on your own server, the model in a git
  repository inside it, sign-in through your company login, no telemetry, MIT licensed.
  [Security and data-flow overview](docs/operate/security.md)

## Try it

**[Open the public demo](https://demo-en.c4visual.de/?src=github)**: the demo company in your browser,
read only, no sign-up, in English or
[in German](https://demo.c4visual.de/?src=github).

**[Read the documentation](https://c4visual.github.io/c4visual/)**: every guide, searchable, in English
and [German](https://c4visual.github.io/c4visual/de/).

The quick start runs C4visual with the demo company on your own machine. It needs Docker,
nothing else, not even a checkout: one file, and the first start pulls the released, signed image
`ghcr.io/c4visual/c4visual`. Later starts take seconds.

```sh
curl -fsSLO https://raw.githubusercontent.com/c4visual/c4visual/main/compose.quickstart.yaml
docker compose -f compose.quickstart.yaml up -d
docker compose -f compose.quickstart.yaml logs quickstart   # the address and the logins
```

Then sign in as `admin`, press "Load the demo company" („Beispielunternehmen laden“ in the
German UI) and choose English or German; the pictures on this page show the German one. With the demo company come its people, one ready login per role besides `admin`:
`expert` (Thomas Wagner, Expert), `vertrieb` (Julia Schneider, Key user of Sales (Vertrieb)),
`einkauf` (Markus Becker, Key user of Purchasing (Einkauf)) and `management` (Dr. Klaus Richter,
Viewer, read only). Their passwords are random per install and come from `logs quickstart`; `admin` can reset one under „Administration → Lokale Konten“ ("Local accounts"). The
[quick start](docs/getting-started/quick-start.md) has every step, a two-minute look around, how to build it from
the source code and how to remove it again.

## How it works

1. **Describe.** IT keeps the catalog: systems, interfaces, master data with its leading
   systems, capabilities and the shop floor, with guides to the systems. Each department describes
   its roles, its processes (BPMN) and the systems and tools it uses, the Excel lists IT does not
   know included, and adds its work instructions and test cases.
2. **Merge and check.** C4visual merges all of it into one company model, versioned in git:
   `main` is the as-is state, scenarios hold to-be states, snapshots keep earlier ones. It finds
   the gaps: manual handovers, master data without a leading system, shadow IT awaiting review,
   machines that write past the MES.
3. **Show.** The same model, drawn for each reader: **Management** gets the landscape, the risks
   and the capability map; **Key user** mode a department's processes, systems and master
   data; **Expert** mode the interfaces, data lineage, diagnostics and the drill-down from a
   system's context to its modules.
4. **Change, reviewed.** Changes come in through guided forms, the process editor, the
   department interview, the document editor, Word files, the DSL editor, an Excel or CSV import or a git
   push. Each one is checked against the whole model, and a key user's change waits as a change
   proposal until IT merges it. A department's own documents need no IT: its key users approve them.

## Look and feel

The demo company Muster Antriebstechnik as C4visual shows it: a fictional maker of gearboxes,
geared motors and servo drives with 20 departments along lead-to-cash, 79 processes and 39
systems beside 9 local tools, with work instructions, test cases and a guide to its ERP. Every
picture is a screenshot the test suite takes of the demo company and keeps current; none shows real
data.

| | |
|---|---|
| [![The MES's system context: the master data it reads, the OT zone with its terminals and gateway, the tool management beside it, the ERP and the departments that use it](docs/img/readme/system-context.png)](docs/img/readme/system-context.png)<br>**What does the MES talk to?** One click from the landscape opens a system's context, the system in the middle. | [![The process journey of Order-to-Cash: the BPMN diagram with the systems of each step and a manual handover marked](docs/img/process-journey-en.png)](docs/img/process-journey-en.png)<br>**Where does Order-to-Cash change hands by hand?** The process journey marks the Medienbruch. |
| [![The data ownership matrix showing only the leading systems: one row per master data object by system, with the leading system and the consumers of each](docs/img/readme/master-data-matrix.png)](docs/img/readme/master-data-matrix.png)<br>**Which system leads each piece of master data?** The data ownership matrix, its leading systems. | [![The capability map in German: capabilities coloured by how well systems support them, two gaps](docs/img/capability-map-de.png)](docs/img/capability-map-de.png)<br>**Where does no system support a capability?** The capability map, here in German. |
| [![My area of the Vertrieb department in Key user mode: its processes and instructions, the systems its roles use, its data with their fields and the KPIs and reports it owns, and beside them the guided form for a missing tool with its preview above the findings to review](docs/img/readme/my-area-form.png)](docs/img/readme/my-area-form.png)<br>**How does a department report a tool IT does not know?** A guided form in My area, checked before it is sent. | [![The review page of Julia Schneider's change proposal: what it adds to the model, the merge check and the conversation](docs/img/readme/proposal-review.png)](docs/img/readme/proposal-review.png)<br>**What would this change do to the model?** The review page of a change proposal. |
| [![The company landscape compared with the snapshot of Q3: the changes listed beside the diagram](docs/img/compare-snapshot-en.png)](docs/img/compare-snapshot-en.png)<br>**What changed since the last snapshot?** Compare, on the landscape. | [![The DSL editor in dark theme: the file tree with findings per file, a Medienbruch warning in the source](docs/img/readme/editor-dark.png)](docs/img/readme/editor-dark.png)<br>**What does the model say about this file?** The DSL editor with live findings, in dark theme. |

## Who it is for

**For** manufacturing companies of about 200 to 1500 employees with the ERP at the centre:
machine builders, component makers, contract manufacturers. IT is a small team, the departments
know their processes best, and the shop floor matters as much as the office.

**What it replaces:** the Visio landscape, the Excel list of interfaces, the work instructions in Word
files on a drive, the wiki page nobody updates and the knowledge that leaves with a colleague.
**What it is not:** an ERP, a CMDB or IT asset inventory, a process engine, a process mining tool or
a document control system: controlled documents stay where they are, and C4visual links them. It
describes how systems, processes and data fit together; it does not run them.

**Compared with an enterprise architecture suite:** C4visual comes with a model made for
manufacturing (master data with leading systems, ISA-95 levels from the ERP down to the PLC,
Medienbrüche, shadow IT) instead of a meta-model to configure first, and the departments keep
their own part current, reviewed by IT. It runs on your own server, with no licence per user.

**The C4 model and Structurizr:** C4visual takes the idea of the [C4 model](https://c4model.com/)
and of [Structurizr](https://structurizr.com/), one model and many views, with zoom levels from a
system's context to its parts. Its own language, `.c4v`, describes a company rather than one
software system: departments, processes in BPMN, master data and the shop floor.
Inspired by, not affiliated with, the C4 model by Simon Brown.

## Status

> **Status:** version 0.6.7, released 2027-01-01
> ([releases](https://github.com/c4visual/c4visual/releases), [changelog](CHANGELOG.md)). The
> `.c4v` language is at version 1.7 with a compatibility promise: minor versions only add. The
> [roadmap](docs/product/roadmap.md) records what is built.

## Maintenance

C4visual is maintained by one person in spare time, so responses are best effort. Please ask
questions in [Discussions](https://github.com/c4visual/c4visual/discussions) and report bugs and
feature requests in [Issues](https://github.com/c4visual/c4visual/issues).

C4visual is developed by one maintainer with AI coding tools, as the commit history shows. Changes go
through pull requests with automated checks. The maintainer decides what is released and is
responsible for it.

## Sponsors

AI coding tools and infrastructure cost money every month. If C4visual is useful to you, you can help pay
for them with any amount: [sponsor C4visual](https://github.com/sponsors/c4visual). It is voluntary support
without a service in return.

## Start here

- **Admins** install and run C4visual: start with
  [Install C4visual](docs/operate/install.md), later [upgrade](docs/operate/upgrade.md) and
  [back up](docs/operate/backup.md); for a security review, the
  [security and data-flow overview](docs/operate/security.md); to plan the introduction, the
  [rollout guide](docs/getting-started/rollout.md) ([Deutsch](docs/de/getting-started/rollout.md)).
- **Experts** keep the catalog and review changes: start with the
  [tutorial](docs/model/tutorial.md), then the tour's Expert part
  [review and editor](docs/getting-started/tour.md#as-expert-review-and-editor)
  ([Prüfung und Editor](docs/de/getting-started/tour.md#als-expert-prüfung-und-editor) in German) and
  the [Expert tools guide](docs/model/expert-tools.md) (editor, git, VS Code, CI, MCP).
- **Key users** keep their department's processes and systems current: start with
  [Keep your department current](docs/use/keep-your-department-current.md)
  ([Den eigenen Bereich pflegen](docs/de/use/keep-your-department-current.md)), then the tour's part
  [As the key user of Sales](docs/getting-started/tour.md#as-the-key-user-of-sales)
  ([Als Key-User Vertrieb](docs/de/getting-started/tour.md#als-key-user-vertrieb)).
- **Department heads** describe their department in an interview that an Expert or an admin
  invites them to: [The department interview](docs/use/interview.md)
  ([Das Abteilungsinterview](docs/de/use/interview.md)).
- **Management** reads the company landscape and its risks:
  [Read the company architecture](docs/use/read-the-architecture.md)
  ([Die Unternehmensarchitektur lesen](docs/de/use/read-the-architecture.md)).

Every other guide (work instructions, the review, scenarios and snapshots, the import, the language
reference) is in
the [documentation index](docs/README.md).

## A taste of the DSL

```c4v
masterData material "Materialstamm" {
  group konstruktion "Konstruktionsdaten" { leading plm  maintainedBy konstruktion }
  group dispo        "Dispositionsdaten"  { leading erp  maintainedBy produktion }
  consumers mes, wms
}

interface erp_mes_fa erp -> mes "Fertigungsaufträge" {
  protocol rest
  carries fertigungsauftrag, material, arbeitsplan
}
```

The language: [docs/reference/language-specification.md](docs/reference/language-specification.md). The small reference workspace
[examples/muster-fertigung](examples/muster-fertigung/README.md) uses every construct of
it; the larger demo company Muster Antriebstechnik, which the pictures and the quick start show,
is [examples/demo-company](examples/demo-company/README.md).

## Documentation

Read it on the [documentation site](https://c4visual.github.io/c4visual/)
([Deutsch](https://c4visual.github.io/c4visual/de/)), or here in the repository, where the
[documentation index](docs/README.md) sorts every page into four parts:

- [Use C4visual](docs/README.md#use-c4visual): the tour and the guides for working in the app
- [Run C4visual](docs/README.md#run-c4visual): installation, sign-in, operations
- [Reference](docs/README.md#reference): the language, the glossary, the reference workspace
- [Project internals](docs/README.md#project-internals-contributors): roadmap, plans, architecture,
  decision records, design and process, for contributors

## Development

Requires Node 24+ and pnpm (via corepack).

```sh
corepack enable
pnpm install
pnpm lint
```

To try the prototype in the browser (needs Docker): `pnpm demo up` starts the app with the demo
company Muster Antriebstechnik (with a snapshot, a scenario, two open proposals, a
finished interview with its proposal, and documents: work instructions, test cases and a system guide)
and one local account per role, their passwords printed by `pnpm demo up`, at <http://127.0.0.1:4100>.
`pnpm demo down` stops it and keeps the data, `pnpm demo down --reset` removes it, and
`pnpm demo status` shows whether it runs and, while it runs, its refs and open proposals. The tour
through it is [A tour with the demo company](docs/getting-started/tour.md) ([Rundgang mit dem Beispielunternehmen](docs/de/getting-started/tour.md)
in German).

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). [CONTRIBUTING.md](CONTRIBUTING.md) explains
setup, conventions and pull requests. [CLAUDE.md](CLAUDE.md) and the `CLAUDE.md`
of each package hold the rules for changes and an index of the notes; read the one of the package you
change, also without AI tools.

## Security and changes

The [security and data-flow overview](docs/operate/security.md) tells a security officer or
IT lead on one page how C4visual is built, what it stores, what leaves the install and how to
harden it. Report a vulnerability privately, as [SECURITY.md](SECURITY.md) describes; please do
not open a public issue for it. [CHANGELOG.md](CHANGELOG.md) records the changes of each release.

## License

[MIT](LICENSE), copyright the C4visual authors ([AUTHORS](AUTHORS)).
