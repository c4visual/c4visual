# Prüfung: refreshing a proposal and its conflicts

A stale proposal (`ProposalReview.stale`: the target moved since the create or the last refresh)
is brought up to date by merging the target into it (ADR-0023 "Refresh and scope": one merge commit
on the proposal branch, no rebase; `POST /api/v1/proposals/:number/refresh`). Proposal and
ProposalKeyUser designs, docs/design/README.md "Prüfung". Texts: `proposals.refresh.*` of
`ui.json`; the refusals the header's actions share stay `proposals.actions.problem.*`.

- **Who** (`refreshMode`, from the session role, the author and the audience mode; the server
  decides, invariant 8): only an open, stale proposal whose target exists and shares its history
  (`mergeBase`). A clean merge: `direct` for the author (keyuser or above; `changesAsAuthor`:
  never the creator of an interview proposal, which Experts refresh, ADR-0017) and for
  Experts and admins; a conflicted one: `resolve` for Experts and admins in Expert mode only (resolutions need
  the `commit` scope). Management mode never refreshes.
- **"Aktualisieren" with both heads:** every refresh names `expectedHead` and
  `expectedTargetHead` (`refreshRequest`): the review's heads for a direct refresh, the heads of
  `GET …/conflicts` for the dialog. In Expert mode it sits in the Übernahme panel (`mergeActions`
  slot, `RefreshMergeAction`): primary with a conflict (it opens the dialog), secondary without
  one (it refreshes at once, beside the header's "Übernehmen"). In Key-User mode the author, and
  only the author (`showsStaleNotice(mode, audience, author)`: an Expert on someone else's
  proposal sees no "Ihr Vorschlag"), gets the bordered neutral note "**main hat sich geändert.** …" with a secondary "Aktualisieren"
  (`RefreshStaleNotice` in the `notices` slot, after the actions' note), no dialog.
- **Conflict dialog** (`RefreshDialog`, 1100px wide): its `subject` (`RefreshSubject`) names the
  refreshed side's texts (`kind`: `proposal` reads `proposals.refresh.*`, `scenario` the
  `scenarios.refresh.*` mirror of the texts that name the side: title, description, "Fassung des
  Szenarios", "nur im Szenario geändert", the hints and the note; the rest stay the proposal's),
  the ref and the target, its conflicts and preview queries (widened by `subjectQuery<T>()`) and
  how a refusal reads; it sends a `RefreshSend` (both heads, the resolutions), which the caller
  turns into its body. For a proposal (`proposalRefreshSubject`) it loads `proposalConflictsQuery(n)` each time it
  opens (`staleTime` and `gcTime` 0). Title "Vorschlag #n aktualisieren", what it writes and the
  last state it shares with the target ("Gemeinsamer Stand mit <Ziel>", the merge base, which after
  an earlier refresh is the last merged target head); DATEIEN: per conflict the path in 600, its `CONFLICT_LABELS` chip and the
  segmented control "Fassung des Vorschlags | Fassung aus <Ziel> | Im Vergleich bearbeiten"
  (`conflictChoices`; the edit is the default; a `.bpmn` (ADR-0025) and the text of a document
  (`.md`, ADR-0049), both `wholeFile`, only take a side and start without a choice, except a side the
  server preselects (`preselected`: a document's own text in a scenario's update); a document's hints
  `document`, `documentProposal` and `documentTarget` say that its text is not merged, before and
  after the choice; neither text is shown; a file where the proposal or the target has a
  binary file or a symlink only takes a side too (`takesSideOnly`), no text to compare, and an edit would replace it with a
  text; and so does one too large to show, `large`, above the server's `MAX_CONFLICT_TEXT_BYTES`,
  whose texts the server does not send; its hint before the choice says so, `noText`), a 12px
  line on what the choice does (`choiceHint`, by the taken side's `ProposalConflict.files`
  entry, a side without the file (`none`) deletes it, a binary file, a symlink or a large
  file stays as that side has it, never "gelöscht"), then from the same
  answer (never from the review) the files both sides changed that git merges "auf beiden
  Seiten geändert · wird zusammengeführt", without a choice
  (`ProposalConflicts.bothChanged`; `data-both-changed`; the design draws no such row, the label is
  its conflict chip's), the proposal's other files "nur im Vorschlag geändert · bleibt"
  (`proposalOnly`; `data-kept`), then the files only the target changed "nur in <Ziel> geändert ·
  wird übernommen" (`targetOnly`; `data-target-only`). The edit starts from git's merge with
  markers (`startText`). "Aktualisieren" stays disabled while a `.bpmn`, a document, a binary file or a
  symlink waits for a side or an edited text still holds a conflict marker
  (`hasConflictMarkers` of `api-contract`: `<<<<<<<`, `>>>>>>>` or `|||||||` at a line start, the
  server's one rule):
  nothing with markers is sent; so it does while an edited text is not valid Unicode
  (`isValidUnicode`: a lone surrogate, the server's `not-unicode`; the box names the file,
  worded like `editor.save.errors.notUnicode`, `data-not-unicode`). Conflicts are not findings:
  neutral chips, no severity colours.
- **The gate's verdict before sending**: once every file has a choice, the dialog asks
  `refreshPreviewQuery(n, body)` (`POST …/refresh/preview`, the server's dry run of exactly the
  body "Aktualisieren" sends; keyed by the body outside `PROPOSALS_QUERY_KEY`, so a refresh's
  invalidation never asks again for moved heads) after the choices settle for 400ms
  (`PREVIEW_DELAY_MS`: an edit asks when it pauses). `refreshVerdict` turns it into the gate
  line: "Ergebnis geprüft gegen <Ziel>, Stand <commit>" with "Wird geprüft …" (neutral),
  "Keine neuen Fehler" (OK) or "n neue Fehler" (error) and the save dialog's error note
  naming them (`NewErrorList` with the preview's names: `diagnosticMessage`, the first
  `NAMED_ERRORS`, in Expert mode `file:line · code` in Plex Mono as plain text, since the merge
  result has no ref), and
  "Aktualisieren" waits (no override, ADR-0021). While a file waits for a choice, and when the
  preview fails (network, server error), the line says the result is checked on
  "Aktualisieren". A preview refused as the refresh would be reads as its refusal
  (`refreshProblem`): one that reloads closes the dialog with its note, the others stay in it.
- **Edits of the merge result** (ADR-0023 update 2026-11-16): the preview's `editable`
  (the non-conflicted files the blocking errors point to, with the merge result's and the
  target's text) joins the dialog's `MergedFileStates` at "merged". For a known file,
  `offerMergedFiles` updates the target side of the comparison from the preview. It keeps the
  user's edit and the text it started from because later previews already include the edit
  in the merge result.
  `shownMergedFiles` lists those the latest preview offers and those being edited; each is a
  `MergedFileBox` (`data-merged-file`): the conflict's bordered box with the side's chip (from
  `bothChanged`, `proposalOnly`, `targetOnly`), "Ergebnis der Zusammenführung | Im Vergleich
  bearbeiten" (default the merged result, hint `proposals.refresh.dialog.hint.merged`) and the
  comparison (the target's text left, the merged text to edit right); its row among the other
  files goes. `mergedFileEdits` sends each edit as `{ path, content }` beside the conflicts'
  resolutions, with the same marker and Unicode checks; the gate line checks the edited result
  again. The dialog opens without a conflict too: a direct refresh refused for new errors ends its
  note with `EditErrorsButton` "Dateien im Vergleich bearbeiten" for Experts and admins in Expert
  mode (`editsInDialog`; `useActionNotice().setNotice(problem, onEdit)` for a proposal, whose
  `RefreshMergeAction` then also holds the dialog; `useScenarioRefresh().openDialog` in the fork
  notice and "Aktualisieren aus …"). `not-in-merge` reads as `proposals.refresh.problem.notInMerge`.
- **Closing** (`RefreshDialog`): Escape whose target is in the comparison (`data-surface`,
  `.monaco-editor`, Monaco's quick input and context views: `inEditor`) belongs to Monaco's find,
  suggest, command and multi-cursor widgets or the textarea and never closes the dialog
  (`onEscapeKeyDown`, `onInteractOutside` prevented there). Once a choice or a text differs from
  how the dialog opened (`ResolveFlow`'s `initialStates`, a merged file's text against its
  `merged`), "Abbrechen", Escape and a click outside ask first with the shared `LeaveDialog`
  ("Entscheidungen verwerfen?", `proposals.refresh.dialog.discard.*`, "Weiter bearbeiten"
  focused); without a change they close at once. A success or a refusal that reloads closes
  without asking.
- **New heads under work** (`RefreshDialogBody`): the conflicts answer the dialog works on stays
  while a choice or a text changed; an answer for other heads (a reconnect's refetch, "Konflikte
  neu laden", or the refetch a preview or refresh refused for a moved head starts: `headsMoved`,
  with `useRefresh.run(…, keepMoved)` returning such a refusal to the dialog) does not remount
  `ResolveFlow`. The note `data-heads-moved` (`proposals.refresh.dialog.moved.*`) says the state
  changed; meanwhile nothing is checked or sent (`outdated`). "Meine Entscheidungen behalten"
  carries changed choices and edits to the new heads. A conflict's edit is measured against
  `start` (initially its opening text), and a merged file's edit against `merged`. Clearing a
  nonempty file counts as an edit. Restoring its starting text removes the edit. A path still in
  conflict keeps any changed choice the new conflict offers. If an edited conflict merges
  cleanly, `carryOverWork` uses `RefreshWork.targets` for the comparison until a new preview
  supplies that path's current target text. If an edited merged file becomes a conflict, the
  edit moves to that conflict. `ResolveFlow` sends one resolution per path. "Verwerfen und neu laden"
  asks with the `LeaveDialog` (`discard.reloadDescription`) and starts on the new heads. The kept
  work (`seed`) belongs to the heads it was kept for and seeds only their `ResolveFlow`. Without
  work new heads take over at once and start afresh, so a carried choice the user undid on the
  heads before never comes back; a moved-head refusal whose refetch names the same heads
  closes and reloads as before. A reload that fails under work (a refusal that would reload the
  page included) keeps the dialog and the work: the note `data-reload-failed`
  (`dialog.reloadError`, role alert) with "Erneut versuchen" (`dialog.retry`).
- **Monaco when present, else a textarea** (`ConflictTextEditor`): the edit lazy-loads
  `conflict-compare-editor.tsx` (Monaco's diff editor: the target's version read-only on the
  left, the edited text on the right, always side by side, with the revert arrows of the hunk
  toolbar; see Editor, "Diff editor"; an editor chunk, never in the initial download) and shows
  "Der Vergleich wird geladen …" in its box meanwhile. When the chunk or Monaco fails to load,
  the same box becomes a textarea with the text. The box is 280px high unless the caller passes
  `className`, which sizes it in every state (loading, Monaco, textarea): the conflict dialog
  passes `h-[60dvh] min-h-[280px]`. jsdom tests stub the Monaco module.
- **Refusals** (`refreshProblem`): every 409, a gone proposal or target and nothing to bring in
  (`invalid_changes`) close the dialog, show their note under the header (the actions' notice,
  `useActionNotice`) and reload the proposal; new errors (`compile_errors`, with the error chip in
  the dialog's gate line), unusable resolutions (`invalid_resolution`: markers, a `.bpmn` or a document
  (`wholeFile`, `wholeDocument`), text that is not valid Unicode (`not-unicode`), a text for a binary file or a symlink (`not-text`), or conflicts that changed, with "Konflikte neu laden"),
  resolutions past the server's limits (`payload_too_large`: `tooLargeBytes` with the MB of
  `C4V_UPLOAD_MAX_MB`, `tooManyFiles` with `C4V_UPLOAD_MAX_FILES`, `tooLarge` without details;
  no retry helps, so a refused preview reads as refused, not as "checked on Aktualisieren")
  and the rest stay in the dialog, or under the header for a direct refresh. New errors are
  named: `refreshProblem` keeps the 422's `details.introduced` errors
  (`RefreshProblem.errors`, `introducedErrorsOf`), and every place that shows the note lists them
  under its text with `NewErrorList` (`data-blocking-error`; the first five, "und n weitere"):
  the dialog, `ProposalActionNotice` (named with the review's names and the ref's model, so a
  Key-User author reads display names and no file or code), the fork notice and "Aktualisieren
  aus …". The text says how to get past them: `proposals.refresh.problem.compileErrors` "Ändern
  Sie den Vorschlag so, dass er dazu passt …", a scenario's own
  `scenarios.refresh.problem.compileErrors` "Beheben Sie ihn zuerst im Szenario … oder führen Sie
  die Stände mit git zusammen." (`isCompileErrors` knows both). A refused
  `GET …/conflicts` that reloads (`proposal_not_open`, `proposal_changed` when the branch is gone,
  `ref_not_found`) takes the same path: the dialog closes (`onLoadProblem`), the note goes under the
  header, the proposal reloads; network and unknown errors keep "Bitte versuchen Sie es noch einmal"
  in the dialog. A gone head commit (`proposal_head_missing`) reloads nothing, a restore alone
  brings it back: its text (`HEAD_MISSING_KEY`; `conflictsLoadKey` for the conflicts) stays in the
  dialog, or under the header for a direct refresh. A success invalidates
  `invalidateRefreshedProposal`: the proposal queries, the ref list and the branch's compile (the
  target did not move), but not the proposal's conflicts: asked again while the dialog still
  waits for the reload, they would answer the new head, remount the dialog and send a preview
  the server refuses as up to date ("Schon aktuell" under the header after a refresh that worked).
- **Key-User and Management** see the plain notice "**Dieser Vorschlag muss aktualisiert
  werden.** … Sie müssen nichts tun." instead of the Übernahme panel when the merge conflicts
  (`proposal-review-page.tsx`).
