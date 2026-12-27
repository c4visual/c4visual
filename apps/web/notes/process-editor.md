# Process editor

`/r/$ref/process/$id/edit` (`features/process-edit/process-edit-page.tsx`, ProcessEdit designs,
docs/design/README.md "Process editor"): page header (eyebrow "Prozesse · <department>", h1
"<Prozess> bearbeiten", the loaded commit, "Zur Journey"), the save bar (unsaved state,
"Verwerfen" and "Speichern"), then the Diagramm panel (the modeler; its header chip from the loaded commit's
`bpmnCoverage`: OK "6 von 6 Aufgaben verknüpft", else info "1 nicht verknüpft" after the 12px
info-circle `SeverityIcon` of `@c4visual/diagram-ui`, 6px gap) beside the 360px Verknüpfung
panel (the selected task's links and findings, else the process with its linked-task
count and a hint).
Texts: the `processEdit` section of `ui.json` (the save dialog reuses `editor.save.*`, the rebase
dialog `editor.rebase.*`). Live findings for drawing and link changes ("Live findings"
below) are in; the save with "Speichern" and `Strg S` builds on them.

- **Where the code is.** `ProcessEditPage` puts the parts together and keeps who edits, the new
  diagram, "Verwerfen" with its focus and the questions before unsaved work goes. What the page
  edits is one state, `PageDiagram` (`loaded-diagram.ts`), changed only by its pure transitions
  (`followed`, `opened`, `drew`, `discarded`, `ownCommitAnswered`, `ownCommitSettled`,
  `movedToOwnCommit`, `movedToHead`, `tookHeadsDiagram`): a new way to move the page is one more,
  with its case in `test/loaded-diagram.test.ts`. `useProcessSave` holds the save around its
  dialog, `useProcessRebase` the head that moved, `ProcessDiagramEditor` the two panels,
  `useCallRedraws` the call activities, `save-bar.tsx` and `page-notes.tsx` what stands above.
  Three rules no type holds: the page calls the hooks in the order diagram, links, save, rebase,
  since their effects run in it; `LinkWorkingCopy.carry` runs before the commit moves and in the
  same turn; and `onSaved` and `redraw` stay plain functions of their render (the dialog and the
  waiting change keep the one of the click), never a `useCallback` that reads the newest one.
