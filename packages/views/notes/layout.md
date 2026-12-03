# Layout

- elkjs `layered`, top-down, `INCLUDE_CHILDREN` (groups and compound nodes laid out together),
  orthogonal edges, edge labels centred, `ROOT` coordinates; all options in
  `ELK_LAYOUT_OPTIONS`, fixed (`elk.randomSeed` 1). Partitions order the top-level items: by
  band, external (0), org content and other groups (1), level 4 (2), level 3 (3), levels 2–0 (4),
  or in a landscape by the rows below.
- **Rows (`layout/rows.ts`):** ELK's network-simplex layering puts a top-level item
  one layer from its neighbour over an edge without a label, two over an edge with one (the label
  takes a layer), and partitions only order layers, they do not keep a partition on one layer. So
  small label changes layered views a layer or two deeper (L3 of the ERP by department,
  Management, 1133 × 1026 → 1111 × 1335 px, Kunde, Vertrieb and Konstruktion each on a layer of
  their own; the external group on a layer above the departments). `topLevelRows` gives a
  landscape's top-level items rows from the edges between them: edges between bands run from the
  external group and org content down the ISA-95 bands, each band from 1 on below every lower
  one; within a band edges keep their direction, a cycle broken by Eades' greedy heuristic (as
  ELK's `GREEDY`); every item one row below the items it gets an edge from (longest path), so the
  external group shares the top row with the departments that only send (the external column of
  docs/design/README.md). The rows are the partitions; edges against them are handed to ELK turned from
  the first run; where an edge with a label runs from one row to the next, every other edge
  between those rows gets an ELK label of no size (`spacers`, never read back), so all targets
  of a row sit on one layer below the labels. `layoutView` lays a landscape out with ELK's own
  layering (bands) and with the rows, and keeps the rows when the view then zooms out at least
  5 % less to fit the 1104 × 756 canvas (`CLEARLY_LARGER`) and leads no more routes back up
  (`routesTurningBack`). Both layerings are compared as drawn, after their runs for turned edges
  and detour room (`finishedRun`), since that room can change either size; the margin
  stays 5 %. With the spacers ELK can lead a route down and back up (L0 by department,
  Management: Speditionsportal → LVS), then the rows go without them. 14 of 207 example
  landscapes take the rows (L3 of the ERP by department, Management: 1132 × 942, zoom 0.80); no
  view zooms out further. Costs one more settled sequence per landscape (about +40 % layout time) and the rows' detour-room runs as well (below); journeys,
  Stammdaten maps and heatmaps keep ELK's layering. Tried first and left out (each changed some
  families for the better and others for the worse): the layering strategies `LONGEST_PATH`
  and `COFFMAN_GRAHAM`, `LONGEST_PATH_SOURCE` (`BF_MODEL_ORDER` and `DF_MODEL_ORDER`
  crash on the example), every `nodePromotion` and `postCompaction` strategy, labels of no size
  on every on-demand edge, the external group in the org partition, and the
  rows alone, for every landscape (wider rows: L2 of the ERP by site, Management, 0.83 → 0.64).
- **Line spacing since the cleaner lines ([cleaner-lines.md](cleaner-lines.md)):** the
  edge spacings below were raised (top level 16 px between lines, 24 beside cards, 20 and 16
  between layers; inside groups and cards 14, 16, 14), and edges to a system's parts are handed to
  ELK as edges to the system (`Structure.ends`); bundle counts are placed after ELK
  (`placeLabels`) and routes around groups take the short way (`shortcutRoutes`). Since round two
  (same note) every label is placed on its line after all passes (`labels.ts`), lines that end
  side by side join into trunks (`trunks.ts`) and the short way may cross a line or two.
- Compact: `NETWORK_SIMPLEX` node placement, `EDGE_LENGTH` post-compaction, 32 px between
  the top-level layers. ELK reads spacing per graph, so `ELK_LAYOUT_OPTIONS` spaces only the
  top-level items. Inside a group or a compound card the spacing is set explicitly to ELK's own
  layered defaults (`COMPOUND_SPACING_OPTIONS`): 20 px between layers and nodes, 10 px
  edge-node and edge-edge spacing, 2 px beside edge labels. Members of a compound sit closer
  together than the top-level items on purpose (compact groups and cards); following the rule that what audiences see changes only with the maintainer's approval, so the drawn
  look and the size budget stayed as they were (every example view laid out the same). The size
  budget checks that every compound of every example view's drawn ELK input sets its spacing
  (`expectCompoundSpacing`); the capability map has no ELK input (below).
- **Capability map in value-chain columns (`layout/capability-columns.ts`):** the
  capability map is laid out without ELK: `layoutView` hands a `capabilityHeatmap` to
  `layoutCapabilityMap` and reports no ELK run (`LayoutWork`). One column per top-level
  capability in `heatmap.order` (the declared order, `deriveHeatmap`), the cards inside each in
  that order too. The column count and width follow `LayoutViewOptions.width` and `height`
  (apps/web: the panel and the height the window leaves it, as a fit shows them, `fitRoom`): for
  every count the drawing at the narrowest columns, the count that fits the canvas at the largest
  zoom (`capabilityColumnPlan`, a tie to more columns), the columns widened to fill the width at
  that zoom, capped at 1; where no count fits whole at `CAPABILITY_READABLE_ZOOM`, as many as fit
  the width at it (`capabilityColumnCount`), panned down to. A width alone takes that rule too.
  Without either, the shape of `CAPABILITY_MAP_WIDTH` × `CAPABILITY_MAP_HEIGHT` (1920 × 1080) at
  the narrowest columns.
  Every column is as wide as the widest domain needs (`capabilityMinWidth` of the headings,
  `tileMinWidth`: a name in two lines with every word whole, a bucket line, a line's label, plus
  12 px insets per level); every card fills its parent's content. Fewer columns than domains:
  `flowColumns` splits the domains in order into the columns, the tallest as low as it can be
  (a linear partition, the earlier columns taking as many as that allows); the plan weighs every
  count by its tallest column from one partition table (`tallestColumns`, about n³/6 steps for n
A width-only canvas picks its column count directly and computes only that partition.
  domains, not a flow per count). Spacing: 24 px padding,
  32 px between columns and between domains in a column, 12 px between cards, the compound
  insets of `CAPABILITY_INSET`. Heights from `tileHeight` (a two-line name 18 px more). There are no
  heatmap rows. `test/capability-columns.test.ts` (hand-built maps and
  the demo company at 3840 × 1859, 1920 × 1080 and 1440 × 900).
