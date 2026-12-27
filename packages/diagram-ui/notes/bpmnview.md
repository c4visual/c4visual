# BpmnView (`src/bpmn/`)

`<BpmnView xml tasks changes details diagramClassName highlighted scrollToHighlighted onTaskHover
onTaskSelect onImported onError legend controls minFitZoom fitTop fitMaxZoom refitOnResize wheel
label className>` renders BPMN 2.0 XML
in the bpmn-js `NavigatedViewer` (pan, zoom).

- **Zoom-stable label geometry:** shared `bpmn-view.css` sets `.c4v-bpmn .djs-label` to
  `text-rendering: geometricPrecision` in both viewer and modeler. Linux Chromium's default
  small-scale glyph hinting can disagree with bpmn-js's canvas measurement even after fonts
  are loaded: the generated terminal fixture's 280-unit text becomes 306.6 units at scale 0.2737
  and overflows its 300-unit task. A controlled same-font SVG/canvas probe reproduces this;
  geometric precision keeps the text 278.25 units wide across scales 1/.5/.3/.2737/.2. This is
  a rendering correction, without font, XML/DI, generator layout or semantic-name changes.
  `apps/web/e2e/writes/generated-bpmn.spec.ts` checks actual text/shape and connector/text
  intersections at fit scale, plus natural-size long DE/EN questions/tasks/branches. Keep those
  assertions; waiting for font readiness does not correct this loaded-font defect.
