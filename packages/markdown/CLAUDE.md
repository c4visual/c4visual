# @c4visual/markdown

The closed Markdown subset of texts ([ADR-0049](../../docs/adr/0049-documents-belong-to-processes-and-steps.md) §5), for
every place that reads one: the web app today, the server and a reader of foreign files next (#660). Isomorphic.

## Public API

Two entries, so that a page that only draws a tree does not load the parser (38 KiB gzip). `test/index.test.ts` pins both.

| Export of `.` | Purpose |
|---|---|
| `Block`, `Inline`, `ListItem`, `Align`, `CodeInfo` | The tree: everything a page may show of a text |
| `safeHref(address)` | The address of a link that may be opened (`http`, `https`, `mailto`), else `undefined` |
| `picturesIn(tree)`, `hasContent(line)` | The pictures a tree shows; whether something of a line is to be seen |
| `changedFigures(before, after)` | The sentences of a text with a number, an amount or a limit that are gone or read differently in another one ([below](#sentences-with-numbers)) |
| `cleanForeignText(text)` | A text from outside without what no reader sees |
| `picturesOf(text)`, `renamePictures(text, named)`, `withoutPictures(text)` | The pictures in a text a reader of files has written, without a parser |
| `creditsOf(text)` | The licences a reader of a wiki has written behind the pictures; `undefined` when one has none |
| `withoutPicturesOf(text, addresses)` | The text without the pictures whose licence has such an address, as its reader writes it when they do not come |
| `numberedHeadings(text)` | The headings of a text in the order the search numbers them (`passagesOf` of the server) |

| Export of `./parse` | Purpose |
|---|---|
| `parseMarkdown(text)`, `readMarkdown(text)` | The tree; `readMarkdown` answers `null` over `MAX_PARTS` parts |
| `checkMarkdown(text, { maxParts })` | The tree of a foreign text, and what of it is not in the subset: each `SubsetProblem` once, a fixed code with the line it first stands in, never words of the text |
| `MAX_PARTS`, `MarkdownRoot` | The parts a page can draw; the type of the parser's own tree, for the writer in the web app |

## Rules

- **What is not in the subset stays the text it is written as,** in the company's documents and in foreign ones. HTML and
  definitions of link targets are text, so `checkMarkdown` does not name them.
- The web does not use the cleaning and must not carry it: `sideEffects: false` in the manifest, and `read` gets it handed in.
- **Links between the pages of a source** (`page:<key>`, #660) are links only for a caller that passes `pageLinks`. No reader of documents does.
- **No limit on time in here.** Some texts of 64 KB keep every parser of Markdown busy for minutes. Whoever parses a text
  of somebody else does it where it can be ended: the web in a worker (`parse-markdown.ts`), the server never on
  its main thread.
- **A deeply nested text must not overflow the stack.** The parser's own tree can be as deep as the text is long; what follows
  it stops at `MAX_DEPTH`. Nothing here may follow that tree by recursion without this limit.
- One version of each `mdast` and `micromark` library in the lockfile, because the web app writes with them
  (`scripts/architecture.test.mjs`).
- `picturesIn` must find what `picturesOf` (`@c4visual/model`) finds (`test/parse.test.ts`).
- The parser's character names use the DOM in browsers; the web app replaces them
  (`apps/web/src/lib/character-references.ts`).
- The writer (`write-markdown.ts`), the comparison of two texts and the workers stay in `apps/web`: nobody else needs them.

## Sentences with numbers

`changedFigures` (`figures.ts`, #837) is for whoever revises a text or has it revised by the AI, in the web app and in the measurement of the drafts. Fixed rules for German and English, no AI, no parser. In doubt two numbers are different: a hint too many costs a glance. Beside it `units.ts` (the ways to write a unit, and those only the size of a letter tells apart: mW, MW), `heading-numbers.ts` (the number of a heading or an amount), `number-words.ts` (amounts in words) and `table-rows.ts` (which value stands in which column).

- **No change:** the same sentence at any place, whatever its marks, articles, endings, the way its number is written, „max.“ for „höchstens“, „Sie“, or the order of the words within one of its parts (between commas and „und“). With two amounts of one kind the order counts, since it says which
  belongs to what. A sentence that only stands inside a longer one is a change: what was added may turn it round („nicht“, „nur auf Anfrage“).
- **Its kind:** `missing`, `number` (a number, its unit or its limit is another one: „ab“ and „über“ are two limits) or `wording`. The last one is what the AI did in the measured case: the number was still there.
- **What counts as a number:** everything with a digit, but for codes (two capital letters and more), numbers of orders, and places in the text („Schritt 3“) without a unit behind them; and numbers in words. „1,250“ is read by the language of the text.
- **In a table** (#1021) a value belongs to its column: minimum and maximum swapped is a change, and so is a value that went beside an empty cell, which is quoted with the heads. A column is found again by its head, so one that moves with it is none, nor is a row sorted anew. Heads with another name are taken in their order when there are as many of them; else nothing is said. Another unit in a head („Druck in bar“) is one hint, for the head and not for each row. Known: in a row with a cell of two sentences each sentence counts alone, and a moved column gives needless hints there.
- **In words:** numbers to 99, whole hundreds and thousands, „zweimal“, halves and quarters with their unit. „Einmal täglich“ alone is no rule and is said only when it became another number, since "once a month" stands in many sentences that hold no other.
- **How a number is written:** „,5“ is 0.5; with two different marks the last one is the decimal mark („1.200,500“ is 1200.5), and the same mark all along is for thousands. A space for the thousands is their mark, „½“ is 0.5, „~“ is „ca.“, and ‰, ′, ″ and ⌀ stay beside their number. A straight " or ' behind a number is a quotation mark, never inches or feet. A number whose marks fit neither („1234.500“) stays as it is written: in doubt two are different, a hint too many costs a glance.
- **What is quoted:** one sentence of the new text, or two that stand beside each other there, also as two steps of a list. Never two with a sentence, an open point or a heading between them: that reads as if nothing stood there. Of two halves the one with an amount of the same kind is shown.
- **What a new text leaves open** („Offen:“) took no rule's place.
- **What it cannot find:** a rule without a number, a new sentence that is wrong, and two limits that changed places under two headings; „3 Schrauben lösen“ as the third counted section, changed to 5; and two places that changed sides when only their codes differ (LA-01, LA-02). No page and no guide may say that nothing was lost, or that every change is shown.
- **Time:** each changed sentence is held against at most 44 others, those with its rare words and those about where it stood. Above 4,000 changed ones, or 20,000 sentences in one text, the answer is `undefined`, and the page says that nothing is compared. It runs in the page while somebody writes, so the time may only grow with the length (#1012): a rule looks for the sign behind a number first and for the number only there, never the other way round. A new rule gets its line in `test/figures-speed.test.ts`.
- `test/revisions.ts` holds the measured revisions with what a person wants to see, written before the rule ran. A change of the rule is measured there: entries nobody wants stay below one in three.

## Cleaning foreign text

For texts from outside only (files, wikis). **Never for the company's own documents:** they are saved as they were written.
Clean first, then check: without an unseen character a line can become a heading or a link. Cleaning a clean text changes nothing, so
a receiver can refuse a text that its own cleaning would change.

**Taken out:** everything Unicode calls default ignorable (tags, zero-width characters, direction controls, variation
selectors, the soft hyphen, fillers), the marks of annotations, and control characters but for tab, line feed and carriage return. They can carry
instructions for an AI, make two names look the same or turn a line around.

**What stays, because a reader sees the difference,** one at a time and in its place only:

- a joiner or non-joiner (U+200C, U+200D) right behind a letter or mark of a script that needs it (Arabic, Persian, the
  scripts of India, Sinhala, Khmer, Myanmar);
- a joiner between two emoji (a family, a profession), and the sign that says "as emoji" or "as text" (U+FE0F, U+FE0E)
  behind an emoji; behind a digit, `#` or `*` only in a key such as 1️⃣.

**What is lost, on purpose:** the flags of England, Scotland and Wales become a black flag (they are written with tags); rare forms of a Chinese
or Japanese character become the usual one; a line that mixes writing directions may put a sign at its edge elsewhere; hints where a long word
or a Thai or Khmer line may break are gone. What stays can still hide a little, in a text of such a script: the list
narrows it, no list ends it.

**Replaced:** a vertical tab, the end of a page and Unicode's own ends of lines by a space, because they part words and a space tears no table
apart; half a character by U+FFFD, because it cannot be stored. Non-breaking spaces and signs of icon fonts stay: they are seen.

A character written as a reference (`&#8203;`) is text until it is parsed, so `checkMarkdown` finds it (`unseen`), not the
cleaning. In code it is shown as it is written and stays.
