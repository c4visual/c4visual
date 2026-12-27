# Prüfung: the review page of a proposal

`/r/$ref/review/proposals/$number` (`features/proposals/proposal-review-page.tsx`, Proposal and
ProposalKeyUser designs, docs/design/README.md "Prüfung"). Data: `proposalQuery(n)` (`GET
/api/v1/proposals/:number`, detail and timeline) and `proposalReviewQuery(n)` (`GET …/review`),
both under `PROPOSALS_QUERY_KEY` and keyed `["proposals", n, …]` like
`proposalCommentsQuery(n)` (`["proposals", n, "comments"]`), so invalidating `["proposals", n]`
refreshes one proposal's detail, review and comments together. The header renders as soon as the
detail is there, the review panels when the review is; a failed review puts a note in the main
column instead ("Die Prüfung konnte nicht geladen werden."), and 404 `proposal_head_missing` (the
head commit gone after a partial restore) its own one. The conflicts, the refresh, an
anchored comment, the merge, the forms' and section edits' append and the upload's
stage and propose onto the proposal ref answer that code too. Every path says
`proposals.review.headMissingRestore` (`HEAD_MISSING_KEY` of `proposal-text.ts`): the sentence of
`proposals.review.headMissing` (nested with `$t(…)`) and "Ein Admin muss das Backup einspielen."
Texts:
`proposals.review.*` of `ui.json`; field labels reuse `explore.element.fact.*`.

- **Header:** eyebrow "Prüfung · Vorschläge", the title, the status chip (plus "veraltet",
  "Konflikt", and the accent chip "aus dem Interview" for `origin: interview`), then "#n · von
  <Name> | von Ihnen · <Herkunft> · <Abteilungen, Katalog> · nach <Ziel> · erstellt <Zeit>";
  Expert adds `proposal/<n> · <head>` in Plex Mono. "In den Ansichten öffnen" leads to
  `viewsRef(proposal)`: the branch while open, the archived head commit once closed.
- **Notes under the header:** a closed proposal's bordered neutral note (übernommen, abgelehnt
  with the reviewer's reason as written, zurückgezogen, or closed at startup); in Key-User and
  Management mode the conflict notice "Dieser Vorschlag muss aktualisiert werden. … Sie müssen
  nichts tun." instead of the merge panel (see the refresh below).
