# Word files being brought in (ADR-0049)

`src/word-imports/service.ts`, `routes/word-imports.ts`: a person opens an import, adds `.docx` files and gets the
text, the pictures and what is lost of each. The page and the saving as proposals come with #564.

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
- **Limits** (`WORD_IMPORT_LIMITS`): 50 files and 500 MB per import, 2000 MB for all, three open imports per
  person; a fourth discards the person's oldest. No variables: the file and the picture have theirs.
- **`save(person, id, write)`** has no route yet. It puts the pictures into the store, all or none
  (`PictureService.addCleaned`), hands `write` the texts, and deletes the import when `write` is done. When it
  fails, the import stays; the pictures stay too, because `write` may already have made proposals that name some.
  Those nobody names show as unused after 30 days. While it runs, neither the prune nor a second save touches it.
- **A picture an admin removed for good** is left out when the file is read and again when the import is saved,
  and listed as `picture_removed`.
