# BpmnModelerView (`src/bpmn/`)

```tsx
<BpmnModelerView ref={handle} xml={xml} tasks={tasks} highlighted={ids} selection={id}
  onSelect={setId} onChange={setChange} onZoomChange={setZoom} onError={report} label={name}
  exporterVersion={version} minFitZoom={READABLE_ZOOM} />
await handle.current?.saveXML(); handle.current?.scrollTo("Task_Auftrag"); handle.current?.focusCanvas();
handle.current?.zoom(1); handle.current?.fit(); handle.current?.zoomLevel();
handle.current?.isLoaded(); handle.current?.elementType(id); handle.current?.retypeTask(id, "bpmn:CallActivity");
```

The bpmn-js `Modeler` with BpmnView's badges, findings, markers and legend (the same
`useBpmnOverlayLayer`, with `selectable: true`), for the process editor page (plan key
`web-process-editor-page`). Saves follow [ADR-0025](../../../docs/adr/0025-bpmn-modeler-saves.md).

- **Loaded on first use.** `bpmn-modeler-view.tsx` imports the Modeler with `import()` in its
  mount effect (`loadModeler`), so pages that only show diagrams never load its code; type-only
  imports are fine. `test/bpmn-modeler-view.test.tsx` fails on a static import of
  `bpmn-js/lib/Modeler` anywhere in `src`. The stylesheets are static imports: BpmnView's, the
  bpmn-js icon font (`bpmn-font/css/bpmn.css`; Vite emits its font files as same-origin assets,
  fetched only when a palette icon shows; OFL-1.1 upstream, bpmn-io/bpmn-font, so
  `scripts/embedded-licenses.mjs` names its five files) and `bpmn-modeler.css`. Until the Modeler has loaded the
  view is an empty surface; a failed load shows the error alert and calls `onError`.
- **Default modules only:** the Modeler gets the container, the renderer options and one
  additional module that only replaces diagram-js's `translate` service (below): no other
  `additionalModules`, no `moddleExtensions`, no properties panel. The test compares its modules
  and moddle packages with a plain `new Modeler()` and fails on either word in `src` beyond
  `additionalModules: [modelerTranslateModule(modelerT)]` here and BpmnView's
  `additionalModules: [modelerTranslateModule(viewerT)]`. The view's own command (`retypeTask`,
  below) is no module: it is registered on the created Modeler's `commandStack`.
