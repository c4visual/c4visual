# Views

- **Data:** `useCompiled(ref)` reads `GET …/model` (model, `stepSequences`, `bpmnCoverage`) and
  then the diagnostics by the model's commit id, so both belong to one commit. The BPMN pane
  loads `ViewJourney.bpmnFile` with `useWorkspaceFile(commit, path)` (`GET …/files/:path`).
- **View worker** (`features/views/worker/`): `deriveAndLayout(input, request, { changes?,
  locale?, deriveOnly? })` (`derive.ts`) is the pure `deriveView` + `layoutView`; with
  `deriveOnly`, the derive-only request, only `deriveView` (no ELK run, no positions or
  `layout`, no `locale` needed); with `locale`, `layoutView`
  gets `labelText` (`label-text.ts`: the worker's own i18next on the `ui` resources, one instance
  per language), so tiles, edge labels, badges and summary cards are as wide as their text in the
  page's language; `handler.ts` is the worker's message handling (tests drive
  it directly), `view.worker.ts` wires it to the worker scope, `protocol.ts` types the messages:
  `load { commit, input }` once per commit (the worker keeps two), then
  `derive { id, commit, request, changes?, locale?, deriveOnly? }` → `graph` or `error { code }` (`ViewErrorCode`, `notLoaded`,
  `failed`). `client.ts`: `viewWorker().derive(compiled, request, { changes?, locale?, deriveOnly? }, signal?)` (a Vite module worker; without
  `Worker`, as in jsdom, the same function on the main thread); `ViewDeriveError.code`.
  The client hands the worker one request at a time and keeps the others waiting, in order:
 a request whose `signal` fired is dropped before the worker sees it; when it is the
  one being computed, the worker is terminated and a new one (which gets the commit again) takes
  the next request; a crashed worker fails only the request it computed. The promise rejects
  with the signal's reason. So the landscape of a large company, which takes seconds to lay out,
  never holds back the view asked for after it.
  The worker listens with `addEventListener`, never `self.onmessage`: elkjs' bundled build
  assigns `self.onmessage` inside a worker for its own `cmd` protocol.
- `useViewGraph(compiled, request, { gcTime?, changes?, deriveOnly? })`: TanStack Query keyed by
  commit, request and the UI language (never stale, previous graph kept while the next is derived;
  a language switch lays the view out again). Its `queryFn` passes the query's `signal` to
  the worker client: TanStack Query fires it when no page shows that view any more (the
  page left, the request changed), which gives the computation up. `deriveOnly` is the derive-only request
  for a page that reads the graph's data and draws none: the process editor reads only
  `view.data.journey` (tasks, badges, coverage), and each link or drawing change compiles a new
  working-copy commit, so a layout would be an ELK run nobody reads. Its key has `"data"` in place
  of the language, so a derive-only graph never reaches a page that draws it; the journey,
  landscape, Stammdaten and capability pages ask for the laid-out graph. `viewAudience` maps
  `keyuser` → `keyUser`.
