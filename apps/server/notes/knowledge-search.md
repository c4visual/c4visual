# Search in the knowledge base (#665, ADR-0053 §10 and §11)

`search/`: `passages.ts` (cuts a text), `words.ts` (words, codes, language), `passage-index.ts` (`PassageIndex`, the one writer of
`search_passages`, `search_terms`, `search_totals`) and `knowledge-search.ts` (`KnowledgeSearch`, the order and the layers). Route `searchKnowledge`; #667 calls
`KnowledgeSearch.search` with `ai: true`. By words only so far; the search by meaning is the second part of #665.

**What was asked for stands nowhere:** as in [document-search.md](document-search.md) it travels in the body, is given to PostgreSQL as parameters, and is
in no log, no error and no table.

**The index makes itself.** Nobody tells it of a change. A search looks what is missing (documents on `main` when its commit is another one, pages by
their rising number) and makes at most 2 s of it; whoever comes meanwhile searches in what is there and gets `complete: false`. The sweep, every minute, makes all of it, also of
prepared editions, so „Neuen Stand verwenden“ finds its pages ready. One at a time writes (`alone`): a fill, the sweep's tidying, a rebuild. Passages hang on the **content** of a page, so
one that stays keeps them, and the foreign key takes them away with it; those of a document on its text **and its name**, since both are searched. A state that is not in use
is never searched. All three tables may be emptied together at any time; „Index neu aufbauen“ does that, with `delete`, since `truncate` waits for a backup and every search behind it.
Raise `PASSAGE_FORMAT` when the cutting or the words change: old rows are used until the new ones are there.

**No word of a page that has gone stays:** the sweep counts `search_terms` anew when `search_totals` and the passages differ. 160,000 passages take a second.

**A text from outside may be made to harm.** Each passage carries the headings above it, so a heading is cut at 200 characters there (its whole text is in one passage), the head of a table is
repeated only while it is short, and after 1,000 sections a page is cut by length alone. A text that cannot be cut or stored gets one passage with its title and a log line with its number,
and holds up no other.

**A new passage at every heading, never joined** (measured in #658: joined ones are found worse). The text of a passage is kept with it, not its place in the
page: a long table repeats its head in each part, which no place in a text can say. `heading` is the number of the heading it stands below, counted in the text from 1 (lines
with `#` and underlined ones, not in code), so a link can point at it.

**Words** are compared in their basic form, from PostgreSQL's own dictionaries (`ts_lexize`), German or English **by the language of the whole text**: told from a
short passage alone, the right page was the first hit for 40 instead of 48 of 118 questions. A word with a digit, `_`, `.` or `/` is compared as written. A term with
`~` in front is a part of a word with signs (`~vbeln` of `VBAK.VBELN`) and counts half.

**Order:** pages with a code or exact name of the question (`codesOf`; a bare number is none), then BM25, a page as good as its best passage. How rare a word is counts over all
its forms together. Up to four words are taken as typed names: they are also looked for inside other words („Freigabe“ in „Bestellfreigabe“, through
`search_terms`) and in the dictionaries. The index is asked for the rarest words until 20,000 passages are reached, and for 100,000 when that gives fewer than 20 hits. The words of a passage are
joined with those of the question (`unnest`): looking each one up in the array took five times as long and grew with every word.

**Filters come before the order:** sources in use, near the element (a system with its modules, a module with its system, by the key alone, so a system that
exists only in a scenario works too), and for a token or AI client only those with a "yes". `leftOut` names closed sources that would have been among the first hits. It is
for the server's own use: a client may learn the name of a source, not that it had a hit. **Nothing may depend on whether a word stands in a source the reader may not see:** parts of a code are
always looked for, not only when the whole code stands nowhere. What remains: how rare a word is counts over everything, so a closed source can change the order of two open pages.

**The index has to be used.** PostgreSQL takes the comparison of two lists of words (`&&`) for as cheap as that of two numbers and would rather read all passages, which takes seconds. So the
candidates are found in a step of their own (`found`), with `enable_seqscan` off for this transaction. And `fastupdate` is off: with it, new entries wait in a list that every
search reads through until a vacuum, and right after filling a question took 1.3 s instead of 0.4 s. A list that takes over 5 s ends with 503.

**One at a time,** in a line of its own beside that of „Anleitungen“; the visitors of a public demo queue by address.

## Measured

PostgreSQL 17 with 2 processors and 2 GB, the server's own code, 22,644 pages (107 of ours among real ones) in 167,312 passages; the questions of #658
(118 without the two about dictionaries, and the 40 last ones).

| | Time in the middle / 95 of 100 | Right page first / among the first 10 / 50 |
|---|---|---|
| One question inside a system | 38 / 95 ms; the 40: 47 / 87 ms | 48 / 56 / 59 of 118; 5 / 7 / 15 of 40 |
| One question over everything | 115 / 339 ms; 104 / 265 ms | 32 / 47 / 54; 1 / 5 / 9 |
| A question and four short searches, inside a system | 193 / 372 ms; 184 / 281 ms | 52 / 95 / 108; 9 / 34 / 39 |
| The same over everything | 0.6 / 1.1 s; 0.6 / 1.3 s | 55 / 79 / 95; 11 / 28 / 37 |

As good as the measurement of #658 (48 / 59 / 62 and 6 / 8 / 15), which did not look inside other words. **Words alone find hardly any English page for a German
question;** that is what the second part is for.

- Making the index: 109 s, 0.65 ms for each passage. Disk: 266 MB for the passages (43 MB of it their indexes), 25 MB for the words, beside 64 MB for the pages.
- Pages of 1 MB made to harm (one endless heading above 1,000 sections, headings alone, a table of 100,000 rows, one word): 0.1 to 1.5 s each, the main thread never held
  for more than 0.3 s.
