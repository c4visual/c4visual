# ViewCanvas (`src/canvas/`)

The root export has everything; `@c4visual/diagram-ui/canvas` exports `src/canvas/index.ts` alone,
for a bundle that renders view graphs only (the VS Code preview): it takes no bpmn-js and
none of its style sheets and fonts.

```tsx
<ViewCanvas graph={laidOut} selection={id} onSelect={setId} onOpen={drillDown} className="h-[640px]" />
```

- `graph`: a `ViewGraph` laid out by `layoutView`. Boxes are absolute; `toFlow` places React Flow
  children at `child − parent`, gives every node its size and declared handles (edges render
  without DOM measuring), puts groups first and parents before children. Edges follow
  `edge.layout.points`; labels sit at `edge.layout.label` (else the route's midpoint). A label
  with `edge.labelOnDemand` (Management's text-only labels) has no box and is drawn only
  while the pointer is on the edge, it has the keyboard focus or it is selected, at the route's
  midpoint
  (`data-on-demand` on the row); the edge's aria label always names it. A graph whose
  `layout.uncleared` names cards or lanes (the layout ran out of runs before their header text or
  label was clear) is logged once as a console warning, for developers; the canvas draws
  nothing for it.
- **Room from the layout** (one source of truth per element; table in
  [packages/views/CLAUDE.md](../../views/CLAUDE.md), "Room for what the canvas draws"): an edge's
  label row (text, step chips, badges) takes exactly the size of `edge.layout.label`, centred;
  chips and badges never shrink. The text is at most `EDGE_LABEL_TEXT_MAX_WIDTH` px wide (imported
  from `@c4visual/views`, 140), centred. In a box two lines high (32px or more) or without a box
  it wraps to two lines at most (`line-clamp-2`, `break-words`); in a one-line box it stays
  on one line (`truncate`). Either way it ends in an ellipsis if its translation is longer than
  the layout estimated. A compound card (children drawn inside) draws icon, title, meta line and the Expert
  id in a header block of `compoundHeaderHeight(node)` px (imported from `@c4visual/views`: 42,
  58 with an Expert id), which the layout keeps free of children. Routes may cross the empty
  part of that block, never its text or the card's badges: the layout keeps them out
  of the boxes `compoundHeaderBoxes` estimates (the text from the card's left edge as wide as the
  card would be without children; the badge row at the top right). An element card is as wide
  as the layout's estimate of its icon, title and meta line (`metaOf`; a data model record's
  meta line is its grain, `details.grain`) and, for Experts, the DSL
  id in Plex Mono on a line of its own under the meta line (`IdLine`, `data-id-line`; the card
  is 16px higher for it), so none of them truncates up to 250px; beyond it they end in an
  ellipsis and the title's tooltip and the aria label keep the name. Badges never cover the
  title: on a card lower than 54px (every kind but systems, actors and zones) and in every
  compound header the title starts within the badges' reach, so the title row (`data-title-row`)
  gets `titleBadgeRoom(kind, badges, compound, labelText)` from `@c4visual/views` as its right
  padding, with the badges' texts in the current language: the width the layout added to
  the card for the badges when apps/web laid it out in that language, never more than it added
  without (nominal lengths); a title too long for the card truncates before them. A summary node (`node.summary`: the Stammdaten a hub leads at L2) is such a
  card too: the Stammdaten icon, the generated title (`nodeTitle`: `summary.label` translated,
  "Führt 5 Stammdaten-Objekte"; also its tooltip, aria label and the name edges use) and the meta
  line `views.matrix.title` ("Datenhoheitsmatrix"), `data-summary` on the card, no id line.
  Capability tiles and columns fill the box the layout sized for their lines.
  A group lane's label row (`GroupNode`) is kept free of routes too: the layout computes
  it as `laneLabelBox` (with a margin of 4px before and 8px after it) and routes shift past it
  or run under it. The layout makes every lane as wide as that row (`laneMinWidth`), with
  room for the 1.5px border of a lane with a severity or the focus, so its label does not truncate; `truncate` stays as the fallback.
  Changing a size class here (`h-5`, `px-1`, `px-3`, `py-2`, `pt-2`, `gap-2`, `size-4`, borders,
  `leading-*`, text size, the badges' `-top-2.5 right-2`; `GroupNode`'s row `top-2.5 left-4
  right-4`, `gap-2`, `text-xs leading-4 uppercase tracking-[0.04em]`) or what the meta or id
  line or a lane's label row shows (a removed org unit's " · entfernt") means changing
  `packages/views/src/layout/sizes.ts` too (`CARD_CHROME`, `metaLineWidth`, `idLineWidth`,
  `ID_LINE_HEIGHT`, `compoundHeaderBoxes`, `titleBadgeRoom`, `laneLabelBox`, `laneMinWidth`).
