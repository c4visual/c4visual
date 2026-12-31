# Editor

### The editor page

`/r/$ref/editor` (`features/editor/editor-page.tsx`): page header (eyebrow "Architektur · Editor",
the loaded commit and the unsaved count; „Vollbild“ first, "Verwerfen" when editable, then the
`Strg S` hint and "Speichern" when `canSave`), the read-only note, then the file tree (232px) beside the editor panel
(tabs, path row, Monaco, status row: the open file's findings with ↑ ↓, line, column, language, LF,
UTF-8 and the Ctrl+M hint; "Findings in the status row" below). Texts:
the `editor` section of `ui.json`. The language client ("Language client" below) feeds
Monaco from the working-copy worker's language server. Beside the editor panel the live preview
(384px) and below both the diagnostics panel ("Live preview and diagnostics panel" below).
How the panels sit at a medium or narrow width: "Layout by the content's width" below;
in full screen: "Full screen" below.
Under the tabs the path row names the declaration at the cursor (`system erp`, the keyword and
the DSL path), as the designs' breadcrumb does.

- **Access** (`editorAccess(role, ref)`): every role opens it; experts and admins edit `main`,
  `scenario/*` and proposal refs (`EditableRef`); viewers and keyusers read (role first), and so
  does everyone on a snapshot or a commit id. The note says why, with one action: keyusers "Zu Mein
  Bereich", snapshots and commit ids "Zu main wechseln", viewers none; a tag says
  `readOnly.snapshot`, a commit id `readOnly.commit` ("fester Stand (Commit)": tags are snapshots,
  ADR-0004). The server decides anyway.
