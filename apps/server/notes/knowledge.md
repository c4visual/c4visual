# Knowledge sources (ADR-0053, #660)

`knowledge/` and `routes/knowledge.ts`: documentation about a system or module that others wrote. App data in PostgreSQL, never in git, the compile or
an export. Content comes in through the jobs of the knowledge container (#659) only. Tests hand pages to
`app.knowledgeEntrance`.

**One entrance** (`entrance.ts`), whoever prepares: `open` a state, `addPicture`, `addBatch` with numbers from 1, `end`; then an Expert
`use`s it as a whole or `refuse`s it. It is the one writer of states, pages and `live_state`. In the app "use" is „Neuen Stand
verwenden“, never „übernehmen“, which belongs to documents and proposals.

- **Everything is foreign input,** also from our own reader. A batch is stored whole or refused whole, with a code and a place
  (`KnowledgeBatchRefusal`), never words of the text. The same number again changes nothing.
- **Texts are checked in a worker thread** (`page-checker.ts`, `check-page.ts`), because some short texts keep every Markdown parser busy for
  minutes: 5 s per page. A page over it is left out and counted as `too-slow`. The check of a batch ends with its first problem, and 20 slow pages end the
  state (`slow-pages`), those of refused batches included. It runs before a transaction is opened, so whoever waits for it holds no connection.
- **`open` asks for both answers** of ADR-0053 §6: the "no" on AI is an answer, not a silence.
- **`within`** of `addBatch` and `end` writes what a job says about itself in the same transaction. In `addBatch` it runs only when the batch is stored now; in
  `end` always, also when the state has ended before, so it must bear repetition. When the entrance ends a state by itself (a limit, slow
  pages), nothing is written for the job: it calls `end` with `within` then, also when it only hears `closed` after a restart. It runs with the
  rows of the source and the state locked: whoever locks the row of a job must not ask for theirs after it.
- **The server refuses whatever its own cleaning would change** (`cleanForeignText`), in texts and in every short one beside them, so that places in a text mean the same on both sides.
- **The tree is what the sender says, as far as it is possible** (`settle`): a page whose parent is missing, or that stands below itself, comes to the
  top. `parent` keeps what was sent, `below` is where it stands.
- **A page that was not read** (`unread`): the server decides by the kind of source and the code, never the reader. In a wiki what failed this time only
  keeps its text and its day; what the wiki no longer has or no longer allows is gone. Of files nothing is carried over: the page stands there
  without text, or the old edition would speak in the name of the new one.
- **A limit** (`C4V_KNOWLEDGE_*`) stops the state; it can be used, and the source says that it is incomplete. Pages and pictures have one per state,
  texts and pictures one for the whole install, with running totals (`knowledge_totals`, `picture_totals`): each text and picture counts once, however
  many states have it, and what is `gone` counts until it is tidied up. `recountTexts` corrects the first as `recount` the second.

**Content and tree are apart.** `knowledge_pages` holds each text once, `knowledge_state_pages` the tree of a state. A page that stays costs the
next state a short row. **Every way of reading starts at `knowledge_sources.live_state`**, so using, replacing and deleting are one change of one row. A new
way of reading joins there and nowhere else, and passes `readable` in `sources.ts`.

**Who reads what** (`readable`, the one gate): everybody the state in use; an open state only who maintains sources, and one from uploaded files only the
person who uploaded them. With "no" on AI no token gets anything but the source's name, and `/mcp` has to pass `ai: true` also for a session.
The basis of the copy and who answered (`maintenance`) go only to those who maintain sources: people write contract numbers and names there.
Pictures have a route below their source for the same reason ([pictures.md](pictures.md)); a page names them with that address, and says of one an admin removed that it was.
One source can be read by its id (`knowledgeSource`): the address of a page in the app names no system (#666).

**Persons** as for approvals: the account's id, `null` once the account is gone, beside the name of that day, which stays. So it can still be said
who answered on what basis a copy is kept.

**The files of an upload** (`files.ts`, #661): one prepared state with a row for each file (`knowledge_state_files`), one of which is read at a time. What becomes of a file, and of the one it replaces: [knowledge-files.md](knowledge-files.md).

- **A file is there as a whole or not at all.** `begin` remembers what the state counted before it (`before`); when its job fails, its pages, its pictures and what it brought into the report go in the transaction that ends the job, and the file it should have replaced is there again. Leaving out is the same step
  (`takeAway`), with what the file itself had counted (`report`). A limit of the install ends the file, not the state (`"stays-open"`).
- **The state stays `filling` until somebody uses it.** `use` completes it in its own transaction (`complete`), so until then everything can be corrected, and „seen“ refuses whoever looked at something older. The numbers before that are `compareEdition`, which only reads.
- **A place for a file is older than the file that comes** (#901): it may have been left out in between. So `sending` remembers whether it was left out when the place was asked for, and `begin` looks again in its own transaction; one that was left out since is refused (`conflict`). A page that shows it as not left out says so (`leftOut`), or its
  late request would count as "after all". Leaving out, using, refusing and deleting let go of the place (`FilePassages.release`), and so does the same person asking for the same file again, so that nobody waits half a minute for a file that does not come; the refusal is never left to that. Only the place of this state or file is let go of, and never one whose bytes have begun to come.
- **Nothing is changed while a file is being read** (`conflict`): the row's `before` would no longer be true.
- **Title, version and day of the edition stand on the pages.** A correction makes new rows for them (`renamePages`), never changes one: the state in use may share it. The database keeps `original` in an order of its own, so the fingerprint is made of the parts in
  the order they were sent.
- **A file in use is corrected in place** (`correctInUse`, #803), at once for everybody, by whoever maintains sources: version and day on the rows themselves, since the search makes nothing of them and a manual need not be indexed again; a new title makes a new row, and that is how the search
  learns of it. A prepared state that keeps the file gets the correction, too, but for what was changed there; one that has the file anew does not: a row both share is copied for it first (`apart`), and the one in use keeps its passages. The pages are locked by their id before the first is written (`lockPagesOf`), beside `KnowledgeTidy`. `was` says what the person saw: whoever comes second is told (`conflict`). `knowledge_confirmations` stays as it was confirmed.
- **A correction keeps to the limit of all texts,** by what it adds once `dropPages` has let go of the old rows: the pages of a file that stays are needed twice until the state is used. Over it `knowledge_texts_full` takes the whole change back.
- **A row that says `reading` without a job** (a stop between the two) is ended as `needed-again` by the next look at the files or the next change (`tidyLeftBehind`).
- **`knowledge_confirmations`** says who used which files on what answers, one row for each use, for as long as the source is there.
- **What holds, is shown and is written down is one thing** (#943): `holdingAnswers` (`entrance.ts`), the newer of what was said for the files and for the source since. `GET …/state` names it (`answers`, also of a dictionary), `use` gets back what the person saw and refuses with `knowledge_answers_changed`
  when others hold by then, or when the page says none, as one of 0.6.5 does. The holder of the rights has no time of its own: a change at the source goes into the open state's answers (`nameHolder`). A wiki brings no answers.
- **Which came first says the lock, never the clock** (#997, `order.ts`): whoever answers a question of the source and whoever opens a state takes the source's row first, and only then chooses the time that is stored, later than what is there (`timeOfAnswer`, `timeOfOpening`). **Such a time may be ahead of the clock:** two
  changes fall into one millisecond, or the clock was set back. Never put `now()` there instead, or a "no" for the AI loses against the "yes" it came after. Nothing else writes `basisAt`, `aiAt` or a state's `createdAt` (`knowledge-order.test.ts` looks for others); `changedAt` is the real time, for the tidying, and no answer moves it. A state of
  0.6.6 keeps the times it has, and 0.6.6 reads those of today with the same rule.
- **An answer is given against what the person saw** (#1015, #1016, `seen.ts`): every request that answers names what held when its window was opened (`seen`), and under the lock it is refused with `knowledge_answers_changed` when something holds that is **neither what they saw nor what they say**. By value, not by time, so a second try after a lost answer
  never refuses itself; both sides in one form, since a line of the contract may end with a space. **A "no" on AI that somebody has clicked comes by itself (`setKnowledgeAi`) and is never refused;** one that only stood in the form while the question was open says so (`preselected`, #1059) and is refused when somebody has answered since. So a page sends one that was clicked by itself and first (#1040, #1045), and it stands whatever becomes of the files or the list. Beside an upload a "no" is one answer among others: it holds at once when the upload is taken, and is refused when somebody has said "yes" since, for there it can only be one nobody has touched. A page of 0.6.6 sends it with the upload alone and says no `seen`: then it is saved with the upload or not at all, as before. Of the facts of a source each field is compared (`factsToStore`): what the person left as it was stays as it is stored; the licence and who holds the rights go together. For a dictionary the server compares once more when the first bytes come,
  with what held when the place was given out: nothing is prepared and no byte read. The new answer is not put into the state in silence, since on use it would carry the name of whoever sent the list. A page of 0.6.6 says no `seen`: then only the dictionary is held against anything, from its place on.
  `use` takes three things from a person: the state with its moment and the one in use, the answers of files (`answers`, #943), and the basis for another licence, held against the source's (`seenBasis`, #1018). The licence it is typed for cannot change below it: it belongs to the state.
- **What names a page** (`placeOf`): `<file>#<number>` for a page, slide or chapter, `<file>/<path>` for a page or folder of a zip, so a name of a file has no `/` and does not end with `#12`. Only the second is a name that
  holds in the next edition (`isNamed`, `addresses.ts`). `original` says page, slide or path; a chapter has only its file.
- **A file that stays** (`keep`) is carried over inside the transaction that opens the state, as `stays` of a batch (`entrance.carry`): the same page rows, with their address, pictures and day. Its row is `read` without a `total`, which no reader gave: that is
  how it is told from one that was read, and shown as `kept`. What it lost is not counted again.
- What is missing somewhere in a file and not on one page (`lost` of its first batch: Word, a zip) stands on the page of the file.
- What the container says is not believed: pages count on from 1, and at the end their number has to be the one the reader gives.

**What a source hangs on** (`anchors.ts`): the key of a system or module, in whichever open version has it (`main` and the scenarios; a snapshot stays for ever and a
proposal is no version yet, so neither counts). It follows a rename made in the app on `main`, together with `responsible` and the pages taken out for good. One in a scenario is followed only
when no other open version has the key; otherwise the merge brings it. A push tells nobody of a rename. A source whose key is nowhere is `homeless` and waits for the Experts
([what-waits.md](what-waits.md)), who `move` or delete it. While a version has a file that is not read to its end (`C4V-SYN-…`, `C4V-FILE-005`), nobody is told that a system is gone, and no source follows a
scenario.

**A page taken out for good** (`removePage`, `removed.ts`, `knowledge_removed_pages`) goes at once from every source of the system and its modules, prepared states included, and
nothing brings it in again there. What stays is its reference, for a wiki the page number, and a hash of its text (`textHashOf`: without spaces, line ends and case, and without the targets of
links between pages, which carry the file's name; a page that is only a picture is told by the picture). One of a wiki is told by any of the three, the number only within the same wiki: another one has a page 42, too. One of a file is told by
its text only: in the next edition another page has its place. A batch leaves such a page out and counts it (`removed`), it is not refused, also when it says that the page stays; so pages that went
along are written down by name, which bars nothing. **Where only the place fits** (`hadAt`: one of a file, or one that went along), the page comes in and the report names the place (`samePlaces`, its key and
original, never a title), because one changed word must not bring back unnoticed what somebody took out for a name or a secret. What is in use as it is, somebody has decided on: not named again.

**The same wiki** (`wikis.ts`, #942) is where its articles stand, `https://wiki.example.com/de/$1`, as the reading of the state says; page by page it may not know, then it is the folder of the page's own address, `https://wiki.example.com/de/`, without `$1`. **Never the host:** it may have a wiki for each language or version. A page that is taken out has two rows (`rowsOf`):
the host with address and text, as 0.6.5 reads them after a way back, and the path with the number. A row from before 0.6.6 has host and number in one, but `reference` is the whole address, so it says which wiki it was when it stands right where the articles of that wiki do. Where nobody can know (`mayHave`), the page comes in and is named like a
place of a file: the same number and title under another path, since the wiki has moved or it is another version; the same number when the source was read from the path of the removed page before (`former`), or when one of the two readings knew only a folder; and an old row whose address may be a subpage of this
wiki or an article of one whose path lies inside it. What is in use elsewhere as such a page stays there: the question before a removal says so.

`prepared` takes a page out of the state nobody has decided on. `end` lets go of pictures no page shows: they come before their page, and that may have been left out. A source that is moved takes along what was
taken out below its old system, and leaves behind what was taken out below the new one.

**A dictionary** (`dictionary.ts`, #664): the list of all tables and columns of a system, a source of the kind `dictionary`, one per system, never of a module. Answers, states, deletion, `readable` and `use` are those above; only
the content differs: `knowledge_tables` with one row per database table (the columns as one value, their folded names and descriptions for the search) and `knowledge_state_tables`, as content and tree above. One row per column would be ten times the rows and
twice the disk (#658).
- `addTables` is its `addBatch`: same numbers, same `within`. Tables first, then one part with what the reader left out. Too many columns (`C4V_KNOWLEDGE_DICTIONARY_MAX_COLUMNS`) or a file nobody can use ends the state as `failed`, never as
  stopped: half a list would look like a whole one. The page learns why from `maintenance.failed`.
- The key of a table is made of database, schema and name as written, so two that differ in upper and lower case are two tables, and the address survives a new upload. Only the search folds.
- `placeDictionaryFile` answers before a byte is sent and confirms both answers for this very file: they wait on the state (`answers`) and become the source's with `use`, or a "yes" would open the
  old list; only a "no" on AI holds at once. **For files** it is saved in the transaction that opens the state, with its entry in the audit log: both or neither (`sayNo`, #999). **For a dictionary it comes first,** in a transaction of its own (`before` of the place): the state opens only with the first bytes, and a "no" must not wait for a file that may never come.
  When it fails there is no place, and the next request need not wait for one. The bytes go the way of every file (`routes/knowledge-uploads.ts`), and the state opens when they begin to come.
- **Search** (`dictionary-search.ts`) reads every table of the state through, its names and descriptions as one text each, for parts of names and words of descriptions: exact names first, then beginnings, parts and descriptions. From three letters
  on, below that whole names; several words all have to be in the table, short ones too. #665 calls this search and indexes no dictionary again. An index with a vocabulary of all names was built first and thrown away: slower, larger, and it had to stop at 500 names a
  word, so that tables were missing without a word about it.
- **Matching with the model** (`dictionary-match.ts`; the rules in `packages/model`, `matchDictionary` and `type-synonyms.ts`): only tables with a name the model has are read, and only the columns of those that fit once. The answer to one
  table names its tables of the model with `ref`; `dictionaryDifferences` is the list for Experts in a login session. Neither is a finding (ADR-0053 §9).
- "Not in the uploaded list" is never "missing in the database" (ADR-0053 §9): the search has no word for it, the page and MCP must.

**Locks**, always in this order (`rows.ts`): the source, its system (`lockRoot`: batches beside each other, taking a page out alone), its states by their id, pages by theirs, the running totals. The
source is locked `for no key update`, never `for update`: the foreign key of each new page looks at its row, and the two would wait for each other. `knowledge-postgres.test.ts` holds this;
PGlite has one connection and shows no deadlock.

**Tidying up** (`tidy.ts`, every minute): what is `gone` leaves the database in batches of 1,000 with a pause between them, found by its status, so a restart
goes on. Of a state that failed only its row stays, for the reason. A list of a dictionary without a job (the server stopped in between) fails after 10 minutes; a state of files is often without one, between two files and while a person works on it. Uploads nobody decided on go after a day, everything else after 30; a state that a job still holds (`held`, #659) never. Pictures go first and what
names them after, so a stop in between forgets none; once an hour it looks for pictures no state names.

**No statistics of a new state:** PostgreSQL takes one for a single row until it has looked at the table, and a join of its pages with each other then lasts
minutes. So the tree is worked out in memory (`misplaced`) and only what changes is written. `knowledge-postgres.test.ts` holds it, with statistics from
before the state.

**Not summed up again:** pages, bytes and picture bytes are counted on the state's row, and the report names 100 unread pages at most: a source may have
hundreds of thousands of pages.

**Place and address** (`addresses.ts`, #663). `key` of `knowledge_state_pages` is the **place** of a page in this state: made of its reference (`pageKey`), so a sender knows it beforehand. Batches, `stays`, `parent`, `below`, `removed.ts` and the
`page:` links in texts speak of places. `address` is what everybody outside gets as `key`: the routes, the tree, the places a report names. It is given once and kept, because in a manual with one page put in at the front every page stands somewhere else.

- **A new way of reading answers `address`, never `key`.** The two are the same in the first state of a source and for most pages of a wiki, so a mistake shows only from the second edition of a file on: test with one (`knowledge-addresses.test.ts`).
- **A new page** gets its place as address in a wiki and in the first state; later an address made of the state's id, which nobody ever had. So the address of a page that is gone never leads to another one.
- **An article of a MediaWiki that was moved** keeps its address (`moved.ts`, #836): when the state ends, its number tells it, and the report counts it as changed. Only when both states were read from the same wiki (`articles` of the reading), and when at least half of the titles that are in both kept their number: a wiki that was built anew gives other numbers to
  the same titles, and then an address belongs to its title. An article that is on the list and could not be read leaves its address to nobody. Whatever takes its old title gets an address of its own, also when it comes in a later update
  (`foreign` in `store`). A wiki that gives no numbers has none of this.
- **An article that the wiki has and the state does not** waits for its address (`Moved.waiting`, #935): it was moved and could not be read, or the reading was stopped before it. The state remembers its number with the address (`waiting <address>` in `knowledge_site_pages`, which `forgetList` spares), hands it on from update to
  update, and gives it to nobody else, so the old link leads nowhere until the article is read again. A whole list that does not name the article ends that: the wiki has deleted it. Page by page the number of an article that could not be read is not known, so there nothing begins to wait.
  When the article itself was read at its new title and the newcomer at the old one could not be, the state holds an old copy of it there, under the name of another article: `leaveOutCopies` takes it out before the state ends.
- **When a state of files ends**, `compareEdition` finds each page of a file again, file by file by their names, and gives it its old address; the report counts from that. It only reads, so the numbers can be shown before (#661). Until then a page of a file somebody brought in again
  has an address of its own.
- **A page taken out of a prepared state** changes its numbers (`takeOut`, #836), and so does one that leaves the state in use: files are compared once more (`countFiles`), a wiki is compared once more (`countWiki`).
  **What was not read** goes down with such a page as well (`withoutUnread`, #887). The report names the first 100 of them. In a wiki another one is told by its day, which is still that of the state in use; one the prepared state has no copy of can be told by its name only. Of a file the page says it
  itself, and it was counted only when the file's own part of the report (`knowledge_state_files.report`) has it, since a file that stays brings nothing. That part goes down, too, or leaving the file out later would take the page away twice, and so does `before`, to which a file goes back when it cannot be read.
- **A reference that ends with `#` and a number** (`handbuch.docx#3`), or a page with a page number, only says where the page stands. Whoever sends pages gives every other one a reference that stays the same from edition to edition.
- **Same is the same to the letter** (`content_hash`): „5 mW“ and „5 MW“ are two texts, although `text_hash`, which only finds pages again, takes them for one. Neither hash knows the targets of links, which carry the name of the file. So when every page has its
  address, `compareEdition` compares where the links lead (#830): to another page, or to none any more, is a change; to a page that only moved is none. A page that was not read is counted as such and nowhere else.
- **A source with content keeps its kind** (`conflict`), since the addresses hang on it.
- **An address without a page** says since when, if it had one (`knowledge_gone_pages`, `knowledge_page_gone`): `rememberGone` when a state is replaced, `takeOut` when a page is taken out of the state in use. The table holds the address and the day, nothing that says what the page was
  or why it went. (Whoever compares the day with the one the pages in use came in can tell that a page went by itself.) Only after `readable`, and never for a prepared state. A page of a wiki that comes back is forgotten there.
- **Links are never rewritten in the text,** which is compared and hashed: a page answers `links`, what is written and the address it leads to in this state. A link over a redirect of a wiki read page by page names an address that has no page: the list of the reading keeps such an address with the number of the article it led to (#836), and so does the old place of an article that has moved, which is its address.

**Which pages a prepared state changes** (#805): `GET …/state/changes?what=added|changed|gone`, and `change` on a page of its tree. Files are told by `compareEdition`, a wiki by the addresses of its pages (`compareWiki`), so the lists are the numbers of the report. **Never count beside that comparison** (#909): `movedArticles` gives addresses and nothing else, and the numbers come after they are written. The card
asks for the same comparison as its lists, since a state that 0.6.4 prepared may have other numbers written down. Nothing is
stored: `KnowledgeSourceService.compared` keeps the last four comparisons for a minute, each for the state as it was. No answer in the first state of a source, where all is new, and while a job reads a file or a wiki, when what is still to come would look gone. The same rule as for `counts` of the list of files, or the card would show numbers without pages.

**What a page is compared with** (#936): `GET …/state/pages/:page/in-use` names the address of the page in use for one marked `changed`, and where its links lead by the addresses all pages have once the state is used; pages of files get theirs back only then. It is apart from the page, whose text waits
for no comparison. `inside` of a page of the tree counts the new and changed pages below it (`countInside`, each page once, from the leaves up), in the comparison that is kept anyway: with 20,000 pages a few milliseconds and no query.

**Finding a page again** (`editions.ts`, pure), in this order:

1. By its path **and** its title, in a zip, also when its old text stands elsewhere now (#828): `a.html` „Buchen“ is written anew, and `b.html` „Prüfen“ holds the old text of `a.html`; both keep their addresses. Four limits, because an export that numbers its files looks the same when a
   chapter is put in at the front: path and title stay where they are, and only the text tells.
   - **The title only counts** (`uncounted`): `01.html` „Kapitel 1“, `02.html` „Kapitel 2“. The text of `01` stands in `02` now, and the two titles differ in nothing but the number, so the address goes with the text. The same for „Anhang A“ and „Anhang B“, and for one title on every page.
   - **Every text went one path further** (`further`): `01.html` „Erster Teil“, `02.html` „Zweiter Teil“, `03.html` „Dritter Teil“. No number tells it, but the text of `01` stands in `02`, that of `02` in `03`, and every title stayed: a row of two steps or more goes with the text. One step
     alone is the case above, and two pages that swapped their texts are a ring; both keep path and title.
   - **The title is the name of the file** (`isCalledAfterFile`): the reader calls `buchen.html` „buchen“ when it has no title, which says nothing its path does not say.
   - **The title stands there more than once** (`stayed`): „Übersicht“ in every folder. It may be at the same path by chance, so the pages the texts went to and came from have to have kept their path and title, too.
2. By its text where that stands alone.
3. By its reference where that names it in every edition (the page of the file itself, a page of a zip by its path), unless a title that stands once in each edition waits for its page at another path. A page with others below it is found here in any case: without it no title
   below it counts.
4. By its title below the same page, by its place where as many pages are left on both sides between two neighbours that are found, unless a title says otherwise; what is left then, by its reference after all.

A title that ends with the page's own number („Seite 12“) finds nobody, since after an insertion it is another page's.
**Its limits:** one page taken out and another one put in at the same place count as one page that changed, as the issue asks; and a page is new when nothing finds it, so its old address is gone. Tried with 2,000 random editions of 60 pages: with
ordinary changes none to 4 wrong pairs in 30,000 pages, with every text new and pages put in and taken out 115 in 28,500. Files of a zip that are numbered and have no titles of their own, or one title for all, are told by their text only: with every text new more than half of them are
wrong once a page is put in. A new edition of 20,000 pages takes 1.5 seconds on PostgreSQL when its state ends.

**How old a page is** decides `packages/api-contract/src/knowledge-age.ts` for the page, a hit and an AI client alike: `isPossiblyOutdated` (after the months its source says, `outdated_months`, 12 without a word; `outdated` of a page) and `knowledgeDateWords`. The words
stand in `ui:knowledge.date`, never „Stand“.

**For AI clients** (`mcp/knowledge.ts`, #667): every call goes through `KnowledgeSourceService` with `ai: true`, so `readable` decides for a session at `/mcp` as for a token. A refusal becomes an
answer (`McpKnowledgeRefused`), anything else a failure. `test/mcp-knowledge.test.ts` holds the "no", before and after a change.
