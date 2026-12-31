# Roadmap

C4visual merges the architecture files of a company's departments into one company architecture,
finds the gaps between them and shows each audience the view it needs. This page says what
C4visual covers today (release 0.6.6, see the [changelog](../operate/changelog.md)) and where it may go
next. It is a direction, not a promise of dates.

## What C4visual does today

- **One model from many files.** IT keeps a catalog of systems, Stammdaten, interfaces,
  capabilities and shop-floor assets; departments describe their roles, processes (BPMN), the
  systems they use and their local tools in the `.c4v` language
  ([language reference](../reference/language-specification.md)). C4visual merges them, checks them and reports
  Medienbrüche, missing leading systems and shadow IT.
- **Views for every audience.** The company landscape with drill-down, the process journey, the
  process map along the value streams with its hand-offs and hand-off hints, the Stammdaten map and the Datenhoheitsmatrix, the capability map, the data model and lineage
  diagrams, and the Architektur tables, each in Management, Key-User and Expert mode
  ([views](views.md)). Every view exports as SVG, PNG and PDF, tables as Excel and CSV.
- **Value streams and process quality.** Value streams with ordered stages and targets in the
  catalog, processes placed on them with their follow-ups, hand-off hints from the data they
  share, a rule-based maturity score per value stream and an optional AI review with strengths,
  weaknesses and ideas, an idea drafted as a change proposal ([value streams](../model/value-streams.md)).
  Each process carries a review status from draft to approved, which key users set for their own
  department without a proposal; comments on processes and steps collect what a review session
  finds; a process the department no longer runs is archived. A process says who answers for it, and the map names at most three steps
  that help a value stream next.
- **Process hierarchies.** A step that a process of its own describes, in the same department or
  another one, is linked to it, with or without a BPMN diagram; the process page shows the link in
  both directions and the process editor draws the step as a call activity
  ([linked processes](../model/linked-processes.md)). Data is not followed across the link.
- **Editing and review.** Experts edit the DSL in the browser editor, in VS Code or over git;
  KeyUsers use guided forms and the process editor. Changes go through change proposals with
  review, comments and a Rückfrage; one write path checks every channel.
- **Work instructions.** Work instructions, test cases and guides to systems as documents with pictures, at
  their process, step or system; found by department and role, read beside the diagram, printed with a QR
  code that opens today's version, with who approved or took over each text; brought in from Word files as
  proposals, with a text of its own per scenario ([guide](../use/work-instructions.md)). A department that writes
  instructions is told which of its processes lack one; an admin can change that for each department.
- **Instructions that stay true.** A department writes its texts in the browser and approves them itself. A text says when its step has
  changed since then; the department corrects it or confirms it. Readers report what is wrong or missing, without their name. For a
  scenario or a proposal C4visual lists the instructions, test cases and guides it touches and which are ready. What waits for a
  department, or for the Experts, stands in one list, and a weekly mail says when something is new.
- **Knowledge about the systems.** What others wrote about a system, a vendor's wiki or manuals, and the list of its tables and columns stand
  beside the company's own documents, marked with whose they are, with their source, version and licence; an optional second container reads them. One search goes through all of it, by words and,
  with that container, by meaning, inside the install. AI clients read these sources over MCP only when an Expert allows it ([guide](../model/knowledge-sources.md)).
- **Findings that explain themselves.** Each has a name in plain words and says what it means, why it matters and how to fix it, in German and
  English ([diagnostics](../reference/diagnostics.md)).
- **Interview assistant.** An optional AI assistant interviews a department, or the people who
  run one of its processes, and drafts its processes, roles, systems, KPIs, reports and their
  places on the value streams as one proposal; it is off until an admin turns it on, and its
  output is always a proposal. It can also start from existing instructions and draft their process.
- **AI drafts of instructions and test cases.** From files or for a changed step, the AI drafts or revises a text, or proposes test cases;
  a person corrects and saves it. Each use has a switch of its own or hangs on the main one, all listed in
  [one table](../operate/ai-assistant.md#ai-in-c4visual).
- **Scenarios and snapshots.** Experts plan target states in scenarios, compare them with `main`,
  refresh them and propose them back; snapshots freeze a state read-only.
- **KPIs, reports and data.** KPIs and reports in the owning department, fields and record
  structure of Stammdaten and transaction data, the derived business model with facts,
  dimensions and the bus matrix, and "Woher kommt die Zahl?".
- **Data sources and the DWH.** Source schemas, tables and columns per system, the declared DWH,
  physical join paths, column lineage, what depends on a system, and the dbt and MetricFlow
  export.
- **Import and tooling.** Spreadsheet import of system inventories, interface lists, Stammdaten
  matrices, KPI handbooks and table lists; the `c4visual` command line for CI; an MCP server for
  AI clients; API tokens; the VS Code extension on the Visual Studio Marketplace; a demo company in
  German or English, also read-only beside your own data.
- **Operations.** One Docker image with PostgreSQL and a git volume per company, and an optional second container, run with Docker
  Compose or the Kubernetes reference manifests, sign-in with the company login (OIDC) or local
  accounts, a push mirror, email notifications, audit, branding and colour profiles, and a support file for whoever
  helps with a problem, without data of the company
  ([deployment](../operate/install.md)).

## Ideas for later

- **Interop:** Structurizr DSL and JSON import; PlantUML, Mermaid, Structurizr JSON and
  ArchiMate export.
- **More views:** OT zones and conduits; an org chart with system usage; create, read and write
  of data per process step in the process × system matrix.
- **Portfolio and compliance:** GDPR and NIS2 attributes as well-known properties.
- **Curated views** with pinned layouts: DSL `view` blocks or app data
  ([ADR-0015](../adr/0015-derived-views.md)).
- **Permissions:** confidential data and field-level permissions (needs a new ADR).
- **Templates:** reference departments for a typical manufacturing SME (Vertrieb, Einkauf,
  Produktion, Logistik, QM, Finanzen, HR, IT).
- **Collaboration:** Microsoft Teams tab and notifications, comments on elements other than
  processes and steps, department
  renames, app data that follows renamed keys, server-side drafts, a four-eyes switch for `main`,
  service accounts.
- **Language:** a `sameAs` alias for local elements, decisions attached to elements, translated
  display names.
- **Technical:** drizzle-kit 1.0, the IIS and AD FS checks on real hosts, stronger tints for the ordered
  scales of the capability map.
