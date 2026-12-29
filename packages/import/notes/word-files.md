# Word files

`readWordFile(data, limits, take?)` (`src/word/`) turns a `.docx` into Markdown, its pictures and a list of what
is lost ([ADR-0049](../../../docs/adr/0049-documents-belong-to-processes-and-steps.md) §5). It knows nothing of
documents, the server or a picture store, because a later release reads other Word files with it elsewhere.

**Our own reader, no library.** It stands on the zip and XML readers of the spreadsheet import, so a hostile file
meets limits that were already there, and nothing new is shipped. The usual library (`mammoth`) brings a second zip and
XML reader without them, writes HTML first and does not say what it left out.

| File | Does |
|---|---|
| `package.ts` | Tells by the content whether the file is a Word document, refuses the others, checks the sizes before anything is unpacked; the namespaces (transitional, strict, VML) |
| `styles.ts`, `numbering.ts` | What a paragraph is by its style, and the number Word would show: Word stores none, it is counted here |
| `body.ts` | The text part → blocks, in one pass; counts what is passed over |
| `markdown.ts` | Blocks → Markdown |
| `read.ts` | `readWordFile`: puts them together; pictures by `take` |

- **Nothing is lost in silence.** Whatever a reader of the Word file sees and the text does not have is counted in
  `lost` (`WORD_LOST_KINDS`). A new element that is passed over gets a kind (in `LATER_KINDS`: an open page of an older version refuses unknown ones in `lost`), a text in `wordImport.lost` (de, en)
  and a test. What stands in a place that is counted as a whole (a table of contents, a deleted or hidden row) is not
  counted a second time, nor towards the length of the text (`miss` and `missMark` in `body.ts`). Only a field that begins in such
  a row is, because it may go on behind the row. Never read in part: a file that cannot be read to its end is refused.
- **Text stays text.** Every character that Markdown would read as a mark is escaped, and only those.
  `test/word-markdown.test.ts` writes thousands of random mixes and reads them back with a strict CommonMark
  reader (`micromark`, a dev dependency). Change `markdown.ts` only with that test at hand; for a larger change
  raise its rounds to 60,000 once.
- **Steps stay together.** A picture between step 2 and step 3 becomes a part of step 2, or Markdown would end the
  list. Bullets do that only for lists in between, since bullets pages apart often share one list. A list that
  starts anew right behind another gets the other mark (`1)` for `1.`).
- **Numbers and hidden text as Word shows them.** `test/word.test.ts` ("numbers as Word counts them") holds what
  Word for Microsoft 365 showed for the same constructed files: a step in a deleted row does not count, one in a
  hidden row does; a list whose style is missing has no numbers; a paragraph style and a character style that both
  hide cancel each other out. Look it up in Word before changing one of them.
- **Links** (`src/link-target.ts`, for every reader of files) keep `http`, `https` and `mailto` (`safeHref` of `packages/markdown`). A user name and a password in an address
  are taken out and counted (`link_sign_in`): the text goes into git, where nobody gets them out again. A password is also
  taken out of the text of that link, which often shows the address; an address in any other text stays as it was written. As a knowledge source
  (`chapters.ts`) and in slides they are taken out as well, without a word, as the HTML reader does.
- **Names.** Authors of changes and comments are attributes nobody reads. Fields and content controls that print a
  person or a path from the properties are left out and counted.
- **A cropped picture comes back whole**: cutting it needs an image library (ADR-0014). `picture_cropped` says so,
  because the cropped part may be what nobody should see.
- **Limits** are the caller's (`wordReadLimits`); time and memory too, since a file can be costly within them.
  The heap limit of a worker does not cover the pictures' bytes, so the unpacked size is limited before.
- `take` gets each PNG, JPEG or WebP once and names it, or says why it is left out. The server cleans it there.

`test/fixtures/word*.docx` are saved by Word for Microsoft 365, one by LibreOffice: the same text comes out. **Not checked
with files of older versions of Word or of Google Docs themselves**; `test/word-quirks.test.ts` builds what they are known
to write.

| Test | Covers |
|---|---|
| `word.test.ts` | the files saved by Word and LibreOffice, then one part per topic: headings, lists, tables, pictures, what is left out |
| `word-quirks.test.ts` | what single programs write in their own way: content controls, fields, two ways to say the same |
| `word-refusals.test.ts` | every refusal, damaged and hostile files, the cost |
| `word-markdown.test.ts` | blocks → Markdown, read back |
| `word-templates.test.ts` | the Word templates the guide offers, read without a loss |
| `word-chapters.test.ts` | a Word file as pages of a knowledge source |
| `word-texts.test.ts` | every loss has its text in both languages |