- Props: `selection` (node, group or edge id; controlled), `onSelect(id | null)` (click, Enter,
  Space; `null` on Escape and background clicks), `onOpen(id)` (double click, Enter on the
  selected item, or the item's open button), `openable` (the ids with a deeper view, a stable
  set) and `onToggleGroup(id)` (a group's chevron; both "Click-through" below), `legend` /
  `minimap` / `controls` (default `true`), `minFitZoom` (default none), `wheel` (`"page"`, the
  default, or `"zoom"`; see Wheel), `anchorToggles` (default `true`; see Fit), `fitAlign`
  (`"top"`, the default, or `"middle"`), `fitTop` (px a whole or start fit leaves free at the
  top, for an overlay there), `ref` (`ViewCanvasHandle`: `zoomIn`, `zoomOut`, `fit`,
  for controls outside the canvas: apps/web's presentation bar), `className`, `aria-label`.
  Also exported: `ViewLegend`, `toFlow`, `viewBounds`, `fitViewport`, `startViewport`, `FitAlign`,
  `FIT_PADDING`, `FIT_MAX_ZOOM`, `READABLE_ZOOM`, `DRILL_DURATION`, `DRILL_WAIT`, `openedItem`,
  `drillFocus`, `drillFromViewport`, `screenBox`,
  `NODE_TYPES`, `EDGE_TYPES`, `EDGE_KIND_STYLES`, `edgeTone`, `edgeArrows`, `edgeSteps`,
  `nodeCoverage`, and for the heatmap `heatmapTiles`
  (node id → `HeatmapTile { colorBy, value?, mixed?, grade?, label, look }`), `heatmapBuckets`, `tileLook`,
  `TILE_LOOKS` / `TileLook`.
- **Fit** (`fit.ts`): the canvas fits `viewBounds(graph)` (the box from the origin to
  `graph.layout`'s size, joined with every node and group box, edge route point and edge label box;
  React Flow's own `fitView` measures only nodes and cut long routes off) with `FIT_PADDING`
  (0.08, a fraction; React Flow 13 reads a padding number as pixels, so `fitViewport` passes its
  pixel inset per axis, `insetOf`) and at most zoom `FIT_MAX_ZOOM` (1), so small graphs keep the
  design's type sizes; the viewport, options and nodes come from React Flow 13's separate stores
  (`useReactFlowStoreApi`), and `view-canvas.css` orders the cascade layers first, so React Flow
  13's `@layer xyflow` comes after Tailwind's (else its preflight resets the controls' margin,
  borders and background);
  manual zoom still goes up to 2. `useFitView` starts with `startViewport` once React Flow's
  viewport exists and for every new `graph`: the whole fit (`fitViewport`), but with `minFitZoom`
  (the landscape passes `READABLE_ZOOM`, 0.8: 14px titles at 11.2px) never smaller; then the zoom is
  `minFitZoom`, the graph centred across where it fits and from its left edge (after the fit's
  padding) where not, and the user pans. A selected card is then kept inside the area
  (`keepInView`); with `fitCentre` (the editor's preview) it starts in the middle of the
  area along each axis the graph does not fit, as far as the graph reaches (`centredOn`). Every fit, whole or start, is centred across only
  and starts at the top of the area, after the fit's padding (`topOf`): a graph that needs
  less height than the area leaves the room below it, never a blank band above it (the app sizes
  the canvas to the graph, so that room is small); `fitAlign="middle"` centres it in both
  directions instead (a canvas that fills the screen). The fit control „Alles einpassen“ / "Fit
  all" (`ControlButton` with `FitAllIcon`, lucide's `shrink`, in place of `showFitView`) first scrolls the canvas into the window when it is not
  wholly in it (`scrollIntoWindow`: `scrollIntoView({ block: "nearest" })`, smooth unless reduced
  motion; the canvas has `scroll-my-3`), then always shows the whole graph, also below
  `minFitZoom`; the key 0 does the same. **Group toggles** (same decision): with
  `anchorToggles`, a chevron or a click on a collapsed band records where the group's top left
  corner is drawn (`toggledGroup`); the next other graph within `DRILL_WAIT` that still has the
  group answers it in `useFitView`'s layout effect with `anchoredViewport`: the start zoom, the
  group's corner at its old place, then moved as little as needed to show no blank beyond the
  graph (whole on an axis where it fits) and all of the group (`keepInView`), and the canvas is
  scrolled into the window. A resize fits that the same way again. Without `anchorToggles` the
  toggled graph is fitted as any new graph. When the diagram area (the element React Flow fills) changes size (a
  `ResizeObserver`, skipped where there is none; a report without a new size changes nothing), a
  viewport the last fit set (compared with the store's transform) is fitted the same way again,
  start, whole or anchored; one the user zoomed or panned keeps its zoom and the graph point at the area's
  centre. An area without a size (hidden) is fitted once it gets one. A start view is moved,
  at the same zoom, just far enough to keep the selected node or group inside the area
  (`keepInView`, with the fit's padding): the card a click selected stays visible when the side
  panel narrows the canvas; the selection alone never moves the viewport. Apps never remount the
  canvas to refit it.
- **Semantic zoom** (`drill.ts`): an open (`onOpen`: double click, Enter on the selection,
  a swallowed double click) is remembered with the opened item's box (`openedItem`). The next
  other graph that arrives within `DRILL_WAIT` (10 s; the view worker derives and lays out the
  next level meanwhile) answers it: in a layout effect, while the old graph is still drawn at the
  store's transform, `useFitView` puts the new graph's focus element (`drillFocus`: the node or
  group with `emphasis: "focus"`, the department group of L1 or the system of L2, else the item
  showing the opened element, never a summary node; else the whole graph) into the opened item's
  place on screen, as large as fits (`drillFromViewport`, zoom within React Flow's 0.1 to 2), and
  moves from there to the start view in `DRILL_DURATION` (400 ms, React Flow's default ease and
  zoom interpolation). With `prefers-reduced-motion: reduce`, or where there is no `matchMedia`
  (bare jsdom), the new graph is fitted at once, as before (apps/web's test stub of `matchMedia`
  prefers reduced motion, so web tests fit at once too). A resize while it moves (the KPI row or
  the side panel goes) aims it at the new start view for the time left; the user's zoom or pan
  and the fit-view control stop it. Keyboard focus then lands on the focus element (else on the
  first item), `focus({ preventScroll: true })`, once React Flow's store holds the new graph's
  node (an item on both levels keeps its element, and focused with the old position React Flow
  would pan to it), retried for up to 30 frames. "Holds" compares with the node as React Flow was
  given it last (`withState` gives the Tab stop and the selection data of their own, and the
  target very often is the Tab stop: the same id on both levels, or the first item). An open that leads elsewhere (another page) or
  to nothing is forgotten after `DRILL_WAIT`, or at once when the user presses a pointer or a key
  outside the canvas (a capture listener on the document: the next graph then comes from that
  toolbar control, not from the open); a new graph without an open is fitted as before and
  moves no focus. `test/canvas-drill.test.tsx` gives React Flow's pane the area's size and
  bounding box, since d3-zoom moves over the pane's size (0 in jsdom: NaN).
- **Click-through** (`actions.tsx`; the design in
  words: docs/design/README.md "Click-through on the landscape"):
  - **Chevron** (`ChevronButton`): with `onToggleGroup`, every group with `group.collapsible`
    shows a 16px chevron (lucide paths inline, no icon dependency) with a 28px hit area
    (`.c4v-chevron::before`) at `left-0 top-2.5`, in the lane's left inset, so the label row and
    the layout's room stay as they are. `aria-expanded`, the name "… aufklappen" / "… zuklappen"
    (`canvas.group.expand` / `collapse`), `tabIndex` 0 (a Tab stop of its own).
  - **The lineage diagram's untraced KPIs**: with `onToggleGroup`, the collapsed
    card (`graph.lineage.collapsed`) and, expanded, each untraced KPI's grey card get the chevron
    in their kind icon's place (`ElementNodeData.toggles`, `ChevronButton`'s `className`); a press
    calls `onToggleGroup` with the card's id. The collapsed card wraps its title to two lines,
    names the KPIs whole on hover and shows its open button always. A line whose bundle's label
    another line carries (the layout gives the box to the last) draws no label of its own, as
    the SVG export. `fitFrom` (graph x coordinates) moves a too-wide start to the first of them
    from which the rest fits (`startViewport`'s `from`).
  - **Collapsed group** (`group.collapsed`): `GroupNode` draws one card in the lane's look
    (`data-collapsed`): the label row (`data-lane-row`), the count line (`data-count-line`:
    `collapsed.counts` joined with " · ", then the badges: the findings chip and the neutral
    `changes` chip, drawn like the `collapsed` badge), in the size `collapsedGroupSize` of
    `@c4visual/views` gives it: change both together. Its aria label: "Abteilung: Vertrieb,
    zugeklappt, 6 Systeme, 2 Befunde". A collapsed group without an org unit (a band) is no
    keyboard item; a click on its card calls `onToggleGroup` (it has nothing to select).
  - **Open button** (`OpenButton`): with `onOpen`, every node or group in `openable` that is no
    ghost shows a 24px button (lucide `arrow-up-right`) that calls the canvas's `open`, so the
    semantic zoom follows. On a card it sits absolutely at the end of the title row, `right` =
    the badges' room, over the title's end (the card keeps its size); on a lane after the label
    row's content (`left-full ml-2`, no room in the row); on a collapsed group card at the end of
    the label row (room from the layout, `data-always`). Visibility is CSS (`.c4v-open` in
    `view-canvas.css`): opacity 0, shown with `[data-shown]` (hover or `:focus-visible` of its
    node, or the selection), on its own `:hover` and `:focus-visible`, with `[data-always]` and
    under `(pointer: coarse)`. `tabIndex` 0 only on the
    canvas's Tab stop or the selected item (`data.active`, set by `withState`), else -1.
  - **Outside the items:** an item is a `role="button"` (`to-flow.ts`), whose children are
    presentational for assistive technology (WAI-ARIA "Children Presentational"); axe's
    `nested-interactive` rule flagged the three items that held buttons. So the buttons are
    drawn in the action layer (`ActionLayer`, through React Flow's `ViewportPortal`, above the
    nodes, panned and zoomed with them; `.c4v-actions button` takes pointer events, the viewport
    takes none): a slot per item with buttons, keyed by id in the graph's order, after the slot
    `STOP_SLOT` that holds the open buttons that are Tab stops. A new graph keeps the other slots
    in place, so a focused chevron keeps its focus when its group toggles. The item keeps an
    empty anchor in the button's place and size (`data-action-anchor`, `invisible`,
    `aria-hidden`), so the layout and the look stay; `useLayerPlace` puts the button over it (the
    anchor's box relative to the viewport, divided by the zoom) after every render of the item
    and when the anchor's row or the item resizes (a web font widens a lane's label). React
    events still bubble from the portal to the node (`stop`, `nokey`, `nodrag`, `nopan` as
    before). The open button's hover and keyboard-focus look comes from its item's `mouseenter`
    / `focus` (`data-shown`, also on the selection), and from its own `:hover`.
    **Method** (no screen reader on the dev machine, decided in the triage): the rendered canvas
    (`test/canvas-actions.test.tsx`'s graph, in Chromium with the app's Tailwind) checked with
    Chromium's accessibility tree (CDP `Accessibility.getFullAXTree`: every chevron and open
    button a button with its name and expanded state, none under an item's button), axe-core
    4.14.0 (`nested-interactive`, `aria-hidden-focus`, `button-name`, `aria-allowed-attr`: no
    violation; before: `nested-interactive` on the items with buttons), the buttons' boxes equal
    to their anchors' at two zooms, hover, click and Tab. axe is no dependency of the repo: the
    check ran once from a scratch folder. The unit tests pin the structure, and
    `apps/web/e2e/views.spec.ts` pins the placement on the landscape (a band's chevron at the
    fitted zoom and zoomed in, a system card's open button on hover: each within 1px of its
    anchor). An NVDA or VoiceOver run is still to do (docs/operate/accessibility.md).
  - **Events:** the buttons carry `data-canvas-action` (`ACTION_SELECTOR`): `itemOf` answers
    `undefined` for them, so their clicks and keys are not the item's (no select, no arrow-key
    move, and the click sequence counts them as background); they stop the click and double
    click from reaching React Flow's node handlers. The actions reach the memoized nodes through
    `CanvasActionsContext`, a stable value that calls the latest callbacks.
  - **Bundled edges** (`edge.bundle`): `edgeArrows` gives no heads; the label is the count
    (`data-bundle` on the path); the aria label is `canvas.edge.bundle.interface` ("14
    Schnittstellen zwischen Vertrieb und Produktion") or `…bundle.other` (with the kind).
  - `toFlow(graph, t, { openable?, toggles? })` (`FlowActions`) puts `openable` and `toggles`
    into the node data only where they apply, so a canvas without them builds the data as before.
- **Wheel** (`src/shared/page-wheel.tsx`, the embedded-map pattern): a canvas sits in a
  page that scrolls, so with `wheel="page"` (the default) a plain wheel or two-finger scroll over
  the diagram area scrolls the page and never zooms or pans the diagram. `usePageWheel(area)`
  listens in the capture phase on the area (passive) and stops a wheel without the zoom key
  before React Flow's d3-zoom (the pane and the minimap) sees it; it never prevents the default.
  The zoom gesture passes through untouched: Ctrl + wheel, which is also every trackpad pinch,
  and ⌘ + wheel on Apple platforms (`isZoomWheel`, `browserIsApple`); React Flow zooms and
  prevents the browser's page zoom as before. The first plain wheel shows `WheelHint` for
  `WHEEL_HINT_DURATION` (1.5 s), then none for `WHEEL_HINT_PAUSE` (5 s from its start): a light
  card centred on the area (`surface`, 1px `border-control`, radius 8, `shadow-sm`, 13px `text-2`,
  the look of BpmnView's controls) with `canvas.wheelHint.ctrl` ("Strg + Mausrad zum Zoomen") or
  `canvas.wheelHint.apple` ("⌘ + Scrollen zum Zoomen"); `aria-hidden`, `pointer-events-none`
  (it never blocks the scroll), a 150 ms opacity fade (`starting:opacity-0`), none with reduced
  motion (`motion-reduce:transition-none`). `wheel="zoom"` switches all of that off and the plain
  wheel zooms as React Flow does: for a canvas whose page cannot scroll (apps/web's
  "Präsentieren", the VS Code preview, whose canvas fills its panel). Dragging pans in both.
  The keys + (or =), - and 0 zoom in, out and to the whole view (`zoomKey`; not with Ctrl, ⌘ or
  Alt, which stay the browser's page zoom) while the focus is anywhere in the diagram; the help
  text of the items (`canvas.a11y.help`) names them. A key typed into a form control inside the
  diagram (`TYPING_SELECTOR`: `select`, `input`, `textarea`, `[contenteditable]`; the process
  map corner's value stream picker) is that control's: `onKeyDown` leaves it alone, so a
  select's type-ahead works and the viewport stays (`test/canvas-process-map.test.tsx`).
  `test/page-wheel.test.tsx` covers the wheel
  (not default-prevented, the viewport unchanged), the gesture per platform, the hint (texts de
  and en, lifetime, pause, no timer after unmount), `wheel="zoom"` and the keys, for ViewCanvas
  and BpmnView.
- **Double click** (`click-sequence.ts`): the first click selects, the app's side panel
  narrows the canvas and the card moves away from the pointer, so the second click used to land on
  another card, the background or beside the canvas. `useClickSequence` follows each click
  sequence on the document (capture phase, the browser's click count `detail`): a press, click or
  double click with `detail` ≥ 2 that lands on another target than the first click (another item,
  the background, or outside the canvas) is swallowed, and a swallowed double click opens the item
  the first click hit. Sequences on one target, sequences outside the canvas and events without a
  click count (Testing Library's) are left alone; keyboard opening is unchanged.
- **Kind tables** (the only places to touch for new kinds): `NODE_TYPES` in `kinds.ts` (element
  kind → node component; others render as `generic`) and `EDGE_KIND_STYLES` in `edge-styles.ts`
  (edge kind → arrowhead and risk; `EDGE_TYPES` derives from it).
- **Look:** cards `bg-surface`, 1px `border-control`, radius 8; focus 1.5px `emphasis`; local
  dashed `local-border` on `local-bg` plus the text "lokal"; findings a 1.5px severity border plus
  badges from `graph.badges` (icon shape + text, severity word for screen readers).
- **Change overlay (`change` of `@c4visual/views`, the `Scenario` designs):** never
  a severity colour. Added cards fill `accent-tint` and get the chip "Neu" (`surface` / `accent`)
  after the title; changed cards keep their look plus the chip "Geändert" (`track` / `text-2`);
  both chips are `ChangeChip` (12px, `px-1.5`, `data-change-chip`; room in `titleLineWidth` of
  `packages/views/src/layout/sizes.ts`). Removed elements are ghosts: `track` fill, 1.5px dashed
  `connector` border, title and meta line in `text-3`, the meta line "entfernt · <Abteilung>"
  (`details.declaredIn`, else the category; the Expert id after it), none of their former look.
  Removed edges are dashed `connector` lines with a `text-3` label, arrowheads in `connector`
  too, whatever their kind: a removed `handover` (a fixed Medienbruch) never keeps the risk look
  (the export and `trunkEnds` in packages/views draw it the same); added and changed edges keep
  their look. Lanes: an added or changed org unit gets the chip after its label; a group only the
  base has, whose org unit was removed, reads "<NAME> · ENTFERNT" in `text-3` (the chips and the ghosts' word follow the cards). The
  legend's `change` entries: the `accent-tint` card, the chip "Geändert", the ghost card. Aria
  labels end with `views.legend.change.<change>`; `data-change` on cards, lanes and edge paths.
  `test/canvas-changes.test.tsx` covers looks, texts (de, en), legend, aria labels, no keys and no
  severity classes, and the tokens' light and dark values. Lanes
  by group kind/category (`lane`, `lane-ot`, `lane-external`) with the label style. Edges: inline SVG
  strokes with `var(--c4v-…)`; tone error > risk (handover or warning, dashed orange) > manual
  (dashed blue) > `connector`; one dash pattern (`6 6`); heads only for flows (interface and
  consumes → target, leading → the data, handover, and any edge with `details.steps`), both heads
  when bidirectional. Journey step numbers as chips at the label.
- **Capability heatmap** (`heatmap.ts`): every tile is in one bucket of `graph.heatmap` (without
  heatmap data: `details.coverage`), passed as `data.tile` by `toFlow`, and a tile without
  children gets the lines under its name as `data.tileText` (`tileText` of `@c4visual/views`, the
  designs `Capabilities` and `CapabilitiesLocal`): the second line 13px on 18px, a `bucket` line in
  the look's `TILE_TEXT` (`data-bucket-text`), a `systems` line in `text-3` after its count ("2
  Systeme:", semibold `text`); the third line 12px on 16px in `TILE_THIRD_TEXT` (`text-muted`,
  `text-3` on `grade3`, where `text-muted` falls below 4.5:1); lines carry `data-tile-line`
  (`bucket`, `systems`, `processes`), truncate, and a line of names has its text as tooltip; the
  tile's aria label adds the systems and process lines after the bucket. By coverage the tile names
  its systems ("ERP · Vertrieb") and processes ("Prozess: Order-to-Cash"), the gap "Lücke: kein
  System"; by another facet it shows the bucket's label, then the systems. A nested capability with
  children shows the bucket's label beside its name (overlap adds the system count), and keeps its
  badges' width free after them (`capabilityBadgeRoom` from `@c4visual/views` added to its `px-3`
  right padding, in the current language), so that heading truncates before the badges. The tile
  takes the bucket's look, one of the card styles above, never colour alone: `plain` (coverage
  single, local none, any property value, "mixed" system values) · `strong` 1.5px
  `card-overlap-border` (overlap, the design's colour) · `gap` hatched + dashed info (coverage gap,
  local unsupported) · `localSome` dashed `local-border` · `localAll` dashed `local-border` on
  `local-bg`, bold text · `unset` `surface-subtle`, muted text (property not set) · `grade1` to
  `grade3` (proposed to the maintainer, see docs/design/README.md): a property value with a `grade`
  (its property declares the order of its values) gets its step, from existing `info` tokens only:
  `info-card` fill with a 1px `info-card-border`; `info-bg` with the same border; `info-card-border`
  fill with a 1.5px `info-line` border and semibold text; the bucket text in `info-text`. Values
  without a grade stay `plain`. A warning or error finding replaces the look with its border.
  Top-level capabilities with children are domain columns (`lane-capability`, 15px heading, radius
  12; the bucket only in the aria label); nested ones with children put name and bucket on one line
  at the top. The legend lists the buckets of every `colorBy` after `graph.legend`'s entries,
  samples in the tile look (`data-legend` `<colorBy>:<value>`, `<colorBy>/mixed` for "mixed",
  `<colorBy>` for "not set"; tiles carry `data-color-by`, `data-bucket` (the value) and
  `data-mixed`). Aria labels of capabilities name the bucket.
- **Keyboard:** roving tabindex (one Tab stop: last focused, else selection, else first item in
  reading order); arrow keys move to the nearest item in that direction, Home/End to the
  first/last; Enter/Space select, Enter on the selected item opens, Escape clears; + / - / 0
  zoom (Wheel, above). Bands without an
  org unit (levels, external, unowned) are background, not stops. After the diagram's stop come
  that item's open button and the chevrons of the groups: the card before its buttons
  (the original order was chevron, card, open button). The buttons are in the
  action layer after the nodes: its first slot holds the open buttons that are Tab stops,
  then the chevrons follow in the graph's order. Edges are labelled (`role=img`)
  but not focusable, unless the host opts in (`edgesFocusable`, below). React Flow's own edge
  focus look needs selectable edges (the canvas's are not) and its `outline: none` wins over the
  app's base focus outline, so a line with the keyboard focus (`:focus-visible`, tracked in
  `onFocus`/`onBlur`) draws a focus ring of its own (`EDGE_FOCUS_RING` in `edges.tsx`), as cards
  have theirs: two solid 2px `accent` bands along the line with a 2px `surface` gap to it, plus
  its label on demand. `accent` has at least 3:1 against `surface`, `surface-subtle`, `page` and
  `lane` in both themes (WCAG 1.4.11, `test/canvas-edge-keyboard.test.tsx`).
  The item the keyboard focuses is brought into the canvas: `ViewCanvas`' `onFocus`, for
  an item that matches `:focus-visible` only (a click never moves the card under the pointer),
  calls `useFitView`'s `reveal(box)` with the item's laid-out box (absolute graph coordinates),
  which moves the viewport at the same zoom by the smallest distance that shows the box
  (`keepInView`, nothing for a visible item); the viewport then counts as moved by the user. A
  frame later the item is scrolled into the window if it is still outside
  (`scrollIntoView({ block: "nearest", inline: "nearest" })`); the arrow keys focus with
  `preventScroll`, since the browser's scroll would aim at the item's place before the move.
  While a drill-down moves the viewport, `reveal` aims that move at its fit with the box inside.
  A resize keeps the revealed box inside the area while the viewport is still the one `reveal`
  left (no zoom, pan or fit since): Enter on the focused card opens its side panel, which narrows
  the area, and no focus event would reveal the card again.
  React Flow's own pan (`autoPanOnNodeFocus`) is off: it centres on `node.position`, which is
  relative to the parent group (`to-flow.ts`), so it panned away from nodes in groups
  (`test/canvas-focus-pan.test.tsx`).
- **i18n:** `useTranslation("ui")`; own keys under `canvas.*`; reads `views.*` (labels from the
  graph), `diagnostics.severity.*` and the `enums` namespace (kind, system category, asset kind),
  so the app's i18next instance must load `ui` and `enums`. Computed keys go through
  `useTranslate` (plain signature), because apps compile this package with typed keys;
  `test/typed-keys.d.ts` declares the same `CustomTypeOptions` as `apps/web`, so
  `pnpm typecheck` here catches untyped calls.
- **Styles:** `view-canvas.tsx` imports `@xyflow/react/dist/style.css` and `view-canvas.css`, which
  maps React Flow's `--xy-*` variables to the tokens. The app's Tailwind must scan this package
  (`@source` on `packages/diagram-ui/src`) and expose the tokens as colours
  (`bg-surface`, `border-local-border`, …).

- `test/canvas-actions.test.tsx`: the chevron (only with `onToggleGroup`, state and
  name, a click or Enter toggles without selecting), the collapsed card (count line, chips, aria
  label in de and en, the lane's look, a band expands on a click), the open button (only named
  items, never a ghost, not without `onOpen`, one click opens without selecting, the Tab stop,
  shown on hover and selection), the buttons outside their items (none inside an item or a
  `role="button"`, the hidden anchors, Tab from the item to its open button then a chevron, a
  focused chevron keeps its focus when its group collapses) and bundled edges (no heads, the
  count, the aria labels in de and en), on a hand-built graph.
