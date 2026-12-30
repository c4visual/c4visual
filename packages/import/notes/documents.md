# Files of a knowledge source (#661)

`readDocument(data, options)` (`src/document/`, entry `@c4visual/import/document`) reads any file somebody brings into a knowledge source and hands out its pages one by
one, whatever the format calls them. It runs in the closed-off process of `apps/knowledge`; the entry carries pdf.js, so the server and the command line stay away from it.

| Part | What it does |
|---|---|
| `document/read.ts` | Tells by the content what a file is, never by its name |
| `document/page.ts` | The one shape of a page, the pictures (each read once), and what the server would refuse left out here, so that it costs one page |
| `document/office.ts` | Opens `.docx` and `.pptx`: password, macros, sizes and kind before anything is unpacked. The Word reader of the documents uses it, too |
| `document/refused.ts` | Why nothing of a file is read; the codes are the contract's |
| `slides/` | PowerPoint: `shapes.ts` reads the shapes of one part, `read.ts` makes a page of a slide |
| `word/chapters.ts` | Word: the blocks of `word/`, cut into chapters |
| `zip-pages/` | A zip: `open.ts` what is refused, `tree.ts` folders and order, `read.ts` the pages |
| `pdf/` | [PDF files](pdf-files.md) |

## Decisions

- **PowerPoint: what whoever sees the show sees, and the notes.** Shapes beside the slide and switched-off ones are left out and counted. A cropped picture comes as a whole and counts as `picture-cropped`, as in Word. 
- **A text below another shape** (`slides/covers.ts`, #753). A slide says where the box of a text stands, not where its letters do. So the text is left out only when its whole box lies below **one** later shape that certainly lets nothing through: a fill without transparency, of its own, its style, its group or its layout, and a rectangle, an ellipse or the inside of round corners. Everything
  else over it is marked, `doubtful-text`, and the text stays: a part, a picture (many let something through), a table, a chart, a pen, another form, two shapes side by side. Only marked, too, is what an animation moves or takes away, because on training slides an answer is often uncovered with a click; a text that by its length runs out of its box; and a note, which can be read below
  the slide whatever is drawn over it. A veil of less than 75 % is no cover, and boxes that only touch are not looked at. A line, or an outline, a third as thick as the letters marks as well (`strokesOf`); a thinner one is an underline or goes through them (#821). Where the line of a bent connector or another form runs is not worked out, so it marks nothing. **A picture below a shape** that lets nothing through and has no text of its own comes as a whole and counts as `picture-covered`: the number of a step, a dot, an arrow and a frame without a fill do not. **Decided against (#821):** Word, whose file does not say where the text stands, so that nobody can say what lies below a drawing; a mark on every file with a floating drawing would say nothing. **Not known:** in PowerPoint a scribble of many thin lines, a line as thick as its theme says, a picture over another one, or a thick line over a picture.
- **Text in the colour of what it stands on** (`word/faint.ts`, `slides/ground.ts`, #821) stays, with the mark, and only where the file itself says both colours; one doubt, and there is no mark, because a white heading in a coloured table must never get one. Word: a colour set at the run, against a marker, a shading of the run, the paragraph or the cell, or white paper. No mark where a style shades anything (table styles colour their heads) or has an effect, where a style sets the colour, or, on paper, as soon as any drawing of the body, a header or a footer floats without moving the text aside: Word does not say where it lies. PowerPoint: against the marker, the fill of its own shape or cell, the one shape that lies below all of the text, or the slide, with what layout and master draw below it. Names such as `bg1` are followed through the master to the theme, as the palette of PowerPoint writes white; a colour that is changed (`lumMod`) is not. The import of a document for a department does not look for it. **An effect shows such a text only when it draws something** (`document/effects.ts`, `word/effects.ts`, #908): both programs write many of them down to say "none", `<w:shadow w:val="0"/>`, an outline with `noFill`, a glow with the radius 0, a shadow of no size, and a file in which nobody chose an effect is full of them. Only what the file says is nothing counts as nothing; where it leaves a value out, the effect counts, and there is no mark. **Known gaps:** an outline or a shadow in the colour of the ground counts as well, though nobody sees it; and the mark stands although the text is seen where the effect comes from the defaults of the whole file (`w:docDefaults`), from the lists of a layout (`lstStyle`) or from an `a:effectDag`.
- **Headers and footers are left out, and said to be** (`margins.ts`), once for each page or slide, in Word once for each of its parts: `header-marked` when one holds a mark such as "confidential" or "nur für", else `header-footer`. A page number alone counts as nothing. They would repeat on every page, but whoever decides on a file is asked to look for such marks. The list of files says both; a page says only the mark (`KNOWLEDGE_LOST_OF_FILES`).
- **A link that shows its own address loses its password,** as in Word (`link-target.ts`): in PowerPoint and its notes also where PowerPoint has cut the text into several, in PDF where the file has a link at that place that leads to the address one reads there. An address that is no link stays as it is written.
- **More of a slide.** Page number, footer and day are dropped; a footer, and what stands on the layout, are counted. A place the slide does not say comes from its layout, then from
  the master. Order: rows from top to bottom; columns about equally wide are read one after the other, also over several rows, because each has a text of its own; a narrow column beside a wide one is read row by row, because it names what stands beside it.
- **A body is a list** unless the paragraph or the master says that there is no sign.
- **Word is cut at the highest headings there are several of.** The only one above them is the title of the whole. What is missing the reader counts for the file, not for a chapter.
- **`isForReading`** of `word/body.ts`: a merged cell repeats what stands in it and 10³ stays 10³. The documents of a department do not use it: there somebody goes on writing.
- **A Markdown page of a zip becomes HTML first** (`micromark`), so that there is one place that lets through only what is named. GitHub's filter is off: it would write a `<script>` out as text, and our reader drops it.
- **A zip's pages have addresses on a host that cannot exist** (`zip.invalid`), so that links are read as a browser reads them. A link finds its page without its ending, in another case, and by its folder. One that finds nothing stays a link to a page that is
  not there, which the app shows as text.
- **The folder every file lies in is cut off:** its name often holds a version, and a page is found again by its path.
- **Names without a mark for UTF-8** are tried as UTF-8 and then as code page 850, the one of German Windows.
- **Refused as a whole:** a way out of the folder, an absolute path, a link, a zip in the zip. Nothing is ever written to a disk, so none of them could do harm here; but whoever made such a file had something else in mind than pages.

## Not covered

Text boxes and footnotes of Word (counted), charts and drawings (counted), animations, comments. **Not tried with files saved by PowerPoint itself:** the decks of the example come from python-pptx, one more from the same tool. Word files saved by Word are among the tests.
Measured on a developer's machine: 10,000 pages of a wiki in 14 s, 1,000 slides in half a second.
