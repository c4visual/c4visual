# HTML pages (#661, #662)

`src/html/`, with an entry of its own (`@c4visual/import/html`), so that the server and the command line do not carry the parser (`parse5`). `readHtml(bytes, options)` reads one page from
outside into the closed Markdown subset; it knows no network and follows nothing. **The page is hostile: call it only in a process that can be ended.**

- **Two readings when pictures are wanted.** The first says which addresses the text shows (`pictures`) and leads to (`links`); the caller fetches the pictures and reads the page
  again with their hashes. A picture without one is left out. `link` says what a link is written as: the address, or `page:<key>` of another page of the source. Addresses are put into the
  tree and never into the finished text: what a picture leaves behind there can become a list, a heading or another link.
- **What is said of a picture** (`credits`: its licence) stands on the line below it, or right behind it where the line has a text, which would fall apart otherwise. Of a heading it follows the heading with its picture.
- **Which part is the text** (`read.ts`): what a MediaWiki, DokuWiki, Confluence or Docusaurus marks as such, else `main`, else the only `article`, else the page without its menus, head, foot and margin. One without a
  text, or one nobody sees, says nothing. Of several marked ones the longest is the page, but never a comment while there is another.
- **The tree is closed** (`tree.ts`): an element that `rules.ts` does not name gives its text, never a node. Programs, styles, forms, menus and what is embedded are left out; what is lost is counted with the codes of
  `KNOWLEDGE_LOST_CODES`.
- **Text nobody sees** (`style.ts`): by `hidden` or by its own style, also when an element around it says so. `visibility`, size, colour and indent are inherited, and an element below can take them back. **What a style
  sheet hides or paints over is not known here and comes through.** Text a style hides counts once for each place that hides some. The list is never complete, and **in doubt the text stays**: one too many is seen, a missing one is not.
- **Where a size counts** (`hasSize`): `height:0;overflow:hidden` hides nothing in a table, its rows or a part of a line, nor where it has space behind it or may grow in a row or column (`layoutAround`: what
  only a style sheet may say is taken as possible where the element has a class or id). **White on white** counts only through plain parts (`isPlainPart`): no class, no id, no cell or link, and a style that says nothing but how letters look; what is no plain part
  below is seen again. Moved to the left by its own width counts only on the screen itself or with nothing around that could stand in the middle of the page. Not known: `min()`, sizes that depend on the screen, height with an offset.
- **Numbers stay what they are:** signs above and below the line, also in code and in each other, elements that a style puts on lines or in boxes of their own, two codes side by side, the rows of a matrix.
- **A formula** is written as its source (TeX) only when it says what is shown: the same numbers, no other letter or comparison, no word and no unknown command. Nobody sees the source.
- **Refused as a whole** (`HtmlRefused`): nesting deeper than browsers show, more parts than a page can draw, too much text. The text goes through the server's own check (`checkMarkdown`) before it leaves, so
  that a page the server would refuse costs itself and not its batch.
- **A cell keeps its column.** One that nobody sees leaves an empty one, a row without cells counts for those that reach over it, and only the first `thead` and `tfoot` move. Beside a code only numbers that count its lines go.
- **The name of a button** is a word everywhere in the text of the page. Outside of it a bar of nothing but buttons goes, and in a code each one, because a code is there to be copied; both are counted (`button`).
- **Where a browser shows two boxes** (`inline-block`, `float`, cells in a code) there is a space, and between two numbers in any case; a letter in a box of its own stays with its word.
- **What a line or code cannot hold follows it:** pictures in `pre`, `code` and signs above the line. A picture keeps the link around it, unless that leads to the picture itself or its page in a wiki: here it can be enlarged, and one with a link cannot.
- **No password in a link:** `absolute` takes it out of the address, `signInOf` with `withoutSignIn` (`link-target.ts`, as for Word files) out of the text that shows it. The address is not written by `linkTarget`: a page is known by its address, and that must not change between two readings.
- **Bold and italic go from a paragraph or cell with more than 2,000 marks** (`write.ts`), the letters stay: `a<b>b</b>` over and over took the Markdown parser 18 s at 175 KB, and with line breaks 50 s at 128 KB.
- **Merged cells repeat their value** while it is short; the grid is counted before it is made, and a cell is written once, because a few bytes can ask for millions of cells.
- Escaping, bold and italic come from the Word reader's writer (`word/markdown.ts`).

Tests: `test/html.test.ts`, with 400 random pages that must lose no word, and the pages two reviews found. What a style does is tested by what Chromium draws of the same small page; ask one before adding a rule.