- **Main column:** Beschreibung (plain text, never HTML); Änderungen am Modell ("Was sich ändert"
  for Key-Users): counts, Expert the compared commits (`ProposalReview.compared`), one block per
  element (Neu / Geändert / Entfernt chip, name, Expert the key, "<kind> der Abteilung <name>") with
  the field lines of changed elements on `surface-subtle` (200px label, Expert the field path in
  Plex Mono; `old → new` with the old value in `text-3` and the new one in 600; list items as
  `+ item` / `− item`; the signs carry screen-reader words, never colour alone; element values by
  name, Expert by key, also both keys of a renamed element's `key` change, labelled "Umbenannt";
 when both keys read the same name outside Expert mode (`isSameNameRename`), the value
  reads "Kennung geändert" in `text-3` instead of `PLM → PLM`; `relationships` list
  items read as source → target with authored label and Expert-only technology in parentheses;
  the upload uses the same FieldRow, and the save dialog the same renderer's `FieldLine`;
 enum keywords by their label, Expert with the keyword; outside Expert mode a lane by its
  role, "Lane <role>" from the change's lane or `performer` (else "Lanes"), and a step without a
  name as "Unbenannter Schritt", never an id); an order change (`OrderChange`) as „neue
  Reihenfolge: …“ with the items of `after`: at `steps` the step names, at `stages` (a process's
  `stage` lines in another order, beside the `+`/`−` row „Abschnitte“) under its own label
  „Reihenfolge der Abschnitte“ (`proposals.review.field.stagesOrder`) each stage with its value
  stream, „Wertstrom · Abschnitt“ (the stream's key from the stage key, both by `names.element`),
  Expert the stage keys in Plex Mono; `FieldLine` reads „Abschnitte in neuer Reihenfolge“ (the
  `editor.save.field.order` sentence with the field's label); a KPI's field paths (`time`, `by` items,
  `unitPath`) and `where` filters, a field's code list: see
  [kpis.md](kpis.md); schemas, tables and columns: a column by „TABELLE.SPALTE“
  (`qualifiedName`; a removed one from the preview's `names` with its table as `parents`, which
  the server's `partParent` adds for columns), its `maps` as one field path (by the fields' names
  joined by „→“, Expert `fieldPathText`; an added column's snapshot as one value), a schema's
  `landing` as „BIDW.raw_erp“, `dialect` by `enums:dialect`, a table's `holdsOrg` by
  `enums:elementKind`, `database`/`dialect`/`landing` labelled as the element details
  (`explore.element.fact.*`); a schema's `database`/`dialect`/`landing`, a table's `dbt` and a
  column's `datatype` are Expert-only (`shownFields`/`isTechnicalField` in `proposal-review.ts`:
  the review page's `ElementBlock` and `ElementChangeList`'s field lines filter them, added
  snapshots as changes; a block left without lines keeps its header and chip); at most 100
  blocks.
  Added elements with optional `addedElements` snapshots use those same field
  rows, as additions: roles/counts/usage purposes, local tools, interface endpoints/data/trigger
  and data leadership/maintenance/attributes become readable without loading the proposed model.
  Text/properties resembling keys remain literal; only actual references/enum fields are resolved.
  Key-Users see diagram presence instead of file paths, lanes by role (else the plain lane label)
  and the unnamed-step fallback;
  Experts retain paths/IDs. Step-name lookups require an own string property, including prototype
  names used as legitimate BPMN IDs. Explicit omission notes disclose bounded snapshots; older
  responses without the carrier keep existing headers. The upload preview shows the same
  snapshots (`UploadPreview.addedElements`): `ElementChangeList`'s `added` puts one
  block per added element with fields before the changed elements' blocks (`addedFieldChange`
  of field-row.tsx, `FieldRow` with `added`; at most 24, then the omission note), with the
  review's two omission notes.
  Diagnosen ("Prüfergebnis" for Key-Users): the delta with new-error, "neu" and
  "behoben" chips; a table (the save dialog's `DeltaTable`, Expert with code and `file:line`;
  `deltaSourceRefs`, when `compared` is `head` or `merged` the `file:line` is a
  `SourceLink` to the editor at the commit of its side, a new finding's "to" commit (the proposal
  head, the merge commit) and a fixed one's `from`; for `merge` plain Plex Mono text, as the merge
  result has no ref; the save dialog keeps plain text), Key-Users finding cards. Dateien (Expert only): change chips and "Im Editor
  öffnen" at `viewsRef`, after a merge at the recorded merge commit, where the file exists (not
  for deleted files; the company-view link keeps the archived head). Names come from the
  review's `names`, `parents` and `steps`, then the ref's model; names, anchors and the diagram
  readers use the immutable `proposal.head` also while the proposal is open, so a merge or a
  withdrawal never refetches the deleted branch's model.
- **"Änderungen anzeigen"** (Dateien): a secondary action per file opens
  `ProposalFileDiff` (`proposal-file-diff.tsx`), the read-only text comparison of the file (see
  Editor, "Diff editor"), also for comments and formatting no model diff shows. It reads only
  that path at two immutable commits (`workspaceFileQuery`), the range by `compared`
  (`fileComparison`): `merge` compares `mergeBase` → `head` (the simulated merge result has no
  ref), `head` compares `review.from` → `head`, `merged` compares `review.from` → the merge
  event's commit; missing merge metadata disables the action rather than inventing a commit.
  For `merge` the paths come from `ProposalReview.textFiles` (the raw `mergeBase` → `head` paths,
  since `files` describes the simulated merge, where git may have moved a file the target
  renamed); a response without `textFiles` (an older server) disables the action with
  `compareUnavailable`. An added or deleted side is empty text and is never requested; a failed
  read is an error (`compareError`), never an empty file; a document's text the server cannot read
  (`file_not_found` for a `.md` the review lists: not UTF-8, above 1 MB) is named by its version
  (`compareUnreadable`), without asking to try again. A `.bpmn` opens as XML only through
  this action. The dialog keeps its path and commits until it closes; no write, draft, working
  copy or language server is involved. Tests: `test/proposal-file-diff.test.tsx` (the ranges,
  which sides are read, absent sides, errors, literal text, the textarea fallback, focus, no
  write).
