# PDF files (#661)

`readPdf(file, options)` (`src/pdf/`, entry `@c4visual/import/pdf`) reads a PDF file from outside page by page into the closed Markdown subset, with its
pictures and with what is lost. It stands on `unpdf` (pdf.js without a native part), chosen in #658, which gives letters with positions and no
more. **The file is hostile: call this only in a process that can be ended** (`apps/knowledge/src/reading/`).

| File | Does |
|---|---|
| `open.ts` | Tells by the content whether it is a PDF file; refuses a damaged, encrypted, too long one, and one that forbids copying its text until a person has confirmed the right to do so |
| `drawing.ts` | One pass over what the page draws: each piece of text with its place, colour and tag, pictures, lines, curves |
| `shape.ts` | Filled paths and clips as they are, holes and round corners included, not only the box around them |
| `blocks.ts` | Pieces to words and lines; a cut word becomes whole, the hyphen of a code stays |
| `tags.ts` | Headings, lists and tables as the file itself names them |
| `layout.ts` | The same from positions, for files without tags |
| `pictures.ts` | A part of a page as PNG, put together from everything drawn there |
| `write.ts` | Blocks to Markdown, by the writer of the Word files |
| `read.ts` | `readPdf`: titles and chapters, repeated headers, scans, what is lost |

- **Tags first.** They count where they know nine tenths of the page's text and name a heading or a table; what they leave out comes behind. A tag's text is read in
  the order the file writes it, because it may go on in the next column. Only the boxes of a slide are put in order when the file names them backwards (`inReadingOrder`). What the file calls decoration is left out at the edges only.
- **A value never stands beside a name it does not belong to.** A table is one only when every cell is certain: its column (`columnsByStrips`, or `columnsByEdges` where a text reaches
  below the next column), its row (`rowStarts`), and with
  tags, which do not name merged cells, that each text stands above or below the others of its column (`placedIn`, `isInPlace`). Otherwise its lines stay as they
  are printed, in a block of code with each text at its own place, so that a missing value leaves a gap, and count as `table-printed`. Loosen this only with measurements on files the rules have not seen
  (`examples/knowledge-material/measure/`), and read the results as well: the scale there does not see lines of two columns that are mixed.
- **A cell over several rows or columns is repeated only when the drawn lines prove it:** the tags do not say so, and an empty cell looks the same.
- **A table that goes on on the next page keeps its head,** which the file calls decoration there (`headAbove`). A table inside a cell comes as its text, row by row,
  and counts as `table-simplified`.
- **A raised or lowered figure stays one** (`withScripts`): 10⁵ is not 105, and the sign of a footnote is no digit.
- **Texts beside each other never become one sentence.** Columns are told from the cells of a table by whether their lines stand level, or by being running text
  throughout, and for each part of the page anew (`sectionsOf`): a page may begin with a table and go on in columns. What goes across them ends the columns above it.
- **Text nobody sees is left out and counted,** letter by letter: drawn as invisible, hardly different from its ground, beside the page or cut away, too small or
  squeezed, below something drawn later (a name below a black bar), on a layer that is off, a sign of a font that stands for a whole sentence. The ground is
  two small maps, not a comparison of each text with each shape. **Not known:** the colour of a picture or pattern (text on it counts as seen), a soft
  mask of the graphics state, and a font that calls its signs by other letters than it draws.
- **A scanned page** (pictures over more than half of it, fewer than 20 letters) comes as one picture with at most 150 dots per inch. What a scanner has recognised
  comes behind it as plain paragraphs in its own order and counts as `recognised-text`.
- **Repeated headers** are texts at the edge that stand at the same place on most of the four pages before and behind; a number in them counts as the same when it
  grows with the pages. Whatever else stands on that line stays.
- **Memory does not grow with the pages:** at most nine are held, without their pixels. The sizes that make a heading come from forty pages spread over the file.
- **Whoever takes the pages is waited for,** or they pile up in the memory of the process.

Measured on 2026-12-28 in a container with 1 GB and 2 processors: 2,000 pages in 10 s before the last checks were added, which cost about a quarter more; 260 pages with a large picture
each (90 MB) in 54 s; both with a peak of 290 MB. On 33 files the rules had not seen (the second and third set of #658) no cell stood in a wrong row; 104 of 165 rows were tables, most others stayed
as printed. Since then the rules have seen these files, and small ones made to break them (`test/pdf-*.test.ts`): 123 rows, still none wrong.
On all 65 pages of the samples no visible letter is missing but those of headers and page numbers.
Files made with python-pptx, openpyxl and by hand, turned into PDF by LibreOffice, came right with tags and without: a Word file (merged and nested tables, a table
over three pages, footnotes, a text box, two columns), slides (boxes drawn in an odd order, lists beside each other, a table, notes below the slide), sheets
(a table over pages, numbers on the right). **A sheet split over the width of two pages stays split:** the second page has values without the names of
their rows. **Not tried:** files saved by Microsoft Office itself, scans stored as JBIG2 or JPEG 2000.