- **Turned edges:** ELK leads an edge out of a compound at the bottom and into one at the
  top, so an edge between compounds that points up (MES → ERP across the ISA-95 bands, an
  interface back to a department above) looped below and around the whole drawing. `layoutView`
  therefore runs ELK again with every such edge turned around (`upwardEdges`: the source side of
  the edge's lowest common ancestor lies below the target side, or the two sides are level and the
  source's partition comes after the target's, an edge against the layer order that loops above
  both, WMS → Speditionsportal in Management's WMS and Werk A views, where no label keeps
  the two groups in different layers; edges inside one parent, except those of "Routes that turn
  back" below, and edges to an ancestor are left alone), until none is left. The routes of turned
  edges are reversed when they are read back, so `layout.points` always run from `source` to
  `target` (the canvas draws the arrow at the end). With the runs for detour room (below) at most
  `MAX_LAYOUT_RUNS` (6) runs per settled sequence; a layering (bands, rows) settles once, and a
  second time where an edge between siblings turns back (below), so it takes at most 2 ×
  `MAX_LAYOUT_RUNS` runs; the example needs up to four per sequence. With the rows such edges are
  turned from the first run. When edges still point up after the last run (ELK turned one back and
  forth, or turning one made another point up), the layering goes back to the latest of its runs
  with the fewest such edges, with that run's turned edges and detour room (`fewestUpward`),
  so the choice is deterministic and no other run's loop is kept; `test/layout-runs.test.ts` shows
  it with engines that never settle, after the turn runs and after the detour-room runs.
- **Routes that turn back (`layout/backtracks.ts`):** no route of an example view goes
  down and back up again (or up and down); the size budget pins it per view by edge id
  (`routesTurningBack`), so a new one fails with its id., 17 did, all of them ELK's
  routes (none a header detour): 13 in the landscapes, the ERP → WMS interface in the o2c journey
  (every audience) and `leading:data:material.einkauf` in the Stammdaten map of every object (Key
  user). Two kinds, each fixed:
  - **Feedback edges between siblings** (12): ELK breaks a cycle of two children of one parent
    (CRM → ERP and ERP → CRM in the company-wide lane or the level-4 band; ERP → MES and MES →
    ERP; ERP ⇄ WMS in the journey) by reversing one edge, and leads it out of the far side of its
    source (a stub of 10–16 px away from its target) and past its target back into its near side.
    `settledRun` lays the view out again with those edges turned too (`siblingsTurningBack`: the
    source wholly below the target, the route turning back) and keeps that layout when fewer
    routes turn back and it is no wider and no higher: L1 of Vertrieb by site and by ISA-95 level
    (Key user, Expert), up to 134 px lower and 10–15 fewer crossings. Where turning makes ELK lay
    the view out larger or turns another route back (L1 of Produktion by site, L3 of the ERP by
    site and ISA-95, Key user, the o2c journey: up to about 330 px wider), `withoutStubs` lets the
    route leave or reach the card from its side instead, at half its height, where that part
    passes no node or other label and the route's label stays beside it. `layoutView` also keeps
    the rows when they lead fewer routes back up and zoom out no more than ELK's own layering (L1
    of Vertrieb by ISA-95 level, Key user: 1400 × 1030 → 1400 × 896).
  - **Loops into a compound** (5): ELK leads an edge into a group or compound card through a port
    on its top; where that top lies above the layer the route came down to (L2 of the MES by
    ISA-95 level, Expert: the `consumes` edges from the Stammdaten objects on the level-3 lane's
    layer) or ELK put the edge's dummies on both sides of that port (`leading:` edges from an
    attribute group nested two deep: L1 of Vertrieb by site, Key user and Expert, before the
    feedback edge there was turned; the Stammdaten map), the route climbs back up and comes down
    again. `withoutBacktracks` cuts the loop off where the route first turned and runs across at
    that height to where it came down, where that run passes no node and no label; a route with
    a label keeps its way (none of the example's has one).
  The views' sizes stay, except the five lower ones above; crossings over all views 534 → 476.
  Tried first and left out: turning every edge between siblings whose source lies below its
  target, kept whatever it costs, made the o2c journey, ten landscape families and the Stammdaten
  map of every object larger or cross more (L3 of the ERP by ISA-95 level, Key user, 1570 → 1829
  px wide, measured).
- **Header text (`layout/header-detours.ts`):** ELK leads an edge from outside into a
  child of a compound element card (Stammdaten object, system with modules, zone, container)
  through the card's top, straight down through its header. A route may cross the empty part of
  the header, never what it shows: the text box (icon, title, meta line and
  Expert id: from the card's left edge as wide as `cardContentWidth`, at most the card, header
  high: `compoundHeaderHeight`; the lanes run below it, `DetourCard.header`) and
  the badge box (the badge row at the top right, 10 px above the card to 10 px below it, out to
  the card's right edge), both from `compoundHeaderBoxes` in `sizes.ts`. Routes that miss them
  stay as ELK laid them out. `clearHeaders` handles the others in edge order:
  - **Shift:** the drop through the header moves sideways past the boxes, to where the route
    still ends on its target's top (a lane from its sides) or reaches its turn below the text:
    a horizontal arrival above the card ends above the new drop, else the route jogs sideways a
    lane above the card (above its badges; at the top of the room of a card with detour room).
    Only where no node, label, header box or other route (less than a lane apart, parallel)
    lies in the way and its own label stays beside it; of those, the one that crosses the
    fewest routes, an arrival before a jog, then the nearest. A route that no detour can take
    (it enters none of the cards it crosses: it ends on the card itself) and finds no such shift
    (e.g. a second route to the card below its badges, whose arrival runs along the first
    one's) tries its arrival or jog higher up, a lane at a time, up to where it comes down from;
    if none of those is free either, of all of them the one least in the way (each of its
    segments counts one per label it runs through and per other route it runs alongside, its own
    label left away one more, so a way that runs along another route for two segments costs two)
    that keeps clear of every node and header box. Following the maintainer's rule above (never
    through what the header shows): the softer rules give way first.
  - **Detour** (a route into a child below the text, e.g. the zone "Fertigungsnetz Werk A",
    whose title is as wide as the card): from above along the card's top (a hook, 8 px per
    level, one level higher above badges), down beside it (a corridor, 8 px per level), into the
    card below the header (a lane, 8 px per level) and down into the child. A card gets
    `ceil(n / 2)` detour levels for `n` such routes; ELK lays it out larger than it is drawn, by
    `detourRoom` = 8 px × (levels + 1) on the left and the right, the room for the hooks on top
    and `laneRoom` (8 px × (levels + 1)) between header and children (`compoundPadding`, minimum
    width). `cardBox` takes the room off again when the layout is read back, so the drawn card
    stays as before and the room around it is free of everything ELK placed. A card whose
    children lie below its text however ELK places them gets its room in the same run as the
    routes (`childrenBelowText`, from the sizes before ELK runs, children without members
    of their own): `every` child when they fit side by side within the card's minimum width and
    the text reaches its right inset (a level per two edges into them), else the leftmost child
    when each child would lie below the text at the card's left inset (a level per two edges into
    the child with the fewest). `roomBelowText` adds it before every run, with the edges as ELK
    gets them (turned ones reversed), so the zone "Fertigungsnetz Werk A" never costs a run of
    its own. For the other cards (and for more than that) `clearHeaders` reports the levels each
    card needs, and `layoutView` runs ELK again with them (levels only grow). The detours are split between the left and the right
    side (by the child's x, the split with the shortest detours, at most the levels on each side)
    and nested (on the left the leftmost child takes the outermost level, on the right the
    rightmost), so they never cross each other. A route that arrives horizontally from the side
    of its corridor leads that arrival on into the corridor instead of hooking (outermost levels
    first; only where no node, label or other route lies in the way and its own label stays
    beside it).
  - **Ends beside them (`endsBesideMoved`):** a route that ends on a card's top (a leading
    or interface edge to the ERP or a zone, either end) and whose arrival or way down a shifted
    drop or a detour's hook now crosses moves its way down along the card's top, a lane at a
    time, to where it crosses the fewest routes (the nearest of those), if fewer than now. Only a
    route that arrives horizontally above the card (its arrival ends above the new way down, no
    bend added) and only where it is free (`freeFrom`) and ends a lane from the card's sides, left
    of its badges (`endX`); a route that comes straight down stays. Following
    the shifts' fewest crossings: the ends move rather than further detours. On the
    example it changes no view (measured on all 243 views at 108310fd): the
    only shifted drop that crosses a route ending on its card's top is in L1 by department
    (Management) of Vertrieb, onto `data:material`, which comes straight down; the hooks in L1 by
    site (Key user, Expert) of Vertrieb find no place on the ERP's top that crosses fewer.
  Routes that end on a card with detour room are led on down to the drawn card, a lane from its
  sides and left of its badges (at most where they start); one that climbs
  beside the card and turns over it turns just above the drawn card (one per side, clear of its
  header boxes). Routes may end on a card's top edge, also above its text. Keeping the whole
  header band free failed: every route into a child detoured, several lines framed wide headers, and
  views grew by up to 80 px brought the sizes back to those, except where a
  card needs detour room.
