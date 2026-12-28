# Knowledge sources (ADR-0053, #660)

`knowledge/` and `routes/knowledge.ts`: documentation about a system or module that others wrote. App data in PostgreSQL, never in git, the compile or
an export. **No route brings content in yet**: that is for the jobs of the knowledge container (#659). Tests hand pages to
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
  state's row locked: whoever locks the row of a job must not ask for the state's after it.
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
Pictures have a route below their source for the same reason ([pictures.md](pictures.md)).

**Persons** as for approvals: the account's id, `null` once the account is gone, beside the name of that day, which stays. So it can still be said
who answered on what basis a copy is kept.

**Tidying up** (`tidy.ts`, every minute): what is `gone` leaves the database in batches of 1,000 with a pause between them, found by its status, so a restart
goes on. Uploads nobody decided on go after a day, everything else after 30; a state that a job still holds (`held`, #659) never. Pictures go first and what
names them after, so a stop in between forgets none.

**No statistics of a new state:** PostgreSQL takes one for a single row until it has looked at the table, and a join of its pages with each other then lasts
minutes. So the tree is worked out in memory (`misplaced`) and only what changes is written. `knowledge-postgres.test.ts` holds it, with statistics from
before the state.

**Not summed up again:** pages, bytes and picture bytes are counted on the state's row, and the report names 100 unread pages at most: a source may have
hundreds of thousands of pages.
