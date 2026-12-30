# The process map on Prozesse

Read before changing `features/process-journey/process-map-section.tsx`,
`process-map-search.ts`, the Prozesse route's search or the process list's area filter.

ADR-0043 §9; the look is docs/design/README.md „Prozesslandkarte“ (approved 2026-12-05). The
view is `packages/views`' `processMap` ([process-map.md](../../../packages/views/notes/process-map.md)),
drawn by diagram-ui's canvas (`process-map-nodes.tsx`, `process-map.ts`).

- **Where:** the section above the department cards of `/r/$ref/process`; the cards follow its
  area (`departmentsBelow`). The page is wrapped in `PresentationFrame`.
- **Address** (`parseProcessMapSearch`, the route's `validateSearch`): `stream`, `area`, `stage`
  (an id within the stream), `hints=off`, `process` (the selection), each by DSL id;
  `processMapKeys` turns them into keys. Filters push a history entry, a selection replaces one.
- **Request:** `ProcessMapRequest` with the stream (default the first), area, stage, hints and
  the audience; derived only while the map is open (`useViewGraph` gets no request when hidden).
- **Value stream picker** (`StreamPicker`): a select in the map's top-left corner, passed to
  `DiagramPanel` as `processMapCorner` and drawn on the canvas there (`ViewportPortal`, it pans
  and zooms with the grid); without stages it stands left of the filters instead.
- **Width** (`useCardWidth`, #250): the card's canvas width, measured before the first paint and
  on every resize of `main#content` (its width less its padding and the card's 1px borders,
  rounded down to 8px so a resize lays out less often). The map is derived only once it is
  known; the layout fills it (`width`), and `DiagramPanel` gets it as `canvasWidth`, so the
  canvas's height follows the zoom the card's width gives: a map scaled down leaves no blank
  below it. A map wider than the card starts at `PROCESS_MAP_MIN_ZOOM` and pans.
- **Grid:** `fitPadding={0}`, so the grid fills the card edge to edge, and
  `controlsPosition="bottom-right"`: the canvas's zoom controls stand bottom right, clear of the
  band and row names at the left edge.
- **Toolbar** (#463): two rows, sorted by what the controls do. Row 1: the maturity badge at the
  left; right-aligned in one group (`DiagramPanel`'s `toolbarEnd`) „Hinweise aus Datenflüssen“
  (not for Management), „Einfärben nach“, „Farbprofil“ (only while colouring), then the
  computing status and „Legende“: from what is drawn to how it is drawn to what it means. In a
  narrow window the group wraps below the badge as a whole and stays right-aligned; a label never
  parts from its control (`whitespace-nowrap`). Row 2 (`toolbarBelow`): „Bereich“ and the area
  chips, the card's whole width; only the chips wrap, inside their track. The keyboard order
  follows: badge, display options, „Legende“, chips. „Farbprofil“ appearing moves „Einfärben
  nach“ to the left right after a colouring is picked; accepted, as on Landschaft. A stream
  without stages uses the same order in the picker's row.
- **Legend:** „Legende“ at the toolbar row's right end hides and shows the legend row
  (`DiagramPanel`, for every diagram with a filter row; `c4v.legend.collapsed` for every diagram).
  A hidden legend row takes no height (`canvasHeight`'s `legend: false`).
- **Header** (#265): the page's `PageHeader` („Prozesse“ eyebrow, title „Wertströme“
  `explore.processes.title`, the browser tab „Prozesse“) gets the stream's facts as its subtitle
  and the map's buttons as its actions from `ProcessMapSection` (`header` render prop, in the
  Landschaft's order: „Karte ausblenden“, „Exportieren“, „Präsentieren“ last). The card has no
  title row and is no region of its own: the diagram panel inside it is the region „Prozesslandkarte“.
- **Height** (#265): `heightFollowsGraph` on `DiagramPanel` (`canvasHeight`'s `uncapped`): the
  canvas is as tall as the map at its start zoom (its whole width, at least
  `PROCESS_MAP_MIN_ZOOM`), never capped by the window, so „Alles einpassen“ keeps that zoom
  instead of shrinking a long map to the window's height.
- **Area chips** (`processMapAreas`): the departments at the top of the stream's hierarchy, or
  the level below one department above all others (a Geschäftsführung); an area from the address
  that is no chip still shows as chosen.
- **Canvas events:** a click on a stage header (`group:stage:…`) toggles `stage`; on a card
  toggles `process`; on the background clears it. Enter or a double click opens the process page.
- **Details strip** (`SelectionDetails`): place, name, Expert key, „Prozess öffnen“,
  predecessors and follow-ups from `processMap.relations` (names from `refs`, departments from
  `processMap.departments`), the hints in a sentence.
- **Show or hide:** `c4v.processMap.open` (`initiallyOpen`): the browser's choice, else open
  from `PROCESS_MAP_OPEN_FROM` (1024px) on.
- **Without a value stream:** an explanation. Experts and admins (`starterStreamModes`, not in
  Management mode) also get "Order-to-Cash als Vorlage übernehmen" (`starter-stream-dialog.tsx`,
  #234): the starter value stream (`starterValueStream` of `packages/model`, names from
  `import.template.starter.valueStream`) as one `addValueStream` operation, previewed and saved
  or proposed as any guided form (`use-edit.ts`); the text names the button only where it shows.
  A stream without stages says so.
- **Presenting:** `DiagramPanel`'s `presentation.controls` puts the area chips and the hints
  switch, „Einfärben nach“ and „Farbprofil“ into the floating bar, in that order (the toolbar's
  two rows do not apply there); the picker stays in the map's corner. Export: `GraphExportMenu` (SVG, PNG, PDF), the views' `renderViewSvg`.
- **Archived processes** (#272): `list=archived` in the same address switches the cards under
  the map (`process-list-page.tsx`, „Aktiv“ / „Archiviert (n)“, shown once the area has an
  archived process) to the archived ones, each with „Wiederherstellen“; the map itself never
  draws an archived process (`activeProcesses`).
- **„Was hilft als Nächstes?“** (#727, #826, #928, a line of its own above the map, which can be taller than any screen, and also while that is hidden; open or not is `c4v.nextSteps.open`, „Reifegrad“ opens only the score. Closed it is as high while it loads as with its answer, or the map would jump on every visit; left open, it keeps the room its content last took (`c4v.nextSteps.height`); `next-steps.tsx`, `next-steps-data.ts`, `next-steps-text.ts`): `valueStreamNextSteps` of `packages/model` with `documentStatesQuery` and `openReportsQuery`. Nothing is worked
  out before both have answered, or the steps would jump. A failed one is passed as left out: its checks are „nicht bekannt“, and that is said. **When it fails after an older answer** (#829) the older one stays and is called so, and what is claimed
  („Angaben vollständig“, „kein Problem“, forgetting what was put aside) comes from a second result without it (`certain`). An example approval of the demo company (`demo`) counts like any other: the demo company is to behave as a company
  whose texts are approved. On a fixed version and in the public demo there are no reports to ask for. Put aside: `c4v.nextSteps.putAside.<user id>`, by ref and value stream, marks of keys, digests, numbers and days, never names; what stays of them is `kept` of the model. `?goal=` of a link from 0.6.3 opens the line once and leaves the address.
  **The sentences** come from `stepTexts`: a name never behind an article (nobody knows its gender), two titles never the same. The page passes the names marked and sets them apart by weight; `aria-label`s take the plain text with quotation marks. Who gets
  a button follows the rules of the place it leads to (`useMay`); with several places each is a link. Tests: `test/next-steps.test.tsx`, `e2e/demo-case/next-steps.spec.ts`.
  **The table** „Wo die Prozesse stehen“: met is the tick alone (its word `sr-only`), open a warning chip, and checks with the same `reasons` of the model one cell with `colSpan` and
  `headers` (row and columns). The page never works a reason out itself.
- **Maturity** (#396, `maturity-panel.tsx`, `maturity.ts`): `valueStreamMaturity` of
  `packages/model` on the main thread (the compiled model and its step order: a few journeys per
  stream, cheap beside a layout). The badge („Reifegrad 6,4 / 10“, or „noch nicht bewertbar“)
  starts the toolbar's first row (not the presentation bar) and, without stages, the picker's row; it
  toggles the panel below the map and the details strip (`aria-expanded`, `aria-controls`). The
  panel: the score, a bar, percent and weight per dimension, the criteria's counts, and for
  KeyUser and Expert the losses in a `<details>` (names linked: a process to its journey,
  anything else to its element page; Experts read the keys). „Vergleichen mit …“ is a native
  select (main unless shown, snapshots, scenarios, and on a demo ref the other demo refs), kept in
  component state, not the address; the compared ref's model is `compiledQuery(ref)`, the
  server's compile, as the scenario comparison of a system's dependents reads it. The change per
  dimension is the difference of the shown percents, each `maturityDimensionPercent` (from the
  criteria's counts, never the three-decimal score rounded again; the CLI's too). The ref shown is
  never compared with itself (a switch to the compared ref ends it), and a dimension only the
  compared ref weighs (its Zielbild) gets a row of its own, „nur im verglichenen Stand gewertet“
  (#422). Tests: `test/process-map-maturity.test.tsx`.
- **AI review report** (#397, ADR-0045, `value-stream-report.tsx`): a section „KI-Bewertung“ at
  the end of the maturity panel, on every ref (a report always judges `main`; off `main` the intro
  says so). `GET valueStreamReports` (key `["valueStreamReports", stream]`) gives the newest report
  whole, the list, `main`'s commit and the start state; an earlier one loads by id
  (`["valueStreamReport", id]`). „KI-Bewertung erstellen“ shows for Experts and admins
  (`roleAllows(createValueStreamReport.role)`, never a visitor), disabled with the reason
  (`report.blocked.*`: AI off, no key, a token limit) and described by it; pressing posts
  `{ valueStream, locale }` (the UI language) and holds a `role="status"` progress line while the
  synchronous request runs, then the error by code and details (`report.error.*`) or the new
  report (the list reloads). The report: when and on which commit it judged, the score then,
  „veraltet“ when `main` moved, the overall comment, Stärken, Schwächen, Ideen; each point its
  text (plain text, `lang` of the report), dimension (the maturity texts), severity and linked
  elements (a process to its journey, others to their page, an unknown key as text; Experts read
  the keys), „betrifft auch: …“ for `alsoAffects`, and on weaknesses and ideas for Experts and
  admins (KeyUser/Expert audience) „Interview zu diesem Prozess: …“ (`processInterviewSearch`) with
  „Interview gestartet am …“ from `report.interviews`. KeyUser and Expert audiences also get
  „Alle Bewertungen (n)“, a `<details>` list (date, score, author) that switches the shown report.
  `?report=<id>` in the address (`process-map-search.ts`, a UUID only) opens the maturity panel
  with that report (the link of an AI proposal's description).
  The list item names the commit too („Stand 1234567“).
  State belongs to one stream and one report (#422): `MaturityPanel` keys the section by the
  stream (its chosen report, start state and schedule control start afresh), the picker drops
  `report`, a by-id report of another stream is not shown, and `ReportView` is keyed by the
  report's id (every idea's draft state with it); `IdeaDraft` also ignores a draft of another
  report or idea. „KI-Bewertung erstellen“ shows the report it answers (a cached one need not be
  the newest). A report the address names that does not load says so (`report.notFound`) beside
  the newest. „veraltet“ shows only once the list says main's commit; a direct commit on `main`
  (`useEditSubmit`, the status chip) reloads every stream's list. A `report=` link opens the map
  whatever its stored or width default (the choice is not written). A `stream=` the ref lacks
  falls back to the first stream and is replaced in the address; no graph is drawn without a
  request.
  Tests: `test/value-stream-report.test.tsx`.
- **Idea → draft proposal** (#399, `value-stream-idea-draft.tsx`): for Experts and admins (the same
  rule as the start button) every idea has „Als Vorschlag entwerfen“ (disabled while a new AI call
  is blocked), posting `{ idea, locale }`; the answer opens the draft: the plan's commit, the AI's
  explanation (plain text, `lang`), the refusal by reason (`draft.refusal.*`), the operations as
  `summaryText` of the preview, the impact per value stream (score before → after, follow-ups and
  hints added and removed, „betrifft auch“ chip on every stream but the report's) and „Vorschlag
  erstellen“ with the `planHash`; a 409 `ref_changed` shows the re-planned draft from its details.
  An idea with a stored draft shows its state and „Entwurf ansehen“ (`GET valueStreamIdeaDraft`);
  one with a proposal links „Vorschlag #n · <Zustand>“ instead of drafting; the report's state of
  the proposal wins over a cached draft's. The draft actions follow the edit-entry rule (never in
  Management mode); the proposal link shows for every reader of the report (`IdeaProposal`). A
  planner's refusal is worded through `invalidProblem`; a draft that does not load says so; a
  proposal made from a draft invalidates `PROPOSALS_QUERY_KEY` (#422). The proposal review
  renders an `ai` proposal's description line by line with the report's path as a link
  (`AiDescription` in `features/proposals/description-text.tsx`).
  Tests: `test/value-stream-report.test.tsx`, `test/proposal-review.test.tsx`.
- **Target** (spec 1.4, #407): the weight shown is `maturityWeightPercent` (the share of the
  weights present: 17 % beside a „Zielbild“ dimension); a target fit's loss reads „<system> statt
  <expected>“ or „<system> (gemieden: …)“ (`targetLossParts`, categories by their
  `enums:systemCategory` label). A stage head's tooltip is `stageTargetTitle` of diagram-ui (the
  view group's `stageTarget`). On the process page the first step shown is the first with the
  most severe finding, so the target's info (C4V-VS-010, chip „Abweichung vom Zielbild“) never
  hides a Medienbruch.
- **Weekly schedule** (#398, `report-schedule.tsx`): „Automatisch bewerten“, a native select (Aus,
  „Wöchentlich am <Tag>“) below the start button, for admins only
  (`roleAllows(setValueStreamReportSchedule.role)`, never a visitor), so only an admin's browser
  asks `GET valueStreamReportSchedules` (key `["valueStreamReportSchedules"]`); a change `PUT`s
  and invalidates it. The select is never disabled while saving and shows the choice being saved
  until the read returns (#422). Below: the next check (`nextRunAt`), the last check's outcome and reason
  (`report.schedule.outcome.*`, `reason.*`), „ruht“ while `active` is false, a note while `mail`
  is false.
- **Score trend** (#398, `score-trend.tsx`, the dataviz rules): „Verlauf des Reifegrads“ for every
  audience once two reports have a score: an SVG line chart (viewBox 480×128, time-proportional x,
  y 0–10 with hairline grid at 0, 5, 10), a 2px `--c4v-accent` line, 8px markers with a
  `--c4v-surface` ring, the newest score labelled at the end, the first and last date on the axis;
  one series, no legend. Hover snaps a crosshair and a tooltip (date, commit, score) to the nearest
  report (one line, `whitespace-nowrap`); the focusable group does the same with ←/→/Home/End
  (Escape clears; with Alt, Ctrl or Meta the keys stay the browser's, #422) and speaks it through
  a polite live region; the „Alle Bewertungen“ list is the table view. `trendPoints` and
  `trendLayout` are pure and tested.
- **„Einfärben nach“** (#402): Standard, Status (`review_status`), Lebenszyklus, Abteilung
  (`MapColorControl`, the request's `colorBy`), remembered per browser
  (`c4v.processMap.colorBy`, `initialColorBy`, default Standard), with „Farbprofil“
  (`ColourProfileSelect`) beside it while it colours. The section wraps itself in
  `ColourProfileProvider`, so the canvas, its legend, the presentation and `GraphExportMenu`
  draw the profile's colours; diagram-ui keeps the selection's looks over the tint. The header's
  facts add „davon n abgestimmt“ (`approvedOnMap`: the rows and „Nicht zugeordnet“, no band).
- **Review status** (#402, ADR-0046): every card under the map shows its status
  (`ReviewStatusTag`, Standard's colour); „Status“ (`StatusFilter`) lists one status or „ohne
  Status“, kept as `status=` in the address (`parseProcessMapSearch`). The process page's chip
  (`review-status-chip.tsx`) sets it directly for who may (`mayReviewStatus` in
  `review-status.ts`: Experts, admins, the department's KeyUsers, on `main` or a scenario, not
  Management mode, not on an archived process) through `setProcessReviewStatus`, never a
  proposal: a confirmation line with „Rückgängig“ for `UNDO_MS` (a second commit with the old
  status), refusals in the edit forms' words (`editProblem`); „Abgestimmt“ while the process has
  open comments (#401, `processCommentCountsQuery`, read afresh with `fetchQuery`; on `main` only;
  unreadable counts ask too) first asks „n offene Kommentare – trotzdem
  abstimmen?“ (`data-review-status-confirm`, „Trotzdem abstimmen“ or „Abbrechen“). An answer
  without a commit refreshes the ref and confirms without „Rückgängig“; with an own
  `propertyScale review_status` the chip reads only (#424). „Statusverlauf“
  (`review-history-section.tsx`, `processReviewHistory` under `refQueryKey`) lists the changes
  for every reader, each commit linked to its landscape as the audit log links them; a cut
  history without entries says so (`history.emptyCut`), never „noch nicht geändert“. Test
  helpers answer the history route with no entries (`test/helpers.tsx`).
- **Tests:** `test/review-status.test.tsx` (access, chip, undo, read-only, history, list filter,
  map colouring), `test/process-map-search.test.ts` (address, keys, areas, show or hide),
  `e2e/process-map.spec.ts` (selection, area, hiding on the golden example).
