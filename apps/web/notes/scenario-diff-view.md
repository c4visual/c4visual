# Scenario diff view

The scenario screens (docs/design/README.md "Szenarien und Snapshots"); the overlay itself is
the change overlay's (`ViewChanges` of `@c4visual/views`, `packages/diagram-ui`).

- **What is compared** (`comparisonOf`): a `compare` in the URL compares directly
  (`direct`, "Vergleichen mit" or "Vergleichen" on a snapshot row), else a scenario compares from
  its branch point off `main` (`fork`); any other ref, or a ref compared with itself, has no
  comparison: no chip, no toggle, no request. `useComparison` asks `compareQuery(base, ref, mode)`,
  the fork notice's query in `fork` mode (one request for both).
- **URL** (`LandscapeSearch`): `compare` (the direct base), `changes` ("Änderungen zeigen") and
  `changeList` (the side list), each kept by a drill-down, the grouping and parts switches and the
  eyebrow's link (`comparisonSearch`), so a comparison is shared and reloaded as it was.
  `compare` is also a search param of every page at a ref: `/r/$ref` validates it
  (`parseRefSearch`) and keeps it on every navigation inside the ref (`retainSearchParams`: a
  drill-down to a process, Stammdaten or element page, the sidebar, links without `search`); a
  navigation drops it only by setting `compare: undefined`, as the ref switcher does
  (`useRefNavigation`: a comparison names the ref it was picked on). Every other link to another
  ref drops it too (`otherRefSearch(from, to)` or `useOtherRefSearch()` in its `search`): a save
  that opens the new proposal, the review's links to the proposal's views and editor, the
  Interviews tab and redirect to `main`, the archive dialog's proposal link, the severity chips'
  `linkRef`, "Zur Landschaft" on the not-found page and the landscape that the demo loads
  ("Beispielunternehmen laden", "… daneben laden") and "Eigenes Unternehmen anlegen" open. A new
  link to another ref does the same.
- **Chip** (`comparison-chip.tsx`, in `TopBar` after the ref switcher, on every page of a compared
  ref): "Szenario · N Änderungen gegenüber main" (`refKindWord`: "Ist-Stand" on `main`; `_one` /
  `_other`), N = `changeCount`, the base `comparisonBase` ("main" for the branch point, "main
  (aktueller Stand)" for `main`'s head, else the ref's name). A button with `aria-expanded` (and
  `aria-controls` while the list is open): on the landscape it toggles `changeList`, elsewhere it
  opens the landscape with the list. While it shows, `SearchButton` is `compact` (120px at
  least). Absent while the comparison loads or when it failed. It reads `compare` from `/r/$ref`,
  so it names a direct base on every page (on `main` and snapshots too), and elsewhere opens the
  landscape with that `compare` and the list.
- **"Änderungen zeigen"** (landscape header, between the grouping or parts control and the upload):
  the secondary button with the eye icon, pressed `accent-tint` / `accent`, 600 (the editor's
  "Angeheftet"). On, the landscape derives with `changes: { diff, base, stepSequences }`
  (`useChangeOverlay` in `change-overlay.tsx`; `useViewGraph`'s `changes`, keyed `from..head`; the
  view worker sends it with each `derive`), `base` the model of `CompareResponse.from` and
  `stepSequences` its BPMN step order (`commitModelQuery`, `GET /api/v1/refs/<commit>/model`),
  never the base ref's current model; only while compare's `head.commit` is the compiled commit
  (else the plain graph shows until both agree). A failed comparison is a neutral note under the
  header (`ChangeOverlayProblem`).
- **On the process journey and the Stammdaten map** (*following the
  Scenario design and the landscape's toggle*): the same toggle (`ShowChangesButton`) in the page
  header of a compared ref, the journey's before "BPMN bearbeiten", the Stammdaten object view's
  after "Objekt | Matrix"; `?changes=true` (`parseChangesSearch` on `/r/$ref/process/$id` and
  `/r/$ref/masterdata/$id`; `compare` comes from `/r/$ref`, `useRefCompare`). On, the journey pane
  and the object's data flow derive with the same `changes`; ghosts select nothing. The step list,
  the step details and the Datenhoheitsmatrix stay unmarked, and the matrix route has no toggle;
  the capability map has none (no approved look marks a tile). Tests:
  `test/scenario-diff-views.test.tsx`.
- **The journey's live Flow pane:** the same
  toggle also marks the BPMN pane. `flowComparison` (`process-journey/flow-changes.ts`, pure)
  picks this process's `CompareResponse.diagrams` entry (`available` → marks against `from`, with
  its `beforeBpmnFile`; `unavailable` → note), else a link-only change through
  `reviewedProcesses` (file `unchanged`, "neu verknüpft"), else nothing; a read-only ref
  (`refDisplayKind` snapshot, demo, commit) and a process without `bpmnFile` get a note first.
  `useProcessChanges` (`process-changes-panel.tsx`, shared with `ProcessChangesPanel`) reads
  both `.bpmn` sides at the immutable commits and runs `processChanges`; `useFlowMarks` in the
  journey page only computes while `CompareResponse.head.commit` is the compiled commit (else
  unmarked), and a failed read or parse is the `unavailable` note. The journey passes
  `changes`, `details` (`ProcessChangeLines`) and the 352px diagram basis to its own BpmnView
  beside its tasks, highlight and selection; the header shows `ProcessChangeCounts`. Notes:
  `explore.journey.flowChanges.*` (`data-flow-note`). Tests: `test/journey-flow-changes.test.tsx`
  (mocking project), `e2e/writes/scenario-process-comparison.spec.ts` (real browser).