- **BPMN panes follow their lanes (`lib/bpmn-pane.ts`):** the journey's Flow pane
  (400px before) and the process editor's diagram pane (480px) take `useBpmnPane`'s height: the
  drawing's box from its `<dc:Bounds>` and waypoints (`bpmnDrawingBox`), at the zoom it starts
  with (at most 1, at least `READABLE_ZOOM`, else what fits the pane's measured width), plus
  `OVERLAY_ROOM` (48px: the inset above the first task where a wide drawing starts, which also holds the task chips and data lines past the lanes; the example's Order-to-Cash keeps its 400px pane and the BpmnView baselines) and the pane's chrome (48px: padding and
  legend), never below the old height and never above the window less 24px, as a landscape
  canvas; the editor's pane (`fold`) also ends above the window's first fold (its top in
  the page measured once drawn), so its wheel and palette work without the page scrolling. A
  marked Flow pane (the comparison) keeps its own sizing.
  `test/bpmn-pane.test.ts` checks Order-to-Cash and „Artikel anlegen“ of the demo company.
- **While a view is computed:** `StateMessage` (step `view`) and the diagram panel show
  `ComputingStatus` (`view-frame.tsx`): "Ansicht wird berechnet …", and from the third second on
  the seconds it has taken (`explore.state.elapsed`, `aria-hidden`: a screen reader hears the
  sentence once). The landscape keeps its filters in reach: before the first view is there,
  `DiagramPanel graph={undefined} state={…}` shows its header row with filters and the existing
  expand/collapse-all choices above the status (both choices can change the URL without waiting
  for group counts). The same panel and toolbar remain mounted when the first graph completes or
  an error recovers, preserving an open filter popover, native select and keyboard focus.
  The comparison list stays beside model and view states in the same wrapping row.
  Afterwards the view before stays on screen (`keepPreviousData`) and
  `DiagramPanel computing={…}` puts the status at the right end of that header row (its value
  names the request, so the seconds start anew). While that graph is a placeholder, both global
  expand/collapse choices stay enabled: the old graph's counts cannot prevent cancelling the
  new request in the opposite direction. After a layout
  failure the same header and filter/collapse controls remain above the existing error message,
 so a changed filter or collapse mode can request a narrower view and recover. No
  synchronous derivation is used for recovery controls; model failures and the empty-install
  state still have no diagram panel. `landscape-computing.test.tsx` holds real derivation to
  prove the pending and failed-to-ready transitions keep the exact panel, popover, select and
  focus, then verifies that changing the filter still updates the URL and chip.
  The journey keeps a stand-in graph only for its own ref and process (a new commit, the
  language, the overlay); another process's or ref's graph counts as computing, so its
  `StateMessage` shows the status instead of a blank page, and `Journey` is keyed by ref and
  process, so its chosen step, open step-link form and sent line never carry over
  (`process-journey.test.tsx`, „the journey after a switch to another process or ref“).
  *Following the rule that looks are built from approved parts: the
  panel, its header row, the 13px hint text and the existing state sentence; no new control.*
- **Pages** follow the designs: landscape (KPI row at L0, grouping switch; L2/L3 switch Context /
  Modules / Containers (Experts) as on the Expert design; `drillDown` decides where opening an
  item leads: the L2 summary card of the Stammdaten a hub leads to the Datenhoheitsmatrix,
  `ViewTarget { view: "masterData" }` without `id`; it opens no element panel), journey (header chips, BPMN pane with `bpmnTasks` badges and findings, step
  details with finding cards, journey pane; a task selects its step and system, a system or
  interface highlights its tasks, and `scrollToHighlighted` pans the first highlighted task into
  view at the current zoom; processes without BPMN show a step list), Stammdaten (Object |
  Matrix, check result (Experts: the object's source and "Im Editor öffnen", as on the element
  panel), matrix with cell symbols F/K/K~/K! (L/C in English); the matrix comes from
  `deriveMasterDataMatrix` on the compiled model, so the matrix route lays out no map),
  capabilities
  (counts, colour-by switch with the capabilities' property keys).
- **Mein Bereich** (`features/my-area`, KeyUser design): header (roles, people from the roles'
  `count`, sites, `partOf`; "<core process> öffnen"), "Meine Prozesse" (the process list's
  `ProcessCard`, plus the steps that roles or lanes of other departments perform), "Wer nutzt was"
  (roles with their `uses` as chips, each target once in the order of its first statement,
  that stay inside the role card: names wrap at their spaces, a word wider than the card ends in an
  ellipsis, the `title` has the full name; the systems the department `owner`s), "Stammdaten,
  die wir pflegen"
  (groups, or objects without groups, whose `maintainedBy` names it; status: worst finding on the
  group or its object, C4V-MD-003 names the consumer, else the consumers it flows to). Long single
  words, each with its full name as `title`: the role name (`RoleHeading`) may run into
  the card's right padding as on the design ("Vertriebsinnendienst" at 1440px); only a heading that
  runs past the card's edge is cut (`useRunsPastParent` measures it, sets `data-cut`), because CSS
  draws an ellipsis where the lines break. The owned systems' line ends in an ellipsis at the
  panel. The Stammdaten table keeps its auto layout: `FitText` shows a cell in a
  `minmax(0,auto)` grid track (no minimum width) with an ellipsis, and a hidden copy capped at
  `FIT_WORD` (12em, above every word of the example, so those tables are laid out as before) sets
  the column's minimum; when the table would still be wider than the panel,
  `useCompactWhenWider` sets `data-compact` and caps at a third of the table (`@container`). And "Zu
  prüfen" (model's `departmentFindingFilter`, the rule of the API's `department` filter too:
  findings in `departments/<id>/`, about elements declared there or owned by the department, or
  about the maintained Stammdaten). Prose that has to be read in full breaks a word wider than its
  box instead (`break-words`, no ellipsis): a finding card's message, the `ProcessCard`'s
  name (also `min-w-0`), facts and step chain, and the foreign-step lines. A department select
  shows unless the session scope is exactly that one department; it names the departments in
  every mode (`departmentOptions` over the KeyUser labels, sorted by name in the UI locale),
  while the Expert heading keeps the key. The header has no process button: processes
  open from „Meine Prozesse“.
  The Stammdaten panel's "Pflege ändern" (see Guided edits) is its section edit mode.
  "Änderung vorschlagen" (`EditPanel`, see Guided edits) sits between "Zu prüfen" and
  "Meine Vorschläge" with the header's primary "Änderung vorschlagen" (it scrolls to the panel and
  focuses the chosen form), for `editPanelAccess`; it follows the page's department select (no
  second one) and starts afresh on another department or ref.
  "Meine Vorschläge" (`features/proposals/my-proposals-panel.tsx`, rules in
  `my-proposals.ts`; only for those who may propose, `createProposal`'s role, and not in
  Management mode): the viewer's latest own proposals and every older one with an open
  Rückfrage (`myProposalsQuery`: two lists with `createdBy` = the session's user id, the
  latest `MY_PROPOSALS_LIMIT` = 5 of every status and the open ones with `reviewState`
  `changes_requested`, every page of `PROPOSALS_PAGE_MAX`, `listEveryProposal`;
  `myProposalRows` joins them, newest number first), whatever the selected department.
  Each row is a link with the title, a line "<summary> · <time>" and the status chip
  (`myStatusChip`: the list's chips, an open one reads "in Prüfung bei der IT").
  The line is the list's Key-User line (`keyUserLine`, see "A row's line" under Prüfung):
  "Rückfrage von <Name>" at its time, what it changes, "übernommen · Stand <target>", the
  decline's reason, who withdrew it; a proposal with a commit of files reads the lines of its
  model diff there. Only a proposal without a change summary (its files change no
  element and no value scale, or its last commit of files predates change summaries) reads the
  list's facts "<Herkunft> ·
  <Abteilungen, Katalog>". The time is the Rückfrage's,
  else `relativeTime` of `updatedAt`. Neither the thread nor the proposal detail is read here:
  reading the detail marks it read (server-proposal-activity). Links: every row, open or closed, opens the
  proposal's review page at the current ref (`/r/$ref/review/proposals/<n>`, as the list's
  titles). "Alle in Prüfung" opens "Prüfung" with `scope=mine`
  (left out in Key-User mode, its default). Empty: "Sie haben noch keine Vorschläge gesendet.".
  The design's edit panel comes with the guided forms.
