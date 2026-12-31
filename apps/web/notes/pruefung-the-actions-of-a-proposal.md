# Prüfung: the actions of a proposal

The header of the review page, after "In den Ansichten öffnen" (Proposal and ProposalKeyUser
designs; ADR-0023 "Permissions"). Texts: `proposals.actions.*` of `ui.json`.

- **Who sees what** (`proposalActions`, from the session role against the routes' roles, the
  author and the audience mode; the server decides, invariant 8): only open proposals carry
  actions, Management mode none (`showsEditEntries`). Experts and admins in Expert mode get
  "Ablehnen", "Rückfrage" (not on their own proposal;
  `useProposalConversation()?.compose({ requestsChanges: true })`, so only inside
  `ProposalConversationProvider`) and the primary "Übernehmen"; the author (keyuser or above,
  Key-User or Expert mode) gets "Zurückziehen", before them, except on an interview proposal
  (`origin: interview`), which only reviewers close (`changesAsAuthor`). "Titel
  bearbeiten" (`editTexts`) comes first: for that author, and for Experts and admins where
  the reviewer's actions show (the server's `isAuthorOrReviewer`), so an interview proposal's
  author has none. Admins start in Management mode, so they switch to Expert mode to review.
  A KeyUser who may approve a proposal about documents gets the reviewer's three in Key-User mode too, and the primary then reads
  "Freigeben" ([Reviewing documents](reviewing-documents.md)).
  The page says so (`showsSwitchModeHint`: an open proposal, a role that merges, any mode
  but Expert): one bordered neutral line under the header, no button, "Zum Übernehmen oder
  Ablehnen wechseln Sie oben in den Modus Expert." (`proposals.review.switchMode`,
  `data-notice="switch-mode"`, in `ReviewLayout` before the conflict notice; the upload hint's
  precedent).
- **Übernehmen** asks once (`MergeDialog`, 520px, the withdraw dialog's look): "Vorschlag #n in <Ziel> übernehmen?" names `proposal.target` (a
  scenario too) and that the app cannot take the merge back; while a Rückfrage is open
  (`hasOpenChangesRequest`) a neutral note names who asked (`openChangesRequest` of the Gespräch's
  query, loaded only then: the latest live Rückfrage, the one the server's list names), and it describes the confirming
  button (`aria-describedby`). "Abbrechen" takes the focus (`onOpenAutoFocus`), so Enter on the
  header's button never merges. The dialog's "Übernehmen" sends both reviewed heads
  (`mergeRequest`: `head`, `targetHead`; ADR-0023 compare-and-swap) as the page showed them when
  the header's button was pressed, not those of a review that reloaded behind the dialog. The
  header's button is
  disabled with its 12px reason (`mergeReason`, `aria-describedby`; "Wartet auf die Prüfung"
  without a review) while the review's merge check is not `ready`, and then opens nothing. Tests
  and E2E specs merge through `confirmMerge` (`test/proposal-action-fixtures.ts`,
  `e2e/support/writes.ts`, which also checks the focus in the real browser).
- **Ablehnen** opens "Vorschlag #n ablehnen" (520px) with the required reason (1-4000 characters,
  trimmed); **Zurückziehen** opens "Vorschlag #n zurückziehen?" (520px) to confirm. Both dialogs
  were built without a design, in the look of the token dialogs.
- **Titel bearbeiten** (the fields of "Als Vorschlag für main") opens "Titel und Beschreibung von Vorschlag #n" (520px,
  `EditTextsDialog`): "Titel" (`ProposalTitle`: required, `maxLength` 120, an empty one says
  "Bitte einen Titel angeben." after "Speichern") and "Beschreibung" (optional, `maxLength`
  4000), starting from the proposal's texts each time it opens. "Speichern" sends `editProposal`
  with the texts that differ (`editRequest`: the title trimmed, a description of only whitespace
  as `""`); nothing differs, nothing is sent and the dialog closes. After it
  `invalidateEditedProposal`: the proposal queries and the ref list (the ref switcher names
  `proposal/<n>` by its title); no head moved, so nothing compiled. A 400 reads
  `problem.invalidTexts` (`actionProblem(error, target, "edit")`). Tests:
  `test/proposal-edit-texts.test.tsx`.
  What is sent is what differs from the texts at the opening, not from what is loaded meanwhile (#1046); where somebody else has changed the same text, the dialog shows it once
  before it is replaced (`overtakenTexts`). The server compares nothing.
- **Refusals** (`actionProblem`): every 409 (`proposal_changed`, `ref_changed`, `merge_conflict`,
  `proposal_not_open`), `compile_errors`, a gone proposal or target and `invalid_changes` reload
  the proposal (`reloadProposal`: the proposal queries, the ref list, the proposal branch's and the
  target's compile) and
  show a bordered neutral note under the header (`ProposalActionNotice`, `notices` slot, state in
  `ProposalActionsProvider`, keyed by the number); a dialog closes for them. `forbidden`, a bad
  reason, the network and anything else stay in the open dialog (the merge's included).
  `forbidden` names its `details.reason` (`forbiddenProblem`, in the upload dialog's words,
  subject-neutral so a scenario's refresh reads them too: role, department scope, the token's
  missing permission by `scope.<name>` through `problemValues`, also the access hook's bare
  `scope`, ref, path, transport; no reason: the general refusal); the refresh shares these. So does
  a gone head commit (404 `proposal_head_missing`, `HEAD_MISSING_KEY`): reloading cannot
  bring it back, an admin's restore does. And a close refused for its archive ref (409
  `conflict`, `ProposalArchiveConflictDetails`: `proposals.actions.problem.archiveTaken` with the
  ref, the archived commit and the head): an admin looks at both commits, a reload changes
  nothing.
- **After a close** (`invalidateClosedProposal`): every proposal query (lists, Mein Bereich, the
  detail and review), the ref list, the proposal branch's compile and, after a merge, the target's
  (views, diagnostics, editor). The page then shows the closed note.
