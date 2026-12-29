# Word files being brought in (ADR-0049)

`src/word-imports/service.ts`, `routes/word-imports.ts`: a person opens an import, adds `.docx` files and gets the
text, the pictures and what is lost of each, and saves them as change proposals (#564, `propose.ts`).

- **Working data of one person.** `find` checks the author in every method; for everyone else, admins included, the
  import does not exist (404). Login sessions only (`tokenScope: "none"`). The logs hold ids and sizes, never a
  file's name, and there is no audit event: nothing has changed yet.
- **Tables** `word_imports`, `word_import_files` (the Word file, the Markdown, `lost`), `word_import_pictures`
  (cleaned, once per import and hash). Which pictures a file shows is read from its Markdown. Everything hangs on
  the import by `on delete cascade`, and the import on its person.
- **Gone after 24 hours at the latest.** An import lives 23 hours and the prune runs every half hour and at
  startup, so the promise holds without a prune at the exact minute; one that is over is not served either.
- **Reading** is `ImportReader.readWord`: the worker, the queue and the limits of the spreadsheet import, one file
  at a time for both ([spreadsheet-import.md](spreadsheet-import.md)). A client sends its files one after the
  other; too many at once are a retryable 503. The worker cleans the pictures (`write/word-reader.ts` with
  `pictures/clean.ts`), so they have the hash they will have in the store.
- **Limits** (`WORD_IMPORT_LIMITS`): 50 files and 500 MB per import, 1000 MB for those of one person, 2000 MB for all, three open imports per
  person; a fourth discards the person's oldest. One advisory lock, taken before the import's row, holds the total
  with files sent at once. No variables: the file and the picture have theirs.
- **`save(person, id, work)`** holds the import while `work` makes documents of its files: neither the prune, a newer import,
  a second save nor the removal of a file touches it. Whatever deletes takes the import's row lock first and looks at
  `saving` then; `save` marks it first and waits for the row. `take(files)` puts their pictures into the store, all or none
  (`PictureService.addCleaned`), and answers the final texts; `done(files)` takes them out of the import, which goes with
  its last file. What `work` did not finish stays. Pictures nobody names in the end show as unused after 30 days.
- **A picture an admin removed for good** is left out when the file is read and again when the import is saved,
  and listed as `picture_removed`. A file with nothing left is refused at both times (`invalid_word_file`, `empty`), at the save alone
  (`emptied`), so that it holds up no other of its group.

**Saving as proposals** (`propose.ts`, ADR-0023 update 2026-12-27).

- **Groups:** one proposal per process, per department for documents without a process, per system with its modules, and one
  for the systems as a whole. A document goes directly behind its process or system, so two groups must never write to
  the same place: `groups.ts` compares the lines each would change (from the model's provenance) and joins groups that
  touch, for example one-line declarations below each other, the end of a file without a line break, or a file that a push
  stored with Windows line endings (`rewrittenFiles`). A new way to place a document changes `regionsOf` in the same
  change. `test/word-import-groups.test.ts` checks it with random layouts (a fixed sequence) against git's own merge, as
  the app merges proposals (`merge-tree`), both ways round, also with files sent in two goes: a new kind of declaration
  or place joins its generator, and a larger `LAYOUTS` looks further.
- **Files sent later** (corrected or added) join an open proposal of the same import (`joinedBy`, `appendOperations`): the
  one that replaces the text of the same document, then one that writes to their place, then one about the same
  process, department or system, this last one only while it is up to date with the target. A group whose files belong into
  several open proposals is taken apart first (`partsOf`). The files are planned on that proposal's head, so a corrected
  text replaces the first one there. One case stays: a new document exactly between the places of two open proposals
  conflicts with one of them.
- **A proposal that is behind** (`broughtUpToDate`) is refreshed before files join it, as its author would do it, when the
  target would take the files (`requireFitsTarget`), and in two cases only: the target has changed a text since that a file replaces (`replacesNewerText`; else the file would be compared with
  the older text), or the proposal refuses the files (a newer step or document).
  Otherwise it is not touched, because a refresh also ends a "Rückfrage". A refresh that needs a person is refused
  with the number of the proposal (`ProposalBehindDetails`), and the page says so.
- **Order in one group:** rights on the folder, whether the folder can be written to at all, names, pictures, the proposal.
  The pictures enter the store once per group (`textsOf`), however often it is planned.
  `newDocumentPlace` must always find a name: a condition that refuses every candidate would loop for ever, so what
  concerns the folder is checked before it.
- **Names:** ids and files are free on the target, among the documents that open operation proposals add
  (`proposals/proposed-documents.ts`; for one without an id, the number the planner gave it is guessed from the
  proposal's base, and left out while that cannot be compiled) and among the files that documents name without having them. One request at a time
  chooses and proposes (`WordImportService.choosing`). The rule for the folder, the file and the id is
  `newDocumentPlace` in `packages/model`, the same for a document written in the app.
- **A replaced document** keeps its declaration. The operation is `setDocumentField` with the file it has, which changes
  nothing and names the document in the review; the text comes as an extra file. A text that several documents share, or
  one in another system, becomes a new file. The same text is no proposal (`unchanged`).
- **After a crash** between the proposal and `done`: the proposal's `request_hash` names its files, and the `committed`
  event of a later commit names those that joined (`request` in its data, stored with the commit's records and kept in
  its write intent; the API leaves it out). The next save finds them (`earlierProposals`, after the open write intents are
  finished) and proposes only the others.
- **What became of a file** says only `wordImportProposals` (`proposalsOfImport`, from the same records, also when the
  import is gone): the page asks it after a lost answer. A missing import or file is no proof of a proposal.
- **Time:** `write/steps.ts` starts new steps for 20 s (`STEPS_BUDGET_MS`) and answers the rest as `waiting`; one refused step
  stops no other. `proposals/merge-import.ts` uses the same for merging marked proposals.
