# Landscape

| Level | Content |
|---|---|
| L0 | All systems, actors, zones with assets; interfaces; actors' `uses`. Departments' usage is node data (`details.usedBy`), not edges |
| L1 department | Focus group with roles, processes (not the archived ones, `activeProcesses`, #272), local systems, Stammdaten it maintains (`leading` edges); systems/modules used by it, its roles and its process steps; interfaces between drawn nodes |
| L1 site | Systems, zones and assets at the site; interface partners elsewhere as `context` |
| L2 | The system (`focus`); users (department groups with roles); interface partners; Stammdaten it leads/consumes (+ transaction data it creates, Experts); from `LEADING_DATA_SUMMARY_MIN` (3) led objects on, those objects as one summary node (below) |
| L3 | The system with modules or containers/components; relationships; users; partners as `context` |

**Summary of the Stammdaten a hub leads (decided in the review):** when the L2 focus
system leads (the object or one of its groups) at least `LEADING_DATA_SUMMARY_MIN` (3)
master-data objects, those objects are one node instead of a row of cards: id
`summary:leadingData`, `kind: "masterData"`, `element` = the focus
system, `label: ""`, top level, and `summary` (`ViewNodeSummary { kind: "leadingData", label,
elements }`, `NODE_SUMMARY_KINDS`): `label` = `views.landscape.summary.leadingData` with `count`
(the objects), `elements` = the keys it folds (sorted): the groups and objects it leads. Its one
`leading` edge (`edge:leading:summary:leadingData|<system>`) stands for the led keys and the
leading system or parts. A group of those objects that the system only consumes has no node: one
`consumes` edge per system leading it runs from that system to the summary
(`edge:consumes:<leader>|summary:leadingData`, elements = the consumed groups and the leader; the
leader is added to the view if the filters keep it), decided by the maintainer. Like
every `consumes` edge it runs to the consumer, so the arrow shows the data flowing into the card.
Without a drawn leading system (none declared, or filtered out) the group keeps its own card and
`consumes` edge to the system. Findings on a folded key, or on its object or another group of it
when that has no node of its own, attach to the summary (`Landscape.resolve`). An object of a
group it leads is folded also when the system is among the object's own `consumers` (no card, no
edge: the object has no leading system). Objects the system only consumes keep their nodes. `itemElement` gives no element for it (no element panel); the web
app opens the Datenhoheitsmatrix. With fewer led objects the L2 view is as before. The example's
ERP leads five, with the PLM's and the CRM's `consumes` edges (Key user L2 by department 3430 →
1740 px wide, by site 3100 → 1730, ISA-95 3070 → 1920, then 1690 with the bands aligned up; see `layout-budget.test.ts`).

Grouping applies to systems, actors, zones and top-level assets: **department** = owner
(`unowned` without, zones/assets in the `ot` band); **site** = the one declared site
(`companyWide` for none or several); **isa95** = band by category. Externals always go to
`external`. Departments that are users or the L1 focus are groups too (the same group as the
owner group when grouping by department). Data and process nodes have no grouping.

Management collapses zones (`collapseZones`): an asset that passes the filters is never a card;
it draws its zone (as its container would be drawn for the other audiences, whether the zone
itself passes or not) and counts in the zone's `collapsed` badge (`badge:<zone>:collapsed`).

### Collapsed groups (`landscape/collapse.ts`)

Decided by the maintainer ("Full click-through"): a large landscape starts as an overview
of collapsed groups, each opens on a click. `collapseGroups` runs in `deriveView` on the derived
landscape, after the change overlay (the base of a comparison is never collapsed) and before
`labelOnDemand` is set.