- **Data:** `workspaceQuery(ref)` (`GET …/workspace`, under `refQueryKey`) loads the files. An
  empty `main` (`commit: null`) shows "noch keine Dateien". Only a first load that fails replaces
  the panel ("Die Dateien konnten nicht geladen werden.", or the ref's `notFound`): a refetch that
  fails (offline after a sleep, a server restart during a save's refetch) keeps the loaded files,
  the working copy and Monaco's models, and a note (`RefetchNote`, `editor.state.refetchFailed`)
  offers "Erneut versuchen" (the query's `refetch`). The base side of the save gate and the
  diagnostics panel (`useBaseSide`) counts as failed only without data, too. The page stays
  mounted across a ref switch: the save dialog's working copy, the comparisons
  („Im Vergleich bearbeiten“) and the last status are the ref left's and end with the switch.
- **Documents** (`.md`, ADR-0049; `store-documents.ts`, `document-text.ts`): the workspace lists them with
  their content ids and without their texts. The store keeps them beside the files (`documents`,
  `baseDocuments`; both absent when the server sent no list, then `.md` paths stay refused), and the
  tree, the tabs, the paths and the folder moves take both (`filePaths`, `hasFile`). A text loads when
  its file opens (`useDocumentText`, the file route at the loaded commit); until then `CodeEditor` stays
  mounted without a path and `inert` (`EditorSession.showNothing`: the file shown before takes no key) under a note (loading, failed with „Erneut versuchen“, not UTF-8, above 1 MiB), so
  its undo history and language server go on. **No text is ever made up:** a document without a loaded
  text has none, never an empty one; "changed" compares content ids (`comparable`, the server's
  `documentMark`), and `fileChanges` throws rather than sending a change without its text. So a move
  loads every text first, all or nothing (`withDocumentTexts`; the dialog says it waits, or that it
  failed), and an unreadable one can be deleted or replaced, not moved (`unreadable`). The base keeps the
  loaded texts too, so a discard has them at once, as for a `.c4v`. Only a document deleted unopened and
  discarded while its save runs has none: `committedStore` then takes it as the
  commit has it. Plain text, as
  `.bpmn`: a line ending of a lone CR becomes LF when the file is edited (Monaco knows LF and CRLF).
- **Working-copy store** (`working-copy-store.ts`, pure): the one place of unsaved work.
  `WorkingCopyStore { ref, base, baseFiles, files, moves, renamedKeys, newFiles? }`: the loaded
  commit and its files, every current file (sorted by path), the moves (loaded path → current
  path), the keys a rename refactoring renamed, and the new files by an id of their own
  (`newFiles`: `<created path>#<n>` → current path, `""` once deleted, an id never given twice; set
  by `createFile`, and by `withNewFileIds` for the new files of a restored draft or reload stash
  (`withChanges`) and of an update (`rebaseStore`), so before any save starts; for
  `committedStore` only, no save sends them). `createWorkingCopyStore`, `editFile`, `createFile` and
  `moveFile` (`StoreEdit`: the new store or a `PathProblem`), `deleteFile`; for a folder
  `folderFiles`, `checkFolderPath` (every file's new path `to/…` through `checkPath` against the
  working copy without the folder's files; the first problem with its file, `FolderProblem`),
  `moveFolder` (`FolderEdit`: the store as one `moveFile` per file, recorded at once, and the
  `moved` pairs for the tabs) and `deleteFolder` (one `deleteFile` per file); `recordRenamedKeys`
  (chains join, a rename back drops out; for the language client's F2),
  `pruneRenamedKeys` (after a compile of the current files: a rename whose old key is declared
  again, undone, typed back or never applied, drops out, and one whose new key is gone while every
  file parses, and a part's rename with its owner's, which the server's `renamedKeysProblem` would
  refuse alone; the page's `usePrunedRenamedKeys`), `discardChanges`.
  What the save sends: `fileChanges` (ADR-0021 `FileChanges`: upserts of new and changed
  files, moved files at their new path; deletes of gone loaded paths), `recordedMoves` as the
  bodies' `movedPaths` (ADR-0021 update 2026-11-12: the store's `moves` that are moves of
  `fileChanges` as the server's `movedPathsProblem` checks them, so a move whose loaded path holds
  a file again stays out; left out when none), `movedPaths` for the gate's `diagnosticsDelta`
  (`withMovedPaths(recordedMoves, movedPathsOf(fileChanges))`, the server's merge: the recorded
  moves, also of a moved and edited file, and a deleted loaded path paired with a new path of
  identical text, recorded as a move or not) and `renamedKeys` (the save dialog sends `withCommitRenames` of `save.ts`: only pairs whose old
  key the loaded commit declares, since an F2 rename of an element the working copy created renames
  nothing of the commit and the server refuses it as `from-not-declared`); `changedFiles` (`modified` / `added` / `deleted` / `moved`, a move
  once) is the save dialog's DATEIEN list and the subtitle's count. The page's hook
  `useWorkingCopyStore` follows a new commit of the ref only while nothing is unsaved (also right
  after Verwerfen); with unsaved work the new commit is `upstream`, for the rebase dialog (below). A commit the store moved away from (saved over, updated from) is not followed or
  upstream while the ref's refetch catches up (`left`, per ref), so the answer still cached right
  after a save offers nothing. Once the head was seen at the store's base, or a save was refused
  because the ref is at such a commit (`SaveDialog`'s `onRefChanged` with the `actual` the server
  named; none named forgets nothing), a head there is a real move (a proposal branch set back by
  a force push, a restored backup) and is followed or offered like any other, as the process
  editor does with `ownCommit`;
  `useWorkingCopyFeed` hands `baseFiles` to `useWorkingCopy`
  (`features/working-copy`, below) and every store change as
  `workingCopyChange(worker files, store files)`, so a reloaded worker (StrictMode, a crash)
  catches up.
- **Save** (ADR-0021; `save.ts` pure, `save-dialog.tsx`): "Speichern" (primary, after
  "Verwerfen", with the Plex Mono `Strg S` hint before it and `aria-keyshortcuts`) and Ctrl+S open
  "Änderungen speichern" with the working copy as it is then. Both only when `saveTarget(role,
  ref, refs)` names where the save writes (`canSave`: the role of `commitChanges`, expert or
  admin, on an `EditableRef`): a `branch` (`main`, `scenario/*`: `commitChanges`) or a
  `proposal` (`commitToProposal` on its number, `RefInfo.proposal` from the ref list or
  the `<n>` of `proposal/<n>`; a pushed slug without a registered number saves nothing). The
  button is disabled (and Ctrl+S does nothing) while `fileChanges` is empty (`hasFileChanges`).
  - **Dialog** (800px, the design's look): description "one commit on <ref>", "Geprüft gegen <ref>,
    Stand <commit>" with the gate's verdict as a chip ("Wird geprüft …" neutral, "Keine neuen
    Fehler" OK) or the error note naming the first new error; DATEIEN (`changedFiles`, a move with
    its loaded path); ÄNDERUNGEN AM MODELL (the model's `diff`: Neu / Entfernt /
    Geändert chips, at most 24 per group; in every audience mode a 13px field line per changed
    element, at most 3: `FieldLine` of `features/proposals/field-row.tsx`, the review's
    renderer, "<label>: <value> hinzugefügt" / "entfernt", "<label>: <old> → <new>", a whole
    step or lane by its label alone, nameless list items counted, "<label> in neuer
    Reihenfolge"; field names translated, values and steps by name, named from the working copy,
    else the loaded commit, lanes by their role and nameless steps as "Unbenannter Schritt";
   Expert mode with DSL paths, enum keywords, step and lane ids in Plex Mono; the
    value scales the save changes as the group "Werteskalen", each a chip and a `ScaleLine`);
    DIAGNOSEN with "n neu · m behoben" (after `compile_errors`, the server's errors; new rows in
    their severity colour with a neutral "neu" chip, fixed ones in `text-3` with an OK "behoben";
    at most 50 rows; `DeltaTable` of `features/diagnostics/delta-table.tsx`, shared with the
    proposal review page); the optional message; "Abbrechen", "Als Vorschlag speichern"
    (secondary, only on a branch with a commit: `canPropose`) and "Speichern". On a proposal ref
    the description is "one commit on Vorschlag #<n>".
  - **The gate on the client** (`saveCheck`): the loaded commit's compile from the server
    (`compiledQuery(<commit id>)`, immutable; `EMPTY_SIDE` on an empty `main`) against the working
    copy's newest compile (only once it is the compile of the dialog's files and version):
    `diff` and `diagnosticsDelta`, both with the store's `renamedKeys` (an F2 rename is one changed
    element with a `key` change), the delta also with `movedPaths` (the server's merge of
    the recorded moves and `movedPathsOf`, so a moved and edited file keeps its inherited
    findings, and a delete plus a new file with the same text is a move here too),
    `introducesErrors`.
    While it checks or refuses, "Speichern" and "Als Vorschlag speichern" are disabled (the gate
    covers proposals too, ADR-0021). When the browser cannot check (the base
    compile or the working copy's compile failed) a neutral note says so and the server decides.
  - **Commit** (`saveRequest`): `commitChanges` with `expectedParent` = the loaded commit,
    `fileChanges`, origin `editor`, `renamedKeys` when any, the trimmed message when any. On 201
    the store becomes `committedStore` (the saved files are the loaded ones at the new commit;
    later edits stay unsaved, and so do the moves and renamed keys recorded after the submit,
    against the new commit: a later move from the file's saved path, also of a new file the save
    added (found by its id in `newFiles`, so a file created, deleted or moved at the same path
    before or after does not count for it), a later rename of a saved key from its new key, a
    move or rename back as one from the saved path or key), the dialog
    closes, a polite status says "Gespeichert: … steht jetzt auf …", and `refQueryKey(ref)` and
    `refsQuery` are invalidated.
    On a proposal ref (`proposalCommitRequest`): `commitToProposal` with `expectedHead` = the
    loaded head, `fileChanges`, origin `editor`, `renamedKeys` when any, the message when any; on
    200 the same, at the answer's `head`, plus `PROPOSALS_QUERY_KEY`.
  - **Als Vorschlag speichern** (ADR-0023; `createProposalRequest`): `createProposal` against
    the loaded branch with `baseCommit` = the loaded commit, `fileChanges`, origin `editor`,
    `renamedKeys` when any (the server's gate maps through them as the dialog did), the
    message as commit message. The Editor design draws no title field: the title is the message on
    one line (`proposalTitle`, cut to 120 code units with "…", the whole message then also the
    description), else `editor.save.proposalTitle` ("Änderung an <path>", "Änderungen an n
    Dateien"). On 201 `refsQuery` and `PROPOSALS_QUERY_KEY` are invalidated, the working copy is
    discarded (the work is in the proposal; the loaded branch is unchanged) and the proposal's
    review page opens (`/r/$ref/review/proposals/$number`).
  - **A late answer**: "Abbrechen" stays enabled while a save is pending, and the request
    goes on after the dialog closed. Its answer comes with the working copy as it was sent
    (`onSaved` and `onProposed` get the dialog's store) and the page compares it with its own store
    then: an answer for another ref or base commit (`answersStore`: switched ref, rebased since)
    changes nothing; a commit becomes `committedStore` (later edits stay unsaved); a proposal with a
    working copy that changed since (`changedSince`: a text, a new, deleted or moved file) keeps the
    store and its draft, stays on the editor (the leave guard stays armed), and shows the neutral
    note "**Vorschlag #<n> angelegt.** Was Sie danach geändert haben, ist nicht darin. …"
    (`editor.save.proposedKept.*`) with "Vorschlag öffnen" (the review page) until the next save
    answer or "Verwerfen"; unchanged, it behaves as above. The dialog's mutations have the key
    `editorSaveKey(ref, kind)`: a dialog opened again while one is pending sees it
    (`useIsMutating`), shows "Wird gespeichert …" / "Vorschlag wird angelegt …" and keeps both save
    buttons off, so the same working copy is never sent twice.
  - **Errors** (`saveProblem` → `editor.save.errors.*`): `ref_changed` keeps the work, refetches the
    ref (the store keeps its unsaved work while it differs from the loaded commit) and keeps
    "Speichern" off in that dialog; once the new head arrives the rebase dialog replaces it.
    `compile_errors` (the server's gate) also keeps it off; DIAGNOSEN then lists the server's
    `details.introduced` in place of the browser's new errors, with the browser's new warnings and
    infos and its fixed findings when its check ran, also when the browser could not check
    (`shownDelta`); `forbidden` per `details.reason` (in the upload dialog's words, its
    token-scope and department texts as they are; role, onto a proposal ref the author-or-reviewer
    rule, ref, path, transport their own; the missing scope by `scope.<name>`,
    `saveProblemParams`; no reason: `forbidden`), `ref_not_found`,
    `invalid_changes` per `details.reason` (`not-unicode`: `notUnicode` with the path;
    `invalid-renamed-key`, the server refused a pair of `renamedKeys` as no genuine rename,
    named `{{from}} → {{to}}`; `invalidMovedPath` for `invalid-moved-path`, with the path;
    `renamedKeyTaken` when its `check` is `to-declared-before`, a
    deletion and a rename onto the deleted key in one save, which the text says to save in two
    steps), 413 per limit (or without details: Fastify's body limit), `network_error`, anything
    else `failed`. On a proposal ref `proposal_changed` is
    `ref_changed` (same text and reload), `proposal_not_found` and `proposal_not_open` have texts,
    and a gone head commit (404 `proposal_head_missing`) says `HEAD_MISSING_KEY` of
    `features/proposals/proposal-text.ts` with no reload or rebase: an admin must restore the
    backup.
- **Rebase** (`rebase.ts` pure, `rebase-dialog.tsx`; Editor designs, "Stand geändert"):
  when the ref has a newer head than the working copy's base while something is unsaved (a
  refetch, or a save refused with `ref_changed`), "<ref> wurde inzwischen geändert" (520px) opens,
  once per new head. File level only, nothing is merged inside a file. `planRebase(store,
  upstream)` compares each path three ways (loaded commit, working copy, new head): changed on
  one side only is `mine` ("nur bei Ihnen geändert", bleibt) or `theirs` ("nur in <ref>
  geändert", wird übernommen); changed on both sides to different texts is a `conflict`; the
  same text on both sides is left out. A move is a delete plus a new file here. The dialog lists
  conflicts first (path in 600, a bordered box with the segmented control of `resolutionsFor`:
  "Meine Fassung | Fassung aus <ref> | Im Vergleich bearbeiten" and a 12px line saying what the
  choice does), then mine, then theirs; neutral chips only. "Im Vergleich bearbeiten" needs a
  text on both sides and is the default (`defaultResolution`); a `.bpmn` changed on both sides is
  a whole-file conflict even when its edits do not overlap, resolved by mine or theirs only
  (ADR-0025), and so is the text of a document (compared by content id, since most are not loaded),
  like a file deleted on one side: those start without a choice, and "Aktualisieren"
  stays disabled until each has one. The description names the new head and the loaded commit:
  once the ref list has the new head (`refHead`), who moved it and when (`MovedText`:
  "Sabine Krüger hat main um 10:42 auf … gesetzt", `RefInfo.author` and `committedAt`, the date
  too when not today, the time alone without an author name), before that "main steht
  jetzt auf …". The process editor's `ProcessRebaseDialog` shows the same sentence (its `head`).
  - **Abbrechen** changes nothing; the work stays editable on the old base, and "Speichern" and
    Ctrl+S open this dialog again instead of the save dialog until the update.
  - **Aktualisieren** (`rebaseStore`): the new head becomes `base` and `baseFiles`; each file
    takes the side that changed it, each conflict its resolution (an invalid or missing one keeps
    the working copy's text); moves stay recorded while they still hold; renamed keys stay
    (pruned after the next compile). The worker reloads on the new `baseFiles`, so the findings
    are recomputed. A polite status says "Aktualisiert: …".
  - **Comparison:** files resolved with "Im Vergleich bearbeiten" keep the working copy's text,
    open in tabs (the first one shown), and the surface shows them in Monaco's diff editor
    (`CodeEditor`'s `compare`, `EditorSession.compare`): the new head's text read-only on the
    left (a `c4visual-compare:` model: the language client never opens it, and its providers
    answer nothing for it), the file's own model on the right, still edited and checked; always
    side by side, and the revert arrow of a hunk (the toolbar between both sides) takes it over
    (see Editor, "Diff editor"; E2E, "Editor rebase spec"). The
    path row then says "Vergleich mit <commit>: links die Fassung aus <ref>, rechts Ihre
    Fassung" with "Vergleich schließen" (not on the designs). F12 into another file and F2's
    refusals work on the right side as in the plain editor: `bindLanguageFeatures` takes the
    session's `editors()` (the right side first while a comparison is open). Verwerfen and
    a save end every comparison.
- **Paths** (`checkPath`): a new file or a move target must be safe (`isSafeWorkspacePath` of
  `@c4visual/model`), a name Windows can check out (`notPortable`, `isPortableWorkspacePath`, no device name such as `con` or `aux.c4v`, none of `< > " | ? *`,
  no dot or space at the end of a part), a workspace file (`isWorkspaceFilePath` of
  `@c4visual/api-contract`: the save's `checkFileChanges` refuses anything else), not taken,
  neither a folder of an existing file nor below one, and no case twin of another file or folder
  of the working copy (`caseTwin`: `findCaseTwin`; the moved file itself does not count, so a
  rename may change only the letter case). The server refuses both again (`unsafe-path`). The dialogs check as typed and name the problem
  (`editor.fileDialog.problems.*`). A new `c4visual.json` starts as `{ "dslVersion": "0" }`
  and a new `.bpmn` as the process editor's template (`newDiagramTemplate`: one pool named after
  the file, the id `diagram_<name>` with every other character as `_`, `APP_VERSION` as exporter
  version), other files empty (`newFileContent`); on an empty `main` "Neue Datei"
  suggests `c4visual.json`, else the focused row's folder or `catalog/`.
- **File tree** (`file-tree.tsx` on `file-tree-model.ts`): an ARIA tree (WAI-ARIA tree view, flat
  rows with `aria-level`, `aria-setsize`, `aria-posinset`, `aria-expanded` on folders,
  `aria-selected` on files) of the working copy: `c4visual.json`, `catalog/`, `departments/` first,
  then the rest; below, folders before files. `catalog` and `departments` start open, and the
  open file's folders open. One row is in the tab order (roving tabindex). Markers never rely on
  colour alone, each is an `img` with a name: `●` "ungespeichert" on unsaved files and their
  folders; letter chips `F`/`W`/`H` (`E`/`W`/`I`) named "2 Warnungen", from the working copy's
  compile (`findingCounts`: folders sum their files; a finding without a file has no row), in
  diagram-ui's `SEVERITY_CHIP` colours as every severity chip (`test/severity-chips.test.tsx`
  scans the file tree with the views panel and the matrix); ignored
  files (`isIgnoredPath`, the engine's `classifyFile` rule without loading the engine) in
  `text-muted` with "ignoriert". A polite live region (`role="status"`, `sr-only`, not drawn)
  says the working copy's counts after a compile changed them ("Befunde der Arbeitskopie:
  2 Fehler, 1 Warnung", `editor.findings.*`; findings without a file count too). The header has
  "Dateiaktionen" (a menu for the open file:
  "Umbenennen oder verschieben" F2, "Löschen" Entf; not on the designs, drawn as the designs' 32px
  icon button; when the focused row is a folder, after a separator "Ordner <name> umbenennen oder
  verschieben" and "Ordner <name> löschen") and "Neue Datei"; both only when editable. A
  folder's rename is the "Umbenennen oder verschieben" dialog ("Der Ordner … bekommt einen neuen
  Pfad, mit den 2 Dateien darin.", the problems `editor.fileDialog.folderProblems.*` name the file);
  its delete is "Ordner löschen?", asking once, with the files it removes listed once (Plex Mono
  12px on `surface-subtle`, scrolling from 192px, focusable). Tabs of moved files follow, tabs of
  deleted ones close.
- **Tabs** (`editor-tabs.ts`, `file-tabs.tsx`): the open files in opening order; the shown one is
  the URL's `?file=` (the tree, a tab and a link navigate with `replace`). Renaming moves a tab,
  deleting closes it, Verwerfen moves a moved file's tab back and closes a new file's tab. The tab
  panel holds path row, Monaco and status row. Closing the last tab shows "Keine Datei geöffnet".
  × is mouse only (no button inside a tab); keyboard users press Delete on the tab, and the focus
  moves to a neighbour tab, after the last one to the file list's row (`onFocusLost`, as the file
  dialogs: the narrow layout's "Dateien" button when the list is closed). A tab's id is
  `fileTabId` (the path percent-encoded: a path may hold spaces, which would split the panel's
  `aria-labelledby`).
- **Surface:** `monaco/code-editor.tsx` is `React.lazy`, so Monaco loads when the editor first
  shows. `loadMonaco(locale)` loads once per page and keeps no failed load (a chunk that did not
  download): `CodeEditor` reports it (`onUnavailable`), the panel says
  "Der Editor konnte nicht geladen werden." (`editor.panel.failed`, `role="alert"`) with
  "Neu laden" (the language note's reload, which stashes the unsaved work), and a later mount
  tries again; `editor-session.ts` owns the editor and one model
  per file (`syncFiles`: an outside change, such as Verwerfen, is one undo step of its own, #1078; `open` keeps
  each file's view state and reveals `line`/`column`; with an `end` after it, it selects the range
  up to there and the cursor ends at the end, as VS Code's problems panel does; a new
  `reveal`, the location's history state from `useRevealRequest`, reveals again also when the URL
  did not change; with `focus`, set by `CodeEditor`'s `revealFocus` from `useRevealFocus`
  for a click of this page load, the shown editor takes the focus after the reveal, as in VS Code; the E2E `editor.spec.ts` checks a second click's selection and focus in the real Monaco). During a comparison the shown editor is the right side: it takes the reveal and the
  focus, and its cursor is the status row's. The plain editor and the right side hand the file's
  view over when one replaces the other (cursor, selection, scroll position, and the focus if the
  editor had it; laid out first with `layout()`, since a hidden Monaco has no size and would
  reveal onto its top edge): `compare` from the plain editor to the right side, and back when the
  comparison ends or `open` shows another file. So a click that leads into a compared file
  selects the range on its right side, and "Vergleich schließen" keeps the place. It takes
  the Monaco namespace as a parameter, so tests drive it with a fake. `.c4v` is the `c4visual`
  language; `c4visual.json` and `.bpmn` are plain text (no JSON or XML services and workers).
- **What is typed is never handed back** (#1074): each key goes to the working copy (`onEdit`), which React shows a moment later, on a slow computer many keys later. A text
  that comes back is then older than what stands in the editor. So every change of the working copy that nobody typed (loading, discard, a move, an update to a
  newer commit) marks its texts with an object of its own (`WorkingCopyStore.origins`, set by `setStore` through `withOrigins`), and `EditorSession.syncFiles` replaces a
  text only for a new mark. `onEdit` alone passes `"typed"`. It also names the mark of the text that was typed into: when a newer text has come in that very moment, the letters
  went into the old one, and `typedInto` leaves them out instead of taking the newer text back. Undo brings them back. Comparing texts is not enough: a discard may lead to one that was typed before.
- **Highlighting** (`monaco/c4v-highlighting.ts`): the generated Monarch grammar, post-processed:
  only declaration keywords get `keyword` (attribute keywords get `attribute`, text colour); the
  keywords that start a declaration and a statement (`system`, `role`, `site`, …) are a
  declaration where a name and then `"` or `{` follow on the line; `"""…"""` has a `textBlock`
  state, so text blocks span lines, as `string`. `test/editor-monaco.test.ts` derives both keyword
  lists from `packages/dsl/src/c4visual.langium`: a new declaration keyword fails it. Every symbol
  is `operator` (braces and parentheses too). This is the first pass: the language server's
  semantic tokens ("Semantic tokens" under "Language client") then colour every word
  by role, references by family.
- **Theme** (`monaco/theme.ts`): `monacoTheme(read, theme)` maps the design README's table
  (`MONACO_COLORS`, `MONACO_TOKEN_RULES`) from the computed `--c4v-*` values, `inherit: false`, so
  no colour of Monaco's own themes shows (bracket-pair colours are off: the editor option does not
  reach the models in Monaco 0.57, so `editor-session.ts` also turns them off on each model).
  A colour the table leaves out still gets Monaco's registry default (often its blue): a widget
  the editor gains (a new feature in `features.ts`) needs its colours in the table and in
  `MONACO_COLORS` (lists, quick input, find, rename and the reference peek have them; code
  in hovers). The other find matches, the find range and the Ctrl+G line, which Monaco
  registers as "must not be opaque", get a fixed alpha on the token in `MONACO_ALPHA` (`80`), and so does the overview ruler's mark of a find match (opaque, it hides the marks under
  it), after a check of each in the editor, light and dark.
  The comparison's line and text backgrounds have the flag too, and they stack: the text's lies
  over the line's, both over the selection and the indent guides. Each side takes one line colour
  at a low alpha for both, `accent-line` at `12` on the right and `connector` at `1c` on the
  left, never Monaco's green and red (unmapped, the line backgrounds were Monaco's). The
  alphas are as strong as comments allow with the product's tokens: `text-muted` keeps 4.5:1 on
  the stacked shade on `surface`, light and dark (Monaco writes a CSS alpha with two decimals, so
  `12` draws as 0.07). Two accepted limits, both about 4.1 to 4.4:1 instead of 4.5:1: the
  cursor's line or a selection under the shade takes a comment lower (4.2:1 in light), and so
  does a branded accent darker than the default on the right side in light, where `accent-line`
  is the configured colour (navy `#003366` 4.4:1, black 4.1:1 at worst; the server's startup
  check measures the accent as text, not comments on a shade of it). In dark every branded
  accent keeps 4.5:1: the dark line is at most white a fifth toward `surface`. The test checks
  the contrast with the product's tokens and the steps; a change of a token or an alpha there is
  checked in the real editor again: both comparisons, both themes, a selection on a changed and
  on an added line. The
  comparison's own overview ruler has its colours mapped (`diffEditorOverview.*`, opaque
  `accent-line` / `connector`; unmapped, Monaco 0.57 takes the text backgrounds with twice
  their alpha), and its stripes (`diffEditor.diagonalFill`) are `border-control`. The line
  numbers' margin has no tint: Monaco's `.gutter-insert` / `.gutter-delete` rule falls back
  through an invalid `var()` list while `diffEditorGutter.*` are unmapped. The error's mark in
  the overview ruler has a red of Monaco's own unless `editorOverviewRuler.errorForeground` is
  mapped (`error-line`); the warning's and the info's default to the editor colours. Two
  mapped colours with that flag stay opaque, because Monaco draws nothing under them: the inactive
  selection (a selection is the lowest layer, under the guides and every decoration) and the
  overview ruler's mark of the Ctrl+G line (no z-index, and `connector`'s colour text sorts before
  the other marks without one, so it is drawn first; `test/editor-monaco.test.ts` checks that
  order for both themes). A new mapped colour with the flag gets the same check: an alpha only
  where the opaque value hides something.
  Monaco's theme is global (`monaco.editor.setTheme`), and an editor sets the one it is created
  with: the session's diff editor is created on the first comparison, so `applyTheme` also
  updates the theme the session creates it with (with the first theme, the first
  comparison after a switch turned the whole page's editors back).
  Monaco 0.57 keeps the colour of the find matches' marks in the overview ruler on shared
  decoration options and resets it on a theme change only for the decorations a model has then,
  so with no match shown the next marks came in the previous theme's colour: `load-monaco.ts`
  listens to Monaco's theme service and forgets that colour on every change
  (`forgetFindMarkColors`; the test names the options against Monaco's own `FindDecorations`,
  so a Monaco bump that renames one fails it). Every decoration's options keep their
  mark's colour the same way from the first draw, and Monaco resets it only for the model an
  editor shows at the change. The session keeps one model per file, so a file with findings
  that was not the open one at the switch came back with their marks in the previous theme's
  `error-line`, `warning-line` or `info-line` until its findings were published again (never, in
  a read-only ref): the same listener forgets the colour on every model's overview ruler
  decorations (`forgetRulerMarkColors` over `monaco.editor.getModels()`; checked in the real
  editor: file A with an error, a warning and an info, B opened, the theme switched, back to A).
  The ruler's other shared options (matching bracket, occurrences, selection highlights) take
  Monaco's registry defaults, the same in both themes. One known mark still lags: the ruler's
  cursor mark keeps the previous theme's `text` until the cursor moves (Monaco stores the colour
  with the cursor position), accepted as two pixels that the next cursor move redraws; measure
  such colours on a fresh page per theme. Defined
  again in the next frame after the theme or the branding changes (the `.dark` class is set in a
  parent's effect). Plex Mono 13/20 without ligatures, line numbers 12px (`code-editor.css`); the
  editor waits for the font and measures again when all fonts are in.
  **Token colours by role** (the editor design's token-role table):
  `MONACO_TOKEN_RULES` holds Monarch's tokens and the semantic token types, which Monaco matches
  as `<type>.<modifier>` (`reference.data`): declaration keywords `code-keyword`; attribute
  keywords and operators `text-3`; strings, numbers and fixed values `code-string`; declared ids
  `text` bold, drawn at 600 by `code-editor.css` (IBM Plex Mono SemiBold, bundled); references
  `palette-teal-border` (architecture), `palette-pink-border` (data), `palette-indigo-border`
  (physical), an unresolved one `text`; comments `text-muted` italic (IBM Plex Mono Italic).
  Semantic tokens need `"semanticHighlighting.enabled": true` (`editorOptions`; a standalone
  theme turns them off) and `documentSemanticTokens`, which `features.ts` imports directly
  (`features/semanticTokens` brings only the range tokens). The cursor's line is `surface-subtle`
  at alpha `33` with an opaque `surface-subtle` frame (`editor.lineHighlightBorder`): on the full
  shade teal (4.27:1) and pink (4.47:1) fell below 4.5:1 in light; `test/editor-monaco.test.ts`
  checks every token colour on `surface` and on the cursor's line, light and dark. Checked in the
  real editor on the demo company, light and dark, against the design.
- **Keys** (Editor designs, WCAG 2.2 AA):

  | Key | Does |
  |---|---|
  | Ctrl+K (Cmd+K) | the app's command palette, also inside Monaco: the panel stops it in the capture phase. Monaco's chords after it (Ctrl+K Ctrl+C, Ctrl+K Ctrl+0, …) could never fire, so `monaco/keybindings.ts` removes them all from Monaco's default keybindings once per page (`editor.addKeybindingRules`, `-<command>` with the chord, read from Monaco's untyped `KeybindingsRegistry`, `monaco-internals.d.ts`): F1 lists their commands without keys |
  | Shift+Alt+0, Shift+Alt+J | fold all, unfold all (were Ctrl+K Ctrl+0 and Ctrl+K Ctrl+J; not Ctrl+Alt, which is AltGr on a German keyboard); Ctrl+Shift+[ and ] fold and unfold one block |
  | F1 | Monaco's command list (`quickCommand`) |
  | Ctrl+S (Cmd+S) | the editor's save, anywhere on the page (a document capture listener), never the browser's "Save page": opens the save dialog when `canSave` and something changed, else nothing; not while a dialog is open and not for a held key's repeats (`useSaveShortcut`, `OPEN_DIALOG` in `save-shortcut.ts`, shared with the process editor) |
  | Ctrl+P (Cmd+P) | "Datei öffnen" (`quick-open.tsx`), anywhere on the page (a document capture listener, so Monaco never sees it), never the browser's print: the palette's dialog with the working copy's paths (Plex Mono, folder in `text-3`, the shown file `aria-current`), filtered as you type; Enter opens the file in a tab (`?file=`, no line), and the focus goes into that file: the dialog has no Radix trigger, so `QuickOpen` hands the focus on itself in `onCloseAutoFocus` (`onFocusFile` → the page's `focusRequest` → `CodeEditor` focuses once the file is the one shown and ends the request with `onFocusTaken`; after Esc the focus goes back to where it was). Not while another dialog is open. The palette's "Datei öffnen" (group "Editor", this page only) opens it too. Texts `editor.quickOpen.*` |
  | Shift+Alt+V | full screen on or off ("Full screen" below), anywhere on the page (a document capture listener, so Monaco never sees it; by `code` `KeyV`, since Option+V types another character on macOS); not while a dialog is open. Not Ctrl+Alt (AltGr), and F11 stays the browser's |
  | Esc | in full screen: leaves it, unless something else had the key first (`escapeLeaves`: Monaco's suggest, find, rename, peek, a selection or a second cursor; a Radix dialog or menu) or the focus is in a dialog, menu, list box, Monaco's find or rename box or its quick input (F1, Ctrl+G) |
  | Ctrl+M | toggles whether Tab indents or moves the focus (Monaco's `toggleTabFocusMode`; the status row says so) |
  | Ctrl+G, F8, Ctrl+F, Ctrl+/ | go to line, next problem, find, line comment (Ctrl+/ is the key code, so Ctrl+# on a German keyboard; F1 still shows STRG+/) |
  | Shift+F8 | previous problem (the status row's ↑; F8 is its ↓) |
  | F12 (Ctrl+click), Shift+F12, Alt+F12 | go to definition, references, peek; a target in another file opens in a tab at its line |
  | Ctrl+Space, F2 (in Monaco) | completion; rename the id under the cursor in every file (a refusal says why) |
  | Ctrl+. (in Monaco), the light bulb | the quick fixes of the findings at the cursor: promote or map a local element, a reference's suggestion; on a process's first line „Prozess löschen“ |
  | File tree: ↑ ↓, Home, End | the previous, next, first, last row |
  | File tree: → ← | open a folder, then go to its first row; close a folder, then go to its parent |
  | File tree: Enter, Space | open the file in a tab, or toggle the folder |
  | File tree: letters | typeahead: the next row whose name starts with the letters typed within 500 ms; a repeated letter cycles |
  | File tree: F2, Delete (Entf) | rename or move, or delete, the focused file or folder (a folder with every file in it; editable only; a dialog asks) |
  | Tabs: ← →, Home, End, Delete | show the previous, next, first, last tab; close the focused tab |

- **Language:** Monaco keeps the language of its first load for the page. After a UI language
  switch a note offers "Neu laden": `stashForReload` keeps the unsaved work (`storeChanges`: texts,
  new and deleted files, moves, renamed keys) in `sessionStorage` for exactly one reload
  (`takeStash` reads it once, for the same user, ref and commit: the reload may end on the
  sign-in page, and the work goes back only to the account that stashed it; `withChanges` drops
  what no longer fits, an unsafe path included), then
  `browserNavigation.reload()` (the leave guard's `allowUnload` first, so the browser does not
  ask). The stash wins over a draft for that one reload.
- **Drafts** (`lib/drafts.ts`, `editor-drafts.ts` pure, `use-editor-drafts.ts`,
  `draft-notes.tsx`; texts `editor.drafts.*`, `editor.leave.*`; no design, built from the
  read-only note and the process editor's leave dialog): unsaved work lasts in this browser's
  IndexedDB (database `c4v.editor`, store `drafts`, keys `[user, ref, base]` with `""` for an
  empty `main`; one draft per user and ref, `replace` swaps it in one transaction). The app only
  sees the guarded `Drafts` (`guardDrafts`: no IndexedDB, a refused or failing call is
  `undefined` / `false`, never a throw; records of another shape are left out; the adapter
  keeps one connection and opens again on the next call after a failed or blocked open or a
  connection that was closed, so one failure does not end drafts until a reload), from
  `useDrafts()` (`lib/drafts-context.tsx`; `App`'s `drafts` prop, else `browserDrafts()`). The
  stored `changes` are untrusted: `readStoreChanges` (shared with the reload stash) and
  `withChanges` keep what fits.
  - **Write** (`useDraftAutosave`, writable refs only): half a second after an edit (one write
    per 500 ms while typing) and at once on `pagehide` and unmount, and when the editor turns to
    another ref or user or the hook turns off (the page stays mounted across a ref switch,
    so the pending write of the ref left goes before the next working copy takes the one pending
    slot; each ref keeps its own latest draft); removed as soon as nothing is
    unsaved (saved: `committedStore`; Verwerfen; saved as a proposal: the draft is removed, the
    pending write dropped, and the review page opens with `ignoreBlocker`).
  - **Open** (`useDraftMode`, decided once per user and ref when the ref's files are there, so a
    later commit by someone else does not flip it): `findDraft` takes the draft on the loaded
    commit (`restored`: applied when the working copy is first made, with the neutral note
    "Entwurf wiederhergestellt." and "Ausblenden"; it is done once nothing is unsaved (discarded,
    saved, typed back): later work is not the draft's and does not bring it back), else the
    newest on another commit (`stale`, the page loads the draft's base commit
    (`workspaceQuery(<commit id>)`, an empty `main` for `null`) and builds the working copy on
    it, writable and with no note of its own; `useWorkingCopyStore` gets the ref's head
    separately, so the head is the "Stand geändert" dialog's `upstream` at once, and
    "Aktualisieren" (`rebaseStore`) carries the draft over. Autosave keeps writing it, on its base
    until then and on the head after, which `drafts.replace` re-keys. When the base cannot be
    loaded, the panel says so with the draft's commit (`editor.drafts.unloadable`: the ref
    itself exists, so not its `notFound`), and the header's "Verwerfen" (`dropStale`) removes
    the draft and opens the ref's commit). While the drafts are looked up the panel shows "lädt".
  - **Leave guards** (`useLeaveGuard` of `lib/leave-guard.ts`, while the writable working copy has unsaved work): a
    `beforeunload` listener of its own (also under the memory history of the tests), and
    `useBlocker` for navigation inside the app that leaves this ref's editor (`leavesPage`:
    another page or ref; another `?file=` stays; `/login` after an ended session passes, the
    draft keeps the work; a sign-out does not, but it asks before the session ends, through the
    `SignOutGuard` the leave guard registers in `DraftsProvider`, and its navigation then passes
    with `ignoreBlocker`). The dialog (520px): "Editor verlassen?" with
    "Verlassen" when the draft keeps the work, else "Änderungen verwerfen?" with "Verwerfen" (no
    drafts in this browser, a failed write, or a sign-out); "Weiter bearbeiten" is primary.
  - **"Verwerfen" asks first**: the header's button opens `DiscardDialog`
    (`draft-notes.tsx`: the shared `LeaveDialog` with "Änderungen verwerfen?" and
    `editor.discard.description`, the count of the subtitle); only its "Verwerfen" runs the
    discard, which also removes the draft. After a discard the file tree takes the focus (the
    button is off then). `dropStale` (a draft whose commit cannot be loaded) stays one click.
  - **Sign-out** (`useLogout`) asks first while there is unsaved work ("Weiter bearbeiten" keeps
    the session and the drafts), then ends the session, releases the editor (`release`: the
    autosave's `stop` drops a pending write, `beforeunload` and the blocker ask no more) and
    removes every draft of the user (`forget`): after the in-app navigation to the sign-in,
    before the browser leaves for the IdP. An ended session keeps them.
  - **Two tabs** on one ref share the draft: the last write wins (per-tab drafts were the
    costlier option). Each write that worked, a removal too, is posted on a
    `BroadcastChannel` per user and ref (`DraftSignal`, `c4v.editor.drafts ["<user>","<ref>"]`;
    the message carries nothing, a tab never hears itself; `guardDrafts`' `signal`, none without
    `BroadcastChannel`; the tests' fake is `test/draft-channels.ts`). The other tab's editor, while
    its writable working copy has unsaved work and no write of its own is pending, shows the
    neutral note "**Entwurf in einem anderen Tab ersetzt.** <ref> ist auch in einem anderen Tab
    geöffnet, …" with "Hier behalten" (`useDraftAutosave`'s `replaced` and `keepHere`:
    writes this tab's work as the draft at once); its next write, an edit or "Hier behalten",
    ends the note, and the first tab hears that in turn. Texts `editor.drafts.replaced.*`.
  - Server-side drafts are backlog.
- **Features** (`monaco/features.ts`): codicon, find, suggest, hover, gotoSymbol, referenceSearch,
  rename, codeAction, folding, bracketMatching, comment, multicursor, wordHighlighter,
  quickCommand, quickOutline, gotoError, gotoLine, toggleTabFocusMode, readOnlyMessage,
  diffEditor. A feature not listed there does not
  exist in the editor. Monaco 0.57's `features/suggest` registers only inline completions: the completion
  widget is `monaco-editor/editor/contrib/suggest/browser/suggestController`, imported directly;
 the reference peek (Shift+F12) needs `referenceSearch`.
- **Cancellations:** Monaco cancels promises nobody waits for (closing the reference peek when the
  shown file changes); `loadMonaco` stops their `CancellationError` (`isMonacoCancellation`) from
  reaching the page as an unhandled rejection, as VS Code does. Other rejections stay.
- **Size** (`vite build`, gzip): editor JS 862 KiB (Monaco core 543, `editor.api` 138, the
  features 145, German texts 30, page and surface 7), CSS 23 KiB, `editor.worker` 91 KiB: inside
  the budgets below (Monaco's `register.all` alone is 1,040 KiB). The editor route chunk (page,
  tree, tabs, dialogs, the working-copy client, the save dialog, the preview and the diagnostics
  panel) is about 18.5 KiB; the surface with the language client's two halves and the declaration
  tracker about 8.3 KiB; `vscode-languageserver-protocol` and `vscode-jsonrpc` 25 KiB (their own
  chunk, loaded with the surface); the features about 163 KiB (the suggest widget, the reference
  peek, quickOutline and the highlight and outline providers), so editor JS about 934 KiB and CSS
  about 24 KiB. The diagram canvas comes from the view pages' shared chunk.

### Layout by the content's width

the maintainer's decision ("Preview below editor"), after the page broke in a window about
1000px wide (the file list alone in the first row, the source cut off). `editor-layout.ts` holds the
breakpoints and the classes; the workspace (`data-editor-workspace`) is a CSS container
(`@container`) and the panels follow container queries, so the content's width decides, with the
sidebar expanded (220px) or the rail (64px), never the window alone.

- **Wide** (content from 1148px = 232 + 16 + 500 + 16 + 384): Dateien | Editor | Vorschau side by
  side, as before; the preview 384px at the editor's height. The page then fits the window (the demo-day check at 1920×1080: the page was 1239px high): the workspace is
  `WORKSPACE_HEIGHT` (`max(560px, 100vh − 225px)`: the top bar and page header take 193px, the
  page's bottom padding 32px), the panels stretch to it, the file list and the preview scroll in
  their panels, „Diagnosen“ is as tall as its rows up to 240px and scrolls beyond, and Monaco takes
  the rest (`flex-1`). The same holds for the „Bausteine“ layouts where the preview sits beside the
  editor (from 1452 open, from 1212 as the rail). Medium and narrow scroll the page as before.
  *Following the full screen's rule (panels as tall as the window allows
  above a 240px „Diagnosen“), as a maximum here so an empty „Diagnosen“ leaves Monaco the room.*
- **Medium** (from 748px = 232 + 16 + 500): Dateien | Editor side by side; the preview below the
  editor at its width. The editor column holds editor, preview and diagnostics.
- **Narrow** (below 748px): the file list hides behind a "Dateien" button above the editor
  (`editor.files.label`, the panel's own title; `aria-expanded`, `aria-controls`), which shows the
  existing list at the editor's width; a file picked there closes the list and puts the focus in
  the editor, as the file search does. Wider, the button is not drawn and a pick keeps the
  list (`isShown`). A file dialog that loses its row gives the focus to the button. The preview
  below the editor.
- The editor never gets less than 500px beside another panel (a Windows scrollbar of about 17px takes layout width, and 1440px with the sidebar must stay wide: content 1155px). Monaco relayouts itself
  (`automaticLayout`); every panel is `min-w-0`, so nothing pushes the page sideways. Below the
  editor the preview has no height of its own: its canvas gets a fixed 320px (a flexed height would
  leave React Flow none); beside it the canvas grows with the panel as before.
- Only existing panels and controls; nothing new in the look. Tests: `test/editor-layout.test.ts`
  (breakpoints and classes), `test/editor-files.test.tsx` (the button and the list it controls),
  `e2e/writes/editor-layout.spec.ts` (1920×1080, 1180×820, 1000×700 with the sidebar expanded and
  collapsed: the rules, no empty cell beside the file list, Monaco filling its panel after each
  resize, no sideways scroll; full-page PNGs attached to the run).

### Full screen

The words are in views.md, "The DSL editor: colouring, full screen, Bausteine". `full-screen.tsx`:

- **State in the URL:** `?full=1` (`EditorSearch.full`, `z.literal(1)`; another value is the page
  as usual). The toggle replaces the URL with the history state kept (`state: true`), so the editor
  reveals nothing again; opening a file (`useShowFile`: the tree, a tab, a finding, F12) keeps
  `full`. A reload or a link with `?full=1` opens in full screen.
- **The shell:** `isFullScreen` (`components/shell/navigation.ts`) on the matched route: the
  `AppShell` draws no sidebar and no top bar (their slots go empty, `main` and the page never
  remount, so Monaco keeps its undo stack, cursor and focus), `main` fills the window (`fill`, as
  the matrix pages) without padding or gap.
- **The slim header** (`FullScreenHeader`, in the page header's place; `data-full-screen-header`):
  56px, `surface`, one bottom border: „Editor“ (the page's h1, 16px), the ref (Plex Mono 12px
  `text-3`), `·`, the open file's path (Plex Mono 13px), „● n ungespeichert“ (changed files), then
  „Arbeitskopie“ with the F/W/H chips of the whole working copy (`FindingChips` of the file tree,
  `totalCounts`; none without findings), then „Vollbild verlassen (Esc)“, `Strg S`, „Verwerfen“
  and „Speichern“. It names the page as the page header does (`usePageTitle`). The scenario
  notices of `PageHeader` do not show in full screen; the editor's own notes (read-only, draft,
  proposal) sit under the header, inset 12px.
- **The buttons** (`FullScreenButton`): secondary, lucide `Maximize2` „Vollbild“ (title „Vollbild
  (Umschalt+Alt+V)“, `aria-keyshortcuts="Shift+Alt+V"`, first in the header's actions, also for
  readers) and `Minimize2` „Vollbild verlassen (Esc)“ (`aria-keyshortcuts="Escape Shift+Alt+V"`).
  A toggle from one button focuses the other once it is drawn; from the keys the focus stays where
  it was (in Monaco).
- **Layout** (`EDITOR_FULL_LAYOUT`, `fullScreenLayout`): the room under the header has 12px padding
  and the panels 12px gaps. From 1396px of room (`FULL_LARGE_FROM` = 232 + 12 + 500 + 12 + 640):
  Dateien 232 | Editor | Vorschau 640 (E-5); from 1140 (`FULL_WIDE_FROM`) the preview keeps 384px,
  so the editor keeps its 500px (a 1280 window: editor 616px); from both on files, editor and
  preview are as tall as the window allows above „Diagnosen“ (240px, scrolling), the file list and
  the preview scroll in their panels, Monaco fills its panel (`flex-1`). Below 1140 the panels
  stack as outside full screen (744 = `FULL_MEDIUM_FROM` for the file list beside the editor) and
  the room scrolls. Following `editor-layout.ts`'s rule (the editor never
  below 500px beside another panel) where the design draws only 1920.
- Tests: `test/editor-full-screen.test.tsx` (the button, the header, Umschalt+Alt+V, Esc, the URL,
  the classes), `test/editor-layout.test.ts` (the breakpoints at 1920 and 1280),
  `e2e/writes/editor-layout.spec.ts` (the panels' boxes at 1920×1080 and 1280×800, the keys in
  the real Monaco, PNGs attached to the run).

### Findings in the status row

The words are in views.md, "Validation in the status line" (the tab hint shortens, it does not
wrap).

- **Counts** (`problem-status.tsx`, `ProblemStatus`): the status row starts with the open file's
  findings in words, „1 Fehler · 1 Warnung · 2 Hinweise“ (`editor.files.count.*`), each with
  `SeverityIcon` and its text colour (`text-error-text`, `text-warning-text`, `text-info-text`:
  `SEVERITY_CHIP`'s text, without the fill), a zero in `text-muted`. The counts are the working
  copy's compile per file (`findingCounts`, the tree's chips), so tree, status row and „Diagnosen“
  agree; none until the first compile. The counts are one button (name „1 Fehler, 1 Warnung, 2
  Hinweise“, title „Zum nächsten Befund (F8)“): a click goes to the next finding. The middle dots
  are decorative.
- **↑ ↓** (18px buttons, lucide `ChevronUp`/`ChevronDown`, `text-2`): „Vorheriger Befund
  (Umschalt+F8)“ and „Nächster Befund (F8)“ (`aria-keyshortcuts`). They run exactly what the keys
  run (`PROBLEM_COMMANDS`: Monaco's `editor.action.marker.prevInFiles` / `nextInFiles`, which
  go on into the next file with markers through the language features' editor opener) in the shown
  editor (a comparison's right side), after giving it the focus, so Esc closes Monaco's finding
  widget (`EditorSession.goToProblem`; the page gets it through `onProblemNavigation`). *Umschalt+F8 and F8 are Monaco's marker navigation: one behaviour
  for key and button.*
- **The error mark** (`monaco/error-marks.ts`, `bindErrorMarks`): each line where an error marker
  starts gets the decoration `lineNumberClassName: c4v-error-mark` (hover „1 Fehler in Zeile 28“),
  on every model, so both editors show it; `code-editor.css` draws `SeverityIcon`'s octagon as a
  12px mask in `error-line`, 4px from the line-number margin's left edge. Warnings and hints get
  none (their squiggles and the ruler show them). Monaco's glyph margin stays off. A line number of
  four digits comes close to the mark (Plex Mono 12px in a margin measured for five digits at 13px).
- **Tab hint** (`EditorTabHint`): the status row is a size container and one line (no
  `flex-wrap`); below 1200px of editor the full hint (`@max-[1200px]:hidden`, still the
  inputs' `aria-describedby`) gives way to the short „Tab-Fokus: Strg+M“ (`short`, `aria-hidden`).
  The counts and the hints never shrink or wrap (`shrink-0`, `whitespace-nowrap`); where even the
  short hint leaves too little room (a long position beside the counts in a 680px editor), the
  position line (`data-status-position`) ends in an ellipsis. 1200 is the full row measured in
  Chromium (counts about 290px, position about 230px, full hint 427px, gaps and padding 68px) with
  room to spare. *Following the page's other key hints („Strg S“, „Strg K“), which name the Windows/Linux key only.*
- Tests: `test/editor-problems.test.tsx` (counts per file against the tree's chips, zeros muted,
  the buttons, the tab hints), `test/editor-monaco.test.ts` (`goToProblem` in the plain editor
  and a comparison, `errorLines`, `bindErrorMarks`, the mark's CSS, the glyph margin off).

### „Bausteine | Elemente“

The words are in views.md, "The DSL editor: colouring, full screen, Bausteine". `blocks-panel.tsx`
(the panel and the rail), `blocks.ts` (the rules without React), `monaco/insert.ts` (the insert),
the layouts in `editor-layout.ts`.

- **Where:** only while the file can be edited (`access.writable`) and never in full screen
  (the design draws none). Open, a 288px panel (`EDITOR_BLOCKS_OPEN_LAYOUT`, a CSS grid whose
  areas follow the container): Dateien | Bausteine | Editor | Vorschau from 1452
  (`BLOCKS_OPEN_WIDE_FROM`), the preview below from 1052 (`BLOCKS_OPEN_FILES_FROM`), below that the
  file list behind „Dateien“ above the editor and the panel in its column, from 804
  (`BLOCKS_OPEN_MEDIUM_FROM`) beside the editor, else stacked (the panel 360px tall). Collapsed,
  a 48px rail (`EDITOR_BLOCKS_RAIL_LAYOUT`, 812 and 1212) with „Bausteine öffnen“ and „Elemente
  suchen“ (lucide `Blocks`, `Search`), a row above the editor when narrow. The "Dateien" button
  and the list sit in `filesArea` (`contents` on the layouts without the panel, so they keep their
  place). Beside the editor the panel is the editor's height
  (`max(520px, 100vh - 214px)`).
- **State:** `c4v.editorBlocks` (`open` | `closed`, `readPreference`), set by the collapse button
  and the rail; without one the panel opens where the wide layout fits (content from 1452, read
  once from the workspace's width), else it starts as the rail (at 1280). A rail button opens the
  panel on its tab and focuses that tab's input (a one-shot request the page holds and the
  panel ends with `onFocusTaken`, as `CodeEditor`'s `focusRequest`: a page that loads with the
  panel open keeps its focus, and a later mount of the panel or a tab (full screen left, a tab
  switch, a ref switch) takes none).
- **Header:** the tabs are `Segmented` („Bausteine | Elemente“, the diagnostics panel's), the
  collapse button (lucide `PanelLeftClose`, `aria-expanded`) at the right.
- **Bausteine:** „Am Cursor: …“ (`editor.blocks.at.*`: the file's top level, „im Block
  `department controlling`“, a block without declarations, no C4V file, no file), the filter
  (cmdk's input, the Schnittstellen table's input look), then the seven groups of
  `@c4visual/dsl/templates` in their fixed order (`blockGroups`): the command palette's rows
  (`CommandItem`: the group's icon, the name in bold, one muted line), only the templates that fit
  the place (`declarationPlaceAt` on the working copy's text at the cursor, `templatesAt`: the
  completion's list), and one muted line (`editor.blocks.groups.<group>.elsewhere`) when no
  template of the group fits or its main declaration (`GROUP_HOMES`: process, the KPI from data,
  the schema) lives elsewhere. A filter shows only matching rows and no notes. cmdk gives
  ↑ ↓ and Enter; the row under the pointer or the keyboard (while the list is hovered or the
  input focused) shows the hover card (`role="tooltip"`, 440px, fixed beside the panel at the
  row's height, inside the window; WCAG 1.4.13: the filter's `aria-describedby` while it shows, Esc
  in the filter hides it with the focus kept until another row, the focus or the pointer comes
  back, and it stays `CARD_LEAVE_MS` (300 ms) after the pointer left the list or the card, so the
  pointer can cross onto it): the name, the keyword, „fügt an der Cursorposition ein“, the
  template (`templateLine`: declaration keywords `code-keyword`, attribute keywords and operators
  `text-3`, values and strings `code-string`, placeholders in their role's colour: ids semibold,
  references teal, pink or indigo) with its tab stops on `accent-tint`, the first outlined in
  `accent-line`, and how Tab and the completion fill it (`editor.blocks.card.help`).
- **Insert:** a click or Enter sends `insertRequest` to the Monaco surface (`CodeEditorProps`,
  applied once per id to the shown editor, `insertInto`): a template's snippet
  (`templateSnippet` with `editor.blocks.placeholders.*`) on a line of its own: a blank line takes
  it after `depth` indents (the model's unit), a line with text gets a new line after it; then
  Monaco's snippet controller (`snippetController2`, loaded with the suggest controller) inserts
  it as one undo step with the edit before. The editor takes the focus, the first placeholder
  selected. The completion's snippets are the same text (the worker passes the same words,
  `LanguageTexts.placeholders`), named by their template beside the keyword's row.
- **Elemente:** „Am Cursor: ein Feldpfad nach `by`“ / „eine Referenz nach `system`“ / „keine
  Referenz“ from `DeclarationAt.reference` (the dsl's `referenceAt`: the reference position at
  the cursor, also in an unfinished statement), the search, a count line („12 Treffer · was hier
  passt, steht oben“), then the results by kind (`elementResults` over `paletteElements` of the
  working copy's model, every kind as in Expert mode, built only while the tab shows; the name and
  path matches of `rankPaletteElements`): the accepted kinds first („Felder · passen hier“), then
  the other kinds of their family (architecture, data, physical), then the rest in the
  panel's group order; at most 50 rows. A row is the name in bold and the path in Plex Mono, the
  selected one says „einfügen“; a click inserts the path at the cursor (a space first after a
  word), one undo step. An empty search lists the fitting kinds' elements only.
- Following the grammar (spec §6): a site and a legal entity are declared in
  the company's block, so at a catalog file's top level Organisation lists „Unternehmen“ (with a
  legal entity and a site) and „Akteur“, and „Standort“ fits inside the company, where the designs
  hand-written palette put „Standort“ at the top level. Every declaration has a template, so „Anlage
  (OT)“ and „Bewertungsskala“ stand beside „Zone und Anlage (OT)“ under Systeme.
- Tests: `test/editor-blocks.test.tsx` (rail and panel, remembered; the groups at a catalog top
  level, in a system and a department block; the hover card, its description, Esc and the
  pointer on it; a rail button's focus taken once; the insert requests; „Elemente“ with
  what fits first; readers and full screen without it), `test/editor-blocks-rules.test.ts` (the
  groups and notes, the filter, the element order, the offset, the placement, the state, the
  layouts' breakpoints, every template in Monaco's `SnippetParser` in both languages),
  `e2e/writes/editor-layout.spec.ts` (the boxes at 1920×1080 open and 1280×800 open and as the
  rail, an element and a template inserted in the real Monaco, PNGs attached to the run; the
  layouts with the rail), `e2e/writes/editor.spec.ts` (the system template picked in the
  suggest widget).

### Language client

`monaco/code-editor.tsx` binds the Monaco half (`bindLanguageFeatures(monaco, editor, options)`,
`monaco/language-features.ts`) once the editor exists, and connects it to the protocol half
(`createLanguageClient(connection)`, `language-client/lsp-client.ts`) on the port that
`useWorkingCopy(...).languageServer(listener)` hands over (`WorkingCopyClient.languageServer`:
the JSON-RPC port of the running worker, a new one for every new worker, `undefined` when it
stops; `browserConnection(port)`). One client per port (`clientFor`): the server is initialized
once, and a surface mounted again on the same worker (after the last tab closed) reconnects to it,
its markers from the client's last findings (`diagnostics()`, the server sends only changes). A
port that ends disposes its client; the next one opens every `.c4v` model again.

- **Documents:** every `.c4v` model is open on the server, its full text sent on every edit at
  once (before the completion the keystroke triggers), versions = Monaco's version ids. Model URIs
  are `Uri.from(editorUriParts(path))`: the same URI as `workspaceDocumentUri(path)` of
  `packages/dsl`, also for spaces, umlauts and `#` (`editorPath` back). Other files reach the
  worker only through the page's working-copy updates.
- **Markers** (owner `c4visual`) on every model, `.bpmn` and `c4visual.json` included: the
  engine's findings as the worker published them (message in the UI language, `C4V-…` code,
  source `c4visual`). A model created later gets the last ones published for its URI.
- **Hover and completion** come from i18n: the worker's `formatHover` renders `hoverMarkdown` with
  `editor.hover.*` and the `enums:elementKind` labels; a completion item's `detail` (the
  declaration keyword) is shown as its `elementKind` label (`kindLabel`), its display name as
  description, the hover as documentation.
- **Snippets** (the templates of „Bausteine“): the client declares
  `completionItem.snippetSupport`, so the dsl's declaration snippets (a second `system` item of
  kind Snippet: `system ${1:id} "${2:Name}" {…}`, the placeholders in the UI language) and
  `schedule "$1"` after `trigger` arrive; `toCompletion` maps `insertTextFormat` 2 to
  `insertTextRules: InsertAsSnippet`, and Monaco's snippet session (loaded with
  `suggestController`) inserts them with their tab stops. The test parses them with Monaco's own
  `SnippetParser` (`monaco-editor/editor/contrib/snippet/browser/snippetParser`, typed by
  `test/monaco-snippet-parser.d.ts`); `e2e/writes/editor.spec.ts` picks both in the real suggest
  widget and snippet session. A declaration snippet's row (kind Snippet, format 2) gets
  its template's name (`data.template` → `editor.blocks.templates.<id>.name`, „Kennzahl aus
  Daten“; else `editor.completion.snippet`, "Vorlage"/"Template", `snippetLabel`) right of
  the label, where a reference shows its display name; its keyword's twin and `schedule` get none.

- **Definition and references:** Monaco's `LocationLink`s (origin = the segment under the
  cursor). A target in another file goes through `registerEditorOpener` to `onOpenFile(path,
  position)`: the page opens the tab and navigates to `?file=&line=&column=`. Before that the
  surface shows the file at the place itself (`EditorSession.open`), because Monaco goes on in the
  editor it opened from at once: F8 and Umschalt+F8 into another file look for the marker at that
  editor's cursor, so a file shown only after the page's render took the marker before or after
  the right one (or wrapped on to another file). The shown file is Monaco's own (the opener
  returns `false`).
- **Document highlights and the outline**: `registerDocumentHighlightProvider` asks the
  server's `textDocument/documentHighlight` (`C4visualReferences`: per dot-path segment, so `erp`
  in `erp.vertrieb` marks the system's uses and the last segment the whole path's), so Monaco's
  word highlighter no longer falls back to matching the word as text (a comment's `crm` stays
  unmarked); `registerDocumentSymbolProvider` asks `textDocument/documentSymbol` (the client
  declares `hierarchicalDocumentSymbolSupport`; `C4visualDocumentSymbolProvider`: declarations
  nested as written, the identifier as name, the display name as detail), which feeds
  quickOutline (Ctrl+Shift+O, "Gehe zu Symbol" in F1). LSP's kinds are 1-based, Monaco's 0-based
  in the same order (`toDocumentSymbol`, `toDocumentHighlight`; the test checks them against
  Monaco's enums, `test/monaco-enums.d.ts`).
- **Rename (F2):** `resolveRenameLocation` = prepareRename, `provideRenameEdits` = rename. A
  refusal is the worker's `ResponseError` (`RequestFailed`, `editor.rename.<reason>` with the
  failure's params, keys as DSL paths, plus `editor.rename.suggestion`; `renameRefusalMessage`),
  shown as Monaco's `rejectReason`. Monaco draws a prepareRename refusal as its overlay message;
  one of the rename (the new name: `invalid_id`, `id_taken`, `reference_conflict`) it only hands
  to its notification service, which the standalone editor logs, so `provideRenameEdits` draws it
  as the same overlay at the cursor (`MESSAGE_CONTROLLER`, Monaco's `MessageController`, on the
  editor showing the model; not for a cancelled request). A result is applied by Monaco to
  every model it edits (the store follows through `onChange`), unless a model changed while the
  server worked; then `onRenamed(renamedKeys)` → `recordRenamedKeys` in the working-copy store,
  for the save gate; `pruneRenamedKeys` drops them again once the rename no longer holds
  (Ctrl+Z, or Monaco did not apply it). Read-only editors have no rename (Monaco's own rule).
- **Quick fixes** (the light bulb and Ctrl+.; Monaco's `codeAction` feature): the
  provider sends the published findings that meet the asked range (with their `data`) as
  `textDocument/codeAction` (`only: ["quickfix"]`); the client declares quick-fix literals,
  `isPreferred` and workspace edits with `documentChanges` and `resourceOperations: ["create"]`,
  so a promote into a new catalog file arrives as a `CreateFile`. `quickFixOf` turns each answer
  into a `QuickFix` (text edits by URI, files to create with their text, `renamedKeys`; a command,
  a delete or rename of a file, or a snippet edit is dropped). Titles come from the worker
  (`editor.codeAction.*` of the page's texts, keys as DSL paths, `quickFixTitleText`). Each fix
  is a Monaco command (`c4visual.applyQuickFix.<n>`), not an edit: Monaco's standalone edit
  service creates no files and reports nothing. The command does nothing when a model it edits
  changed since the request or a file it creates exists; else the page creates the files
  (`onCreateFile` → `createFile` of the store with the text), each model gets its edits as one
  undo step, and a promote's `renamedKeys` go to `onRenamed` (recorded for the save gate as a
  rename's; a map has none: `{ local → target }` is no rename the server accepts). The light bulb
  takes `text-2` (`accent` for the preferred fix), its menu the list colours (design README).
  Read-only editors have none (Monaco's own rule).
  **Refactorings** (#264): the provider asks also without findings at the cursor (`only:
  ["quickfix", "refactor"]`); the client declares the kinds `quickfix` and `refactor` and
  `resourceOperations: ["create", "delete"]`. A `refactor` action („Prozess … löschen“ on a
  process's header line) keeps its kind in Monaco; its `DeleteFile`s with `ignoreIfNotExists`
  become `QuickFix.deletes` (a delete without it is still dropped), which the command hands to
  `onDeleteFile`: the page deletes the file from the working copy if it is there and closes its
  tab, without a dialog (the save then commits the delete).
- **Semantic tokens**: the client declares `semanticTokens` (whole files, the legend of
  `@c4visual/dsl/semantic-tokens`, no multi-line or overlapping tokens) and asks
  `textDocument/semanticTokens/full`; `registerDocumentSemanticTokensProvider` gives Monaco the
  same legend (`getLegend`, read from the dsl's plain-data entry, no Langium on the main thread)
  and the data as a `Uint32Array`, `null` for the comparison's read-only side or without an
  answer (the Monarch colours stay). Monaco asks only for models an editor shows; its
  `onDidChange` fires when a client connects and after every `publishDiagnostics` (a compile
  finished: a reference in the shown file may resolve differently after another file changed).
- **Errors:** an answer for a cancelled request or a replaced client is dropped.

### Live preview and diagnostics panel

The Editor designs' "Vorschau" and "Diagnosen", fed by the working copy's newest compile
(`useWorkingCopy(...).compiled`: the `compiled` answer, the same `CompiledParams` as the
language server's `c4v/compiled`; the page reads the answer, so the preview and the panel also
work while no Monaco surface is mounted). No new view types.

- **Declaration at the cursor** (`language-client/declaration-tracker.ts`): the surface asks the
  language server's `c4v/declarationAt` (`DECLARATION_AT_REQUEST`, spelled out in
  `worker/protocol.ts` so the editor chunk does not load the dsl; `declarationAt` of
  `@c4visual/dsl/lsp`: the innermost keyed declaration around the position, a step or lane gives
  its process) `DECLARATION_DELAY_MS` (50) after the cursor moved, the shown file changed or its
  text changed, so a burst is one request and an edit's request follows its `didChange`. Only
  the newest answer counts; one of a replaced client or a failed request is dropped; files other
  than `.c4v` answer `null` at once. An answer that is no declaration (`isDeclarationAt` of
  `worker/protocol.ts`: a valid key, a `kind` string and a range) counts as `null`, in
  `lsp-client.ts` and again in the tracker: Langium's `createRequestHandler` returns a cancelled
  request's `ResponseError` instead of throwing it, which once reached the page as a result and
  crashed the breadcrumb's `dslPath`. the dsl's handler throws it, so the
  server answers errors as errors; the guard stays as defense in depth, as the VS Code
  extension's `declarationKey` (`apps/vscode/src/protocol.ts`).
  `CodeEditorProps.onDeclaration(CursorDeclaration { path, declaration })`. The page keeps the
  last non-`null` key (`followed`): between declarations and in other files the preview stays.
  The page also holds the pinned key; a rename (F2) maps both through its `renamedKeys`.
- **Which view** (`previewTarget(model, key, { audience, ref })` of `@c4visual/views`, shared with
  the VS Code preview; `preview.ts` passes the signed-in audience as the view's): systems and their
  parts the system context (L2, the part as focus, named by its system), an interface the
  context of the system it starts at (else where it ends; else L0) with `edge:<interface key>`
  selected, departments and sites L1, a role its department's L1, actors, zones, assets and the
  company L0 (grouping `department`), a process its journey, a Stammdaten object or group the
  object's map, transaction data the map of all objects, a capability the capability map. The
  selection is the declaration's item when the graph draws it (`drawnItem` of `@c4visual/views`,
  shared with the VS Code preview); a click on the canvas selects another until the preview moves
  on. "Auswahl" lists `itemElement(graph, selection, target.key)`: an interface drawn inside
  another's line (`bundleEdges`) still lists its own facts. `nextPreview` keeps the last target together with the compile it was resolved against
  (`ShownPreview { target, source }`) while the newest model lacks the key (an id being typed or
  renamed, a deleted declaration, a file that does not parse), so the request still derives (its
  focus is in that model; against the newest one it would fail with `focusNotFound`), and returns
  the same target object for an equal target, so the request only changes when the view does.
  The last target is kept only on the ref it was shown for (`LivePreview` keeps the ref beside it),
  and `useWorkingCopy` never returns a compile of other files, so after a ref switch whose new ref
  lacks the key the preview is empty, not the old ref's view. Header, meta line and facts come from
  the shown compile.
- **Derivation** (`live-preview.tsx`): `useViewGraph` on the compile as a commit of its own
  (`workingCopyCommit(instance, version)` = `working-copy:<useId>:<version>`, never a git id, one
  per mounted preview), so every compile derives again in the view worker, and
  `keepPreviousData` keeps the previous graph on screen while the next one is derived; old graphs
  leave the cache after 10 s (`gcTime`, `useViewGraph`'s option).
- **Canvas and large preview**: the canvas shares the editor row's free height (320px
  minimum), with zoom controls and the legend collapsed behind a secondary toggle. A context too
  large for the canvas (the ERP's) starts at `READABLE_ZOOM` with the selection in the middle
  (`minFitZoom`, `fitCentre`), panned instead of shrunk to a thumbnail; „Alles einpassen“
  still shows all of it. "Vorschau groß
  öffnen" opens the same graph, selection and pin, unsaved edits included, in a 1100px Radix
  dialog, the canvas 60dvh high (280px minimum; no URL change, no write). Its body scrolls
  between a fixed header and footer (`min-h-0`, `data-preview-scroll`), so the close button stays
  reachable in a 450px high window. A plain wheel scrolls the page, as everywhere. While
  the rebase comparison is open the side preview is hidden and both Monaco panes take its width;
  closing the comparison brings it back.
- **Look** (design): header h2 "Vorschau", the Plex Mono key of the view's focus, the pin toggle
  ("Anheften"; pressed `accent-tint`/`accent`, 600, "Angeheftet", `aria-pressed`; the region is
  then "Vorschau, angeheftet"); the 12px meta line "Systemkontext CRM · folgt dem Cursor", pinned
  "· angeheftet, der Cursor steht in <file>"; the canvas; a short list (`dl`, 104px labels):
  "Auswahl" with the selection's DSL path, then its first six details (`elementDetails` of
  `@c4visual/views`, memoized on the model and the key: no usage analyses; the VS Code preview's
  list too; element values as names, no links: the working copy is unsaved; a maintained `url`
  (the element's own) comes before the six and is the one link, through the element panel's
  `ExternalUrl`). Before the first
  declaration: "Setzen Sie den Cursor in eine Deklaration …".
- **Pin:** "Anheften" keeps the shown declaration's key wherever the cursor goes; the view still
  follows every compile. Pressed again, the preview follows the cursor's last declaration.
- **Diagnostics panel** (`diagnostics-panel.tsx` on `findings-delta.ts`): the base is the loaded
  commit's compile (`useBaseSide(store.base)` in `queries.ts`, shared with the save dialog:
  `compiledQuery(<commit id>)`, `EMPTY_SIDE` on an empty `main`); the delta is the save gate's
  (`findingsDelta(before, after, store)` in `save.ts`: `diagnosticsDelta` with the store's
  `renamedKeys` and `movedPaths`). Header: h2 "Diagnosen", the chips "0 neue Fehler" (OK, error
  tone when any), "1 neu" (neutral), "2 behoben" (OK), "gegenüber Stand <commit>" and the
  segmented control "Änderungen | Alle · n" (default Änderungen). Rows: severity word (its colour;
  fixed rows in `text-3`), the code (Expert mode), the message (`diagnosticMessage`; fixed ones
  with the loaded commit's names), the Plex Mono `file:line` and the "neu" / "behoben" chip;
  "Alle" lists every finding of the working copy, the new ones with "neu". At most 100 rows, the
  rest counted. A `file:line` is a button (`text-accent`) that opens the file and selects the
  finding's whole range (`findingPlace`: 1-based, `editorRangeOf`; a fixed finding of a moved file
  at its new path, of a deleted one not at all): the page's `open(path, at, end)`, so
  `?file=&line=&column=&endLine=&endColumn=` selects it in Monaco, with a new `reveal`
  (`revealState`), so a second click on the same finding after the cursor moved selects it again
  (go to definition into another file the same), and Monaco takes the focus.
  When the loaded commit cannot be loaded the chips and the control are gone, a note says why,
  and the rows are "Alle".

### Integration

The Expert DSL editor is **monaco-editor** with **our own thin LSP client**, and the Langium
language server runs in a module worker
([ADR-0028](../../../docs/adr/0028-monaco-without-monaco-languageclient.md); it amends
ADR-0010's monaco-languageclient).

- **No monaco-languageclient and no `@codingame/monaco-vscode-*`:** they bring `jschardet`
  (LGPL-2.1+, fails `pnpm check-licenses`) and twice the download.
- **Packages:** `monaco-editor` (MIT), `vscode-languageserver-protocol` + `vscode-jsonrpc`
  (client, MIT) and `vscode-languageserver` (worker connection, MIT; declared). Use
  the versions `langium` already brings (`vscode-languageserver` 11.0.2,
  `vscode-languageserver-protocol` 3.18.7, `vscode-jsonrpc` 10), so no further copy enters the
  lockfile: a second `vscode-languageserver` beside Langium's adds 8.3 KiB to the working-copy
  worker.
- **Lazy only:** Monaco, the client and the workers load from the editor route's chunk, never
  from the entry or its static imports (the bundle guard below enforces it). Import
  `monaco-editor/editor/editor.api` plus the features you need
  (`monaco-editor/features/<name>/register`, or `monaco-editor/features/register.all`), never the
  bare `monaco-editor` entry: that one also loads every bundled language and the TypeScript, CSS,
  HTML and JSON services.
- **Workers are files** (CSP: no `blob:`). Monaco's editor worker:
  `import EditorWorker from "monaco-editor/editor/editor.worker?worker"` and
  `MonacoEnvironment = { getWorker: () => new EditorWorker() }`. Never `getWorkerUrl`: with a URL,
  Monaco starts the worker from a `blob:` bootstrap script. The language server:
  `new Worker(new URL("./….worker.ts", import.meta.url), { type: "module" })`, connected with
  `createProtocolConnection(new BrowserMessageReader(worker), new BrowserMessageWriter(worker))`
  (from `vscode-languageserver-protocol/browser`). In the worker:
  `createConnection(new BrowserMessageReader(port), new BrowserMessageWriter(port))` from
  `vscode-languageserver/browser`, where `port` is `jsonRpcPort(self).port`: the working-copy
  protocol shares the channel (see "Working copy", language server).
- **Client = two halves** ("Language client" above). The protocol half (`initialize`,
  `didOpen` for every `.c4v` model, full-text `didChange`, requests, `publishDiagnostics`) imports
  neither Monaco nor the DOM. The Monaco half maps LSP to
  Monaco: 0-based to 1-based ranges, `setModelMarkers`, `registerCompletionItemProvider` (the
  `CompletionItemKind` enums differ), `registerDefinitionProvider`, and `registerEditorOpener` for
  a definition in another file. Monaco's standalone editor opens nothing by itself.
- **URIs:** `c4visual:/<workspace path>`, as `linkWorkspace` in `packages/dsl` uses them.
- **Highlighting:** Monarch from `@c4visual/dsl/monarch` (`c4visualMonarch`, generated by
  Langium, no package imports), registered with `setMonarchTokensProvider`. Import it from that
  entry, never from the dsl main entry, which pulls Langium into the chunk. No TextMate: oniguruma needs
  `wasm-unsafe-eval`. The generated grammar names the text-block token `TEXT_BLOCK` and matches
  `"""…"""` within one line only. Multi-line text blocks need a Monarch state.
- **German UI:** `await import("monaco-editor/nls/lang/de")` before the first Monaco module is
  evaluated, because Monaco reads its strings at module load. Changing the UI language therefore
  reloads the editor. English needs no file.
- **Diagnostics:** Langium's default LSP validation is English and off. The worker publishes the
  engine's coded diagnostics (i18n message, `C4V-…` code, `params` in `data`) instead.
- **Icons:** the codicon font comes with Monaco's CSS and is emitted as `/assets/codicon-*.ttf`
  (same origin, so `same-origin-fonts` passes). Its licence is CC-BY-4.0 upstream
  (`@vscode/codicons`), allowed unmodified by ADR-0027: `scripts/embedded-licenses.mjs` names the
  file, `check-licenses` fails if a Monaco upgrade moves it, and the third-party notices carry its
  attribution. Never subset, convert or edit the font.
- **Diff editor:** keep `diffEditor.diffAlgorithm` off `advanced-wasm` (the CSP has no
  `wasm-unsafe-eval`). Its revert arrows are the hunk toolbar between both sides, a menu that
  `features/diffEditor/register` fills: without it Monaco draws no revert control at all (its
  older margin arrows are off while `renderGutterMenu` is on, its default, so
  `renderMarginRevertIcon` is not set). There are three comparisons, all side by side always
  (`useInlineViewWhenSpaceIsLimited: false`):
  - the editor page's (`EditorSession.compare`), whose panel can be narrower than Monaco's 900px
    breakpoint and whose path row says "links … rechts";
  - the proposal refresh's conflict dialog (`conflict-compare-editor.tsx` in `ConflictTextEditor`:
    1100px wide, the box 60dvh high), whose hint says "nebeneinander";
  - the review's "Änderungen anzeigen" (`ProposalFileDiff`): the same
    `ConflictCompareEditor` with `readOnly` (default false, so the refresh stays editable), both
    sides read-only, no hunk restore in the refresh dialog's 1100px width with a 60dvh
    (min 280px) box, the fallback textareas too; lazily imported like the
    refresh's, and the component keeps its unique model URIs, disposal order, theme and branding.
    When Monaco fails, both exact texts show in read-only textareas.
  All three take their diff options from one constant, `DIFF_EDITOR_OPTIONS` of
  `editor-session.ts`, over `editorOptions`: a diff option changes there once. jsdom stubs
  every surface, so each diff editor use is checked in a real browser under the CSP: side by
  side, and the revert arrows of the hunk toolbar take a hunk over (E2E, "Editor rebase spec" and
  "Proposal flow spec"), or, read-only, take nothing (E2E, "Proposal file diff spec"). Every new
  use (the process editor's rebase of `.c4v` link files) gets the same real-browser check.
  **A hunk on line 1** (its left side starts on line 1 and its toolbar box is under 30px high,
  `_isSmall` in Monaco 0.57's `gutterFeature`; re-check it on a Monaco bump) gets a toolbar of
  one item, so Monaco folds the revert arrow into a "…" button ("Weitere Aktionen...", the entry
  "Block wiederherstellen"). Accepted as is, in the editor's comparison and the refresh's
  conflict dialog alike: the case is rare, the menu reaches the revert, and our own control or a
  padded first line would add a look of its own. Both real-browser specs keep their hunks off
  line 1 (E2E, "Editor rebase spec" and "Proposal flow spec").
- **Sizes** (gzip, first open): editor JS about 1,040 KiB (core 589, `register.all`
  290, api 97, client + protocol 32, German texts 30), CSS 28 KiB, language-server worker
  151 KiB, editor worker 91 KiB; codicon font 74 KiB when the first icon shows. Picking features
  instead of `register.all` is the main lever.
- **Bundle guard** (`vite-plugins/editor-bundle-guard.ts`; on every `vite build`, so also
  in the Docker image): Management and KeyUser pages never download the editor or the modeler.
  The build fails when
  - the **initial download** (the entry chunk and, transitively, its static imports: what
    `index.html` loads and preloads; dynamic imports are not followed) holds a module of
    `monaco-editor`, `monaco-languageclient`, `@codingame/*`, `langium`, `vscode-languageserver`,
    `vscode-languageserver-protocol`, `vscode-jsonrpc`, `prosemirror-*` or the bpmn-js Modeler
    (`bpmn-js/lib/Modeler`, `bpmn-js/dist/bpmn-modeler*`). The bpmn-js NavigatedViewer and its
    modules stay allowed. The error names the import chain from the entry. Module ids are
    checked, not sizes (the spike: sizes say nothing about what slipped in). `@c4visual/dsl`
    brings `langium`, so the shell never imports it statically either;
  - a **budget** is exceeded (gzip, zlib's default level as in Vite's size report; the measured
    numbers plus a little headroom, `EDITOR_BUDGETS`):

    | What | Budget | Measured |
    |---|---|---|
    | Editor JS: every lazy chunk holding a module of `monaco-editor`, `vscode-languageserver-protocol`, `vscode-jsonrpc` or `src/features/editor/`, together | 1,100 KiB | 1,040 KiB |
    | Editor CSS: the stylesheets those chunks import | 32 KiB | 28 KiB |
    | `working-copy.worker`: the engine's `createCompiler` (web-working-copy-worker) and `applyOperations` plus the language server (editor-language-worker) | 257 KiB (252.3 KiB with the document operations of #562, which the browser plans too; the same headroom as the raises before) | 252.3 KiB (#562, Vite 8.3.5); 249.8 KiB (spec 1.6 to #561); 244.3 KiB (Langium 4.5.0 and `vscode-languageserver` 11.0.2, one copy of each LSP package; 249.0 KiB before, with Langium 4.4.2 and two copies of `vscode-languageserver-types`); 245.4 KiB (spec 1.3, #230); 241.0 KiB (combined release fixes); 235.3 KiB (with the semantic tokens); 207 KiB (plus `applyOperations` and the planners, from 193 KiB before it); 189 KiB (`createCompiler`, the renderer, `@c4visual/dsl/lsp` and `vscode-languageserver/browser`); 205 KiB (`compile` + `langium/lsp` + `vscode-languageserver/browser`; `compile` alone 156 KiB); 141 KiB (`createCompiler` + the renderer, no i18next, no language server yet) |
    | `editor.worker` (Monaco's) | 100 KiB (Monaco 0.58 bundles the `@vscode/diff` backend into its editor worker) | 97.1 KiB (Monaco 0.58.0); 90.6 KiB (Monaco 0.57.0); 91 KiB |

    The spike's language-server worker (151 KiB) held only the dsl and Langium's LSP services, no
    engine, so it is no reference for the working-copy worker.

    A worker budget is keyed by the worker's file name without hash and `.js`
    (`assets/editor.worker-<hash>.js` → `editor.worker`), so the language-server worker must be
    `src/features/working-copy/worker/working-copy.worker.ts`; renaming a worker means renaming
    its key. A worker without a key (`view.worker`, ELK) has no budget, and a build without the
    editor has nothing to measure. Raising a budget is a decision: say why in the PR, with the
    measured numbers, and update this table.
- **Font license guard** (`vite-plugins/font-license-guard.ts`; on every `vite build`, so
  also in the Docker image): every font file the bundle emits (`.ttf`, `.otf`, `.woff`, `.woff2`,
  `.eot`, and an `.svg` holding a `<font>`) must come from IBM's `@ibm/plex-sans` or
  `@ibm/plex-mono` (ADR-0019) or be a file named in `EMBEDDED_FILES` of
  `scripts/embedded-licenses.mjs` (package and path inside it, from the asset's
  `originalFileNames`): Monaco's `codicon.ttf` (ADR-0027) and the five formats of bpmn-js's BPMN
  icon font (OFL-1.1, ADR-0019). Any other font, or one Vite cannot trace to a source file, fails
  the build with its file name and source. `pnpm check-licenses` reads one license per package
  and cannot see such a file; a new one needs a decision and an entry there. `turbo.json` names
  `scripts/embedded-licenses.mjs` as an input of `build` and `test`, and `tsconfig.json` has
  `allowJs` for its import.

- **Working copy** (`features/working-copy/`): the live compile of the editor's and the
  process editor's unsaved changes, with the incremental compiler of `@c4visual/engine`
  (`createCompiler`), in the module worker `worker/working-copy.worker.ts` (one per working copy).
  - **Documents**: `load` and a change carry the whole list (`documents`, paths and content ids, never
    a text), absent when nothing about it changed; the client keeps the last one for a new worker, and
    `unsentChange` of the editor's store compares it too. The process editor's working copy and its
    save (`prepareProcessSave`) load the commit's list (`commitWorkspaceQuery`), as the server's gate
    compiles with it.
  - **Protocol** (`worker/protocol.ts`): `load { version, files, documents?, render }` replaces the working
    copy and compiles at once; `update { version, change }` (`WorkingCopyChange`: `upsert` as
    `[path, content]` tuples, `delete` paths; a path in both is refused with `error`
    `invalidChange`; `documents`, the new list); `locale { render }` answers the last result again with re-rendered
    messages, without compiling. Answer: `compiled { version, result, diagnostics }`: `result`
    deep-equals `compile()` of the working copy's files, `diagnostics` are `result.diagnostics`
    in order with `message` (`WorkingCopyDiagnostic`); or `error { version, code, message }`.
    Versions come from the page and increase; an answer carries the newest change it includes.
  - **Apply**: `apply { version, operations, change? }` runs `applyOperations` of
    `@c4visual/engine` (ADR-0022) on the worker's files, after every load and update before it
    (a waiting update is compiled first), with `change` (the process editor's drawing) written
    first in the same step; `base` is the last compile when it is of exactly those files. An
    applied batch becomes a `compiler.update` and is answered `applied { version, files,
    deleted, result, diagnostics, introduced, resolved }` (`files`: what it wrote, `change`
    included; it stands for a `compiled` of its version, and the language server's file system
    follows it); a planner refusal `refused { version, failure }` (working copy unchanged); a
    planner bug or an apply before any load `error` `failed`. Applies are never debounced and
    every one is answered.
  - **Debounced and coalesced** (`worker/handler.ts`, `worker/changes.ts`): an update waits
    `UPDATE_DEBOUNCE_MS` (150) for the next; the updates that arrive meanwhile or while a compile
    runs become one `compiler.update` (`PendingChanges`: the last write of a path wins), and
    the versions in between are never answered. A load drops the updates still waiting.
  - **Messages in the UI locale:** the worker renders with the app's one renderer
    (`features/diagnostics/render.ts`: `diagnosticLabels` for the audience,
    `diagnosticMessageWith`, i.e. `renderDiagnosticWith` of `@c4visual/diagnostic-text`, ADR-0029)
    over the `DiagnosticTexts` the page sends in `render` (`diagnosticTexts(locale)` of that
    package: the `diagnostics` namespace, `didYouMean` and `manualHandover`). The worker never
    calls `diagnosticMessage`, `renderDiagnostic` or `diagnosticTexts`, so its bundle carries
    neither i18next nor the `packages/i18n` resources, and render.ts imports nothing from React
    (names come from `features/views/names.ts`).
  - **Client** (`client.ts`): `createWorkingCopyClient(factory?)` → `load`, `update` (return
    their version), `apply(operations, change?)` (a promise of its answer,
    `WorkingCopyApplyAnswer`: the worker's, or `dropped` when a load replaced the working copy
    first; before the first load it waits for it: only `load` starts the working copy, never
    `setRender`, which the hook calls on mount), `setRender`, `files()` (follows every `applied`,
    except a path an `update` sent after that apply wrote: the client keeps the version of the
    last update per path, so a late answer never puts older text back), `subscribe`,
    `terminate`. Answers to versions before the last load are dropped. It keeps its own copy of
    the files: a crashed worker is reported (`error` `failed`) and replaced by a new one that
    loads them, at most `MAX_RESTARTS` (3) times within `RESTART_WINDOW_MS` (60 s; the clock
    `now` is an option for tests). One crash more and the client stays without a worker until
    the next `load`: applies still waiting are answered `error` `failed`, and so is every later
    `update` and `apply` at once, so the editor's save gate says the check is unavailable
    instead of waiting. Without `Worker` (jsdom) the same handler runs on the main thread,
    imported on demand.
  - **Hook** (`use-working-copy.ts`): `useWorkingCopy({ files, audience, factory? })` →
    `{ compiled, version, pending, error, update, apply, files }` (`applied` is a compile,
    `refused` keeps the last one; `pending` does not wait for an apply); a new `files` set loads
    again, and until it is loaded (also while `files` is `undefined`) `compiled` and `error` are
    `undefined`: the state remembers the files they belong to, so no render after a ref switch
    sees the old ref's compile (preview, diagnostics panel, status line). The UI language
    (`useLocale`) and the audience re-render. One worker per mounted hook.
    Every answer raises `version`, since the client sends the reload of a replaced worker itself.
  - **Language server** (`worker/language-server.ts`):
    `startWorkingCopyLanguageServer(connection, post, { debounceMs? })` →
    `{ handle, handler, files, dispose }` creates `createC4visualLspServices` of
    `@c4visual/dsl/lsp` with the in-memory file system `files` (`WorkingCopyFileSystem`,
    `worker/file-system.ts`: the working copy as the page sent it, under `c4visual:/<path>`), a
    workspace session on its shared services and the handler's compiler on that session, and
    starts the server. So definition, references, outline, completion and hover see the
    documents the compile linked, also files the client never opened. `handle` keeps `files`
    in step with `load` and `update`, then passes the message to the handler.
    - **One build path:** a working-copy change is built by the compiler's session update (the
      `DocumentBuilder.update(changed, deleted)` that Langium's own `didChangeWatchedFiles`
      runs). The client's `didOpen`/`didChange` texts and its `workspace/didChangeWatchedFiles`
      deletions change the working copy too (`handler.change(change)`: no version of its own,
      folded into the pending update, answered with the newest version the page sent); a text
      equal to the working copy's compiles nothing, and a created or changed file event adds
      nothing (`files` already holds what the page sent). Langium still builds an edited open
      document at once, so requests never see a stale parse.
    - **After every compile answer** (a `locale` re-render too), once the client sent
      `initialized`: `publishWorkspaceDiagnostics` (one `textDocument/publishDiagnostics` per file
      whose findings changed, the message the answer rendered, code, `source` `c4visual`, `data`
      `{ params, target? }`), then `c4v/compiled` (`COMPILED_NOTIFICATION`, `CompiledParams`:
      the `compiled` answer without `type`). Before `initialized` the server sends nothing, so
      the process editor (no language client) pays nothing.
    - **One channel** (`working-copy.worker.ts`): JSON-RPC messages (`isJsonRpcMessage`:
      `jsonrpc: "2.0"`, which working-copy messages never carry) go to the connection through
      `jsonRpcPort(self)` (`worker/json-rpc-port.ts`, a `MessagePort`-shaped share of a channel
      for `BrowserMessageReader`/`Writer`, usable on the page's `Worker` as well); everything
      else is the working-copy protocol. The client drops JSON-RPC messages it receives.
    - **Words**: the page sends `RenderSettings.language` (`languageTexts(locale)`,
      `language-texts.ts`: `editor.hover.*`, `enums:elementKind`, `editor.rename.*`) with `load`
      and `locale`; the server reads them per request (`hoverLabels`, `renameRefusalMessage` in
      `worker/language-texts.ts`) and passes `formatHover` and `renameRefusal` (a
      `ResponseError` of `vscode-languageserver`, the connection's own copy of `vscode-jsonrpc`)
      to `createC4visualLspServices`.
    Measured: 189 KiB gzip for the worker, within the `working-copy.worker` budget.
- **Tests:** the protocol half runs in Vitest against the real language server over in-memory
  streams (`PassThrough` + `StreamMessageReader`/`Writer` from the `/node` entry points), no
  browser (`test/editor-language-client.test.ts`: the Monaco half on a fake Monaco whose model
  URIs come from Monaco's own `URI` class, `monaco-editor/base/common/uri`, typed by
  `test/monaco-uri.d.ts`). jsdom tests stub the Monaco surface. Real Monaco is covered by the E2E suite under the
  CSP (`e2e/writes/editor.spec.ts`, and the diff editor in `e2e/writes/editor-rebase.spec.ts`; see E2E, "Editor spec" and "Editor rebase spec"). In E2E, reach Monaco through
  the keyboard and its DOM, or functions an init script defines (`page.addInitScript`). Do not
  build code strings for `eval` or `new Function`: the page's CSP forbids both.
