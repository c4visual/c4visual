# „Wissensquellen“ on a system's page (ADR-0053, #660)

`features/knowledge/`: the panel on the page of a system or module (`knowledge-sources-panel.tsx`), the dialog that names a source and asks its two questions
(`source-dialog.tsx`), queries and writes (`knowledge-data.ts`), and the pages of a source ([below](#the-pages-of-a-source)). Files come with #661.

- **Who sees it:** readers once there is a source, whoever maintains sources (Experts, admins) always, with the sentence that new content waits for the
  container while that is not connected (`container` of the answer). Buttons only outside Management mode, on `main` and scenarios. A source hangs on the element's key, not on a version: every version shows
  what is stored today.
- **Never „übernehmen“ or „freigeben“:** a new state is „verwendet“ or „verworfen“, and every source says „Nicht freigegeben“ in words.
- **Open questions** get a line of their own with the way into the dialog, because nothing can come in without the answers.
- **Saving goes step by step** (`saveSource`): name, facts, basis, AI. After a failure trying again goes on from what is stored, so nothing is named twice. An
  answer that did not change is not sent: it would carry today's day and another name.
- **A prepared state** is used with what the person saw (`changedAt`, `live`); after a 409 the list is loaded again and the question goes, since
  it was about something else; the message stands in the card, where it stays. Somebody else's
  upload can be refused, not looked into.
- **Reading a site** (#662: `site-reading.tsx`, `site-dialog.tsx`, `site-data.ts`): offered on a source of the kind „Wiki“ with both answers and no open state. The dialog looks first and starts what was looked at; another address or
  wish needs another look. Every end of a site has its sentence (`knowledge.site.closed`), some failures one that helps an admin (`FAILURES`), and the zip is named only where it is a way. While pages are read the progress is asked
  for every 5 s and the state's numbers go along.
- **A source whose system is gone** has no page to stand on: `homeless-source.tsx` moves or deletes it in [„Zu erledigen“](what-waits.md).
- **The data dictionary** (`dictionary.tsx`, #664): the kind „Datenlexikon“ is offered on a system without one. Its card has „Liste einlesen“ while the container is connected and nothing is prepared; the dialog
  asks both questions again (`questions.tsx`, shared with the naming) with the last answers filled in, because they are confirmed for this very file. A file that broke off is sent up to three times from the page, which
  still has it. While something is `filling` the list asks again every 3 s. The tables themselves are read with #666.
- **Files** (`files.tsx`, `file-queue.ts`, #661): the dialog opens the prepared state, and the queue sends the files one after the other. **The queue lives outside React,** one for each source: somebody may read on in the app while it works, and only closing the tab ends it
  (`beforeunload` asks). It holds the `File` objects, which nobody else has, so everything that sends a file again first asks whether this page still has it, and else lets the person choose it. It asks the server for the state of the files between two of them and
  never believes its own memory. The list of sources and that of the files are loaded apart; `useSameAge` loads the older one again, and „Neuen Stand verwenden“ waits until both speak of the same moment.
  Files in use (`inUse`) are ticked to stay (`stay` in the request); one that is chosen anew loses its tick by its name. When nothing is chosen and all stay, there is nothing to do and the dialog says so. The answers are those of the source, so new ones hold for the files that stay, too: when they differ from those these were confirmed with, the question before using the state names the old ones (`AnswersChange`).
- **A failed reload keeps the list** and the dialog somebody is writing in.
- Tests: `test/knowledge-sources.test.tsx`, `test/knowledge-site.test.tsx`, `test/knowledge-dictionary.test.tsx`; the other tests get an empty list from `test/helpers.tsx`.

## The pages of a source

`/r/$ref/e/knowledge/$source` and below it `/$page` (#666): `knowledge-page.tsx`, the tree in `knowledge-tree.tsx`.

- **The address holds the ids of source and page and no system,** so it survives an update, a rename and a move. That is why the page asks `knowledgeSource` by id and not the
  list of an element. **Never put the system into it:** AI clients and reports of readers will carry it (#667).
- **The route of the source draws the page too;** the one of the page renders nothing. So the tree stays as it was opened from page to page.
- **Foreign text:** `MarkdownView` of the documents, never HTML. `page:` links are read only here (`pageLinks` of the worker) and become links only for a place in `links`, which says the address of the page there, else their label stays as text.
  Pictures come with the address the server gives, below the source; `GET /pictures/:hash` does not know them.
- **The band above the text** says what ADR-0053 §7 asks for, in words. A new kind of loss or of an unread page (`KNOWLEDGE_LOST_CODES`, `KNOWLEDGE_UNREAD_CODES`) needs its text in `knowledge.page.lost` or `.unreadReason`; the
  types ask for it. Never „Stand“ for a date: the words are in `knowledge.date`, and `knowledgeDateWords` says which; the server says whether a page is `outdated`.
- **The tree** loads a level when it is opened, 200 pages at a time. A page that is not among those loaded stands below them on its own (`apart`), instead of loading up to it. It moves its own scroll box, never the
  window. Nested lists with buttons, as the catalog tree, and a way past it for the keyboard.
- **A page that is gone meanwhile does not stay on the screen** from the cache: somebody may have taken it out for a name or a secret. The tree is loaded again then, too, and the note after taking one out names no title. What follows on taking one out hangs on the mutation itself (`onRemoved`), not beside `mutate`: TanStack drops that once the button is gone.
- **The question before taking one out** differs by kind: a page of a file is told again by its text only (server note), so it does not promise that nothing comes back.
- **An old address** says since when its page is gone (`knowledge_page_gone`), one that never was only that there is none. Neither says why.
- **`?prepared=true`** shows the state nobody has decided on, to whom the server shows it; its links stay in it. Anybody else gets what a wrong address gets: neither a word that something is prepared nor a request for it.
- **On a phone** only the three sentences, the date and the original stand above the text; the other facts wait behind „Angaben zur Quelle“. The tree goes with the page chosen in it, and the focus with neither: it moves to the new page. Only a real browser shows this (`checkVisibility`; jsdom hides nothing).
- Below `demo/*` it asks for nothing: no source belongs to the demo company.
- Tests: `test/knowledge-page.test.tsx`. `e2e/writes/knowledge-site.spec.ts` and `knowledge-files.spec.ts` open one that the container has read.