- **Out of runs:** when the runs end (`MAX_LAYOUT_RUNS`, or the step back to the run with
  the fewest upward edges) with a card or lane that needs more room than ELK left it, or with a
  route still through a header text or lane label (`HeaderClearance.crossed`), `layoutView` puts
  those card and lane ids on `graph.layout.uncleared` (sorted; left out when there are none), and
  `ViewCanvas` logs them as a console warning. The example views have none (the size budget
  checks it); `test/layout-runs.test.ts` shows one with an engine that never settles. So does a
  pass that ran out of work (`DETOUR_BUDGET`, below).
- **The pass's cost (`layout/header-detours.ts`):** `clearHeaders` weighs candidate ways
  for every route through a header text or lane label: a drop every 8 px across the card or lane,
  on every level above it. A lane 10 000 px wide offers one route tens of thousands of ways, the
  landscape of a company of 70 systems a million in all, and each was checked against every node,
  label and every segment of every other route (derived anew each time): 96 of the 132 s one L0
  took. Two things bound it, with the same result for every view that stays within them:
  - **A grid** (`Grid`, `RouteGrid`, cells of 128 px): boxes by the columns and rows they reach
    into, route segments by the column of their x (vertical) or the row of their y (horizontal).
    A candidate is checked against what lies in its own cells: about 1 µs instead of 30 to 50.
    `moveRoute` is the one place a route's current points change, so the grid follows.
  - **A budget** (`DETOUR_BUDGET`, 120 000 candidates per `clearHeaders` call; its fourth
    parameter in tests): a count of the pass's own work, never time, so the same graph gets the
    same layout on every machine (root invariant 2). When it is spent, `cheapest` returns the
    best way weighed until then, the routes not yet looked at stay as ELK laid them out and ask
    for no room, and the cards and lanes still crossed are in `crossed` (`layout.uncleared`).
    `HeaderClearance.work` is what a call spent. The example's views spend at most about 10 000
    in a call, the 70-system landscape up to 110 000: both are cleared as before. Larger views
    run out: of `syntheticCompany`, L0 by department spends the whole budget from 100
    systems (Key user and Expert, 2 cards uncleared; 90 systems spend about 60 000 and are
    cleared), at 120 systems by department (1 uncleared for Management, 5 for Key users and
    Experts) and by site (1); the review's 137-system workspace spends it in every L0, L2 and L3
    of the ERP (8 uncleared by department in all three audiences, 3 to 5 for L2/L3, 1 by site and
    by ISA-95 level). Those cards and lanes are only named in `layout.uncleared` (a console
    warning); the routes stay through their text. Twice the budget (measured at 120 systems,
    beside other jobs) clears Key user and Expert by department down to 1 at about +0.5 s, and
    Management to none but with a third ELK run (about +2 s); by site it costs about +1.5 s and
    still leaves 1. ELK, not this pass, is now 84 to 89 % of such a layout. The budget stays
    120 000 until the maintainer weighs that trade-off; user docs: docs/product/views.md, "Header
    text at company size".
  *Cheaper with identical results first, then a budget that is a count.*
