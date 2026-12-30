# The page of a document (ADR-0049, #559)

`features/documents/`: `/r/$ref/e/documents/$key` (`document-page.tsx`), and `/d/$key` (`document-link-page.tsx`), the
address in the printed QR code. **`/d/$key?scenario=` never changes**: the sheets hang in the hall. It has no
content of its own, asks `documentLink` where the document is today, and sends there.

**Markdown.** `@c4visual/markdown/parse` reads a text with `mdast-util-from-markdown` (micromark, which the Word reader's output is
tested with) into a tree of the closed subset; `document-markdown.tsx` draws the tree. No HTML string anywhere, no
`dangerouslySetInnerHTML`. Whatever is not in the subset becomes the text it is written as, taken from the source by its
place: HTML and link definitions are switched off in the parser, links pass `safeHref`, and only `picture:<hash>` is a
picture, shown by the `url` the server gave for the hash. `picturesIn` must find what `picturesOf`
(`@c4visual/model`) finds.

**A hostile text cannot hold up the page.** Some 64 KB texts keep every Markdown parser busy for minutes, and a 20 KB
table can ask for millions of cells. So the text is read in `markdown.worker.ts`, which is ended after
`PARSE_LIMIT_MS` (counted from its `ready`, not from the download), and a tree with more than `MAX_PARTS` parts is none:
then the page shows the text as it is written. A worker that does not arrive (`WorkerNotLoaded`: a poor connection, a page that was open
during an upgrade, whose files are gone) says nothing about the text: the page says so and offers another try (`NotLoaded`). The parser's character names use the DOM in browsers;
`src/lib/character-references.ts` replaces them (alias in `vite.config.ts`).

**Printing** is the page itself with `@media print` rules in `theme/index.css`, bound to `[data-document-page]`, so other
pages print as before; the shell's parts carry `data-shell-part`. `useLightPrint` takes the `dark` class off while the
browser prints. The QR code is one SVG path from `uqr`; its address starts with the session's `publicUrl` (`C4V_PUBLIC_URL`),
and with the browser's own origin only where that is missing (localhost, an older server).

**Comparison.** `differing-blocks.ts` marks the blocks, list entries and table rows only one text has; an entry carries the kind and the
first number of its list. No Monaco: this page is for every audience.

