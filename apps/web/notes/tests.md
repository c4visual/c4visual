# Tests

- Vitest + Testing Library (jsdom, `vitest.config.ts`, `test/setup.ts` adds the browser APIs jsdom
  lacks). `test/helpers.tsx` renders the whole app at a URL with a memory history, the app's
  query client (no retries) and a mocked `fetch` (`renderApp`, `mockApi`): session (`null` = 401,
  or a status), refs, auth methods (`LOCAL_ONLY`, `OIDC_ONLY`, `OIDC_AND_LOCAL`), login
  (admin/secret) and logout, which change the mocked session like the server; `endSession()`
  expires it and `startSession(session)` starts one from outside (a sign-in in another tab).
  `test/discard.ts` answers the "Änderungen verwerfen?" question of both editors' "Verwerfen"
  (`discardConfirmed`, `discardDialog`, `dialogButton`; selectors). `routes` answers any further route (`ApiRequest` with the parsed body). Its `user`
  is user-event with `delay: null`: every event of a key or click, but no timer turn between
  keystrokes (they made up most of the upload tests' time).
  `test/system-theme.ts` mocks `prefers-color-scheme`.
- `mockApi({ workspace })` also answers the per-ref routes (model, diagnostics, files) from a
  compile result, or fails the model route with an error code. `test/example.ts` compiles
  `examples/muster-fertigung` with `@c4visual/engine` (a dependency since the working-copy
  worker; files bundled with
  `import.meta.glob(…, { query: "?raw" })`): `compiledExample()`, `exampleCompiled()`,
  `EXAMPLE_FILES`, `EXAMPLE_COMMIT`. `test/setup.ts` stubs what React Flow needs in jsdom, so the
  view pages render their nodes (`.react-flow__node[data-id=<key>]`).
- The workspace route always lists documents, as a real server does: those the test gives, else those that belong to the files
  (`test/workspace-documents.ts`, the example's also after a file of it changed), else an empty list.
  `documents: "before-0.6"` is the answer of an older server. `test/marked-i18n.ts` has the marked resources for „no hard-coded
  strings“; the documents' pages share `document-fixtures.ts`, writing one `write-document-fixtures.ts`.
- **Shared workers.** Test files share a few workers (at most 6) and their modules
  (`isolate: false`, project `web`); files with a `vi.mock` go into the isolated project
  `web-mocking` (`MOCKING` in `vitest.config.ts`), because a module mock only applies to modules
  evaluated after it; `test/shared-workers.test.ts` fails on a test file with a `vi.mock` or
  `vi.doMock` that `MOCKING` does not list. The same goes for a file that changes the time zone (`TZ`): Node does not
  take it back, and the files after it would live there (`local-days.test.ts`). So module state survives from file to file: reset what a test changes
  globally in `test/setup.ts`, restore spies (`vi.restoreAllMocks`), never mutate the shared
  compile result. Once per worker, while the first file that needs them loads, `test/example.ts`
  compiles the example and lays out one view (ELK's first layout runs cold), and
  `test/helpers.tsx` renders the app and opens the palette (React, the router and jsdom's style
  engine run cold the first time). Without that, the first test of a worker paid several times
  its own cost and ran out of its timeouts on a busy CI runner. Keep such one-time work at module
  level there, not in a test; do not raise timeouts.
- **Waits that end on the event.** `waitFor` and `find*` give up after one second; in
  jsdom a view's layout and a working-copy compile run on the main thread and take longer than
  that on a busy CI runner. `test/settle.ts`: `until(wait)` waits for a promise as `waitFor` does
  (outside `act`, React renders meanwhile), bounded only by the test's timeout;
  `viewsSettled(queryClient)` until every view graph the page shows is derived and laid out (the
  company or the ERP's context take 0.3 to 0.5 s on an idle machine; call it once the page shows
  the view it asks for), `queriesSettled(queryClient)` until no query fetches, `shown(find)` until
  `find` returns something, checked on every change of the document (a lazy surface that mounts),
  `holds(check)` until `check` is true, checked on every turn of the event loop (state outside the
  document: a request the routes received, the router's path, a mutation),
  `previewSettled()` until no guided form's preview is pending (the input rested
  `EDIT_PREVIEW_DELAY_MS` and the plan is answered; every component that shows a
  `useEditPreview` state marks one element with `data-preview-state`, the state's `status`).
  `test/working-copy-probe.ts`: `trackWorkingCopy` wraps `createWorkingCopyClient` in a file's
  `vi.mock` of the client, and `workingCopySettled()` waits until the page's working copy has
  loaded and answered every load, update and apply (not the drawing's debounce; the save
  dialog's own working copy is tracked too, it ends with the dialog's check; a page without a
  working copy, such as the journey after a save, never settles: wait for its queries instead);
  `workingCopyFiles()` is the files of the page's one working copy, what a save sends.
  `test/editor-warm-up.ts`: a file of project `web-mocking` has a module graph of its own,
  so its first editor imported the page, the lazy surface and the working copy's compile (Langium)
  cold and pushed the second or third test past its timeout under load. `warmUpEditor(workspace)`
  at a file's module level opens the editor once and leaves nothing behind (`leaveWarmUp` in
  `test/helpers.tsx`). No test or hook timeout applies while a file is collected, so the warm-up
  has a 30 s limit of its own that fails the file with a named error (no surface? working copy not
  tracked?) instead of hanging the job (`warmUpSettled(settling, hint)`, which
  `process-edit-save-pending.test.tsx` and `process-edit-save.test.tsx` use for their own warm-up
  of the process editor; `test/process-edit-warm-up.ts`'s `warmUpProcessEditor(options)` does it
  for a file with the modeler stub of `test/modeler-stub.tsx` and a tracked working copy:
  `process-edit-live-findings`, `step-linking` and `step-linking-lanes`, which also mock the
  journey's layout and the worker's update debounce away as the save tests do);
  `editorShown()` and `editorSettled()` (mounted, and the working copy compiled) are what
  `openEditor` waits for in `editor.test.tsx`, `editor-files.test.tsx`, `editor-save.test.tsx`,
  `editor-save-pending.test.tsx`, `editor-preview.test.tsx`, `editor-drafts-page.test.tsx` and
  `editor-rebase.test.tsx` (all but the first two mock the worker's update
  debounce away, and those with a save dialog open it once the working copy has compiled the
  edits and compile each served tree once; the preview waits for its drawn view with `shown`).
  `test/pointer.ts`: `takingPointer(element)` waits until a click on `element` meets no
  `pointer-events: none` (a Radix dialog or menu that opens or just closed holds it on the body
  while it animates; user-event refuses the click), and `clickWhenReady(user, element)` clicks
  then; `editor-drafts-page` and `editor-rebase` click every dialog and menu button that way,
  `process-edit-save` its dialog buttons, its text fields and the save bar's "Verwerfen" after a
  rebase, `process-edit` the second leave dialog's "Verwerfen" (no test file keeps a copy
  of these helpers).
  `test/drawing-probe.ts`: `trackDrawing` wraps `useDrawing` in a file's `vi.mock` of
  `src/features/process-edit/drawing`, and `drawingSettled()` waits until the drawing has caught
  up with the modeler's newest change (`DRAWING_DEBOUNCE_MS`, `saveXML`, the parse); then
  `workingCopySettled()` waits for its compile. `process-edit-save.test.tsx` folds
  `drawingsRead()` and `onDrawingChange` into its own wait (`idle`): one probe for every file. `test/modeler-stub.tsx`: the stubbed
  `BpmnModelerView` (`StubModeler`, `modelerSurface` with `drawn`, what `saveXML` answers once
  set, and `reads`, the options of each call; `modeler()`, `resetModeler()`) and
  `modelerMounted(count)`, which waits for the mount (the import's report), not only the
  render: a drawing reported before it is overwritten. A test lays out few views and
  waits for each, so no layout runs on into the next test; after such a wait a `find*` only
  bounds a render.
- **No role queries in a poll over long lists.** A role query walks the accessibility
  tree: over a table of 50 rows one `getAllByRole("row")` with its cells took about 0.4 s on an
  idle machine, and polled inside `waitFor` it ran past the test's timeout on a busy CI runner.
  Wait on state with a selector (`shown`, `holds`: the row count, the request the routes received)
  and run each role query once, after the wait (`admin-audit.test.tsx`, "Weitere laden"). The same
  holds for a panel beside a view: `scenario-diff.test.tsx` waits for the change list with
  `shown` on its `aside` and queries its role once (`changeList`), and so for the element
  panel, the comparison chip, the menu, the URL and the requests (`aside`, `chip`, `searchIs`,
  `atPath`, `requested`). A menu is awaited with `shown` on `[role="menu"]`, never with
  `findByRole("menu")` over the page (the process-editor tests' `openMenu`). A guided
  form's or review dialog's preview is awaited with `previewSettled()`, not a longer `find*`
  timeout (`review-queue.test.tsx`). An answer a test only needs entered is pasted
  (`user.paste`), not typed: `user.type` renders once per character (`interview-notes.test.tsx`).
- Expected answers stay off the console: the 403 tests in `sign-in.test.tsx` watch every console
  method and assert no call. A test that expects an error on the console (a failing session
  check, reported by React, and the router's "Error in route match: /r/$ref/r/main", whose match
  id is route id + path) swallows exactly those reports and asserts them; everything else still
  reaches the output, and `test/setup.ts` fails any other test in which a route renders its error
  component (it watches for the router's warning) and any test in which React reports siblings
  with the same key ("Encountered two children with the same key"): sibling panels keyed by
  ref and department get a prefix each (`usage …`, `masterData …`, `edit …` on Mein Bereich).
  `pnpm --filter @c4visual/web exec vitest run --silent=false` shows the console output of passing
  tests too.
- Editor: `editor.test.tsx` (project `web-mocking`: `code-editor.tsx` is replaced by a stub that
  records its props; route and search, read-only rules per role and ref, editing and Verwerfen
  (the question first, "Weiter bearbeiten" and Escape keeping the work, the focus afterwards,
  English), Ctrl+K and Ctrl+S, Ctrl+P and the palette's "Datei öffnen" with its key per
  platform (only on this page), the focus after Ctrl+P (into the picked file, back after
  Esc; the stub honours `focusRequest` as the editor does), the language reload with the stash, sidebar and palette entries, the rail, no
  hard-coded strings), `editor-documents-rules.test.ts` (documents in the working copy: loading, moves,
  drafts, saves, updates) and `editor-documents.test.tsx` (`web-mocking`, the same stub: a text loads on
  opening and before a move), `editor-files.test.tsx` (`web-mocking`, the same stub: the tree and its
  keys, tabs, new, rename/move and delete with invalid paths, read-only, an empty `main`, the
  markers from the in-process working-copy compile, no hard-coded strings in the tree, menu and
  dialogs, the polite live region, the surface's language-server props: another file opens in a
  tab at its line, renamed keys are unsaved work), `editor-language-client.test.ts` (project
  `web`: the language client on a fake Monaco against the real language server, see "Language
  client", and `c4v/declarationAt` through the declaration tracker), `editor-save.test.tsx` (`web-mocking`, the same stub, and a mocked server whose
  workspace, model and diagnostics routes follow the head and compile each commit with the engine:
  the button, the hint and Ctrl+S, where the save is hidden, the dialog's files, model changes,
  findings delta and gate, the commit body, the invalidation, the error texts, English, no
  hard-coded strings), `editor-preview.test.tsx` (`web-mocking`, the same stub, a mocked server
  with the loaded commit's compile: the declaration the stub reports picks the view, a compile of
  an edit updates the preview and the panel, the pin, the preview staying outside a declaration,
  a finding's location opening its place), `editor-preview-rules.test.ts` (the audience and
  `drawnItem` around `previewTarget`, whose rules per element kind are tested in
  `packages/views/test/preview-target.test.ts`, `nextPreview`, `workingCopyCompiled`, the panel's
  rows and places, the declaration tracker on a fake client, the request name against the dsl's),
  `editor-save-rules.test.ts` (`canSave`, `saveRequest`, `saveCheck` with
  renamed keys and moves, `committedStore`, `saveProblem` per code), `editor-rules.test.ts`
  (access matrix, search, the working-copy store with `FileChanges` and moves, `checkPath`,
  renamed keys and their pruning, stash, tabs, the tree model, `isIgnoredPath` against
  `classifyFile`), `editor-rebase-rules.test.ts` (`planRebase`'s classification, the
  `.bpmn` rule, `resolutionsFor` and the defaults, `rebaseStore` per resolution, moves and
  renamed keys), `editor-rebase.test.tsx` (`web-mocking`, the same stub and a server that a test
  moves: the dialog on a new head and on `ref_changed`, Abbrechen and the save that reopens it,
  Aktualisieren with each resolution and the comparison, a conflict that waits for a choice,
  following without unsaved work and after Verwerfen, a ref set back to a commit the working
  copy left (followed, offered after the page's own save, and after a refused save when the
  refetch had failed), English, no hard-coded strings),
  `editor-monaco.test.ts` (theme against diagram-ui's `tokens.css`, highlighting against the
  grammar, the session against a fake Monaco, its diff editor included, both comparisons'
  `DIFF_EDITOR_OPTIONS`, the comparison's colours by contrast and steps, the find marks'
  forgotten colour against Monaco's own `FindDecorations`, the ruler marks' of every model),
  `editor-drafts.test.ts` (project `web`: the draft adapters' contract, in memory and in
  IndexedDB through the dev dependency `fake-indexeddb`, the IndexedDB connection opened again
  after a failed, throwing or blocked open and a `close`, on open requests the test settles, the guard,
  `draftOf`, `readStoreChanges`, `findDraft`, `leavesPage`, and `useDraftAutosave` through
  `renderHook` with fake timers: another ref's or user's working copy, or the hook turned off,
  while a write is pending writes it at once; the channel signal on the fake hub of
  `draft-channels.ts` and `replaced`/`keepHere` across two tabs),
  `editor-drafts-ref-switch.test.tsx`
  (`web-mocking`, the same harness as the page test: a ref switch through "Verlassen" inside the
  write delay keeps main's draft, to a clean scenario and to one with its own draft, and after
  main's write went) and `editor-drafts-page.test.tsx` (`web-mocking`, the same stub, the drafts
  in memory via `renderApp({ drafts })`: written, removed after save, a proposal and Verwerfen,
  kept while the question is open, restored with the note (done after a discard or once typed
  back), another user's and viewers', the stale draft in the "Stand geändert"
  dialog (Aktualisieren re-keys the draft onto the head, Abbrechen keeps it on its base, an empty
  `main`, a base that cannot be loaded), beforeunload, the leave dialog's three texts, an ended
  session, sign-out (asked before the session ends: staying keeps it; OIDC forgets only once
  confirmed), English, no hard-coded strings; another tab on the same ref shows the note,
  "Hier behalten" and the next edit end it, no note without unsaved work here, also not on this
  tab's first edit after it, English, no hard-coded strings). `mockApi` answers `GET …/workspace`
  (sorted files and the commit; with `workspace: "ref_not_found"`, `main` is the empty tree).
  Without `drafts`, `renderApp` uses this browser's, and jsdom has no IndexedDB: no drafts are kept.
- Live findings: `process-edit-live-findings.test.tsx` (project `web-mocking`: the stubs of
  `step-linking.test.tsx`, the modeler's `saveXML` answering the drawing a test sets, each wait
  `drawingSettled`, `workingCopySettled` and `viewsSettled`, not a 3 s `waitFor`; the pure
  `liveFindings`, `orphanedLinks` and `drawingOf`, removing a system with the save bar's chips
  following and no server call, a deleted task's step as a link that will be removed with the
  coverage from the worker, Undo, a deleted lane and a task drawn, linked and deleted in this
  session as links that will be removed, a new error marked as blocking and no stale OK before
  its compile (the worker's `createCompiler` wrapped to add a synthetic error for a marked
  drawing), English).
- Replay on a moved ref: `process-edit-replay.test.tsx` (project `web-mocking`:
  `applyOperations` wrapped to refuse new tools on demand; `useLinkWorkingCopy` in `renderHook`
  with the commits' files seeded in the query cache, the working-copy client tracked so each wait
  is `workingCopySettled`, not `waitFor`'s 1 s): later links following a new tool's new id over two
  rebases, recorded with the final ids, two new tools in one replay, a link to a new tool that did
  not apply again refused on its step and still shown after a later batch applies, two refused
  batches (the new tool on Task_Auftrag, its dropped link on Task_Auftragsbestaetigung) each kept
  on its own step until a change of that step applies, and the pure `replayedLink` and
  `replayedToolBatch`.
- Step linking: `step-linking.test.tsx` (project `web-mocking`: the modeler stubbed with
  `test/modeler-stub.tsx`, the working-copy client tracked (`workingCopySettled`, then
  `viewsSettled` for the badges) and `applyOperations` wrapped to record each applied batch; the
  accepted kinds of the pickers and their menus, the panel of an unlinked and a linked task,
  Expert ids, a new step and added data as minimal `.c4v` text (the example's own text back,
  byte for byte) with the badges, the chip and the save bar following and no server call,
  removing data and "ohne IT" by keyboard with the findings following, Verwerfen, a refusal on a
  file with a syntax error, which links call `retypeTask` and with what type, also one picked before
  the modeler's import (`modelerSurface.importing`, `reimport()`), ‹ › with focus on the System field, the task list of a `.bpmn`
  without a drawing, the example's System menu (16 entries) searched and linked, English).
  `step-link-search.test.tsx` (`StepLinkForm` alone with made-up options): the threshold
  and `matchesPickerQuery`, 15 entries keeping type-ahead, the search field focused on open,
  filtering, ↓ / ↑, Enter and the marked entry, where "Kein System" stands (German and English), the
  checked entry, the combobox and listbox roles, "Keine Treffer", Expert paths, the data menu under
  its headings, "Über", "Beschrieben in Prozess" (always searched, own names before departments,
  without the own process, long names), the closed fields' title, English. How much of a name stays
  beside a long path on a phone needs a layout: `e2e/writes/process-edit.spec.ts` measures it.
  `call-activity.test.ts`: `redrawForCalls`, what a link and a cleared link draw the task as.
  `called-process-findings.test.ts`: which findings a step's called process has a part in. `role-picker-search.test.tsx` (`StepRoleField` and
  `LaneLinks` alone with made-up performers): 15 entries keeping type-ahead, "Andere Rolle" and
  "Wer arbeitet hier?" searched under their headings, where "Rolle der Lane" and "Keine Rolle" stand (German and English), the checked entry, "Keine
  Treffer", the query emptied on close, Expert paths, English. `step-linking-lanes.test.tsx`
  (the same stubs and probes; `saveXML` can return a changed drawing): the role and
  interface options, `laneChain` / `mappedLane` / `laneTasks`, "Wer arbeitet hier?" writing and
  removing a lane statement (the task inheriting it), "Andere Rolle" and "Rolle der Lane" as
  minimal `.c4v` text, no "Über" or Quelle for Key-Users, Expert "Über", ids and the source links,
  a `.bpmn` without a drawing whose "Lanes und Pools" rows open the lane panel and set a performer
  without writing the `.bpmn`, a task drawn in this session counted and reached by ‹ ›,
  English.
- Process editor: `process-edit.test.tsx` (project `web-mocking`: `BpmnModelerView` and
  `BpmnView` replaced by stubs that record their props, the modeler's (`test/modeler-stub.tsx`)
  with a handle and one `onChange` after mounting, `modelerMounted` before a drawing; the access
  matrix with the proposal author, the search, the journey entry per role and ref,
  the page, `?task=`, read-only per role and ref, Verwerfen (asks first) and the leave
  prompt, the rail, the
  source rule that the journey never imports the modeler, no hard-coded strings).
- New diagram: `process-new-diagram.test.tsx` (project `web-mocking`, `test/modeler-stub.tsx` and
  the working-copy client tracked: "Speichern" and the dialog's gate after `workingCopySettled` and
  `queriesSettled`; the example plus `reklamation` without BPMN and steps): the template parses (one
  pool, one start event, ids, escaping, deterministic), its path and the suffix, `diagramEntry`,
  `setProcessBpmn` as one `.c4v` line without new errors, the journey's "Diagramm anlegen" and
  generator action per role, a Key-User's proposal sending the `.bpmn` and the `.c4v`, an Expert's
  commit listing the `.bpmn` as new, the generator note on the editor; the process got a diagram
  meanwhile (a server whose `main` moves on the first save, its heads compiled once while the
  file loads): another path with "Diagramm aus main" (the head's drawing, nothing to save) and with
  "Mein neues Diagramm" (the other diagram's step removed, the `bpmn` statement replaced), the same
  path (the `.bpmn` alone), the dialog in English and `diagramMeanwhile`; another process took the
  path meanwhile (no conflict with its file, the save writes `reklamation-2.bpmn`) and
  `rebasedDiagramPath`.
- Process editor save: `process-edit-save.test.tsx` (project `web-mocking`: the bpmn-js
  surfaces stubbed, the modeler's `saveXML` answering the drawing a test sets, and a server whose
  per-ref routes follow a moving head; the rules of `save.ts`, a links-only proposal sending the
  `.c4v` alone and opening the proposal's journey, a linked process sending the redrawn `.bpmn` too
  (the stub's `retypeTask` changes the element's tag) and undone the `.c4v` alone, a drawing change sending both and an Expert's
  commit, a drawing-only Expert proposal, a deleted task's step removed and listed, cancelling
  keeping the links, a keyuser's own and someone else's proposal, compile_errors and 403, a
  session that ends under unsaved work (a 401 on the commit keeps the modeler and the
  counts, "Sitzung beendet" over the save dialog, the note, a probe without and with a new
  session, the second save; in English from a background 401, "Discard and sign in" opening
  `/login?returnTo=…`),
  ref_changed with the links applied again, with a new tool's taken id (and, a later link
  to that tool following its new id) and with a `.bpmn` changed on both sides ("Fassung aus
  main", and "Meine Fassung" with the save bar counting against the new head, everything
  undone after it still unsaved and written by the save, and the
  orphans, the 'neu' chips and "Verwerfen" using the new head's drawing); a
  refetch with a newer head opening the rebase dialog without a save, quiet after "Abbrechen" for
  that head, "Speichern" opening it instead of the save dialog, a newer head opening it again, the
  save dialog replaced, no dialog without unsaved work; no hard-coded strings in the dialog).
  A late answer: `process-edit-save-pending.test.tsx` (`web-mocking`, the same stubs, the
  save request held open: submit, "Abbrechen", a task renamed on the canvas, then the answer: a
  Key-User's proposal stays with the note and its journey link, an Expert's commit moves to its
  commit with the rename unsaved, a commit answered while a later link change is applying moves once
  it has applied and keeps it (the working copy's apply held), "Aktualisieren" while a link change
  is applying moves to the new head once it has applied and keeps it, without later changes the journey
  opens, a dialog opened again while pending cannot send; a new diagram's first commit, the
  pool renamed after the submit, moves to its commit with only that drawing change unsaved and no
  longer "Neues Diagramm", and the next save sends just the `.bpmn` on that commit; an answer after
  the page moved to another head or the user left it changes nothing, a changed drawing that cannot
  be read (`modelerSurface.unreadable`) keeps the page, a third head drops a waiting
  "Aktualisieren"; on
  `modeler-stub.tsx` and `workingCopySettled`; the page warmed up once at module level, no
  journey layout and no update debounce as below, every wait on the page's state with selectors,
  no `waitFor`) and `process-edit-save-answer.test.ts`
  (`saveAnswer`, `savedBatches`); the Editor's: `editor-save-pending.test.tsx` (`web-mocking`, the
  Monaco stub: the commit keeping the later edit, a proposal keeping it with the note, a proposal
  without later edits opening the review page, a dialog opened again while pending) and
  `answersStore` / `changedSince` in `editor-save-rules.test.ts`.
  Every wait ends on the page's state, not on `waitFor`'s 1 s; the file has no `waitFor`. The
  file tracks the working copy (`trackWorkingCopy`), the drawing (`useDrawing` wrapped: unread until
  it returns the drawing of its newest modeler change, after the 200 ms debounce and the parse) and
  the save's preparation (`prepareProcessSave` wrapped), and waits with `settled()` (no query or
  mutation in flight, every drawing read, no preparation, `workingCopySettled`), `drawn()` (the
  drawing's counts), `prepared()` (the dialog's verdict) and `idle()` (after a save that leaves the
  editor, whose working copy is gone); the route after a save, a closed dialog and the lazily
  mounted "Nur lesen" note are awaited with `shown` (`atPath`, `dialogsClosed`). A dialog button is
  clicked once it takes pointer events (`clickWhenReady` of `test/pointer.ts`, a
  `MutationObserver` on style attributes, for the overlay of a dialog or menu that just closed);
  text goes in as one paste, and the save
  bar, the panel, the heading and the open menu are found by selectors, not role queries. The stale-head
  test moves the head by a refetch, one save dialog less, and reads the file a save sends
  from the working copy (`workingCopyFiles`, no save's preparation, which compiles once
  more; `messe_app_2`, its category kept); the refused-save test of a new tool ends after the link
  applied again, on the System button's DSL path (`vertrieb.messe_app_2`), without a second save.
  Less work: `layoutView` returns the graph unlaid (the editor asks for the journey derive-only, but a save leaves for the journey page, which lays it out; the tests check where it leads,
  not the drawing), the in-process working copy compiles an update without the 150 ms debounce, and
  the server compiles each tree once, keyed by its content (a cache by commit id answered a later
  test's `NEXT` with an earlier test's model).
- Prüfung: `proposal-list.test.tsx` (the nav entry for every role and the palette, the columns
  and chips per mode, defaults per audience, filters from and into the URL, the control of a
  filter the mode hides, the Key-User's two requests, paging, empty states and the reset, error,
  English, no hard-coded strings) on
  `proposal-fixtures.ts` (`proposal()`, `page()`, `proposalRoutes()` recording the queries), and
  `proposal-list-rules.test.ts` (search, defaults, requests, the page merge, chips, times); the
  switcher's `#<n> · <title>` is in `ref-switcher.test.tsx`.
  `proposal-review.test.tsx` (the review page; finding sources as editor links at the
  compared commits for `head` and `merged`, plain text for a clean proposal's merge result) and
  `proposal-review-rules.test.ts` (`mergeCheck`, `mergeReason`, `deltaSourceRefs` per comparison,
  the closed proposal, field lines).
  `review-queue.test.tsx` (the queue data on the example plus a C4V-LOC-002, grouping, the
  facts and kind lines, actions for experts and admins in Expert mode only and never for keyusers
  or viewers, ids and codes only in Expert mode, the department filter in the URL, the empty
  states, the tabs and their counts, English, no hard-coded strings; the promote rules on
  the example, then the dialog against mocked `previewEdits` and `commitEdits`: the preview of the
  system with its dependent interface, the commit with the plan's hash, the interface bringing
  its system along and the `depends_on_local` refusal, a taken id, the error gate, a new catalog
  file, a proposal ref, a snapshot, English, no hard-coded strings).
- `my-area.test.tsx` (department data, the Vertrieb KeyUser page, the chip classes of a name wider
  than its role card, long single words in a renamed model (titles, the table's `FitText`
  structure), the select, English) and
  `catalog.test.tsx` (tree, disclosure, link to the element page, the tree beside the element page
  for Experts, the owner's weak mark on a module, container, component and attribute group page),
  `catalog-overview.test.tsx` (the Überblick panel: data, reveal, chip links, local elements,
  Expert paths, English), `architecture-tables.test.tsx` (the tabs and the two tables of
  Architektur; see Architektur: the tables); the active sidebar entry of every route is in `shell.test.tsx`,
  the palette entries in `command-palette.test.tsx`, its "Elemente" in `palette-elements.test.tsx`.
- Working copy: `working-copy.test.ts` (the handler: equal to `compile()` after a load and each
  change, coalescing within the debounce and during a compile, a deleted file's references become
  C4V-REF-001, the locale re-render against the page's i18next messages, refused changes) and
  `working-copy-client.test.tsx` (client through a fake Worker, a crash, the main-thread
  fallback, and `useWorkingCopy` in jsdom and through a fake Worker that crashes).
  `working-copy-language-server.test.ts` (the language server over an in-memory connection,
  `PassThrough` + `vscode-languageserver/node`: silent until `initialized`, then findings and
  `c4v/compiled` equal to `compile()` with the page's messages; definition and completion in a
  file never opened; a typo in an open document marked and cleared; a file deleted by
  `didChangeWatchedFiles` gives C4V-REF-001 and restoring it clears them; an open document outside
  the layout stays C4V-FILE-006 alone, equal to `compile()`; a locale re-publishes;
  the in-memory file system and the JSON-RPC port).
- `landscape.test.tsx` covers the click-through: the `collapsed` param and its helpers,
  `openableItems` (with the focus items that have no view below), Management's overview as the
  default and a Key user's expanded start, a chevron, "Alle zuklappen", a collapsed department's open button to L1, the breadcrumb, the
  sheet inside the diagram panel with its primary button, Escape giving the focus back, the hint
  and the English texts. Tests of other features that need system cards at L0 in Management mode
  open the landscape with `collapsed=none` (`findings.test.tsx`, `scenario-diff.test.tsx`).
- View tests: `view-worker` (pure function, handler, client with a fake Worker; requests given
  up, with a worker the test answers by hand), `landscape-computing` (the seconds of
  "Ansicht wird berechnet …" with fake timers; the filters and expand/collapse-all choices while the first view is computed
  and the status in the header row while the next one is, with `viewWorker().derive` stubbed), `landscape`,
  `process-journey` (BpmnView replaced by a stub that records its props; bpmn-js is tested in
  diagram-ui), `master-data`, `capabilities`, `element`.
- `test/sign-in.test.tsx` also starts the app as `main.tsx` does (StrictMode, no preloaded route).
- `test/tokens.test.ts` checks the token contract and compiles `index.css` with Tailwind to prove
  the classes exist. Its raw-colour check (`test/raw-colours.ts`: `rawColours`) blanks comments
  first with diagram-ui's `stripComments` (`@c4visual/diagram-ui/test/strip-comments`, shared
  with that package's source checks), reading past strings, templates, regexes and JSX closing
  tags, and
  reads `src/**/*.css` from disk (Vitest empties a `?raw` stylesheet outside a `src/theme`
  folder, this app's or diagram-ui's). `test/fonts.test.ts` checks diagram-ui's
  `theme/fonts.css` (faces and weights, only IBM's split woff2 files, Latin1, Latin2 and Pi with
  IBM's `unicode-range` per file, no `@fontsource` left) and the rules of the same-origin font
  guard. `test/font-license-guard.test.ts` checks the font license guard on fixture bundles (a
  fake unknown font, one without a source, the fonts the app ships) and with one real Vite build of
  a tiny project (an IBM Plex file, the codicon font, a fake unknown woff2 and SVG font, an SVG
  image: only the unknown two are named). `test/editor-bundle-guard.test.ts` checks
  the editor bundle guard on fixture chunk graphs, and builds a tiny project with Vite once, in a
  `beforeAll` (an entry importing a fake `langium` from `node_modules`, an editor chunk with a
  stylesheet and a worker, every budget one byte), to prove that the guard fails Vite's real build
  and reads its bundle as the fixtures do; each case asserts one finding of that build.
- Review: `test/review-fixtures.ts` (a tiny model, diagnostics of every severity, an upload
  preview, `firstUploadPreview()` for an empty `main` where every element is new,
  `reviewRoutes()` for the model, diagnostics, stage, commit and propose routes, `proposedUpload()`
  the propose route's `ProposalSummary`);
  `diagnostics*.test.ts(x)`, `upload*.test.ts(x)` and `review-i18n.test.tsx` (no hard-coded
  strings, with `ui` and `diagnostics` marked; diagnostic messages do not go through i18next, so
  they must equal `diagnosticMessage` of a fixture diagnostic). Pick files with `user.upload` on
  the dialog's hidden `input[type=file]`. The tiny model is enough for the review pages only:
  pages that derive views (landscape, …) need `mockApi({ workspace })`; `fixture.routes` is asked
  first, so a test can add the upload routes to a workspace (`landscape.test.tsx`, upload
  refreshes the view).
