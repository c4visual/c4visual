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
| `layout.ts` | The same from positions, for files without tags: columns, what may be a table, paragraphs |
| `grid.ts` | Tables whose cells drawn lines close; whether a first row is written as a head |
| `cells.ts` | Tables without such lines, only when all of it is certain |
| `pictures.ts` | A part of a page as PNG, put together from everything drawn there |
| `write.ts` | Blocks to Markdown, by the writer of the Word files |
| `read.ts` | `readPdf`: titles and chapters, repeated headers, scans, what is lost |

- **Tags first.** They count where they know nine tenths of the page's text and name a heading or a table; what they leave out comes behind. A tag's text is read in
  the order the file writes it, because it may go on in the next column. Only the boxes of a slide are put in order when the file names them backwards (`inReadingOrder`). What the file calls decoration is left out at the edges only.
- **Where the page can be read in two ways, it says so** (`isDoubtful`, counted as `layout-doubtful`), and what belongs together in a line stays in it. This comes before every rule below: a shape nobody thought of has to end as printed lines or with the
  mark, never as something certain. The measure is `wrong` without a mark, which has to be 0.
- **A value never stands beside a name it does not belong to.** The burden of proof is on the table: one doubt anywhere, and all of its lines stay as they are printed, in a block of
  code with each text at its own place, so that a missing value leaves a gap; they count as `table-printed`. With tags, which do not name merged cells, each text has to
  stand above or below the others of its column (`placedIn`, `isInPlace`). Without tags there are two ways, and no third one:
  - **Drawn lines close every cell** (`gridsOf`). A row that may hold several (`hasHiddenRows`) is a doubt: lines around a group of rows look like those around one, and a missing value leaves
    no trace. So a cell with several lines is one text only when its words say that they go on (`isOneText`), and the values of a row have to stand level.
  - **Without them** (`certainTable`): a head written as one, every line with its first column, even steps or a line drawn between all rows, and columns that are proven. Only
    a text **above or below** another one proves that both stand in one column. Being near does not: a number at the right edge of its column is closer to the next head.
    Lines drawn between groups of rows do not make one row of a group.
- **Two columns below one head stay two** (`splitBelowHead`, `partsBelowHead`), the second one with "(2)" behind the head: "yes" on the left and "no" on the right would both be an x. Browsers do not tag an empty cell, so tags do not tell. Counts as doubtful.
- **A head is one only when the file writes it so** (`isProven`: bold, larger, another colour or ground, for all of it). Else a table closed by lines gets an empty head, and one without is printed.
  Whether an embedded font is bold says its name alone, and pdf.js hands that out only with `fontExtraProperties`.
- **A gap without a sign for a space** is told apart from a space by whether the file writes such signs at all (`Run.signed`): most do, TeX and Ghostscript do not. Several spaces in a row are a gap.
- Loosen none of this without the random tables of `examples/knowledge-material/measure/random-tables.ts`: they found what no written sample had shown. A small fixed set is
  `test/pdf-random-tables.test.ts`. And read the results as well: `sheets-plain.pdf` was wrong when both said nothing.
- **A cell over several rows or columns is repeated only when the drawn lines prove it:** the tags do not say so, and an empty cell looks the same.
- **A table that goes on on the next page keeps its head,** which the file calls decoration there (`headAbove`). A table inside a cell comes as its text, row by row,
  and counts as `table-simplified`.
- **A raised or lowered figure stays one** (`withScripts`): 10⁵ is not 105, and the sign of a footnote is no digit.
- **Texts beside each other never become one sentence,** and two sides are columns only when nothing speaks for rows (`readingOf`). In a list of faults and remedies, read column by column, a remedy stands beside the wrong fault. What tells, measured on
  530 such lists and 400 pages in two columns: the columns of a page are equally wide (99 % of the pages, 19 % of the lists), and the shorter side of a list has holes. Rows stay in their lines from edge to edge; columns with a weaker sign are read as columns and get the mark.
  `gutter` and `areColumns` find where they may part, for each part of the page anew (`sectionsOf`). What goes across them ends the columns above it.
- **Text nobody sees is left out and counted,** letter by letter: drawn as invisible, hardly different from its ground, beside the page or cut away, too small or
  squeezed, below something drawn later (a name below a black bar), on a layer that is off, a sign of a font that stands for a whole sentence. The ground is
  two small maps, not a comparison of each text with each shape. **Not known:** the colour of a picture or pattern (text on it counts as seen), a soft
  mask of the graphics state, and a font that calls its signs by other letters than it draws.
- **What a bar covers comes out neither as text nor in a picture.** Everything opaque that is drawn over a picture is painted onto it as well (`bars`), and a slanted edge cuts it. Only letters drawn as invisible, or below the picture of the page, are a scanner's (`recognised`),
  and none of a word that a bar touches, in whatever order the file draws them. A small picture on another one counts as a bar.
- **A scanned page** (pictures over more than half of it, fewer than 20 letters) comes as one picture with at most 150 dots per inch. What a scanner has recognised
  comes behind it as plain paragraphs in its own order and counts as `recognised-text`.
- **Repeated headers** are texts at the edge that stand at the same place on most of the four pages before and behind; a number in them counts as the same when it
  grows with the pages. Whatever else stands on that line stays. A header stands clearly apart from the text (`apartFromText`): the rows of a table at the edge of the
  page do not, and a head that does is told by its columns (`isLikeHead`) or by the lines around it. A line that stands as far from the next one as rows do, with two texts above or below theirs, is a row and stays (`rowsAtEdge`). What tags name is never a header.
- **Memory does not grow with the pages:** at most nine are held, without their pixels. The sizes that make a heading come from forty pages spread over the file.
- **Whoever takes the pages is waited for,** or they pile up in the memory of the process.

Measured on 2026-12-28, after the third review. **Random files with a known truth** (`random-tables.ts`, and the generators of the reviewer): 1,500 tables without tags, 450 with them, 800 pages in columns, 6,000 lists of faults and 680 lists of parts over several pages. None is wrong without a mark; about one list of faults in 150 is read in columns, with the mark. **What it costs:** more tables stay printed (73 of 600 without tags come as tables, 225 of 300 with them), and of invented pages in two columns with many short paragraphs and headings about half get
the mark, a quarter of all stay in their lines. Of the 20 pages of the MES manuals and 2,260 pages of the large ones none has it, of the 99 pages of the other samples 9.
On the 33 files of #658's second and third set 40 of 165 rows are tables, none wrong: most of their heads are not written as heads.
A container with 1 GB and 2 processors reads 2,000 pages in 17 s with a peak of 312 MB; 260 pages with a large picture each (90 MB) took 54 s and 290 MB before the last changes.
On all 65 pages of the samples no visible letter is missing but those of headers and page numbers.
Files made with python-pptx, openpyxl and by hand, turned into PDF by LibreOffice, came right with tags and without: a Word file (merged and nested tables, a table
over three pages, footnotes, a text box, two columns), slides (boxes drawn in an odd order, lists beside each other, a table, notes below the slide), sheets
(a table over pages, numbers on the right: printed, not a table). **A sheet split over the width of two pages stays split:** the second page has values without the names of
their rows. **Not tried:** files saved by Microsoft Office itself, scans stored as JBIG2 or JPEG 2000. **Known and left:** a table drawn as
turned text on a page that is not turned comes as loose paragraphs; a text struck through is left out or stays, by where the line falls; a missing page object ends the whole file with `error`; the
number of pages is what the file says; the accents of TeX stay beside their letters.