- **Large views (`LARGE_VIEW_ITEMS` in `layout-view.ts`):** a view of more than 160 nodes,
  groups and edges together (the example's largest has 66, its largest landscape 53; the expanded
  L0 of a company of 70 systems about 220, of 140 systems 400 to 550) is laid out once, with the
  cheaper choices: ELK's own layering only (no rows, no bands aligned up), no second settle for
  siblings that turn back, at most `LARGE_LAYOUT_RUNS` (3) ELK runs (the first, one with the
  upward edges turned, one for detour room), no post-compaction and node placement by linear
  segments (`LARGE_VIEW_OPTIONS`). The same placement is explicit on non-heatmap compound
  parents: root-only options left 17 parents on ELK 0.12.1’s default Brandes–Köpf
  placement in the captured 120-system Key-User input. Only placement is propagated, keeping
  each parent’s padding, partition, direction and ports; small views are unchanged (the capability
  map has no ELK run).
  Network simplex placement is what a landscape by department
  spends its ELK time on (0.9 to 5 s a run at 70 to 140 systems, against 0.3 to 1.8 s), and the
  drawing comes out about as wide. Measured on the review's workspace of 137 systems (beside other jobs): L0 by ISA-95 level (Management) 114 s → 1.2 s, L0 by department
  (Management) threw → 2.9 s, L0 by department (Expert) no diagram after 6 min → 3 to 6 s, L3 of
  the ERP (Key user) 52 s → 1.4 s. What a fourth run would settle stays as it is, named in
  `layout.uncleared`. The example's budgets and golden layouts are untouched (no example view is
  large: the size budget checks it). *Cheaper ELK options and
  fewer runs above a size threshold; the look of small diagrams must not change.*
- **Work below the mark (`LAYOUT_WORK_BUDGET`, readable at company size):** a view
  of up to 160 items took the full layout, up to 8 and more ELK runs with network simplex and
  every further layering, so the demo company's ISA-95 landscape opened for Experts (157 items)
  took about 3.5 s in the app against 1.4 s for a view just over the mark in its three runs. Now
  such a view spends at most 640 items × runs (an ELK run costs about as much as the view has
  items): at least `LARGE_LAYOUT_RUNS` (3) runs in all, more while one more fits the budget
  (`mayRunAgain`), and the further layerings (rows, packed rows, aligned bands, siblings turned:
  `affordable`) only while one more run fits. The example's views spend at most 400 (50 items,
  8 runs) and are laid out as before. Measured beside other jobs: that view 8 runs, 6.6 s → 4
  runs, 1.9 s, at the same size (4865 × 3023). The large-view options (linear segments, no
  post-compaction) still start at `LARGE_VIEW_ITEMS`; between the two the work now grows with
  the size instead of dropping at the mark. `test/wrap.test.ts` checks the count (`withinWorkBudget`):
  a layout near the mark takes longer than a test may.
  *Following the maintainer's "readable" requests (decide by work, not by a hard count;
  a count, never time).*
- **Wide rows wrap (`layout/wrap.ts`, readable at company size):** a row of siblings
  that no line orders and that ELK would lay side by side (a lane's members, top-level cards and
  collapsed groups) wraps into balanced rows when it holds more than `WRAP_MIN_ITEMS` (9) cards
  and is wider than `WRAP_WIDTH` (1600 px: a 1920 px window's canvas shows about 2000 px at the
  readable zoom), as the capability map's columns do: rows = ceil(width / 1600), per row
  = ceil(n / rows), in id order. `toElk` adds an ELK edge (`wrap:…`) from the i-th card of a row
  to the i-th of the next; `elkRun` drops them from every result, so nothing reads them. Not for
  rows of compounds wider than 400 px (zones with assets, lanes: wrapping them made the opened
  ISA-95 Expert landscape 840 px higher), nor for a lane whose members are a mesh (fewer lines
  among them, besides those of the lane's hub, than half their number: the opened ISA-95 band of
  38 systems and 45 lines only got taller), nor inside element cards. Nine is the example's widest
  row of cards (the Stammdaten objects and user lanes above its ERP, L2 Expert, 1900 px), so no
  example view wraps. The demo company: the ERP by department 2490 → 1850 px wide (Management),
  2920 → 2050 (Key user); by ISA-95 level 4230 → 2980 (Management), 4220 → 3120 (Key user).
  Counting the edge labels into a row's width was tried and dropped: it made the ISA-95 Key-user
  context wider. *Following the maintainer's "readable" requests.*
