# Reviewing and approving a document (#570, ADR-0051)

**Who approves** is decided by the server (`approval` of a proposal). `features/proposals/document-review.ts` is the one place that
turns it into what the page offers, pure and tested in `test/document-review.test.tsx`:

- `approvesAsKeyUser`: „Freigeben“, „Ablehnen“ and „Rückfrage“ in Key-User mode, the one exception to actions in Expert mode only. By
  `approval.allowed` and the session's departments (those of the KeyUser role, also an Expert's), never by the role of the route.
- `mergeWord`: „Freigeben“ only where the server's record will say so. Whose texts these are says `approval.approves`; nothing here goes by the
  viewer's role. Without the field (an older server) it reads „Übernehmen“ and nobody's text is said to be taken over.
- `takenOverFrom`: whose texts read „Übernommen von …“ afterwards. The dialog and the one for a Word import (`TakenOverNote`) say it.
  Only for a text that comes in (`bringsText`), as the server records nothing else, and never for a proposal from a scenario, where a text
  keeps the approval it got there.
- `approverLine`: the note under the header for everyone who does not approve.

**`checking`** means that the server works the answer out in the background. `proposalQuery` and `myProposalsQuery` ask again by themselves (`whileChecking`), less
often after a while; the list in „Prüfung“ does not, as it shows nothing of it (it asks again for its „Konflikt“ only). While it lasts no text promises anybody's check. The notices after sending name the department through
`useApprovingDepartment`.

**The text** (`document-changes.tsx`, slot `documentChanges`): „Geänderte Dokumente“ takes the documents out of „Änderungen am Modell“. The new
side is the proposal's head (under the key it has there, `ownKey`: `main` may have renamed the document since), after a merge the merge commit; the old one is `review.from`, under the key from before a rename.
A text is never merged by lines, so the proposal's own is what a merge brings.

**What changed** (`documents/text-difference.ts`, drawn by `text-difference-view.tsx`): blocks, entries and rows by the longest common run, then words
inside a line that is still alike (`ALIKE`), else the whole line gone and new. What has no space in it and holds a digit is one word (`piecesOf`, `same-text.ts`): a struck 5 right before 6.000 reads as 56.000. Pictures in one line that changed are paired. A
part is `rewritten` only when something in it is marked. A budget bounds the work, every attempt to pair two parts included, so a long text gets coarser and at last stands side by side (`TextSides`). The tests put both sides
together again from the difference: nothing of either may be lost.

**„Speichern und freigeben“** (`EditSubmitKind` `approve`, only in `document-editor`): `approvesDocuments` says for which department.
The answer is `approved`, or `proposal` with `refused`; `refusedReason` words it. `internal_error` is no refusal, so the dialog does not claim that the
text is not in.

**„Fassungen“** (`documents/document-versions.tsx`) reads each version's text at its commit under the key it had then. The dialog keeps the
versions it was opened with, because its own save adds one. „Ältere Fassung wieder vorschlagen“ is the save dialog with that text.
