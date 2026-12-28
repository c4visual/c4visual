# Search in the knowledge base (#665, ADR-0053 §10 and §11)

`search/`: `passages.ts` (cuts a text), `words.ts` (words, codes, language), `passage-index.ts` (`PassageIndex`, the one writer of
`search_passages`, `search_terms`, `search_totals`) and `knowledge-search.ts` (`KnowledgeSearch`, the order and the layers). Route `searchKnowledge`; #667 calls
`KnowledgeSearch.search` with `ai: true`. By words only so far; the search by meaning is the second part of #665.

**What was asked for stands nowhere:** as in [document-search.md](document-search.md) it travels in the body, is given to PostgreSQL as parameters, and is
in no log, no error and no table.

**The index makes itself.** Nobody tells it of a change. A search looks what is missing (documents on `main` when its commit is another one, pages by
their rising number) and makes at most 2 s of it; whoever comes meanwhile searches in what is there and gets `complete: false`. The sweep, every minute, makes all of it, also of
prepared editions, so „Neuen Stand verwenden“ finds its pages ready. Passages hang on the **content** of a page or document: a page that stays keeps
them, and the foreign key takes them away with it. A state that is not in use is never searched. All three tables may be truncated together at any
time; „Index neu aufbauen“ does that. Raise `PASSAGE_FORMAT` when the cutting or the words change: old rows are used until the new ones are there.

**A new passage at every heading, never joined** (measured in #658: joined ones are found worse). The text of a passage is kept with it, not its place in the
page: a long table repeats its head in each part, which no place in a text can say.

**Words** are compared in their basic form, from PostgreSQL's own dictionaries (`ts_lexize`), German or English **by the language of the whole text**: told from a
short passage alone, the right page was the first hit for 40 instead of 48 of 118 questions. A word with a digit, `_`, `.` or `/` is compared as written. A term with
`~` in front is a part of a word with signs (`~vbeln` of `VBAK.VBELN`) and counts half.

**Order:** pages with a code or exact name of the question (`codesOf`; a bare number is none), then BM25, a page as good as its best passage. How rare a word is counts over all
its forms together. Up to four words are taken as typed names: they are also looked for inside other words („Freigabe“ in „Bestellfreigabe“, through
`search_terms`) and in the dictionaries. The index is asked for the rarest words until 20,000 passages are reached; ten times as many gave the same hits.

**Filters come before the order:** sources in use, near the element (a system with its modules, a module with its system, by the key alone, so a system that
exists only in a scenario works too), and for a token or AI client only those with a "yes". `leftOut` names closed sources that would have been among the first hits. It is
for the server's own use: a client may learn the name of a source, not that it had a hit.

**The GIN index has `fastupdate` off.** With it, new entries wait in a list that every search reads through until a vacuum: right after filling, a question took
1.3 s instead of 0.4 s.

**One at a time,** in a line of its own beside that of „Anleitungen“; the visitors of a public demo queue by address.

## Measured

PostgreSQL 17 with 2 processors and 2 GB, the server's own code, 22,644 pages (107 of ours among real ones) in 159,989 passages; the questions of #658
(118 without the two about dictionaries, and the 40 last ones). The scripts are those of `examples/knowledge-material/measure/`, the way through this code was tried by hand.

| | Time in the middle / 95 of 100 | Right page first / among the first 10 / 50 |
|---|---|---|
| One question inside a system | 31 / 270 ms; the 40: 72 / 377 ms | 48 / 57 / 59 of 118; 5 / 7 / 15 of 40 |
| One question over everything | the 40: 221 / 438 ms | 1 / 5 / 9 of 40 |
| A question and four short searches, inside a system | 203 / 685 ms; 255 / 693 ms | 56 / 93 / 109; 10 / 34 / 39 |
| The same over everything | the 40: 619 / 915 ms | 12 / 29 / 37 |

As good as the measurement of #658 (48 / 59 / 62 and 6 / 8 / 15), which did not look inside other words. **Words alone find hardly any English page for a German
question;** that is what the second part is for.

- Making the index: 100 s, 0.6 ms for each passage. Disk: 261 MB for the passages (46 MB of it their indexes), 28 MB for the words, beside 64 MB for the pages.
