# PDF files (#661)

`readPdf(file, options)` (`src/pdf/`, entry `@c4visual/import/pdf`) reads a PDF file from outside page by page into the closed Markdown subset, with its
pictures and with what is lost. It stands on `unpdf` (pdf.js without a native part), chosen in #658, which gives letters with positions and no
more. **The file is hostile: call this only in a process that can be ended** (`apps/knowledge/src/reading/`).

| File | Does |
|---|---|
| `open.ts` | Tells by the content whether it is a PDF file; refuses a damaged, encrypted, too long one, and one that forbids copying its text until a person has confirmed the right to do so |
| `drawing.ts` | One pass over what the page draws: each piece of text with its place, colour and tag, pictures, lines, curves |
| `blocks.ts` | Pieces to words and lines; a cut word becomes whole, the hyphen of a code stays |
| `tags.ts` | Headings, lists and tables as the file itself names them |
| `layout.ts` | The same from positions, for files without tags |
| `pictures.ts` | A part of a page as PNG, put together from everything drawn there |
| `write.ts` | Blocks to Markdown, by the writer of the Word files |
| `read.ts` | `readPdf`: titles and chapters, repeated headers, scans, what is lost |

- **Tags first.** They count where they know nine tenths of the page's text and name a heading or a table; what they leave out comes behind.
- **A value never stands beside a name it does not belong to.** A table is one only when every cell is certain (`isCertain`, and `placedIn` for a
  short row with tags); otherwise its lines stay as they are printed, in a block of code, and count as `table-printed`. Loosen this only with
  measurements on files the rules have not seen: `examples/knowledge-material/measure/`. The scale there does not see text of two columns mixed line by line, so
  look at the texts, too.
- **A cell over several rows is repeated only when the drawn lines prove it:** the tags do not say so, and an empty cell looks the same.
- **Texts beside each other never become one sentence.** Columns are told from the cells of a table by whether their lines stand level.
- **Text nobody sees is left out and counted,** letter by letter: drawn as invisible, in the colour of its ground, beside the page or cut away, too small, below
  something drawn later (a name below a black bar), on a layer that is off. The ground is two small maps, not a comparison of each text with each
  box. Not known: text in the colour of a picture or pattern below it counts as seen; text that only cuts out a picture counts as unseen.
- **A scanned page** (pictures over more than half of it, fewer than 20 letters) comes as one picture with at most 150 dots per inch. What a scanner has recognised
  comes behind it as plain paragraphs in its own order and counts as `recognised-text`.
- **Repeated headers** are lines at the edge that stand at the same place on most of the four pages before and behind, numbers aside.
- **Memory does not grow with the pages:** at most nine are held, without their pixels. The sizes that make a heading come from forty pages spread over the file.
- **Whoever takes the pages is waited for,** or they pile up in the memory of the process.

Measured on 2026-12-28 in a container with 1 GB and 2 processors: 2,000 pages in 10 s, 260 pages with a large picture each (90 MB) in 54 s, both with a peak of 290 MB.
On 33 files the rules had not seen (the second and third set of #658) no cell stood in a wrong row; 104 of 165 rows were tables, most others stayed as printed. The
rule for columns came afterwards, from looking at two of them. **Not tried:** files made by
Microsoft Office, scans stored as JBIG2 or JPEG 2000.
