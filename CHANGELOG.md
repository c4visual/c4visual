# Changelog

All notable changes to C4visual are recorded in this file, newest release first. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow
[Semantic Versioning](https://semver.org/); a version with a suffix such as `-rc.1` is a release
candidate, published as a prerelease.
The [roadmap](docs/product/roadmap.md) says what C4visual covers and where it may go next.

Each release lists its changes under these headings, leaving out the empty ones:

- **Added** for new features.
- **Changed** for changes in existing behaviour.
- **Deprecated** for features that a later release removes.
- **Removed** for removed features.
- **Fixed** for bug fixes.
- **Security** for fixed vulnerabilities ([SECURITY.md](SECURITY.md)).

An entry names what changed for a reader (an admin, an Expert, a KeyUser) and says when an
upgrade needs a step of its own, such as a configuration change (see
[Upgrade](docs/operate/install.md#upgrade) in the deployment guide). An entry also says when
a release changes the `.c4v` language: what was added, and for a breaking change (a new major
version of the [language reference](docs/reference/language-specification.md)) the migration note with the step for
existing files.

## Unreleased

### Fixed

- The AI context pack (MCP `get_context_pack`, `c4visual export context`, the Exportieren menu)
  renders a description with a very long run of spaces or line breaks in linear time; before,
  such a text kept the server busy for seconds.

## [0.1.1] - 2026-12-02

### Added

- The first public version of C4visual: department and catalog `.c4v` files with BPMN processes
  merged into one company architecture, with diagnostics for Medienbrüche, missing leading
  systems and shadow IT ([language reference](docs/reference/language-specification.md), language version 1.2).
- The company landscape, process journey, Stammdaten map, capability map, data model and lineage
  diagrams and the Architektur tables, each in Management, Key-User and Expert mode, with SVG,
  PNG, PDF, Excel and CSV exports.
- Editing in the browser's DSL editor, guided forms for KeyUsers, the process editor, uploads and
  git over HTTPS, all through change proposals with review, comments and a Rückfrage.
- Scenarios and snapshots: plan target states, compare them with `main`, refresh them and propose
  them back.
- KPIs, reports, fields and the derived business model; source schemas, tables and columns, the
  declared DWH, lineage and the dbt and MetricFlow export.
- The optional interview assistant, which drafts a department's processes, KPIs and reports as
  one proposal; off until an admin turns it on.
- Spreadsheet import, the `c4visual` command line, the VS Code extension, the MCP server with
  sign-in, API tokens, the read-only demo company and a public read-only demo mode.
- One Docker image with PostgreSQL and a git volume, sign-in with OIDC or local accounts, a push
  mirror, email notifications, audit, branding and colour profiles, in German and English.
- The reference workspace Muster Fertigung GmbH, a fictional series manufacturer of components
  (`examples/muster-fertigung`, `c4visual init --example`): every construct of the language with
  the findings it is expected to produce.
- The demo company traces 15 of its 19 KPIs to a source column: the ERP's tables for orders,
  purchase orders, confirmations, stock, deliveries, invoices and open items, and a DWH with seven
  fact tables and its customer, material, supplier, company, plant and date dimensions; four KPIs
  stay untraced on purpose, so „Herkunft der Kennzahlen“ shows its gaps.
- One documentation site in five parts (Getting started, Use, Model, Operate, Reference), with
  search, every guide in German and English (the reference pages in English) and the app's light
  and dark look. The image
  ships it as the help under `/help`: it opens in the app's theme and language, and every help
  link in the app opens its page and section. The same site is published on GitHub Pages.
- Getting started and Use as guides for their readers, in German and English: what C4visual is,
  the quick start, the tour of the demo company, reading the architecture, a page of its own for
  the KPIs and where their numbers come from, keeping a department current, the Experts' review
  and the scenarios, each in task-shaped sections with the app's labels in bold.
- Reference pages for every environment variable (Configuration), every command and option of
  the command line, and every diagnostic code with its message; a guided introduction to the
  `.c4v` language; backup and restore on a page of their own.

### Fixed

- The release workflow accepts GitHub's pagination links, which name the repository by its id.
  The tag `v0.1.0` stopped there before anything was published, so 0.1.1 is the first release.

## [0.1.0-rc.1] - 2026-12-02

### Added

- The release candidate of 0.1.0, published once to rehearse signing and publication.

<!--
Template for a release, copied above the previous one when the release is tagged:

## [x.y.z] - YYYY-MM-DD

### Added

- One line per change, for its reader.

### Changed

### Fixed

### Security

[x.y.z]: https://github.com/c4visual/c4visual/releases/tag/vx.y.z
-->

[0.1.1]: https://github.com/c4visual/c4visual/releases/tag/v0.1.1
[0.1.0-rc.1]: https://github.com/c4visual/c4visual/releases/tag/v0.1.0-rc.1