- **Side column (384px):** Übernahme (Expert only; `mergeCheck(review)`: `ready`, `conflict` with
  the files and their `CONFLICT_LABELS`, `errors`, `targetGone`, `closed` with the merge commit),
  then Verlauf (every `ProposalEvent` in words, Expert with the commit).
- **„Geänderte Dokumente“** (`documentChanges` slot, first in the main column): [Reviewing documents](reviewing-documents.md).
- **Slots** (`ProposalReviewSlots`, all optional; the route passes `PROPOSAL_REVIEW_SLOTS` of
  `review-slots.tsx`, where each story adds its own): `actions` (header, after the views link:
  web-proposal-actions, below), `notices` (the actions' note; the Rückfrage note, "main hat sich
  geändert"), `processChanges` ("Änderungen im Ablauf", web-proposal-review-bpmn),
  `elementActions` (the diff rows' comment buttons), `mergeActions` ("Aktualisieren"),
  `conversation` (Gespräch, web-proposal-comments), `closedActions` (a line in the closing note). `PROPOSAL_REVIEW_SLOTS` spreads
  `conversationSlots` (`notices`, `elementActions`, `conversation`; see the Gespräch below) and adds
  `actions` (see the actions below), `mergeActions` (see the refresh below) and `processChanges`
  (Änderungen im Ablauf, below) and `closedActions` (`RedactLine`, below); its `notices` renders
  the actions' note, the refresh's stale note and the Rückfrage note, in that order.
- **Schwärzen** (`closedActions` slot): admins
  (`canRedact`) on a merged, declined or withdrawn proposal get a 12px `text-muted` line in the
  closing note, the Gespräch's delete look: "Personenbezogene Daten schwärzen: Titel ·
  Beschreibung · Begründung" (`redactableFields`: the title, a description that is not empty, a
  `declined` reason; each only until redacted; no line once none is left). A link (aria "Titel
  schwärzen") turns the line into "Titel schwärzen? Der Text wird für alle ersetzt und lässt sich
  nicht zurückholen. Commit-Nachrichten in git bleiben. Schwärzen · Abbrechen";
  "Schwärzen" sends `redactProposal` with that one field, a failure says why
  (`redactErrorKey`) and keeps the question, and every proposal query but the review reloads
  (the question stays until then). The focus: "Schwärzen" when the question opens, its text's
  link after "Abbrechen", after a redaction the first text left once the detail no longer offers
  the redacted one, else the closing note (`data-closed-note`, `tabIndex -1`).
  Redacted texts (`isRedacted`, the summary's `redacted`) never show `PROPOSAL_REDACTED_TEXT`:
  "Titel geschwärzt" in the header, the list and Meine Vorschläge, "Beschreibung geschwärzt." in
  `text-3`, "**Abgelehnt.** <Name>. Die Begründung ist geschwärzt." in the closing note and
  "<Name> hat den Vorschlag abgelehnt (Begründung geschwärzt)" in the Verlauf.
- **Änderungen im Ablauf** (`processChanges` slot, ProcessReview design):
  `ProcessChangesSlot` renders one panel per process `reviewedProcesses(review, model)` returns:
  the processes of the "to" side's model (`useCompiled(viewsRef(proposal))`) with a `bpmn` whose
  `.bpmn` the review's `files` add or modify, or whose step links (`system`, `manual`, `reads`,
  `writes`, `via`, `performer`, `calls`, or a whole step) or lane roles (`lanes.<id>.performer`, or a whole
  lane mapping) its `diff` changes (a link-only save writes only the `.c4v`, ADR-0025); a
  deleted `.bpmn` and a step's name (filled from the BPMN) are not. The "to" `.bpmn` is read at
  the compiled commit, the "from" one at `review.from` (only when modified), both parsed with
  `parseBpmn` (`bpmnDocumentQuery` in `views/compiled.ts`, TanStack Query
  `["file", commit, path, "bpmn-document"]`, shared with the roles note's lane names).
  `processChanges(before, after, changed, fileChanged)`: `diffBpmn` of both sides for the tasks
  (`BpmnFlowNode.task`) added, removed, renamed, retyped (a task on either side, also a task
  made a gateway; only the chip "Typ geändert", no line) and moved and the lanes renamed and
  removed; the model diff for the relinked tasks, as `ChangeWord`s ("liest jetzt auch …")
  and `relinkedLanes`, the lanes of both diagrams whose role changed (by id, the performer
  now or none; a lane the "to" diagram dropped is under `removedLanes` only, a new lane only "neu"
  in `others`; no mark on the diagram, counted in "neu verknüpft"); a new task is only "neu", no
  earlier diagram makes every task and lane new;
  `flows` lists the sequence flows drawn, deleted or reconnected (`ChangedFlow`, with their ends,
  from `changedFlows` in process-edit/diagram-names.ts) and `others` the events, gateways (no task
  on either side) and new lanes that changed, each with its `OtherChange`s (named; both
  empty without an earlier diagram), `messageFlows` the message flows between pools
  drawn, deleted or reconnected (`changedMessageFlows`, `diffBpmn`'s `messageFlows`, an end
  is a flow node or a pool, `FlowEnd.pool`; empty without an earlier diagram); `layoutOnly` only
  when nothing but the diagram interchange changed (a message flow is a reachability edge, spec
  §13, so never layout). The
  panel: "Änderungen im Ablauf" (with several processes "…: <Name>"), the hint "Vorgeschlagenes
  Diagramm gegenüber <Ziel>, nur lesen", neutral count chips ("1 neu", "1 umbenannt", "1 Typ
  geändert", "1 verschoben", "1 neu verknüpft", "1 entfernt"), the read-only `BpmnView` with
  `changes` (against the target), the journey's badges and findings from the "to" side
  (`reviewTasks`), `diagramClassName basis-[412px]`, and as `details` the lines "Entfernt: <Aufgabe>
  (<Lane>) · Verknüpfung mit … entfernt; Lane …" and "Umbenannt: … · Verschoben: … · Neu verknüpft:
  …" (the tasks, then "Lane <Name>, Rolle jetzt <Rolle>" or "Lane <Name>, keine Rolle mehr"; a
  lane without a name, `LaneRef` without `name`, is "Unbenannte Lane" outside Expert mode and its
  BPMN id only in Expert mode, also where a task or node moved from or to it), then one sentence each for `flows` ("Die Verbindungen im Ablauf haben sich geändert (n):
  A → B, C → D (neu)", the save dialog's `flowsSentence`), `messageFlows` ("Die Nachrichtenflüsse
  zwischen den Pools haben sich geändert (n): Bestellen → Lager (neu)", `messageFlowsSentence`,
  `data-changes="messageFlows"`; a pool by its name, unnamed "Unbenannter Pool") and `others` ("Weitere Elemente im
  Diagramm haben sich geändert (n): Ende (Endereignis → Zwischenereignis), Lane Versand (neu)",
  `otherText`; at most `NAMED_LIMIT` (5) names, then "und n weitere"; an unnamed event or
  gateway by its type, the modeler's `bpmn.modeler.element.*` label), or the save dialog's "Nur
  die Anordnung …" for `layoutOnly` (Expert adds the BPMN ids in Plex Mono to the groups,
  and to every name in the two sentences, each name goes through `idMarks(technical)`'s
  `write` as a marker that `render` turns into the name and its id in `font-mono text-xs
  text-text-muted`, only the id for an end without a flow node, the cut-off unchanged; names via
  `diagnosticLabels`, Expert DSL paths).
  Nothing renders while the model loads or when no process changes; a `.bpmn` that does not load or
  parse shows `proposals.review.process.error`. Texts: `proposals.review.process.*`, the link words
  reuse `processEdit.saveDialog.*`. `test/proposal-review-bpmn.test.tsx` (BpmnView stubbed; in
  `web-mocking`) covers the rules and the page.
- **Not yet:** the diagnostics "Alle · n" switch (the review carries only the delta) and field
  lines of added elements (the diff lists added keys without fields).