- **Architektur** (`features/catalog`): the Expert design's "Katalog" aside as a page: catalog
  groups (Organisation, Systeme, Externe Akteure, Stammdaten, Bewegungsdaten, Schnittstellen,
  Fähigkeiten, Shopfloor; catalog files only, no parts; actors in their own group, never among the
  systems, the maintainer's choice) and the departments with the elements of their
  folder and a local count; "Systeme" starts open. Elements link to `/r/$ref/e/$key`. In Expert mode the element
  page shows the same tree (`CatalogTreePanel` with `currentKey`) beside its details, as the design
  shows it beside the system context: the element's entry opens (a part counts as its system
  or object), its row has the `accent-tint` selection and `aria-current`, its parts are counted
  below it ("Module 4 · Container 2"); moving to another element opens that one's entry too. On a
  part's page (module, container, component, attribute group; parts have no row) the owning system
  or object row is marked weakly (`partOwnerOf`): `accent` text at normal weight, no tint,
  `aria-current="location"`, no parts line and no new rows. The headings "Katalog" and
  "Abteilungen" keep the tree's 20px line (`leading-5` on the `Label`, 32px and 40px high as on
  the design; checked in Chromium, light and dark).
  Before an element is chosen, the right column is the "Überblick" `Panel`: the hint line,
  the tree's count per catalog group and, per department, the number of its own elements (the
  department itself not counted, so the tree opens one row more) with the local count in
  `warning-text`, all in the tree's count style. Each is a button that reveals its entry in the
  tree (`CatalogTreePanel`'s `reveal` opens it and focuses its disclosure button, a new object
  per click). Then "Offene Befunde" (`SeverityCountChips` with `linkRef`: each chip links to
  `/r/$ref/diagnostics?severity=…`) and "Zu prüfen · n" (the C4V-LOC-001 targets,
  `catalogOverview`, by department, then name; each links to its element page, the heading to
  `/r/$ref/review/local`). Experts also see DSL paths (Plex Mono) of departments and of the
  elements to review. A row's text after its name (count, "· n lokal", "· Abteilung") is a
  `RowMeta` (`catalog-tree-panel.tsx`): the space before it is a text node of the row, outside
  the span, because jsdom's accessible name trims a span's own leading space; the DSL path gets
  the same text-node space (browsers add none for a margin) and `ml-[5px]`, together the old 8px
  gap. The tests match these rows by their full names.
