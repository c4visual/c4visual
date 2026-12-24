# Cleaner lines

Decided by the maintainer, after his screenshot of the Vertrieb context (L1 by
ISA-95 level, Management): every relation was its own line (Order-to-Cash sent five strands a few
px apart), lines ran into the ERP card and behind its module cards, left and entered cards at
arbitrary points, and the line to the LVS ran far around the level-4 band. Five rules, the same
for every view with edges; nothing is keyed to a view, an element or the example. The rule text
for audiences is in docs/design/README.md (Diagrams, "Cleaner lines").

## Where a line ends (`drawnEnds`, `bundle-edges.ts`)

An edge to a part of a system (module, container, component: a node drawn inside a `system`
node) from outside that system's card is drawn to the outermost system card that holds the part
and not the other end. The graph keeps the part as the edge's end (`source`/`target`), so the
details and the element panel (`itemElement`: the edge's first element, the part) name it; only
the layout routes to the card (`Structure.ends` in `elkEndpoints`). The parts of the view's focus
(`emphasis: "focus"`: L3 of a system) keep their lines: they are what the view shows. Attribute
groups in a Stammdaten object and assets in a zone are not system parts and keep theirs (the
Stammdaten map is about which group a system leads). Chosen over a short line inside the box to
the module: that would be a second line for one relation and cross the card's header.

**No line between a box and a box it lies in** (`nestedEnds`, `graph-builder.ts`): an edge whose
one end holds the other, directly or further out (a department group's `uses` edge to the system
drawn inside it, where Management draws the department for its role), is never drawn, in any view,
nor as a removed ghost of the change overlay; the containment already shows it, and edges to
anything outside stay (`test/edge-ends.test.ts` checks every view family).

## One line per pair of boxes and look (`bundleEdges`)

Runs in `deriveView` on every view type after the change overlay and collapsed groups, before
`labelOnDemand`. Edges whose drawn ends are the same two items, in either direction, with the same
look (`lookOf`: kind, finding tone error / warning, manual status, comparison `change`) become one
edge, as a collapsed group's bundle: `elements` the union, `label` `{ text: count }`,
`bundle.count` (`bundleCount`: the live interfaces of an interface bundle, else, and when all are
ghosts of removed interfaces, the edges; a collapsed group's bundle counts its own count; one
builder, `bundleOf`, for both), `bundle.edges` (the ids of the edges it stands for, sorted), the direction
most of its edges take, `bidirectional` when they go both ways, the status every interface has
(`bundleStatus`), the highest severity, one `findings` badge (`findingsBadge`), the common change
(`bundleChange`), no details. It keeps the id of its first edge (by id): a selection of or link to
that edge finds it; `drawnItem` maps the others through `bundle.edges`. Edges with journey steps
are never bundled. A single edge stays as it is. Since two-edge cycles (CRM → ERP and ERP → CRM)
are now one line, ELK no longer reverses one of them, and no example route ends on a card's side
(the size budget checks every route's first and last segment are vertical).

## Spacing (`ELK_LAYOUT_OPTIONS`, `COMPOUND_SPACING_OPTIONS`)

Top level: 16 px between lines (`edgeEdge`, was 12) and between their horizontal runs from layer
to layer (`edgeEdgeBetweenLayers`, ELK's default 10), 24 px between a line and a card (`edgeNode`,
was 16), 20 px between a line and the layers (`edgeNodeBetweenLayers`, was 16). Inside groups and
cards 14 px between lines (was 10), 16 px to cards (was 10), 14 px between layers (was 10).
`elk.spacing.portPort` 16 was tried and left out: L2 by department (Management) 1030 → 1330 px
high for no gain.

## The counts beside their lines (`placeLabels`, `shortcuts.ts`)

ELK gives every edge label a layer of its own, so a count would push the boxes apart. A bundle's
label row goes to ELK neither as a label nor as `labelled` for the rows (`elkLabelled`); after the
routes are final (shortcuts and header clearance) `placeLabels` puts it beside its route: the
longest run first, its middle first, then outwards, on either side, `elk.spacing.edgeLabel` away,
where it overlaps no card (other than the route's own ends' holders), header text, lane label,
other label or route and stays inside the drawing; else at the middle of the longest run.

## The short way (`shortcutRoutes`, `shortcuts.ts`)

ELK leads an edge into another group through ports on the group's border, and where a group or
band lies in the way the route runs around its outside. Groups are backgrounds: `shortcutRoutes`
replaces a route of four or more segments by a plain shape with the same leaving and entering
sides: one straight drop where the two sides overlap, out-across-in (V-H-V; H-V-H transposed)
from any point of the two sides (ELK's own ports first, then up to 16 spread along each side),
or, where neither leg reaches the other's height, out-across-on-across-in from the route's own
ends. A shape is free when it runs through no card (cards that hold its ends excepted), header
text, lane label row or other label (6 px clearance) and along no other route closer than 10 px;
of the free shapes the one that crosses the fewest routes, then the shortest (`length + 24 ×
bends`), replaces the route only when it is at least 32 px shorter and crosses no more routes,
with its label (if any) moved to a free place beside it. The longest detours go first, two
passes. Work is a count (`SHORTCUT_BUDGET`, 60 000 candidate checks per pass,
`LayoutWork.shortcutWork`), never time; the 120- and 140-system scale views stay within it. Runs
in `readLayout` after `withoutBacktracks`/`withoutStubs` and before `clearHeaders`, which keeps
its rules for header text and lane labels.

The straight drop is weighed wherever the leg from the source reaches the last 8 px grid point
before the target (`reach` steps on the grid and never passes the end) and the whole run is free;
the gap between the ends need not be a multiple of the grid (before 2026-12-02 it had to be, so
most drops took a 4–8 px jog just above the target). Measured on the example: the Stammdaten
map's export golden lost such a jog; two families' crossing budgets rose (L1 by ISA-95 level,
Management, 4 → 6: the Vertrieb's line to the FiBu now drops straight, so the Kundenstamm's
leading line beside it no longer joins it in a trunk and jogs across; L3 by site, Expert, 0 → 1:
the ERP's line to the WMS drops straight across one line instead of five runs).

## Effect on the example (234 views of the size budget)

Crossings 477 → 309, bends 6128 → 4079, total route length 910 000 → 754 000 px, route ends on a
card's side 8 → 0. Most views are higher (spacing), many narrower, some wider where the bundles
change ELK's layering; every budget was measured again (`test/layout-budget.test.ts`, its comment
lists the largest changes). Graph-structure snapshots and the export goldens (views and CLI)
changed with the bundles and the layout.

# Lines round two

Decided by the maintainer ("Merge now, then round two", after the pictures of the
cleaner lines): the review of round one's pictures found counts and interface labels floating
far from their lines (beside a heading, 30 px from a dashed line), four or five lines side by side
into the top of the CRM or the ERP, and lines from the external group around the level-4 band.
Three rules, generic for every view with edges; the audience text is in docs/design/README.md
("Lines round two"). Pictures (before = main, after, centred) are outside the repo
in `C4visual-review/lines-round2-2026-11-16/`.

## Labels on their line (`labels.ts`, `placeLabels`)

Runs last in `readLayout`, on the routes as drawn (after the short way, header text and lane
labels, trunks), for every label row: ELK's labels and the counts (`lateLabelled`) alike. Places
are weighed nearest the route's middle (by length) first, in four phases: centred on the line
within the middle half of the route, beside it there (`elk.spacing.edgeLabel` away), then the
same anywhere along it. A place keeps `BEND_MARGIN` (8 px) from where its run turns and
`END_MARGIN` (16 px, the head) from the route's ends. Free: inside the drawing, over no card
(other than the route's own ends and their holders), no header text or lane label row (grown by
`HEADING_CLEARANCE`, 12 px), no label placed before; no other route closer than
`ROUTE_CLEARANCE` (8 px: closer, the label reads as that line's); its own route only along the
run it sits on; never on or beside a stretch another route shares (a trunk). The labels with the
fewest free places go first (counted before any is placed, `countFree`), then by edge id, so a
label with room to spare never takes the one place another had (the o2c journey's
"Lageraufträge" and "Warenbewegungen"). Where nothing is free: ELK's own box if it still lies
free beside the route, else the place the fewest lines run through (a line along the label
counts `ALONG`, 3), else (relaxed) the least crowded place over a line or label, else ELK's box
or the middle of the longest run. Work is a count (`LABEL_BUDGET`, `LayoutWork.labelWork`).

The canvas draws a row centred in its box, the text on a surface of its own; the standalone
export now draws it the same way (`labelRow` in `export/svg.ts`: text block, step chips, badges
at the canvas's widths `badgeWidth`, side by side, no filled box). Before, the export stacked
them left-aligned in a filled box, so a label beside its line looked up to 30 px away from it.

## Trunks (`trunks.ts`, `joinTrunks`)

After `clearHeaders`, before the labels. Route ends on a box's top or bottom (a vertical end run)
are grouped by box and side; within a side, neighbours (sorted by x) with the same key and at
most `STRAND_GAP` (24 px) apart form a group. The key is the drawn look (`trunkEnds` in
`layout-view.ts`: the tone as the canvas maps it, neutral for a removed comparison line whatever
its kind, and a removed comparison line's dashes) and whether the line
has a head at that end (kind, steps, `bidirectional`, none on a bundle; turned edges swapped). A
group joins at the farthest height (on the 8 px grid from the box, at most `HEIGHTS` tried) where
every member still comes steadily towards the box, the crossing points lie within the box's width
and at most 24 px apart, no member turned just above it (a jog under `MIN_JOG`, 12 px), the run
across and the trunk pass no card, header text, label row, box border (`BORDER_GAP`) or other
route (`ROUTE_GAP`), cross no more lines than the strands they replace, and every member with a
label keeps a stretch of its own long enough for it (`hasRoom`: the label and 16 px each side).
The trunk lies on a member's own x: the one that crosses fewest, then nearest the middle. Work is
a count (`TRUNK_BUDGET`, `LayoutWork.trunkWork`). Lines of different kinds or heads that alternate
along a side (the ERP's top in its own L2 context: interfaces with a head into the ERP between
`uses` and `leading` lines without one) stay apart: joining them would cross the lines between or
mix heads.

## The short way across lines (`shortcuts.ts`)

A shape's score is `length + BEND × bends + CROSSING × crossings` (`CROSSING` 160 px), and it
replaces the route when that is at least `MIN_GAIN` lower; round one took no shape that crossed
more routes. Other routes' labels are no hard obstacle any more (they are placed afterwards): a
shape through one counts `LABEL_CROSSINGS` (1) more and is taken only where that label still finds
a free place on or beside its own route (`labelBeside`, else `freePlaceOnLine` from `labels.ts`;
a check only: the places found are not kept, `placeLabels` places every label afterwards);
the route's own label must still find room beside the new shape, as before. 240 px per crossing
was tried: the landscape by ISA-95 level kept its detours around the level-4 band.

## Effect on the example (246 views, measured as round one)

Crossings 309 → 352, bends 4079 → 4223 (the trunks' joins), route length 754 227 → 746 566 px,
length beyond the ends' own distance 53 160 → 45 732 px (−14 %), labels touching their line
7 → 507, labels more than 6 px from it 0 → 0, distinct route ends per box side 1463 → 1291
(−12 %). Sizes unchanged (two L1 by site families 8 px lower). The crossing budgets of 13
families rose by 1 or 2 (`test/layout-budget.test.ts`). Not fixed in the pictures: on the
landscape by ISA-95 level (Ebene 4 open) the line from the external group to the
Ersatzteil-Webshop and the ERP's line to Ebene 3 still run around (a straight way would leave
"Artikel und Preise" or "Umsätze je Lieferant" no free place); the ERP's top in its own context
keeps one line per kind.

## Centred context views (`centred.ts`, `centred/`, `grid-route.ts`, `arrangement.ts`)

**Decided by the maintainer: centred for system contexts only** (after the pictures: department and site contexts crossed more than layered).
`LayoutViewOptions.arrangement: "centred"` (default `layered`) lays out a landscape with a focus
this way; `contextArrangement(request)`, the one place that decides, asks for it for a system's
context (L2 with a focus) and for nothing else. The web's view worker (canvas and SVG export) and
`c4visual export` call it, so the canvas and the exports draw the same layout. Generic: nothing
is keyed to a view, an element or the example.

- **The steps** (`layout/centred/`), each a module function that takes what the steps before it
  returned, read-only, and returns its own result: `centredContext` (lanes, blocks, units, focus,
  the lines between units; undefined where the view stays layered) → `laidOutUnits`, `laneOrders`
  → `balancedSides`, `baseGaps` → per attempt `placeUnits` → `sceneOf` (boxes, headings, gaps,
  lanes, lines) → `linesOnTheirWays` (`candidatePorts`, `spreadPorts`, then `arcs`, `channels`,
  `gridRoute`; both layings are returned and compared, nothing is rolled back) → the centred
  drawing, its labels and its problems (`centred.ts`). The one shared counter is `WayWork`, the
  expansions over every attempt.
- **Units and blocks.** A card outside a card (with its children) or a collapsed group is a unit,
  laid out alone by the layered layout (a card without children just takes `nodeSize`). A lane
  (a group drawn open) is a block of its units side by side, at most `ROW_MAX` (6) in a row,
  ordered by where their lines meet the focus (then the layered layout's order of the lane); where
  lines come in from above, its units start after its label row. Lines between units of a lane
  that are not side by side (or carry a label) run as nested arcs along the lane's far side, in a
  band the lane keeps for them (a channel per line, a labelled one as high as its label).
- **The focus.** A focused card in a lane stands in the middle of the lane, its lane mates in a
  column left and right of it (mates whose lines run into it left, the others right); a focused
  lane shows its units in rows, ordered (up to `SWEEPS` sweeps) by where their lines go; a
  focused card outside any lane stands alone.
- **Balanced sides** (the rule chosen for goal 1). Each neighbour's preference is the share of
  its lines into the focus minus the share out of it. Sorted by it, the neighbours split into two
  halves as equal as their number allows; the odd one goes where its preference points. The
  receiving half (lines mostly into the focus) above, the other below. Around a focused lane or a
  focused card among mates the blocks take only those two rows (beyond `ROW_MAX` the last of a row
  go beside); around a lone focused card a half of three or more hands its weakest third to the
  side (upper half left, lower half right).
- **Centre.** The drawing reaches as far on each side of the focus as on the other: the focus is
  in the middle for one neighbour (the other half stays empty), two, or many.
- **Sides of the lines.** A line leaves or enters the focus on the side that faces its neighbour
  (the row's or column's side); a neighbour's end takes the side that faces the focus, else one
  facing the other end (`OFF_SIDE` 160 more), else any (twice that). First each line's sides are
  chosen (`gridRoute` from each candidate side's middle, each line alone), then the ends spread
  along each side: lines turning towards the side's start first, straight ones, then those
  turning towards its end; lines to a facing side keep the order of how far they reach, arcs back
  to a side facing the same way the reverse (the longer arc outside). A line alone on two facing
  sides with a common stretch runs straight; a line's end on a lane border sits across from its
  other end. Where an end on a compound card's top would lie under its badge box (which reaches
  above the card; the line's last stub runs straight out of its port), the ends of that side
  spread only over the stretch left of it; an end at most where the box starts is clear.
- **Laying the lines.** Lines straight across a gap next to the focus get a channel each, in the
  order that keeps them from crossing (`channels`: those moving towards the side's start first,
  nearest the near side first; then those moving towards its end, the last nearest it); arcs along
  a lane's far side by `arcs`; the rest by `gridRoute`: weighted A* (`GREED` 1.5) on the grid of
  the boxes' edges (16 px out), the middles of the gaps and lanes every 12 px in the gaps around
  the focus; a bend 40, crossing a laid line 80, along one 6 per px, within 16 px of a card or of
  a lane that holds neither end 4 per px; never through a card, a lane that holds neither end,
  header text or a lane label row. The lines are laid twice (the second time ordered by the first
  laying); the one that crosses less stands.
- **Labels** by `placeLabels` with `clearance` 6 px from every card (its own ends included, not
  the cards that hold it), every lane border (`borders`: wholly inside or outside) and every
  other label. A label that still touches, a line that found no way within its budget or runs
  through what it must not: the gaps grow by 32 px and the drawing is laid again, at most three
  times; the attempt with the fewest such problems stands.
- **Work.** `GRID_BUDGET` (40 000 expansions) per line and `CENTRED_WORK` (1 500 000) per view
  over every attempt, then plain out-across-in shapes. `onWork` is called once per
  `layoutView` call: the units' layered sub-layouts, the expansions (`LayoutWork.gridWork`) and
  the label places, plus the layered layout's own when the view falls back to it. A view stays layered where centring would
  not help: more than `MAX_UNITS` (64) units, or a focus card with more than `MAX_FOCUS_LINES` (30) lines
  (the ERP of the demo company: 43 to 61 by audience; a count, not the card's size, so colouring
  a view never switches its arrangement). Measured on this machine: the example's and the demo company's
  other system contexts 0.1–0.5 s each.

Tests: `test/centred-steps.test.ts` (each step alone, on hand-made graphs of equal cards; the
layout of the units and the order in a lane with a stub layout function) and
`test/centred.test.ts` (the rules on the example's ERP, Vertrieb and Werk A contexts,
synthetic foci with 1, 2, 5 and 20 neighbours, a focus with more than 30 lines, the layered
layout without the option or a focus (on a synthetic focus with 5 neighbours), the rule
that chooses the arrangement), with the measure in
`test/arrangement-measure.ts` (size, crossings, bends, focus offset, line ends per side of the
focus, labels touching, lines through).

Pictures (outside the repo, `C4visual-review/centred-2026-11-17/`, 1920 × 1080, German, light, the
example on main, Management and Key user, before = layered, after = centred), the 14
views together: crossings 15 → 25, bends 336 → 252, labels closer than 6 px to a card, lane
border or label 15 → 0, lines through a card or lane they do not connect 2 → 0, focus offset from
the drawing's middle up to 40 % of its height → 0. The ERP, PLM, CRM and LVS contexts have no
crossing; the department and site contexts (a focused lane) cross more than layered (Vertrieb
Key user 4 → 10, Werk A Management 1 → 5): their lanes' many lines to many units cross in
the gaps. Not fixed: a line may still run through a label where no place is free; the small focus
card's sides carry ports 7 px apart (ERP: three lines each left and right); centring leaves an
empty half where the neighbours on one side are much taller (Werk A).

After the decision (system contexts only) and the larger demo company: its CRM, PLM, LVS
and MES contexts are centred (pictures `demo-company-*-context-management.png` in the same
folder); its ERP context (about forty neighbours) stays layered by the `MAX_FOCUS_LINES` rule, since centred
its lines met the small card as one dense bundle.
