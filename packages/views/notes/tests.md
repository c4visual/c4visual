# Tests

- `test/example.ts` mirrors `examples/muster-fertigung` as a hand-built model, the README's
  expected diagnostics and the BPMN step order of order-to-cash.bpmn (`test/builders.ts`:
  compact builders; model's are not exported). `test/example.test.ts` runs the model rules on it
  and must find exactly the README's diagnostics. Update it with the example. Its o2c steps carry
  the names the engine takes from the BPMN flow nodes; `packages/mcp/test/journey-view.test.ts`
  derives the o2c journey from the compiled example ("Angebot erstellen" … "Rechnung stellen", the
  same steps as `get_process_journey`), so the mirror's step names are checked end to end
  without making the views tests wait for `engine`.
- Graph-structure snapshots per view type, level, grouping and audience (`test/outline.ts` prints
  a readable tree plus the view data; no pixel tests). Review snapshot changes like code.
- One test per grouping and per preset difference; filters, focus errors, findings resolution;
  focused fixtures per view type (`journey`, `master-data-map`, `heatmap` tests); `tile-text`
  covers the tile lines on tiny refs and one example tile.
- Determinism: two layout runs deep-equal, for a landscape the second on the model's elements in
  reverse order (so also independent of the element order); graphs round-trip through JSON.
- Checks of a laid-out graph (`test/layout-checks.ts`): `expectLabelsBesideRoutes`, a box per
  edge with a label row (label, steps or badges), none for the others; inside the graph, beside
  its own route, overlapping no other label and no leaf node; the example L0 landscape (ISA-95,
  Key user) is the reference case in `test/layout.test.ts`. `expectRoutesBetweenEndpoints`: no
  route runs more than one bend (16 px) above or below both of its endpoints, so no edge loops
  around the drawing (the turned MES → ERP edge is pinned in `layout.test.ts`).
  `routesTurningBack` (in the size budget): no route goes down and back up again;
  `test/backtracks.test.ts` covers `withoutBacktracks` and `withoutStubs` on hand-made routes
  taken from the example, and the size budget's "routes that turn back" cases the turned CRM → ERP
  edge (L1 of Vertrieb by site), the ERP → CRM route from the ERP's side (L3 by site) and the MES's
  `consumes` routes (L2 ISA-95, Expert).
  `expectOrthogonalRoutes`: every segment of every route keeps its x or its y exactly (`layout.test.ts` checks the five landscapes there at 0 px too).
  `expectCardsFitText`: every element card's box is at least as wide as its title, meta and id
  line need (`cardContentWidth`), compound cards too. `expectBadgesClearOfTitles`: on
  every element card with badges, the title line as the canvas draws it at full width
  (`cardTitleBox`, not from the layout's room) and the badge row (`compoundHeaderBoxes`' badge
  box) do not overlap (the hand-built badged modules, attribute group, transaction data,
  asset and compound in `layout-room.test.ts`, and the size budget); nor on a nested capability
  with children and badges, its heading (`capabilityHeadingBox`: name and bucket text at full
  width; the hand-built heatmap at its minimum width in `layout-room.test.ts`).
  `expectRoutesClearOfHeaders`: no route segment crosses the text or badge box of a compound
  element card (`compoundHeaderText`, from `compoundHeaderBoxes` like the layout);
  routes may cross the rest of the header and end on its top edge. It checks through
  `expectRoutesClearOf(graph, boxes)`, which takes any named boxes. `expectRoutesClearOfLaneLabels`:
  no route segment crosses the label row of a group lane (`laneLabelText`, from `laneLabelBox`
  like the layout).
- Shared geometry (`test/geometry.test.ts`): the segment and box helpers of every pass at their
  edges (touching is not crossing, segments of no length). The steps of the centred arrangement
  (`test/centred-steps.test.ts`): each alone on a hand-made graph of equal cards, no layout run (the
  units' own layout and the order in a lane, `centred/units.ts`, get a stub layout function);
  the whole drawing in `test/centred.test.ts`.
- Header text (`test/header-detours.test.ts`, hand-built graphs): routes beside the text come
  straight down, the one into a child below the title shifts past it, and no two routes meet; no
  detour room when every route stays or shifts; a route into a child below a long title goes
  around the header with one level of room, below an Expert card's taller header too;
  badges kept free (the hook a lane above them);
  determinism; a route to the card itself, a route into a nested card (both headers), a route
  leaving a child upwards (turned); routes to a card itself below its badges (three
  roles laid out, the third turning a lane higher; `clearHeaders` on hand-made routes: a lane
  higher, the way least in the way when nothing is free, the end on a card with detour room left
  of its badges). Lane labels (`clearHeaders` on hand-made routes): a drop onto a member
  beside the label shifts past it; one onto a member below it asks for a level and runs under
  the label with it; a lane's route to its member starts beside the label. The example views:
  `layout.test.ts` (the interface SPS Montagelinie → ERP under the shop-floor band's label in L2
  of the ERP for Key users; Materialstamm for
  Key users: three edges straight down, Einkauf's jogs past the title; the ERP modules in L3; L2/L3
  of the ERP and the o2c journey for every audience, the Stammdaten maps for Key users and
  Experts, since Management's have no attribute groups and so no compound card) and the size
  budget.
- Size budget (`test/layout-budget.test.ts`): every example view (L0–L3 for every grouping,
  audience and focus, journeys, Stammdaten map, heatmap) within the size and crossing budget of
  its family (`routeCrossings` in `layout-checks.ts`: a horizontal and a vertical segment of two
  routes crossing strictly inside), with the checks above, so no title or meta line
  truncates, no lane label truncates (`expectLaneLabelsFit`) and no route crosses a compound card's header text or a lane's
  label in any example view. One case per view, through `recordedLayoutOnce`
  (`test/recorded-layout.ts`: `layoutOnce` that also keeps the ELK input of the drawn run). Raise a budget only on purpose;
  lower it when views get smaller or lose crossings. The same file checks the rows
  of three Management landscapes on those layouts (L3 of the ERP by department in rows, L2 of the
  ERP by site in ELK's own layering, L0 by department in rows without spacers), so they lay out
  nothing of their own.
- Scale (`test/layout-scale.test.ts`): `test/synthetic-company.ts` generates the model of
  a manufacturer of a given size with the builders (`syntheticCompany(120)`: twelve departments,
  three sites, 120 systems of which 36 local, an ERP hub with modules, about 220 interfaces; a
  seeded generator, so the same size is the same model). Seven views (L0 by department for
  Management, Key users and Experts; L0 by ISA-95 level and L0 by site for Management; L2 and L3
  of the ERP for Key users) are each laid out once in their group's hook, all of the 120-system
  company except L0 by department, for Key users and Experts `syntheticCompany(50)`:
  at 120 systems their 379 items took 7.8 to 8.5 s in a hook on a loaded machine, against the
  10 s hook timeout, and at 90 (298 items, two ELK runs of about 1 s each beside
  other jobs) they still came close to half of it. ELK is most of a by-department hook's
  time. At 50 they are still large views (185 items) and take all three ELK runs of a large view,
  each about a third as long: about 1 s a hook beside other jobs. L0 by department for Management
  uses `syntheticCompany(60)` (183 items, about 0.6 s a hook): at 120 systems (345 items) it took
  about 2 s idle and timed out its 10 s hook beside other jobs, without spending a pass's detour budget.
 The detour budget's end is shown by the 120-system Management views (L0 by ISA-95
  level and by site spend it).
  Each is bounded by
  `LayoutWork`: at most three ELK runs, each pass within `DETOUR_BUDGET`; every item placed,
  routes orthogonal and between their ends. L0 by site of `syntheticCompany(70)` (still a large
  view, about 200 items) is laid out twice in one case and is equal: two layouts of the
  120-system view took 5.5 s on a shared runner, so no case lays a 120-system view out
  twice. Bound a large view by these counts, never by time. `test/layout-retry.test.ts`:
  `withRetry` with stub engines and on the real fixture graph. `test/layout-runs.test.ts` has the
  large view's three runs and options with an engine that never settles;
  `test/header-detours.test.ts` a pass that runs out of budget.
  `layout-large-parents.test.ts` pins the placement scope just below/above the threshold, a group
  and nested compound, unchanged leaf/parent options and the excluded large heatmap. The
  investigation of the large-parents setup retains the original 10-second setup failures and diagnostic evidence: fixture
  construction/derivation were small, most measured hook time was real ELK, and explicit parents
  changed 17 default placement phases into linear placement. The replay’s cleanup-only FakeWorker
  termination error is retained separately. Historical timeout cause and shared-CI stability are
  still unproven; this fixes the demonstrated configuration gap without raising any deadline or
  caching a layout across audiences.
- Room for the canvas (`test/layout-room.test.ts`, imports `src/layout/sizes`): the text estimate
  against measured font widths; pinned label and tile sizes (the o2c Medienbruch label: 185 × 20);
  no overlapping label rows in the o2c journey and every L0 landscape; no child in a compound
  header (o2c, L2/L3 of the ERP, Stammdaten map); every tile fits its name and its lines
  (`tileText`) for each `colorBy`; one case per view and audience, the small views first in each block, no timeout
  (72 cases before, 94 after); element card widths (pinned cards, the meta line's parts, the Expert id's line
  and its height, the cap, a compound zone as wide as its header) and the mono estimate against
  measured widths. Size changes show up here, in `layout.test.ts` and in the size budget: update
  the pins on purpose.
- ELK's transposed minimum (`test/elk-minimum-size.test.ts`): one layout on
  `ELK_LAYOUT_OPTIONS` (top-down, `INCLUDE_CHILDREN`) of a 140 × 80 compound with the minimum
  `(228, 0)` (comes back 140 × 228) and one with `(0, 228)` (228 × 80, what `minimumWidth`
  passes). It fails once elkjs applies the minimum as written, with a message to switch
  `minimumWidth` in `layout-view.ts` to `(w, 0)`.
- **Load:** ELK is what the layout tests spend their time on, and CI runs them next to
  every other package's tests (on 2 vCPUs, now on shared self-hosted runners).
  A test that only reads a laid-out view takes it from `layoutOnce(derive)` (`test/layout-once.ts`:
  one layout per view and test file, frozen); a test of the layout run itself (determinism, an
  injected engine, the input left unchanged) calls `layoutView`. A test that checks many views
  gets one case per view or pair (`test.each`), not a loop with a raised timeout.
  The first layout of a test file pays for loading ELK and warming it up (about twice a later
  layout of the same view), so a file lays out its small views first (journeys, Stammdaten maps,
  heatmaps) and lays a view out a second time only where that run adds coverage: in
  `layout.test.ts` one second run per landscape, on the model's elements in reverse order, shows
  determinism and order independence at once; the injected-engine tests share one run. That
  second run gets a case of its own, after a case that lays the landscape out into `layoutOnce`:
 no case pays a landscape's cold first layout and its second run together. The journeys,
  Stammdaten maps and heatmaps there split their positions and determinism cases the same way.
 Loading ELK and its first run go into a hook: `layout.test.ts`, `grouping.test.ts`,
  `changes.test.ts`, `header-detours.test.ts`, `layout-room.test.ts` and `layout-budget.test.ts`
  call `beforeAll(warmUpLayout)` (`test/warm-up.ts`: a two-band ISA-95 landscape, ERP above MES,
  with the MES → ERP edge turned in a second run), so their first case pays for its own layout
  only. The hook keeps vitest's default hook timeout; neither it nor a case gets a higher one.
  The `diagram-ui` tests run no ELK layout (their graphs come laid out by hand,
  `test/canvas-fixture.ts`), so they need no warm-up.
  A test of one layout property lays out a small hand-made model that shows it, not the example
  landscape: `grouping.test.ts` checks the band order on one element per ISA-95 band with
  every edge pointing up.
- Collapsed groups (`test/collapse.test.ts`): which groups collapse (`all`, a list,
  `auto` per audience and beyond 40 cards; a context's cards and lanes beyond 40, the example's
  contexts in every grouping and audience unchanged; never the focus), the overview's outline, the counts
  that add up for every grouping and audience, bundles (manual only when all are, direction,
  `uses`), the comparison's `changes` badge and bundle change, the fixed card sizes and a
  deterministic layout (also on the model in reverse order), and the 120-system model (under 2 s
  and 2400 px per overview). `test/i18n.test.ts` checks the nominal lengths of the count line and
  the changes badge against the de/en texts.
- Readable at company size (`test/wrap.test.ts`): balanced rows (`wrapRowLengths`),
  which rows wrap (`wrapEdges`: a lane's cards, not a mesh, a wide compound, nine or fewer items
  or a parent that does not wrap; a hub's partners do), an overview's packed rows (few rows, no
  line inside a row, every edge down, deterministic), two small layouts (24 unconnected systems,
  a hub's 20 collapsed lanes) and the work budget as a count (`withinWorkBudget`).
- Summary node (`test/landscape.test.ts`): the ERP's L2 in every audience (one node, its
  elements, one `leading` edge, no `consumes` edge, no element), Experts' transaction data, its
  findings, the PLM (two objects) unfolded, the threshold on a hand-built hub (an object counts
  once), only-consumed objects kept, findings on folded objects; `test/changes.test.ts` its marks.
- Change overlay (`test/changes.test.ts`, the scenario of `test/changes-fixture.ts`): one case per
  audience for the markers, the ghost and the keys; a rename as one changed element (and, without
  the rename, a ghost plus an added node); L3 ghosts inside their system; a new focus without base
  view; an empty diff equals the plain graph; independence of element order; card room for the
  chip and the ghost's meta line; one layout per case (ghosts in their base group; the same models
  and diff in reverse element order give the same laid-out graph).
- Labels by their text (`test/layout-label-text.test.ts`, de and en): with `labelText`,
  buckets, count labels, count badges (finding badges unchanged), `titleBadgeRoom` and a summary
  title are as wide as their text; one heatmap laid out per language (tiles with a process line
  narrower than nominal,
  German and English differ, the same language twice the same layout, no option the nominal
  layout) and a hand-made three-card landscape for an edge's count label and a module's badges.
- `test/i18n.test.ts` and `test/layout-label-text.test.ts` (`@c4visual/i18n` is a devDependency
  for these tests only), the first: every key a derivation can emit exists; the nominal sizes of
  generated labels cover their de/en texts; the
  meta line's nominal lengths cover every `enums` label and the `canvas.change.*` texts (chips,
  "entfernt"), and every example card's meta and id line as diagram-ui composes them (de and en)
  fit `metaLineWidth` and `idLineWidth`, the comparison's ghosts too; no card of any example view
  needs more than its `cardWidth` in German or English, and the widest stays under
  `CARD_MAX_WIDTH`.