- **Click-through on the landscape (the design in words:
  docs/design/README.md):**
  - **Collapsed groups in the URL** (`landscape-search.ts`): `collapsed` is parsed to `all`,
    `none` or a duplicate-free list of group ids without the `group:` prefix
    (`org:vertrieb,level:ot,external`; anything else is dropped). `collapsedRequest` turns it into
    the view request's `collapsed`: absent → `"auto"` (views: Management's overview at L0, Key
    users and Experts beyond 40 cards), `none` → `[]`. A chevron writes the groups the graph
    draws collapsed, with that one added or taken out (`toggledCollapsed`, `collapsedParam`:
    `none` for an empty list), so a toggle on the default or on `all` becomes an explicit list.
    "Alle aufklappen" / "Alle zuklappen" (`CollapseButtons`, text buttons at the right end of
    the filter row, shown while the graph has a `collapsible` group, each disabled when it would
    change nothing) write `none` / `all`. `collapsedSearch` carries the param through a
    drill-down, the breadcrumb and (with the rest of the search) the filters and the comparison;
    a grouping switch keeps `all` and `none` and, of a list, the groups the new grouping draws
    (`collapsedForGrouping`: `external` always, `level:ot` except by site, the other bands by
    ISA-95, departments and sites under their own grouping by the model's kind), and falls back
    to the default when none is left.
  - **Open button:** `openableItems(model, graph, { level, focus, parts })` (`drill-down.ts`)
    names the nodes and groups whose `deeperView` is defined: `drillDown`'s target when it lies
    below the view shown. None for a ghost, for an item with only its element page, for the view
    already shown (the focus department or site of its own L1), for the focus system of its L3
    (its context lies above; the sheet keeps "Systemkontext" among its bottom links) and for the
    focus system of its L2 without parts for the audience (`parts`: the page's `defaultParts`,
    asked of views' `systemPartsOf`). A double click and Enter still follow `drillDown`. The
    page passes the set as ViewCanvas's `openable` (memoized) and `onToggleGroup`.
  - **Breadcrumb:** `PageHeader` takes a `trail` in the eyebrow's place; `LandscapeHeader`
    renders a `nav` ("Pfad in der Landschaft") with an `ol` of links: Landschaft › focus (L1 or
    the L2 link) › "Module" / "Technik" at L3 (`explore.landscape.breadcrumb.*`), each keeping
    grouping, collapsed groups, comparison and filters; `activeOptions={{ exact: true }}` so only
    the page's own step is `aria-current`. L0 keeps the plain eyebrow.
  - **Details sheet (#449):** `DiagramPanel` takes `side` and renders it beside its frame, not
    inside it: always a fragment, the frame `section` then the side, so the page puts the panel
    in a wrapping row (`flex flex-wrap items-start gap-5`; the landscape, „Herkunft der Zahlen“
    and Datenmodell do) and the canvas is never remounted when a sheet opens or closes. The
    sheet's box is `SIDE_SHEET` (`views/ui/panel.tsx`): its own card, the comparison list's
    384px column, as tall as its content (no scroller of its own), `sticky top-3` while the page
    scrolls past the frame, below the frame where the row is too narrow for both. The canvas
    keeps its height (`canvasHeight`) and refits to its narrower width. Hidden while the page is
    presented. The landscape
    passes `ElementPanel` with `sheet` (`data-sheet`) and
    `action`: the primary button under the title that opens the selection's deeper view
    ("Systemkontext" when that is a system's context, else "Öffnen", `explore.landscape.open`),
    in which case the view link among the bottom buttons is left out and "Im Editor öffnen" is
    secondary (one primary per area). Escape inside the sheet and "Details schließen" close it
    and focus the card again (`closePanel`); Escape on the card clears the selection as before.
    The journey, Stammdaten and capability pages keep the panel beside their diagram.
  - **Hint:** `explore.landscape.hint`, "Klick: Details · Pfeil oder Doppelklick: öffnen", at
    every level.
- **Element panel:** selecting a node, group or edge shows the element panel beside the diagram
  (the canvas fits itself to its new width, without a remount, unless the user zoomed or panned:
  then the zoom and the centre stay); the element page shows the same content. A
  maintained `url` is the row "Link" under the description (`ExternalUrl`, `external-url.tsx`): only an absolute http or https URL becomes a link (new tab, `noopener noreferrer`);
  any other scheme, a relative or an invalid value stays literal text. Nothing fetches it.
  `DiagramPanel` sizes the canvas by `canvasHeight` and passes `minFitZoom` on. The landscape
  passes `READABLE_ZOOM` (0.8, at every level): it starts with readable cards and is panned, and
  the fit control „Alles einpassen“ shows the whole landscape and scrolls the canvas into the window (below).
- **Views at company size (docs/design/README.md "Views at company size"):** what the
  designs' small company never shows.
  - **KPI row** (`features/landscape/kpi-row.tsx`, `kpis.ts`): `landscapeKpis` lists the
    departments, processes and interfaces of a tile with the most findings first, then by key
    (`counted`). `shownNames` cuts a list: up to four names stay, from five on the first three
    (`KPI_NAMES`) and a count (texts `explore.landscape.kpi.shadowItMore`, `inProcessesMore`,
    `more`, with `{{number}}`, not `{{count}}`: no plural forms, the count is at least 2); the
    whole list is the meta line's `title` (`Kpi`'s `metaTitle`). Each tile is a link (`Kpi`'s
    `link`, a render function that gets the tile's box and content, `KpiTile`; `KpiLink` maps a
    `KpiTarget` to a route): systems to `/r/$ref/e`, interfaces to `/r/$ref/e/interfaces`, the
    manual ones with `?manual=true`, shadow IT to `/r/$ref/review/local`, Medienbrüche and OT
    direct access by `findingsTarget`: findings about one element lead where their card under
    "Auffälligkeiten" leads (`findingTarget`), findings about several to
    `/r/$ref/diagnostics?code=…` (exactly the findings the tile counts). A tile of findings that
    counts nothing is a plain `div`.
  - **Datenhoheitsmatrix** (`matrix-table.tsx`): the scroller (`[data-matrix-scroll]`) is
    `relative` (the cells' `sr-only` texts are absolutely placed and widened the page without
    it) and scrolls both ways; on the matrix route it takes the room the window leaves ([matrices-fit-the-window.md](matrices-fit-the-window.md), with the full
    width, the folding objects and the axis switch), in the object view it is at most `max(420px, 100dvh - 7rem)`
    high (`MATRIX_MAX_HEIGHT`). The header is
    `sticky top-0` as a whole, the first column `sticky left-0`: a sticky offset counts from the scroller's
    content box, so with its 18px side padding the column stays where it stands at rest, and its
    `::before` covers the padding strip (a pixel into the cell, against a seam at fractional
    device pixel ratios). The 8px above the header are the header cells' own padding, not the
    scroller's, so nothing shows above the frozen row. Borders are the cells'
    (`border-separate`, the header's line below it, each row's but the first above it): a
    collapsed row border does not move with a frozen cell. All of it keeps the resting table
    pixel for pixel, measured against main at 1440×900 (the guide screenshot
    `master-data-matrix` compares it in CI). While scrolled sideways the scroller carries
    `data-scrolled` (`markScrolled`, set on the element, no render) and the frozen column draws
    its edge line.
  - **Datenhoheitsmatrix filters (`matrix-filters.tsx`):** in the panel's header row
    (`Panel`'s `lead`, after the title) the search field and the `FilterMenu` of with the
    checkbox „Nur führende Systeme“ and the stacked `FilterSelect` „Spalten“ (`leading`, the
    default, or `key`); chips for the text, the checkbox and a non-default order. The filters live
    in the URL like the tables' (`matrix-search.ts`: `q`, `leadingOnly`, `order=key`, no
    default written; `validateSearch` of the matrix route and, with `changes`, of the object
    route); a row's object link and the switch Objekt | Matrix carry them, so Back brings the
    narrowed matrix back. `matrixFilter` drops what is unset; the rule is
    `filterMasterDataMatrix` of `@c4visual/views` (rows by object or group name or path, the
    columns by `leadingCounts` of the whole matrix, then key). No row left: `PanelMessage` with
    `role="status"` and „Filter zurücksetzen“. Tests: `test/master-data.test.tsx`,
    `test/matrix-search.test.ts` and `packages/views/test/master-data-matrix-filter.test.ts`.
  - **Capability map:** `CAPABILITY_MIN_ZOOM` (0.75) as the panel's `minFitZoom`, not
    `READABLE_ZOOM`: the Capabilities design's five columns at 1440px fit at 0.754, so the design
    width and the guide screenshot `capability-map` started as before; at 0.8 the fifth column
    started cut off. With the value-chain columns (below) it applies only to a single column wider than the
    panel.
  - **`PageHeader`** wraps its actions in one flex item (`empty:hidden`), so they move below the
    title together. **Source paths** (`SourceLink` in the element panel and the Stammdaten check
    result) get `min-w-0 break-all text-right`.
  - Tests: `test/landscape-kpis.test.tsx` (the cut, the order, the targets, the links, the
    header's group), `test/master-data.test.tsx` (the frozen cells' classes),
    `test/element.test.tsx` (a zone's assets and conduits, the source link's classes); the
    layout itself in `e2e/company-size.spec.ts`.
- **The capability map in value-chain columns (`capabilities-page.tsx`):**
  `useMapCanvas` measures `main#content` (without its padding) before the first paint and on
  every resize (the window, the menu folding); the request waits for it, so the map is laid out
  once for the page. The layout canvas is the panel's inner width (less its 1px borders) and the
  most height a diagram area gets in the window (`diagramAreaHeight`: the window less 24px, at
  least 420px, less the 64px legend row), each as a fit shows it (`fitRoom`, without
  `FIT_PADDING`), rounded down to 8px; it travels as `useViewGraph(…, { width, height })` (part of
  the query key) through the worker (`derive` message `width`, `height`) to `layoutView`. The panel passes `fitFill="width"` (the canvas starts with
  the map's whole width from its top, a taller map panned down to; not while presenting) and
  `canvasWidth` (its height follows the panel's width, not the window's, `canvasHeight`'s
  `width`). The element panel beside it narrows the canvas only: the map keeps its columns and
  the fit zooms out a little and pans (a stable map while an
  element is open, not a new layout on every selection; not pinned by a test). jsdom measures 0: no width, the default layout. Tests:
  `test/capabilities-width.test.ts` (the numbers), `test/view-worker.test.ts` (the client sends
  the canvas), `test/diagram-panel.test.tsx` (`canvasHeight`'s width); the layout in a browser at
  3840, 1920 and 1440px on the demo company, `e2e/demo/map-capability-columns.spec.ts`, and the
  example at 1024px, `e2e/company-size.spec.ts`.
- **The canvas fits the window (`canvasHeight` in `view-frame.tsx`):** the canvas is as
  high as the diagram's first view needs: the height of `viewBounds` at the zoom the canvas
  starts with, times `1 + FIT_PADDING`, plus 64px for the legend row (a canvas that follows its
  graph's height, the process map, measures the row instead, `useLegendHeight` on
  `data-view-legend`, as a wrapped row is taller; #424); at least the page's
  `minHeight` (default 240), and never more than the window: its inner height minus
  `CANVAS_WINDOW_MARGIN` (24px, 12 above and below), at least `CANVAS_MIN_CAP` (420px). The
  window's cap wins over `minHeight`. So after scrolling to it the whole canvas is on screen;
  a larger diagram is panned inside it. The app's top bar is not sticky (it scrolls away with the
  page), so nothing is taken off for it; a sticky bar would have to be subtracted here. The start
  zoom is at most 1, at least `minFitZoom`, and otherwise what fits the graph's width, estimated
  from the window's width (`useWindowSize`, `lib/window-size.ts`), the upper bound of the
  canvas's: the height must not depend on the canvas's measured width, which changes with the
  page's scrollbar and would feed back into the page's height. A canvas narrower than the window
  starts a little smaller and leaves that room below the diagram; never above it, since
  ViewCanvas's fit starts at the top (packages/diagram-ui/CLAUDE.md, Fit). The editor's live
  preview passes no window and clamps to its own 216 to 360px.
- **Wheel:** a plain wheel over a diagram scrolls the page; Ctrl + wheel (⌘ on Apple
  platforms), a pinch, the zoom buttons and + / - / 0 zoom (ViewCanvas's `wheel="page"` and
  BpmnView; packages/diagram-ui/CLAUDE.md, Wheel). `DiagramPanel` passes `wheel="zoom"` while the
  page is presented (`usePresenting`): in "Präsentieren" the plain wheel zooms. The
  process editor's modeler keeps bpmn-js's wheel (pan; Ctrl + wheel zooms).
  `test/diagram-panel.test.tsx` covers the height rule at 1280×720, 1440×900 and 1920×1080,
  the resize, the wheel and the presentation; `e2e/views.spec.ts` wheels over the landscape with
  a real mouse (the page scrolled, the zoom stayed, Ctrl + wheel zoomed).
- **Refit on expand (docs/design/README.md "Focus
  presentation, refit on expand, fit control"):** the landscape's chevrons go through
  ViewCanvas's `anchorToggles` (the default): the toggled group keeps its place, the new graph is
  fitted around it down to `minFitZoom`, and the page scrolls just far enough to show the whole
  canvas, whose height still follows `canvasHeight`. "Alle aufklappen" / "Alle zuklappen" come
  from outside the canvas and get the start view. `e2e/views.spec.ts` opens Ebene 4 at
  1920×1080 (the canvas in the window, the lane in the canvas) and checks that „Alles
  einpassen“ changes a zoomed-in view.
- **Präsentieren is the focus mode (it replaced the
  page-in-full-screen):** `PresentationFrame` (`presentation.tsx`) holds the page's content
  in `[data-presented-content]`, which turns `invisible` while presenting (the frame stays
  visible, so dialogs portalled into the full-screen frame, `usePortalContainer`, still show);
  it asks for the browser's full screen and keeps the focus layout inside the window when that
  is refused or missing (the button is always offered), then makes everything outside the frame
  `inert`. Esc (a document listener) and leaving full screen end it; the focus returns to the
  button that started it. `PresentButton` only starts it. `DiagramPanel` while presenting
  (`data-focus-mode`): `visible fixed inset-0 z-40` on `surface`, no header row, toolbar, hint,
  side sheet, legend row, minimap or canvas controls; the canvas fills it with no `minFitZoom`,
  `fitAlign="middle"`, `fitTop` (the bar's measured height plus 24px, so the fitted diagram
  starts below the bar), `fitMaxZoom={PRESENT_FIT_MAX_ZOOM}` (1.75: a small diagram such as the
  collapsed ISA-95 overview zooms in to fill the screen), `anchorToggles={false}` (every toggled graph is fitted whole) and
  `wheel="zoom"`. `PresentationBar` (the same file) floats at its top left: `presentation.trail`
  and `presentation.title` (the landscape passes `useLandscapeHeading`'s breadcrumb and title,
  shared with its page header; the capability map its page title; default `label`), + / − /
  „Alles einpassen“ through ViewCanvas's `ref` handle (`ViewCanvasHandle`), „Legende“
  (`ViewLegend` in an overlay card, only for a view with a legend) and „Präsentation beenden“,
  focused when the bar opens. Texts `explore.present.bar`, `.legend`, `.end`, `.start`. Tests:
  `test/diagram-panel.test.tsx` (the focus layout, the bar, the legend, a refused full screen
  with `inert` and Esc, the browser's own exit), `test/findings.test.tsx` (the capability map's
  frame and its palette), `e2e/views.spec.ts` (at 1920×1080: KPI cards hidden, the sidebar
  covered, every card on screen below the readable zoom, the legend, Esc).
- **Who answers for a process (#727):** `process-owner.tsx`, a line in the header and its dialog (`OperationDialog` with one `setProperty`). It follows
  `editPanelAccess`, never shows a button on an archived process, nor to a KeyUser on an interview's proposal.
- **The process page presents its BPMN diagram (#393):** `ProcessJourneyPage` is wrapped in
  `PresentationFrame`; the Flow pane's actions hold `PresentButton` after „Systemnamen anzeigen“
  (`SystemNamesToggle`), only once the process's `.bpmn` is loaded (never for the step list).
  The journey pane's `DiagramPanel` passes `presentable={false}`, so it stays in the hidden page,
  `inert` while presenting (#427). The frame is keyed by ref and process: another process or ref
  ends the presentation and closes the header menu's dialogs (#427). `Journey` reads its `.bpmn`
  with `useWorkspaceFile(…, { keepPrevious: true })`, so a status change's commit keeps the
  presented pane, its bar and the chip's line while the new commit's text loads (#427).
  Presented, the Flow pane's box (`pane.ref`, `data-focus-mode`) turns `visible fixed inset-0
  z-40` on `surface` without the `useBpmnPane` height and holds `PresentationBar` (exported from
  `view-frame.tsx` with `PRESENTATION_BAR_HEIGHT` and `PRESENTATION_BAR_TOP`; it takes any
  `PresentationZoom` and an optional `legend` node, so `DiagramPanel` passes its `ViewLegend`)
  with the process name, `ProcessTrail` („Prozesse · <Bereich>“, shared with the page header's
  eyebrow), the zoom through `BpmnViewHandle`'s `zoomIn`/`zoomOut`/`fit` (a stable callback ref
  keeps it in `flowHandle` and publishes it to the export menu), the same
  `SystemNamesToggle` and the header's `ReviewStatusChip` (#402: same rules, direct commit and
  „Rückgängig“; its menu portals into the full-screen element through `usePortalContainer`). The same `BpmnView` stays mounted (no re-import) and gets `fitTop` (24px
  plus the bar's measured height), `fitMaxZoom={PRESENT_FIT_MAX_ZOOM}`, `refitOnResize`,
  `wheel="zoom"` and `legend={false}`, no `controls` and no `minFitZoom`; the change marks stay,
  the removed-task list (`details`) and its `diagramClassName` wait for the page. There is no
  „Legende“ in this bar: the BPMN legend lives inside `BpmnView`. Tests:
  `test/process-journey.test.tsx` („Präsentieren“ on the process page, the status chip in the
  bar),
  `test/journey-flow-changes.test.tsx` (the marks), `e2e/views.spec.ts` (Order-to-Cash at
  1920×1080: the page hidden, the diagram inside the screen below the bar, Esc).
  Details hide technical facts (level, protocol, format, trigger, technology, files) outside
  Expert mode; Experts also see keys, codes and the `file:line` source, which links to that
  range (selected) in the editor of the ref (`SourceLink`, in `text-3` as on the designs),
  and "Im Editor öffnen" (primary, first in the panel's buttons, `OpenInEditorButton`) to the
  same place. The process editor's linking panel uses both for its source, the button as
  `variant="secondary"`. Both select the provenance's `range`, the whole declaration block up to
  its closing brace, not only the name that go to definition selects (`selectionRange`; decided,
  option (a)).
- **Diagnostic text** comes from `features/diagnostics/render.ts` (see Review):
  `diagnosticMessage(t, diagnostic, diagnosticLabels(model, audience))`.
- **i18n:** page texts under `explore.*` in `ui.json`; legend, matrix and heatmap labels come
  from `views.*`, kinds and values from `enums` (`enumLabel`; `enums:elementKind` is keyed by DSL
  keyword, so `enumLabel` reads the model kind `attributeGroup` as `group`).
- Server state only through TanStack Query (`lib/api.ts`); no global stores for model data, no
  direct `fetch` in components.
- **Design** ([ADR-0012](../../../docs/adr/0012-ui-design-direction.md)): calm, presentation-ready
  Management and KeyUser views; Expert mode adds tree, inspector and DSL/diagnostics panels; Ctrl+K
  command palette; light/dark; branding from settings. Use design tokens, never raw colors.
- All text via i18n (de + en). No hard-coded strings in components: `t()` keys are type-checked
  against `@c4visual/i18n` (`src/i18n/i18next.d.ts`), and a test renders the shell with marked
  resources and fails on any unmarked text. Shell texts live under `shell.*` in `ui.json`.
- Technical ids (element keys, BPMN ids) only in Expert mode, in Plex Mono.
- Accessibility target: WCAG 2.2 AA.