- **Which groups:** every group that holds cards and neither is nor holds the view's focus
  (`emphasis: "focus"`) gets `collapsible: true`, at every level and for every grouping. The
  request picks among them: `collapsed: "all"`; a list of group ids (other ids are ignored);
  `"auto"`: at L0 every group when the audience's `collapsedOverview` is set (Management) and
  no filter is (any of `ViewFilters`, a filter asks for its cards), or the landscape has
  more than `COLLAPSE_AUTO_MAX_CARDS` (40) cards (nodes not drawn inside another node); at L1–L3
  every collapsible group once the cards plus the collapsible groups are more than that limit
  (each lane takes about a card's room: a label row and padding), else none; absent: none, so
  every caller that does not ask gets the graph as before plus the flag. *The context rule
  (readable at company size): following the maintainer's "readable"
  requests. The demo company's ERP by department (32 cards, 18 lanes for Management) opened about
  4100 px wide; collapsed it is about 1850 × 1350. Every example context (L1 of Vertrieb, L2 and L3
  of the ERP, every grouping and audience) stays under the limit and is unchanged;
  `test/collapse.test.ts` pins that and both sides of the limit.*
- **A collapsed group** keeps id, kind, label, emphasis and change, loses its member nodes and
  gets `collapsed.counts` (`ViewGroupCount { kind, count, label }`, the cards it held by kind in
  `GROUP_COUNT_KINDS` order: system, actor, zone, asset, role, process, masterData,
  transactionData; modules, containers, components and attribute groups are parts of a counted
  card; ghosts are not counted; the assets of Management's collapsed zones, which the expanded
  view shows only as the zone's `collapsed` badge, are counted from that badge), `severity` = the highest inside, one `findings` badge
  (`badge:<group>:findings`) with the counts and codes of the finding badges of the group, its
  members and the edges inside it, and with a comparison one `changes` badge
  (`badge:<group>:changes`: the members and the edges inside it with a `change`; an interface
  between two of its systems is marked on its edge only).
- **Bundled edges:** an edge with both ends in one collapsed group is not drawn. Every other edge
  with an end in a collapsed group is in one bundle per kind and pair of drawn ends, id
  `edge:<kind>:<first>|<second>` (ends sorted), built by `bundleOf` (one builder with
  `bundleEdges`): `elements` the union, `bundle.count` the live interfaces of an `interface`
  bundle (`bundleCount`: a removed interface's ghost is not counted; when all are ghosts, and for
  any other kind, the bundled edges), `label` `{ text: "<count>" }`
  (never `labelOnDemand`: the overview shows the counts), `bidirectional` when the edges run both
  ways, `status` only what every interface behind it has (from the model, since an aggregated
  edge's status is a union; so `manual` only when all are manual), the highest `severity` and one
  `findings` badge of the bundled edges, their common `change` (`changed` when they differ), no
  details. It points from the end most of its edges start at (the first id on a tie); the canvas
  draws no heads. The legend is rebuilt.
- Since the cleaner lines ([cleaner-lines.md](cleaner-lines.md)) every view bundles
  the same way where several edges of one look join the same two boxes (`bundleEdges`, which
  also sets `bundle.edges`); a collapsed group's bundles go through it too and merge where a
  part's line now ends at its system.
- **Nothing is dropped silently** (`test/collapse.test.ts`, every grouping and audience): node
  counts, interface counts and finding counts add up to the expanded view.
- **A group without cards** (`cardEmptyGroups`, after the maintainer's
  live run: the demo company's MES context drew IT, Produktion and Teilefertigung as empty
  frames) is drawn as a collapsed group's card, never an empty frame: a user department in a
  context whose audience hides roles (Management), or a department that uses the system itself.
  Its `collapsed.counts` count the roles behind its lines (`role`, from the edges' `elements`;
  none when only the department is the user). It is not `collapsible` (nothing to open), so no
  chevron and "Alle aufklappen" ignores it; its edges and badges stay. Every view runs it after
  `collapseGroups`.
- **Layout:** a collapsed group is a leaf of fixed size, `collapsedGroupSize` in `sizes.ts`
  (table below); nothing else in the layout knows about it, and expanded views lay out as before.
  The 120-system synthetic model of the test lays out each overview in well under 2 s on a canvas
  under 2400 px.
