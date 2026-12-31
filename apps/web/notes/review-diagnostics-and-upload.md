# Review: diagnostics and upload

- **Per-ref queries** use keys under `refQueryKey(ref)` = `["ref", ref, …]`: `compiledQuery`
  (`[…, "compiled"]`, the one model query of a ref; the review pages read `.data?.model` from
  `useCompiled`) and `diagnosticsQuery`. A commit to the ref invalidates that prefix and
  `refsQuery`, so the views refresh without a reload.
- **Diagnostic text** (`features/diagnostics/render.ts`) is rendered by
  `@c4visual/diagnostic-text` (ADR-0029); the web only says how keys and steps read:
  `diagnosticLabels(model, audience, preview?)` resolves element params to display names
  (Management, KeyUser; DSL path when a key does not resolve or the model is missing) or DSL
  paths (Expert), step params to step names of their process (not for Experts).
  An upload preview passes its names (`PreviewNames`: `names`, `parents`, `steps` of the
  `UploadPreview`, from the staged compile); they come before the model, which lacks the new
  elements (on a first upload, all of them);
  `diagnosticMessage(locale, diagnostic, labels)` calls `renderDiagnostic` with them (the locale
  from `useLocale()`, not i18next), which joins lists and appends `didYouMean` and
  `manualHandover`. Elements are named with `qualifiedName` (parts carry their system:
  "ERP · Vertrieb"); step ids resolve in the `process` param's process, else the target's. It is
  the web's one entry point: the list, the upload preview, the element panel, the journey's
  finding cards and Mein Bereich use it. Counts: `countSeverities` + `SeverityCountChips` (also
  the Stammdaten check result); chips and severity colours come from `views/ui/panel.tsx`.
- **`/r/$ref/diagnostics`** (Expert design "Diagnosen"): panel with count chips (errors always,
  green at 0), a severity segmented control and a department select (server-side `department`
  filter; it names the departments in every mode, `departmentOptions` over the KeyUser labels,
  sorted by name in the UI locale, while the findings keep the mode's labels; severity is filtered in the page so the counts stay complete; `?code=` narrows in the
  page like the department, counts included, shown as the landscape's `FilterChip`, whose removal
  focuses the pressed severity button), and `DiagnosticsTable`:
  severity word, the name of the code above the message, element link to `/r/$ref/e/$key`, in Expert mode the
  source `file:line` below it and the code (mono) in the last column; the source is a link to that range in the editor of the ref (`SourceLink` of
  `features/editor/source-link.tsx`: `?file=&line=&column=&endLine=&endColumn=` from
  `editorSearchAt`, the whole range 1-based, only the start for an empty one; with
  `state={revealState}`, so a second click selects the range again). The
  upload preview (`upload-dialog.tsx`) prints its findings as text, without links. Invalid search values are dropped
  (`parseDiagnosticsSearch`). In Key-User mode a list opened without `department` preselects the
  KeyUser's own department (`scopeDepartment` of `my-area-data.ts`, as Mein Bereich: the first of
  the session's scope that the ref's model declares; none of them means all) and writes it into
  the URL with replace; the diagnostics query waits (`enabled`) until session and model are
  loaded, so the unfiltered list is never fetched first. "Alle Abteilungen" then writes
  `department=all` (`ALL_DEPARTMENTS`, only in Key-User mode; other modes leave the key out).