- **Props are presentation data.** `tasks: Record<bpmnId, BpmnTaskInfo>` with
  `{ systems: { label }[], data: { label, access: "read" | "write" }[], mapped }`, labels already
  resolved for the audience. Tasks of the diagram without an entry, or without `mapped` (an entry
  that carries only comments), or with `mapped: false`, are unmapped; an event or a gateway only
  with `mapped: false` (#425). Entries for events or gateways (steps may point at them) get badges too; ids not in the
  diagram are ignored. "Task" means what `@c4visual/bpmn` coverage counts: task types, call
  activities, sub-processes without flow nodes.
- **Findings:** optional `findings: BpmnTaskFinding[]` per entry, each
  `{ severity: "error" | "warning" | "info", label, code? }` (`BpmnFindingSeverity` = the model's
  `Severity`). `label` is the translated, audience-resolved chip text (e.g. "Medienbruch" /
  "Manual handover"); `code` is not shown, only set as `data-code`. Mapping diagnostics to BPMN
  ids is the page's job (`apps/web`). Chips are sorted most severe first (stable); a repeated severity +
  label shows once, and C4V-PR-004 is not repeated on an unmapped task (the "not linked" marker
  stands for it). The most severe finding colours the task through a canvas marker
  (`c4v-bpmn-finding-<severity>`): warning = `warning-card` fill with the `warning-line` stroke
  (journey design), error = `error-bg` with `error-line` (red only for errors), info =
  `info-card` with `info-card-border` like unmapped tasks (the info line is the accent and would
  look highlighted). Warning and error win over "not linked"; the highlight stroke wins over all.
- **Overlays** (one per task, React portals into bpmn-js overlay boxes): above the task at most
  two badge rows (process editor designs, docs/design/README.md "Badges"). The top row
  (`data-row="findings"`) holds the linked process, the change chips, the finding chips (`SeverityIcon` and the label
  in `SEVERITY_CHIP` colours, from `src/shared/`, as on the canvas) and last the "not linked"
  marker (`data-chip="unmapped"`, info chip, never shrinks): alone the full chip with icon and
  text, next to a finding or a change chip only its icon (the text is in the description and the
  legend), so the row never cuts it off. Below it, next to the task, the systems row
  (`data-row="systems"`, chips in `data-chip="systems"`); read (eye) and write (pencil) data lines
  below the task. Unmapped tasks get info card colours (C4V-PR-004 is info; never colour only).
  Badge rows reach at most 1.5rem beyond the task. System badges wrap onto additional lines
  and display each name in full. Process journeys can toggle their visibility. External event,
  gateway and sequence-flow captions are placed around the measured rows and diagram geometry.
  A transparent
  button on each task is the keyboard focus target (`aria-label` = task name, description = findings
  as `bpmn.describe.finding` "Warnung: Medienbruch", then the badges); pointer events go through the
  overlay boxes to the SVG. Keyboard order = DI position (x, then y, then id). The legend adds a
  sample chip per severity the diagram shows (`diagnostics.severity.*`).
- **Changes (the proposal review, ProcessReview design):** optional `changes:
  BpmnViewChanges` = `{ elements: BpmnChangeMap, against }`, per BPMN id a list of
  `BpmnChangeKind` (`added`, `renamed`, `retyped` ("Typ geändert"), `moved`, `relinked`; chips
  in `BPMN_CHANGE_KINDS` order, each kind once, unknown ids ignored; an event or gateway with an
  entry gets an overlay too). Each kind is a neutral chip (`track` / `text-2`, no border, never
  shrinks; `data-change`) at the start of the top badge row, before the findings, so a task keeps at
  most its two rows; with change chips that row wraps (`changesRowClass`), since a newly linked task
  has two that are wider than it; the `c4v-bpmn-changed` marker strokes the outline in `text` (after the info
  rule, so it wins over "not linked"; warning and error lines and the highlight win over it: changes
  are not findings); the description starts with `bpmn.change.describe` ("Geändert gegenüber main:
  neu"); the legend starts with the five chips and `bpmn.change.legend`. Never colour alone. Without
  `changes` the view looks as before. `details` (a node) renders between the diagram and the legend
  (the review's removed tasks); `diagramClassName` goes on the diagram area, so a view in a parent
  without a height sets the diagram's height as a flex basis (`basis-[412px]`).
  `test/bpmn-view-changes.test.tsx` covers chips, marker, outline colours (light and dark),
  descriptions, legend, English, updates in place and `details`.
- **Highlight API:** `highlighted` (BPMN ids, also flows) sets the `c4v-bpmn-highlight` canvas
  marker (2px accent) and `aria-current` on the task button. `onTaskHover(id | null)` comes from
  diagram hover and keyboard focus, `onTaskSelect(id)` from click and Enter/Space; only for tasks.
  Optional `scrollToHighlighted` (default `false`; the journey page sets it): when the
  highlighted ids change, and after an import with a highlight, the first highlighted id that is
  in the diagram and on the plane shown (`canvas.findRoot(id) === canvas.getRootElement()`) is
  panned into view with `canvas.scrollToElement(id, BPMN_SCROLL_PADDING)` (16px, as the focus pan
  below): the zoom stays, an element already in view does not move the diagram, and a highlight
  never drills into a collapsed sub-process (Following the default viewer's
  rule that only the user changes the plane). A view without a size does not pan. Other prop
  updates with the same ids never pan. `test/bpmn-viewport.test.tsx` spies on the canvas.
- **Badge details at low zoom:** overlays scale with the diagram, so below
  `BPMN_DETAIL_MIN_ZOOM` (0.5: the 12px badge text would render under 6px) BpmnView leaves out the
  system chips (`data-chip="systems"`) and the read and write data lines (`data-lines="data"`).
  Finding chips, change chips, the linked process and the "not linked" marker stay, as do the card
  colours, markers and the focus button's description with every badge. The layer reads the scale from
  `canvas.viewbox()` and `canvas.viewbox.changed` (`detailMinZoom` of `useBpmnOverlayLayer`; the
  modeler passes none and always shows every badge); it re-renders only when the zoom crosses the
  limit. Of two options, after a visual check (the Signavio Reklamation fixture and the example's order-to-cash at a 620 x 380 journey pane):
  diagram-js overlay `scale: { min: 1 }` keeps the chips at full size but scales the whole task
  box (focus button, data lines) from its top-left corner, so the chips cover neighbouring tasks
  and the data lines drift off their task; hiding the details keeps a clean overview with the
  findings and the "not linked" marker. The limit 0.5 keeps every badge at the example's
  order-to-cash fit in a 620px pane (0.53) and hides them where they are noise (0.45: 5.4px).
- **Readable initial view:** optional `controls` (default `false`) shows native 40px
  zoom-in/out and Fit buttons, named by existing `canvas.controls.*` translations. The installed
  NavigatedViewer `zoomScroll.stepZoom` keeps its normal wheel/step bounds. Optional `minFitZoom`
  (default none, finite values capped at 1) only raises the initial fit after XML import, or once
  a hidden view first gets a size. A too-wide/tall graph starts at its first DI-ordered task
  (x, y, id), with space for overlays; an axis fitting in full stays centred. Explicit Fit always
  shows the entire diagram below the minimum if necessary. Metadata/callback updates and later
  resizes never reset manual navigation; defaults and the modeler remain unchanged. The viewer's
  existing focusable SVG and Ctrl/Meta+arrow keyboard panning remain in use. Controls sit at the
  lower left; the licensed watermark at the lower right is unchanged.
- **Room in the whole fit:** with `controls` or task overlays the whole fit (after import,
  the Fit control, the key 0) is `fitWhole` (`initial-viewport.ts`): diagram-js's centred fit at
  most at scale 1, but in the canvas less `roomFor(controls, overlays)`: 60px at the left beside
  the zoom controls (`CONTROLS_ROOM`: their 12px inset, 40px, 8px to spare), so they never cover
  the pool's and lanes' titles, and 16px above and 32px below (`OVERLAY_ROOM_TOP`,
  `OVERLAY_ROOM_BOTTOM`; apps/web's pane keeps 48px for them) for a system chip above a task and
  the data lines below one in the bottom lane. Without both it is diagram-js's own
  `zoom("fit-viewport", "auto")`. The room never turns a whole fit into the start at the first task:
  a diagram whose plain fit reaches `minFitZoom` keeps the (slightly smaller) whole fit (the demo
  company's Order-to-Cash at 1920: 0.806 plain, 0.776 beside the controls). *Following the modeler's fit beside the palette (`fitViewbox`).*
  With `controls` or a finite positive `minFitZoom`, focusing a task's existing HTML overlay
  button pans the real canvas through `scrollToElement(id, BPMN_SCROLL_PADDING)` (16) at the
  current zoom. The clipped HTML canvas stays at scroll origin, so focus does not desynchronise
  SVG, overlays or watermark. Other buttons and default viewer/modeler focus behavior remain
  unchanged.
- **Presented (apps/web's „Präsentieren“ on a process page, #393):** `fitTop` keeps pixels free
  above the diagram for the floating bar (`roomFor(controls, overlays, top)` adds it to the
  overlays' top room), `fitMaxZoom` lets a whole fit zoom in beyond 1 (`fitWhole(canvas, room,
  maxZoom)`, `fitViewbox`'s `maxScale`; apps/web passes `PRESENT_FIT_MAX_ZOOM`, 1.75), and
  `refitOnResize` fits again on every resize until the user zooms or pans. A change of
  `fitMaxZoom` or `refitOnResize` (a presentation starts or ends) runs the start view again at once
  (`canvas.resized()`, then `initialViewport` with the current options) on the same viewer, and
  the following resizes too until the user moves: the full screen arrives or leaves after the
  layout changed. A change of `fitTop` alone (the bar growing by a status line) refits only while
  the diagram still follows its fit, so the presenter's zoom stays (#427). `fitTop` also moves the
  drill-down breadcrumb below the bar (`--bpmn-fit-top` on the figure, `bpmn-view.css`). A
  highlight's `scrollToElement` (`scrollToHighlighted`) runs as an own change and ends the
  following only when the viewbox really moved (#427). The fit state lives in one ref (`FitState`: `pending`, `follow`, `own`, the
  options); `own` marks the view's own fits, and any other `canvas.viewbox.changing` (the
  controls, keys, wheel, drag, a focus pan) ends `follow`; „Alles einpassen“ (the control, the key
  0, the handle's `fit`) follows again when `refitOnResize`. `BpmnViewHandle` also has `zoomIn`,
  `zoomOut` and `fit` (the bar's buttons; the handle is still null until the diagram is ready).
  `wheel="zoom"` replaces the page wheel: a plain wheel zooms at the pointer with diagram-js's own
  zoom-wheel arithmetic (`zoomScroll.zoom(delta, position)`, scale 0.75, 0.02 per pixel or 0.32 per
  line) and is default-prevented, so nothing scrolls under the presented diagram; Ctrl + wheel stays
  bpmn-js's own. `test/bpmn-viewport.test.tsx` ("a presented diagram") covers the room, the
  maximum, the refit on resize, the user's zoom that stops it, the wheel, the handle and the way
  back to the page's start view without a re-import.
- **Wheel and keys (`src/shared/page-wheel.tsx`):** every read-only BPMN diagram sits in a
  page that scrolls (the journey, the process page, the proposal review, the interview draft), so
  a plain wheel over the diagram area scrolls the page and never pans or zooms the diagram:
  `usePageWheel` stops it in the capture phase before diagram-js's `ZoomScroll` (which would pan,
  and prevent the scroll) sees it. Ctrl + wheel (every trackpad pinch; ⌘ + wheel on Apple
  platforms) reaches `ZoomScroll` and zooms as before; dragging pans (`MoveCanvas`); the hint is
  ViewCanvas's (`WheelHint`, centred on the diagram area, under the watermark's z-index). The
  keys + (or =), - and 0, without Ctrl, ⌘ or Alt, zoom by `stepZoom(±1)` and fit the whole
  diagram, as the controls do, while the focus is in the diagram area (the canvas, a task's
  button, a control), with or without `controls`. The modeler (`BpmnModelerView`) keeps bpmn-js's
  own wheel (pan, Ctrl + wheel zooms): editing needs the pan at hand, and its canvas is the
  page's work area. `test/page-wheel.test.tsx`.
- **Re-import only when `xml` changes;** `tasks`, `highlighted` and callbacks update in place.
  Imports are serialised; the diagram is fit to the viewport after each import (or once the view
  first gets a size). Invalid XML shows an error alert and calls `onError`.
- **Theme:** element colours come from renderer options as `var(--c4v-…)` (bpmn-js sets them as
  inline styles, so the `.dark` class switches them live); `bpmn-view.css` adds lane, unmapped,
  finding and highlight markers with tokens only. The label font is the literal `--c4v-font-sans`
  stack (canvas text measurement cannot resolve variables).
- **Collapsed sub-processes:** bpmn-js's breadcrumbs (`.bjs-breadcrumbs`) and drill-down
  button (`.bjs-drilldown`), in both views. `bpmn-view.css` maps every `--bio-*` variable
  `bpmn-js.css` declares to a token, on both `.bio-theme-parent` elements (`.bjs-container`, where
  the breadcrumb and drill-down variables resolve, and the canvas container `.djs-parent`, where
  the radii resolve): breadcrumbs a `surface` card (1px `border-control`, radius 8) with `accent`
  links and the current plane in `text`, the button `accent-fill` with an `on-accent` icon
  (radius 4), focus outlines `accent-line`. bpmn-js feeds links and button from one
  `--accent-color`, so `--breadcrumbs-item-color` and `--drilldown-background-color` are set
  directly (they differ in dark). The separator chevron is bpmn-js's SVG redrawn as a mask in
  `text-muted` (the image is black). `test/bpmn-theme.test.ts` fails on a `--bio-*` variable left
  unmapped after a bpmn-js upgrade; `test/bpmn-drilldown.test.tsx` drills into a collapsed
  sub-process in BpmnView and BpmnModelerView and resolves the looks against `tokens.css`, light
  and dark on the same DOM. bpmn-js adds an invisible root `<id>_plane` for every collapsed
  sub-process (also an empty one), whose business object is the sub-process: `diagramNodes`,
  `isFlowNodeShape` and `isLaneShape` leave out roots (diagram-js's test: no `parent`), so a root
  never gets an overlay, a focus stop, a selection or an `onChange` id, and `firstTask` looks only at
  the plane shown (`canvas.findRoot`), since another plane's coordinates are its own
  (`test/bpmn-plane-roots.test.tsx`).
- **Watermark:** bpmn-js's `.bjs-powered-by` link is never hidden, moved or recoloured; in dark
  mode it only gets a light backdrop. Overlays never set a `z-index`, so the watermark (z-index
  100 in the viewer root) stays above every chip. `test/bpmn-view.test.tsx` checks it with the
  stylesheets applied, light and dark, also with finding chips; `test/bpmn-theme.test.ts` checks
  the CSS rules. The figure is an isolated stacking context (`isolate`), so an app dialog
  covers the watermark while it is open; inside the canvas the watermark stays on top.
- **Overlay layer:** `useBpmnOverlayLayer(diagram, { tasks, highlighted, changes,
  onTaskHover, onTaskSelect, selectable })` in `overlay-layer.tsx` owns the overlays, highlight,
  changes and legend above: overlay boxes and their portals (badges, chips, focus buttons), the
  lane, interactive, unmapped, finding, changed and highlight markers, hover and click from the
  event bus, and the legend. It works on any bpmn-js instance (`BpmnJsInstance`: `NavigatedViewer`,
  `Modeler`); BpmnView only creates the viewer, imports, fits and lays out the figure.
  `<BpmnModelerView>` uses the same hook with `selectable: true`: every flow node, pool and lane
  gets an overlay and a focus button (events, gateways, pools and lanes without a `tasks` entry show
  no badge and no "not linked" marker), and diagram clicks are left to the Modeler's own selection,
  so `onTaskSelect` reports keyboard activation only.
  `diagram` is `{ instance }`, a new object after each import (`null` before the first and after
  a failed one). On every `elements.changed` (one per Modeler command) the layer reads the flow
  nodes again: new tasks get a box, resized ones the new size, kept boxes stay (no remount, focus
  stays), and a removed or replaced shape, whose overlays and markers bpmn-js drops, gets them
  again. After each sync `orderOverlayContainers` puts the boxes' `.djs-overlays` containers in the
  overlays' DI order (only when it differs), so Tab follows the diagram also for new or moved
  shapes; the container holding the focus never moves (moving it would blur the button), the
  others go around it. It never passes the overlays service an element that is no longer
  in the registry: diagram-js reads such a filter as the type alone and would remove every box.
  After `diagram.destroy` it leaves the instance's services alone. Returns
  `{ overlays, portals, legend, ready, details, slots }`; `test/bpmn-overlay-layer.test.tsx` drives it with a fake
  registry, overlays service, canvas and event bus; `test/bpmn-modeler-view.test.tsx` checks the
  Tab order of drawn, moved and re-created shapes on the real Modeler.
- **Drill-down titles:** the NavigatedViewer gets one additional module, the Modeler's
  `modelerTranslateModule(viewerT)` (`modeler-translate.ts`), so the drill-down button on a
  collapsed sub-process is titled in the UI language (`bpmn.modeler.action.open`: "Bonität prüfen
  öffnen" / "Open Bonität prüfen", the id when it has no name). The viewer lives as long as the
  view, so `viewerT` reads the latest `t`; bpmn-js sets the title only when it adds the button
  (on import), so a language switch sets the titles of the `drilldown` overlays again in place
  (`retitleDrilldowns`, no new viewer, viewbox kept). No other `additionalModules`:
  `test/bpmn-modeler-view.test.tsx` checks the sources, `test/bpmn-view.test.tsx` the viewer's
  modules and the titles.
- Uses the bpmn-js services through structural types (`viewer-services.ts`), so diagram-js is not
  a direct dependency. The component imports its stylesheets (`css.d.ts` declares `*.css`).

## A linked process on a step (ADR-0048)

`BpmnTaskInfo.linkedProcess` (`{ label }`, the name of the process that describes the step, from
the page) gives the overlay a neutral chip (`data-chip="linkedProcess"`) with two joined boxes
(`LinkedProcessIcon`) and the name, after the comments and before the change chips, on any element:
tasks, call activities, sub-processes, events and gateways. The name truncates at the row's width.
The icon stands alone beside a finding or a change chip and on an event or a gateway, which are too
narrow; that chip never shrinks (`linkedProcessIconChipClass`), and as the row cuts off or wraps what comes
last, it stays visible whatever stands beside it;
the description always says „beschrieben im Prozess …“. Comments do not shorten the chip, because
an export leaves them out and must draw the same chip. A link is no finding: no severity colour, no
canvas marker, no effect on "not linked". The legend names the chip while a step has one. It is
part of the model, so it has no `data-export-skip` and `exportKey` holds its label: a changed link
retires a captured export handle.

## Documents of a step (ADR-0049, #561)

`BpmnTaskInfo.documents` (how many documents tell how the step is done, from the page) gives the overlay a neutral chip
with a written page (`DocumentIcon`) and no number, right after the comments, and „n Anleitungen“ in the task's
description; the legend names it. Like the comments it carries `data-export-skip`, does not shorten the linked process's
chip and leaves an unmapped task unmapped. Two skipped chips beside each other free their room once
(`export-decoration.ts`).

## Open comments on a step (ADR-0044)

`BpmnTaskInfo.comments` (open comments of the step, from the page) gives the overlay a neutral
chip with a speech bubble (`CommentIcon`) and the count, first in the top row, and „n offene
Kommentare“ in the task's description; the legend names the chip while a step has one. Chip and
legend entry carry `data-export-skip`, which `export-decoration.ts` skips: comments are app data,
an export shows the model. An entry made only for its count keeps `mapped: false`, so an unmapped
task keeps its marker. On the canvas, `ViewCanvasProps.processComments` (process key → open
count) puts the count on a process map card's bottom edge (`data-process-comments`) and into its
accessible name (`canvas.processMap.comments`).