- **An overview packs its rows (`packedRows` in `rows.ts`, readable at company size):** an overview (groups only, every one collapsed) whose layering zooms out below
  0.8 on `CANVAS` is laid out once more with its cards packed into as few rows per band as fit
  `WRAP_WIDTH` (no two cards with a line between them on one row; the card with the most lines
  first, each nearest the rows of its partners), every edge handed to ELK down the rows; that
  replaces the layering when it leads no more routes back up, zooms out no more and takes less
  room (`smallerOverview`: the 1104 px `CANVAS` hides what a 1920 px window gains). Bundles are
  drawn without direction, so the rows need not follow it. The demo company by department:
  2090 × 1430 → 1890 × 980 (Management), 1920 × 1280 → 1890 × 980 (Expert). The example's
  overviews fit at 0.8 and are untouched. *Following the maintainer's "readable"
  requests.*
- **A run ELK fails (`withRetry`):** ELK 0.12's edge-length post-compaction throws
  "Invalid hitboxes for scanline constraint calculation" on some graphs, always the same ones (a
  landscape by department of 70 systems; three of its departments alone, 37 cards:
  `test/fixtures/elk-post-compaction-throws.json`). `layoutView` wraps its engine once: such a
  run is repeated on a copy of the graph without
  `elk.layered.compaction.postCompaction.strategy` on the root and every compound; a graph
  without the option, or a second failure, throws as before. A graph that does not throw is laid
  out exactly as before, and the same graph fails and retries the same way, so the layout stays
  deterministic. `test/layout-retry.test.ts` pins both, and that ELK still throws on the fixture
  (when an upgrade lays it out, the retry can go).
