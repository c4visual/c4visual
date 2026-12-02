# Prüfung: the tabs and Lokale Elemente

- **Tabs** (`review-tabs.tsx`, `ReviewTabs`): under the page header of both tabs, the segmented
  control "Vorschläge · n | Lokale Elemente · n" (legend "Prüfung"). Each tab is its own route
  (`/r/$ref/review`, `/r/$ref/review/local`); switching drops the other tab's filters. A tab
  counts what it shows when opened: Vorschläge the list's total under the current filters (the
  server's `totals`; on the local tab: under the audience's defaults,
  `listFilters({}, audience)`, the same query the list runs); Lokale Elemente every C4V-LOC-001
  element of the ref (`localReviewCount`), whatever the department filter. A count still loading
  shows the name alone.
- **`/r/$ref/review/local`** (`local-elements-page.tsx`, LocalElements design): the panel "Lokale
  Elemente" with the warning chip of the shown count, the hint and the Abteilung select (the
  departments that have local elements; `?department=`, invalid values dropped). Data: the ref's
  `useCompiled` only. `localReviewQueue(model, diagnostics, locale)` takes every C4V-LOC-001
  target the model has, grouped by the finding's `department` param (else the provenance), groups
  by department name, elements by name, then key. Per element: "Genutzt von" (departments, roles
  and actors whose `uses` name it or one of its parts; roles with their `count`: "Einkäufer/in
  (6)"; "–" for none), "Verweise" (every other element whose fields hold its key or a part's key,
  its own parts and provenance not counted, its fields too (`ownerOf`: a field's object; they
  live in the `field:` namespace, so the key text alone does not show it), a field of another
  object that references it counted: "2 · Rolle, Schnittstelle", the kinds by their
  `enums:elementKind` label in collation order; "0"), the kind line (`proposals.local.kind.*`, a
  system's category, an interface's endpoints and protocol, the description), the C4V-LOC-002
  hint "ähnelt <Name>" (warning chip, every mode) and, in Expert mode only, the key (Plex Mono)
  and "Befunde": one code chip per code, toned by severity, the message as `title`. The name
  links to `/r/$ref/e/$key`.
- **Actions:** "In den Katalog übernehmen" and "Vorhandenem Element zuordnen" only in Expert mode
  and for experts and admins (`canReviewLocal(role)`); Key-User and Management mode, keyusers and
  viewers see none (invariant 8: the server decides anyway). The route passes
  `LocalElementsPage`'s `actions` (`LocalElementActions(item, { model, queue, commit })`) from
  `useLocalReviewActions(ref)`: both buttons, disabled with one "nur auf main, Szenarien und
  Vorschlägen" (`proposals.local.action.readOnly`) where an Expert does not commit
  (`editSubmitModes`), and the dialog that is open. Without `actions` the rows have none.
- **Hängt an:** with the actions, a local element that refers to another one (an interface on a
  local system) carries the 12px note "Hängt an Lieferantenbewertung.xlsx (lokal): Übernehmen
  bietet das System mit an." (`relatedLocals(queue, item).requires`: what it refers to, also
  through a field's `references`, and what those refer to in turn).
- **Empty:** "Keine lokalen Elemente" and what they are; with a department filter "<Abteilung> hat
  keine lokalen Elemente." and "Filter zurücksetzen". The Architektur overview's "Zu prüfen"
  heading links here.
