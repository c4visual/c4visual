# PDF files (#661)

`readPdf(file, options)` (`src/pdf/`, called by [`readDocument`](documents.md)) reads a PDF file from outside page by page into the closed Markdown subset, with its
pictures and with what is lost. It stands on `unpdf` (pdf.js without a native part), chosen in #658, which gives letters with positions and no
more. **The file is hostile: call this only in a process that can be ended** (`apps/knowledge/src/reading/`).

| File | Does |
|---|---|
| `open.ts` | Tells by the content whether it is a PDF file; refuses a damaged, encrypted, too long one, and one that forbids copying its text until a person has confirmed the right to do so |
| `repair.ts` | Writes the pages a file names and does not have behind it, as empty ones |
| `drawing.ts` | One pass over what the page draws: each piece of text with its place, colour and tag, pictures, lines, curves |
| `covers.ts` | What lies over a letter or over the picture of the page: whether a person can still see it |
| `ground.ts` | What stands below a letter: its colour, also on a picture, a gradient and through what lets a part of it through |
| `shape.ts` | Filled paths and clips as they are, holes and round corners included, not only the box around them |
| `blocks.ts` | Pieces to words and lines; a cut word becomes whole, the hyphen of a code stays |
| `tags.ts` | Headings, lists and tables as the file itself names them |
| `turned.ts` | Text turned by a quarter or a half, read like a page turned back |
| `split.ts` | Whether a page holds more columns of the rows of an earlier one |
| `layout.ts` | The same from positions, for files without tags: columns, what may be a table, paragraphs |
| `grid.ts` | Tables without tags, only those whose every cell drawn lines close; whether a first row is written as a head |
| `cells.ts` | The texts of a line, cut at its gaps |
| `pictures.ts` | A part of a page as PNG, put together from everything drawn there |
| `write.ts` | Blocks to Markdown, by the writer of the Word files |
| `read.ts` | `readPdf`: titles and chapters, repeated headers, scans, what is lost |

- **Tags first.** They count where they know nine tenths of the page's text and name a heading or a table; what they leave out comes behind. A tag's text is read in
  the order the file writes it, because it may go on in the next column. Only the boxes of a slide are put in order when the file names them backwards (`inReadingOrder`). What the file calls decoration is left out at the edges only.
- **Where the page can be read in two ways, it says so** (`isDoubtful`, counted as `layout-doubtful`), and what belongs together in a line stays in it. This comes before every rule below: a shape nobody thought of has to end as printed lines or with the
  mark, never as something certain. The measure is `wrong` without a mark, which has to be 0.
- **A value never stands beside a name it does not belong to.** The burden of proof is on the table: one doubt anywhere, and all of its lines stay as they are printed, in a block of
  code with each text at its own place, so that a missing value leaves a gap; they count as `table-printed`. With tags, which do not name merged cells, each text has to
  stand above or below the others of its column (`placedIn`, `isInPlace`). Without tags there is one way (`gridsOf`): **drawn lines close every cell on all four sides**, no cell
  spans rows or columns, and each holds one line, or several whose words prove that they go on (`isOneText`: a hyphen between small letters, "und"; a comma, a small first letter or a name like "Pumpe A" proves nothing).
  Lines around a group of rows look like those around one, and a missing value leaves no trace. Everything else is printed. Four reviews found a new way each time in which a table
  without such lines came out wrong; whoever wants more tables back has to bring a proof, not another case.
- **Two columns below one head stay two**, with tags only (`partsBelowHead`), the second one with "(2)" behind the head: "yes" on the left and "no" on the right would both be an x. Browsers do not tag an empty cell, so tags do not tell. Counts as doubtful. A text over both ("entfällt") is a cell over two columns: printed. Without tags, and where the lines close the cells, such a column is a doubt as well (`partsOf`).
- **A head is one only when the file writes it so** (`isProven`: bold, larger, another colour or ground, for all of it). Else a table closed by lines gets an empty head, and one without is printed.
  Whether an embedded font is bold says its name alone, and pdf.js hands that out only with `fontExtraProperties`.