- **German and English (`modeler-translate.ts`):** `MODELER_TEMPLATES` maps every text
  bpmn-js and diagram-js pass to `translate` (the English template, e.g. `"Create task"`) to a key
  under `bpmn.modeler` in `ui.json` (`tool`, `create`, `append`, `action`, `align`, `marker`,
  `element`, `error`); `{name}` placeholders are `{{name}}` there. `modelerTranslate(t)` is the
  service (replacements unescaped: diagram-js sets attributes and text, never HTML; an unknown
  template keeps its English); `modelerTranslateModule(t)` is the module. ADR-0011: no
  translation package. The German follows the process editor designs ("Aufgabe anlegen",
  "Ändern in"), the English the English designs where they name a tool ("Create pool", "Hand
  tool"), else bpmn-js's text. `test/bpmn-modeler-i18n.test.ts` scans the `lib` folders of
  bpmn-js, diagram-js and diagram-js-direct-editing for `translate(…)` / `_translate(…)` calls:
  literals are templates; the few calls with an expression (replace menu labels from
  `PopupEntries.js` and `ReplaceOptions.js`, the modeling feedback messages, the align menu) are
  listed in `DYNAMIC_CALLS`, which reads their texts; a new expression fails the scan. It fails on
  a template without a key, a key without a template, and a key without both texts with the
  template's placeholders. After a bpmn-js upgrade, add new templates here and in both
  `ui.json` files. bpmn-js's few hard-coded English attributes (the popup's "Back" and "Open entry
  documentation", unused by our menus) are not translatable.
- **Language switch:** bpmn-js reads its texts when it renders, so the view creates one Modeler
  per language (`i18n.getFixedT(language, "ui")`). On a switch the old one hands over its drawing
  (an open label edit completed; `saveXML()` only when it is dirty, else the `xml` prop is
  imported again), the plane shown (a drilled-in collapsed sub-process), its viewbox and the
  selection, and is destroyed; the new one imports it and shows that plane again before it applies
  the viewbox and the selection. **The undo
  history is lost**, so `dirty` stays `true` for carried changes until the next `xml` import
  (their commands left with the old Modeler). Applying the carried selection calls no
  `onSelect`. Unmounting destroys the Modeler without serialising anything.
- **Selection (controlled when passed).** `selection` (a flow node, pool or lane id, or `null`)
  selects the element in the Modeler (accent line and context pad); left out (`undefined`), the
  selection is uncontrolled: the Modeler keeps the user's selection and `onSelect` still reports
  it (a quick embed never gets a modeler where nothing stays selected). `onSelect(id | null)` reports the user's
  selections: clicks (bpmn-js's own selection behaviour: a click on the selected element
  deselects it, shift-click adds) and Enter/Space on an overlay's focus button. With
  `selectable`, the layer gives every flow node, pool and lane a focus button (DI order, so pools
  and lanes come first) and leaves diagram clicks to bpmn-js. One element reports its id (an
  external label its element); several elements, a flow or nothing report `null`. After a user
  selection the view applies `selection` again, so a parent that keeps its prop keeps the
  selection; a multi-selection or a selected flow stays while the prop is `null` (lasso moves
  work). Applying the prop and imports never call `onSelect`.
- **Focus buttons name the kind** (`TaskOverlay` with `kinds`, set by `selectable`): the
  description starts with the element kind (`bpmn.kind.*`: task, sub-process, event, gateway,
  pool, lane), so lane "Versand" and a task "Versand" differ, and an unnamed element is named by
  its kind (`bpmn.unnamedKind.*`, "Unbenannte Lane"); an unnamed task stays
  `bpmn.unnamed`. `diagramNodes` sets `kind` on every node. BpmnView keeps its names and
  descriptions.
- **`onChange({ dirty, flowNodeIds, laneIds })`** after each import and each command (also undo
  and redo: `commandStack.changed`, not the import's `clear`). `dirty` is
  `commandStack.canUndo()`: every import clears the stack, so undoing to the start clears it, and
  only a dirty drawing rewrites the `.bpmn` (ADR-0025); changes a language switch carried over
  keep it `true` until the next `xml` import, also through a second switch while the first one's
  modeler imports. A command between an import and the listeners' effect is reported by that effect.
  `flowNodeIds` and `laneIds` are sorted, so
  the page finds the step and lane links a drawing orphaned.
- **Badges follow the diagram:** the layer recomputes on every `elements.changed`; a moved task
  keeps its overlay box (diagram-js moves it), a new task gets the "not linked" marker, a replaced
  task keeps its badges, a removed one loses them. New elements sit in the Tab order by their DI
  position like the others: diagram-js appends the overlay container of a shape created after
  the import (drawn, re-created by undo or the replace menu), so the layer puts the containers back
  in DI order after each sync (see the overlay layer).
- **Ids:** no id field anywhere (default modules: label editing edits names only; the one input
  is bpmn-js's element search). bpmn-js's replace menu keeps the id (`ReplaceElementBehaviour`
  re-claims it); the test pins it for a task (through the context pad's wrench), an event and a
  gateway.
- **A task drawn as a call activity (`retypeTask(id, type)`, `retype-activity.ts`):** the page draws a
  step linked to a process ([ADR-0048](../../../docs/adr/0048-a-step-calls-a-process.md)) as a
  `bpmn:CallActivity` and gives it its type back when the link is cleared; which type that is, is
  the page's rule (`elementType(id)` reads the one drawn now). `BpmnTaskType` is the eight task types
  and the call activity.
  - **In place, not with `bpmnReplace`.** bpmn-js's replace makes a new shape: size back to 100 × 80,
    vendor attributes and `extensionElements` dropped, new ids for nested elements, the element moved
    to the end of the file, the selection changed (two `onSelect` calls). `RetypeActivityHandler`
    puts a new business object into the same shape instead: it copies every own value the new type
    has and the `$attrs`, and swaps the object in `flowElements` (same index), the lanes'
    `flowNodeRef`, the flows' and associations' ends, the boundary events' `attachedToRef`, the DI
    and the claimed id. In the saved XML only the element's tag changes; `onSelect` is not called,
    badges and context pad stay.
  - **What only the old type has** (`implementation`, `script`, `calledElement`, …) is kept beside the
    new object, so changing back writes it again; a new import (another `xml`, a language switch) or
    bpmn-js's replace menu in between loses it.
  - **One command of the stack:** `onChange` reports `dirty` like any other command (so a save writes
    the `.bpmn`, ADR-0025), undo returns to the byte-identical drawing, redo reuses the object of the
    first run, which later commands refer to.
  - **An open label edit is left alone,** also one on another task: a command would make bpmn-js cancel
    it, and completing it would cut the name off and send the next keys to the canvas (Backspace
    deletes there). The redraw waits (`waitingRedraws`) and runs a microtask after
    `directEditing.deactivate`, or with `saveXML()` and a language switch, which complete the edit;
    until then `elementType` answers the type to come and `onChange` reports `dirty`.
  - **After an import** call it from an effect, not inside the `onChange` that reports the import: the
    view ignores commands until the import is through. `isLoaded()` says whether there is a diagram.
  - **`false` and no command** for an unknown id, events, gateways, sub-processes, an element that has
    the type already, and one a flow from an event-based gateway reaches (BPMN allows only receive
    tasks and catch events there; bpmn-js's rules would refuse that flow).
  - Registered for every Modeler, so also after a language switch. After a bpmn-js upgrade
    `test/bpmn-modeler-retype.test.tsx` checks the services and moddle parts it relies on.
- **Handle:** `saveXML()` completes an open label edit, sets `exporter="C4visual"`
  (`BPMN_EXPORTER`) and `exporterVersion` (the required `exporterVersion` prop, the running
  C4visual version per ADR-0025, which replaces an earlier tool's version) on `bpmn:definitions` and returns
  `saveXML({ format: true })` (indented, LF); it rejects while no diagram is loaded.
  `saveXML({ keepLabelEdit: true })` leaves an open label edit open (its text not yet in the XML):
  the process editor's live read of the drawing, which must not end a label edit the user is
  typing; the label's command reports the change once the edit ends. The test checks
  that the namespaces are the input's. `scrollTo(id)` scrolls the canvas to the element, beside
  the palette (below), and returns `false` for an unknown id. `focusCanvas()` focuses the canvas
  `<svg>` (diagram-js
  `canvas.focus()`), where the shortcuts act; `false` while no diagram is loaded.
  `zoom(step)` steps the zoom around the canvas centre with diagram-js's `zoomScroll.stepZoom`
  (as `Ctrl +` / `Ctrl -`: ten log steps between 20 % and 400 %; a step first snaps the zoom to
  the nearest of them, so from a fitted zoom the first one is half a step to one and a half),
  `fit()` fits the whole diagram with `fitBesidePalette` (as a first import without `minFitZoom`,
  also after a start at the minimum; `false` without a size yet, it then fits the whole
  diagram on the first size), `zoomLevel()` reads `canvas.zoom()` (`undefined` while no diagram is
  loaded). The handle acts on the modeler whose import succeeded (the `loaded` ref, not the
  rendered `diagram` state), so it works from the first `onChange` on: the process editor scrolls
  to its deep link's task there, which a start at the minimum may not show (before, that
  `scrollTo` returned `false` unnoticed, as the whole fit showed every task). A `scrollTo` while
  the first fit still waits for a size is repeated after that fit.
  `onZoomChange(zoom)` reports the zoom after each import and on each `canvas.viewbox.changed`
  with a new scale (the wheel, the keyboard, `zoom`, `fit`; a pan at the same zoom reports
  nothing), so the process editor draws its own controls in the panel header (`test/bpmn-modeler-fit.test.tsx`).
  The handbook example has variable-width tasks. `hundredPixelTasksXml` is an explicit
  controlled 100px variant for the original chip-minimum and 260/324px phone whole-fit contracts;
  keep those assertions unchanged. Separate actual-example cases read registry widths, preserve
  readable 0.8, focus/selection and stable scroll. A 160px task is 128px at 0.8 and cannot fit the 126px
  strip on the 260px canvas: existing `scrollOffset` shows its leading edge and all available room,
  with the final 2px beyond the strip. Do not claim whole fit or reduce zoom for that case.
  Geometry assertions use the actual SVG viewport matrix. Pinned diagram-js 15.28.1 `Canvas.js`
  lines 1307/1497 round `viewbox()`/`zoom()` reports to 3 decimals, while the rendered matrix retains
  full precision. Keep the half-pixel bounds and six-decimal raw log-grid checks; independently
  verify the API report equals the matrix rounded to 3 decimals. These are controlled jsdom/SVG
  contracts, never evidence of native font geometry or appearance.
- **Re-import only when `xml` changes;** the first import fits the diagram, later ones (the saved
  XML coming back) keep the plane shown and its viewbox: every bpmn-js import shows the main plane,
  so the view sets the carried root (`<id>_plane`) again first, when the diagram still has it.
  An import without that plane (the sub-process expanded or removed) gets the main plane's first
  fit instead of the old plane's pan and zoom. `tasks`, `highlighted` and `selection` update in place.
- **First fit beside the palette (`modeler-fit.ts`):** the first import (or the first size
  of a view mounted hidden, after `canvas.resized()` so the palette has its columns) fits with
  `fitBesidePalette`, not diagram-js's `fit-viewport`: the whole diagram, centred, at most scale 1,
  but in a canvas area bpmn-js's overlays leave free, so the pool and lane titles and the flow are
  never under the palette (upper left, where a plain fit put them) or the bpmn.io watermark
  (lower right). `freeAreas` gives the four largest such areas (right of or below the palette,
  each above or left of the watermark, keeping each overlay's own edge margin on its open sides)
  from their drawn boxes (`overlayArea`); the fit takes the one with the largest scale, so a wide
  panel shifts the diagram right of the palette (smaller than a plain fit: the 1440px process
  editor shows the two-task generated fixture at about 8.3px instead of 9.7px) and a phone moves
  it below. Without drawn overlays (hidden, jsdom) it is exactly the plain fit. Palette, watermark,
  zoom bounds, panning, selection, keyboard, resizes (no refit) and saves are unchanged.
  `test/bpmn-modeler-fit.test.tsx` checks the areas and the fit at the editor's desktop and phone
  sizes; `apps/web/e2e/writes/process-edit.spec.ts` (imported, desktop/phone, de/en, light/dark)
  and `process-generate.spec.ts` (generated) measure the titles, shapes, palette and watermark in
  the browser (`e2e/support/modeler-fit.ts`).
- **Readable minimum of the first fit (`minFitZoom`, default none, capped at 1):** as
  BpmnView's and the canvas's `startViewport`. The process editor passes
  `READABLE_ZOOM` (0.8: 12px task text at 9.6px). When the whole fit beside the palette is smaller,
  `startViewbox` starts at the minimum in a free area: along each axis centred where the diagram
  fits, else at its leading edge (the pool's border, so the titles show) when the first task
  (`firstTask`: leftmost, topmost, smallest id, on the plane shown) is then whole in the area, else at the first task
  (32px / 48px before it, at most a quarter of the area). Fallbacks: the leading edge at the
  area's start, and across a start that is not centred the titles just left of the canvas. The
  titles (the leftmost 2 × 30px of the diagram, its whole height) are always clear of the palette:
  a start that would put them under it is never taken, and an area's leading-edge start is clear
  by construction. Of the rest it takes the one with the first task whole in its area, then one
  where nothing of the diagram lies before an area start the palette sets, then the one showing
  the largest part of the diagram; the rest continues past the canvas's edges (also under the
  watermark's corner) and is panned to. On a start with the titles left of the canvas, a shape
  left of the first task (a start event) may still lie under the palette. The order-to-cash and
  the generated fixture start right of the palette in the 1440px editor (both lanes' titles, the
  first task whole, 9.6px text). On a 390px phone the canvas (260 × 404 beside the rail)
  leaves 126px right of the palette and 29px below it, less than the titles and the first task
  need together (208px for the order-to-cash): it starts at the pool's edge right of the palette
  with both lanes' titles and the start event, and the first task is panned to (the E2E measures
  both panels; the unit tests use these sizes). Read at the first fit only; resizes, later
  imports and a language switch keep the viewbox as before, and `fit()` ("Einpassen") shows the
  whole diagram.
- **Scroll beside the palette (`scrollBesidePalette`):** `scrollTo` (the process editor's
  deep link and its ‹ › jump) pans, at the same zoom, into one of the same `freeAreas`, not with
  diagram-js's `scrollToElement`, which measures against the whole canvas: that put an element
  scrolled in from the left at 100px, under the palette (20 to 114px), and on the phone canvas,
  whose padded width is less than a task, at (100, 100). `scrollOffset` gives the pan per area and
  axis: an element inside the area along the axis stays; one that sticks out lands inside with
  diagram-js's 100px of room to the edge it came over, at most half the room the area has left (a
  126px phone strip centres an 80px task); one longer than the area (a pool, a lane, a task zoomed
  in on a phone) starts at the area's start, and stays when its leading edge already shows within
  100px (at most a quarter of the area) after it, as the pool and lanes do after the first fit. The
  area that shows most of the element wins, then the shortest pan, then the first. So an element
  whole in a free area is not moved (as decided; diagram-js moved one within 100px of the canvas edge), and a scrolled-in one lands
  clear of the palette and the watermark. diagram-js reports the viewbox with its scale rounded to
  three decimals, so an element's place is known to within 0.0005 of its diagram coordinate: that
  far past an area's edge counts as inside, or a whole fit's pool and lanes, flush with the
  area, would move (the test scrolls to every element of a whole fit). A connection scrolls by
  the box of its waypoints; an
  element on another plane (a collapsed sub-process) shows that plane first, as diagram-js does.
  Without a size, without drawn overlays (jsdom) and for a plane's root it stays diagram-js's own
  scroll. Zoom, the first fit and `fit()` are unchanged. `test/bpmn-modeler-fit.test.tsx` checks
  the offsets and the handle at the editor's canvases (933 × 420, 342 × 520, 260 × 404,
  324 × 404).
- **The context pad with the scroll:** the process editor selects the element it scrolls
  to, and diagram-js draws the context pad right of it from its top, so a task whole in its area
  but flush with the canvas's lower edge (the flows fixture's first task at 1440 × 900, 4px above
  it) had its pad cut off. `scrollTo` therefore scrolls the element's open context pad in with it:
  `scrollBesidePalette(…, beside)` applies the rule to the box around the element and the
  pad's drawn box (`.djs-context-pad.open`, `overlayArea`), so both stay when both show whole and
  land together in a free area otherwise. An open pad is measured at once; one not open yet
  (the editor selects after it scrolls) when `contextPad.open` fires for that element, and any
  pad that opens ends the wait. The measuring runs as a task of diagram-js's `scheduler`, after
  the pad's own placement. *The chosen option:*
  the scroll keeps room for the selected element's pad, which moves an element that left
  in place only when its pad would be cut off; the first fit's start is unchanged, so a click on
  a task flush with the edge (no scroll) still shows the pad cut off until the user pans, as
  diagram-js does everywhere. On the phone canvas the 126px strip beside the palette (260px
  wide) is narrower than the task, the gap and the pad (about 162px at zoom 0.8): the box is
  longer than the strip and its leading edge already shows near the start (`scrollOffset`), so
  the task stays centred in the strip and the pad continues about 59px past
  the right edge; in the 190px strip (324px wide) the pad scrolls in whole with the task. A
  second scroll moves neither. `test/bpmn-modeler-fit.test.tsx` places the pad from the drawn task (jsdom draws
  none), at the desktop and both phone canvases; `apps/web/e2e/writes/generated-bpmn.spec.ts`
  checks the deep link's pad inside the canvas at 1440 × 900 for every generated fixture.
- **Keyboard:** diagram-js binds its shortcuts (Delete, E, R, Ctrl+Z, Ctrl+F, ...) to the canvas
  `<svg>` (tabindex 0), so they act only with canvas focus, never from an overlay button or the
  page. None of them is Ctrl+K, which reaches the page unhandled (the app's command palette,
  `isPaletteShortcut` in `apps/web`). From the keyboard: Enter or Space on a focus button selects
  its element; on the button of the element that already is the (only) selection it moves focus
  to the canvas, so Delete, E, R and Ctrl+Z act on it without tabbing to the `<svg>`.
- **Theme:** BpmnView's renderer options and `bpmn-view.css` (class `c4v-bpmn`), plus
  `c4v-bpmn-modeler`: `bpmn-modeler.css` gives selected elements (also several, and flows) the
  2px `accent` line of the process editor designs, over a finding's line, keeping the fill; labels
  stay unstroked and bpmn-js's own selection outline stays hidden (`bpmn-view.css`).
- **bpmn-js tools in the tokens:** `bpmn-modeler.css` maps every variable diagram-js
  declares on `.djs-parent` (palette, context pad, popup menus, element search, hover tooltips,
  lasso, snap lines, bendpoints, resizers, drop and connect markers, error tooltips) to a token,
  so the `.dark` class switches them live; bpmn-js keeps its position, entry sizes and icons. On
  top: palette and context pad are `surface` cards (1px `border-control`, radius 8, the pad one
  card around its entries), icons `text-2`, hover and the active tool `accent-tint` / `accent`;
  the palette tooltip is a light card with the shortcut in the kbd style (Plex Mono 12px); popup
  menus ("Ändern in") are cards with the top bar's search field (`surface-subtle`, 32px);
  bpmn-js's default replace menu names no groups and sets no placeholder, so it draws neither
  (the designs follow it; the `.entry-header` label style stays for a provider that names
  its groups, and the ids test pins both); direct editing is a `surface` field with the 2px
  `accent-line` outline (over diagram-js-direct-editing's inline box, hence `!important`); lasso,
  space tool and resize frames are `accent-tint` with a solid 1px `accent-line` (no dashes);
  allowed drop and connect targets `accent-tint`, not allowed ones `track` (never red, also on
  lanes and finding cards). Red stays for diagram-js's error tooltip only. The only z-index is the
  watermark's (below). `test/bpmn-theme.test.ts` fails on a diagram-js variable left unmapped
  (after a bpmn-js upgrade) or a non-token value; `test/bpmn-modeler-view.test.tsx` resolves the
  values on the rendered palette, tooltip, context pad, popup menu, label editor, lasso and a
  "drop not allowed" lane against `tokens.css`, light and dark on the same DOM. The texts come
  from `bpmn.modeler` (above).
- **Watermark:** as in BpmnView, never hidden, moved or recoloured. The palette sits top left, the
  watermark bottom right. diagram-js's popup menus (`.djs-popup`, fixed, z-index 200) and hover
  tooltips (z-index 1000) can open over that corner and share the watermark's stacking context,
  so `bpmn-modeler.css` raises the watermark to z-index 1001 (`!important` over bpmn-js's inline
  100); that is its one rule, and `test/bpmn-theme.test.ts` fails on any other watermark rule or
  z-index, and on a diagram-js layer at 1001 or above. The context pad (z-index 100) stays below.
  The test checks it with the tokens and stylesheets (so palette and pad are the opaque cards of
  the theme), the palette, an open context pad, the "Ändern in" popup and the palette tooltip,
  light and dark. The canvas is an isolated stacking context (the figure's `isolate`), so
  app dialogs cover the pad, the popups and the watermark while they are open, and no click goes
  through a dialog to the pad (`apps/web/e2e/writes/process-edit.spec.ts` hit-tests it under the
  save dialog); a fixed popup still paints beyond the figure's edge.
- Modeler-only service types are in `modeler-services.ts` (structural, like
  `viewer-services.ts`).