- **Promote dialog** (`promote-local-dialog.tsx`, 680px, the design's left dialog): it keeps the
  row's element and the compile it was opened on (the route owns it: after the commit the element
  leaves the list, the dialog still shows "Gespeichert"). Header: the title and "<Name> wird ein
  System im Katalog. Verweise anderer Abteilungen werden umgeschrieben; <Abteilung> verweist
  weiter darauf." (per kind). Body: the gate ("Geprüft gegen main, Stand 9b31e07" and the
  errors chip of `editPreviewText`; "Vorschau wird berechnet …" while pending); **Zieldatei**
  (the catalog files the model shows, the kind's default preselected as the planner picks it,
  `defaultCatalogFile`; "Neue Katalogdatei …" opens a path field, only a `catalog/**/*.c4v` is
  sent) and **ID im Katalog** (the local id, or `<id>_2` when the catalog has it, with "Frei.
  <id> ist im Katalog schon vergeben." only while the local's own id is taken there; an id the
  model shows as taken, no identifier or a reserved word of the language (`DSL_RESERVED_WORDS`,
  "<id> ist ein reserviertes Wort der Sprache und keine gültige ID.") is marked and not sent; the
  planner's `id_taken` comes back as its note and marks the field);
  SCHLÜSSEL (`old → new` per `renamedKeys` of the preview, parts included; the Renamed-Key note
  and "Eigentümer wird Einkauf (fehlte bisher)." when the declaration has no `owner`,
  `declaresOwner` on the file's text, "Eigentümer bleibt …" otherwise); the related locals
  (`relatedLocals`): "Lokale Elemente, auf die es verweist" (transitively, the leading system of
  the master data an interface carries too; checked: the catalog must not refer to locals, else
  `depends_on_local`), "Lokale Elemente, die darauf verweisen" (unchecked:
  "Sonst bleibt die Schnittstelle lokal und verweist auf das Katalog-System.") and "Lokale
  Elemente, die diese brauchen" (`needed`: what a dependent refers to besides the element, such
  as the other local system of an interface, transitively; unchecked). Checking a box checks
  every related local it refers to, unchecking one unchecks every checked local that refers to
  it (`toggleAlong`), so a checked local never misses one it needs; Dateien (the
  plan's files); "Diagnosen · 1 behoben" (`DeltaTable`). The batch (`promoteOperations`): the
  required locals, then the element with file and id, then the dependents and the locals they
  need (their own id, or a free one; the planner's file); among the required and among the others each after the
  ones it refers to (`relatedLocals(…).refersTo`), since the engine plans the batch one
  operation at a time on what the ones before left (else `depends_on_local`). Footer "Abbrechen" / "Übernehmen": `commitEdits` with the
  preview's `planHash` through `useEditSubmit` (origin `review` and one `C4visual-Renamed-Key`
  trailer per renamed key are the server's; on a proposal ref the commit is appended to the
  proposal); disabled with "Erst nach der Vorschau" / "Erst den Fehler beheben". Refusals of
  the preview or the commit as a neutral note (`editProblemText`, Expert labels); `ref_changed`
  shows the new preview; "Erneut versuchen" sends a failed commit again (its `expectedHead`
  refuses a second commit after a lost answer), fetches a failed preview again, and for a
  failed proposal first looks for the one a lost create may have made (`review-resend.ts`,
  `useReviewRetry`: the user's open `review` proposals on the target with the same title, base
  and operations, made after the first attempt): found, it shows it as sent; else it sends again;
  the lookup failing, nothing is sent. Closing after the element left the list (its
  row and the button that opened it are gone) puts the focus on the heading "Lokale Elemente"
  (`LOCAL_HEADING`, `tabIndex={-1}`; `onCloseAutoFocus` from `useLocalReviewActions`), not on
  `<body>`; the map dialog does the same. On `main` and scenarios (`editSubmitModes`' alternative `propose`)
  also VORSCHLAG and "Als Vorschlag senden", as in the map dialog (below).
- **Map dialog** (`map-local-dialog.tsx`, 600px, the design's right dialog): kept on what it
  was opened on, like the promote dialog. Header: the title and "<Name> wird durch ein Element des
  Katalogs ersetzt; die lokale Deklaration entfällt." Body: **Ziel** (`mapTargets`: the top-level
  catalog elements of the local's kind, the planner's `wrong_kind` otherwise, by name, "MES ·
  mes"; the C4V-LOC-002 candidate preselected when it is one of them, `initialMapTarget`, with
  "Vorgeschlagen, weil der Name ähnlich ist (C4V-LOC-002). Nur Elemente derselben Art."; without
  one "Element wählen …" and no preview); "Verweise, die umgeschrieben werden · <n>"
  (`rewrittenReferences`: one row per field of the queue's `references` that names the local,
  200px "Rolle Fertigungsplaner/in · uses", then `schichtplan → mes` with
  `localReferenceText`, "MES steht dort schon; es wird nur einmal geführt." where the list names
  the target already, a reference to a part in the error tone: the planner refuses it,
  `part_references`); SCHLÜSSEL (`local → target`, the preview's `renamedKeys`); "Vorschau wird
  berechnet …"; Dateien; Diagnosen (`DeltaTable`); a refusal of the planner in the map's own
  words (`proposals.local.map.refusal.<reason>` for `not_found`, `not_department_owned`,
  `wrong_kind`, `part_references`, `shadowed_reference`, `duplicate_declaration`; a
  `shadowed_reference` whose `element` is a field, a hop or `unit` that would reach another field
  after the map, as `shadowed_field`; other problems through `editProblemText`); the neutral note on when a map is impossible. Footer "Abbrechen" /
  "Zuordnen": `commitEdits` with the preview's `planHash` (origin `review` and the
  `C4visual-Renamed-Key: local -> target` trailer are the server's; appended on a proposal ref),
  disabled with "Erst nach der Vorschau" / "Erst den Fehler beheben".
- **"Als Vorschlag senden" in both dialogs** (`review-submit.tsx`): on `main` and scenarios,
  where `editSubmitModes` offers the alternative `propose`, a section VORSCHLAG under Diagnosen
  (once there is a preview) with "Titel des Vorschlags" (suggested from the preview's summaries in
  names, not ids, `reviewProposalTitle`: "Lieferantenbewertung.xlsx in den Katalog übernehmen";
  editable, at most 120 characters, "Für „Als Vorschlag senden“ · …") and the secondary
  "Als Vorschlag senden" left of the primary. It sends `createProposal` from the previewed
  operations (`source: "operations"`, `operationsProposalRequest`; the server re-plans on the
  target's head and sets origin `review`, `editOrigin`). `reviewBlockers`: both buttons wait for
  the preview and the gate; the proposal also for a `ProposalTitle` ("Erst einen Titel
  eingeben", while "Übernehmen" / "Zuordnen" stay enabled); one 12px reason line. The sent state
  (`ReviewSent`): "Vorschlag gesendet", "#14 „…“ wartet auf die Prüfung. main bleibt bis zur
  Übernahme unverändert.", "Schließen" / "Vorschlag öffnen"; the element stays in the list. On a
  proposal ref neither is shown: the commit adds to that proposal.
- Texts: `proposals.tabs.*` and `proposals.local.*` (the proposal of both dialogs:
  `proposals.local.proposal.*`) of `ui.json`; the warning chip reuses
  `review.diagnostics.count.warning`.