- **Entry:** "BPMN bearbeiten" in the journey header, for processes with a BPMN file and only when
  `processEditAccess` is writable and the mode shows edit entries (`showsEditEntries`: not in
  Management mode; this also hides "Diagramm anlegen" and "Diagramm erzeugen"). BPMN tasks
  deep-link with `?task=<BPMN id>` (the step details' "Verknüpfung bearbeiten"; see Guided
  edits). The journey header picks the entry with `diagramEntry` (`new-diagram.ts`; the journey
  imports only it, `access.ts`, `proposal-author.ts` and, for the step-link form of a process
  without BPMN, `link-options.ts` and `step-link-form.tsx`): `edit` "BPMN bearbeiten"; `create` "Diagramm anlegen" for a process
  without BPMN and without steps (access checked with the new diagram's path); `generator` for a
  process whose steps exist only in the DSL: "Diagramm erzeugen" (`processEdit.entry.generator`), opening the same editor with an explicit preview action.
- **"neu" chip** (the `ProcessEntry` design): on a proposal ref, the page header's
  `titleChip` (after the h1, outside it, so the heading's name stays the title) is the neutral
  "neu" (`processEdit.page.new`) when the proposal's target lacks the process
  (`useNewInProposal`: the target from the open proposals, `listEveryProposal` with `status`
  `open`, since `RefInfo` has none and the detail marks a proposal read; the target's model from
  `compiledQuery`). Nothing on `main`, scenarios and snapshots, while loading or on failure. The
  design's "Neuer Prozess, noch nicht gespeichert" is not built: the editor never opens an unsaved
  new process.
- **New diagram** (web-process-new-diagram; ADR-0025 "What the modeler does not do"):
  the editor page of a process without BPMN and without steps, for those who may save it, starts
  from `newDiagramTemplate`: one pool (a participant named after the process) with one start
  event, ids from the process id (`Participant_<id>`, `Process_<id>`, `StartEvent_<id>`,
  `Definitions_<id>`, `Collaboration_<id>`, `BPMNDiagram_<id>`, `BPMNPlane_<id>`, `<id>_di`),
  `exporter="C4visual"`. Its path is `newDiagramPath`: `departments/<id>/processes/<process>.bpmn`,
  `<id>` the folder of the declaring `.c4v`, with `-2`, `-3`, … when another process already
  names that file or the loaded commit has it (`newDiagramPath(process, model, files)`, also a
  `.bpmn` no process names). A process whose id is a Windows device name (`aux`, `nul`,
  `prn`, …) starts at `-2` (`aux-2.bpmn`): the save refuses `aux.bpmn`, which no Windows
  checkout can create; the process keeps its id. Paths compare as `caseFoldedPath` of
  `@c4visual/model` does (NFC + lower case, a case-insensitive disk), so process `O2C` beside
  `o2c.bpmn` gets `O2C-2.bpmn` (`ExistingFiles` has `has` and `keys`). Access is checked
  with the suffix-less path (the folder decides); `useNewDiagram` decides once per page (its first
  commit answered after the dialog was closed drops it), once the loaded commit's files (`commitFilesQuery`, the working copy's
  `loaded`) are there (a loading message meanwhile), so a commit meanwhile never swaps the drawing.
  Only its path moves, on the rebase dialog's "Aktualisieren":
  `rebasedDiagramPath(path, process, model, files)` on the new head's process, model and files
  keeps the path while it is free there and else picks one again with `newDiagramPath` (another
  process names it, or the head has the file and the process itself does not name it; a case
  twin on the new head, a file or a process's path, moves it too); the
  dialog's file row and the "Mein neues Diagramm" hint show that path, and the page's `movedPath`
  changes with the commit, so the working copy's next load applies `setProcessBpmn` with it. Two
  processes never share one `.bpmn` that way.
  `useLinkWorkingCopy({ newDiagram })` starts the working copy from the loaded files plus the
  template (its "as loaded" `.bpmn`) and applies
  `setProcessBpmn` on every load (not one of `operations`; a refusal shows in the process panel,
  `LinkRefusal.step` = the process key; on a head that already names a `.bpmn` for the process,
  only after "Mein neues Diagramm"). The drawing counts as changed from the start
  (`drawingDirty`), so the save writes the modeler's `saveXML`; `prepareProcessSave({ template })`
  compares with the template and reports `drawingCreated`, and `processFileChanges` sends the new
  `.bpmn` and the `.c4v` in one `FileChanges`. Save bar: "Neues Diagramm, noch nicht gespeichert"
  until something is counted; "Verwerfen" and the leave prompt only once the user changed something
  (`touched`); "Speichern" once the `.c4v` names the diagram. Dialog: DATEIEN marks the `.bpmn`
  "neu" with `saveDialog.bpmnCreated`; ÄNDERUNGEN AM DIAGRAMM compares with the template
  (`saveDialog.diagramCreated` when nothing was drawn). A process with DSL steps gets no template:
  the page offers the generator below (read-only users of a process without steps: `state.noBpmn`).
- **Generate an existing DSL-only process**: `generate-diagram-plan.ts` delegates only
  to the engine's canonical `planProcessDiagram`; `process-diagram.worker.ts` runs it off the
  browser's main thread. `generate-diagram.ts` owns one worker per explicit click, terminating it
  on success, failure (including message/clone failures), abort or unmount. Tests without Worker
  use the same planner. No provider/server request or architecture write occurs during planning.
  The projected result is the actual XML/path and `setLanePerformer` operations; no raw source,
  compiler payload or workspace path appears in refusal copy. Unassigned/unsupported performers
  refuse; the department owner is never inferred as performer. Existing authored order/IDs,
  roles, links and manual facts are preserved. Occupied or already referenced initial paths
  refuse instead of overwriting/importing a file silently.
  `useGenerateDiagram` fences pending answers by ref/process/department identity, head and current
  write access. Permission loss or a true identity change also drops an accepted preview; a
  same-identity head move preserves its original commit for the ordinary CAS/rebase flow.
  `NewDiagram.lanes` initializes the existing `useLinkWorkingCopy` before manual batches on every
  load. Initialization batches are not replayed as manual intent. The same modeler, live compiler
  gate, `prepareProcessSave`, proposal/commit dialog and server authorization save actual XML plus
  targeted `.c4v` edits. `drawingGenerated` distinguishes the save explanation from the empty
  one-pool/start template. A generated preview is immediately discardable: discard drops the
  preview and all its local edits without writes. If a new head attached BPMN meanwhile, the
  existing diagram-choice dialog still requires an explicit choice; occupied paths on that head
  use the existing disclosed relocation behavior. No new API, migration or submit path.
- **Access** (`processEditAccess(session, ref, process, proposalAuthor?, interviewProposal?)`, the client mirror of the server's path
  rule): experts and admins edit every process; keyusers when every file of the edit
  (`processEditPaths`: the declaring `.c4v` and the `.bpmn`) lies under `departments/<id>/` of
  one of their `Session.departments` (`keyuserMayChange`, whole path segments); viewers, users
  without a role (interview invitees) and other keyusers read. Writable refs are `EditableRef`:
  `main`, `scenario/*` and `proposal/<n>` (a closed proposal's branch is gone, ADR-0023);
  snapshots and commit ids read. Role first, then the ref. On a proposal ref ADR-0023 lets a
  keyuser add commits only to their own proposals: `useProposalAuthor(session, ref)`
  (`proposal-author.ts`, keyusers on proposal refs only) lists the user's own open proposals
  (`GET /api/v1/proposals` with `createdBy` and `status=open`, `ownOpenProposalsQuery`; not the
  detail, which would mark it read; every page, `listEveryProposal` of
  `features/proposals/queries.ts` follows `nextCursor`, so an older own proposal behind 100 newer
  ones is still theirs), and someone else's proposal (or an unknown author) reads
  with reason `proposal` ("Diesen Vorschlag hat jemand anderes angelegt …", "Zur Journey"). An
  interview proposal, the user's own or someone else's, has no keyuser who adds to it
  (`changesAsAuthor`; ADR-0017): `useProposalAuthor` also lists the open
  interview proposals (`openInterviewProposalsQuery` of `features/upload/interview-target.ts`, the
  upload's cached query, every page as well), answers `author: null` with `interview: true`, and
  the page reads with reason `interview` ("Einen Interview-Vorschlag ergänzt nur die IT.", "Zur
  Journey").
  The page waits for that answer; the journey's entries ask the same and pass both the author and
  the interview flag (`journeyEditAccess` for the header, `stepLinkEntry`'s `interviewProposal`
  for the step links), so they do not rely on the author being `null`. The server decides
  anyway.
- **Read-only:** the neutral note replaces the save bar (role: "Zur Journey"; ref: "Zu main
  wechseln", with `readOnly.snapshot` for a tag and `readOnly.commit` for a commit id), and the canvas is `BpmnView` (no palette, no context pad; `?task=` highlights).
- **No drawing:** a `.bpmn` without diagram interchange (`hasDiagramInterchange`: no
  `BPMNDiagram` with a `BPMNPlane`, e.g. some Bizagi exports) gets a notice in the Diagramm panel
  instead of the canvas, never bpmn-js's import error, and below it the list "Aufgaben" (its tasks
  in step order with their link chip; a button selects the task, `aria-pressed`), then the list
  "Lanes und Pools" (`Drawing.lanes`: pools, then lanes, in file order; the same rows with a
  neutral chip "Pool" or "Lane"). An unnamed task, lane or pool is named by its kind
  ("Aufgabe ohne Namen", "Unbenannte Lane", "Unbenannter Pool", `unnamedLane` in
  `diagram-names.ts`) here, in the linking panel (the task's lane line, the lane panel's heading)
  and in "Neues Werkzeug"'s sentence; its BPMN id only in Expert mode. A lane or
  pool row opens the lane panel. Its tasks and lanes link through the same operations
  (`linkStep`, `setLanePerformer`); its save never writes the `.bpmn` (no modeler, no drawing
  change).
- **Lazy modeler:** the page loads `process-modeler.tsx` (a re-export of `BpmnModelerView`) with
  `React.lazy`; `BpmnModelerView` imports the bpmn-js Modeler itself on first use. The journey
  imports only `process-edit/access.ts` from here, never the modeler or the page
  (`test/process-edit.test.tsx` reads the sources).
- **Unsaved changes:** `dirty` is the modeler's `onChange` (`commandStack.canUndo()`), or links
  that differ from the loaded commit's (or a link change still applying). While the modeler
  keeps its import source over a move of the loaded commit (`LoadedDiagram.base`: "Meine Fassung",
  a kept own commit) the drawing counts as changed also with everything undone: the canvas then
  shows the old import source, not the loaded commit's `.bpmn`, so the drawing is read
  (`useDrawing`, the links' `.bpmn`) and the save writes it. The save bar says
  "Ungespeicherte Änderungen am Diagramm" (drawing) or "Ungespeicherte Verknüpfungen", plus the
  neutral chip "n Verknüpfungen geändert" (`changedSteps`). "Verwerfen" remounts the modeler (a
  `key`), which imports the loaded diagram again, and resets the links' working copy; after a
  rebase that kept "Meine Fassung" the loaded diagram is the new head's (`LoadedDiagram.base`),
  imported by that one remount, never the old commit's first. The loaded
  diagram (`.bpmn` text and commit) follows a new commit of the ref only while nothing is unsaved,
  and never from the page's own commit back to its parent (`ownCommit`, below).
  Leaving for another path while dirty opens "Änderungen verwerfen?" (`useBlocker`, also
  `beforeunload`): "Verwerfen" leaves, "Weiter bearbeiten" stays; a search change (`?task=`) never
  asks. Signing out asks too (a `SignOutGuard` while `touched`, `lib/drafts-context.tsx`): its
  navigation passes every blocker, so the same `LeaveDialog` says "Ungespeicherte Änderungen an
  <Prozess> gehen verloren, wenn Sie sich abmelden." (`processEdit.signOut.*`, "Verwerfen und
  abmelden" / "Weiter bearbeiten"); staying keeps the session and the work (the account menu
  stays open, as in the Editor). Its footer has the 1px `border-t` of the `ProcessReview` design. It is the one
  `LeaveDialog` of `components/leave-dialog.tsx` (title, description, leave and keep labels,
  `onLeave`, `onKeep`), which the Editor's `LeaveDialog` (`draft-notes.tsx`) and the forms'
  `DiscardDialog` (`one-form.tsx`) also render with their own texts: a look change happens there
  once. It remembers the control that had the focus and returns to it on close unless what the
  choice opened took the focus; `DiscardDialog` adds `keepFirst` and `closeFocus`. A save
  that navigates afterwards must clear `dirty` first. The save bar's "Verwerfen" asks the same
  question first (`processEdit.discard.description`, without "wenn Sie die Seite
  verlassen"): the modeler remounts, so nothing brings the drawing back. After a discard the
  button is off, so the focus moves on (`takeDiscardFocus`): to the canvas with the remounted
  modeler's first `onChange` (when the dialog closes `focusCanvas()` still answers false, nothing
  is loaded yet), or to "Diagramm erzeugen" when a generated diagram went; a focus the user moved
  meanwhile stays. In tests, `modelerSurface.importing` (`test/modeler-stub.tsx`) holds the
  stub's import report back.
- **Session end**: the page keeps no draft, so a session that ends under unsaved work
  (`C4V_SESSION_TTL_HOURS`, an admin's "Sitzungen beenden") must leave the work on screen.
  `useHeldSession` (`held-session.ts`) gives the page the session query's data or, while there is
  none, the last session it had: `useProposalAuthor`, `processEditAccess` and `processSaveMode`
  read that, so the modeler, the links' working copy and the save bar stay (UI only; the server
  decides, invariant 8). The layout's navigation to the sign-in (`useSignInWhenSessionEnds`) is
  blocked like any other while something is unsaved; for that target (`opensSignIn`: `/login`
  without `signedOut`) the `LeaveDialog` says "Sitzung beendet" (`processEdit.sessionEnded.*`,
  "Verwerfen und anmelden" / "Weiter bearbeiten", `keepFirst`). After "Weiter bearbeiten" the
  `SessionEndedNote` (the read-only note's look, above the save bar) offers "In neuem Tab
  anmelden" (`/login`, `target="_blank"`). The save dialog reports a 401 as
  `processEdit.saveDialog.sessionEnded` and stays open. While the session is lost the hook asks
  who is signed in when the window gets the focus back or shows again and before a save
  (`probeSession` of `lib/auth.ts`: a query of its own under the `session` key, so its 401 is no
  second "session ended" and the session query's error is not cleared meanwhile, which would open
  the sign-in dialog again); the same user's session with the same role and department grant
  set becomes the app's (`adoptSession`; order and duplicates do not change that set). Another
  user's session or changed grants are not taken over: either could close the modeler over the
  work. Every save still answers as the current caller. Once a save went through and the page
  leaves for the journey, or the user explicitly confirms "Verwerfen", `release` ends the hold:
  it resets the session query while it is still empty, or takes the session it has, adopting the
  current account and grants. The hold does not depend on the path a session takes into the
  session query: a route guard's `ensureQueryData`, the refetch when the network is back or a
  link's preload may fill it with another user's or changed grants, and the page keeps the held
  session until an equivalent one (`sameGrants`: user, role, department set) arrives or `release`
  runs. Under unsaved work (`touched`, passed in as `useHeldSession(work)`) a session with other
  grants is held the same way when it comes without a 401 in between (a refetch answering the
  same user's reduced role): `lost` without `ended`, so no "Sitzung beendet" note. Once nothing is
  unsaved any more (undone too, not only saved or discarded), the page calls `release` and takes
  the current session and its access. While the
  session is lost the Editor keeps the selection out of the URL (`holdTask`):
  every navigation, a `?task=` replace included, runs the `/r/$ref` guard, which without a session
  redirects to the sign-in with `ignoreBlocker` (no leave question); the selection goes into the
  URL once the session is back. Mounted-modeler tests
  cover both same-user role/scope losses and verify release after discard, alongside other-user
  save and discard coverage.
  Without unsaved work the sign-in opens as on every page.
- **Save bar**: `●` and "n ungespeicherte Änderungen" (`unsavedCounts`: tasks drawn,
  deleted, renamed and retyped (a task before or after), from `diffBpmn` of the loaded
  `.bpmn` and the drawing the Editor reports with `onDrawing`, plus `changedSteps` and
  `changedLanes`; the base is `Drawing.base`: the loaded `.bpmn`, or after a rebase that keeps
  "Meine Fassung" `LoadedDiagram.base`, the new head's `.bpmn` that `useDrawing` parses, while
  the modeler keeps its import source; the 'neu' chips and the orphan check compare with
  the same base) with a neutral chip per kind ("1 Aufgabe neu", "… entfernt", "… umbenannt",
  "1 Typ geändert", "1 Verknüpfung geändert"); a drawing change the counts miss (shapes moved)
  keeps "Ungespeicherte Änderungen am Diagramm". Then `Strg S`, "Verwerfen" and
  "Speichern" (primary, `aria-keyshortcuts`), shown where `processSaveMode(role, ref, refs)`
  names a save and enabled while something is unsaved, no link change is applying, the live check
  has no new error (`findings.blocking`, the same gate the dialog applies) and the loaded commit's
  compile and files are there. Ctrl+S anywhere on the page does the same, never
  the browser's "Save page"; not while a dialog is open (the save dialog itself keeps its title,
  description and preparation; "Neues Werkzeug", a leave question), and not for a held key's
  repeats (`event.repeat`).
- **Save** (ADR-0021/0023/0025, ProcessReview design; `save.ts` pure, `save-prepare.ts`,
  `save-dialog.tsx`): one `FileChanges` on the loaded commit, origin `bpmn`.
  - **Mode** (`processSaveMode`): a keyuser on `main` or a scenario `propose`s
    (`createProposal`); an expert or admin there `commit`s (`commitChanges`, and "Als Vorschlag
    speichern" beside it); on a proposal ref (number from `RefInfo.proposal` or `proposal/<n>`)
    every writer adds a commit (`commitToProposal`, `expectedHead` = the loaded commit).
  - **Preparation** (`prepareProcessSave`, once per opening): the working copy's files
    (`LinkWorkingCopy.files`) with the `.bpmn` as the save writes it (the modeler's `saveXML`
    when the drawing changed, else the loaded text) load into a working-copy worker of its own
    (`createWorkingCopyClient`, terminated afterwards), so cancelling leaves the page's working
    copy as it was and undoing a deletion on the canvas brings the links back. **Orphans**
    (`orphanedLinks` of `live-findings.ts`, the one definition the save bar's `removedLinks` uses
    too, with `Drawing.base` as the loaded drawing): the steps and lanes that
    `unknownLinkIds` finds in the drawing but not in the loaded commit (C4V-PR-002, an error)
    are removed there (`orphanOperations`: `removeStep`,
    `setLanePerformer` with `null`); a refusal (`file_has_errors`) blocks the save with a note.
    **Documents** (#562, ADR-0025 update 2026-12-27): `orphanedLinks` also gives `tasks`, drawn tasks without a `step`
    that a document describes and the drawing lost. When a document would lose its last line, the preparation is
    `asks` with every such document (it answers provisionally until none is left to ask), the dialog shows
    `LastDocumentsQuestion`, and `prepare(answer)` runs again. The texts that go come from the worker's
    `deleted`, since no `FileSet` holds them.
    `processFileChanges` then sends what differs from the loaded files: the `.c4v` when links
    changed (or orphans went), the `.bpmn` only when the drawing changed (ADR-0025). The gate:
    `diagnosticsDelta` of the loaded commit's compile and the prepared one, `introducesErrors`.
  - **Dialog** (800px): Key-User "Als Vorschlag speichern" ("Ihre Änderungen an <Prozess> gehen
    als ein Vorschlag an die IT …"), Expert "Änderungen speichern" ("… als ein Commit auf <ref>"),
    on a proposal ref "… auf Vorschlag #<n>". "Geprüft gegen den aktuellen Stand von <ref>"
    (Expert mode: `editor.save.base` with the commit) with the gate chip or the error note;
    DATEIEN (Expert mode: the upserted paths, and the ADR-0025 note when the `.bpmn` is
    rewritten, which also says that a retyped task loses what its new type has no place for; the
    other modes say that under ÄNDERUNGEN AM DIAGRAMM when a process link, set or cleared, redrew a task, with the type it gets); ÄNDERUNGEN AM DIAGRAMM when the drawing changed (`diagramChanges`: Neu, Entfernt
    as chips (flow nodes, then lanes, then pools), Umbenannt as "alt → neu" (an unnamed side
    by its kind: "Aufgabe ohne Namen", the type of an event or gateway, "Unbenannte Lane",
    "Unbenannter Pool"; the id in Expert mode), Typ geändert (every
    retyped flow node, as the review's chip) and Verschoben as chips, in that order, then "Die
    Verbindungen im Ablauf haben sich geändert (n): A → B, …" when sequence flows were drawn,
    deleted or reconnected (`flows`, also beside the rows; each flow by its ends, "(neu)" or
    "(entfernt)", at most five, then "und n weitere"; in Expert mode each end with its BPMN id
    in Plex Mono, the review's `idMarks`), then "Die Nachrichtenflüsse zwischen den Pools
    haben sich geändert (n): …" when message flows were drawn, deleted or reconnected
    (`messageFlows`, the same names and ids, an end on a pool's border by the pool's name),
    then "Weitere Änderungen am Ablauf, die hier nicht einzeln aufgeführt sind, …" when what no
    list names changed (`unlisted`: `bpmnUnlistedChanges` of `@c4visual/bpmn`, a link event's
    link, a flow's label, a boundary event's `attachedTo`, a `subProcess`; or, with nothing
    listed, a file that means something else, `!bpmnSemanticsEqual`), or "Nur die Anordnung …"
    when the file means the same process (`layoutOnly`: shapes moved, edges re-routed); the
    proposal review's process changes decide both the same way (#436)); VERKNÜPFUNGEN
    (`linkChanges`: the task's name as a chip and the change in words: "ERP · Vertrieb, liest
    Kundenstamm" for a new step, "liest jetzt auch …", "System jetzt …" for a changed one; then
    `laneChanges`: "Lane <name>" and "Rolle jetzt …" or "keine Rolle mehr", orphaned lanes apart);
    VERKNÜPFUNGEN, DIE ENTFERNT WERDEN (a neutral `surface-subtle` box: "<Aufgabe> gibt es nicht
    mehr. Die Verknüpfung mit <System> (liest …) wird entfernt."); DIAGNOSEN (`DeltaTable`). A
    Key-User's proposal needs "Titel des Vorschlags" and takes "Beschreibung (optional)"; for the
    others the description is the commit message (an Expert's proposal title is `proposalTitle`
    of it, else "Änderungen an <Prozess>"). Footer: Key-User "Abbrechen" / "Vorschlag senden";
    Expert "Abbrechen" / "Als Vorschlag speichern" / "Speichern"; on a proposal "Speichern".
    While the gate refuses or checks, the save buttons are disabled.
  - **After:** success invalidates the saved ref, `refsQuery` and (proposals) `PROPOSALS_QUERY_KEY`
    and opens the journey (`/r/<ref>/process/<id>`, the new proposal's ref for a proposal) with
    `ignoreBlocker`. **A late answer**: the request goes on after "Abbrechen" closed the
    dialog. `prepare` records a `SaveSnapshot` per prepared save (the ref, the loaded commit,
    `LinkWorkingCopy.operations`, the drawing read for it and the modeler's change count), and
    `onSaved` gets the prepared save that went out. `saveAnswer` against the page then (its
    operations, a change applying, the drawing: the one sent while the modeler reported no change
    since, so an answer to an open dialog leaves at once, else read again): `ignore` for a commit
    the page has rebased off since (another ref finds the page unmounted: it is keyed by ref and
    process), `done` when nothing changed (the journey opens as above), `kept` when the drawing or
    the links changed: no navigation, the leave guard stays armed. A kept proposal shows the neutral
    note "**Vorschlag #<n> angelegt.** …" (`editor.save.proposedKept.*`) above the save bar with
    "Zur Journey des Vorschlags" (`processEdit.save.proposedKept.open`) until the next save answer
    or "Verwerfen". A kept commit (also one more commit of a proposal: `ProcessSaved.commit`) moves
    the page to its own commit as the rebase dialog's "Meine Fassung" does, without the dialog.
    While a link change is still applying, the answer waits (`waiting`) and is read again once it
    has applied, since the move's reload would drop it. Changes `carry` keeps count as applying
    (`LinkWorkingCopy.applying`) until the new commit's files are in and they applied, so the page
    stays dirty (the leave guard armed, "Speichern" off) meanwhile; "Verwerfen" (`reset`) drops
    them too. The ref's refetch may still name the old head after the move: the page (`followed`)
    does not follow it from `ownCommit.to` back to `ownCommit.from`, only while the page waits for
    the refetch: once the ref named the page's own commit, or a save was refused because the head
    is another (`ref_changed`, `proposal_changed`), `ownCommit` is cleared, and a head at the parent
    (a proposal rewound to it) is a move like any other (rebase dialog, or followed when clean). Then the modeler keeps the drawing (`base` =
    the saved `.bpmn` when the drawing changed meanwhile; also when the saved drawing was undone
    until the modeler reports no change: the canvas then shows its import source, which stays as
    an unsaved drawing change against the commit and is never replaced by an import of it; the
    page compares the import source's text with the sent `.bpmn`, no `saveXML` for it; only after
    "Verwerfen", which mounted another modeler (the `generation` recorded with the prepared save),
    the page imports the committed `.bpmn`), `carry(bpmn, saved)` applies only the
    link changes made after the submit again (`savedBatches`: the batches whose operations start the
    saved ones; a new tool never twice), neither the commit left nor the new one counts as someone
    else's newer head (`ownCommit`, while the refetch catches up), and a polite status says
    "Gespeichert: …". A new diagram's first commit ends the new diagram there
    (`PageDiagram.committedPath`, set with the move): `created` is dropped, so `drawingDirty` follows the
    modeler only (the drawing made after the submit stays unsaved and the save bar counts it against
    the committed `.bpmn`, as after "Meine Fassung"), the working copy of the commit starts from its
    files without the template and `setProcessBpmn`, and `bpmnFile` keeps the path until the ref's
    refetch names it. Set with the move, not once the commit's compile names the path: its files
    may load first, and the working copy would start from the template. The dialog's mutation
    has the key `processSaveKey(ref, process)`: a dialog opened again while one is pending sees it
    (`useMutationState`), shows its pending label and keeps the save buttons off. Errors
    (`saveProblem`, `editor.save.errors.*`): `compile_errors` keeps the buttons off, `forbidden`
    (403, per `details.reason` as the DSL editor's save) and the rest name the problem;
    `ref_changed` and `proposal_changed` close the dialog and refetch the ref. A gone head commit
    (404 `proposal_head_missing`) says
    `HEAD_MISSING_KEY` in the open dialog and reloads nothing.
  - **The process is gone**: when the ref's newer head no longer has the process (an F2 id rename
    or a deletion) while the page holds unsaved work (`touched`), the page keeps the process as it
    last found it (`gone`), so the modeler and the work stay, offers no rebase (nothing on that
    head to move the work to) and shows the note "**Prozess nicht mehr vorhanden.** In <ref> hat
    jemand <Prozess> inzwischen umbenannt oder gelöscht. …" (`processEdit.gone.*`). The save
    (`goneSaveMode`): a commit or one more commit of the proposal would go onto that head and be
    refused every time, so on `main` or a scenario the save becomes "Als Vorschlag speichern" for
    everyone (a proposal on the loaded commit, which still has the process; `gone.propose`), and
    on a proposal ref the page offers no save (`gone.noSave`). After "Verwerfen" nothing is held,
    and the page says the element is not there.
  - **Rebase**: when the ref has a newer head than the loaded commit while something
    is unsaved (a refetch, or a save refused as above), **"<ref> wurde inzwischen geändert"**
    (`ProcessRebaseDialog`, 520px) opens once per new head, as the Editor's "Stand geändert"
    does, once the new head's files are there and the drawing is read (each opening reads it
    again); it replaces an open save dialog. Without unsaved work the page follows the new head
    (`followed`), and after a successful save it offers nothing. "Abbrechen" changes
    nothing; the dialog stays closed for that head, and "Speichern" and Ctrl+S open it again
    instead of the save dialog until the update (a newer head opens it on its own). The `.bpmn`
    at file level (`diagramRebase`: only mine stays, only theirs is taken, both changed is a
    conflict with "Meine Fassung | Fassung aus <ref>" through the Editor's `ConflictRow`, no
    comparison), the count of link changes applied again, the design's note. "Aktualisieren"
    moves the loaded commit to the new head (`movedToHead`; "Fassung aus <ref>"
    remounts the modeler on the new drawing, "Meine Fassung" keeps it and sets `base` to the new
    head's `.bpmn` for the save bar's counts, the 'neu' chips and the orphan check) and
    `LinkWorkingCopy.carry` applies the recorded `operations` (`linkStep` and `setLanePerformer`,
    through the same queue) again once the new head's files are in the worker. While a link
    change is still applying (also changes an earlier `carry` keeps), "Aktualisieren" closes the
    dialog and the update waits (`deferred` in `useProcessRebase`) until it has applied, as a late save answer
    does: the move's reload would drop it. A head that moves on meanwhile drops the pick and asks
    again.
  - **The process got a diagram meanwhile**: for a new diagram whose process the new head
    names a `.bpmn` for (another path, or the same one when both came from the template;
    `diagramMeanwhile`, only when the head has that file and the loaded commit's process does not
    name it already, as after an earlier "Mein neues Diagramm") the dialog shows no file
    comparison against a missing base: the head's path with the chip "in <ref> angelegt" in the
    `ConflictRow` look and the segmented control (`FileChoice`) "Welches Diagramm bleibt":
    "Mein neues Diagramm" | "Diagramm aus <ref>", with a hint per pick
    (`processEdit.rebase.meanwhile.*`); "Aktualisieren" stays off until one is picked. "Mein
    neues Diagramm" moves on as above: `setProcessBpmn` applies again (another path: the process
    points to the new file, the other file stays; the same path: the `.c4v` names it already, so
    "Speichern" needs no `.c4v` change, `namesDiagram`, and the save writes the drawing over the
    other one). The links of the replaced diagram's tasks are orphans: the live check
    (`useLinkWorkingCopy` parses the loaded process's own `.bpmn` for `orphanedLinks`) and the
    save (`prepareProcessSave` likewise) remove and list them. "Diagramm aus <ref>" drops the new
    diagram (the page's `ownDiagram`), remounts the modeler on the head's drawing and resets the
    working copy: the new drawing's links are not carried, and the dialog hides its link line
    for that pick.
- **Selection:** `?task=` is the initial (and, on a new deep link, the next) selection; after the
  modeler's first `onChange` the page calls `scrollTo`, which brings the task into view when the
  start at the readable minimum does not show it (the modeler gets
  `minFitZoom={READABLE_ZOOM}`; `e2e/writes/generated-bpmn.spec.ts` hovers a deep-linked task far
  from the start). The task lands beside the palette and the watermark (diagram-ui's
  `scrollBesidePalette`; the ‹ › jump too): the task and its open context pad stay put when both
  show whole there, otherwise they move together into a free area, so a task flush with
  the canvas's lower edge moves as far as its pad needs. That spec checks the deep link's pad
  inside the canvas at 1440 × 900 for every generated fixture, and it wheel-pans the task to the
  centre before it zooms in (the wheel over the task: its pad may cover the canvas centre, and a
  wheel over the pad scrolls the page), because the zoom can still push it over the edge and
  Playwright scrolls a clipped element into view by scrolling bpmn-js's HTML canvas
  (`.djs-container`, overflow hidden), which a later pan resets. The URL
  follows every selection:
  the route replace-navigates `?task=<id>` (a lane or pool too), and clearing the selection drops
  it, so a reload or a shared link keeps the pick; the Editor remembers the values it wrote
  (`written`), so its own write neither reselects nor scrolls, and the leave prompt ignores it (a
  search change). The badges are the journey's `bpmnTasks`
  (the journey view is derived as on the journey page). `exporterVersion` is `APP_VERSION`.
- **Linking panel** (ProcessEdit designs "Verknüpfung"): a selected task (a flow node with
  `task`, or any with a step) shows AUFGABE, its name as drawn, "Lane <lane>", the chips
  "verknüpft" (OK) or "nicht verknüpft" (info) and "neu" (neutral: not in `Drawing.base`, the
  loaded `.bpmn` or, after a rebase that kept "Meine Fassung", the new head's), then,
  writable, `StepLinkForm`; read-only, the links as rows. Below: Rolle (`StepRoleField`),
  "Befunde dieser Aufgabe" and the hint that changes apply at once. Expert mode adds the BPMN id
  (its own line under the name), the lane id and the DSL paths in Plex Mono, "Über" and Quelle.
  - **Rolle** (`StepRoleField`): the step's own role, else the performer of the closest lane
    the process maps (`mappedLane` over `Drawing.laneChain`: the task's lane, the lanes enclosing
    it, then its pool, as the engine's `stepSequences`) with "· von der Lane". Writable, "Andere
    Rolle" (a link-styled menu button) offers "Rolle der Lane" (or "Keine eigene Rolle" without a
    lane role: `performer: null`), then Rollen, Externe Akteure and Abteilungen (`PerformerMenuItems`):
    `linkStep` with `performer`.
  - **Lane panel** ("Panel bei gewählter Lane"): selecting a lane or a pool on the canvas
    (`Drawing.lanes`) shows LANE (POOL for a participant) and its name, "Wer arbeitet hier?" (a menu
    button like System: "Keine Rolle", then roles, actors, departments) and "Gilt für n Aufgaben
    ohne eigene Rolle." (`laneTasks`: tasks without a role of their own whose lane chain reaches the
    lane before any mapped lane). A pick applies `setLanePerformer`
    (`useLinkWorkingCopy().applyLane`, shown as `pendingLanes` meanwhile; `null` removes the lane
    statement); `changedLanes` adds to the save bar's chip. Read-only, the performer as text. A
    `.bpmn` without a drawing selects its lanes and pools in the task list's "Lanes und Pools".
   The POOL label, "Andere Rolle" in Expert mode and the lane panel's Quelle are design
    decisions, drawn on the ProcessEdit designs.
  - **Expert extras**: "Über" in `StepLinkForm` (chips with × and "Schnittstelle
    hinzufügen", "keine Schnittstelle" while empty: `linkStep` with `via`, interfaces only,
    `STEP_VIA_KINDS`); Quelle, the `file:line` of the step's (or lane's) declaration in the loaded
    commit (`loadedProcess`, so it matches what the editor opens) as a Plex Mono link and "Im
    Editor öffnen", both to `/r/$ref/editor?file=&line=&column=&endLine=&endColumn=` (1-based,
    the declaration's whole range; the whole block, not only the name).
  - **`StepLinkForm`** (`step-link-form.tsx`, exported for web-form-step-links): controlled,
    `value` (`StepLinkValue`: system, manual, reads, writes, via, performer, calls), `options`
    (`linkOptions(model, locale)`), `onChange(change, next)` with the `linkStep` fields of the
    pick (`system: null`, `performer: null` and `calls: null` remove them; lists whole) and the value to show next (`nextStepLinkValue`), `technical`,
    `systemRef`. System is a Radix menu button ("Kein System" and the options; its name is the
    label plus the value, `aria-labelledby`); "ohne IT (von Hand)" is a native checkbox (`manual:
    true, system: null`, the System button disabled meanwhile); Liest / Schreibt are groups of
    chips with × ("Entfernen: <Name>", focus moves to the field's add button) and a "Daten
    hinzufügen" menu of the data not listed, under the headings Stammdaten and Bewegungsdaten.
    Last in `StepLinkForm`, "Beschrieben in Prozess" (`CalledProcessField`, `calls`, ADR-0048):
    a menu button "<Prozess> · <Abteilung>" whose menu lists the
    active processes under their departments, "Kein Prozess" first, always with the search field (it
    also matches the department, which type-ahead cannot). The process the step is part of
    (`StepLinkForm`'s `process`) is left out unless the step names it. While searching, the
    processes whose own name (for Experts also the path) matches come before those only their
    department brings in, so a department can have two headings. The menu is at least 320px wide and
    long names wrap. The sentence below it (`callsHint`)
    is the button's description. An archived process is in the options (`archived`) only so that
    a step that names it shows its name.
  - **A closed field's value** is `FieldValue` (`step-link-form.tsx`; System, "Beschrieben in
    Prozess", the lane panel's "Wer arbeitet hier?", the journey's Rolle): the name and in Expert
    mode the path, both in full in its `title`. On a phone the path gives way before the name.
  - **Search in the pickers** (`components/ui/dropdown-menu-search.tsx`, part of the
    dropdown menu): a System, "Daten hinzufügen", "Schnittstelle hinzufügen" or role
    menu with more than `PICKER_SEARCH_THRESHOLD` (15) entries (`pickerSearchShown`; System
    counts "Kein System", the role menus their first entry, the data menus only what is not listed
    yet) gets a search row at its top, as the command palette's input; smaller menus keep
    type-ahead. It stays the Radix dropdown menu and `usePickerSearch` only filters its items
    (`matchesPickerQuery`: every word, any case, without diacritics, in the label and in Expert
    mode the DSL path; a heading only with matches, "Keine Treffer"). Its roles differ, since a
    `menu` may hold no text field: with the search field the popup is a `dialog` named as the field,
    the field a `combobox`, the items `option`s of the `listbox` under it (`DropdownMenuListbox` in
    `dropdown-menu.tsx`, read by the item components; `search.triggerProps` on the trigger). So
    Ctrl+S does nothing while it is open (`OPEN_DIALOG`), and a test looks for `option`, not
    `menuitemradio`, above the threshold.
    The clearing entry ("Kein System", "Kein Prozess", "Keine Rolle", "Rolle der Lane") stands where
    `clearingEntryPlace` says: first without a query; while searching only for a query it begins
    with and after the matches, so Enter on "sys", "pro" or "ein" never clears the field; first
    again once the query reaches its second word ("no pro") and no entry begins with it. Picking the
    checked entry again changes nothing. Focus: the content's `onFocus` (open, pointer leaving the items) moves it to the
    field and prevents the menu's entry focus; `onKeyDownCapture` keeps typed letters out of the
    menu's type-ahead (from an item, the typing goes on in the field) and takes ↑ on the first
    item back to the field; in the field ↓ focuses the first item and Enter clicks the first
    entry (a Radix item selects on click), which is marked meanwhile (`data-picker-enter`, the look
    of the item with focus, and the field's `aria-activedescendant`). An action after the entries (such as "Neues
    Werkzeug…") carries `data-picker-extra`: the caller shows it whatever the query, below "Keine
    Treffer", ↓ reaches it, Enter never picks it. The query empties when the menu closes; a data
    menu with the field is 320px wide, so it keeps its width while it filters.
    The role menus (`StepRoleField`'s "Andere Rolle", the lane panel's "Wer arbeitet
    hier?", the journey's Rolle of a step without a lane) share `usePerformerSearch(options)`
    ("Rollen suchen"), `performerMenuClassName(search, triggerWidth?)` (the trigger's width, else
    320px with the field) and `PerformerMenuItems({ search, … })` (the headings Rollen, Externe Akteure and Abteilungen only
    with matches, "Keine Treffer"); `role-picker-search.test.tsx` tests them.
    A local system (`LinkOption.local`) shows the warning chip "lokal (Schatten-IT)" under the
    System button; with `onNewTool` the System menu ends, after a separator, in "Neues
    Werkzeug…" (a `menuitem`, not one of the radio items; an `option` with `data-picker-extra` above
    the threshold).
    The menus' items are components of their own (`SystemMenuItems`, `ChipsMenuItems`, as
    `PerformerMenuItems`): Radix mounts a menu's content only while it is open, so the items are
    built only then, not on every render of the panel.
  - **Neues Werkzeug…** (ADR-0003/0022; `new-tool.ts`, `new-tool-dialog.tsx`): writable
    only. The 520px dialog "Neues Werkzeug" (the file dialogs' look) asks for the name ("Bitte
    geben Sie einen Namen ein." when empty, `EDIT_LIMITS.name` at most) and the Art (the
    form's `LOCAL_TOOL_KINDS`, "Excel-Liste" first, texts under `processEdit.newTool.kinds`;
    `newToolBatch` takes the kind and adds `localToolKindFields`, so "Portal eines Partners" sends
    `category other` and `external: true` as the form does), says the tool becomes a local element
    of the process's department, linked to the task, and the ProposalKeyUser design's LOC-001
    note; "Abbrechen" / "Anlegen und verknüpfen". The page picks the id
    (`newToolId`: the planner's own `suggestId` from `@c4visual/model`, free among the
    department's ids and the top-level ones; no `@c4visual/dsl` in the page's chunk) and applies
    `addLocalSystem` (no `usedBy`: the step is the use) and `linkStep` with
    `system: element:<department>.<id>` as one batch (`LinkWorkingCopy.applyNewTool`, all or
    nothing). `id_taken` (a keyword, an id the
    model cannot show) applies the batch again with the planner's suggestion (`withToolId`, at
    most three times; the kind's fields stay). Meanwhile the form shows the name (a synthetic
    `local` option); after it, the compile's local system, the "lokal" chip, and C4V-LOC-001 under
    "Befunde dieser Aufgabe" (the panel adds the LOC-001 of the step's system to the step's
    findings) and as "1 neu" in the save bar. `operations` lists both; `carry` applies them again as
    one batch, with the same `id_taken` retry (the working copy keeps each applied batch with its
    retry; a new diagram's `setProcessBpmn` is not kept, it applies on every load). Each operation
    keeps its meaning there: one `ToolReplay` per `carry` maps a new tool's recorded key to
    the one its retry got (`messe_app` → `messe_app_2`, the second tool's `messe_app_2` →
    `messe_app_2_2`), and every later batch names its system by it (`replayedLink`, looked up
    once, never in a chain) before it plans; a new tool that did not apply again is `dropped`,
    and a later link to its key is refused on that step (`not_found` of the key), never applied to
    the element another user declared under it. That refusal stays while the later batches of the
    replay apply on other steps (an applied batch clears it only on its own step). Every refused
    batch keeps its own step's refusal (`refusals`, a map by step, lane or process key), so
    a replay that refuses the new tool on one step and its dropped link on another shows both
    notes, each on its step, never only the last. The batches are recorded with the ids they got,
    so the next `carry` replays them unchanged.
  - **Accepted kinds** (`linkOptions`, spec §16): System offers systems and modules
    (`STEP_SYSTEM_KINDS`), the data menus Stammdaten, their attribute groups and Bewegungsdaten
    (`STEP_DATA_KINDS`), "Über" interfaces (`STEP_VIA_KINDS`), "Beschrieben in Prozess" the
    active processes of every department (`STEP_CALLS_KINDS`), the role menus roles, actors and
    departments (`PERFORMER_KINDS`; a role whose name another role has too carries its
    department), local elements included (the planner writes another department's with its full
    path), labelled `qualifiedName` ("ERP · Vertrieb"), sorted in the UI locale.
  - **Links in the working copy** (`useLinkWorkingCopy`, `link-working-copy.ts`): the process
    editor's one working copy is the working-copy worker's (`useWorkingCopy`, "Working copy"
    below), loaded with the loaded commit's files (`GET …/workspace` by commit id,
    `commitFilesQuery`, once per commit: a refetch keeps it; "Verwerfen" after a change loads it
    again). A pick sends `apply` with `linkStep` (`applyOperations` of `@c4visual/engine` in the
    worker, off the main thread), one change after another; no server call per change. The
    drawing goes with it as the apply's `change` when it changed (`saveXML`), so a step for a
    task drawn in this session lands at its place in the flow. The worker's newest compile
    (synthetic commit `<commit>+links.<instance>.<n>`, `n` its version and `instance` the mounted page's `useId`, since a reopened editor counts its versions from 1 again and must not get an earlier session's cached views; applies and drawing updates alike) is what the journey view, the badges, the coverage chip and the panel show; meanwhile the form shows the value it asked for (`pending`). A
    refusal (`refused`, `file_has_errors`: "<file> hat einen Syntaxfehler …", else a general
    note; Experts see the reason) leaves the working copy as it was; it is that step's (or lane's)
    entry in `refusals` (by `LinkRefusal.step`), shown in its panel until a change of the same
    step applies. `changes` (the `.c4v` files
    that differ from the loaded commit) marks the links dirty; `files`, `loaded` and the applied
    `operations` (in order, for `carry`) are what the save reads; `changedSteps` and
    `changedLanes` count the chip. An entry of `reads`, `writes` or `via` picked again after it was
    removed goes back to its loaded place (`inLoadedOrder`), so the file is as loaded and nothing
    is unsaved; whether a step's links changed is `sameStepLinks` (`link-options.ts`) everywhere, the
    lists compared without their order, as the model's diff does.
  - **A step's link fields** stand once, in `STEP_LINK_FIELDS` (`link-options.ts`) with their kind
    (one key, a list, a flag), checked against the model's `ProcessStep`: a field the model adds
    does not compile until it is listed there or named as no link. The comparison, "is it linked",
    the form's next value, the `linkStep` operation (in the list's order) and the review's link
    changes go through the list; its words in the save dialog and the review are records over the
    same fields (`link-words.ts`, `process-changes.ts`), so they fail to compile too. `via` has two
    readings on purpose: the save dialog says what stands now ("jetzt über …"), the review what came
    and went ("jetzt auch über …").
  - **A linked task is drawn as a call activity** (ADR-0025, update 2026-12-23; `call-activity.ts`,
    pure, and `useCallRedraws`): `TaskLinks`' `onChange` with `calls` passes `apply` an `onApplied`, which asks
    `redrawForCalls` and calls the modeler's `retypeTask`. While the modeler has no diagram (bpmn-js or
    its import still loading, the panel already usable; also after a language switch: `isLoaded`), the
    change waits per task in the hook, several as one, and runs in an effect after the
    import's report; meanwhile the page's `redraws` holds the save back. "Verwerfen", another version of the
    `.bpmn` and a failed import drop it. `onApplied` runs in the same turn as the
    applied change, so no render has the link without a dirty drawing or a redraw that waits ("Speichern", a waiting save
    answer and a deferred rebase never see that state); a refusal, a reset and `carry` never run it.
    One that throws is logged and leaves the applied change as it is.
    `typesBefore` (a ref of the hook, so "Verwerfen" and "Fassung aus <ref>" clear it) keeps per
    task what a cleared link gives back: the type before the link, else the loaded one, else
    `bpmn:Task`; a loaded call activity without a link stays one. The modeler refuses events,
    gateways, sub-processes and a task behind an event-based gateway; without a canvas there is no
    modeler, so the `.bpmn` stays. The redraw is an ordinary drawing change: the save bar counts
    "1 Typ geändert" beside the link, the save writes both files, and undoing it (the link stays)
    leaves the `.c4v` alone. bpmn-js draws a call activity with a "+" and a thick border; while the
    task is selected, the border is the selection's 2px accent line, so only the "+" shows then.
  - **The loaded commit's compile** (`useLoadedCompiled`): before the first change the page
    shows, and `changedSteps` compares with, the compile of the commit the editor loaded: the
    ref's while it is at that commit, else that commit's own (`compiledQuery(commit)`), so a ref
    that moves on while changes are unsaved changes neither the base nor the count.
  - **The drawing** (`useDrawing`, `drawing.ts`): the loaded `.bpmn` parsed with
    `@c4visual/bpmn` (`parseBpmn`), and after a change the modeler's drawing (`saveXML`, after
    `DRAWING_DEBOUNCE_MS`, with `keepLabelEdit`: the read leaves an open label edit open, so the
    name of a task just appended is not cut off while the user types it): names, lanes, new tasks and the step order (`stepOrder`) of the
    navigation and the task list.
  - **Unlinked tasks:** with unlinked tasks (the coverage chip "n nicht verknüpft") and writable,
    two 36px icon buttons ‹ › ("Vorige / Nächste nicht verknüpfte Aufgabe") select the previous or
    next one in step order (`unlinkedNeighbour`, wrapping), scroll it into view and move focus to
    its System field. Chip, buttons and the process's counts read the drawing as it is
    (`processCoverage` of `@c4visual/bpmn` over `Drawing.document` and the working copy's steps), so a task drawn in this session counts at once; before the drawing is read, the
    compile's `bpmnCoverage`.
- **Live findings** (`live-findings.ts`; ProcessEdit designs, the save bar): the edited
  `.c4v` and `.bpmn` both go to the working-copy worker. `useDrawing` keeps the drawing's text
  (`Drawing.xml`, read with `saveXML` after `DRAWING_DEBOUNCE_MS`; `undefined` while it is as
  loaded), the parsed drawing and loaded `.bpmn` (`Drawing.document`, `Drawing.loaded`) and the
  modeler revision it was read at (`Drawing.revision`); the Editor passes them to
  `LinkWorkingCopy.drawing({ xml, document, loaded, pending })` (`pending`: a modeler change is
  not read yet), which sends the text as an `update` of the `.bpmn` (back as loaded: the loaded
  text; only after the worker loaded, and only when it differs from what the working copy has, an
  apply's drawing included). `LinkWorkingCopy.compiled` is the worker's newest compile
  (`useWorkingCopy(...).compiled`, applies and updates alike) while the links or the drawing
  differ from the loaded commit, so the badges (markers), the coverage chip and the panel follow
  the drawing too. `removedLinks` (`orphanedLinks(before, after)`, `{ steps, lanes, tasks }`: the
  `unknownLinkIds` of the working copy's process in the drawing, minus those already unknown at
  the loaded commit): the steps whose task the drawing deleted (also a task drawn and linked in
  this session) and the mappings of deleted lanes or pools, the links the save removes (the save's
  preparation calls the same `orphanedLinks` on the files it writes), worked out also while the
  drawing is as loaded (a task drawn, linked and undone again, or links carried onto a head
  whose drawing lacks the task: the gate is never stricter than the save); Undo (the element back) brings them back, since
  nothing is removed before the save. `LinkWorkingCopy.findings`
  (`liveFindings(base, compiled, process, removedLinks)`): `diagnosticsDelta` from the loaded
  commit's compile to the working copy's without the findings about removed links (a step's
  every `stepFindings` and what only its call causes, a lane's C4V-PR-002), plus `blocking` (the new errors, ADR-0021's gate);
  `undefined` until the compile of the newest drawing and links is in (a modeler change unread,
  the worker compiling, an apply in flight, the newest compile failed), so the check never shows
  a stale OK. C4V-PR-010 and C4V-PR-011 stand at the process and name no step
  (`features/process-journey/called-process-findings.ts`, shared with the process page): the panel's "Befunde dieser Aufgabe" matches them through the
  step's `calls` (`calledProcessFindings`), and a removed step takes along those no other call
  causes (`findingsOfRemovedCalls`). A new loaded commit loads its files into the working copy and keeps the drawing (the
  load sends it again); only "Verwerfen" (`reset`) drops it and loads the same files again. The save bar, while dirty: after the
  neutral change chips the neutral "n Verknüpfung(en) wird/werden entfernt" (steps and lanes),
  then a 1px divider and the live check chips as in the Editor's diagnostics panel: "0 neue
  Fehler" (OK) or, with new errors, the error chip "1 neuer Fehler verhindert das Speichern",
  then "n neu" (neutral) and "n behoben" (OK) when there are any. Tests:
  `test/process-edit-live-findings.test.tsx`.
- **Keyboard:** the Modeler's shortcuts (Delete, E, R, Ctrl+Z) act only with canvas focus. Tab
  reaches each element's focus button; Enter or Space selects the element, and Enter or Space
  again on the selected element's button moves focus to the canvas (`BpmnModelerView`), so the
  shortcuts act on it. `BpmnModelerHandle.focusCanvas()` does the same for the page (e.g. after a
  save).
- **Zoom controls** (ProcessEdit designs): the Diagramm panel's header keeps the coverage
  chip and ‹ › beside the title (`Panel`'s `lead`) and draws on the right "Verkleinern" (−), the
  zoom in percent (`processEdit.diagram.zoomLevel`, "100 %"), "Vergrößern" (+) and "Einpassen"
  (`ZoomControls`, `processEdit.diagram.zoomOut|zoomIn|fit`), only while the modeler draws
  (writable, with diagram interchange; the read-only BpmnView and the task list get none). They
  call `BpmnModelerHandle.zoom(±1)` and `fit()` (the whole diagram, also below the readable
  minimum the modeler starts at); the percentage follows `onZoomChange` (also the
  wheel and the keyboard) and the buttons stay off until the modeler has reported a zoom. Tests:
  `test/process-edit.test.tsx` (the stub's `zoom` multiplies by 1.25 per step).