- **The explanations** (#739) are `@c4visual/i18n/diagnostic-help`, a chunk of its own that `useDiagnosticHelp` loads:
  the app does not start with them. `diagnostic-explanation.tsx` has `FindingName` (the button; nothing in Management
  mode), `Explanation`, and `useExplanations` + `ExplanationRow` for the lists that open it below a row. The page
  keeps the open code in `?explain=` and the clicked row in its state. `useCloseWithEscape` listens on `window` in the
  capture phase: Radix closes a dialog in the capture phase of `document`, and Esc must close the explanation first.
  An explanation takes the focus after a click and when the search of Ctrl+K opened it (`focusExplanation` in the
  state of the history entry, #814), never because its address alone names it. The state is taken away once it is used, so „Zurück“ and a reload take no
  focus, and it is dropped when the person clicks or types before the list is there. Filtered by a department it says
  „2 in dieser Abteilung, 15 insgesamt“ (#815): the first is the number of its button, the second that of the version.
- Eligible findings link to their existing guided edits. Local review and candidate successors
  use focusable card fragments. The data-flow link carries a handover identity in `?flow=`;
  Mein Bereich looks it up in the current department's compiled findings before opening its usual
  form. Role, audience, proposal and ref checks follow the destination. Source links stay available.
- **Upload** (overview §7, ADR-0007): `UploadProvider` (in the `/r/$ref` layout, around the
  shell) holds the dialog of the ref; `UploadButton` (primary "Hochladen" in the headers of the
  landscape, as on the Expert design's system context, and the diagnostics list) and the palette's
  "Aktionen" group open it, both only when `canUpload(role, ref, ownProposal)` (`uploadMode` is
  defined): the role of `stageUpload` (keyuser and up) and an `UploadRef` (`main`, `scenario/*`,
  `proposal/*`; below Expert a proposal ref only when it is the user's own ordinary proposal, see
  below), and only when the mode shows edit entries (`showsEditEntries`: not in Management mode; `UploadProvider` checks both and mounts no dialog otherwise). `useUpload().hiddenByMode` is
  true where `canUpload` holds but Management mode hides the upload: the empty states of a ref
  without files (the diagnostics list's `refMissing`, `StateMessage`'s `noModel` on the landscape
  and the other view pages) then add `review.upload.switchMode`, one line without a button.
  The server enforces the role, the department scope and the proposal's author or reviewer anyway.
  On a proposal ref a keyuser adds files only to their own proposals (ADR-0023), and an interview
  proposal takes files from Experts and admins only (ADR-0017): `UploadProvider`
  asks `useProposalAuthor` (the process editor's answer: the user's own open proposals and the
  open interview proposals, not the detail) and passes `uploadMode` its `ownProposal` (the
  author is the session user, which an interview proposal never is), so a keyuser on someone
  else's ordinary or interview proposal or on their own interview proposal is not offered the
  upload, nor while the answer loads. Experts and admins upload onto every open proposal.
  The refusal texts stay for the server's answer to a stale list: `forbidden` with `role` reads
  `review.upload.errors.forbiddenProposalRole`, or `forbiddenInterviewProposal` ("Zu einem
  Interview-Vorschlag fügt nur die IT Dateien hinzu.") where the list knew an interview proposal
  (`uploadProblem`'s `interviewProposal`, from `useProposalAuthor().interview`).
  `uploadMode` picks the send step (docs/design/README.md "Upload „Vorschlag senden“"):
  `branch` with `commit` (Experts, admins: "Übernehmen" primary, "Als Vorschlag senden"
  secondary), `branch` without (KeyUsers: the primary "Vorschlag senden"), `proposal`
  ("Zum Vorschlag hinzufügen": one more commit of that proposal, no title or description). The
  proposal fields sit in the section VORSCHLAG ("Titel des Vorschlags", required for KeyUsers and
  for "Als Vorschlag senden", at most 120 characters; "Beschreibung (optional)"); KeyUsers on a
  branch get no commit message field. `proposeUploadRequest` builds the `proposeUpload` body. A
  branch without a commit (an empty `main`) takes no proposal (`canProposeUpload`): KeyUsers see
  a note that IT imports the first upload. KeyUsers' folder suggestions are their departments
  only. The sent state: OK chip "Vorschlag gesendet" (or "Zum Vorschlag hinzugefügt"), number and
  title, "Schließen" and the link "Vorschlag öffnen" (`/r/$ref/review/proposals/$number`); it
  invalidates the ref list and `PROPOSALS_QUERY_KEY` (onto a proposal ref also the ref's queries).
  Steps: pick one zip (base64 body) or `.c4v`/`.bpmn`/`.md` files placed into a workspace folder
  (files outside the layout are flagged, a zip mixed with files is refused; the folder counts
  only for single files, so one typed before never holds a zip back) → stage → preview
  (base commit, count chips, file changes, "Texte, die nicht übernommen werden" with the reason per
  text (`UploadPreview.skippedDocuments`, ADR-0049: not UTF-8, larger than 1 MB, a refused name or a
  case twin; an older server names none), ignored paths without those texts, element diff
  with at most 24 chips per group; DIAGNOSEN as the findings delta of the ProposalKeyUser design, the upload's new
  findings (`UploadPreview.delta.introduced`) in the editor's `DeltaTable` with an empty state
  cell, then the ones it fixes (`delta.resolved`, `text-3`, OK chip "behoben", via
  `stateText` without `introduced`; Expert: code and source columns), then one line for the
  branch's own, "und N weitere wie bisher in main" (`remainder`), or "Keine neuen Diagnosen; N wie
  bisher in main" when the upload brings and fixes none; the count chips above count every
  finding of the staged workspace; elements and steps named from the
  preview, DSL paths and step ids only in Expert mode; under "Geändert" the review page's
  `FieldRow` field lines (`features/proposals/field-row.tsx`, its own module so the review page
  stays a lazy chunk), one `surface-subtle` block per changed element) → "Übernehmen" commits or
  a proposal is sent
  (blocked while `canCommit` is false: "N neue Fehler verhindern …" with N =
  `UploadPreview.introduced`, the gate's new errors; with none, "Die Dateien ändern nichts an
  main.", also on a branch that has errors of its own) → done.
  API errors map to `review.upload.errors.*` (`uploadProblem`); `ref_changed`,
  `upload_not_found`, `proposal_changed` and `invalid_changes` `base-not-on-target` offer
  "Erneut prüfen" with the same files; `invalid_changes` `not-unicode` says the `notUtf8` text
  of `invalid_upload`. An upload of nothing but texts that cannot be stored is `no-workspace-files`
  with `skippedDocuments` in its details: the note says that no file can be taken over and names the
  first five with their reason (`UploadProblem.skipped`); without the list it keeps the old text. The
  preview says the same when only case twins were picked (`files` empty). `readUploadRequest` decodes each
  single workspace file strictly as UTF-8 (`TextDecoder` `fatal`, a byte order mark dropped), as the server decodes a zip's entries: a
  document's other bytes never stop the upload (the server leaves the text out and says why), those of
  another file throw `NotUtf8Error` with the planned path, which `uploadProblem` reads as the same
  `notUtf8` text, and nothing is staged (`Blob.text()` would turn them into U+FFFD); `forbidden` names its `details.reason` (`ForbiddenDetails`, every
  `RefusalReason` of `authorizeChange` its own text: role, on a proposal ref the proposal's
  author-or-reviewer rule, the KeyUser's department scope, the token's missing permission named
  by `scope.<name>`, also the access hook's bare `scope`, ref, path, transport; no reason: the
  general refusal); `compile_errors` is the error note naming `details.introduced` (the first 5,
  then "und N weitere") and keeps the send buttons disabled; a gone head commit of the proposal
  at the ref (`proposal_head_missing` from the stage or the propose) says
  `HEAD_MISSING_KEY` of `features/proposals/proposal-text.ts`, without "Erneut prüfen".
- **Import from a spreadsheet** (ADR-0032): `ImportProvider` (in
  the `/r/$ref` layout, inside `UploadProvider`) holds the dialog of the ref; the secondary
  `ImportButton` "Aus Tabelle übernehmen" sits beside "Hochladen" in the headers of the landscape
  and the diagnostics list, and the palette's "Aktionen" group (`UploadCommandGroup`, shown with
  either entry) lists it. Both only when `canImport(role, ref, audience)`: the role of
  `commitImport` (Experts and admins), Expert mode, and a `WritableRef` (`main`, `scenario/*`);
  KeyUsers and the other modes see no entry. The server enforces the role. The 800px dialog has
  the upload dialog's header and footer. Step 1: one file (".xlsx, .xls, .ods oder .csv", `IMPORT_ACCEPT`; an
  empty file is refused at once (`import.errors.empty`) and "Prüfen" stays disabled, so no
  generic failure replaces it; any other the server judges); a CSV file is previewed at once
  without `content`, and the select "Inhalt: Systeme / Schnittstellen / Stammdaten / Fähigkeiten
  / Kennzahlen / Felder / Tabellen" (`CONTENT_ORDER`) shows the kind of its first sheet
  (its headers); unchanged, "Prüfen" shows that preview, another kind previews
  again with `content`. The links "Vorlage herunterladen (.xlsx · .csv)" (`templateUrl`: the
  `.csv` of the chosen content, else systems), and under them a line of the same kind, "Als
  Startpunkt: Fähigkeitenlandkarte für den Maschinenbau (.xlsx)" (`starterUrl`; the link is
  the map's name, so `.xlsx` stays one link). **An empty `main`**: the dialog works on a
  ref without a commit; the preview's `baseCommit` is `null`, its first note `new_workspace` (the
  dialog adds `ref` to a note's params), the footer reads `import.dialog.footerFirst` and offers
  "Übernehmen" alone (no proposal without a commit). The empty landscape (`StateMessage` in
  `view-frame.tsx`) adds `explore.state.noModelStart`, the three ways to start, for whoever is
  offered the catalog import on `main` (`startsWorkspace` of `useImport`; not on a missing
  scenario, where the import still answers `ref_not_found`); the capability map's "Was auffällt" says
  `explore.capabilities.findings.noCapabilities` for a model without capabilities, and under it
  `StarterMapAction`, the secondary button
  "Standard-Fähigkeitenlandkarte für die Fertigung hinzufügen" (`explore.capabilities.starter.
  action`) for whoever is offered the catalog import there (`available && !local` of `useImport`;
  not while presenting). It calls `openStarter` of `useImport`: `ImportProvider` opens the dialog
  with `start="starterCapabilities"` (`ImportStart`), whose `ImportFlow` fetches the starter map
  once (`fetchStarterFile` in `templates.ts`: `starterUrl` in the UI language, the file named by
  its `Content-Disposition`; a refusal is the route's `ApiRequestError`) and previews it as a
  picked `.xlsx`; from there it is any import ("Übernehmen", "Als Vorschlag speichern"). A failure
  is step 1's note and the picker stays; a file picked meanwhile wins (`pickSeq`). `open` clears
  `start`. **A lost answer** (#939): the saves are `once` routes, which `callApi` never sends twice. When the connection breaks, a proxy
  answers in the server's place, or a success comes that the page cannot use (#1004), it asks `requestOutcome` how the save ended (`ASK_PAUSES_MS`, about 20 seconds
  while the asking fails too, and at most `MOST_RUNNING` answers `running`, about 5 minutes), so the dialog shows the true end, also a refusal.
  This holds for every `once` route
  (#961; `isOutcomeUnknown`, the shared words `shell.unknown.*`; every place that saves is in `test/outcome-unknown.test.ts`): never
  "failed", never a cleared field, and `DialogAnswer` keeps the message above the buttons. When nobody knows (`outcome_unknown`), `unknownOutcome` says that, never "hat nicht geklappt": after "Übernehmen" with
  "Erneut prüfen", whose plan tells; after a proposal with the way to the "Prüfung". **Late answers**: every pick (and a new department) raises `pickSeq` and ends
  `detecting`; a CSV file's detection, the starter's load and "Prüfen" take their answer or error
  only while their `pickSeq` is still the latest, so an older file never becomes the preview and
  "Wird geprüft …" never stays behind. A department's import binds its department into the
  `ImportRequest` when the file is read: the preview, the re-plans and "Als Vorschlag speichern"
  go to that one, and the select "Abteilung" is disabled while a check runs. Tests: `test/capabilities.test.tsx` ("an Expert adds the standard capability map"). `issueKey`
  picks `unknown_reference_<kind>` for an unknown department or site and `parent_changed_top`. Step 2 "Vorschau": the file's notes (`infos`), one
  `Segmented` tab per content sheet ("Systeme 42", the kind's label and its rows), the table Zeile ·
  ID (DSL path) · Name · Aktion · Details · übernehmen: Neu (`Chip` `accent`), Ändern (neutral
  chip), Unverändert and Übersprungen (`text-3`); details are the issues (each names its column;
  the tab names the sheet, the Zeile cell the row), the fields ("Hersteller: alt → neu"), the
  notes, or "Nicht übernommen" for an unticked row. A row that plans something or was unticked can
  be (un)ticked: `previewImport` again with `excludedRows` (the latest answer wins). Below, the
  plan's findings delta (`DeltaTable`, introduced and resolved, with source). Footer: "N
  Änderungen auf <ref>, Stand <commit>" (the preview's `operations` and `baseCommit`), "Andere
  Datei", the secondary "Als Vorschlag speichern" (`proposeImport`, `base` = `baseCommit`, title
  "Import aus <Datei>" since the dialog has no title field) and the primary "Übernehmen" (`commitImport`
  with `expectedHead` and the plan's `planHash`: one commit); both disabled while `canSubmit` is
  false, with the 12px reason of `submitBlock` (introduced errors, nothing to plan, more than
  `maxOperations`). A 409 `ref_changed` with `ImportChangedDetails` opens `ImportMovedDialog`
  (520px, the editor's "ref moved" look: "<ref> wurde inzwischen geändert", the new and the old
  head, a neutral note); "Aktualisieren" shows the new preview, "Abbrechen" keeps the old one with
  "Erneut prüfen" in place of the send buttons. `importProblem` maps each `invalid_import` reason
  (`unsupported_format`, `encrypted`, `empty`, `too_many_rows` with sheet and limit,
  `no_known_headers`, with a CSV file's `sheet` its own text), 413 `payload_too_large` (the file's
  `maxBytes`, or a submit's `maxOperations`), `compile_errors`, `forbidden`, `ref_not_found` and
  `invalid_changes` to `import.errors.*`. A row's issues read `import.issue.<code>` with
  `issueParams`: element keys as DSL paths, and a `planner_failed` reason as the editor reads a
  refusal (`invalidProblem` of features/edit/errors.ts, `edit.errors.invalid.*`), never its code.
  Texts: `import.action`, `import.palette.*`,
  `import.dialog.*`, `import.errors.*` beside the server's `import.issue.*`, `import.info.*` and
  `import.sheet.*`.
  **The tables sheet's system**: a preview with a `tables` sheet
  (`hasTablesSheet`) of the catalog import shows `TableSystemSelect` "System der Tabellen"
  (`import.dialog.system.*`) between the notes and "Vorschau": "Aus der Datei" (no system), then
  `tableSystemOptions(model, locale)` (rows.ts: the catalog's systems and containers, no local
  element, as `qualifiedName (dslPath)`, sorted by name so a container follows its system;
  computed only for such a preview). Choosing calls `previewImport` again with `system`
  (`ImportRequest.system`, `requestBody`; the unticked rows stay), and "Übernehmen" and "Als
  Vorschlag speichern" send it; `localBody` strips it (a department's bodies refuse it). Hidden
  without a model (an empty `main`) and for a department's import. The count of rows without
  "Bildet ab" and key is the sheet's note `unmapped_rows` among the notes. Tests:
  `test/import.test.tsx` ("a schema list names its system"), `test/import-rules.test.ts`.
  A KeyUser's import of local tools: `importMode` (access.ts) is `local` for a session
  with departments in a mode that shows edit entries on `main` or a scenario (the catalog import
  wins where `canImport` holds); `ImportDialog` with `departments` titles itself "Lokale Werkzeuge
  aus Tabelle übernehmen" (`import.local.*`), adds a select "Abteilung" for several departments,
  offers Systeme / Schnittstellen for a CSV file, shows the columns read instead of the template
  links, calls `previewLocalImport` / `proposeLocalImport` with the `department`, and offers only
  "Als Vorschlag speichern" (primary); `importProblem` with the department's name reads
  `forbiddenLocal` and `departmentNotFound`.
- Texts live in the `review` section of `ui.json`.
