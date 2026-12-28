# Public API

Everything is exported from `src/index.ts`; `test/index.test.ts` pins the runtime exports.
`COMPOUND_HEADER_HEIGHT` (px) and `compoundHeaderHeight(node)` (that plus the Expert id's line) are what `diagram-ui` renders a compound card's header with, `EDGE_LABEL_TEXT_MAX_WIDTH`
(px) the widest an edge label's text is drawn, and
`titleBadgeRoom(kind, badges, compound, labelText?)` the room a card's title row keeps free for its
badges (see "Room for what the canvas draws"), `capabilityBadgeRoom(badges, labelText?)` the
same for the heading of a nested capability with children. `LabelText` is the type of
`layoutView`'s `labelText` option. `tileText(node, colorBy, bucket, refs)` (`TileText`, `TileLine`,
`TileLineKind`) is what a capability tile shows under its name (see "Capability heatmap"):
`diagram-ui` draws it and the layout sizes the tile for it. `landscapeColorProperties(model)` is
the list of property keys the landscape colours by (the web's select and the CLI's
`export landscape --color-by`; see notes/landscape-answers.md).
`landscapeColorValues(model, property)` lists that property's values in scale order as the
facets its cards get (value, label, grade): Administration · Farben picks a colour profile's
colours for these (ADR-0039).
`contextArrangement(request)` is the arrangement `layoutView` lays the view of `request` out in:
`centred` for a system's context (L2 with a focus), else
`layered` (department and site contexts too; see notes/cleaner-lines.md). The web's view worker
and `c4visual export` pass it, so the canvas and the exports agree. `width`, `height`: the canvas the view is drawn in, px at zoom 1; only the capability map reads them (its
column count and width follow them, notes/layout.md; without them `CAPABILITY_MAP_WIDTH` ×
`CAPABILITY_MAP_HEIGHT`).
`heatmap.order` lists the tiles in the declared order (notes/capability-heatmap.md).

```ts
const graph = deriveView(model, request, diagnostics, { stepSequences }); // sync, pure
const compared = deriveView(head, request, diagnostics, { changes: { diff, base } });
const laidOut = await layoutView(graph);                                  // async, elkjs
const shown = await layoutView(graph, { labelText });                      // labels by their text
const map = await layoutView(heatmapGraph, { labelText, width: 1500, height: 900 }); // value-chain columns
const target = previewTarget(model, key, { audience: "expert", ref });    // sync, pure
```