- **A gap without a sign for a space** is told apart from a space by whether the file writes such signs at all (`Run.signed`): most do, TeX and Ghostscript do not. Several spaces in a row are a gap.
- Loosen none of this without the random tables of `examples/knowledge-material/measure/random-tables.ts`: they found what no written sample had shown. A small fixed set is
  `test/pdf-random-tables.test.ts`. And read the results as well: `sheets-plain.pdf` was wrong when both said nothing.
- **A cell over several rows or columns is repeated only when tags and drawn lines say the same** (`mergedTable`), with tags only: the tags do not name such a cell, and an empty one looks the same. Both have to agree about every cell of the table: as many
  rows, each text alone in one cell, each cell in the row where it begins, not a piece of a line inside a wide one, and none of those empty. One difference anywhere, and the table is printed; so is one whose lines go around groups of rows. A printed table stays printed: the page is not read again without its tags, where it would look more certain.
- **A table that goes on on the next page keeps its head,** which the file calls decoration there (`headAbove`). A table inside a cell comes as its text, row by row,
  and counts as `table-simplified`.
- **A missing page costs itself and not the others** (`openWhole`, `page-missing`). pdf.js forgets every page behind the first missing one **without a word**, so the missing objects are written behind the file as empty pages (`repair.ts`), and it is opened again. An object pdf.js has opened is never called missing. Where
  nobody can say which ones are missing (an encrypted file, a list that leads back to itself, one that costs too much to look through), the file is refused as damaged. A page that shows nothing and names a content that is not in the file counts the same (`withoutContent`, #876); the file is looked through for it only when a page shows nothing. **Known gap:** a page of which only a part of its content is missing shows the rest, without a mark.
- **Rows of long texts in two equal columns** are told by the middles or the last lines of their cells (`areCells`): three rows that can be cut at the same heights, or five when their texts are short, are no columns of running text. About 12 of 460 random pages of papers, contracts and questions in two columns stay in their lines for it, with the mark.
- **A narrow gap without a sign for a space** means two cells only between two words, and only in a file that writes a sign for every space of its long lines (`isExact`): Ghostscript leaves some out, and gaps below each other are columns. It cuts a line that is printed anyway. A short line that is read as a text gets the mark for it only when the line above or below looks like a row as well:
  the air around inline code, keys and formulas looks the same, and the first version of this rule marked 103 of 370 ordinary pages.
- **Text turned by a quarter or a half is read turned back** (`turned.ts`), its tables included; one or two lines of it are a note, a stamp or the names of axes, and stay paragraphs, as does whatever stands beside straight text and is written large. Turned heads above upright values are marked: which head belongs to which value is lost. Mirrored text stays as it was, and so does a page of more than 2,500 turned pieces.
- **A sheet split over the width of two pages** (`split.ts`) gets the mark on its second part. All of this has to hold for one of the 64 pages before: its rows stand at the same heights, its columns are others, no text stands at the same place on both, and the next column had no room there. Fewer hits pages made from one form. Not told: fewer than four rows, and parts of a sheet with room beside them.
- **A raised or lowered figure stays one** (`withScripts`): 10⁵ is not 105, and the sign of a footnote is no digit.
- **Texts beside each other never become one sentence,** and two sides are read one after the other only when both are running text (`areRunningText`): most lines fill their column, none
  begins with a bullet or a number, both are equally wide, and nothing speaks for rows. In a list of faults and remedies, read column by column, a remedy stands beside the wrong fault.
  Everything else stays in its lines from edge to edge and gets the mark.
  `gutter` and `areColumns` find where they may part, for each part of the page anew (`sectionsOf`). What goes across them ends the columns above it.
- **Text nobody sees is left out and counted:** drawn as invisible, hardly different from its ground, beside the page or cut away, too small or
  squeezed, on a layer that is off, a sign of a font that stands for a whole sentence, and below something drawn later. **For that the burden of proof is on the letter** (`covers.ts`): it counts as
  seen only when nothing drawn later touches it, but for a closed list of what leaves it readable: something that lets more than half of the light through (several of them add up), a light
  colour that is multiplied (a text marker), a thin line that touches less than a fifth of the letter, and other letters of an ordinary font beside it. Whatever else is there hides with its box, the width of a stroke included: curves,
  gradients, patterns, stencils, pictures, notes without an appearance of their own. When one letter of a word is covered, the whole word is left out. A page with more shapes than can be worked out in time hides more, never less.
  A letter drawn with a pen as thick as a quarter of its size hides what is below it, and from two fifths on nobody can read it either.
  **Not known:** a font that calls its signs by other letters than it draws, and a transfer function of the page. **Decided against:** rows of dashes or underscores typed over a text. It can be read there, and a line below a word is a form.
- **In doubt a text stays, with the mark `doubtful-text`** (#752). A lost sentence is worse than a hidden one that comes through: nobody learns that it is missing. Every rule below leaves out only what it can tell for certain. Whoever wants to hide more needs a proof, and has to run it against `main` on slides with masks and shadows and on scans in several fonts with short codes.
- **A word on a picture or a gradient** is compared with it at many places (`Ground.sight`, `standingOut`). It is left out only when all of it hardly differs (`FAINT`). It is marked when less than a third of it stands out, when the difference is small, or when nobody can say the colour (tiles, a mesh, an unknown way of mixing, more than can be worked out in time). It stays whole when it goes from a picture onto one colour.
  Its shadow or an outline of another colour makes a letter visible. **Lines are no ground:** where one ends and whether it is dashed is not worked out, and a bar taken half its width too long cost a value beside it its first digit. A text on a thick line or on many thin ones is marked.
- **A soft mask is a small page of its own** (`Mask`, a `Ground`): what is drawn with it is as strong as the mask is light, or strong, at that place, for texts and for what stands below them. A sheen or a shadow drawn through one is no white or black box: taking it for one lost all text of ordinary slides. What is drawn through the same mask is compared with each other as if it were not there.
  **Known gap:** white text in a group that is multiplied onto a dark page as a whole comes out without a mark.
- **What is covered comes out neither as text nor in a picture.** Whatever is drawn over a picture and is not on that list is painted onto it (`bars`), and a slanted edge cuts it. A weak coat is painted as weak as it is, so that several of them hide in the picture what they hide on the page. A picture is the scan of a page only when it covers most of it, or is a strip of
  such a one, and has more than one colour; any other one laid over it is a cover. Text is a scanner's (`recognised`) only when it is drawn as invisible, lies wholly on the scan, and nothing touches it; text drawn as usual below a photo is covered.
  Where the scan itself shows one colour below two thirds of a word, or for longer than a letter is wide (`isBlank`), somebody has blackened or wiped it out there and left the old text: the word is left out and counted. Colours are compared by their brightness, because JPEG blurs them. A word is also left out where the picture shows no strokes (`showsStrokes`): nothing
  darker or brighter than what stands a little before and behind it, as below a blurred or pixelated name. One of two is enough for a stroke: many of them, or a few strong ones. Only words with four wide letters and more (not i, j, l, t, f, r) are left out for that: "F-7" and "iii" have as few strokes as a blurred name, so they are marked, and so is a blurred "Müller". Not asked with fewer than nine dots for the size of a letter.
- **A scanned page** (pictures over more than half of it, fewer than 20 letters) comes as one picture with at most 150 dots per inch. What a scanner has recognised
  comes behind it as plain paragraphs in its own order and counts as `recognised-text`.
- **Repeated headers** are left out and counted ([documents.md](documents.md)). They are texts at the edge that stand at the same place on most of the four pages before and behind; a number in them counts as the same when it
  grows with the pages. Whatever else stands on that line stays. A header stands clearly apart from the text (`apartFromText`): the rows of a table at the edge of the
  page do not, and a head that does is told by its columns (`isLikeHead`) or by the lines around it. A line that stands as far from the next one as rows do, with two texts above or below theirs, is a row and stays (`rowsAtEdge`). What tags name is never a header.
- **Annotations are asked for by their kind, not by `page.getAnnotations()`** (`annotationsOf`): that one collects the text below each link and mark as well, and 2,000 links over a full page took more than 2 GB (#817). None is left out: a remark without a look of its own covers what lies below it.
  `intent: "print"` is no way either: it leaves out the remarks that are seen and not printed.
- **Memory does not grow with the pages:** at most nine are held, without their pixels. The sizes that make a heading come from forty pages spread over the file.
- **Whoever takes the pages is waited for,** or they pile up in the memory of the process.

Measured on 2026-12-29, after the sixth review. **Random files with a known truth** (`random-tables.ts`, and the generators of the reviewer), about 10,000: tables with tags and without, pages in columns, lists of faults,
lists of parts over several pages. None is wrong without a mark. **Hidden text:** 294 files with something drawn over a name; a second reader (MuPDF) says that nobody sees it in 291 of them, and in none of these it comes out, neither as text nor in the picture. On 379 pages of
manuals and samples no visible letter is lost for it. In 300 scans made from pages of the MES manual, with noise, one bit or grey paper and the recognised text slightly out of place, none of about 600 words blackened or wiped out in the picture comes out, and fewer than one visible word in a hundred is lost. For #752 the same again with 48 files in ten conditions (90 and 150 dots per inch, JPEG, noise, one bit, tilted, pale): of 36,264 visible words none is lost and none is marked. Of 5,304 names of four wide letters and more painted over in black, white, grey, red, yellow or dark blue 21 come out, of 4,824 blurred or pixelated ones 62, nearly all of them pixelated finely; of short words and codes 170 of 3,096 and 1,311 of 3,504, all on pages with the mark.
In 477 more scans of a reviewer, many fonts, short codes, thin and light print, 1 of 74,414 words is lost, and 60 of 23,775 in those with coloured print, all in two files where it is as bright as its paper (red on green, 100 dots per inch). Two independent reviews with 2,332 files stand behind the last form of these rules.
**What it costs:** of 900 random tables without tags 45 come as tables, of 800 with them 471; the rest is printed. Of invented pages in two columns with many short paragraphs and headings somewhat more than half stay in their lines, with the mark.
None of the 20 pages of the MES manuals and of 2,260 pages of the large ones has the mark, of the 99 pages of the other samples 14, all of them in two columns. In 3,000 more tagged tables with merged cells no value stands in a wrong row or column, and of 1,600 of them every cell was compared: the 793 with lines around every cell came as they were written; a cell that the end of a page cuts goes on there as a row of its own.
On the 33 files of #658's second and third set 40 of 165 rows are tables, none wrong: most of their heads are not written as heads.
Before the fourth review a container with 1 GB and 2 processors read 2,000 pages in 17 s with a peak of 312 MB; 260 pages with a large picture each (90 MB) took 54 s and 290 MB. The rules of the fourth review add nothing to the first on the machine they were written on, and a fifth to the second.
On all 65 pages of the samples no visible letter is missing but those of headers and page numbers.
Files made with python-pptx, openpyxl and by hand, turned into PDF by LibreOffice, came right with tags and without: a Word file (merged and nested tables, a table
over three pages, footnotes, a text box, two columns), slides (boxes drawn in an odd order, lists beside each other, a table, notes below the slide), sheets
(a table over pages, numbers on the right: printed, not a table). **A sheet split over the width of two pages stays split,** with the mark on the second one. **Not tried:** files saved by Microsoft Office itself, scans stored as JBIG2 or JPEG 2000. **Known and left:** of names in a scan that somebody has blurred only a little, or pixelated finely, some still come out of the old recognised text; "yes" alone below a head that stands above yes and no says nothing about "no" (marks on the left look like this, too); a cell that the end of a page cuts goes on there as a row of its own, without a mark, because an empty cell looks the same;
two cells no further apart than a space become one text, or stand in a printed line without their gap, where the file has nothing but such rows (25 of 300 made for it); a text struck through is left out or stays, by where the line falls; the
number of pages is what the file says; the accents of TeX stay beside their letters.