- **Ghosts are not selectable** (`isGhost`: a node, lane or edge with `change: "removed"`): their
  keys are only in the base, so a click or Enter opens no element panel and no drill-down.
- **Side list** (`ComparisonPanel`, `<aside id="comparison-changes">` "Änderungen im Szenario",
  "… im Vergleich" on other refs; 384px beside the diagram): header "Änderungen" with the count and
  the 32px "Liste schließen"; "Vergleichen mit" (a Radix dropdown, `DropdownMenuChoiceItem`: the
  chosen row `accent-tint` with the check at its end) with MAIN (`FORK_CHOICE` "main · Abzweig
  (Standard)" on scenarios, "main · aktueller Stand"), SNAPSHOTS (with `snapshotDate`) and
  SZENARIEN, never the ref shown (`compareChoices`); picking sets or clears `compare`. The meta
  line: "Gezählt ab dem Abzweig von main am <date>" (`fromCommittedAt`, long date), "Direkter
  Vergleich: <base> → <ref>"; Experts read the commits ("Abzweig <from> → <ref> <head>", Plex Mono).
  Then a divider and `ElementChangeList` (`narrow`, `groupLabels` "Neu" / "New", names from the
  answer's `names` first, then the model shown: no keys outside Expert mode); "Keine Elemente
  geändert." without changes. **Value scales:** a `propertyScale` is no element, so the
  model's diff lists a changed one in `diff.propertyScales` and every change summary names it
  beside the elements (`scaleChanges` of `proposal-review.ts`): `ElementChangeList` (this side
  list, the upload preview, the edit panel) as one more group "Werteskalen · N" with the
  properties as chips and one `surface-subtle` block of `ScaleRow` lines ("Werteskala
  criticality": `old → new`, `+ values`, `− values`, lowest first); the review page as a block
  per scale after the element blocks (the chip Neu / Geändert / Entfernt, the property in 600,
  "Werteskala", one `ScaleRow` "Werte, niedrigster zuerst"; counted in the panel's "Neu · n"
  line; no comment button, a scale has no key); the save dialog as the group "Werteskalen" with
  a chip and a `ScaleLine` sentence per scale. A diff with only a scale change is none of the
  "no changes" texts, and the chip's count (`changeCount`, the server's model/scales and distinct diagram-process count)
  includes it. Following the Proposal, Editor and Scenario designs: the same
  chips, blocks and field lines as an element's change, no new look. **A process's review
  status** (#402) is one field line „Status: Entwurf → Abgestimmt“ everywhere the field
  renderer runs (this list, the review page, the save dialog): `field-row.tsx` names the property
  `review_status` of a process by `enums:wellKnownProperty.review_status`, and `shownValue`
  (`proposal-review.ts`) shows a built-in value as the enum `review_status`
  (`test/field-change.test.tsx`). Loading and the refusals (`unrelated_histories`, `ref_not_found`,
  other) as a 13px `text-3` line (`comparisonProblem`). While the model or the view loads and
  after either failed, the list stands beside the state messages in place of the diagram (same
  `flex-[999_1_640px]` wrapper); once the graph is there it and the element panel stay
  exclusive.
- **Process drawings:** `CompareResponse.diagrams` adds one existing named process-review
  panel per drawing change below the semantic list. `ProcessChangesPanel` accepts just the
  real shared `{ from, names, parents, steps }` fields (no fabricated proposal DTO), an optional
  prior diagram path and neutral comparison hint/label; proposal defaults stay unchanged.
  The same read-only BpmnView, textual change lines/chips and approved zoom/fit controls fit
  the existing 384px side list. This new narrow surface alone opts into the existing
  `READABLE_ZOOM` initial minimum through optional `minFitZoom`; keyboard task focus pans at
  the same zoom, while explicit Fit still shows the whole diagram. Proposal defaults and the
  shared fitting algorithm stay unchanged. XML reads use the immutable compared commits and safe metadata
  paths; no per-process model/workspace compile. Render only when compiled head equals the
  answer's head. Unavailable comparisons show a plain alert and no guessed marks/XML fetches.
  A named journey link retains the direct `compare` base. The comparison reuses the existing
  Scenario/ProcessReview parts and the comparison surface, not its overlay policy.
  `test/scenario-process-comparison.test.tsx` covers real parsing/change projection, languages,
  coherent head and unavailable state. `e2e/writes/scenario-process-comparison.spec.ts` uses real
  run-owned XML/Git/scenario API operations (no compare/file/model interceptions), checks marks,
  fit/controls/watermark and navigation, and writes no review screenshot of its own.
  Browser proof is CI.
- **Texts:** `scenarios.changes.*`. **Tests:** `test/scenario-diff.test.tsx` (markers and the
  chip's count, ghosts not selectable, the side list in Management and Expert mode, the chip on
  another page, "Vergleichen
  mit" direct, a reloaded snapshot ↔ main URL, a direct comparison on main's diagnostics, kept by
  the drill-down to the Stammdaten and the navigation, and restored on a reloaded element page;
  English; the side list beside a pending then failed view and beside a failed compile;
  `comparisonOf`, `compareChoices`, the search params, `parseRefSearch`, `isGhost`),
  `test/ref-switcher.test.tsx` (a ref switch drops `compare`), `test/view-worker.test.ts` (the
  changes travel with the request).
