# Search in documents (#566)

`documents/search.ts` (`DocumentSearch`: the index, the SQL, the order of the hits), `documents/search-text.ts` (pure:
what of a Markdown text is searched, folding, the words of a search, the passage) and the route `searchDocuments`.

**The words stand nowhere.** They travel in the body, since a server and a reverse proxy log addresses; that is why it is
a `POST`, the one the public demo's visitor may call (ADR-0037, update of 2026-12-27). Never log a body, a query or
a hit here, and give PostgreSQL the words as parameters only: its log shows `$1`, unless the operator logs parameters
(security overview). `test/document-search.test.ts` searches the log for the word, also after a refusal and a failed
database.

**Why a plain scan.** Measured on PostgreSQL 17 with 500 texts of 20 KB (5,000 in brackets), one word:

| Way | Time | Codes and parts of words | On every install |
|---|---|---|---|
| `strpos` over folded text | 13 ms (109 ms) | yes | yes |
| `pg_trgm` with a GIN index | 1 to 14 ms | yes, from three letters on | no: a database user without `CREATE` on the database may not create the extension |
| Text search (`german`) | under 1 ms | no: `ORA-00942` becomes `ora` and `-00942`, „freigabe“ misses „Bestellfreigabe“ | yes |

A whole answer over REST takes 45 to 145 ms there. `test/document-search-speed.test.ts` compares on PostgreSQL, so in CI, how long a
search looks through 250 texts with a plain look through the same ones (#893): machines differ by three times. What is over the limit is measured again, up to three times in all, and the best counts (#988): work beside it makes one measurement slow, a slow search every one. In PGlite the proportions depend on the processor, so there it only prints them. Should a company reach tens of thousands of texts, a trigram index on `words` can be added
where the right is there; nothing else would change.

**The index makes itself.** `document_texts` has one row for each content id, shared by every version that holds the
text. A search looks which texts of its version are missing and makes them first (`fill`), so a merge, commit,
push or restore needs no hook and no restart. The sweep, ten seconds after a start (which never waits for it) and hourly, makes those of every ref in advance and
deletes a row a day after the last ref that held it (`last_used_at`). It works through 2 MB at a time, so a first start with
large texts stays small in memory. A text that cannot be prepared gets an empty row and a log line with its content
id; the others are found. The table may be truncated at any time. `SEARCH_FORMAT` is
written with each row: raise it when `searchableText` or `fold` change, and old rows count as missing.

**Folding.** Lower case, no accents, `ß` as `ss`, words between single spaces, `-`, `_` and `.` kept inside a word.
What has a hyphen or a thousands separator follows once more in one word (`foldSearched`), so „Email“ finds „E-Mail“.
`plain` and `words` have the same lines, so a hit in line n of one is line n of the other; `fold` gives the
position of each character for the marks.

**A word of a search** has forms (as typed, also `ae` for `ä` and the other way round) and stems (without endings, with
and without the `ge` and `zu` of a verb, `geb`/`gab`). A stem is a substring, so „Bestellungen“ finds „bestellt“.
Whole words count most, then beginnings, parts, and other forms; `levelOf` and the SQL in `match` must agree (compared in
`test/document-search.test.ts`; the pure functions have their tables in `test/document-search-text.test.ts`). Words with
digits or signs are taken as typed, a single digit only where it stands alone („Halle 3“).

**Order:** names that have every word first, as typed or in another form; a name that only shares a beginning
(„Stelle“ and „Bestellung“, `levelInName`) is no hit in the name and counts less than the exact word in a text. Then by how rare a word is, how well and how often the text has it, headings
and the name. When no document has every word, those with most of them, and the answer says so (`everyWord`).

**An abbreviation** (two or three capitals among words with small letters, #812) is there where the text has it in capitals, also as a part („MES-Terminal“, „EDIFACT“, „LKWs“, „PC01“), or for itself in any
letters (`mes.example.com`), never inside „Messekontakte“. There it has level 1, which is no hit and still says how much the word is worth: else a document that has only the common words of the search would come up instead.
The capitals decide, not the length: short German words begin many others („Öl“ and „Ölwechsel“, „Gas“ and „Gasflasche“), and a rule for all short words lost these. Alone, or in a search all in capitals, an abbreviation
counts like any word: it may be a beginning. So „mes störgrund fehlt“ still finds „Messekontakte“.
PostgreSQL looks for all its places with one expression: 187 ms for „LAG Material buchen“ in 500 texts about a „Lager“ (PostgreSQL 17, 2 processors), 159 ms without the rule, 247 ms with a look for each place.

**What the page shows already** (`without`, #624) is ranked with the others and only then left out, before the cut at
`limit` and out of `total`: so a word in many names still shows the texts that have it, and the order stays the same.

**The German queries** are in `test/document-search-fixture.ts`: the list names documents by id, so it can move to other
texts.

**One at a time.** Searches run one after the other, and so do fillings, so somebody's typing never takes the pool's
connections. A person's searches queue among themselves first (`inTurn`), so nobody waits for more than one of
somebody else's; the visitors of a public demo, one user, queue by address. A turn holds the whole search, its passages
included. After ten seconds in a queue the answer is 503; a request whose client has gone is skipped. The
wait for a filling has no such limit: right after an upgrade or a large push a late answer is better than none.
