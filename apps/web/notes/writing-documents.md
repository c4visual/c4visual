# Writing a document (#568)

`features/document-editor/`: `/r/$ref/instructions/new` (`?process=`, `step=`, `about=`: the place it is written for) and
`/r/$ref/e/documents/$key/edit`, both `write-document-page.tsx`. The ways in are `documents/write-document-button.tsx`,
which must not import the page: ProseMirror loads with the page only (its chunk is 94 KiB gzip), and the bundle guard
refuses it in the initial download.

**One tree.** What the page draws (`Block` of `@c4visual/markdown`) is what the editor holds and what is written:

```
text ──readMarkdown──► Block[] ──docOf──► ProseMirror document ──treeOf──► Block[] ──writeMarkdown──► text
```

There is no second reader or writer of Markdown, and `schema.ts` allows exactly the closed subset (ADR-0049 §5), so a paste
loses what is not in it. A new kind of block goes into the tree, the page, the schema, `docOf`/`treeOf` and
`write-markdown.ts`, and into the random texts of `test/random-markdown.ts`, with which `write-markdown.test.ts` checks the whole way.

**One form.** `writeMarkdown` writes through `mdast-util-to-markdown`, with the same marks for lists, tables and line breaks as the
Word reader (`packages/import/src/word/markdown.ts`). They escape differently: the reader writes `a \| b` and `F&E`, this one `a | b`
and `F\&E`. So the first save of an imported text here changes such lines in the file, though nothing a reader sees; that stays, since
another rule in either would rewrite texts that companies have. `title` of a link and `info` of a code block are kept though no page shows them.
`settledText` (in `settle.worker.ts`, under the limits of `parse-markdown.ts`) reads, writes and reads again: a text
that would not say the same (`saysTheSame`) or cannot be drawn is edited as Markdown only and saved as it is. A change is
measured against the settled form of the text that is stored, so opening a file of another form is no change. In the
Markdown view that shows only when „Speichern …“ settles the text: then `same` remembers it, for this `base` alone.