- **Lane labels (`layout/header-detours.ts`):** ELK leads routes into a group lane through
  its top, where its label row sits (`GROUP_LABEL_ROOM` 40 px above the members). The same rule
  as for headers: a route may cross the empty band beside the label, never
  the label row itself: `laneLabelBox` in `sizes.ts`, 16 px in from the lane's left edge, 10 px
  below its top, the uppercase label (with letter spacing; a removed org unit's marker), the
  change chip and the badges `gap-2` apart, at most the row's width, 16 px high or 20 with
  badges, plus a margin of 4 px before the text and 8 px after the last part (within the lane),
  so that a route shifted past the row never runs on its first glyph or the badges' border, as
  `compoundHeaderBoxes` keeps a card's text and badges clear. `readLayout` hands every lane to `clearHeaders` as a `DetourCard` with `lane: true`, its
  label row as the text and no detour levels; lanes never count as entered, so a route never
  detours around a lane. A route through a label:
  - **Shift** as at a header, beside the label; a route from the lane to one of its members (a
    department's `uses` edge) starts on the lane's top, and its start moves with the drop.
  - **Under the label** (`underLabel`), when its target lies below the label: it comes down
    beside the label (up to 24 px outside a narrow lane, entering it from the side), runs under
    the label on a level of its own back to where it came down and on down as before. A lane
    gets one level per route under its label (`HeaderClearance.levels`, by the lane's id), 8 px
    each from 8 px below the label; ELK lays the lane out with them above its members
    (`lanePadding`) in a further run, like a card's detour room.
  - Of the shifts and the ways under the label, the free one that crosses the fewest routes;
    with none free, the shift least in the way (the lane then asks for a level). Routes are
    moved left to right by where they cross a label (`byLabelDrop`), so those beside and under
    one label nest. Routes that still run through a label after the detours (a card's hook
    coming down through a lane's label, a route that climbs into a lane from below) go under
    it the same way, free ways only.
  Following the maintainer's header rule: keeping the labels free costs route
  crossings where many routes come down into one lane (L1 by site, Key user: 34, was 6).
- Edge labels: every edge with a label row (a label that is not `labelOnDemand`, steps or
  badges) gets one ELK label of the row's size (`edgeLabelSize`); a `labelOnDemand` label
  reaches ELK not at all. Layered ignores a label without `text` (never placed, it comes
  back at its edge's container origin), so each ELK label carries the label's text, its i18n key
  or its id (never measured). ELK then gives every label its own slot in the middle layer of the
  route, beside the edge, so labeled edges take room in the layout.
- Tried for and left out: `mergeEdges` (edges share their end points, arrowheads coincide),
  `HEAD`/`TAIL` labels and `edgeLabels.sideSelection` (no clear gain), capping label widths
  (truncates names), Coffman-Graham layering with a layer bound (taller), `layerUnzipping`
  (crashes ELK 0.12 on the L0 landscapes), `cycleBreaking: MODEL_ORDER` (crashes on L0 by
  department).
- Tried for and left out (ELK 0.12 keeps routes into a compound's children in its header):
  explicit ports on the card's `WEST`/`EAST` side (`FIXED_SIDE`/`FIXED_POS`/`FIXED_ORDER`, edges
  split at the port) crash with "Expected n hierarchical ports, but found only 0" on the
  Stammdaten map and otherwise lay the sources out beside the card, twice as wide; a `NORTH`
  port crashes ("NEdge must have a source and target"); `FREE` ports stay on top (as now);
  `elk.layered.crossingMinimization.hierarchicalSweepiness` does not help; a node label as the
  header (`INSIDE V_TOP`) is not avoided by the routes; `SEPARATE_CHILDREN` on the card cannot
  route edges into it. `elk.margins` is ignored by layered; `elk.spacing.individual` takes one
  spacing only. elkjs 0.13 was too new.
- The capability heatmap (no edges) is laid out as columns: `SEPARATE_CHILDREN`, no component
  packing, top-level tiles side by side (top-aligned), children stacked (direction `RIGHT`,
  left-aligned), both in key order (`HEATMAP_*_OPTIONS` in `layout-view.ts`, derived from
  `ELK_LAYOUT_OPTIONS`).
- Deterministic: items are handed to ELK sorted by id (no ports), sizes are estimated from the
  texts (`layout/sizes.ts`, no text measuring), results are rounded. A route point takes the
  coordinate it shares with the point before it (where ELK's segment differs by under 1 px) from
  that point and rounds only the other, so routes stay exactly orthogonal (439.5 and
  439.4999 on one vertical rounded to 440 and 439); `header-detours.ts` relies on it (a vertical
  segment keeps its x exactly). Only `x/y/width/height`,
  edge sections and the first edge label's box are read back (ELK adds varying internal `$H`
  fields).
- **Bands aligned up (`ALIGNED_UP_BAND_OPTIONS`):** a view grouped by ISA-95 level is laid
  out once more with the layering `layoutView` kept (bands or rows), its level bands' members
  placed by Brandes-Köpf aligned with their neighbours above and packed left
  (`nodePlacement.strategy` `BRANDES_KOEPF`, `bk.fixedAlignment` `LEFTUP`, set on each band: ELK
  places a compound's members with its own options under `INCLUDE_CHILDREN`), and keeps that on
  the rows' terms (`clearlyBetter`: zooms out at least 5 % less, no more routes back up). By
  network simplex the example's ERP (L2 by ISA-95 level, Key user) sat at the right end of the
  level-4 band and the row above the band ran past it (1929 px); aligned up the ERP sits near
  the middle (1685 × 1094, fewer bends). Only the ERP's L2 by ISA-95 level (Key user,
  Expert) of the example views take it. Measured in the bands and left out: linear segments
  (more zoom on more views, about 100 more bends over the ISA-95 views), Brandes-Köpf balanced
  and its other three alignments (more bends or no gain); network simplex, `BRANDES_KOEPF` or
  `LINEAR_SEGMENTS` for the whole drawing, edge straightness priorities, the label layer of long
  edges and other model orders each changed some L2 families for the better and others for the
  worse. Costs one more settled sequence per ISA-95 landscape (about 130 ELK runs over the 69
  example ISA-95 landscapes).
- Default engine: `elkjs/lib/elk.bundled.js`, loaded lazily on first `layoutView` (a separate
  chunk for bundlers). It runs in Node and inside a Web Worker; pass `{ engine }` (e.g.
  `new ELK({ workerUrl })` from `elk-api`) to use another instance.
- Never use `elk.layered.layering.strategy: STRETCH_WIDTH`: it hangs on these graphs. Example
  timings (Node 24, this machine): first layout ≈ 170 ms incl. loading ELK, then 15–50 ms per
  ELK run; a view with turned edges or a card or lane that needs room takes up to four runs per
  layering (at most `MAX_LAYOUT_RUNS`, 6, per layering). a landscape runs ELK's own
  layering and the rows, and the rows again without spacers when a route turns back: two or three
  settled sequences, about +40 % ELK time (576 instead of 368 runs for the 207 example
  landscapes; up to ≈ 300 ms per layering for the L2 ERP). both layerings also get
  their detour-room runs before they are compared (before, only the one kept did): 699 instead
  of 619 ELK runs for the 207 example landscapes on main of 2026-11-14 (+13 %), ELK time over all
  of them 20–26 s → 27–32 s in several runs each on the shared machine (about +15 to +30 %,
  measured beside other sessions' jobs). No example landscape changes: after detour room, as
  before it, no view's choice crosses the 5 % margin (closest: L2 of the ERP by site, Key user,
  +5.3 %, rows either way; L1 Werk A by department, Expert, +4.7 %), and the L2 ERP by department
  (Key user) of the issue keeps ELK's layering by a wide margin edges (rows
  2213 × 1090, zoom 0.50, against 1741 × 1179, 0.63). Over all 246 example views:
  666 ELK runs before the zone "Fertigungsnetz Werk A" got its detour room in the first run,
  44 of them for a card's detour room (11 for nothing else); 655 with it, the further runs now
  for the lanes' levels under their labels and, in two views (L1 Vertrieb by site, Key
  user and Expert), for the ERP's room in the same run as a lane's.
  The layering is settled a second time (at most 12 runs per sequence) only where ELK leads an
  edge between siblings back (11 example views: L1 of Vertrieb and Produktion, L3 of the ERP, the
  o2c journeys).
- **Size budget** (`test/layout-budget.test.ts`): the largest width × height of every family of
  example views (L0–L3 per grouping and audience, journeys, Stammdaten map, heatmap), and the
  most route crossings of a view of the family (349 over all example views, 451 with the detours, 312 before them; the lane labels raised the landscapes, journeys and Stammdaten
  maps from 265 to 536 (477 without the margins of `laneLabelBox`), and the lanes with routes
  under their label by 8 px per route; the lanes as wide as their label row raised L1 ISA-95
  (Management) from 3 to 5, L2 ISA-95 from 3 to 6 (Management) and 6 to 12 (Key user), no
  view's size). The widest are the L2 views of the ERP; the
  Stammdaten it leads are one summary card, and the interface labels and (Experts) the transaction data it
  creates set their width. By ISA-95 level the Key-user width was set by the row above the level-4
  band instead (the summary card, the user departments and the external customer, laid out around
  the ERP at the band's right end: 1917 px with the `konsumiert` edges); with the bands'
  members aligned up the ERP sits near the band's middle, the row lies within the band
  and the view is 1685 × 1094 (Expert 2437 → 2275 px wide). Management's
  text-only labels on demand raise the largest fit zoom of nine of the twelve Management
  landscape families (L0 by department 0.58 → 0.67); ELK layered three deeper or wider without
  the labels (L3 of the ERP by department 0.74 → 0.57). the edges lower the fit zoom of the
  ERP's Management L2 again (by department 1145 × 1236, by site 1602 × 1001). the rows bring
  L3 of the ERP by department (Management) back to 1132 × 942 (zoom 0.80) and lift L0, L1 and L2
  by department (Management: 0.77, 0.80, 0.80; L2 1139 × 940 with the edges); no family zooms
  out further.

### Room for what the canvas draws (`layout/sizes.ts`)

The layout reserves the room `diagram-ui` draws into, with one source of truth per element.
Change both sides together, and the tests in `test/layout-room.test.ts`.

| Element | Source of truth | Layout | Canvas (`diagram-ui`) |
|---|---|---|---|
| Element card (every kind but capabilities) | the node box | `nodeSize` / `cardWidth`: the wider of the title line (`titleLineWidth`: the title, 14px semibold (a summary node's generated title by `summaryTitleLength(count)`, 21 letters + 2 per digit of the count: 23 for "Führt 5 Stammdaten-Objekte", so with one digit the card fits the cap; from ten objects on its title truncates), plus for an added or changed element 6px and the chip "Neu" / "Geändert": 12px text with `px-1.5`, nominal lengths 4 / 8) the meta line (12px: local marker, system category, asset kind, technology or element kind, `" · "` apart, `metaLineWidth`; a ghost's: "entfernt" (nominal 7), then `details.declaredIn` or the category; a summary node's: `views.matrix.title`, nominal 18, `META_LABEL_LENGTHS.summary`) and the Expert id's line under it (12px in mono at 0.6 em, `idLineWidth`) + `CARD_CHROME` 51 (16px icon, `gap-2`, `px-3`, 1.5px border); 112–250px (`CARD_MAX_WIDTH`, the example's widest is 248, the ERP's summary card, before badge room). Height: the kind's card height, plus `ID_LINE_HEIGHT` 16 with an Expert id. Badges beside the title: a card with badges lower than 54px (34px of text centred, the badges reach 10px into the card: every kind but systems, actors and zones) and every compound card add `titleBadgeRoom` (the badge row's width, `ceil`) to the title line, also beyond `CARD_MAX_WIDTH`. A compound card gets the width as `elk.nodeSize.minimum`, written `(0, w)` (`minimumWidth` in `layout-view.ts`): ELK 0.12 applies a compound's minimum transposed with `INCLUDE_CHILDREN` top-down; `test/elk-minimum-size.test.ts` pins that and fails, naming the switch to `(w, 0)`, once an elkjs upgrade fixes it | `ElementNode` draws icon, title, meta line and the id line (`IdLine`); they truncate only beyond 250px (the title's tooltip and the aria label keep the name); the title row's right padding is `titleBadgeRoom`, so a title truncates before the badges (`right-2`, 4px or more apart) |
| Edge label row | the box `layout.label` | `edgeLabelSize`: text (12px on 16px lines, `px-1`) + one chip per step (20px, wider from two digits) + badges (icon, code or count text, border, padding), `gap-1` apart. The text wraps to two lines at most `EDGE_LABEL_TEXT_MAX_WIDTH` (140px, `px-1` included), exported: `edgeTextLines` breaks it greedily at spaces into lines of at most 132px (a browser wrapping the narrower real glyphs never needs more lines); more than two lines, or a word wider than a line, take both lines in full; a generated label stays on one line. 34px high with two lines, else 20 with chips or badges, else 18 | `CanvasEdge` gives the row exactly the box's size, centred; chips and badges never shrink; the text (`text-center`, at most `EDGE_LABEL_TEXT_MAX_WIDTH` wide also without a box) wraps to two lines (`line-clamp-2 break-words`) only in a box at least 32px high or without a box, else it stays on one line (`truncate`); either way it ends in an ellipsis if a translation is longer than estimated |
| Compound element card header (system, zone, Stammdaten object, container) | `compoundHeaderHeight(node)`: `COMPOUND_HEADER_HEIGHT` (42 = 8px padding, 18px title, 16px meta line), plus 16 for an Expert id's line, both exported; `compoundHeaderBoxes`: the text box (from the card's left edge, `cardContentWidth` wide, at most the card) and the badge box (top right, `BADGE_OVERHANG` above the card, 20px high, badges' width + 8 to the right edge) | `compoundPadding` top = header + 10 (a child's badge sits 10px above it), plus the detour room and lanes of a card whose routes need detours ("Header text"); no route crosses the text or badge box | `ElementNode` draws icon, title, meta line and id line in a header block of exactly that height (`overflow-hidden`, `px-3 pt-2`, `gap-2`), badges `-top-2.5 right-2` |
| Group lane label row | `laneLabelBox(group, badges, lane)`: 16px in from the lane's left edge, 10px below its top; the label in uppercase (`laneTextWidth`: `textWidth` at 12px plus 0.04 em per glyph; a generated one by `LANE_LABEL_LENGTHS` × 0.82 em, 0.78 per uppercase glyph plus the spacing, without `labelText`; a removed org unit's " · entfernt"), the change chip (as a card's) and the badges, 8px apart; at most the lane's width − 32; 16px high, 20 with badges; the keep-out box adds 4px before and 8px after it, within the lane. The lane is at least as wide as the row plus its 16px insets and, with a severity or the focus, its 1.5px border on both sides (`laneMinWidth`, `laneBorderWidth`): a lane with members gets it as `elk.nodeSize.minimum` `(0, w)` (as compound cards), an empty one as its width (`emptyGroupSize`, at least 144, 56 high, no upper bound), so the label never truncates (`expectLaneLabelsFit` over every example view: the row as `GroupNode` draws it, `laneRowWidth`, against its content) | `GROUP_LABEL_ROOM` (40) above the members, plus 8px per route under the label (`lanePadding`); no route crosses the row | `GroupNode` draws the row `top-2.5 left-4 right-4`, `gap-2`, label `text-xs` semibold uppercase `tracking-[0.04em]` (truncates), `ChangeChip`, `Badges` |
| Collapsed group card | the group box | `collapsedGroupSize(group, badges, labelText?)`: `COLLAPSED_GROUP_HEIGHT` 64 (label row 10px from the top, count line 32px from the top and 20px high, 12px below); as wide as the wider of the label row (`laneRowContentWidth` without badges, plus 32px for the open button on an org unit that is not removed) and the count line (`countLineWidth`: 12px regular, parts `" · "` apart, each its text with `labelText`, else its count and the kind's nominal length `GROUP_COUNT_LENGTHS`) with its badges 8px after it (`badgesWidth`; a `changes` badge has no icon and the nominal word length 11), plus the 16px insets and the lane's border; at least 144 | `GroupNode` with `group.collapsed`: the label row `top-2.5 left-4 right-4` (`h-4`, the open button at its end), the count line `top-8 left-4 right-4 h-5` (`text-xs`, `gap-2`, then `Badges`); the chevron sits in the left inset (`left-0 top-2.5`, 16px) on every collapsible group and takes no room |
| Capability tile | the node box | As wide as its column's content (`capability-columns.ts`), at least `tileMinWidth(name, tileText)`: the name (14px semibold) in at most two lines with every word whole (`tileNameLines`), a bucket line whole and a line of names' label (`tileLineWidth` without the names; nominal lengths 19 for the gap, 12 for the count, 10 for "Prozess:", else 17); + 27 (padding, 1.5px border); min 112. `tileHeight`: 56px (name and second line), 18 more for a two-line name, 16 more for a third line | `CapabilityTile` centres the lines in its box; the name wraps (`line-clamp-2`), the lines under it truncate (a line of names keeps its text as tooltip); the SVG export draws the same name lines (`tileNameRows`) |
| Capability compound (domain column, nested capability) | the node box | `elk.nodeSize.minimum` = its heading line (domain: 15px name + badges; nested: name and bucket text, 12px plus " (n)" for an overlap, `bucketTextWidth`, on one line, plus `capabilityBadgeRoom`, the badge row's width, when it has badges: its heading starts 8px from the top, within their reach); `CAPABILITY_PADDING` top = 28 + 10 | `DomainColumn` / `CapabilityTile` with children (its right padding is `px-3` plus `capabilityBadgeRoom`, so the heading truncates before the badges) |

- **Text estimate** (`textWidth(text, size, weight)`): IBM Plex Sans's own glyph advances and
  kerning, the font the app bundles from its own origin (ADR-0019). `src/layout/plex-advances.ts`
  is generated from IBM's font files (`node scripts/text-widths.mjs advances`;
  `scripts/text-widths.test.mjs` fails when it is stale, e.g. after an IBM Plex upgrade). Per glyph
  its advance, rounded up to whole pixels where a renderer without subpixel positioning would round
  it so (`max(px, round(px))`), plus the kerning of pairs Plex moves apart; pairs it moves closer
  keep their room. Weight `"regular"` (400) for the meta line, the change chip and the names on a
  tile line; `"semibold"` (the default, the wider of 600 and 400 per glyph and pair) for titles,
  badges, step chips, lane labels, headings and text drawn in either weight (edge labels are 600 in
  a warning or error tone, bucket text with some looks). The table holds every glyph of the faces
  the canvas bundles (Latin1, Latin2 and UI arrows from Pi: ASCII, Latin-1, Latin Extended-A, „‰“, „™“,
  the typographic marks; a glyph wider than an em, „‰“ at 1.31–1.36 em, has its own advance).
  Other letters count as their base letter (é → e), anything else (the `system-ui` fallback,
  e.g. "→") as 1 em. Ids: IBM Plex Mono, 0.6 em a
  glyph (`monoWidth`). `test/layout-room.test.ts` checks both against the example's de/en texts
  measured in Chromium (`test/fixtures/plex-widths.json`, `node scripts/text-widths.mjs measure`;
  re-run it after an IBM Plex upgrade or when the example's texts change): never below them, at
  most 6 % + 1px above (5 %, which re-measured the example's newer texts: short texts of
  narrow glyphs or closely kerned pairs, "Schritt-Nr." and "UMSATZ_TAG" at 13px, come to 5.2–5.3 %;
  30 %, when the estimate also covered Segoe UI).
- **Generated labels** (i18n keys, translated in the browser) get nominal lengths in lowercase
  letters: 16 for edge labels, 17 for heatmap bucket keys (the tile lines' own labels: 19, 12, 10), a count plus 7 for count badges; finding
  finding badges show their code in every language; Key-User graphs also retain their exact diagnostics for a host-rendered full-message tooltip, without changing the label or measured box. With `layoutView(graph, { labelText })` (apps/web's view worker passes i18next's `t` of `ui` in the page's language) every `ViewLabel`
  that is sized is measured as its text instead: heatmap buckets, edge labels (a generated one then
  wraps like a name), badges (also `titleBadgeRoom`, which diagram-ui calls with its translation),
  a summary card's title and an empty group's label; deterministic per language. The meta line's
  `enums` labels keep their nominal lengths either way. Without `labelText` (the CLI, MCP, VS Code
  preview, the tests' golden layouts) the layout is the nominal one. A card's meta line has one per value
  (`META_LABEL_LENGTHS`: every known system category, asset kind and element kind, the fewest
  letters that cover its wider translation; 4 for the local marker), so a card is only as wide as
  its own label needs; an unknown system category is shown as written and measured as text.
  `test/i18n.test.ts` checks every German and English text against its room, so a longer
  translation fails there: raise the length in `sizes.ts`.
- **Expert ids** on their own line under the meta line are set in IBM Plex Mono:
  `monoWidth`, 0.6 em per glyph (Plex Mono measured in Chromium; the Consolas fallback is
  narrower).

## Arrangements (centred system contexts)

`layoutView` lays views out in layers (`arrangement: "layered"`, the default). `arrangement:
"centred"` lays a landscape with a focus out with the focus in the middle and its neighbours
around it (`centred.ts`, `grid-route.ts`); `contextArrangement` (`arrangement.ts`) chooses it for
a system's context (L2 with a focus) in the web and `c4visual export` (department and site contexts stay layered). Rules, work budgets and measures: notes/cleaner-lines.md ("Centred
context views").
