# Guided edits: the plumbing

The interview-only fallback core shares summary/error rendering. Stored summaries retain
path/mode/line count; only Expert mode displays workspace paths. Other audiences use the plain
de/en free-text summaries and `invalid_text`/`file_exists` error variants. This adds no interview
screen or raw-source disclosure.

`features/edit/` is the one path of every guided form (Mein Bereich's panel and sections, the
step-link form, the review queue's promote and map) from its state to a previewed, submitted
change (ADR-0022 "Preview, re-plan, submit"; docs/design/README.md "Editing in Mein Bereich"). It
has no UI of its own; the forms render its state.

- **Form state → operations.** A form builds `EditOperation`s (`@c4visual/model`) from its
  fields. `checkOperations` validates them with `EditOperationSchema` (via
  `PreviewEditsRequest`) before anything is sent; refused fields come back as
  `EditFieldIssue { index, field }`. An empty batch is "nothing to preview"; a batch over
  `EDIT_LIMITS.operations` is `tooMany` (no field is wrong): `place` makes it the note
  `edit.errors.tooMany` ("Höchstens 50 Änderungen auf einmal …", `tooManyProblem`), in the panel,
  the sections, "Wer nutzt was" and "Neuer Prozess".
- **Seeds.** A form filled from the model ("Beschreibung korrigieren", „Feld beschreiben“,
  "Pflege ändern") keeps what it was filled from and compares its input with that, never with a
  newer model: a refetch or a commit elsewhere while it is open turns no untouched field into a
  change back. When what it shows went away with a newer model (a field, an element, the data),
  it starts afresh on what it shows then, so it never shows one and sends an edit of another.
- **What somebody else has changed since** (#1047; `newest.ts`, `since-note.tsx`). „Fachlich verantwortlich“, the step links,
  "Wer nutzt was", the details of a document (`DocumentChange.against`) and deleting a process, a document or a role keep what they were opened with (`useNewest`). The preview says which commit it was planned
  on (`baseCommit`); only when that is another one, the page loads the model of that commit and makes its
  operations against it (`useCompared`). `ready` means planned on `newest.now`. What nobody touched is not sent; what
  only one of the two changed stays; lists are merged in the order they have now (`mergedList`); a value both changed
  to something else, also one typed and put back, is sent and told before the save (`SinceNote`), and so is all that
  changed of what is deleted. A ref that moves with every preview ends after `MOST_ROUNDS` in a sentence with a button,
  and without the comparison nothing is saved. A plan refused as `invalid_edit` is held against the head first: what is gone there may be
  what the form wanted to take away. The form goes on showing what it was opened with. Known: a proposal is planned once more when it is
  sent, so what somebody changes between its preview and the click is told to nobody but its reviewer. Another form gets this by handing
  `newest` to `useSectionEdit`, or a function as `operation` to `OperationDialog`. A dialog that deletes an element names it in `deletes`: `useDeletedSince` says
  its fields with old and new, that its text or its diagram is another one, and what names it by now. „Vorhandenem Element zuordnen“ does the same for the local element that goes, with its parts and the references that came since. A target that has changed is planned as it is now; one that is gone is refused by the server. A form that removes several shows them with `elementsSince` and `ChangedFields` („Wer nutzt was“). A comment in the `.c4v` text is in no model, so nobody is told of one. The model holds a text by its id; only a diagram is read, at both commits,
  and nothing is deleted before that. Known: a detail of a document that was typed and put back is told only when something else of the details is saved with it; with the text alone it is not sent, and the colleague's stays.
  **After a refused save** the refusal (`newest.refusal`, the submit's problem) ends with what the person does (`newest.typed`, `SectionEditInput.typed`), never with what the form computes by itself: a merged list changes the
  operations too. Only an unanswered refusal gives the note the focus, and here never out of a field somebody types in (`leavesFields`; where Enter saves, as in a proposal's title, the note must take it). Which problem is shown is one rule, `shownFailure`: a refused save is answered by the new
  preview, so when that fails, its problem and its „Erneut versuchen“ are the ones to show. It holds for the forms that compare nothing as well (`test/edit-way-on.test.tsx`, #1064). „Erneut versuchen“ is one rule too, `retryFailure`: it plans again when the problem is the preview's, else it sends once more what did not arrive.
  A refusal's field and index are about the operations that were sent (`SectionEditState.problemOf`): once the form has made others, it is said in the note and under no field. The server plans before it compares the hash, so a direct save is refused as `invalid_edit` as well when something is gone. A new form goes into the walk of `test/edit-refused.test.tsx`.
  Of the documents chosen to be deleted with a process only those the plan removes are compared; one that belongs elsewhere by now stays, and the summary says so.
  Tests: `test/edit-since.test.tsx`, `test/edit-since-documents.test.tsx` and `test/edit-refused.test.tsx`, on a server that plans with the engine (`test/two-people.ts`).
- **Preview.** `useEditPreview({ ref, operations, context, enabled?, delay? })` waits until the
  input rests (`EDIT_PREVIEW_DELAY_MS`, 300 ms; no button) and calls `previewEdits`
  (`editPreviewQuery`, key `["edit-preview", ref, operations]`, outside `refQueryKey` so a
  commit there does not re-plan; fresh until the input changes). States: `idle`, `invalid`
  (the schema's fields, nothing sent), `pending` ("Vorschau wird berechnet …"), `ready` (the
  checked `operations` and the `EditPreview`) and `failed` (an `EditProblem`).
- **Plain-language preview.** `editPreviewText(preview, ref, options)`: the base line ("Geprüft
  gegen main, Stand 9b31e07"), the delta chips ("Keine neuen Fehler" OK or "1 neuer Fehler"
  error, "2 neu" neutral, "1 behoben" OK), one sentence per operation (`summaryText`:
  `edit.summary.<op>` or its variant `<op>_<variant>` chosen by `summaryKey` from the
  summary's params, e.g. `setMaintainedBy_stops`, `setDescription_removed`,
  `addLocalSystem_usedBy`: "…, genutzt von Außendienst"; a `linkStep` that sets the system and the
  called process, `calls`, says both, joined with "; "), the changed
  elements ("Neu: …", "Geändert: …", "Entfernt: …", at most 24 names), the introduced and resolved
  findings with their messages, the counts and the suggested proposal title (`suggestedTitle`:
  the first summary "und 2 weitere Änderungen", at most 120 characters). Summaries name elements
  the head has by their current name (`headLabels`: a renamed role by its old name), new ones
  by the preview's `names`; an attribute group reads "Gruppe (Objekt)" (ADR-0026), also as the
  `element` of `setElementField` and `setProperty`, whose text is `setElementField_<field>`
  for its one field (`_internal` for `external: false`, `_schedule` for a schedule,
  `setElementField_<field>_removed` for a field cleared by `null` or an empty list and
  `setProperty_removed` for a removed property) and whose
  category, protocol, format and trigger read in `enums` words except for Experts; lanes by
  `laneName` when the page has the drawing, else their id; Experts read DSL paths.
  What a preview names as its change: `shownSummaries(text, max, options)`, the summaries
  up to `max` and "und 2 weitere Änderungen" (`edit.preview.moreChanges`), none for a plan that
  writes nothing; `sectionChangeLine(text, options)`, the first `MAX_FOOTER_SUMMARIES` (3) joined
  with "; " for a section footer; the panel lists up to `MAX_PANEL_SUMMARIES` (24).
- **Submit.** `editSubmitModes(role, ref)`: Key-Users propose on `main` and scenarios; Experts and
  admins commit there, or propose instead ("Als Vorschlag speichern", the design's Expert
  footer); on a proposal ref Experts commit (appended to it) and Key-Users append
  ("Zum Vorschlag hinzufügen"); `undefined` elsewhere.
  `useEditSubmit({ ref, context })` sends `createProposal` with `source: "operations"`
  (`operationsProposalRequest`: the preview's `baseCommit` as `base`, the typed title or the
  suggested one, the "Nachricht an die IT" as `note`) or `commitEdits` (`commitEditsRequest`:
  `expectedHead` and `planHash` of the preview) or, for `append`, `commitToProposal` with
  `source: "operations"` (`appendOperationsRequest`: the preview's `baseCommit` as
  `expectedHead`; the number from the ref list, `proposalNumberAt` of `features/editor/save.ts`).
  Success marks the ref's previews stale without re-planning and refreshes the refs, the proposal
  queries and, after a commit or an append, the ref's queries. A moved proposal
  (`proposal_changed`) plans the preview again, and so does a refusal of the plan the server made
  at submit on the target's head (`replansPreview`: 422 `compile_errors`, `invalid_edit`, nothing
  to change): the preview shows that plan, and the button follows it. A proposal is never
  recognised by its title or target: a failed submit shows its failure.
  `submitBlocker` gives the 12px reason of a disabled button ("Erst nach der Vorschau", "Erst
  den Fehler beheben"); `submittedText` the sent chip and line.
- **Errors** (`editProblem`, `editProblemText`): 403 `forbidden` per `details.reason` (in
  the upload dialog's words): the role (also no reason) "Sie dürfen für Vertrieb keine Vorschläge
  senden. Ihre Rolle: …" (or the ref without a department), onto a proposal ref the proposal's
  author-or-reviewer rule; the department scope the same sentence when only the form's department
  is refused, its own when the refused paths reach beyond it, and across departments its own;
  the token's missing permission (`scope.<name>`), the ref, the path and the transport their own;
  `invalid_changes` `not-unicode` names the file for Experts, plainly for Key-Users; 422
  `invalid_edit` one text per `EDIT_FAILURE_REASONS` reason with variants by params (`not_found`
  of a file, a step, a usage, a nameless new step; `id_taken` with a suggestion or, for a form
  without an id field, as a name clash; `file_has_errors` naming the department, the catalog or,
  for Experts, the path) and the refused field (`failedField`); 422
  `compile_errors` with the introduced errors; 409 `ref_changed` with the new preview, which
  `useEditSubmit` puts in place of the old one under the same operations (a moved proposal or a
  reset target re-plans instead); 404 `proposal_head_missing` of an append the review
  page's `HEAD_MISSING_KEY` (no new preview, no retry: an admin must restore the backup); 400
  `bad_request` marks the operation fields; network and server failures "Das hat nicht geklappt",
  with retry. No file paths in Key-User mode except an `unsafe-path` refusal: the
  offending path is needed to correct the name. `edit.errors.unsafePath` and import's equivalent
  reuse the editor's existing portable-name explanation. A known `twin` renders both paths with
  a causal de/en message. Proposal merge/refresh and scenario refresh use the shared
  `proposals.actions.problem.caseTwin`/`unsafePath`, retain input and never mislabel the refusal
  as nothing-to-merge/up-to-date. The process modeler's save already uses `editor/save.ts`'s
  path explanation and keeps it. `test/portable-path-problems.test.ts` covers all these readers.
- Texts live in the `edit` section of `ui.json`. Tests: `test/edit-rules.test.ts` (every kind
  and reason has de and en text, every summary variant, the mapping of every reason and code) and
  `test/edit-plumbing.test.tsx` (the hooks against mocked routes).

### Mein Bereich: content and a side rail

Chosen by the maintainer; the words are in docs/design/README.md ("Editing in Mein Bereich",
Layout) and replace the "the panel is one card of the grid". `MyArea` (`my-area-page.tsx`):

- **Layout.** `[data-my-area]` is a grid in an `@container`: from 68rem the content
  (`minmax(0,2fr)`) and the rail (`minmax(0,1fr)`) side by side, below that the rail under the
  content. `[data-content-grid]` (its own `@container`) holds two `[data-content-column]`s, flex
  columns that share no rows: "Meine Prozesse" in the first, "Wer nutzt was",
  „Unsere Daten“ and „Kennzahlen und Berichte“ in the second, each card at its own height right
  below the one above it (`gap-4`). From 44rem they sit side by side as equal halves
  (`flex-1 basis-0`, `items-start`), below that one column in the DOM order, which is the reading
  order; no `order-*` class (`test/my-area.test.tsx`; the boxes in `e2e/my-area.spec.ts`). `[data-rail]` holds the open form,
  "Zu prüfen" and "Meine Vorschläge"; beside the content it is `sticky` (`top-6`) with
  `max-h-[calc(100dvh-3rem)]` and `overflow-y-auto`, so a long form scrolls inside it.
  `useStableScrollbarGutter` sets `scrollbar-gutter: stable` on the root while the page shows: a
  form that makes a short page scroll would otherwise narrow the grid by the scrollbar.
- **One rail form.** `rail` (keyed by ref and department, like the panel's `request`) is
  `PANEL_FORM`, `"usage"` or `"maintenance"`; every entry claims the page first
  (`oneForm.claim`), then `openRail` puts the form there: the header's button (`openPanel`, the
  panel as it is if open), a card's link (`openPanelForm` with an `EditPanelOpen` request: „Kennzahl
  vorschlagen“, „Bericht vorschlagen“, „Feld vorschlagen“ / „Feld beschreiben“, "Datenfluss
  erfassen"), "Bearbeiten" (`UsageRailForm`) and „Pflege ändern“ (`MaintenanceRailForm`), and
  `?edit=true` / `?data=…` as the page opens. Another form drops the panel's request, so the panel
  opens afresh. The section forms report themselves with `close` = `closeRail`. The panel and a
  section form are never open together, so typing into one over the other cannot happen here
  (`claimInput` still serves the journey).
- **Closing.** The panel's "Abbrechen" (`EditPanel`'s `onCancel`) empties the rail and returns the
  focus to the control that opened it; a section form's "Abbrechen" returns it to its card's
  button. A section's submit closes its form and its card shows `SectionSentLine` (`sent`), which
  takes the focus; the panel's sent state stays in the rail until another form opens.
- **Into view.** `revealForm` (`scrollIntoView`, `block: "nearest"`): beside the content the
  sticky rail is in view already, below it the page scrolls to the form.
- Tests: `test/my-area.test.tsx` (the order of the cards and the rail, „Unsere Daten“),
  `test/edit-one-form.test.tsx` (every entry opens its form at the top of the rail, preselected,
  and leaves the grid's DOM as it was; the cases of one open form), the e2e
  `writes/keyuser-form-proposal.spec.ts` (the cards keep their boxes when the panel opens, and the
  panel is right of the grid). `openEditPanel` of `test/helpers.tsx` opens the panel by the
  header's button.

### The panel "Änderung vorschlagen"

`EditPanel` (`features/edit/edit-panel.tsx`) is the KeyUser design's panel on Mein Bereich, with
the states of the `EditPanel` and `EditPanelStates` designs (docs/design/README.md "Editing in Mein
Bereich").

- **Who and where** (`editPanelAccess`, pure): Key-Users of the shown department, Experts and
  admins, on `main` and `scenario/*`, not in Management mode (`showsEditEntries`); it returns the
  footer's `EditSubmitModes`. On a proposal ref Experts and admins commit to it and a
  Key-User sees the panel only on their own open proposal (`ownProposal`, from `useProposalAuthor`
  of `features/process-edit/proposal-author.ts`, which lists the user's open proposals rather than
  reading the detail; never their own interview proposal, which Experts amend, ADR-0017):
  no VORSCHLAG block, the primary "Zum Vorschlag hinzufügen", sent "Zum Vorschlag hinzugefügt" with
  `edit.sent.appendedDescription` and "Vorschlag öffnen". Mein Bereich's `?edit=true` opens the
  panel in the rail and brings it into view. The server decides (invariant 8).
- **Forms.** The segments are `EDIT_FORMS` (`edit-forms.ts`, in the design's order; native radios
  drawn as the design's buttons). A form is an `EditFormDefinition`: id, segment label, the
  component (`EditFormProps`: model, department, `technical`, `onOperations`, `fieldError`,
  `disabled`, the head's `diagnostics`, the ready `preview` of its operations and the `finding` it
  was opened from) and `fields(operation)`, the operation fields it shows; an optional
  `remains(EditRemainsInput)` names the head's findings the change is about that the plan keeps,
  which BEFUNDE shows with the neutral "bleibt" chip before the introduced ones. The panel previews
  the operations the form reports, puts a refusal of a shown field under that field (the planner's
  `invalid_edit`, a 400, the schema) and everything else in a note. A new form is one more entry;
  the field look is `fields.tsx` (`choiceClass`: a native radio drawn as the design's choice button,
  the segments and the form's own choices). The first segment is open when the panel starts, or the
  form of the page's `open` request. A page opens a form with `open` (`EditPanelOpen`, a new object
  per request: `form` and the `finding`); the panel starts it afresh from that finding. A segment
  change, "Abbrechen" and "Weitere Änderung" start the form afresh without a finding. Only one panel
  form is open: choosing another segment, or a page's `open`, while the open form reports operations
  asks "Änderungen verwerfen?" (`edit.panel.discard.*`, the process editor's leave dialog:
  "Verwerfen", "Weiter bearbeiten" primary; `DiscardDialog` of `one-form.tsx`); without input it
  switches at once. Every way to open another panel form goes through `chooseForm` in the panel,
  which claims the page first (see "Only one form is open" below).
- **"Wir nutzen ein Werkzeug, das fehlt"** (`forms/local-tool-form.tsx`, the KeyUser
  design's fields in its 200px auto-fit grid): Name, Art (`LOCAL_TOOL_KINDS`: "Excel-Liste" →
  `category spreadsheet`, "Software" → no category, "Portal eines Partners" → `other` and
  `external: true`, spec §7; the other kinds send no flag; `localToolKindFields`, shared
  with the process editor's "Neues Werkzeug…") and "Wer nutzt es?"
  (`localToolUsers`: the department's roles by name, else the department itself) → one
  `addLocalSystem` with `usedBy` (`localToolOperations`). Nothing is previewed until a name
  was typed; an emptied name goes to the schema, and its refusal reads "Bitte geben Sie einen
  Namen ein." (EditPanelStates). Below the fields the design's note (`surface-subtle`, `text-3`):
  "Wird als **lokales System** der Abteilung … gespeichert und erscheint bis zur Prüfung durch
  die IT als „Schatten-IT“." (the C4V-LOC-001 the preview lists as "neu"). The id only in Expert
  mode: an ID field in Plex Mono, blank by default (the planner derives the id; the hint names
  `newToolId`'s guess), a typed id is sent and `id_taken` marks it with the suggestion; Key-Users
  send no id, so a clash marks the name (`id_taken_name`).
- **„Kennzahl vorschlagen“ and „Bericht vorschlagen“** (`forms/measure-form.tsx`,
  `forms/report-form.tsx`, pure `forms/kpi.ts`): one `addMeasure` / `addReport`
  of the department; see [kpis.md](kpis.md) (Mein Bereich).
- **„Feld vorschlagen / beschreiben“** (`forms/data-field-form.tsx`, pure `forms/data-fields.ts`):
  one `addField`, or one `setElementField` per changed attribute of a field of the department's
  data; see [stammdaten-fields-and-records.md](stammdaten-fields-and-records.md).
- "Beschreibung korrigieren" (`forms/description-form.tsx`)
  lists the declarations of the department's folder (`describableElements`: the department, its
  roles, processes and local elements; never a catalog element) and fills the textarea with the
  current description; `descriptionOperations` sends one `setDescription` when the trimmed text
  differs, `null` when it was emptied.
- **"Daten fließen anders"** (`forms/data-flow-form.tsx`; the `EditPanel` design): Von and
  Nach (selects of `linkOptions` systems and modules, local ones included), Daten (Stammdaten and
  their groups, then Bewegungsdaten), "Wie kommen die Daten hinüber?" (`DATA_FLOW_HOWS`: "von
  Hand" → protocol `manual`, "als Datei" → `file`, "automatisch" → none; nothing chosen at first)
  and Name, suggested as "Angebot CRM → ERP" (`suggestedDataFlowName`, `qualifiedName`s) until
  one is typed. `dataFlowOperations` sends one `addLocalInterface` of the department (`carries`
  the data) once Von, Nach, Daten and the answer are chosen, always one-way and without `format` or
  `trigger` (Experts set direction and middleware in the editor;
  docs/design/README.md). "Datenfluss erfassen" on a C4V-PR-003 card of Mein Bereich's "Zu prüfen"
  (with the panel only) opens it with Von, Nach and Daten from the handover (`dataFlowFromFinding`).
  A manual interface documents a handover but does not resolve C4V-PR-003 (spec §13): `keptMedienbrueche` (its `remains`) lists the head's Medienbrüche of that
  handover (`addressedMedienbrueche`: from the source's to the target's system, `systemOf`, with the
  data, its object or groups) that the plan does not resolve, a manual one's with the added
  interfaces as `manualInterfaces`; for "von Hand" the form then shows the borderless
  `surface-subtle` note "**Der Medienbruch bleibt bestehen;** die Übergabe ist jetzt als manuelle
  Schnittstelle dokumentiert. …". `editPreviewText` renders a finding's `manualInterfaces` as its
  own 12px `hint` line instead of appended to the message: what the shared renderer's message with
  the param adds to the one without (ADR-0029: no second renderer reads `manualHandover`).
- **Preview block** (under the form while the input rested): VORSCHAU with the base line and
  the delta chips, ÄNDERUNGEN (first the operation summaries, one 13px line each, `data-summaries`; then `ElementChangeList` with `narrow` field lines), DATEIEN (Expert
  mode only: paths in Plex Mono, `preview.fileChange.*`), BEFUNDE (finding cards with "neu" /
  "behoben"; a resolved one in `text-3`) and, for Key-Users, VORSCHLAG (the suggested, editable
  title, required: "Erst einen Titel eingeben"; "Nachricht an die IT (optional)" as `note`).
  Experts send no title (the suggested one).
- **Notes.** The gate (a preview with a new error, or 422 `compile_errors`): the `error` note
  naming the errors; any other refusal: the bordered neutral note with its first sentence in bold
  and, for network and server failures, "Erneut versuchen" (previews again, or repeats the last
  submit). A new input clears a refused submit's note.
- **Footer and sent state.** "Abbrechen" (the form afresh; on Mein Bereich it also closes the panel,
  `onCancel`), "Vorschlag senden" or "Als Vorschlag speichern" and "Speichern", the 12px reason
  of a disabled button. While a submit runs the segments are disabled. Sent (`SentOutcome`, also
  "Neuer Prozess"'s): "Vorschlag gesendet" with `edit.sent.proposalDescription`, "Weitere
  Änderung" and "Vorschlag öffnen" (every outcome but a commit); after a commit "Gespeichert" and
  "main steht jetzt auf …".
- Tests: `test/edit-panel.test.tsx` (visibility, the description flow, the refusals, adding to
  the author's own proposal), `test/edit-local-tool.test.tsx` (the local tool form, "Änderungen
  verwerfen?"),
  `test/edit-data-flow.test.tsx` (the data-flow rules; "von Hand" keeps C4V-PR-003 with the hint
  and introduces only C4V-LOC-001 and C4V-IF-002, "als Datei" and "automatisch" resolve it; the
  pre-fill) and `test/edit-i18n.test.tsx` (no hard-coded strings), fixtures in
  `test/edit-fixtures.ts`. The long Key-User flows of `edit-panel`, `edit-i18n` and
  `edit-roles-usage` paste the texts they enter (`pasteInto` in `test/helpers.tsx`: one input
  event, one render of Mein Bereich, not one per character); key-by-key typing stays where
  it is under test (the preview's debounce in `test/edit-plumbing.test.tsx`). Short entries (the
  numbers, the " und Messen" edit in `edit-panel`) are still typed only because they are short.

### Only one form is open

`features/edit/one-form.tsx` keeps one form open per page (docs/design/README.md "Editing in Mein
Bereich", Who and where): Mein Bereich (`MyArea`) and the journey (`Journey`) call
`useOneFormHost()`, put its `oneForm` in a `OneFormProvider` and render its `dialog` once.

- **Reporting.** A form reports itself with `useOpenForm(id, entry)` while it is open:
  `OpenFormEntry` is its `label` (the dialog's „…“), `hasInput`, `close` (as its "Abbrechen",
  without moving the focus) and `focus`. The sections and the step-link form pass a
  `SectionOpenForm` (`openForm` of `useSectionEdit`, `SectionEdit`, `UsageEdit`, `StepLinkEdit`;
  input = operations or `changed`, and not sent); the panel reports itself only while it has input
  (it always shows a form; its `close` is `start`). The panel's `hasInput` is the same: operations
  or `changed`, and not sent, so after "Vorschlag gesendet" its `chooseForm` ("Datenfluss
  erfassen") opens at once. Ids: `PANEL_FORM` ("panel"), "usage", "maintenance",
  "stepLink"; choosing a step claims as "step".
- **Opening** (`oneForm.claim(id, open)`): "Bearbeiten", "Pflege ändern", the header's "Änderung
  vorschlagen", the panel's `chooseForm` (segments, "Datenfluss erfassen") and another step on the
  journey. Without input elsewhere the other open forms close silently and `open` runs; else
  "Änderungen verwerfen?" names the form with input: "Verwerfen" closes the others and runs `open`
  once the dialog is gone (so the opened form can take the focus), "Weiter bearbeiten" (or Escape)
  keeps everything and the focus returns to the control that asked. A form that opens places the
  focus as when opened directly ("Pflege ändern" and "Bearbeiten" their first input or button); else the dialog returns it to where it was (the Radix dialog has no trigger to return
  to).
- **Typing** (`claimInput`, from `useOpenForm` when a form's input starts): a form's first input
  opens it as `claim` does. An untouched section closes silently when the panel is typed into;
  over a section with input it asks, with the focus on "Weiter bearbeiten" (the dialog interrupts
  typing): "Verwerfen" closes the section and the panel keeps its input; "Weiter bearbeiten"
  starts the panel afresh and puts the focus back into the section.
- **The panel's own input** asks first: `chooseForm` opens the panel's "Änderungen verwerfen?"
  before it claims the page, so "Weiter bearbeiten" there keeps the sections as they were too;
  its "Verwerfen" then claims (`oneForm.claim(PANEL_FORM, …)`).
- **Input that plans nothing**: a form whose fields can hold input that is no
  operation yet wraps them in `InputWatch` (a `display: contents` div that catches the bubbling
  change events; a picker's search field, `data-slot="picker-search"`, is ignored) and counts any
  changed field as input: the panel (`changed`, "Daten fließen anders" before Nach) and "Wer nutzt
  was" (`changed` of `useSectionEdit`: a Name or Personen set back, a Name with only a space more,
  Personen "010" for 10). "Pflege ändern" and the step-link form don't: each box and each pick is
  a whole change (one `setMaintainedBy`, one field of `linkStep`), and one set back is the group or
  step as it is, so their input is their operations.
- **A running submit** (`OpenFormEntry.busy`: the panel's and every `useSectionEdit` form's)
  is neither closed nor discarded: `claim` and `claimInput` do nothing while another form's submit
  runs, and the panel's own `chooseForm` neither. The write happens on the server either way; the
  form stays until its outcome shows.
- Selecting the step already shown keeps the journey's form open (it used to close it).
- Texts: `edit.panel.discard.*`. Tests: `test/edit-one-form.test.tsx` (both cases across the
  panel, both sections and the header button, typing, focus, English, no hard-coded strings),
  `test/edit-step-links.test.tsx` (another step with and without input),
  `test/edit-panel-input.test.tsx` (the panel's input that plans nothing) and
  `test/section-edit-input.test.tsx` (the sections' and the step-link form's).

### Section edit modes, "Pflege ändern" and "Wer nutzt was"

A section of Mein Bereich opens a small form at the top of the rail (its card keeps
its content and button) with a secondary 36px button in its header
(`AreaPanel`'s `action`, rendered when it is not `undefined`; docs/design/README.md "Section edit
modes", the `EditSections` design), shown with the panel (`editPanelAccess`); a department or ref
switch starts afresh. One module holds the plumbing (`features/edit/section-edit.tsx`):

- `useSectionEdit({ ref, operations, context, model, open, primary? })` previews through
  `useEditPreview` and sends through `useEditSubmit` with the suggested title (no title field); a
  changed input clears a refused submit.
- `SectionEditFooter`: "Vorschau wird berechnet …" while pending, else the change line
  (`sectionChangeLine`, a full-width 13px `text-2` line, `data-changes-line`) and the delta
  as one line (`editPreviewText`'s chips and the form's `sentence`, else `sectionDeltaLine`: the
  most severe new finding "Warnung: …", of several the first and one about documents (C4V-DOC-*) last, else
  "Behoben: …", else "Befunde unverändert", chosen by state, not by position), "Abbrechen", "Vorschlag senden" (Experts and admins "Als Vorschlag speichern",
  "Speichern"; a Key-User on their own proposal's ref "Zum Vorschlag hinzufügen", which sends
  `append`, `SUBMIT_LABELS[modes.primary]`) and the 12px reason of a disabled one (the
  panel's `blocker`). It carries `data-section-footer`.
- `SectionEdit`: a `SectionForm` (the `Form` and `fields` of an `EditFormDefinition`, so the same
  `EditFormProps`) with an optional neutral note, the refusals as in the panel (`place`,
  `ErrorNote`, `ProblemNote`, exported by `edit-panel.tsx`) and the footer.
- `SectionErrorNote` for a form that names what would break: "1 neuer Fehler verhindert das
  Senden." in bold, the errors (or the form's `describe` of them) and its `hint`;
  `sectionErrors` gives the new errors of a preview or a 422.
- `SectionSentLine`: after a submit the section shows the ref again with the bordered status line
  (role `status`: "Vorschlag gesendet", "#16 „…“ · Vorschlag öffnen", "Bis zur Übernahme zeigt
  Mein Bereich den Stand von main."; after an append "Zum Vorschlag hinzugefügt", "Die Änderung
  ist jetzt ein weiterer Stand von #n …" and "Vorschlag öffnen"; after a commit "Gespeichert"
  and "main steht jetzt auf …"). An optional `note` replaces the Mein Bereich sentence (the
  journey's step-link form).

The sections:

- **"Pflege ändern"** on "Unsere Daten" (ADR-0026, `SectionEdit`; the form opens
  in the rail): the mode focuses its first control; leaving it gives the button the focus back.
  `MaintenanceForm` lists the groups the department maintains (`maintainedKeys` of
  `maintainableGroups`: the catalog's groups and the department's own `local` ones, never another
  department's), each a checkbox "Objekt · Gruppe" (an object without groups: "· ohne Gruppen"),
  the 12px line "führend: …" and "danach: keine Abteilung" when unchecking leaves none
  (`leavesNoDepartment`). "Gruppe hinzufügen" is a menu of the groups not listed
  (`addableSections`: the objects listed already under their own heading, the rest under
  "Weitere"), each with "gepflegt von …", under the pickers' search field "Gruppe suchen …"
  whatever the count (the design draws it, not the step links' threshold of 15).
  `maintenanceOperations` sends one `setMaintainedBy` per box that differs from `maintainedBy`,
  all in one preview and one proposal. The note "Geht als Vorschlag an die IT. …" shows for
  Key-Users only (Experts commit), also when they add to their own proposal. A planner refusal of `group` goes under its row.
- **"Wer nutzt was"** (`features/my-area/usage-edit.tsx` with `useSectionEdit`,
  `SectionEditFooter` and `SectionErrorNote`; pure part `forms/roles-usage.ts`): "Bearbeiten"
  (focus on the form's first input or button, back on "Bearbeiten" when it closes)
  opens one box per role (Name, Personen 88px (a text field with `inputMode="numeric"`: a number
  field would empty text that is no number, read as "no head count"; `parseCount` makes it `-1`,
  refused under Personen), Systeme as the step-link form's `ChipsField` with
  "System hinzufügen": `usageOptions`, the catalog's systems, modules, containers and assets by
  kind, then the department's own local tools, never another department's), "Rolle entfernen" (a
  role of the department stays as one `text-3` line with "wird entfernt" and "Rückgängig"; a new
  box just goes), "Rolle hinzufügen", the hint "Nur Rollen und ihre Anzahl, keine Namen von
  Personen." (spec §12) and the owner line with "Eigentum trägt die IT im Katalog ein.". While
  the proposal is sent the whole form is frozen (the sent batch is the preview's): every field
  and button, the Systeme chips' × and "System hinzufügen" (`ChipsField`'s `disabled`) and a
  removed role's "Rückgängig". `rolesUsageOperations` makes one batch, box by box: `removeDeclaration`, `updateRole` (trimmed
  name; an emptied count is `null`), `removeUsage`, `addUsage`, and `addRole` with its `uses`.
  Refusals go under Name, Personen or Systeme (`roleFieldOf`). What would break: a new
  C4V-REF-001 on a removed role (`removedRoleOf`) reads "Order-to-Cash nutzt die Rolle „…“
  noch (Lane „…“).", with "Behalten Sie die Rolle oder ändern Sie zuerst den Prozess." and the
  footer's "Rolle wird noch verwendet". The lane: the diagnostic carries none, so
  `brokenLanes` matches the process's and role's errors on the plan, in source order, to the
  process's `lane` and `step` statements with that role on the head, in source order (removing
  the declaration moves text, never reorders it; counts that differ give no lane); the note names
  the lane as the drawing at the plan's `baseCommit` does (its pool's name for a participant;
  `bpmnDocumentQuery` with `select`, the review panel's cache entry), else its id, and without the lane part while the drawing loads or for a step's `role`
  (`usedByLane`, `usedBy`).
- Texts: `explore.myArea.masterData.edit`, `edit.forms.maintenance.*`, `edit.forms.roles.*`,
  `edit.section.*`. Tests: `test/edit-masterdata.test.tsx` (the rules on the example, who sees
  the button, the Key-User flow with one proposal of two operations and the sent line, the same
  when the first box is planned alone and its held plan arrives after the second (the send
  waits for the plan of both; a flow test asserts the newest preview, not the count), Abbrechen,
  the Expert commit, the gate, a field refusal and 403 in the section, English, no hard-coded
  strings) and `test/edit-roles-usage.test.tsx` (the operations, the options, the flow against
  the engine's real plans of the example, what would break with its lane in de and en,
  refusals, the Expert's commit, no hard-coded strings).

### Step links of a process without BPMN

"Verknüpfung bearbeiten" in the journey's step details (docs/design/README.md "Process editor",
Entries; the `ProcessEntry` design and the step-link states of `EditSections`). Decided by the
maintainer: the journey links steps only for processes without BPMN; BPMN processes are linked on
the process editor page.

- **Who and what** (`stepLinkEntry`, pure, `features/process-journey/step-links.ts`): as the
  header's "BPMN bearbeiten", `processEditAccess` writable and `showsEditEntries` (Key-Users of
  the owning department, Experts and admins; `main`, `scenario/*` and open proposals; not in
  Management mode). A BPMN task gets `editor`: a link to `/r/$ref/process/$id/edit?task=<BPMN
  id>`. A step of a process without BPMN gets `form` with the footer's `editSubmitModes` (on a
  proposal ref an Expert's "Speichern", the author Key-User's "Zum Vorschlag hinzufügen").
- **Form** (`StepLinkEdit`, `step-link-edit.tsx`): the step details turn into "Schritt
  verknüpfen" (SCHRITT n, the step's name) with `StepLinkForm` in a grid of 240px columns and its
  `afterSystem` slot holding Rolle (a menu of `PerformerMenuItems` with "Keine Rolle" first,
  drawn as the System button; a step without BPMN has no lane). Focus starts on the first
  enabled field (System, or "ohne IT" for a manual step). The picks become one `linkStep` with
  only the changed fields (`stepLinkOperations`; lists whole, `null` removes system, role or process, a
  reordered list is unchanged) through `useSectionEdit` (`features/edit/section-edit.tsx`).
  The base is the step as the form opened on it: a model refetched meanwhile moves neither the
  base nor the picks, so another user's change to the step is never sent back as this user's.
  Another ref or process starts afresh (`Journey` is keyed by both): the open form, its picks
  and the sent line stay behind, as on Mein Bereich.
- **Footer:** the sections' `SectionEditFooter`: "Vorschau wird berechnet …", or the change line
  (`sectionChangeLine`, `data-changes-line`), the delta chips and one line
  (`sectionDeltaLine`), then "Abbrechen" and "Vorschlag senden" (Experts: "Als
  Vorschlag speichern", "Speichern"; the author Key-User on a proposal ref: "Zum Vorschlag
  hinzufügen") with the 12px reason of a disabled one. No title field: a proposal takes the
  suggested title. Refusals show as the panel's `ErrorNote`
  (the gate) or `ProblemNote` (with "Erneut versuchen" where it helps); the form stays open.
- **Afterwards:** "Abbrechen" or a submit closes the form and focus returns to "Verknüpfung
  bearbeiten"; selecting another step closes it too, after "Änderungen verwerfen?" when it has
  input (see "Only one form is open"). After a submit the step details carry
  `SectionSentLine` with the journey's note: "Vorschlag gesendet", "#17 „…“ · Vorschlag öffnen"
  and "Die Schritt-Details zeigen bis zur Übernahme den Stand von main." (after a commit
  "Gespeichert" and the new commit, after an append "Zum Vorschlag hinzugefügt"). Texts:
  `edit.forms.stepLinks.*` and `edit.section.*`; the pickers keep `processEdit.link.*`, the Rolle
  field the process editor's `processEdit.lane.choose` and `processEdit.lane.none`.
- Tests: `test/edit-step-links.test.tsx` (project `web-mocking`, `BpmnView` stubbed): the entry
  per role, ref and mode, the operation, the delta line in de and en, the deep link, the
  Key-User's proposal, "Abbrechen", the gate, the Expert's commit, a ref switch with the form
  open, a model refetched under it and no hard-coded strings.

### "Neuer Prozess"

A secondary 36px button in the header of Mein Bereich's "Meine Prozesse" (`AreaPanel`'s `action`)
for whoever gets the edit panel (`editPanelAccess`), on `main`, `scenario/*` and proposal refs
(there the author Key-User adds to the proposal, an Expert commits to it), and the same
button in each department heading of the process index (`process-list-page.tsx`, the
same `editPanelAccess` per department, the own-proposal check included; a department without a
process still gets a heading when it is editable, for its first process; viewers, Management and
fixed refs get none), opens
`NewProcessDialog` (`features/edit/new-process-dialog.tsx`, the `ProcessEntry` design's 640px
dialog): Name, Kurzbeschreibung, "Wie beschreiben Sie den Ablauf?" ("Diagramm zeichnen", the
default, or "Schritte auflisten" with numbered step rows and "Schritt hinzufügen"); Expert mode
adds the ID (made from the name, editable) and the files in Plex Mono. The texts are `edit.newProcess.*`.

- **Operations** (`new-process.ts`, pure): `addProcess` (department, name, the id, the named
  steps with blank rows left out), then `setDescription` of the new process for a
  Kurzbeschreibung. The page picks the id (`newProcessId`: the model's `suggestId` over
  every process id, as process ids are global); an `id_taken` refusal's suggestion replaces it
  unless an Expert typed it. The batch is previewed like a panel form (`useEditPreview`; no
  preview block on the design: only the notes and the footer's 12px reason, plus "Erst einen
  Namen eingeben"); the proposal's title is the suggested one.
- **Schritte auflisten:** "Vorschlag senden" (Experts "Als Vorschlag speichern" and "Speichern",
  `commitEdits`; the author Key-User on their proposal's ref "Zum Vorschlag hinzufügen",
  `commitToProposal`); then the panel's sent state inside the dialog (`SentOutcome` with
  `dialog`: the outcome takes the focus) with "Schließen" and "Vorschlag öffnen" (also after an
  append). The dialog reuses the panel's `place`, `blocker` (the name first) and `choiceClass`;
  while its submit runs, Escape and a click outside do not close it.
- **Diagramm zeichnen:** "Weiter zum Diagramm" sends the footer's primary kind: a
  Key-User's operation proposal, an Expert's `commitEdits` onto `main` or a scenario ("Als
  Vorschlag speichern" beside it proposes instead, as in "Schritte auflisten"; following the Expert footers of docs/design/README.md), or on a proposal ref one more commit of
  it (the author Key-User's `commitToProposal`, an Expert's `commitEdits`). `newProcessProposal`
  adds `bpmn` to `addProcess` and the template (`newProcessDiagram`: `newDiagramTemplate` at
  `newDiagramPath`, the same as "Diagramm anlegen") as `extraChanges`
  (`EditSubmitRequest.extraChanges`, on every kind). The path skips every file of a preview's
  `baseCommit` (`commitFilesQuery` passed to `newProcessDiagram`, also a `.bpmn` no process
  names, as the process editor): the first preview, without the template, names
  that commit; then the batch is previewed with `bpmn` and the template (`useEditPreview`'s
  `extraChanges`), so the `planHash` a commit sends covers them, and only such a preview moves the
  commit. The button waits for that preview ("Erst nach der Vorschau"; a failed load of the files
  is the edit note of its error, `editProblem`, with "Erneut versuchen" reloading them), and the
  Expert's file list shows the path they give. Then the page opens `/r/<ref>/process/<id>/edit`
  on the ref that has the process (the new proposal's, or the ref shown once its model is
  refetched): the process editor draws the template, and each save adds to it (ADR-0023).
- Tests: `test/process-new.test.tsx` (the operations, the minimal DSL edit of both paths, the
  dialog: one proposal per path, the template beside a stray `.bpmn` of the base commit, the
  Expert's commits of both paths on main and a scenario, who sees the button, the author's
  "Zum Vorschlag hinzufügen" and the Expert's commit on a proposal ref) and
  `test/edit-i18n.test.tsx`.

Each operation proposal carries a UUID `requestId` made for its whole body (`useRequestIds`): the same body sent again
after a lost answer has the same one and finds the proposal it made, a changed title, note or operation gets a new one,
and success forgets it. **Erneut versuchen** sends the original request, even if a preview has since refreshed.
`refreshAfterSubmit` is the one list of queries read anew after a submit, also for a document's text.

**A dialog that sends one operation** is `OperationDialog` (`features/proposals/operation-dialog.tsx`):
the preview, the gate, the change in words, the findings, the proposal's title, the problem note and
the footer by `EditSubmitModes` (`ReviewFooter`, whose disabled buttons name their reason with
`aria-describedby`). A dialog gives it the operation, its texts and what stands above the gate
(`sections`). „Prozess löschen“, „Prozess archivieren“ / „wiederherstellen“ and the hand-off edits of
„Vorher / Nachher“ are built on it; `test/operation-dialogs.test.tsx` runs one table over them.

**„Prozess löschen“** (#264, `features/process-journey/process-edit-menu.tsx`,
`remove-process-dialog.tsx`, `remove-process.ts`): the process page's header gets a secondary
„Bearbeiten“ menu beside the diagram entry for who may change the process there (the rule of
„Vorher / Nachher“: `editPanelAccess` for its department, never on an interview's proposal, never
in Management mode); its one item „Prozess löschen“ (later „Prozess archivieren“ beside it, #272)
opens the dialog. `removeProcessView` (pure) lists the other processes whose `triggers`,
`notTriggers` or steps' `calls` (one line per step, archived processes' too, #489) name it, the own department's and each other department's, and what ends with it
(diagram, capability support, places). The checkbox „Diese Verweise in <Abteilung> mitlöschen“
(on by default, shown only with own references) sends `removeReferences`; the rest is
`OperationDialog`'s. After a save at this ref (a commit, or an append to the own
proposal) closing goes to the process list. Tests: `test/remove-process.test.tsx`.

**„Prozess archivieren“** (#272, `archive-process-dialog.tsx`, `archive-process.ts`): the same
„Bearbeiten“ menu's first item, „Prozess wiederherstellen“ when the process is archived
(`isArchivedProcess`, fixed when the dialog opens). The dialog says what archiving (or
restoring) means and names the active processes whose `triggers` still name the process
(`archiveProcessView`; they get C4V-VS-009) or that call it in a step (C4V-PR-011, #489), then previews and sends `archiveProcess` or
`restoreProcess` as the delete dialog does; the process keeps its page, so closing stays there.
An archived process's header shows the chip „Archiviert“. The process list's filter „Archiviert“
(`list=archived`) puts „Wiederherstellen“ under each archived card for who may change its
department's processes (the list's `editPanelAccess`), opening the same dialog. Tests:
`test/archive-process.test.tsx`, the filter in `test/process-journey.test.tsx`.