**When two texts say the same** is answered in `same-text.ts` alone (#629). `saysTheSame` is the editor's check and loses nothing. The keys
(`blockKey`, `itemKey`, `rowKey`, `wordsOf`) are what a reader sees, for both comparisons: line ends, the order of marks, titles, the
language of a code, a column's side and empty cells at the end of a row are no change. They are kept per part, since a list
in a list is asked for on every level.

**One set of frames.** `HeadingFrame`, `ListFrame`, `ItemFrame`, `TableFrame` and `RowFrame` of `document-markdown.tsx` are filled by
the page and by the comparison: never draw a list or a table a second time.

**Beside the diagram** (#561). `process-documents.ts` (pure) lists the documents of a process and its steps in the order
of `stepSequences`; `process-instructions.tsx` shows them, in the rail of the process page
(`process-journey/process-rail.tsx`) and in the presentation bar. The page owns the chosen step and counts each choice
(`InstructionStep.choice`): a new number starts the list over, also for the same step. Opening a step's document from
the whole list goes through the page's `choose`, so the one-form guard may refuse it; what was opened is only set in its
`then`. A hidden tab loads no text (`visible`). A drawn task without a `step` is no journey step: `drawnStep`
(`process-journey-page.tsx`) makes it one the page can choose when it has a document. `document-approval.tsx` words the
line on the approval for every place.

`DocumentMarkdown` (or `useMarkdownTree` with `MarkdownView`; `dense` for a narrow column) is the renderer for every
other place that shows a document. The interview's `AssistantMarkdown` stays apart: it shows no links on purpose.

**Whether a text still holds** (`document-standing.tsx`, #571): `StandingNote` below the approval line (`page`: with „seit …“ and the
click), `StandingMark` in every list, `useStandingSheet` for the print. Lists read all marks of a version from one query
(`useDocumentStates`) and never wait for it. A text whose history the server still looks up (`unsure`, #823) says so in the place of the mark, and `UnsureNote` above a list says how many. The click sends back what the page was given and refreshes the texts and states of every ref,
since an open proposal reads the same word.

**„Anleitungen“** (`/r/$ref/instructions`, #560). `instructions-data.ts` groups the documents (pure, also for „Unsere
Anleitungen“ of Mein Bereich through `departmentDocuments`), `instructions-search.ts` holds the address and what the
browser remembers (`c4v.instructions`): an address that names a department or a role wins, else the remembered choice is
written into it. `isActiveEntry` (`components/shell/navigation.ts`) marks this entry on a document's page too, though
its address lies below Architektur. The documents on element pages come from `elementFacts` (`packages/views`),
which needs the step sequences for a role that performs a step by its lane.

**Words inside the texts** (#566). `document-search.tsx` asks the server (`documentSearchQuery`) once nobody has typed for
`DOCUMENT_SEARCH_DELAY_MS` and gives only the answer to what is typed now. „Anleitungen“ shows as „Weitere Treffer“
what its groups do not (it sends them as `without`, so the server's limit counts only the others), `document-command.tsx` as the palette's last group what „Elemente“ does not; both stay as fast as
before, and the palette's highlight does not move. **The words never enter an address:** the page keeps them in the
history entry's state (`instructionsQuery`), and the palette hands them over the same way.

**„Betroffene Dokumente“** (#574, `/r/$ref/instructions/changes`). `affected-documents.ts` is the pure part: the address, what is
compared (`affectedComparison`: `comparisonOf`, for a proposal its target in `fork` mode), the rows, the numbers, the export.
The server says why and how far (`affectedDocumentsQuery`, never stale-kept, since an approval moves no ref). The facts' wording is `changeLines` of
`document-standing.tsx`, the picker the comparison panel's `ComparePicker`. `system-step-documents.tsx` is a part of „Wissen“ on the page of a system ([knowledge-sources.md](knowledge-sources.md)).

**What other pages show too** stands in a file of its own, so that they do not load a whole page for it: `document-links.tsx`,
`write-document-button.tsx`, `word-import/word-import-button.tsx`. `document-place.ts` says who answers for a document about an element.
A query about how texts stand joins `isStandingQuery` (`queries.ts`), else „Gilt weiterhin“ leaves it old.

**A document that loses its place** (#562). `last-documents.tsx` is the one question „behalten oder löschen“, without a
preselected answer. `OperationDialog` shows it for any operation the server refuses with `documents_unanswered`: the
refusal names the documents, and the operation gets the answer once each has one, so a document that appeared
meanwhile is asked about too. The save dialog of the process editor asks from its own preparation. Both hold what was asked and
answered in `useLastDocuments`.

**„Vorhandenes Dokument verknüpfen“** (#562). `LinkDocumentButton` (`link-document-dialog.tsx`) decides by itself whether it
shows (`editPanelAccess` of the process's department) and opens the short form: on C4V-DOC-006 in Mein Bereich, in the
rail, on „Anleitungen“ in the header and on each process card. `link-document.ts` is the pure part. An archived process gets no
link, though a text can be written for it (`documentPlaceOf`): two rules on purpose.

**Who is told about a missing work instruction** (#604, ADR-0050). The page of a process says that one is missing whatever
is chosen: `processDocuments` takes `missing` from `processesWithoutInstruction(model)`, never from C4V-DOC-006. Mein
Bereich, the diagnostics and the counts follow the finding. Administration · Arbeitsanweisungen
(`/admin/work-instructions`, `features/admin/work-instructions-page.tsx`, the rules and the request in
`work-instructions.ts`) reads `compiledQuery("main")` alone: the setting is in the model, the numbers are the findings of
the same commit.
- The choices are a draft over the model. What differs from `main` is the change (`changedWarnings`), so an entry that
  `main` holds meanwhile is none, and a department that is gone drops out. One „Speichern“ sends the changed ones as one
  commit, because each commit on `main` makes the AI reviews „veraltet“.
- The save stays pending until `main` is read again. When that fails the draft stays: the old model would show the old
  choices as if nothing had been saved.
- C4V-FILE-005 on `main` means an empty model, not a company without departments: the page then offers no choices.
- A comparison and a proposal's line name the change in words (`features/proposals/setting-text.ts`).

**„Word-Dateien einbringen“** (`/r/$ref/instructions/import`, #564, `features/word-import`). `rows.ts` is the pure part: what a
change of kind, department or process clears, several rows at once, the document of the same name (each for one row
only), the request. `use-word-import.ts` holds the rows; two plain modules, which take the wait between two tries as a parameter, do
the work. `reading.ts` opens the import with the first file, never on load, because a person's fourth import discards their
oldest, and reads one file after the other, because the server reads one at a time. `saving.ts` sends `waiting` files again
until none is left. The table keeps what was refused. The version is the ref in the address
and fixed while there are files; leaving asks first and deletes the import. **What was entered is never lost:** the page follows the role, not the mode; it holds an
ended session (`useHeldSession`) and asks before a sign-out. **A row leaves the table only when the server says that its file
was proposed or unchanged.** After a lost answer the request is sent again, which waits until the server is done with the
first one; when a file is not in the import then, `wordImportProposals` says which files became proposals. That the import is
gone says nothing: it also goes with its time or for a newer one. What nobody proposed is read again from the `File` objects
the page keeps, into a new import if need be. The preview is `DocumentMarkdown` with the
import's own picture route, only for the opened file. The route file is `r.$ref.instructions_.import.tsx`: without the `_` it
would nest in a page that has no outlet.
