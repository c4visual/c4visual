# Search in the knowledge base (#665, ADR-0053 §10 and §11)

`search/`: `passages.ts` (cuts a text), `words.ts` (words, codes, language), `passage-index.ts` (`PassageIndex`, the one writer of
`search_passages`, `search_terms`, `search_totals`) and `knowledge-search.ts` (`KnowledgeSearch`, the order and the layers). Route `searchKnowledge`; #667 calls
`KnowledgeSearch.search` with `ai: true`. The search by meaning: `meaning.ts` (`Meaning`, the texts for the container and the questions that wait), `vector-index.ts`
(`VectorIndex`, the worker with all vectors) and `vectors.ts` (the comparing).

**What was asked for stands nowhere:** as in [document-search.md](document-search.md) it travels in the body, is given to PostgreSQL as parameters, and is
in no log, no error and no table.

**The index makes itself.** Nobody tells it of a change. A search looks what of the things it could find is missing (documents on `main` when its commit is another one, pages in use when
another state is used or a page with a higher number is there; a page gets its number before its transaction ends, so nothing counts as looked through while somebody holds the lock of a writer on `knowledge_pages`, #873) and makes at most 2 s of it; whoever comes meanwhile makes nothing, searches in what is there and is told whether that is all. The sweep, every
minute, makes everything, the pages in use first, then those of prepared editions, so „Neuen Stand verwenden“ finds its pages ready. For these no search waits, and none is called incomplete for them (#844): what can be found is looked up again before each batch, so a merge or a state used meanwhile waits for one batch and not for all. One at a time writes (`alone`): a fill, the sweep's tidying, a rebuild. Passages hang on the **content** of a page, so
one that stays keeps them, and the foreign key takes them away with it; those of a document on its text **and its name**, since both are searched. A state that is not in use
is never searched. All three tables may be emptied together at any time; „Index neu aufbauen“ does that, with `delete`, since `truncate` waits for a backup and every search behind it.
Raise `PASSAGE_FORMAT` when the cutting or the words change: old rows are used until the new ones are there.

**What an admin reads** (`progress`, #810, #834) is looked up each time, never remembered: passages of the pages in use and of the documents on `main`, how many of these have numbers, and whether one of
these texts has none yet. So content that has just come in counts as missing at once, and a prepared state, whose passages are made early, does not count: nobody can find it. The page asks every
15 s: 0.43 s for 160,000 passages with all their numbers (PostgreSQL 17, 2 processors). When `main` cannot be read, the pages are counted and it is not complete.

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
exists only in a scenario works too), the systems of the version when the request names one with `ref` (one of the demo company has none: its keys are the same, but the sources are the install's), and for a token or AI client only those with a "yes". Nothing is looked for in the closed ones, not even to say
that one had a hit: how long a search takes would tell of it. **Nothing may depend on whether a word stands in a source the reader may not see:** parts of a code are
always looked for, not only when the whole code stands nowhere. What remains: how rare a word is counts over everything, so a closed source can change the order of two open pages.

**Tables: all dictionaries are asked at once, one list for each name** (`findTablesIn`), never one after another until enough is found: then the name of a source decided, and a longer name took
the place of the exact one. A table called exactly like one of the names stands before everything else, then comes name after name, each by how well it fits, a shorter name first; tables of one name stand in the order of the sources. A hit shows three columns,
those called exactly like the text or a word of it first, then for each word the one that fits best (`columnsFor`, #832); one that several names found shows columns of each (`joined`). Of one name at most
50 come with how many there are, which `more` needs. Ten dictionaries with 2,000,000 columns and five names take 0.75 s, one after another it was 2.3 s (PostgreSQL 17, 2 processors).

**The index has to be used.** PostgreSQL takes the comparison of two lists of words (`&&`) for as cheap as that of two numbers and would rather read all passages, which takes seconds. So the
candidates are found in a step of their own (`found`), with `enable_seqscan` off for this transaction. And `fastupdate` is off: with it, new entries wait in a list that every
search reads through until a vacuum, and right after filling a question took 1.3 s instead of 0.4 s. A list that takes over 5 s ends with 503.

**By meaning, when the knowledge container is there** ([its side](../../knowledge/notes/search-model.md)). It asks with one request that waits, `knowledgeTexts`: a question goes out before any passage, a passage is
any without a row of `SEARCH_MODEL` in `search_vectors`, so nothing has to be planned or repeated. A question has a random number as its name, stands in memory for 0.7 s at most, and is in no table, log or
error. When its numbers are not there in time (the container is away, reads a file, or its model starts), the search goes by words and says `by: "words"`. `withoutMeaning` tells the page why, where that may change: `late`, or `busy` while a file is read.
**Passages go out together by their length** (`SIGNS`), at most one of full length or as many short ones: a question that comes meanwhile waits for them. It was five of any length:
measured in turns on a busy machine with 2 processors for the container, 8 of 100 searches went by words while a large source came in, now 3, and half of them take 0.17 s instead of 0.35 s. Working through the texts is about an eighth slower. A request with only empty queries starts the model and
reads the vectors: a page sends it when its field opens. The wait is before the line of searches, so nobody waits for the numbers of another. A text the model cannot do comes back as zeros and is near to nothing.
What the container says of its model (`ready`, `memory`, `busy`, `broken`) is what an admin sees, while the container is here as its presence has it (`isHere`): both stand in one answer, `knowledgeContainer` (#811).

**The vectors are compared in a worker thread,** all of them in memory (256 bytes each), read at the first search and added to as they come. After passages have gone they are read anew beside the old ones, which answer meanwhile; when that fails, the next search tries again. Only owners the reader may
see are compared, so nothing about a closed source shows.

**One list of the two:** pages with a code first, then by turns one found by meaning and one found by words, meaning first. Several queries are joined after that, and the passage shown is one of a good hit when any query has one (#831). The passage with the words is shown when a page has both. `weak`
is a hit that only meaning found, with a nearness below 0.40: 2 of 77 right first hits, and 8 of 10 questions that nothing answered. Weak hits count for no system, since something is always the nearest. While many passages still lack
their numbers `by` is "meaning" all the same: the rest is found by words.

**One at a time,** in a line of its own beside that of „Anleitungen“; the visitors of a public demo queue by address.

**Over MCP** (`search_knowledge`, `mcp/knowledge.ts`) the reader is always an AI, a login session too. It always passes the `ref`, `main` too. Documents of a version whose text is not that of `main` come from the search on „Anleitungen“, each query
on its own and joined the same way; that search goes by words only. A search that waits or takes too long is `busy`, not a failure.
**A text belongs to the commit the answer names:** the tool hands over the version it has compiled, and from there on its commit is asked for, never its name again. This search has the documents of `main` as it is when it looks. When that is
another commit before or after it, because somebody merged, the documents come from the search of „Anleitungen“ in exactly that version, by words.

## Measured

PostgreSQL 17 with 2 processors and 2 GB, the server's own code, 22,644 pages (107 of ours among real ones) in 167,312 passages; the questions of #658
(118 without the two about dictionaries, and the 40 last ones).

**By words alone**

| | Time in the middle / 95 of 100 | Right page first / among the first 10 / 50 |
|---|---|---|
| One question inside a system | 38 / 95 ms; the 40: 47 / 87 ms | 48 / 56 / 59 of 118; 5 / 7 / 15 of 40 |
| One question over everything | 115 / 339 ms; 104 / 265 ms | 32 / 47 / 54; 1 / 5 / 9 |
| A question and four short searches, inside a system | 193 / 372 ms; 184 / 281 ms | 52 / 95 / 108; 9 / 34 / 39 |
| The same over everything | 0.6 / 1.1 s; 0.6 / 1.3 s | 55 / 79 / 95; 11 / 28 / 37 |

**By meaning and words,** with the model of the finished image on 2 processors, which computes the question within the time given

| | Time in the middle / 95 of 100 | Right page first / among the first 10 / 50 |
|---|---|---|
| One question inside a system | 78 / 137 ms; the 40: 104 / 165 ms | 68 / 95 / 109 of 118; 13 / 29 / 38 of 40 |
| One question over everything | 240 / 425 ms; 207 / 390 ms | 59 / 83 / 96; 10 / 17 / 32 |
| A question and four short searches, inside a system | 354 / 575 ms; 414 / 519 ms | 89 / 113 / 116; 24 / 37 / 40 |
| The same over everything | 1.0 / 1.4 s; 0.9 / 1.3 s | 83 / 106 / 115; 22 / 37 / 40 |

Inside a system as good as the measurement of #658 (97 of 120 and 30 of 40 among the first ten). Over everything a little less (86 and 21), among 2,200 more pages. The numbers of all 1,740 passages compared were the
same byte for byte as those of #658. 165,845 vectors take 59 MB on disk, and reading them all at the first search takes 1.3 s.

- Making the index: 109 s, 0.65 ms for each passage. Disk: 266 MB for the passages (43 MB of it their indexes), 25 MB for the words, beside 64 MB for the pages.
- Pages of 1 MB made to harm (one endless heading above 1,000 sections, headings alone, a table of 100,000 rows, one word): 0.1 to 1.5 s each, the main thread never held
  for more than 0.3 s.
