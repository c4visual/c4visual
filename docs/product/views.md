# Views and audiences

Views are **derived from the compiled model**: nobody has to define or maintain diagrams
([ADR-0015](../adr/0015-derived-views.md)). This page lists the audience modes, the views, the [editing screens](#editing-screens),
[Szenarien und Stände](#szenarien-und-stände), the
[import, scenario sync, demo and branding screens](#import-szenario-abgleich-beispielunternehmen-und-branding),
[Kennzahlen und Daten](#kennzahlen-und-daten) and [Datenquellen und DWH](#datenquellen-und-dwh).

Below 780px the navigation starts closed and opens from the top-bar menu button in a sheet
 that holds the wide sidebar's labelled entries. Closing it returns keyboard
focus, and selecting a view closes it. Content starts in view even at the effective 720px
viewport of a laptop at 200% zoom. From 780px the navigation is the wide sidebar or the 64px
icon rail as the user collapsed it, on every page alike: the button „Menü einklappen“ at
the sidebar's foot, Ctrl+B (Command+B on macOS) and the command palette's entry toggle it. Tables
scroll within their own containers.

## Audience modes

The mode is a **presentation preset**, not a permission ([ADR-0008](../adr/0008-roles-department-scope-oidc.md)).
Every user can switch modes; the default comes from the user's role. The chosen mode is kept with
the user's preferences on the server, so it is their mode in every browser after sign-in;
the role's default applies while nothing is chosen.

Management views are compact enough to read whole: an edge label
that holds only text (an interface name, "2 Schnittstellen", a relationship label) is not drawn
and takes no room; it shows while the pointer is on the edge or the edge is selected, and the
edge's accessible name keeps it. Journey step numbers and finding badges stay, with the name
beside them.

| Mode | Default for | Focus | Shows | Hides by default |
|---|---|---|---|---|
| **Management** (Überblick) | viewer, admin | Company-wide picture, risks, gaps | Departments, sites, systems, capabilities, KPIs (shadow IT, manual interfaces, Medienbrüche, master-data conflicts) | Containers, protocols, formats, element ids, DSL, edge labels with text only |
| **KeyUser** (Fachbereich) | keyuser | "My area" | Own processes (BPMN with system badges), systems and modules used, Stammdaten maintained, review items of the department | Containers, components, technical interface details |
| **Expert** (Architektur) | expert | Everything, technically precise | All elements down to components, interface details, diagnostics, ids, links to DSL source | Nothing |

## Areas that are switched off

An admin switches areas a company does not use off on „Administration · Funktionen“ ([ADR-0055](../adr/0055-areas-switched-off.md)): value streams, KPIs and reports,
capabilities, comments on processes, knowledge about systems. It holds for everybody and in every mode. Menu entry, pages, cards, buttons, hits of the
search and entries in „Zu erledigen“ that belong only to the area are gone. A fact on another page stays, as a name without a link; the page of an area that
is off says so. Findings, scores, the editor, git, the API and MCP stay as they are. The demo company shows everything.

- **The page:** a row for each area with what it is for, what goes without it, how much there is and a switch with „An“ or „Aus“ beside it. Switching off asks first. Below it the
  switches that are elsewhere, with their state and the way there.
- **Without value streams** „Prozesse“ is the list of processes, titled „Alle Prozesse“, and „Vorher / Nachher“ names what is entered, without hints.

## Cross-cutting UI

- **Ref switcher:** `main` (Ist), scenarios (Soll), snapshots, proposals and, once an admin
  loaded it, the read-only demo company under "Demo" (`demo/*`, ADR-0035; the admin's
  footer action "Beispielunternehmen daneben laden" opens a confirm dialog laid out as
  "Beispielunternehmen laden?"). Every URL contains the ref, so links stay stable.
- **Command palette (Ctrl+K):** jump to elements, views and actions; full-text search. Built:
  the views and actions, and all model element kinds by name, qualified name or DSL path,
 including organization, roles, interfaces, transaction data and OT assets.
  Containers and components appear only in Expert mode. Processes open their journey, master-data
  objects and attribute groups the object's map, and the others their existing element page with
  its available view links. Built: description, vendor, category (value and
  label), tags and property values find an element below every name/path match, under "Weitere
  Elemente" last in the palette. While searching, "Medienbrüche" and "Schatten-IT" follow
  "Diagnosen" and open the diagnostics filtered by C4V-PR-003 / C4V-LOC-001 at the current ref.
  Built: every diagnostic code is found by its number, a part of it (`MD-003`) or the words of its name in
  either language, in the group „Befunde“ below the elements, with how many findings of it the version has,
  also none. It opens the diagnostics filtered by the code, with its explanation, in Key-User mode with every department.
  Built: KPIs, reports and fields are listed too; an alias of a KPI, a report,
  Stammdaten, Bewegungsdaten or a field finds it as its name does (the rule "Search"), a field also by `<object>.<field>`; a KPI or report opens its page under
  Kennzahlen, a field its element page.
- **Filters:** site, department, system category, tags, local vs cataloged, lifecycle and
  criticality. Built for the
  landscape, whose `ViewFilters` they set: the secondary Filter button in the diagram
  panel's header row opens the existing popover, with one visibly labelled select each ("Werk", "Abteilung", "Kategorie", "Tag", "Herkunft", "Lebenszyklus",
  "Kritikalität") and "Filter
  zurücksetzen"; they live in the URL (`site`, `department`, `category`, `tag`, `origin`,
  `lifecycle`, `criticality`) and stay
  through the drill-down. The button counts active filters; removable neutral chips keep them
  visible beside it. The other views are not filtered. "Lebenszyklus" and "Kritikalität"
  filter the systems by their well-known properties
  ([spec §5](../reference/language-specification.md#5-common-attributes)); each lists the values the systems have, in
  the values' order, by their words (the built-in labels, or the company's own scale as written),
  and is left out while no system sets the property. The bar is also there while the
  landscape is computed: the expanded landscape of a company of 100 and more systems
  takes a few seconds, and a filter set meanwhile gives the running computation up and starts
  the narrower one. When the first layout completes, or a failed layout recovers, an open
  filter stays open with its keyboard focus; the toolbar remains mounted.
  Expand/collapse all also stays available before the first layout and
  while the next one is computed. Every view page counts the seconds its view takes ("Ansicht wird berechnet
  … 4 s", from the third second on): the landscape, the process journey, the Stammdaten page,
  the capability heatmap and the editor's live preview.
- **Element panel:** details, usage, related processes and data, diagnostics. A zone names its
  assets (the landscape's zone card only counts them) and, under usage, the interfaces across
  its boundary: those with exactly one end among its assets. The view of a zone with its
  conduits stays a [roadmap view](#roadmap-views). Processes and their steps have
  [comments](#comments-on-processes-and-steps), proposals have
  [theirs](#comments-on-proposals); comments on other elements are in the
  [backlog](roadmap.md#ideas-for-later).
- **Betrieb und Portfolio** ([ADR-0009 update](../adr/0009-first-class-domain-concepts.md#update-2026-11-14-well-known-property-keys)).
  The element panel and the element page show an element's well-known properties as labelled
  fields in the section „Betrieb und Portfolio“ ("Operations and portfolio"), after the kind's
  details and tags and before the free properties: de/en labels, a value as its word, dates and
  numbers in the language's format, „Kosten pro Jahr“ with the workspace's currency. A value the
  check warns about, and a company's own scale word, read as written. Properties with other
  keys stay below, listed by key as before. „Befunde“ also lists the date-relative findings of
  the viewer's current day (vendor support ended, the last day to give notice near or past). The
  Architektur overview („Überblick“) has the same section for the whole catalog: the table
  „Systeme nach Lebenszyklus“ (each phase opens the landscape filtered by it; „Ohne Angabe“ last),
  the total of „Kosten pro Jahr“ with „n von m Systemen mit Angabe“, and „Hinweise zu Terminen“,
  the date-relative findings, each opening its element. The section is absent while no cataloged
  system sets a lifecycle or a cost. *No design draws the
  section, so it is built from the panel's and the overview's existing parts (the uppercase
  label, the definition list, the overview's rows) and tokens only. The date-relative findings
  are not in „Diagnosen“, the counts or the KPIs: those show the commit's compile, which never
  depends on the day (core invariant 2).*
- **What a finding means** (#739): in „Diagnosen“ the name of a finding's code stands above its message and opens
  the explanation: what it means, why it matters, how to fix it, „Nur diese Befunde zeigen (n)“ and the entry
  in the help. It stands beside the list, in a window below 1180px under the row; Esc or its button closes it and
  gives the focus back; the address holds it (`explain`). Experts see the code at the end of the row and the
  source below the element, Key-User mode no code. Management mode stays without names. The findings of the editor,
  of a comparison (proposal, upload, save, import) and of an edit's preview have the same names, and open the
  explanation under the row.
- **Diagnostics and review queue:** the findings list ("Diagnosen"; in Key-User mode it opens on
  the KeyUser's own department, as Mein Bereich picks it; its department filter names the
  departments in every mode, Expert mode too, while the findings keep their Expert-mode keys,
  following Mein Bereich's select), and
  ["Prüfung"](#prüfung-proposals-and-local-elements) for change proposals and local elements
  (shadow IT), filtered by mode.
- **Presentation mode** ("Präsentieren", a focus mode):
  on the landscape (every level) and the capability map, only the diagram on the whole screen,
  for workshops and design meetings: the browser's full screen where it allows it, else the same
  layout inside the window. The sidebar, page header, KPI cards, filter row, legend, details and
  findings are hidden. The diagram opens fitted to the screen in width and height, centred (a
  small one, such as the collapsed overview, zoomed in up to 1.75 so it fills the screen), and is fitted again after every expand or collapse; a small floating bar holds the view's title with its
  breadcrumb, + / − / „Alles einpassen“, „Legende“ (the legend as an overlay) and „Präsentation
  beenden“ (also Esc). A step-through is not built.
  On a process page (`/processes/<id>`) the Flow pane's „Präsentieren“, beside „Systemnamen
  anzeigen“ and only with a BPMN diagram (not for the step list), presents the BPMN diagram the
  same way: the page header, its badges, „Vorher / Nachher“, the hand-offs, the step details and
  the journey pane are hidden, and the diagram fills the screen below the bar, fitted in width and
  height, centred, zoomed in up to the same 1.75, and fitted again when the window or the full
  screen changes size. The bar holds the process name with „Prozesse · <Bereich>“, + / − /
  „Alles einpassen“, „Systemnamen anzeigen“ and „Präsentation beenden“; there is no „Legende“.
  The diagram keeps its system and data badges, findings, highlighted steps and, with
  „Änderungen zeigen“, its change marks (the list of removed tasks waits for the page), and the
  marker of a step described in a process of its own; a click on
  a task still highlights it, its step details show once the presentation ends. The bpmn.io
  watermark stays.
- **Expanding a group** (the landscape's chevrons): the group stays where the pointer
  was, the view is fitted around all that opened (down to the readable zoom), and the page
  scrolls just far enough to show the whole diagram. „Alles einpassen“ / "Fit all" (four arrows
  pointing inward) shows the whole diagram in the canvas and scrolls the canvas into the window.
- **Scrolling and zooming a diagram**: the mouse wheel scrolls the page, also while the
  pointer is over a diagram (the landscape, the Stammdaten map, the capability map, the journey,
  every read-only BPMN diagram). A diagram is zoomed with Ctrl + wheel (⌘ + wheel on Apple
  platforms), a trackpad pinch, its zoom buttons or the keys + / − / 0 while it has the focus,
  and moved by dragging. A plain wheel over a diagram shows a short hint that names the key.
  Where the page cannot scroll, the wheel zooms: in "Präsentieren" and in the VS Code preview;
  the process editor's modeler keeps its own wheel (it pans the drawing, Ctrl + wheel zooms).
  A diagram is never higher than the window (minus a 24px margin, 420px at least), so the whole
  canvas is on screen once scrolled to, and its first view starts at the top of the canvas.
- **Finding cards:** "Auffälligkeiten" under the company landscape (L0) and "Was auffällt" under
  the capability map, each card a link to the view that shows it; see the two views
  below.
- **Semantic zoom**: opening an item in the landscape animates into the next level: the new
  level starts where the opened card or lane was, its focus element (the department, the system)
  in that place, and the view moves on to its start view; keyboard focus lands on the focus
  element. With "reduce motion" set in the operating system it goes there at once.
- **Keyboard in a diagram**: Tab enters a diagram at one item, the arrow keys, Home and
  End move the focus, Enter or Space selects and Enter on the selection opens. The diagram
  moves just far enough to show the focused item, at the same zoom; a click moves nothing.
- **Browser tab and page changes**: the tab names the page before the product and the
  company, "<page> · C4visual · <name>" ("Order-to-Cash · C4visual · Muster Antriebstechnik"), and
  on a ref other than `main` the ref before "C4visual" ("Order-to-Cash · scenario/erp-2027 ·
  C4visual"), so tabs, the history and bookmarks can be told apart. The page name is the page's
  heading. A page change is announced to screen readers ("Seite: <page>", a polite live region),
  a change within a page (the landscape's drill-down, a filter) is not; the focus stays where it
  is, and "Zum Inhalt springen" leads to the content. A dialog that
  closes returns the focus to the control that opened it.
- **Light/dark theme** with the company branding (logo, name, accent colour),
  set in the server's environment only, see
  [Company branding](#import-szenario-abgleich-beispielunternehmen-und-branding).

## First-release views

### 1. Company landscape + drill-down

*The entry point for every audience.* A zoomable map of the company.

| Level | Content | Typical audience |
|---|---|---|
| L0 Company | Departments (or sites) as groups, systems used by each, external actors | Management |
| L1 Department | Roles, systems/modules used, local systems, processes, Stammdaten maintained | KeyUser |
| L2 System context | One system: who uses it, its interfaces (in/out), the data it leads or consumes | all |
| L3 System parts | Modules (functional) or containers/components (technical) | KeyUser / Expert |

- **Click-through:** a user clicks through the
  landscape, as in Structurizr, and complexity hides in groups that open on a click.
  - **Collapsible groups:** every group that holds cards (department, site, ISA-95 band,
    "Extern", "Ohne Eigentümer", "Standortübergreifend"; at every level, never the group that is
    or holds the view's focus) has a chevron before its label. Collapsed, it is one card in the
    lane's look: its name, what it holds in plain words ("6 Systeme · 2 Anlagen"), the findings
    inside as one chip with their count and worst severity and, in a comparison, the neutral chip
    "n Änderungen" (the new, changed and removed cards inside and the interfaces with such a
    change between them). The edges between a collapsed group and anything else are one line per pair
    and kind, without arrowheads, labelled with their count ("14"; for screen readers "14
    Schnittstellen zwischen Vertrieb und Produktion"), dashed as manual only when every
    interface behind it is manual, with the findings of the bundled edges as one chip. Edges
    inside a collapsed group are not drawn. Nothing is dropped silently: cards, interfaces and
    findings add up to the expanded view.
  - **Defaults:** Management starts L0 as the overview, every group collapsed; Key users and
    Experts start expanded while the landscape has at most 40 cards, collapsed beyond. With a
    filter set, Management's L0 follows the same 40-card rule, so the filtered cards show.
   L1–L3 start expanded while their cards and the groups that could collapse (each
    takes about a card's room) are at most 40, and beyond it with every group but the focus's
    collapsed (the ERP of a company of 40 systems opens as its own lane and the departments
    around it as counted cards). "Alle aufklappen" and "Alle zuklappen" beside the filters set all
    at once.
  - **At company size:** a row of more than nine cards that no line orders and that
    would be wider than 1600px (a lane's members, the cards and collapsed groups around a hub)
    wraps into balanced rows, as the capability map's columns did before its value-chain columns; a lane whose
    members are a mesh of lines keeps its row. The overview of collapsed groups packs its cards into as few rows as
    fit where it would otherwise start below the readable zoom: its lines have no direction. An
    opened lane of densely connected systems (the ISA-95 business level of a company of 40
    systems) still needs panning or zooming.
  - **Lines:** one line per pair of drawn boxes and
    look, labelled with its count when it bundles several relations (the names are in its
    sheet); in the layered layout lines leave a card at the bottom and enter at the top; a line
    to a system's module or part ends at the system's border (except in the L3 view of that
    system); each label sits on its own line; lines that end side by side join into a trunk; a
    route takes the short way across a group's empty area. A group never gets a line to what it
    holds.
  - **Centred system contexts (system contexts only):**
    an L2 system context puts the system in the middle, its neighbours above and below by the
    direction of their lines, a group's cards in a row facing it, each line on the side that
    faces its neighbour. The canvas, the web exports and `c4visual export` ask the same rule
    (`contextArrangement`). A focus with more than 30 lines or a view of more than 64 units stays
    layered (the ERP of a company of 40 systems), and so do department and site contexts and
    every other view.
  - **In the URL:** `collapsed=all`, `collapsed=none` or the collapsed groups
    (`collapsed=org:vertrieb,level:ot,external`); absent is the default. A drill-down, the
    breadcrumb, the filters and the comparison keep it; a grouping switch keeps the groups the
    new grouping also draws; the link can be shared.
  - **In the VS Code preview**: the same chevrons, without a URL. The preview keeps the
    collapsed groups of each declaration while it is open; a declaration starts expanded. No
    open button and no "Alle aufklappen" / "Alle zuklappen": the preview follows the cursor.
  - **Open button:** every card and group with a deeper view (a department or site to L1, a
    system or part to its context, the context's own system to its parts, a process to its
    journey, Stammdaten to their map, the card "Führt n Stammdaten-Objekte" to the
    Datenhoheitsmatrix) shows an arrow button at the end of its title row: on hover, keyboard
    focus and selection, always on touch devices and on collapsed group cards. One click opens
    the next level; a double click on the card still does. Ghosts of a comparison have none, and
    neither does an item without a view below it: the department or site an L1 is about, the
    context's own system when it has no parts for the audience (modules; containers for
    Experts), and the system its parts view is about (its details link "Systemkontext").
  - **Breadcrumb:** above the title, every step a link: "Landschaft › Vertrieb" (L1),
    "Landschaft › ERP" (L2), "Landschaft › ERP › Module" (L3; "Technik" for containers).
  - **Details beside the diagram:** a click on a card opens its details as a sheet beside the
    diagram's frame, not inside it (#449): a 384px column as tall as its content, sticky while
    the page scrolls, below the frame where the window is too narrow for both; the canvas keeps
    its height and refits to its new width. Its first button is the way deeper ("Systemkontext", else "Öffnen"). Escape closes it
    and gives the focus back to the card.
  - **Hint** under the diagram: "Klick: Details · Pfeil oder Doppelklick: öffnen".
- **Answers (the look from approved parts only):**
  - **Einfärben nach:** a select in the diagram panel's header row, beside the Filter button,
    in the look of the capability map's colour-by select: "Standard" (today's cards),
    "Lebenszyklus", "Kritikalität", "Hosting", "Strategie" (`disposition`), then every property
    with a `propertyScale`. A coloured card takes its colour (Standard's default for a
    well-known value or its alias, or the colour profile's), else the capability heatmap's
    tint steps (no new colour), and shows its value as a text line under its metadata, so the
    colour is never alone;
    the legend lists the drawn values under "Legende · <property>". The order is the authored
    `propertyScale`, else the well-known values' order; a value outside it and without a colour (Standard's default or the profile's) gets no tint. A
    collapsed group shows the highest value inside with its count ("Auslaufend · 2/6", and
    "n ohne Skalenwert" for the systems without a ranked value). Parts take their system's
    value; a comparison's ghosts keep their earlier one. In the URL:
    `colorBy=property&property=<key>`, Standard as `colorBy=standard`; a drill-down, the
    breadcrumb and the filters keep it. Without `colorBy` the landscape starts by Lebenszyklus
    ([Views start coloured](#views-start-coloured)). A key the select does not
    offer (a hand-made link) colours nothing: the page shows Standard.
  - **Colour profiles (ADR-0039):** Administration ·
    Farben saves named profiles that give the values of these choices a colour from a fixed
    palette of ten (each a tint, a border and a text token per theme); „Standard“ is built in and
    read-only, and since 2026-11-30 it has default colours for the well-known
    values ([Default colours](#default-colours-and-colour-profiles-everywhere));
    a saved profile overrides them value by value. „Farbprofil“ beside „Einfärben nach“ picks a
    profile (the company default until a person picks one, a preference, never a permission; the
    entry marked „(Unternehmensstandard)“ stores no choice, so the person follows later defaults);
    it shows only with a saved profile and an active colouring. The card's background takes the tint
    and its value line the text colour; borders keep their priority; "nicht angegeben" stays the
    neutral grey. The legend, the presentation and the web exports draw the same; the CLI draws
    Standard with its defaults. In Farben the editor's save bar sticks to the bottom of the window
    while there is a draft, and leaving the page or opening another profile asks first.
  - **What is behind a line:** a click on an interface line, a bundled one of a collapsed group
    included, opens the sheet "Schnittstellen hinter dieser Linie" in the place of the element
    panel: the interfaces it stands for, grouped by the pair of systems they connect, each with
    its name (a link to its element page), direction, data, kind, format, trigger and findings,
    the texts of the interface catalogue. Each pair ends with "Dieses Paar in der
    Schnittstellenliste zeigen", the catalogue filtered to `from` and `to`; when its one-way
    interfaces go both ways, one link per direction ("CRM → ERP in der Schnittstellenliste
    zeigen"). Lines join the cards' keyboard order (arrow keys, Home, End) at their midpoint;
    Enter or Space selects one, Enter never opens through a line, and closing the sheet gives
    the focus back to the line. Other lines (uses, data, relationships) keep the element panel.
  - **Umfeld zeigen:** a secondary button in a card's sheet. The view keeps the card, every card
    one line away and the groups they sit in; everything else is hidden, not dimmed. The header
    row then shows "1 Schritt / 2 Schritte" and "n weitere Karten ausgeblendet · Alle zeigen".
    The filters still apply to the neighbours (the centre stays), groups collapse as before and
    count only what is left, and a comparison's ghosts stay. In the URL: `around=<key>` and
    `steps=2`; "Alle zeigen" clears only those two. A drill-down and the breadcrumb start the
    next view without it. *A neighbourhood belongs to
    the view it was chosen on.*
- **Layouts:** grouped by department, by site, or **by ISA-95 level** (horizontal layers from ERP
  at level 4 down to machines at levels 0–1). The level layout shows the IT/OT boundary that matters
  in manufacturing.
- **Highlights:** local/shadow systems (dashed, review badge), external systems, systems without an
  owner, OT connections that bypass level 3.
- **Data:** systems, modules, containers, actors, departments, roles, `uses`, interfaces, zones,
  assets.
- **Stammdaten of a hub system (L2):** a system that leads at least three Stammdaten objects (the
  ERP) shows them as one card, "Führt 5 Stammdaten-Objekte" with the meta line
  "Datenhoheitsmatrix", instead of a row of object cards above it. The card stands for the objects and groups the system leads; it has
  one "führend" edge to the system, carries the objects' findings and opens the Datenhoheitsmatrix
  of the Stammdaten map on a double click (no element panel). A group of those objects that the
  system only consumes gets no card: one "konsumiert" edge runs from the system leading it to the
  card (the ERP's from the PLM and the CRM), so the dependency stays visible. Objects the system only consumes keep their own cards. The Key-user context of the
  example's ERP is 1740 px wide by department (was 3430) and 1730 by site (was 3100); by ISA-95
  level 1690 (was 3070; 1920, when the row above the level-4 band ran past the band's
  right end).
- **Zoom:** a large landscape starts at a readable zoom (card titles at about 11px), from its top
  edge, and is panned; the fit-view button shows all of it. The wheel
  scrolls the page; Ctrl + wheel zooms (see "Scrolling and zooming a diagram" above). Opening the element panel keeps a
  zoom or pan the user made; without one it moves the view just enough to keep the clicked
  card visible. A double click opens the card its first click hit, also when the panel moved it.
- **Header text at company size:** the layout leads routes around a card's header
  text and a lane's label within a fixed budget of work (counted, never timed, so the same files
  give the same drawing). The example's views and a landscape of 70 systems stay well within it
  and are cleared. From about 100 systems the landscape by department spends the whole budget,
  from about 120 also the one by site, and in a workspace of 137 systems every L0, L2 and L3 of
  the ERP does: a few routes then still cross a header text or a lane label, 1 to 8 cards or lanes
  per view. They are named only in a console warning in the browser (`layout.uncleared`), not on
  the diagram.
- **Auffälligkeiten (L0):** under the diagram, as on the Main design: the header counts every
  finding of the ref by severity ("· 17 Warnungen, 13 Hinweise"); the cards show the findings in
  severity order, at most eight, each with its category ("Medienbruch", "Stammdaten",
  "OT-Sicherheit", "Lücke", … by the code's area), the name of its element and its message, and
  each links to the view of its element as the editor's preview picks it (`previewTarget`): a
  process its journey, Stammdaten their map, a system or interface its system context, a
  capability the capability map; a finding without an element the diagnostics list. Shadow IT
  (C4V-LOC-*) and manual interfaces (C4V-IF-002) get no card: their KPI tiles and "Prüfung" have
  them; "Alle Diagnosen" lists everything. The KPI findings (C4V-KPI-*, spec 1.1) get no card
  either, because their place is the KPI catalogue of "Kennzahlen"; the header still counts
  them. Nor do the findings of the physical schemas (C4V-SRC-*, spec 1.2), whose place is the
  data-source views; the header counts them too. Nor do the findings about documents (C4V-DOC-*, spec 1.6):
  while a department brings its work instructions in, it has one per process that lacks one
  ([Who is warned](#who-is-warned-about-missing-work-instructions)).
- **Key figures at company size (L0):** each KPI tile is a link to where its number is
  listed: the systems to "Architektur", the interfaces to its interface catalogue (the manual
  ones to the catalogue filtered to them), the shadow IT to the review tab "Lokale Elemente", the
  Medienbrüche and the OT direct access to the view of their element when they are about one
  (the process journey, the system context), else to the diagnostics list filtered by their
  code (`?code=C4V-PR-003`, a removable chip "Code: C4V-PR-003" beside the list's filters); a tile of findings that counts nothing is no link. A tile names at most four
  departments, processes or interfaces, those with the most findings first; from five on it
  names three and sums up the rest ("… · 9 weitere Abteilungen", "in A, B, C und 9 weiteren"),
  with the whole list as the line's tooltip, so the row stays one row of numbers.

### 2. Process journey

*How systems are connected through business processes.*

- Pick a process. Two synchronized panes:
  - **BPMN pane:** the process in bpmn-js. Each task gets badges for its system and the data it reads
    or writes; unmapped tasks are marked. The pane is as high as the drawing at the zoom it starts
    with (at most 1, at least 0.8), never lower than 400px and never higher than the window, so a
    process of six or eight lanes shows every lane readable; the process editor's diagram pane
    follows the same rule from 480px and ends above the window's fold, where the wheel and the
    palette work on the diagram.
  - **Journey pane:** the landscape reduced to the systems and interfaces the process touches,
    numbered in step order, the order the BPMN is drawn in (like a C4 dynamic view).
- **Handovers follow the sequence flows**
  ([ADR-0030](../adr/0030-handovers-follow-sequence-flow-reachability.md)): data passes only from
  a step to one that a flow path leads to (into another pool only along a message flow), so two
  branches of an exclusive or parallel gateway that no loop connects never hand over to each
  other, wherever their shapes sit. Every step whose write reaches the reading step without being
  overwritten on the way hands over (spec §13): when branches join before the reading step,
  each branch's last writer gets its own handover, and over a loop flow, or from another pool, a
  handover can come from a step with a higher number. A step
  without a system (by hand) is passed through: the last system that wrote the data before it
  hands over to the next system that reads it. BPMN link events (off-page connectors) count as a
  flow from the throwing to the catching event of the same name.
- **Medienbruch** (C4V-PR-003): a handover between systems without an interface (a
  `protocol manual` interface documents it but does not count; a chain of automated interfaces
  through an integration hub counts like one interface, and the hub then shows in the journey) is
  drawn as an orange dashed
  "manual handover" edge (a risk, warning; red is for errors only, see the
  [design reference](../design/README.md)) and listed with an explanation.
- Hovering a step highlights its system, interfaces and data in both panes.
- Selecting a step, system or interface pans the BPMN pane to the first highlighted task when it is
  out of view, at the current zoom.
- Zoomed out below half size, the BPMN pane leaves out the system badges and data lines (their
  text would be unreadable); findings, the "not linked" marker and the linked process stay. This holds for every
  read-only BPMN diagram: the journey, the process page, the proposal review and the interview
  draft (the process editor's modeler always shows every badge).
- Processes without BPMN show the journey pane with an auto-generated step list.
- **Linked process** ([ADR-0048](../adr/0048-a-step-calls-a-process.md)): a step that a process of
  its own describes (`calls`) carries a neutral chip in the BPMN pane, whatever its BPMN type, with
  an icon and that process's name (the icon alone on an event or a gateway and beside a finding or
  a change chip), and the same chip in the step list. The legend explains it once a step has one,
  and assistive technology reads „beschrieben im Prozess …“. The chip is part of the model: the
  presentation shows it, and so do the SVG, PNG and PDF exports of the flow. The export of the
  system path and `c4visual export` draw systems, not steps, so they stay as they are.
- **Its details:** the chosen step's details name the linked process as a link that opens its own
  page, with its department, its review status („Archiviert“ too), the systems it touches and the
  data it reads and writes, and say that data is not checked across the link. The journey pane, the
  handovers and the findings stay the calling process's own.
- **„Genutzt von“:** the page of a called process lists the steps that call it, each with its
  process and department; an entry opens the calling process at that step. Without a caller there
  is no section, and an archived process's calls do not count. Management sees names only: the
  linked process's, and in „Genutzt von“ the process's and the step's.
- **The chosen step is in the address** (`?step=<step id>`), without a history entry of its own:
  the browser's Back returns to it, and a shared link opens it. An unknown id is ignored; beside
  `?system=` the step wins.
- **Data:** processes, steps, lanes, journey analysis, interfaces, data references.

### 3. Stammdaten map

*Who leads which master data, and where does it flow?*

- **Object view:** for one master-data object, a graph of its attribute groups → leading system
  per group (strong edge) → consumers (via the carrying interfaces), plus maintaining departments.
- **Matrix view (Datenhoheitsmatrix):** objects/groups × systems, with cells **L** (leading), **C**
  (consumer, interface present), **C!** (consumer without interface) and **M** (maintained by
  department). This is the Excel-like view SMEs already know. A matrix larger than its panel
  scrolls inside it, both ways, with the header row and the first column frozen like Excel's
  panes, and never higher than the window; the page itself does not scroll sideways.
  Above it a search field narrows the rows (object or data group, by name or DSL path), and the
  Filter button holds "only leading systems" (the systems that lead at least one row) and the
  column order: by how many rows a system leads, most first, then by key (the default, so the
  ERP comes first), or by ID. Filters in the URL: text (`q`), `leadingOnly`, `order=key`.
  The matrix fills the window as one scroll area with the axis switch
  „Zeilen: Daten | Systeme“ ([Matrices that fit the window](#matrices-that-fit-the-window)); it fills
  the width with horizontal headings and shows one column (or row) per object, its groups folded
  in until its chevron opens them ([Matrices full width](#matrices-full-width-with-collapsible-objects)).
- **Conflicts flagged:** no or multiple leading systems, consumers without interfaces, local leading
  systems.
- **Data:** masterData, groups, transactionData origins, interfaces (`carries`), lineage analysis.

### 4. Capability heatmap

*Management view of business coverage.*

- Capability tree (L1 → L2) as nested tiles. Each tile lists its supporting systems and modules.
  **Tile lines**, as on the approved Capabilities designs: coloured by coverage, the line
  under the name names the systems (one: „ERP · Vertrieb“; several: „2 Systeme: CAD, PLM“, the
  count semibold; none: „Lücke: kein System“) and a third line the capability's processes
  („Prozess: Order-to-Cash“, „Prozesse: …“); coloured by anything else, the line under the name
  is the bucket („teilweise Schatten-IT“) and the third line names the systems. Display names
  only, in every audience; a line of names is at most as wide as the widest card and ends in an
  ellipsis beyond (its tooltip and the tile's accessible name keep it whole). *Following the designs
 `Capabilities` and `CapabilitiesLocal` and the card width cap; the count is of distinct systems, as
  the coverage counts them. Names are listed in key order (Produktentwicklung: „2 Systeme: CAD,
  PLM“); the design's „PLM, CAD“ is illustrative. Following core invariant 2 (sort by stable keys).*
- **Value-chain columns.** The approved
  words:
  - **One column per top-level capability (domain), in the declared order:** the order of the
    top-level `capability` blocks, files in path order, then position. That is the author's value
    chain; it is deterministic (invariant 2) and never depends on the layout engine.
  - **The arrangement fills the available space, not always one row** (2026-11-29: "use
    the space in a good way, doesn't need to be in a row on all screen sizes"). Choose the number
    of columns so the map uses both the width and the height of the canvas best: the domains keep
    their declared order and are packed into the columns in that order (a column may hold several
    short domains one below the other), balancing the column heights; the column count is the one
    whose bounding box matches the canvas aspect best, so the fitted zoom is the largest readable
    one. A wide, short screen may get all domains in one row; a narrower or taller one gets fewer,
    balanced columns. No row alignment, so there are no gaps.
  - **Card width:** all cards are equally wide and fill their column. Nested capabilities keep
    their nesting inside the domain.
  - **Fit:** the fitted zoom uses the available width, and the text is readable at it. Prefer
    wrapping names to two lines over cutting them; the processes line may truncate with the full
    text on hover.
  - **Unchanged:** the colouring („Einfärben nach“), the legend, the gap and „Hinweis“ markers,
    „Präsentieren“, „Alles einpassen“, the exports and the card contents. No new colour or shape.

  The capabilities inside a domain follow the
  declared order too (a parent before its children, as the blocks are written). The page lays the
  map out for its panel as a fit shows it (packages/views `layoutView` with `width` and `height`:
  the panel's width and the height the window leaves a diagram; again when the window or the menu
  changes). For every column count the domains are packed in order into the columns, split where
  the tallest column is lowest; the count whose drawing fits the panel at the largest zoom wins
  (a tie goes to more columns), and the columns widen to fill the width at that zoom, which is
  at most 1 (the design's sizes, `FIT_MAX_ZOOM`). Where no count fits whole at the readable zoom
  0.8 (the landscape's), as many columns as fit the width at 0.8, panned down to. A column is as
  wide as the widest domain needs: its heading, a tile's name in two lines with every word whole,
  a bucket line whole and a line of names' label („2 Systeme:“); the names after the label and
  the processes line truncate, their tooltip keeps them whole. The map keeps the design's 24px
  padding, 32px between columns and between domains in a column, 12px between cards. The canvas
  starts with the map's whole width from its top; „Alles einpassen“ shows all of it. Without a
  canvas (the CLI's SVG export, the VS Code preview, the editor's live preview) the count follows
  the shape of 1920 × 1080 and the columns keep their narrowest width; the web's exports export
  the map as shown. The demo company: at 1920 × 1080 and 1440 × 900 five columns (Entwicklung over
  Supply Chain, Qualität over Service) fill the panel at about 0.99 and 0.81; at 3840 × 1859 six
  columns at zoom 1 fill its width, and the map is lower than the window, since a fit stays at
  zoom 1 or below.
- **Start zoom:** only a map whose single column is wider than its panel starts below
  the width's fit: then no smaller than 0.75, from its top and left edges, and is panned; the fit
  control shows all of it.
- **Colour by** number of supporting systems (gap, single, overlap), local/shadow share, any
  property of the capability (e.g. `criticality`), or any property of its supporting systems
  (e.g. `lifecycle`, `hosting`: `colorBy=systemProperty`). Colors always come with a pattern
  or label, never color alone. The well-known properties that hold a date, a number or an
  owner's name (`contract_end`, `cost_per_year`, `business_owner`, …,
  [spec §5](../reference/language-specification.md#5-common-attributes)) are not offered: they have a value per system,
  not a handful a legend could list, and the element panel shows them (following the legend's design). The well-known keys are named by their labels („Hosting“,
  „Strategie“).
- **A property of the supporting systems**. The systems are those the coverage counts
  (`CapabilityCoverage.systems`): a module counts as its system, a parent capability aggregates
  its subtree. A tile shows the value when all its supporting systems set the same one,
  „gemischt“/„mixed“ when they differ or only some of them set it, and „nicht angegeben“/„not
  set“ when none sets it (also a tile without systems). Legend order: the values in code-unit
  order, then „gemischt“, then „nicht angegeben“; values and „gemischt“ are plain cards with the
  label as text, „nicht angegeben“ is muted, as for a capability property. The switch names a
  system property by its label, like the design's „Lebenszyklus“; „(Systeme)“/„(systems)“ follows
  only when a capability property has the same key. *Following spec §5
  (property values are untyped strings, so there is no "worst" value to pick) and the approved
  Capabilities design's „Lebenszyklus“ toggle.*
- **Colours of the property colourings**: by a property of the capabilities or of
  their systems, a value with a colour (Standard's default or the colour profile's, ADR-0039)
  gives its tile the palette's tint and border and its value line the palette's text colour;
  „gemischt“, „nicht angegeben“, a value without a colour and a tile with a warning or error keep
  their looks. „Farbprofil“ follows „Einfärben nach“ for these two colourings once an admin saved
  a profile; coverage and the share of shadow IT keep their own looks.
- **Graded by a declared order**. When the
  workspace declares the order of a property's values (`propertyScale criticality "niedrig",
  "mittel", "hoch"`, [spec §5](../reference/language-specification.md#5-common-attributes)), both property modes rank
  the values by it: the legend lists the scale's values lowest first, then values outside it
  (C4V-VAL-003) in code-unit order, then „gemischt“, then „nicht angegeben“. Each value on the
  scale gets one of three steps, spread evenly from the lowest value (step 1) to the highest
  (step 3; three values → 1, 2, 3; two → 1, 3; five → 1, 2, 2, 3, 3). Values outside the scale
  and „gemischt“ stay plain cards, „nicht angegeben“ stays muted; a value with a colour (Standard's default or the colour profile's) takes the palette
  colour instead of a step, so the well-known properties' values are coloured without a scale. The label stays on every tile, so the step is never colour alone. „Gemischt“
  picks no worst value yet.
- Click-through to the systems and processes behind a capability.
- **Was auffällt:** under the map, as on the Capabilities design, counted on the leaf
  capabilities like the summary bar: each gap ("<Fähigkeit> ohne IT-Unterstützung.", with the
  processes that name it), each overlap ("<Fähigkeit> in ERP und LVS."), at most five of them, and
  the system that supports the most capabilities ("ERP trägt 5 von 15 Fähigkeiten.") when it
  supports at least two. Gaps have the hint card look, the others the neutral one; a card links to
  its capability's element page or the system's context. *Following the
  Capabilities design's three cards.* A model without capabilities reads "Noch keine Fähigkeiten.
  …" there, with the two ways to create the map, instead of "Keine Lücken und keine
  Überschneidungen." (*text only*). Under that line, whoever is offered
  the catalog import there (Experts and admins in Expert mode on `main` or a scenario, not while
  presenting) gets the secondary button "Standard-Fähigkeitenlandkarte für die Fertigung
  hinzufügen" ("Add the standard capability map for manufacturing"). One click opens "Aus Tabelle übernehmen" on the starter capability map
  (five areas, fifteen capabilities, no supporting systems: `starterCapabilities` of
  `packages/import`, the dialog's second template download) and goes straight to its preview,
  whose footer offers "Übernehmen" and "Als Vorschlag speichern" as for any import (origin
  `import`): the click shows the preview instead of committing unseen.
- **Data:** capabilities, `supports`, process `capabilities`, coverage analysis.

### 5. Process map

*How the departments' processes line up along a value stream, and who hands over to whom*
([ADR-0043](../adr/0043-value-streams-and-process-hand-offs.md); the look is the
[design reference](../design/README.md)'s „Prozesslandkarte“).

- **Where:** Prozesse, above the department list; open from a 1024px wide window on, hidden below
  it, „Karte ausblenden“ / „Karte zeigen“ remembered by the browser. Its address holds the value
  stream, the area, the stage and the selection.
- **One grid:** the value stream's stages as arrows from left to right, the value stream picker in
  the corner over the label column; one row per department of the area, sub-departments one
  indent in under a heading row of their parent; the management processes in a band on top, the
  support processes in a band at the bottom (their chips belong to no stage), core processes on no
  stage under „Nicht zugeordnet“. A map narrower than its card widens its columns to fill it.
- **Selection:** a click on a process marks its predecessors („← Vorgänger“) and follow-ups
  („Nachfolger →“), declared with `triggers`, and its hand-off hints („Hinweis“, C4V-VS-004),
  with lines, and fades the rest; a details strip under the map names them and opens the process.
  A click on a stage focuses its column.
- **Audiences:** Management sees only what is declared; Key-User and Expert also see the hints
  (a count on each card, „Hinweise aus Datenflüssen“ to hide them).
- **Process page:** „Vorher / Nachher“ shows a process's predecessors, follow-ups and hints, with
  „In der Prozesslandkarte zeigen“; who may change the process answers a hint there („Als
  Nachfolger eintragen“, „Kein Nachfolger“) or removes a follow-up, as a guided edit. Its header's
  „Weitere Aktionen“ (⋯) menu next to the diagram action holds „Prozess löschen“ (#264): a confirmation that names the process, lists
  what still names it (the own department's references, taken along when ticked; another
  department's, which that department removes; its steps' calls are named with the step) and what ends with it, then the guided edit
  `removeProcess`. A document that belongs to nothing else afterwards is asked about: kept for the department or
  deleted, nothing preselected (#562); so does the process editor's save for a deleted task. Beside it „Prozess archivieren“ (#272) sets `lifecycle "end_of_life"`
  (`archiveProcess`): the process leaves the cards, the map and the hand-offs, its header shows
  „Archiviert“, and the menu offers „Prozess wiederherstellen“ (`restoreProcess`). Its confirmation
  names the active processes that still follow on it or call it in a step (they get C4V-VS-009 or
  C4V-PR-011); archiving is never blocked by them.
- **Archived processes:** under the map, „Aktiv“ and „Archiviert (n)“ (shown once the area has
  an archived process, `list=archived` in the address) switch the cards; an archived card is
  marked „Archiviert“ and has „Wiederherstellen“ for who may change its department's processes.
- **Einfärben nach** (#402): „Standard“ (default, remembered per browser), „Status“
  (`review_status`), „Lebenszyklus“ and „Abteilung“ tint the plain and faded cards with the
  colour profile's palette colours (ADR-0039 update 2026-12-12; Standard: Entwurf blue, In
  Abstimmung amber, Abgestimmt green, Überarbeitung nötig red, „ohne Status“ neutral, the
  departments in row order); the selection, predecessors, follow-ups and hints keep their looks
  on top. The legend lists the values present; the presentation, the exports and `c4visual
  export process-map --color-by` draw the same.
- **Review status** (#402, [ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)):
  the process page's header carries a status chip; one click opens the four values and „Status
  entfernen“ (keyboard reachable), and the save commits directly for Experts, admins and the
  department's KeyUsers, with a confirmation line and „Rückgängig“ for 10 seconds (a second
  commit). „Statusverlauf“ on the page lists every change (date, person, old → new, the commit),
  from the audit log and, for a push or an editor commit, from the git history. The department
  list shows each process's status, filters by it and its count line names how many are
  approved. The scenario diff and the proposal review show a change as one line („Status:
  Entwurf → Abgestimmt“).
- **„Was hilft als Nächstes?“** (#727, #826, #928), a line that is always there above the process map, also while that is hidden: how many problems are known and the first of them; a click opens the rest, and the browser remembers it. At most three real problems by fixed rules (what was right and is no longer; data entered by hand,
  as C4V-PR-003; local tools that wait for a review and data no interface delivers; a missing instruction; a stage without a process), each with its place, the way of the data (system, data, system), what would help, who can solve it and a
  button to the very step. The same cause is one problem; the others unfold as a list. Missing entries are one line, which leads to the table. The table shows six checks per process: a tick when met, „offen“ as a badge, „nicht bekannt“, and where
  checks cannot be judged by themselves the reason, once across their columns. „Zurückstellen“ is kept in the browser. No grade, no share, no comparison of departments; Management mode and snapshots have no buttons to act.
- **Who answers for a process** (#727): below the name the process page says „Fachlich verantwortlich:“ with the role or function
  (`business_owner`), or „nicht angegeben“ outside Management mode. Who may change the process here states it in a dialog that asks for a role
  and no person's name and suggests those other processes name; a KeyUser sends a proposal for the own department.
- **Without a value stream:** an explanation, and for Experts and admins „Order-to-Cash als
  Vorlage übernehmen“.
- **Present and export:** „Präsentieren“ with the area and the hints in the presentation bar;
  SVG, PNG and PDF, and `c4visual export process-map`.
- **Maturity** (#396): a badge at the start of the filter row, „Reifegrad 6,4 / 10“ („noch nicht
  bewertbar“ without stages or placed core processes), opens a panel below the map: the score, a
  bar with percent and weight per dimension (Abdeckung 20, Durchgängigkeit 20,
  Systemunterstützung 20, Daten 15, Steuerung 10, Konsistenz 15; with a value stream target,
  spec 1.4, also Zielbild 15, every weight then shown as its share of 115) and the counts of its
  criteria; a target miss reads „<System> statt <Erwartetes>“.
  Key-User and Expert also see „Was Punkte kostet“ per dimension, each element linked to its page
  (Experts read the keys); Management sees the score and the dimensions. „Vergleichen mit …“ picks
  `main`, a snapshot or a scenario and shows both scores and the change per dimension. The score
  is computed by fixed rules from the model (`valueStreamMaturity` of `packages/model`), never
  by an AI; the same commit gives the same score. Also `c4visual assess` and the MCP tool
  `get_value_stream_maturity`.
- **AI review** (#397, [ADR-0045](../adr/0045-value-stream-ai-review-report.md)): in the maturity
  panel „KI-Bewertung erstellen“ for Experts and admins (disabled with the reason while the AI is
  off or a token limit is used up), a progress state, then the report of `main`'s head: the
  overall comment and „Stärken“, „Schwächen“ and „Ideen“, each point with its dimension, weight
  and the elements it names (linked) and „betrifft auch: …“ for the other value streams a shared
  process stands on; the commit and date it judged, „veraltet“ once `main` has moved; the list of
  earlier reports with their scores. A weakness or idea about a process offers „Interview zu
  diesem Prozess“ (the process interview's invitation link) and shows an interview about it started
  since. Every reader of the value stream reads the reports; the score beside them stays the rules'.
- **Idea → draft proposal** (#399, [ADR-0045](../adr/0045-value-stream-ai-review-report.md)): an
  idea offers Experts and admins „Als Vorschlag entwerfen“; the draft shows the AI's explanation,
  its operations in words, why it was refused, or its impact on every value stream a changed
  process stands on (score before → after, follow-ups and hand-off hints that appear or disappear,
  „betrifft auch: …“ on the others) with „Vorschlag erstellen“; afterwards the idea links
  „Vorschlag #n · <Zustand>“. The proposal (origin „KI-Entwurf“) is an ordinary one; its
  description links the report (`/r/main/process?stream=…&report=…` opens the maturity panel
  with it).
- **Target** (spec 1.4): a stage head's tooltip names what the stage expects and avoids and its
  guidelines; a step outside the target carries the info C4V-VS-010 like every VS finding (card
  badge, process page, „Auffälligkeiten“).
- **Weekly review and trend** (#398): „Verlauf des Reifegrads“, the score of each report as a
  small line chart (once two have a score; date, commit and score on hover or with the arrow
  keys), and for admins „Automatisch bewerten“: off or weekly on a weekday, with the next check
  and the last check's outcome and reason. The server's hourly job makes a report as author
  „Zeitplan“ only when `main` moved since the stream's last report.
- **Data:** value streams and stages with their targets, process `stage`, `triggers`,
  `notTriggers`, the hand-off analysis, the maturity analysis, process `review_status`.

## Editing screens

*What each audience sees and does when the architecture changes.* The exact look (tokens, sizes,
wording, states) is in the [design reference](../design/README.md); this section says what each
screen is for and how it differs per mode.

| Screen | Design reference |
|---|---|
| Edit panel and section edit modes in Mein Bereich | [Editing in Mein Bereich](../design/README.md#editing-in-mein-bereich) |
| Meine Vorschläge | [Prüfung](../design/README.md#prüfung) (status chips) |
| Process editor | [Process editor](../design/README.md#process-editor) |
| Editor | [Editor](../design/README.md#editor) |
| Prüfung: proposals and local elements | [Prüfung](../design/README.md#prüfung) |

### Rules for every editing screen

- **The role decides, the mode presents.** Who may change what comes from the role and the
  department scope and is enforced by the server
  ([ADR-0008](../adr/0008-roles-department-scope-oidc.md), invariant 8); the UI only hides what the
  server would refuse. The audience mode decides vocabulary and density: element keys, file
  paths, field paths, BPMN ids, branch names and commits appear only in Expert mode, in Plex Mono;
  the upload dialog keeps its file paths in every mode that offers the upload (Key-User and
  Expert). Management mode hides the edit entries, whatever the
  role, as "Prüfung" carries no actions besides comments there (the edit panel and the section
  edit modes, the process editor's entries, "Meine Vorschläge"), and the upload
  ("Hochladen" in the page headers, "Dateien hochladen" in the palette). Key-User and Expert mode show
  the edit entries to the roles that may use them; an admin, who starts in Management mode,
  switches modes to edit or upload.
  Viewers change nothing; they read and comment on proposals.
- **KeyUsers propose, Experts commit or propose.** A KeyUser's change becomes a change
  proposal ([ADR-0007](../adr/0007-editing-dsl-and-guided-forms.md),
  [ADR-0023](../adr/0023-change-proposal-workflow.md); except a process's review status, which they
  set directly, [ADR-0046](../adr/0046-keyusers-commit-process-review-status.md)) through guided
  forms that produce semantic edit operations ([ADR-0022](../adr/0022-semantic-edit-operations.md)). Experts and admins choose
  "Speichern" (one commit on the ref) or "Als Vorschlag speichern". Every save, from every screen,
  goes through one write path ([ADR-0021](../adr/0021-one-write-path.md)).
- **No new errors.** Every screen that saves or sends a change shows the findings delta against
  the loaded commit ("Keine neuen Fehler", "1 neu", "2 behoben"). A change that adds an error
  cannot be saved or sent, for any role; the screen names the new error. Changes and conflicts
  are not findings and never use severity colours.
- **Refs.** Changes are made on `main` (Ist), `scenario/*` (Soll) and open proposals; the edit
  panel and the section edit modes on `main` and `scenario/*` only. Snapshots and commit ids are
  read-only and offer "Zu main wechseln".
- **Company data stays as authored.** Proposal titles, descriptions, comments and decline reasons
  are never translated.

### Edit panel and section edit modes (Mein Bereich)

*A KeyUser changes their department without code.* "Mein Bereich" gets the panel "Änderung
vorschlagen" with three forms ("Wir nutzen ein Werkzeug, das fehlt", "Daten fließen anders",
"Beschreibung korrigieren") and section forms on two of its cards: "Bearbeiten" on "Wer
nutzt was" (roles, head counts, the systems each role uses) and "Pflege ändern" on "Unsere Daten"
(which groups the department maintains, [ADR-0026](../adr/0026-keyuser-maintained-by.md)). (Since
(Every one of these forms opens at the top of the rail beside the cards, see below.) "Neuer Prozess" in the header of "Meine
Prozesse" opens a dialog (see [Process editor](#process-editor)). The Medienbruch card in "Zu
prüfen" links to "Datenfluss erfassen", the data-flow form with Von, Nach and Daten filled in.
Only one form is open at a time.

**Layout: content and a side rail.** The header stays as it was
(department, the process quick-open, the primary "Änderung vorschlagen"). *Superseded on
2026-11-30 ("Remove the
button"): the `KeyUser` header button „<Prozess> öffnen“ (the first core process, else
the first process) is gone; the header keeps the department select and „Änderung vorschlagen“, and
processes open from „Meine Prozesse“. The department select names the departments in every mode,
Expert mode too, sorted by name in the UI locale (following the ref switcher
and the forms); findings keep their Expert-mode keys ([ADR-0029](../adr/0029-diagnostic-text-package.md)).*
The left two thirds hold
the content cards in two columns that share no rows (below): "Meine Prozesse" on the left;
"Wer nutzt was", „Unsere Daten“ and „Kennzahlen und Berichte“ stacked in the middle. „Unsere Daten“ is the former "Stammdaten, die wir
pflegen" and „Felder unserer Daten“ in one card (the Stammdaten groups the department maintains
with „Pflege ändern“ and their fields, then its Bewegungsdaten and their fields, „Zur
Datenhoheitsmatrix“); „Kennzahlen und Berichte“ is the former „Kennzahlen, die wir verantworten“.
The right third is a rail with "Zu prüfen" and "Meine Vorschläge". **A form opens at the top of the
rail**: from the header's button with the chooser of the change kinds, or from a card's link
(„Kennzahl vorschlagen“, „Bericht vorschlagen“, „Feld vorschlagen“ / „Feld beschreiben“, „Pflege
ändern“, "Datenfluss erfassen", "Bearbeiten"), preselected to that kind. It has one fixed place
and never changes the grid; "Abbrechen" closes it. The rail stays in view while the page scrolls,
and a long form scrolls inside it. There is no "Änderung vorschlagen" card any more: each "…
vorschlagen" entry exists once per card, plus the chooser. In a narrow window the rail moves below
the grid, and an opened form scrolls into view. Only existing cards, buttons, forms and tokens.
*"Wer nutzt was · Bearbeiten" and „Pflege ändern“,
which turned their card into a form, open in the rail as well (a card that turned into a form would
change the grid); the section's sent status line stays on its card, as before. Cards in one grid
row no longer share their height (below).*

**Flowing columns.** The left column holds
"Meine Prozesse"; the middle column "Wer nutzt was", directly below it „Unsere Daten“, then
„Kennzahlen und Berichte“; the rail stays on the right as above. The columns share no rows: each
card starts right below the one above it, with the usual 16px gap, and the process cards are
unchanged. In a narrow window everything is one column in the order Meine Prozesse, Wer nutzt
was, Unsere Daten, Kennzahlen und Berichte, then the rail; the reading and keyboard order follows
the visual order. No new colour or shape.

| Mode | Sees | Does |
|---|---|---|
| Management | Not drawn: Management mode hides the panel and the section entries, whatever the role, as [Prüfung](#prüfung-proposals-and-local-elements) hides its actions. Mein Bereich reads as in Key-User mode without them; no technical ids, as in every Management screen | Nothing here; switching to Key-User or Expert mode shows the entries to KeyUsers of the department, Experts and admins (the server allows these edits only to them, so viewers never get them) |
| KeyUser | The forms with a **live preview** under the fields, computed shortly after each change: the commit it is checked against, the delta chips, ÄNDERUNGEN as the operation summaries (what changes, e.g. which tool and which role uses it) and `old → new` field lines, BEFUNDE as the finding cards of "Zu prüfen" with "behoben", "neu" or "bleibt", and VORSCHLAG with a suggested, editable title. The section edit modes have a footer instead: a line naming the changes, then the delta in one line, and a title generated from the changes. No file paths | "Vorschlag senden". While the preview is computed, sending waits ("Erst nach der Vorschau"); when the gate refuses (e.g. removing a role that a process lane still uses) the error note names the new error and sending stays disabled ("Erst den Fehler beheben"). A field the server rejects gets a red border and a line under it; a broken department file, a missing permission or a network error is a neutral note, and the panel stays open. **Sent:** "Vorschlag gesendet" with the number and title, "Weitere Änderung" and "Vorschlag öffnen"; the section shows `main` again with a status line. Mein Bereich keeps showing `main` until IT merges the proposal |
| Expert | The same forms with a department select, element keys and file paths | "Abbrechen", "Als Vorschlag speichern", "Speichern"; after saving "Gespeichert" and the new commit of the ref. On a scenario the preview is checked against the scenario and a proposal targets it |

- **"Daten fließen anders"** asks how the data gets across: "von Hand", "als Datei" or
  "automatisch". "von Hand" documents a manual interface, but the **Medienbruch stays** (a warning
  with the hint that the handover is documented); "als Datei" and
  "automatisch" resolve it. After the merge, the Medienbruch card and the journey show the hint.
- **"Wer nutzt was"** edits roles, head counts (never names of people, spec §12) and the systems
  each role uses; a removed role stays visible with "wird entfernt" and "Rückgängig". Ownership
  is shown read-only: IT records it in the catalog.
- **"Pflege ändern"** toggles only the department's own entry in a catalog group's `maintainedBy`
  (ADR-0026). Unchecking the last department shows "danach: keine Abteilung"; the leading system
  and the attributes stay IT's.

### Zu erledigen

*What waits for my department?* A panel on top of Mein Bereich (#573), across its whole width, for the department's KeyUsers and for
Experts and admins, in Key-User and Expert mode. Its entries, by kind in this order, each with the way to where it is settled:

1. **Zur Freigabe:** proposals the department can approve, „Prüfen und freigeben“. One that conflicts with its target stays, without that
   button, and says that an Expert resolves the conflict first.
2. **Offene Rückfragen** on such proposals, with the person who has to answer.
3. **Hinweise von Lesern** ([Reports of readers](#reports-of-readers)), one entry for each element or step. Never the text.
4. **Schritt geändert, Text prüfen:** approved texts whose step changed since; in a department without a KeyUser also taken-over ones an
   Expert confirmed.
5. **Zusammen mit dem Schritt geändert:** texts an Expert took over in the very commit that changed their step, with „Gilt weiterhin“. When the
   step has changed once more since, the entry says so and leads to the document, where it can be confirmed.
6. **Wissensquellen ohne System**, only in the list of the Experts at „Prüfung“: knowledge sources whose system or module neither `main` nor a scenario
   has any more, with „Verschieben“ to another system or module and „Löschen“. They belong to no version, so every one lists them, and the weekly
   mail does not count them.
7. **Wissensquellen: Aktualisierung**, in the same list and also without the mail: sources whose update failed, whose reading came to a stop, whose new state waits for a decision,
   whose due update could not begin for a day, or whose last update is longer ago than the source allows; each once, with the first of these reasons and its day. For an ended source only a new state is listed, and
   what a person uploaded is only theirs to look into. It leads to the page of the system, in another version when the open one does not have it. There a failed update says
   why, until an Expert closes the note or the next one begins.

- An entry goes once it is settled. More than five of a kind fold behind „Alle n anzeigen“.
- **All other taken-over texts are only a number**, with a link for each list of „Anleitungen“ and state, the filter set. They are
  an offer, not a task: with nothing else left the panel says „Nichts wartet.“ and still shows them.
- **The list belongs to the open version.** One line for each other one, `main` or a scenario, names how many proposals, places with reports and texts with
  a changed step wait there, and opens Mein Bereich in it. A proposal or a snapshot has no list.
- **A version that cannot be read**, its texts three times in a row or the places of its reports once, is named, the open one instead of „Nichts wartet.“: nobody
  knows then whether more waits in it. It is tried again, and the server's log says why.
- **The number at „Mein Bereich“** in the sidebar counts the entries of all departments the viewer is a KeyUser of.
  A line names each other department of the viewer in which something waits.
- **„Zu prüfen“** keeps the findings, grouped by what they are about.
- **At „Prüfung“** Experts and admins have the same list as a tab: documents about systems, departments without a KeyUser, proposals about documents of
  several departments, those whose conflict they resolve, and those the only KeyUser of a department made. The author has these in the own list as
  well and may approve them there; „Meine Vorschläge“ and the review page say „in Prüfung bei der IT“.
- While the server still works out who approves a proposal the panel says that the list completes itself.

| Mode | Sees | Does |
|---|---|---|
| Management | One line for a KeyUser of the department that Key-User mode shows it; no panel, no number, no tab | Switches the mode |
| KeyUser | The panel of the own departments and the number | Approves, answers, confirms |
| Expert | The panel of every department, the tab at „Prüfung“ | Resolves conflicts, confirms for systems and departments without a KeyUser |

### Meine Vorschläge

*A KeyUser sees what happened to their proposals.* A section of Mein Bereich with the latest own
proposals and every older one with an open Rückfrage (the latest five stay, an older open
Rückfrage is added on top, so the section can show more than five): title, a one-line summary of the
change and the time, a status chip and a link to the proposal's review page; "Alle in Prüfung"
opens the full list. A new proposal tops the list.

| Mode | Sees | Does |
|---|---|---|
| Management | Not shown: Management mode hides the section, whatever the role. Key-User and Expert mode show it to KeyUsers, Experts and admins; viewers cannot propose ([ADR-0023](../adr/0023-change-proposal-workflow.md)), so they never get it | Nothing; own proposals are still in [Prüfung](#prüfung-proposals-and-local-elements) |
| KeyUser | Status chips "in Prüfung bei der IT", for one a department can approve "wartet auf Freigabe durch <Abteilung>" (#570), unless the viewer is its only KeyUser and IT is asked, **"Rückfrage"** with the line "Rückfrage von <Name> · <Zeit>" while a question is open, "übernommen", "abgelehnt", "zurückgezogen" | Opens a proposal to reply, change, refresh or withdraw it |
| Expert | Not drawn; the same section and chips | Opens a proposal |

### Process editor

*KeyUsers and Experts change a process diagram and its links in the browser.* A separate page
`/r/$ref/process/$id/edit`, so the approved journey stays
read-only: "BPMN bearbeiten" in the journey header opens it, and "Verknüpfung bearbeiten" in the
step details of a BPMN task opens it with that task selected. A process **without BPMN** gets no
page: there, "Verknüpfung bearbeiten" turns the step details into a small step-link form (System or
"ohne IT (von Hand)", Rolle, liest, schreibt, "Beschrieben in Prozess"); a process without BPMN and without steps offers
"Diagramm anlegen". "Neuer Prozess" in Mein Bereich asks for name, description and "Diagramm
zeichnen" or "Schritte auflisten": drawing sends one proposal with the process and the template
diagram (an Expert commits both to main or the scenario, or saves them as a proposal) and opens
the editor page on it, so the KeyUser draws right away; listed steps go as a proposal of their own
(Experts may also save them). On a KeyUser's own proposal both add to that proposal ("Zum
Vorschlag hinzufügen"), and an Expert's save there commits to it. The entries show only for
KeyUsers of the owning department, Experts and admins, and not in Management mode. On the
editor page, every other role gets a read-only note instead of the save bar.

| Mode | Sees | Does |
|---|---|---|
| Management | Not drawn: Management mode hides the entries ("BPMN bearbeiten", "Verknüpfung bearbeiten", "Diagramm anlegen", "Neuer Prozess"), whatever the role, as [Prüfung](#prüfung-proposals-and-local-elements) hides its actions; the journey stays read-only. The editor page itself, opened by its address, follows the role, so switching modes there keeps unsaved changes; no technical ids | Nothing from the journey; switching to Key-User or Expert mode shows the entries to KeyUsers of the owning department, Experts and admins (the server allows saving only to them) |
| KeyUser | The save bar (unsaved count, chips per kind of change, the live findings delta), the modeler (palette and context pad in the app's tokens, the bpmn.io watermark untouched) and the "Verknüpfung" panel for the selected task: System, Liest / Schreibt, "Beschrieben in Prozess", Rolle (from the lane) and the task's findings. "1 nicht verknüpft" with ‹ › jumps to the unlinked tasks | Draws and links; changes apply to the working copy at once, without an apply button. Saving opens "Als Vorschlag speichern": the diagram changes, the links, the links that will be removed (a consequence, not a finding), the findings, a required title; "Vorschlag senden". Leaving with unsaved changes asks "Änderungen verwerfen?", and so does "Verwerfen" in the save bar. A session that ends under unsaved changes keeps them on the page ("Sitzung beendet": sign in again in another tab, then save) |
| Expert | The same plus the BPMN id, keys, "Über" (the interface a step uses) and the source with "Im Editor öffnen"; the save dialog also lists the files (the `.bpmn` only when the drawing changed, [ADR-0025](../adr/0025-bpmn-modeler-saves.md)); "Neuer Prozess" adds the id and the target files | "Als Vorschlag speichern" or "Speichern" |

"Beschrieben in Prozess" links the step to the process that describes it in full
([ADR-0048](../adr/0048-a-step-calls-a-process.md)). In both forms the field comes after the data
(for Experts after "Über"); in the editor's panel Rolle follows it. Its menu lists every other active
process of every department under its department, with a search by process or department (and by
DSL path in Expert mode), processes found by their own name first; "Kein Prozess" clears the link. A sentence below the field says that the
step keeps its system, data and role: they say what it hands over and gets back. An archived
process is not offered; a step that already names one shows its name and "Archiviert".
While editing in the process editor, a process that leads back to this one (C4V-PR-010) and an
archived one (C4V-PR-011) are named at the task, as on the process page, and counted in the save bar; the form of a process
without a diagram names the most severe new finding in its footer. Both are warnings and block no save.
The save dialog and the review say the change in words ("jetzt beschrieben in Prozess …"). The link
is saved in the `.c4v` file. Creating the called process is not part of the form.

In the process editor, linking a task also draws it as a BPMN call activity, and "Kein Prozess"
gives it its earlier type back, else a plain task; name, size and flows stay
([ADR-0025](../adr/0025-bpmn-modeler-saves.md#update-2026-12-23)). Such a save changes the diagram
file too, and the save bar counts "1 Typ geändert" beside the link. Events, gateways, sub-processes
and a task right after an event-based gateway keep their look, as does a step linked outside the
editor. Undo on the canvas takes back the drawing only: the link stays, and the marker shows it. A
call activity without a process is allowed and offers the link like any task. "Diagramm erzeugen"
draws the steps that name a process as call activities too.

The modeler opens with the whole diagram beside the palette and the bpmn.io watermark;
a diagram that would show smaller than the readable zoom (task text at about 9.6px) starts at that
zoom at its first task and is panned to the rest, as the landscape does. The pool's and lanes'
titles are never under the palette: they show beside or below it, or, when only that keeps the
first task whole in view, they start just left of the canvas. Where the canvas beside the palette
is too narrow for the titles and the first task together (a phone), it starts at the pool's edge
with the titles and the start event, and the first task is panned to. "Einpassen" shows the whole
diagram, and a link to a task (`?task=`) scrolls to it (following
BpmnView's `minFitZoom` and the landscape's start). The task a link or the ‹ › jump
scrolls to lands beside the palette and the watermark, as the first fit puts the diagram there;
a task already whole in view is not moved.


When the ref moved meanwhile, the editor's "Stand geändert" dialog keeps the changes; a diagram
changed on both sides offers only "Meine Fassung" or "Fassung aus main".

On a proposal, the review page draws the proposed diagram read-only as "Änderungen im Ablauf": a
changed task carries a neutral chip ("neu", "umbenannt", "Typ geändert", "verschoben", "neu
verknüpft"); removed tasks and renamed lanes are listed below, and a sentence says when the
connections in the flow (sequence flows) or other elements changed, naming each flow by its ends
and each event, gateway or new lane with its change (at most five, then "und n weitere").
The save dialog's flow sentence names the flows the same way. Message flows between pools get
their own sentence in both places, named by their ends (a task, an event or a pool): they
decide the handovers between pools, so such a change is never "only the layout". In Expert mode each name in these
sentences carries its BPMN id in Plex Mono.

### Editor

*Experts edit the DSL directly.* `/r/$ref/editor?file=…&line=…`: a file tree with markers for
unsaved files and findings (the workspace files and the `.md` texts of documents, which it opens as plain text), tabs, Monaco, a preview of the element at the cursor (or pinned) drawn
as in the views, and the diagnostics delta against the loaded commit ("Änderungen | Alle").

| Mode | Sees | Does |
|---|---|---|
| Management | No entry | – |
| KeyUser | No entry. A KeyUser who switches to Expert mode may open the editor, read-only, with "Zu Mein Bereich" | Reads |
| Expert | The "Editor" rail entry, "Editor öffnen" in the palette, `Strg P` "Datei öffnen", and "Im Editor öffnen" on the properties panel and on every `file:line` link in a diagnostics list | Experts and admins edit and save: the save dialog shows the files, the model changes, the findings and the gate verdict, then "Als Vorschlag speichern" or "Speichern". When the ref moved meanwhile, "<ref> wurde inzwischen geändert" keeps every change and lets them pick per file which version wins, or compare. Viewers and KeyUsers read only |

### Prüfung: proposals and local elements

*Everyone follows change proposals; Experts review and merge them, and a department approves those about its documents.* One nav entry "Prüfung" for
every role, with a count badge of what waits for the viewer (for Experts without what a department approves), at `/r/$ref/review` with the tabs
**Vorschläge** and **Lokale Elemente**, for Experts and admins also **[Zu erledigen](#zu-erledigen)**. The ref switcher shows a proposal as `#10 · <title>`.

- **Vorschläge:** a list (open or closed; filters by department, content, origin and target; „nur Dokumente“ marks a proposal
  about documents alone) with number,
  title and summary, author, departments, origin (Upload, Editor, Formular, Prozess-Editor,
  Prüfung, Übernahme, MCP, Git, Interview), target, last update, comment count, an
  unread marker and the status: "in Prüfung", "Rückfrage", "übernommen", "abgelehnt", "zurückgezogen",
  plus "veraltet" (the target moved) and "Konflikt" (the merge would conflict).
- **Review page:** the description, the changes per element as field lines (`old → new`,
  `+ item`, `− item`; a changed value scale as a block of its own), the findings delta, the conversation ([comments](#comments-on-proposals))
  and the timeline. A proposal that changes a diagram also shows "Änderungen im Ablauf".
- **„Geänderte Dokumente“** (#570), first on the review page in every mode: each document with its new name, kind, address or
  steps in words, then its text as one to read, new words underlined, removed ones struck through, a changed picture beside
  the old one. „Geänderte Stellen“ leaves out what stayed, „Ganzer Text“ shows all. After the merge it says who approved
  the text and who wrote it, also when that is one person.
- **Who approves** ([ADR-0051](../adr/0051-departments-approve-their-own-documents.md)): a KeyUser who may gets „Ablehnen“,
  „Rückfrage“ and „Freigeben“ in Key-User mode, the one exception to actions in Expert mode only. Everyone else reads which department can,
  or, on a proposal about documents, why only IT can; in Management mode a KeyUser who may reads that Key-User mode has the buttons. An Expert's button reads „Übernehmen“, and the dialog says that the
  text then reads „Übernommen von …“; it reads „Freigeben“ where the merge is the approval (a document about a system, or an
  Expert who is a KeyUser of that department).
- **Lokale Elemente:** the department-owned `local` elements (shadow IT, C4V-LOC-001) by
  department, with who uses them, references, findings and an "ähnelt <Element>" hint
  (C4V-LOC-002).
- **Upload as a proposal:** the upload dialog's preview gains field lines and, for KeyUsers, a
  title and description instead of the commit message, and sends a proposal. The texts of documents (`.md`) are taken like the other files. Added elements show
  their fields as on the review page (the bounded snapshots, with the same omission notes).

| Mode | Sees | Does |
|---|---|---|
| Management | All departments, open and closed; changes in plain words; the local elements as a list. A conflict is a plain notice ("Dieser Vorschlag muss aktualisiert werden") | Comments (every role, viewers included); no other actions. An Expert or admin in this mode reads one neutral line under the header of an open proposal, with no button: "Zum Übernehmen oder Ablehnen wechseln Sie oben in den Modus Expert." |
| KeyUser | By default "Meine und <Abteilung>", open and closed; changes by display name; the check result as finding cards; no files and no merge panel. While a Rückfrage is open, a note "Rückfrage von <Name>." under the header. When `main` moved without a conflict, the note "main hat sich geändert." | The author replies ("Antworten"), changes the proposal, refreshes it without conflicts ("Aktualisieren"), edits its title and description ("Titel bearbeiten") and withdraws it ("Zurückziehen"); for an interview proposal (origin `interview`) the author only replies and sees no "Zurückziehen" and no "Titel bearbeiten": Experts amend, refresh, rename and decline it (ADR-0017). Conflicts are resolved by Experts only. An Expert or admin in this mode reads one neutral line under the header of an open proposal, with no button: "Zum Übernehmen oder Ablehnen wechseln Sie oben in den Modus Expert.". Local elements: no actions |
| Expert | By default the open proposals of all departments; `proposal/<n>`, the head commit, element keys, field paths and files ("Änderungen anzeigen" opens the read-only text comparison; "Im Editor öffnen" opens the file); the merge check ("Ohne Konflikte", "Keine neuen Fehler") | Experts and admins: "In den Ansichten öffnen", "Titel bearbeiten" (title and description of any open proposal), "Ablehnen" (with a reason), "Rückfrage", "Übernehmen" (disabled with a reason, e.g. a conflict with main; it asks once in a dialog "Vorschlag #n in <Ziel> übernehmen?" that names the target and an open Rückfrage, with the focus on "Abbrechen") and the conflict dialog, which compares per file like the editor's. On a merged proposal: "Gegenänderung vorschlagen", a new proposal that takes the merge back on the target's current head (refused while later changes conflict, ADR-0023 update 2026-11-15). A refresh refused for new errors, the author's or an Expert's, lists them under its note (the first five, then "und n weitere"; Expert mode adds `file:line` and the code) and says how to get past them. Local elements: "In den Katalog übernehmen" (promote) and "Vorhandenem Element zuordnen" (map), each one commit with origin `review`, disabled while it would add an error |

### Comments on proposals

Following [ADR-0023](../adr/0023-change-proposal-workflow.md):

- **One thread per proposal**, the "Gespräch" on its review page. Comments are plain text (never
  rendered as HTML); everyone edits and deletes their own, admins delete any. Every role comments,
  viewers included; a closed proposal takes no new comments. Admins also delete any comment on a
  closed proposal, for a data-protection request.
- **Anchored to changed elements:** a comment may point at one element the proposal changes
  ("Bezieht sich auf": the whole proposal or a changed element). The diff's comment button per
  element shows the count of its comments and preselects the anchor; the comment shows "zu
  <Element>" (Expert mode adds the key).
- **Rückfrage:** an Expert or admin, or a KeyUser who may approve the proposal (ADR-0051), marks a comment "Als Rückfrage markieren". The author then
  sees the Rückfrage chip and the note "Rückfrage von <Name>." on the proposal, with "Vorschlag
  ändern" and "Antworten", and the "Rückfrage" chip in [Meine Vorschläge](#meine-vorschläge),
  until they reply, add a commit or refresh the proposal.
- **Comments outside proposals:** processes and steps have their own
  [comments](#comments-on-processes-and-steps); comments on other elements (for example in the
  element panel) are in the [backlog](roadmap.md#ideas-for-later).

## Szenarien und Stände

- **What a scenario diff compares.** By default a scenario is compared from its fork point,
  the merge base of `main` and the scenario, to the scenario head, as proposal review does: the
  diff shows only what the scenario changes and stays right when `main` moves on or the scenario
  started from a snapshot. A "Vergleichen mit" picker compares any two refs directly, for example
  `snapshot/ist-2026-q3` ↔ `main`. The diff is semantic ([overview](../architecture/overview.md#5-storage-and-versioning-packagesworkspace));
  a renamed key counts as one change. Current-process BPMN task/flow changes also count the process once unless its semantic change
  already counts. The side list reuses the read-only ProcessReview drawing/neutral chips,
  change sentences and existing zoom/fit controls with a journey link carrying the same base.
  The narrow comparison uses the existing readable initial zoom; keyboard focus pans to tasks
  without reducing it, and explicit Fit keeps its whole-diagram meaning. Proposal defaults stay.
  Layout/formatting alone counts zero; unparseable/missing or unsupported non-DI metadata
  changes show an explicit unavailable comparison. The journey's live Flow pane carries the same
  marks (below).
- **Keeping a scenario current.** A scenario is a fork: it is refreshed from `main`
  and brought into `main` as a proposal (see
  [Szenario-Abgleich](#szenario-abgleich)).
  When `main` has moved on, a neutral banner says "main hat sich seit dem Abzweig geändert (N
  Commits)".
- **Landscape.** On a scenario's landscape a toggle "Änderungen zeigen" marks the changes:
  Neu in `accent-tint`, Geändert with a neutral chip, Entfernt as dashed `track` ghosts with
  `text-3` labels; never severity colours, and no element keys in Management and KeyUser modes.
  The chip "Szenario · N Änderungen gegenüber main" opens a side list with the existing Neu /
  Geändert / Entfernt blocks. The
  process journey (its journey pane) and the Stammdaten map (an object's data flow) have the same
  toggle and the same marks; the step list and the Datenhoheitsmatrix stay unmarked, and the
  capability map shows no changes (no approved look marks a tile). With the toggle on, the journey's BPMN pane marks new, changed and removed
  tasks with the proposal review's "Änderungen im Ablauf" chips, its lines for removed tasks and a
  legend line, against the comparison's immutable head; task selection, badges and findings keep
  working. A read-only ref, an unsupported comparison and a process without BPMN show a neutral
  note instead.
- **Dialogs.** "Szenario anlegen": Name, Ausgangsstand (`main` or a snapshot). "Snapshot
  anlegen": Name, Notiz and the notice "kann nicht geändert oder gelöscht werden"; the dialog shows
  the final ref name. Experts and admins see both actions in the ref switcher.
- **Snapshots in the ref switcher.** Each row shows date, author and note, with "Szenario
  daraus anlegen" and "Vergleichen". Snapshots are permanent and read-only: they offer "Zu main
  wechseln", and nobody moves or deletes them.
- **Archive.** An Expert archives a finished scenario; it leaves the ref switcher. Archiving is
  refused while an open proposal targets the scenario (a proposal *from* the scenario for `main`, does not block it).

### Szenario-Abgleich

The rules are
[ADR-0023](../adr/0023-change-proposal-workflow.md#update-2026-11-12) and
[ADR-0021](../adr/0021-one-write-path.md#update-2026-11-12-scenario-refresh); the look in detail is
in the [design reference](../design/README.md#szenario-abgleich).

- **"Aus main aktualisieren" (banner action).** The fork notice gets a secondary button "Aus main
  aktualisieren" at its end for Experts and admins in Expert mode. It merges `main` into the
  scenario as one merge commit; the scenario's commits stay as they are. Without a conflict it
  runs at once and the banner goes away; with a conflict it opens "Szenario <slug> aus main
  aktualisieren", the proposal refresh dialog's layout: per file "Fassung des Szenarios | Fassung
  aus main | Im Vergleich bearbeiten", the lists "auf beiden Seiten geändert", "nur im Szenario
  geändert" and "nur in main geändert", and "Ergebnis geprüft gegen main, Stand <commit>". An
  error blocks only when it is new against both the scenario and `main`. An update refused for
  new errors lists them under its note and says to fix them in the scenario first or to merge
  with git (the same in "Aktualisieren aus …"). KeyUser mode shows "Ein
  Experte muss das Szenario aktualisieren" instead of the button. Viewers and KeyUsers in
  Expert mode see the same line, and Management mode keeps the banner as it is.
- **"Aktualisieren aus …" (ref switcher).** Scenario rows in the ref switcher get a
  secondary "Aktualisieren aus …" for Experts and admins: a 520px dialog picks the "Quelle", `main`
  or another scenario, and "Aktualisieren" merges it into the scenario as "Aus main aktualisieren"
  does: without a conflict at once, with a conflict in "Szenario <slug> aus <Quelle>
  aktualisieren", the same gate against both heads
  ([ADR-0023 update 2026-11-14](../adr/0023-change-proposal-workflow.md#update-2026-11-14)).

- **"Als Vorschlag für main" (ref switcher).** Scenario rows in the ref switcher get a secondary
  "Als Vorschlag für main" beside "Archivieren", for Experts and admins. Its dialog asks for a
  Titel (prefilled) and a Beschreibung, says "N Änderungen aus scenario/<slug>, Stand <commit>. Das
  Szenario bleibt bestehen." and, while proposals target the scenario, notes that they are not
  included. "Vorschlag anlegen" creates one proposal for `main` from the scenario head. The
  proposal is a copy of the scenario at that moment: fixes after a Rückfrage go onto the
  proposal, later work stays in the scenario, and the scenario is kept after the merge. One open
  proposal per scenario; with nothing to propose there is no proposal.
- **The scenario note.** Under the fork notice, in the read-only note's look: "Vorschlag #n für
  main ist offen." with "Vorschlag öffnen"; after the merge "Mit Vorschlag #n in main
  übernommen." with "Archivieren" for Experts. The proposal's header says "aus
  scenario/<slug>".
- **"Vorschlag nachziehen".** While the open proposal is behind the scenario
  head, Experts and admins in Expert mode read "Das Szenario hat Änderungen, die der Vorschlag
  noch nicht enthält." in the scenario note, with a secondary "Vorschlag nachziehen" before
  "Vorschlag öffnen": the proposal fast-forwards to the scenario head. When the proposal and the
  scenario both moved, the note says "Nachziehen geht nicht: Vorschlag und Szenario haben sich
  beide geändert. …" without a button; nothing is merged.

## Import, Szenario-Abgleich, Beispielunternehmen und Branding

These screens are built from existing parts (upload dialog, scenario diff, ref switcher, 520px
dialogs, read-only note); nothing adds a token, colour or shape.

- **Import dialog (built).** "Aus Tabelle übernehmen" for Experts and admins in Expert
  mode, beside "Hochladen" in the page header and in Ctrl+K: an 800px dialog in the upload dialog's
  frame. Step 1 picks a `.xlsx`, `.xls`, `.ods` or `.csv` file (for a CSV, "Inhalt: Systeme / Schnittstellen /
  Stammdaten", preselected from the headers) and offers "Vorlage herunterladen". Step 2
  "Vorschau" shows one tab per sheet with its count and a table Zeile · ID · Name · Aktion ·
  Details; the actions Neu, Ändern, Unverändert and Übersprungen (with its reason) use the
  scenario diff's neutral look, never severity colours; unticking a row's "übernehmen" re-plans;
  the findings delta follows. The footer offers "Übernehmen" (one commit) and "Als Vorschlag
  speichern"; "Übernehmen" is disabled with a reason while an error would be introduced.
  *cases the words leave open, no new look:* the entry sits beside
  "Hochladen" on the landscape and the diagnostics list; a CSV file is previewed once on picking,
  so the select shows what its headers name; the `.csv` template link gives the chosen content
  (systems by default); "Als Vorschlag speichern" titles the proposal "Import aus <Datei>" (the
  dialog has no title field); the reason under the disabled buttons also names an empty plan and
  more than 500 operations; the "ref moved" dialog (520px) names the new and the old head and
  shows the new preview on "Aktualisieren", "Abbrechen" keeps the old one with "Erneut prüfen";
  issue params and changed values name element keys as DSL paths, not by name from `plan.names`
  (Expert mode; `plan.names` lacks the keys of skipped rows and is absent when `plan` is null); a
  `planner_failed` row reads its reason from `edit.errors.invalid.*` as the editor does.
  The content select has a fourth entry "Fähigkeiten"; under the template links sits a line of
  the same kind, "Als Startpunkt: Fähigkeitenlandkarte für den Maschinenbau (.xlsx)"; on a `main`
  without a commit the footer reads "N Änderungen als erster Stand von main" and offers
  "Übernehmen" alone (a proposal needs a commit to stand on), and the preview's first note says
  that the import starts the workspace.
  The content select ends with „Tabellen“; a preview with a
  tables sheet shows, between the notes (with the count of rows without „Bildet ab“ and key) and
  „Vorschau“, a select „System der Tabellen“ in step 1's select look: „Aus der Datei (Spalte
  „System“)“, then the catalog's systems and containers by name, a container as „ERP ·
  ERP-Datenbank“ after its system, each with its DSL path in brackets (the dialog is Expert mode
  only), never a department's local tool; a 13px `text-3` hint under it says that it fills the
  empty System cells and that a filled cell still counts. Choosing re-plans as unticking does, and
  „Übernehmen“ and „Als Vorschlag speichern“ send the same system. It sits in step 2, not step 1,
  because only the preview knows a workbook's sheets.
- **Import of a department's local tools (built).** For a KeyUser (with departments,
  in every mode that shows edit entries, on `main` and scenarios) "Aus Tabelle übernehmen" opens
  the same dialog titled "Lokale Werkzeuge aus Tabelle übernehmen"; step 1 adds a select
  "Abteilung" above the file when the KeyUser has several departments, offers "Inhalt: Systeme /
  Schnittstellen" for a CSV file and replaces the template links by one line naming the columns
  read; step 2 is unchanged; the footer offers only "Als Vorschlag speichern", as the primary
  button. The palette hint reads "Lokale Werkzeuge der Abteilung aus Excel oder CSV".
- **Scenario sync.** "Aus main aktualisieren" on the banner, "Als Vorschlag
  für main" in the ref switcher and the scenario note: see
  [Szenario-Abgleich](#szenario-abgleich) under Szenarien und Stände.
- **Demo load (built).** In the empty landscape, admins see "Beispielunternehmen laden"
  under the existing text while the repository has no refs, in every mode (it loads an install,
  it is no edit entry); others see the text unchanged, except that whoever is offered the catalog
  import on the empty `main` (Experts and admins in Expert mode) reads one more sentence there,
  the three ways to start: "Aus Tabelle übernehmen", "Hochladen" and the editor's "Neue Datei"
  (*text only*). The 520px confirm dialog says what is loaded
  (Muster Antriebstechnik with a snapshot and a scenario) and that the data stays in the history for
  good, so starting over needs new volumes. A refusal (repository not empty, mirror configured) is
  the dialog's error note.
- **Eigenes Unternehmen anlegen (built).**
  Beside "Beispielunternehmen laden" (after it, in one row), Experts and admins see a second
  secondary button "Eigenes Unternehmen anlegen" ("Set up your own company") while `main` has no
  commit, in every mode like the demo load. Its dialog has the demo load's look (520px, header,
  body, footer): "Eigenes Unternehmen anlegen?", the line "Legt den ersten Stand von main an:
  c4visual.json, Ihr Unternehmen, eine Datei für die Systeme und die Abteilung IT.", one field
  "Name des Unternehmens" (prefilled with `C4V_BRAND_NAME`, else empty; below it a 13px hint, or
  the field error for an empty or too long name), the neutral note on what comes next, and
  "Abbrechen" · "Anlegen" ("Wird angelegt …" while it runs). "Anlegen" commits the scaffold of
  `c4visual init` (`scaffoldFiles` of `packages/engine`, comments in the UI language,
  `defaultLocale` the UI language) as the first commit of `main` through the editor's save route
  (`commitChanges`, `expectedParent: null`, origin `editor`; no new route, no new origin), then
  shows the landscape of `main`. A `main` that got a commit meanwhile (`ref_changed`) and a
  missing role are the dialog's error note.
- **Company branding (built).** Set by the admin in the environment only
  (`C4V_BRAND_NAME`, `C4V_BRAND_LOGO_FILE` as an SVG or PNG of at most 200 KB,
  `C4V_BRAND_ACCENT`), no admin page; the app reads it once at start, the sign-in page included.
  The logo sits 24px high left of "C4visual" in the sidebar header and on the sign-in (without a
  logo, today's mark; the compact rail as before), the company name in the sidebar footer (on
  the compact rail the tooltip of its mark or logo, as the rail's entries show their names), and the browser tab ends with "C4visual · <name>" (plain "C4visual" without a name)
  after the page's name (see [Cross-cutting UI](#cross-cutting-ui)). The
  accent replaces the blue accent token in light and dark (buttons, links, focus ring, the
  derived "Neu" tint); an accent below 4.5:1 contrast against the surfaces is refused at
  startup. Severity colours never change. The configured
  colour is the light accent and the fill under white text; the dark theme shows a lighter variant
  of it (`brandAccentFor("dark", accent)`), because no colour reaches 4.5:1 on both the white and
  the graphite surfaces, so only the light check (its surfaces and the accent's own tint) refuses.

## Tables on Architektur

*Which interfaces do we have, between what, carrying what, by which means? Which process touches
which system?* Two tables answer without a diagram. They are tabs of the Architektur page
(„Überblick | Schnittstellen | Prozesse × Systeme“, each its own route), for every audience, and
the command palette lists both. Both are derived from the model in `packages/views`
(`deriveInterfaceCatalog`, `deriveProcessSystemMatrix`), so the CLI, MCP and exports can reuse
them.

- **Schnittstellen** (`/r/$ref/e/interfaces`): one row per interface, sorted by name: Name, Von,
  Nach (qualified names, linked to the element pages), Daten (Stammdaten objects and groups,
  transaction data), Art (the protocol in words; „manuell“ for `protocol manual`), Format,
  Auslöser, Richtung, Eigentümer / Abteilung (the owner; a local interface's department with the
  „lokal“ marker; „Katalog“ for a catalog interface without an owner) and Befunde (the findings
  whose target the interface is, as severity chips with counts). The header counts the shown rows
  („20 Schnittstellen · 2 manuell“; the landscape's KPIs). Filters in the URL: text (`q`: every
  word in the name or DSL path of the interface, an endpoint or its data; an attribute group is
  also found by its Stammdaten object, as the Daten column shows it), `from` and `to` (a
  system; endpoints inside it count for it, a `<->` interface for both ends), `department` (the
  row's owner or department) and the switches `manual`, `findings` and `local`. The search stays
  visible; the Filter button holds the remaining controls, with an active count and removable
  neutral chips as on the landscape. Expert mode adds
  the DSL path and the source link into the editor. Art (the protocol), Format and Auslöser show
  in every mode, also in Management and KeyUser: the table is opened on purpose for interface
  details, so the "hides by default" of the [audience modes](#audience-modes) (protocols,
  formats, technical interface details) applies to the diagrams, not to this table (these columns are
  for every audience). Only ids and the source link stay
  Expert-only, per the [content rules](../design/README.md#content-rules).
- **Prozesse × Systeme** (`/r/$ref/e/process-matrix`): rows are the processes, grouped by owning
  department; columns the systems their steps run on, catalog systems first, then local ones,
  each by name. A cell is the number of journey steps on the system (empty for none); modules,
  containers and components count for their system and are named in the cell's tooltip. Steps
  on no system are the column „ohne IT“, shown when a process has one. A column header says in
  how many of the shown processes the system is used, a row header how many steps and systems
  the process has. The headers link to the journey and the element page; a cell opens the journey
  with its steps highlighted (`/r/$ref/process/$id?system=<element key>`, `system=none` for
  „ohne IT“). The steps and their numbers are the journey's: the BPMN step order, else the
  written order; a step missing from the BPMN order (C4V-PR-002) is not counted, as the journey
  does not number it. Filter in the URL: `department`. Expert mode adds the DSL paths.
  it fills the window as the Datenhoheitsmatrix does, with the switch „Zeilen:
  Prozesse | Systeme“ ([Matrices that fit the window](#matrices-that-fit-the-window)), and the width,
  with horizontal headings ([Matrices full width](#matrices-full-width-with-collapsible-objects)).
- **Table downloads:** „Exportieren“ → CSV or Excel saves exactly the shown rows and columns in
  the page's language (the picture formats are described below). CSV uses:
  UTF-8 with a byte order mark, `;` between fields, and the formula guard of
  [ADR-0032](../adr/0032-spreadsheet-import.md) (an apostrophe before `=`, `+`, `-` or `@` at the start of a cell and after a comma, a tab or
  a line break inside it; a cell that holds a comma is quoted), as the import template's `.csv`. Built in the browser; nothing is sent.

*Where the design leaves a choice: „ohne IT“
counts the steps without a system (the journey's "manual work"), whatever their `manual` flag;
the column and row totals stand in the headers („in 3 Prozessen“, „6 Schritte · 3 Systeme“), so
they stay visible while the matrix scrolls; columns are the systems the shown processes use, so a
department's matrix has no empty columns.*

## Comments on processes and steps

*What came up when we went through this process with its key users, and what of it is still
open?* Comments are app data beside the model ([ADR-0044](../adr/0044-comments-on-processes-are-app-data.md)):
they live in PostgreSQL, never in git, and belong to `main`'s processes, so the process page shows
them on `main` only.

- **On the process page:** the tab „Kommentare (n)“ of the rail beside the Flow pane (n the open ones), so a
  remark is noted without scrolling away from the diagram (#450). On top the quick entry: one field
  and the kind as a select, „Hinweis“ by default, Ctrl+Enter sends; on the step clicked on the
  diagram (or in the step list), „Bezug“ turns it to the process, else on the process. Below it
  „Offene | Alle“ and every comment with its kind and state as chips (never colour alone), its
  step (a link that shows the step), author and time, „Prozess seither geändert“, its replies and
  the actions the answer allows (state select, „Antworten“, „Löschen“); beside the diagram the
  list scrolls inside the rail. Collapsed, the rail is a narrow strip with the open count, the number of documents and
  „Kommentare und Anleitungen aufklappen“; open, „Kommentare und Anleitungen einklappen“ (both buttons with
  `aria-expanded`). It
  starts collapsed, so the diagram fits on first view; opening or collapsing it fits the diagram
  to the Flow pane's new width, and the choice is this browser's (`c4v.processComments.rail`). In
  a window narrower than 1280px the rail sits below the Flow pane.
- **On a step:** the BPMN pane draws a neutral chip with a speech bubble and the number of open
  comments in the step's top row, before change chips and findings, and the legend names it; a
  process without BPMN shows the count in its step list. The step details carry „Kommentar zum
  Schritt“, which opens the quick entry for that step in place. Exports never draw the chips.
- **Presenting:** the floating bar holds „Kommentar“ beside „Systemnamen anzeigen“: a popover with
  the quick entry, on the step chosen on the diagram or the process („Bezug“).
- **Process map:** in KeyUser and Expert mode a card with open comments shows their number on its
  bottom edge and in its accessible name.
- **Overview „Kommentare“** (`/r/$ref/e/comments`, a tab of Architektur for Experts and admins;
  the palette lists it in Expert mode): one row per comment over `main`'s processes (Prozess,
  Schritt, Art, Status, Kommentar, Autor, Datum, Abteilung, Abschnitte, „Prozess seither geändert“ or
  „Prozess entfernt“/„Prozess archiviert“, Antworten) and „Öffnen“ to the process; filters in the
  address (Wertstrom, Abschnitt, Abteilung, Prozess, Art, Status, Autor, von/bis, „Nur seither
  geänderte Prozesse“); „Je Prozess“ and „Je Abschnitt“ count the shown rows, all and open; the export
  saves the shown rows as CSV (`tableCsv`'s formula guard) or `.xlsx`. The table is derived in
  `packages/views` (`deriveProcessCommentOverview`, `filterProcessComments`,
  `processCommentCounts`, `processCommentLabels`).

Who may do what is the server's: every reading role writes and replies (not the public demo's
visitor), Experts, admins and the department's KeyUsers set the state, the author deletes before a
reply, admins always.

## Instructions

*Where is the instruction for this?* „Anleitungen“ after „Prozesse“ in the sidebar, in every mode, on
`/r/<ref>/instructions` (#560): for somebody who does not know C4visual, two clicks from the first page.

- **The list:** the documents by process, each with the steps it describes, processes by name, archived ones behind and
  marked, the documents of no process last („Ohne Prozess“). A document of two processes stands with both.
- **Finding:** the field on top searches the names of documents, processes and steps, ignoring case and accents, and
  shows them at once. The selects take a department with the ones below it, and a role: the documents of the steps that role performs, by its
  own `role` or by the lane, those of a whole process included. Both offer only what has a document.
- **Words inside the texts** (#566): when somebody pauses while typing, the server searches the texts of this version too.
  What is not listed above stands below as „Weitere Treffer“, from every list: the name, kind and place, and the
  passage with the words marked, names that have all the words first. A code is found as typed or by a part (`ME21N`,
  `ORA-00942`, `C_ORDER_ID`), a word by a part of a compound and in its other forms. When no document has all the words,
  those with most of them stand there, and the page says so. A chosen department or role narrows the hits; guides to
  systems stay in. A document with a `url` is found by its name. Words of pictures are not searched.
- **„Prozess daraus entwerfen“** (#579) stands on the card „Ohne Prozess“, on `main`, in the modes that edit, while an admin has
  „Prozesse aus Anleitungen entwerfen“ on, for a KeyUser of a department with such documents and for Experts and admins. The
  dialog takes documents of one department (work instructions and test cases), shows their size, at most ten and 100 KB, and
  names why one cannot be chosen (it lies in another system, its text is missing). „Weiter zum Interview“ starts the KeyUser's own
  interview, „Weiter zur Einladung“ opens the invite dialog with the documents filled in. An open interview of the person about
  something else is named with a link. The interview's start page lists the documents, and the person may leave
  some out before it begins; one that can no longer be read says so, and texts that grew over the limit hold „Interview beginnen“ back. Beside the draft and in the summary
  „Anleitungen“ says where each goes, also „bleibt ohne Prozess“.
- **The command palette** lists the same hits last, „In Anleitungen“, once they arrive; the other results neither
  wait for them nor move.
- **What people search for** is neither stored nor logged, and stands in no address. „Zurück“ from a document finds the
  words again, from the browser's own history.
- **„Arbeitsanweisungen“, „Testfälle“, „Zu Systemen“** with their numbers. The guides to systems have no department and
  no role; those of no system read „Die Systeme insgesamt“.
- **How a text stands** (#571): „Stand“ narrows the lists and the search to „Freigegeben“, „Übernommen“ or „Schritt geändert“
  („System geändert“ for the guides), `state` in the address. A text whose step changed is under the third only, so the first
  two are the ones to rely on. Documents that lie in another system have no state. The marks arrive after the list.
- **The address** holds department, role and list (`?department=org:lager&role=role:lager.lagerist`), so an
  intranet can link to it. Department and role are remembered in this browser; an address that names one wins.
- **Mein Bereich**, „Unsere Anleitungen“: the department's own instructions and test cases by process, and a link to this
  page for the department. Under „Zu prüfen“ a finding about a document leads to it, and that a process of a value
  stream has no instruction (C4V-DOC-006) leads to the process
  ([who is warned](#who-is-warned-about-missing-work-instructions)).
- **Element pages:** „Dokumente“ on a role's page lists those of the steps it performs. On the page of a system or a module they stand in „Wissen“, those of its modules or its
  system included. A step's system in the process journey links to that page.

## Which documents a change touches

*What do we have to revise and test before go-live?* „Betroffene Dokumente“ on `/r/<ref>/instructions/changes` (#574) lists the
documents that a comparison touches, for everyone who reads. It opens from the change list of a comparison, from the page of an open
proposal and from Mein Bereich in a scenario, there with the department filled in. It compares what the comparison of the
ref compares (`compare` in the address, a scenario from its branch point); a proposal is compared with its target, from where it began.

- **What is listed, with the reason in words:** a document whose step, process or system rests on other facts (the facts of
  [„Schritt seit der Freigabe geändert“](#the-page-of-a-document)); one about a system, module or interface that changed in
  anything else; a new one; one whose own text changed. When `main` changed the text of a listed document as well, the row says so,
  also after the scenario was updated from `main` and kept its own text, with „Texte vergleichen“; so does the row of a document the scenario removed. A moved shape, another order and a renamed key touch nothing.
- **One state for each**, the first that applies: „Liegt woanders“ (`url`), „Wartet auf Freigabe“ (an open proposal for this
  version changes it, with a link; in the list of a proposal every document it changes itself, except what a proposal made from a scenario has unchanged from there), „Nicht überarbeitet“ (it shows the mark, and since the
  older version nobody changed or confirmed the text), „Schritt seither geändert“, „Übernommen“, „Fertig“. A text that is missing or cannot be read is „Nicht überarbeitet“ and says why. „Was der Stand bedeutet“ below the table explains each. A removed document stands last without one.
- **„Fehlt“:** a changed process on a value stream without a work instruction, whatever is chosen about the warnings
  ([below](#who-is-warned-about-missing-work-instructions)).
- **„Geänderte Prozesse“** below: every active process that is new, whose steps rest on other facts, or that lacks a work instruction only since this change (it lost it, was
  put on a value stream or is no longer archived); whether it has test
  cases, whether all of them are ready, how many of its steps have none („3 Schritte ohne Testfall“, only where the process has a
  test case at all; a test case for the whole process counts for no step), and its review status.
- **The numbers** per state stand on top, of the rows shown. `department` (with those below it) and `kind` are in the address.
  „Exportieren“ saves the rows shown as Excel, CSV or picture.
- It is no finding and blocks nothing.
- **On the page of a system or a module everything about it stands in one section „Wissen“** (#666), in the order in which it can be trusted, with the system's lifecycle at the top: the documents about it, those of the steps that run in it, then the knowledge sources. Each part shows only
  where it exists. Without any only Experts and admins see the section, in Key-User and Expert mode. A system has the sources of its modules as well, a module those of its system, each naming its place; a snapshot says that the sources are those of today. **From a step** „Wissen zu <System>“ in „Anleitungen“ leads
  there, with the number of documents and sources; without any knowledge it is not there, nor in a snapshot of a process without any document, which has no rail.
- „Anleitungen zu den Schritten in diesem System“ lists the documents of the steps that
  run in it, by process, below the documents about it; archived processes are left out.
- **Below them „Wissensquellen“** (#660, [ADR-0053](../adr/0053-knowledge-base-about-the-systems.md)): documentation about the system that others wrote, each source
  with its origin („Vom Hersteller · Version 7.2“, „Aus dem Internet“, „Von außerhalb“, „Interne Unterlage“, „Aus dem Datenbankschema“), its publisher, holder of the rights, licence, version, language, who answers for it,
  whether excerpts may go to an AI, and since when how many pages are in use. On what basis the company keeps a copy only Experts and admins see. Readers see the panel once there is a source; Experts and admins always, with
  the sentence that new content waits for the knowledge container while it is not connected. They add up to 20 sources („Wissensquelle anlegen“), where the dialog asks the two questions with
  „Nein“ chosen for the AI, and change or delete them. A prepared new state says who prepared it, what is new, changed and gone and what
  was not read, and names each place where a page was once taken out for good and another text stands now; an Expert presses „Neuen Stand verwenden“ or „Neuen Stand verwerfen“. An upload of somebody else can only be refused. In the contents of the prepared pages a folder says how many new and changed ones are in it (#936), and a changed page has the switch „Neuer Stand“ and „Was sich geändert hat“, which compares it with the one in use as versions of a document are compared.
- **A site is read again** (#663) with „Jetzt aktualisieren“, for a MediaWiki also „Alles neu lesen“, or by itself every week or month („Automatisch aktualisieren“, „Nie“ until an Expert chooses). The card says when the next one is due, or what a due one waits for. A finished update is
  used by itself, unless it is incomplete, has fewer than half of the pages, names another licence, has new text where a page was removed for good, or the original is said to exist no more: then the card says which. For another licence „Neuen Stand verwenden“ asks for the basis again, also when a person has read the site with „Seiten aus dem Internet lesen“ (#1017).
- **A source of the kind „Wiki“ is filled from its address** (#662) with „Seiten aus dem Internet lesen“, once both questions are answered, the container is connected and a host is allowed; without a host the card names the setting.
  The dialog looks at the site first and says pages, time, pause, licence and what it could not check; a site that says no is not read, and the dialog names the reason and, where it helps, the zip. Of a MediaWiki whose interface is open the person chooses its areas („Bereiche des Wikis (Namensräume)“) and translations, each with its number of articles; the wiki's own content in its own language is chosen already, a translation never, also when it is the language of the source. Without
  the interface it says that the articles are read page by page. With pictures it asks whether the licence of the wiki covers those that name none, never ticked by itself, names the hosts of pictures nobody has allowed, and says where the rights to a single picture cannot be seen; below each picture read over the interface stands its licence. While it reads, the prepared state says
  how many pages are left and how long that takes at least, and has „Lesen anhalten“; one that was stopped has „Weiterlesen“. One that a site ended says why, and has „Noch einmal versuchen“ with the sentence that the site is asked again first.
- **Files into a source of the kind „Dateien“** (#661): PDF, PowerPoint, Word, or a zip of HTML and Markdown pages. „Dateien einbringen“ takes up to 200 at once and asks who holds the rights, on what basis the copy is kept and whether excerpts may go to an AI, for exactly
  these files. The page sends them one after the other and has to stay open meanwhile; somebody can read on elsewhere in the app. Whoever closes it finds the rest as „Noch nicht gesendet“ and chooses them again within 24 hours. Each file says
  how many pages, tables and pictures were read, how many pages are pictures without text, what is missing, or why it was not read. A file of pictures only is „Nicht als Text lesbar“, never read. A PDF that says „Kopieren nicht erlaubt“ is
  read after the person confirmed for this file that a licence or a contract allows it. Title, version and day of the edition can be corrected, a file left out or read again without its pictures. „Neuen Stand verwenden“ names the files and
  the answers that will hold once more; when somebody has changed one meanwhile, nothing is used and it asks again. Who confirmed which files stays to be seen for those who maintain sources. The files in use are ticked under „Diese Dateien bleiben“: they stay as they are without being sent again, one without its tick falls away, and a new one of the same name replaces the old one. The question before using the state names every file that falls away. A slide, a chapter of a Word file and a page of a zip are pages of their own; the folders of a zip are its table of contents.
- **All tables and columns of a system's database** (#664) are a source of the kind „Datenlexikon“, one per system and beside the 20 others. An Expert brings a list in („Liste einlesen“) and confirms both
  answers for this very file; they hold once the list is in use, only a „Nein“ on AI at once. The preview counts new, changed and gone tables and columns and names the rows that were not kept, why, and the columns of the file nobody kept. In use, the panel says how many tables and columns
  there are, in which databases and schemas, and the day of the upload: the list need not be complete. An attempt that failed says why until the next one.
- **The pages of a source** (#666, `/r/<ref>/e/knowledge/<source>/<page>`), in all three modes: the name of a source leads to its table of contents, loaded by level, with the page beside it; on a phone
  the table of contents waits behind a button, and so does most of what is said about the source. At the top of the text one line says whose it is, and stays in sight while somebody reads (#802). Below it stands in words that the company's own instruction applies where there is one, that the page is an excerpt and what was lost, that a vendor's page describes the standard and not the
  company's adaptations, and whose it is: system with lifecycle, source, holder of the rights, licence, version, date, original. A file shows its edition and the day it was brought in, a wiki page the day it was last read, never „Stand“. A file whose edition is more than 12 months old, or that was brought in so long ago without one, and a wiki page not read for as long say „Möglicherweise veraltet“ (#663); an Expert chooses the time per source.
  A scanned page shows its picture and says so, one that was not read says why and where the original has it. „Zum Original“ opens a new tab. Experts take a page out for good, after a question. „Stimmt nicht oder fehlt?“ reports about the system, with title and address of the page in the text already; not in a snapshot.
  The address names source and page only, so it survives an update, a rename and a move; a page that is gone says since when and leads to its source. Those who decide on a prepared state can look into it first. It says whether pages are still being read or fetched, or that it is ready and not yet in use (#804).
- **Only an approved document of the company says that it applies** (#825): „Gilt in Ihrem Unternehmen“ with the department that approved it, never a person, in the section „Wissen“, among the hits there, on „Anleitungen“ and in the palette, and beside the title of its page. Only on `main`, for its step or
  system as it is now, and not when all its processes are archived. Every other document has no line about its approval in a list; its own page says „Übernommen von …“. The printed sheet has no such mark: it hangs there for longer than it may be true.
- **The tables and columns** (#666, `/r/<ref>/e/knowledge/<source>` of a „Datenlexikon“), in Expert mode: a search by names, parts of names and words of the descriptions, each hit with why it is one, and a table (`…/tables/<table>`, an address that survives a new upload) with type, key and description of its columns. Where
  the open version describes the table, it links to it and names the field each column stores; where several fit, all are named and none is picked. Above it stands „Aus dem Datenbankschema, hochgeladen am <Datum>“ and that the list need not be complete: a name nobody finds is „nicht in der
  hochgeladenen Liste“, never missing in the database. Experts and admins open „Abweichungen zum Modell“: what is not in the list, fits several or differs in type or key, both values side by side. It is no finding. The other modes read one line that there is a list, also at a table's address.
- **A knowledge source follows its system.** Renamed in the app on `main`, or in a scenario while no other open version has the system, the source goes along. One whose
  system or module is neither on `main` nor in a scenario any more waits for the Experts under [Zu erledigen](#zu-erledigen).

## Instructions beside the diagram

*How is this step done, and is that still right?* Whoever goes through a process, alone or in a review session,
reads the instruction of a step beside the diagram and comments on the step without leaving the page (#561).

- **The rail beside the Flow pane** has a second tab, „Anleitungen (n)“, n the documents of the process and its steps,
  each once. It collapses, wraps and is remembered as with the comments; the tab is remembered in this browser too.
- **Nothing chosen:** the documents of the whole process, then those of its steps in the order they run. **A step
  chosen** on the diagram or in the step list: only its documents, a single one with its text; „Alle Anleitungen“
  shows the whole list again. A document opened in the whole list chooses its step. A drawn task that no `step`
  declares is chosen as well when it has a document; it has no step details.
- **The text** as on the document's page, with pictures that enlarge and the line on the approval; „Öffnen“ leads
  to that page. A document with a `url` links to the other system.
- **A step that calls a process** (ADR-0048) also lists that process's documents, „aus dem Prozess …“.
- **Between the tabs** the chosen step and a comment typed so far stay, so a remark on what was just read is noted on
  that step. Typed text, its „Bezug“ and a running save also stay while the rail is collapsed and while the
  presentation shows an instruction.
- **The mark:** a neutral chip with a page and without a number, beside the comment chip, in the diagram and the step
  list; the legend names it „Anleitung vorhanden“. Exports never draw it.
- **Without an instruction:** a process on a value stream without a work instruction reads „Für diesen Prozess gibt
  es noch keine Arbeitsanweisung.“ That is a text and stands there also where nobody is warned about it
  ([Who is warned](#who-is-warned-about-missing-work-instructions)). A step without one says nothing about it.
- **Presenting:** „Anleitung“ in the floating bar beside „Kommentar“, on a process that has a document: the same list
  and text in a popover.
- **In scenarios and proposals** the rail holds the instructions alone, with that version's texts and approvals. Where
  there is neither a document nor the text that one is missing, there is no rail.

**„Vorhandenes Dokument verknüpfen“** (#562): a short form with name, kind, process or step and the address in the other
system, for whoever may change the process's department (a Key-User proposes, an Expert saves), in Key-User and Expert
mode. It opens from the warning C4V-DOC-006 in Mein Bereich, from the rail beside a process, and from „Anleitungen“ (its
header, or a process's card), with the process filled in where there is one.

### Who is warned about missing work instructions

*We do not write instructions, so stop telling us.* An admin decides who gets the warning C4V-DOC-006 on „Administration ·
Arbeitsanweisungen“ (#604, [ADR-0050](../adr/0050-missing-instruction-warning-follows-the-department.md)).

- **Three choices:** „Automatisch“ (the default) warns a department once it has a work instruction of its own, „Immer“ from
  the start, „Nie“ not at all. One choice for the whole company; a department can have its own.
- **The list of departments** shows each one's choice and the number of warnings it has on `main` now, with a link to them.
- **One save for all changes**, because each save is a commit on `main`: the AI reviews of the value streams then read
  „veraltet“, and a weekly one runs again.
- **The choice is part of the version** (`c4visual.json`). A scenario takes it over when it is refreshed, and a comparison
  or a review lists the change under „Arbeitsbereichseinstellungen“.
- **The page of a process** says in any case that it has no work instruction.

## Reports of readers

*This is wrong, or something is missing: whom do I tell?* Every reader says so where they stand, without a name (#572,
[ADR-0052](../adr/0052-readers-report-mistakes-without-a-name.md)).

- **„Stimmt nicht oder fehlt?“** is a button in the header of a document's page and of a system's, module's or interface's, and
  a link at the foot of „Anleitungen“ beside the diagram, for the chosen step, also one without a document. On `main`, scenarios and open
  proposals, never on a snapshot or in a public demo.
- **The dialog** says before sending that this is no support request, that nobody answers and that the name is not stored, shows „Wo gibt es
  Hilfe?“ when an admin entered it, and names everything that is sent. Two kinds, one text. Beside the diagram the person chooses between
  the step and its documents; a step's only document is preselected. The commit shows in Expert mode only.
- **Everyone sees** „2 Hinweise offen, zuletzt am …“ above the text, never what they say; it is not printed.
- **Those who answer** (the department's Key-Users, Experts, admins) see the cards in a panel „Hinweise (n)“ below the document, above a system's
  details and at the foot of „Anleitungen“; closed ones behind a button. „Erledigt“, „Verwerfen“, „Weitergeben …“, „Endgültig löschen …“, and
  the way to the correction: „Dokument korrigieren“, „Dokument schreiben“ (with „Bekannter Fehler“ marked), „Prozess bearbeiten“, or
  the declaration in the editor.
- **After the correction** the app asks whether the report is settled: after a save that is in at once, on the page of the merged proposal and on the card. It
  never closes one by itself.
- **Reports without a place**, whose document is gone, stand at the end of „Anleitungen“.
- **Administration · „Hinweise“** holds the help of the dialog.

## Word files

*We have 300 instructions as Word files.* „Word-Dateien einbringen“ on „Anleitungen“ (`/r/<ref>/instructions/import`, #564),
for Key-Users for their departments and for Experts, in Key-User and Expert mode, on `main` and in scenarios.

- **The version** the documents go into stands above the table: the one that is open, to be changed while no file is
  chosen.
- **The table:** a row per file with its name, kind, what it belongs to and what the text lacks; „Vorschau“ shows the text
  with its pictures. Kind, department, process and system can be set for all marked rows at once. A file that
  cannot be read says why and stops no other.
- **A document of the same name** in the department: its text is replaced, or a second one is made. The first is suggested
  unless the row names another process. One that is still in an open proposal is named with a link.
- **To write a new one:** links to the Word template and the one-page guide (`/help`, #565).
- **Before saving** a sentence asks to check texts and pictures for names and customer data.
- **Saving** makes proposals: one per process, department and system. What was refused stays in the table with its
  reason. „Vorschläge ansehen“ opens the list of proposals of this import.
- **In „Prüfung“**, filtered by one import, everyone sees all its proposals, open and closed. In Expert mode an Expert or
  admin marks those that hold nothing but documents and accepts them together after one question, which names the departments
  whose texts will read „Übernommen von …“; the list then says
  how many were accepted and which stayed open, each with its reason.

## Writing a document

*How do I write it down, or put one sentence right?* „Dokument schreiben“ opens a page of its own (`/r/<ref>/instructions/new`,
#568) from „Anleitungen“ (its header and each process's card), from the rail beside a process, from the warning C4V-DOC-006
in Mein Bereich, and for Experts from the page of a system, module or interface of the catalog; the place is filled in.
„Bearbeiten“ on a document's page opens the same page with its text. For Key-Users for their departments, for Experts
everywhere, on `main`, in scenarios and in one's own open proposal.

- **„Angaben“:** name, kind, who is responsible, and what the document belongs to, more than one place if needed; for a
  document in another system its address instead of a text. On a document that is there they are folded into one line.
- **The text** looks as on the document's page. A toolbar sets headings, bold, italic, links, lists, checklists, notes,
  messages and tables; the usual keys work, and a dash or a number starts a list. „Markdown“ shows the same text as it is
  stored.
- **Pictures** are pasted, dropped or chosen. Each is shown first and asks for a short description; only then is it sent
  to the store. The dialog reminds of names and customer data.
- **Three beginnings** over an empty text, headings only: „Arbeitsanweisung“, „Testfall“, „Bekannter Fehler“; where it is switched on also the way to a draft by the AI. A test case
  without a filled table of steps and expected results gets a hint; it stops nobody from saving.
- **„Speichern …“** sends text and „Angaben“ as one change: a Key-User of the department chooses „Speichern und freigeben“ or
  „Als Vorschlag speichern“ (#570), an Expert saves or proposes, on a proposal it is one more version of it. The first makes a
  proposal and merges it at once; when the merge is refused, the proposal stays open and the dialog says why. The dialog says that git keeps texts for good. „Dokument löschen“ stands below the text.
- **One form of Markdown** is written, whatever form the text came in; nothing changed is nothing saved.
- **What is not saved** stays as a draft in this browser and is back when the page opens again. When somebody else changed
  the text meanwhile, both whole texts stand beside each other and the person decides which one counts.
- **After a Rückfrage** on a proposal about one document, „Vorschlag ändern“ leads its author to this page.

## A draft by the AI

*The old instructions, the training slides and three screenshots are there. Who writes the new text?* „Mit KI entwerfen“ and „Mit KI überarbeiten“
(`/r/<ref>/instructions/draft`, #577), for whoever may write the document, on `main` and in scenarios, only while an admin has switched it on
([Drafts of documents](../operate/ai-assistant.md#drafts-of-documents)).

- **The ways in:** beside a process, a step or a system; „Aus Dateien entwerfen lassen“ beside the three beginnings of an empty text; for a
  revision on the document's page, in the rail beside a process and on each row of „Betroffene Dokumente“.
- **The page** asks what it is about, takes up to five files and shows the pictures the text may use, with a box each. A revision needs no file.
- **„Was an Anthropic gesendet wird“** names the parts of this very request. Nothing starts before the person has ticked it; another file or note is confirmed anew.
- **It takes a few minutes.** The page may be left: „Ihre Entwürfe“ on top lists what is ready, for 24 hours at the latest. A draft that did not come says why.
- **The result** opens unsaved on the writing page, a revision with its changes marked („Änderungen“ beside „Text“ and „Markdown“). „Entwurf der KI“ above it says what to
  check, counts the open points, lists where the AI sees files and model apart (somebody has to find out who is right) and offers the pictures the text does not show.
- **Saving** is the same as for every text. The dialog says how many points are still open and stops nobody. „Mit KI entworfen“ stands on the review page and beside
  this version in „Fassungen“.

## Test cases for a process

*The ERP changes in spring. What does purchasing have to test?* „Testfälle entwerfen“ (`/r/<ref>/instructions/test-cases?process=`, #578), for whoever may write
the department's documents, on `main` and in scenarios, with the same switch as above
([Test cases from a process](../operate/ai-assistant.md#test-cases-from-a-process)). In the rail of a process, and beside each process of „Geänderte Prozesse“.

- **„Was noch offen ist“** comes from a rule, not from the AI: the steps no test case describes, each with the branch it stands on; the test cases for the whole process,
  which count for no single step; the branches without a step of their own, as not checked.
- **„Was an Anthropic gesendet wird“** names every document whose text goes out, and every one whose text does not, with the reason. An instruction of a process that a step calls stands there with that process.
- **The proposals** are a list to pick from: the normal case first, then branches and exceptions, each with its way, the documents its results come from and how many
  results are open. Nothing is ticked beforehand.
- **The chosen ones** stand side by side with the editor of every document, in the template of a test case. What no text says is there as „Offen: …“. Taking one out and picking it
  again keeps its corrections.
- **„Speichern …“** saves all of them in one go: one proposal, or in one step for whoever approves or commits directly. The dialog counts the open points of all, and each document reads „Mit KI entworfen“.
- **Nothing is lost by a reload.** The server keeps the proposals for 24 hours at the latest, this browser keeps them with what was picked and corrected. „Vorschläge verwerfen“ asks first, because it deletes both;
  after that new ones can be made. Proposals for other processes that still wait are named with a link.

## The page of a document

*How do I do this step, and is the sheet on the wall still the current one?* A work instruction, a test case or a
system guide ([ADR-0049](../adr/0049-documents-belong-to-processes-and-steps.md)) opens on
`/r/<ref>/e/documents/<key>`; the element page and the search lead there. Everyone reads it, in every mode.

- **The text:** the closed subset of Markdown (ADR-0049 §5), built from elements, never from HTML. Links open only
  `http`, `https` and `mailto`; pictures come only from the store, enlarge on a click, and say so when they were
  removed. What is outside the subset stays the text it is written as. A text no page can draw in time is shown as
  written.
- **Who stands behind it**, above the text: „Freigegeben von …“ or „Übernommen von …“ with the date and what
  „Übernommen“ means, „(per git)“ for a push. In a proposal, a text the proposal adds or changes reads „Vorschlag, noch
  nicht freigegeben“; every other one has the approval of the version the proposal is for.
- **Whether it still holds for its step** (#571): when the step, the process or the system is another one than at the
  approval, a box says „Schritt seit der Freigabe geändert“ („… seit der Übernahme …“, „System …“ for a guide of the
  catalog) and names each change, „System: vorher … jetzt …“, since when and with which proposal. It is no finding and blocks nothing. A
  KeyUser of the department clears it with a new text or with „Gilt weiterhin“; „Zuletzt bestätigt von …“ then names them.
  Experts and admins click for the catalog and for a department without a KeyUser, whose text stays „Übernommen“.
  The same click approves a text that was only taken over. In a proposal every text it does not change is
  compared with the steps as the proposal leaves them. The same mark, without the click, stands in „Anleitungen“, beside
  the diagram, in the search results, in Mein Bereich and on the printed sheet.
- **„Angaben“** in the rail: who is responsible, the date of the version, and what it belongs to: processes with their
  steps, roles and systems, or systems, modules and interfaces.
- **„Fassungen“** in the rail (#570): every version with its day, who approved it and who wrote it, or that both are one person.
  „Vergleichen“ shows two of them as one text with the changes marked, and whoever may change the document proposes the
  older one again from there, through the save dialog.
- **In a scenario** the page shows the scenario's text and whether `main` has the same, another or none („Gilt ab
  Go-live“). „Mit main vergleichen“ puts both whole texts beside each other, below each other on a phone, with the
  blocks, steps and table rows highlighted that only one of them has.
- **„Drucken“**, also from the browser's menu, prints a sheet of its own on A4 in the light theme: title, kind,
  department, the line on the approval, date and short commit of the version, and a QR code; from a scenario also
  „Szenario …: gilt ab Go-live“. No code on a text that is
  only proposed, nor on the demo company's.
- **The code** opens `/d/<key>`, for a print from a scenario with `?scenario=<name>`. It holds no version: it follows
  the renames the app recorded, asks for the sign-in when needed, and opens `main`, else the scenario. When `main` has
  another text than the scenario, the page links to the scenario's. When neither has the document, a plain
  message says that the printout is no longer valid. **This address never changes**, since the sheets hang in the hall.
- **A document with a `url`** is marked „extern“ and opens the other system in a new tab.

## View and catalog exports

The existing dropdown button „Exportieren“ sits in each diagram/table page's header action slot
(the focus presentation hides the header, and the export with it). It offers SVG, PNG (2×) and PDF (Drucken…), plus CSV/XLSX
for the current data ownership matrix, interface catalogue and processes × systems table. The
catalog Overview offers „Katalog exportieren“: the existing template workbook and one CSV per
content kind, for every reading role; the import dialog keeps its links. This changes only the
read permission of the template route, not import/write grants. When the version has texts of documents,
Experts and admins also get „Dokumente mit Bildern (.zip)“ (#557): the Markdown files with their pictures
and working links.

In Expert mode the menu also offers „KI-Kontextpaket“ (en "AI context pack") with „Markdown
(.md)“ and „JSON (.json)“: `packages/context-pack`'s text of the open ref's compiled model
and commit in the UI language, built in the browser (no server round trip), byte-identical to MCP
`get_context_pack` for that commit and language. Its file name follows the export rule
(`kontextpaket-<ref>-<date>.md`). A label and two items of the existing menu, no new look
(built from approved parts).

The pure `@c4visual/views/export` renderer consumes the exact already-laid-out graph: filters,
audience labels, grouping, collapsed groups/bundled edges and shown comparison marks. It preserves
routes, labels, badges and legend. It draws the whole graph, independent of canvas pan/zoom,
selection/hover or adjacent HTML details. Table pictures and spreadsheets use the shown rows,
order and audience-specific columns; the data-object view's CSV/XLSX is its accompanying matrix.
The footer stamps company, view, ref, source commit and the caller's explicit date; the pure
renderer reads no clock or DOM. Default light and optional dark export themes inline approved
token values; current validated company accent overrides apply, severity colours stay fixed.
No new isomorphic dependency or SVG runtime rendering service.

The journey menu uses existing Flow / System path labels in an accessible diagram radio group.
Default Flow is bpmn-js's own active-plane SVG with vector system/data/finding/change overlays,
legend, metadata and the actual bpmn.io watermark. It retains the current task highlight and
visible badge-detail mode of that active plane. System path is the exact shown architecture
graph, including comparison marks; without BPMN it is the only source. This does not change the
live Flow's comparison policy. Pending/stale imports cannot be mislabeled as the current source.

Use the browser's existing print pipeline for
PDF rather than add a PDF dependency. A same-origin print document contains the SVG, existing
font faces and one custom `@page` sized to the view, with no margins; physical paper dimensions
are `ceil(0.75 × SVG CSS pixels) + 1pt`, a declared reserve under 2pt to prevent browser paper-unit
conversion from clipping a fractional viewport. The SVG keeps its size, with no scale-to-fit or
PDF rewriting. The user chooses Save as
PDF in the browser dialog. Destination paper-size limits or print overrides still need preview
inspection. PNG uses a bounded 2× canvas and embeds only the already-shipped same-origin fonts;
large views can exceed raster limits and retain SVG/print. No CSP relaxation or external fetch.
SVG text stays text with IBM Plex/system font fallback; recipients need Plex installed for exact
metrics. Manual PowerPoint/Inkscape compatibility is not verified.

`c4visual export <view> [dir] --format svg --out <file>` uses the same derivation/layout/SVG code
for a folder or immutable ref, with explicit audience/theme/focus and `--today` for reproducibility.
A folder truthfully stamps `workspace`; a ref stamps its resolved full SHA. See the
[Expert tools](../model/expert-tools.md#export-a-picture-from-a-folder-or-revision) and viewing
guides [English](../use/read-the-architecture.md#take-a-picture-or-a-table-into-a-report) /
[German](../de/use/read-the-architecture.md#ein-bild-oder-eine-tabelle-in-einen-bericht-übernehmen).

## Kennzahlen und Daten

*Which KPIs and reports does the company have, what do they mean, and where does each number come
from?* These screens are built from existing parts (the Schnittstellen
table, the Datenhoheitsmatrix, the „Betrieb und Portfolio“ definition list, the „Änderung
vorschlagen“ panel), and nothing adds a token, colour or shape; the
[design rules](../design/README.md#kennzahlen-und-daten) name the part each look reuses. A
visual change beyond these parts is proposed in words before it is built. What the screens show is
derived from the model ([ADR-0015](../adr/0015-derived-views.md)); every label exists in German and
English ([ADR-0011](../adr/0011-i18n-de-en.md)). The English labels are "KPIs" and
"At a glance"; the story that builds a screen chooses the others.

1. **Navigation.** A new sidebar entry „Kennzahlen“ (en "KPIs") after Stammdaten, with the tabs
   „Kennzahlen | Berichte“. Stammdaten gets the tabs „Datenhoheit | Bewegungsdaten |
   Datenmodell“; Datenhoheit is today's page. The landscape strip „Kennzahlen“ becomes „Auf einen
   Blick“ (en "At a glance"): the label `explore.landscape.kpi.label`, renamed
   together with the guides that quote it. Every tab is its own route, and all are in the command
   palette.
2. **KPI catalogue** (the Schnittstellen table look): search, an Abteilung filter and „Nur ohne
   Daten“; the columns Kennzahl · Abteilung · Einheit · Ziel · Berichte · Daten („verknüpft“, or
   „ohne Daten“ in `text-3`) · Befunde. The header button „Kennzahlenhandbuch herunterladen
   (.xlsx)“, for Experts also the existing „Aus Tabelle übernehmen“.
3. **KPI page.** The aliases under the title („auch: Umsatz, Net sales“); a definition list
   Definition, Einheit, Richtung („höher ist besser“), Ziel, Verantwortlich, Zeitbezug,
   Aufgliederung („Auftraggeber → Kundengruppe“), Filter, Formel (the linked KPIs), Hinweise,
   Beispielfragen. Then „Woher kommt die Zahl?“: a vertical chain of linked rows, field → leading
   system → the step that writes it (with its process and department) → the reports that show it,
   with the findings as today's finding rows.
4. **Berichte tab:** Bericht · Abteilung · Werkzeug (a „lokal“ tag marks reporting in Excel) ·
   Kennzahlen · Empfänger · Rhythmus. Each report has its own page.
5. **Stammdaten object page:** a section „Felder“ per attribute group under the map: Feld · Typ ·
   Schlüssel · Verweis auf · Werte (an expandable list of codes and labels) · Bedeutung. A group
   without fields shows its attributes as today, and Experts get „Attribute in Felder umwandeln“.
6. **Bewegungsdaten tab:** Bewegungsdaten · Ursprung · Körnung („Eine Zeile je …“) · Kopf ·
   Felder · Kennzahlen · Stichtag. Each record has its own page, laid out like an object page.
7. **Datenmodell tab** (the Datenhoheitsmatrix look): rows are the records, columns the
   dimensions (Stammdaten, Werk, Gesellschaft, Zeit), and a cell names the role („Auftraggeber,
   Warenempfänger“). A coverage line sits above („14 Kennzahlen · 8 mit Daten verknüpft · …“).
8. **Überblick** (Management): a block „Berichtswesen“ in the strip style: Kennzahlen, Berichte
   (davon lokal/Excel), mit Daten verknüpft (%).
9. **Mein Bereich** (key users): „Kennzahlen, die wir verantworten“ and „Felder unserer Daten“,
   with the forms „Kennzahl vorschlagen“, „Bericht vorschlagen“ and „Feld vorschlagen /
   beschreiben“ in the existing panel. (The cards „Unsere Daten“ and
   „Kennzahlen und Berichte“, the forms at the top of the rail; see
   [Edit panel and section edit modes](#edit-panel-and-section-edit-modes-mein-bereich).)
10. **Modes.** Management sees Kennzahlen, Berichte and Datenhoheit; Bewegungsdaten and
    Datenmodell show in KeyUser and Expert mode; DSL paths show only in Expert mode. As everywhere,
    a mode is a presentation preset ([audience modes](#audience-modes)): what a person may propose
    or change is decided on the server.

**Who sees and does what:**

| Mode | Sees | Does |
|---|---|---|
| Management | KPI catalogue and KPI page in business words (definition, unit, target, owner, reports, "aus dem führenden System"); "Berichtswesen" on Überblick | reads, downloads the Kennzahlenhandbuch |
| KeyUser | Mein Bereich "Kennzahlen, die wir verantworten"; fields on the groups the department maintains | proposes KPIs and reports, adds and describes fields, answers the interview |
| Expert | everything above plus structure, bus matrix, coverage, DSL paths, the AI context pack | models, reviews, imports, exports |


**The KPI catalogue and the report inventory** are tables derived in
`packages/views` (`deriveMeasureCatalog`, `deriveReportInventory`, beside the interface
catalogue), so the web, the downloads and the CLI share one derivation. The KPI catalogue's search
finds a KPI by its id, its name or an alias; the Daten column reads „verknüpft“ when the KPI names
the field it aggregates or a formula over other KPIs, else „ohne Daten“. Both download as CSV and
Excel with exactly the shown rows and columns, as the tables on Architektur do, with the formula
guard of [ADR-0032](../adr/0032-spreadsheet-import.md). No scenario overlay on either table.
Berichte lists
a KPI's reports by name, Kennzahlen and Empfänger keep the written order; Befunde in a download is
the number of findings (empty for none; unlike the interface download it does not name the severities, the issue asks for the count), where the page shows the severity chips; a local tool
reads „Schichtplan.xlsx (lokal)“ in a download; Rhythmus is a schedule's own text
(„monatlich, 3. Werktag“), else the trigger in words („Bei Bedarf“); the report inventory has the
same search and Abteilung filter; Expert mode adds the DSL path and the source to a download.

**The bus matrix, the field lists and the coverage** are tables derived in
`packages/views` (`deriveBusMatrix`, `deriveFieldList`, `deriveDataCoverage`) the bus matrix and
the coverage from the derived business model of `packages/model` (`semanticModel`),
which decides the facts, the dimensions, the roles and the counts, the field lists from the declared
fields; the tables only arrange them, so the web, the downloads and
the CLI say the same as MCP and the context pack. The bus matrix's cell names each role as the
path of field names („Auftraggeber → Kundengruppe“), several roles joined with a comma; a line
(`partOf`) shows its header's dimensions, and a role reached through the header's field is marked
as such for the page. The field list shows a field's type in words („Datum“), „ja“ for a key
field, the referenced object's name and the code list as „MB – Maschinenbau, AU – Automotive, SO“.
The coverage line reads „4 Kennzahlen · 3 mit Daten verknüpft · 3 mit Definition · 2 mit
Zeitbezug“. The bus matrix downloads as CSV and Excel, each record with its number of fields and
of fields with a meaning (Felder, mit Bedeutung), with the formula guard of
[ADR-0032](../adr/0032-spreadsheet-import.md); the field lists and the coverage line have no
download of their own. No scenario overlay.
The columns are only the dimensions some record reaches, master data
by name, then Werk, Gesellschaft and Zeit (the date fields of the record and its header); rows are
the records by name; fields keep the order they are written in, groups are listed by name (a group
without fields too, so the page can show its attributes), fields declared beside named groups
(C4V-MD-006) come last without a group;
the coverage line counts all KPIs, those linked to data, with a definition and with a time field,
in that order; Expert mode adds the DSL path and the source to the download.

**The Kennzahlen screens**: the sidebar entry „Kennzahlen“ (lucide `gauge`) between
Stammdaten and Fähigkeiten; the tabs „Kennzahlen | Berichte“ at `/r/$ref/kpis` and
`/r/$ref/kpis/reports`; the page of one KPI or report at `/r/$ref/kpis/$key` (the key, so the tab
`reports` never meets an id); the palette lists „Berichte“ after „Kennzahlen“. Every mode sees
them; DSL paths, source links, keys and codes only in Expert mode.

- The KPI catalogue's header holds „Kennzahlenhandbuch herunterladen (.xlsx)“ (secondary, the
  download icon), „Aus Tabelle übernehmen“ (only where the catalog import is offered: Experts and
  admins in Expert mode; a KeyUser's import of local tools ignores the handbook, ADR-0032) and the
  „Exportieren“ menu of the shown table, as on Schnittstellen. The handbook is the import
  template's `.xlsx` of the open ref (the one writer, ADR-0032 update 2026-11-28), whose sheet
  „Kennzahlen“ is the handbook beside the catalog's sheets.
- Count lines as on Schnittstellen: „2 Kennzahlen · 2 ohne Daten“, „2 Berichte · 1 lokal“; the
  filters in the URL (`q`, `department`, `withoutData`; on Berichte `q`, `department`); the search
  placeholders „Suchen: Kennzahl, anderer Name“ and „Suchen: Bericht, anderer Name“.
- In both tables a KPI or report name opens its page, a tool, department or recipient its element
  page; Abteilung is plain text, as Eigentümer / Abteilung on Schnittstellen.
- The KPI page: the aliases as the header's subtitle line („auch: Umsatz, Net sales“); one panel
  of the element page's look whose uppercase label is the kind („Kennzahl“, „Bericht“), then the
  definition list with the 152px label column. Definition, Einheit, Richtung, Ziel,
  Verantwortlich (the owning department) and Berichte always show, an unset one reads „nicht
  angegeben“ in `text-muted`, no report „in keinem Bericht“; a unit given row by row by a field
  (`unit <field path>`) reads as that path, as Zeitbezug does (in the KPI catalogue and its
  download the field the path ends at; Experts the path as written); Hinweise and
  Beispielfragen show when set, one item per line. Zeitbezug, Aufgliederung and Filter and
  Formel show when the KPI has one (the formula as written, each operand a link to its KPI page); „Woher kommt die Zahl?“ follows the list. Then „Befunde“ as
  the element page lists them; Experts get the key beside the title, the source line and „Im
  Editor öffnen“.
- The report page: Beschreibung (when set), Verantwortlich, Werkzeug (with the warning chip
  „lokal“), Kennzahlen, Empfänger, Rhythmus; unset ones read „nicht angegeben“.
- A KPI's or report's element page (`/r/$ref/e/$key`, where element links and the palette lead)
  sends to its page under Kennzahlen, so each has one page.
- The landscape strip's label `explore.landscape.kpi.label` reads „Auf einen Blick“ („At a
  glance“); the guides, the tour and the screenshots' alt texts call it so.

**The Stammdaten tabs and record pages**: the tabs „Datenhoheit | Bewegungsdaten“ under the Stammdaten
heading (Datenhoheit at `/r/$ref/masterdata/data-ownership` and on every object page, Bewegungsdaten at
`/r/$ref/masterdata/transaction-data`, adds Datenmodell at `/r/$ref/masterdata/data-model`); „Felder“ on the object page;
the Bewegungsdaten tab and the page of each record; the palette lists „Bewegungsdaten“ after
„Datenhoheitsmatrix“ in KeyUser and Expert mode.

- The tabs are the segmented control of „Kennzahlen | Berichte“, under the page header and above
  „Objekt | Matrix“ (which stays Datenhoheit's own switch). Management mode shows only Datenhoheit,
  so it shows no tabs and the palette no „Bewegungsdaten“. A mode is a preset, not a permission:
  the Bewegungsdaten page and a record's page opened by their address still show in Management
  mode, as the Editor does.
- A record's page is the object page's address with the record's id (`/r/$ref/masterdata/rechnung`):
  ids are unique across master and transaction data (namespace `data`), so one route serves both
  and every link to a `data:` key works. Every tab's segment holds a hyphen, which no DSL id does,
  so no tab shadows a data id: the tabs' former segments `matrix` and `transactions`
  open the data of that id when there is one, and otherwise send to their tab (the matrix's
  filters kept), so old links and bookmarks keep working. The page has the object page's layout without a map (the
  Stammdaten map draws master data): the header (the name, Experts the key; the other names „auch:
  Faktura“ and the description's first line as subtitle), the tabs with Bewegungsdaten active, a
  definition list in the „Betrieb und Portfolio“ look (Ursprung and Körnung always, an unset one
  „nicht angegeben“; Kopf and Positionen when there are some; Kennzahlen, „keine Kennzahl“ for
  none; Stichtag „Stichtag (je Periode)“ for a periodic snapshot, else „kein Stichtag (einzelne
  Vorgänge)“; Hinweise when set) beside the „Prüfergebnis“ (the findings on the record and on its
  fields; Experts the source and „Im Editor öffnen“), then „Felder“.
- The Bewegungsdaten tab has the Schnittstellen table's look and every record by name: Ursprung is
  the record's `origin`, else its header's (a line is created with its header, as the derived
  business model reads it); Körnung the grain's label; Kopf links to the header's page; Felder is
  the number of the record's own fields (empty for none); Kennzahlen the KPIs computed over it;
  Stichtag the snapshot's label, empty for events. The count line reads „14 Bewegungsdaten · 3 mit
  Feldern“; Experts get the DSL path and the source as the last columns. No filters and no
  download yet: none is named for this tab.
- „Felder“ is one panel under the map (it needs no layout, so it shows before the map does), one
  block per attribute group by name with the group's name as its heading (an object without groups
  has none), then „Ohne Datengruppe“ for fields beside named groups (C4V-MD-006). A field's name
  opens its element page (type, aliases, caveats, findings), Verweis auf the referenced object's or
  record's page; Werte reads „3 Werte“ and opens to one „MB – Maschinenbau“ per line (a native
  disclosure); Experts get the DSL path and the source. A group without fields shows „Attribute:
  …“, or „Noch keine Felder.“ without attributes.
  A group with fields and attributes at once (spec §8, C4V-MD-010) shows its fields, then the
  „Attribute: …“ line and, where offered, „Attribute in Felder umwandeln“ below them, so nothing
  is hidden. *Following spec §8 / C4V-MD-010.*
- „Felder“ shows in every mode as part of Datenhoheit; in Management mode a „Verweis auf“ that
  names a record is plain text, since Bewegungsdaten pages stay out of that mode.

- The tab routes `matrix` and `transactions` are static and win over a data id of the same name
  (`masterData transactions`): such an object is reachable only through its element page. A
  non-colliding address is a follow-up.
- „Attribute in Felder umwandeln“ (secondary button beside a group's attributes) shows in Expert
  mode for Experts and admins on `main`, a scenario or a proposal (the operation writes the
  catalog, ADR-0022); it opens the review dialogs' frame (gate line, the attributes, the change in
  words, the findings, VORSCHLAG): „Umwandeln“ commits, „Als Vorschlag senden“ proposes, both
  disabled while the change would add an error.
- A record's and a field's element page link to the record's page („Bewegungsdaten-Seite“, not in
  Management mode); a master-data field's links to the object's map („Stammdaten-Karte“).

**The new kinds everywhere**: the palette (above), element links (a KPI's or
report's element page sends to its page under Kennzahlen, a field's opens the element page, which
links to its object's page), the proposal review and the comparison's change list
(„Vergleichen mit“) handle measures, reports and fields with their kind's label. No scenario
overlay on these tables.
A KPI's field
paths (`time`, each `by`, `unitPath`) read by their fields' names joined by „→“
(„Rechnungsempfänger → Branche“), a `where` filter with its operator's words and its values
(„Rechnungsempfänger → Branche ist keiner von SO“); Experts read the DSL text instead
(`rechnung.kunde -> branche not in "SO"`, Plex Mono). A code of a field's code list reads
„MB – Maschinenbau“; aggregation, over time, direction and a field's type by their labels (the
keyword beside it for Experts). The new field lines are labelled Aggregation, Andere Namen,
Hinweise, Richtung, Schlüssel, Über die Zeit, Beispielfragen, Ziel, Typ, Einheit and Werte.

**The Datenmodell tab**: the Stammdaten tab „Datenmodell“ at
`/r/$ref/masterdata/data-model`, „Woher kommt die Zahl?“ and the rows Zeitbezug, Aufgliederung and
Filter on the KPI page (point 3), „Berichtswesen“ on Architektur's „Überblick“ (point 8); the
palette lists „Datenmodell“ after „Bewegungsdaten“ in KeyUser and Expert mode.

- The tab's address holds a hyphen (`data-model`), which no DSL id does (`ID` of the grammar), so
  it never shadows a data object; the tabs Datenhoheit (`data-ownership`) and Bewegungsdaten
  (`transaction-data`) follow it. Like Bewegungsdaten
  it shows in KeyUser and Expert mode only; opened by its address in Management mode the page
  still shows (a mode is a preset).
- „Datenmodell“: the panel „Busmatrix“ in the Datenhoheitsmatrix's look (header cells, frozen
  header row and first column, the height bound), its header's count line the coverage line („4
  Kennzahlen · 3 mit Daten verknüpft · 3 mit Definition · 2 mit Zeitbezug“). The first column is
  the record (a link to its page; Experts the DSL path beside it in Plex Mono), the columns as the bus matrix table
  orders them, a cell its roles as 13px text joined with a comma; a role a line reaches through its
  header's field reads in `text-3`, with „über den Kopf Ausgangsrechnung“ as tooltip and for screen
  readers (no new cell colour). Under it the panel „Felder je Bewegungsdaten“ in the Schnittstellen
  table's look (Bewegungsdaten, Felder, Mit Bedeutung; Experts the DSL path and the source). The
  page header's „Exportieren“ downloads the bus matrix. The tab opens on a diagram and the Busmatrix
  is its second view, laid out as the matrices are ([below](#the-data-model-diagram)); the panel „Felder je Bewegungsdaten“ is folded into the export, and the full-width rule keeps the
  roles as text, takes the fields off the matrix (they are on the record page) and drops its
  switch ([Matrices full width](#matrices-full-width-with-collapsible-objects)).
- „Woher kommt die Zahl?“ is a section of the KPI panel under the definition list, in its look
  (uppercase label, the 152px label column), one row per hop and no connector between the rows:
  „Feld“ (the field, then its record and, for master data, its attribute group, each a link; „Daten“
  for a KPI that counts whole records), „Entsteht in“ (the system that creates the records) or
  „Führendes System“ (the attribute group's leading systems), „Erfasst in“ (each writing step, one
  per line: the step's name · its process, a link to the journey · the process's department; „·
  schreibt Ausgangsrechnung“ when the step writes the record's header but not the record; a step
  that writes both is one line) and „Gezeigt in“ (the
  reports). A row without a value reads „kein führendes System angegeben“ (for „Entsteht in“: „kein Ursprungssystem angegeben“), „kein Prozessschritt
  schreibt diese Daten“ or „in keinem Bericht“ in `text-muted`. A formula reads „Berechnet aus“ (its
  KPIs, each with its own chain on its page), a KPI without data „Diese Kennzahl ist noch mit keinen
  Daten verknüpft.“ above its reports. Then the findings on the chain's field, record, group and
  reports as the finding rows of „Befunde“ (the KPI's own findings stay in „Befunde“). Management
  mode reads the system row in business words, „Herkunft: aus dem führenden System ERP“, also for
  the system that creates the records, and leaves out the step's „schreibt …“; Experts see the
  field's DSL path and the step's id in Plex Mono. A report's page has no chain.
- Zeitbezug, Aufgliederung (one path per line) and Filter (one per line: the path, the operator in
  words, the values) show when the KPI has them, after Verantwortlich and before Formel, Berichte
  and Hinweise; a path reads by its fields' names joined by „→“, Experts read the DSL text.
- „Berichtswesen“ sits on „Überblick“ after „Betrieb und Portfolio“, in every mode, when the
  workspace has a KPI or a report: three tiles of the strip, „Kennzahlen“ (the count, to the KPI
  catalogue), „Berichte“ (the count, „davon 1 lokal (Excel)“ for reports on a local tool, to the
  report inventory) and „Mit Daten verknüpft“ (the share as the locale writes a percentage, „75 %“,
  with „3 von 4 Kennzahlen“, to the KPI catalogue, whose Daten column lists it). The counts are the
  derived model's coverage, the same as the Datenmodell tab's line.

**The KPI forms on Mein Bereich**: „Kennzahlen und Berichte“ on Mein Bereich and the panel's
forms „Kennzahl vorschlagen“ and „Bericht vorschlagen“ („Feld vorschlagen /
beschreiben“ and „Felder unserer Daten“ are below). A KPI or report a KeyUser proposes is
one `addMeasure` or `addReport` in the department's folder, so it needs no exception;
viewers see the card without the forms, and the server decides (invariant 8).

- The card sits in the `KeyUser` grid in every mode („Kennzahlen und
  Berichte“, in the grid's fixed order beside „Unsere Daten“): two lists under the preview block's 12px uppercase labels, „Kennzahlen“
  (the name as the 600 link to its KPI page, under it the unit and „Ziel: …“ in `text-muted`) and
  „Berichte“ (the name as the link to its report page, under it the tool, the warning chip „lokal“
  for a local one and the rhythm), each sorted by name; an empty list reads „Die Abteilung
  verantwortet noch keine Kennzahlen.“ („… Berichte.“) in `text-3`. Last the 13px link „Zu den
  Kennzahlen“ to the KPI catalogue filtered by the department, as „Zur Datenhoheitsmatrix“ on the
  Stammdaten card. Only the KPIs and reports the department owns, not the ones it receives.
- Where the panel shows (Key-Users of the department, Experts and admins, not in Management mode),
  the card adds „Kennzahl vorschlagen“ and „Bericht vorschlagen“ as the accent text buttons of
  „Datenfluss erfassen“; each opens that form of the panel, after „Änderungen verwerfen?“ when
  another form has input.
- Both forms are the panel's fourth and fifth segments, in its field look. „Kennzahl
  vorschlagen“: Name, Einheit, Richtung (a select: „nicht angegeben“, „Höher ist besser“,
  „Niedriger ist besser“) and Ziel in the 200px auto-fit grid, then Definition (a textarea) and
  „Andere Namen“, „Hinweise“, „Beispielfragen“ as textareas with one entry per line („Eine Angabe je
  Zeile.“; blank lines and repeats are dropped). „Bericht vorschlagen“: Name, Werkzeug (a select:
  „nicht angegeben“, the group „IT-Systeme“, then „Eigene Werkzeuge“, the department's local tools,
  never another department's), Rhythmus (free text, written `trigger schedule`), then Kennzahlen
  (KPIs of every department, the own one first) and Empfänger (roles, external actors,
  departments) as the step-link form's chips with their menu. The issue's fields only: a report's
  description and aliases stay with the editor, the import and the interview.
- Only the name is required: from the form's first input on, an empty name reads „Bitte geben Sie
  einen Namen ein.“ (the local tool's line) and nothing is previewed; a planner refusal goes under
  its field, a name clash under the name. Expert mode adds the ID field in Plex Mono with the
  planner's suggestion, as on the local tool form. The preview, VORSCHLAG with the suggested title
  („Kennzahl „Auftragseingang“ in Vertrieb anlegen“) and the sent state are the panel's; no new
  note.
- Changing an existing KPI or report from Mein Bereich is not part of these forms (they are
  for new ones); `setMeasureField` and `setReportField` stay with the import and the
  interview until a story asks for it.

**The field forms on Mein Bereich**: „Felder unserer Daten“ on Mein Bereich and the panel's form „Feld
vorschlagen / beschreiben“. The data are the Stammdaten groups the department
maintains (an object without groups as its implicit group) and the Bewegungsdaten its own process
steps write, directly or through their header (`partOf`), as the server's exception counts them
(ADR-0041); the department's own `local` data too, which needs no exception. A new
field is one `addField`, a described field one `setElementField` per changed attribute, so a
proposal never sets `type`, `key`, `references`, `unit` or the leading system; the server decides
(invariant 8). Viewers see the card without the entries.

- The card sits in every mode (as „Unsere Daten“ in the grid's fixed order), in its look: two lists under
  the 12px uppercase labels „Stammdaten“ and „Bewegungsdaten“, each by name; an entry is the
  data's name („Kundenstamm · Kontakt- und Vertriebsdaten“) as the 600 link to its object's or
  record's page (a record's as text in Management mode), under it „2 Felder ·
  Kundennummer, Branche“ in `text-muted`, or „Noch keine Felder.“ in `text-3`. An empty list reads
  „Die Abteilung pflegt keine Stammdaten.“ („Die Prozesse der Abteilung schreiben keine
  Bewegungsdaten.“). Where the panel shows, the accent text buttons „Feld vorschlagen“ and „Feld
  beschreiben“ (the latter when some data has fields) open the form, after „Änderungen verwerfen?“
  when another form has input.
- The form is the panel's sixth segment, in its field look: „Daten“ (a select with the groups
  „Stammdaten“ and „Bewegungsdaten“), then the choice „Neues Feld vorschlagen“ | „Vorhandenes Feld
  beschreiben“ (drawn as the segments; describing is disabled for data without fields, which says
  „Diese Daten haben noch keine Felder.“). A new field: Name (required, „Bitte geben Sie einen
  Namen ein.“ from the first input on; Expert mode adds the ID in Plex Mono with the planner's
  suggestion), then Bedeutung, Werte, and „Andere Namen“ and „Hinweise“ in the 200px grid. A
  described field: Feld (a select), then the same four filled with what the field holds; an emptied
  one is removed. „Feld beschreiben“ starts on the first data with fields.
- Werte is a textarea with one value per line, `<code> = <label>` or the code alone, the import's
  cell format (ADR-0032); blank lines and exact repeats are dropped, two lines with one code stay
  for the schema to refuse under Werte.
- What stays with IT shows under the 12px label „Pflegt die IT“ in a `surface-subtle` block, as
  text and never as a control: a described field's Typ, Schlüsselfeld („ja“/„nein“) and Verweis auf,
  and the data's leading system („Führendes System“; a record's „Entsteht in“, its origin or its
  header's), each „nicht angegeben“ when unset, then „Typ, Schlüssel, Verweise und das führende
  System pflegt die IT; der Vorschlag ändert sie nicht.“ The field's display name stays too
  (`KEYUSER_SET_FIELD`): renaming a field is the Expert's.
- The „Felder“ sections of an object's and a record's page end each group (and the record) with
  „Feld vorschlagen“ and, when it has fields, „Feld beschreiben“: links to Mein Bereich of a
  department whose data it is (a Key-User's own; an Expert's first) with `?data=<key>` (and
  `describe=true`), which opens the form on that data, as the Rückfrage note's „Vorschlag ändern“
  opens the panel. They show where Mein Bereich's panel would (`editPanelAccess`).

**The editor's live preview and element details for the new kinds.** *Following the editor preview's rule „No new view types“ (apps/web/notes/editor.md) and the KPI page's „Woher kommt die
Zahl?“ chain (point 3):* a field previews its record (its object's Stammdaten map with its group
selected; a field of Bewegungsdaten the map of all data, as Bewegungsdaten themselves); a KPI
previews the data its `from` names, else (a formula, no data yet) its department's landscape;
a report the system context of its tool, else its department's landscape. The element details
under the preview and in the element panel list a KPI's Abteilung, Einheit, Richtung, Ziel,
Berechnet aus, Aggregation, Zeitbezug, Über die Zeit, Aufgliederung (the field each path ends at),
Formel (its KPIs) and Andere Namen, with the Berichte that show it and the KPIs computed from it
under Nutzung; a report's Abteilung, Werkzeug, Kennzahlen, Empfänger, Rhythmus and Andere
Namen; a field's Datenobjekt, Datengruppe, Typ, Schlüsselfeld („ja“), Einheit, Verweis auf,
Werte („MB · Maschinenbau“), Führend or Entsteht in and Andere Namen, with the KPIs that read
it under Nutzung. Filters and the hops of a path stay the KPI page's.

### Matrices that fit the window

*Its narrow columns with slanted headings and the Busmatrix's counts are replaced by the full-width columns ([below](#matrices-full-width-with-collapsible-objects)); the one scroll area stays.*

Built from approved parts (the Datenhoheitsmatrix, its
Filter button); no new token or colour ([design rules](../design/README.md#matrices-and-the-data-model-diagram)).

> One scroll area that fills the window (the page itself does not scroll; header row and first
> column stay visible); narrow columns of about 32px whose headings are set at an angle, the full
> name on hover and for screen readers; the longer list goes down automatically, a switch
> „Zeilen: Daten | Systeme“ next to „Filter“ swaps the axes and is remembered per user; the same
> for the Busmatrix and „Prozesse × Systeme“.

What this means for the three matrices:
- **One scroll area.** The matrix's scroller takes exactly the height left under the page header
  and the tabs, so the page does not scroll beside it; this replaces the height bound of the window
  less 112px ([Stammdaten map](#3-stammdaten-map)), which no longer fit under the
  Stammdaten tabs.
- **Orientation.** The longer list goes down: on the Datenhoheitsmatrix the data (objects and
  their groups) or the systems, on the Busmatrix the records or the dimensions („Zeilen:
  Datensätze | Dimensionen“), on „Prozesse × Systeme“ the processes or the systems („Zeilen:
  Prozesse | Systeme“). The switch overrides that; the choice is a per-user preference, not part
  of the URL, and the CSV and Excel downloads keep their current orientation.
- **Columns.** About 32px wide with the heading at an angle; the full name in the tooltip and as
  the accessible name; the frozen header row and first column keep working, the keyboard order
  stays.

The switch „Zeilen: …“ is that segmented control, with the label „Zeilen“ before it, in
the panel's header row beside the Filter button. The English labels are "Rows: data | systems",
"Rows: records | dimensions" and "Rows: processes | systems". The angle of the headings and how the
default is decided when both lists are equally long are the to record here.

- **The window.** The three matrix routes fill the window (the Stammdaten object view keeps its
  scrolling page and the matrix's height bound): the page is exactly the window's height and never
  scrolls, the panel and its body shrink to the room under the page header and the tabs, the
  scroller takes it and keeps the wheel (`overscroll-behavior: contain`, no scroll chaining); a
  small matrix keeps its own height. The panel's header row and the footnote of „Prozesse ×
  Systeme“ stay outside the scroller. Below a window height of 720px the page scrolls instead of
  squeezing the matrix to nothing.
- **The headings.** 32px columns; the heading rises to the right at 45° from the column's foot, at
  most 180px long with an ellipsis (the header row 152px high); the full name in the tooltip and,
  whole, in the DOM for screen readers. What a narrow column has no room for moves into its
  heading's tooltip and screen-reader text: a system's „in 3 Prozessen · lokal“, a process's
  department and „6 Schritte · 3 Systeme“, a data row's „gepflegt von …“ when the systems go
  down, a record's field counts when the dimensions go down. Swapped, „Prozesse × Systeme“ has no
  department groups (the department is in each process's heading).
- **The default.** The longer list goes down, counted on the whole matrix (a filter never turns
  it; „ohne IT“ counts as a system); when both are as long, the design's former rows (data,
  records, processes). The choice is kept per user and matrix in this browser (the existing
  preference store, `c4v.matrixRows.<matrix>.<user>`, per user in this browser only, not with the server-side preferences of the audience mode and the colour profile; a follow-up may move it there), never in the URL; the CSV and Excel
  downloads keep their orientation.
- **The Busmatrix's cells and fields.** Roles as 13px text do not fit 32px: a cell counts them in
  the shape of „Prozesse × Systeme“'s counts, tinted, or neutral when every role comes through the
  header's field (formerly the lighter text); the roles with „über den Kopf …“ are its tooltip and
  its screen-reader text. The panel „Felder je Bewegungsdaten“ under the matrix would make the page
  scroll; each record's fields stand under its name instead („8 Felder · 3 mit Bedeutung“, as a
  process's „6 Schritte · 3 Systeme“), and the page header's export adds „Felder“ and „mit
  Bedeutung“ after the record.

### Matrices full width with collapsible objects

This replaces the "narrow columns with slanted headings"; the one scroll area
stays. No new token, colour or shape: the existing chips and legend
([design rules](../design/README.md#matrices-and-the-data-model-diagram)).

> - **Headings horizontal**, centred, wrapped to at most two lines; the full name on hover and as
>   the accessible name. No rotated text anywhere.
> - **The table always fills the available width:** columns share the space with a minimum of
>   about 96px, so few columns spread out and cells have room for text; one horizontal scrollbar
>   only when the columns don't fit; the first column and the header row stay fixed; the page
>   itself never scrolls (the one scroll area stays).
> - **Busmatrix cells name the roles as text** („Auftraggeber, Warenempfänger“), never counts; no
>   second tone.
> - **Datenhoheitsmatrix: one column per Stammdaten object** (about 15) instead of one per data
>   group. The object cell shows the strongest marker over its groups (F if the system leads any
>   group, else K, else K–/K! as today's legend). A small chevron in the object's heading expands
>   it into its data groups with a second heading line (the landscape's collapse pattern);
>   „Alle aufklappen / Alle zuklappen“ beside „Filter“; a search or filter that matches a group
>   expands its object; the expanded set is a per-user preference. In the transposed orientation
>   (objects as rows) the same chevron sits in the row heading.
> - **Orientation:** the longer list goes down automatically; the switch „Zeilen: …“ stays only
>   where both lists can be long (Datenhoheit, „Prozesse × Systeme“), not on the Busmatrix.
> - **Row heading:** the name in bold; a small grey technical id only in Expert mode. File links
>   and "N fields · M with a meaning" move off the matrix (they are on the record page).
> - No new token, colour or shape; existing chips and legend.

- **Columns.** The table is `table-fixed` at the full width; the first column is as wide as its
  longest name needs (IBM Plex advances, `textWidth`), between 160 and 320px, longer names wrap;
  every other column shares the rest equally and never gets narrower than 90px ("about 96px":
  90px lets the demo company's 15 objects share a 1920px window without a scrollbar;
  each column is as wide as its heading needs, at least 96px, see below), so the table scrolls
  sideways exactly when the columns do not fit. The Datenhoheitsmatrix's „gepflegt von“
  (objects as rows) is a text column of 220px, since a folded object names all its groups'
  departments. Cells are centred under their centred headings (the Busmatrix's role text too).
- **Headings.** Two lines at most with an ellipsis after them (the full name in the tooltip and,
  whole, in the DOM); German words broke with hyphens (below: only between words now).
  The header row sticks to the top as a whole.
  What a heading has no room for stays in its tooltip and screen-reader text (a
  system's „in 3 Prozessen · lokal“, a process's department and totals, a data column's „gepflegt
  von …“). A row heading of „Prozesse × Systeme“ is the name (and the id in Expert mode); its
  totals move into its tooltip and screen-reader text, as the column headings' do.
- **Objects.** The fold is derived in `packages/views` (`foldMasterDataMatrix`), never recomputed
  in the web: a collapsed object's cell per system is the strongest kind in legend order (F, K,
  K~, K!), with the leading elements, consumers and interfaces of all its rows; its departments,
  findings and finding chip are those of all its groups. An expanded object shows, as the matrix
  did before, its own row (the consumers of the object as a whole) and its groups; with the
  objects as columns its heading spans its groups on the first heading line, and its own consumers
  get a first column „ganzes Objekt“ only when there are any. A search that matches a group but not
  its object expands the object on the matching groups; collapsing it by hand holds until the
  search changes. The expanded set is kept per user in this browser (`c4v.matrixExpanded.
  dataOwnership.<user>`), like the switch. The default orientation counts the objects (as they
  show collapsed), so expanding never turns the matrix; on the demo company the 31 systems go down
  and the 15 objects are the columns.
- **The Busmatrix.** No switch: the longer list goes down (the records when both are as long). The
  roles are 13px text in one tone; one that comes through the header's field says so in its
  tooltip and screen-reader text („über den Kopf …“). The page header's export still adds each
  record's „Felder“ and „mit Bedeutung“.
- **Exports** (CSV, Excel) stay at group level, every group, whatever is expanded.

- **Breaks.** A column heading breaks only between its words: at a space, or after a hyphen
  written in the name when a letter follows („Kontakt-“ „und“, „E-“ „Rechnungs-“ „Eingang“);
  never with an automatic hyphen (`hyphens: manual`) and never inside a word. Each word is an
  inline block, so the ellipsis of a name that needs a third line stands after its last whole
  word.
- **Columns.** Each column is at least as wide as its heading needs, measured with the IBM Plex
  text widths of `packages/views` (never the DOM): its longest word, the chevron with the first
  word, and the width that wraps the name into two lines (up to 240px of text; every heading of
  the demo company fits), and at least 96px. The columns share the table's room as equally as
  these minimums allow (a column whose minimum is above the equal share keeps it); the room is
  the scroller's width, read when it mounts or resizes. When the minimums do not fit, the table
  scrolls sideways: on the demo company the Datenhoheitsmatrix at 1920×1080 and „Prozesse ×
  Systeme“ at both sizes; the README's picture of the leading systems is taken 2080px wide so
  that it still ends on a whole column.
- **Chevron.** An object's chevron stands inline before its name, on its first line and centred
  on it; the finding chip stays below the name.

- **Order.** When the columns do not fit, they give up room in this order, each only as far as
  needed: (1) the heading cells' horizontal padding, 2px at a time from 8px down to 4px a side;
  (2) the first column, down to its longest name (with its chevron or chip) on one line, an
  Expert's id cut with „…“ and shown in full on hover; (3) the two-line fit, back to each
  heading's longest word, the widest headings first (a name that then needs a third line ends in
  „…“ after its last whole word, the full name on hover). A word never breaks; the 96px minimum
  stays.
- **Real overflow.** When even all three do not fit, the table scrolls sideways at the unshrunk
  widths (the look): steps 1 and 2 would only narrow the columns, step 3 would cut names, and
  none spares the scrollbar. On the demo company that is
  „Prozesse × Systeme“ at every size and the Datenhoheitsmatrix at 1920×1080; at 2000×975 with the
  menu folded the Datenhoheitsmatrix now fits (the padding gives).
- **Width changes.** The plan follows the scroller's width: a window resize and folding or opening
  the menu recompute it.

### The data model diagram

Built from approved parts (the Datenhoheitsmatrix, the centred system context
layout, the focus presentation, „Alles einpassen“, „Einfärben nach“); no new token or colour
([design rules](../design/README.md#matrices-and-the-data-model-diagram)). The
diagram is derived from the model ([ADR-0015](../adr/0015-derived-views.md)), from the derived
business model (`semanticModel`), never declared.

> The Datenmodell tab gets „Diagramm | Busmatrix“, the diagram is the default. Overview: records
> (Bewegungsdaten) grouped by the area whose process writes them, the Stammdaten around them,
> arrows labelled with the role („Auftraggeber“, „Material“), header and lines kept together;
> colouring by leading system through „Einfärben nach“. A click on a record opens its star view,
> centred on it like a system context: the record with its KPIs in the middle, its Stammdaten
> around it with their roles. „Präsentieren“ is the existing full-screen focus presentation with
> „Alles einpassen“. Links: the KPI page („Im Datenmodell zeigen“), each record page, the
> „Berichtswesen“ block on Überblick.

What this means (the derived view and its SVG export, the rendering and the web):
- **The tab.** „Diagramm | Busmatrix“ (en "Diagram | Bus matrix"), each its own route; the
  Busmatrix is today's panel with the matrices' layout.
- **Overview.** A node per record and per Stammdaten object it reaches; the records grouped by the
  department whose steps write them most often (see "Area" below), records without a writer in a
  group of their own; a reference is an arrow labelled with its role, a header and its lines stay together;
  „Einfärben nach“ colours by leading system (a Stammdaten group's leading system, a record's
  origin) with the colour profiles ([ADR-0039](../adr/0039-colour-profiles-are-app-settings.md)).
- **Star view.** A record click opens the star of that record, laid out like a centred system
  context; back returns to the overview. The record with its KPIs in the middle, its dimensions
  around it with their roles, its header and related records as links.
- **Präsentieren** and **„Alles einpassen“** are the existing focus presentation and fit control;
  the export menu (SVG, PNG, PDF) is the other views'. The CLI writes the SVG with `c4visual
  export data-model` (`--focus <record>` for a star).
- **Links.** The KPI page's „Im Datenmodell zeigen“ opens the star of the KPI's record, each
  record page's the star of that record, the „Berichtswesen“ block on Überblick the overview; the
  command palette lists them.
- **Modes.** The Datenmodell tab shows in KeyUser and Expert mode; Management
  reaches the diagram through the KPI page and Überblick links, in business words.

How the derived view reads the words (`packages/views/notes/data-model.md`):
- **Area.** A record's group is the department whose process steps write its topmost header most
  often; a tie goes to the first of them by process key and step order, and records that no step
  writes stand in „Ohne Prozess“ ("No process"). The tie-break follows the
  stable keys, and grouping by the writing area keeps, for example, the demo company's
  Ausgangsrechnung under Auftragsabwicklung, whose processes write most of them, not under
  Service, whose spare-parts process writes one invoice.
- **Header and lines** are adjacent cards in one group, joined by a line to the header, not
  nested: every record keeps its own card and lines (*following the "nested
  or adjacent, decide"*).
- **Roles.** In the overview each field that references Stammdaten is an arrow from the record or
  Stammdaten object that holds it, one arrow per pair with the roles joined by ", "; a line's roles
  through its header's fields are the header's arrows. In the star each Stammdaten object the
  record reaches has one arrow with every role path (`Rechnungsempfänger → Branche`, as the bus
  matrix), the header's fields included; a parent-child step back into the same object is its
  hierarchy, not a further role. The labels show in every mode: the roles are what the diagram is
  about.
- **Werk, Gesellschaft and time** are columns of the Busmatrix, not cards: they are no Stammdaten
  objects.
- **The record's KPIs** are cards inside the record's card in the star (the parts look of a
  system's card).
- **„Einfärben nach“ Führendes System** names each card's system on its value line (a record's
  origin, a line's header's; a Stammdaten object's leading system, „gemischt“ when its groups
  differ). The systems have no rank, so „Standard“ draws plain cards; a colour profile gives each
  system a palette colour (*following ADR-0039 "every other value a plain card"
  and "no new token or colour"*). *Since 2026-11-30 „Standard“ colours each card by its
  system's kind ([System colourings by system
  kind](#system-colourings-by-system-kind)).*

How the web reads the words (`apps/web/notes/stammdaten-fields-and-records.md`):
- **Routes.** One route with a search: `?view=busMatrix` is the Busmatrix, no `view` the diagram,
  `?focus=<record>` a star, `?colorBy=leadingSystem` or `?colorBy=standard` the colouring (none:
  Führendes System, see [Views start coloured](#views-start-coloured)); so each picture is its own
  address and Back returns from a star to the overview. The page fills the window only for the Busmatrix; the
  diagram is a canvas on the scrolling page, as every diagram.
- **The switch** „Diagramm | Busmatrix“ is the existing segmented control in the page header's
  actions, beside „Exportieren“ and „Präsentieren“, as Objekt | Matrix on the Datenhoheit tab.
- **Clicks.** A click on a record opens its star (the open button shows on record cards); a click
  on a Stammdaten object, a KPI or an area shows its details beside the diagram, as on the
  landscape. In the star the page title is the record's name under the breadcrumb „Datenmodell ›
  <record>“, the landscape's breadcrumb look.
- **The grain.** A record's card names its grain under its name, in place of the kind („Eine Zeile
  je Rechnungsposition“): the meta line of an element card, 44px high as a card with a meta line,
  up to 320px wide so the demo company's grains show whole (*following the   "record nodes (name, grain line, KPI list)" and the existing card look; no new shape*).
- **Colour profiles.** Administration · Farben lists the data model's systems as a property of its
  own, „Führendes System (Datenmodell)“, so a profile can colour them (ADR-0039); the profile
  select beside „Einfärben nach“ is the landscape's.
- **Links** „Im Datenmodell zeigen“ are text links in the KPI page's and record page's header and
  under the tiles of „Berichtswesen“; a KPI computed by a formula opens the star of its first
  record by key (*following the plain reading of "the star of the KPI's
  fact"*). The palette lists „Datenmodell“ (the diagram) and „Busmatrix“.

## Datenquellen und DWH

*Where does the business data physically live, and how does it reach the reports?* The
[design rules](../design/README.md#datenquellen-und-dwh) name the part each look reuses. No
token, colour or shape is added; tables follow the matrices' full-width layout. What the screens show is derived from
the model ([ADR-0015](../adr/0015-derived-views.md)), every label exists in German and English
([ADR-0011](../adr/0011-i18n-de-en.md)), and physical names and DSL paths show only in Expert
mode: Management sees business words.

1. **Architektur › „Datenquellen“**, the tab after „Schnittstellen“: a full-width table
   list in the Schnittstellen table's look with the filter „Quellsysteme | DWH“, defaulting to
   „Quellsysteme“. Quellsysteme: Tabelle · System / Schema (the schema as a muted second line) ·
   Bildet ab · Spalten · Geladen in · Befunde · DSL-Pfad. DWH: Tabelle · System / Schema ·
   **Rolle** (Fakt, Dimension, Datum) · Bildet ab · Lädt aus · **dbt-Modell** · Befunde ·
   DSL-Pfad. The header carries **„Tabellenliste herunterladen (.xlsx)“** (the schema import's
   template, filled from the open ref), „Aus Tabelle übernehmen“ (the import entry) and
   „Exportieren“.
2. **A table page**, laid out like a record page: breadcrumb „Architektur ·
   Datenquellen · DWH-Tabelle“, the physical name as title with its key, a definition list
   (System, Datenbank / Schema, Rolle, Bildet ab, Körnung, Lädt aus, **„Geladen über“**: the
   interface that carries the load and its rhythm, **„Verknüpft mit“**: the joins with table, key
   column and role, dbt-Modell, Kennzahlen, Hinweise), the Prüfergebnis, and a full-width
   „Spalten“ table: Spalte · Datentyp · Schlüssel · Verweis auf · Bildet ab · Lädt aus · Hinweise
   · DSL-Pfad.
3. **„Gespeichert in“** in the field tables of Stammdaten and Bewegungsdaten, after
   „Verweis auf“: **one line per system**, „System · TABELLE.SPALTE“, **the leading (or origin)
   system first**; a `references` column is not storage and not listed. The field tables are
   drawn full width with fixed column shares, long ids wrapping after a dot. A
   **„Tabellen“** section on each system page: its schemas with their tables (what each maps, the
   number of columns), where they load into, and „In Datenquellen zeigen“.
4. **„Woher kommt die Zahl?“** gains two rows between „Erfasst in“ and „Gezeigt in“:
   **„Gespeichert in“** (the source column with its system and type) and **„Im DWH“** (the DWH
   table and column, the load it comes through, the table's caveat). Management reads them in
   business words: „im ERP“, „aus dem DWH der Berichtsplattform (BI), geladen aus dem ERP“. No
   connector is drawn between the rows.
5. **„Was hängt an diesem System?“**: a full-width panel below the element card (in
   Expert mode beside the catalog tree), its count line the **compare line** „Verglichen mit Soll
   2027: 32 von 33 umgezogen, 1 bleibt“, and a full-width **table** Art · Element · Abteilung ·
   Status. Art is Bericht, Kennzahl, Prozessschritt, Rolle, eingehende Schnittstelle or
   DWH-Tabelle. What stays on the platform comes first, highlighted, with the status „bleibt auf
   dieser Plattform“; the moved items follow in a collapsed group „32 umgezogene anzeigen“
   (expanded „32 umgezogene ausblenden“), one row each with „im Szenario umgezogen“. Management
   sees business words and no ids.
6. **Überblick**: **two more „Berichtswesen“ tiles**, „Bis zur Quelle belegt“ (the
   share of KPIs whose origin reaches a source column, with „n von m Kennzahlen“) and „Auf
   Plattform mit Vertragsende“ (the number of reports on a platform whose contract ends, with the
   platform and the date); under the contract-end hint of „Betrieb und Portfolio“ a link „Was
   hängt an diesem System?“ with a count line.
7. **The dbt download**: in the Exportieren menu, for Experts, a section „dbt für das
   DWH-System“ with the ref's DWH systems as **radio items** and „dbt-Datei (_c4visual.yml)“.
   The section stands in every Exportieren menu
   that offers the AI context pack, after it, and only when the open ref has a DWH system (a
   system that holds a table loading from another); a system's item reads „System › Container“
   when all its DWH tables lie in one container, else the system's name; the first system is
   chosen; the file downloads as `_c4visual.yml` with the default prefixes in the UI language,
   the bytes of `c4visual export dbt --system <id>` for that ref and language.


### The lineage diagram

The diagram has a report focus and a KPI focus, in Expert and Management mode and in
„Präsentieren“.

8. **„Herkunft der Zahlen“** a page of its own under Kennzahlen, opened from a report or a KPI: four lanes
   left to right, **Quelltabellen → DWH-Tabellen → Kennzahlen → Berichte**, in the data-model
   diagram's look with „Einfärben nach“ and the colour profiles; edges „geladen in“ (labelled
   with the interface and its rhythm, a dashed „ohne Schnittstelle“ edge when no interface carries
   the load), „Grundlage für“ (labelled with the columns, physical names in Expert mode, business
   words in Management mode) and „gezeigt in“; findings as warning badges on the card. A traced KPI
   reads „bis zur Quelle belegt“. **KPIs not yet traced to a source collapse into one grey card**,
   „n Kennzahlen noch nicht bis zur Quelle belegt“ with their names on its second line (the full
   list on hover), that expands on click and whose open button leads to the coverage report behind
   the „Bis zur Quelle belegt“ tile. The diagram draws what the model derives.

### The coverage report

The report shows in Expert and Management mode and opens filtered from the lineage diagram's
grey card.

9. **Kennzahlen › „Herkunft“**, a third tab after „Kennzahlen | Berichte“, titled „Herkunft der
   Kennzahlen“, in every mode on a ref with physical tables: a full-width table of every KPI in
   the KPI catalogue's look, Kennzahl · Abteilung · Berichte · Bis zur Quelle belegt · Gespeichert
   in. „Bis zur Quelle belegt“ reads „ja“ as plain text and „nein“ in the neutral state chip. A
   traced KPI's „Gespeichert in“ names its source columns (Expert „ERP · RECHNUNGSPOS.NETTO“, other
   modes the system only); an untraced KPI's names the reason in grey with links („Nettowert
   (Auftragsposition) in keiner Quelltabelle“, „berechnet aus der nicht belegten Kennzahl
   Bestandswert“, „ohne Daten“). Untraced KPIs come first; the count line reads „15 von 19
   Kennzahlen bis zur Quelle belegt“; the filter row holds the search field, the Filter button
   (Abteilung, Bericht) and „Alle | Belegt | Nicht belegt“. The „Bis zur Quelle belegt“ tile opens
   it on „Nicht belegt“, the lineage diagram's grey card on „Nicht belegt“ and its report.

**The report as built.** The rows are `deriveMeasureCoverage` of `packages/views` (beside the KPI catalogue, with
its CSV and Excel download under the formula guard), which wraps the physical model's coverage and the KPIs'
physical origin and derives no coverage of its own. A traced record count names its source
tables („LVS · LIEFERUNG“), a traced formula its operands' sources, each once, per system in the
order they first appear; a `from` that names nothing and a formula without operands read „ohne
Daten“. The search, Abteilung and Bericht narrow both the rows and the count line, the segment
only the rows; the Filter popover's reset leaves the segment. A reason's record links to its page in every mode, Bewegungsdaten in Management mode too, (elsewhere a record stays plain text in Management mode). The command palette
does not list „Herkunft“. Opened by its address on a ref without physical tables, the page lists
every KPI as „nein“.

**What the lineage diagram derives.** The view wraps the physical layer of the business model
and the join paths and declares nothing. A KPI is traced when it reaches a source column
(the coverage of the „Bis zur Quelle belegt“ tile); a traced KPI reads the DWH columns of its
`from` field (a formula its operands', so Deckungsbeitrag reads NET_AMOUNT and COST_AMOUNT), the
date dimension of its `time` and the dimension tables of its breakdowns, each through a derivable
join of the DWH layer from a table that stores its data. So the demo's Nettoumsatz also reads
DIM_MATERIAL („Sparte“) and DIM_COMPANY („Gesellschaft“). The source
tables are those the drawn DWH tables load from and the tables that feed a KPI directly. A value
stored only at the source links to the source column. A record count without a DWH table links
to its source table. An untraced focus KPI is its own card without tables. The DWH tables stand in the order the KPIs read them
(value, time, breakdowns), the source tables beside the first table they load. The Management
names are what a table holds and where, „<Daten> · <System>“ for a source table and „<Daten> · DWH“ for a DWH table („Kalender“
for the date dimension, „Gesellschaften“ or „Werke“ for an org table), the grain line the record's
grain or „Eine Zeile je <Daten>“ („… und Zeitraum“ with validity columns). The lanes are laid out
without ELK, as the capability map's columns: the four stages are fixed columns, so the layout is
arithmetic and deterministic. `c4visual export lineage --measure <id> | --report <id>` writes the
SVG.

**The page and „Präsentieren“.** The page is `/r/$ref/kpis/<key>/lineage` under
Kennzahlen (the sidebar marks Kennzahlen, the breadcrumb leads to the report or KPI),
titled „Herkunft der Zahlen“ (report) or „Herkunft der Zahl“ (KPI) with its subtitle, „Exportieren“
(SVG, PNG, PDF) and „Präsentieren“ in the header, the diagram panel as on Datenmodell with
„Einfärben nach“ Standard | System (System when the URL names none, see
[Views start coloured](#views-start-coloured)) and the colour profile, and the hint „Klick auf eine Kennzahl:
ihre Herkunft · Klick auf eine Tabelle oder einen Bericht: Details“. „Herkunft als Diagramm“ is a
text link in the header of the KPI page (beside „Im Datenmodell zeigen“), the report page and a
table's page, in every mode, on a ref with physical tables; a table's link opens the lineage of the first KPI (by key) its
„Kennzahlen“ list. The grey card expands on a click on it or its chevron (`?untraced=expanded`),
each expanded KPI card has the chevron that collapses them again, and its open button leads to
„Herkunft der Kennzahlen“ on „Nicht belegt“, for a report focus also filtered to the report,
as the tile does. Tables show the attribute group's table glyph; the legend lists Tabelle, Kennzahl,
Bericht, the grey card as „nicht bis zur Quelle belegt“ and the dashed „ohne Schnittstelle“, and
the systems in the order they are drawn. A lineage card
may be as wide as a record card with a grain, so the report card names „Monatsbericht
Geschäftsführung“ whole. The canvas starts at most at zoom 1 and never below 0.8; a window too
narrow for the four lanes starts at the first lane from which the rest fits, never right of the
focus's lane (the source tables are then a pan to the left); „Präsentieren“ and „Alles einpassen“
show the whole drawing. The exports draw neither chevron nor open button, as a collapsed landscape
group's export does not.

**The editor's live preview and element details for schemas, tables and columns.** *Following the editor preview's rule „No new view types“
(apps/web/notes/editor.md), the pattern above and the words of points 1 to 3:* a schema
previews the system context of the system or container its `system` names, with that part
selected; a table its schema's, a column its table's (the company landscape while the schema's
system does not resolve). The element details under the preview and in the element panel list a
schema's System, Physischer Name, Datenbank, Dialekt (the one in effect), Landet in, Tabellen and
Hinweise; a table's Schema, Physischer Name, Rolle, Tabellenart, Bildet ab, Lädt aus, dbt-Modell,
Spalten and Hinweise, with the tables it is Geladen in under Nutzung; a column's Tabelle,
Physischer Name, Schlüsselspalte, Surrogatschlüssel („ja“), Datentyp, Bildet ab (the field its
path ends at), Verweis auf, Gültigkeit and Hinweise, with the columns that point to it
(Verwiesen von) under Nutzung. „Gespeichert in“ for a field is the field tables'. Physical
names, the database, dialect, landing, datatype and dbt model are technical: Expert mode only.

**The new kinds everywhere.** The palette, element links, the proposal review and
the comparison's change list („Vergleichen mit“) handle schemas, tables and columns with their
kind's label („Schema“, „Tabelle“, „Spalte“), in the pattern above; no new look, token or
colour. The palette lists them in Expert mode only, found by
physical name, by id path (a search that is an entry's whole path, `erp_report`, ranks it first)
and a column also as „TABELLE.SPALTE“; the hints read „Schema · <System>“, „Tabelle · <System> /
<Schema>“ (point 1's „System / Schema“) and „Spalte in <Tabelle>“. *Following
point 3's „TABELLE.SPALTE“:* a column's name, wherever the app names an element outside its own
table (facts, findings, the review, the change list), carries its table: „RECHNUNGSKOPF.RECHNUNG_NR“;
a table's own column list keeps the bare names. Their links open the generic element page until
a table has point 2's page. In the review and the change list a column's `maps`
reads as one field path by the fields' names („Rechnungsempfänger → Branche“, Experts the DSL
text), a schema's landing as „BIDW.raw_erp“, its dialect and a table's org dimension by their
labels, and the schema's database, dialect and landing under the element details' labels. The
review and the change list show these values in Expert mode only. In Management and Key-User mode the review and the change list leave
out a schema's database, dialect and landing, a table's dbt model and a column's datatype, for an
added element as for a changed one; an element whose only changes are these keeps its block and
its chip without field lines; the DSL text stays as in every other review.
**The tables behind points 1 to 3 and 6.** The tables wrap the physical layer of the derived business
model and decide nothing of their own; the pages above show them.
The table list is sorted by physical name, then key, and its count line counts systems at system
level („5 Tabellen in 2 Systemen · 12 Spalten“, on „DWH“ „in 1 DWH“). „Befunde“ counts the
findings of the table and of its columns (C4V-SRC-016 is a column's): the list's chip is the
table page's Prüfergebnis. „Rolle“ is „Fakt“, „Dimension“, „Datum“ (`kind date`) or „Sonstige“ for
a DWH table that is neither; „Bildet ab“ names the data the table `holds`, else its org dimension
(„Werk“, „Gesellschaft“) or „Kalender“ for the date dimension. In the „Spalten“ table, „Lädt aus“
names a column of another system with that system („KUNDE.BRANCHE (Lagerverwaltung)“: two tables
can share a physical name), and a surrogate key or a `references` column of a DWH table reads
„Schlüssel des DWH“. „Gespeichert in“ shows one line per system, that system's columns joined
with commas („ERP · RECHNUNGSKOPF.RECHNUNG_NR, RECHNUNGSPOS.RECHNUNG_NR“), in the derived model's
order: the leading (or origin) system first. The loads table lists each load (from → into) with
the data it carries, the interfaces that cover it and their rhythm; what no interface carries is
C4V-SRC-005's finding. Of these only the table list downloads (CSV and Excel, with the formula guard, as the
tables): a cell holds one value, so System and Schema are two columns.

**The Datenquellen tab and the table page.** The tab
„Datenquellen“ and its palette entry show in Expert mode only (`/r/$ref/e/data-sources`, the list
`?side=dwh`, `?q=`, `?system=`, `?findings=`); a table's page is `/r/$ref/e/data-sources/$key`, and
a table's element page sends there (schemas and columns keep theirs). Opened by its address in
another mode, a page shows the same rows without the technical parts: the schema line, dbt model,
DSL path, the key after the title, Datenbank / Schema, the database technology after the system,
Datentyp, the source and „Im Editor öffnen“.
Management mode names a table in business words, as the lineage diagram's cards do (one helper,
`tableBusinessLabel` in `@c4visual/views`, for the Datenquellen list, the table page, „Was hängt an
diesem System?“ and the lineage diagram): what it holds, a middle dot and where,
„<Daten> · <System>“ for a source table („Ausgangsrechnung · ERP“), „<Daten> · DWH“ for a DWH table
(„Kundenstamm · DWH“), the date dimension „Kalender · DWH“, an org table „Werke“ or „Gesellschaften“
(„Kundenstamm · Lagerverwaltung (LVS)“ in de and en: one pattern for every table, the DWH too, as
„… im …“ reads wrong before a feminine or plural system name); a column by the field it maps (`columnBusinessName`, the
canonical end of `maps`, as „Bildet ab“: KUNDE_KEY reads „Rechnungsempfänger“). A table or column
that maps nothing keeps its physical name (a surrogate key, a table that holds nothing). The
model names its data in the singular, so the names are the data's names, as on the lineage diagram. In Management mode
the list is sorted by these names and its search finds a table by them too; a column of another
table („Verweis auf“, „Lädt aus“) reads „Rechnungsnummer · Ausgangsrechnung · ERP“ (the field
and the table, as „Bildet ab“ joins a field and its data), and a table named by its business name
gets no system after it (the name says it). The Datenquellen list and the table page keep the physical names in Expert and Key-User
modes (the lineage diagram and „Was hängt an diesem System?“ name tables in business words in
every mode except Expert, as before); the
downloads keep them in every mode (a download identifies the table).
The header button is the approved „Tabellenliste
herunterladen (.xlsx)“ („Vorlage herunterladen“ is the same file: the `.xlsx` import
template of the open ref, its sheet „Tabellen“ filled); the filter row is the search
field, the Filter button with „System“ and „Nur mit Befunden“, then „Quellsysteme | DWH“; switching
the list drops the system filter (the other list has other systems), „Filter zurücksetzen“ keeps
the list, and a narrowed count line reads „1 von 5 Tabellen in 1 System · 3 Spalten“. The table
page has no tabs; a row of its definition list shows only with a value. „Geladen über“ lists the
interfaces that cover the loads into the table with their trigger as the Schnittstellen table
writes it („Zeitgesteuert: nächtlich“), and „ohne Schnittstelle“ when a load carries data no
interface brings (C4V-SRC-005's reading); „Verknüpft mit“ lists the derivable join paths from the
table: the reached table, the first step's own columns and the role by its fields' names;
„Kennzahlen“ the KPIs whose origin reaches the table; „Körnung“ the grain of the
transaction data it holds; „Bildet ab“ adds a line's header („Rechnungsposition mit Kopf
Ausgangsrechnung“) and „Rolle“ the note „(hält Bewegungsdaten)“ or „(hält Stammdaten)“. In
„Spalten“ a column's name is plain text; in Expert mode „Datenbank / Schema“ links the schema's page, „Verweis auf“ and „Lädt aus“ open the other
table's page, „Bildet ab“ links the field and its data, and „Lädt aus“ names a column of another
system with its system.

**„Gespeichert in“ and the system page's „Tabellen“.** The field tables
show „Gespeichert in“ after „Verweis auf“ on every ref that declares a physical table (a ref without
one keeps the columns), on the Stammdaten object pages and the record pages, with an empty cell
for a field nothing stores. Expert mode reads lines „System · TABELLE.SPALTE“ (a
system's columns joined with commas, the leading or origin system first); the system links its
element page, each column its table's page (shown in Expert mode). Key-User and
Management mode read the systems only („CRM“, „Berichtsplattform (BI)“), no physical name. The
field tables are `table-fixed` with these shares in Expert mode (Feld 15 %, Typ 9 %,
Schlüssel 8.7 %, Verweis auf 10 %, Gespeichert in 16.1 %, Werte 6 %, Bedeutung 9.1 %, DSL-Pfad
15.6 %, Quelle 10.5 %) and proportional shares in the other modes and without the column; the DSL
path wraps after its dots and the source after its slashes and dots; below 960px (Expert) or 760px
the panel scrolls the table, as before. „Tabellen“ stands on a system's page (not in the side panel
beside a diagram) after „Nutzung“, in Expert mode only (it names physical tables only). One row per
schema whose tables lie in the system at system level, named by the system or container the schema
names, its first line „Datenbank · Schema“; one line per table „TABELLE · Bildet ab · n Spalten“
(an org table reads „Werk“ or „Gesellschaft“, the date dimension „Kalender“, as in the Datenquellen
list); „Geladen in“ the tables any of them loads into, each with its system; „In Datenquellen
zeigen“ opens the list filtered to the system (on „DWH“ when all its tables are DWH tables).
Key-User mode shows the systems only in
„Gespeichert in“, no physical lines („System · TABELLE.SPALTE“), as built; the rule "Who sees
and does what" row says so now.

**„Woher kommt die Zahl?“ down to the column and „Bis zur Quelle belegt“.**
The rows
„Gespeichert in“ and „Im DWH“ stand between „Erfasst in“ and „Gezeigt in“ for a KPI on data, on
every ref that declares a physical table (a ref without one keeps the chain, as the field
tables); a formula keeps „Berechnet aus“ (each operand's page has its own chain). „Gespeichert in“
lists the source columns that store the KPI's field, the leading or origin system first, „Im DWH“
the DWH columns; a KPI that counts whole records reads the tables that store its data. In Expert
mode each line reads: the column as „TABELLE.SPALTE“ (a link to its table's page), the
container its schema names when that is not the system itself („ERP-Datenbank“, „DWH“), the
system, on „Gespeichert in“ the datatype, then the column's DSL path; each DWH line is followed by
„geladen aus <source columns> über <interfaces> · <rhythm>“ (the source columns its value comes
from, `ColumnLineage.origins`; the interfaces that carry the loads between systems on its way, by
key; a schedule's own words, another trigger by its label) with „ohne Schnittstelle“ when a load
on the way carries data no interface brings (C4V-SRC-005's reading), then the caveats of its table
and of its column. Every other mode reads business words without a physical name, Key-User mode
as Management (the field tables' rule): „im ERP“, „aus dem DWH der Berichtsplattform (BI), geladen aus dem
ERP“; „geladen aus dem …“ names only source systems other than the DWH's, so a DWH inside the
source system reads „aus dem DWH im ERP“ (the golden example; „der“ only fits a feminine
name such as the demo's Berichtsplattform, so the neutral „im“ is used when nothing else is named). A row with nothing
reads „in keiner Quelltabelle“ or „in keiner DWH-Tabelle“. The tile „Bis zur Quelle belegt“
follows „Mit Daten verknüpft“ on every ref that declares a physical table, in every mode, with the
share and „n von m Kennzahlen“ of the physical model's coverage (the Datenquellen tab's coverage line; the
demo company: 15 von 19), and opens the KPI catalogue as its neighbour does (the Datenquellen tab is
Expert-only). The coverage report is the target of this tile and of the lineage diagram's grey
card; it opens on „Nicht belegt“.

**„Was hängt an diesem System?“, its tile and the Überblick link.** The panel stands
below the element card of every system page (`kind system`, external ones too), in every mode,
`#dependents`; its rows are `dependentsOf` of the ref shown in the table's order Bericht, lokaler
Bericht, Kennzahl, Prozessschritt, Rolle, eingehende Schnittstelle, DWH-Tabelle (each kind in
`dependentsOf`'s order). The marks come from `compareDependents(ref shown, compared ref)` only while the
page's `compare` names a scenario („im Szenario umgezogen“); a snapshot or `main` compared
leaves the list unmarked, and without marks the table has no Status column (shares 18/52/30). The
count line is then „Verglichen mit scenario/soll-2027: 50 von 51 umgezogen, 1 bleibt“ (the ref's
name, as the comparison chip names it; „, n entfernt“ when the scenario drops a dependent without a
replacement, those rows in the same group with „im Szenario entfernt“ and the group „n
umgezogene und m entfernte anzeigen“), else „51 abhängige Elemente“. **„Vergleichen mit“** is a
secondary button at the panel header's end (the Schnittstellen panel's action place) with the
side list's choice items: „Kein Vergleich“ and the scenarios other than the ref shown; picking
sets or clears the page's `compare` (so the top bar's chip shows the comparison, as everywhere).
Without the picker, `main` could not be compared with a scenario from the UI (the ref switcher
compares snapshots only, the side list's picker lives on a compared ref). Abteilung: the owner of a report, KPI, role and a step's process, an
interface's `owner`, for a DWH table the owner of the system it lies in (the demo's BI is
Controlling's). Element: a step's name links its
journey with the system's steps highlighted (`?system=`), „· Prozess“ muted; a report „· n
Kennzahlen“, a local report „· über <Schnittstellen> · n Kennzahlen“, an interface „· von
<Quelle>“ (a middleware „von … an …“); a DWH table in Expert mode „TABELLE · Rolle · Bildet ab,
geladen aus dem <Systeme>“, elsewhere the lineage diagram's business name („Kundenstamm · DWH ·
geladen aus dem CRM“); Expert ids in Plex Mono, wrapping after „:“ and „.“. The demo's BI
platform has 51 dependents on `main` (2 reports, 17 KPIs, 10 steps, 6 roles, 3 interfaces, 13 DWH
tables), Soll 2027 moves 50 and DIM_CUSTOMER stays. **Überblick:**
under each contract-end hint (C4V-VAL-009) of a system the link „Was hängt an diesem System?“ to
`#dependents` with the count line of its reports (local ones included), KPIs and steps, the kinds
that are not zero („2 Berichte, 17 Kennzahlen, 10 Prozessschritte“; none of them: „n abhängige
Elemente“). The tile „Auf Plattform mit Vertragsende“ follows „Bis zur Quelle belegt“ in every
mode when `contractEndReports` counts a report: its number, „Berichte auf <Plattform>,
Vertrag bis <Datum>“ and a link to that platform's section; with several platforms „Berichte auf
n Plattformen mit Vertragsende“ and a link to the report inventory. It counts every valid
`contract_end` (the model's rule, no clock), so the golden example's ERP report counts too; the tile
shows no scenario.

## The DSL editor: colouring, full screen, Bausteine

The token roles are in the [design reference](../design/README.md).

- **C4V colouring** from the language server's semantic tokens over the Monarch first pass:
  declaration keywords `code-keyword`; literals (strings, text blocks, fixed values, numbers)
  `code-string`; references by family (systems, organisation and processes
  `palette-teal-border`, data and KPIs `palette-pink-border`, schemas, tables and columns
  `palette-indigo-border`); attribute keywords and operators `text-3`; declared ids semibold;
  comments italic `text-muted`; an unresolved reference `text` with the error underline. IBM
  Plex Mono SemiBold and Italic are bundled (ADR-0019). The cursor line's shade is lightened so
  every colour keeps 4.5:1 on it.
- **Full screen** („Vollbild“, Umschalt+Alt+V, Esc leaves): no app shell; a slim header with the
  file, the working copy's counts, „Vollbild verlassen (Esc)“ and the save actions; files, editor,
  a 640 px preview and „Diagnosen“ fill the window.
- **„Bausteine | Elemente“:** a 288 px panel between files and editor at 1920; at 1280 a 48 px
  rail that, opened, takes the file list's column. „Bausteine“ lists the declarations in seven
  groups, those that fit the cursor active, a hover card with the template; „Elemente“ searches
  elements, what fits the cursor first, a click inserts the id or path. Every declaration has a
  snippet: the templates and the place of a position are
  `@c4visual/dsl/templates`, shared with the completion; the panel is there while a file can be
  edited and not in full screen.
- **Validation in the status line:** „1 Fehler · 1 Warnung · 2 Hinweise“ with ↑ ↓ (Umschalt+F8,
  F8) and a mark beside the line number.

## Default colours and colour profiles everywhere


- **„Standard“ has default colours** for the well-known properties, palette colours only:
  Lebenszyklus Geplant blue, Aktiv green, Auslaufend amber, Abgekündigt grey; Kritikalität
  Niedrig green, Mittel amber, Hoch orange, Kritisch red; Hosting (cool hues only) On-Premises
  blue, Private Cloud indigo, SaaS teal, Hybrid violet, Externer Betreiber pink; Strategie
  Beibehalten blue, Ausbauen green, Ablösen amber, Stilllegen red. An alias takes its value's
  colour. „gemischt“ and „nicht angegeben“ keep their neutral looks; the value stays written on
  every card. „Standard“ stays read-only.
- **A saved profile overrides value by value**; a value it leaves out falls back to Standard's
  default.
- **Every „Einfärben nach“ view uses the profile,** the Fähigkeitenlandkarte included (its
  property and systems' property colourings: tile tint and border, value line in the palette's
  text colour, filled legend swatches), with the „Farbprofil“ picker after „Einfärben nach“ once
  an admin has saved a profile.

## Views start coloured

Each
view with „Einfärben nach“ opens with a colouring instead of „Standard“.

- **Unternehmenslandschaft:** „Lebenszyklus“. **Datenmodell** diagram: „Führendes System“.
  **Herkunft der Zahlen** (lineage diagram): „System“. **Fähigkeitenlandkarte:** keeps
  „Abdeckung“.
- **The URL.** A link without `colorBy` shows the view's start colouring, so existing links open
  coloured. A choice the user makes stays in the URL as before; „Standard“ is an explicit value
  (`colorBy=standard`), so a link with it reopens uncoloured, and drill-downs, the breadcrumb, a
  record's star and a KPI's lineage keep it (*following the decision's "kept
  in the URL as an explicit value"*).
- **Comparison.** A comparison on the landscape („Vergleichen“, „Änderungen zeigen“) starts coloured
  by Lebenszyklus too; added cards keep the overlay's accent tint over the lifecycle tint, so a
  comparison picture can show both colour codes at once.
- **Colours** come from the active profile and Standard's defaults ([Default
  colours](#default-colours-and-colour-profiles-everywhere)); „Farbprofil“
  shows while a view is coloured. Präsentieren and the exports draw the page's colouring.
- Standard has no default colours for systems (the data model's and the lineage's values are
  system keys), so on those two diagrams the start colouring names each card's system on its
  value line and in the legend, while the tint comes only from a saved profile. *(Superseded the
  same day: [System colourings by system
  kind](#system-colourings-by-system-kind).)*

## System colourings by system kind

ADR-0039's update of
2026-11-30 records it.

- **In „Standard“ the system colourings colour a card by the kind of its system,** never one
  colour per system: the data model's „Führendes System“ and the lineage's „System“. The kinds are
  the landscape's levels as it draws a system: Ebene 4 · Geschäft (ERP and the business systems,
  a DWH or BI system on level 4 too), Ebene 3 · Betrieb (MES and operations), Shopfloor (OT),
  extern.
- **Four palette colours, none repeated:** Ebene 4 · Geschäft blue, Ebene 3 · Betrieb teal,
  Shopfloor (OT) green, extern grey. the landscape draws Ebene 4 and Ebene 3
  with the same white card and Shopfloor and extern only with a faint border or lane tint, so its
  looks taken literally would repeat and leave most cards white; the palette colours follow the
  hues those looks lean to (the business lanes' cool blue-grey, the OT lane's green, the neutral
  external column), and no new token is needed.
- **A saved profile overrides single systems;** the other systems keep their kind's colour.
  „gemischt“ and „nicht angegeben“ keep their neutral looks.
- **The legend** („Legende · Führendes System“, „Legende · System“) lists the kinds present, once
  each, in the landscape's order and with its labels; then each system a profile colours on its
  own, by name; then „gemischt“ and „nicht angegeben“. The cards keep naming their system on their
  value line.
- **Everywhere the page draws:** the canvas, Präsentieren, the web exports (SVG, PNG, PDF) and the
  CLI's pictures; Administration · Farben shows each system's kind colour as Standard's default.

## Element pages use the width


- **Header actions are the list pages' secondary buttons with an icon** („Im Datenmodell zeigen“,
  „Herkunft als Diagramm“, „In Datenquellen zeigen“, „Systemkontext“), right in the header beside
  the title; each icon is the sidebar icon of the section it opens. „Im Editor öffnen“ stays in
  „Quelle“.
- **Content + side rail** (Mein Bereich's layout): the element card has no width cap and fills the row; a
  360 px rail on its right holds the panels „Befunde“ (count chips, findings) and, in Expert mode,
  „Quelle“ (the file and „Im Editor öffnen“). Card (at least 640 px) and rail wrap: below a
  1016 px content column the rail sits under the card. The rail scrolls with the page.
- **„Befunde“ everywhere:** the record, table and Stammdaten pages' „Prüfergebnis“ is named
  „Befunde“ like the other element pages; full-width tables (Spalten, Felder, the
  Datenhoheitsmatrix, „Was hängt an diesem System?“) stay under card and rail.

## Roadmap views

Not built yet; see [roadmap.md](roadmap.md).

- OT network zones and conduits
- Org chart with system usage
- CRUD on data per process step: an unbuilt, unscheduled idea, separate from the step-count
  matrix above; see [roadmap Backlog](roadmap.md#ideas-for-later).

## Expert/editor review polish

The editor preview fills the row beside the source, with a collapsed legend, zoom controls and
a large view of the unsaved working copy. Rebase comparisons temporarily use its width; conflict
refresh dialogs use1100px/60dvh within the viewport. These reuse existing dialog/canvas controls
and the page-wheel rule. Element details and preview facts expose maintained HTTP(S) links in
protected new tabs; unsupported URL values stay literal text. Process department cards reuse the
existing scoped New process form, including an editable department's first process. Closed review
names, anchored comments and diagram readers use retained commits rather than deleted branches.