**The reader did not load** (`NOT_LOADED` in `write-document-page.tsx`, #635): a poor connection, or a page that was open while the app was
upgraded. `settleInWorker` says so with `WorkerNotLoaded`, and that is never the text's fault. The page shows the text as Markdown with a
notice and another try, changes neither text nor draft, and saves the text as it is written, which the dialog says. `Base.read` remembers
that the stored text was not read either: until it is, another form of it counts as a change, never a change as none. An empty text needs no
reader. The text and the stored one are read only together (`readBoth`). **One read at a time** (`alone`): it works on the text as it was when
it began, so until it is done nothing else changes the text or puts another one in its place. Tests: `editor-not-loaded`, with the workers of `test/text-worker.ts`.

**Why ProseMirror.** Measured on the 12 texts of the examples and 21 hard cases (a picture in a step, a list that starts
at 4, a pipe in a cell, HTML as text), bundled alone: ProseMirror with our tree 88 KiB and nothing lost; Milkdown 153 KiB,
nothing lost; Tiptap 161 KiB, lost 3 and inserts a `<style>`; Lexical 182 KiB, lost 4. All are MIT and need no `eval`.

**Saving** (`save-dialog.tsx`). A new document and a changed declaration are operations with the text as `extraChanges`,
previewed and sent as every form's. The preview is made on the newest version, which the page may not know yet: the text
there must be the one the work started from, and the new one goes into the file which that version names. The text
alone is no operation (ADR-0022, update on texts): `save-text.ts` sends a change set onto the version whose text is still
that one, again when only something else moved. Its origin is `form` as well, and `refreshAfterSubmit` serves both ways. In both ways another person's change of the text ends in the note „Der Text wurde inzwischen
geändert“, never in an overwrite; a text that is there already counts as saved (a lost answer); the server refuses what slips in between (ADR-0022, `planHash` and `ref_changed`).

**The form keeps its seed** (`document-change.ts`): it compares with what it was filled from, never with a newer model.
The id and the file of a new document are chosen when „Speichern …“ is pressed and stay: after the commit they count as
taken. The rule is the Word import's (`newDocumentPlace` in `packages/model`): the folder follows the language of the
workspace, never the person's, and nothing takes an id or a file that an open proposal has, or on a proposal's version its
target (`beside.ts`).

**Drafts** (`document-draft.ts`) use the store of the `.c4v` editor (`lib/drafts.ts`) under a slot of their own, one per
document and version, and per place for new ones; a sign-out removes them too. They hold the text the work started from.

The editor stays once it is open (`started`): when the proposal is closed, the version gone or the right to write there over
(`ended`), saving is off, a note says why, and the text can be copied. Opened later, such an address and that of a deleted
document show the draft to copy (`KeptDraft`). A draft of a renamed document moves to the present key, from the old address
and from the new one (`renamedDraftQuery`, by the answer of `documentLink`), never over a draft that is there.

**Who saves:** before every save the dialog asks who is signed in (`signedInNow`). For somebody else than the person it opened for,
or nobody, nothing is sent: „Speichern und freigeben“ records its sender as writer and approver. The same change sent
again, after an answer that was lost, carries the same `requestId` (`useRequestIds`), so it finds the proposal it made.

**Pictures** go to the store when „Einfügen“ is pressed, before the text is saved: an unused one is tidied up after
30 days. The dialog shows the file as a `data:` address, since the CSP allows no `blob:`. A paste with words in it is text,
though Word puts a picture beside it.

**Lists from Word** (`word-lists.ts`, #655). Word puts paragraphs with `mso-list` in their style on the clipboard, never `<ul>` or `<ol>`.
They become lists in `transformPastedHTML`: later is too late, since ProseMirror writes the rules of the page's `<style>` into
each element's style through the CSSOM, which drops `mso-list`. The new HTML goes through the schema like any other, so nothing
more gets in. What belongs to an entry follows the Word reader (`endOfItem`). Lists in a table's cell stay text, as there.

**The cell of a table is one line** (`cell-line.ts`, #680). A pasted cell with more than a paragraph in it is written as the Word
reader does (`cell` in `packages/import/src/word/markdown.ts`): paragraphs one after the other, „1. …“, „• …“, a table with „–“ and
„;“. Word's own mark stays where it is no bullet („a.)“, „1.1“), while the import counts anew. A table of one cell with more than a
paragraph in it is a frame, as in the import, and no table (`isFrame`). The rule stands in `parseDOM` of the cells, since a second
paragraph would open another cell while the HTML is read. What is pasted with the cursor in a cell takes the same way
(`pasteIntoCell`).

**Keyboard:** Tab moves in lists and tables; Escape lets the next Tab leave the text. Enter in a table goes one row down,
since a cell is one line.

Tests: `write-markdown`, `document-commands` (keys and commands on a document alone), `document-change`,
`document-paste` (what is left of a clipboard), `write-document-page` (jsdom, the text written in the Markdown view), `e2e/writes/write-document.spec.ts` (typing, pasting,
the CSP).

## A draft by the AI (#577)

`/r/$ref/instructions/draft` (`ai-draft-page.tsx`) asks for one, `?draft=<id>` on the two writing addresses opens it. The server's side:
[document-drafts.md](../../server/notes/document-drafts.md).

- **Offered** (`documents/ai-draft-links.tsx`, never importing the page) by `Session.aiUses.documentDrafts`, on `main` and scenarios, where the person may write that document.
- **The page makes the draft on the server** with the first file or the start, not by being opened. `made` keeps the form (and what it says about a refused file) when the
  address gets the draft's id. Whatever changes what is sent takes the confirmation back, also another version of the ref: `confirmedFor` holds the commit and the files.
  For a revision the sentence that is ticked names the present text. While drafts are switched off the page still lists the own ones, to be discarded.
- **`AiNotice`** (`ai-notice.tsx`) is shared with the test cases (#578): what is sent and left out from the caller, the rest always.
- **On the writing page** the draft has a slot of its own in this browser (`["ai", id]`), so it never takes the place of what the person began by hand. It is written with the first change, not by opening the page: a second tab that only shows it
  would overwrite the first one. The changed text and its mark survive a reload and the 24 hours; „Ihre Entwürfe“ lists it („nur noch in diesem Browser“) once the server has deleted the draft, and discarding removes both. A draft that
  could not be loaded is not a deleted one: the page offers to try again and opens nothing, since its pictures would be lost with the save. `base` is the text the AI revised: a change since then ends in the known question. „Änderungen“ shows `TextDifference` for a revision.
- **Before each save** (`SaveDocumentDialog`'s `before`) the draft's pictures go into the store and `markAiTexts` gets exactly the text that is saved; an error there saves nothing.
  Afterwards the draft is deleted.
- **`ChangedFigures`** (`changed-figures.tsx`, #837) shows in the panel of a revision the sentences with a number that are gone or read differently, against `base` (`Base.tree`), from the text as it is now. The rule is `changedFigures` of `@c4visual/markdown`. It never says that nothing was lost: without an
  entry there is no word. In the Markdown view, and where a text cannot be read, one line says that nothing is compared.
- **`openPoints`** (`documents/open-points.ts`) counts what begins with „Offen:“ or „Open:“, in the panel and, for every text, in the save dialog; with several test cases it also says in which (`openIn`), and the title counts them (`DocumentChange.title`).

Tests: `ai-drafts.test.tsx`, `open-points.test.ts`, `e2e/interview/document-drafts.spec.ts` (with `--interview-mock`).

## Drafted test cases (#578)

`/r/$ref/instructions/test-cases?process=` (`features/test-cases/`). The server's side: `ai/test-case-drafts.ts` ([document-drafts.md](../../server/notes/document-drafts.md)).

- **What holds the work** (`written.ts`): the server's draft until something is picked, then `TestCaseWork` in this browser's draft slot `["test-cases", process]`: the answer, what is
  picked, and each corrected text as the editor's JSON. Read back as untrusted; with a text that cannot be read the page is back at the list, from where it starts again from the template. Work that is there stays usable when the switch is off by now.
- **Only a tab somebody worked in writes** (`touched`). The others follow what it stores (`drafts.watch`): a tab that only shows the answer would otherwise put it over the corrections.
- **The text comes from the app** (`cases.ts`, `caseTree`): the headings and the table of `templates.ts` filled with the answer's data. An open result reads „Offen: <question>“, so `openPoints` counts it.
- **Several documents, one save:** `newTestCases` gives each an id and a file that no other takes, `DocumentChange.more` takes the further texts, and `before` marks all of them with one `markAiTexts`.
- **The notice** (`noticeOf` in `data.ts`) is made of `sentDocuments` over the same answer whose `commit` the start sends: the server refuses another one (`ref_changed`). The page keeps the confirmed commit, not a tick, so a list that changed is confirmed anew.
- **„3 Schritte ohne Testfall“** (`untestedStepsText` in `documents/affected-documents.ts`) is the same rule without the AI and without the branches, which only the server reads from the drawing.

Tests: `test-cases-rules.test.ts`, `test-cases-page.test.tsx`, `e2e/interview/test-cases.spec.ts` (with `--interview-mock`).