- `previewTarget(model, key, { audience, ref }) → PreviewTarget | undefined`: the view of the
  declaration `key` in a live preview (Editor designs, "Vorschau"). `audience` is this package's
  `Audience` (the caller maps a user's role, e.g. web's `keyuser` → `keyUser`), `ref` goes into
  the request. `PreviewTarget { key, view, focus?, request, selection }`: `view` (`PreviewView`)
  names it for the meta line (`editor.preview.view.<name>`): `systemContext` · `landscape` ·
  `company` · `journey` · `masterData` · `masterDataAll` · `capabilities`. A system or one of
  its parts gets L2 (the part as `focus` of the request, `focus` = its system); an interface the
  L2 of the system it starts at (else where it ends; else L0) with `edge:<interface key>` as
  `selection`; a department or site L1; a role its department's L1 (L0 without one); actors,
  zones and assets L0 focused, the company and anything else L0 (grouping `department` for
  every landscape); a process its journey; a Stammdaten object or group the object's map;
  transaction data the map of all objects; a capability the heatmap focused on it. Spec 1.1:
 a field the view of its record (its object's map with its group, else the object, as
  `selection`; a field of transaction data the map of all objects with the record selected); a KPI
  the view of the record its `from` names (a field's object, or the data itself), that record
  selected, else (a formula, no data yet) its department's L1 with the department selected; a
  report the L2 of its tool's system with the system selected, else its department's L1. Spec
  1.2: a schema the L2 of the system or container its `system` names (that part as the
  request's focus and `selection`, `focus` = its system), a table its schema's, a column its
  table's; L0 when the schema's system does not resolve.
  Otherwise `selection` is `key`. `undefined` when the model lacks the key (own keys only), so the caller
  keeps its last preview. Every request derives against the same model.
- `drawnItem(graph, id) → string | null`: `id` when the graph draws a node, an edge or a group
  with it, else `null`; both previews select `PreviewTarget.selection` only when it is drawn
  (moved from apps/web for the VS Code preview).
- `itemElement(graph, id, prefer?) → ElementKey | undefined`: the element a drawn item stands for (a
  node's or group's element, an edge's first key: an interface edge's interface). The web app's
  view pages open it; both previews list its facts (moved from apps/web). `prefer` is returned
  when the item is an edge whose `elements` include it: both previews pass the declaration's
  key, so an interface drawn inside another's line (`bundleEdges`) still lists its own facts.
- `systemPartsOf(model, system, parts) → ModelElement[]`: the parts a system's L3 view draws
  inside it, its modules (`functional`) or its containers and their components (`technical`).
  The landscape derives L3 with it, and the web app gives the focus system of an L2 its open
  button only when it returns any.
- `documentsAbout(model, element, stepSequences) → DocumentKey[]` (`src/element-facts.ts`): the documents about an element, of a system with those of its modules and the other way round, of a role those of its steps.
- `elementFacts(model, diagnostics, key) → ElementFacts | undefined` (`src/element-facts.ts`):
  what the web app's element panel shows: `details` and `usage` (`Fact { name, property?,
  values, technical? }`, labels `explore.element.fact.<name>`, values text, enum or element key)
  and the element's `diagnostics`. A container lists its `system`; a component its `system`
  (resolved through its container, `systemOf`) and its container as `parent`. Spec 1.1: a KPI lists `department`, `unit` (text, or
  the field a `unit` path ends at), `direction`, `targetValue`, `from`, `aggregation`, `timeField`
  and `breakdowns` (the field each path ends at), `overTime`, `formula` (its KPIs) and `aliases`,
  its usage the `reports` that show it and the `measures` computed from it; a report
  `department`, `tool`, `measures`, `recipients`, `rhythm` (as an interface's trigger) and
  `aliases`; a field `dataObject`, `group`, `fieldType`, `keyField` (`enums:flag.yes`), `unit`,
  `references`, `codeList` (`MB · Maschinenbau`, a code alone without a label), `leading` (its
  group's, or a masterData's without groups) or `origin` (its transaction data's) and `aliases`,
  its usage the `measures` that read it (`from`, or a hop of a time, breakdown, filter or unit
  path). Filters and
  the hops of a path are the KPI page's. Spec 1.2 (physical names and types are
  technical, Expert mode only, as the screens show them): a schema lists `system`,
  `physicalName` (the names from the schema down after its `database`), `database`, `dialect`
  (in effect, `schemaDialect`), `landing` (`BIDW.raw_erp`), the four technical, `tables`
  and `caveats`; a table `schema`, `physicalName`, `tableRole` (derived, `tableRole`),
  `tableKind`, `holds` (data, then `enums:elementKind.site`/`legalEntity`), `loadsFrom` (direct,
  without itself), `dbt` (technical), `columns` and `caveats`, its usage the tables that load
  from it (`loadsInto`); a column `table`, `physicalName`, `keyColumn` and `surrogate`
  (`enums:flag.yes`), `datatype` (technical), `maps` (the field its path ends at), `references`,
  `history` and `caveats`, its usage the foreign keys that point to it (`referencedBy`).
  `elementDetails(model, key)` is
  `details` alone, without the
  usage analyses: the VS Code preview's server lists the first six for every drawn element
  (moved from apps/web for the VS Code preview).

- `ViewRequest` (one variant per `type`, `VIEW_TYPES`); every variant has `focus?`, `audience`,
  `filters`, `ref`:
  - `LandscapeRequest { type: "landscape", level, grouping, parts?, collapsed? }`. `level`: `L0`
    company · `L1` department or site · `L2` system context · `L3` system parts. `grouping`:
    `department` · `site` · `isa95`. `parts` (L3): `functional` (modules) or `technical`
    (containers, components); default by audience. `collapsed` (`CollapsedGroups`): the
    groups drawn collapsed: `"all"`, a list of group ids, or `"auto"` (the audience's default);
    absent: none ("Collapsed groups" below).
  - `ProcessJourneyRequest { type: "processJourney" }`, `focus` = the process (required).
  - `MasterDataMapRequest { type: "masterDataMap" }`, `focus` optional: a master-data object or
    one of its groups (= its object); without it the graph holds every object.
  - `CapabilityHeatmapRequest { type: "capabilityHeatmap", colorBy?, property? }`. `focus`
    optional: a capability, its subtree is drawn. `colorBy` (`HEATMAP_COLOR_BY`): `coverage`
    (default) · `local` · `property` · `systemProperty`, the last two with `property` (a property
    key such as `criticality`, or `lifecycle` of the supporting systems).
  - `DataModelRequest { type: "dataModel", colorBy? }`: `focus` optional, a record
    (transaction data): its star; without it the overview. `colorBy` (`DATA_MODEL_COLOR_BY`):
    `standard` (default) · `leadingSystem` ([data model](data-model.md)).
  - `LineageRequest { type: "lineage", colorBy?, expandUntraced? }`: `focus` required, a
    KPI or a report. `colorBy` (`LINEAGE_COLOR_BY`): `standard` (default) · `system`. The graph
    carries `lineage` (`ViewLineage`: focus, drawn order, untraced KPIs, the collapsed card's id)
    ([lineage](lineage.md)).
  - `ProcessMapRequest { type: "processMap", valueStream?, area?, stage?, hints? }`: `focus`
    not read. The value stream (default the first), an area (a department with its
    sub-departments), a stage focus, hints on or off (Management never). The graph carries
    `processMap` (`ViewProcessMap`: the stream, its stages, the rows, each card's column, the
    relations, counts and names) ([process map](process-map.md)).
  - `audience`: `management` · `keyUser` · `expert` (spelled like the i18n keys `audience.*`).
    `filters` (`ViewFilters`): `sites`, `departments`, `systemCategories`, `tags`, `origin`
    (`catalog` | `local`); they narrow the landscape only, never the focus or org content; the
    other view types ignore them. `ref` is not read by `deriveView` (the caller passes that ref's
    model); it makes a request identify a view completely.
- `focus` rules per type (above, and landscape: optional at L0 (highlighted), a department or site
  at L1, a system or one of its parts at L2/L3). Otherwise `ViewRequestError` with `code`
  `focusRequired` · `focusNotFound` · `focusKind`; `propertyRequired` for `colorBy: "property"`
  or `"systemProperty"` without a property; `unsupportedType` for an unknown `type`. The API maps them to 400/404.
- `diagnostics`: the compile's findings. Each one with a `target` becomes a badge on the item that
  represents what it is about (see "Resolution") and raises that item's `severity`; the rest are
  not shown (they are in the diagnostics panel).
- `context` (`ViewContext` = model's `ProcessRuleContext` plus `changes?`): `stepSequences`, the
  BPMN step order per process from `bpmn` (`stepOrder` + lanes + `flowGraph`), exactly what the
  process rules get. Processes without a sequence use their written step order. `changes`
  (`ViewChanges { diff, base, stepSequences? }`: the model's `ModelDiff` from `base` to `model`,
  renames included, as `GET /api/v1/compare` returns it, the base's compiled model and the base's
  BPMN step order, which the base's journey follows) turns the landscape, the process journey and
  the Stammdaten map into a comparison ("Change overlay" below); the capability heatmap ignores it.
- `ViewGraph { type, nodes, edges, groups, badges, legend, journey?, matrix?, heatmap?, layout? }`,
  all arrays sorted by id, plain JSON (round-trips unchanged).
  - `ViewNode { id, element, kind, label, parent?, category?, status, emphasis?, severity?,
    change?, details, summary?, layout? }`. One node per model element; `id` = element key. The
    one exception is the L2 summary node of the Stammdaten a hub leads (`summary`, below). `parent` is the
    enclosing node (system of a module, container of a component, zone of an asset, master-data
    object of an attribute group, parent capability) or a group.
  - `ViewGroup { id, kind, element?, label, category?, emphasis?, severity?, change?,
    collapsible?, collapsed?, layout? }`.
    Ids: `group:<element key>` (department, site), `group:level:<category>`, `group:<kind>`.
    `collapsible: true`: the group can be drawn collapsed; `collapsed` (`ViewGroupCollapsed {
    counts }`): it is ("Collapsed groups").
  - `ViewEdge { id, kind, source, target, elements, label?, bidirectional, status, severity?,
    change?, details, layout? }`. Endpoints are node or group ids (a department group is the
    source of its own `uses`). `elements` are the keys the edge stands for: the interfaces of an
    interface edge; for derived relations the declaring and the referenced element (a
    `handover`: the data and the process). Ids: `edge:<interface key>` for one interface,
    `edge:<kind>:<source>|<target>` otherwise.
    `bundle` (`ViewEdgeBundle { count }`): the edge stands for every edge of its kind
    between a collapsed group and another item ("Collapsed groups").
  - `ViewBadge`: `finding` (code, severity, count), `findings` (summary: highest severity,
    count, codes), `collapsed` (children not drawn: elementKind, count), `changes` (what a
    comparison changed inside a collapsed group: count). `target` = item id.
  - `LegendEntry { facet, value, label }`: only values that occur, in vocabulary order.
  - `ViewLabel`: `{ text }` (an element name) or `{ key, params? }` (i18n key, `ui` by default; built-in property values use `params.ns: "enums"`).
  - `journey` / `matrix` / `heatmap`: view-specific data of one type each (below). Plain JSON,
    sorted, keys only; each has a `refs` table (`ViewElementRef { kind, name, system? }` by key,
    in key order) naming every element it references, `system` for modules, containers and
    components ("ERP · Vertrieb").
  - `layout` (from `layoutView`): `ViewBox { x, y, width, height }` on nodes and groups,
    `{ points, label? }` on edges, `{ width, height, uncleared? }` on the graph (`ViewGraphLayout`;
    `uncleared`: the cards and lanes whose text the layout could not keep clear, "Out of
    runs" below). Absolute px, whole numbers,
    origin top-left (React Flow children need `child − parent`). An edge's `label` box is the
    room ELK reserved beside the middle of its route (within `elk.spacing.edgeLabel` of it, clear
    of nodes and other labels) for the canvas's label row: the label, the journey step chips
    (`details.steps`) and the edge's badges. It is set exactly when the edge has at least one of
    them (a `label` that is not `labelOnDemand`, steps or badges). The view data is kept as
    is.
  - `labelOnDemand?: true` on an edge: its label gets no room and is not drawn beside the
    route; the canvas shows it on hover or selection, at the route's midpoint. `deriveView` sets
    it last (after the change overlay) where the audience's `edgeTextLabels` is off, on every edge
    with a `label` but no journey steps and no badge: Management's text-only label rows. The
    label stays in the graph (hover, selection, the edge's aria label).
